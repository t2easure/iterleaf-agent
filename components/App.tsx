"use client";
import { useShallow } from "zustand/react/shallow";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Logo } from "./Logo";
import { Updater } from "./Updater";
import { loadAIName, useAIName } from "@/lib/aiClient";
import { buildSchedule, orderedTasks, planKey, seoulToday, toSaved, type Schedule } from "@/lib/scheduler";
import { scheduleDiff } from "@/lib/llm";
import { installSpotlight, withTransition } from "@/lib/motion";
import { useStore } from "@/lib/store";
import { dday } from "@/lib/format";
import { Dot, Drawer, Icon, type IconName } from "./ui";
import Dashboard from "./Today";
import Plan from "./Plan";
import Subjects from "./Subjects";
import Records from "./Records";
import Settings from "./Settings";
import ClaudePanel from "./ClaudePanel";
import SidePanel, { ChatWindow } from "./SidePanel";
import { FocusOverlay, useShortcuts } from "./Focus";
import { ChangesSheet, type Changes } from "./ChangesSheet";
import { SessionHelpers, type QuizOffer } from "./Session";
import { useThemeMode } from "./Design";
import { UsageMini } from "./Usage";
import { NotesMini } from "./NotesMini";
import { extraReview, materialFor, resumePage } from "@/lib/session";
import { openMaterial } from "@/lib/files";
import { useSide } from "@/lib/side";
import { TimerMini } from "./Timer";
import { offerRestore, startAutosave } from "@/lib/sync";
import { RecordSheet } from "./sheets";
import { t } from "@/lib/i18n";
import { canMakeNotes, importable, importNote, listNoteJobs } from "@/lib/notes";

export type Tab = "dashboard" | "plan" | "subjects" | "records" | "settings";
const NAV: { key: Tab; label: string; icon: IconName }[] = [
  { key: "dashboard", label: t("오늘"), icon: "today" },
  { key: "plan", label: t("전체 일정"), icon: "calendar" },
  { key: "subjects", label: t("과목"), icon: "book" },
  { key: "records", label: t("공부 기록"), icon: "clock" },
  { key: "settings", label: t("설정"), icon: "settings" },
];

export default function App() {
  const [tab, setTab] = useState<Tab>("dashboard");
  const [subjectSel, setSubjectSel] = useState<string | null>(null);
  const [today, setToday] = useState(seoulToday);
  const { subjects, tasks, availability, logs, pins, lastChange, undo, history, savedPlan, savePlan, pendingRecord, set, retaskLog } = useStore();
  // 필요한 값만 구독: 퀴즈 답처럼 상관없는 변화에 앱 전체가 다시 그려지지 않게
  const side = useSide(useShallow((s) => ({ wrong: s.wrong, memos: s.memos, panel: s.panel, sideW: s.sideW, planOpen: s.planOpen, planBusy: s.planBusy, planUnread: s.planUnread, chatOpen: s.chatOpen, show: s.show, toggleChat: s.toggleChat })));
  const aiName = useAIName((s) => s.name);
  useEffect(() => { if (canMakeNotes()) loadAIName(); }, []);
  const upcoming = [...subjects].filter((s) => s.examDate >= today && !s.archivedAt).sort((a, b) => a.examDate.localeCompare(b.examDate));
  const pickColor = (s?: { color: string }) => s?.color ?? "var(--color-accent)";
  const selSub = subjects.find((s) => s.id === subjectSel) ?? upcoming[0];
  // 색 번짐: 기본은 Iterleaf 보라. 과목 화면에서만 지금 보는 과목 색 (뜻이 분명할 때만 과목 색을 쓴다)
  const aura = tab === "subjects" ? [pickColor(selSub), "var(--color-accent)"] : ["var(--color-accent)", "#9a85c6"];
  const [toast, setToast] = useState<{ id: number; label: string; detail: string; changes?: Changes } | null>(null);
  const [changes, setChanges] = useState<Changes | null>(null);
  const prev = useRef<{ schedule: Schedule; tasks: typeof tasks } | null>(null);
  const shown = useRef<number | null>(null);

  useEffect(() => {
    offerRestore().finally(() => {});
    return startAutosave();
  }, []);
  useEffect(() => {
    navigator.storage?.persist?.().catch(() => {});
    const t = setInterval(() => setToday(seoulToday()), 60_000); // 새벽 5시가 지나면 남은 공부를 다음 날부터 다시 짠다
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [tab]);
  // 완성된 정리본은 패널을 닫아 두어도 자료함에 들어오게 한다 (로컬 서버일 때만)
  useEffect(() => {
    if (!canMakeNotes()) return;
    const tick = async () => {
      try {
        const have = new Set(useStore.getState().materials.map((m) => m.noteId));
        for (const j of importable(await listNoteJobs()).filter((x) => !have.has(x.id))) await importNote(j);
      } catch { /* 서버 응답이 없으면 다음에 */ }
    };
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, []);

  // 저장해 둔 마지막 일정에서 출발한다: 입력이 그대로면 그대로 쓰고, 바뀌었으면 필요한 만큼만 다시 짠다
  // 오답·메모가 쌓인 과목은 복습 시간을 더 넣는다
  const extra = useMemo(() => extraReview(side.wrong, side.memos), [side.wrong, side.memos]);
  const key = useMemo(() => planKey({ subjects, tasks, availability, logs, pins, today, extraReview: extra }), [subjects, tasks, availability, logs, pins, today, extra]);
  const schedule = useMemo(
    () => buildSchedule({ subjects, tasks, availability, logs, pins, today, extraReview: extra, baseline: savedPlan, locked: savedPlan?.key === key }),
    // savedPlan은 결과를 저장할 때도 바뀌므로, 지문(key)이나 '처음부터 다시 짜기'로 비워졌을 때만 다시 계산한다
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key, !savedPlan, savedPlan?.at],
  );
  useEffect(() => {
    // AI가 짠 일정 표시(ai·at)는 다시 저장해도 이어 간다
    const next = { ...toSaved(schedule, key), ...(savedPlan?.ai && { ai: true, at: savedPlan.at }) };
    if (savedPlan?.key !== key || JSON.stringify(savedPlan.days) !== JSON.stringify(next.days)) savePlan(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule]);

  // 변경이 생기면 무엇이 바뀌었는지 알려 주고 되돌릴 수 있게 한다
  useEffect(() => {
    if (lastChange && prev.current && shown.current !== lastChange.id) {
      shown.current = lastChange.id;
      const d = scheduleDiff(prev.current.schedule, schedule, prev.current.tasks, tasks, subjects);
      const moved = d.moved.length + d.added.length + d.removed.length;
      const c: Changes = { label: lastChange.label, before: prev.current.schedule, after: schedule, tasksBefore: prev.current.tasks, tasksAfter: tasks };
      prev.current = { schedule, tasks };
      if (lastChange.quiet) return;
      // AI가 일정을 다시 짰으면 바뀐 내용을 바로 양쪽으로 비교해 보여 준다
      if (moved && lastChange.label === t("일정을 다시 짰어요")) { setToast(null); setChanges(c); return; }
      setToast({ id: lastChange.id, label: lastChange.label, detail: moved ? t("공부 일정 {n}개 변경", { n: moved }) : "", changes: moved ? c : undefined });
      return;
    }
    prev.current = { schedule, tasks };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schedule]);

  // 알림은 10초 뒤 저절로 닫힌다 (일정이 다시 계산돼도 타이머가 끊기지 않게 알림 id에만 묶는다)
  useEffect(() => {
    if (!toast) return;
    const tm = setTimeout(() => setToast((x) => (x?.id === toast.id ? null : x)), 10_000);
    return () => clearTimeout(tm);
  }, [toast?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 공부 중이면 그 과목 색, 과목 화면이면 고른 과목 색으로 바탕이 은은하게 물든다
  const moodSub = useStore((s) => s.timer?.subjectId) ?? (tab === "subjects" ? subjectSel : null);
  const mood = subjects.find((s) => s.id === moodSub)?.color;
  const go = useCallback((t: Tab, sid?: string) => withTransition(() => { setTab(t); if (sid) setSubjectSel(sid); }), []);
  useEffect(installSpotlight, []);
  // 타이머가 도는 동안 화면 전체가 몰입 모드 (위쪽 색 번짐이 숨 쉬듯)
  const timing = useStore((s) => !!s.timer);
  useEffect(() => { document.documentElement.classList.toggle("timing", timing); }, [timing]);
  // Space로 시작할 항목: 오늘 계획의 첫 공부
  const firstTask = useCallback(() => {
    const d = schedule.days[0]?.date === today ? schedule.days[0] : undefined;
    const slot = d?.slots[0];
    const t = slot && tasks.find((x) => x.id === slot.taskId);
    return t ? { taskId: t.id, subjectId: t.subjectId } : undefined;
  }, [schedule, today, tasks]);
  useShortcuts(today, firstTask);
  useEffect(() => {
    const st = useStore.getState();
    if (!st.logs.some((l) => l.date > today)) return;
    st.set({ logs: st.logs.map((l) => (l.date > today ? { ...l, date: today } : l)) });
  }, [today]);
  useThemeMode();

  // 공부 세션: ▶를 누르면 그 항목 자료를 이어볼 쪽에서 열고, 질문 창 과목도 맞춘다 (새로고침 때 이미 돌던 타이머는 제외)
  const timer = useStore((s) => s.timer);
  const lastStart = useRef(timer?.startedAt);
  useEffect(() => {
    if (!timer || timer.startedAt === lastStart.current) return;
    lastStart.current = timer.startedAt;
    const st = useStore.getState();
    const t = st.tasks.find((x) => x.id === timer.taskId);
    useSide.setState({ chatSubject: timer.subjectId });
    const m = t && materialFor(t, st.materials);
    if (t && m && m.type === "file") openMaterial(m, resumePage(t, st.logs));
  }, [timer]);

  // 기록을 '어디까지 봤어요'로 저장하면, 방금 본 쪽에서 3문제를 제안한다
  const [quizOffer, setQuizOffer] = useState<QuizOffer | null>(null);
  const offerQuiz = (logId: string) => {
    const st = useStore.getState();
    const log = st.logs.find((l) => l.id === logId);
    const t = log && st.tasks.find((x) => x.id === log.taskId);
    if (!log || !t?.pages || log.pageReached == null || !canMakeNotes()) return;
    const from = resumePage(t, st.logs, log.id) ?? t.pages.start;
    const m = st.materials.find((x) => x.id === t.pages!.materialId);
    setQuizOffer({ subjectId: t.subjectId, title: t.title, from: Math.min(from, log.pageReached), to: log.pageReached, material: m?.fileName || m?.title || "" });
  };
  const sorted = subjects.filter((s) => !s.archivedAt).sort((a, b) => a.examDate.localeCompare(b.examDate)); // 지난 학기로 보관한 과목은 사이드바에서 뺀다

  return (
    <div className={`min-h-dvh transition-[background-color] duration-[1200ms] lg:pl-[228px] ${side.panel ? "lg:pr-[calc(var(--side)+10px)]" : ""}`}
      style={{ ["--side" as string]: side.sideW ? `min(${side.sideW}px, calc(100vw - 608px))` : "min(600px, 42vw)", backgroundColor: mood ? `color-mix(in srgb, ${mood} 9%, var(--color-canvas))` : "var(--color-canvas)" }}>
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[228px] flex-col px-3.5 pb-4 pt-6 lg:flex">
        {/* 로고를 누르면 오늘 화면으로 (메뉴 바탕이 미끄러지고 화면이 바뀜). 이미 오늘이면 맨 위로 부드럽게 */}
        <button onClick={() => (tab === "dashboard" ? scrollTo({ top: 0, behavior: "smooth" }) : go("dashboard"))} aria-label={t("오늘 화면으로")}
          className="group mb-6 flex items-center gap-3 self-start rounded-xl px-2 text-[26px] font-bold tracking-[-0.03em] outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <Logo className="h-11 w-11 drop-shadow-[0_3px_10px_rgba(91,79,214,.35)] transition-transform duration-300 ease-[var(--ease-out)] group-hover:-rotate-6 group-hover:scale-105 group-active:scale-90" />
          Iterleaf
        </button>
        <div className="relative">
          {/* 고른 메뉴 바탕: 메뉴 목록 뒤에 따로 두고 미끄러지게 한다 (글씨 위로 겹치거나 비치지 않게). 칸 높이 36px + 간격 2px */}
          {NAV.some((n) => n.key === tab) && <span aria-hidden="true" className="absolute inset-x-0 top-0 h-9 rounded-[10px] bg-paper shadow-soft [view-transition-name:nav-pill]" style={{ transform: `translateY(${NAV.findIndex((n) => n.key === tab) * 38}px)` }} />}
          <nav aria-label={t("메뉴")} className="relative space-y-0.5 [view-transition-name:nav-menu]">
            {NAV.map((n) => (
              <button key={n.key} onClick={() => go(n.key)} aria-current={tab === n.key ? "page" : undefined}
                className={`flex h-9 w-full items-center gap-3 rounded-[10px] px-2.5 text-[14px] transition-[color] duration-150 ${tab === n.key ? "font-semibold text-neutral-900" : "font-medium text-neutral-600 hover:bg-neutral-200/50 hover:text-neutral-900"}`}>
                <Icon name={n.icon} className={`h-[18px] w-[18px] ${tab === n.key ? "text-accent" : ""}`} />{n.label}
              </button>
            ))}
          </nav>
        </div>
        <p className="mb-1.5 mt-7 px-2.5 text-[11.5px] font-semibold tracking-[0.04em] text-neutral-400">{t("과목")}</p>
        <ul className="space-y-0.5">
          {sorted.map((s) => {
            const active = tab === "subjects" && subjectSel === s.id;
            return (
              <li key={s.id}>
                <button onClick={() => go("subjects", s.id)} aria-current={active ? "page" : undefined}
                  className={`flex h-8 w-full items-center gap-3 rounded-[10px] px-2.5 text-[14px] transition-[background,box-shadow] duration-150 ${active ? "bg-paper font-semibold shadow-soft" : "text-neutral-700 hover:bg-neutral-200/50"}`}>
                  <Dot color={s.color} className="h-2.5 w-2.5" />
                  <span className="flex-1 truncate text-left">{s.shortName}</span>
                  <span className={`text-[12px] font-medium tabular-nums ${s.examDate === today ? "text-[#b3452f]" : s.examDate < today ? "text-neutral-300" : "text-neutral-400"}`}>{s.examDate < today ? t("종료") : dday(today, s.examDate)}</span>
                </button>
              </li>
            );
          })}
        </ul>
        <TimerMini today={today} />
        <div className="mt-auto"><NotesMini onOpen={(sid) => { go("subjects", sid); useSide.setState({ openNotes: sid }); }} onOpenEst={(sid) => { go("subjects", sid); useSide.setState({ openEst: sid }); }} /><UsageMini /></div>
        <button onClick={() => useSide.setState({ planOpen: !side.planOpen, planUnread: false })} aria-pressed={side.planOpen}
          className={`flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[14px] font-medium ${side.planOpen ? "bg-paper text-neutral-900 shadow-soft" : "text-neutral-600 hover:bg-neutral-200/50 hover:text-neutral-900"}`}>
          <Icon name="sparkles" className="h-[18px] w-[18px] shrink-0 text-accent" /><span className="truncate">{t("{ai}로 계획 조정", { ai: aiName })}</span>
          {/* 창을 닫아도 요청은 계속된다: 기다리는 중이면 숨 쉬는 점, 닫힌 사이 답이 왔으면 강조 점 */}
          {side.planBusy ? <span className="animate-breathe ml-auto h-2 w-2 rounded-full bg-accent" title={t("{ai}가 답을 쓰는 중", { ai: aiName })} />
            : side.planUnread ? <span className="animate-pop ml-auto h-2 w-2 rounded-full bg-[#cf7a6d]" title={t("새 답이 왔어요")} /> : null}
        </button>
        <button onClick={() => side.show(side.panel ? null : "viewer")} aria-pressed={!!side.panel}
          className={`flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[14px] font-medium ${side.panel ? "bg-paper text-neutral-900 shadow-soft" : "text-neutral-600 hover:bg-neutral-200/50 hover:text-neutral-900"}`}>
          <Icon name="file" className="h-[18px] w-[18px] text-accent" />{t("자료 보기")}
        </button>
        <button onClick={() => side.toggleChat()} aria-pressed={side.chatOpen}
          className={`flex h-9 items-center gap-2.5 rounded-[10px] px-2.5 text-[14px] font-medium ${side.chatOpen ? "bg-paper text-neutral-900 shadow-soft" : "text-neutral-600 hover:bg-neutral-200/50 hover:text-neutral-900"}`}>
          <Icon name="chat" className="h-[18px] w-[18px] text-accent" />{t("과목 질문하기")}
        </button>
      </aside>

      {/* 스크롤한 만큼 차오르는 얇은 진행 막대 (스크롤 연동 애니메이션을 지원하는 브라우저에서만 보인다) */}
      <div aria-hidden="true" className="scroll-progress" />
      <Updater />
      <main className="grain relative isolate min-h-dvh px-4 pb-24 pt-5 sm:px-6 lg:min-h-[calc(100dvh-20px)] lg:my-2.5 lg:mr-2.5 lg:rounded-[20px] lg:bg-paper lg:px-11 lg:pb-10 lg:pt-9 lg:shadow-panel">
        {/* 화면 위쪽에 은은하게 번지는 과목 색: 오늘은 가까운 시험 과목, 과목 화면은 고른 과목 */}
        <div aria-hidden="true" key={`${aura[0]}${aura[1]}`} className="aura" style={{ "--aura": aura[0], "--aura2": aura[1] } as React.CSSProperties} />
        <div key={tab} className="animate-fade @container mx-auto max-w-[1480px]">
        {tab === "dashboard" && <Dashboard schedule={schedule} today={today} go={go} />}
        {tab === "plan" && <Plan schedule={schedule} today={today} />}
        {tab === "subjects" && <Subjects schedule={schedule} today={today} selected={subjectSel} onSelect={(id) => withTransition(() => setSubjectSel(id))} />}
        {tab === "records" && <Records schedule={schedule} today={today} />}
        {tab === "settings" && <Settings today={today} />}
        </div>
      </main>

      {pendingRecord && tasks.some((t) => t.id === pendingRecord.taskId) && logs.some((l) => l.id === pendingRecord.logId) && (
        <RecordSheet
          key={pendingRecord.taskId + pendingRecord.hours}
          task={tasks.find((t) => t.id === pendingRecord.taskId)!}
          factor={schedule.factors[tasks.find((t) => t.id === pendingRecord.taskId)!.subjectId] ?? 1}
          today={pendingRecord.date}
          initialHours={pendingRecord.hours}
          log={logs.find((l) => l.id === pendingRecord.logId)}
          {...(pendingRecord.bySubject && {
            choices: orderedTasks(tasks, tasks.find((t) => t.id === pendingRecord.taskId)!.subjectId).filter((t) => t.doneFraction < 1 || t.id === pendingRecord.taskId),
            onTaskChange: (id: string) => { retaskLog(pendingRecord.logId, id); set({ pendingRecord: { ...pendingRecord, taskId: id } }); },
          })}
          onClose={() => { offerQuiz(pendingRecord.logId); set({ pendingRecord: null }); }}
        />
      )}
      <SidePanel />
      <ChatWindow defaultSubject={tab === "subjects" ? subjectSel : null} />
      <FocusOverlay today={today} />
      <SessionHelpers today={today} quiz={quizOffer} onQuizDone={() => setQuizOffer(null)} />
      {side.planOpen && (
        <Drawer passive title={t("{ai}로 계획 조정", { ai: aiName })} onClose={() => useSide.setState({ planOpen: false })}>
          <ClaudePanel schedule={schedule} today={today} />
        </Drawer>
      )}

      {changes && <ChangesSheet c={changes} subjects={subjects} onUndo={history.length ? undo : undefined} onClose={() => setChanges(null)} />}
      {toast && (
        <div role="status" className="animate-fade fixed bottom-[calc(64px+env(safe-area-inset-bottom))] left-3 right-3 z-40 flex max-w-md items-center gap-3 rounded-xl bg-neutral-900 py-1.5 pl-4 pr-1.5 text-sm text-white shadow-pop lg:bottom-6 lg:left-1/2 lg:right-auto lg:w-[440px] lg:-translate-x-1/2">
          <span className="min-w-0 flex-1">
            {toast.label}
            {toast.detail && <span className="block truncate text-[13px] text-neutral-300">{toast.detail}</span>}
          </span>
          {toast.changes && <button className="h-8 shrink-0 rounded-md px-2.5 font-semibold text-white hover:bg-white/10" onClick={() => { setChanges(toast.changes!); setToast(null); }}>{t("변경 보기")}</button>}
          {history.length > 0 && <button className="h-8 shrink-0 rounded-md px-2.5 font-semibold text-indigo-300 hover:bg-white/10" onClick={() => { undo(); setToast(null); }}>{t("되돌리기")}</button>}
          <button className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-neutral-400 hover:bg-white/10" onClick={() => setToast(null)} aria-label={t("알림 닫기")}><Icon name="x" className="h-4 w-4" /></button>
        </div>
      )}

      {/* 작은 화면용 메뉴 (PC가 기본) */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-neutral-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label={t("하단 메뉴")}>
        {NAV.map((n) => (
          <button key={n.key} onClick={() => go(n.key)} aria-current={tab === n.key ? "page" : undefined}
            className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${tab === n.key ? "text-accent" : "text-neutral-500"}`}>
            <Icon name={n.icon} className="h-5 w-5" />{n.label}
          </button>
        ))}
      </nav>
    </div>
  );
}
