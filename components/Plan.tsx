"use client";
import { useEffect, useRef, useState } from "react";
import { addDays, frozenPins, hoursFor, isWeekend, weekday, type Schedule } from "@/lib/scheduler";
import { byDayOrder, moveId, uid, useStore } from "@/lib/store";
import { fmtDay, fmtH, fmtMD, wdName, fmtShort } from "@/lib/format";
import type { Task } from "@/lib/types";
import { Dot, Icon, Segmented, Sheet, StackBar, tint, ui } from "./ui";
import { MoveSheet, PinSheet, TaskPicker } from "./sheets";
import { AdjustButton } from "./Adjust";
import { useFlip } from "@/lib/flip";
import { dayInfo, type DayInfo } from "./dayData";
import { t, isEn } from "@/lib/i18n";

const WEEK = isEn ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : ["일", "월", "화", "수", "목", "금", "토"];

type View = "calendar" | "list" | "timeline";
// 달력 칸처럼 좁은 곳에서만 쓰는 짧은 시간 표기
const compactH = fmtShort;
/** 한 공부 시간: 1시간 미만은 분으로 (0.7h보다 40분이 읽기 쉽다) */
const doneH = fmtShort;

export default function Plan({ schedule, today }: { schedule: Schedule; today: string }) {
  const { subjects, tasks, logs, availability } = useStore();
  const [view, setView] = useState<View>("calendar");
  const [range, setRange] = useState<"exam" | "month">("exam");
  const [filter, setFilter] = useState<string | null>(null);
  const [openDate, setOpenDate] = useState<string | null>(null);
  const [showPast, setShowPast] = useState(false);
  const sub = (id: string) => subjects.find((s) => s.id === id);
  const sorted = [...subjects].sort((a, b) => a.examDate.localeCompare(b.examDate));
  const lastExam = sorted.at(-1)?.examDate ?? today;
  const firstLog = logs.map((l) => l.date).filter((d) => d < today).sort()[0];
  const start = firstLog ?? today;
  const dates: string[] = [];
  for (let d = start; d <= lastExam; d = addDays(d, 1)) dates.push(d);
  const info = new Map(dates.map((d) => [d, dayInfo(d, today, schedule, logs, tasks, subjects, availability)]));
  const vis = (sid: string) => !filter || sid === filter;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center gap-3">
        <h1 className={`${ui.h1} mr-1`}>{t("전체 일정")}</h1>
        <Segmented label={t("보기")} value={view} onChange={setView} options={[{ value: "calendar", label: t("달력") }, { value: "list", label: t("목록") }, { value: "timeline", label: t("타임라인") }]} />
        {view === "calendar" && <Segmented label={t("범위")} value={range} onChange={setRange} options={[{ value: "exam", label: t("시험기간") }, { value: "month", label: t("월 전체") }]} />}
        <AdjustButton schedule={schedule} today={today} />
        <div className="ml-auto flex flex-wrap gap-1" role="group" aria-label={t("과목 필터")}>
          {[{ id: null as string | null, shortName: t("전체"), color: "" }, ...sorted].map((s) => (
            <button key={s.id ?? "all"} onClick={() => setFilter(s.id)} aria-pressed={filter === s.id}
              className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium transition-colors ${filter === s.id ? "bg-neutral-900 text-white" : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900"}`}>
              {s.color && <Dot color={s.color} className="h-2 w-2" />}{s.shortName}
            </button>
          ))}
        </div>
      </header>

      <div key={view + range} className="animate-fade">
      {view === "calendar" && <Calendar dates={dates} info={info} schedule={schedule} today={today} range={range} vis={vis} onOpen={setOpenDate} />}
      {view === "timeline" && <Timeline dates={dates.filter((d) => d >= today)} info={info} today={today} vis={vis} onOpen={setOpenDate} />}
      {view === "list" && (
        <div className="space-y-3">
          {dates.some((d) => d < today) && (
            <button className={ui.ghost} onClick={() => setShowPast(!showPast)}>
              <Icon name={showPast ? "up" : "down"} className="h-4 w-4" />{showPast ? t("지난 날짜 {n}일 접기 (실제 기록)", { n: dates.filter((d) => d < today).length }) : t("지난 날짜 {n}일 보기 (실제 기록)", { n: dates.filter((d) => d < today).length })}
            </button>
          )}
          {weeks(dates.filter((d) => showPast || d >= today)).map((w) => (
            <section key={w[0]} className="reveal">
              <h2 className={`${ui.h2} mb-1.5 px-1`}>{fmtMD(w[0])} – {fmtMD(w.at(-1)!)}</h2>
              <table className="w-full text-sm">
                <tbody className="divide-y divide-neutral-200/60">
                  {w.map((d) => <ListRow key={d} d={info.get(d)!} today={today} vis={vis} onOpen={() => setOpenDate(d)} />)}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      )}
      </div>

      {openDate && <DaySheet date={openDate} today={today} schedule={schedule} past={openDate < today} onClose={() => setOpenDate(null)} />}
    </div>
  );
}

/** 일요일 시작 주 단위로 묶기 */
function weeks(dates: string[]) {
  const out: string[][] = [];
  for (const d of dates) {
    if (!out.length || weekday(d) === 0) out.push([]);
    out.at(-1)!.push(d);
  }
  return out;
}

function ListRow({ d, today, vis, onOpen }: { d: DayInfo; today: string; vis: (s: string) => boolean; onOpen: () => void }) {
  const { subjects } = useStore();
  const sub = (id: string) => subjects.find((s) => s.id === id);
  const note = useStore((s) => s.availability.overrides[d.date]?.note);
  const exams = subjects.filter((s) => s.examDate === d.date && vis(s.id));
  const lines = d.lines.filter((l) => vis(l.subjectId));
  const isToday = d.date === today;
  const bySub = new Map<string, number>();
  for (const l of lines) bySub.set(l.subjectId, (bySub.get(l.subjectId) ?? 0) + l.hours);
  return (
    <tr className={`cursor-pointer align-top transition-colors hover:bg-surface ${isToday ? "bg-accent-soft/50" : ""} ${d.past ? "text-neutral-500" : ""}`} onClick={onOpen}>
      <td className="w-40 whitespace-nowrap px-4 py-3">
        <b className={isToday ? "text-accent" : ""}>{fmtDay(d.date)}</b>{isToday && <span className="ml-1 text-[12px] text-accent">{t("오늘")}</span>}
        {note && <p className="text-[12px] text-neutral-500">{note}</p>}
      </td>
      <td className="px-3 py-3">
        {exams.map((s) => <p key={s.id} className="mb-1 inline-block rounded-md bg-[#f6ddd6] px-2 py-0.5 text-[12.5px] font-bold text-[#9c3d2b]">{t("{name} 시험", { name: s.shortName })}</p>)}
        <div className="grid gap-x-6 gap-y-0.5 @xl:grid-cols-2">
          {lines.map((l) => (
            <p key={(l.done ? "d" : "p") + l.taskId} className={`flex items-baseline gap-2 ${l.done ? "text-neutral-400" : ""}`}>
              <span className="shrink-0 text-[12px] font-semibold" style={{ color: sub(l.subjectId)?.color }}>{sub(l.subjectId)?.shortName}</span>
              <span className={`min-w-0 flex-1 truncate ${l.complete ? "line-through decoration-neutral-300" : ""}`}>{l.title}{l.pinnedHours ? <Icon name="pin" className="ml-1 inline h-3 w-3 fill-current text-accent" /> : null}</span>
              <span className="shrink-0 whitespace-nowrap tabular-nums text-neutral-600">{l.done ? t("{h} 함", { h: fmtH(l.hours) }) + (l.complete ? t(" · 완료") : "") : fmtH(l.hours)}</span>
            </p>
          ))}
        </div>
        {!lines.length && !exams.length && <p className="text-neutral-400">{d.past ? t("기록 없음") : t("공부 없음")}</p>}
      </td>
      <td className="w-56 px-4 py-3">
        <StackBar total={d.past ? Math.max(d.available, d.done) : d.available} parts={[...bySub].map(([sid, h]) => ({ color: sub(sid)?.color ?? "#a3a3a3", value: h }))} className="mt-1.5" />
        <p className="mt-1 whitespace-nowrap text-[12px] tabular-nums text-neutral-500">
          {d.past ? t("{h} 공부", { h: fmtH(d.done) }) : <>{d.done > 0 && t("완료 {h} · ", { h: fmtH(d.done) })}{t("계획 {a} / {b}", { a: fmtH(d.planned), b: fmtH(d.available) })}{d.idle >= 0.5 && t(" · 여유 {h}", { h: fmtH(d.idle) })}</>}
        </p>
      </td>
    </tr>
  );
}

function Calendar({ dates, info, schedule, today, range, vis, onOpen }: {
  dates: string[]; info: Map<string, DayInfo>; schedule: Schedule; today: string; range: "exam" | "month"; vis: (s: string) => boolean; onOpen: (d: string) => void;
}) {
  const { subjects, tasks, logs, movePin, moveLogs, addLog, order, reorderDay } = useStore();
  // 같은 날 안에서 블록 위에 놓으면 순서만 바꾼다
  const [blockAt, setBlockAt] = useState<{ d: string; id: string; after: boolean } | null>(null);
  const linesOf = (d: string) => byDayOrder(info.get(d)?.lines ?? [], (l) => l.taskId, order?.[d]);
  const sub = (id: string) => subjects.find((s) => s.id === id);
  // 공부 블록을 끌어 다른 날짜에 놓으면 그날로 고정하고 나머지를 다시 짠다 (오늘~시험 전날만)
  const [drag, setDrag] = useState<{ taskId: string; subjectId: string; from: string; hours: number; done?: boolean } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  // 한 공부(기록)는 어느 날짜로든 기록 날짜만 옮긴다. 계획은 오늘까지에 놓으면 그날 한 공부로 기록, 미래에 놓으면 그날로 고정 (시험 전날까지)
  const canDrop = (d: string) => !!drag && d !== drag.from && (drag.done || d <= today || d < (sub(drag.subjectId)?.examDate ?? ""));
  const drop = (d: string) => {
    if (!drag || !canDrop(d)) return;
    if (drag.done) return moveLogs(drag.taskId, drag.from, d);
    // 옮길 날에 이미 있는 공부 시간(같은 항목의 계획은 빼고, 오늘이면 한 공부 포함)
    // 그날 같은 항목 계획이 이미 있으면 합친다 (덮어쓰면 남은 시간이 원래 날로 돌아간다)
    const lines = info.get(d)?.lines ?? [];
    const have = lines.filter((l) => !l.done && l.taskId === drag.taskId).reduce((a, l) => a + l.hours, 0);
    // 지금 일정을 그대로 고정한 뒤 이 블록만 옮긴다 (다른 블록은 움직이지 않는다). 오늘로 옮기면 오늘 한 시간은 고정에서 빠지므로 더해 둔다
    const doneToday = d === today ? logs.filter((l) => l.date === today && l.taskId === drag.taskId).reduce((a, l) => a + l.hoursSpent, 0) : 0;
    if (d >= today) return movePin(drag.taskId, drag.from, d, drag.hours + have + doneToday, lines.filter((l) => l.done || l.taskId !== drag.taskId).reduce((a, l) => a + l.hours, 0), frozenPins(schedule, logs, today));
    const task = tasks.find((x) => x.id === drag.taskId);
    if (task) addLog({ id: uid(), date: d, taskId: task.id, hoursSpent: drag.hours, fractionDelta: Math.min(1 - task.doneFraction, drag.hours / Math.max(0.01, task.estHours)) }, t("{title} 한 공부로 기록했어요", { title: task.title }));
  };
  const first = dates[0], last = dates.at(-1)!;
  // 시험기간: 첫 주 일요일 ~ 마지막 시험 주 토요일 / 월 전체: 한 달씩 (처음엔 이번 달, 화살표로 넘김)
  const [month, setMonth] = useState(today.slice(0, 7));
  const monthLabel = (m: string) => (isEn ? new Date(Date.UTC(+m.slice(0, 4), +m.slice(5) - 1, 1)).toLocaleDateString("en", { month: "long", year: "numeric", timeZone: "UTC" }) : `${+m.slice(0, 4)}년 ${+m.slice(5)}월`);
  const months: string[] = [];
  for (let m = [first, today, month].sort()[0].slice(0, 7); m <= [last, today, month].sort().at(-1)!.slice(0, 7); m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5), 1)).toISOString().slice(0, 7)) months.push(m);
  const moveMonth = (n: number) => { const [y, m] = month.split("-").map(Number); setMonth(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)); };
  const from = range === "exam" ? addDays(first, -weekday(first)) : `${month}-01`;
  const to = range === "exam" ? addDays(last, 6 - weekday(last)) : addDays(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 1)).toISOString().slice(0, 10), -1);
  const cells: (string | null)[] = Array(weekday(from)).fill(null);
  for (let d = from; d <= to; d = addDays(d, 1)) cells.push(d);
  while (cells.length % 7) cells.push(null);
  // 일정이 다시 짜이면 공부 블록이 원래 날짜에서 새 날짜로 옮겨 가고, 바뀐 블록은 잠깐 빛난다
  const grid = useRef<HTMLElement>(null);
  const sig = dates.map((d) => `${d}:${(info.get(d)?.lines ?? []).map((l) => l.taskId + l.hours).join(",")}`).join("|");
  useFlip(grid, sig, { flash: true, long: true });
  const seen = new Map<string, number>();
  return (
    <>
    {range === "month" && (
      <div className="mb-2 flex items-center gap-1">
        <button className={ui.icon} onClick={() => moveMonth(-1)} aria-label={t("이전 달")}><Icon name="chevronRight" className="h-4 w-4 rotate-180" /></button>
        {/* 달 목록: 기록이 있는 첫 달 ~ 마지막 시험 달 (이번 달 포함) */}
        <select aria-label={t("달 고르기")} value={month} onChange={(e) => setMonth(e.target.value)}
          className="h-8 cursor-pointer rounded-lg bg-transparent px-2 text-[16px] font-bold tabular-nums outline-none hover:bg-neutral-100 focus-visible:ring-2 focus-visible:ring-accent">
          {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
        </select>
        <button className={ui.icon} onClick={() => moveMonth(1)} aria-label={t("다음 달")}><Icon name="chevronRight" className="h-4 w-4" /></button>
        {month !== today.slice(0, 7) && <button className={`${ui.ghost} h-8 text-[13px]`} onClick={() => setMonth(today.slice(0, 7))}>{t("이번 달")}</button>}
      </div>
    )}
    <section ref={grid} className="overflow-hidden rounded-2xl shadow-soft">
      <div className="grid grid-cols-7 bg-paper text-[12px] font-semibold text-neutral-400">
        {WEEK.map((w, k) => <div key={w} className={`px-3 py-2.5 ${k === 0 || k === 6 ? "text-neutral-300" : ""}`}>{w}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-px bg-neutral-200/60" style={{ gridAutoRows: `minmax(${cells.length / 7 <= 3 ? 200 : cells.length / 7 <= 4 ? 150 : 118}px, auto)` }}>
        {cells.map((d, i) => {
          if (!d) return <div key={i} className="bg-surface" />;
          const v = info.get(d);
          const exams = subjects.filter((s) => s.examDate === d && vis(s.id));
          const lines = linesOf(d).filter((l) => vis(l.subjectId));
          const total = lines.reduce((a, l) => a + l.hours, 0);
          const isToday = d === today;
          const monthStart = d.endsWith("-01");
          return (
            // 칸이 <button>이면 안의 블록을 끌 수 없어서 div에 버튼 역할을 준다
            <div key={d} role="button" tabIndex={v ? 0 : -1} aria-disabled={!v} onClick={() => v && onOpen(d)}
              onKeyDown={(e) => { if (v && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); onOpen(d); } }}
              onDragOver={(e) => { if (canDrop(d)) { e.preventDefault(); if (over !== d) setOver(d); } }}
              onDragLeave={() => over === d && setOver(null)}
              onDrop={(e) => { e.preventDefault(); drop(d); setDrag(null); setOver(null); }}
              aria-label={`${fmtDay(d)}${exams.length ? `, ${t("{name} 시험", { name: exams.map((s) => s.shortName).join(", ") })}` : ""}${total ? `, ${fmtH(total)}` : ""}`}
              className={`@container flex min-w-0 flex-col gap-1 p-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${v ? "cursor-pointer" : ""} ${!v ? "bg-surface text-neutral-300" : isWeekend(d) ? "bg-[#fafafb] hover:bg-[#f4f2fe]" : "bg-paper hover:bg-[#f4f2fe]"} ${isToday ? "!bg-[var(--today-cell)]" : ""} ${drag && !canDrop(d) && d !== drag.from ? "opacity-50" : ""} ${over === d ? "!bg-accent-soft ring-2 ring-inset ring-accent" : ""}`}>
              <span className="flex items-center gap-1.5">
                <span className={`flex h-7 min-w-7 items-center justify-center rounded-full px-1.5 text-[15px] tabular-nums ${isToday ? "bg-accent font-bold text-white" : v?.past ? "text-neutral-400" : "font-semibold text-neutral-800"}`}>{monthStart ? `${+d.slice(5, 7)}/${+d.slice(8)}` : +d.slice(8)}</span>
                {total > 0 && <span className="ml-auto text-[12.5px] font-medium tabular-nums text-neutral-500">{v?.past ? t("{h} 함", { h: compactH(total) }) : compactH(total)}</span>}
              </span>
              {exams.map((s) => <span key={s.id} className="flex items-center gap-1.5 rounded-md bg-[#f6ddd6] px-2 py-1 text-[13px] font-bold leading-4 text-[#9c3d2b]"><span className="h-1.5 w-1.5 rounded-full bg-[#c4533e]" />{t("{name} 시험", { name: s.shortName })}</span>)}
              {lines.slice(0, 6).map((l) => (
                <span key={(l.done ? "d" : "p") + l.taskId} data-flip={l.done ? undefined : (() => { const n = (seen.get(l.taskId) ?? 0) + 1; seen.set(l.taskId, n); return `${l.taskId}#${n}`; })()} data-flip-group={d}
                  draggable={l.done || !v?.past}
                  onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", l.title); setDrag({ taskId: l.taskId, subjectId: l.subjectId, from: d, hours: l.hours, done: l.done }); }}
                  onDragEnd={() => { setDrag(null); setOver(null); setBlockAt(null); }}
                  onDragOver={(e) => {
                    if (!drag || drag.from !== d || drag.taskId === l.taskId) return;
                    e.preventDefault(); e.stopPropagation();
                    const b = e.currentTarget.getBoundingClientRect(), after = e.clientY > b.top + b.height / 2;
                    if (blockAt?.d !== d || blockAt.id !== l.taskId || blockAt.after !== after) setBlockAt({ d, id: l.taskId, after });
                  }}
                  onDrop={(e) => {
                    if (!drag || drag.from !== d) return;
                    e.preventDefault(); e.stopPropagation();
                    if (blockAt) reorderDay(d, moveId([...new Set(linesOf(d).map((x) => x.taskId))], drag.taskId, blockAt.id, blockAt.after));
                    setDrag(null); setOver(null); setBlockAt(null);
                  }}
                  title={l.done ? t("끌어서 기록 날짜 바꾸기 · 같은 날 안에서는 순서 바꾸기") : !v?.past ? t("끌어서 다른 날로 옮기기 · 같은 날 안에서는 순서 바꾸기") : undefined}
                  className={`flex min-w-0 items-center gap-1.5 rounded-md py-1 pl-1.5 pr-1.5 text-[13px] font-medium leading-4 ${l.done ? "text-neutral-400" : ""} ${l.done || !v?.past ? "cursor-grab active:cursor-grabbing" : ""} ${drag?.taskId === l.taskId && drag.from === d && !!drag.done === !!l.done ? "opacity-40" : ""} ${blockAt?.d === d && blockAt.id === l.taskId ? (blockAt.after ? "shadow-[0_2px_0_var(--color-accent)]" : "shadow-[0_-2px_0_var(--color-accent)]") : ""}`}
                  style={l.done ? undefined : tint(sub(l.subjectId)?.color ?? "#999", 14)}>
                  <span className="h-3 w-[3px] shrink-0 rounded-full" style={{ background: sub(l.subjectId)?.color }} />
                  <span className={`min-w-0 flex-1 truncate ${l.complete ? "line-through" : ""}`}>{l.done && <Icon name="check" className="mr-0.5 inline h-3 w-3 align-[-2px]" />}<span className="hidden @[84px]:inline">{sub(l.subjectId)?.shortName}</span><span className="hidden @[150px]:inline"> {l.title}</span></span>
                  <span className="shrink-0 tabular-nums opacity-70">{l.done ? t("{h} 함", { h: doneH(l.hours) }) : compactH(l.hours)}</span>
                </span>
              ))}
              {lines.length > 6 && <span className="px-1.5 text-[12px] text-neutral-500">{t("외 {n}개", { n: lines.length - 6 })}</span>}
            </div>
          );
        })}
      </div>
    </section>
    </>
  );
}

/** 세로: 과목, 가로: 날짜. 칸 = 그날 그 과목에 배정된 시간 */
function Timeline({ dates, info, today, vis, onOpen }: { dates: string[]; info: Map<string, DayInfo>; today: string; vis: (s: string) => boolean; onOpen: (d: string) => void }) {
  const { subjects } = useStore();
  const rows = [...subjects].sort((a, b) => a.examDate.localeCompare(b.examDate)).filter((s) => vis(s.id) && s.examDate >= today && !s.archivedAt);
  return (
    <section className="overflow-x-auto rounded-2xl bg-paper p-2 shadow-soft">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-neutral-200">
            <th className="sticky left-0 z-10 w-24 bg-paper px-3 py-2 text-left text-[12px] font-semibold text-neutral-400">{t("과목")}</th>
            {dates.map((d) => (
              <th key={d} className={`min-w-[52px] px-0.5 py-1.5 text-center text-[12px] font-medium ${d === today ? "text-accent" : isWeekend(d) ? "text-neutral-700" : "text-neutral-500"}`}>
                {fmtMD(d)}<br /><span className="font-normal">{wdName(d)}</span>
              </th>
            ))}
            <th className="px-3 text-right text-[12px] font-medium text-neutral-500">{t("합계")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((s) => {
            let sum = 0;
            return (
              <tr key={s.id}>
                <td className="sticky left-0 z-10 bg-paper px-3 py-1.5 font-semibold"><span className="flex items-center gap-2"><Dot color={s.color} className="h-2 w-2" />{s.shortName}</span></td>
                {dates.map((d) => {
                  const h = (info.get(d)?.lines ?? []).filter((l) => l.subjectId === s.id).reduce((a, l) => a + l.hours, 0);
                  const done = (info.get(d)?.lines ?? []).filter((l) => l.subjectId === s.id && l.done).reduce((a, l) => a + l.hours, 0);
                  sum += h;
                  const exam = s.examDate === d;
                  const after = d > s.examDate;
                  return (
                    <td key={d} className={`p-0.5 ${d === today ? "bg-accent-soft/40" : ""}`}>
                      {exam ? (
                        <span className="flex h-10 items-center justify-center rounded-lg bg-[#f6ddd6] text-[12px] font-bold text-[#9c3d2b]">{t("시험")}</span>
                      ) : h > 0 ? (
                        <button onClick={() => onOpen(d)} title={`${s.shortName} ${fmtDay(d)} ${fmtH(h)}${done ? t(" (완료 {h})", { h: fmtH(done) }) : ""}`}
                          className="flex h-10 w-full items-center justify-center rounded-lg text-[12px] font-bold tabular-nums transition-shadow hover:ring-2 hover:ring-accent/40"
                          style={tint(s.color, Math.min(70, 14 + h * 9))}>
                          {compactH(h)}
                        </button>
                      ) : (
                        <button onClick={() => onOpen(d)} disabled={after} aria-label={t("{day} 열기", { day: fmtDay(d) })} className={`block h-10 w-full rounded-lg ${after ? "" : "bg-surface/60 hover:bg-neutral-100"}`} />
                      )}
                    </td>
                  );
                })}
                <td className="whitespace-nowrap px-3 text-right tabular-nums text-neutral-600">{fmtH(sum)}</td>
              </tr>
            );
          })}
          <tr className="text-[12px] text-neutral-500">
            <td className="sticky left-0 z-10 bg-paper px-3 py-2 font-semibold">{t("하루 합계")}</td>
            {dates.map((d) => {
              const v = info.get(d)!;
              return <td key={d} className="py-1.5 text-center tabular-nums">{compactH(v.done + v.planned)}<br /><span className="text-neutral-400">/{compactH(v.available)}</span></td>;
            })}
            <td />
          </tr>
        </tbody>
      </table>
    </section>
  );
}

/** 날짜 하나: 공부 가능 시간 바꾸기, 공부 고정·이동·추가 */
export function DaySheet({ date, today, schedule, past, onClose }: { date: string; today: string; schedule: Schedule; past: boolean; onClose: () => void }) {
  const { subjects, tasks, availability, setOverride, unpin, logs } = useStore();
  const day = schedule.days.find((d) => d.date === date);
  const info = dayInfo(date, today, schedule, logs, tasks, subjects, availability);
  const [h, setH] = useState(String(hoursFor(availability, date)));
  const [note, setNote] = useState(availability.overrides[date]?.note ?? "");
  const [pinFor, setPinFor] = useState<Task | null>(null);
  const [moveFor, setMoveFor] = useState<{ task: Task; hours: number } | null>(null);
  const [picking, setPicking] = useState(false);
  useEffect(() => { setH(String(hoursFor(availability, date))); }, [availability, date]);
  const sub = (id: string) => subjects.find((s) => s.id === id);
  const dirty = +h !== hoursFor(availability, date) || note !== (availability.overrides[date]?.note ?? "");

  if (pinFor) return <PinSheet task={pinFor} date={date} today={today} schedule={schedule} onClose={() => setPinFor(null)} />;
  if (moveFor) return <MoveSheet task={moveFor.task} from={date} hours={moveFor.hours} today={today} schedule={schedule} onClose={() => setMoveFor(null)} />;
  if (picking) return <TaskPicker title={t("{day}에 공부 추가", { day: fmtDay(date) })} today={today} onPick={(t) => { setPicking(false); setPinFor(t); }} onClose={() => setPicking(false)} />;

  const doneLines = info.lines.filter((l) => l.done);
  return (
    <Sheet title={fmtDay(date)} onClose={onClose}>
      {!past && (
        <div className="mb-4 grid grid-cols-[1fr_auto] items-end gap-2">
          <div>
            <label className={ui.label} htmlFor="day-h">{t("공부 가능 시간")}</label>
            <div className="flex items-center gap-2">
              <input id="day-h" className={ui.input} inputMode="decimal" value={h} onChange={(e) => setH(e.target.value.replace(/[^\d.]/g, ""))} />
              <span className="text-sm text-neutral-600">{t("시간")}</span>
              <input className={ui.input} placeholder={t("메모 (예: 저녁 약속)")} aria-label={t("메모")} value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>
          <button className={ui.primary} disabled={!dirty} onClick={() => setOverride(date, Math.min(24, +h || 0), note.trim())}>{t("저장")}</button>
        </div>
      )}
      {doneLines.length > 0 && (
        <>
          <h3 className="mb-1 text-[13px] font-semibold text-neutral-700">{t("한 공부 · {h}", { h: fmtH(info.done) })}</h3>
          <ul className="mb-3 space-y-0.5 text-sm text-neutral-500">
            {doneLines.map((l) => <li key={l.taskId} className="flex gap-2"><span style={{ color: sub(l.subjectId)?.color }} className="text-[12px] font-semibold">{sub(l.subjectId)?.shortName}</span><span className="flex-1">{l.title}</span><span className="tabular-nums">{fmtH(l.hours)}</span></li>)}
          </ul>
        </>
      )}
      {!past && (
        <>
          <h3 className="mb-1 text-[13px] font-semibold text-neutral-700">{t("계획 · {h}", { h: fmtH(info.planned) })}</h3>
          <ul className="divide-y divide-neutral-100">
            {(day?.slots ?? []).map((s) => {
              const tk = tasks.find((x) => x.id === s.taskId)!;
              return (
                <li key={s.taskId} className="flex items-center gap-1 py-1">
                  <span className="text-[12px] font-semibold" style={{ color: sub(s.subjectId)?.color }}>{sub(s.subjectId)?.shortName}</span>
                  <span className="min-w-0 flex-1 truncate text-sm">{tk.title}</span>
                  <span className="whitespace-nowrap text-[13px] tabular-nums text-neutral-600">{fmtH(s.hours)}{s.pinnedHours ? t(" · 고정 {h}", { h: fmtH(s.pinnedHours) }) : ""}</span>
                  <button className={ui.icon} aria-pressed={!!s.pinnedHours} aria-label={s.pinnedHours ? t("{title} 고정 풀기", { title: tk.title }) : t("{title} 이 날에 고정", { title: tk.title })}
                    onClick={() => (s.pinnedHours ? unpin(tk.id, date) : setPinFor(tk))}>
                    <Icon name="pin" className={`h-4 w-4 ${s.pinnedHours ? "fill-current text-accent" : ""}`} />
                  </button>
                  <button className={ui.ghost} onClick={() => setMoveFor({ task: tk, hours: s.hours })}>{t("옮기기")}</button>
                </li>
              );
            })}
            {!day?.slots.length && <li className="py-2 text-sm text-neutral-500">{t("남은 계획이 없어요.")}</li>}
          </ul>
          <button className={`${ui.soft} mt-3 w-full`} onClick={() => setPicking(true)}><Icon name="plus" className="h-4 w-4" />{t("이 날 공부 추가")}</button>
        </>
      )}
      {past && !doneLines.length && <p className="text-sm text-neutral-500">{t("이 날 공부 기록이 없어요.")}</p>}
    </Sheet>
  );
}
