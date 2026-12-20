"use client";
import { useMemo, useState } from "react";
import { StateCard } from "./States";
import { addDays, canStudy, frozenPins, pinWarnings, type Schedule } from "@/lib/scheduler";
import { uid, useStore } from "@/lib/store";
import { fmtClock, fmtDay, fmtH } from "@/lib/format";
import type { ProgressLog, Task } from "@/lib/types";
import { Dot, HMInput, HourChips, Icon, Sheet, ui } from "./ui";
import { t, isEn } from "@/lib/i18n";
import { parseProgress } from "@/lib/progressText";
import { canMakeNotes } from "@/lib/notes";

const HOURS = [0.5, 1, 1.5, 2, 3];

/** 공부 시간과 전체 진행률을 기록하거나(새 기록) 고친다(기존 기록). */
export function RecordSheet({ task, factor, today, log, onClose, initialHours, onDismiss, choices, onTaskChange }: {
  task: Task; factor: number; today: string; log?: ProgressLog; onClose: () => void;
  choices?: Task[]; onTaskChange?: (taskId: string) => void; // 어떤 공부를 했는지 고르게 할 때
  initialHours?: number; // 타이머로 잰 시간
  onDismiss?: () => void; // 저장하지 않고 닫을 때 (없으면 onClose)
}) {
  const { addLog, updateLog, removeLog, subjects, materials, commit } = useStore();
  const base = log ? task.doneFraction - log.fractionDelta : task.doneFraction; // 이 기록 전 진행률
  // 타이머로 잰 시간은 초 단위 그대로 둔다 (직접 바꿀 때만 입력값 사용)
  // 시간은 고르기 전까지 0 (진행률만 적고 저장해도 재지 않은 시간이 들어가지 않게)
  const [hours, setHours] = useState(initialHours ?? log?.hoursSpent ?? 0);
  // 직접 입력은 분 단위. 타이머로 잰 시간은 여기 미리 넣어 두고 틀렸으면 고친다
  // 직접 입력(시간·분). 타이머로 잰 시간은 여기 미리 넣어 두고 틀렸으면 고친다. 고치기 전까지는 초 단위 값을 그대로 쓴다
  const startCustom = initialHours ? initialHours : log && !HOURS.includes(log.hoursSpent) ? log.hoursSpent : null;
  const [custom, setCustom] = useState<number | null>(startCustom);
  const [hmKey, setHmKey] = useState(0); // 칩을 누르면 직접 입력 칸을 비운다
  const [touched, setTouched] = useState(!!log && !initialHours);
  const [progress, setProgress] = useState(Math.round((log && !initialHours ? task.doneFraction : base) * 100));
  const [pages, setPages] = useState(log?.pagesDone != null ? String(log.pagesDone) : "");
  // 어떤 자료로 공부했는지: 과목의 주 자료 > 이 항목에 정한 자료. 바꾸면 그 자료가 과목의 주 자료가 된다
  const sub = subjects.find((s) => s.id === task.subjectId);
  const mats = materials.filter((m) => m.subjectId === task.subjectId);
  const [matId, setMatId] = useState(mats.find((m) => m.id === sub?.mainMaterialId)?.id ?? task.pages?.materialId ?? "");
  const pickMat = (id: string) => {
    setMatId(id); setAiPct(null); setAiMsg("");
    if (sub && id) commit(t("{name} 주 자료를 바꿨어요", { name: sub.shortName }), { subjects: subjects.map((x) => (x.id === sub.id ? { ...x, mainMaterialId: id } : x)) }, true);
  };
  // 이 항목에 정한 자료로 공부했으면 그 쪽 범위로 진행률을 계산한다
  const rng = task.pages && task.pages.materialId === matId ? task.pages : undefined;
  // 어디까지 했는지 말로: "p.24까지", "절반쯤", "다 했어"는 앱이 바로, "5.2절까지"는 AI가 자료를 보고 계산
  const [said, setSaid] = useState(log?.pageReached != null ? `p.${log.pageReached}` : "");
  const [aiPct, setAiPct] = useState<number | null>(null);
  const [asking, setAsking] = useState(false);
  const [aiMsg, setAiMsg] = useState("");
  const parsed = parseProgress(said, { base, rng, amount: task.amount });
  const fromReached = aiPct ?? parsed?.pct ?? null;
  const mat = mats.find((m) => m.id === matId);
  const matTitle = mat?.title;
  async function askAI() {
    if (asking) return;
    setAsking(true); setAiMsg("");
    try {
      const short = sub?.shortName ?? "";
      const where = rng ? t("자료 '{m}' p.{a}–{b}", { m: matTitle ?? "", a: rng.start, b: rng.end }) : mat ? t("자료 '{m}'", { m: mat.title }) : "";
      const prompt = [`공부 항목: '${task.title}' ${where}`, `내가 "${said.trim()}"까지 했다고 했어.`, "자료를 보고 이 항목 전체 중 어디까지 했는지 계산해서 JSON 한 줄로만 답해: {\"percent\": 0~100 정수, \"page\": 그 위치의 쪽 번호 또는 null}"].join("\n");
      const materials = mat?.type === "file" ? [{ id: mat.id, name: `${short}__${mat.fileName || `${mat.title}.pdf`}` }] : [];
      const r = await fetch("/api/claude", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, materials }) });
      const j = await r.json();
      const m = String(j.text ?? "").match(/"percent"\s*:\s*(\d{1,3})/);
      if (!r.ok || !m) throw new Error(j.error || "");
      setAiPct(Math.min(100, +m[1]));
    } catch { setAiMsg(t("계산하지 못했어요. 쪽이나 %로 적어 주세요.")); }
    finally { setAsking(false); }
  }
  const [saving, setSaving] = useState(false);
  // 잰 시간을 그대로 두면 초 단위 값을 쓴다
  const h = custom != null ? Math.max(0, custom) : hours;
  const fromPages = task.amount && pages ? Math.min(100, Math.round((base + +pages / task.amount) * 100)) : null;
  // 진행률은 사람이 적은 것만 쓴다 (시간으로 짐작해 진도를 올리지 않는다)
  const value = fromReached ?? fromPages ?? (touched ? progress : Math.round(base * 100));

  function save() {
    if (saving) return;
    setSaving(true);
    const patch = { hoursSpent: h, fractionDelta: value / 100 - base, pagesDone: fromPages != null ? +pages : undefined, pageReached: aiPct == null ? parsed?.reached : undefined };
    if (log) updateLog(log.id, patch);
    else addLog({ id: uid(), date: today, taskId: task.id, ...patch });
    onClose();
  }

  return (
    <Sheet title={initialHours ? t("진행률 확인") : log ? t("기록 고치기") : t("공부 기록하기")} onClose={onDismiss ?? onClose}>
      {initialHours ? <p className="mb-3 rounded-md bg-accent-soft px-3 py-2 text-sm text-accent-strong">{t("잰 시간 {time}을 기록했어요. 타이머를 늦게 껐거나 깜빡했으면 아래 시간을 고치세요. 닫으면 잰 시간 그대로 남아요.", { time: fmtClock(initialHours * 3600) })}</p> : null}
      {choices && onTaskChange ? (
        <div className="mb-5">
          <label className={ui.label} htmlFor="which">{t("어떤 공부를 했나요?")} <span className="font-normal text-neutral-500">({sub?.shortName})</span></label>
          <select id="which" className={ui.input} value={task.id} onChange={(e) => onTaskChange(e.target.value)}>
            {choices.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </div>
      ) : <p className="mb-5 text-base"><span className="text-neutral-600">{sub?.shortName} ·</span> {task.title}</p>}
      <div className="space-y-5">
        {mats.length > 0 && (
          <div>
            <label className={ui.label} htmlFor="mat">{t("공부한 자료")}</label>
            <select id="mat" className={ui.input} value={matId} onChange={(e) => pickMat(e.target.value)}>
              {!matId && <option value="">{t("고르지 않음")}</option>}
              {mats.map((m) => <option key={m.id} value={m.id}>{m.title}{m.id === sub?.mainMaterialId ? ` · ${t("주 자료")}` : ""}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className={ui.label} htmlFor="said">{t("어디까지 했어요?")}{rng && <span className="font-normal text-neutral-500"> ({matTitle ?? t("자료")} p.{rng.start}–{rng.end})</span>}</label>
          <input id="said" autoFocus className={ui.input} value={said} onChange={(e) => { setSaid(e.target.value); setAiPct(null); setAiMsg(""); setTouched(false); }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && said.trim() && !parsed && canMakeNotes()) { e.preventDefault(); void askAI(); } }}
            placeholder={rng ? t("예: p.{n}까지 · 절반쯤 · 다 했어 · 5.2절까지", { n: Math.round((rng.start + rng.end) / 2) }) : t("예: 절반쯤 · 70% · 거의 다 · 다 했어")} />
          <p className="mt-1.5 min-h-5 text-[12.5px] text-neutral-500">
            {fromReached != null ? <span className="font-medium text-accent">{t("→ {n}%로 기록해요", { n: fromReached })}{aiPct != null && ` (${t("AI 계산")})`}</span>
              : said.trim() && canMakeNotes() ? <button type="button" className="font-medium text-accent hover:underline disabled:opacity-60" disabled={asking} onClick={askAI}>{asking ? t("자료를 보고 계산하는 중…") : t("AI로 계산하기 (Enter)")}</button>
              : said.trim() ? t("쪽, %, '절반', '다 했어'처럼 적어 주세요.") : t("쪽이나 단원, '절반', '다 했어'처럼 편하게 적어요.")}
            {aiMsg && <span className="ml-1 text-[#b3452f]">{aiMsg}</span>}
          </p>
        </div>
        <div>
          <span className={ui.label}>{t("공부한 시간")}</span>
          <HourChips value={custom != null ? -1 : hours} onChange={(x) => { setHours(hours === x ? 0 : x); setCustom(null); setHmKey((k) => k + 1); }} options={HOURS} />
          {!h && <p className="mt-1.5 text-[12px] text-neutral-500">{t("시간을 고르지 않으면 진행률만 저장해요.")}</p>}
          <div className="mt-2"><HMInput key={hmKey} value={custom} onChange={setCustom} label={t("공부한 시간 직접 입력")} /></div>
        </div>
        <div>
          <div className="mb-1.5 flex items-baseline justify-between">
            <span className="text-sm font-medium text-neutral-700">{t("진행률")}</span>
            <span className="text-base font-semibold tabular-nums">{value}%</span>
          </div>
          <div className="flex items-center gap-3">
            <input type="range" min={0} max={100} step={5} value={value} disabled={fromPages != null}
              onChange={(e) => { setTouched(true); setProgress(+e.target.value); setSaid(""); setAiPct(null); }} className="h-8 min-w-0 flex-1" aria-label={t("진행률")} />
            <button type="button" disabled={fromPages != null} aria-pressed={value === 100}
              className={value === 100 ? ui.primary : ui.secondary} onClick={() => { setTouched(true); setProgress(100); setSaid(""); setAiPct(null); }}>
              {t("다 끝냈어요")}
            </button>
          </div>
          <p className="text-[13px] text-neutral-600">
            {t("기록 전 {n}%", { n: Math.round(base * 100) })}
            {!touched && fromReached == null && fromPages == null && t(" · 어디까지 했는지 적지 않으면 진행률은 그대로예요.")}
          </p>
        </div>
        {!rng && task.amount ? (
          <div>
            <label className={ui.label} htmlFor="pages">{t("이번에 본 쪽수")} <span className="font-normal text-neutral-500">{t("(전체 {n}쪽, 선택)", { n: task.amount })}</span></label>
            <input id="pages" className={ui.input} inputMode="numeric" value={pages} onChange={(e) => setPages(e.target.value.replace(/\D/g, ""))} />
          </div>
        ) : null}
      </div>
      <div className="mt-7 flex gap-2">
        {log && (
          <button className={ui.danger} onClick={() => { if (confirm(t("이 기록을 지울까요? 진행률도 기록 전으로 돌아가요."))) { removeLog(log.id); onClose(); } }}>{isEn ? "Delete" : "삭제"}</button>
        )}
        <button className={`${ui.primary} flex-1`} onClick={save} disabled={saving || (!h && value / 100 === base)}>{log ? t("저장") : t("기록하기")}</button>
      </div>
    </Sheet>
  );
}

/** 이 날 공부하기: 공부 항목을 원하는 날짜·시간에 고정한다. */
export function PinSheet({ task, date, today, schedule, onClose }: { task: Task; date: string; today: string; schedule: Schedule; onClose: () => void }) {
  const { subjects, tasks, availability, logs, pins, pin } = useStore();
  const left = Math.max(0.5, Math.ceil((schedule.remaining[task.id] ?? task.estHours) * 2 - 0.1) / 2);
  const current = pins.find((p) => p.taskId === task.id && p.date === date)?.hours;
  const options = [0.5, 1, 1.5, 2, 2.5, 3, 4].filter((x) => x <= left);
  if (!options.includes(left) && left <= 8) options.push(left);
  const [hours, setHours] = useState(current ?? Math.min(left, 1.5));
  const p = { taskId: task.id, date, hours };
  const warnings = useMemo(
    () => pinWarnings({ subjects, tasks, availability, logs, pins, today }, p),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [hours, date, subjects, tasks, availability, logs, pins, today],
  );
  // 경고 문구는 화면 언어로 오므로 두 언어의 "못 넣음" 표현을 모두 본다
  const blocked = warnings.some((w) => w.includes("넣을 수 없어요") || w.includes("can't fit"));
  const sub = subjects.find((s) => s.id === task.subjectId);
  const isToday = date === today;
  return (
    <Sheet title={isToday ? t("오늘 공부하기") : t("{day}에 공부하기", { day: fmtDay(date) })} onClose={onClose}>
      <p className="mb-1 text-base"><span className="text-neutral-600">{sub?.shortName} ·</span> {task.title}</p>
      <p className="mb-5 text-sm text-neutral-600">{t("남은 공부 {h} · 이 시간만큼 고정하고 나머지 일정은 다시 짜요.", { h: fmtH(left) })}</p>
      <span className={ui.label}>{t("공부할 시간")}</span>
      <HourChips value={hours} onChange={setHours} options={options} />
      {warnings.length > 0 && (
        <ul className="mt-5 space-y-1.5 rounded-xl bg-amber-50 p-3.5 text-[15px] text-amber-900">
          {warnings.map((w) => <li key={w} className="flex gap-2"><Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />{w}</li>)}
        </ul>
      )}
      <button className={`${ui.primary} mt-7 w-full`} disabled={blocked} onClick={() => { pin(p, isToday ? t("오늘 공부에 넣었어요") : t("{day}에 넣었어요", { day: fmtDay(date) })); onClose(); }}>
        {warnings.length && !blocked ? (isToday ? t("그래도 오늘 공부하기") : t("그래도 이 날 공부하기")) : isToday ? t("오늘 공부하기") : t("이 날 공부하기")}
      </button>
    </Sheet>
  );
}

/** 배정된 공부를 다른 날로 옮긴다 (옮긴 날에 고정). */
export function MoveSheet({ task, from, hours, today, schedule, onClose }: { task: Task; from: string; hours: number; today: string; schedule?: Schedule; onClose: () => void }) {
  const { subjects, tasks, availability, logs, pins, movePin } = useStore();
  const sub = subjects.find((s) => s.id === task.subjectId)!;
  const dates: string[] = [];
  for (let d = today; d < sub.examDate || (d === today && canStudy(sub, today)); d = addDays(d, 1)) if (d !== from) dates.push(d);
  const [to, setTo] = useState(dates[0] ?? "");
  // 옮길 날에 같은 항목 계획이 이미 있으면 합친다
  const total = (to === today ? logs.filter((l) => l.date === today && l.taskId === task.id).reduce((a, l) => a + l.hoursSpent, 0) : 0) + hours + (schedule?.days.find((d) => d.date === to)?.slots.find((s) => s.taskId === task.id)?.hours ?? pins.find((p) => p.taskId === task.id && p.date === to)?.hours ?? 0);
  const warnings = useMemo(
    () => (to ? pinWarnings({ subjects, tasks, availability, logs, pins: pins.filter((p) => !(p.taskId === task.id && p.date === from)), today }, { taskId: task.id, date: to, hours: total }) : []),
    [to, subjects, tasks, availability, logs, pins, today, task.id, from, total],
  );
  return (
    <Sheet title={t("다른 날로 옮기기")} onClose={onClose}>
      <p className="mb-5 text-base"><span className="text-neutral-600">{sub.shortName} ·</span> {task.title} · {fmtH(hours)}</p>
      <label className={ui.label} htmlFor="move-to">{t("옮길 날짜")}</label>
      <select id="move-to" className={ui.input} value={to} onChange={(e) => setTo(e.target.value)}>
        {dates.map((d) => <option key={d} value={d}>{fmtDay(d)}</option>)}
      </select>
      {warnings.length > 0 && (
        <ul className="mt-4 space-y-1.5 rounded-xl bg-amber-50 p-3.5 text-[15px] text-amber-900">
          {warnings.map((w) => <li key={w} className="flex gap-2"><Icon name="alert" className="mt-0.5 h-4 w-4 shrink-0" />{w}</li>)}
        </ul>
      )}
      <p className="mt-3 text-sm text-neutral-600">{t("옮긴 날짜에 고정되고, 나머지 일정은 다시 짜요.")}</p>
      <button className={`${ui.primary} mt-6 w-full`} disabled={!to} onClick={() => { movePin(task.id, from, to, total, undefined, schedule && frozenPins(schedule, logs, today)); onClose(); }}>{t("옮기기")}</button>
    </Sheet>
  );
}

/** 공부 항목 고르기 (다른 공부 기록하기 · 이 날 공부 추가하기) */
export function TaskPicker({ title, today, onPick, onClose }: { title: string; today: string; onPick: (t: Task) => void; onClose: () => void }) {
  const { subjects, tasks } = useStore();
  const open = subjects.filter((s) => canStudy(s, today)).sort((a, b) => a.examDate.localeCompare(b.examDate));
  return (
    <Sheet title={title} onClose={onClose}>
      <div className="space-y-4">
        {open.map((s) => {
          const list = tasks.filter((t) => t.subjectId === s.id && t.doneFraction < 1).sort((a, b) => a.order - b.order);
          if (!list.length) return null;
          return (
            <div key={s.id}>
              <p className="mb-1 flex items-center gap-2 text-sm font-semibold text-neutral-700"><Dot color={s.color} className="h-2 w-2" />{s.shortName}</p>
              <ul>
                {list.map((tk) => (
                  <li key={tk.id}>
                    <button onClick={() => onPick(tk)} className="flex min-h-11 w-full items-center justify-between gap-3 rounded-xl px-2 py-2 text-left text-[15px] hover:bg-neutral-100">
                      <span>{tk.title}</span>
                      <span className="shrink-0 text-sm text-neutral-600">{t("진행률 {n}%", { n: Math.round(tk.doneFraction * 100) })}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </Sheet>
  );
}

/** 오늘 할 공부를 직접 고른다: 고른 항목을 오늘 일정에 고정하고, 나머지는 다시 짠다. */
export function TodayPicker({ today, schedule, onClose, onAddTasks }: { today: string; schedule: Schedule; onClose: () => void; onAddTasks?: () => void }) {
  const { subjects, tasks, pins, availability, commit } = useStore();
  const day = schedule.days.find((d) => d.date === today);
  const open = subjects.filter((s) => canStudy(s, today)).sort((a, b) => a.examDate.localeCompare(b.examDate));
  const left = (id: string) => Math.max(0.5, Math.ceil((schedule.remaining[id] ?? 0) * 2 - 0.1) / 2);
  // 처음엔 지금 오늘 배정된 항목이 골라져 있다
  const [sel, setSel] = useState<Record<string, number>>(() => Object.fromEntries((day?.slots ?? []).map((s) => [s.taskId, s.hours])));
  const chosen = Object.entries(sel);
  const total = chosen.reduce((a, [, h]) => a + h, 0);
  const subjOf = (id: string) => tasks.find((t) => t.id === id)?.subjectId;
  const subjCount = new Set(chosen.map(([id]) => subjOf(id))).size;
  const capacity = day?.capacity ?? 0;
  const over = total > capacity;
  const [raise, setRaise] = useState(true);
  const toggle = (id: string) => setSel((m) => { const n = { ...m }; if (id in n) delete n[id]; else n[id] = left(id); return n; });

  // 고를 공부 항목이 하나도 없으면 빈 목록 대신 안내만
  const any = open.some((s) => tasks.some((t) => t.subjectId === s.id && t.doneFraction < 1));
  if (!any) return (
    <Sheet title={t("오늘 할 공부 고르기")} onClose={onClose}>
      <StateCard icon="book" title={t("고를 공부 항목이 없어요")} desc={t("과목에 공부할 단원이나 항목을 먼저 넣으면, 여기서 오늘 할 공부를 고를 수 있어요.")}
        action={onAddTasks && <button className={ui.primary} onClick={onAddTasks}><Icon name="plus" className="h-4 w-4" />{t("공부 항목 넣으러 가기")}</button>} />
    </Sheet>
  );

  function apply() {
    const keep = pins.filter((p) => p.date !== today);
    const next = [...keep, ...chosen.map(([taskId, hours]) => ({ taskId, date: today, hours }))];
    const studied = (availability.overrides[today]?.hours ?? capacity) - capacity; // 이미 기록한 시간
    commit(t("오늘 할 공부를 정했어요"), {
      pins: next,
      ...(over && raise && { availability: { ...availability, overrides: { ...availability.overrides, [today]: { hours: total + Math.max(0, studied), note: availability.overrides[today]?.note ?? "" } } } }),
    });
    onClose();
  }

  return (
    <Sheet title={t("오늘 할 공부 고르기")} onClose={onClose}>
      <p className="mb-3 text-sm text-neutral-600">{t("고른 공부는 오늘 일정에 고정되고, 나머지 공부는 다른 날로 다시 짜요.")}</p>
      <div className="max-h-[50dvh] space-y-3 overflow-y-auto pr-1">
        {open.map((s) => {
          const list = tasks.filter((t) => t.subjectId === s.id && t.doneFraction < 1).sort((a, b) => a.order - b.order);
          if (!list.length) return null;
          return (
            <div key={s.id}>
              <p className="mb-0.5 flex items-center gap-2 text-[13px] font-semibold text-neutral-700"><Dot color={s.color} className="h-2 w-2" />{s.shortName}</p>
              {list.map((tk) => {
                const on = tk.id in sel;
                return (
                  <div key={tk.id} className="flex items-center gap-2 py-0.5">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-sm">
                      <input type="checkbox" className="h-4 w-4 accent-[#4f46e5]" checked={on} onChange={() => toggle(tk.id)} />
                      <span className="truncate">{tk.title}</span>
                    </label>
                    {on ? (
                      <input className={`${ui.input} w-20 text-right`} inputMode="decimal" aria-label={t("{title} 오늘 공부할 시간", { title: tk.title })} value={sel[tk.id]}
                        onChange={(e) => { const v = +e.target.value.replace(/[^\d.]/g, ""); setSel((m) => ({ ...m, [tk.id]: Math.min(left(tk.id), Math.max(0.5, Math.round(v * 2) / 2 || 0.5)) })); }} />
                    ) : <span className="w-20 text-right text-[13px] text-neutral-400">{t("{h} 남음", { h: fmtH(left(tk.id)) })}</span>}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      <div className="mt-4 space-y-2 border-t border-neutral-200 pt-3 text-sm">
        <p>{t("고른 공부")} <b className="tabular-nums">{fmtH(total)}</b> · {t("오늘 공부 가능 {h}", { h: fmtH(capacity) })}</p>
        {subjCount > 2 && <p className="text-red-700">{t("하루에 2과목까지만 넣을 수 있어요. 지금 {n}과목이에요.", { n: subjCount })}</p>}
        {over && (
          <label className="flex items-center gap-2 text-amber-900">
            <input type="checkbox" className="h-4 w-4 accent-[#4f46e5]" checked={raise} onChange={() => setRaise(!raise)} />
            {t("오늘 공부 가능 시간을 {h}으로 늘리기", { h: fmtH(total) })}
          </label>
        )}
        {over && !raise && <p className="text-amber-900">{t("공부 가능 시간을 넘는 만큼은 고정되지 않아요.")}</p>}
      </div>
      <button className={`${ui.primary} mt-4 w-full`} disabled={subjCount > 2} onClick={apply}>{t("오늘 할 공부로 정하기")}</button>
    </Sheet>
  );
}
