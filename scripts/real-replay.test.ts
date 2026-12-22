// 실제 학습 데이터의 날짜별 사본으로 과거 시점을 복원해 Agent 입력(snapshot)과 사건을 만든다. 평소 테스트에서는 건너뛴다.
//   REAL_DAILY=agent/data/real-private/daily REAL_OUT=agent/eval/real-private npx vitest run scripts/real-replay.test.ts
//   (REAL_DATES=2026-12-12,2026-12-15 로 날짜를 고르면 그 날짜만 내보낸다. 없으면 모든 날짜의 후보 요약만 출력)
// 기준 날짜 D의 아침 = D 전날 끝의 사본. 그 뒤의 기록은 사본에 없고, 퀴즈·오답도 D 이전 것만 센다.
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";
import { detectEvents, learnerTraits, PERF, snapshot } from "../lib/agent";
import { addDays, buildSchedule, planKey } from "../lib/scheduler";
import { extraReview } from "../lib/session";
import { useSide } from "../lib/side";
import { useStore } from "../lib/store";

const dir = process.env.REAL_DAILY, out = process.env.REAL_OUT ?? "agent/eval/real-private";

function restore(day: string) {
  const prev = path.join(dir!, `${addDays(day, -1)}.json`);
  if (!fs.existsSync(prev)) return null;
  const raw = JSON.parse(fs.readFileSync(prev, "utf8"));
  useStore.setState({ ...raw.data });
  useSide.setState({ chats: raw.side.chats ?? {}, memos: raw.side.memos ?? [], wrong: (raw.side.wrong ?? []).filter((w: { at?: string }) => (w.at ?? "").slice(0, 10) < day), retros: raw.side.retros ?? [], planChat: raw.side.planChat ?? [] });
  const st = useStore.getState(), side = useSide.getState();
  const input = { subjects: st.subjects, tasks: st.tasks, availability: st.availability, logs: st.logs.filter((l) => l.date < day), pins: st.pins, today: day, extraReview: extraReview(side.wrong, side.memos) };
  const schedule = buildSchedule({ ...input, baseline: st.savedPlan ?? undefined, locked: st.savedPlan?.key === planKey(input) });
  return { schedule, source: path.basename(prev) };
}

describe.skipIf(!dir)("실제 데이터 과거 시점 복원", () => {
  it("후보 요약 또는 선택 날짜 내보내기", () => {
    const days = fs.readdirSync(dir!).filter((f) => f.endsWith(".json")).map((f) => addDays(f.slice(0, 10), 1)).sort();
    const pick = process.env.REAL_DATES?.split(",");
    fs.mkdirSync(out, { recursive: true });
    for (const day of pick ?? days) {
      const r = restore(day);
      if (!r) continue;
      const events = detectEvents(r.schedule, day), traits = learnerTraits(r.schedule, day);
      if (!pick) { // 선정용 요약: 단원 이름 없이 종류·숫자만
        const subj = new Map(useStore.getState().subjects.map((s) => [s.id, s.shortName]));
        const ev = events.map((e) => `${e.kind}:${subj.get(e.subjectId ?? "") ?? "-"}${e.kind === "exam_shortage" ? "(" + e.key + ")" : ""}`);
        const perf = traits.filter((t) => t.key.startsWith("unit-weak") || t.key.startsWith("unit-strong")).map((t) => `${t.key.startsWith("unit-weak") ? (t.text.includes("진도는") ? "진도高·정답률低" : "정답률低") : "진도低·정답률高"}:${subj.get(t.subjectId ?? "")}`);
        console.log(day, "| 사건", ev.join(" ") || "-", "| 성취도", perf.join(" ") || "-");
        continue;
      }
      const snap = snapshot(r.schedule, day);
      fs.writeFileSync(path.join(out, `${day}.json`), JSON.stringify({ day, restored_from: r.source, perf_rule: PERF, events, snapshot: snap }, null, 1));
      console.log(day, "내보냄:", events.length, "사건,", snap.traits.length, "특성");
    }
  });
});
