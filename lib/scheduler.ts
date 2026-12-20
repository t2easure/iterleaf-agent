import type { Availability, Pin, ProgressLog, Subject, Task } from "./types";
import { t as tr } from "./i18n";

export type Slot = { taskId: string; subjectId: string; hours: number; pinnedHours?: number };
export type Day = {
  date: string;
  available: number; // 그날 공부 가능 시간
  capacity: number; // 오늘은 이미 기록한 시간을 뺀 값
  slots: Slot[]; // 아직 남은 계획 (오늘 이미 한 공부는 기록으로 따로 본다)
  examSubjectIds: string[];
  focusSubjectIds: string[]; // 다음 날 시험인 과목 (이 날 먼저 공부)
  idle: number;
};
export type Shortage = { subjectId: string; hours: number; reason: string };
export type Schedule = {
  days: Day[];
  shortages: Shortage[];
  notes: string[];
  conflicts: string[]; // 지킬 수 없는 입력(고정 등)과 그 이유. 해당 입력은 일정에 넣지 않는다.
  factors: Record<string, number>;
  remaining: Record<string, number>; // 공부 항목별 남은 예상 시간(속도 보정 포함)
};
export type SavedDays = { days: { date: string; slots: Slot[] }[]; ai?: boolean };
/** ai: AI가 지시대로 짠 일정 (나중에 다시 계산해도 이 배치를 강하게 유지한다), at: 짠 시각 (같은 입력이어도 새 일정으로 바꾸게) */
export type SavedPlan = SavedDays & { key: string; ai?: boolean; at?: number };

/** 배치 규칙 버전: 규칙을 바꾸면 올려서 저장해 둔 일정을 한 번 새로 짜게 한다 (2: 시험 전날은 그 과목만) */
const RULES = 2;
/** 일정을 만든 입력의 지문: 같으면 저장해 둔 일정을 그대로 쓴다 */
export function planKey(i: Omit<ScheduleInput, "baseline" | "locked">) {
  const json = JSON.stringify([
    RULES,
    i.today,
    // 보관하지 않은 과목은 예전 지문 그대로 (저장한 일정 유지). 시험 당일엔 그 과목을 오늘에 넣으므로 지문을 바꿔 새로 짠다
    i.subjects.map((s) => (s.archivedAt ? [s.id, s.examDate, 1] : s.examDate === i.today ? [s.id, s.examDate, s.examDone === i.today ? 3 : 2] : [s.id, s.examDate])),
    i.tasks.map((t) => [t.id, t.subjectId, t.estHours, t.doneFraction, t.order, t.kind, ...(t.excluded ? [t.excluded.hours, t.excluded.examDate] : [])]),
    i.availability,
    (i.pins ?? []).map((p) => [p.taskId, p.date, p.hours]),
    i.logs.map((l) => [l.date, l.taskId, l.hoursSpent, l.fractionDelta]),
    i.extraReview ?? {},
  ]);
  let h = 5381;
  for (let k = 0; k < json.length; k++) h = ((h << 5) + h + json.charCodeAt(k)) | 0;
  return `${json.length}-${h >>> 0}`;
}
export const toSaved = (s: Schedule, key: string): SavedPlan => ({ key, days: s.days.map((d) => ({ date: d.date, slots: d.slots })) });

export type ScheduleInput = {
  subjects: Subject[];
  tasks: Task[];
  availability: Availability;
  logs: ProgressLog[];
  pins?: Pin[];
  today: string;
  extraReview?: Record<string, number>; // 과목별 약한 곳 복습 추가 시간 (오답·메모에서)
  baseline?: SavedDays; // 직전 일정: 여기서 출발하고, 크게 바꾸지 않도록 한다
  locked?: boolean; // 입력이 그대로일 때: 직전 일정을 다시 최적화하지 않고 그대로 쓴다
};

// 날짜는 YYYY-MM-DD 문자열로만 다룬다 (UTC 자정 기준이라 시간대 영향 없음).
export const addDays = (d: string, n: number) => {
  const t = new Date(d + "T00:00:00Z");
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
};
export const weekday = (d: string) => new Date(d + "T00:00:00Z").getUTCDay();
export const isWeekend = (d: string) => [0, 6].includes(weekday(d));
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
/** 공부 날짜 기준의 오늘: 새벽 5시 전까지는 전날로 친다 (밤새 공부한 것도 그날 기록) */
export const DAY_START_HOUR = 5;
// 이 컴퓨터의 시간대 기준 오늘 (이름은 예전 그대로: 처음엔 서울 고정이었다)
export const seoulToday = (now = Date.now()) => new Intl.DateTimeFormat("en-CA").format(new Date(now - DAY_START_HOUR * 3600_000));

/** 아직 공부할 수 있는 과목: 시험 전이거나, 시험 당일인데 아직 시험을 보지 않았다 (시험이 오후면 오전에 공부한다) */
export const canStudy = (s: Subject, today: string) => !s.archivedAt && (s.examDate > today || (s.examDate === today && s.examDone !== today));

export const hoursFor = (a: Availability, d: string) =>
  a.overrides[d]?.hours ?? (isWeekend(d) ? a.weekend : a.weekday);

// 기록이 적을 때 값이 튀지 않도록 K시간만큼 '예상대로'를 섞고, 범위도 묶는다.
const K = 3;
export const FACTOR_RANGE = [0.7, 1.5] as const;
export function speedFactors(subjects: Subject[], tasks: Task[], logs: ProgressLog[]) {
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const out: Record<string, number> = {};
  for (const s of subjects) {
    let spent = 0, est = 0, n = 0;
    for (const l of logs) {
      const t = taskById.get(l.taskId);
      if (t?.subjectId !== s.id || !l.hoursSpent || l.fractionDelta <= 0) continue; // 시간 없는 진도 기록은 제외
      spent += l.hoursSpent;
      est += t.estHours * l.fractionDelta;
      n++;
    }
    const f = n ? (spent + K) / (est + K) : 1;
    out[s.id] = Math.min(FACTOR_RANGE[1], Math.max(FACTOR_RANGE[0], f));
  }
  return out;
}

export const remainingHours = (t: Task, factor: number) => (t.estHours * factor + (t.extraHours ?? 0)) * Math.max(0, 1 - t.doneFraction);

/** 남은 공부가 hours가 되려면 더할 시간(extraHours). 속도 보정은 그대로 둔다 */
export function extraForRemaining(t: Task, hours: number, factor: number): number {
  const left = Math.max(0, 1 - t.doneFraction);
  return left ? Math.max(0, Math.round((hours / left - t.estHours * factor) * 1000) / 1000) : t.extraHours ?? 0;
}
// 시간은 30분 정수 단위로만 계산한다. 속도 보정으로 생기는 몇 분 차이(1.0014시간 등)는 무시한다.
export const units = (h: number) => Math.max(0, Math.ceil(h * 2 - 0.1));

/** 과목 안 공부 순서 = 사용자가 정한 순서(order). 앞 항목이 끝나기 전에 뒤 항목을 하지 않는다. */
export const orderedTasks = (tasks: Task[], subjectId: string) =>
  tasks.filter((t) => t.subjectId === subjectId).sort((a, b) => a.order - b.order);

type Strategy = "baseline" | "target" | "exam" | "plain"; // 초기 일정: 직전 일정에서 / 목표일 순 / 시험일 순 / 복습 미리 확보 없이

/** 시험 며칠 전까지 끝내면 좋은지: 개념 3일 전, 문제풀이 2일 전, 복습 전날 */
const TARGET: Record<Task["kind"], number> = { study: 3, practice: 2, review: 1 };

// ---------- 문제 표현 (모든 시간은 30분 단위 정수) ----------
type Problem = {
  N: number;
  dates: string[];
  cap: number[];
  free: number[];
  weekend: boolean[];
  examDay: boolean[];
  eveOf: number[][]; // 이 날이 시험 전날인 과목들
  T: number;
  taskIds: string[];
  tSub: number[];
  tKind: Task["kind"][];
  subTasks: number[][]; // 과목별 공부 항목 (순서대로)
  ex: number[]; // 과목별 시험일 인덱스 (이 날 전까지만 공부)
  need: number[];
  x: number[][]; // [day][task]
  pin: number[][];
  base?: number[][]; // 직전 일정 [day][task]
  baseAI?: boolean;
};

const subjectsOn = (P: Problem, i: number) => {
  const s = new Set<number>();
  for (let t = 0; t < P.T; t++) if (P.x[i][t]) s.add(P.tSub[t]);
  return s;
};
const put = (P: Problem, i: number, t: number, u: number) => {
  P.x[i][t] += u;
  P.free[i] -= u;
  P.need[t] -= u;
};

/** 순서 확인: 이 과목에서 앞 항목의 마지막 날 ≤ 뒤 항목의 첫날 (고정한 분량은 사용자가 정한 것이라 제외) */
function orderOk(P: Problem, s: number) {
  let maxPrev = -1;
  for (const t of P.subTasks[s]) {
    let lo = Infinity, hi = -1;
    for (let i = 0; i < P.N; i++) if (P.x[i][t] - P.pin[i][t] > 0) { if (i < lo) lo = i; hi = i; }
    if (hi < 0) continue;
    if (lo < maxPrev) return false;
    if (hi > maxPrev) maxPrev = hi;
  }
  return true;
}

// ---------- 평가 (작을수록 좋은 일정). 지켜야 하는 조건은 이동할 때 미리 걸러서 여기엔 들어오지 않는다. ----------
const W = {
  studyLate: 6, // 개념 공부를 시험 이틀 안에 하면 (30분당)
  reviewEarly: 1.2, // 복습이 시험 이틀 전보다 이르면 (30분·하루당)
  practiceEarly: 0.4, // 문제풀이가 시험 6일 전보다 이르면 (30분·하루당)
  gap: 1.5, // 같은 과목을 쉬는 날이 3일 이상 이어지면 (초과 하루당)
  idleWithWork: 1.5, // 이 날 할 수 있던 공부가 뒤로 밀려 있는데 비워 둔 30분당 (주말은 1.5배)
  idleSquare: 0.2, // 위 빈 시간의 제곱 (30분 단위): 7일엔 0시간, 13일엔 8시간처럼 몰리지 않게
  idleWeekend: 0.3, // 그 밖의 주말 빈 시간 (평일보다 주말을 먼저 채우도록)
  weekendOneSubject: 2.5, // 주말 5시간 이상을 한 과목만
  piece: 1.2, // 한 항목을 여러 날로 나누면 (조각당)
  halfPiece: 2.5, // 30분짜리 조각
  twoSubjectsWeekday: 0.2,
  eveMissing: 6, // 시험 전날에 그 과목이 없으면
  eveOther: 5, // 시험 전날에 다른 과목을 넣으면 (30분당). 빈 시간보다 훨씬 비싸서, 다른 날에 넣을 자리가 없을 때만 끼운다
  stable: 0.4, // 직전 일정과 달라진 30분당
  stableAI: 4, // 직전 일정이 AI가 지시대로 짠 것이면 (규칙 벌점보다 커서 웬만하면 그대로 둔다)
  reviewNotEve: 0.3, // 복습이 전날이 아니라 이틀 전이면 (30분당)
};

function taskCost(P: Problem, t: number) {
  const s = P.tSub[t], k = P.tKind[t], ex = P.ex[s];
  let c = 0, pieces = 0;
  for (let i = 0; i < P.N; i++) {
    const u = P.x[i][t];
    if (!u) continue;
    pieces++;
    const dbe = ex - i; // 시험까지 남은 날
    if (k === "study" && dbe <= 2) c += W.studyLate * u;
    if (k === "review" && dbe > 2) c += W.reviewEarly * u * (dbe - 2);
    if (k === "review" && dbe === 2) c += W.reviewNotEve * u;
    if (k === "practice" && dbe > 6) c += W.practiceEarly * u * (dbe - 6);
    if (u === 1) c += W.halfPiece;
  }
  if (pieces > 1) c += W.piece * (pieces - 1);
  if (P.base) for (let i = 0; i < P.N; i++) c += (P.baseAI ? W.stableAI : W.stable) * Math.abs(P.x[i][t] - P.base[i][t]);
  return c;
}
function dayCost(P: Problem, i: number) {
  const subs = subjectsOn(P, i);
  let c = P.weekend[i] ? P.free[i] * W.idleWeekend : 0;
  if (P.weekend[i] && subs.size === 1 && P.cap[i] - P.free[i] >= 10) c += W.weekendOneSubject;
  if (!P.weekend[i] && subs.size === 2) c += W.twoSubjectsWeekday;
  for (const s of P.eveOf[i]) if (!subs.has(s)) c += W.eveMissing;
  if (P.eveOf[i].length) for (let t = 0; t < P.T; t++) if (P.x[i][t] && !P.eveOf[i].includes(P.tSub[t])) c += W.eveOther * P.x[i][t];
  return c;
}
function subjCost(P: Problem, s: number) {
  let c = 0, last = -1;
  for (let i = 0; i < P.ex[s]; i++) {
    let on = false;
    for (const t of P.subTasks[s]) if (P.x[i][t]) { on = true; break; }
    if (!on) continue;
    if (last >= 0 && i - last - 1 > 2) c += W.gap * (i - last - 1 - 2);
    last = i;
  }
  // 마지막 공부와 시험 사이의 공백도 센다
  if (last >= 0 && P.ex[s] - last - 1 > 2) c += W.gap * (P.ex[s] - last - 1 - 2);
  return c;
}

/** 공부가 남았는데 비운 시간: i일에 빈 시간이 있고, i일에 할 수 있던(시험 전인) 공부가 i일 뒤에 놓여 있으면 */
function idleCost(P: Problem) {
  let c = 0, later = 0;
  const laterBy = new Array(P.N).fill(0);
  for (let i = P.N - 1; i >= 0; i--) {
    laterBy[i] = later;
    for (let t = 0; t < P.T; t++) if (P.x[i][t] - P.pin[i][t] > 0) later += P.x[i][t] - P.pin[i][t];
  }
  for (let i = 0; i < P.N; i++) {
    if (!P.free[i]) continue;
    // i일에 할 수 있는 공부만 센다 (그 과목 시험이 i일 뒤)
    let w = 0;
    for (let j = i + 1; j < P.N && w < P.free[i]; j++)
      for (let t = 0; t < P.T; t++) if (P.ex[P.tSub[t]] > i) w += P.x[j][t] - P.pin[j][t];
    const idle = Math.min(P.free[i], w);
    // 한 날에 몰린 빈 시간일수록 비싸게(제곱): 남는 시간이 하루에 몰리지 않고 여러 날의 작은 여유로 나뉜다
    c += idle * W.idleWithWork * (P.weekend[i] ? 1.5 : 1) + idle * idle * W.idleSquare;
  }
  return c;
}

function totalCost(P: Problem) {
  let c = idleCost(P);
  for (let t = 0; t < P.T; t++) c += taskCost(P, t);
  for (let i = 0; i < P.N; i++) c += dayCost(P, i);
  for (let s = 0; s < P.subTasks.length; s++) c += subjCost(P, s);
  return c + P.need.reduce((a, n) => a + n, 0) * 1000; // 못 넣은 분량은 무엇보다 나쁘다
}

/** 조각 하나를 옮기거나 두 조각을 맞바꿔 보며 평가가 좋아지는 것만 남긴다 (결정적: 같은 입력이면 같은 결과). */
function improve(P: Problem) {
  const S = P.subTasks.length;
  const tc = [...Array(P.T)].map((_, t) => taskCost(P, t));
  const dc = [...Array(P.N)].map((_, i) => dayCost(P, i));
  const sc = [...Array(S)].map((_, s) => subjCost(P, s));
  let ic = idleCost(P);
  const movable = (i: number, t: number) => P.x[i][t] - P.pin[i][t];
  const fits = (i: number, s: number) => {
    const subs = subjectsOn(P, i);
    return subs.has(s) || subs.size < 2;
  };
  // 옮기기: 할 수 없는 이동(용량·시험 뒤·하루 2과목·순서)은 시도하지 않는다
  const tryMove = (t: number, a: number, b: number, m: number) => {
    const s = P.tSub[t];
    if (b >= P.ex[s] || P.free[b] < m || !fits(b, s)) return false;
    const before = tc[t] + dc[a] + dc[b] + sc[s] + ic;
    P.x[a][t] -= m; P.free[a] += m; P.x[b][t] += m; P.free[b] -= m;
    if (orderOk(P, s)) {
      const nt = taskCost(P, t), na = dayCost(P, a), nb = dayCost(P, b), ns = subjCost(P, s), ni = idleCost(P);
      if (nt + na + nb + ns + ni < before - 1e-9) { tc[t] = nt; dc[a] = na; dc[b] = nb; sc[s] = ns; ic = ni; return true; }
    }
    P.x[b][t] -= m; P.free[b] += m; P.x[a][t] += m; P.free[a] -= m;
    return false;
  };
  const trySwap = (t1: number, a: number, t2: number, b: number, m: number) => {
    const s1 = P.tSub[t1], s2 = P.tSub[t2];
    if (a === b || t1 === t2 || b >= P.ex[s1] || a >= P.ex[s2]) return false;
    const before = tc[t1] + tc[t2] + dc[a] + dc[b] + sc[s1] + (s2 !== s1 ? sc[s2] : 0) + ic;
    P.x[a][t1] -= m; P.x[b][t1] += m; P.x[b][t2] -= m; P.x[a][t2] += m;
    const ok = subjectsOn(P, a).size <= 2 && subjectsOn(P, b).size <= 2 && orderOk(P, s1) && (s2 === s1 || orderOk(P, s2));
    if (ok) {
      const n1 = taskCost(P, t1), n2 = taskCost(P, t2), na = dayCost(P, a), nb = dayCost(P, b), ns1 = subjCost(P, s1), ns2 = s2 !== s1 ? subjCost(P, s2) : 0, ni = idleCost(P);
      if (n1 + n2 + na + nb + ns1 + ns2 + ni < before - 1e-9) {
        tc[t1] = n1; tc[t2] = n2; dc[a] = na; dc[b] = nb; sc[s1] = ns1; if (s2 !== s1) sc[s2] = ns2; ic = ni;
        return true;
      }
    }
    P.x[a][t2] -= m; P.x[b][t2] += m; P.x[b][t1] -= m; P.x[a][t1] += m;
    return false;
  };

  for (let pass = 0; pass < 30; pass++) {
    let improved = false;
    for (let t = 0; t < P.T; t++)
      for (let a = 0; a < P.N; a++) {
        const mv = movable(a, t);
        if (!mv) continue;
        for (let b = 0; b < P.N && movable(a, t) > 0; b++) {
          if (b === a) continue;
          for (const m of [...new Set([movable(a, t), 2, 1])].filter((m) => m > 0 && m <= movable(a, t)))
            if (tryMove(t, a, b, m)) { improved = true; break; }
        }
      }
    const pieces: [number, number][] = [];
    for (let i = 0; i < P.N; i++) for (let t = 0; t < P.T; t++) if (movable(i, t) > 0) pieces.push([t, i]);
    for (let p = 0; p < pieces.length; p++)
      for (let q = p + 1; q < pieces.length; q++) {
        const [t1, a] = pieces[p], [t2, b] = pieces[q];
        for (const m of [2, 1]) if (movable(a, t1) >= m && movable(b, t2) >= m && trySwap(t1, a, t2, b, m)) { improved = true; break; }
      }
    if (!improved) break;
  }
}

export function buildSchedule(input: ScheduleInput): Schedule {
  const { subjects, tasks, availability, logs, today } = input;
  const pins = input.pins ?? [];
  const factors = speedFactors(subjects, tasks, logs);
  const remaining: Record<string, number> = {};
  for (const t of tasks) remaining[t.id] = remainingHours(t, factors[t.subjectId] ?? 1);
  // 약한 곳 복습: 오답·메모가 쌓인 과목은 마지막 복습 항목에 시간을 더한다 (복습 항목이 없으면 넣지 않음)
  const extraNotes: string[] = [];
  for (const [sid, h] of Object.entries(input.extraReview ?? {})) {
    const s = subjects.find((x) => x.id === sid);
    const rv = orderedTasks(tasks, sid).filter((t) => t.kind === "review" && t.doneFraction < 1).at(-1);
    if (!s || !canStudy(s, today) || !rv || !(h > 0)) continue;
    remaining[rv.id] += h;
    extraNotes.push(tr("{sub} 오답·메모가 쌓여 '{title}'에 {h}시간을 더 넣었어요.", { sub: s.shortName, title: rv.title, h }));
  }
  // 이번 시험에서 빼기로 한 공부는 일정에서만 뺀다 (예상 시간·진도·준비도는 그대로)
  for (const t of tasks) {
    const ex = t.excluded, s = subjects.find((x) => x.id === t.subjectId);
    if (ex && s && ex.examDate === s.examDate) remaining[t.id] = Math.max(0, remaining[t.id] - ex.hours);
  }

  // 시험이 지난 과목, 지난 학기로 보관한 과목은 더 배치하지 않는다.
  // 시험이 오늘인 과목은 '시험 끝났어요'를 누르기 전까지 오늘에만 넣는다 (앞날의 시험 당일에는 미리 넣지 않는다)
  const subs = subjects.filter((s) => canStudy(s, today)).sort((a, b) => a.examDate.localeCompare(b.examDate));
  const lastExam = subs.at(-1)?.examDate ?? today;
  const dates: string[] = [];
  for (let d = today; d <= lastExam; d = addDays(d, 1)) dates.push(d);
  const N = dates.length;
  const idx = new Map(dates.map((d, i) => [d, i]));
  const loggedToday = logs.filter((l) => l.date === today).reduce((a, l) => a + l.hoursSpent, 0);
  const available = dates.map((d) => hoursFor(availability, d));
  const capacity = available.map((h, i) => Math.max(0, h - (i === 0 ? loggedToday : 0)));
  const cap = capacity.map((h) => Math.floor(h * 2 + 1e-9));

  const list = subs.map((s) => orderedTasks(tasks, s.id));
  const flat = list.flat();
  const tIndex = new Map(flat.map((t, i) => [t.id, i]));
  const short = (id: string) => subjects.find((s) => s.id === id)?.shortName ?? id;
  const md = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  const notes: string[] = [...extraNotes];
  let pinConflicts: string[] = [];
  const make = (strategy: Strategy): Problem => {
  pinConflicts = [];
  const P: Problem = {
    N, dates, cap, free: [...cap],
    weekend: dates.map(isWeekend),
    examDay: dates.map((d) => subjects.some((s) => s.examDate === d)),
    eveOf: dates.map((d) => subs.map((s, si) => (addDays(s.examDate, -1) === d && orderedTasks(tasks, s.id).some((t) => units(remaining[t.id]) > 0) ? si : -1)).filter((x) => x >= 0)),
    T: flat.length,
    taskIds: flat.map((t) => t.id),
    tSub: flat.map((t) => subs.findIndex((s) => s.id === t.subjectId)),
    tKind: flat.map((t) => t.kind),
    subTasks: list.map((l) => l.map((t) => tIndex.get(t.id)!)),
    ex: subs.map((s) => idx.get(s.examDate)! + (s.examDate === today ? 1 : 0)), // 오늘이 시험이면 오늘까지
    need: flat.map((t) => units(remaining[t.id])),
    x: dates.map(() => flat.map(() => 0)),
    pin: dates.map(() => flat.map(() => 0)),
    baseAI: !!input.baseline?.ai,
    base: input.baseline && dates.map((d) => {
      const day = input.baseline!.days.find((x) => x.date === d);
      return flat.map((t) => units(day?.slots.find((x) => x.taskId === t.id)?.hours ?? 0));
    }),
  };
  const fits = (i: number, s: number) => { const on = subjectsOn(P, i); return on.has(s) || on.size < 2; };

  // 1) 고정한 일정 (오늘 이후 모든 날짜). 지킬 수 없는 고정은 넣지 않고 이유를 남긴다.
  const seen = new Set<string>();
  for (const p of [...pins].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    if (typeof p.date !== "string" || p.date < today) continue; // 지난 고정은 기록이 대신한다
    const task = tasks.find((x) => x.id === p.taskId);
    const sub = subjects.find((x) => x.id === task?.subjectId);
    const what = task ? `${sub?.shortName ?? ""} '${task.title}'` : tr("없는 공부 항목");
    if (sub?.archivedAt) continue; // 보관한 과목의 고정은 지우지 않고 쉬게 둔다 (복원하면 다시 쓰임)
    if (!task || !sub) { pinConflicts.push(tr("{date} 고정: 공부 항목을 찾을 수 없어 넣지 않았어요.", { date: md(p.date) })); continue; }
    if (p.date >= sub.examDate && !(p.date === today && canStudy(sub, today))) { pinConflicts.push(tr("{date} {what} 고정: {sub} 시험({exam}) 당일이나 그 뒤라 넣지 않았어요.", { date: md(p.date), what, sub: sub.shortName, exam: md(sub.examDate) })); continue; }
    if (!(p.hours > 0) || !Number.isFinite(p.hours)) { pinConflicts.push(tr("{date} {what} 고정: 시간이 올바르지 않아 넣지 않았어요.", { date: md(p.date), what })); continue; }
    if (seen.has(p.date + p.taskId)) { pinConflicts.push(tr("{date} {what} 고정이 두 번 있어 하나만 넣었어요.", { date: md(p.date), what })); continue; }
    seen.add(p.date + p.taskId);
    const i = idx.get(p.date), t = tIndex.get(p.taskId);
    if (i === undefined || t === undefined) continue;
    // 사용자가 직접 정한 것(고정·옮기기·시간 입력)은 공부 가능 시간이나 하루 과목 수로 자르지 않는다.
    // 공부 가능 시간은 나머지를 자동으로 배분할 때만 쓰고, 고정이 넘치면 그날 용량을 그만큼 늘린다
    const done = p.date === today ? logs.filter((l) => l.date === today && l.taskId === p.taskId).reduce((a, l) => a + l.hoursSpent, 0) : 0;
    const want = Math.min(units(p.hours - done), P.need[t]);
    if (want > P.free[i]) { const add = want - P.free[i]; P.cap[i] += add; P.free[i] += add; capacity[i] += add / 2; }
    if (want > 0) { put(P, i, t, want); P.pin[i][t] += want; }
  }

  // 직전 일정에서 출발: 그대로 둘 수 있는 만큼 먼저 넣는다 (용량·하루 2과목·순서를 지키는 범위)
  if (strategy === "baseline" && P.base)
    for (let i = 0; i < N; i++)
      for (let t = 0; t < P.T; t++) {
        const u = Math.min(P.base[i][t], P.need[t], P.free[i]);
        if (u <= 0 || i >= P.ex[P.tSub[t]] || !fits(i, P.tSub[t])) continue;
        put(P, i, t, u);
        if (!orderOk(P, P.tSub[t])) { P.x[i][t] -= u; P.free[i] += u; P.need[t] += u; }
      }

  // AI가 지시대로 짠 날에는 남은 공부를 끼워 넣지 않는다 (예: "토요일은 경제만"). 자리가 없으면 부족 경고로 알린다
  const aiDays = strategy === "baseline" && P.baseAI && input.locked && input.baseline ? dates.map((d) => input.baseline!.days.some((x) => x.date === d)) : [];
  const held = aiDays.map((on, i) => (on ? P.free[i] : 0));
  aiDays.forEach((on, i) => { if (on) P.free[i] = 0; });

  // 2) 복습은 시험 전날 → 이틀 전에 먼저 확보 (뒤 항목부터 거꾸로)
  if (strategy !== "plain") for (let s = 0; s < subs.length; s++) {
    for (const i of [P.ex[s] - 1, P.ex[s] - 2]) {
      if (i < 0 || !fits(i, s)) continue;
      for (let j = P.subTasks[s].length - 1; j >= 0 && P.free[i] > 0; j--) {
        const t = P.subTasks[s][j];
        if (!P.need[t]) continue;
        if (P.tKind[t] !== "review") break;
        const take = P.need[t] <= P.free[i] ? P.need[t] : (P.need[t] - P.free[i]) % 2 === 0 ? P.free[i] : P.free[i] - 1;
        if (take > 0) put(P, i, t, take);
        if (P.need[t]) break;
      }
    }
  }

  // 3) 나머지는 오늘부터 목표일(개념 3일 전·문제풀이 2일 전·복습 전날)이 빠른 순으로 채운다
  const minDayOfLater = (t: number) => {
    const s = P.tSub[t], L = P.subTasks[s];
    let m = Infinity;
    for (const u of L.slice(L.indexOf(t) + 1)) for (let i = 0; i < P.N; i++) if (P.x[i][u] - P.pin[i][u] > 0 && i < m) m = i;
    return m;
  };
  // 앞 순서 항목이 이미 놓인 마지막 날 (직전 일정에서 출발할 때, 새 항목이 앞 항목보다 먼저 가지 않도록)
  const maxDayOfEarlier = (t: number) => {
    const s = P.tSub[t], L = P.subTasks[s];
    let m = -1;
    for (const u of L.slice(0, L.indexOf(t))) for (let i = P.N - 1; i > m; i--) if (P.x[i][u] - P.pin[i][u] > 0) { m = i; break; }
    return m;
  };
  for (let i = 0; i < N; i++) {
    for (;;) {
      const cands: { s: number; t: number; b: number; target: number }[] = [];
      for (let s = 0; s < subs.length; s++) {
        if (i >= P.ex[s] || !fits(i, s)) continue;
        const t = P.subTasks[s].find((u) => P.need[u] > 0);
        if (t === undefined || i > minDayOfLater(t) || i < maxDayOfEarlier(t)) continue;
        const b = Math.min(P.need[t] >= 2 ? 2 : 1, P.free[i]);
        if (b > 0) cands.push({ s, t, b, target: strategy === "exam" ? P.ex[s] : P.ex[s] - TARGET[P.tKind[t]] });
      }
      if (!cands.length) break;
      const on = subjectsOn(P, i);
      cands.sort((a, b) => a.target - b.target || (on.has(b.s) ? 1 : 0) - (on.has(a.s) ? 1 : 0) || a.s - b.s);
      put(P, i, cands[0].t, cands[0].b);
    }
  }
  // 앞에서 못 넣은 분량(순서 때문에 막힌 것 등)은 시험 전 빈 곳 아무 데나 순서를 지키며 넣는다
  for (let t = 0; t < P.T; t++) {
    const s = P.tSub[t];
    for (let i = 0; i < P.ex[s] && P.need[t] > 0; i++) {
      if (!P.free[i] || !fits(i, s)) continue;
      const u = Math.min(P.need[t], P.free[i]);
      put(P, i, t, u);
      if (!orderOk(P, s)) { P.x[i][t] -= u; P.free[i] += u; P.need[t] += u; }
    }
  }

  held.forEach((h, i) => { if (aiDays[i]) P.free[i] += h; });

  // 4) 날짜 간 이동·교환으로 다듬기 (저장된 일정을 그대로 쓸 때는 건너뛴다)
  if (!(input.locked && strategy === "baseline")) improve(P);
  return P;
  };
  // 초기 일정을 몇 가지 기준으로 만들어 각각 다듬고, 평가가 가장 좋은 것을 쓴다 (같은 입력이면 같은 결과)
  const strategies: Strategy[] = input.baseline ? (input.locked ? ["baseline"] : ["baseline", "target", "exam", "plain"]) : ["target", "exam", "plain"];
  const P = strategies.map(make).reduce((best, p) => (totalCost(p) < totalCost(best) - 1e-9 ? p : best));
  // (고정 충돌 메시지는 모든 전략에서 같다: 고정을 가장 먼저 넣기 때문)


  // 5) 결과
  const shortages: Shortage[] = [];
  subs.forEach((s, si) => {
    const left = P.subTasks[si].reduce((a, t) => a + P.need[t], 0);
    if (!left) return;
    let capU = 0, dem = 0;
    for (let k = 0; k < P.ex[si]; k++) capU += cap[k];
    subs.forEach((x, xi) => { if (x.examDate <= s.examDate) dem += P.subTasks[xi].reduce((a, t) => a + units(remaining[P.taskIds[t]]), 0); });
    shortages.push({
      subjectId: s.id,
      hours: left / 2,
      reason: dem > capU ? tr("시험 전까지 공부 가능 시간이 {h}시간 모자라요.", { h: (dem - capU) / 2 }) : tr("하루 2과목, 고정 일정 때문에 넣을 날이 없어요."),
    });
  });
  subs.forEach((s, si) => {
    const late = P.subTasks[si].filter((t) => P.tKind[t] === "study").reduce((a, t) => a + P.x[P.ex[si] - 1]?.[t] + (P.x[P.ex[si] - 2]?.[t] ?? 0), 0);
    if (late > 0) notes.push(tr("{sub} 개념 공부 {h}시간이 시험 이틀 안에 들어갔어요. 그 전까지 시간이 모자라요.", { sub: short(s.id), h: late / 2 }));
  });

  const rank = new Map(subs.map((s, i) => [s.id, i]));
  const days: Day[] = dates.map((date, i) => {
    const slots: Slot[] = [];
    for (let t = 0; t < P.T; t++) {
      if (!P.x[i][t]) continue;
      slots.push({ taskId: P.taskIds[t], subjectId: subs[P.tSub[t]].id, hours: P.x[i][t] / 2, ...(P.pin[i][t] && { pinnedHours: P.pin[i][t] / 2 }) });
    }
    const pinnedSub = new Set(slots.filter((x) => x.pinnedHours).map((x) => x.subjectId));
    const focus = subs.filter((s) => addDays(s.examDate, -1) === date).map((s) => s.id);
    const r = (sid: string) => (pinnedSub.has(sid) ? -2 : focus.includes(sid) ? -1 : rank.get(sid)!);
    slots.sort((a, b) => r(a.subjectId) - r(b.subjectId) || tIndex.get(a.taskId)! - tIndex.get(b.taskId)!);
    return {
      date,
      available: available[i],
      capacity: capacity[i],
      slots,
      examSubjectIds: subjects.filter((s) => s.examDate === date).map((s) => s.id),
      focusSubjectIds: focus,
      idle: capacity[i] - slots.reduce((a, x) => a + x.hours, 0),
    };
  });
  // 고정 때문에 순서가 바뀐 경우 알려 준다
  const conflicts = [...new Set(pinConflicts)];
  for (let si = 0; si < subs.length; si++) {
    const L = P.subTasks[si];
    L.forEach((t, j) => {
      for (let i = 0; i < P.N; i++) if (P.pin[i][t]) {
        const later = L.slice(0, j).find((u) => P.x.some((row, k) => k > i && row[u] - P.pin[k][u] > 0));
        if (later !== undefined) conflicts.push(tr("{date} {sub} '{title}' 고정이 앞 항목 '{prev}'보다 먼저예요.", { date: md(dates[i]), sub: subs[si].shortName, title: flat[t].title, prev: flat[later].title }));
      }
    });
  }
  const out = { days, shortages, notes: [...new Set(notes)], conflicts: [...new Set(conflicts)], factors, remaining };
  // 마지막으로 결과를 독립적으로 검증한다 (정상이라면 비어 있다)
  for (const v of validateSchedule(out, input)) out.conflicts.push(tr("일정 검증: {v}", { v }));
  return out;
}

/** 만들어진 일정이 꼭 지켜야 하는 조건을 지키는지 따로 검사한다 (스케줄러와 독립). 어긴 내용을 돌려준다. */
export function validateSchedule(s: Pick<Schedule, "days" | "remaining">, input: ScheduleInput): string[] {
  const out: string[] = [];
  const exam = new Map(input.subjects.map((x) => [x.id, x.examDate]));
  const task = new Map(input.tasks.map((t) => [t.id, t]));
  const placed = new Map<string, number>();
  const nm = (id: string) => (task.get(id) ? `'${task.get(id)!.title}'` : id); // 사용자에게 보이는 문구라 id 대신 이름
  for (const d of s.days) {
    const sum = d.slots.reduce((a, x) => a + x.hours, 0);
    if (sum > d.capacity + 1e-9) out.push(tr("{date} 공부 가능 시간 초과 ({sum} > {cap})", { date: d.date, sum, cap: d.capacity }));
    // 하루 2과목은 자동 배분 규칙이다: 직접 고정한 과목이 그보다 많으면 그만큼은 허용
    const pinnedSubs = new Set(d.slots.filter((x) => x.pinnedHours).map((x) => x.subjectId)).size;
    if (new Set(d.slots.map((x) => x.subjectId)).size > Math.max(2, pinnedSubs)) out.push(tr("{date} 하루 3과목 이상", { date: d.date }));
    if (d.date < input.today) out.push(tr("{date} 지난 날짜에 배치", { date: d.date }));
    for (const x of d.slots) {
      const t = task.get(x.taskId);
      if (!t || t.subjectId !== x.subjectId) out.push(tr("{date} 알 수 없는 공부 항목 {id}", { date: d.date, id: x.taskId }));
      if (!(d.date < (exam.get(x.subjectId) ?? "")) && !(d.date === input.today && exam.get(x.subjectId) === d.date)) out.push(tr("{date} {name}: 시험 당일·이후 배치", { date: d.date, name: nm(x.taskId) }));
      if (x.hours <= 0 || (x.hours * 2) % 1) out.push(tr("{date} {name}: 30분 단위가 아님", { date: d.date, name: nm(x.taskId) }));
      placed.set(x.taskId, (placed.get(x.taskId) ?? 0) + x.hours);
    }
  }
  for (const [id, h] of placed) if (h * 2 > units(s.remaining[id] ?? 0) + 1e-9) out.push(tr("{name}: 남은 공부보다 많이 배치 ({h}시간)", { name: nm(id), h }));
  // 과목 안 순서 (고정한 분량 제외)
  for (const sub of input.subjects) {
    let prevMax = "";
    for (const t of orderedTasks(input.tasks, sub.id)) {
      const ds = s.days.filter((d) => d.slots.some((x) => x.taskId === t.id && x.hours > (x.pinnedHours ?? 0))).map((d) => d.date);
      if (!ds.length) continue;
      if (ds[0] < prevMax) out.push(tr("'{title}': 앞 항목보다 먼저 배치", { title: t.title }));
      if (ds.at(-1)! > prevMax) prevMax = ds.at(-1)!;
    }
  }
  return out;
}

/** 고정하기 전에 문제가 될 만한 점을 알려준다. */
export function pinWarnings(input: ScheduleInput, pin: Pin): string[] {
  const out: string[] = [];
  const task = input.tasks.find((t) => t.id === pin.taskId);
  const sub = input.subjects.find((s) => s.id === task?.subjectId);
  const short = (id: string) => input.subjects.find((s) => s.id === id)?.shortName ?? id;
  if (!task || !sub) return [tr("공부 항목을 찾을 수 없어요.")];
  if (pin.date >= sub.examDate && !(pin.date === input.today && canStudy(sub, input.today))) return [tr("{sub} 시험이 끝난 뒤라 넣을 수 없어요.", { sub: sub.shortName })];
  if (pin.date < input.today) return [tr("지난 날짜에는 넣을 수 없어요.")];
  const others = (input.pins ?? []).filter((p) => !(p.taskId === pin.taskId && p.date === pin.date));
  const before = buildSchedule({ ...input, pins: others });
  const after = buildSchedule({ ...input, pins: [...others, pin] });
  const day = before.days.find((d) => d.date === pin.date);
  const dayAfter = after.days.find((d) => d.date === pin.date);
  if (!day || !dayAfter) return out;
  const pinnedThatDay = [...others.filter((p) => p.date === pin.date), pin].reduce((a, p) => a + p.hours, 0);
  if (pinnedThatDay > day.capacity) out.push(tr("이 날 공부 가능 시간({h}시간)보다 많아요.", { h: day.capacity }));
  for (const f of day.focusSubjectIds.filter((s) => s !== task.subjectId)) {
    const h = (d: Day) => d.slots.filter((x) => x.subjectId === f).reduce((a, x) => a + x.hours, 0);
    if (h(dayAfter) < h(day)) out.push(tr("다음 날 {sub} 시험인데 {sub} 공부 시간이 줄어요.", { sub: short(f) }));
  }
  if (new Set(dayAfter.slots.map((s) => s.subjectId)).size > 2) out.push(tr("이 날 공부할 과목이 3개가 돼요."));
  for (const s of after.shortages) {
    const was = before.shortages.find((x) => x.subjectId === s.subjectId)?.hours ?? 0;
    if (s.hours > was) out.push(tr("{sub} 공부 시간이 시험 전까지 {h}시간 부족해져요.", { sub: short(s.subjectId), h: s.hours - was }));
  }
  return out;
}

// ---------- 일정 품질 지표 (비교·테스트용) ----------
export function scheduleMetrics(s: Schedule, input: ScheduleInput) {
  const kind = new Map(input.tasks.map((t) => [t.id, t.kind]));
  const exam = new Map(input.subjects.map((x) => [x.id, x.examDate]));
  const hrs = (f: (d: Day, x: Slot) => boolean) => s.days.reduce((a, d) => a + d.slots.filter((x) => f(d, x)).reduce((b, x) => b + x.hours, 0), 0);
  const gaps: Record<string, number> = {};
  for (const sub of input.subjects) {
    const on = s.days.filter((d) => d.date < sub.examDate && d.slots.some((x) => x.subjectId === sub.id)).map((d) => d.date);
    let g = 0;
    for (let i = 1; i < on.length; i++) g = Math.max(g, daysBetween(on[i - 1], on[i]) - 1);
    if (on.length) g = Math.max(g, daysBetween(on.at(-1)!, sub.examDate) - 1);
    gaps[sub.shortName] = g;
  }
  const wk = s.days.filter((d) => isWeekend(d.date));
  const pieces = new Map<string, number>();
  for (const d of s.days) for (const x of d.slots) pieces.set(x.taskId, (pieces.get(x.taskId) ?? 0) + 1);
  const pinViolations = (input.pins ?? []).filter((p) => {
    const d = s.days.find((x) => x.date === p.date);
    if (!d) return false;
    const want = Math.min(p.hours, s.remaining[p.taskId] ?? 0);
    return (d.slots.find((x) => x.taskId === p.taskId)?.pinnedHours ?? 0) + 1e-9 < Math.min(want, d.capacity);
  }).length;
  return {
    unplaced: s.shortages.reduce((a, x) => a + x.hours, 0),
    newStudyLast2Days: hrs((d, x) => kind.get(x.taskId) === "study" && daysBetween(d.date, exam.get(x.subjectId)!) <= 2),
    maxGap: gaps,
    weekendUse: wk.reduce((a, d) => a + (d.capacity - d.idle), 0) / Math.max(1, wk.reduce((a, d) => a + d.capacity, 0)),
    maxSubjectsPerDay: Math.max(0, ...s.days.map((d) => new Set(d.slots.map((x) => x.subjectId)).size)),
    splits: [...pieces.values()].reduce((a, n) => a + n - 1, 0),
    pinViolations,
  };
}

/** 두 일정 사이에 날짜가 바뀐 공부 시간 (같은 날짜·항목 기준 차이의 절반) */
export function movedHours(a: Schedule, b: Schedule, from?: string) {
  const m = new Map<string, number>();
  for (const [s, sign] of [[a, 1], [b, -1]] as const)
    for (const d of s.days) if (!from || d.date >= from) for (const x of d.slots) m.set(d.date + x.taskId, (m.get(d.date + x.taskId) ?? 0) + sign * x.hours);
  return [...m.values()].reduce((acc, v) => acc + Math.abs(v), 0) / 2;
}

/**
 * 지금 보이는 일정(오늘~)을 그대로 고정으로 바꾼다. 사용자가 블록을 직접 옮길 때 다른 블록이 다시 짜이며 움직이지 않게.
 * 오늘 고정은 오늘 이미 한 시간을 빼고 넣으므로(스케줄러 규칙) 한 시간을 더해 둔다.
 */
export function frozenPins(s: Schedule, logs: ProgressLog[], today: string): Pin[] {
  const doneToday = (id: string) => logs.filter((l) => l.date === today && l.taskId === id).reduce((a, l) => a + l.hoursSpent, 0);
  return s.days.filter((d) => d.date >= today).flatMap((d) => d.slots.filter((x) => x.hours > 0).map((x) => ({ taskId: x.taskId, date: d.date, hours: x.hours + (d.date === today ? doneToday(x.taskId) : 0) })));
}
