import { describe, expect, it } from "vitest";
import { useStore } from "./store";
import { addDays, buildSchedule, planKey, seoulToday } from "./scheduler";
import type { Subject, Task } from "./types";

const today = seoulToday();
const subjects: Subject[] = [
  { id: "a", name: "A", shortName: "A", examDate: addDays(today, 5), color: "#000" },
  { id: "b", name: "B", shortName: "B", examDate: addDays(today, 7), color: "#111" },
];
const tasks: Task[] = [
  { id: "a1", subjectId: "a", title: "a1", estHours: 3, doneFraction: 0, order: 0, kind: "study" },
  { id: "b1", subjectId: "b", title: "b1", estHours: 3, doneFraction: 0, order: 0, kind: "study" },
];
const logs = [{ id: "l1", date: addDays(today, -1), taskId: "a1", hoursSpent: 2, fractionDelta: 0.2 }];
const availability = { weekday: 6, weekend: 6, overrides: {} };

describe("지난 학기 보관", () => {
  it("보관하면 일정에서 빠지고, 과목·기록·고정은 그대로이며, 다시 꺼내면 돌아온다", () => {
    const pins = [{ taskId: "a1", date: addDays(today, 1), hours: 2 }];
    useStore.setState({ subjects, tasks, logs, pins, availability, materials: [], timer: { taskId: "a1", subjectId: "a", startedAt: Date.now() - 60_000 }, history: [] });
    const total = () => useStore.getState().logs.reduce((s, l) => s + l.hoursSpent, 0);
    const before = total();
    useStore.getState().archiveSubjects(["a"]);
    const st = useStore.getState();
    expect(st.subjects.find((s) => s.id === "a")).toMatchObject({ archivedAt: today, semester: expect.any(String) });
    expect(st.timer).toBeNull(); // 재던 타이머는 멈추고 기록으로 남는다
    expect(total()).toBeCloseTo(before + 60 / 3600, 3);
    expect(st.tasks).toEqual(tasks);
    expect(st.pins).toEqual(pins);
    const sch = buildSchedule({ subjects: st.subjects, tasks: st.tasks, availability, logs: st.logs, pins: st.pins, today });
    const placed = sch.days.flatMap((d) => d.slots.map((x) => x.taskId));
    expect(placed).not.toContain("a1");
    expect(placed).toContain("b1");
    expect(sch.conflicts).toEqual([]); // 보관 과목의 고정은 경고 없이 쉰다

    const sem = st.subjects.find((s) => s.id === "a")!.semester;
    const newExam = addDays(today, 10);
    useStore.getState().restoreSubject("a", newExam);
    const a = useStore.getState().subjects.find((s) => s.id === "a")!;
    expect(a.archivedAt).toBeUndefined();
    expect(a).toMatchObject({ examDate: newExam, semester: sem }); // 시험일을 바꿔도 학기는 그대로
    const sch2 = buildSchedule({ ...useStore.getState(), today });
    expect(sch2.days.flatMap((d) => d.slots.map((x) => x.taskId))).toContain("a1");
    useStore.getState().undo(); // 되돌리기로 다시 보관 상태
    expect(useStore.getState().subjects.find((s) => s.id === "a")!.archivedAt).toBe(today);
  });
  it("보관한 과목이 없으면 일정 지문이 예전과 같다 (저장한 일정을 다시 짜지 않음)", () => {
    const k = planKey({ subjects, tasks, availability, logs, pins: [], today });
    expect(k).toBe(planKey({ subjects: subjects.map((s) => ({ ...s, semester: "2026-2" })), tasks, availability, logs, pins: [], today }));
    expect(k).not.toBe(planKey({ subjects: [{ ...subjects[0], archivedAt: today }, subjects[1]], tasks, availability, logs, pins: [], today }));
  });
  it("다음 시험 준비: 지난 시험을 남기고 새 시험일로 다시 배치한다", () => {
    const past: Subject = { ...subjects[0], examDate: addDays(today, -2) };
    useStore.setState({ subjects: [past, subjects[1]], tasks, logs, pins: [], availability, materials: [], timer: null, history: [] });
    useStore.getState().nextExam("a", "기말고사", addDays(today, 9), "중간고사");
    const a = useStore.getState().subjects.find((s) => s.id === "a")!;
    expect(a).toMatchObject({ examName: "기말고사", examDate: addDays(today, 9), pastExams: [{ name: "중간고사", date: addDays(today, -2) }] });
    expect(useStore.getState().tasks).toEqual(tasks);
    expect(useStore.getState().logs).toEqual(logs);
    const sch = buildSchedule({ ...useStore.getState(), today });
    expect(sch.days.flatMap((d) => d.slots.map((x) => x.taskId))).toContain("a1");
  });
});

describe("다음 시험 준비도·회고는 앞 시험 몫을 섞지 않는다", () => {
  it("넘어갈 때의 진행률을 빼고, 그 뒤 퀴즈만 센다", async () => {
    const { readiness, examShare } = await import("./session");
    const prevDate = addDays(today, -3);
    const ts: Task[] = [
      { id: "m1", subjectId: "a", title: "중간 범위", estHours: 4, doneFraction: 1, order: 0, kind: "study" },
      { id: "f1", subjectId: "a", title: "기말 범위", estHours: 4, doneFraction: 0.5, order: 1, kind: "study" },
    ];
    const prev = { date: prevDate, base: { m1: 1, f1: 0 } };
    const old = new Date(Date.now() - 6 * 864e5).toISOString(), now = new Date().toISOString();
    const chats = { a: [
      { at: old, quiz: [0, 1, 2, 3].map(() => ({ answer: 0, picked: 0 })) }, // 중간고사 때 4문제 다 맞힘
      { at: now, quiz: [0, 1, 2].map(() => ({ answer: 0, picked: 1 })) }, // 기말 범위 3문제 다 틀림
    ] };
    expect(examShare("a", ts, prev)).toMatchObject({ planned: 4, progress: 0.5 });
    const r = readiness("a", ts, chats, prev);
    expect(r.progress).toBe(0.5);
    expect(r.acc).toBe(0);
    expect(r.answered).toBe(3);
    // 앞 시험이 없으면 예전과 같이 전체
    expect(readiness("a", ts, chats).progress).toBe(0.75);
  });
  it("다음 시험으로 넘어가면 그때 항목별 진행률을 남긴다", () => {
    useStore.setState({ subjects: [{ ...subjects[0], examDate: addDays(today, -1) }], tasks: [{ ...tasks[0], doneFraction: 0.8 }], logs: [], pins: [], timer: null, history: [] });
    useStore.getState().nextExam("a", "기말고사", addDays(today, 9), "중간고사");
    expect(useStore.getState().subjects[0].pastExams?.[0].base).toEqual({ a1: 0.8 });
  });
});
