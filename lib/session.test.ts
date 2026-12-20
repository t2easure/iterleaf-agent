import { describe, expect, it } from "vitest";
import { extraReview, readiness, resumePage } from "./session";
import type { Task } from "./types";

const T = (o: Partial<Task>): Task => ({ id: "t", subjectId: "db", title: "x", kind: "study", estHours: 2, doneFraction: 0, order: 0, ...o } as Task);
describe("resumePage", () => {
  const t = T({ pages: { materialId: "m", start: 9, end: 19 } });
  it("기록 없으면 첫 쪽", () => expect(resumePage(t, [])).toBe(9));
  it("가장 멀리 본 쪽에서 이어", () => expect(resumePage(t, [{ id: "a", taskId: "t", pageReached: 12 }, { id: "b", taskId: "t", pageReached: 15 }])).toBe(15));
  it("제외한 기록은 안 셈", () => expect(resumePage(t, [{ id: "a", taskId: "t", pageReached: 12 }, { id: "b", taskId: "t", pageReached: 15 }], "b")).toBe(12));
  it("범위 밖은 잘라냄", () => expect(resumePage(t, [{ id: "a", taskId: "t", pageReached: 40 }])).toBe(19));
  it("쪽 범위 없는 항목", () => expect(resumePage(T({}), [])).toBeUndefined());
});
describe("readiness", () => {
  const tasks = [T({ id: "a", estHours: 2, doneFraction: 1 }), T({ id: "b", estHours: 2, doneFraction: 0 })];
  it("퀴즈 3개 미만이면 진행률만", () => expect(readiness("db", tasks, { db: [{ quiz: [{ answer: 0, picked: 0 }] }] }).score).toBeCloseTo(0.5));
  it("정답률을 35% 섞음", () => expect(readiness("db", tasks, { db: [{ quiz: [{ answer: 0, picked: 0 }, { answer: 1, picked: 1 }, { answer: 0, picked: 2 }, { answer: 2, picked: 2 }] }] }).score).toBeCloseTo(0.65 * 0.5 + 0.35 * 0.75));
});
describe("extraReview", () => {
  it("오답 2개당 30분, 메모 3개당 30분, 최대 2시간", () => {
    expect(extraReview([{ subjectId: "db" }, { subjectId: "db" }, { subjectId: "db" }], [{ subjectId: "db" }, { subjectId: "db" }, { subjectId: "db" }])).toEqual({ db: 1.5 });
    expect(extraReview(Array(20).fill({ subjectId: "em" }), [])).toEqual({ em: 2 });
    expect(extraReview([], [{ subjectId: "rp" }])).toEqual({});
  });
});
