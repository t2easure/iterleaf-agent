"use client";
import { useRef, useState } from "react";
import { StateCard } from "./States";
import { ExamRetro, PatternHint, TodayReview } from "./Review";
import { addDays, canStudy, extraForRemaining, hoursFor, orderedTasks, type Schedule } from "@/lib/scheduler";
import { byDayOrder, moveId, uid, useStore } from "@/lib/store";
import { parseHours, dday, fmtClock, fmtDay, fmtDayLong, fmtH, fmtMD, KIND, wdName, fmtShort } from "@/lib/format";
import type { Task } from "@/lib/types";
import { Bar, Check, CountUp, HMInput, Icon, PlayStop, Ring, Sheet, tint, ui } from "./ui";
import { MaterialLinks } from "./Materials";
import { PinSheet, RecordSheet, TaskPicker, TodayPicker } from "./sheets";
import { DaySheet } from "./Plan";
import { taskFor, useNow } from "./Timer";
import { dayInfo } from "./dayData";
import { Briefing, DayEnd, ExamEve } from "./DayCards";
import { readiness } from "@/lib/session";
import { RollText, TripleRing } from "./Design";
import { ExamTrack } from "./ExamTrack";
import { AdjustButton } from "./Adjust";
import { useSide } from "@/lib/side";
import { openMaterial } from "@/lib/files";
import type { Tab } from "./App";
import { Welcome } from "./Welcome";
import { AgentCard } from "./AgentCard";
import { useFlip } from "@/lib/flip";
import { t } from "@/lib/i18n";

type Row = { task: Task; planned: number; pinnedHours: number; done: number };
const compact = fmtShort;

export default function Dashboard({ schedule, today, go }: { schedule: Schedule; today: string; go: (t: Tab, sid?: string) => void }) {
  const { subjects, tasks, logs, availability, addLog, removeLog, unpin, timer, startTimer, stopTimer, order: dayOrder, reorderDay, pins, commit } = useStore();
  const [editH, setEditH] = useState<{ id: string; v: string } | null>(null); // 시간을 눌러 바로 고치기
  const [checking, setChecking] = useState<Row | null>(null); // 체크할 때 실제 공부 시간 묻기
  // 끌어서 오늘 할 일 순서 바꾸기
  const [dragRow, setDragRow] = useState<string | null>(null);
  const [dropAt, setDropAt] = useState<{ id: string; after: boolean } | null>(null);
  const [recordFor, setRecordFor] = useState<Task | null>(null);
  const [pinFor, setPinFor] = useState<Task | null>(null);
  const [other, setOther] = useState(false);
  const [picking, setPicking] = useState(false);
  const [dayOpen, setDayOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const now = useNow(!!timer);
  const chats = useSide((s) => s.chats);
  const listRef = useRef<HTMLUListElement>(null);

  const sub = (id: string) => subjects.find((s) => s.id === id)!;
  const day = schedule.days[0]?.date === today ? schedule.days[0] : undefined;
  const todayLogs = logs.filter((l) => l.date === today);
  const doneBy = new Map<string, number>();
  for (const l of todayLogs) doneBy.set(l.taskId, (doneBy.get(l.taskId) ?? 0) + l.hoursSpent);
  const studied = todayLogs.reduce((a, l) => a + l.hoursSpent, 0);
  const left = day?.slots.reduce((a, s) => a + s.hours, 0) ?? 0;
  const goal = studied + left;
  const running = timer ? Math.max(0, (now - timer.startedAt) / 1000) : 0;

  const active: Row[] = (day?.slots ?? []).map((s) => ({ task: tasks.find((t) => t.id === s.taskId)!, planned: s.hours, pinnedHours: s.pinnedHours ?? 0, done: doneBy.get(s.taskId) ?? 0 }));
  const finished: Row[] = [...doneBy].filter(([id]) => !day?.slots.some((s) => s.taskId === id)).map(([id, h]) => ({ task: tasks.find((t) => t.id === id)!, planned: 0, pinnedHours: 0, done: h })).filter((r) => r.task);
  const base = [...finished, ...active].filter((r) => r.task);
  const order = [...new Set(base.map((r) => r.task.subjectId))];
  base.sort((a, b) => order.indexOf(a.task.subjectId) - order.indexOf(b.task.subjectId));
  const rows = byDayOrder(base, (r) => r.task.id, dayOrder?.[today]); // 끌어서 정한 순서가 있으면 그 순서로
  useFlip(listRef, rows.map((r) => r.task.id + (r.planned === 0 ? "d" : "")).join());
  const allDone = goal > 0 && left === 0;

  const sorted = [...subjects].sort((a, b) => a.examDate.localeCompare(b.examDate));
  const next = sorted.find((s) => s.examDate >= today && !s.archivedAt);
  // 위에 크게: 시험이 남은 과목마다 ▶ (추천 없이 고른 과목을 바로 잰다. 항목은 멈춘 뒤 고른다)
  const open = sorted.filter((s) => canStudy(s, today));
  // 오늘 0시간이어도 이미 공부했으면 쉬는 날이 아니라 계획을 다 한 날이다
  const resting = availability.overrides[today]?.hours === 0 && !todayLogs.length && !timer;
  const week = [...Array(7)].map((_, i) => dayInfo(addDays(today, i), today, schedule, logs, tasks, subjects, availability));
  const nextDays = next ? Math.round((Date.parse(next.examDate) - Date.parse(today)) / 864e5) : 99;
  const subjSec = (sid: string) => todayLogs.filter((l) => tasks.find((t) => t.id === l.taskId)?.subjectId === sid).reduce((a, l) => a + l.hoursSpent * 3600, 0) + (timer?.subjectId === sid ? running : 0);

  /**
   * 오늘 분량 끝: 진도는 오늘 계획 분량만큼 올리고, 공부 시간은 실제로 한 시간(actual)만 남긴다.
   * 계획(목표) 시간은 공부 시간으로 넣지 않는다. 계획보다 빠르거나 느리면 속도 보정이 남은 일정을 다시 계산한다.
   */
  function complete(r: Row, actual: number) {
    if (busy) return;
    setBusy(r.task.id);
    if (timer?.taskId === r.task.id) { stopTimer(today); useStore.getState().set({ pendingRecord: null }); } // 재던 중이면 멈추고 그 시간까지 포함
    const st = useStore.getState();
    const mine = st.logs.filter((l) => l.date === today && l.taskId === r.task.id);
    const spent = mine.reduce((a, l) => a + l.hoursSpent, 0);
    // 실제 시간이 이미 적힌 시간보다 짧으면, 시간만 적힌 기록(타이머)을 뒤에서부터 줄인다
    if (actual < spent - 1 / 120) {
      let cut = spent - actual;
      const logs = [...st.logs];
      for (const l of [...mine].reverse()) {
        if (cut <= 0 || l.fractionDelta !== 0) continue;
        const k = logs.findIndex((x) => x.id === l.id), take = Math.min(cut, l.hoursSpent);
        logs[k] = { ...l, hoursSpent: l.hoursSpent - take };
        cut -= take;
      }
      st.commit(t("공부 시간을 고쳤어요"), { logs }, true);
    }
    const f = schedule.factors[r.task.subjectId] ?? 1;
    const delta = Math.min(1 - r.task.doneFraction, r.planned / Math.max(0.01, r.task.estHours * f + (r.task.extraHours ?? 0)));
    addLog({ id: uid(), date: today, taskId: r.task.id, hoursSpent: Math.max(0, actual - spent), fractionDelta: delta }, t("{title} 완료", { title: r.task.title }), true);
    setChecking(null);
    setTimeout(() => setBusy(null), 300);
  }
  /** 오늘 이 공부 시간을 직접 적은 값으로: 오늘에 그 시간만큼 고정하고, 오늘 공부 가능 시간이 모자라면 늘린다.
   *  남은 공부보다 많이 적으면 그 공부의 예상 시간을 늘려서 적은 시간이 그대로 들어가게 한다 (되돌리기 한 번에 함께 돌아감) */
  function setTodayHours(r: Row, raw: string) {
    setEditH(null);
    const h0 = parseHours(raw);
    if (h0 == null) return;
    const left = Math.max(0.5, Math.ceil((schedule.remaining[r.task.id] ?? r.task.estHours) * 2 - 0.1) / 2);
    const h = Math.max(0.5, Math.round(h0 * 2) / 2); // 일정은 30분 단위
    if (h === r.planned) return;
    const extra = h > left ? extraForRemaining(r.task, h, schedule.factors[r.task.subjectId] ?? 1) : undefined;
    const grow = extra !== undefined;
    const next = [...pins.filter((p) => !(p.taskId === r.task.id && p.date === today)), { taskId: r.task.id, date: today, hours: h }];
    // 늘린 만큼 오늘 전체 계획도 늘린다 (다른 공부를 밀어내지 않게)
    const need = Math.max(studied + next.filter((p) => p.date === today).reduce((a, p) => a + p.hours, 0), goal + h - r.planned);
    const o = availability.overrides;
    commit(grow ? t("{title} 오늘 {h}으로 바꾸고, 남은 공부도 늘렸어요", { title: r.task.title, h: fmtH(h) }) : t("{title} 오늘 {h}으로 바꿨어요", { title: r.task.title, h: fmtH(h) }), {
      pins: next,
      ...(grow && { tasks: tasks.map((x) => (x.id === r.task.id ? { ...x, extraHours: extra } : x)) }),
      ...(need > hoursFor(availability, today) && { availability: { ...availability, overrides: { ...o, [today]: { hours: Math.ceil(need * 2) / 2, note: o[today]?.note ?? "" } } } }),
    });
  }
  function undo(r: Row) {
    // 체크를 풀면 체크로 생긴 기록(진도를 올린 기록)을 지운다. 타이머로 잰 시간은 남긴다
    const mine = todayLogs.filter((l) => l.taskId === r.task.id);
    const last = mine.filter((l) => l.fractionDelta > 0).at(-1) ?? mine.at(-1);
    if (last && confirm(last.hoursSpent ? t("'{title}' 오늘 기록 {h}을 취소할까요?", { title: r.task.title, h: fmtH(last.hoursSpent) }) : t("'{title}' 체크를 풀까요? 잰 시간은 그대로 남아요.", { title: r.task.title }))) removeLog(last.id, true);
  }

  const heading = resting ? t("오늘은 쉬는 날이에요") : allDone ? t("오늘 공부를 모두 끝냈어요") : left > 0 ? t("오늘은 {h} 공부해요", { h: fmtH(goal) }) : t("오늘은 할 공부가 없어요");

  return (
    <div className="mx-auto max-w-[1160px]">
      <div className="grid gap-x-14 gap-y-10 @4xl:grid-cols-[minmax(0,1fr)_300px]">
        {/* 왼쪽: 지금 할 것 */}
        <div className="min-w-0 space-y-9">
          <header className="hero-recede min-w-0">
          <p className="mb-2 flex items-center gap-2 text-[13.5px] font-medium text-neutral-500">
            {fmtDayLong(today)}
            {next && (
              <span className={`rounded-full px-2.5 py-0.5 text-[12px] font-semibold ${nextDays <= 3 ? "bg-[#fbe7e2] text-[#a8402c]" : "bg-neutral-100 text-neutral-600"}`}>
                {t("{name} 시험 {d}", { name: next.shortName, d: dday(today, next.examDate) })}
              </span>
            )}
          </p>
          <h1 className="text-[34px] font-bold leading-tight tracking-[-0.035em]">{heading}</h1>
          {!resting && open.length > 0 && (
            <div className="animate-rise mt-4 flex flex-wrap gap-2">
              {open.map((s) => {
                const on = timer?.subjectId === s.id;
                const tid = on ? timer!.taskId : taskFor(s, schedule);
                const sec = subjSec(s.id);
                return (
                  <button key={s.id} onClick={() => (on ? stopTimer(today) : tid && startTimer(tid, s.id, today, true))} disabled={!tid}
                    aria-label={on ? t("{name} 타이머 멈추기", { name: s.shortName }) : t("{name} 타이머 시작", { name: s.shortName })}
                    className="group flex items-center gap-2.5 rounded-2xl py-1.5 pl-1.5 pr-3.5 text-left transition-[background,box-shadow] hover:shadow-soft disabled:opacity-40"
                    style={{ background: `color-mix(in srgb, ${s.color} ${on ? 16 : 9}%, var(--color-paper))` }}>
                    <span className="relative grid h-8 w-8 shrink-0 place-items-center rounded-xl text-white shadow-[0_2px_6px_rgba(20,20,40,.15)] transition-transform group-hover:scale-105" style={{ background: s.color }}>
                      {on && <span className="animate-breathe absolute inset-0 rounded-xl" style={{ background: s.color }} />}
                      <PlayStop on={on} className="relative h-3.5 w-3.5" />
                    </span>
                    <span className="text-[14.5px] font-semibold tracking-[-0.01em]">{s.shortName}</span>
                    {(on || sec > 0) && <span className="text-[12.5px] tabular-nums text-neutral-500">{fmtClock(sec)}</span>}
                  </button>
                );
              })}
            </div>
          )}
          {!resting && <Continue today={today} rows={rows} />}
          </header>

      <AgentCard schedule={schedule} today={today} />
      <Welcome go={go} />
      {/* 안내 카드는 한 번에 하나만: 시험 전날 > 시험 회고 > 아침 브리핑 > 시간 제안. 해당 없는 카드는 아무것도 그리지 않으므로 첫 번째만 보인다 */}
      <div className="empty:hidden [&>*+*]:hidden">
        <ExamEve subjects={subjects} today={today} />
        <ExamRetro today={today} />
        <Briefing today={today} goal={goal} firstTitles={rows.filter((r) => r.planned > 0).map((r) => r.task.title)} />
        <PatternHint today={today} />
      </div>

        <section className="min-w-0">
          <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1">
            <h2 className={`${ui.h2} shrink-0`}>{t("오늘 할 일")}</h2>
            <span className="whitespace-nowrap text-[12.5px] text-neutral-400">{t("남은 계획 {a} · 공부 가능 {b}", { a: fmtH(left), b: fmtH(hoursFor(availability, today)) })}</span>
            <span className="ml-auto flex gap-1">
              <AdjustButton schedule={schedule} today={today} onAddTasks={() => go("subjects")} />
            </span>
          </div>

          {rows.length === 0 ? (
            <StateCard icon={resting ? "moon" : "today"} title={resting ? t("오늘은 푹 쉬어요") : t("오늘 배정된 공부가 없어요")} desc={t("필요하면 오늘 할 공부를 직접 골라 넣을 수 있어요.")}
              action={tasks.some((t) => t.doneFraction < 1 && subjects.some((s) => s.id === t.subjectId && canStudy(s, today)))
                ? <button className={ui.secondary} onClick={() => setPicking(true)}>{t("오늘 할 공부 고르기")}</button>
                : <button className={ui.primary} onClick={() => go("subjects")}><Icon name="plus" className="h-4 w-4" />{t("과목에 공부 항목 넣기")}</button>} />
          ) : (
            <ul ref={listRef} className="@container -mx-3">
              {allDone && (
                <li className="mx-3 mb-2"><StateCard compact tone="success" title={t("오늘 계획한 공부를 모두 끝냈어요")} desc={t("수고했어요. 남은 시간은 복습이나 퀴즈로 채워도 좋아요.")} /></li>
              )}
              {rows.map((r, i) => {
                const s = sub(r.task.subjectId);
                const isDone = r.planned === 0;
                const isRunning = timer?.taskId === r.task.id;
                const partialPin = r.pinnedHours > 0 && r.pinnedHours < r.planned;
                return (
                  <li key={r.task.id} data-flip={r.task.id} style={{ animationDelay: `${i * 45}ms` }} draggable={editH?.id !== r.task.id} title={t("끌어서 순서 바꾸기")}
                    onDragStart={(e) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", r.task.title); setDragRow(r.task.id); }}
                    onDragOver={(e) => { if (!dragRow) return; e.preventDefault(); const b = e.currentTarget.getBoundingClientRect(), after = e.clientY > b.top + b.height / 2; if (dropAt?.id !== r.task.id || dropAt.after !== after) setDropAt({ id: r.task.id, after }); }}
                    onDrop={(e) => { e.preventDefault(); if (dragRow && dropAt) reorderDay(today, moveId(rows.map((x) => x.task.id), dragRow, dropAt.id, dropAt.after)); setDragRow(null); setDropAt(null); }}
                    onDragEnd={() => { setDragRow(null); setDropAt(null); }}
                    className={`animate-rise group relative flex cursor-grab items-start gap-1.5 rounded-xl px-1.5 py-2 transition-colors hover:bg-paper active:cursor-grabbing ${isRunning ? "bg-accent-soft/60" : ""} ${dragRow === r.task.id ? "opacity-40" : ""} ${dropAt?.id === r.task.id && dragRow !== r.task.id ? (dropAt.after ? "shadow-[inset_0_-2px_0_var(--color-accent)]" : "shadow-[inset_0_2px_0_var(--color-accent)]") : ""}`}>
                    <Check checked={isDone} disabled={busy === r.task.id} color={s.color} onClick={() => (isDone ? undo(r) : setChecking(r))}
                      label={isDone ? t("{title} 완료 취소", { title: r.task.title }) : t("{title} 오늘 분량 완료", { title: r.task.title })} />
                    <div className="min-w-0 flex-1 py-1">
                      <p className={`text-[15.5px] font-semibold leading-snug tracking-[-0.015em] ${isDone ? (r.task.doneFraction >= 1 ? "text-neutral-400" : "text-neutral-500") : ""}`}><span className={`strike ${isDone && r.task.doneFraction >= 1 ? "strike-on" : ""}`}>{r.task.title}</span></p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-neutral-500">
                        <span className="rounded-md px-1.5 py-[1px] text-[11.5px] font-semibold" style={tint(s.color, isDone ? 9 : 17)}>{s.shortName}</span>
                        {r.task.kind !== "study" && <span>{KIND[r.task.kind]}</span>}
                        {isDone ? <span>{t("{h} 공부함", { h: fmtH(r.done) })}</span> : (
                          <>
                            <span className="flex items-center gap-1.5 whitespace-nowrap">
                              <span className="h-1 w-12 overflow-hidden rounded-full bg-neutral-200"><span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${r.task.doneFraction * 100}%`, background: s.color }} /></span>
                              {t("진행률 {n}%", { n: Math.round(r.task.doneFraction * 100) })}
                            </span>
                            {r.done > 0 && <span>{t("{h} 함", { h: fmtH(r.done) })}</span>}
                            {partialPin && <span>{t("고정 {h}", { h: fmtH(r.pinnedHours) })}</span>}
                          </>
                        )}
                      </div>
                      <MaterialLinks taskId={r.task.id} />
                    </div>
                    {isRunning && (
                      <button className={`${ui.icon} self-center`} onClick={() => stopTimer(today)} aria-label={t("{title} 타이머 멈추기", { title: r.task.title })} title={t("멈추기")}>
                        <PlayStop on className="h-4 w-4 text-accent" />
                      </button>
                    )}
                    {/* 마우스를 올릴 때만 보이는 버튼은 자리를 차지하지 않게 시간 왼쪽에 겹쳐 띄운다 */}
                    <div className={`absolute top-1/2 hidden -translate-y-1/2 items-center gap-0.5 rounded-lg bg-paper opacity-0 transition-opacity pointer-events-none group-hover:pointer-events-auto group-hover:opacity-100 focus-within:pointer-events-auto focus-within:opacity-100 @[30rem]:flex ${isRunning ? "right-[134px]" : "right-[96px]"}`}>
                      {!isDone && !isRunning && (
                        <button className={ui.icon} onClick={() => startTimer(r.task.id, r.task.subjectId, today)} aria-label={t("{title} 타이머 시작", { title: r.task.title })} title={t("시간 재기")}>
                          <PlayStop on={false} className="h-4 w-4" />
                        </button>
                      )}
                      {!isDone && (
                        <button className={ui.icon} onClick={() => (r.pinnedHours ? unpin(r.task.id, today) : setPinFor(r.task))} aria-pressed={r.pinnedHours > 0}
                          aria-label={r.pinnedHours ? t("고정 풀기") : t("오늘 일정에 고정")} title={r.pinnedHours ? t("고정 {h} · 눌러서 풀기", { h: fmtH(r.pinnedHours) }) : t("고정하기")}>
                          <Icon name="pin" className={`h-4 w-4 ${r.pinnedHours ? "fill-current text-accent" : ""}`} />
                        </button>
                      )}
                      <button className={ui.icon} onClick={() => setRecordFor(r.task)} aria-label={t("{title} 공부 기록하기", { title: r.task.title })} title={t("공부 기록하기")}>
                        <Icon name="pencil" className="h-4 w-4" />
                      </button>
                    </div>
                    {isDone ? (
                      <span className="min-w-14 self-center whitespace-nowrap @[30rem]:min-w-[84px] text-right text-[14px] font-semibold tabular-nums text-neutral-400">{fmtH(r.done)}</span>
                    ) : editH?.id === r.task.id ? (
                      <input autoFocus aria-label={t("{title} 오늘 공부 시간", { title: r.task.title })} value={editH.v} placeholder={t("예: 1.5, 90분")}
                        onChange={(e) => setEditH({ id: r.task.id, v: e.target.value })} onFocus={(e) => e.target.select()}
                        onBlur={() => setTodayHours(r, editH.v)}
                        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) e.currentTarget.blur(); if (e.key === "Escape") setEditH(null); }}
                        className={`${ui.input} h-8 w-14 self-center @[30rem]:w-[84px] px-2 text-right text-[14px] font-semibold tabular-nums`} />
                    ) : (
                      <button onClick={() => setEditH({ id: r.task.id, v: String(r.planned) })} title={t("눌러서 오늘 공부 시간 바꾸기")}
                        className="min-w-14 self-center whitespace-nowrap @[30rem]:min-w-[84px] rounded-lg py-1 text-right text-[14px] font-semibold tabular-nums text-neutral-700 transition-colors hover:bg-neutral-100 hover:text-accent">
                        {fmtH(r.planned)}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="mt-2 flex gap-1 border-t border-neutral-200/70 pt-3">
            <button className={ui.ghost} onClick={() => setOther(true)}><Icon name="plus" className="h-4 w-4" />{t("다른 공부 기록하기")}</button>
          </div>
          <div className="mt-8"><DayEnd today={today} allDone={allDone} schedule={schedule} /></div>
        </section>
      <section className="reveal">
        <div className="mb-3 flex items-center">
          <h2 className={ui.h2}>{t("이번 주")}</h2>
          <button className={`${ui.ghost} ml-auto`} onClick={() => go("plan")}>{t("전체 일정")}<Icon name="chevronRight" className="h-4 w-4" /></button>
        </div>
        <div className="grid grid-cols-7 gap-2.5 [perspective:900px]">
          {week.map((d, wi) => {
            const exams = subjects.filter((s) => s.examDate === d.date);
            const bySub = new Map<string, number>();
            for (const l of d.lines) bySub.set(l.subjectId, (bySub.get(l.subjectId) ?? 0) + l.hours);
            const isToday = d.date === today;
            const total = d.done + d.planned;
            return (
              <button key={d.date} onClick={() => setDayOpen(d.date)} aria-label={t("{day} 일정 보기", { day: fmtDay(d.date) })} style={{ animationDelay: `${120 + wi * 35}ms` }}
                className={`spot tilt @container animate-rise flex min-h-[132px] min-w-0 flex-col rounded-2xl p-2 text-left transition-[background,box-shadow] @[100px]:p-3 ${isToday ? "bg-accent-soft shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--color-accent)_40%,transparent)]" : "bg-surface hover:bg-neutral-100"}`}>
                {/* 칸이 좁으면(100px 미만) 날짜·요일을 위아래로, 칩은 점+시간만 */}
                <span className="mb-2.5 flex flex-col gap-0 px-0.5 @[100px]:flex-row @[100px]:items-baseline @[100px]:gap-1.5 @[100px]:px-1">
                  <b className={`text-[19px] font-bold tabular-nums tracking-tight ${isToday ? "text-accent" : ""}`}>{+d.date.slice(8)}</b>
                  <span className={`text-[12.5px] ${isToday ? "font-semibold text-accent" : "text-neutral-500"}`}>{isToday ? t("오늘") : wdName(d.date)}</span>
                  {total > 0 && <span className="ml-auto hidden text-[12px] font-medium tabular-nums text-neutral-400 @[100px]:inline">{compact(total)}</span>}
                </span>
                <span className="flex flex-col gap-1">
                  {exams.map((s) => <span key={s.id} className="truncate rounded-lg bg-[#f6ddd6] px-1.5 py-1 text-[12px] font-bold text-[#9c3d2b] @[100px]:px-2"><span className="hidden @[100px]:inline">{s.shortName} </span>{t("시험")}</span>)}
                  {[...bySub].map(([sid, h]) => (
                    <span key={sid} title={`${sub(sid)?.shortName} ${compact(h)}`} className="flex items-center justify-between gap-1 rounded-lg px-1.5 py-1 text-[12px] font-semibold @[100px]:px-2" style={tint(sub(sid)?.color ?? "#999", 17)}>
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full @[100px]:hidden" style={{ background: sub(sid)?.color }} />
                      <span className="hidden truncate @[100px]:inline">{sub(sid)?.shortName}</span><span className="whitespace-nowrap tabular-nums opacity-80">{compact(h)}</span>
                    </span>
                  ))}
                  {!bySub.size && !exams.length && <span className="text-[12px] text-neutral-400">{t("쉬는 날")}</span>}
                </span>
              </button>
            );
          })}
        </div>
      </section>

        </div>

        {/* 오른쪽: 오늘의 상황판 (공부한 시간 → 시험 레일 → 오늘의 복습) */}
        <aside className="space-y-9 @4xl:sticky @4xl:top-8 @4xl:self-start">
          <div className="space-y-4">
          <h2 className="text-[12px] font-semibold uppercase tracking-[0.06em] text-neutral-400">{t("오늘 공부한 시간")}</h2>
          <div className="whitespace-nowrap">
            <p className={`text-[40px] font-semibold leading-none tabular-nums tracking-[-0.04em] ${timer ? "text-accent" : ""}`}><RollText text={fmtClock(studied * 3600 + running)} /></p>
            <p className="mt-2 text-[13px] text-neutral-500">
              {timer ? <span className="font-medium text-accent">{t("{name} 재는 중", { name: sub(timer.subjectId)?.shortName ?? "" })}</span> : goal > 0 ? t("목표 {h}", { h: fmtH(goal) }) : t("오늘 공부한 시간")}
              {timer && goal > 0 && <> · {t("목표 {h}", { h: fmtH(goal) })}</>}
            </p>
          </div>
          <TripleRing today={today} study={goal ? (studied + running / 3600) / goal : 0} studied={studied + running / 3600} goal={goal} />
          </div>
          <ExamTrack schedule={schedule} today={today} go={go} />
          <TodayReview today={today} />
        </aside>
      </div>
      {/* 스크롤하면 위에 붙어 나타나는 작은 막대: 오늘 공부 시간 + 지금 할 공부 (스크롤 연동을 지원하는 브라우저에서만 보인다) */}
      <div className="mini-bar-wrap">
        <div className="mini-bar text-[13px]">
          <span className={`font-semibold tabular-nums ${timer ? "text-accent" : ""}`}>{fmtClock(studied * 3600 + running)}</span>
          {goal > 0 && <span className="text-neutral-500">/ {fmtH(goal)}</span>}
          {!resting && open.map((s) => {
            const on = timer?.subjectId === s.id, tid = on ? timer!.taskId : taskFor(s, schedule);
            return (
              <button key={s.id} onClick={() => (on ? stopTimer(today) : tid && startTimer(tid, s.id, today, true))} disabled={!tid}
                aria-label={on ? t("{name} 타이머 멈추기", { name: s.shortName }) : t("{name} 타이머 시작", { name: s.shortName })}
                className="flex h-8 shrink-0 items-center gap-2 rounded-full py-1 pl-1 pr-3 font-semibold transition-transform hover:scale-[1.03] active:scale-95 disabled:opacity-40" style={{ background: `color-mix(in srgb, ${s.color} 16%, var(--color-paper))` }}>
                <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-white" style={{ background: s.color }}><PlayStop on={on} className="h-3 w-3" /></span>
                {s.shortName}
              </button>
            );
          })}
        </div>
      </div>
      {/* 오늘 이미 잰 기록이 있으면 새로 만들지 않고 그 기록을 고친다 (타이머를 늦게 껐을 때) */}
      {recordFor && <RecordSheet task={recordFor} log={todayLogs.filter((l) => l.taskId === recordFor.id).at(-1)} factor={schedule.factors[recordFor.subjectId] ?? 1} today={today} onClose={() => setRecordFor(null)} />}
      {checking && (
        <CheckSheet row={checking} timed={checking.done + (timer?.taskId === checking.task.id ? running / 3600 : 0)}
          onDone={(h) => complete(checking, h)} onClose={() => setChecking(null)} />
      )}
      {pinFor && <PinSheet task={pinFor} date={today} today={today} schedule={schedule} onClose={() => setPinFor(null)} />}
      {other && <TaskPicker title={t("공부 기록하기")} today={today} onPick={(t) => { setOther(false); setRecordFor(t); }} onClose={() => setOther(false)} />}
      {picking && <TodayPicker today={today} schedule={schedule} onClose={() => setPicking(false)} onAddTasks={() => { setPicking(false); go("subjects"); }} />}
      {dayOpen && <DaySheet date={dayOpen} today={today} schedule={schedule} past={dayOpen < today} onClose={() => setDayOpen(null)} />}
    </div>
  );
}

/** 체크할 때: 몇 시간 몇 분 했는지 받는다. 오늘 잰 시간이 있으면 칸에 미리 넣어 두어 바로 완료를 누를 수 있게 */
function CheckSheet({ row, timed, onDone, onClose }: { row: Row; timed: number; onDone: (h: number) => void; onClose: () => void }) {
  const has = timed >= 1 / 60;
  const [v, setV] = useState<number | null>(has ? timed : null);
  return (
    <Sheet title={t("{title} 오늘 분량 끝", { title: row.task.title })} onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (v != null) onDone(v); }}>
        <p className="text-[15px]">{t("오늘 이 공부를 몇 시간 몇 분 했어요?")}</p>
        <HMInput autoFocus value={v} onChange={setV} label={t("공부한 시간")} />
        <p className="text-[12.5px] text-neutral-500">
          {has ? t("타이머로 잰 시간을 넣어 뒀어요. 다르면 고쳐 주세요.") + " " : ""}
          {t("목표({h})보다 짧거나 길어도 괜찮아요. 실제 시간으로 남은 일정을 다시 계산해요.", { h: fmtH(row.planned) })}
        </p>
        <button type="submit" className={`${ui.primary} w-full`} disabled={v == null}>{t("완료")}</button>
      </form>
    </Sheet>
  );
}

/** 이어서 공부하기: 마지막에 공부한 과목의 주 자료(없으면 마지막에 본 자료)를 그 자료에서 마지막에 본 쪽으로 다시 열고,
 *  오늘 그 과목 공부가 있으면 타이머도 켠다. 옆 칸에서 주 자료를 바꾼다 */
function Continue({ today, rows }: { today: string; rows: Row[] }) {
  const last = useSide((s) => s.last);
  const pages = useSide((s) => s.pages);
  const { materials, subjects, timer, startTimer, commit } = useStore();
  const lastM = last && materials.find((x) => x.id === last.materialId);
  const s = lastM && subjects.find((x) => x.id === lastM.subjectId);
  if (!last || !lastM || !s || s.examDate < today || s.archivedAt) return null;
  const mine = materials.filter((x) => x.subjectId === s.id);
  const m = mine.find((x) => x.id === s.mainMaterialId) ?? lastM;
  const page = pages?.[m.id] ?? (m.id === last.materialId ? last.page : undefined);
  const task = timer ? undefined : rows.find((r) => r.task.subjectId === s.id && r.planned > r.done)?.task;
  const go = () => {
    void openMaterial(m, page);
    useSide.setState({ chatSubject: s.id });
    if (task) startTimer(task.id, s.id, today);
  };
  const setMain = (id: string) => commit(t("{name} 주 자료를 바꿨어요", { name: s.shortName }), { subjects: subjects.map((x) => (x.id === s.id ? { ...x, mainMaterialId: id } : x)) }, true);
  return (
    <div className="mt-3 flex max-w-full flex-wrap items-center gap-2">
      <button onClick={go} className="animate-rise group flex min-w-0 max-w-full items-center gap-3 rounded-2xl py-2 pl-2 pr-4 text-left transition-[background,box-shadow] hover:shadow-soft"
        style={{ background: `color-mix(in srgb, ${s.color} 9%, var(--color-paper))` }}>
        <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl text-white shadow-[0_2px_6px_rgba(20,20,40,.15)] transition-transform group-hover:scale-105" style={{ background: s.color }}>
          <Icon name="book" className="h-4 w-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-[12px] font-medium" style={{ color: `color-mix(in srgb, ${s.color} 70%, var(--ink))` }}>{t("이어서 공부하기")} · {s.shortName}</span>
          <span className="block truncate text-[15.5px] font-semibold tracking-[-0.01em]">{m.title}{page ? ` · p.${page}` : ""}</span>
        </span>
        <span className="ml-2 shrink-0 text-[12.5px] text-neutral-500">{task ? t("열고 타이머 켜기") : t("이어서 보기")}</span>
      </button>
      {mine.length > 1 && (
        <select value={m.id} onChange={(e) => setMain(e.target.value)} aria-label={t("주 자료 바꾸기")}
          className="max-w-[200px] truncate rounded-lg bg-transparent px-1.5 py-1 text-[12.5px] text-neutral-500 hover:bg-neutral-100 hover:text-neutral-800">
          {mine.map((x) => <option key={x.id} value={x.id}>{x.title}</option>)}
        </select>
      )}
    </div>
  );
}
