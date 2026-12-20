"use client";
import { useShallow } from "zustand/react/shallow";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAIName } from "@/lib/aiClient";
import { applyChanges, applyPlanChanges, applySubjectChanges, changeRisk, describeChange, parseChanges, progressLogs, scheduleDiff, splitReply } from "@/lib/llm";
import { buildSchedule, type Schedule } from "@/lib/scheduler";
import { uid, useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { answerPlan, askPlan, planPrompt, sayPlan } from "@/lib/plan";
import { fmtH, hash } from "@/lib/format";
import { Md, SelectAsk } from "./SidePanel";
import { Icon, Waiting, ui } from "./ui";
import { t } from "@/lib/i18n";

// 이 Mac에서 띄운 앱(localhost)일 때만 로컬 Claude Code를 부를 수 있다. 파일로 연 HTML에서는 복사·붙여넣기로 쓴다.
const canAskLocal = () => typeof location !== "undefined" && location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);
const EXAMPLES = [t("선대 Ch5 1시간 했고 절반쯤 끝냈어"), t("경제 계획에 시장 실패 연습 문제를 추가해 줘"), t("토요일에 경제 몰아서 하고 싶어")];

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // 파일로 연 HTML 등 클립보드 권한이 없을 때
    const ta = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  }
}

/** 계획 조정 채팅: 공부한 내용이나 바꾸고 싶은 걸 말하면 Claude가 묻거나 변경을 제안하고, 제안은 골라서 적용한다. */
export default function ClaudePanel({ schedule, today }: { schedule: Schedule; today: string }) {
  const aiName = useAIName((s) => s.name);
  const { subjects, tasks, availability, logs, pins, memo, set, commit, appliedAnswers } = useStore();
  const { planChat, planBusy } = useSide(useShallow((s) => ({ planChat: s.planChat, planBusy: s.planBusy })));
  const local = canAskLocal();
  const [paste, setPaste] = useState<string | null>(null); // 복사·붙여넣기로 쓸 때 Claude 답을 넣는 칸 (null이면 닫힘)
  const [note, setNote] = useState("");
  const [picked, setPicked] = useState<Record<string, boolean[]>>({});
  const [details, setDetails] = useState(false);
  const [quote, setQuote] = useState<string | null>(null); // 답변에서 드래그해 붙인 인용
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [planChat.length, planBusy, paste]);

  // 답마다: 사람이 읽을 글 + (있으면) 변경 제안
  const views = useMemo(() => planChat.map((m) => {
    if (m.role === "user" || m.error) return { prose: m.text, parsed: null };
    const sp = splitReply(m.text);
    let parsed: ReturnType<typeof parseChanges> | null = null;
    if (sp.json) { try { parsed = parseChanges(m.text, tasks, subjects); } catch { /* 형식이 깨진 JSON은 글로만 보여 준다 */ } }
    return { prose: sp.prose, parsed };
  }), [planChat, tasks, subjects]);
  const isApplied = (i: number) => planChat[i].applied != null || appliedAnswers.includes(hash(planChat[i].text.trim()));
  // 고를 수 있는 제안은 아직 적용하지 않은 가장 마지막 것 하나
  let activeIdx = -1;
  views.forEach((v, i) => { if (v.parsed?.changes.length && !isApplied(i)) activeIdx = i; });
  const active = activeIdx >= 0 ? views[activeIdx].parsed! : null;
  const activeMsg = activeIdx >= 0 ? planChat[activeIdx] : null;
  const risks = active?.changes.map((c) => changeRisk(c, tasks, logs, pins, today)) ?? [];
  // 위험한 변경(진행률 감소, 기록·고정이 있는 항목)은 기본으로 고르지 않는다
  const pick = activeMsg ? picked[activeMsg.at] ?? risks.map((r) => !r) : [];
  const pickKey = pick.join();
  const chosen = active?.changes.filter((_, i) => pick[i]) ?? [];

  // 미리보기는 실제 적용과 똑같이: 바뀐 공부 항목 + 새로 생길 공부 기록(시간 포함)으로 다시 계산
  const preview = useMemo(() => {
    if (!active) return null;
    const ids = chosen.map(() => uid());
    let k = 0;
    const next = applyChanges(tasks, chosen, () => ids[k++]);
    let j = 0;
    const logIds = chosen.map(() => uid());
    const newLogs = progressLogs(tasks, chosen, today, () => logIds[j++]);
    const plan = applyPlanChanges(pins, availability, next, chosen, [...logs, ...newLogs]);
    // 앱과 똑같이 지금 일정을 기준으로 다시 짠다 (미리보기 = 적용 결과)
    const nextSubjects = applySubjectChanges(subjects, chosen);
    const after = buildSchedule({ subjects: nextSubjects, tasks: next, availability: plan.availability, logs: [...logs, ...newLogs], pins: plan.pins, today, baseline: schedule });
    const newConflicts = after.conflicts.filter((c) => !schedule.conflicts.includes(c));
    // 고정한 시간이 그대로 지켜지는지
    const pinLoss = pins.filter((p) => p.date >= today).filter((p) => {
      const slot = after.days.find((d) => d.date === p.date)?.slots.find((x) => x.taskId === p.taskId);
      const was = schedule.days.find((d) => d.date === p.date)?.slots.find((x) => x.taskId === p.taskId)?.pinnedHours ?? 0;
      return (slot?.pinnedHours ?? 0) < was;
    });
    return { next, nextSubjects, newLogs, keptPins: plan.pins, nextAvailability: plan.availability, pinLoss, newConflicts, diff: scheduleDiff(schedule, after, tasks, next, subjects) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, pickKey, tasks, logs, availability, pins, subjects, today, schedule]);

  function apply() {
    if (!preview || !activeMsg) return;
    // 기록은 지우지 않고 추가만 한다
    commit(t("제안을 적용했어요"), { subjects: preview.nextSubjects, tasks: preview.next, logs: [...logs, ...preview.newLogs], pins: preview.keptPins, availability: preview.nextAvailability });
    set({ appliedAnswers: [...appliedAnswers.slice(-49), hash(activeMsg.text.trim())] });
    useSide.setState((s) => ({ planChat: s.planChat.map((m) => (m.at === activeMsg.at ? { ...m, applied: chosen.length } : m)) }));
    setDetails(false);
  }

  /** 복사해서 Claude 채팅에 직접 붙여 넣는 길 (파일로 연 앱, 또는 바로 묻기가 실패했을 때) */
  async function copyOut() {
    await copyText(planPrompt({ today, schedule }));
    setNote(t("보낼 내용을 복사했어요. Claude 채팅에 붙여 넣고, Claude의 답을 아래 칸에 붙여 넣어 주세요."));
    setPaste("");
  }
  async function send(text = memo) {
    // 인용이 붙어 있으면: 「인용」 + 내 말 (비어 있으면 무슨 뜻인지 묻는다)
    const msg = quote ? `「${quote}」\n\n${text.trim() || t("이 부분이 무슨 뜻인지 설명해 줘.")}` : text.trim();
    if (!msg || planBusy) return;
    set({ memo: "" });
    setQuote(null);
    setNote("");
    if (local) return askPlan(msg, { today, schedule });
    sayPlan(msg);
    await copyOut();
  }

  const d = preview?.diff;
  const lastError = planChat.at(-1)?.error;

  return (
    <section className="flex h-full flex-col" aria-label={t("계획 조정 대화")}>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2 pr-1">
      <SelectAsk className="space-y-3" onAsk={(x) => { setQuote(x.slice(0, 1500)); input.current?.focus(); }}>
        {!planChat.length && (
          <div className="rounded-2xl bg-surface p-5 text-[14px] leading-relaxed text-neutral-600">
            <p className="font-semibold text-neutral-900">{t("공부한 내용이나 바꾸고 싶은 걸 편하게 말해 보세요")}</p>
            <p className="mt-1">{t("{ai}가 지금 계획과 올린 자료를 보고, 헷갈리면 되묻고, 정해지면 바꿀 내용을 제안해요. 제안은 골라서 적용할 수 있어요.", { ai: aiName })}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {EXAMPLES.map((x) => <button key={x} onClick={() => set({ memo: x })} className="rounded-full bg-paper px-3 py-1.5 text-[13px] text-neutral-700 shadow-soft transition-colors hover:text-neutral-900">{x}</button>)}
            </div>
          </div>
        )}
        {planChat.map((m, i) => {
          const v = views[i];
          if (m.role === "user")
            return <div key={m.at + i} className="animate-rise flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-[14px] leading-relaxed text-neutral-900">{m.text}</p></div>;
          return (
            <div key={m.at + i} className="animate-rise space-y-2.5 text-[14.5px] leading-[1.7] text-neutral-800">
              {m.error ? <p role="alert" className="rounded-lg bg-[#fbebe7] px-3 py-2 text-[13px] text-[#b3452f]">{m.text}</p> : v.prose ? <Md text={v.prose} /> : null}
              {v.parsed && v.parsed.questions.length > 0 && <ul className="list-disc space-y-0.5 pl-5">{v.parsed.questions.map((q) => <li key={q}>{q}</li>)}</ul>}
              {v.parsed && !v.parsed.changes.length && !v.prose && <p>{t("바꿀 내용이 없대요.")}</p>}
              {v.parsed && v.parsed.changes.length > 0 && i !== activeIdx && (
                isApplied(i)
                  ? <p className="flex items-center gap-1.5 text-[13px] font-medium text-[#24603f]"><Icon name="check" className="h-4 w-4" />{m.applied != null ? t("{n}개 적용했어요", { n: m.applied }) : t("적용한 제안이에요")}</p>
                  : <p className="text-[13px] text-neutral-400">{t("이전 제안 {n}개 · 아래 새 제안으로 바뀌었어요", { n: v.parsed.changes.length })}</p>
              )}
              {i === activeIdx && active && (
                <div className="rounded-2xl bg-surface p-3.5" role="group" aria-label={t("변경 제안")}>
                  <p className="mb-1.5 text-[13px] font-semibold text-neutral-500">{t("바꿀 내용 {n}개", { n: active.changes.length })}{active.errors.length ? ` · ${t("이해하지 못한 {n}개는 뺐어요", { n: active.errors.length })}` : ""}</p>
                  <ul>
                    {active.changes.map((c, ci) => {
                      return (
                        <li key={ci}>
                          <label className="flex cursor-pointer gap-2.5 rounded-xl px-1.5 py-1.5 transition-colors hover:bg-paper">
                            <input type="checkbox" className="mt-1 h-4 w-4 shrink-0 accent-[var(--color-accent)]" checked={!!pick[ci]} onChange={() => setPicked({ ...picked, [activeMsg!.at]: pick.map((x, j) => (j === ci ? !x : x)) })} />
                            <span className="min-w-0 text-[14px] leading-snug">
                              {describeChange(c, tasks, subjects)}
                              {c.reason && c.reason.length > 6 && <span className="mt-0.5 block text-[12.5px] text-neutral-500">{c.reason}</span>}
                              {risks[ci] && <span className="mt-0.5 flex gap-1 text-[12.5px] text-[#a8402c]"><Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />{risks[ci]}</span>}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                  {d && chosen.length > 0 && (
                    <div className="mt-2 rounded-xl bg-paper px-3 py-2.5 text-[13.5px]">
                      <p className={d.shortAfter.length ? "font-semibold text-[#b3452f]" : "font-semibold"}>
                        {d.shortAfter.length ? t("적용하면 시험 전까지 {list}이 부족해요.", { list: d.shortAfter.join(", ") }) : t("적용해도 시험 전까지 모두 할 수 있어요.")}
                      </p>
                      <p className="mt-0.5 text-neutral-600">
                        {t("공부 일정 {n}개 변경", { n: d.moved.length })} · {t("공부 시간 {n}개 변경", { n: d.changed.length })}{d.added.length ? ` · ${t("{n}개 추가", { n: d.added.length })}` : ""}{d.removed.length ? ` · ${t("{n}개 삭제", { n: d.removed.length })}` : ""}
                        {preview!.newLogs.some((l) => l.hoursSpent) ? ` · ${t("공부 기록 {h} 추가", { h: fmtH(preview!.newLogs.reduce((a, l) => a + l.hoursSpent, 0)) })}` : ""}
                      </p>
                      {preview!.newConflicts.map((c) => <p key={c} className="mt-1 flex gap-1 text-[12.5px] text-[#b3452f]"><Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />{c}</p>)}
                      {preview!.pinLoss.length > 0 && <p className="mt-1 flex gap-1 text-[12.5px] text-[#a8402c]"><Icon name="alert" className="mt-0.5 h-3.5 w-3.5 shrink-0" />{t("고정한 일정 {n}개의 시간이 줄어요.", { n: preview!.pinLoss.length })}</p>}
                      {d.moved.length + d.changed.length + d.added.length + d.removed.length > 0 && (
                        <button className="mt-1 text-[12.5px] font-medium text-accent" onClick={() => setDetails(!details)}>{details ? t("접기") : t("자세히 보기")}</button>
                      )}
                      {details && (
                        <ul className="mt-1.5 space-y-0.5 text-[13px] text-neutral-700">
                          {[...d.added.map((x) => `${t("추가됨")} · ${x}`), ...d.removed.map((x) => `${t("삭제됨")} · ${x}`), ...d.moved, ...d.changed].map((x) => <li key={x}>{x}</li>)}
                        </ul>
                      )}
                    </div>
                  )}
                  <button className={`${ui.primary} mt-2.5 w-full`} onClick={apply} disabled={!chosen.length}>{t("선택한 {n}개 적용", { n: chosen.length })}</button>
                </div>
              )}
            </div>
          );
        })}
        {planBusy && <Waiting since={planBusy} label={t("계획과 자료를 살펴보는 중")} />}
        {lastError && !planBusy && paste === null && <button className={ui.secondary} onClick={copyOut}><Icon name="copy" className="h-4 w-4" />{t("보낼 내용 복사해서 직접 묻기")}</button>}
        <div ref={end} />
      </SelectAsk>
      </div>

      <div className="shrink-0 pt-2">
        {note && <p className="mb-2 text-[13px] text-neutral-600">{note}</p>}
        {paste !== null && (
          <div className="mb-2 space-y-1.5">
            <textarea className={`${ui.input} h-24 resize-none py-2 font-mono text-[12.5px]`} placeholder={t("Claude 답 붙여넣기")} aria-label={t("Claude 답")} value={paste} onChange={(e) => setPaste(e.target.value)} />
            <div className="flex gap-2">
              <button className={ui.ghost} onClick={() => { setPaste(null); setNote(""); }}>{t("닫기")}</button>
              <button className={`${ui.primary} flex-1`} disabled={!paste.trim()} onClick={() => { answerPlan(paste); setPaste(null); setNote(""); }}>{t("답 넣기")}</button>
            </div>
          </div>
        )}
        <div className="rounded-xl bg-surface p-1.5 shadow-soft">
        {quote && (
          <div className="animate-rise mx-0.5 mb-1.5 flex items-start gap-2 rounded-lg bg-paper px-2.5 py-2 shadow-soft">
            <span className="mt-0.5 w-[3px] shrink-0 self-stretch rounded-full bg-accent/60" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[11.5px] font-semibold text-accent">{t("{ai} 답변", { ai: aiName })}</span>
              <span className="line-clamp-2 text-[12.5px] leading-snug text-neutral-600">{quote}</span>
            </span>
            <button className={`${ui.icon} h-6 w-6`} onClick={() => setQuote(null)} aria-label={t("인용 빼기")}><Icon name="x" className="h-3.5 w-3.5" /></button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <textarea ref={input} aria-label={t("계획 조정 메시지")} rows={2} value={memo} placeholder={quote ? t("이 부분에 대해 물어볼 것 (비워 두면 쉽게 설명해 줘요)") : t("공부한 내용이나 바꾸고 싶은 것 (Enter 보내기, Shift+Enter 줄바꿈)")}
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-2 py-1.5 text-[14px] outline-none placeholder:text-neutral-400"
            onChange={(e) => set({ memo: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <button className={`${ui.primary} h-9 w-9 px-0`} onClick={() => send()} disabled={!!planBusy || (!memo.trim() && !quote)} aria-label={t("보내기")}><Icon name={local ? "send" : "copy"} className="h-4 w-4" /></button>
        </div>
        </div>
        <div className="mt-1.5 flex items-center gap-2 text-[12px] text-neutral-500">
          <span className="min-w-0 flex-1">{local ? t("창을 닫거나 다른 화면을 봐도 답은 여기에 남아요.") : t("파일로 연 앱에서는 복사해서 Claude 채팅에 붙여 넣는 방식으로 써요.")}</span>
          {planChat.length > 0 && !planBusy && <button className="shrink-0 hover:text-neutral-800" onClick={() => confirm(t("계획 조정 대화를 지울까요? 이미 적용한 변경은 그대로예요.")) && useSide.setState({ planChat: [] })}>{t("대화 지우기")}</button>}
        </div>
      </div>
    </section>
  );
}
