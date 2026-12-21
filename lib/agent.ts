// Iterleaf Agent 연결: 앱이 지금 상태를 보내면 Agent(Python Deep Agents)가 근거를 읽고 판단한다.
// 일정 배분 규칙은 앱과 Agent 엔진이 나눠 갖고, 승인된 일정은 기존 'AI 일정' 경로(savedPlan.ai)로 반영해 비교·되돌리기를 그대로 쓴다.
import { addDays, canStudy, daysBetween, hoursFor, planKey, type Schedule, type Slot } from "./scheduler";
import { extraReview } from "./session";
import { useSide, type Wrong } from "./side";
import { uid, useStore } from "./store";
import type { Material, Subject, Task } from "./types";
import { fmtH } from "./format";

export type AgentEvent = { id: string; kind: "exam_shortage" | "material" | "chatter" | "weak_concept" | "exam_eve" | "pace"; text: string; subjectId?: string; material_id?: string; key?: string; related?: AgentEvent[] };
export type Trait = { key: string; subjectId?: string; text: string; evidence: string; known: boolean };
export type PlanItem = { date: string; task_id: string; hours: number };
export type Priority = { task_id: string; level: "high" | "medium" | "low" | "skip"; reason: string };
export type Proposal = {
  kind: "plan" | "review"; evidence_labels: { ref: string; label: string }[]; personal_reads?: { ref: string; label: string }[]; observations: string[]; personalization: string; review: { ref: string; question: string }[];
  summary: string; brief: string; evidence: string[]; diff: string[]; cuts: { task_id: string; title: string; minutes: number }[];
  priorities: Priority[]; subject_id: string; plan_before: PlanItem[]; plan_after: PlanItem[];
  protected?: { task_id: string; title: string; request: string }[]; unplaced?: { task_id: string; title: string; minutes: number }[]; tradeoffs?: { task_id: string; title: string; minutes: number; level: string }[];
};

/** LLM이 쓴 문장을 사용자에게 보일 말로: 내부 표기(등급 영어, 항목 id, 근거 ref)와 어색한 표현을 바꾼다 */
export function humanize(text: string, tasks: { id: string; title: string }[]) {
  let s = text.replace(/\s*[(`](?:ref:\s*)?(?:material|wrong|log|trait|memory|schedule|profile|body)[^)`]*[)`]/g, "");
  for (const t of tasks) s = s.replace(new RegExp(`${t.id.replace(/[-]/g, "\\-")}\\s*\\((${t.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\)`, "g"), "$1").replaceAll(t.id, t.title);
  return s
    .replace(/\b(?:high|High)\b(\s*(?:수준|우선순위|등급))?/g, "높은 우선순위").replace(/\b(?:medium|Medium)\b(\s*(?:수준|우선순위|등급))?/g, "보통 우선순위")
    .replace(/\b(?:low|Low)\b(\s*(?:수준|우선순위|등급))?/g, "낮은 우선순위").replace(/\bskip\b/g, "생략")
    .replace(/포기(?:된|한|하고|해|할)?/g, (m) => ({ 포기: "생략", 포기된: "생략한", 포기한: "생략한", 포기하고: "생략하고", 포기해: "생략해", 포기할: "생략할" })[m] ?? "생략")
    .replace(/절감(?:합니다|해요|하고|해)?/g, (m) => ({ 절감: "줄임", 절감합니다: "줄입니다", 절감해요: "줄여요", 절감하고: "줄이고", 절감해: "줄여" })[m] ?? "줄임")
    .replace(/우선순위이라/g, "우선순위라").replace(/우선순위이고/g, "우선순위고")
    .replace(/\s{2,}/g, " ");
}
export type RunResult = {
  outcome: string; applied: boolean; final_response_ok: boolean; gate: { act: boolean; reason: string }; provider: string; purpose: string;
  usage: { llm_calls: number; total_tokens: number }; cuts?: Proposal["cuts"]; error?: string; final_message?: string;
  silence?: { reason: string; evidence: string[] } | null;
};
export type RunView = {
  id: string; event_id: string; model: string; status: "running" | "awaiting" | "done" | "error"; steps: { type: string; name?: string }[];
  proposal: Proposal | null; result: RunResult | null; error: string | null; revisions: number; max_revisions: number;
};
export type AgentConfig = { models: { id: string; label: string }[]; profile: { goal: string; habits: string[] }; active_run: string | null; silent_today?: number };
export type MemoryItem = { id: string; text: string; scope: "exam" | "subject" | "always"; subjectId?: string; examDate?: string; at: string; protect?: string[] };
export type AgentRecord = { file: string; ts: string; event: string; text?: string; outcome: string; provider: string; purpose: string; tokens: number; gate: string; model: string; subjectId?: string; brief?: string; app_applied?: boolean };

export async function agentApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/agent/${path}`, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Agent 오류 (${r.status})`), { offline: !!j.offline, status: r.status });
  return j as T;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

/** 지금 입력의 지문: 제안을 받은 뒤 공부 기록·일정이 바뀌었는지(오래된 제안인지) 확인할 때 쓴다 */
export function currentKey(today: string) {
  const st = useStore.getState(), side = useSide.getState();
  return planKey({ subjects: st.subjects, tasks: st.tasks, availability: st.availability, logs: st.logs, pins: st.pins, today, extraReview: extraReview(side.wrong, side.memos) });
}

const openWrong = (subjectId: string) => useSide.getState().wrong.filter((w) => w.subjectId === subjectId && !(w.box && w.box > 0));

/** 기록에서 관찰한 학습 특성. 각 특성은 어떤 기록에서 나왔는지 함께 남기고, 기록이 부족하면 '아직 모름'으로 둔다 */
export function learnerTraits(schedule: Schedule, today: string): Trait[] {
  const st = useStore.getState(), side = useSide.getState();
  const out: Trait[] = [];
  for (const s of st.subjects.filter((x) => canStudy(x, today))) {
    const ids = new Set(st.tasks.filter((t) => t.subjectId === s.id).map((t) => t.id));
    const logs = st.logs.filter((l) => ids.has(l.taskId) && l.hoursSpent > 0 && l.fractionDelta > 0);
    const spent = logs.reduce((a, l) => a + l.hoursSpent, 0), est = logs.reduce((a, l) => a + (st.tasks.find((t) => t.id === l.taskId)?.estHours ?? 0) * l.fractionDelta, 0);
    const f = schedule.factors[s.id] ?? 1;
    if (logs.length < 2) out.push({ key: `speed-${s.id}`, subjectId: s.id, known: false, text: `${s.name}: 공부 속도는 아직 판단할 기록이 부족해요`, evidence: `진도가 있는 공부 기록 ${logs.length}건` });
    else out.push({ key: `speed-${s.id}`, subjectId: s.id, known: true, evidence: `공부 기록 ${logs.length}건: 실제 ${r2(spent)}시간 / 예상 ${r2(est)}시간`,
      text: f >= 1.15 ? `${s.name}: 예상보다 약 ${Math.round((f - 1) * 100)}% 오래 걸려요` : f <= 0.87 ? `${s.name}: 예상보다 약 ${Math.round((1 - f) * 100)}% 빨리 끝내요` : `${s.name}: 예상과 비슷한 속도로 공부해요` });
    const ow = openWrong(s.id);
    if (ow.length) out.push({ key: `wrong-${s.id}`, subjectId: s.id, known: true, text: `${s.name}: 아직 못 맞힌 오답 ${ow.length}개`, evidence: ow.slice(0, 3).map((w) => `"${w.q.slice(0, 40)}"`).join(", ") });
    const retro = (side.retros ?? []).filter((r) => r.subjectId === s.id).at(-1);
    if (retro) out.push({ key: `retro-${s.id}`, subjectId: s.id, known: true, text: `${s.name} 지난 시험 회고: 계획 ${retro.planned}시간 중 ${retro.actual}시간 공부`, evidence: retro.note || "회고 메모 없음" });
  }
  // 최근 7일(오늘 제외) 공부 가능 시간 대비 실제 공부
  let plan = 0, done = 0, days = 0;
  for (let i = 1; i <= 7; i++) {
    const d = addDays(today, -i), h = hoursFor(st.availability, d);
    if (h <= 0) continue;
    plan += h; days++;
    done += st.logs.filter((l) => l.date === d).reduce((a, l) => a + l.hoursSpent, 0);
  }
  const anyLog = st.logs.some((l) => l.date < today && l.date >= addDays(today, -7));
  out.push(anyLog && days >= 3
    ? { key: "adherence", known: true, text: `최근 7일 공부 가능 시간의 ${Math.round((done / plan) * 100)}%를 실제로 공부했어요`, evidence: `실제 ${r2(done)}시간 / 가능 ${r2(plan)}시간 (${days}일)` }
    : { key: "adherence", known: false, text: "최근 공부 패턴은 아직 판단할 기록이 부족해요", evidence: "최근 7일 기록 없음" });
  return out;
}

/** Agent가 읽을 지금 상태: 앱이 계산한 일정·남은 시간(속도 보정 포함)·부족 시간·공부 가능 시간을 그대로 넘긴다 */
export function snapshot(schedule: Schedule, today: string) {
  const st = useStore.getState(), side = useSide.getState();
  const subjects = st.subjects.filter((s) => canStudy(s, today));
  const ids = new Set(subjects.map((s) => s.id));
  const taskSubject = new Map(st.tasks.map((t) => [t.id, t.subjectId]));
  const lastExam = subjects.map((s) => s.examDate).sort().at(-1) ?? today;
  const available: Record<string, number> = {};
  for (let d = today; d < lastExam; d = addDays(d, 1)) available[d] = schedule.days.find((x) => x.date === d)?.capacity ?? 0;
  return {
    today,
    unit: 0.5, // 앱은 30분 단위로 일정을 짠다
    traits: learnerTraits(schedule, today),
    subjects: subjects.map((s) => ({ id: s.id, name: s.name, examDate: s.examDate, shortageHours: r2(schedule.shortages.filter((x) => x.subjectId === s.id).reduce((a, x) => a + x.hours, 0)) })),
    tasks: st.tasks.filter((t) => ids.has(t.subjectId)).map((t) => ({ id: t.id, subjectId: t.subjectId, title: t.title, kind: t.kind, order: t.order, estHours: t.estHours, doneFraction: t.doneFraction, remainingHours: r2(schedule.remaining[t.id] ?? 0) })),
    default_hours: 0,
    available_hours: available,
    plan: schedule.days.flatMap((d) => d.slots.map((x) => ({ date: d.date, task_id: x.taskId, hours: r2(x.hours) }))),
    pins: st.pins.filter((p) => p.date >= today && ids.has(taskSubject.get(p.taskId) ?? "")).map((p) => ({ date: p.date, task_id: p.taskId, hours: r2(p.hours) })), // 사용자가 고정한 공부: Agent가 옮기거나 지우지 않는다
    study_log: st.logs.filter((l) => ids.has(taskSubject.get(l.taskId) ?? "")).slice(-40).map((l) => ({ date: l.date, task_id: l.taskId, hours: r2(l.hoursSpent), note: `진도 ${Math.round(l.fractionDelta * 100)}%` })),
    wrong_answers: side.wrong.filter((w) => ids.has(w.subjectId)).map((w) => ({ id: w.id, subjectId: w.subjectId, question: w.q, my_answer: w.picked != null ? w.choices[w.picked] ?? "" : "", correct_answer: w.choices[w.answer] ?? "", streak: w.box ?? 0 })),
    materials: st.materials.filter((m) => ids.has(m.subjectId)).map((m) => ({ id: m.id, subjectId: m.subjectId, title: m.title, new: daysBetween(m.addedAt.slice(0, 10), today) <= 3, text: m.text ?? "" })),
  };
}

/** 묻지 않아도 Agent가 확인할 일(앱을 연 동안만 감지): 시험 전날 남은 오답, 시험 임박 시간 부족, 반복 오답, 예상보다 느린 공부, 새 자료.
 *  중요한 것부터 늘어놓는다. 같은 과목의 일은 묶어 한 번에 판단한다(AgentCard) */
export function detectEvents(schedule: Schedule, today: string): AgentEvent[] {
  const st = useStore.getState();
  const out: AgentEvent[] = [];
  for (const s of st.subjects.filter((x) => canStudy(x, today))) {
    const d = daysBetween(today, s.examDate), ow = openWrong(s.id).length;
    if (d === 1 && ow > 0) out.push({ id: `eve-${s.id}-${s.examDate}`, kind: "exam_eve", subjectId: s.id, key: s.examDate, text: `${s.name} 시험이 내일이에요. 아직 못 맞힌 오답이 ${ow}개 남아 있어요.` });
  }
  for (const s of st.subjects.filter((x) => canStudy(x, today))) {
    const short = schedule.shortages.filter((x) => x.subjectId === s.id).reduce((a, x) => a + x.hours, 0);
    const d = daysBetween(today, s.examDate);
    // 부족 구간(30분 단위)이 바뀌면 새 사건: 해결된 뒤 다시 생기거나 더 커지면 다시 확인한다
    const key = `${s.examDate}:${Math.ceil(short * 2)}`;
    if (short > 0 && d <= 7) out.push({ id: `shortage-${s.id}-${key.replace(":", "-")}`, kind: "exam_shortage", subjectId: s.id, key, text: `${s.name} 시험이 ${d}일 남았는데 공부 시간이 ${fmtH(short)} 부족해요.` });
  }
  for (const s of st.subjects.filter((x) => canStudy(x, today))) {
    const d = daysBetween(today, s.examDate), ow = openWrong(s.id).length;
    if (d > 1 && d <= 10 && ow >= 2) out.push({ id: `weak-${s.id}-${ow}`, kind: "weak_concept", subjectId: s.id, key: String(ow), text: `${s.name}에서 아직 못 맞힌 오답이 ${ow}개 있어요.` });
    const ids = new Set(st.tasks.filter((t) => t.subjectId === s.id).map((t) => t.id));
    const n = st.logs.filter((l) => ids.has(l.taskId) && l.hoursSpent > 0 && l.fractionDelta > 0).length, f = schedule.factors[s.id] ?? 1;
    if (n >= 3 && f >= 1.2 && d <= 14) out.push({ id: `pace-${s.id}-${Math.round(f * 10)}`, kind: "pace", subjectId: s.id, key: String(Math.round(f * 10)), text: `${s.name} 공부가 예상보다 ${Math.round((f - 1) * 100)}% 오래 걸리고 있어요.` });
  }
  for (const m of st.materials) {
    const s = st.subjects.find((x) => x.id === m.subjectId);
    if (s && canStudy(s, today) && daysBetween(m.addedAt.slice(0, 10), today) <= 3) out.push({ id: `material-${m.id}`, kind: "material", subjectId: m.subjectId, material_id: m.id, text: `${s.name}에 새 자료가 올라왔어요: ${m.title}` });
  }
  return out;
}

export const wrongOf = (ref: string) => {
  const [, sid, key] = ref.split(":");
  const list = useSide.getState().wrong.filter((w) => w.subjectId === sid);
  return list.find((w) => w.id === key) ?? (/^\d+$/.test(key) ? list[Number(key)] : undefined); // 오답 id로 찾는다(제안 뒤 목록이 바뀌어도 같은 문제)
};

/** 승인한 제안을 앱에 반영한다.
 *  일정: 포기한 시간은 '이번 시험 제외'(excluded)로 남겨 예상 시간·진도·준비도는 그대로 두고, 날짜 배치는 'AI 일정'으로 저장해 비교·되돌리기를 그대로 쓴다.
 *  복습: 고른 오답을 오늘의 복습에 올린다(이전 복습 날짜는 되돌릴 수 있게 돌려준다) */
export function applyProposal(p: Proposal, today: string, schedule: Schedule): { at?: number; prevAt?: number; prevDue?: Record<string, string | undefined> } {
  if (p.kind === "review") {
    const ws = p.review.map((x) => wrongOf(x.ref)).filter((w): w is Wrong => !!w);
    const prevDue = Object.fromEntries(ws.map((w) => [w.id, w.due]));
    const ids = new Set(ws.map((w) => w.id));
    useSide.setState((s) => ({ wrong: s.wrong.map((w) => (ids.has(w.id) ? { ...w, due: today } : w)) }));
    return { prevDue };
  }
  const cur = useStore.getState(), side = useSide.getState();
  const prevAt = cur.savedPlan?.at;
  const cut = new Map(p.cuts.map((c) => [c.task_id, c.minutes / 60]));
  const why = new Map((p.priorities ?? []).map((x) => [x.task_id, x.reason]));
  const tasks = cur.tasks.map((t) => {
    const h = cut.get(t.id), exam = cur.subjects.find((s) => s.id === t.subjectId)?.examDate;
    if (!h || !exam) return t;
    const before = t.excluded?.examDate === exam ? t.excluded.hours : 0;
    return { ...t, excluded: { hours: r2(before + h), examDate: exam, reason: why.get(t.id) } };
  });
  const subj = new Map(cur.tasks.map((t) => [t.id, t.subjectId]));
  const byDate = new Map<string, Slot[]>();
  for (const e of p.plan_after) {
    if (e.date < today || !subj.has(e.task_id)) continue;
    byDate.set(e.date, [...(byDate.get(e.date) ?? []), { taskId: e.task_id, subjectId: subj.get(e.task_id)!, hours: r2(e.hours) }]);
  }
  const days = [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, slots]) => ({ date, slots }));
  const pins = cur.pins; // 사용자가 고정한 일정은 그대로 둔다(Agent 배분이 고정 시간을 비워 두고 짠다)
  cur.commit("Agent 제안을 적용했어요", { tasks });
  const key = planKey({ subjects: cur.subjects, tasks, availability: cur.availability, logs: cur.logs, pins, today, extraReview: extraReview(side.wrong, side.memos) });
  const at = Date.now();
  useStore.getState().savePlan({ key, days, ai: true, at });
  void schedule;
  return { at, prevAt };
}

/** 데모를 불러와도 되는지: 실제 공부 데이터가 있으면 덮어쓰지 않는다(시연은 npm run demo에서) */
export const hasRealData = () => {
  const st = useStore.getState(), demo = (id: string) => id.startsWith("demo-");
  return st.subjects.some((s) => !s.sample && !demo(s.id)) || st.logs.some((l) => !demo(l.taskId)) || st.materials.some((m) => !demo(m.id));
};
export const DEMO_MODE = process.env.NEXT_PUBLIC_ITERLEAF_DEMO === "1";

/** Agent가 본문을 읽을 수 있게 PDF 글자를 미리 뽑아 둔다 */
export async function ensureTexts(subjectId?: string) {
  const ids = useStore.getState().materials.filter((m) => m.type === "file" && (!subjectId || m.subjectId === subjectId) && !m.text).map((m) => m.id);
  if (ids.length) await fetch("/api/agent-text", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ids }) }).catch(() => undefined);
}

/** 비교 창(ChangesSheet)에 넣을 제안 후 일정 */
export const proposedDays = (p: Proposal, tasks: Task[]) => {
  const subj = new Map(tasks.map((t) => [t.id, t.subjectId]));
  const dates = [...new Set(p.plan_after.map((e) => e.date))].sort();
  return dates.map((date) => ({ date, slots: p.plan_after.filter((e) => e.date === date).map((e) => ({ taskId: e.task_id, subjectId: subj.get(e.task_id) ?? "", hours: r2(e.hours) })) }));
};

// ---------- 시연용 데모 데이터 (가상 과목, 오늘 기준 날짜) ----------
export function loadDemo(today: string, variant: "base" | "relaxed" = "base") {
  const d = (n: number) => addDays(today, n);
  const subjects: Subject[] = [
    { id: "demo-linalg", name: "선형대수", shortName: "선대", examDate: d(3), color: "#cf7a6d", examName: "기말고사" },
    { id: "demo-econ", name: "경제학원론", shortName: "경제", examDate: d(7), color: "#6d8ec3", examName: "기말고사" },
  ];
  const row = (id: string, subjectId: string, title: string, estHours: number, kind: Task["kind"], order: number, doneFraction: number): Task => ({ id, subjectId, title, estHours, kind, order, doneFraction });
  const tasks: Task[] = [
    row("demo-la-1", "demo-linalg", "Ch4 벡터공간", 3, "study", 0, 0.8), row("demo-la-2", "demo-linalg", "Ch5 고윳값·대각화", 4, "study", 1, 0.2),
    row("demo-la-3", "demo-linalg", "행렬식 계산 연습", 2, "practice", 2, 0), row("demo-la-4", "demo-linalg", "최종 복습", 2, "review", 3, 0),
    row("demo-ec-1", "demo-econ", "수요와 공급", 2, "study", 0, 1), row("demo-ec-2", "demo-econ", "시장 실패", 2.5, "study", 1, 0.4),
    row("demo-ec-3", "demo-econ", "그래프 문제 연습", 2, "practice", 2, 0), row("demo-ec-4", "demo-econ", "최종 복습", 1.5, "review", 3, 0),
  ];
  const log = (n: number, taskId: string, hoursSpent: number, fractionDelta: number) => ({ id: uid(), date: d(n), taskId, hoursSpent, fractionDelta });
  const mat = (id: string, subjectId: string, title: string, text: string, ago: number): Material => ({ id, subjectId, title, type: "link", url: "", addedAt: `${d(-ago)}T09:00:00.000Z`, linkedTaskIds: [], text });
  useStore.getState().commit("데모 데이터를 불러왔어요", {
    subjects, tasks, pins: [], savedPlan: undefined, order: {},
    // relaxed: 시간 부족이 없는 같은 학습 상태(침묵·개입 비교용)
    availability: { weekday: 4, weekend: 4, overrides: variant === "relaxed" ? {} : { [d(0)]: { hours: 2, note: "팀 과제" }, [d(1)]: { hours: 2, note: "팀 과제" }, [d(2)]: { hours: 3, note: "" } } },
    logs: [log(-4, "demo-la-1", 2.4, 0.8), log(-3, "demo-la-2", 0.8, 0.2), log(-2, "demo-ec-2", 1, 0.4), log(-1, "demo-ec-1", 2, 1)],
    materials: [
      mat("demo-m-la-notice", "demo-linalg", "기말고사 안내", "시험 범위: Ch4, Ch5. 행렬식 계산은 1문항만 출제. 고윳값·대각화는 3문항 이상 출제 예정.", 6),
      mat("demo-m-la-ch5", "demo-linalg", "Ch5 요약", "n x n 행렬이 대각화 가능 <=> 서로 독립인 고유벡터 n개가 존재. 고윳값이 중복돼도 독립인 고유벡터가 충분하면 대각화 가능. 특성방정식 det(A - λI) = 0.", 6),
      mat("demo-m-ec-notice", "demo-econ", "공지: 시험 범위 변경", "기말 범위에서 '시장 실패' 중 공공재 파트가 추가되었고, 그래프 문제 비중이 40%로 늘었습니다. 최종 복습 시 공공재·외부효과를 우선하세요.", 0),
    ],
  });
  const w = (id: string, subjectId: string, q: string, choices: string[], answer: number, picked: number, box: number, why: string): Wrong => ({ id, subjectId, q, choices, answer, picked, why, box, at: `${d(-2)}T10:00:00.000Z` });
  useSide.setState({
    wrong: [
      w("demo-w1", "demo-linalg", "3x3 행렬의 고유벡터가 3개 독립이면 대각화 가능한가?", ["항상 가능", "항상 불가능", "고윳값에 따라 다름"], 0, 1, 0, "독립인 고유벡터가 n개면 대각화할 수 있다."),
      w("demo-w2", "demo-linalg", "고윳값이 중복되면 대각화가 불가능한가?", ["불가능", "독립 고유벡터가 충분하면 가능"], 1, 0, 0, "중복이어도 고유공간 차원이 충분하면 가능하다."),
      w("demo-w3", "demo-linalg", "R^3의 부분공간 차원이 될 수 없는 값은?", ["0", "3", "4"], 2, 1, 1, "R^3의 부분공간 차원은 0~3."),
      w("demo-w4", "demo-econ", "공공재가 시장에서 과소공급되는 이유는?", ["수요가 없어서", "무임승차 때문에"], 1, 0, 0, "비배제성 때문에 무임승차가 생긴다."),
    ],
  });
}

/** 시연용: 오늘 올라온 선택 자료 (관련 오답이 없는 개념 / 반복 오답이 있는 개념) */
export const DEMO_MATERIALS: { id: string; label: string; m: Omit<Material, "addedAt"> }[] = [
  { id: "demo-m-la-extra", label: "Ch4 보충 읽기자료 올리기", m: { id: "demo-m-la-extra", subjectId: "demo-linalg", title: "Ch4 보충 읽기자료(선택)", type: "link", url: "", linkedTaskIds: [], text: "Ch4 벡터공간 기저·차원 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다." } },
  { id: "demo-m-la-extra2", label: "Ch5 대각화 보충자료 올리기", m: { id: "demo-m-la-extra2", subjectId: "demo-linalg", title: "Ch5 대각화 보충 읽기자료(선택)", type: "link", url: "", linkedTaskIds: [], text: "Ch5 대각화 가능 조건 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다." } },
];
