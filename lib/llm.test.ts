import { describe, expect, it } from "vitest";
import { applyChanges, parseChanges, progressLogs } from "./llm";
import { seedSubjects, seedTasks } from "./seed";

const ordered = (ts: ReturnType<typeof applyChanges>, sid: string) =>
  ts.filter((t) => t.subjectId === sid).sort((a, b) => a.order - b.order).map((t) => t.id);

describe("llm 조정", () => {
  it("코드 블록 안 JSON을 읽고 잘못된 항목은 걸러낸다", () => {
    const text = '네, 조정안입니다.\n```json\n{"changes":[{"op":"update","taskId":"db-7","estHours":4},{"op":"remove","taskId":"nope"},{"op":"add","subjectId":"db","title":"x","estHours":-1}]}\n```';
    const { changes, errors } = parseChanges(text, seedTasks, seedSubjects);
    expect(changes).toHaveLength(1);
    expect(errors).toHaveLength(2);
  });

  it("수정·추가·삭제·순서 이동을 적용한다", () => {
    let n = 0;
    const out = applyChanges(
      seedTasks,
      [
        { op: "update", taskId: "rp-3", estHours: 2.3, after: "first" },
        { op: "add", subjectId: "rp", title: "새 Task", estHours: 1, after: "rp-1" },
        { op: "remove", taskId: "rp-2" },
      ],
      () => `new-${n++}`,
    );
    expect(out.find((t) => t.id === "rp-3")!.estHours).toBe(2.5);
    expect(ordered(out, "rp")).toEqual(["rp-3", "rp-1", "new-0", "rp-4"]);
    expect(ordered(out, "db")).toEqual(ordered(seedTasks, "db")); // 다른 과목은 그대로
  });
});

describe("진도 메모 반영", () => {
  it("progress는 누적 %로 진행률을 바꾸고 delta 기록을 만든다", () => {
    const tasks = seedTasks.map((t) => (t.id === "rp-1" ? { ...t, doneFraction: 0.2 } : t));
    const text = '{"changes":[{"op":"progress","taskId":"rp-1","done":60,"hoursSpent":1.5},{"op":"progress","taskId":"rp-2","done":150}],"questions":["lec5까지가 끝까지인지?"]}';
    const { changes, errors, questions } = parseChanges(text, tasks, seedSubjects);
    expect(errors).toHaveLength(1); // done 150은 거부
    expect(questions).toEqual(["lec5까지가 끝까지인지?"]);
    expect(applyChanges(tasks, changes, () => "x").find((t) => t.id === "rp-1")!.doneFraction).toBe(0.6);
    const [log] = progressLogs(tasks, changes, "2026-12-02", () => "l1");
    expect(log.fractionDelta).toBeCloseTo(0.4);
    expect(log.hoursSpent).toBe(1.5);
  });
});

describe("위험한 변경 표시", () => {
  it("진행률이 줄거나 기록·고정이 있는 항목을 지우면 알려준다", async () => {
    const { changeRisk } = await import("./llm");
    const tasks = seedTasks.map((t) => (t.id === "rp-1" ? { ...t, doneFraction: 0.5 } : t));
    const logs = [{ id: "l", date: "2026-12-02", taskId: "rp-1", hoursSpent: 1, fractionDelta: 0.5 }];
    const pins = [{ taskId: "dv-1", date: "2026-12-02", hours: 1.5 }];
    expect(changeRisk({ op: "progress", taskId: "rp-1", done: 30 }, tasks, logs, pins, "2026-12-02")).toContain("낮아져요");
    expect(changeRisk({ op: "remove", taskId: "rp-1" }, tasks, logs, pins, "2026-12-02")).toContain("기록");
    expect(changeRisk({ op: "remove", taskId: "dv-1" }, tasks, logs, pins, "2026-12-02")).toContain("고정");
    expect(changeRisk({ op: "progress", taskId: "rp-1", done: 80 }, tasks, logs, pins, "2026-12-02")).toBe("");
  });

  it("Claude 변경을 적용해도 공부 기록은 그대로 남는다 (applyChanges는 공부 항목만 바꾼다)", () => {
    const out = applyChanges(seedTasks, [{ op: "remove", taskId: "rp-1" }], () => "x");
    expect(out.find((t) => t.id === "rp-1")).toBeUndefined();
    // 기록은 store의 logs에 따로 있고 applyChanges는 받지도 않는다 → 적용 코드(ClaudePanel)는 logs에 추가만 한다
    expect(progressLogs(seedTasks, [{ op: "remove", taskId: "rp-1" }], "2026-12-02", () => "y")).toEqual([]);
  });
});

describe("날짜 지정·공부 가능 시간 변경", () => {
  it("pin·hours를 읽고, 공부 항목을 잘못 추가하지 않으며, 고정·공부 시간에 반영한다", async () => {
    const { applyPlanChanges } = await import("./llm");
    const text = '대화 끝! 아래로 정리했어.\n```json\n{"changes":[{"op":"pin","taskId":"db-1","date":"2026-12-02","hours":2},{"op":"hours","date":"2026-12-02","hours":5},{"op":"pin","taskId":"db-1","date":"12/2","hours":2}]}\n```';
    const { changes, errors } = parseChanges(text, seedTasks, seedSubjects);
    expect(changes).toHaveLength(2);
    expect(errors).toHaveLength(1);
    expect(applyChanges(seedTasks, changes, () => "x")).toHaveLength(seedTasks.length);
    const r = applyPlanChanges([], { weekday: 3.5, weekend: 8, overrides: {} }, seedTasks, changes);
    expect(r.pins).toEqual([{ taskId: "db-1", date: "2026-12-02", hours: 2 }]);
    expect(r.availability.overrides["2026-12-02"].hours).toBe(5);
  });
  it("그날 하겠다고 고정한 공부는 공부 가능 시간을 넘어도 그날 다 들어간다 (오늘 이미 한 공부 포함)", async () => {
    const { applyPlanChanges } = await import("./llm");
    const { buildSchedule } = await import("./scheduler");
    const today = "2026-12-02";
    const db = seedTasks.filter((t) => t.subjectId === "db").sort((a, b) => a.order - b.order).slice(0, 3);
    const logs = [{ id: "l", date: today, taskId: seedTasks.find((t) => t.subjectId !== "db")!.id, hoursSpent: 4, fractionDelta: 0.2 }];
    const changes = db.map((t) => ({ op: "pin" as const, taskId: t.id, date: today, hours: t.estHours * (1 - t.doneFraction) }));
    const r = applyPlanChanges([], { weekday: 5, weekend: 8, overrides: {} }, seedTasks, changes, logs);
    const want = changes.reduce((a, c) => a + c.hours, 0);
    expect(r.availability.overrides[today].hours).toBeGreaterThanOrEqual(want + 4);
    const s = buildSchedule({ subjects: seedSubjects, tasks: seedTasks, availability: r.availability, logs, pins: r.pins, today });
    for (const t of db) expect(s.days[0].slots.find((x) => x.taskId === t.id)?.hours ?? 0, t.title).toBeGreaterThanOrEqual(t.estHours * (1 - t.doneFraction) - 0.5);
    expect(s.conflicts.filter((c) => c.includes("모자라"))).toEqual([]);
  });
});

describe("앱 안 채팅 (계획 조정)", () => {
  it("대화가 오면 진도 메모 대신 대화가 들어가고, 채팅 안내가 붙는다", async () => {
    const { buildPrompt } = await import("./llm");
    const { buildSchedule } = await import("./scheduler");
    const { seedAvailability, seedSubjects, seedTasks } = await import("./seed");
    const base = { today: "2026-12-02", subjects: seedSubjects, tasks: seedTasks, availability: seedAvailability, logs: [], materials: [], memo: "" };
    const schedule = buildSchedule({ ...base, pins: [] });
    const txt = buildPrompt({ ...base, schedule, chat: [{ role: "user", text: "데베 계획 중에 ch14가 없는데" }, { role: "assistant", text: "Ch14 Indexing을 추가할까요?" }, { role: "user", text: "응 추가해" }] });
    expect(txt).toContain("## 지금까지의 대화");
    expect(txt).toContain("나: 데베 계획 중에 ch14가 없는데\n너: Ch14 Indexing을 추가할까요?\n나: 응 추가해");
    expect(txt).toContain("앱 안의 채팅창");
    expect(txt).not.toContain("## 진도 메모");
    expect(buildPrompt({ ...base, schedule, memo: "RP 1시간" })).toContain("## 진도 메모 (내가 쓴 말 그대로)\nRP 1시간");
  });
  it("답에서 글과 JSON을 나눈다", async () => {
    const { splitReply } = await import("./llm");
    expect(splitReply("Ch14를 추가할게요.\n```json\n{\"changes\":[{\"op\":\"add\"}]}\n```\n적용해 주세요.")).toEqual({ prose: "Ch14를 추가할게요.\n\n적용해 주세요.", json: true });
    expect(splitReply("{\"changes\":[]}")).toEqual({ prose: "", json: true });
    expect(splitReply("어느 날로 옮길까요? {토요일, 일요일} 중에서요.")).toEqual({ prose: "어느 날로 옮길까요? {토요일, 일요일} 중에서요.", json: false });
    expect(splitReply("그냥 답")).toEqual({ prose: "그냥 답", json: false });
  });
});

describe("새 항목의 기본 위치", () => {
  it("위치를 정하지 않은 새 항목은 개념 → 문제풀이 → 복습 순서에 맞는 자리에", async () => {
    const { applyChanges } = await import("./llm");
    const T = (id: string, kind: "study" | "practice" | "review", order: number) => ({ id, subjectId: "db", title: id, kind, estHours: 1, doneFraction: 0, order });
    const tasks = [T("a", "study", 0), T("b", "study", 1), T("p", "practice", 2), T("r1", "review", 3), T("r2", "review", 4), { ...T("z", "study", 0), subjectId: "rp" }];
    let n = 0;
    const out = applyChanges(tasks as never, [
      { op: "add", subjectId: "db", title: "Ch14", estHours: 2, kind: "study" },
      { op: "add", subjectId: "db", title: "최종 훑기", estHours: 1, kind: "review" },
      { op: "add", subjectId: "db", title: "맨 앞", estHours: 1, after: "first" },
    ], () => `new${n++}`);
    const order = out.filter((t) => t.subjectId === "db").sort((x, y) => x.order - y.order).map((t) => t.title);
    expect(order).toEqual(["맨 앞", "a", "b", "Ch14", "p", "r1", "r2", "최종 훑기"]); // 개념은 문제풀이 앞
  });
});

describe("시험 날짜 바꾸기 (exam)", () => {
  it("검증하고 과목의 시험일만 바꾼다", async () => {
    const { parseChanges, applySubjectChanges, describeChange } = await import("./llm");
    const subjects = [{ id: "ec", name: "경제학원론", shortName: "경제", examDate: "2026-12-17", color: "#000" }];
    const tasks = [{ id: "ec-0", subjectId: "ec", title: "수요와 공급", estHours: 2, kind: "study" as const, order: 0, doneFraction: 0 }];
    const { changes, errors } = parseChanges('{"changes":[{"op":"exam","subjectId":"ec","date":"2026-12-12"},{"op":"exam","subjectId":"zz","date":"2026-12-12"},{"op":"exam","subjectId":"ec","date":"12/12"}]}', tasks, subjects);
    expect(changes).toHaveLength(1);
    expect(errors).toHaveLength(2);
    expect(applySubjectChanges(subjects, changes)[0].examDate).toBe("2026-12-12");
    expect(describeChange(changes[0], tasks, subjects)).toContain("시험 날짜");
  });
});

describe("계획 조정에서 앱 설정 바꾸기", () => {
  it("새 과목과 그 과목의 Task, 과목 정보, 기본 시간, 고정 풀기, 과목 삭제", async () => {
    const { parseChanges, applySubjectChanges, applyChanges, applyPlanChanges, changeRisk } = await import("./llm");
    const subjects = [{ id: "ec", name: "경제", shortName: "경제", examDate: "2026-12-17", color: "#000000" }, { id: "db", name: "DB", shortName: "DB", examDate: "2026-12-14", color: "#111111", sample: true }];
    const tasks = [{ id: "ec-0", subjectId: "ec", title: "수요", estHours: 2, kind: "study" as const, order: 0, doneFraction: 0 }, { id: "db-0", subjectId: "db", title: "SQL", estHours: 1, kind: "study" as const, order: 0, doneFraction: 0 }];
    const json = JSON.stringify({ changes: [
      { op: "addSubject", subjectId: "os", name: "운영체제", examDate: "2026-12-19" },
      { op: "add", subjectId: "os", title: "프로세스", estHours: 2 },
      { op: "subject", subjectId: "db", shortName: "데베", color: "#6d8ec3" },
      { op: "weekly", weekday: 4.2 },
      { op: "unpin", taskId: "ec-0", date: "2026-12-05" },
      { op: "removeSubject", subjectId: "ec" },
    ] });
    const { changes, errors } = parseChanges(json, tasks, subjects);
    expect(errors).toEqual([]);
    const subs = applySubjectChanges(subjects, changes);
    expect(subs.map((s) => s.id)).toEqual(["db", "os"]);
    expect(subs[0]).toMatchObject({ shortName: "데베", color: "#6d8ec3" });
    expect(subs[0].sample).toBeUndefined();
    const next = applyChanges(tasks, changes, () => "new-1");
    expect(next.map((t) => t.subjectId).sort()).toEqual(["db", "os"]);
    const plan = applyPlanChanges([{ taskId: "ec-0", date: "2026-12-05", hours: 1 }], { weekday: 3, weekend: 6, overrides: {} }, next, changes);
    expect(plan.availability.weekday).toBe(4);
    expect(plan.pins).toEqual([]);
    expect(changeRisk(changes[5], tasks, [], [], "2026-12-03")).toContain("사라져요");
  });
});

describe("다시 짜기: AI가 날짜별 일정을 직접 짠다", () => {
  it("plan을 읽어 그대로 쓰고(잘못된 항목은 버림), 나중에 기록이 생겨도 그 배치를 유지한다", async () => {
    const { parsePlan } = await import("./llm");
    const { buildSchedule } = await import("./scheduler");
    const today = "2026-12-02";
    const db = seedTasks.filter((t) => t.subjectId === "db").sort((a, b) => a.order - b.order);
    // 지시: 데베 첫 두 항목을 오늘 다, 셋째는 12/5에
    const text = `오늘 데베를 몰았어요.\n\`\`\`json\n${JSON.stringify({ plan: [
      { date: today, slots: [{ taskId: db[0].id, hours: db[0].estHours }, { taskId: db[1].id, hours: db[1].estHours }, { taskId: "nope", hours: 1 }] },
      { date: "2026-12-05", slots: [{ taskId: db[2].id, hours: db[2].estHours }] },
      { date: "2026-11-01", slots: [{ taskId: db[3].id, hours: 1 }] },
    ], changes: [] })}\n\`\`\``;
    const plan = parsePlan(text, seedTasks, today)!;
    expect(plan.map((d) => d.date)).toEqual([today, "2026-12-05"]);
    expect(plan[0].slots).toHaveLength(2);
    // 실제처럼: 기본 시간은 그대로, AI가 정한 날만 그 일정만큼 늘린다 (replanAI가 하는 일)
    const availability = { weekday: 3.5, weekend: 8, overrides: { [today]: { hours: Math.max(3.5, db[0].estHours + db[1].estHours), note: "" } } };
    const input = { subjects: seedSubjects, tasks: seedTasks, availability, logs: [], pins: [], today };
    const s = buildSchedule({ ...input, baseline: { days: plan, ai: true }, locked: true });
    const on = (s2: typeof s, date: string, id: string) => s2.days.find((d) => d.date === date)?.slots.find((x) => x.taskId === id)?.hours ?? 0;
    expect(on(s, today, db[0].id)).toBe(db[0].estHours * (1 - db[0].doneFraction));
    expect(on(s, "2026-12-05", db[2].id)).toBeGreaterThan(0);
    // 다른 과목 기록이 생겨 다시 계산해도(잠금 풀림) AI 배치는 그대로
    const logs = [{ id: "l", date: today, taskId: seedTasks.find((t) => t.subjectId !== "db")!.id, hoursSpent: 0.5, fractionDelta: 0.05 }];
    const s2 = buildSchedule({ ...input, logs, baseline: { days: s.days.map((d) => ({ date: d.date, slots: d.slots })), ai: true } });
    expect(on(s2, today, db[0].id)).toBe(on(s, today, db[0].id));
    expect(on(s2, "2026-12-05", db[2].id)).toBe(on(s, "2026-12-05", db[2].id));
  });
});
