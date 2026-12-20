import { describe, expect, it } from "vitest";
import { shiftPages } from "./pdfEdit";
import type { ProgressLog, Task } from "./types";

describe("shiftPages: p.15 뒤에 한 쪽 넣으면", () => {
  const tasks = [
    { id: "a", subjectId: "db", pages: { materialId: "M", start: 9, end: 19 } },
    { id: "b", subjectId: "db", pages: { materialId: "M", start: 2, end: 8 } },
    { id: "c", subjectId: "db", pages: { materialId: "X", start: 20, end: 30 } },
  ] as Task[];
  const logs = [{ id: "1", taskId: "a", pageReached: 17 }, { id: "2", taskId: "a", pageReached: 12 }, { id: "3", taskId: "c", pageReached: 25 }] as ProgressLog[];
  const memos = [{ id: "m", subjectId: "db", materialId: "M", page: 16, text: "", at: "" }, { id: "n", subjectId: "db", materialId: "M", page: 15, text: "", at: "" }];
  const r = shiftPages("M", 15, tasks, logs, memos);
  it("범위 끝만 뒤로 밀림", () => expect(r.tasks[0].pages).toEqual({ materialId: "M", start: 9, end: 20 }));
  it("앞쪽 범위·다른 자료는 그대로", () => { expect(r.tasks[1].pages!.end).toBe(8); expect(r.tasks[2].pages!.start).toBe(20); });
  it("어디까지 봤어요도 밀림", () => expect(r.logs.map((l) => l.pageReached)).toEqual([18, 12, 25]));
  it("메모는 15쪽 그대로, 16쪽은 17쪽으로", () => expect(r.memos.map((m) => m.page)).toEqual([17, 15]));
});
