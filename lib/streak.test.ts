import { describe, expect, it } from "vitest";
import { streakOf } from "./streak";

const L = (date: string, h = 1) => ({ date, hoursSpent: h });
describe("streakOf", () => {
  it("오늘 포함 연속 일수", () => expect(streakOf([L("2026-12-02"), L("2026-12-01"), L("2026-11-30"), L("2026-11-28")], "2026-12-02")).toBe(3));
  it("오늘 아직 안 했으면 어제까지", () => expect(streakOf([L("2026-12-01"), L("2026-11-30")], "2026-12-02")).toBe(2));
  it("0시간 기록은 공부한 날이 아님", () => expect(streakOf([L("2026-12-02", 0), L("2026-12-01", 0)], "2026-12-02")).toBe(0));
});
