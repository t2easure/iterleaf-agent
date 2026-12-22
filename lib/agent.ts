// Iterleaf Agent 연결: 앱이 지금 상태를 보내면 Agent(Python Deep Agents)가 근거를 읽고 판단한다.
// 일정 배분 규칙은 앱과 Agent 엔진이 나눠 갖고, 승인된 일정은 기존 'AI 일정' 경로(savedPlan.ai)로 반영해 비교·되돌리기를 그대로 쓴다.
import { addDays, canStudy, daysBetween, hoursFor, planKey, type Schedule, type Slot } from "./scheduler";
import { chapterStats, normName } from "./review";
import { extraReview } from "./session";
import { useSide, type QuizQ, type Wrong } from "./side";
import { uid, useStore } from "./store";
import type { Material, Subject, Task } from "./types";
import { fmtH } from "./format";

export type AgentEvent = { id: string; kind: "exam_shortage" | "material" | "chatter" | "weak_concept" | "exam_eve" | "pace" | "understanding_gap"; text: string; subjectId?: string; material_id?: string; key?: string; related?: AgentEvent[] };
export type Trait = { key: string; subjectId?: string; text: string; evidence: string; known: boolean; basis?: "fact" | "inference" }; // basis: 기록에서 센 사실인지, 사실에서 추론한 것인지
export type PlanItem = { date: string; task_id: string; hours: number };
export type Priority = { task_id: string; level: "high" | "medium" | "low" | "skip"; reason: string };
export type Proposal = {
  kind: "plan" | "review" | "test"; test?: { units: { task_id: string; title: string }[]; count: number; minutes: number }; evidence_labels: { ref: string; label: string }[]; personal_reads?: { ref: string; label: string }[]; observations: string[]; personalization: string; review: { ref: string; question: string }[];
  summary: string; brief: string; evidence: string[]; diff: string[]; cuts: { task_id: string; title: string; minutes: number }[];
  priorities: Priority[]; subject_id: string; plan_before: PlanItem[]; plan_after: PlanItem[];
  protected?: { task_id: string; title: string; request: string }[]; unplaced?: { task_id: string; title: string; minutes: number }[]; tradeoffs?: { task_id: string; title: string; minutes: number; level: string }[];
};

/** LLM이 쓴 문장을 사용자에게 보일 말로: 내부 표기(등급 영어, 항목 id, 근거 ref)와 어색한 표현을 바꾼다 */
export function humanize(text: string, tasks: { id: string; title: string }[]) {
  let s = text.replace(/\s*[(`](?:ref:\s*)?(?:material|wrong|log|trait|memory|schedule|profile|body)[^)`]*[)`]/g, "");
  for (const t of tasks) s = s.replace(new RegExp(`${t.id.replace(/[-]/g, "\\-")}\\s*\\((${t.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})\\)`, "g"), "$1").replaceAll(t.id, t.title);
  return polishText(s
    .replace(/\b(?:high|High)\b(\s*(?:수준|우선순위|등급))?/g, "높은 우선순위").replace(/\b(?:medium|Medium)\b(\s*(?:수준|우선순위|등급))?/g, "보통 우선순위")
    .replace(/\b(?:low|Low)\b(\s*(?:수준|우선순위|등급))?/g, "낮은 우선순위").replace(/\bskip\b/g, "생략")
    .replace(/포기(?:된|한|하고|해|할)?/g, (m) => ({ 포기: "생략", 포기된: "생략한", 포기한: "생략한", 포기하고: "생략하고", 포기해: "생략해", 포기할: "생략할" })[m] ?? "생략")
    .replace(/절감(?:합니다|해요|하고|해)?/g, (m) => ({ 절감: "줄임", 절감합니다: "줄입니다", 절감해요: "줄여요", 절감하고: "줄이고", 절감해: "줄여" })[m] ?? "줄임")
    .replace(/우선순위이라/g, "우선순위라").replace(/우선순위이고/g, "우선순위고")
    .replace(/완전히 맞추지는 못합니다/g, "충분히 반영하기는 어렵습니다")
    .replace(/이번 시험에서 생략된 공부/g, "이번 시험 대비 계획에서 제외한 공부")
    .replace(/\s{2,}/g, " "));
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
export type AgentRecord = { proposal?: "plan" | "review" | "test"; file: string; ts: string; event: string; text?: string; outcome: string; provider: string; purpose: string; tokens: number; gate: string; model: string; subjectId?: string; brief?: string; app_applied?: boolean };

export async function agentApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/agent/${path}`, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Agent 요청을 처리하지 못했어요. (${r.status})`), { offline: !!j.offline, status: r.status });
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
    out.push(...performanceTraits(s, today));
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

// 퀴즈·모의고사 기반 특성의 판단 기준(agent/EVAL.md에 실행 전 고정): 문항이 적으면 한 문제로 정답률이 크게 흔들려 판단을 미룬다
export const PERF = { subjectMin: 10, unitMin: 5, gapPts: 10, highProgress: 0.8, lowProgress: 0.5 };
const pct = (r: number, t: number) => Math.round((r / t) * 100);
/** 퀴즈·모의고사로 본 성취도: 과목·단원 정답률, 모의고사 결과, 진도와 정답률이 어긋나는 단원. 오늘(기준 날짜)까지 푼 문항만 센다 */
export function performanceTraits(s: Subject, today: string): Trait[] {
  const st = useStore.getState(), side = useSide.getState(), out: Trait[] = [];
  const msgs = (side.chats[s.id] ?? []).filter((m) => (m.at ?? "").slice(0, 10) <= today && m.quiz?.length);
  const qs = msgs.flatMap((m) => m.quiz!).filter((q) => q.picked != null);
  const right = qs.filter((q) => q.picked === q.answer).length;
  if (qs.length < PERF.subjectMin) {
    out.push({ key: `quiz-${s.id}`, subjectId: s.id, known: false, basis: "fact", text: `${s.name}: 퀴즈 정답률은 아직 판단할 기록이 부족해요`, evidence: `푼 문항 ${qs.length}개(${PERF.subjectMin}개 미만)` });
    return out;
  }
  const subj = pct(right, qs.length);
  out.push({ key: `quiz-${s.id}`, subjectId: s.id, known: true, basis: "fact", text: `${s.name}: 퀴즈 정답률 ${subj}%`, evidence: `퀴즈·모의고사 ${qs.length}문항 중 ${right}개 정답` });
  const mocks = msgs.filter((m) => m.mock).map((m) => { const q = m.quiz!.filter((x) => x.picked != null); return { r: q.filter((x) => x.picked === x.answer).length, t: q.length, at: m.at.slice(0, 10) }; }).filter((x) => x.t > 0);
  if (mocks.length) {
    const last = mocks.at(-1)!, all = mocks.reduce((a, x) => [a[0] + x.r, a[1] + x.t], [0, 0]);
    out.push({ key: `mock-${s.id}`, subjectId: s.id, known: true, basis: "fact", text: `${s.name}: 모의고사 ${mocks.length}회, 최근 ${last.r}/${last.t}(${pct(last.r, last.t)}%), 전체 ${pct(all[0], all[1])}%`,
      evidence: mocks.slice(-4).map((x) => `${x.at} ${x.r}/${x.t}`).join(", ") });
  }
  const tasks = st.tasks.filter((t) => t.subjectId === s.id);
  const units = chapterStats(tasks, st.materials, qs);
  const openW = chapterStats(tasks, st.materials, side.wrong.filter((w) => w.subjectId === s.id && !(w.box && w.box > 0) && (w.at ?? "").slice(0, 10) <= today));
  const judged = tasks.filter((t) => (units[t.id]?.total ?? 0) >= PERF.unitMin).map((t) => ({ t, ...units[t.id], acc: pct(units[t.id].right, units[t.id].total), ow: openW[t.id]?.total ?? 0 }));
  const thin = tasks.filter((t) => (units[t.id]?.total ?? 0) > 0 && (units[t.id]?.total ?? 0) < PERF.unitMin).length;
  const unitLine = (u: (typeof judged)[number]) => `'${u.t.title}' ${u.total}문항 중 ${u.right}개 정답, 진도 ${Math.round(u.t.doneFraction * 100)}%, 이 단원 미해결 오답 ${u.ow}개`;
  const weak = judged.filter((u) => u.acc <= subj - PERF.gapPts).sort((a, b) => a.acc - b.acc).slice(0, 3);
  for (const u of weak) {
    const gap = u.t.doneFraction >= PERF.highProgress;
    out.push({ key: `unit-weak-${u.t.id}`, subjectId: s.id, known: true, basis: "inference",
      text: gap ? `${s.name} '${u.t.title}': 진도는 ${Math.round(u.t.doneFraction * 100)}%인데 정답률 ${u.acc}%로 과목 평균(${subj}%)보다 낮아요. 아직 이해가 덜 됐을 수 있어요`
        : `${s.name} '${u.t.title}': 정답률 ${u.acc}%로 과목 평균(${subj}%)보다 낮은 단원이에요`, evidence: unitLine(u) });
  }
  const strong = judged.filter((u) => u.t.doneFraction < PERF.lowProgress && u.acc >= subj + PERF.gapPts).sort((a, b) => b.acc - a.acc).slice(0, 2);
  for (const u of strong) out.push({ key: `unit-strong-${u.t.id}`, subjectId: s.id, known: true, basis: "inference",
    text: `${s.name} '${u.t.title}': 진도는 ${Math.round(u.t.doneFraction * 100)}%지만 관련 문제는 이미 ${u.acc}% 맞혀요`, evidence: unitLine(u) });
  if (!judged.length) out.push({ key: `unit-${s.id}`, subjectId: s.id, known: false, basis: "fact", text: `${s.name}: 단원별 정답률은 아직 판단할 기록이 부족해요`, evidence: `단원에 연결된 문항이 ${PERF.unitMin}개 이상인 단원 없음` });
  else if (thin) out.push({ key: `unit-thin-${s.id}`, subjectId: s.id, known: false, basis: "fact", text: `${s.name}: 단원 ${thin}개는 문항이 ${PERF.unitMin}개 미만이라 정답률을 판단하지 않았어요`, evidence: `판단한 단원 ${judged.length}개` });
  return out;
}

/** 문항·오답의 출처 쪽이 어느 단원에 드는지. 출처 자료를 못 찾았거나 가장 좁은 범위의 단원이 둘 이상이면 연결하지 않는다(null) */
function unitOf(tasks: Task[], mats: Material[], q: { page?: number; source?: string }): string | null {
  if (!q.page || !q.source) return null;
  const src = mats.find((m) => normName(q.source!).includes(normName(m.fileName || m.title)) || normName(m.fileName || m.title).includes(normName(q.source!)));
  if (!src) return null;
  const c = tasks.filter((t) => t.pages && t.pages.materialId === src.id && q.page! >= t.pages.start && q.page! <= t.pages.end);
  if (!c.length) return null;
  const w = (t: Task) => t.pages!.end - t.pages!.start, min = Math.min(...c.map(w)), best = c.filter((t) => w(t) === min);
  return best.length === 1 ? best[0].id : null;
}
export type UnitStatus = { task_id: string; title: string; kind: string; progress: number; est_hours: number; spent_hours: number | null; quiz_answered: number; quiz_correct: number; accuracy: number | null; judged: boolean; open_wrong: number };
/** 단원별 학습 상태(사실만): 진도·예상/실제 공부 시간·퀴즈 정답률·미해결 오답. 완료한 단원도 넣는다(공부를 끝냈어도 이해가 덜 됐을 수 있어서).
 *  spent_hours null = 공부 기록 없음(0과 다름), accuracy null = 이 단원에 연결된 문항 없음, judged = 문항 PERF.unitMin(5)개 이상 */
export function unitStatus(subjectId: string, today: string) {
  const st = useStore.getState(), side = useSide.getState();
  const tasks = st.tasks.filter((t) => t.subjectId === subjectId), mats = st.materials.filter((m) => m.subjectId === subjectId);
  const qs = (side.chats[subjectId] ?? []).filter((m) => (m.at ?? "").slice(0, 10) <= today).flatMap((m) => m.quiz ?? []).filter((q) => q.picked != null);
  const open = side.wrong.filter((w) => w.subjectId === subjectId && !(w.box && w.box > 0) && (w.at ?? "").slice(0, 10) <= today);
  const qu = qs.map((q) => ({ q, u: unitOf(tasks, mats, q) })), wu = open.map((w) => unitOf(tasks, mats, w));
  const units: UnitStatus[] = tasks.slice().sort((a, b) => a.order - b.order).map((t) => {
    const mine = qu.filter((x) => x.u === t.id), right = mine.filter((x) => x.q.picked === x.q.answer).length;
    const logs = st.logs.filter((l) => l.taskId === t.id && l.date <= today);
    return { task_id: t.id, title: t.title, kind: t.kind, progress: Math.round(t.doneFraction * 100), est_hours: t.estHours, spent_hours: logs.length ? r2(logs.reduce((a, l) => a + l.hoursSpent, 0)) : null,
      quiz_answered: mine.length, quiz_correct: right, accuracy: mine.length ? pct(right, mine.length) : null, judged: mine.length >= PERF.unitMin, open_wrong: wu.filter((u) => u === t.id).length };
  });
  return { units, subject_accuracy: qs.length ? pct(qs.filter((q) => q.picked === q.answer).length, qs.length) : null, quiz_answered: qs.length,
    unlinked_quiz: qu.filter((x) => !x.u).length, unlinked_open_wrong: wu.filter((u) => !u).length };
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
    unit_status: Object.fromEntries(subjects.map((s) => [s.id, unitStatus(s.id, today)])),
    subjects: subjects.map((s) => ({ id: s.id, name: s.name, examDate: s.examDate, shortageHours: r2(schedule.shortages.filter((x) => x.subjectId === s.id).reduce((a, x) => a + x.hours, 0)) })),
    tasks: st.tasks.filter((t) => ids.has(t.subjectId)).map((t) => ({ id: t.id, subjectId: t.subjectId, title: t.title, kind: t.kind, order: t.order, estHours: t.estHours, doneFraction: t.doneFraction, remainingHours: r2(schedule.remaining[t.id] ?? 0) })),
    default_hours: 0,
    available_hours: available,
    plan: schedule.days.flatMap((d) => d.slots.map((x) => ({ date: d.date, task_id: x.taskId, hours: r2(x.hours) }))),
    pins: st.pins.filter((p) => p.date >= today && ids.has(taskSubject.get(p.taskId) ?? "")).map((p) => ({ date: p.date, task_id: p.taskId, hours: r2(p.hours) })), // 사용자가 고정한 공부: Agent가 옮기거나 지우지 않는다
    study_log: st.logs.filter((l) => ids.has(taskSubject.get(l.taskId) ?? "")).slice(-40).map((l) => ({ date: l.date, task_id: l.taskId, hours: r2(l.hoursSpent), note: `진도 ${Math.round(l.fractionDelta * 100)}%` })),
    wrong_answers: side.wrong.filter((w) => ids.has(w.subjectId)).map((w) => ({ id: w.id, subjectId: w.subjectId, question: w.q, my_answer: w.picked != null ? w.choices[w.picked] ?? "" : "", correct_answer: w.choices[w.answer] ?? "", streak: w.box ?? 0, ...(() => { const u = unitOf(st.tasks.filter((t) => t.subjectId === w.subjectId), st.materials.filter((m) => m.subjectId === w.subjectId), w); return u ? { unit: st.tasks.find((t) => t.id === u)!.title } : {}; })() })),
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
    if (short > 0 && d >= 1 && d <= 7) out.push({ id: `shortage-${s.id}-${key.replace(":", "-")}`, kind: "exam_shortage", subjectId: s.id, key, text: `${s.name} 시험이 ${d}일 남았는데 공부 시간이 ${fmtH(short)} 부족해요.` });
  }
  for (const s of st.subjects.filter((x) => canStudy(x, today))) {
    const d = daysBetween(today, s.examDate), ow = openWrong(s.id).length;
    if (d > 1 && d <= 10 && ow >= 2) out.push({ id: `weak-${s.id}-${ow}`, kind: "weak_concept", subjectId: s.id, key: String(ow), text: `${s.name}에서 아직 못 맞힌 오답이 ${ow}개 있어요.` });
    // 진도는 높은데 문제 풀이 성취도가 낮은 단원(학습 특성과 같은 기준: 과목 문항 10개 이상, 진도 80% 이상, 단원 문항 5개 이상, 과목보다 10%p 이상 낮음)
    if (d >= 1 && d <= 7) {
      const us = unitStatus(s.id, today), sa = us.subject_accuracy;
      const gaps = sa == null || us.quiz_answered < PERF.subjectMin ? [] : us.units.filter((u) => u.judged && u.progress >= PERF.highProgress * 100 && u.accuracy! <= sa - PERF.gapPts);
      if (gaps.length) out.push({ id: `gap-${s.id}-${gaps.map((u) => u.task_id).sort().join("+")}`, kind: "understanding_gap", subjectId: s.id, key: gaps.map((u) => u.task_id).sort().join("+"),
        text: `${s.name}: 진도 ${PERF.highProgress * 100}% 이상인 단원 중 퀴즈 정답률이 과목 평균(${sa}%)보다 낮은 단원이 있어요(${gaps.map((u) => `${u.title} ${u.accuracy}%`).join(", ")}).` });
    }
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

/** 화면에 보이는 문구만 다듬는다. Agent에게 보내는 사건 문장과 학습 특성 문장은 그대로 두고(검증한 입력을 바꾸지 않기 위해), 보여 줄 때만 바꾼다 */
export function polishText(s: string): string {
  return s
    .replace(/^(.+?) 시험이 (\d+)일 남았는데 공부 시간이 (.+?) 부족해요\.$/, "$1 시험까지 $2일 남았어요. 계획한 공부를 마치려면 $3 더 필요해요.")
    .replace(/^(.+?) 시험이 내일이에요\. 아직 못 맞힌 오답이 (\d+)개 남아 있어요\.$/, "$1 시험이 내일이에요. 다시 맞혀야 할 문제가 $2개 남아 있어요.")
    .replace(/^(.+?)에서 아직 못 맞힌 오답이 (\d+)개 있어요\.$/, "$1에서 다시 맞혀야 할 문제가 $2개 있어요.")
    .replace(/^(.+?): 진도 (\d+)% 이상인 단원 중 퀴즈 정답률이 과목 평균\((\d+)%\)보다 낮은 단원이 있어요\((.+)\)\.$/, "$1: 진도가 $2% 이상인데도 정답률이 과목 평균($3%)보다 낮은 단원이 있어요. ($4)")
    .replace(/^(.+?) 공부가 예상보다 (\d+)% 오래 걸리고 있어요\.$/, "$1 공부에 예상보다 $2% 더 많은 시간이 걸려요.")
    .replace(/^(.+?)에 새 자료가 올라왔어요: (.+)$/, "$1에 새 자료가 등록됐어요: $2")
    .replace(/공부 속도는 아직 판단할 기록이 부족해요/g, "공부 속도를 파악하려면 기록이 더 필요해요")
    .replace(/예상보다 약 (\d+)% 오래 걸려요/g, "공부하는 데 예상보다 약 $1% 더 오래 걸려요")
    .replace(/예상보다 약 (\d+)% 빨리 끝내요/g, "예상보다 약 $1% 짧은 시간에 공부를 마쳐요")
    .replace(/예상과 비슷한 속도로 공부해요/g, "예상과 비슷한 속도로 공부하고 있어요")
    .replace(/: 아직 못 맞힌 오답 (\d+)개/g, ": 다시 맞혀야 할 문제 $1개")
    .replace(/최근 7일 공부 가능 시간의 (\d+)%를 실제로 공부했어요/g, "최근 7일간 공부할 수 있었던 시간 중 $1%를 실제 공부에 썼어요")
    .replace(/최근 공부 패턴은 아직 판단할 기록이 부족해요/g, "최근 공부 습관을 파악하려면 기록이 더 필요해요")
    .replace(/퀴즈 정답률은 아직 판단할 기록이 부족해요/g, "퀴즈 정답률을 판단하기에는 풀이 기록이 부족해요")
    .replace(/^([^:\n]+): 퀴즈 정답률 (\d+)%$/, "$1: 퀴즈·모의고사 정답률 $2%")
    .replace(/모의고사 (\d+)회, 최근 (\d+)\/(\d+)\((\d+)%\), 전체 (\d+)%/g, "모의고사 $1회 · 최근 $3문제 중 $2문제 정답($4%) · 전체 정답률 $5%")
    .replace(/진도는 (\d+)%인데 정답률 (\d+)%로 과목 평균\((\d+)%\)보다 낮아요\. 아직 이해가 덜 됐을 수 있어요/g, "진도는 $1%지만 정답률은 $2%로 과목 평균($3%)보다 낮아요. 복습이 필요할 수 있어요")
    .replace(/정답률 (\d+)%로 과목 평균\((\d+)%\)보다 낮은 단원이에요/g, "정답률이 $1%로 과목 평균($2%)보다 낮아요")
    .replace(/진도는 (\d+)%지만 관련 문제는 이미 (\d+)% 맞혀요/g, "진도는 $1%지만 관련 문제는 지금까지 $2% 맞혔어요")
    .replace(/단원별 정답률은 아직 판단할 기록이 부족해요/g, "단원별 정답률을 판단하기에는 풀이 기록이 부족해요")
    .replace(/단원 (\d+)개는 문항이 (\d+)개 미만이라 정답률을 판단하지 않았어요/g, "$1개 단원은 풀이 기록이 $2문제 미만이라 정답률 판단에서 제외했어요")
    .replace(/지난 시험 회고: 계획 (.+?)시간 중 (.+?)시간 공부/g, "지난 시험: 계획 $1시간 · 실제 공부 $2시간")
    .replace(/기록에서 파악한 특성 · /g, "학습 기록 · ")
    .replace(/기억한 요청 · /g, "저장된 요청 · ")
    .replace(/내가 알려 준 목표·습관/g, "직접 입력한 목표와 공부 습관")
    .replace(/일정 · 현재 일정과 남은 시간/g, "일정 · 현재 일정과 남은 공부 시간");
}

/** 결과 문구: 일정 변경과 복습·점검을 구분한다(proposal: 기록에 남은 제안 종류, 모르면 일정 변경으로 본다) */
export function outcomeText(outcome: string, base: Record<string, string>, proposal?: string): string {
  const plan = !proposal || proposal === "plan";
  if (outcome === "applied" && plan) return "학습 일정을 변경했어요";
  if (outcome === "reverted" && plan) return "변경 전 일정으로 되돌렸어요";
  return base[outcome] ?? outcome;
}
/** 도구 호출 이름으로 제안 종류를 안다 */
export const proposalKind = (names: string[]): "plan" | "review" | "test" => (names.includes("propose_test") ? "test" : names.includes("propose_review") ? "review" : "plan");

export const wrongOf = (ref: string) => {
  const [, sid, key] = ref.split(":");
  const list = useSide.getState().wrong.filter((w) => w.subjectId === sid);
  return list.find((w) => w.id === key) ?? (/^\d+$/.test(key) ? list[Number(key)] : undefined); // 오답 id로 찾는다(제안 뒤 목록이 바뀌어도 같은 문제)
};

/** 맞춤 학습 점검 문항: 고른 단원의 기존 문항만 쓴다(새 문제를 만들지 않음). 단원마다 미해결 오답 → 예전에 틀린 적 있는 문항 → 나머지 순서로,
 *  같은 문항(문장 기준)은 한 번만, 단원끼리 번갈아 count개까지. 고른 답·힌트는 지워 새로 풀게 한다 */
export function buildCheckQuiz(subjectId: string, unitIds: string[], count: number, today: string): QuizQ[] {
  const st = useStore.getState(), side = useSide.getState();
  const tasks = st.tasks.filter((t) => t.subjectId === subjectId), mats = st.materials.filter((m) => m.subjectId === subjectId);
  const key = (q: { q: string }) => q.q.normalize("NFC").replace(/\s+/g, " ").trim();
  const open = side.wrong.filter((w) => w.subjectId === subjectId && !(w.box && w.box > 0) && (w.at ?? "").slice(0, 10) <= today);
  const asked = (side.chats[subjectId] ?? []).filter((m) => (m.at ?? "").slice(0, 10) <= today).flatMap((m) => m.quiz ?? []);
  const missed = new Set([...asked.filter((q) => q.picked != null && q.picked !== q.answer), ...side.wrong.filter((w) => w.subjectId === subjectId)].map(key));
  const queues = unitIds.map((u) => {
    const pool = [...open, ...asked].filter((q) => unitOf(tasks, mats, q) === u);
    const rank = (q: QuizQ) => (open.some((w) => key(w) === key(q)) ? 0 : missed.has(key(q)) ? 1 : 2);
    const seen = new Set<string>(), out: QuizQ[] = [];
    for (const q of pool.slice().sort((a, b) => rank(a) - rank(b))) if (!seen.has(key(q))) { seen.add(key(q)); out.push(q); }
    return out;
  });
  const picked: QuizQ[] = [], used = new Set<string>();
  for (let i = 0; picked.length < count && queues.some((q) => q.length > i); i++)
    for (const q of queues) if (q[i] && !used.has(key(q[i])) && picked.length < count) { used.add(key(q[i])); picked.push(q[i]); }
  return picked.map(({ q, choices, answer, why, page, source }) => ({ q, choices, answer, why, page, source }));
}

/** 승인한 제안을 앱에 반영한다.
 *  일정: 포기한 시간은 '이번 시험 제외'(excluded)로 남겨 예상 시간·진도·준비도는 그대로 두고, 날짜 배치는 'AI 일정'으로 저장해 비교·되돌리기를 그대로 쓴다.
 *  복습: 고른 오답을 오늘의 복습에 올린다(이전 복습 날짜는 되돌릴 수 있게 돌려준다) */
export function applyProposal(p: Proposal, today: string, schedule: Schedule): { at?: number; prevAt?: number; prevDue?: Record<string, string | undefined> } {
  if (p.kind === "test" && p.test) { // 맞춤 학습 점검: 승인한 뒤에만 기존 문항으로 만들고 과목 질문 창에 연다(결과는 기존 퀴즈처럼 기록된다)
    const quiz = buildCheckQuiz(p.subject_id, p.test.units.map((u) => u.task_id), p.test.count, today);
    if (!quiz.length) throw new Error("선택한 단원에 다시 풀 수 있는 문제가 없어요.");
    const names = p.test.units.map((u) => u.title).join(", ");
    useSide.getState().push(p.subject_id, { role: "assistant", text: `맞춤 학습 점검: ${names} · ${quiz.length}문제`, quiz, at: new Date().toISOString(), check: { units: p.test.units.map((u) => u.task_id) } });
    useSide.setState({ chatSubject: p.subject_id, chatOpen: true });
    return {};
  }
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
  cur.commit("학습 일정을 변경했어요", { tasks });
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
export function loadDemo(today: string, variant: "base" | "relaxed" | "check" = "base") {
  const d = (n: number) => addDays(today, n);
  if (variant === "check") return loadCheckDemo(today);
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
      // 자료 보기 창(PDF 뷰어·긁어서 물어보기)을 시연할 수 있게 실제 PDF 자료로 둔다. 파일은 public/demo/ch5-summary.pdf(가상 자료), 본문 글은 그대로라 Agent 입력은 같다
      { ...mat("demo-m-la-ch5", "demo-linalg", "Ch5 요약", "n x n 행렬이 대각화 가능 <=> 서로 독립인 고유벡터 n개가 존재. 고윳값이 중복돼도 독립인 고유벡터가 충분하면 대각화 가능. 특성방정식 det(A - λI) = 0.", 6), type: "file", fileName: "Ch5_고윳값_대각화_요약.pdf", mimeType: "application/pdf" },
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

/** 시연 변형 check: 공부 단원은 모두 끝났지만(진도 100%) 퀴즈 성취도가 단원마다 다른 과목. 내일 시험이라 시험 전날 사건이 생긴다(시간 부족 없음).
 *  개발자의 실제 기말고사 기록에서 본 모양을 옮긴 가상 데이터다(문항·수치는 만든 것) */
function loadCheckDemo(today: string) {
  const d = (n: number) => addDays(today, n), sid = "demo-cg", mid = "demo-m-cg-notes";
  const units: [string, string, number, number, [string, string[], number, string][]][] = [ // id, 제목, 시작 쪽, 끝 쪽, 문항(질문, 보기, 정답, 해설)
    ["demo-cg-1", "L1 렌더링 파이프라인", 1, 8, [["정점 셰이더 다음에 오는 고정 단계는?", ["래스터화", "픽셀 셰이더", "출력 병합"], 0, "정점 처리 → 래스터화 → 픽셀 처리 → 출력 병합 순서다."], ["클리핑은 어느 공간에서 하는가?", ["클립 공간", "월드 공간", "화면 공간"], 0, "투영 뒤 동차 클립 공간에서 한다."], ["원근 나눗셈 결과 좌표계는?", ["NDC", "월드", "뷰"], 0, "w로 나누면 정규화 장치 좌표(NDC)가 된다."], ["뷰포트 변환이 하는 일은?", ["NDC를 화면 픽셀 좌표로", "월드를 뷰로", "모델을 월드로"], 0, "NDC를 창 크기에 맞춘 화면 좌표로 옮긴다."], ["후면 제거(back-face culling)의 기준은?", ["삼각형 정점 순서(감김 방향)", "깊이 값", "텍스처 좌표"], 0, "화면에서 본 감김 방향으로 앞·뒷면을 정한다."], ["깊이 버퍼가 쓰이는 단계는?", ["출력 병합", "정점 셰이더", "입력 조립"], 0, "출력 병합에서 깊이 테스트를 한다."]]],
    ["demo-cg-2", "L2 텍스처 매핑", 9, 16, [["축소(minification) 때 계단 현상을 줄이는 방법은?", ["밉맵", "법선 매핑", "깊이 테스트"], 0, "미리 줄여 둔 밉맵 단계에서 샘플링한다."], ["트라이리니어 필터링이 섞는 것은?", ["인접한 두 밉맵 단계", "두 텍스처", "두 광원"], 0, "각 단계의 이중선형 결과를 단계 사이에서 한 번 더 보간한다."], ["밉맵 전체가 원본보다 더 쓰는 메모리는?", ["약 1/3", "약 2배", "약 1/2"], 0, "1/4 + 1/16 + … ≈ 1/3."], ["텍스처 좌표가 [0,1]을 벗어날 때 반복하는 주소 모드는?", ["Wrap", "Clamp", "Border"], 0, "Wrap은 정수 부분을 버려 반복한다."], ["이방성 필터링이 필요한 경우는?", ["비스듬히 본 표면", "정면으로 본 표면", "작은 삼각형"], 0, "한 방향으로만 많이 축소될 때 쓴다."], ["확대(magnification) 때 쓰는 필터는?", ["이중선형", "밉맵", "트라이리니어"], 0, "확대에는 밉맵이 필요 없고 이중선형 보간을 쓴다."]]],
    ["demo-cg-3", "L3 조명", 17, 24, [["퐁 모델의 세 항이 아닌 것은?", ["굴절", "주변광", "난반사"], 0, "주변광·난반사·정반사 세 항이다."], ["난반사 세기는 무엇에 비례하는가?", ["n·l", "r·v", "h·n의 거듭제곱"], 0, "램버트 법칙: 법선과 빛 방향의 내적."], ["정반사 지수가 커지면?", ["하이라이트가 작고 날카로워진다", "더 넓어진다", "색이 바뀐다"], 0, "지수가 클수록 하이라이트가 좁아진다."], ["블린-퐁에서 쓰는 벡터는?", ["하프 벡터 h", "반사 벡터만", "접선 벡터"], 0, "l과 v의 중간인 h를 쓴다."], ["방향광의 l 벡터는?", ["모든 점에서 같다", "점마다 다르다", "시선에 따라 다르다"], 0, "무한히 먼 광원이라 방향이 일정하다."], ["점광원의 감쇠가 따르는 것은?", ["거리", "법선", "텍스처"], 0, "거리에 따라 약해진다."]]],
    ["demo-cg-4", "L4 셰이딩", 25, 32, [["구로 셰이딩은 조명을 어디서 계산하는가?", ["정점", "픽셀", "면 하나에 한 번"], 0, "정점에서 계산하고 색을 보간한다."], ["퐁 셰이딩은 무엇을 보간하는가?", ["법선", "색", "깊이"], 0, "법선을 보간해 픽셀마다 조명을 계산한다."], ["플랫 셰이딩의 특징은?", ["면마다 한 색", "정점마다 다른 색", "픽셀마다 조명"], 0, "면 하나에 한 번 계산한다."], ["구로 셰이딩에서 하이라이트가 사라지는 이유는?", ["정점 사이 색 보간", "깊이 테스트", "밉맵"], 0, "하이라이트가 정점 사이에 있으면 보간으로 묻힌다."], ["법선을 보간한 뒤 꼭 해야 하는 것은?", ["정규화", "투영", "클리핑"], 0, "보간하면 길이가 1이 아니게 된다."], ["픽셀 셰이더에서 조명하는 방식은?", ["퐁 셰이딩", "구로 셰이딩", "플랫 셰이딩"], 0, "픽셀마다 계산한다."]]],
    ["demo-cg-5", "L5 래스터화", 33, 40, [["삼각형 안쪽 판정에 쓰는 것은?", ["에지 함수", "법선", "밉맵"], 0, "세 에지 함수의 부호로 판정한다."], ["무게중심 좌표로 하는 일은?", ["정점 속성 보간", "클리핑", "깊이 쓰기"], 0, "삼각형 안 점의 속성을 보간한다."], ["Top-left 규칙의 목적은?", ["공유 에지 픽셀을 한 번만 그림", "앨리어싱 제거", "깊이 정렬"], 0, "두 삼각형이 공유하는 에지를 중복 없이 그린다."], ["원근 보정 보간이 필요한 이유는?", ["화면 공간 선형 보간이 왜곡되기 때문", "깊이 버퍼 때문", "밉맵 때문"], 0, "1/w로 나눠 보간한 뒤 되돌린다."], ["MSAA가 여러 번 하는 것은?", ["커버리지·깊이 샘플", "픽셀 셰이더 전부", "정점 셰이더"], 0, "셰이딩은 픽셀당 한 번, 샘플은 여러 개."], ["래스터화 결과 단위는?", ["프래그먼트", "정점", "프리미티브"], 0, "픽셀 후보인 프래그먼트가 나온다."]]],
  ];
  const wrongIn = new Set(["demo-cg-2", "demo-cg-4"]); // 진도는 100%지만 정답률이 낮은 단원
  const subject: Subject = { id: sid, name: "컴퓨터 그래픽스", shortName: "그래픽스", examDate: d(1), color: "#7a6dcf", examName: "기말고사" };
  const tasks: Task[] = [...units.map(([id, title, start, end], i) => ({ id, subjectId: sid, title, estHours: 2, kind: "study" as const, order: i, doneFraction: 1, pages: { materialId: mid, start, end } })),
    { id: "demo-cg-6", subjectId: sid, title: "최종 복습", estHours: 2, kind: "review" as const, order: 5, doneFraction: 0 }];
  const quiz: QuizQ[] = [], wrong: Wrong[] = [];
  units.forEach(([id, , start, , qs]) => qs.forEach(([q, choices, answer, why], k) => {
    for (const round of [0, 1]) { // 두 번의 퀴즈에서 같은 단원을 풀었다
      const miss = wrongIn.has(id) ? (k + round) % 2 === 0 || k === 5 : k === 4 && round === 0;
      quiz.push({ q, choices, answer, why, page: start + k, source: "컴퓨터그래픽스_필기본.pdf", picked: miss ? (answer + 1) % choices.length : answer });
    }
    if (wrongIn.has(id) && k < 3) wrong.push({ id: `demo-cg-w-${id}-${k}`, subjectId: sid, q, choices, answer, picked: (answer + 1) % choices.length, why, page: start + k, source: "컴퓨터그래픽스_필기본.pdf", box: 0, at: `${d(-2)}T10:00:00.000Z` });
  }));
  const log = (n: number, taskId: string, hoursSpent: number) => ({ id: uid(), date: d(n), taskId, hoursSpent, fractionDelta: 1 });
  useStore.getState().commit("데모 데이터를 불러왔어요", {
    subjects: [subject], tasks, pins: [], savedPlan: undefined, order: {},
    availability: { weekday: 4, weekend: 4, overrides: {} },
    logs: units.map(([id], i) => log(-6 + i, id, 2)),
    materials: [{ id: mid, subjectId: sid, title: "컴퓨터그래픽스 필기본", fileName: "컴퓨터그래픽스_필기본.pdf", type: "link", url: "", addedAt: `${d(-10)}T09:00:00.000Z`, linkedTaskIds: [], text: "기말고사 범위: L1~L5 전체. 텍스처 매핑의 밉맵·필터링과 셰이딩 방식 비교는 서술형으로 출제." }],
  });
  useSide.setState({ wrong, chats: { [sid]: [
    { role: "assistant", text: "퀴즈 30문제", quiz: quiz.filter((_, i) => i % 2 === 0), at: `${d(-4)}T20:00:00.000Z` },
    { role: "assistant", text: "모의고사 30문제", quiz: quiz.filter((_, i) => i % 2 === 1), at: `${d(-2)}T20:00:00.000Z`, mock: { startedAt: 0, endedAt: 1 } },
  ] } });
}

/** 시연용: 오늘 올라온 선택 자료 (관련 오답이 없는 개념 / 반복 오답이 있는 개념) */
export const DEMO_MATERIALS: { id: string; label: string; m: Omit<Material, "addedAt"> }[] = [
  { id: "demo-m-la-extra", label: "Ch4 보충 자료 등록", m: { id: "demo-m-la-extra", subjectId: "demo-linalg", title: "Ch4 보충 읽기자료(선택)", type: "link", url: "", linkedTaskIds: [], text: "Ch4 벡터공간 기저·차원 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다." } },
  { id: "demo-m-la-extra2", label: "Ch5 대각화 보충 자료 등록", m: { id: "demo-m-la-extra2", subjectId: "demo-linalg", title: "Ch5 대각화 보충 읽기자료(선택)", type: "link", url: "", linkedTaskIds: [], text: "Ch5 대각화 가능 조건 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다." } },
];
