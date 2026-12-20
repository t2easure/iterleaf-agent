import { create } from "zustand";
import { persist } from "zustand/middleware";
import { del } from "idb-keyval";
import type { Availability, Material, Pin, ProgressLog, Subject, Task } from "./types";
import { hoursFor, seoulToday, type SavedPlan } from "./scheduler";
import { semesterOf } from "./format";
import { t as tr } from "./i18n";
import { sampleData } from "./sample";
import { EVENING, seedColorUpdate, seedPins, seedPractice, seedShortNames } from "./seed";

export type Data = {
  subjects: Subject[];
  tasks: Task[];
  availability: Availability;
  logs: ProgressLog[];
  materials: Material[];
  pins: Pin[];
  savedPlan?: SavedPlan; // 마지막으로 확정한 일정 (새로고침·백업 후에도 같은 일정을 보여 주기 위해)
  order?: Record<string, string[]>; // 날짜별로 끌어서 정한 공부 순서 (공부 항목 id). 일정 계산에는 쓰지 않는다
};

/** 그날 정해 둔 순서대로 늘어놓는다 (정한 적 없는 항목은 원래 순서대로 뒤에) */
export function byDayOrder<T>(items: T[], id: (x: T) => string, ids?: string[]): T[] {
  if (!ids?.length) return items;
  const rank = (x: T) => { const k = ids.indexOf(id(x)); return k < 0 ? ids.length : k; };
  return items.map((x, i) => [x, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([x]) => x);
}

/** 끌어 놓은 결과: ids에서 drag를 빼서 target 앞(after면 뒤)에 넣는다 */
export function moveId(ids: string[], drag: string, target: string, after = false): string[] {
  const rest = ids.filter((x) => x !== drag);
  const k = rest.indexOf(target);
  if (k < 0 || drag === target) return ids;
  rest.splice(after ? k + 1 : k, 0, drag);
  return rest;
}

export type Change = { id: number; label: string; quiet?: boolean }; // quiet: 다시 눌러 되돌릴 수 있는 체크라 알림을 띄우지 않는다

/** 재고 있는 공부 타이머 (새로고침해도 이어지도록 저장) */
export type Timer = { taskId: string; subjectId: string; startedAt: number; bySubject?: boolean }; // bySubject: 과목 ▶로 시작 (항목은 멈춘 뒤 고름)
/** 타이머를 멈춘 뒤 기록 창에 넘길 내용 */
export type PendingRecord = { taskId: string; logId: string; hours: number; date: string; bySubject?: boolean };

type Store = Data & {
  timer: Timer | null;
  pendingRecord: PendingRecord | null;
  startTimer: (taskId: string, subjectId: string, date: string, bySubject?: boolean) => void;
  retaskLog: (id: string, taskId: string) => void;
  stopTimer: (date: string) => void;
  memo: string; // Claude에 보낼 메모 (탭을 옮겨도 남도록 저장, 백업에는 넣지 않음)
  history: Data[]; // 되돌리기용 (저장하지 않음)
  lastChange: Change | null;
  appliedAnswers: string[]; // 이미 적용한 Claude 답변 (같은 답을 두 번 적용하지 않도록)
  set: (patch: Partial<Data & { memo: string; appliedAnswers: string[]; pendingRecord: PendingRecord | null }>) => void;
  savePlan: (p: SavedPlan | undefined) => void;
  commit: (label: string, patch: Partial<Data>, quiet?: boolean) => void;
  undo: () => void;
  upsertSubject: (s: Subject) => void;
  removeSubject: (id: string) => void;
  /** 지난 학기로 보관 / 다시 꺼내기. 과목·자료·기록은 그대로 두고 표시만 바꾼다 */
  archiveSubjects: (ids: string[]) => void;
  restoreSubject: (id: string, examDate?: string) => void;
  /** 같은 과목의 다음 시험으로 넘어간다: 지금 시험을 지난 시험 목록에 남기고 새 시험일로 바꾼다 (자료·기록·항목은 그대로) */
  nextExam: (id: string, name: string, date: string, prevName: string) => void;
  saveSubject: (s: Subject, tasks: Task[], label?: string) => void;
  addLog: (l: ProgressLog, label?: string, quiet?: boolean) => void;
  updateLog: (id: string, patch: Pick<ProgressLog, "hoursSpent" | "fractionDelta" | "pagesDone" | "pageReached">) => void;
  removeLog: (id: string, quiet?: boolean) => void;
  setOverride: (date: string, hours: number | null, note?: string) => void;
  pin: (p: Pin, label?: string) => void;
  unpin: (taskId: string, date: string) => void;
  /** base: 옮기기 전에 고정으로 삼을 일정 (frozenPins). 주면 다른 블록은 그 자리에 그대로 둔다 */
  movePin: (taskId: string, from: string, to: string, hours: number, dayTotal?: number, base?: Pin[]) => void;
  moveLogs: (taskId: string, from: string, to: string) => void;
  reorderDay: (date: string, ids: string[]) => void;
  addMaterial: (m: Material) => void;
  removeMaterial: (id: string) => void;
};

export const uid = () => crypto.randomUUID();
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const upsert = <T extends { id: string }>(xs: T[], x: T) =>
  xs.some((y) => y.id === x.id) ? xs.map((y) => (y.id === x.id ? x : y)) : [...xs, x];
/** 지울 공부 항목의 기록은 남기고, 나중에 알아볼 수 있게 제목·과목 이름을 적어 둔다 */
export const annotate = (logs: ProgressLog[], tasks: Task[], removed: Set<string>, subjectName?: string) =>
  logs.map((l) => (removed.has(l.taskId) && !l.taskTitle ? { ...l, taskTitle: tasks.find((t) => t.id === l.taskId)?.title, subjectName } : l));

const applyDelta = (tasks: Task[], taskId: string, d: number) =>
  tasks.map((t) => (t.id === taskId ? { ...t, doneFraction: clamp01(t.doneFraction + d) } : t));

/** 예전 버전 데이터(저장본·백업 파일)를 지금 형식으로 맞춘다. 사용자 데이터는 지우지 않는다. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function migrateData(d: any): Data {
  if (!d || !Array.isArray(d.subjects) || !Array.isArray(d.tasks) || !d.availability) throw new Error(tr("플래너 백업 파일이 아니에요."));
  const subjects: Subject[] = d.subjects.map((s: Subject) => ({
    ...s,
    name: s.name === "RP (확률 및 랜덤과정)" ? "확률 및 랜덤과정" : s.name,
    shortName: s.shortName || seedShortNames[s.id] || s.name,
    semester: semesterOf(s), // 처음 한 번 시험일로 정해 두면 시험일을 바꿔도 학기는 그대로
    color: seedColorUpdate[s.color?.toLowerCase()] ?? s.color,
  }));
  const overrides: Availability["overrides"] = {};
  for (const [date, o] of Object.entries((d.availability.overrides ?? {}) as Availability["overrides"])) {
    // 예전 seed가 넣은 메모만 바꾼다 ('토'·'일' → 없음, '○○ 시험 · 저녁만' → '시험 끝나고 저녁만')
    const note = o.note === "토" || o.note === "일" ? "" : /^.+ 시험 · 저녁만$/.test(o.note) ? EVENING : o.note ?? "";
    overrides[date] = { hours: o.hours, note };
  }
  // seed의 문제풀이 항목은 제목이 그대로면 practice로 (사용자가 바꾼 항목은 건드리지 않음)
  const tasks: Task[] = d.tasks.map((t: Task) => (seedPractice[t.id] === t.title && t.kind === "study" ? { ...t, kind: "practice" } : t));
  // 고정 정보 정리: 형식이 틀렸거나 없는 공부 항목의 고정, 같은 날 같은 항목 중복은 버린다
  // (날짜·과목 조건 충돌은 스케줄러가 이유와 함께 알려 준다)
  const ids = new Set(tasks.map((t) => t.id));
  const seenPins = new Set<string>();
  const rawPins: Pin[] = Array.isArray(d.pins) ? d.pins : d.tasks.some((t: Task) => t.id === seedPins[0].taskId) ? seedPins : [];
  const pins = rawPins.filter((p) => {
    const ok = p && typeof p.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(p.date) && ids.has(p.taskId) && Number.isFinite(p.hours) && p.hours > 0 && p.hours <= 24 && !seenPins.has(p.date + p.taskId);
    if (ok) seenPins.add(p.date + p.taskId);
    return ok;
  });
  const sp = d.savedPlan;
  const savedPlan: SavedPlan | undefined = sp && typeof sp.key === "string" && Array.isArray(sp.days) ? sp : undefined;
  return {
    subjects,
    tasks,
    availability: { weekday: d.availability.weekday, weekend: d.availability.weekend, overrides },
    logs: d.logs ?? [],
    materials: d.materials ?? [],
    pins,
    savedPlan,
    ...(d.order && typeof d.order === "object" && { order: d.order }),
  };
}

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      // 처음 여는 사람은 예시 과목 2개로 시작한다 (예전 기본 데이터는 seed.ts에 남아 옛 저장본 변환에만 쓴다)
      ...sampleData(),
      availability: { weekday: 3, weekend: 6, overrides: {} },
      logs: [],
      materials: [],
      pins: [],
      memo: "",
      history: [],
      lastChange: null,
      appliedAnswers: [],
      timer: null,
      pendingRecord: null,
      // 다른 공부를 시작하면 재던 것은 먼저 멈추고 기록 창으로 넘긴다
      startTimer: (taskId, subjectId, date, bySubject) => {
        if (get().timer) get().stopTimer(date);
        set({ timer: { taskId, subjectId, startedAt: Date.now(), bySubject } });
      },
      /** 기록을 다른 공부 항목으로 옮긴다 (진행률 변화도 함께 옮김) */
      retaskLog: (id, taskId) => {
        const l = get().logs.find((x) => x.id === id);
        if (!l || l.taskId === taskId) return;
        set({
          logs: get().logs.map((x) => (x.id === id ? { ...x, taskId } : x)),
          tasks: applyDelta(applyDelta(get().tasks, l.taskId, -l.fractionDelta), taskId, l.fractionDelta),
        });
      },
      stopTimer: (date) => {
        const t = get().timer;
        if (!t) return;
        const sec = Math.round((Date.now() - t.startedAt) / 1000);
        set({ timer: null });
        if (sec < 1) return;
        // 잰 시간은 멈추는 즉시 기록한다 (진행률은 뒤에 뜨는 창에서 고친다). 진도 0%라 속도 보정에는 쓰이지 않는다.
        // shortcut: 자정을 넘겨 재면 멈춘 날짜에 모두 기록된다. 나누려면 기록에서 고친다.
        const logId = crypto.randomUUID();
        get().addLog({ id: logId, date, taskId: t.taskId, hoursSpent: sec / 3600, fractionDelta: 0 }, tr("공부 시간을 기록했어요"));
        set({ pendingRecord: { taskId: t.taskId, logId, hours: sec / 3600, date, bySubject: t.bySubject } });
      },
      set: (patch) => set(patch),
      savePlan: (p) => set({ savedPlan: p }),
      /** 일정에 영향을 주는 변경: 직전 상태를 남겨 되돌릴 수 있게 한다 */
      commit: (label, patch, quiet) =>
        set({ ...patch, history: [...get().history.slice(-19), dataOf(get())], lastChange: { id: Date.now() + Math.random(), label, quiet } }),
      undo: () => {
        const prev = get().history.at(-1);
        if (!prev) return;
        set({ ...prev, history: get().history.slice(0, -1), lastChange: null });
      },
      upsertSubject: (s) => get().commit(tr("과목을 저장했어요"), { subjects: upsert(get().subjects, { ...s, semester: semesterOf(s) }) }),
      archiveSubjects: (ids) => {
        const set_ = new Set(ids), today = seoulToday();
        if (!ids.length) return;
        const tm = get().timer;
        if (tm && set_.has(tm.subjectId)) get().stopTimer(today); // 재던 시간은 기록으로 남기고 멈춘다
        get().commit(ids.length > 1 ? tr("과목 {n}개를 지난 학기로 보관했어요", { n: ids.length }) : tr("지난 학기로 보관했어요"), {
          subjects: get().subjects.map((x) => (set_.has(x.id) ? { ...x, semester: semesterOf(x), archivedAt: today } : x)),
        });
      },
      nextExam: (id, name, date, prevName) =>
        get().commit(tr("{name} 준비를 시작했어요", { name }), {
          subjects: get().subjects.map((x) => (x.id !== id ? x : {
            ...x, semester: semesterOf(x), examName: name, examDate: date,
            pastExams: [...(x.pastExams ?? []), { name: prevName, date: x.examDate, base: Object.fromEntries(get().tasks.filter((t) => t.subjectId === id).map((t) => [t.id, t.doneFraction])) }],
          })),
        }),
      restoreSubject: (id, examDate) =>
        get().commit(tr("현재 과목으로 다시 꺼냈어요"), {
          subjects: get().subjects.map((x) => {
            if (x.id !== id) return x;
            const { archivedAt: _a, ...rest } = x;
            return { ...rest, semester: semesterOf(x), ...(examDate ? { examDate } : {}) };
          }),
        }),
      removeSubject: (id) => {
        const taskIds = new Set(get().tasks.filter((t) => t.subjectId === id).map((t) => t.id));
        get().materials.filter((m) => m.subjectId === id).forEach((m) => del(m.id));
        const sub = get().subjects.find((s) => s.id === id);
        get().commit(tr("과목을 지웠어요"), {
          subjects: get().subjects.filter((s) => s.id !== id),
          tasks: get().tasks.filter((t) => t.subjectId !== id),
          logs: annotate(get().logs, get().tasks, taskIds, sub?.shortName),
          pins: get().pins.filter((p) => !taskIds.has(p.taskId)),
          materials: get().materials.filter((m) => m.subjectId !== id),
        });
      },
      /** 과목 편집 저장: 과목 정보와 그 과목의 공부 항목 목록을 한 번에 바꾼다 */
      saveSubject: (raw, tasks, label = tr("과목을 저장했어요")) => {
        const { sample: _s, ...s } = raw; // 예시 과목도 고쳐 저장하면 내 과목이 된다
        const keep = new Set(tasks.map((t) => t.id));
        const removed = new Set(get().tasks.filter((t) => t.subjectId === s.id && !keep.has(t.id)).map((t) => t.id));
        get().commit(label, {
          subjects: upsert(get().subjects, { ...s, semester: semesterOf(s) }),
          tasks: [...get().tasks.filter((t) => t.subjectId !== s.id), ...tasks.map((t, i) => ({ ...t, order: i }))],
          logs: annotate(get().logs, get().tasks, removed, s.shortName),
          pins: get().pins.filter((p) => !removed.has(p.taskId)),
          materials: get().materials.map((m) => ({ ...m, linkedTaskIds: m.linkedTaskIds.filter((x) => !removed.has(x)) })),
        });
      },
      addLog: (l, label = tr("공부를 기록했어요"), quiet) => {
        if (get().logs.some((x) => x.id === l.id)) return; // 같은 기록을 두 번 반영하지 않는다
        get().commit(label, { logs: [...get().logs, l], tasks: applyDelta(get().tasks, l.taskId, l.fractionDelta) }, quiet);
      },
      updateLog: (id, patch) => {
        const old = get().logs.find((x) => x.id === id);
        if (!old) return;
        const next = { ...old, ...patch };
        get().commit(tr("기록을 고쳤어요"), {
          logs: get().logs.map((x) => (x.id === id ? next : x)),
          tasks: applyDelta(applyDelta(get().tasks, old.taskId, -old.fractionDelta), old.taskId, next.fractionDelta),
        });
      },
      removeLog: (id, quiet) => {
        const l = get().logs.find((x) => x.id === id);
        if (!l) return;
        get().commit(tr("기록을 지웠어요"), { logs: get().logs.filter((x) => x.id !== id), tasks: applyDelta(get().tasks, l.taskId, -l.fractionDelta) }, quiet);
      },
      setOverride: (date, hours, note = "") => {
        const overrides = { ...get().availability.overrides };
        if (hours === null) delete overrides[date];
        else overrides[date] = { hours, note };
        get().commit(tr("공부 시간을 바꿨어요"), { availability: { ...get().availability, overrides } });
      },
      pin: (p, label = tr("일정에 고정했어요")) => get().commit(label, { pins: [...get().pins.filter((x) => !(x.taskId === p.taskId && x.date === p.date)), p] }),
      unpin: (taskId, date) => get().commit(tr("고정을 풀었어요"), { pins: get().pins.filter((x) => !(x.taskId === taskId && x.date === date)) }),
      // 옮긴 블록은 통째로 그날에 들어가야 한다: 그날 이미 있는 공부(dayTotal)와 합쳐 공부 가능 시간을 넘으면 그만큼 늘린다 (나머지가 다음 날로 쪼개지지 않게)
      movePin: (taskId, from, to, hours, dayTotal, base) => {
        const av = get().availability, need = (dayTotal ?? 0) + hours;
        get().commit(tr("다른 날로 옮겼어요"), {
          pins: [...(base ?? get().pins).filter((x) => !(x.taskId === taskId && (x.date === from || x.date === to))), { taskId, date: to, hours }],
          ...(dayTotal != null && need > hoursFor(av, to) && { availability: { ...av, overrides: { ...av.overrides, [to]: { hours: Math.ceil(need * 2) / 2, note: av.overrides[to]?.note ?? "" } } } }),
        });
      },
      // 이미 한 공부를 다른 날로: 그날 그 항목의 기록 날짜를 바꾼다
      reorderDay: (date, ids) => get().commit(tr("순서를 바꿨어요"), { order: { ...get().order, [date]: ids } }, true),
      moveLogs: (taskId, from, to) =>
        get().commit(tr("기록을 다른 날로 옮겼어요"), { logs: get().logs.map((l) => (l.taskId === taskId && l.date === from ? { ...l, date: to } : l)) }),
      addMaterial: (m) => set({ materials: [...get().materials, m] }),
      removeMaterial: (id) => {
        del(id);
        set({ materials: get().materials.filter((m) => m.id !== id) });
      },
    }),
    {
      name: "study-planner",
      version: 6,
      partialize: ({ history: _h, lastChange: _c, ...rest }) => rest,
      // 손대지 않은 예시만 있는데 다른 언어로 만들어졌으면 지금 언어의 예시로 바꾼다 (고친 과목은 sample이 없어 그대로)
      merge: (persisted, current) => {
        const p = { ...current, ...(persisted as Partial<Store>) };
        const fresh = sampleData();
        const onlySample = p.subjects.length > 0 && p.subjects.every((s) => s.sample);
        if (onlySample && p.subjects.some((s) => !fresh.subjects.some((f) => f.id === s.id && f.name === s.name)))
          return { ...p, subjects: fresh.subjects, tasks: fresh.tasks };
        return p;
      },
      migrate: (persisted, version) => {
        if (version >= 6) return persisted as Store;
        const p = persisted as Store;
        if (version === 5) return { ...p, subjects: p.subjects.map((s) => ({ ...s, semester: semesterOf(s) })) }; // 6: 학기만 채운다
        return { ...p, ...migrateData(p) };
      },
    },
  ),
);

export const dataOf = (s: Data): Data => ({
  subjects: s.subjects,
  tasks: s.tasks,
  availability: s.availability,
  logs: s.logs,
  materials: s.materials,
  pins: s.pins,
  savedPlan: s.savedPlan,
  order: s.order,
});
