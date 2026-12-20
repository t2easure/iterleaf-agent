"use client";
import { useShallow } from "zustand/react/shallow";
import { useEffect, useState } from "react";
import { addDays, canStudy } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { openMaterial } from "@/lib/files";
import { fmtH } from "@/lib/format";
import { streakOf } from "@/lib/streak";
import { materialFor, resumePage } from "@/lib/session";
import type { Schedule } from "@/lib/scheduler";
import type { Subject } from "@/lib/types";
import { Dot, Icon, ui } from "./ui";
import { t, isEn } from "@/lib/i18n";

const LS_PLAN = "study-planner-day-plan", LS_PREV = "study-planner-prev-day-plan", LS_BRIEF = "study-planner-brief-seen";
const readJson = (k: string) => { try { return JSON.parse(localStorage.getItem(k) || "null"); } catch { return null; } };
/** 날이 바뀌었으면 저장해 둔 계획량을 '지난날'로 넘긴다 (여러 번 불려도 결과가 같다) */
function rollover(today: string) {
  const cur = readJson(LS_PLAN);
  if (cur && cur.date !== today) { localStorage.setItem(LS_PREV, JSON.stringify(cur)); localStorage.removeItem(LS_PLAN); }
}
const sumLogs = (logs: { date: string; hoursSpent: number }[], d: string) => logs.filter((l) => l.date === d).reduce((a, l) => a + l.hoursSpent, 0);
const halfH = (h: number) => fmtH(Math.round(h * 2) / 2);
const [HR, MIN] = isEn ? ["h", "m"] : ["시간", "분"];
const fmtMin = (h: number) => { const m = Math.round(h * 60); return m >= 60 ? `${Math.floor(m / 60)}${HR}${m % 60 ? ` ${m % 60}${MIN}` : ""}` : `${m}${MIN}`; };

/** 아침 브리핑: 하루 처음 열 때 어제 결과와 오늘 순서를 한 줄로 */
export function Briefing({ today, goal, firstTitles }: { today: string; goal: number; firstTitles: string[] }) {
  const logs = useStore((s) => s.logs);
  const [state, setState] = useState<{ show: boolean; yPlanned?: number }>({ show: false });
  useEffect(() => {
    rollover(today);
    const prev: { date: string; planned: number } | null = readJson(LS_PREV);
    setState({ show: localStorage.getItem(LS_BRIEF) !== today, yPlanned: prev?.date === addDays(today, -1) ? prev.planned : undefined });
  }, [today]);
  // 오늘 계획량은 계속 갱신해 두었다가 내일 브리핑에 쓴다
  useEffect(() => { rollover(today); if (goal > 0) localStorage.setItem(LS_PLAN, JSON.stringify({ date: today, planned: goal })); }, [today, goal]);
  if (!state.show) return null;
  const yDone = sumLogs(logs, addDays(today, -1));
  const missed = state.yPlanned !== undefined ? Math.max(0, state.yPlanned - yDone) : 0;
  const streak = streakOf(logs, today);
  return (
    <div className="animate-rise -mt-3 flex items-start gap-3.5 rounded-2xl bg-[linear-gradient(135deg,#f1effd,#fbf6ee)] py-3.5 pl-4 pr-2.5">
      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-paper text-accent shadow-soft"><Icon name="sparkles" className="h-4 w-4" /></span>
      <div className="min-w-0 flex-1 text-[13.5px] leading-relaxed text-neutral-700">
        <p className="font-semibold text-neutral-900">
          {state.yPlanned !== undefined ? t("어제 {a} 중 {b} 공부했어요.", { a: halfH(state.yPlanned), b: halfH(yDone) }) : yDone > 0 ? t("어제 {h} 공부했어요.", { h: halfH(yDone) }) : t("오늘도 시작해 볼까요.")}
          {streak > 1 && <span className="ml-1.5 text-accent">{t("{n}일째 이어서 공부 중", { n: streak })}</span>}
        </p>
        {missed >= 0.5 && <p>{t("밀린 {h}은 남은 날에 자동으로 다시 나눠 두었어요.", { h: halfH(missed) })}</p>}
        {goal > 0 ? <p>{t("오늘은 {list} 순서로 {h}이에요.", { list: firstTitles.slice(0, 2).join(" → ") + (firstTitles.length > 2 ? " …" : ""), h: halfH(goal) })}</p> : <p>{t("오늘은 계획된 공부가 없어요.")}</p>}
      </div>
      <button className={`${ui.ghost} h-7 shrink-0 text-[12.5px]`} onClick={() => { localStorage.setItem(LS_BRIEF, today); setState({ show: false }); }}>{t("확인")}</button>
    </div>
  );
}

/** 시험 전날·당일: 틀린 문제와 메모한 쪽을 모아 최종 정리 */
export function ExamEve({ subjects, today }: { subjects: Subject[]; today: string }) {
  const { wrong, memos } = useSide(useShallow((s) => ({ wrong: s.wrong, memos: s.memos })));
  const materials = useStore((s) => s.materials);
  const soon = subjects.filter((s) => !s.archivedAt && (s.examDate === today || s.examDate === addDays(today, 1)));
  // 시험 시각은 모르므로 직접 알려 준다: 누르면 이 과목의 남은 공부를 오늘 할 일에서 빼고 다른 과목으로 다시 짠다
  const finish = (s: Subject) => useStore.getState().commit(t("{name} 시험을 마쳤어요", { name: s.shortName }), { subjects: useStore.getState().subjects.map((x) => (x.id === s.id ? { ...x, examDone: today } : x)) });
  if (!soon.length) return null;
  return (
    <div className="space-y-2">
      {soon.map((s) => {
        const w = wrong.filter((x) => x.subjectId === s.id), m = memos.filter((x) => x.subjectId === s.id).sort((a, b) => a.page - b.page);
        const openChat = () => { useSide.setState({ chatSubject: s.id, chatOpen: true }); };
        return (
          <div key={s.id} className="animate-rise rounded-2xl p-4" style={{ background: `color-mix(in srgb, ${s.color} 11%, var(--color-paper))`, boxShadow: `inset 3px 0 0 ${s.color}` }}>
            <p className="flex items-center gap-2 text-[14.5px] font-bold"><Dot color={s.color} />{s.examDate === today ? t("오늘 {name} 시험 · 최종 정리", { name: s.shortName }) : t("내일 {name} 시험 · 최종 정리", { name: s.shortName })}</p>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <button className={ui.secondary} onClick={() => {
                openChat();
                if (w.length) useSide.getState().push(s.id, { role: "assistant", text: t("틀린 문제 다시 풀기 {n}개", { n: w.length }), quiz: w.map(({ q, choices, answer, why, page, source }) => ({ q, choices, answer, why, page, source })), at: new Date().toISOString() });
              }}>{w.length ? t("틀린 문제 {n}개 다시 풀기", { n: w.length }) : t("질문 창 열기")}</button>
              <button className={ui.ghost} onClick={() => useSide.setState({ chatSubject: s.id, chatOpen: true, pendingAsk: { subjectId: s.id, mode: "mock", text: "" } })}>{t("모의고사")}</button>
              <button className={ui.ghost} onClick={() => useSide.setState({ chatSubject: s.id, chatOpen: true, pendingAsk: { subjectId: s.id, mode: "sheet", text: "" } })}>{t("한 장 요약")}</button>
              {s.examDate === today && canStudy(s, today) && <button className={ui.ghost} onClick={() => finish(s)} title={t("남은 공부를 오늘 할 일에서 빼요")}>{t("시험 끝났어요")}</button>}
              {m.slice(0, 6).map((x) => {
                const mat = materials.find((y) => y.id === x.materialId);
                return mat && <button key={x.id} title={x.text} onClick={() => openMaterial(mat, x.page)} className="h-8 rounded-lg bg-paper px-2.5 text-[12.5px] font-medium shadow-soft hover:shadow-[inset_0_0_0_1.5px_#6253dc]">p.{x.page} {x.text.slice(0, 14)}{x.text.length > 14 ? "…" : ""}</button>;
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** 하루 마감 카드: 밤 9시 이후나 오늘 공부를 다 끝냈을 때 */
export function DayEnd({ today, allDone, schedule }: { today: string; allDone: boolean; schedule: Schedule }) {
  const { logs, tasks, subjects, timer, materials } = useStore();
  const [hour, setHour] = useState(() => +new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23" }));
  useEffect(() => { const t = setInterval(() => setHour(+new Date().toLocaleString("en-US", { hour: "numeric", hourCycle: "h23" })), 60_000); return () => clearInterval(t); }, []);
  const todays = logs.filter((l) => l.date === today);
  const total = todays.reduce((a, l) => a + l.hoursSpent, 0);
  if (!(allDone || hour >= 21 || hour < 5) || total * 60 < 1 || timer) return null; // 밤 9시 ~ 새벽 5시(아직 그날) // 1분도 안 되면 띄우지 않는다 // 공부 중엔 마감 카드를 띄우지 않는다
  const by = new Map<string, number>();
  for (const l of todays) { const sid = tasks.find((t) => t.id === l.taskId)?.subjectId; if (sid) by.set(sid, (by.get(sid) ?? 0) + l.hoursSpent); }
  const titles = [...new Set(todays.map((l) => tasks.find((t) => t.id === l.taskId)?.title).filter(Boolean))];
  const streak = streakOf(logs, today);
  const h = Math.floor(total), mi = Math.round((total - h) * 60);
  return (
    <section className="animate-rise rounded-2xl bg-surface p-5">
      <div className="flex flex-wrap items-end gap-x-5 gap-y-1">
        <div>
          <p className="text-[12.5px] font-semibold text-neutral-500">{t("오늘 마감")}</p>
          <p className="mt-0.5 text-[28px] font-bold tabular-nums tracking-[-0.03em]">{h > 0 && <>{h}<span className="text-[18px] font-semibold text-neutral-500">{HR} </span></>}{mi}<span className="text-[18px] font-semibold text-neutral-500">{MIN}</span></p>
        </div>
        {streak > 0 && <p className="mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-1 text-[12.5px] font-semibold text-accent-strong"><Icon name="sparkles" className="h-3.5 w-3.5" />{t("{n}일 연속 공부", { n: streak })}</p>}
      </div>
      <div className="mt-3 flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-neutral-200/70">
        {[...by].map(([sid, v]) => <span key={sid} className="animate-grow h-full origin-left" style={{ flex: v, background: subjects.find((s) => s.id === sid)?.color }} />)}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-neutral-600">
        {[...by].map(([sid, v]) => { const s = subjects.find((x) => x.id === sid); return <span key={sid} className="flex items-center gap-1.5"><Dot color={s?.color ?? "#999"} className="h-2 w-2" />{s?.shortName} {fmtMin(v)}</span>; })}
      </div>
      {titles.length > 0 && <p className="mt-2 text-[13px] text-neutral-500">{titles.slice(0, 4).join(" · ")}{titles.length > 4 ? ` ${t("외 {n}개", { n: titles.length - 4 })}` : ""}</p>}
      {(() => {
        // 내일 첫 공부를 미리: 바로 이어서 시작할 수 있게
        const slot = schedule.days.find((d) => d.date === addDays(today, 1))?.slots[0];
        const tk = slot && tasks.find((x) => x.id === slot.taskId);
        if (!tk) return null;
        const s = subjects.find((x) => x.id === tk.subjectId), m = materialFor(tk, materials), pg = resumePage(tk, logs);
        return (
          <div className="mt-4 flex items-center gap-3 border-t border-neutral-200/70 pt-3.5 text-[13.5px]">
            <span className="text-neutral-500">{t("내일 첫 공부")}</span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5 font-semibold"><Dot color={s?.color ?? "#999"} className="h-2 w-2" /><span className="truncate">{s?.shortName} {tk.title}</span>{pg && <span className="shrink-0 font-normal text-neutral-500">{t("p.{n}부터", { n: pg })}</span>}</span>
            {m?.type === "file" && <button className={`${ui.ghost} h-7 shrink-0 text-[12.5px]`} onClick={() => openMaterial(m, pg)}><Icon name="file" className="h-3.5 w-3.5" />{t("자료 미리 보기")}</button>}
          </div>
        );
      })()}
    </section>
  );
}
