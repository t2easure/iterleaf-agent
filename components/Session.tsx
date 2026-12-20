"use client";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { fmtClock } from "@/lib/format";
import { useNow } from "./Timer";
import { Icon, ui } from "./ui";
import { t } from "@/lib/i18n";

export type QuizOffer = { subjectId: string; title: string; from: number; to: number; material: string };
const LONG = 3 * 3600_000; // 이만큼 넘게 재고 있으면 아직 공부 중인지 묻는다

/** 공부 세션 도우미: 기록 뒤 미니 퀴즈 제안, 너무 오래 켜진 타이머 확인 */
export function SessionHelpers({ today, quiz, onQuizDone }: { today: string; quiz: QuizOffer | null; onQuizDone: () => void }) {
  const { timer, stopTimer } = useStore();
  const now = useNow(!!timer);
  const [snooze, setSnooze] = useState(0);
  useEffect(() => { if (!quiz) return; const tm = setTimeout(onQuizDone, 25_000); return () => clearTimeout(tm); }, [quiz, onQuizDone]);
  const long = timer && now - timer.startedAt >= LONG && now >= snooze;
  return (
    <>
      {quiz && (
        <div role="status" className="animate-rise fixed bottom-6 right-6 z-[46] w-[340px] rounded-2xl bg-paper p-4 shadow-pop">
          <p className="text-[14px] font-semibold leading-snug">{t("방금 본 p.{from}–{to}에서 3문제 풀어볼래요?", { from: quiz.from, to: quiz.to })}</p>
          <p className="mt-1 truncate text-[12.5px] text-neutral-500">{quiz.title} · {t("30초면 끝나요. 틀린 건 복습에 반영돼요.")}</p>
          <div className="mt-3 flex gap-2">
            <button className={`${ui.primary} flex-1`} onClick={() => {
              useSide.setState({ chatOpen: true, chatSubject: quiz.subjectId, pendingAsk: { subjectId: quiz.subjectId, mode: "quiz", text: `${quiz.material} p.${quiz.from}~${quiz.to}`, count: 3 } });
              onQuizDone();
            }}><Icon name="check" className="h-4 w-4" />{t("풀기")}</button>
            <button className={ui.ghost} onClick={onQuizDone}>{t("괜찮아요")}</button>
          </div>
        </div>
      )}
      {long && (
        <div role="alertdialog" aria-label={t("타이머 확인")} className="animate-rise fixed left-1/2 top-5 z-[75] flex -translate-x-1/2 items-center gap-3 rounded-2xl bg-paper py-2.5 pl-4 pr-2.5 shadow-pop">
          <Icon name="clock" className="h-4 w-4 text-accent" />
          <p className="text-[14px]"><b className="tabular-nums">{fmtClock((now - timer!.startedAt) / 1000)}</b>{t("째 재고 있어요. 아직 공부 중이에요?")}</p>
          <button className={ui.soft} onClick={() => setSnooze(Date.now() + 3600_000)}>{t("계속 공부 중")}</button>
          <button className={ui.ghost} onClick={() => stopTimer(today)}>{t("멈추고 시간 고치기")}</button>
        </div>
      )}
    </>
  );
}
