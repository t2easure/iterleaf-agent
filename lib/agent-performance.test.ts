import { beforeEach, describe, expect, it } from "vitest";
import { performanceTraits } from "./agent";
import { useSide, type QuizQ } from "./side";
import { useStore } from "./store";
import type { Material, Subject, Task } from "./types";

const today = "2026-12-12";
const s: Subject = { id: "s", name: "데이터베이스", shortName: "데베", examDate: "2026-12-14", color: "#c00" };
const tasks: Task[] = [
  { id: "t1", subjectId: "s", title: "Ch1", estHours: 3, kind: "study", order: 0, doneFraction: 0.9, pages: { materialId: "m", start: 1, end: 10 } },
  { id: "t2", subjectId: "s", title: "Ch2", estHours: 3, kind: "study", order: 1, doneFraction: 0.2, pages: { materialId: "m", start: 11, end: 20 } },
];
const mats = [{ id: "m", subjectId: "s", title: "필기본", fileName: "필기본.pdf", type: "pdf", addedAt: "2026-12-01" }] as unknown as Material[];
const q = (page: number, ok: boolean): QuizQ => ({ q: "문항", choices: ["a", "b"], answer: 0, picked: ok ? 0 : 1, why: "", page, source: "필기본.pdf" });
const quiz = [...[1, 2, 3, 4, 5].map((p, i) => q(p, i < 2)), ...[11, 12, 13, 14, 15].map((p) => q(p, true)), q(0, true), q(0, true)]; // Ch1 2/5, Ch2 5/5, 과목 9/12 = 75%

beforeEach(() => {
  useStore.setState({ subjects: [s], tasks, materials: mats, logs: [], pins: [] });
  useSide.setState({ wrong: [], chats: { s: [
    { role: "assistant", text: "", at: "2026-12-10T10:00:00", quiz },
    { role: "assistant", text: "", at: "2026-12-13T10:00:00", quiz: [q(1, false), q(2, false), q(3, false), q(4, false), q(5, false)] }, // 기준 날짜 이후: 세지 않는다
  ] } });
});

describe("퀴즈·모의고사 기반 학습 특성", () => {
  it("과목 정답률은 기준 날짜까지 푼 문항만 센다", () => {
    const t = performanceTraits(s, today).find((x) => x.key === "quiz-s")!;
    expect(t.known).toBe(true);
    expect(t.evidence).toContain("12문항 중 9개");
  });
  it("진도는 높은데 정답률이 낮은 단원과, 진도는 낮은데 이미 잘 푸는 단원을 구분한다", () => {
    const tr = performanceTraits(s, today);
    const weak = tr.find((x) => x.key === "unit-weak-t1")!, strong = tr.find((x) => x.key === "unit-strong-t2")!;
    expect(weak.basis).toBe("inference");
    expect(weak.text).toContain("진도는 90%인데 정답률 40%");
    expect(strong.text).toContain("이미 100% 맞혀요");
  });
  it("문항이 부족하면 판단을 미룬다", () => {
    useSide.setState({ chats: { s: [{ role: "assistant", text: "", at: "2026-12-10T10:00:00", quiz: quiz.slice(0, 6) }] } });
    const tr = performanceTraits(s, today);
    expect(tr).toHaveLength(1);
    expect(tr[0].known).toBe(false);
  });
});

describe("단원별 학습 상태표", () => {
  it("완료 단원도 넣고, 기록 없음(null)과 0시간을 구분하고, 연결이 불확실한 문항은 빼고 센다", async () => {
    const { unitStatus } = await import("./agent");
    const t3: Task = { id: "t3", subjectId: "s", title: "Ch1 다른판", estHours: 1, kind: "study", order: 2, doneFraction: 0, pages: { materialId: "m", start: 1, end: 10 } }; // t1과 범위가 같음
    useStore.setState({ tasks: [...tasks, t3], logs: [{ id: "l", taskId: "t2", date: "2026-12-11", hoursSpent: 0, fractionDelta: 0.1 }] as never });
    useSide.setState({ wrong: [{ ...q(12, false), id: "w", subjectId: "s", at: "2026-12-11", box: 0 }] as never });
    const u = unitStatus("s", today);
    const by = Object.fromEntries(u.units.map((x) => [x.task_id, x]));
    expect(by.t1.progress).toBe(90);
    expect(by.t1.quiz_answered).toBe(0); // t1·t3 범위가 같아 어느 단원인지 불확실: 연결하지 않음
    expect(by.t1.spent_hours).toBeNull();
    expect(by.t2.spent_hours).toBe(0);
    expect(by.t2.quiz_answered).toBe(5);
    expect(by.t2.judged).toBe(true);
    expect(by.t2.open_wrong).toBe(1);
    expect(u.unlinked_quiz).toBe(7); // Ch1 범위 5문항 + 쪽 없는 2문항
  });
});

describe("맞춤 학습 점검", () => {
  it("고른 단원의 기존 문항만, 미해결 오답 먼저, 중복 없이, 답을 지워 만든다. 풀면 단원 상태표가 그 결과를 읽는다", async () => {
    const { buildCheckQuiz, unitStatus, applyProposal } = await import("./agent");
    const { answerQuiz } = await import("./side");
    useStore.setState({ tasks, logs: [] });
    const wrongQ = { ...q(3, false), q: "오답 문항" };
    useSide.setState({ wrong: [{ ...wrongQ, id: "w1", subjectId: "s", at: "2026-12-10", box: 0 }] as never,
      chats: { s: [{ role: "assistant", text: "", at: "2026-12-10T10:00:00", quiz: [...quiz, wrongQ, { ...q(4, true) }] }] } });
    const qz = buildCheckQuiz("s", ["t1"], 4, today);
    expect(qz[0].q).toBe("오답 문항");
    expect(qz.every((x) => x.picked === undefined)).toBe(true);
    expect(new Set(qz.map((x) => x.q + x.page)).size).toBe(qz.length);
    expect(qz.every((x) => (x.page ?? 0) >= 1 && (x.page ?? 0) <= 10)).toBe(true); // t1 범위(1~10쪽)만
    const before = unitStatus("s", today).units.find((u) => u.task_id === "t1")!;
    applyProposal({ kind: "test", subject_id: "s", test: { units: [{ task_id: "t1", title: "Ch1" }], count: 3, minutes: 5 } } as never, today, {} as never);
    const msg = useSide.getState().chats.s.at(-1)!;
    expect(msg.check?.units).toEqual(["t1"]);
    msg.quiz!.forEach((x, i) => answerQuiz("s", msg.at, i, x.answer)); // 전부 맞힘
    const after = unitStatus("s", "2026-12-31").units.find((u) => u.task_id === "t1")!;
    expect(msg.quiz!.map((x) => x.q)).toEqual(["오답 문항", "문항"]); // 같은 문장의 문항은 한 번만(테스트 데이터의 다른 문항은 문장이 모두 같다)
    expect(after.quiz_answered).toBe(before.quiz_answered + msg.quiz!.length);
    expect(after.open_wrong).toBe(0); // 다시 맞힌 오답은 오답 노트에서 빠진다
  });
});

describe("공부를 끝냈는데 정답률이 낮은 단원 사건", () => {
  const sched = { shortages: [], factors: {} } as never;
  it("진도 80% 이상·문항 5개 이상·과목보다 10%p 이상 낮은 단원이 있으면 사건을 만든다", async () => {
    const { detectEvents } = await import("./agent");
    const ev = detectEvents(sched, today).filter((e) => e.kind === "understanding_gap");
    expect(ev.map((e) => e.key)).toEqual(["t1"]); // Ch1 진도 90%, 2/5=40% < 과목 75%-10. Ch2는 진도 20%라 제외
  });
  it("진도가 낮거나, 시험이 7일보다 멀거나, 과목 문항이 10개 미만이면 만들지 않는다", async () => {
    const { detectEvents } = await import("./agent");
    useStore.setState({ tasks: tasks.map((t) => ({ ...t, doneFraction: 0.5 })) });
    expect(detectEvents(sched, today).some((e) => e.kind === "understanding_gap")).toBe(false);
    useStore.setState({ tasks, subjects: [{ ...s, examDate: "2026-12-25" }] });
    expect(detectEvents(sched, today).some((e) => e.kind === "understanding_gap")).toBe(false);
    useStore.setState({ subjects: [s] });
    useSide.setState({ chats: { s: [{ role: "assistant", text: "", at: "2026-12-10T10:00:00", quiz: quiz.slice(0, 9) }] } }); // 과목 문항 9개(10개 미만)
    expect(detectEvents(sched, today).some((e) => e.kind === "understanding_gap")).toBe(false);
  });
});
