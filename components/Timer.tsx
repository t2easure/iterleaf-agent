"use client";
import { useEffect, useState } from "react";
import { canStudy, orderedTasks, type Schedule } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { fmtClock } from "@/lib/format";
import type { Subject } from "@/lib/types";
import { Dot, Icon, PlayStop, ui } from "./ui";
import { t } from "@/lib/i18n";

/** 1초마다 다시 그리기 (타이머가 돌 때만) */
export function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

/** 과목에서 지금 공부할 항목: 오늘 배정된 것 → 없으면 아직 안 끝난 첫 항목 */
export function taskFor(s: Subject, schedule: Schedule) {
  const { tasks, logs } = useStore.getState();
  // 오늘 이 과목에서 하던 공부가 아직 안 끝났으면 그걸 이어서 잰다 (진도를 안 적었다고 다음 항목으로 넘기지 않는다)
  const today = schedule.days[0]?.date;
  const doing = logs.filter((l) => l.date === today).map((l) => tasks.find((t) => t.id === l.taskId)).filter((t) => t?.subjectId === s.id && t.doneFraction < 1).at(-1);
  const slot = schedule.days[0]?.slots.find((x) => x.subjectId === s.id);
  return doing?.id ?? slot?.taskId ?? orderedTasks(tasks, s.id).find((t) => t.doneFraction < 1)?.id;
}

/** 대시보드: 오늘 총 공부 시간과 과목별 ▶ 버튼 */
export function TimerPanel({ schedule, today }: { schedule: Schedule; today: string }) {
  const { subjects, tasks, logs, timer, startTimer, stopTimer } = useStore();
  const now = useNow(!!timer);
  const running = timer ? Math.max(0, (now - timer.startedAt) / 1000) : 0;
  const todayLogs = logs.filter((l) => l.date === today);
  const subOfLog = (taskId: string) => tasks.find((t) => t.id === taskId)?.subjectId;
  const secBy = (sid: string) => todayLogs.filter((l) => subOfLog(l.taskId) === sid).reduce((a, l) => a + l.hoursSpent * 3600, 0) + (timer?.subjectId === sid ? running : 0);
  const total = todayLogs.reduce((a, l) => a + l.hoursSpent * 3600, 0) + running;
  const open = [...subjects].filter((s) => canStudy(s, today)).sort((a, b) => a.examDate.localeCompare(b.examDate));
  const runTask = timer && tasks.find((t) => t.id === timer.taskId);

  return (
    <section className={ui.card} aria-label={t("공부 타이머")}>
      <div className="border-b border-neutral-200 px-4 py-3 text-center">
        <p className="text-[12px] text-neutral-500">{t("오늘 공부한 시간")}</p>
        <p className={`text-4xl font-semibold tabular-nums tracking-tight ${timer ? "text-accent" : ""}`}>{fmtClock(total)}</p>
        {timer && <p className="mt-0.5 truncate text-[13px] text-accent">{t("재는 중")} · {timer.bySubject ? subjects.find((s) => s.id === timer.subjectId)?.shortName : runTask?.title}</p>}
      </div>
      <ul className="divide-y divide-neutral-100">
        {open.map((s) => {
          const on = timer?.subjectId === s.id;
          const tid = on ? timer!.taskId : taskFor(s, schedule);
          return (
            <li key={s.id} className={`flex items-center gap-3 px-3 py-1 ${on ? "bg-accent-soft/60" : ""}`}>
              <button
                onClick={() => (on ? stopTimer(today) : tid && startTimer(tid, s.id, today, true))}
                disabled={!tid}
                aria-label={on ? t("{name} 타이머 멈추기", { name: s.shortName }) : t("{name} 타이머 시작", { name: s.shortName })}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-white disabled:opacity-30"
                style={{ background: s.color }}>
                <PlayStop on={on} />
              </button>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 text-sm font-medium"><Dot color={s.color} className="h-2 w-2" />{s.shortName}</span>

              </span>
              <span className={`text-sm tabular-nums ${on ? "font-semibold text-accent" : "text-neutral-700"}`}>{fmtClock(secBy(s.id))}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 사이드바: 재는 중일 때만 보이는 작은 타이머 */
export function TimerMini({ today }: { today: string }) {
  const { timer, subjects, stopTimer } = useStore();
  const now = useNow(!!timer);
  // 타이머가 도는 동안 브라우저 탭 제목에 경과 시간을 보여 준다 (다른 탭에서 자료를 볼 때도 보이게). 멈추면 원래 제목으로.
  const running = !!timer;
  useEffect(() => {
    if (!running) return;
    const base = document.title;
    return () => { document.title = base; };
  }, [running]);
  useEffect(() => {
    if (timer) document.title = `${fmtClock((now - timer.startedAt) / 1000)} · ${t("{name} 공부 중", { name: subjects.find((x) => x.id === timer.subjectId)?.shortName ?? "" })}`;
  }, [now, timer, subjects]);
  if (!timer) return null;
  const s = subjects.find((x) => x.id === timer.subjectId);
  return (
    <div className="animate-rise mt-4 flex items-center gap-2 rounded-xl py-2 pl-3 pr-1 shadow-soft" style={{ background: `color-mix(in srgb, ${s?.color ?? "#6253dc"} 12%, var(--color-paper))` }}>
      <span className="relative grid h-2.5 w-2.5 place-items-center" aria-hidden="true">
        <span className="animate-breathe absolute inset-0 rounded-full" style={{ background: s?.color }} />
        <span className="relative h-2 w-2 rounded-full" style={{ background: s?.color }} />
      </span>
      <span className="shrink-0 text-sm font-semibold">{s?.shortName}</span>
      <span className="ml-auto text-[14px] font-semibold tabular-nums tracking-[-0.01em]" style={{ color: `color-mix(in srgb, ${s?.color ?? "#6253dc"} 70%, var(--ink))` }}>{fmtClock((now - timer.startedAt) / 1000)}</span>
      <button className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-600 hover:bg-white/70" onClick={() => useSide.setState({ focus: true })} aria-label={t("집중 모드")} title={t("집중 모드 (F)")}>
        <Icon name="moon" className="h-3.5 w-3.5" />
      </button>
      <button className="flex h-7 w-7 items-center justify-center rounded-lg text-neutral-600 hover:bg-white/70" onClick={() => stopTimer(today)} aria-label={t("타이머 멈추기")}>
        <PlayStop on />
      </button>
    </div>
  );
}
