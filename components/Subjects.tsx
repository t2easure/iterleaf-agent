"use client";
import { readiness } from "@/lib/session";
import { openMaterial } from "@/lib/files";
import { chapterStats } from "@/lib/review";
import { canMakeNotes } from "@/lib/notes";
import { useSide } from "@/lib/side";
import { useFlip } from "@/lib/flip";
import { useEffect, useRef, useState } from "react";
import { addDays, canStudy, orderedTasks, type Schedule } from "@/lib/scheduler";
import { uid, useStore } from "@/lib/store";
import { dday, fmtDayLong, fmtH, fmtMD, KIND, semesterLabel, semesterOf, wdName } from "@/lib/format";
import type { Subject, Task } from "@/lib/types";
import { Bar, CountUp, Dot, Drawer, Icon, Ring, tint, ui } from "./ui";
import { MaterialBox } from "./Materials";
import { PinSheet } from "./sheets";
import { t } from "@/lib/i18n";
import NotesPanel from "./NotesPanel";
import EstimateSheet from "./EstimateSheet";

function stats(s: Subject, tasks: Task[], schedule: Schedule) {
  const list = orderedTasks(tasks, s.id);
  const est = list.reduce((a, t) => a + t.estHours, 0);
  return {
    list,
    progress: est ? list.reduce((a, t) => a + t.estHours * t.doneFraction, 0) / est : 0,
    left: list.reduce((a, t) => a + (schedule.remaining[t.id] ?? 0), 0),
    done: list.filter((t) => t.doneFraction >= 1).length,
    unfinished: list.reduce((a, t) => a + t.estHours * (1 - t.doneFraction), 0), // 예상 시간 기준 못 한 분량
  };
}

export default function Subjects({ schedule, today, selected, onSelect }: { schedule: Schedule; today: string; selected: string | null; onSelect: (id: string) => void }) {
  const { subjects, tasks, logs, archiveSubjects } = useStore();
  const sorted = subjects.filter((s) => !s.archivedAt).sort((a, b) => a.examDate.localeCompare(b.examDate));
  const past = subjects.filter((s) => s.archivedAt);
  const [view, setView] = useState<"current" | "past">("current");
  const [pastSel, setPastSel] = useState<string | null>(null);
  // 학기별로 묶기 (최근 학기 먼저)
  const groups = [...new Set(past.map((s) => semesterOf(s)))].sort().reverse().map((sem) => ({ sem, list: past.filter((s) => semesterOf(s) === sem).sort((a, b) => a.examDate.localeCompare(b.examDate)) }));
  const subOfTask = new Map(tasks.map((x) => [x.id, x.subjectId]));
  const hoursOf = (s: Subject) => logs.reduce((a, l) => a + ((subOfTask.get(l.taskId) ?? (l.subjectName === s.shortName ? s.id : "")) === s.id ? l.hoursSpent : 0), 0);
  // 한 학기 시험이 모두 끝났으면 그 학기 과목을 한 번에 보관하는 줄 (팝업 없이 목록 아래 한 줄)
  const endedSem = [...new Set(sorted.map((s) => semesterOf(s)))].find((sem) => sorted.filter((s) => semesterOf(s) === sem).every((s) => s.examDate < today));
  const ended = endedSem ? sorted.filter((s) => semesterOf(s) === endedSem) : [];
  const pastCur = past.find((s) => s.id === pastSel);
  const PALETTE = ["#cf7a6d", "#cfa258", "#5f9e85", "#6d8ec3", "#9a85c6", "#8a8f99"];
  const blank = (): Subject => ({ id: uid(), name: "", shortName: "", examDate: addDays(today, 14), color: PALETTE.find((c) => !subjects.some((s) => s.color === c)) ?? PALETTE[subjects.length % PALETTE.length] });
  const [draft, setDraft] = useState<Subject | null>(() => (subjects.length ? null : blank())); // 과목이 없으면 바로 추가 화면
  const current = sorted.find((s) => s.id === selected) ?? sorted.find((s) => s.examDate >= today) ?? sorted[0];

  return (
    <div className="mx-auto max-w-[1080px] space-y-6">
      <header className="flex items-center gap-3">
        <h1 className={ui.h1}>{t("과목")}</h1>
        <button className={`${ui.secondary} ml-auto`} onClick={() => { setView("current"); setDraft(blank()); }}>
          <Icon name="plus" className="h-4 w-4" />{t("과목 추가")}
        </button>
      </header>
      {past.length > 0 && (
        <div className="flex w-fit gap-0.5 rounded-xl bg-surface p-1" role="tablist" aria-label={t("현재 과목과 지난 학기")}>
          {(["current", "past"] as const).map((v) => (
            <button key={v} role="tab" aria-selected={view === v} onClick={() => setView(v)}
              className={`h-8 rounded-lg px-3.5 text-[13.5px] font-semibold transition-colors ${view === v ? "bg-paper text-neutral-900 shadow-soft" : "text-neutral-500 hover:text-neutral-800"}`}>
              {v === "current" ? t("현재 과목") : t("지난 학기 {n}", { n: past.length })}
            </button>
          ))}
        </div>
      )}
      {view === "past" && past.length > 0 ? (
        <>
          <div className="space-y-2">
            {groups.map((g, gi) => (
              <details key={g.sem} open={gi === 0} className="group/sem rounded-2xl bg-surface px-4 py-2.5">
                <summary className="flex cursor-pointer list-none items-center gap-2 py-1 text-[14px] font-bold">
                  <Icon name="chevronRight" className="h-4 w-4 text-neutral-400 transition-transform group-open/sem:rotate-90" />
                  {semesterLabel(g.sem)}<span className="text-[12.5px] font-medium text-neutral-400">{t("과목 {n}개", { n: g.list.length })}</span>
                </summary>
                <ul className="mt-1 divide-y divide-neutral-200/70">
                  {g.list.map((s) => (
                    <li key={s.id}>
                      <button onClick={() => setPastSel(pastSel === s.id ? null : s.id)} aria-expanded={pastSel === s.id}
                        className={`flex w-full items-center gap-3 rounded-lg px-1 py-2.5 text-left text-[14px] transition-colors hover:bg-paper ${pastSel === s.id ? "bg-paper" : ""}`}>
                        <Dot color={s.color} className="h-2.5 w-2.5" />
                        <span className="min-w-0 flex-1 truncate font-semibold">{s.name}</span>
                        <span className="shrink-0 text-[12.5px] tabular-nums text-neutral-500">{t("{date} 시험", { date: fmtMD(s.examDate) })}</span>
                        <span className="w-20 shrink-0 text-right text-[13px] font-semibold tabular-nums">{fmtH(Math.round(hoursOf(s) * 2) / 2)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </div>
          {pastCur && <SubjectDetail key={pastCur.id} subject={pastCur} schedule={schedule} today={today} onDone={() => setPastSel(null)} />}
        </>
      ) : (
      <>
      {/* 과목 바꾸기: 사이드바와 겹치지 않게 작은 탭 한 줄 (사이드바가 숨는 좁은 화면에서도 쓸 수 있게) */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="tablist" aria-label={t("과목")}>
        {sorted.map((s) => {
          const active = !draft && current?.id === s.id;
          return (
            <button key={s.id} role="tab" aria-selected={active} onClick={() => { setDraft(null); onSelect(s.id); }}
              className={`flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-semibold transition-colors ${active ? "" : "text-neutral-600 hover:bg-surface"}`}
              style={active ? { background: `color-mix(in srgb, ${s.color} 14%, var(--color-paper))`, color: `color-mix(in srgb, ${s.color} 70%, var(--ink))` } : undefined}>
              <Dot color={s.color} className="h-2 w-2" />{s.shortName}
              {s.sample && <span className="rounded bg-accent-soft px-1 text-[10.5px] text-accent">{t("예시")}</span>}
              <span className="text-[12px] font-medium tabular-nums opacity-70">{s.examDate < today ? t("종료") : dday(today, s.examDate)}</span>
            </button>
          );
        })}
      </div>
      {ended.length > 0 && !draft && (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-neutral-500">
          {t("{sem} 시험이 모두 끝났어요.", { sem: semesterLabel(endedSem!) })}
          <button className="font-semibold text-accent hover:underline" onClick={() => { if (confirm(t("{names}를 지난 학기로 보관할까요? 자료와 기록은 그대로 남고, 언제든 다시 꺼낼 수 있어요.", { names: ended.map((s) => s.shortName).join(", ") }))) { archiveSubjects(ended.map((s) => s.id)); setView("past"); } }}>
            {t("과목 {n}개 지난 학기로 보관", { n: ended.length })}
          </button>
        </p>
      )}
      <div>
        {draft ? <SubjectDetail key={draft.id} subject={draft} isNew schedule={schedule} today={today} onDone={(id) => { setDraft(null); if (id) onSelect(id); }} />
          : current && <SubjectDetail key={current.id} subject={current} schedule={schedule} today={today} onDone={() => {}} />}
      </div>
      </>
      )}
    </div>
  );
}

type Draft = Task & { est: string; pct: string };

function SubjectDetail({ subject, isNew, schedule, today, onDone }: { subject: Subject; isNew?: boolean; schedule: Schedule; today: string; onDone: (id?: string) => void }) {
  const listRef = useRef<HTMLUListElement>(null);
  const { tasks, materials, logs, saveSubject, removeSubject, archiveSubjects, restoreSubject, nextExam } = useStore();
  const [nx, setNx] = useState<{ prev: string; name: string; date: string } | null>(null); // 다음 시험 준비 입력
  // 지난 시험마다 그 시험 전까지 공부한 시간 (앞 시험 다음 날부터)
  const subjTasks = new Set(tasks.filter((x) => x.subjectId === subject.id).map((x) => x.id));
  const pastRows = (subject.pastExams ?? []).map((e, i, a) => ({ ...e, h: logs.filter((l) => subjTasks.has(l.taskId) && l.date <= e.date && (i === 0 || l.date > a[i - 1].date)).reduce((x, l) => x + l.hoursSpent, 0) }));
  const [restoring, setRestoring] = useState<string | null>(null); // 다시 꺼낼 때 고를 새 시험일
  const [editing, setEditing] = useState(!!isNew);
  const [s, setS] = useState(subject);
  const [list, setList] = useState<Draft[]>([]);
  const [showFiles, setShowFiles] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const openNotes = useSide((x) => x.openNotes), openEst = useSide((x) => x.openEst);
  useEffect(() => {
    if (openEst !== subject.id) return;
    setEstOpen(true);
    useSide.setState({ openEst: null });
  }, [openEst, subject.id]);
  useEffect(() => {
    if (openNotes !== subject.id) return;
    setNotesOpen(true);
    useSide.setState({ openNotes: null });
  }, [openNotes, subject.id]);
  const [estOpen, setEstOpen] = useState(false);
  const [pinFor, setPinFor] = useState<Task | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const st = stats(subject, tasks, schedule);
  const mine = () => useStore.getState().tasks.filter((x) => x.subjectId === subject.id).sort((a, b) => a.order - b.order);
  // 완료를 풀면 기록에 남은 만큼의 진행률로 돌아간다
  const toggleDone = (task: Task) => {
    const logged = Math.min(0.99, useStore.getState().logs.filter((l) => l.taskId === task.id).reduce((a, l) => a + l.fractionDelta, 0));
    const done = task.doneFraction >= 1 ? Math.max(0, logged) : 1;
    useStore.getState().commit(done === 1 ? t("{title} 완료", { title: task.title }) : t("{title} 완료 취소", { title: task.title }),
      { tasks: useStore.getState().tasks.map((x) => (x.id === task.id ? { ...x, doneFraction: done } : x)) }, true);
  };
  const removeTask = (task: Task) => {
    if (!confirm(t("'{title}'을(를) 지울까요? 공부 기록은 남아요.", { title: task.title }))) return;
    saveSubject(subject, mine().filter((x) => x.id !== task.id), t("{title} 삭제", { title: task.title }));
  };
  useFlip(listRef, st.list.map((t) => t.id).join()); // 순서 바꾸기·추가·삭제가 미끄러지듯
  const files = materials.filter((m) => m.subjectId === subject.id).length;
  const chats = useSide((x) => x.chats);
  const rd = readiness(subject.id, tasks, chats, subject.pastExams?.at(-1)); // 앞 시험 몫은 빼고 지금 시험만
  // 단원(공부 항목)별 퀴즈 정답률: 문제의 근거 쪽이 항목의 쪽 범위에 들면 그 항목 몫
  const ch = chapterStats(tasks.filter((t) => t.subjectId === subject.id), materials, (chats[subject.id] ?? []).flatMap((m) => m.quiz ?? []));
  const weak = Object.entries(ch).filter(([, v]) => v.total >= 2 && v.right / v.total < 0.6).sort((a, b) => a[1].right / a[1].total - b[1].right / b[1].total);
  // 새 PDF가 들어오면 '자료로 시간 계산'을 먼저 제안한다 (처음 열 때 이미 있던 자료는 제외)
  const pdfCount = materials.filter((m) => m.subjectId === subject.id && m.type === "file").length;
  const prevPdf = useRef(pdfCount);
  const [suggestEst, setSuggestEst] = useState(false);
  useEffect(() => { if (pdfCount > prevPdf.current) setSuggestEst(true); prevPdf.current = pdfCount; }, [pdfCount]);
  const over = !canStudy(subject, today);

  const startEdit = () => {
    setS(subject);
    setList(st.list.map((t) => ({ ...t, est: String(t.estHours), pct: String(Math.round(t.doneFraction * 100)) })));
    setEditing(true);
  };
  const patch = (i: number, p: Partial<Draft>) => setList(list.map((t, j) => (j === i ? { ...t, ...p } : t)));
  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    const next = [...list];
    [next[i], next[j]] = [next[j], next[i]];
    setList(next);
  };
  const addRow = () => setList([...list, { id: uid(), subjectId: s.id, title: "", estHours: 1, est: "1", pct: "0", order: list.length, kind: "study", doneFraction: 0 }]);
  const valid = s.name.trim() && s.examDate && list.every((t) => t.title.trim() && +t.est > 0);
  function save() {
    if (!valid) return;
    saveSubject(
      { ...s, name: s.name.trim(), shortName: s.shortName.trim() || s.name.trim() },
      list.map(({ pct, est, ...t }) => ({ ...t, title: t.title.trim(), estHours: Math.round(+est * 2) / 2, doneFraction: Math.min(100, Math.max(0, +pct || 0)) / 100 })),
    );
    setEditing(false);
    onDone(s.id);
  }

  // 공부 항목별 예정 날짜 (남은 계획 기준)
  const plan = (id: string) => schedule.days.filter((d) => d.slots.some((x) => x.taskId === id)).map((d) => ({ date: d.date, hours: d.slots.find((x) => x.taskId === id)!.hours }));
  const when = (t: Task) => {
    if (t.doneFraction >= 1) return "완료";
    const p = plan(t.id);
    if (!p.length) return over ? "미완료" : "미배정";
    return p.length === 1 ? `${fmtMD(p[0].date)} ${wdName(p[0].date)}` : `${fmtMD(p[0].date)}~${fmtMD(p.at(-1)!.date)}`;
  };

  return (
    <section className="animate-fade @container min-w-0">
      <div className="flex flex-wrap items-start gap-x-6 gap-y-3">
        {editing ? (
          <div className="grid flex-1 grid-cols-2 gap-2 @xl:grid-cols-[1fr_120px_150px_110px_80px]">
            <label className="text-[12px] text-neutral-500">{t("과목명")}<input className={`${ui.input} mt-0.5`} value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} placeholder={t("예: 데이터베이스")} /></label>
            <label className="text-[12px] text-neutral-500">{t("짧은 이름")}<input className={`${ui.input} mt-0.5`} value={s.shortName} onChange={(e) => setS({ ...s, shortName: e.target.value })} placeholder={t("예: 선대")} /></label>
            <label className="text-[12px] text-neutral-500">{t("시험일")}<input type="date" className={`${ui.input} mt-0.5`} value={s.examDate} onChange={(e) => setS({ ...s, examDate: e.target.value })} /></label>
            <label className="text-[12px] text-neutral-500" title={t("예: 2026-2, 여름 계절학기")}>{t("학기")}<input className={`${ui.input} mt-0.5`} value={semesterOf(s)} onChange={(e) => setS({ ...s, semester: e.target.value })} /></label>
            <label className="text-[12px] text-neutral-500">{t("색상")}<input type="color" className="mt-0.5 h-9 w-full cursor-pointer rounded-lg bg-paper p-1 shadow-soft" value={s.color} onChange={(e) => setS({ ...s, color: e.target.value })} /></label>
          </div>
        ) : (
          <div className="min-w-64 flex-1">
            <span className="mb-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={{ ...tint(subject.color, 16), viewTransitionName: `subj-${subject.id}` }}><Dot color={subject.color} className="h-2 w-2" />{subject.shortName}</span>
            <h2 className="w-fit text-[26px] font-bold leading-tight tracking-[-0.03em] [view-transition-name:subj-title]">{subject.name}</h2>
            {subject.sample && <p className="animate-fade mt-2 w-fit rounded-lg bg-accent-soft px-2.5 py-1 text-[12.5px] text-accent-strong">{t("예시 과목이에요. '수정'을 눌러 내 과목으로 바꾸거나, 수정 화면에서 지워도 돼요.")}</p>}
            {pastRows.length > 0 && (
              <ol className="mt-2 space-y-0.5 text-[13px] text-neutral-500">
                {pastRows.map((e) => <li key={e.date} className="flex items-center gap-1.5"><Icon name="check" className="h-3.5 w-3.5 text-neutral-400" />{t("{name} {date} · {h} 공부", { name: e.name, date: fmtMD(e.date), h: fmtH(Math.round(e.h * 2) / 2) })}</li>)}
              </ol>
            )}
            <p className="mt-1.5 text-[14px] text-neutral-500">{subject.examName ? `${fmtDayLong(subject.examDate)} ${subject.examName}` : t("{date} 시험", { date: fmtDayLong(subject.examDate) })} · <b className={subject.examDate === today ? "text-[#b3452f]" : "text-neutral-800"}>{subject.examDate < today ? t("시험 종료") : dday(today, subject.examDate)}</b>
</p>
          </div>
        )}
        <div className="flex flex-wrap gap-1.5">
          {editing ? (
            <>
              {!isNew && <button className={ui.danger} onClick={() => confirm(t("'{name}' 과목을 지울까요? 공부 기록은 남아요.", { name: subject.name })) && (removeSubject(subject.id), onDone())}>{t("과목 삭제")}</button>}
              <button className={ui.ghost} onClick={() => (isNew ? onDone() : setEditing(false))}>{t("취소")}</button>
              <button className={ui.primary} onClick={save} disabled={!valid}>{t("저장")}</button>
            </>
          ) : (
            <>
              <button className={ui.primary} onClick={() => setNotesOpen(true)}><Icon name="sparkles" className="h-4 w-4" />{t("정리본 만들기")}</button>
              <button className={ui.secondary} onClick={() => setEstOpen(true)}>{t("자료로 시간 계산")}</button>
              <button className={ui.secondary} onClick={() => setShowFiles(!showFiles)} aria-expanded={showFiles}><Icon name="folder" className="h-4 w-4" />{t("자료함")}{files ? ` ${files}` : ""}</button>
              <button className={ui.secondary} onClick={startEdit}><Icon name="pencil" className="h-4 w-4" />{t("수정")}</button>
              {!subject.archivedAt && subject.examDate < today && (
                <button className={ui.secondary} onClick={() => setNx({ prev: subject.examName ?? t("중간고사"), name: t("기말고사"), date: addDays(today, 14) })}><Icon name="plus" className="h-4 w-4" />{t("다음 시험 준비")}</button>
              )}
              {!subject.archivedAt && subject.examDate < today && (
                <button className={ui.ghost} onClick={() => archiveSubjects([subject.id])} title={t("자료·기록은 그대로 두고 오늘 할 일과 일정에서 빼요")}><Icon name="folder" className="h-4 w-4" />{t("지난 학기로 보관")}</button>
              )}
            </>
          )}
        </div>
      </div>

      {!editing && nx && (
        <div className="mt-4 flex flex-wrap items-end gap-2 rounded-xl bg-surface px-3.5 py-3 text-[12.5px] text-neutral-600">
          <p className="basis-full text-[13.5px]">{t("자료·질문·공부 기록은 그대로 두고 시험일만 새로 정해요. 끝난 항목은 완료로 남고, 남은 항목과 새로 넣을 항목이 다음 시험 일정에 들어가요.")}</p>
          {!subject.examName && <label>{t("끝난 시험")}<input className={`${ui.input} mt-0.5 h-8 w-28`} value={nx.prev} onChange={(e) => setNx({ ...nx, prev: e.target.value })} /></label>}
          <label>{t("다음 시험")}<input className={`${ui.input} mt-0.5 h-8 w-28`} value={nx.name} onChange={(e) => setNx({ ...nx, name: e.target.value })} /></label>
          <label>{t("시험일")}<input type="date" min={addDays(today, 1)} className={`${ui.input} mt-0.5 h-8 w-40`} value={nx.date} onChange={(e) => setNx({ ...nx, date: e.target.value })} /></label>
          <button className={ui.primary} disabled={!nx.name.trim() || !nx.prev.trim() || !(nx.date > today)} onClick={() => { nextExam(subject.id, nx.name.trim(), nx.date, nx.prev.trim()); setNx(null); }}>{t("시작")}</button>
          <button className={ui.ghost} onClick={() => setNx(null)}>{t("취소")}</button>
        </div>
      )}
      {!editing && subject.archivedAt && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl bg-surface px-3.5 py-2.5 text-[13.5px] text-neutral-600">
          <span className="min-w-0 flex-1">{t("{sem}에 보관한 과목이에요. 자료·질문·퀴즈는 그대로 쓸 수 있고, 일정에는 들어가지 않아요.", { sem: semesterLabel(semesterOf(subject)) })}</span>
          <button className={ui.ghost} onClick={() => useSide.setState({ chatSubject: subject.id, chatOpen: true })}><Icon name="chat" className="h-4 w-4" />{t("질문하기")}</button>
          {restoring === null ? (
            <button className={ui.secondary} onClick={() => (subject.examDate < today ? setRestoring(addDays(today, 14)) : restoreSubject(subject.id))}>{t("다시 꺼내기")}</button>
          ) : (
            <span className="flex flex-wrap items-center gap-1.5">
              <label className="flex items-center gap-1 text-[12.5px]">{t("새 시험일")}<input type="date" min={addDays(today, 1)} className={`${ui.input} ml-1 h-8 w-40`} value={restoring} onChange={(e) => setRestoring(e.target.value)} /></label>
              <button className={ui.primary} disabled={!restoring || restoring <= today} onClick={() => { restoreSubject(subject.id, restoring); onDone(); }}>{t("꺼내기")}</button>
              <button className={ui.ghost} onClick={() => { restoreSubject(subject.id); onDone(); }}>{t("시험일 그대로")}</button>
            </span>
          )}
        </div>
      )}
      {!editing && (
        // 요약: 카드 없이 한 줄 (시험까지 D-day는 제목 아래와 탭에 이미 있어 뺀다)
        <dl className="mt-5 flex flex-wrap items-baseline gap-x-10 gap-y-3 border-y border-neutral-200/70 py-3.5">
          <div className="flex items-baseline gap-2"><dt className="text-[12.5px] text-neutral-500">{t("진행률")}</dt><dd className="text-[20px] font-semibold tabular-nums tracking-tight" style={{ color: `color-mix(in srgb, ${subject.color} 75%, var(--ink))` }}><CountUp value={Math.round(st.progress * 100)} suffix="%" /><span className="ml-1.5 text-[13px] font-medium text-neutral-400">{st.done}/{st.list.length}</span></dd></div>
          <div className="flex items-baseline gap-2"><dt className="text-[12.5px] text-neutral-500">{t("남은 공부")}</dt><dd className="text-[20px] font-semibold tabular-nums tracking-tight">{fmtH(Math.round(st.left * 2) / 2)}</dd></div>
          <div className="flex items-baseline gap-2" title={rd.acc != null ? t("진행률 {p}% · 퀴즈 정답률 {a}% (최근 {n}문제)", { p: Math.round(rd.progress * 100), a: Math.round(rd.acc * 100), n: rd.answered }) : t("퀴즈를 3문제 이상 풀면 정답률도 반영돼요")}><dt className="text-[12.5px] text-neutral-500">{t("준비도")}</dt><dd className="text-[20px] font-semibold tabular-nums tracking-tight"><CountUp value={Math.round(rd.score * 100)} suffix="%" /></dd></div>
        </dl>
      )}
      {weak.length > 0 && !editing && (
        <div className="animate-rise mt-4 flex flex-wrap items-center gap-2 rounded-2xl bg-[#fbefe9] px-4 py-3 text-[13.5px] text-[#8a3a28]">
          <Icon name="alert" className="h-4 w-4 shrink-0" /><b>{t("약한 단원")}</b>
          {weak.slice(0, 4).map(([tid, v]) => {
            const t = tasks.find((x) => x.id === tid);
            const m = t?.pages && materials.find((x) => x.id === t.pages!.materialId);
            return <button key={tid} onClick={() => m && openMaterial(m, t!.pages!.start)} className="rounded-lg bg-paper/70 px-2 py-0.5 font-medium hover:bg-paper">{t?.title} {Math.round((v.right / v.total) * 100)}%</button>;
          })}
        </div>
      )}
      {suggestEst && !editing && canMakeNotes() && (
        <div className="animate-rise mt-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl bg-accent-soft py-3 pl-4 pr-2.5 text-[13.5px]">
          <Icon name="sparkles" className="h-4 w-4 shrink-0 text-accent" />
          {/* 좁으면 버튼을 아랫줄로 (글이 낱말마다 꺾이지 않게) */}
          <p className="min-w-0 flex-1 basis-[16rem]">{t("새 자료가 들어왔어요. 공부 항목마다 볼 쪽과 걸릴 시간을 자료로 다시 계산할까요?")}</p>
          <span className="ml-auto flex shrink-0 gap-1">
            <button className={ui.primary} onClick={() => { setSuggestEst(false); setEstOpen(true); }}>{t("계산하기")}</button>
            <button className={ui.ghost} onClick={() => setSuggestEst(false)}>{t("나중에")}</button>
          </span>
        </div>
      )}
      {showFiles && !editing && <div className="animate-fade mt-4 rounded-2xl bg-surface px-5 py-3"><MaterialBox subjectId={subject.id} tasks={st.list} /></div>}

      {editing ? (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-neutral-200/70"><tr>
              <th className={`${ui.th} w-16`}>{t("순서")}</th><th className={ui.th}>{t("공부 항목")}</th><th className={`${ui.th} w-28`}>{t("유형")}</th>
              <th className={`${ui.th} w-24`}>{t("예상 시간")}</th><th className={`${ui.th} w-24`}>{t("진행률(%)")}</th><th className={`${ui.th} w-20`}>{t("쪽수")}</th><th className="w-10" />
            </tr></thead>
            <tbody className="divide-y divide-neutral-100">
              {list.map((task, i) => (
                <tr key={task.id}>
                  <td className="px-2 py-1 whitespace-nowrap">
                    <button className={`${ui.icon} h-7 w-7`} onClick={() => move(i, -1)} disabled={i === 0} aria-label={t("위로")}><Icon name="up" className="h-4 w-4" /></button>
                    <button className={`${ui.icon} h-7 w-7`} onClick={() => move(i, 1)} disabled={i === list.length - 1} aria-label={t("아래로")}><Icon name="down" className="h-4 w-4" /></button>
                  </td>
                  <td className="px-2 py-1"><input className={ui.input} value={task.title} aria-label={t("공부 항목 이름")} onChange={(e) => patch(i, { title: e.target.value })} placeholder={t("공부 항목 이름")} /></td>
                  <td className="px-2 py-1">
                    <select className={ui.input} value={task.kind} aria-label={t("유형")} onChange={(e) => patch(i, { kind: e.target.value as Task["kind"] })}>
                      <option value="study">{t("공부")}</option><option value="practice">{t("문제풀이")}</option><option value="review">{t("복습")}</option>
                    </select>
                  </td>
                  <td className="px-2 py-1"><input className={ui.input} inputMode="decimal" aria-label={t("예상 시간")} value={task.est} onChange={(e) => patch(i, { est: e.target.value.replace(/[^\d.]/g, "") })} /></td>
                  <td className="px-2 py-1"><input className={ui.input} inputMode="numeric" aria-label={t("진행률")} value={task.pct} onChange={(e) => patch(i, { pct: e.target.value.replace(/\D/g, "") })} /></td>
                  <td className="px-2 py-1"><input className={ui.input} inputMode="numeric" aria-label={t("쪽수")} placeholder={t("선택")} value={task.amount ?? ""} onChange={(e) => patch(i, { amount: e.target.value ? +e.target.value.replace(/\D/g, "") : undefined })} /></td>
                  <td className="px-1"><button className={`${ui.icon} hover:text-red-600`} onClick={() => setList(list.filter((_, j) => j !== i))} aria-label={t("삭제")}><Icon name="trash" className="h-4 w-4" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-3 py-2"><button className={ui.ghost} onClick={addRow}><Icon name="plus" className="h-4 w-4" />{t("공부 항목 추가")}</button></div>
        </div>
      ) : (
        // 표 폭을 기준으로 칸 수를 정한다 (화면 전체 폭이 아니라: 창이 좁거나 옆 패널이 열려도 제목이 눌리지 않게)
        <div className="@container mt-6">
          <div className="grid grid-cols-[24px_minmax(0,1fr)_76px_92px] @xl:grid-cols-[28px_minmax(0,1fr)_80px_100px_96px_64px] @3xl:grid-cols-[28px_minmax(0,1fr)_80px_90px_90px_120px_100px_64px] items-center gap-x-3 border-b border-neutral-200/70 px-2 pb-2 text-[12px] font-semibold text-neutral-400">
            <span /><span>{t("공부 항목")}</span><span className="hidden @3xl:block">{t("유형")}</span><span className="hidden text-right @3xl:block">{t("예상")}</span><span className="text-right">{t("남은 시간")}</span><span className="hidden @xl:block">{t("진행률")}</span><span>{t("예정")}</span><span className="hidden @xl:block" />
          </div>
          <ul ref={listRef}>
            {st.list.map((task) => {
              const complete = task.doneFraction >= 1;
              const p = plan(task.id);
              const doc = task.pages && materials.find((m) => m.id === task.pages!.materialId);
              return (
                <li key={task.id} data-flip={task.id} className="group border-b border-neutral-200/50 last:border-0">
                  <div className="grid grid-cols-[24px_minmax(0,1fr)_76px_92px] @xl:grid-cols-[28px_minmax(0,1fr)_80px_100px_96px_64px] @3xl:grid-cols-[28px_minmax(0,1fr)_80px_90px_90px_120px_100px_64px] items-center gap-x-3 rounded-xl px-2 py-3 transition-colors hover:bg-surface">
                    {/* 누르면 항목 전체 완료 (공부 시간 기록은 만들지 않는다). 완료를 풀면 기록한 만큼의 진행률로 돌아간다 */}
                    <button onClick={() => toggleDone(task)} aria-pressed={complete} title={complete ? t("완료 취소") : t("완료로 표시")}
                      aria-label={complete ? t("{title} 완료 취소", { title: task.title }) : t("{title} 완료로 표시", { title: task.title })}
                      className="grid h-7 w-7 place-items-center rounded-full transition-transform hover:scale-110 active:scale-95">
                      {complete ? <span className="grid h-5 w-5 place-items-center rounded-full text-white" style={{ background: subject.color }}><Icon name="check" className="h-3 w-3" /></span>
                        : <Ring value={task.doneFraction} size={20} stroke={3} color={subject.color} />}
                    </button>
                    <span className="min-w-0">
                      <span className={`block text-[15px] font-semibold leading-snug tracking-[-0.01em] ${complete ? "text-neutral-400 line-through decoration-neutral-300" : ""}`}>{task.title}</span>
                      {doc && <span className="mt-0.5 block truncate text-[12px] text-neutral-500">{doc.title} · p.{task.pages!.start}–{task.pages!.end}</span>}
                      {ch[task.id] && (() => { const v = ch[task.id], pct = v.right / v.total; return (
                        <span title={t("이 범위에서 나온 퀴즈 정답")} className="mt-1 inline-flex items-center gap-1 rounded-md px-1.5 py-px text-[11.5px] font-semibold tabular-nums"
                          style={{ background: pct >= 0.8 ? "#e6f2ea" : pct >= 0.5 ? "#f8eedb" : "#fbebe7", color: pct >= 0.8 ? "#24603f" : pct >= 0.5 ? "#8a6216" : "#a8402c" }}>{t("퀴즈 {r}/{n}", { r: v.right, n: v.total })}</span>); })()}
                    </span>
                    <span className="hidden text-[13px] text-neutral-500 @3xl:block">{KIND[task.kind]}</span>
                    <span className="hidden text-right text-[13.5px] tabular-nums text-neutral-700 @3xl:block">{fmtH(task.estHours)}</span>
                    <span className="text-right text-[13.5px] tabular-nums text-neutral-500">{complete ? "–" : fmtH(Math.round((schedule.remaining[task.id] ?? 0) * 2) / 2)}</span>
                    <span className="hidden items-center gap-2 @xl:flex"><Bar value={task.doneFraction} color={subject.color} className="flex-1" label={t("진행률")} /><span className="w-9 text-right text-[12.5px] font-medium tabular-nums text-neutral-500">{Math.round(task.doneFraction * 100)}%</span></span>
                    <span className="text-[13px]">
                      {p.length > 1 ? (
                        <button className="tabular-nums text-accent hover:underline" onClick={() => setOpen(open === task.id ? null : task.id)} aria-expanded={open === task.id}>{when(task)}</button>
                      ) : <span className={`tabular-nums ${when(task) === "미배정" ? "font-semibold text-[#b3452f]" : when(task) === "완료" || when(task) === "미완료" ? "text-neutral-400" : "text-neutral-600"}`}>{t(when(task))}</span>}
                    </span>
                    <span className="hidden justify-end @xl:flex">
                      {!complete && !over && (
                        <button className={`${ui.icon} opacity-0 group-hover:opacity-100 focus:opacity-100`} onClick={() => setPinFor(task)} aria-label={t("{title} 오늘 공부하기", { title: task.title })} title={t("오늘 공부하기")}><Icon name="pin" className="h-4 w-4" /></button>
                      )}
                      <button className={`${ui.icon} opacity-0 hover:text-red-600 group-hover:opacity-100 focus:opacity-100`} onClick={() => removeTask(task)} aria-label={t("{title} 삭제", { title: task.title })} title={t("삭제")}><Icon name="trash" className="h-4 w-4" /></button>
                    </span>
                  </div>
                  {open === task.id && (
                    <p className="animate-fade pb-3 pl-[52px] text-[13px] text-neutral-600">
                      {p.map((x) => `${fmtMD(x.date)} ${wdName(x.date)} ${fmtH(x.hours)}`).join("  ·  ")}
                    </p>
                  )}
                </li>
              );
            })}
            {!st.list.length && <li className="px-4 py-10 text-center text-neutral-500">{t("공부 항목이 없어요. 수정을 눌러 추가해 주세요.")}</li>}
          </ul>
        </div>
      )}
      {pinFor && <PinSheet task={pinFor} date={today} today={today} schedule={schedule} onClose={() => setPinFor(null)} />}
      {estOpen && <EstimateSheet subject={subject} onClose={() => setEstOpen(false)} />}
      {notesOpen && <Drawer title={t("{name} 정리본 만들기", { name: subject.shortName })} onClose={() => setNotesOpen(false)}><NotesPanel subject={subject} /></Drawer>}
    </section>
  );
}
