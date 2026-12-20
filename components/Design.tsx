"use client";
import { useEffect, useRef, useState } from "react";
import { addDays, orderedTasks } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { readiness } from "@/lib/session";
import { dday, fmtDayLong, fmtH } from "@/lib/format";
import type { Subject } from "@/lib/types";
import { t } from "@/lib/i18n";

// ---------- 밤 공부 모드: 자동(밤 10시~아침 6시)·낮·밤 ----------
export type ThemeMode = "auto" | "light" | "night";
const seoulHour = () => +new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23" });
export const isNightNow = (mode: ThemeMode) => mode === "night" || (mode === "auto" && (seoulHour() >= 22 || seoulHour() < 6));
export function useThemeMode() {
  const mode = useSide((s) => s.theme);
  useEffect(() => {
    const apply = () => {
      const el = document.documentElement, night = isNightNow(mode);
      if (el.classList.contains("night") === night) return;
      el.classList.add("theme-fade");
      el.classList.toggle("night", night);
      setTimeout(() => el.classList.remove("theme-fade"), 1000);
    };
    apply();
    const t = setInterval(apply, 60_000); // 밤 10시·아침 6시에 저절로 바뀌도록
    return () => clearInterval(t);
  }, [mode]);
}

// ---------- 넘어가는 숫자: 지난번에 본 값과 다르면 공항 안내판처럼 넘긴다 ----------
export function FlipText({ id, value, className = "" }: { id: string; value: string; className?: string }) {
  const key = `study-planner-flip-${id}`;
  const [prev, setPrev] = useState<string | null>(null);
  useEffect(() => {
    const old = localStorage.getItem(key);
    localStorage.setItem(key, value);
    if (old && old !== value) { setPrev(old); const t = setTimeout(() => setPrev(null), 320); return () => clearTimeout(t); }
  }, [key, value]);
  return (
    <span className={`relative inline-block [perspective:300px] ${className}`}>
      {prev ? <span key="o" className="flip-out inline-block">{prev}</span> : <span key={value} className={`inline-block ${prev === null ? "flip-in" : ""}`}>{value}</span>}
    </span>
  );
}

// ---------- 굴러가는 숫자: 바뀐 자리의 숫자만 아래에서 위로 넘어온다 (타이머 시계) ----------
export function RollText({ text }: { text: string }) {
  return (
    <span className="inline-flex">
      {[...text].map((c, i) => /\d/.test(c)
        ? <span key={i} className="roll-cell"><span key={c} className="roll-digit">{c}</span></span>
        : <span key={i}>{c}</span>)}
    </span>
  );
}

// ---------- 시험 레일: 오늘부터 마지막 시험까지, 준비도만큼 차오르는 핀 ----------
export function ExamRail({ today, subjects }: { today: string; subjects: Subject[] }) {
  const tasks = useStore((s) => s.tasks);
  const chats = useSide((s) => s.chats);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const live = [...subjects].filter((s) => s.examDate >= today && !s.archivedAt).sort((a, b) => a.examDate.localeCompare(b.examDate));
  if (!live.length) return null;
  const end = live.at(-1)!.examDate;
  const days: string[] = [];
  for (let d = today; d <= end; d = addDays(d, 1)) days.push(d);
  const x = (d: string) => (days.indexOf(d) / Math.max(1, days.length - 1)) * 100;
  // 핀 사이가 52px보다 가까우면 아래 줄로 내려 겹치지 않게 (같은 날 시험도 마찬가지)
  const rows: number[] = [];
  live.forEach((s, k) => {
    const prev = k > 0 ? live[k - 1] : null;
    const gapPx = prev ? ((x(s.examDate) - x(prev.examDate)) / 100) * width : Infinity;
    rows.push(gapPx < 52 ? 1 - rows[k - 1] : 0);
  });
  const twoRows = rows.includes(1);
  return (
    <div ref={box} className={`animate-rise relative z-10 mx-4 mb-2 mt-1 select-none ${twoRows ? "h-[150px]" : "h-[92px]"}`} aria-label={t("시험 일정 레일")}>
      {/* 날짜 눈금: 주말은 조금 진하게 */}
      <div className="absolute inset-x-0 top-[46px] h-[3px] rounded-full bg-neutral-200" />
      {days.map((d) => (
        <span key={d} className={`absolute top-[45px] h-[5px] w-[5px] -translate-x-1/2 rounded-full ${[0, 6].includes(new Date(d + "T00:00:00Z").getUTCDay()) ? "bg-neutral-400" : "bg-neutral-300"}`} style={{ left: `${x(d)}%` }} />
      ))}
      <span className="absolute top-[34px] -translate-x-1/2 text-center" style={{ left: 0 }}>
        <span className="block h-[27px] w-[3px] translate-x-[1px] rounded-full bg-accent" />
        <span className="absolute left-1/2 top-[32px] -translate-x-1/2 whitespace-nowrap text-[11.5px] font-bold text-accent">{t("오늘")}</span>
      </span>
      {live.map((s, k) => {
        const r = readiness(s.id, tasks, chats, s.pastExams?.at(-1)).score;
        const C = 2 * Math.PI * 13;
        const n = Math.round((Date.parse(s.examDate) - Date.parse(today)) / 864e5);
        return (
          <div key={s.id} tabIndex={0} className="group absolute -translate-x-1/2 text-center outline-none hover:z-20 focus:z-20" style={{ left: `${x(s.examDate)}%`, top: rows[k] ? 62 : 0, animationDelay: `${k * 60}ms` }}>
            <span className={`block text-[11.5px] font-bold tabular-nums ${n <= 1 ? "text-[#b3452f]" : "text-neutral-600"}`}>
              <FlipText id={`rail-${s.id}`} value={dday(today, s.examDate)} className={n === 1 ? "animate-nudge" : ""} />
            </span>
            <span className="relative mx-auto mt-0.5 block h-[34px] w-[34px] transition-transform duration-200 group-hover:scale-110">
            {k === 0 && <span aria-hidden="true" className="rail-pulse absolute inset-0 rounded-full" style={{ background: s.color }} />}
            <svg width="34" height="34" viewBox="0 0 34 34" className="relative drop-shadow-sm">
              <circle cx="17" cy="17" r="15.5" fill="var(--color-paper)" />
              <circle cx="17" cy="17" r="13" fill="none" stroke="var(--color-neutral-200)" strokeWidth="4" />
              <circle cx="17" cy="17" r="13" fill="none" stroke={s.color} strokeWidth="4" strokeLinecap="round" strokeDasharray={`${Math.max(0.001, r) * C} ${C}`} transform="rotate(-90 17 17)" className="transition-[stroke-dasharray] duration-[900ms]" />
              <circle cx="17" cy="17" r="5" fill={s.color} />
            </svg>
            </span>
            <span className="mt-0.5 block whitespace-nowrap text-[12px] font-semibold">{s.shortName}</span>
            {(() => {
              // 올리면: 시험 날짜·준비도·남은 공부·다음에 할 항목
              const list = orderedTasks(tasks, s.id);
              const rest = list.filter((t) => t.doneFraction < 1);
              const left = rest.reduce((a, t) => a + t.estHours * (1 - t.doneFraction), 0);
              const edge = x(s.examDate) > 75 ? "right-0" : x(s.examDate) < 25 ? "left-0" : "left-1/2 -translate-x-1/2";
              return (
                <span role="tooltip" className={`pointer-events-none absolute top-full z-20 mt-2 w-60 rounded-2xl p-3.5 text-left opacity-0 shadow-[0_12px_32px_-12px_rgba(20,20,40,.35)] transition-[opacity,translate] duration-200 [translate:0_4px] group-hover:opacity-100 group-hover:[translate:0_0] group-focus:opacity-100 group-focus:[translate:0_0] ${edge}`} style={{ background: "var(--float)" }}>
                  <span className="flex items-center gap-1.5 text-[13.5px] font-bold"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} />{s.name}</span>
                  <span className="mt-0.5 block text-[12px] text-neutral-500">{fmtDayLong(s.examDate)} · {dday(today, s.examDate)}</span>
                  <span className="mt-2.5 grid grid-cols-2 gap-2 text-[11.5px] text-neutral-500">
                    <span>{t("준비도")}<b className="block text-[15px] tabular-nums text-neutral-900">{Math.round(r * 100)}%</b></span>
                    <span>{t("남은 공부")}<b className="block text-[15px] tabular-nums text-neutral-900">{fmtH(Math.round(left * 2) / 2)}</b></span>
                  </span>
                  {rest.length > 0 && (
                    <span className="mt-2.5 block border-t border-neutral-200/70 pt-2 text-[12px]">
                      <span className="mb-1 block text-[11px] font-semibold text-neutral-400">{t("다음 할 공부")}</span>
                      {rest.slice(0, 3).map((t) => <span key={t.id} className="block truncate py-0.5 text-neutral-700">· {t.title}</span>)}
                      {rest.length > 3 && <span className="block text-[11px] text-neutral-400">{t("외 {n}개", { n: rest.length - 3 })}</span>}
                    </span>
                  )}
                </span>
              );
            })()}
          </div>
        );
      })}
    </div>
  );
}

// ---------- 세 겹 링: 공부 시간·복습·퀴즈, 다 채우면 빛나며 종이가 터진다 ----------
const QUIZ_GOAL = 5;
export function TripleRing({ today, study, studied, goal }: { today: string; study: number; studied: number; goal: number }) {
  const daily = useSide((s) => s.daily);
  const wrong = useSide((s) => s.wrong);
  const subjects = useStore((s) => s.subjects);
  const d = daily.date === today ? daily : { reviews: 0, quiz: 0 };
  const due = Math.min(5, wrong.filter((w) => !w.due || w.due <= today).length);
  const reviewGoal = Math.min(5, d.reviews + due);
  const vals = [Math.min(1, study), reviewGoal ? Math.min(1, d.reviews / reviewGoal) : 1, Math.min(1, d.quiz / QUIZ_GOAL)];
  const colors = ["#6253dc", "#5f9e85", "#cfa258"];
  const all = goal > 0 && vals.every((v) => v >= 1);
  const [party, setParty] = useState(false);
  const fired = useRef(false);
  useEffect(() => {
    if (!all || fired.current) return;
    fired.current = true;
    if (localStorage.getItem("study-planner-celebrated") === today) return; // 하루 한 번
    localStorage.setItem("study-planner-celebrated", today);
    setParty(true);
    const t = setTimeout(() => setParty(false), 1500);
    return () => clearTimeout(t);
  }, [all, today]);
  // 공부 링이 이번에 막 닫혔으면 한 번 빛난다 (세 링을 다 채운 축하와 별개)
  const studyDone = goal > 0 && vals[0] >= 1;
  const wasDone = useRef(studyDone);
  const [shine, setShine] = useState(false);
  useEffect(() => {
    if (studyDone && !wasDone.current) { setShine(true); const t = setTimeout(() => setShine(false), 1400); wasDone.current = true; return () => clearTimeout(t); }
    wasDone.current = studyDone;
  }, [studyDone]);
  // 오늘의 세 가지(공부·복습·퀴즈): 앱의 다른 진행 막대와 같은 모양으로
  const rows = [
    [t("공부"), `${fmtH(Math.round(studied * 2) / 2)} / ${fmtH(goal)}`],
    [t("복습"), reviewGoal ? `${Math.min(d.reviews, reviewGoal)} / ${reviewGoal}` : t("오늘 없음")],
    [t("퀴즈"), `${Math.min(d.quiz, QUIZ_GOAL)} / ${QUIZ_GOAL}`],
  ];
  return (
    <div className={`relative rounded-2xl ${party || shine ? "animate-ring-glow" : ""}`} style={{ ["--glow" as string]: "#8f85f0" }}>
      <ul className="space-y-1.5 whitespace-nowrap text-[12.5px] tabular-nums text-neutral-600">
        {rows.map(([label, value], i) => (
          <li key={label} className="grid grid-cols-[48px_104px_auto] items-center gap-2.5">
            <span className="font-medium">{label}</span>
            <span className="h-1.5 overflow-hidden rounded-full" style={{ background: `color-mix(in srgb, ${colors[i]} 14%, transparent)` }}>
              <span className="block h-full rounded-full transition-[width] duration-[900ms] ease-[var(--ease-out)]" style={{ width: `${Math.max(0, vals[i]) * 100}%`, background: colors[i] }} />
            </span>
            <span>{value}</span>
          </li>
        ))}
      </ul>
      {party && [...Array(22)].map((_, k) => {
        const a = (k / 22) * Math.PI * 2, dist = 46 + (k % 4) * 12;
        return <span key={k} className="animate-confetti pointer-events-none absolute left-1/2 top-1/2 h-2 w-1 rounded-sm" style={{ background: subjects[k % Math.max(1, subjects.length)]?.color ?? colors[k % 3], ["--dx" as string]: `${Math.cos(a) * dist}px`, ["--dy" as string]: `${Math.sin(a) * dist}px`, ["--rot" as string]: `${k * 47}deg` }} />;
      })}
    </div>
  );
}
