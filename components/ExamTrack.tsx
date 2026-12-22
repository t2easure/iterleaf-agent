"use client";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { readiness } from "@/lib/session";
import { orderedTasks, type Schedule } from "@/lib/scheduler";
import { dday, fmtClock, fmtH, fmtMD, wdName } from "@/lib/format";
import { taskFor, useNow } from "./Timer";
import { FlipText } from "./Design";
import { PlayStop } from "./ui";
import type { Tab } from "./App";
import { t } from "@/lib/i18n";

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

/**
 * 시험 레일 (Iterleaf의 대표 UI): 오늘에서 마지막 시험까지 세로선 하나.
 * 시험마다 준비도 고리 · D-day · 남은 공부, 시험 사이에는 남은 날 수. 가장 가까운 시험이 강조된다.
 */
export function ExamTrack({ schedule, today, go }: { schedule: Schedule; today: string; go: (t: Tab, sid?: string) => void }) {
  const { subjects, tasks, logs, timer, startTimer, stopTimer } = useStore();
  const chats = useSide((s) => s.chats);
  const now = useNow(!!timer);
  const live = [...subjects].filter((s) => s.examDate >= today && !s.archivedAt).sort((a, b) => a.examDate.localeCompare(b.examDate));
  if (!live.length) return null;
  const todaySec = (sid: string) =>
    logs.filter((l) => l.date === today && tasks.find((x) => x.id === l.taskId)?.subjectId === sid).reduce((a, l) => a + l.hoursSpent * 3600, 0)
    + (timer?.subjectId === sid ? Math.max(0, (now - timer.startedAt) / 1000) : 0);

  return (
    <section aria-label={t("시험 일정 레일")}>
      <h2 className="mb-3 text-[12px] font-semibold uppercase tracking-[0.06em] text-neutral-400">{t("시험까지")}</h2>
      <ol className="relative">
        {/* 레일: 오늘에서 마지막 시험까지 이어진 세로선 */}
        <span aria-hidden="true" className="absolute bottom-6 left-[15px] top-3 w-[2px] rounded-full bg-neutral-300/80" />
        <li className="relative flex items-center gap-3 pb-3">
          <span className="relative z-10 grid h-8 w-8 place-items-center"><span className="h-2.5 w-2.5 rounded-full bg-accent ring-4 ring-[var(--color-paper)]" /></span>
          <span className="text-[12.5px] font-semibold text-accent">{t("오늘")} · {fmtMD(today)} {wdName(today)}</span>
        </li>
        {live.map((s, k) => {
          const r = readiness(s.id, tasks, chats, s.pastExams?.at(-1)).score;
          const left = orderedTasks(tasks, s.id).reduce((a, x) => a + (schedule.remaining[x.id] ?? 0), 0);
          const n = daysBetween(today, s.examDate);
          const gap = daysBetween(k ? live[k - 1].examDate : today, s.examDate);
          const on = timer?.subjectId === s.id;
          const tid = on ? timer!.taskId : taskFor(s, schedule);
          const sec = todaySec(s.id);
          const first = k === 0, C = 2 * Math.PI * 12;
          const short = schedule.shortages.find((x) => x.subjectId === s.id); // 알림 상자 대신 레일에서 바로 보이게
          return (
            <li key={s.id} className="relative">
              {/* 시험 사이 남은 날 */}
              {gap > 0 && <span className="block pb-1 pl-11 text-[11px] font-medium tabular-nums text-neutral-400">{t("{n}일 뒤", { n: gap })}</span>}
              <div tabIndex={0} className={`group relative flex items-center gap-3 rounded-2xl py-2 pr-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-accent ${first ? "-ml-2 pl-2" : ""}`}
                style={first ? { background: `color-mix(in srgb, ${s.color} 8%, transparent)` } : undefined}>
                {/* 준비도 고리 = 레일 위의 정거장 */}
                <button onClick={() => go("subjects", s.id)} aria-label={t("{name} 과목 보기", { name: s.shortName })} className="relative z-10 grid h-8 w-8 shrink-0 place-items-center">
                  {first && <span aria-hidden="true" className="rail-pulse absolute inset-0 rounded-full" style={{ background: s.color }} />}
                  <svg width="32" height="32" viewBox="0 0 32 32" className="relative">
                    <circle cx="16" cy="16" r="15" fill="var(--color-paper)" />
                    <circle cx="16" cy="16" r="12" fill="none" stroke="var(--color-neutral-200)" strokeWidth="3.5" />
                    <circle cx="16" cy="16" r="12" fill="none" stroke={s.color} strokeWidth="3.5" strokeLinecap="round" strokeDasharray={`${Math.max(0.001, r) * C} ${C}`} transform="rotate(-90 16 16)" className="transition-[stroke-dasharray] duration-[900ms]" />
                  </svg>
                </button>
                <button onClick={() => go("subjects", s.id)} className="min-w-0 flex-1 text-left">
                  <span className="flex items-baseline gap-2">
                    <span className={`text-[17px] font-bold tabular-nums tracking-tight ${n <= 3 ? "text-[#b3452f]" : ""}`}><FlipText id={`track-${s.id}`} value={dday(today, s.examDate)} className={n === 1 ? "animate-nudge" : ""} /></span>
                    <span className="truncate text-[14px] font-semibold">{s.shortName}</span>
                    <span className="ml-auto shrink-0 text-[11.5px] tabular-nums text-neutral-400">{fmtMD(s.examDate)} {wdName(s.examDate)}</span>
                  </span>
                  <span className="mt-0.5 block text-[12px] tabular-nums text-neutral-500">
                    {t("준비도 {n}%", { n: Math.round(r * 100) })} · {left > 0 ? t("{h} 남음", { h: fmtH(Math.round(left * 2) / 2) }) : t("모두 완료")}
                    {short && <span title={short.reason} className="font-semibold text-[#b3452f]"> · {t("{h} 부족", { h: fmtH(short.hours) })}</span>}
                    {(() => { const ex = tasks.filter((x) => x.subjectId === s.id && x.excluded?.examDate === s.examDate).reduce((a, x) => a + x.excluded!.hours, 0); return ex > 0 ? <span title={t("Agent 제안으로 이번 시험에서 뺀 공부 (준비도에는 넣지 않아요)")}> · {t("이번 시험 대비 학습량 {h} 감소", { h: fmtH(ex) })}</span> : null; })()}
                    {sec >= 60 && <span className={on ? "font-semibold text-accent" : ""}> · {t("오늘 {time}", { time: fmtClock(sec) })}</span>}
                  </span>
                </button>
                <button onClick={() => (on ? stopTimer(today) : tid && startTimer(tid, s.id, today, true))} disabled={!tid}
                  aria-label={on ? t("{title} 타이머 멈추기", { title: s.shortName }) : t("{title} 타이머 시작", { title: s.shortName })}
                  className={`grid h-8 w-8 shrink-0 place-items-center rounded-full transition-all disabled:opacity-0 ${on ? "text-white shadow-[0_2px_8px_rgba(0,0,0,.15)]" : "opacity-0 group-hover:opacity-100 group-focus-within:opacity-100"}`}
                  style={on ? { background: s.color } : { background: `color-mix(in srgb, ${s.color} 16%, transparent)`, color: s.color }}>
                  <PlayStop on={on} />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
