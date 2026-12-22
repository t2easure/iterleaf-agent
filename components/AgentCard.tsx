"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Schedule } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { fmtH } from "@/lib/format";
import {
  agentApi, applyProposal, currentKey, DEMO_MATERIALS, DEMO_MODE, detectEvents, ensureTexts, hasRealData, humanize, learnerTraits, loadDemo, outcomeText, polishText, proposalKind, proposedDays, snapshot,
  type AgentConfig, type AgentEvent, type AgentRecord, type MemoryItem, type Proposal, type RunResult, type RunView,
} from "@/lib/agent";
import { ChangesSheet } from "./ChangesSheet";
import { Dot, Icon, Sheet, tint, ui } from "./ui";

const SENT = "iterleaf-agent-sent", AUTO = "iterleaf-agent-auto", MODEL = "iterleaf-agent-model", APPLIED = "iterleaf-agent-applied", DEV = "iterleaf-agent-dev";
const HOLD_MS = 6 * 3600_000; // '나중에'는 이만큼 뒤에 다시 확인한다
type Sent = Record<string, { at: number; held?: boolean }>;
type Applied = { event_id: string; at?: number; prevAt?: number; prevDue?: Record<string, string | undefined>; text: string; model?: string; subjectId?: string; kind: "plan" | "review" | "test" };
const readSent = (): Sent => { try { const v = JSON.parse(localStorage.getItem(SENT) ?? "{}"); return Array.isArray(v) ? Object.fromEntries(v.map((id: string) => [id, { at: 0 }])) : v; } catch { return {}; } };
const writeSent = (s: Sent) => localStorage.setItem(SENT, JSON.stringify(s));
const readApplied = (): Applied | null => { try { return JSON.parse(localStorage.getItem(APPLIED) ?? "null"); } catch { return null; } };
const STEP: Record<string, string> = { get_schedule: "학습 일정 확인", get_learner_profile: "학습 특성 확인", get_materials: "학습 자료 확인", read_material: "자료 본문 확인", get_wrong_answers: "오답 확인", get_study_log: "공부 기록 확인", submit_priorities: "학습 우선순위 정하기", propose_review: "복습할 문제 고르기", propose_test: "점검할 단원 고르기", decide_no_action: "제안 여부 판단", apply_plan: "반영 준비" };
const ACTION: Record<string, [string, string]> = { high: ["우선", "#2f7d57"], medium: ["유지", "#4f6fae"], low: ["유지", "#4f6fae"], skip: ["계획에서 제외", "#b3452f"] };
export const OUTCOME: Record<string, string> = {
  applied: "제안을 반영했어요", silent: "따로 안내할 내용이 없었어요", silent_agent: "확인 결과, 별도 제안은 하지 않았어요", held: "나중에 보기로 했어요", rejected: "수정안을 만들지 못했어요",
  error: "확인 중 문제가 발생했어요", no_action: "변경할 내용이 없었어요", failed_validation: "조건에 맞는 제안을 만들지 못했어요", reverted: "되돌렸어요", superseded: "이후 일정이 변경됐어요", apply_failed: "제안을 반영하지 못했어요",
};
const SCOPE: Record<string, string> = { exam: "이번 시험까지", subject: "이 과목에서 계속", always: "항상" };
/** 시트는 문서 맨 위에 띄운다(카드의 등장 애니메이션 안에 있으면 화면을 덮지 못하고 다른 내용 아래로 깔린다) */
const Float = ({ children }: { children: ReactNode }) => (typeof document === "undefined" ? null : createPortal(children, document.body));
const devOn = () => typeof window !== "undefined" && localStorage.getItem(DEV) === "1";

function Brief({ md }: { md: string }) {
  const tasks = useStore((s) => s.tasks);
  return (
    <div className="space-y-1 text-[13px] leading-relaxed text-neutral-700">
      {md.split("\n").filter((l) => l.trim()).map((l, i) => {
        // 사용자에게는 내부 표기(항목 id, 근거 ref, 등급 영어)를 보이지 않는다
        const clean = humanize(l.replace(/\*\*(.+?)\*\*/g, "$1"), tasks);
        if (/^#{1,4} /.test(clean)) return <p key={i} className="pt-2 font-semibold text-neutral-900">{clean.replace(/^#+ /, "")}</p>;
        if (/^\s*[-*] /.test(clean)) return <p key={i} className="pl-3 -indent-3">· {clean.replace(/^\s*[-*] /, "")}</p>;
        return <p key={i}>{clean}</p>;
      })}
    </div>
  );
}

/** 근거: 사람이 읽는 이름으로 보여 주고, 누르면 원문(자료 본문·오답·공부 기록)을 연다. 내부 ref는 개발자 모드에서만 */
function Evidence({ items }: { items: { ref: string; label: string }[] }) {
  const [open, setOpen] = useState<{ ref: string; kind: string; title: string; text: string } | null>(null);
  const show = async (ref: string) => {
    if (open?.ref === ref) return setOpen(null);
    try { setOpen({ ref, ...(await agentApi<{ kind: string; title: string; text: string }>(`evidence?ref=${encodeURIComponent(ref)}`)) }); } catch { /* 원문 없음 */ }
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {items.map((r) => (
          <button key={r.ref} onClick={() => show(r.ref)} title={devOn() ? r.ref : undefined} className={`max-w-full truncate rounded-lg px-2 py-0.5 text-[12px] transition-colors ${open?.ref === r.ref ? "bg-accent-soft text-accent-strong" : "bg-paper text-neutral-600 shadow-soft hover:text-neutral-900"}`}>{polishText(r.label)}</button>
        ))}
      </div>
      {open && (
        <div className="animate-fade mt-2 rounded-xl bg-paper px-3 py-2 text-[13px] shadow-soft">
          <p className="text-[12px] font-semibold text-neutral-500">{polishText(open.kind + " · ")}{polishText(open.title)}</p>
          <p className="mt-0.5 max-h-40 overflow-auto whitespace-pre-wrap text-neutral-800">{open.text}</p>
        </div>
      )}
    </div>
  );
}

export function AgentCard({ schedule, today }: { schedule: Schedule; today: string }) {
  const tasks = useStore((s) => s.tasks), subjects = useStore((s) => s.subjects), savedAt = useStore((s) => s.savedPlan?.at);
  const wrong = useSide((s) => s.wrong);
  const materials = useStore((s) => s.materials); // 새 자료는 일정을 바꾸지 않으므로 따로 지켜본다
  const [cfg, setCfg] = useState<AgentConfig | null>(null);
  const [offline, setOffline] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [last, setLast] = useState<{ result: RunResult; text: string; cuts?: Proposal["cuts"]; kind?: string } | null>(null);
  const [eventText, setEventText] = useState("");
  const [sent, setSent] = useState<Sent>({});
  const [auto, setAuto] = useState(true);
  const [model, setModel] = useState("");
  const [more, setMore] = useState<"reason" | "why" | "pri" | "brief" | null>(null);
  const [revise, setRevise] = useState<string | null>(null);
  const [remember, setRemember] = useState<"" | "exam" | "subject" | "always">("");
  const [protect, setProtect] = useState<string[]>([]); // 수정 요청에서 사용자가 직접 고른 '줄이지 않을 항목'
  const H = (x: string) => humanize(x, tasks);
  const [preview, setPreview] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [err, setErr] = useState("");
  const [ready, setReady] = useState(false); // 저장된 설정(모델·자동 확인)을 읽기 전에는 아무것도 보내지 않는다
  const [deciding, setDeciding] = useState(false);
  const [retry, setRetry] = useState<string[] | null>(null); // 오류로 끝난 사건: 사용자가 다시 확인할 수 있게
  const relOf = (runId: string): string[] => { try { return JSON.parse(localStorage.getItem(`iterleaf-agent-rel-${runId}`) ?? "[]"); } catch { return []; } };
  const holdIds = (ids: string[]) => { const s = readSent(); for (const id of ids) s[id] = { at: Date.now(), held: true }; writeSent(s); setSent(s); };

  useEffect(() => {
    setSent(readSent());
    setAuto(localStorage.getItem(AUTO) !== "off");
    setModel(localStorage.getItem(MODEL) ?? "");
    setReady(true);
  }, []);

  const refresh = useCallback(async () => {
    if (!ready) return;
    try {
      const c = await agentApi<AgentConfig>("config");
      setCfg(c); setOffline(false);
      if (c.active_run) setRunId((r) => r ?? c.active_run);
      setModel((m) => (m && c.models.some((x) => x.id === m && !x.label.includes("막힘")) ? m : c.models.find((x) => !x.label.includes("막힘"))?.id ?? "mock")); // 막힌 모델이 저장돼 있으면 바꾼다
    } catch { setOffline(true); }
  }, [ready]);
  useEffect(() => { refresh(); const t = setInterval(refresh, 8000); return () => clearInterval(t); }, [refresh]);

  // 실행 중이면 1초마다 상태를 본다
  useEffect(() => {
    if (!runId) return;
    let stop = false;
    const tick = async () => {
      try {
        const v = await agentApi<RunView>(`runs/${runId}`);
        if (stop) return;
        setRun(v);
        if (v.status === "done" && v.result?.outcome === "held") holdIds([v.event_id, ...relOf(v.id)]); // 함께 판단한 사건도 같이 '나중에'
        if (v.status === "error" || v.result?.outcome === "error") setRetry([v.event_id, ...relOf(v.id)]);
        if (v.status === "done" && confirmFor.current?.runId === v.id) {
          const c = confirmFor.current; confirmFor.current = null;
          agentApi(`runs/${v.id}/confirm`, { ok: c.ok, result: c.result }).catch(() => undefined);
        }
        if (v.status === "done" || v.status === "error") {
          // 승인한 결과는 decide()가 앱 반영 결과로 이미 보여 준다
          const quiet = v.result?.outcome === "silent" || v.result?.outcome === "silent_agent";
          // 침묵은 알림을 만들지 않는다(활동 기록에는 남고, 개발자·시연 모드에서만 결과를 보여 준다)
          setLast((l) => (l?.result.outcome === "applied" || l?.result.outcome === "apply_failed" ? l : quiet && !devOn() ? null : v.result ? { result: v.result, text: eventText, cuts: v.result.cuts } : { result: { outcome: "error", error: v.error ?? "" } as RunResult, text: eventText }));
          setRunId(null); setRun(null); setRevise(null); setMore(null);
          return;
        }
      } catch (e) {
        if ((e as { status?: number }).status === 404) { setRunId(null); setRun(null); setErr("Agent가 다시 시작되면서 진행 중이던 작업이 중단됐어요."); return; }
      }
      if (!stop) setTimeout(tick, 1000);
    };
    tick();
    return () => { stop = true; };
  }, [runId, eventText]);

  const pending = useMemo(() => detectEvents(schedule, today).filter((e) => !sent[e.id] || (sent[e.id].held && Date.now() - sent[e.id].at > HOLD_MS)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [schedule, today, sent, wrong, materials]);

  // 시연 모드 전용: 평가용 고정 상태를 뽑는다(npm run demo에서만, 실제 앱에서는 없음)
  useEffect(() => {
    if (!DEMO_MODE) return;
    const w = window as unknown as Record<string, unknown>;
    w.__iterleafSnapshot = () => snapshot(schedule, today);
    w.__iterleafTraits = () => learnerTraits(schedule, today);
    w.__iterleafLoadDemo = (variant: "base" | "relaxed" | "check") => { localStorage.setItem(AUTO, "off"); loadDemo(today, variant); };
  }, [schedule, today]);

  const confirmFor = useRef<{ runId: string; ok: boolean; result: Record<string, unknown> } | null>(null); // 앱 반영 결과를 실행이 끝난 뒤 기록에 붙인다
  const sending = useRef(false); // 자동 확인이 같은 순간 두 번 보내지 않게
  const send = useCallback(async (ev: AgentEvent) => {
    if (sending.current) return;
    sending.current = true;
    // 같은 과목에서 함께 생긴 일은 묶어서 한 번에 판단한다
    const related = ev.subjectId ? pending.filter((x) => x.id !== ev.id && x.subjectId === ev.subjectId) : [];
    const next = { ...readSent(), [ev.id]: { at: Date.now() }, ...Object.fromEntries(related.map((r) => [r.id, { at: Date.now() }])) };
    writeSent(next); setSent(next);
    setErr(""); setLast(null); setEventText(ev.text);
    try {
      await ensureTexts(ev.subjectId);
      const r = await agentApi<{ run_id: string }>("events", { event: { ...ev, related: related.map(({ related: _, ...x }) => x) }, snapshot: snapshot(schedule, today), model: model || "mock" });
      localStorage.setItem(`iterleaf-agent-key-${r.run_id}`, currentKey(today)); // 오래된 제안 확인용
      localStorage.setItem(`iterleaf-agent-rel-${r.run_id}`, JSON.stringify(related.map((x) => x.id)));
      setRunId(r.run_id);
    } catch (e) { setErr((e as Error).message); } finally { sending.current = false; }
  }, [schedule, today, model, pending]);

  // 묻지 않아도: 새로 생긴 일이 있으면 Agent가 먼저 확인한다 (앱을 열어 둔 동안. 앱 데이터를 다 불러온 뒤에)
  useEffect(() => {
    if (!(ready && cfg && !offline && auto && !runId && !cfg.active_run && pending.length && model)) return;
    const timer = setTimeout(() => send(pending[0]), 2500);
    return () => clearTimeout(timer);
  }, [ready, cfg, offline, auto, runId, pending, model, send]);

  const decide = async (decision: "approve" | "later" | "revise", text?: string) => {
    if (!run?.proposal || deciding) return; // 두 번 누르기 방지
    setDeciding(true); setErr("");
    const p = run.proposal;
    try {
      const sentKey = localStorage.getItem(`iterleaf-agent-key-${run.id}`);
      if (decision === "approve" && sentKey && sentKey !== currentKey(today)) {
        // 제안을 받은 뒤 공부 기록·일정이 바뀌었으면 옛 제안을 적용하지 않고 다시 확인한다
        await agentApi(`runs/${run.id}/decision`, { decision: "later" });
        await agentApi("forget", { event_id: run.event_id, text: eventText, model: run.model, subjectId: p.subject_id, reason: "stale" }).catch(() => undefined); // 서버의 '나중에' 표시를 풀어야 바로 다시 확인된다
        const s = readSent(); for (const id of [run.event_id, ...relOf(run.id)]) delete s[id]; writeSent(s); setSent(s);
        setErr("제안을 받은 뒤 공부 기록이나 일정이 달라져 변경안을 적용하지 않았어요. 현재 학습 상황을 다시 확인할게요.");
        return;
      }
      if (decision === "revise" && text && (remember || protect.length)) {
        // 고른 항목은 구조화된 요청으로 저장해 코드가 지킨다(범위를 안 고르면 이번 시험 동안)
        const sub = subjects.find((x) => x.id === p.subject_id);
        await agentApi("memory", { text, scope: remember || "exam", subjectId: p.subject_id, examDate: sub?.examDate, source: "수정 요청", protect });
      }
      await agentApi(`runs/${run.id}/decision`, { decision, text }); // 서버가 받아들인 뒤에만 앱에 반영한다
      if (decision === "approve") {
        try {
          const r = applyProposal(p, today, schedule);
          confirmFor.current = { runId: run.id, ok: true, result: { kind: p.kind, excluded_minutes: p.cuts.reduce((a, c) => a + c.minutes, 0), review_items: p.review.length, saved_plan_at: r.at ?? null } };
          localStorage.setItem(APPLIED, JSON.stringify({ event_id: run.event_id, ...r, text: eventText, model: run.model, subjectId: p.subject_id, kind: p.kind } satisfies Applied));
          setLast({ result: { outcome: "applied" } as RunResult, text: eventText, cuts: p.cuts, kind: p.kind });
        } catch (e) {
          // 서버는 승인을 기록했는데 앱 반영이 실패했다: 기록을 맞추고 다시 확인할 수 있게 둔다
          confirmFor.current = { runId: run.id, ok: false, result: { error: (e as Error).message } };
          await agentApi("forget", { event_id: run.event_id, text: eventText, model: run.model, subjectId: p.subject_id, reason: "apply_failed" }).catch(() => undefined);
          setLast({ result: { outcome: "apply_failed", error: (e as Error).message } as RunResult, text: eventText });
        }
      }
      setRevise(null); setRemember(""); setProtect([]);
    } catch (e) { setErr((e as Error).message); } finally { setDeciding(false); }
  };

  // 앱에서 되돌리거나 다른 일정으로 바뀌면 Agent에 알리고(기록을 맞추고), 같은 일은 6시간 뒤 다시 확인한다
  useEffect(() => {
    if (!ready) return;
    const a = readApplied();
    if (!a || a.kind !== "plan" || savedAt === a.at) return;
    localStorage.removeItem(APPLIED);
    const reason = savedAt === a.prevAt ? "reverted" : "superseded";
    const s = readSent(); s[a.event_id] = { at: Date.now(), held: true }; writeSent(s); setSent(s);
    setLast({ result: { outcome: reason } as RunResult, text: a.text, kind: a.kind });
    agentApi("forget", { event_id: a.event_id, text: a.text, model: a.model, subjectId: a.subjectId, reason }).catch(() => undefined);
  }, [savedAt, ready]);

  const undoReview = () => {
    const a = readApplied();
    if (!a || a.kind !== "review") return;
    useSide.setState((s) => ({ wrong: s.wrong.map((w) => (w.id in (a.prevDue ?? {}) ? { ...w, due: a.prevDue![w.id] } : w)) }));
    localStorage.removeItem(APPLIED);
    setLast({ result: { outcome: "reverted" } as RunResult, text: a.text, kind: a.kind });
    agentApi("forget", { event_id: a.event_id, text: a.text, model: a.model, subjectId: a.subjectId, reason: "reverted" }).catch(() => undefined);
  };

  const subjectOf = (id?: string) => subjects.find((s) => s.id === id);
  const raw = run?.status === "awaiting" ? run.proposal : null;
  // 같은 항목이 두 번 와도 한 번만 보여 준다(React 키 중복 방지)
  const p = raw && { ...raw, priorities: [...new Map((raw.priorities ?? []).map((x) => [x.task_id, x])).values()], cuts: [...new Map(raw.cuts.map((x) => [x.task_id, x])).values()] };
  const sheetEl = sheet && <Float><AgentSheet today={today} cfg={cfg} model={model} setModel={(m) => { setModel(m); localStorage.setItem(MODEL, m); }}
    auto={auto} setAuto={(a) => { setAuto(a); localStorage.setItem(AUTO, a ? "on" : "off"); }} busy={!!runId} onClose={() => setSheet(false)}
    resend={(ev) => send(ev)} schedule={schedule} reloadCfg={refresh} /></Float>;

  // 제안: 승인 전에는 일정이 바뀌지 않는다
  if (p) {
    const sub = subjectOf(p.subject_id);
    const cutH = p.cuts.reduce((a, c) => a + c.minutes, 0) / 60;
    const cutOf = (id: string) => p.cuts.find((c) => c.task_id === id);
    return (
      <section className="animate-rise rounded-2xl bg-paper px-5 py-4 shadow-panel">
        <div className="flex flex-wrap items-center gap-2 text-[12.5px] font-semibold text-accent">
          <Icon name="sparkles" className="h-4 w-4" />Agent 제안
          {sub && <span className="flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px]" style={tint(sub.color)}><Dot color={sub.color} className="h-1.5 w-1.5" />{sub.shortName}</span>}
          <span className="ml-auto text-[12px] font-normal text-neutral-500">{polishText(eventText)}</span>
        </div>
        {(() => { // 앱의 다른 화면처럼 핵심 한 줄 + 짧은 보조 줄. LLM 요약 문단은 '조정 이유'에 둔다
          const title = (id: string) => tasks.find((t) => t.id === id)?.title ?? id;
          const first = (p.priorities ?? []).filter((x) => x.level === "high" && !cutOf(x.task_id)).slice(0, 1).map((x) => title(x.task_id));
          const [head, subLine] = p.kind === "test" && p.test ? [`${p.test.units.map((u) => u.title).join(" · ")} 문제를 다시 풀어 볼까요?`, `${p.test.count}문항 · 약 ${p.test.minutes}분`]
            : p.kind === "review" ? [`틀린 문제 ${p.review.length}개를 복습해 보세요`, ""]
            : [first.length ? `${first.join(", ")}부터 공부해 보세요` : "남은 공부 순서를 바꿔 볼까요?",
               p.cuts.length ? `줄일 항목과 시간: ${p.cuts.map((c) => `${title(c.task_id)} ${fmtH(c.minutes / 60)}`).join(", ")}` : "공부 시간을 줄이지 않고 순서만 바꿔요"];
          return <><p className="mt-2 text-[17px] font-semibold text-neutral-900">{head}</p>{subLine && <p className="mt-0.5 text-[13.5px] text-neutral-600">{subLine}</p>}</>;
        })()}
        {!!p.protected?.length && <p className="mt-1.5 text-[12.5px] text-accent-strong">요청에 따라 줄이지 않을 항목: {p.protected.map((x) => x.title).join(", ")}</p>}
        {!!p.unplaced?.length && <p className="mt-1 text-[12.5px] text-[#b3452f]">아직 시간이 부족한 항목: {p.unplaced.map((x) => `${x.title} ${fmtH(x.minutes / 60)}`).join(", ")}</p>}
        {!!p.tradeoffs?.length && <p className="mt-1 text-[12.5px] text-[#b3452f]">중요하지만 시간이 부족해 줄일 항목: {p.tradeoffs.map((x) => `${x.title} ${fmtH(x.minutes / 60)}`).join(", ")}</p>}

        <div className="mt-3 text-[13px]">

          {p.kind === "test" && p.test ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-neutral-500">점검할 단원</span>
              {p.test.units.map((u) => <span key={u.task_id} className="rounded-lg bg-surface px-2.5 py-1">{u.title}</span>)}
              <span className="text-neutral-500">· {p.test.count}문항 · 약 {p.test.minutes}분</span>
            </div>
          ) : p.kind === "review" ? (
            <ul className="space-y-1">{p.review.map((r) => <li key={r.ref} className="flex gap-2"><Icon name="refresh" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" /><span>{r.question}</span></li>)}</ul>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {(p.priorities ?? []).map((x) => {
                const c = cutOf(x.task_id), t = tasks.find((y) => y.id === x.task_id);
                const whole = c && t && c.minutes >= Math.round(((t.estHours ?? 0) * (1 - t.doneFraction)) * 60) - 1;
                const [label, color] = c ? (whole || x.level === "skip" ? ACTION.skip : ["시간 줄이기", "#a8741a"]) : ACTION[x.level] ?? [x.level, "#666"];
                return <span key={x.task_id} className="rounded-lg bg-surface px-2.5 py-1" title={H(x.reason)}><b style={{ color }}>{label}</b> {t?.title ?? x.task_id}{c ? ` −${fmtH(c.minutes / 60)}` : ""}</span>;
              })}
            </div>
          )}
        </div>

        <p className="mt-3 rounded-xl bg-surface px-3.5 py-2 text-[12.5px] text-neutral-600">
          <b className="text-neutral-800">{p.kind === "test" ? "‘지금 풀기’를 누르면" : "승인하면"}</b>{" "}
          {p.kind === "test" ? "이전에 풀었던 문제로 학습 점검을 시작해요. 일정은 그대로예요."
            : p.kind === "review" ? "오늘의 복습 목록에 추가돼요. 일정은 그대로예요."
            : cutH > 0 ? `일정에 반영돼요. 공부 시간이 ${fmtH(cutH)} 줄지만 기존 학습 진도는 그대로예요.` : "공부 시간을 줄이지 않고 일정에 반영해요."}
        </p>

        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {p.kind === "plan" && <button className={ui.secondary} onClick={() => setPreview(true)}>변경 내용 확인</button>}
          <button className={ui.primary} onClick={() => decide("approve")} disabled={deciding}>{p.kind === "test" ? "지금 풀기" : "승인"}</button>
          <button className={ui.ghost} onClick={() => setRevise(revise == null ? "" : null)} disabled={run!.revisions >= run!.max_revisions || deciding}>수정 요청</button>
          <button className={ui.ghost} onClick={() => decide("later")} disabled={deciding}>나중에 보기</button>
          <span className="ml-auto flex gap-1">
            {([["reason", "제안 이유"], ["why", `근거 ${p.evidence_labels.length}개`], ...(p.kind !== "plan" ? [] : [["pri", "항목별 설명"]]), ["brief", "공부 방법"]] as [typeof more, string][]).map(([k, label]) => (
              <button key={k} className={`rounded-lg px-2 py-1 text-[12.5px] ${more === k ? "bg-accent-soft text-accent-strong" : "text-neutral-500 hover:bg-neutral-100"}`} onClick={() => setMore(more === k ? null : k)}>{label}</button>
            ))}
          </span>
        </div>
        {revise != null && (
          <form className="mt-3 space-y-2" onSubmit={(e) => { e.preventDefault(); if (revise.trim()) decide("revise", revise.trim()); }}>
            <div className="flex gap-2">
              <input autoFocus className={ui.input} value={revise} onChange={(e) => setRevise(e.target.value)} placeholder="예: 계산 실수가 많으니 계산 연습은 줄이지 말고 다른 공부 시간을 줄여 줘" />
              <button className={ui.primary} disabled={!revise.trim() || deciding}>보내기</button>
            </div>
            {p.kind === "plan" && (
              <div className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-neutral-500">줄이지 않을 항목
                {(p.priorities ?? []).map((x) => { const on = protect.includes(x.task_id); return (
                  <button type="button" key={x.task_id} onClick={() => setProtect(on ? protect.filter((y) => y !== x.task_id) : [...protect, x.task_id])}
                    className={`rounded-lg px-2 py-0.5 ${on ? "bg-accent-soft text-accent-strong" : "bg-surface text-neutral-600"}`}>{tasks.find((t) => t.id === x.task_id)?.title ?? x.task_id}</button>); })}
              </div>
            )}
            <label className="flex items-center gap-2 text-[12.5px] text-neutral-500">요청을 적용할 범위
              <select className="rounded-lg bg-surface px-2 py-1 text-[12.5px]" value={remember} onChange={(e) => setRemember(e.target.value as typeof remember)}>
                <option value="">이번 제안만</option><option value="exam">이번 시험까지</option><option value="subject">이 과목에서 계속</option><option value="always">항상</option>
              </select>
            </label>
          </form>
        )}
        {more && (
          <div className="animate-fade mt-3 rounded-xl bg-surface px-4 py-3">
            {more === "reason" && (
              <div className="space-y-2.5 text-[13px]">
                {p.summary && <div><p className="mb-0.5 text-[12px] font-semibold text-neutral-500">제안 내용</p><p className="leading-relaxed text-neutral-800">{H(p.summary)}</p></div>}
                {p.observations.length > 0 && <div><p className="mb-0.5 text-[12px] font-semibold text-neutral-500">이렇게 제안한 이유</p><ul className="space-y-0.5 text-neutral-800">{p.observations.map((o, i) => <li key={i}>· {H(o)}</li>)}</ul></div>}
                {p.personalization && <div><p className="mb-0.5 text-[12px] font-semibold text-accent-strong">나에게 맞춘 제안</p><p className="text-neutral-800">{H(p.personalization)}</p>
                  {!!p.personal_reads?.length && <p className="mt-1 text-[12px] text-neutral-500">참고한 정보: {p.personal_reads.slice(0, 3).map((x) => polishText(x.label.replace(/^(기록에서 파악한 특성|기억한 요청) · /, ""))).join(" · ")}{p.personal_reads.length > 3 ? ` 외 ${p.personal_reads.length - 3}개` : ""}</p>}</div>}
              </div>
            )}
            {more === "why" && <Evidence items={p.evidence_labels} />}
            {more === "pri" && (
              <ul className="space-y-1.5 text-[13px]">
                {(p.priorities ?? []).map((x) => <li key={x.task_id} className="grid grid-cols-[minmax(0,170px)_1fr] gap-3"><span className="truncate font-medium">{tasks.find((t) => t.id === x.task_id)?.title ?? x.task_id}</span><span className="text-neutral-600">{H(x.reason)}</span></li>)}
              </ul>
            )}
            {more === "brief" && <Brief md={p.brief} />}
          </div>
        )}
        {err && <p className="mt-2 text-[12.5px] text-[#b3452f]">{err}</p>}
        {preview && <Float><ChangesSheet c={{ label: "일정 변경안", before: schedule, after: { ...schedule, days: proposedDays(p, tasks) } as unknown as Schedule, tasksBefore: tasks,
          tasksAfter: tasks.map((t) => { const c = cutOf(t.id), ex = subjectOf(t.subjectId)?.examDate; return c && ex ? { ...t, excluded: { hours: (t.excluded?.examDate === ex ? t.excluded.hours : 0) + c.minutes / 60, examDate: ex, reason: p.priorities?.find((x) => x.task_id === t.id)?.reason } } : t; }) }}
          subjects={subjects} onClose={() => setPreview(false)} /></Float>}
        {sheetEl}
      </section>
    );
  }

  // 확인하는 중
  if (run) {
    const steps = run.steps.filter((s) => s.type === "tool").map((s) => STEP[s.name ?? ""] ?? s.name ?? "");
    return (
      <section className="animate-rise flex flex-wrap items-center gap-3 rounded-2xl bg-surface px-4 py-3 text-[13.5px]">
        <Icon name="sparkles" className="h-4 w-4 shrink-0 text-accent" />
        <p className="min-w-0 flex-1"><span className="font-semibold">학습 상황을 확인하고 있어요</span><span className="text-neutral-500"> · {polishText(eventText)}</span></p>
        <span className="flex flex-wrap gap-1">{[...new Set(steps)].map((s, i, a) => <span key={s} className={`rounded-full px-2 py-0.5 text-[12px] ${i === a.length - 1 ? "bg-accent-soft text-accent-strong" : "bg-paper text-neutral-500"}`}>{s}</span>)}</span>
        {sheetEl}
      </section>
    );
  }

  // 방금 끝난 일: 앱 상태와 같은 말로 보여 준다 (침묵은 작게)
  if (last) {
    const o = last.result.outcome;
    const quiet = o === "silent" || o === "silent_agent";
    const detail = o === "applied" ? (last.kind === "review" ? "오늘의 복습 목록에 추가했어요." : last.kind === "test" ? "질문 창에서 맞춤 학습 점검을 시작할 수 있어요." : last.cuts?.length ? `이번 시험을 위해 줄인 공부 시간: ${last.cuts.map((c) => `${c.title} ${fmtH(c.minutes / 60)}`).join(", ")}` : "")
      : o === "silent_agent" ? last.result.silence?.reason ?? "" : o === "silent" ? last.result.gate?.reason ?? ""
      : o === "reverted" ? "제안을 반영하기 전 상태로 돌아갔어요. 이 상황은 나중에 다시 확인할게요." : o === "superseded" ? "제안을 반영한 뒤 일정이 다시 변경됐어요."
      : o === "apply_failed" ? `일정은 그대로예요. ${last.result.error ?? ""}` : o === "held" ? "일정은 그대로예요. 6시간 뒤에 다시 확인할게요."
      : o === "rejected" ? "요청에 맞는 수정안을 만들지 못했어요. 일정은 그대로예요." : o === "error" ? (/429|rate.?limit|budget|guard|cap reached|한도|막혀/i.test(last.result.error ?? "") ? "AI 모델의 사용 한도에 도달했어요. 일정은 그대로예요. 다시 사용할 수 있을 때 ‘다시 확인’을 눌러 주세요." : "일정은 그대로예요. ‘다시 확인’을 누르면 학습 상황을 다시 확인할게요.") : last.result.error ?? "";
    return (
      <section className={`animate-rise flex flex-wrap items-center gap-3 rounded-2xl py-2.5 pl-4 pr-2.5 text-[13.5px] ${quiet ? "text-neutral-500" : "bg-surface"}`}>
        <Icon name={o === "applied" ? "check" : quiet ? "moon" : o === "error" || o === "apply_failed" ? "alert" : "sparkles"} className="h-4 w-4 shrink-0 text-accent" />
        <p className="min-w-[min(100%,280px)] flex-1"><b className="font-semibold text-neutral-800">{outcomeText(o, OUTCOME, last.kind)}</b>{last.text && <span className="text-neutral-500"> · {polishText(last.text)}</span>}{detail && <span className="block text-[12.5px] text-neutral-500">{detail}</span>}</p>
        {o === "applied" && last.kind === "review" && <button className={ui.ghost} onClick={undoReview}>되돌리기</button>}
        {(o === "error" || o === "apply_failed") && retry && <button className={ui.soft} onClick={() => { const s = readSent(); for (const id of retry) delete s[id]; writeSent(s); setSent(s); setRetry(null); setLast(null); }}>다시 확인</button>}
        <button className={ui.ghost} onClick={() => setSheet(true)}>활동 기록</button>
        <button className={ui.icon} onClick={() => setLast(null)} aria-label="닫기"><Icon name="x" className="h-4 w-4" /></button>
        {sheetEl}
      </section>
    );
  }

  // 평소: 지켜보고 있다는 것만 작게
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-2xl py-1.5 pl-4 pr-2.5 text-[13px] text-neutral-500">
      <Icon name="sparkles" className="h-4 w-4 shrink-0 text-accent" />
      <p className="min-w-0 flex-1">
        {offline ? "Agent에 연결할 수 없어요. 연결되면 시험 일정, 새 자료, 오답 등을 확인할 수 있어요."
          : pending.length && !auto ? `확인할 학습 상황이 ${pending.length}건 있어요.`
          : `도움이 필요한 학습 상황을 확인해 알려 드려요${cfg?.silent_today ? ` · 오늘 제안하지 않은 상황 ${cfg.silent_today}건` : ""}.`}
        {err && <span className="ml-2 text-[#b3452f]">{err}</span>}
      </p>
      {!offline && pending.length > 0 && !auto && <button className={ui.soft} onClick={() => send(pending[0])}>지금 확인</button>}
      <button className={ui.ghost} onClick={() => setSheet(true)}>Agent</button>
      {sheetEl}
    </section>
  );
}

function AgentSheet({ today, cfg, model, setModel, auto, setAuto, busy, onClose, resend, schedule, reloadCfg }: {
  today: string; cfg: AgentConfig | null; model: string; setModel: (m: string) => void; auto: boolean; setAuto: (a: boolean) => void; busy: boolean;
  onClose: () => void; resend: (ev: AgentEvent) => void; schedule: Schedule; reloadCfg: () => void;
}) {
  const [goal, setGoal] = useState(cfg?.profile.goal ?? "");
  const [habits, setHabits] = useState((cfg?.profile.habits ?? []).join("\n"));
  const [recs, setRecs] = useState<{ records: AgentRecord[]; groq_calls_24h: number; daily_cap: number } | null>(null);
  const [mem, setMem] = useState<MemoryItem[]>([]);
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [msg, setMsg] = useState("");
  const [dev, setDev] = useState(false);
  const addMaterial = useStore((s) => s.addMaterial), materials = useStore((s) => s.materials), subjects = useStore((s) => s.subjects), tasksAll = useStore((s) => s.tasks);
  const traits = useMemo(() => learnerTraits(schedule, today), [schedule, today]);

  useEffect(() => { setDev(devOn()); }, []);
  const loadMem = () => agentApi<{ memory: MemoryItem[] }>("memory").then((r) => setMem(r.memory)).catch(() => setMem([]));
  useEffect(() => { agentApi<typeof recs>("records").then(setRecs).catch(() => setRecs(null)); loadMem(); }, [busy]);
  const say = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 2500); };
  const save = async () => {
    try { await agentApi("profile", { goal, habits: habits.split("\n").map((x) => x.trim()).filter(Boolean) }); reloadCfg(); say("저장했어요. 앞으로 학습 상황을 판단할 때 참고할게요."); } catch (e) { say((e as Error).message); }
  };
  const canDemo = DEMO_MODE || !hasRealData();
  const demo = async (variant: "base" | "check" = "base") => {
    if (!canDemo) return;
    try {
      await agentApi("memory/reset", {});
      if (DEMO_MODE) await agentApi("profile", variant === "check" ? { goal: "컴퓨터 그래픽스 A", habits: ["시험 직전엔 문제를 다시 풀며 확인하는 편"] }
        : { goal: "선형대수 B+ 이상, 경제학원론은 통과", habits: ["계산 문제에서 실수가 잦음", "시험 직전엔 새 내용보다 복습을 선호"] });
    } catch { /* Agent가 꺼져 있어도 데이터는 불러온다 */ }
    localStorage.removeItem(SENT); localStorage.removeItem(APPLIED);
    loadDemo(today, variant);
    // 데모의 'Ch5 요약'은 PDF 자료다: 파일을 이 Mac의 자료 폴더에 넣어 두면 열 때 가져온다(실패해도 나머지 데모는 그대로)
    if (variant === "base") await fetch("/demo/ch5-summary.pdf").then((r) => (r.ok ? r.blob() : Promise.reject())).then((b) => fetch("/api/data?file=demo-m-la-ch5", { method: "POST", body: b })).catch(() => undefined);
    onClose(); location.reload();
  };
  const shortage = detectEvents(schedule, today).find((e) => e.kind === "exam_shortage");
  const name = (id?: string) => subjects.find((s) => s.id === id)?.name;
  const activity = (recs?.records ?? []).filter((r) => dev || r.purpose !== "v1");

  return (
    <Sheet wide title="Iterleaf Agent" onClose={onClose}>
      <div className="space-y-7">
        <section className="grid gap-6 md:grid-cols-2">
          <div>
            <h3 className={`${ui.h2} mb-2`}>직접 입력한 학습 정보</h3>
            <label className={ui.label}>학습 목표</label>
            <input className={ui.input} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="예: 선형대수 B+ 이상, 경제학원론 통과" />
            <label className={`${ui.label} mt-3`}>공부 습관 및 원하는 공부 방식 (한 줄에 하나씩)</label>
            <textarea className={`${ui.input} h-auto py-2`} rows={3} value={habits} onChange={(e) => setHabits(e.target.value)} placeholder={"예: 계산 문제에서 실수가 잦아요\n시험 직전에는 새 내용보다 복습 위주로 공부해요"} />
            <div className="mt-2 flex items-center gap-2"><button className={ui.primary} onClick={save}>저장</button><span className="text-[12.5px] text-neutral-500">{msg}</span></div>
            <label className="mt-4 flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-[#6253dc]" />앱을 사용하는 동안 학습 상황 자동 확인</label>
          </div>
          <div>
            <h3 className={`${ui.h2} mb-2`}>학습 기록으로 파악한 특성</h3>
            <ul className="space-y-1.5 text-[13px]">
              {traits.map((t) => (
                <li key={t.key} className={t.known ? "" : "text-neutral-400"}>
                  {t.basis === "inference" && <span className="mr-1.5 rounded bg-surface px-1.5 py-0.5 text-[11px] text-neutral-500">기록을 바탕으로 추정</span>}
                  <span>{polishText(t.text)}</span><span className="block text-[12px] text-neutral-400">{t.evidence}</span>
                </li>
              ))}
            </ul>
            <h3 className={`${ui.h2} mb-2 mt-5`}>저장된 요청</h3>
            {!mem.length && <p className="text-[13px] text-neutral-400">저장된 요청이 없어요. 수정 요청을 보낼 때 적용할 범위를 선택할 수 있어요.</p>}
            <ul className="space-y-1">
              {mem.map((m) => (
                <li key={m.id} className="flex items-center gap-2 text-[13px]">
                  <span className="min-w-0 flex-1">{m.text}<span className="ml-1.5 text-[12px] text-neutral-400">{SCOPE[m.scope]}{m.subjectId ? ` · ${name(m.subjectId) ?? ""}` : ""}{m.protect?.length ? ` · 줄이지 않을 항목: ${m.protect.map((id) => tasksAll.find((t) => t.id === id)?.title ?? id).join(", ")}` : ""}</span></span>
                  <button className={ui.icon} aria-label="삭제" onClick={async () => { await agentApi("memory/delete", { id: m.id }); loadMem(); }}><Icon name="trash" className="h-3.5 w-3.5" /></button>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {(() => {
          // 되돌렸거나 다른 일정으로 바뀐 제안의 공부 방법은 빼고 보여 준다
          const undone = (r: AgentRecord) => (recs?.records ?? []).some((x) => x.event === r.event && x.ts > r.ts && ["reverted", "superseded", "apply_failed", "stale"].includes(x.outcome));
          const briefs = (recs?.records ?? []).filter((r) => r.brief && (dev || r.purpose !== "v1") && !undone(r));
          const latest = [...new Map(briefs.map((r) => [r.subjectId ?? r.event, r])).values()].slice(0, 3);
          return latest.length ? (
            <section>
              <h3 className={`${ui.h2} mb-2`}>추천한 공부 방법</h3>
              <div className="space-y-2">
                {latest.map((r) => (
                  <details key={r.file} className="rounded-xl bg-surface px-4 py-2.5">
                    <summary className="cursor-pointer text-[13px] font-semibold">{name(r.subjectId) ?? "과목"} · {r.ts.slice(5, 10).replace("-", "/")} 승인</summary>
                    <div className="mt-2"><Brief md={r.brief!} /></div>
                  </details>
                ))}
              </div>
            </section>
          ) : null;
        })()}

        <section>
          <h3 className={`${ui.h2} mb-2`}>최근 Agent 활동 기록</h3>
          {!activity.length && <p className="text-[13px] text-neutral-400">아직 활동 기록이 없어요.</p>}
          <ul className="divide-y divide-neutral-100">
            {activity.slice(0, dev ? 50 : 12).map((r) => (
              <li key={r.file}>
                <button className="grid w-full grid-cols-[76px_minmax(0,1fr)_minmax(0,190px)] items-center gap-3 py-2 text-left text-[13px] hover:bg-neutral-50" onClick={async () => setDetail(await agentApi(`record?file=${encodeURIComponent(r.file)}`))}>
                  <span className="text-neutral-400 tabular-nums">{r.ts.slice(5, 16).replace("T", " ").replace("-", "/")}</span>
                  <span className="truncate">{polishText(r.text ?? r.event)}</span>
                  <span className={`truncate ${r.outcome.startsWith("silent") ? "text-neutral-400" : "font-medium"}`}>{outcomeText(r.outcome, OUTCOME, r.proposal)}{dev && <span className="ml-1 text-[11.5px] font-normal text-neutral-400">{{ dev: "개발", v1: "초기 버전" }[r.purpose] ?? "제출"} · {r.tokens.toLocaleString()}</span>}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>

        <section className="border-t border-neutral-100 pt-4">
          <label className="flex items-center gap-2 text-[13px] text-neutral-500"><input type="checkbox" checked={dev} onChange={(e) => { setDev(e.target.checked); localStorage.setItem(DEV, e.target.checked ? "1" : "0"); }} className="accent-[#6253dc]" />개발자·시연 모드</label>
          {dev && (
            <div className="mt-3 grid gap-4 md:grid-cols-2">
              <div>
                <label className={ui.label}>Agent 모델</label>
                <select className={ui.input} value={model} onChange={(e) => setModel(e.target.value)}>
                  {(cfg?.models ?? []).map((m) => <option key={m.id} value={m.id} disabled={m.label.includes("막힘")}>{m.label}</option>)}
                </select>
                {recs && <p className="mt-1.5 text-[12px] text-neutral-400">최근 24시간 Groq 호출: {recs.groq_calls_24h}/{recs.daily_cap}회. 대본 모델은 기능 확인용이며 실제 AI 판단은 하지 않아요.</p>}
              </div>
              <div>
                <label className={ui.label}>시연 {DEMO_MODE ? "(실제 학습 데이터와 분리)" : ""}</label>
                <div className="flex flex-wrap gap-2">
                  <button className={ui.secondary} onClick={() => demo()} disabled={busy || !canDemo} title={canDemo ? "" : "실제 학습 데이터가 있어 시연 데이터를 불러올 수 없어요"}>데모 데이터 불러오기</button>
                  <button className={ui.secondary} onClick={() => demo("check")} disabled={busy || !canDemo} title="학습 진도는 100%지만 단원별 정답률에 차이가 있는 사례">점검 시연 데이터 불러오기</button>
                  {DEMO_MATERIALS.map((d) => (
                    <button key={d.id} className={ui.secondary} disabled={busy || !canDemo || materials.some((m) => m.id === d.id)} onClick={() => { addMaterial({ ...d.m, addedAt: new Date().toISOString() }); onClose(); }}>{d.label}</button>
                  ))}
                  {shortage && <button className={ui.secondary} disabled={busy} onClick={() => { resend(shortage); onClose(); }}>같은 시간 부족 상황 다시 보내기</button>}
                  <button className={ui.secondary} disabled={busy} onClick={() => { resend({ id: `chatter-${Date.now()}`, kind: "chatter", text: "학생식당 이번 주 메뉴가 공지되었어요." }); onClose(); }}>관련 없는 알림 보내기</button>
                </div>
                {!canDemo && <p className="mt-1.5 text-[12px] text-neutral-400">실제 학습 데이터가 있어 시연 데이터를 불러올 수 없어요. 시연하려면 <code>npm run demo</code>로 별도 환경을 실행해 주세요.</p>}
              </div>
            </div>
          )}
        </section>
      </div>
      {detail && <RecordDetail r={detail} dev={dev} onClose={() => setDetail(null)} />}
    </Sheet>
  );
}

function RecordDetail({ r, dev, onClose }: { r: Record<string, unknown>; dev: boolean; onClose: () => void }) {
  const calls = ((r.tool_calls as { name: string }[]) ?? []).map((c) => STEP[c.name] ?? c.name);
  const u = r.usage as { llm_calls: number; input_tokens: number; output_tokens: number };
  const row = (k: string, v: string) => <div className="grid grid-cols-[110px_1fr] gap-3 py-1.5"><span className="text-neutral-500">{k}</span><span className="break-words">{v}</span></div>;
  const silence = ((r.tool_calls as { name: string; args: { reason?: string } }[]) ?? []).find((c) => c.name === "decide_no_action")?.args.reason;
  return (
    <Sheet wide title="Agent 활동 상세" onClose={onClose}>
      <div className="divide-y divide-neutral-100 text-[13px]">
        {row("상황", polishText(String((r.event as { text?: string }).text ?? "")))}
        {row("결과", outcomeText(String(r.outcome), OUTCOME, proposalKind(((r.tool_calls as { name: string }[]) ?? []).map((c) => c.name))))}
        {typeof r.summary === "string" && row("Agent의 제안", r.summary)}
        {silence && row("제안하지 않은 이유", silence)}
        {!r.gate || (r.gate as { act: boolean }).act ? null : row("판단", (r.gate as { reason: string }).reason)}
        {calls.length > 0 && row("수행한 작업", [...new Set(calls)].join(" → "))}
      </div>
      {dev && (
        <details className="mt-4" open>
          <summary className="cursor-pointer text-[13px] font-semibold">개발자용 상세 기록</summary>
          <div className="mt-2 divide-y divide-neutral-100 text-[12.5px]">
            {row("모델", `${r.model || "-"} (${{ dev: "개발용", v1: "초기 버전" }[String(r.purpose)] ?? "제출용"})`)}
            {row("앱 반영 / 최종 응답", `${r.applied ? "반영됨" : "반영 안 됨"} / ${r.final_response_ok === false ? "실패" : "정상"}`)}
            {row("조회한 정보", ((r.reads as string[]) ?? []).join(", ") || "-")}
            {row("제안에 사용한 근거", ((r.evidence as string[]) ?? []).join(", ") || "-")}
            {u && row("사용량", `LLM 호출 ${u.llm_calls}회 · 입력 ${u.input_tokens.toLocaleString()}토큰 · 출력 ${u.output_tokens.toLocaleString()}토큰`)}
            {typeof r.error === "string" && row("오류", r.error)}
          </div>
          <pre className="mt-2 max-h-[320px] overflow-auto whitespace-pre-wrap rounded-xl bg-surface p-3 text-[11.5px]">{JSON.stringify(r.trace, null, 1)}</pre>
        </details>
      )}
      <div className="mt-4 text-right"><button className={ui.secondary} onClick={onClose}>닫기</button></div>
    </Sheet>
  );
}
