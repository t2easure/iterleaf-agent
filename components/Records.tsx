"use client";
import { useEffect, useRef, useState } from "react";
import { StateCard } from "./States";
import { RetroList } from "./Review";
import { addDays, hoursFor, weekday, type Schedule } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { fmtH, fmtMD, semesterLabel, semesterOf, wdName } from "@/lib/format";
import type { ProgressLog, Task } from "@/lib/types";
import { Dot, Icon, tint, ui } from "./ui";
import { RecordSheet, TaskPicker } from "./sheets";
import { t, isEn, locale } from "@/lib/i18n";

const WEEK = isEn ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : ["일", "월", "화", "수", "목", "금", "토"];
const monthName = (y: number, m: number, month: "short" | "long") => new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(locale, { month, ...(month === "long" && { year: "numeric" }), timeZone: "UTC" });

export default function Records({ schedule, today }: { schedule: Schedule; today: string }) {
  const { logs: allLogs, tasks, subjects, availability } = useStore();
  const [sem, setSem] = useState(""); // 학기 필터 (빈 값이면 전체 합산)
  const sems = [...new Set(subjects.map((s) => semesterOf(s)))].sort().reverse();
  const [edit, setEdit] = useState<ProgressLog | null>(null);
  const [picking, setPicking] = useState(false);
  const [recordFor, setRecordFor] = useState<Task | null>(null);
  const task = (id: string) => tasks.find((t) => t.id === id);
  // 지운 공부 항목·과목의 기록도 남겨 둔 이름으로 보여 준다
  const subOf = (l: ProgressLog) => subjects.find((s) => s.id === task(l.taskId)?.subjectId) ?? subjects.find((s) => s.shortName === l.subjectName);
  const logs = sem ? allLogs.filter((l) => { const s = subOf(l); return !!s && semesterOf(s) === sem; }) : allLogs;
  const titleOf = (l: ProgressLog) => task(l.taskId)?.title ?? l.taskTitle ?? t("삭제된 공부 항목");
  const sum = (xs: ProgressLog[]) => xs.reduce((a, l) => a + l.hoursSpent, 0);
  const total = sum(logs);
  const todayH = sum(logs.filter((l) => l.date === today));
  // 최근 7일: 하루 막대를 과목 색으로 쌓는다
  const week = [...Array(7)].map((_, i) => addDays(today, i - 6)).map((d) => {
    const dl = logs.filter((l) => l.date === d);
    const by = new Map<string, { color: string; h: number }>();
    for (const l of dl) {
      const s = subOf(l), k = s?.id ?? "기타";
      const c = by.get(k) ?? { color: s?.color ?? "#a3a3a3", h: 0 };
      c.h += l.hoursSpent;
      by.set(k, c);
    }
    return { d, h: sum(dl), goal: hoursFor(availability, d), parts: [...by.values()].filter((x) => x.h > 0) };
  });
  const weekColors = [...new Set(week.flatMap((w) => w.parts.map((x) => x.color)))].slice(0, 5);
  const weekH = week.reduce((a, w) => a + w.h, 0);
  const maxW = Math.max(1, ...week.map((w) => Math.max(w.h, w.goal)));
  const bySubject = new Map<string, { name: string; color: string; h: number }>();
  for (const l of logs) {
    const s = subOf(l);
    const key = s?.id ?? l.subjectName ?? "기타";
    const cur = bySubject.get(key) ?? { name: s?.shortName ?? l.subjectName ?? t("기타"), color: s?.color ?? "#a3a3a3", h: 0 };
    cur.h += l.hoursSpent;
    bySubject.set(key, cur);
  }
  const subjectRows = [...bySubject.values()].sort((a, b) => b.h - a.h);
  const maxS = Math.max(1, ...subjectRows.map((x) => x.h));
  const rows = [...logs].sort((a, b) => b.date.localeCompare(a.date));

  const step = maxW > 8 ? 4 : 2; // 눈금 간격(시간)
  const top = Math.ceil(maxW / step) * step;
  const H = 168; // 막대 영역 높이(px)
  const byDate = [...new Set(rows.map((l) => l.date))];

  return (
    <div className="mx-auto max-w-[1160px] space-y-10">
      <header className="flex flex-wrap items-end gap-x-12 gap-y-4">
        <h1 className={`${ui.h1} mr-auto`}>{t("공부 기록")}</h1>
        {sems.length > 1 && (
          <select className={`${ui.input} h-9 w-auto self-center`} value={sem} onChange={(e) => setSem(e.target.value)} aria-label={t("학기")}>
            <option value="">{t("전체 학기")}</option>
            {sems.map((x) => <option key={x} value={x}>{semesterLabel(x)}</option>)}
          </select>
        )}
        <dl className="flex gap-10">
          {[[t("오늘"), fmtH(todayH), true], [t("최근 7일"), fmtH(weekH)], [t("누적"), fmtH(total)]].map(([k, v, acc]) => (
            <div key={k as string}>
              <dt className="text-[12.5px] font-medium text-neutral-500">{k}</dt>
              <dd className={`mt-0.5 text-[22px] font-bold tabular-nums tracking-[-0.02em] ${acc ? "text-accent" : ""}`}>{v}</dd>
            </div>
          ))}
        </dl>
        <button className={ui.primary} onClick={() => setPicking(true)}><Icon name="plus" className="h-4 w-4" />{t("공부 기록하기")}</button>
      </header>

      <div className="grid gap-x-12 gap-y-10 @4xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <section>
          <div className="mb-4 flex items-center">
            <h2 className={ui.h2}>{t("최근 7일")}</h2>
            <span className="ml-auto flex items-center gap-4 text-[12px] text-neutral-500">
              <span className="flex items-center gap-1.5">
                {weekColors.length ? <span className="flex gap-[2px]">{weekColors.map((c) => <span key={c} className="h-2.5 w-1.5 rounded-[2px]" style={{ background: c }} />)}</span> : <span className="h-2.5 w-2.5 rounded-[3px] bg-accent" />}
                {t("실제 공부 (과목 색)")}
              </span>
              <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-[3px] bg-neutral-200" />{t("공부 가능 시간")}</span>
            </span>
          </div>
          <div className="relative pl-9" role="img" aria-label={t("최근 7일 공부 시간: {list}", { list: week.map((w) => `${fmtMD(w.d)} ${fmtH(w.h)}`).join(", ") })}>
            {/* 눈금 */}
            <div className="absolute inset-x-0 top-0" style={{ height: H }}>
              {[...Array(top / step + 1)].map((_, k) => (
                <div key={k} className="absolute inset-x-0 flex items-center" style={{ bottom: (k * step / top) * H - 6 }}>
                  <span className="w-8 pr-2 text-right text-[11px] tabular-nums text-neutral-400">{k * step}h</span>
                  <span className={`h-px flex-1 ${k === 0 ? "bg-neutral-300" : "bg-neutral-200/70"}`} />
                </div>
              ))}
            </div>
            <div className="relative flex items-end gap-4 px-2" style={{ height: H }}>
              {week.map((w) => (
                <div key={w.d} className="group relative flex h-full flex-1 items-end justify-center">
                  <div className="relative w-full max-w-[44px] rounded-t-[8px] bg-neutral-200/70" style={{ height: (w.goal / top) * H }}>
                    <div className={`animate-grow absolute inset-x-0 bottom-0 flex origin-bottom flex-col-reverse gap-[1.5px] overflow-hidden rounded-t-[8px] transition-[height,opacity] duration-700 ease-out ${w.d === today ? "" : "opacity-75"}`} style={{ height: (Math.min(w.h, top) / top) * H }}>
                      {w.parts.map((x, k) => <span key={k} className="min-h-0" style={{ flex: x.h, background: x.color }} />)}
                    </div>
                  </div>
                  <span className={`pointer-events-none absolute -top-1 whitespace-nowrap rounded-md bg-neutral-900 px-1.5 py-0.5 text-[11.5px] font-semibold text-white opacity-0 transition-opacity group-hover:opacity-100`} style={{ bottom: Math.max((w.goal / top) * H, (w.h / top) * H) + 6, top: "auto" }}>
                    {fmtH(w.h)} / {fmtH(w.goal)}
                  </span>
                </div>
              ))}
            </div>
            <div className="mt-2.5 flex gap-4 px-2">
              {week.map((w) => (
                <div key={w.d} className="flex-1 text-center">
                  <p className={`text-[12px] ${w.d === today ? "font-bold text-accent" : "font-medium text-neutral-500"}`}>{w.d === today ? t("오늘") : wdName(w.d)}</p>
                  <p className={`text-[12.5px] font-semibold tabular-nums ${w.h ? "text-neutral-800" : "text-neutral-300"}`}>{w.h ? fmtH(w.h) : "–"}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section>
          <div className="mb-4 flex items-baseline">
            <h2 className={ui.h2}>{t("과목별 공부 시간")}</h2>
            <span className="ml-auto text-[12px] text-neutral-400">{t("기록한 실제 공부 시간")}</span>
          </div>
          {subjectRows.length ? (
            <>
              <div className="mb-5 flex h-3 gap-[3px] overflow-hidden rounded-full">
                {subjectRows.map((x) => <div key={x.name} className="transition-[width] duration-700" style={{ width: `${(x.h / total) * 100}%`, background: x.color }} />)}
              </div>
              <ul className="space-y-3.5">
                {subjectRows.map((x) => (
                  <li key={x.name} className="grid grid-cols-[72px_minmax(0,1fr)_96px_44px] items-center gap-3 text-[14px]">
                    <span className="flex items-center gap-2 font-semibold"><Dot color={x.color} className="h-2.5 w-2.5" />{x.name}</span>
                    <span className="h-2 overflow-hidden rounded-full bg-neutral-200/60"><span className="block h-full rounded-full transition-[width] duration-700" style={{ width: `${(x.h / maxS) * 100}%`, background: x.color }} /></span>
                    <span className="text-right font-semibold tabular-nums">{fmtH(x.h)}</span>
                    <span className="text-right text-[12.5px] tabular-nums text-neutral-400">{Math.round((x.h / total) * 100)}%</span>
                  </li>
                ))}
              </ul>
            </>
          ) : <StateCard icon="clock" title={t("아직 기록이 없어요")} desc={t("타이머로 공부하거나 '공부 기록하기'로 남기면 여기에 과목별로 쌓여요.")} />}
        </section>
      </div>

      <ActivityHeatmap today={today} logs={logs} />
      <MonthHeatmap today={today} logs={logs} />
      <RetroList sem={sem} />

      <section className="reveal">
        <h2 className={`${ui.h2} mb-3`}>{t("기록")}</h2>
        {rows.length ? (
          <div className="space-y-6">
            {byDate.map((d) => {
              const items = rows.filter((l) => l.date === d);
              return (
                <div key={d}>
                  <p className="mb-1 flex items-baseline gap-2 px-2 text-[13.5px] font-semibold">
                    {fmtMD(d)} {wdName(d)}{d === today && <span className="text-[12px] text-accent">{t("오늘")}</span>}
                    <span className="ml-auto text-[12.5px] font-medium tabular-nums text-neutral-500">{fmtH(sum(items))}</span>
                  </p>
                  <ul>
                    {items.map((l) => {
                      const sb = subOf(l), tk = task(l.taskId);
                      return (
                        <li key={l.id}>
                          <button className="group flex w-full items-center gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-surface disabled:cursor-default" onClick={() => tk && setEdit(l)} disabled={!tk}>
                            <span className="w-14 shrink-0">{sb && <span className="rounded-md px-1.5 py-[1px] text-[11.5px] font-semibold" style={tint(sb.color, 16)}>{sb.shortName}</span>}</span>
                            <span className={`min-w-0 flex-1 truncate text-[14.5px] font-medium ${tk ? "" : "text-neutral-400"}`}>{titleOf(l)}{!tk && t(" (삭제됨)")}</span>
                            <span className="w-28 text-right text-[13px] tabular-nums text-neutral-500">{l.fractionDelta > 0 ? "+" : ""}{Math.round(l.fractionDelta * 100)}%{l.pageReached != null ? ` · p.${l.pageReached}` : l.pagesDone != null ? ` · ${t("{n}쪽", { n: l.pagesDone })}` : ""}</span>
                            <span className="w-24 text-right text-[14px] font-semibold tabular-nums">{fmtH(l.hoursSpent)}</span>
                            <Icon name="pencil" className={`h-4 w-4 text-neutral-400 ${tk ? "opacity-0 group-hover:opacity-100" : "opacity-0"}`} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="rounded-2xl bg-surface px-6 py-12 text-center">
            <p className="text-[15px] font-semibold text-neutral-700">{t("아직 공부 기록이 없어요")}</p>
            <p className="mt-1 text-[13.5px] text-neutral-500">{t("오늘 화면에서 공부를 끝내거나 타이머를 쓰면 여기에 쌓여요.")}</p>
            <button className={`${ui.secondary} mt-4`} onClick={() => setPicking(true)}>{t("공부 기록하기")}</button>
          </div>
        )}
      </section>

      {picking && <TaskPicker title={t("공부 기록하기")} today={today} onPick={(t) => { setPicking(false); setRecordFor(t); }} onClose={() => setPicking(false)} />}
      {recordFor && <RecordSheet task={recordFor} factor={schedule.factors[recordFor.subjectId] ?? 1} today={today} onClose={() => setRecordFor(null)} />}
      {edit && task(edit.taskId) && (
        <RecordSheet task={task(edit.taskId)!} log={edit} factor={schedule.factors[task(edit.taskId)!.subjectId] ?? 1} today={today} onClose={() => setEdit(null)} />
      )}
    </div>
  );
}

/** 월간 달력: 날짜마다 실제 공부 시간, 많을수록 진하게 */
// 강조색을 바탕색에 섞어 단계를 만든다 (밤 모드에서도 같은 느낌)
const mix = (pct: number) => `color-mix(in srgb, var(--color-accent) ${pct}%, var(--color-paper))`;
const LEVELS = [{ h: 0, c: "transparent" }, { h: 0.01, c: mix(14) }, { h: 2, c: mix(30) }, { h: 4, c: mix(52) }, { h: 7, c: mix(76) }, { h: 10, c: mix(100) }];
const shade = (h: number) => [...LEVELS].reverse().find((l) => h >= l.h)!.c;
const clockHM = (h: number) => `${String(Math.floor(h)).padStart(2, "0")}:${String(Math.round((h % 1) * 60)).padStart(2, "0")}`;

// logs: 위에서 고른 학기로 거른 기록 (전체면 모든 기록)
function MonthHeatmap({ today, logs }: { today: string; logs: ProgressLog[] }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const byDay = new Map<string, number>();
  for (const l of logs) byDay.set(l.date, (byDay.get(l.date) ?? 0) + l.hoursSpent);
  const first = `${month}-01`;
  const days: string[] = [];
  for (let d = first; d.startsWith(month); d = addDays(d, 1)) days.push(d);
  const cells: (string | null)[] = [...Array(weekday(first)).fill(null), ...days];
  while (cells.length % 7) cells.push(null);
  const total = days.reduce((a, d) => a + (byDay.get(d) ?? 0), 0);
  const move = (n: number) => { const [y, m] = month.split("-").map(Number); const t = new Date(Date.UTC(y, m - 1 + n, 1)); setMonth(t.toISOString().slice(0, 7)); };
  return (
    <section className="reveal">
      <div className="mb-2 flex items-center gap-1">
        <button className={ui.icon} onClick={() => move(-1)} aria-label={t("이전 달")}><Icon name="chevronRight" className="h-4 w-4 rotate-180" /></button>
        <h2 className="text-[15px] font-bold">{isEn ? monthName(+month.slice(0, 4), +month.slice(5), "long") : `${+month.slice(0, 4)}년 ${+month.slice(5)}월`}</h2>
        <button className={ui.icon} onClick={() => move(1)} aria-label={t("다음 달")}><Icon name="chevronRight" className="h-4 w-4" /></button>
        <span className="ml-auto text-sm text-neutral-700">{t("이번 달 합계")} <b className="tabular-nums">{fmtH(total)}</b></span>
      </div>
      <div className="grid grid-cols-7 gap-1.5 pb-1.5 text-center text-[12px] font-semibold text-neutral-400">{WEEK.map((w) => <div key={w}>{w}</div>)}</div>
      <div className="grid grid-cols-7 gap-1.5">
        {cells.map((d, i) => {
          if (!d) return <div key={i} />;
          const h = byDay.get(d) ?? 0;
          const dark = h >= 7;
          return (
            <div key={d} title={`${fmtMD(d)} ${fmtH(h)}`} className={`flex h-[52px] flex-col items-center justify-center rounded-xl transition-transform hover:scale-[1.03] ${d === today ? "ring-2 ring-accent ring-offset-2 ring-offset-paper" : ""} ${h ? "" : "bg-surface"}`} style={h ? { background: shade(h) } : undefined}>
              <span className={`text-[13px] ${dark ? "text-white" : d > today ? "text-neutral-400" : "text-neutral-700"}`}>{+d.slice(8)}</span>
              {h > 0 && <span className={`text-[12px] font-semibold tabular-nums ${dark ? "text-white" : "text-neutral-800"}`}>{clockHM(h)}</span>}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex items-center gap-1.5 text-[12px] text-neutral-500">
        {LEVELS.slice(1).map((l) => <span key={l.h} className="flex items-center gap-1"><span className="h-3 w-4 rounded-sm" style={{ background: l.c }} />{l.h < 1 ? "0+" : `${l.h}+`}</span>)}
        <span className="ml-1">{t("시간")}</span>
      </div>
    </section>
  );
}

/** 학습 활동: 최근 26주를 한 칸에 하루씩 (GitHub 기여 그래프처럼). 연속 공부 일수도 함께 */
function ActivityHeatmap({ today, logs }: { today: string; logs: ProgressLog[] }) {
  const { tasks, subjects } = useStore();
  // 폭에 맞춰 주 수를 정하고(칸 최소 14px + 간격 3px, 요일 칸 22px, 최대 1년) 칸은 남는 폭까지 늘려 가로를 채운다
  const box = useRef<HTMLElement>(null);
  const [WEEKS, setWeeks] = useState(26);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setWeeks(Math.max(12, Math.min(52, Math.floor((el.clientWidth - 25) / 17))));
    const ro = new ResizeObserver(fit); ro.observe(el); fit();
    return () => ro.disconnect();
  }, []);
  const byDay = new Map<string, number>(), bySub = new Map<string, Map<string, number>>();
  for (const l of logs) {
    byDay.set(l.date, (byDay.get(l.date) ?? 0) + l.hoursSpent);
    const sid = tasks.find((t) => t.id === l.taskId)?.subjectId;
    if (sid) { const m = bySub.get(l.date) ?? new Map(); m.set(sid, (m.get(sid) ?? 0) + l.hoursSpent); bySub.set(l.date, m); }
  }
  const end = addDays(today, 6 - weekday(today)), start = addDays(end, -WEEKS * 7 + 1);
  const cols: string[][] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) { if (weekday(d) === 0) cols.push([]); cols.at(-1)!.push(d); }
  const studied = (d: string) => (byDay.get(d) ?? 0) > 0;
  let streak = 0;
  for (let d = studied(today) ? today : addDays(today, -1); studied(d); d = addDays(d, -1)) streak++;
  // 통계는 보이는 주 수(창 폭)와 상관없이 전체 기록 기준
  const days = [...byDay].filter(([d, h]) => d <= today && h > 0).map(([d]) => d).sort();
  let best = 0, run = 0;
  if (days.length) for (let d = days[0]; d <= today; d = addDays(d, 1)) { run = studied(d) ? run + 1 : 0; best = Math.max(best, run); }
  const tip = (d: string) => {
    const h = byDay.get(d) ?? 0;
    const parts = [...(bySub.get(d) ?? new Map())].map(([sid, x]) => `${subjects.find((s) => s.id === sid)?.shortName ?? "?"} ${fmtH(x)}`);
    return `${fmtMD(d)} · ${h ? fmtH(h) : t("공부 안 함")}${parts.length > 1 ? ` (${parts.join(", ")})` : ""}`;
  };
  return (
    <section ref={box} className="reveal">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-5 gap-y-1">
        <h2 className={ui.h2}>{t("학습 활동")}</h2>
        <span className="text-[13px] text-neutral-500">{t("최근 {n}주", { n: WEEKS })}</span>
        <span className="ml-auto flex gap-5 text-[13px] text-neutral-500">
          <span>{t("공부한 날")} <b className="tabular-nums text-neutral-900">{t("{n}일", { n: days.length })}</b></span>
          <span>{t("연속")} <b className="tabular-nums text-accent">{t("{n}일", { n: streak })}</b></span>
          <span>{t("최장")} <b className="tabular-nums text-neutral-900">{t("{n}일", { n: best })}</b></span>
        </span>
      </div>
      <div>
        {/* 줄=요일, 칸=주 */}
        <div>
        <div className="grid gap-[3px]" style={{ gridTemplateColumns: `22px repeat(${cols.length}, minmax(0, 1fr))` }}>
          <span />
          {cols.map((c, i) => <span key={i} className="overflow-visible whitespace-nowrap text-[11px] leading-4 text-neutral-400" aria-hidden="true">{c[0] && (i === 0 || c[0].slice(5, 7) !== cols[i - 1][0]?.slice(5, 7)) ? (isEn ? monthName(+c[0].slice(0, 4), +c[0].slice(5, 7), "short") : `${+c[0].slice(5, 7)}월`) : ""}</span>)}
          {[0, 1, 2, 3, 4, 5, 6].map((w) => [
            <span key={`w${w}`} className="self-center text-[10.5px] text-neutral-400" aria-hidden="true">{(isEn ? ["", "Mon", "", "Wed", "", "Fri", ""] : ["", "월", "", "수", "", "금", ""])[w]}</span>,
            ...cols.map((c, ci) => {
              const d = c[w];
              if (!d) return <span key={`${ci}-${w}`} />;
              const h = byDay.get(d) ?? 0, future = d > today;
              return <span key={d} title={future ? undefined : tip(d)} aria-label={future ? undefined : tip(d)} style={{ ["--i" as string]: ci, ...(h && !future ? { background: shade(h) } : {}) }}
                className={`heat-cell aspect-square w-full rounded-[4px] ${future ? "opacity-0" : h ? "" : "bg-neutral-200/60"} ${d === today ? "ring-[1.5px] ring-accent ring-offset-1 ring-offset-[var(--color-surface)]" : ""}`} />;
            }),
          ])}
        </div>
        <div className="mt-2.5 flex items-center justify-end gap-1 text-[11.5px] text-neutral-500">
          {t("적게")}<span className="h-[11px] w-[11px] rounded-[3px] bg-neutral-200/60" />{LEVELS.slice(1).map((l) => <span key={l.h} className="h-[11px] w-[11px] rounded-[3px]" style={{ background: l.c }} />)}{t("많이")}
        </div>
        </div>
      </div>
    </section>
  );
}
