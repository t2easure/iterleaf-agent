import type { Material, ProgressLog, Task } from "./types";
import { seoulToday } from "./scheduler";

/** 공부 항목의 자료: 쪽 범위로 연결된 자료 → 항목에 연결된 첫 자료 */
export function materialFor(task: Task, materials: Material[]) {
  return (task.pages && materials.find((m) => m.id === task.pages!.materialId)) || materials.find((m) => m.type === "file" && m.linkedTaskIds.includes(task.id));
}

/** 이어서 볼 쪽: 지난 기록의 '어디까지 봤어요'에서 이어 (없으면 범위 첫 쪽). except는 계산에서 뺄 기록 */
export function resumePage(task: Task, logs: Pick<ProgressLog, "id" | "taskId" | "pageReached">[], except?: string) {
  if (!task.pages) return undefined;
  const reached = logs.filter((l) => l.taskId === task.id && l.id !== except && l.pageReached != null).map((l) => l.pageReached!);
  if (!reached.length) return task.pages.start;
  return Math.min(task.pages.end, Math.max(task.pages.start, Math.max(...reached)));
}

type QuizMsg = { at?: string; quiz?: { answer: number; picked?: number }[] };
type Prev = { date: string; base?: Record<string, number> };
/** 지금 시험 몫만 세기: 앞 시험(prev)이 있으면 그때 끝나 있던 진행률을 빼고, 그 뒤 날짜의 퀴즈·기록만 쓴다 */
export function examShare(subjectId: string, tasks: Task[], prev?: Prev) {
  const list = tasks.filter((t) => t.subjectId === subjectId);
  const base = (id: string) => Math.min(1, prev?.base?.[id] ?? 0);
  const planned = list.reduce((a, t) => a + t.estHours * (1 - base(t.id)), 0); // 이번 시험에 남아 있던 분량
  const done = list.reduce((a, t) => a + t.estHours * Math.max(0, t.doneFraction - base(t.id)), 0);
  return { list, planned, progress: planned ? done / planned : 0, since: prev?.date };
}
/**
 * 시험 준비도(0~1): 공부 진행률에 퀴즈 정답률을 섞는다.
 * 답한 문제가 3개 미만이면 진행률만 쓴다. 최근 답한 20문제 기준.
 */
export function readiness(subjectId: string, tasks: Task[], chats: Record<string, QuizMsg[]>, prev?: Prev) {
  const { progress, since } = examShare(subjectId, tasks, prev);
  const answered = (chats[subjectId] ?? []).filter((m) => !since || (!!m.at && seoulToday(Date.parse(m.at)) > since)).flatMap((m) => m.quiz ?? []).filter((q) => q.picked !== undefined).slice(-20);
  const acc = answered.length >= 3 ? answered.filter((q) => q.picked === q.answer).length / answered.length : null;
  return { progress, acc, answered: answered.length, score: acc == null ? progress : 0.65 * progress + 0.35 * acc };
}

/** 약한 곳 복습 추가 시간(과목별, 시간): 아직 못 맞힌 오답 2개당 30분 + 메모 3개당 30분, 과목당 최대 2시간 */
export function extraReview(wrong: { subjectId: string }[], memos: { subjectId: string }[]) {
  const out: Record<string, number> = {};
  const ids = new Set([...wrong.map((w) => w.subjectId), ...memos.map((m) => m.subjectId)]);
  for (const id of ids) {
    const w = wrong.filter((x) => x.subjectId === id).length, m = memos.filter((x) => x.subjectId === id).length;
    const h = Math.min(2, 0.5 * Math.ceil(w / 2) + 0.5 * Math.floor(m / 3));
    if (h > 0) out[id] = h;
  }
  return out;
}
