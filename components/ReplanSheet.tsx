"use client";
import { useState } from "react";
import type { Schedule } from "@/lib/scheduler";
import { replanAI } from "@/lib/plan";
import { canMakeNotes } from "@/lib/notes";
import { useAIName } from "@/lib/aiClient";
import { Icon, Sheet, ui } from "./ui";
import { BrandLoader, Elapsed, StateCard } from "./States";
import { t } from "@/lib/i18n";

/** 다시 짜기: 지시사항을 적으면 AI가 다시 짜고, 끝나면 창이 닫힌다. 지시 없이 규칙대로 다시 계산할 수도 있다 */
export function ReplanSheet({ schedule, today, onRule, onClose }: { schedule: Schedule; today: string; onRule: () => void; onClose: () => void }) {
  const ai = useAIName((s) => s.name);
  const [text, setText] = useState("");
  const [since, setSince] = useState(0);
  const [reply, setReply] = useState<{ ok: boolean; text: string } | null>(null);
  const local = canMakeNotes();

  async function go() {
    setSince(Date.now()); setReply(null);
    try {
      const r = await replanAI(text, { today, schedule });
      if (r.applied) return onClose(); // 바뀐 내용은 아래 알림에서 보고 되돌릴 수 있다
      setReply({ ok: true, text: r.prose || t("바꿀 게 없다고 했어요.") });
    } catch (e) {
      setReply({ ok: false, text: (e as Error).message || t("다시 짜지 못했어요.") });
    } finally { setSince(0); }
  }

  return (
    <Sheet title={t("일정 다시 짜기")} onClose={() => !since && onClose()}>
      <div className="space-y-3">
        <label className="block">
          <span className="mb-1 block text-[13px] font-medium text-neutral-600">{t("지시사항")}</span>
          <textarea aria-label={t("다시 짜기 지시사항")} autoFocus disabled={!!since} className={`${ui.input} h-28 resize-none py-2 leading-relaxed`} value={text} onChange={(e) => setText(e.target.value)}
            placeholder={t("예) 선대는 하루 3시간 넘지 않게\n주말에는 경제 몰아서\n선대 Ch5는 시험 3일 전까지 끝내 줘")} />
        </label>
        {since > 0 && <div className="animate-rise rounded-2xl bg-accent-soft/60 px-4 py-3"><BrandLoader size={34} label={t("{ai}가 일정을 다시 짜는 중", { ai })} sub={<><Elapsed since={since} /> · {t("보통 1~3분 걸려요")}</>} /></div>}
        {reply && <StateCard compact tone={reply.ok ? "empty" : "error"} title={reply.ok ? t("바꿀 게 없대요") : t("다시 짜지 못했어요")} desc={reply.text} />}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button className={ui.ghost} disabled={!!since} onClick={() => { onRule(); onClose(); }} title={t("AI 없이, 지금 진도와 고정한 일정으로 계산기가 처음부터 다시 배치해요")}>{t("규칙대로만 다시 계산")}</button>
          {local && (
            <button className={`${ui.primary} ml-auto`} disabled={!!since} onClick={go}>
              <Icon name="sparkles" className="h-4 w-4" />{since ? t("다시 짜는 중…") : t("{ai}에게 다시 짜기 맡기기", { ai })}
            </button>
          )}
        </div>
        <p className="text-[12px] text-neutral-500">{t("AI가 날짜별 일정을 직접 짜고, 앱은 그대로 써요. 다 짜면 바뀐 일정을 나란히 보여 주고, '되돌리기'로 한 번에 되돌릴 수 있어요. 공부 기록은 그대로예요.")}</p>
      </div>
    </Sheet>
  );
}
