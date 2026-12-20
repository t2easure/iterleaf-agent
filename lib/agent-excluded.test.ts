import { describe, expect, it } from "vitest";
import { buildSchedule, planKey } from "./scheduler";
import { examShare } from "./session";
import type { Subject, Task } from "./types";

const today = "2026-12-20";
const subjects: Subject[] = [{ id: "s", name: "선형대수", shortName: "선대", examDate: "2026-12-23", color: "#c00" }];
const base: Task[] = [
  { id: "a", subjectId: "s", title: "개념", estHours: 4, kind: "study", order: 0, doneFraction: 0 },
  { id: "b", subjectId: "s", title: "연습", estHours: 4, kind: "practice", order: 1, doneFraction: 0 },
];
const input = (tasks: Task[]) => ({ subjects, tasks, availability: { weekday: 2, weekend: 2, overrides: {} }, logs: [], pins: [], today });

describe("이번 시험 제외(Agent 제안)", () => {
  it("남은 시간과 부족에서만 빼고 준비도는 그대로 둔다", () => {
    const before = buildSchedule(input(base));
    const cut = base.map((t) => (t.id === "b" ? { ...t, excluded: { hours: 2, examDate: "2026-12-23" } } : t));
    const after = buildSchedule(input(cut));
    expect(after.remaining.b).toBe(before.remaining.b - 2);
    const short = (s: typeof before) => s.shortages.reduce((a, x) => a + x.hours, 0);
    expect(short(after)).toBe(short(before) - 2);
    expect(examShare("s", cut).progress).toBe(examShare("s", base).progress);
    expect(planKey(input(cut))).not.toBe(planKey(input(base)));
  });
  it("시험일이 바뀌면 효력이 없다", () => {
    const stale = base.map((t) => (t.id === "b" ? { ...t, excluded: { hours: 2, examDate: "2026-12-01" } } : t));
    expect(buildSchedule(input(stale)).remaining.b).toBe(buildSchedule(input(base)).remaining.b);
  });
});
