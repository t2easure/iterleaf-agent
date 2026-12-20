"use client";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { fmtClock } from "@/lib/format";
import { useNow } from "./Timer";
import { Dot, Icon, PlayStop } from "./ui";
import { t } from "@/lib/i18n";

const POMO = 25, REST = 5; // 분
// 집중한 시간이 흐르는 게 보이도록 25분마다 바뀌는 하늘색
const SKY = [{ name: "새벽", c: "#f2dce8" }, { name: "아침", c: "#dbe9f7" }, { name: "한낮", c: "#d7efe6" }, { name: "노을", c: "#f7d9c4" }, { name: "저녁", c: "#dcd5f3" }];

/** 집중 모드: 타이머가 도는 동안 지금 할 공부와 시간만 남긴다. 뽀모도로는 화면 안내만(소리 없음). */
export function FocusOverlay({ today }: { today: string }) {
  const focus = useSide((s) => s.focus);
  const { timer, subjects, tasks, logs, stopTimer } = useStore();
  const now = useNow(!!timer && focus);
  const [pomo, setPomo] = useState(() => typeof localStorage !== "undefined" && localStorage.getItem("study-planner-pomo") === "1");
  useEffect(() => { if (focus && !timer) useSide.setState({ focus: false }); }, [focus, timer]);
  if (!focus || !timer) return null;
  const s = subjects.find((x) => x.id === timer.subjectId);
  const task = tasks.find((x) => x.id === timer.taskId);
  const sec = Math.max(0, (now - timer.startedAt) / 1000);
  const todaySec = logs.filter((l) => l.date === today).reduce((a, l) => a + l.hoursSpent * 3600, 0) + sec;
  const cyc = (POMO + REST) * 60, inCyc = sec % cyc, resting = pomo && inCyc >= POMO * 60;
  const left = resting ? cyc - inCyc : POMO * 60 - inCyc;
  const color = s?.color ?? "#6253dc";
  const phase = SKY[Math.floor(sec / 60 / 25) % SKY.length];
  return (
    <div role="dialog" data-focus aria-label={t("집중 모드")} className="animate-fade fixed inset-0 z-[70] grid place-items-center transition-[background-color] duration-[8000ms]"
      style={{ backgroundColor: `color-mix(in srgb, ${phase.c} 55%, var(--color-canvas))` }}>
      <div aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(1100px 650px at 50% 38%, color-mix(in srgb, ${color} 20%, transparent), transparent 70%)` }} />
      <p className="absolute left-6 top-6 text-[12.5px] font-medium text-neutral-500">{t(phase.name)} · {t("25분마다 하늘이 바뀌어요")}</p>
      <button onClick={() => useSide.setState({ focus: false })} className="absolute right-6 top-5 flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13.5px] font-medium text-neutral-600 hover:bg-white/60">
        <Icon name="x" className="h-4 w-4" />{t("나가기")} <kbd className="ml-1 rounded bg-white/70 px-1.5 text-[11px] text-neutral-500">Esc</kbd>
      </button>
      <div className="animate-rise relative flex flex-col items-center text-center">
        <p className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: `color-mix(in srgb, ${color} 70%, var(--ink))` }}><Dot color={color} />{s?.name}</p>
        <h2 className="mt-2 max-w-[80vw] text-[30px] font-bold tracking-[-0.03em]">{task?.title}</h2>
        <p className="mt-8 text-[96px] font-[650] leading-none tabular-nums tracking-[-0.045em]">{fmtClock(sec)}</p>
        <p className="mt-4 text-[14px] text-neutral-500">{t("오늘 합계")} <span className="font-semibold tabular-nums text-neutral-700">{fmtClock(todaySec)}</span></p>
        {pomo && (
          <p key={String(resting)} className={`animate-pop mt-5 rounded-full px-4 py-1.5 text-[14px] font-semibold ${resting ? "bg-[#e6f2ea] text-[#24603f]" : "bg-white/70 text-neutral-700"}`}>
            {resting ? t("쉬는 시간 · {time} 뒤 다시 집중", { time: fmtClock(left) }) : t("휴식까지 {time}", { time: fmtClock(left) })}
          </p>
        )}
        <div className="mt-9 flex items-center gap-3">
          <button onClick={() => stopTimer(today)} aria-label={t("타이머 멈추기")} className="grid h-16 w-16 place-items-center rounded-full text-white shadow-pop transition-transform hover:scale-105 active:scale-95" style={{ background: color }}>
            <PlayStop on className="h-6 w-6" />
          </button>
          <button onClick={() => { const v = !pomo; setPomo(v); localStorage.setItem("study-planner-pomo", v ? "1" : "0"); }} aria-pressed={pomo}
            className={`h-10 rounded-full px-4 text-[13.5px] font-medium transition-colors ${pomo ? "bg-neutral-900 text-white" : "bg-white/70 text-neutral-700 hover:bg-white"}`}>
            {t("뽀모도로")} {POMO}/{REST}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 전역 단축키: 입력 칸에서는 동작하지 않는다 */
export function useShortcuts(today: string, firstTask: () => { taskId: string; subjectId: string } | undefined) {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      const typing = el.closest("input, textarea, select, [contenteditable=true]");
      const side = useSide.getState(), st = useStore.getState();
      if (e.key === "Escape") { if (side.focus) useSide.setState({ focus: false }); return; }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "j") { e.preventDefault(); side.toggleChat(); return; }
      if (typing || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('[role="dialog"]:not([data-focus])')) return;
      if (e.code === "Space" && !el.closest("button")) {
        e.preventDefault();
        if (st.timer) st.stopTimer(today);
        else { const f = firstTask(); if (f) st.startTimer(f.taskId, f.subjectId, today); }
      } else if (e.key.toLowerCase() === "f" && st.timer) useSide.setState({ focus: !side.focus });
    };
    addEventListener("keydown", on);
    return () => removeEventListener("keydown", on);
  }, [today, firstTask]);
}
