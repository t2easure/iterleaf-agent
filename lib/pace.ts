import type { ProgressLog, Task } from "./types";
import { t as tr } from "./i18n";

// 내 공부 속도: 이미 한 공부의 실제 기록에서 "이 속도면 항목 전체에 몇 시간"을 구한다.
// '자료로 시간 계산'이 자료의 분량·난이도와 함께 이 값을 근거로 쓴다.
type Log = Pick<ProgressLog, "taskId" | "hoursSpent" | "fractionDelta" | "pageReached">;

export type PaceRow = {
  taskId: string;
  subjectId: string;
  title: string;
  kind: Task["kind"];
  estHours: number;
  donePct: number;
  state: "done" | "doing" | "todo";
  actualHours: number; // 이 항목에 기록된 시간 전부 (진도 없이 시간만 잰 것도 포함)
  timedPct: number; // 시간과 함께 기록된 진도 (%)
  impliedTotal: number | null; // 이 속도면 항목 전체에 걸리는 시간. 시간과 함께 기록된 진도가 25% 이상일 때만 믿는다
  pages?: { materialId: string; start: number; end: number; count: number; done: number }; // done: 본 쪽 수
  minPerPage: number | null;
};

/** 시간 없이 진도만 올린 기록(다 끝냈어요, 직접 수정)은 속도를 알 수 없어 뺀다 */
const MIN_TIMED = 0.25;

export function paceRows(tasks: Task[], logs: Log[]): PaceRow[] {
  return tasks.map((t) => {
    const mine = logs.filter((l) => l.taskId === t.id);
    const actualHours = mine.reduce((a, l) => a + (l.hoursSpent > 0 ? l.hoursSpent : 0), 0);
    const timed = Math.min(1, mine.filter((l) => l.hoursSpent > 0 && l.fractionDelta > 0).reduce((a, l) => a + l.fractionDelta, 0));
    const impliedTotal = timed >= MIN_TIMED && actualHours > 0 ? actualHours / timed : null;
    let pages: PaceRow["pages"];
    if (t.pages) {
      const count = t.pages.end - t.pages.start + 1;
      const reached = mine.filter((l) => l.pageReached != null).map((l) => l.pageReached!);
      const done = t.doneFraction >= 1 ? count : reached.length ? Math.min(count, Math.max(0, Math.max(...reached) - t.pages.start + 1)) : Math.round(t.doneFraction * count);
      pages = { ...t.pages, count, done };
    }
    return {
      taskId: t.id, subjectId: t.subjectId, title: t.title, kind: t.kind, estHours: t.estHours,
      donePct: Math.round(t.doneFraction * 100),
      state: t.doneFraction >= 1 ? "done" : t.doneFraction > 0 || actualHours > 0 ? "doing" : "todo",
      actualHours, timedPct: Math.round(timed * 100), impliedTotal, pages,
      minPerPage: impliedTotal != null && pages && pages.count > 0 ? (impliedTotal * 60) / pages.count : null,
    };
  });
}

export type PaceSum = { tasks: number; ratio: number | null; minPerPage: number | null };
/** 속도를 알 수 있는 항목들의 요약: 기존 예상 대비 실제 배수, 쪽당 평균 시간 */
export function paceSum(rows: PaceRow[]): PaceSum {
  const used = rows.filter((r) => r.impliedTotal != null);
  const implied = used.reduce((a, r) => a + r.impliedTotal!, 0), est = used.reduce((a, r) => a + r.estHours, 0);
  const pg = used.filter((r) => r.pages);
  const pages = pg.reduce((a, r) => a + r.pages!.count, 0);
  return { tasks: used.length, ratio: est > 0 ? implied / est : null, minPerPage: pages > 0 ? (pg.reduce((a, r) => a + r.impliedTotal!, 0) * 60) / pages : null };
}

const h1 = (h: number) => `${Math.round(h * 10) / 10}시간`;
const KIND_KO: Record<Task["kind"], string> = { study: "개념", practice: "문제풀이", review: "복습" };
/** 화면용 한 줄 */
export const paceLine = (s: PaceSum) =>
  !s.tasks ? "" : [s.ratio != null && tr("기존 예상의 {r}배", { r: s.ratio.toFixed(1) }), s.minPerPage != null && tr("쪽당 {m}분", { m: Math.round(s.minPerPage) })].filter(Boolean).join(" · ") + tr(" (항목 {n}개 기준)", { n: s.tasks });

/** Claude에게 줄 실제 기록 설명. docName: 자료 id → 이번 요청에서 부르는 문서 이름 */
export function paceText(p: { subjectId: string; tasks: Task[]; logs: Log[]; docName: (materialId: string) => string | undefined }) {
  const all = paceRows(p.tasks, p.logs);
  const mine = all.filter((r) => r.subjectId === p.subjectId);
  const line = (r: PaceRow) => {
    const pg = r.pages ? ` · ${p.docName(r.pages.materialId) ?? "자료"} p.${r.pages.start}–${r.pages.end} (${r.pages.count}쪽${r.state === "doing" ? ` 중 ${r.pages.done}쪽 봄` : ""})${r.minPerPage != null ? `, 쪽당 약 ${Math.round(r.minPerPage)}분` : ""}` : "";
    const head = `- [${r.taskId}] ${r.title} (${KIND_KO[r.kind]}): `;
    if (r.state === "todo") return `${head}아직 안 함 · 기존 예상 ${h1(r.estHours)}${pg}`;
    const pace = r.impliedTotal != null ? ` → 이 속도면 항목 전체에 약 ${h1(r.impliedTotal)}` : " (시간과 함께 기록된 진도가 적어 속도는 알 수 없음)";
    return `${head}${r.state === "done" ? "끝냄" : `진행 ${r.donePct}%`} · 기존 예상 ${h1(r.estHours)} · 실제 기록 ${h1(r.actualHours)}${pace}${pg}`;
  };
  const sum = (label: string, rows: PaceRow[]) => {
    const s = paceSum(rows);
    if (!s.tasks) return `${label}: 속도를 알 수 있는 기록이 아직 없음`;
    const kinds = (["study", "practice", "review"] as const).map((k) => [k, paceSum(rows.filter((r) => r.kind === k))] as const).filter(([, x]) => x.ratio != null).map(([k, x]) => `${KIND_KO[k]} ${x.ratio!.toFixed(1)}배`);
    return `${label}: 속도를 알 수 있는 항목 ${s.tasks}개${s.ratio != null ? ` · 기존 예상의 ${s.ratio.toFixed(1)}배 걸림` : ""}${s.minPerPage != null ? ` · 쪽당 평균 ${Math.round(s.minPerPage)}분` : ""}${kinds.length > 1 ? ` · 종류별: ${kinds.join(", ")}` : ""}`;
  };
  return [...mine.map(line), sum("이 과목 요약", mine), sum("전체 과목 요약", all)].join("\n");
}
