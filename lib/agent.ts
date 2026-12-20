// Iterleaf Agent 연결: 앱이 지금 상태를 보내면 Agent(Python Deep Agents)가 근거를 읽고 판단한다.
// 일정 배분 규칙은 앱과 Agent 엔진이 나눠 갖고, 승인된 일정은 기존 'AI 일정' 경로(savedPlan.ai)로 반영해 비교·되돌리기를 그대로 쓴다.
import { addDays, canStudy, daysBetween, planKey, type Schedule, type Slot } from "./scheduler";
import { extraReview } from "./session";
import { useSide, type Wrong } from "./side";
import { uid, useStore } from "./store";
import type { Material, Subject, Task } from "./types";
import { fmtH } from "./format";

export type AgentEvent = { id: string; kind: "exam_shortage" | "material" | "chatter"; text: string; subjectId?: string; material_id?: string };
export type PlanItem = { date: string; task_id: string; hours: number };
export type Priority = { task_id: string; level: "high" | "medium" | "low" | "skip"; reason: string };
export type Proposal = {
  summary: string; brief: string; evidence: string[]; diff: string[]; cuts: { task_id: string; title: string; minutes: number }[];
  priorities: Priority[]; subject_id: string; plan_before: PlanItem[]; plan_after: PlanItem[];
};
export type RunResult = {
  outcome: string; applied: boolean; final_response_ok: boolean; gate: { act: boolean; reason: string }; provider: string; purpose: string;
  usage: { llm_calls: number; total_tokens: number }; cuts?: Proposal["cuts"]; error?: string; final_message?: string;
  silence?: { reason: string; evidence: string[] } | null;
};
export type RunView = {
  id: string; event_id: string; model: string; status: "running" | "awaiting" | "done" | "error"; steps: { type: string; name?: string }[];
  proposal: Proposal | null; result: RunResult | null; error: string | null; revisions: number; max_revisions: number;
};
export type AgentConfig = { models: { id: string; label: string }[]; profile: { goal: string; habits: string[] }; active_run: string | null };
export type AgentRecord = { file: string; ts: string; event: string; text?: string; outcome: string; provider: string; purpose: string; tokens: number; gate: string; model: string };

export async function agentApi<T>(path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/agent/${path}`, body === undefined ? { cache: "no-store" } : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Agent 오류 (${r.status})`), { offline: !!j.offline });
  return j as T;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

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
    subjects: subjects.map((s) => ({ id: s.id, name: s.name, examDate: s.examDate, shortageHours: r2(schedule.shortages.filter((x) => x.subjectId === s.id).reduce((a, x) => a + x.hours, 0)) })),
    tasks: st.tasks.filter((t) => ids.has(t.subjectId)).map((t) => ({ id: t.id, subjectId: t.subjectId, title: t.title, kind: t.kind, order: t.order, estHours: t.estHours, doneFraction: t.doneFraction, remainingHours: r2(schedule.remaining[t.id] ?? 0) })),
    default_hours: 0,
    available_hours: available,
    plan: schedule.days.flatMap((d) => d.slots.map((x) => ({ date: d.date, task_id: x.taskId, hours: r2(x.hours) }))),
    study_log: st.logs.filter((l) => ids.has(taskSubject.get(l.taskId) ?? "")).slice(-40).map((l) => ({ date: l.date, task_id: l.taskId, hours: r2(l.hoursSpent), note: `진도 ${Math.round(l.fractionDelta * 100)}%` })),
    wrong_answers: side.wrong.filter((w) => ids.has(w.subjectId)).map((w) => ({ subjectId: w.subjectId, question: w.q, my_answer: w.picked != null ? w.choices[w.picked] ?? "" : "", correct_answer: w.choices[w.answer] ?? "", streak: w.box ?? 0 })),
    materials: st.materials.filter((m) => ids.has(m.subjectId)).map((m) => ({ id: m.id, subjectId: m.subjectId, title: m.title, new: daysBetween(m.addedAt.slice(0, 10), today) <= 3, text: m.text ?? "" })),
  };
}

/** 묻지 않아도 Agent가 확인할 일: 시험이 가까운데 시간이 모자란 과목, 최근 올라온 자료 */
export function detectEvents(schedule: Schedule, today: string): AgentEvent[] {
  const st = useStore.getState();
  const out: AgentEvent[] = [];
  for (const s of st.subjects.filter((x) => canStudy(x, today))) {
    const short = schedule.shortages.filter((x) => x.subjectId === s.id).reduce((a, x) => a + x.hours, 0);
    const d = daysBetween(today, s.examDate);
    if (short > 0 && d <= 7) out.push({ id: `shortage-${s.id}-${s.examDate}`, kind: "exam_shortage", subjectId: s.id, text: `${s.name} 시험이 ${d}일 남았는데 공부 시간이 ${fmtH(short)} 부족해요.` });
  }
  for (const m of st.materials) {
    const s = st.subjects.find((x) => x.id === m.subjectId);
    if (s && canStudy(s, today) && daysBetween(m.addedAt.slice(0, 10), today) <= 3) out.push({ id: `material-${m.id}`, kind: "material", subjectId: m.subjectId, material_id: m.id, text: `${s.name}에 새 자료가 올라왔어요: ${m.title}` });
  }
  return out;
}

/** 승인한 제안을 앱 일정으로: 'AI 일정'으로 저장해 바뀐 일정 비교·되돌리기를 그대로 쓴다 */
export function applyProposal(p: Proposal, today: string) {
  const cur = useStore.getState(), side = useSide.getState();
  const subj = new Map(cur.tasks.map((t) => [t.id, t.subjectId]));
  const byDate = new Map<string, Slot[]>();
  for (const e of p.plan_after) {
    if (e.date < today || !subj.has(e.task_id)) continue;
    byDate.set(e.date, [...(byDate.get(e.date) ?? []), { taskId: e.task_id, subjectId: subj.get(e.task_id)!, hours: r2(e.hours) }]);
  }
  const days = [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, slots]) => ({ date, slots }));
  // 앞으로의 고정은 새 일정에 그대로 남은 것만 둔다 (고정이 제안을 되돌리지 않게)
  const pins = cur.pins.filter((x) => x.date < today || days.some((d) => d.date === x.date && d.slots.some((s) => s.taskId === x.taskId)));
  cur.commit("Agent 제안을 적용했어요", { pins });
  const key = planKey({ subjects: cur.subjects, tasks: cur.tasks, availability: cur.availability, logs: cur.logs, pins, today, extraReview: extraReview(side.wrong, side.memos) });
  useStore.getState().savePlan({ key, days, ai: true, at: Date.now() });
}

/** 비교 창(ChangesSheet)에 넣을 제안 후 일정 */
export const proposedDays = (p: Proposal, tasks: Task[]) => {
  const subj = new Map(tasks.map((t) => [t.id, t.subjectId]));
  const dates = [...new Set(p.plan_after.map((e) => e.date))].sort();
  return dates.map((date) => ({ date, slots: p.plan_after.filter((e) => e.date === date).map((e) => ({ taskId: e.task_id, subjectId: subj.get(e.task_id) ?? "", hours: r2(e.hours) })) }));
};

// ---------- 시연용 데모 데이터 (가상 과목, 오늘 기준 날짜) ----------
export function loadDemo(today: string) {
  const d = (n: number) => addDays(today, n);
  const subjects: Subject[] = [
    { id: "linalg", name: "선형대수", shortName: "선대", examDate: d(3), color: "#cf7a6d", examName: "기말고사" },
    { id: "econ", name: "경제학원론", shortName: "경제", examDate: d(7), color: "#6d8ec3", examName: "기말고사" },
  ];
  const row = (id: string, subjectId: string, title: string, estHours: number, kind: Task["kind"], order: number, doneFraction: number): Task => ({ id, subjectId, title, estHours, kind, order, doneFraction });
  const tasks: Task[] = [
    row("la-1", "linalg", "Ch4 벡터공간", 3, "study", 0, 0.8), row("la-2", "linalg", "Ch5 고윳값·대각화", 4, "study", 1, 0.2),
    row("la-3", "linalg", "행렬식 계산 연습", 2, "practice", 2, 0), row("la-4", "linalg", "최종 복습", 2, "review", 3, 0),
    row("ec-1", "econ", "수요와 공급", 2, "study", 0, 1), row("ec-2", "econ", "시장 실패", 2.5, "study", 1, 0.4),
    row("ec-3", "econ", "그래프 문제 연습", 2, "practice", 2, 0), row("ec-4", "econ", "최종 복습", 1.5, "review", 3, 0),
  ];
  const log = (n: number, taskId: string, hoursSpent: number, fractionDelta: number) => ({ id: uid(), date: d(n), taskId, hoursSpent, fractionDelta });
  const mat = (id: string, subjectId: string, title: string, text: string, ago: number): Material => ({ id, subjectId, title, type: "link", url: "", addedAt: `${d(-ago)}T09:00:00.000Z`, linkedTaskIds: [], text });
  useStore.getState().commit("데모 데이터를 불러왔어요", {
    subjects, tasks, pins: [], savedPlan: undefined, order: {},
    availability: { weekday: 4, weekend: 4, overrides: { [d(0)]: { hours: 2, note: "팀 과제" }, [d(1)]: { hours: 2, note: "팀 과제" }, [d(2)]: { hours: 3, note: "" } } },
    logs: [log(-4, "la-1", 2.4, 0.8), log(-3, "la-2", 0.8, 0.2), log(-2, "ec-2", 1, 0.4), log(-1, "ec-1", 2, 1)],
    materials: [
      mat("m-la-notice", "linalg", "기말고사 안내", "시험 범위: Ch4, Ch5. 행렬식 계산은 1문항만 출제. 고윳값·대각화는 3문항 이상 출제 예정.", 6),
      mat("m-la-ch5", "linalg", "Ch5 요약", "n x n 행렬이 대각화 가능 <=> 서로 독립인 고유벡터 n개가 존재. 고윳값이 중복돼도 독립인 고유벡터가 충분하면 대각화 가능. 특성방정식 det(A - λI) = 0.", 6),
      mat("m-ec-notice", "econ", "공지: 시험 범위 변경", "기말 범위에서 '시장 실패' 중 공공재 파트가 추가되었고, 그래프 문제 비중이 40%로 늘었습니다. 최종 복습 시 공공재·외부효과를 우선하세요.", 0),
    ],
  });
  const w = (id: string, subjectId: string, q: string, choices: string[], answer: number, picked: number, box: number, why: string): Wrong => ({ id, subjectId, q, choices, answer, picked, why, box, at: `${d(-2)}T10:00:00.000Z` });
  useSide.setState({
    wrong: [
      w("w1", "linalg", "3x3 행렬의 고유벡터가 3개 독립이면 대각화 가능한가?", ["항상 가능", "항상 불가능", "고윳값에 따라 다름"], 0, 1, 0, "독립인 고유벡터가 n개면 대각화할 수 있다."),
      w("w2", "linalg", "고윳값이 중복되면 대각화가 불가능한가?", ["불가능", "독립 고유벡터가 충분하면 가능"], 1, 0, 0, "중복이어도 고유공간 차원이 충분하면 가능하다."),
      w("w3", "linalg", "R^3의 부분공간 차원이 될 수 없는 값은?", ["0", "3", "4"], 2, 1, 1, "R^3의 부분공간 차원은 0~3."),
      w("w4", "econ", "공공재가 시장에서 과소공급되는 이유는?", ["수요가 없어서", "무임승차 때문에"], 1, 0, 0, "비배제성 때문에 무임승차가 생긴다."),
    ],
  });
}

/** 시연용: 오늘 올라온 선택 자료 (관련 오답이 없는 개념 / 반복 오답이 있는 개념) */
export const DEMO_MATERIALS: { id: string; label: string; m: Omit<Material, "addedAt"> }[] = [
  { id: "m-la-extra", label: "Ch4 보충 읽기자료 올리기", m: { id: "m-la-extra", subjectId: "linalg", title: "Ch4 보충 읽기자료(선택)", type: "link", url: "", linkedTaskIds: [], text: "Ch4 벡터공간 기저·차원 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다." } },
  { id: "m-la-extra2", label: "Ch5 대각화 보충자료 올리기", m: { id: "m-la-extra2", subjectId: "linalg", title: "Ch5 대각화 보충 읽기자료(선택)", type: "link", url: "", linkedTaskIds: [], text: "Ch5 대각화 가능 조건 예제 모음입니다. 선택 자료이며 시험 출제와는 직접 관련이 없습니다." } },
];
