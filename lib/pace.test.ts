import { describe, expect, it } from "vitest";
import { paceLine, paceRows, paceSum, paceText } from "./pace";
import { mockRanges, rangeText } from "./review";
import type { Material, Task } from "./types";

const T = (o: Partial<Task>): Task => ({ id: "t", subjectId: "db", title: "x", kind: "study", estHours: 2, doneFraction: 0, order: 0, ...o } as Task);
const L = (taskId: string, hoursSpent: number, fractionDelta: number, pageReached?: number) => ({ taskId, hoursSpent, fractionDelta, pageReached });

describe("paceRows: 실제 기록에서 '이 속도면 전체 몇 시간'", () => {
  it("끝낸 항목: 실제 시간 ÷ 시간과 함께 기록된 진도", () => {
    const [r] = paceRows([T({ doneFraction: 1 })], [L("t", 1.2, 0.4), L("t", 1.8, 0.6)]);
    expect(r).toMatchObject({ state: "done", actualHours: 3, timedPct: 100 });
    expect(r.impliedTotal).toBeCloseTo(3);
  });
  it("진도 없이 시간만 잰 기록도 그 항목 시간에 넣는다", () => {
    const [r] = paceRows([T({ doneFraction: 0.4 })], [L("t", 0.5, 0), L("t", 0.5, 0.4)]);
    expect(r.state).toBe("doing");
    expect(r.impliedTotal).toBeCloseTo(2.5); // 1시간에 40%
  });
  it("시간 없이 올린 진도는 빼고, 시간과 함께 기록된 진도로만 속도를 구한다", () => {
    const [r] = paceRows([T({ doneFraction: 1 })], [L("t", 1, 0.5), L("t", 0, 0.5)]);
    expect(r.impliedTotal).toBeCloseTo(2); // 실제 1시간이 전부가 아니라 절반 분량
  });
  it("시간과 함께 기록된 진도가 25% 미만이면 속도를 믿지 않는다", () => {
    expect(paceRows([T({ doneFraction: 1 })], [L("t", 0.1, 0.1), L("t", 0, 0.9)])[0].impliedTotal).toBeNull();
    expect(paceRows([T({ doneFraction: 1 })], [])[0]).toMatchObject({ state: "done", impliedTotal: null, actualHours: 0 });
  });
  it("쪽 범위가 있으면 쪽당 시간과 본 쪽 수", () => {
    const [r] = paceRows([T({ doneFraction: 0.5, pages: { materialId: "M", start: 9, end: 18 } })], [L("t", 1, 0.5, 13)]);
    expect(r.pages).toMatchObject({ count: 10, done: 5 });
    expect(r.minPerPage).toBeCloseTo(12); // 전체 2시간 ÷ 10쪽
  });
});

describe("paceSum·paceText", () => {
  const tasks = [
    T({ id: "a", title: "Ch13", estHours: 2, doneFraction: 1, pages: { materialId: "M", start: 1, end: 10 } }),
    T({ id: "b", title: "Ch17", estHours: 2, doneFraction: 0.5, order: 1 }),
    T({ id: "c", title: "Ch18", estHours: 1.5, order: 2 }),
    T({ id: "z", subjectId: "rp", title: "치트시트", kind: "practice", estHours: 4, doneFraction: 1 }),
  ];
  const logs = [L("a", 3, 1), L("b", 1.5, 0.5), L("z", 4, 1)];
  it("기존 예상 대비 배수와 쪽당 평균", () => {
    const s = paceSum(paceRows(tasks, logs).filter((r) => r.subjectId === "db"));
    expect(s.tasks).toBe(2);
    expect(s.ratio).toBeCloseTo(6 / 4); // (3 + 3) ÷ (2 + 2)
    expect(s.minPerPage).toBeCloseTo(18); // 3시간 ÷ 10쪽
    expect(paceLine(s)).toBe("기존 예상의 1.5배 · 쪽당 18분 (항목 2개 기준)");
  });
  it("Claude에게 줄 설명에 항목별 사실과 요약이 들어간다", () => {
    const txt = paceText({ subjectId: "db", tasks, logs, docName: () => "doc1.pdf" });
    expect(txt).toContain("[a] Ch13 (개념): 끝냄 · 기존 예상 2시간 · 실제 기록 3시간 → 이 속도면 항목 전체에 약 3시간 · doc1.pdf p.1–10 (10쪽), 쪽당 약 18분");
    expect(txt).toContain("[b] Ch17 (개념): 진행 50% · 기존 예상 2시간 · 실제 기록 1.5시간 → 이 속도면 항목 전체에 약 3시간");
    expect(txt).toContain("[c] Ch18 (개념): 아직 안 함 · 기존 예상 1.5시간");
    expect(txt).not.toContain("[z]"); // 다른 과목 항목은 요약에만
    expect(txt).toContain("이 과목 요약: 속도를 알 수 있는 항목 2개 · 기존 예상의 1.5배 걸림 · 쪽당 평균 18분");
    expect(txt).toContain("전체 과목 요약: 속도를 알 수 있는 항목 3개 · 기존 예상의 1.3배 걸림 · 쪽당 평균 18분 · 종류별: 개념 1.5배, 문제풀이 1.0배");
  });
  it("기록이 없으면 없다고 말한다", () => expect(paceText({ subjectId: "db", tasks, logs: [], docName: () => undefined })).toContain("이 과목 요약: 속도를 알 수 있는 기록이 아직 없음"));
});

describe("mockRanges: 모의고사 범위는 공부한 곳까지", () => {
  const mats = [{ id: "M", fileName: "데베필기본.pdf", title: "데베 필기본" }] as Material[];
  const tasks = [
    T({ id: "a", title: "Ch13", doneFraction: 1, order: 0, pages: { materialId: "M", start: 9, end: 19 } }),
    T({ id: "b", title: "Ch17", doneFraction: 0.36, order: 1, pages: { materialId: "M", start: 20, end: 30 } }),
    T({ id: "c", title: "Ch18", order: 2, pages: { materialId: "M", start: 31, end: 40 } }),
    T({ id: "d", title: "2회독", kind: "review", order: 3 }),
    T({ id: "e", title: "개념만", order: 4, doneFraction: 0.5 }),
    T({ id: "x", subjectId: "rp", title: "다른 과목" }),
  ];
  const r = mockRanges(tasks, [{ taskId: "b", hoursSpent: 0.9, pageReached: 23 }], mats, "db");
  it("개념·쪽 범위 항목만, 순서대로 (복습·다른 과목 제외)", () => expect(r.map((x) => x.id)).toEqual(["a", "b", "c", "e"]));
  it("끝낸 항목은 전체, 진행 중은 본 쪽까지, 안 한 항목은 공부 안 함", () => {
    expect(r[0]).toMatchObject({ studied: true, from: 9, to: 19, partial: false });
    expect(r[1]).toMatchObject({ studied: true, from: 20, to: 23, partial: true });
    expect(r[2]).toMatchObject({ studied: false, from: 31, to: 40, partial: false });
  });
  it("본 쪽 기록이 없으면 진행률로 어림", () => expect(mockRanges(tasks, [], mats, "db")[1]).toMatchObject({ to: 23, partial: true })); // 20 + round(0.36×11) − 1
  it("Claude에게 줄 말", () => {
    expect(rangeText(r[1])).toBe("Ch17 (데베필기본.pdf p.20~23, 여기까지만 공부함)");
    expect(rangeText(r[3])).toBe("개념만");
  });
});
