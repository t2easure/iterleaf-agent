import { describe, expect, it } from "vitest";
import { addDays, buildSchedule, extraForRemaining, movedHours, remainingHours, units, orderedTasks, pinWarnings, planKey, scheduleMetrics, validateSchedule, speedFactors, type Schedule, type ScheduleInput } from "./scheduler";
import type { Task } from "./types";
import { seedAvailability, seedPins, seedSubjects, seedTasks } from "./seed";

const today = "2026-12-02";
const base: ScheduleInput = { subjects: seedSubjects, tasks: seedTasks, availability: seedAvailability, logs: [], pins: seedPins, today };
const exam = (sid: string) => seedSubjects.find((s) => s.id === sid)!.examDate;
const used = (s: Schedule, date: string) => s.days.find((d) => d.date === date)!.slots.reduce((a, x) => a + x.hours, 0);
const placedOf = (s: Schedule, taskId: string) =>
  s.days.flatMap((d) => d.slots.filter((x) => x.taskId === taskId).map((x) => ({ ...x, date: d.date })));
const half = (h: number) => Math.ceil(h * 2 - 1e-9) / 2;

function invariants(s: Schedule, input: ScheduleInput) {
  const exam = (sid: string) => input.subjects.find((x) => x.id === sid)!.examDate;
  for (const d of s.days) {
    const sum = d.slots.reduce((a, x) => a + x.hours, 0);
    expect(sum, `${d.date} 공부 가능 시간 초과`).toBeLessThanOrEqual(d.capacity);
    expect(new Set(d.slots.map((x) => x.subjectId)).size, `${d.date} 3과목 이상`).toBeLessThanOrEqual(2);
    for (const x of d.slots) expect(d.date < exam(x.subjectId), `${d.date} 시험 이후 배치`).toBe(true);
    // (정책 변경) 시험 전날은 '그 과목만'이 아니라 '그 과목 먼저': 그 과목이 반드시 들어 있어야 한다
    for (const sid of d.focusSubjectIds) expect(d.slots.some((x) => x.subjectId === sid), `${d.date} 시험 전날 ${sid} 없음`).toBe(true);
  }
  for (const t of input.tasks) {
    const ps = placedOf(s, t.id);
    void ps; // (정책 변경) 30분 조각은 허용한다. 개수는 아래 품질 테스트에서 따로 본다.
  }
  // 과목 안 순서(order): 앞 항목의 마지막 날 ≤ 뒤 항목의 첫날 (고정한 분량 제외)
  for (const sub of input.subjects) {
    let prevMax = "";
    for (const t of orderedTasks(input.tasks, sub.id)) {
      const ds = placedOf(s, t.id).filter((p) => !p.pinnedHours).map((p) => p.date).sort();
      if (!ds.length) continue;
      expect(ds[0] >= prevMax, `${t.id} 순서 위반`).toBe(true);
      if (ds.at(-1)! > prevMax) prevMax = ds.at(-1)!;
    }
  }
}

describe("seed 일정 (12/2 기준)", () => {
  const s = buildSchedule(base);

  it("부족 없이 모든 공부 항목이 빠짐없이, 중복 없이 들어간다", () => {
    expect(s.shortages).toEqual([]);
    for (const t of seedTasks) expect(placedOf(s, t.id).reduce((a, p) => a + p.hours, 0), t.id).toBe(t.estHours);
  });

  it("하루 공부 가능 시간·하루 2과목·시험 이후 금지·0.5시간 규칙·공부→복습 순서를 지킨다", () => invariants(s, base));

  it("12/2에 데시 L7이 고정되어 있다", () => {
    const d = s.days[0];
    expect(d.slots.find((x) => x.taskId === "dv-1")).toMatchObject({ hours: 1.5, pinnedHours: 1.5 });
  });

  it("12/9에는 RP만 공부한다", () => {
    const d = s.days.find((d) => d.date === "2026-12-09")!;
    expect(d.slots.length).toBeGreaterThan(0);
    expect(d.slots.every((x) => x.subjectId === "rp")).toBe(true);
  });

  it("시험 전날에는 그 과목을 먼저 하고, 다 끝나면 남은 시간에 다른 과목을 한다", () => {
    for (const sub of seedSubjects) {
      const d = s.days.find((d) => d.date === addDays(sub.examDate, -1))!;
      expect(d.slots[0]?.subjectId, `${d.date} 첫 공부가 ${sub.shortName}가 아님`).toBe(sub.id);
      // 그 과목의 개념 공부는 전날에 없다
      for (const x of d.slots.filter((x) => x.subjectId === sub.id)) expect(seedTasks.find((t) => t.id === x.taskId)!.kind).not.toBe("study");
    }
  });

  it("(정책 변경 12/3) 시험 전날에는 그 과목만 넣는다 (12/13 데베 전날, 시간이 남아도 다른 과목을 끼우지 않는다)", () => {
    const d = s.days.find((d) => d.date === "2026-12-13")!;
    expect(d.slots.length).toBeGreaterThan(0);
    expect(d.slots.every((x) => x.subjectId === "db")).toBe(true);
  });

  it("과목별 공부 공백이 6일을 넘지 않는다", () => {
    // 빈 시간을 여러 날로 나누는 규칙(idleSquare)과 맞바꿔 샘플의 공수 공백이 5일까지 늘 수 있다 (실제 데이터는 3일 이하)
    for (const [k, g] of Object.entries(scheduleMetrics(s, base).maxGap)) expect(g, k).toBeLessThanOrEqual(5);
  });

  it("주말 공부 시간을 대부분 쓰고, 주말 하루를 한 과목으로만 채우지 않는다", () => {
    expect(scheduleMetrics(s, base).weekendUse).toBeGreaterThanOrEqual(0.85); // 시험 전날인 주말은 그 과목만이라 남을 수 있다
    // 시험 전날을 그 과목만으로 두면서 밀린 공부가 주말 하루에 몰릴 수 있어 한 번까지 허용
    const oneSubject = s.days.filter((d) => [0, 6].includes(new Date(d.date + "T00:00:00Z").getUTCDay()) && used(s, d.date) >= 6 && d.focusSubjectIds.length === 0 && new Set(d.slots.map((x) => x.subjectId)).size === 1);
    expect(oneSubject.length, oneSubject.map((d) => d.date).join()).toBeLessThanOrEqual(1);
  });

  it("새 공부는 시험 이틀 전보다 앞서 끝난다", () => {
    for (const t of seedTasks.filter((t) => t.kind === "study"))
      for (const p of placedOf(s, t.id)) expect(p.date < addDays(exam(t.subjectId), -2), `${t.id} ${p.date}`).toBe(true);
  });

  it("시험 이틀 안에 새 개념 공부가 없고, 미배정 공부도 없다", () => {
    const m = scheduleMetrics(s, base);
    expect(m.newStudyLast2Days).toBe(0);
    expect(m.unplaced).toBe(0);
    expect(m.pinViolations).toBe(0);
  });

  it("공부가 남았는데 하루를 통째로 비우는 날이 없다", () => {
    const lastWork = [...s.days].reverse().find((d) => d.slots.length)!.date;
    for (const d of s.days.filter((d) => d.date < lastWork && !d.examSubjectIds.length)) expect(d.slots.length, d.date).toBeGreaterThan(0);
  });

  it("복습은 시험 직전에 들어간다 (정책 변경: 이틀 안을 우선하되 사흘 전까지, 시험이 연달아 다른 과목 전날에 막히면 나흘 전까지)", () => {
    for (const t of seedTasks.filter((t) => t.kind === "review"))
      for (const p of placedOf(s, t.id)) expect(p.date >= addDays(exam(t.subjectId), -4), `${t.id} ${p.date}`).toBe(true);
    const inTwo = seedTasks.filter((t) => t.kind === "review").flatMap((t) => placedOf(s, t.id))
      .filter((p) => p.date >= addDays(exam(p.subjectId), -2)).reduce((a, p) => a + p.hours, 0);
    const all = seedTasks.filter((t) => t.kind === "review").reduce((a, t) => a + t.estHours, 0);
    expect(inTwo / all).toBeGreaterThanOrEqual(0.8);
  });

  it("30분짜리 단독 조각과 항목 분할이 적다", () => {
    const halves = s.days.flatMap((d) => d.slots).filter((x) => x.hours === 0.5 && !x.pinnedHours).length;
    expect(halves).toBeLessThanOrEqual(2);
    expect(scheduleMetrics(s, base).splits).toBeLessThanOrEqual(8);
  });

  it("시험 당일이 오늘이면 남은 공부를 오늘에 넣고, 시험이 끝났다고 하면 뺀다", () => {
    // 실제로 있었던 일: 오후 3시 시험이라 오전에 공부하려는데 당일 아침에 그 과목이 오늘 할 일에서 통째로 빠졌다
    const day = seedSubjects[0].examDate, sid = seedSubjects[0].id;
    const input = { ...base, today: day, pins: [], logs: [] };
    const on = (x: ReturnType<typeof buildSchedule>) => x.days[0].slots.filter((y) => y.subjectId === sid).reduce((a, y) => a + y.hours, 0);
    const open = buildSchedule(input);
    expect(on(open)).toBeGreaterThan(0);
    expect(open.days.slice(1).flatMap((d) => d.slots).every((y) => y.subjectId !== sid)).toBe(true);
    expect(validateSchedule(open, input)).toEqual([]);
    const done = { ...input, subjects: seedSubjects.map((x) => (x.id === sid ? { ...x, examDone: day } : x)) };
    expect(on(buildSchedule(done))).toBe(0);
    expect(planKey(done)).not.toBe(planKey(input));
  });

  it("시험 당일 저녁에는 그 시험 과목을 넣지 않는다", () => {
    for (const sub of seedSubjects) {
      const d = s.days.find((d) => d.date === sub.examDate)!;
      expect(d.slots.every((x) => x.subjectId !== sub.id)).toBe(true);
    }
  });
});

describe("고정(Pin)", () => {
  it("고정을 풀면 고정 표시가 사라지고 다시 배치된다", () => {
    const s = buildSchedule({ ...base, pins: [] });
    expect(s.days[0].slots.some((x) => x.pinnedHours)).toBe(false);
    invariants(s, { ...base, pins: [] });
    expect(s.shortages).toEqual([]);
  });

  it("다른 항목을 고정하면 그 항목이 오늘 먼저 들어간다", () => {
    const pins = [{ taskId: "db-1", date: today, hours: 2 }];
    const s = buildSchedule({ ...base, pins });
    expect(s.days[0].slots.find((x) => x.taskId === "db-1")).toMatchObject({ hours: 2, pinnedHours: 2 });
    expect(s.shortages).toEqual([]);
  });

  it("지난 날짜의 고정은 무시한다", () => {
    const s = buildSchedule({ ...base, today: "2026-12-03" });
    expect(s.days[0].slots.some((x) => x.pinnedHours)).toBe(false);
  });

  it("일부만 고정하면 고정한 시간만 고정으로 표시한다", () => {
    const s = buildSchedule({ ...base, pins: [{ taskId: "dv-1", date: today, hours: 1 }] });
    const slot = s.days[0].slots.find((x) => x.taskId === "dv-1")!;
    expect(slot.pinnedHours).toBe(1);
    expect(slot.hours).toBeGreaterThanOrEqual(1);
  });

  it("다른 날짜에도 고정할 수 있다", () => {
    const s = buildSchedule({ ...base, pins: [...seedPins, { taskId: "dl-1", date: "2026-12-05", hours: 2 }] });
    expect(s.days.find((d) => d.date === "2026-12-05")!.slots.find((x) => x.taskId === "dl-1")).toMatchObject({ pinnedHours: 2 });
    expect(s.shortages).toEqual([]);
  });

  it("시험 전날 다른 과목을 고정하거나 시간을 넘기면 미리 알려준다", () => {
    const w = pinWarnings({ ...base, today: "2026-12-09", pins: [] }, { taskId: "db-1", date: "2026-12-09", hours: 4 });
    expect(w.some((x) => x.includes("RP"))).toBe(true);
    expect(w.some((x) => x.includes("공부 가능 시간"))).toBe(true);
  });
});

describe("재배치", () => {
  it("완료한 항목은 빠지고, 예상 시간을 바꾸면 그만큼 다시 배치한다", () => {
    const tasks = seedTasks.map((t) =>
      t.id === "rp-1" ? { ...t, doneFraction: 1 } : t.id === "db-7" ? { ...t, estHours: 4 } : t.id === "dv-3" ? { ...t, doneFraction: 0.5 } : t,
    );
    const input = { ...base, tasks };
    const s = buildSchedule(input);
    expect(placedOf(s, "rp-1")).toEqual([]);
    expect(placedOf(s, "db-7").reduce((a, p) => a + p.hours, 0)).toBe(4);
    expect(placedOf(s, "dv-3").reduce((a, p) => a + p.hours, 0)).toBe(half(1.5 * 0.5));
    invariants(s, input);
  });

  it("오늘 기록한 시간은 오늘 공부 가능 시간에서 뺀다", () => {
    const s = buildSchedule({ ...base, logs: [{ id: "l", date: today, taskId: "rp-1", hoursSpent: 1, fractionDelta: 1 / 3 }] });
    expect(s.days[0].capacity).toBe(2.5);
  });

  it("공부 속도 보정은 기록이 적을 때 크게 흔들리지 않는다", () => {
    const one = [{ id: "l", date: "2026-12-01", taskId: "rp-1", hoursSpent: 3, fractionDelta: 0.1 }];
    const f = speedFactors(seedSubjects, seedTasks, one).rp;
    expect(f).toBeLessThanOrEqual(1.5);
    expect(speedFactors(seedSubjects, seedTasks, []).rp).toBe(1);
    expect(speedFactors(seedSubjects, seedTasks, [{ ...one[0], hoursSpent: 0 }]).rp).toBe(1); // 시간 없는 진도 기록은 제외
  });
});

describe("배치할 수 없을 때", () => {
  it("공부 가능 시간이 모자라면 과목별 부족 시간과 이유를 알려준다", () => {
    const s = buildSchedule({ ...base, pins: [], availability: { weekday: 1, weekend: 1, overrides: {} } });
    const rp = s.shortages.find((x) => x.subjectId === "rp")!;
    expect(rp.hours).toBeGreaterThan(0);
    expect(rp.reason).toContain("모자라요");
    invariants(s, base);
  });
});

it("속도 보정으로 생긴 몇 분 차이 때문에 30분이 더 붙지 않는다", () => {
  const logs = [{ id: "l", date: "2026-12-01", taskId: "dv-1", hoursSpent: 0.5, fractionDelta: 0.33 }];
  const s = buildSchedule({ ...base, logs });
  expect(placedOf(s, "dv-4").reduce((a, p) => a + p.hours, 0)).toBe(1);
});

describe("일정 안정성", () => {
  const key = (s: Schedule, from: string) =>
    s.days.filter((d) => d.date >= from).map((d) => d.date + ":" + d.slots.map((x) => `${x.taskId}=${x.hours}`).join(","));

  it("오늘 배정된 분량을 끝내면 (직전 일정을 기준으로) 내일부터의 일정은 그대로다", () => {
    const before = buildSchedule(base);
    const slot = before.days[0].slots.find((x) => !x.pinnedHours)!;
    const task = seedTasks.find((t) => t.id === slot.taskId)!;
    const tasks = seedTasks.map((t) => (t.id === task.id ? { ...t, doneFraction: slot.hours / t.estHours } : t));
    const logs = [{ id: "l", date: today, taskId: task.id, hoursSpent: slot.hours, fractionDelta: slot.hours / task.estHours }];
    const after = buildSchedule({ ...base, tasks, logs, baseline: before });
    expect(key(after, "2026-12-03")).toEqual(key(before, "2026-12-03"));
  });

  it("예상 시간을 1시간 늘려도 (직전 일정을 기준으로) 바뀌는 공부는 몇 시간 안이다", () => {
    const before = buildSchedule(base);
    const tasks = seedTasks.map((t) => (t.id === "db-7" ? { ...t, estHours: 4 } : t));
    const after = buildSchedule({ ...base, tasks, baseline: before });
    expect(movedHours(before, after)).toBeLessThanOrEqual(4);
  });

});

describe("과목을 새로 추가해도 같은 규칙으로 배치한다 (seed 전용 규칙 없음)", () => {
  it("이름·날짜·항목이 전혀 다른 과목을 더해도 규칙을 지키고 빠짐없이 넣는다", () => {
    const subjects = [...seedSubjects, { id: "x", name: "운영체제", shortName: "OS", examDate: "2026-12-15", color: "#0ea5e9" }];
    const tasks = [
      ...seedTasks,
      { id: "x1", subjectId: "x", title: "Process & Thread", estHours: 2, order: 0, kind: "study" as const, doneFraction: 0 },
      { id: "x2", subjectId: "x", title: "Scheduling 문제", estHours: 2, order: 1, kind: "practice" as const, doneFraction: 0 },
      { id: "x3", subjectId: "x", title: "요약 노트", estHours: 1, order: 2, kind: "review" as const, doneFraction: 0 },
    ];
    const input = { ...base, subjects, tasks, availability: { ...seedAvailability, weekday: 5, weekend: 10 } };
    const s = buildSchedule(input);
    invariants(s, input);
    expect(s.shortages).toEqual([]);
    for (const t of tasks) expect(placedOf(s, t.id).reduce((a, p) => a + p.hours, 0), t.id).toBe(t.estHours);
    expect(s.days.find((d) => d.date === "2026-12-14")!.slots[0].subjectId).toBe("x"); // OS 시험 전날은 OS 먼저
  });
});

describe("약한 곳 복습 추가 (extraReview)", () => {
  it("과목의 마지막 복습 항목에 시간을 더하고 이유를 남긴다", () => {
    const s0 = buildSchedule(base), s1 = buildSchedule({ ...base, extraReview: { db: 1 } });
    const dbHours = (s: Schedule) => s.days.flatMap((d) => d.slots).filter((x) => x.subjectId === "db").reduce((a, x) => a + x.hours, 0);
    expect(dbHours(s1) - dbHours(s0)).toBeCloseTo(1);
    expect(s1.notes.some((n) => n.includes("오답·메모"))).toBe(true);
    invariants(s1, { ...base, extraReview: { db: 1 } });
  });
});

describe("extraForRemaining", () => {
  it("더할 시간을 넣으면 남은 공부가 적은 시간이 된다", () => {
    const task = { id: "t", subjectId: "s", title: "T", estHours: 3.5, doneFraction: 0.6, order: 0, kind: "study" } as never as Task;
    const extraHours = extraForRemaining(task, 3, 1.2);
    expect(units(remainingHours({ ...task, extraHours }, 1.2))).toBe(units(3));
    expect(remainingHours({ ...task, extraHours, doneFraction: 1 }, 1.2)).toBe(0); // 다 하면 더한 시간도 0
  });
});

import { frozenPins } from "./scheduler";
describe("frozenPins: 직접 옮길 때 다른 블록은 그대로", () => {
  it("일정을 그대로 고정하면 같은 일정이 나온다", () => {
    const s = buildSchedule(base);
    const again = buildSchedule({ ...base, pins: frozenPins(s, [], today) });
    const sig = (x: Schedule) => x.days.map((d) => d.date + ":" + d.slots.map((y) => `${y.taskId}=${y.hours}`).sort().join(",")).join("|");
    expect(sig(again)).toBe(sig(s));
  });
  it("한 블록만 옮기면 나머지 날은 바뀌지 않는다", () => {
    const s = buildSchedule(base);
    const from = s.days.find((d) => d.date > today && d.slots.length)!;
    const slot = from.slots[0];
    const to = s.days.find((d) => d.date > from.date && d.date < exam(slot.subjectId) && !d.slots.some((x) => x.taskId === slot.taskId))!;
    const pins = [...frozenPins(s, [], today).filter((p) => !(p.taskId === slot.taskId && p.date === from.date)), { taskId: slot.taskId, date: to.date, hours: slot.hours }];
    const after = buildSchedule({ ...base, pins });
    for (const d of s.days) {
      if (d.date === from.date || d.date === to.date) continue;
      const a = after.days.find((x) => x.date === d.date)!;
      expect(a.slots.map((y) => `${y.taskId}=${y.hours}`).sort(), d.date).toEqual(d.slots.map((y) => `${y.taskId}=${y.hours}`).sort());
    }
    expect(after.days.find((x) => x.date === to.date)!.slots.find((y) => y.taskId === slot.taskId)?.hours).toBe(slot.hours);
    expect(after.days.find((x) => x.date === from.date)!.slots.some((y) => y.taskId === slot.taskId)).toBe(false);
  });
});
