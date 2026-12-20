"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Schedule } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import {
  agentApi, applyProposal, detectEvents, DEMO_MATERIALS, loadDemo, proposedDays, snapshot,
  type AgentConfig, type AgentEvent, type AgentRecord, type Proposal, type RunResult, type RunView,
} from "@/lib/agent";
import { ChangesSheet } from "./ChangesSheet";
import { Dot, Icon, Sheet, tint, ui } from "./ui";

const SENT = "iterleaf-agent-sent", AUTO = "iterleaf-agent-auto", MODEL = "iterleaf-agent-model";
const readSent = (): string[] => { try { return JSON.parse(localStorage.getItem(SENT) ?? "[]"); } catch { return []; } };
const STEP: Record<string, string> = { get_schedule: "일정 확인", get_materials: "공지·자료 읽기", get_wrong_answers: "오답 노트 읽기", get_study_log: "공부 기록 읽기", submit_priorities: "우선순위 판단", decide_no_action: "알릴지 판단", apply_plan: "제안 준비" };
const LEVEL: Record<string, [string, string]> = { high: ["높음", "#2f7d57"], medium: ["보통", "#4f6fae"], low: ["낮음", "#a8741a"], skip: ["제외", "#b3452f"] };
export const OUTCOME: Record<string, string> = { applied: "적용", silent: "침묵 (규칙)", silent_agent: "침묵 (Agent 판단)", held: "나중에", rejected: "수정 요청 후 종료", error: "오류", no_action: "변경 없음", failed_validation: "제출 실패" };

function Brief({ md }: { md: string }) {
  return (
    <div className="space-y-1 text-[13px] leading-relaxed text-neutral-700">
      {md.split("\n").filter((l) => l.trim()).map((l, i) => {
        const clean = l.replace(/\*\*(.+?)\*\*/g, "$1");
        if (/^#{1,4} /.test(clean)) return <p key={i} className="pt-2 font-semibold text-neutral-900">{clean.replace(/^#+ /, "")}</p>;
        if (/^\s*[-*] /.test(clean)) return <p key={i} className="pl-3 -indent-3">· {clean.replace(/^\s*[-*] /, "")}</p>;
        return <p key={i}>{clean}</p>;
      })}
    </div>
  );
}

function Evidence({ refs }: { refs: string[] }) {
  const [open, setOpen] = useState<{ ref: string; kind: string; title: string; text: string } | null>(null);
  const show = async (ref: string) => {
    if (open?.ref === ref) return setOpen(null);
    try { setOpen({ ref, ...(await agentApi<{ kind: string; title: string; text: string }>(`evidence?ref=${encodeURIComponent(ref)}`)) }); } catch { /* 근거 원문 없음 */ }
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5">
        {refs.map((r) => (
          <button key={r} onClick={() => show(r)} className={`rounded-lg px-2 py-0.5 text-[12px] transition-colors ${open?.ref === r ? "bg-accent-soft text-accent-strong" : "bg-paper text-neutral-600 shadow-soft hover:text-neutral-900"}`}>{r}</button>
        ))}
      </div>
      {open && (
        <div className="animate-fade mt-2 rounded-xl bg-paper px-3 py-2 text-[13px] shadow-soft">
          <p className="text-[12px] font-semibold text-neutral-500">{open.kind} · {open.title}</p>
          <p className="mt-0.5 whitespace-pre-wrap text-neutral-800">{open.text}</p>
        </div>
      )}
    </div>
  );
}

export function AgentCard({ schedule, today }: { schedule: Schedule; today: string }) {
  const tasks = useStore((s) => s.tasks), subjects = useStore((s) => s.subjects);
  const [cfg, setCfg] = useState<AgentConfig | null>(null);
  const [offline, setOffline] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [run, setRun] = useState<RunView | null>(null);
  const [last, setLast] = useState<{ result: RunResult; text: string; cuts?: Proposal["cuts"] } | null>(null);
  const [eventText, setEventText] = useState("");
  const [sent, setSent] = useState<string[]>([]);
  const [auto, setAuto] = useState(true);
  const [model, setModel] = useState("");
  const [more, setMore] = useState<"why" | "pri" | "brief" | null>(null);
  const [revise, setRevise] = useState<string | null>(null);
  const [preview, setPreview] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [err, setErr] = useState("");
  const [ready, setReady] = useState(false); // 저장된 설정(모델·자동 확인)을 읽기 전에는 아무것도 보내지 않는다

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
      setModel((m) => (m && c.models.some((x) => x.id === m) ? m : c.models[0]?.id ?? "mock"));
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
        if (v.status === "done" || v.status === "error") {
          setLast(v.result ? { result: v.result, text: eventText, cuts: v.result.cuts } : { result: { outcome: "error", error: v.error ?? "" } as RunResult, text: eventText });
          setRunId(null); setRun(null); setRevise(null); setMore(null);
          return;
        }
      } catch { /* 잠깐 끊겨도 다음 번에 다시 본다 */ }
      if (!stop) setTimeout(tick, 1000);
    };
    tick();
    return () => { stop = true; };
  }, [runId, eventText]);

  const pending = useMemo(() => detectEvents(schedule, today).filter((e) => !sent.includes(e.id)), [schedule, today, sent]);

  const sending = useRef(false); // 자동 확인이 같은 순간 두 번 보내지 않게
  const send = useCallback(async (ev: AgentEvent) => {
    if (sending.current) return;
    sending.current = true;
    const next = [...new Set([...readSent(), ev.id])];
    localStorage.setItem(SENT, JSON.stringify(next)); setSent(next);
    setErr(""); setLast(null); setEventText(ev.text);
    try {
      const r = await agentApi<{ run_id: string }>("events", { event: ev, snapshot: snapshot(schedule, today), model: model || "mock" });
      setRunId(r.run_id);
    } catch (e) { setErr((e as Error).message); } finally { sending.current = false; }
  }, [schedule, today, model]);

  // 묻지 않아도: 새로 생긴 일이 있으면 Agent가 먼저 확인한다 (한 번에 하나)
  useEffect(() => {
    if (ready && cfg && !offline && auto && !runId && !cfg.active_run && pending.length && model) send(pending[0]);
  }, [ready, cfg, offline, auto, runId, pending, model, send]);

  const decide = async (decision: "approve" | "later" | "revise", text?: string) => {
    if (!run?.proposal) return;
    try {
      if (decision === "approve") applyProposal(run.proposal, today);
      await agentApi(`runs/${run.id}/decision`, { decision, text });
      if (decision === "approve") setLast({ result: { outcome: "applied" } as RunResult, text: eventText, cuts: run.proposal.cuts });
      setRevise(null);
    } catch (e) { setErr((e as Error).message); }
  };

  const subjectOf = (id?: string) => subjects.find((s) => s.id === id);
  const p = run?.status === "awaiting" ? run.proposal : null;
  const sheetEl = sheet && <AgentSheet today={today} cfg={cfg} model={model} setModel={(m) => { setModel(m); localStorage.setItem(MODEL, m); }}
    auto={auto} setAuto={(a) => { setAuto(a); localStorage.setItem(AUTO, a ? "on" : "off"); }} busy={!!runId} onClose={() => setSheet(false)}
    resend={(ev) => send(ev)} schedule={schedule} reloadCfg={refresh} />;

  // 제안: 승인 전에는 일정이 바뀌지 않는다
  if (p) {
    const sub = subjectOf(p.subject_id);
    return (
      <section className="animate-rise rounded-2xl bg-paper px-5 py-4 shadow-panel">
        <div className="flex items-center gap-2 text-[12.5px] font-semibold text-accent">
          <Icon name="sparkles" className="h-4 w-4" />Agent가 먼저 확인했어요
          {sub && <span className="flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[12px]" style={tint(sub.color)}><Dot color={sub.color} className="h-1.5 w-1.5" />{sub.shortName}</span>}
          <span className="ml-auto text-[12px] font-normal text-neutral-400">{eventText}</span>
        </div>
        <p className="mt-2 text-[15px] leading-relaxed text-neutral-900">{p.summary}</p>
        {p.cuts.length > 0 && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12.5px] text-neutral-500">
            포기하는 시간
            {p.cuts.map((c) => <span key={c.task_id} className="rounded-full bg-[#fdf3dc] px-2.5 py-0.5 font-semibold text-[#7a5410]">{c.title} −{c.minutes}분</span>)}
          </div>
        )}
        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          <button className={ui.secondary} onClick={() => setPreview(true)}>변경 내용 확인</button>
          <button className={ui.primary} onClick={() => decide("approve")}>승인</button>
          <button className={ui.ghost} onClick={() => setRevise(revise == null ? "" : null)} disabled={run!.revisions >= run!.max_revisions}>수정 요청 {run!.revisions}/{run!.max_revisions}</button>
          <button className={ui.ghost} onClick={() => decide("later")}>나중에</button>
          <span className="ml-auto flex gap-1">
            {([["why", `근거 ${p.evidence.length}`], ["pri", "우선순위"], ["brief", "시험 전날 요약"]] as const).map(([k, label]) => (
              <button key={k} className={`rounded-lg px-2 py-1 text-[12.5px] ${more === k ? "bg-accent-soft text-accent-strong" : "text-neutral-500 hover:bg-neutral-100"}`} onClick={() => setMore(more === k ? null : k)}>{label}</button>
            ))}
          </span>
        </div>
        {revise != null && (
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (revise.trim()) decide("revise", revise.trim()); }}>
            <input autoFocus className={ui.input} value={revise} onChange={(e) => setRevise(e.target.value)} placeholder="예: 계산 연습은 줄이지 말고 다른 걸 줄여 줘" />
            <button className={ui.primary} disabled={!revise.trim()}>보내기</button>
          </form>
        )}
        {more && (
          <div className="animate-fade mt-3 rounded-xl bg-surface px-4 py-3">
            {more === "why" && <Evidence refs={p.evidence} />}
            {more === "pri" && (
              <ul className="space-y-1.5 text-[13px]">
                {p.priorities.map((x) => {
                  const [label, color] = LEVEL[x.level] ?? [x.level, "#666"];
                  return <li key={x.task_id} className="grid grid-cols-[minmax(0,180px)_48px_1fr] gap-3"><span className="truncate font-medium">{tasks.find((t) => t.id === x.task_id)?.title ?? x.task_id}</span><span className="font-semibold" style={{ color }}>{label}</span><span className="text-neutral-600">{x.reason}</span></li>;
                })}
              </ul>
            )}
            {more === "brief" && <Brief md={p.brief} />}
          </div>
        )}
        <p className="mt-2.5 text-[12px] text-neutral-400">승인하기 전에는 일정이 바뀌지 않아요. 승인한 뒤에도 되돌릴 수 있어요.</p>
        {err && <p className="mt-1 text-[12.5px] text-[#b3452f]">{err}</p>}
        {preview && <ChangesSheet c={{ label: "Agent 제안: 바뀌는 일정", before: schedule, after: { ...schedule, days: proposedDays(p, tasks) } as unknown as Schedule, tasksBefore: tasks, tasksAfter: tasks }} subjects={subjects} onClose={() => setPreview(false)} />}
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
        <p className="min-w-0 flex-1"><span className="font-semibold">Agent가 확인하고 있어요</span><span className="text-neutral-500"> · {eventText}</span></p>
        <span className="flex flex-wrap gap-1">{[...new Set(steps)].map((s, i, a) => <span key={s} className={`rounded-full px-2 py-0.5 text-[12px] ${i === a.length - 1 ? "bg-accent-soft text-accent-strong" : "bg-paper text-neutral-500"}`}>{s}</span>)}</span>
        {sheetEl}
      </section>
    );
  }

  // 방금 끝난 일 (침묵도 보여 준다: 무엇을 왜 알리지 않았는지)
  if (last) {
    const o = last.result.outcome;
    const msg = o === "applied" ? `Agent 제안을 적용했어요${last.cuts?.length ? ` · ${last.cuts.map((c) => `${c.title} −${c.minutes}분`).join(", ")}` : ""}`
      : o === "silent_agent" ? `확인했지만 알리지 않았어요: ${last.result.silence?.reason ?? ""}`
      : o === "silent" ? `조용히 넘겼어요: ${last.result.gate?.reason ?? ""}`
      : o === "held" ? "나중에 보기로 했어요. 일정은 그대로예요."
      : o === "rejected" ? "수정 요청 뒤 새 제안이 없어 일정은 그대로예요."
      : `Agent가 끝까지 처리하지 못했어요${last.result.error ? `: ${last.result.error}` : ""}`;
    return (
      <section className="animate-rise flex flex-wrap items-center gap-3 rounded-2xl bg-surface py-3 pl-4 pr-2.5 text-[13.5px]">
        <Icon name={o === "applied" ? "check" : o.startsWith("silent") ? "moon" : o === "error" ? "alert" : "sparkles"} className="h-4 w-4 shrink-0 text-accent" />
        <p className="min-w-[min(100%,280px)] flex-1">{last.text && <span className="text-neutral-500">{last.text} → </span>}{msg}</p>
        <button className={ui.ghost} onClick={() => setSheet(true)}>기록</button>
        <button className={ui.icon} onClick={() => setLast(null)} aria-label="닫기"><Icon name="x" className="h-4 w-4" /></button>
        {sheetEl}
      </section>
    );
  }

  // 평소: 지켜보고 있다는 것만 작게
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-2xl bg-surface py-2.5 pl-4 pr-2.5 text-[13px] text-neutral-500">
      <Icon name="sparkles" className="h-4 w-4 shrink-0 text-accent" />
      <p className="min-w-0 flex-1">
        {offline ? "Agent가 꺼져 있어요. agent 폴더에서 서버를 켜면 시험·자료 변화를 먼저 확인해 드려요."
          : pending.length && !auto ? `Agent가 확인할 일이 ${pending.length}개 있어요.` : "Agent가 시험·자료 변화를 지켜보고 있어요. 알릴 필요가 없으면 조용히 있어요."}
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
  const [detail, setDetail] = useState<Record<string, unknown> | null>(null);
  const [msg, setMsg] = useState("");
  const addMaterial = useStore((s) => s.addMaterial), materials = useStore((s) => s.materials);

  useEffect(() => { agentApi<typeof recs>("records").then(setRecs).catch(() => setRecs(null)); }, [busy]);
  const say = (m: string) => { setMsg(m); setTimeout(() => setMsg(""), 2500); };
  const save = async () => {
    try { await agentApi("profile", { goal, habits: habits.split("\n").map((x) => x.trim()).filter(Boolean) }); reloadCfg(); say("저장했어요. 다음 판단부터 반영돼요."); } catch (e) { say((e as Error).message); }
  };
  const demo = async () => {
    try { await agentApi("memory/reset", {}); } catch { /* Agent가 꺼져 있어도 데이터는 불러온다 */ }
    localStorage.removeItem(SENT);
    loadDemo(today);
    onClose(); location.reload();
  };
  const shortage = detectEvents(schedule, today).find((e) => e.kind === "exam_shortage");

  return (
    <Sheet wide title="Iterleaf Agent" onClose={onClose}>
      <div className="space-y-7">
        <section className="grid gap-4 md:grid-cols-2">
          <div>
            <label className={ui.label}>내 목표</label>
            <input className={ui.input} value={goal} onChange={(e) => setGoal(e.target.value)} placeholder="예: 선형대수 B+ 이상, 경제학원론 통과" />
            <label className={`${ui.label} mt-3`}>공부 습관 (한 줄에 하나)</label>
            <textarea className={`${ui.input} h-auto py-2`} rows={3} value={habits} onChange={(e) => setHabits(e.target.value)} placeholder={"예: 계산 문제에서 실수가 잦음\n시험 직전엔 새 내용보다 복습을 선호"} />
            <div className="mt-2 flex items-center gap-2"><button className={ui.primary} onClick={save}>저장</button><span className="text-[12.5px] text-neutral-500">{msg}</span></div>
            <p className="mt-2 text-[12px] text-neutral-400">같은 시험 공지와 공부 상태라도 목표와 습관에 따라 Agent의 우선순위가 달라져요. 하루 공부 시간은 설정의 공부 가능 시간을 따라요.</p>
          </div>
          <div>
            <label className={ui.label}>판단 모델</label>
            <select className={ui.input} value={model} onChange={(e) => setModel(e.target.value)}>
              {(cfg?.models ?? []).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
            <label className="mt-3 flex items-center gap-2 text-[13.5px]"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} className="accent-[#6253dc]" />새로 생긴 일을 자동으로 확인</label>
            <label className={`${ui.label} mt-4`}>시연</label>
            <div className="flex flex-wrap gap-2">
              <button className={ui.secondary} onClick={demo} disabled={busy}>데모 데이터 불러오기</button>
              {DEMO_MATERIALS.map((d) => (
                <button key={d.id} className={ui.secondary} disabled={busy || materials.some((m) => m.id === d.id)} onClick={() => { addMaterial({ ...d.m, addedAt: new Date().toISOString() }); onClose(); }}>{d.label}</button>
              ))}
              {shortage && <button className={ui.secondary} disabled={busy} onClick={() => { resend(shortage); onClose(); }}>같은 부족 알림 다시 보내기</button>}
              <button className={ui.secondary} disabled={busy} onClick={() => { resend({ id: `chatter-${Date.now()}`, kind: "chatter", text: "학생식당 이번 주 메뉴가 공지되었어요." }); onClose(); }}>관련 없는 알림 보내기</button>
            </div>
          </div>
        </section>

        <section>
          <div className="mb-2 flex items-center gap-2">
            <h3 className={ui.h2}>Agent 기록</h3>
            {recs && <span className="text-[12px] text-neutral-400">Groq 호출 최근 24시간 {recs.groq_calls_24h}/{recs.daily_cap}</span>}
          </div>
          {!recs?.records.length && <p className="text-[13px] text-neutral-400">아직 기록이 없어요.</p>}
          <ul className="divide-y divide-neutral-100">
            {recs?.records.map((r) => (
              <li key={r.file}>
                <button className="grid w-full grid-cols-[88px_minmax(0,1fr)_130px_90px] items-center gap-3 py-2 text-left text-[13px] hover:bg-neutral-50" onClick={async () => setDetail(await agentApi(`record?file=${encodeURIComponent(r.file)}`))}>
                  <span className="text-neutral-400 tabular-nums">{r.ts.slice(5, 16).replace("T", " ")}</span>
                  <span className="truncate">{r.text ?? r.event}</span>
                  <span className="font-medium">{OUTCOME[r.outcome] ?? r.outcome}</span>
                  <span className={`text-[12px] ${r.purpose === "dev" ? "text-neutral-400" : "text-accent"}`}>{r.purpose === "dev" ? "개발" : "제출"} · {r.tokens.toLocaleString()}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {detail && <RecordDetail r={detail} onClose={() => setDetail(null)} />}
    </Sheet>
  );
}

function RecordDetail({ r, onClose }: { r: Record<string, unknown>; onClose: () => void }) {
  const calls = ((r.tool_calls as { name: string }[]) ?? []).map((c) => STEP[c.name] ?? c.name).join(" → ") || "(Agent 호출 없음)";
  const u = r.usage as { llm_calls: number; input_tokens: number; output_tokens: number };
  const row = (k: string, v: string) => <div className="grid grid-cols-[120px_1fr] gap-3 py-1.5"><span className="text-neutral-500">{k}</span><span className="break-words">{v}</span></div>;
  return (
    <Sheet wide title="실행 기록" onClose={onClose}>
      <div className="divide-y divide-neutral-100 text-[13px]">
        {row("알림", String((r.event as { text?: string }).text ?? ""))}
        {row("결과", `${OUTCOME[String(r.outcome)] ?? r.outcome} · ${r.applied ? "적용됨" : "적용 안 됨"} · 마무리 응답 ${r.final_response_ok === false ? "실패" : "정상"}`)}
        {row("사전 판단", String((r.gate as { reason: string }).reason))}
        {row("도구 호출", calls)}
        {row("읽은 근거", ((r.reads as string[]) ?? []).join(", ") || "-")}
        {row("인용한 근거", ((r.evidence as string[]) ?? []).join(", ") || "-")}
        {row("모델", `${r.model || "-"} (${r.purpose === "dev" ? "개발용" : "제출용"})`)}
        {row("사용량", `LLM ${u.llm_calls}회 · 입력 ${u.input_tokens.toLocaleString()} · 출력 ${u.output_tokens.toLocaleString()} 토큰`)}
        {typeof r.error === "string" && row("오류", r.error)}
      </div>
      <details className="mt-4"><summary className="cursor-pointer text-[13px] font-semibold">전체 대화(trace)</summary>
        <pre className="mt-2 max-h-[360px] overflow-auto whitespace-pre-wrap rounded-xl bg-surface p-3 text-[11.5px]">{JSON.stringify(r.trace, null, 1)}</pre>
      </details>
      <div className="mt-4 text-right"><button className={ui.secondary} onClick={onClose}>닫기</button></div>
    </Sheet>
  );
}
