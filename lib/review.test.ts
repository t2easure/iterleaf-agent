import { describe, expect, it } from "vitest";
import { chapterStats, nextReview, suggestAvailability } from "./review";
import type { Material, Task } from "./types";

describe("nextReview", () => {
  it("틀리면 내일", () => expect(nextReview(2, false, "2026-12-03")).toEqual({ box: 0, due: "2026-12-04" }));
  it("맞히면 3일 → 7일", () => { expect(nextReview(0, true, "2026-12-03")).toEqual({ box: 1, due: "2026-12-06" }); expect(nextReview(1, true, "2026-12-03")).toEqual({ box: 2, due: "2026-12-10" }); });
  it("세 번째 맞히면 외움(null)", () => expect(nextReview(2, true, "2026-12-03")).toBeNull());
});
describe("chapterStats", () => {
  const mats = [{ id: "M", fileName: "데베필기본.pdf", title: "데베 필기본" }, { id: "N", fileName: "다른.pdf", title: "다른" }] as Material[];
  const tasks = [{ id: "a", pages: { materialId: "M", start: 9, end: 19 } }, { id: "b", pages: { materialId: "M", start: 20, end: 30 } }, { id: "c", pages: { materialId: "N", start: 9, end: 19 } }] as Task[];
  it("쪽과 출처로 항목에 모음", () => expect(chapterStats(tasks, mats, [
    { answer: 0, picked: 0, page: 12, source: "데베필기본.pdf" }, { answer: 0, picked: 1, page: 25, source: "데베필기본.pdf" },
    { answer: 1, picked: 1, page: 12, source: "다른.pdf" }, { answer: 0, page: 12 }, { answer: 0, picked: 0, page: 99 },
  ])).toEqual({ a: { right: 1, total: 1 }, b: { right: 0, total: 1 }, c: { right: 1, total: 1 } }));
});
describe("chapterStats: 과목·파일 이름", () => {
  // 실제로 있었던 일: 데베 Ch19(p.45~55) 퀴즈가 쪽이 겹치는 데시 L11(p.41~55)로 모였다
  const nfd = "데이터베이스_필기본.pdf".normalize("NFD"); // 맥에서 올린 파일 이름 형태
  const mats = [{ id: "DV", subjectId: "dv", fileName: "데이터시각화_필기본.pdf", title: "데시" }, { id: "DB", subjectId: "db", fileName: nfd, title: nfd }] as Material[];
  const tasks = [
    { id: "l11", subjectId: "dv", pages: { materialId: "DV", start: 41, end: 55 } },
    { id: "all", subjectId: "db", pages: { materialId: "DB", start: 1, end: 71 } },
    { id: "ch19", subjectId: "db", pages: { materialId: "DB", start: 45, end: 55 } },
  ] as Task[];
  const qs = [{ answer: 0, picked: 0, page: 46, source: "데이터베이스_필기본.pdf" }, { answer: 0, picked: 1, page: 55, source: "데이터베이스_필기본.pdf" }];
  it("풀어 쓴 한글 파일 이름도 같은 자료로 보고, 겹치면 가장 좁은 범위의 항목에 모은다", () =>
    expect(chapterStats(tasks.filter((t) => t.subjectId === "db"), mats, qs)).toEqual({ ch19: { right: 1, total: 2 } }));
  it("출처 자료를 못 찾고 쪽 범위가 걸린 자료가 여럿이면 짐작하지 않는다", () =>
    expect(chapterStats(tasks, mats, [{ answer: 0, picked: 0, page: 46, source: "모르는 파일.pdf" }])).toEqual({}));
});
describe("suggestAvailability", () => {
  const a = { weekday: 3.5, weekend: 8, overrides: {} };
  const logs = ["2026-11-30", "2026-12-01", "2026-12-02"].map((date) => ({ date, hoursSpent: 2 })); // 월~수 2시간씩
  it("평일 실제 2시간이면 2시간으로 제안", () => expect(suggestAvailability(logs, a, "2026-12-03")).toMatchObject({ weekday: 2 }));
  it("비슷하면 제안 없음", () => expect(suggestAvailability(logs.map((l) => ({ ...l, hoursSpent: 3.5 })), a, "2026-12-03")).toBeNull());
  it("본 날이 3일 미만이면 제안 없음", () => expect(suggestAvailability(logs.slice(1), a, "2026-12-03")).toBeNull());
});
