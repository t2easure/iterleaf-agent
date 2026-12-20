"use client";
import { useEffect, useState } from "react";
import { addDays } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { reviewAnswer, useSide } from "@/lib/side";
import { suggestAvailability } from "@/lib/review";
import { openMaterial } from "@/lib/files";
import { fmtH, fmtMD, semesterOf } from "@/lib/format";
import { examShare } from "@/lib/session";
import { Dot, Icon, ui } from "./ui";
import { Md } from "./SidePanel";
import { t, isEn } from "@/lib/i18n";

// "보통" 같은 짧은 말은 다른 화면 사전과 뜻이 겹쳐 여기서 바로 고른다
const FEELS = isEn ? ["Bombed", "Not great", "OK", "Good", "Nailed it"] : ["망함", "아쉬움", "보통", "괜찮음", "잘 봄"];

/** 오늘의 복습: 다시 볼 날이 된 틀린 문제를 하루 5개까지, 한 문제씩 */
export function TodayReview({ today }: { today: string }) {
  const { subjects, materials } = useStore();
  // 열 때 정한 5개를 그대로 들고 간다 (맞혀서 졸업하면 오답 목록에서 빠지므로)
  // 지난 학기로 보관한 과목의 오답은 저절로 다시 내지 않는다 (과목 질문하기에서 직접 복습은 그대로 됨)
  const [items] = useState(() => {
    const off = new Set(useStore.getState().subjects.filter((x) => x.archivedAt).map((x) => x.id));
    return useSide.getState().wrong.filter((w) => (!w.due || w.due <= today) && !off.has(w.subjectId)).slice(0, 5);
  });
  const ids = items.map((w) => w.id);
  const [i, setI] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [right, setRight] = useState(0);
  if (!ids.length) return null;
  const doneAll = i >= ids.length;
  const w = !doneAll ? items[i] : null;
  const s = w && subjects.find((x) => x.id === w.subjectId);
  const pick = (ci: number) => {
    if (!w || picked !== null) return;
    setPicked(ci);
    if (ci === w.answer) setRight((x) => x + 1);
    reviewAnswer(w.id, ci, today); // 기록은 바로, 다음 문제로는 해설을 본 뒤
  };
  const next = () => { setPicked(null); setI((x) => x + 1); };
  return (
    <section className="animate-rise rounded-2xl bg-surface p-4">
      <div className="mb-2.5 flex items-center gap-2">
        <Icon name="sparkles" className="h-4 w-4 text-accent" />
        <p className="text-[14px] font-semibold">{t("오늘의 복습")}</p>
        <span className="cursor-help text-[12.5px] text-neutral-400" title={t("틀렸던 문제를 1일·3일·7일 뒤에 다시 내요. 3번 연속 맞히면 졸업이에요.")}>{t("{n}문제", { n: ids.length })}</span>
        <span className="ml-auto flex gap-1">{ids.map((_, k) => <span key={k} className={`h-1.5 w-4 rounded-full transition-colors ${k < i ? "bg-accent" : k === i ? "bg-accent/40" : "bg-neutral-200"}`} />)}</span>
      </div>
      {doneAll || !w ? (
        <p className="animate-pop py-2 text-[14px] font-semibold">{t("오늘 복습 끝! {n}문제 중 {r}개 맞혔어요. 틀린 건 내일 다시 나와요.", { n: ids.length, r: right })}</p>
      ) : (
        <div key={w.id} className="animate-fade">
          <div className="mb-2 flex gap-1.5 text-[14.5px] font-semibold leading-snug [&_pre]:font-normal [&_table]:font-normal">{s && <span className="mt-0.5 shrink-0 text-[12px] font-semibold" style={{ color: s.color }}>{s.shortName}</span>}<div className="min-w-0 flex-1"><Md text={w.q} /></div></div>
          <div className="grid gap-1.5">
            {w.choices.map((c, ci) => {
              const done = picked !== null, isAns = ci === w.answer, isPick = ci === picked;
              return (
                <button key={ci} disabled={done} onClick={() => pick(ci)}
                  className={`rounded-xl px-3 py-2 text-left text-[13.5px] transition-[background,box-shadow] duration-200 ${!done ? "bg-paper hover:shadow-[inset_0_0_0_1.5px_#6253dc]" : isAns ? "animate-pop bg-[#e6f2ea] text-[#24603f]" : isPick ? "animate-pop bg-[#fbebe7] text-[#a8402c]" : "bg-paper opacity-55"}`}>
                  <Md text={c} />
                </button>
              );
            })}
          </div>
          {picked !== null && (
            <div className="animate-fade mt-2.5 flex flex-wrap items-end gap-2 text-[13px] text-neutral-600">
              <div className="min-w-0 flex-1"><p className="font-medium">{picked === w.answer ? t("맞았어요.") : t("아쉬워요.")}</p><Md text={w.why} />
                {w.page && (() => { const m = materials.find((x) => x.subjectId === w.subjectId && x.type === "file"); return m && <button onClick={() => openMaterial(m, w.page)} className="ml-1 rounded-md bg-accent-soft px-1 font-semibold text-accent-strong hover:bg-accent hover:text-white">p.{w.page}</button>; })()}
              </div>
              <button className={`${ui.primary} ml-auto`} onClick={next}>{i + 1 < ids.length ? t("다음") : t("끝내기")}</button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/** 시험이 끝난 과목: 어땠는지 한 줄과 예상·실제 시간을 남긴다 (다음 학기 시간 추정에 쓴다) */
export function ExamRetro({ today }: { today: string }) {
  const { subjects, tasks, logs, archiveSubjects } = useStore();
  const retros = useSide((s) => s.retros);
  const s = subjects.find((x) => !x.archivedAt && x.examDate < today && x.examDate >= addDays(today, -3) && !retros.some((r) => r.subjectId === x.id && r.at.slice(0, 10) >= x.examDate));
  const [feel, setFeel] = useState(0);
  const [note, setNote] = useState("");
  if (!s) return null;
  // 같은 과목의 앞 시험이 있으면 그 뒤에 남아 있던 분량과 그 뒤 기록만 센다
  const share = examShare(s.id, tasks, s.pastExams?.at(-1));
  const planned = share.planned;
  const actual = logs.filter((l) => tasks.find((t) => t.id === l.taskId)?.subjectId === s.id && (!share.since || l.date > share.since)).reduce((a, l) => a + l.hoursSpent, 0);
  const save = () => useSide.setState((st) => ({ retros: [...st.retros, { subjectId: s.id, feel, note: note.trim(), planned, actual, at: new Date().toISOString() }] }));
  return (
    <section className="animate-rise rounded-2xl p-4" style={{ background: `color-mix(in srgb, ${s.color} 9%, var(--color-paper))` }}>
      <p className="flex items-center gap-2 text-[14.5px] font-bold"><Dot color={s.color} />{t("{name} 시험 어땠어요?", { name: s.shortName })}</p>
      <p className="mt-1 text-[13px] text-neutral-600">{t("예상 {a} · 실제 {b} 공부했어요.", { a: fmtH(planned), b: fmtH(Math.round(actual * 2) / 2) })}</p>
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {FEELS.map((x, k) => (
          <button key={x} onClick={() => setFeel(k + 1)} aria-pressed={feel === k + 1}
            className={`h-8 rounded-full px-3 text-[13px] font-medium transition-colors ${feel === k + 1 ? "bg-neutral-900 text-white" : "bg-paper text-neutral-600 shadow-soft hover:text-neutral-900"}`}>{x}</button>
        ))}
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("한 줄 (다음엔 이렇게 하자)")} aria-label={t("시험 회고 한 줄")} className={`${ui.input} h-8 min-w-40 flex-1`} />
        <button className={ui.secondary} disabled={!feel} onClick={save}>{t("남기기")}</button>
        {/* 중간고사 뒤 기말이 남았을 수 있어 보관은 고를 때만 */}
        <button className={ui.primary} disabled={!feel} onClick={() => { save(); archiveSubjects([s.id]); }} title={t("자료·기록은 그대로 두고 오늘 할 일과 일정에서 빼요")}>{t("남기고 지난 학기로 보관")}</button>
      </div>
    </section>
  );
}

export function RetroList({ sem }: { sem?: string }) {
  const subjects = useStore((s) => s.subjects);
  const all = useSide((s) => s.retros);
  const retros = sem ? all.filter((r) => { const s = subjects.find((x) => x.id === r.subjectId); return !!s && semesterOf(s) === sem; }) : all;
  if (!retros.length) return null;
  return (
    <section>
      <h2 className={`${ui.h2} mb-3`}>{t("시험 회고")}</h2>
      <ul className="space-y-2">
        {retros.map((r) => {
          const s = subjects.find((x) => x.id === r.subjectId);
          return (
            <li key={r.subjectId + r.at} className="flex items-center gap-3 rounded-xl bg-surface px-4 py-3 text-[13.5px]">
              <Dot color={s?.color ?? "#999"} /><b>{s?.shortName}</b>
              <span className="text-neutral-500">{["", ...FEELS][r.feel]}</span>
              <span className="min-w-0 flex-1 truncate text-neutral-700">{r.note}</span>
              <span className="shrink-0 tabular-nums text-neutral-500">{t("예상 {a} · 실제 {b}", { a: fmtH(r.planned), b: fmtH(Math.round(r.actual * 2) / 2) })}{r.planned > 0 && ` (${Math.round((r.actual / r.planned) * 100)}%)`}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 실제 공부 시간이 설정과 크게 다르면 맞추자고 제안 */
export function PatternHint({ today }: { today: string }) {
  const { logs, availability, commit } = useStore();
  const [hidden, setHidden] = useState(false);
  useEffect(() => setHidden(localStorage.getItem("study-planner-pattern-seen") === today), [today]);
  const sg = suggestAvailability(logs, availability, today);
  if (!sg || hidden) return null;
  const parts = [sg.weekday != null && t("평일 실제 평균 {a} (설정 {b})", { a: fmtH(Math.round(sg.avgWeekday! * 2) / 2), b: fmtH(availability.weekday) }), sg.weekend != null && t("주말 실제 평균 {a} (설정 {b})", { a: fmtH(Math.round(sg.avgWeekend! * 2) / 2), b: fmtH(availability.weekend) })].filter(Boolean);
  const close = () => { localStorage.setItem("study-planner-pattern-seen", today); setHidden(true); };
  return (
    <div className="animate-rise flex flex-wrap items-center gap-3 rounded-2xl bg-surface py-3 pl-4 pr-2.5 text-[13.5px]">
      <Icon name="clock" className="h-4 w-4 shrink-0 text-accent" />
      <p className="min-w-[min(100%,280px)] flex-1">{t("최근 2주 기록을 보면 {list}이에요. 계획을 실제에 맞추면 덜 밀려요.", { list: parts.join(", ") })}</p>
      <button className={ui.primary} onClick={() => { commit(t("공부 시간을 실제에 맞췄어요"), { availability: { ...availability, ...(sg.weekday != null && { weekday: sg.weekday }), ...(sg.weekend != null && { weekend: sg.weekend }) } }); close(); }}>
        {t("{x}로 맞추기", { x: [sg.weekday != null && t("평일 {h}", { h: fmtH(sg.weekday) }), sg.weekend != null && t("주말 {h}", { h: fmtH(sg.weekend) })].filter(Boolean).join(" · ") })}
      </button>
      <button className={ui.ghost} onClick={close}>{t("그대로")}</button>
    </div>
  );
}
