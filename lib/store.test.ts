import { describe, expect, it } from "vitest";
import { migrateData } from "./store";
import { EVENING, seedTasks } from "./seed";

// 개편 전 앱이 저장하던 모양 그대로
const old = {
  subjects: [
    { id: "rp", name: "RP (확률 및 랜덤과정)", examDate: "2026-12-10", color: "#ef4444" },
    { id: "x1", name: "내가 추가한 과목", examDate: "2026-12-20", color: "#000000" },
  ],
  tasks: seedTasks,
  availability: { weekday: 3.5, weekend: 8, overrides: { "2026-12-05": { hours: 8, note: "토" }, "2026-12-10": { hours: 3.5, note: "RP 시험 · 저녁만" }, "2026-12-08": { hours: 2, note: "약속" } } },
  logs: [{ id: "l1", date: "2026-12-02", taskId: "rp-1", hoursSpent: 1, fractionDelta: 0.3 }],
  materials: [{ id: "m1", subjectId: "rp", title: "치트시트", type: "file", addedAt: "x", linkedTaskIds: ["rp-1"] }],
};

describe("예전 데이터 Migration", () => {
  const d = migrateData(old);
  it("짧은 이름을 채우고, 사용자가 만든 과목은 이름을 그대로 쓴다", () => {
    expect(d.subjects[0]).toMatchObject({ name: "확률 및 랜덤과정", shortName: "RP" });
    expect(d.subjects[1]).toMatchObject({ name: "내가 추가한 과목", shortName: "내가 추가한 과목" });
  });
  it("예전 seed 메모만 바꾸고 직접 쓴 메모와 시간은 그대로 둔다", () => {
    expect(d.availability.overrides["2026-12-05"]).toEqual({ hours: 8, note: "" });
    expect(d.availability.overrides["2026-12-10"]).toEqual({ hours: 3.5, note: EVENING });
    expect(d.availability.overrides["2026-12-08"]).toEqual({ hours: 2, note: "약속" });
  });
  it("기록·자료·진행률을 잃지 않고, 고정 목록을 추가한다", () => {
    expect(d.logs).toEqual(old.logs);
    expect(d.materials).toEqual(old.materials);
    expect(d.tasks).toEqual(old.tasks); // 내용이 그대로인지 (Migration이 새 배열을 만들 수 있음)
    expect(d.pins).toEqual([{ taskId: "dv-1", date: "2026-12-02", hours: 1.5 }]);
  });
  it("새 형식(고정 포함) 백업은 그대로 되돌아온다", () => {
    expect(migrateData(d)).toEqual(d);
  });
  it("플래너 백업이 아니면 거부한다", () => expect(() => migrateData({ foo: 1 })).toThrow());
});

describe("문제풀이 종류 Migration과 기록 보존", () => {
  it("seed의 문제풀이 세 항목만 practice로 바꾸고, 제목을 바꾼 항목은 그대로 둔다", () => {
    const tasks = seedTasks.map((t) => (t.id === "rp-2" || t.id === "dv-7" || t.id === "db-7" ? { ...t, kind: "study" as const } : t))
      .map((t) => (t.id === "dv-7" ? { ...t, title: "내가 바꾼 제목" } : t));
    const d = migrateData({ ...old, tasks });
    expect(d.tasks.find((t) => t.id === "rp-2")!.kind).toBe("practice");
    expect(d.tasks.find((t) => t.id === "db-7")!.kind).toBe("practice");
    expect(d.tasks.find((t) => t.id === "dv-7")!.kind).toBe("study");
    expect(d.tasks.find((t) => t.id === "rp-2")!.estHours).toBe(3);
  });
  it("공부 항목을 지워도 기록은 남고 제목·과목 이름을 알 수 있다", async () => {
    const { annotate } = await import("./store");
    const logs = annotate(old.logs, seedTasks, new Set(["rp-1"]), "RP");
    expect(logs[0]).toMatchObject({ taskId: "rp-1", hoursSpent: 1, taskTitle: "치트시트 작성", subjectName: "RP" });
  });
});

import { byDayOrder, moveId } from "./store";
describe("하루 공부 순서", () => {
  it("정한 순서대로, 정하지 않은 건 원래 순서로 뒤에", () => {
    expect(byDayOrder(["a", "b", "c", "d"], (x) => x, ["c", "a"])).toEqual(["c", "a", "b", "d"]);
    expect(byDayOrder(["a", "b"], (x) => x, undefined)).toEqual(["a", "b"]);
  });
  it("끌어 놓으면 대상 앞·뒤로", () => {
    expect(moveId(["a", "b", "c"], "c", "a")).toEqual(["c", "a", "b"]);
    expect(moveId(["a", "b", "c"], "a", "c", true)).toEqual(["b", "c", "a"]);
    expect(moveId(["a", "b"], "a", "x")).toEqual(["a", "b"]);
  });
});

import { shiftPagesMany } from "./pdfEdit";
describe("shiftPagesMany", () => {
  it("끼운 쪽 뒤의 쪽 번호만 민다 (원본 쪽 번호 기준)", () => {
    const tasks = [{ id: "a", subjectId: "s", title: "A", estHours: 1, order: 0, kind: "study", doneFraction: 0, pages: { materialId: "m", start: 23, end: 29 } }] as never[];
    const r = shiftPagesMany("m", [{ after: 25, n: 2 }, { after: 0, n: 1 }], tasks, [], [{ id: "x", materialId: "m", subjectId: "s", page: 30, text: "", at: "" }] as never[]);
    expect((r.tasks[0] as { pages: { start: number; end: number } }).pages).toEqual({ materialId: "m", start: 24, end: 32 });
    expect(r.memos[0].page).toBe(33);
  });
});

import { parsePageDelete, unshiftPages } from "./pdfEdit";
describe("쪽 지우기", () => {
  it("요청 읽기", () => {
    expect(parsePageDelete("p.30 지워줘")).toEqual({ from: 30, to: 30 });
    expect(parsePageDelete("30p 없애줘")).toEqual({ from: 30, to: 30 });
    expect(parsePageDelete("30~32쪽 삭제")).toEqual({ from: 30, to: 32 });
    expect(parsePageDelete("이 쪽 빼 줘", 12)).toEqual({ from: 12, to: 12 });
    expect(parsePageDelete("p.30 지우고 설명 추가해 줘")).toBeNull();
    expect(parsePageDelete("p.30에 예시 더해 줘")).toBeNull();
  });
  it("지운 뒤 쪽 번호", () => {
    const tasks = [{ id: "a", subjectId: "s", title: "A", estHours: 1, order: 0, kind: "study", doneFraction: 0, pages: { materialId: "m", start: 29, end: 35 } }] as never[];
    const r = unshiftPages("m", 30, 31, 79, tasks, [], [{ id: "x", materialId: "m", subjectId: "s", page: 30, text: "", at: "" }, { id: "y", materialId: "m", subjectId: "s", page: 40, text: "", at: "" }] as never[]);
    expect((r.tasks[0] as { pages: { start: number; end: number } }).pages).toEqual({ materialId: "m", start: 29, end: 33 });
    expect(r.memos.map((m) => m.page)).toEqual([38]);
  });
});
