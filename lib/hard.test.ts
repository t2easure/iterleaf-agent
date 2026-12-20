import { describe, expect, it } from "vitest";
import { buildSchedule, planKey, toSaved, validateSchedule, type ScheduleInput } from "./scheduler";
import { migrateData, dataOf } from "./store";
import { seedAvailability, seedPins, seedSubjects, seedTasks } from "./seed";
import type { Pin, Subject, Task } from "./types";

const today = "2026-12-02";
const base: ScheduleInput = { subjects: seedSubjects, tasks: seedTasks, availability: seedAvailability, logs: [], pins: seedPins, today };
const subjectsOn = (s: ReturnType<typeof buildSchedule>, date: string) => new Set(s.days.find((d) => d.date === date)!.slots.map((x) => x.subjectId));

describe("Hard Constraint: 잘못된 고정은 넣지 않고 이유를 알린다", () => {
  it("한 날짜에 서로 다른 3과목을 고정하면 직접 정한 것이라 3과목 모두 넣는다", () => {
    const pins: Pin[] = [{ taskId: "rp-1", date: "2026-12-03", hours: 1 }, { taskId: "dv-2", date: "2026-12-03", hours: 1 }, { taskId: "db-1", date: "2026-12-03", hours: 1 }];
    const s = buildSchedule({ ...base, pins });
    expect(subjectsOn(s, "2026-12-03").size).toBe(3);
    expect(validateSchedule(s, { ...base, pins })).toEqual([]);
  });

  it("시험 당일·이후로 고정하면 넣지 않고 이유를 알린다", () => {
    for (const date of ["2026-12-10", "2026-12-12"]) {
      const pins = [{ taskId: "rp-4", date, hours: 2 }];
      const s = buildSchedule({ ...base, pins });
      expect(s.days.flatMap((d) => d.slots.map((x) => ({ ...x, date: d.date }))).filter((x) => x.subjectId === "rp" && x.date >= "2026-12-10")).toEqual([]);
      expect(s.conflicts.some((c) => c.includes("시험"))).toBe(true);
    }
  });

  it("고정한 날의 공부 가능 시간을 줄여도 고정은 자르지 않고 그날 용량을 늘린다", () => {
    const availability = { ...seedAvailability, overrides: { ...seedAvailability.overrides, "2026-12-05": { hours: 1, note: "" } } };
    const pins = [...seedPins, { taskId: "db-1", date: "2026-12-05", hours: 2 }];
    const s = buildSchedule({ ...base, availability, pins });
    const d = s.days.find((x) => x.date === "2026-12-05")!;
    expect(d.slots.find((x) => x.taskId === "db-1")?.pinnedHours).toBe(2);
    expect(d.capacity).toBeGreaterThanOrEqual(2);
    expect(validateSchedule(s, { ...base, availability, pins })).toEqual([]);
  });

  it("같은 고정이 두 번 있거나 시간이 잘못되면 하나만 넣거나 넣지 않는다", () => {
    const pins = [...seedPins, ...seedPins, { taskId: "db-1", date: "2026-12-05", hours: -3 }];
    const s = buildSchedule({ ...base, pins });
    expect(s.days[0].slots.find((x) => x.taskId === "dv-1")!.pinnedHours).toBe(1.5);
    expect(s.conflicts.length).toBeGreaterThanOrEqual(2);
  });
});

describe("입력이 바뀌는 경우", () => {
  it("시험 날짜가 앞당겨지면 새 시험일 이후에는 넣지 않는다 (저장된 일정에서 출발해도)", () => {
    const before = buildSchedule(base);
    const subjects = seedSubjects.map((s) => (s.id === "db" ? { ...s, examDate: "2026-12-11" } : s));
    const input = { ...base, subjects, baseline: toSaved(before, "old") };
    const s = buildSchedule(input);
    expect(s.days.filter((d) => d.date >= "2026-12-11").some((d) => d.slots.some((x) => x.subjectId === "db"))).toBe(false);
    expect(validateSchedule(s, input)).toEqual([]);
  });

  it("시험일까지 다 못 한 공부는 일정에서 빠지지만 데이터(진행률)는 그대로 남는다", () => {
    const input = { ...base, today: "2026-12-11", pins: [] };
    const s = buildSchedule(input);
    expect(s.days.some((d) => d.slots.some((x) => x.subjectId === "rp"))).toBe(false);
    expect(input.tasks.filter((t) => t.subjectId === "rp").every((t) => t.doneFraction === 0)).toBe(true);
    expect(validateSchedule(s, input)).toEqual([]);
  });

  it("새 과목을 여러 개 더해도 규칙을 지킨다", () => {
    const extra: Subject[] = [0, 1, 2].map((k) => ({ id: `n${k}`, name: `새 과목 ${k}`, shortName: `N${k}`, examDate: `2026-12-${13 + k * 2}`, color: "#000" }));
    const tasks: Task[] = [...seedTasks, ...extra.flatMap((s, k) => [
      { id: `${s.id}a`, subjectId: s.id, title: "개념", estHours: 2 + k, order: 0, kind: "study" as const, doneFraction: 0 },
      { id: `${s.id}b`, subjectId: s.id, title: "문제", estHours: 1.5, order: 1, kind: "practice" as const, doneFraction: 0 },
      { id: `${s.id}c`, subjectId: s.id, title: "정리", estHours: 1, order: 2, kind: "review" as const, doneFraction: 0 },
    ])];
    const input = { ...base, subjects: [...seedSubjects, ...extra], tasks, availability: { ...seedAvailability, weekday: 6, weekend: 10 } };
    const s = buildSchedule(input);
    expect(validateSchedule(s, input)).toEqual([]);
    expect(s.shortages).toEqual([]);
  });
});

describe("마지막 일정 저장·복원", () => {
  it("입력이 그대로면 저장한 일정을 그대로 다시 만든다 (새로고침·재접속)", () => {
    const s1 = buildSchedule(base);
    const key = planKey(base);
    const s2 = buildSchedule({ ...base, baseline: toSaved(s1, key), locked: true });
    expect(s2.days).toEqual(s1.days);
  });

  it("백업에 마지막 일정이 들어가고, 불러와도 같은 일정이 나온다", () => {
    const s1 = buildSchedule(base);
    const data = { subjects: seedSubjects, tasks: seedTasks, availability: seedAvailability, logs: [], materials: [], pins: seedPins, savedPlan: toSaved(s1, planKey(base)) };
    const restored = migrateData(JSON.parse(JSON.stringify(dataOf(data))));
    expect(restored.savedPlan?.key).toBe(planKey(base));
    const s2 = buildSchedule({ ...base, baseline: restored.savedPlan, locked: restored.savedPlan?.key === planKey({ ...base, pins: restored.pins }) });
    expect(s2.days).toEqual(s1.days);
  });

  it("잘못된 고정이 든 백업은 고정을 걸러 낸다", () => {
    const bad = [{ taskId: "dv-1", date: "2026-12-02", hours: 1.5 }, { taskId: "nope", date: "2026-12-03", hours: 1 }, { taskId: "rp-1", date: "12월 3일", hours: 1 },
      { taskId: "rp-1", date: "2026-12-03", hours: 0 }, { taskId: "rp-1", date: "2026-12-03", hours: 99 }, { taskId: "dv-1", date: "2026-12-02", hours: 1 }];
    const d = migrateData({ subjects: seedSubjects, tasks: seedTasks, availability: seedAvailability, logs: [], materials: [], pins: bad });
    expect(d.pins).toEqual([{ taskId: "dv-1", date: "2026-12-02", hours: 1.5 }]);
  });
});

describe("무작위 입력 300개에서도 최종 검증 위반이 없다", () => {
  it("공부 가능 시간·고정·시험일·진행률을 무작위로 바꿔도 Hard Constraint를 지킨다", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(xs: T[]) => xs[Math.floor(rnd() * xs.length)];
    for (let n = 0; n < 300; n++) {
      const overrides: Record<string, { hours: number; note: string }> = {};
      for (let d = 2; d <= 18; d++) if (rnd() < 0.3) overrides[`2026-12-${String(d).padStart(2, "0")}`] = { hours: Math.floor(rnd() * 17) / 2, note: "" };
      const subjects = seedSubjects.map((s) => (rnd() < 0.2 ? { ...s, examDate: `2026-12-${String(4 + Math.floor(rnd() * 14)).padStart(2, "0")}` } : s));
      const tasks = seedTasks.map((t) => (rnd() < 0.2 ? { ...t, doneFraction: Math.floor(rnd() * 5) / 4 } : t));
      const pins = [...Array(Math.floor(rnd() * 6))].map(() => ({ taskId: pick(seedTasks).id, date: `2026-12-${String(2 + Math.floor(rnd() * 17)).padStart(2, "0")}`, hours: Math.floor(rnd() * 8) / 2 }));
      const input = { ...base, subjects, tasks, pins, availability: { weekday: Math.floor(rnd() * 12) / 2, weekend: Math.floor(rnd() * 20) / 2, overrides } };
      const s = buildSchedule(input);
      expect(validateSchedule(s, input), `case ${n}`).toEqual([]);
      expect(s.conflicts.filter((c) => c.startsWith("일정 검증")), `case ${n}`).toEqual([]);
    }
  });
});

describe("직전 일정에서 출발할 때 새 항목이 순서를 어기지 않는다", () => {
  it("과목 중간·끝에 항목을 끼워 넣어도 '일정 검증' 경고가 없다", async () => {
    const { buildSchedule, toSaved, planKey, orderedTasks } = await import("./scheduler");
    const { seedAvailability, seedPins, seedSubjects, seedTasks } = await import("./seed");
    const base = { subjects: seedSubjects, tasks: seedTasks, availability: seedAvailability, logs: [], pins: seedPins, today: "2026-12-02" };
    const before = buildSchedule(base);
    const saved = toSaved(before, planKey(base));
    for (const sid of seedSubjects.map((s) => s.id)) {
      const list = orderedTasks(seedTasks, sid);
      for (const at of [0, Math.floor(list.length / 2), list.length - 1, list.length]) {
        // at 위치에 새 개념 항목 2시간을 끼워 넣는다 (뒤 항목들은 한 칸씩 밀림)
        const tasks = [...seedTasks.map((t) => (t.subjectId === sid && t.order >= (list[at]?.order ?? Infinity) ? { ...t, order: t.order + 1 } : t)),
          { id: `new-${sid}-${at}`, subjectId: sid, title: "새 항목", kind: "study" as const, estHours: 2, doneFraction: 0, order: list[at]?.order ?? (list.at(-1)?.order ?? 0) + 1 }];
        const s = buildSchedule({ ...base, tasks, baseline: saved });
        expect(s.conflicts.filter((c) => c.startsWith("일정 검증")), `${sid} 위치 ${at}`).toEqual([]);
      }
    }
  });
});
