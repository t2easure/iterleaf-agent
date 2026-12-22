"use client";
import type { Schedule, Slot } from "@/lib/scheduler";
import type { Subject, Task } from "@/lib/types";
import { fmtDay, fmtH } from "@/lib/format";
import { Dot, Sheet, ui } from "./ui";
import { t } from "@/lib/i18n";

export type Changes = { label: string; before: Schedule; after: Schedule; tasksBefore: Task[]; tasksAfter: Task[] };

/** 바뀐 일정: 날짜마다 왼쪽에 이전, 오른쪽에 바뀐 뒤. 빠진 건 빨강, 새로 들어간 건 초록 */
export function ChangesSheet({ c, subjects, onUndo, onClose }: { c: Changes; subjects: Subject[]; onUndo?: () => void; onClose: () => void }) {
  const slotsOf = (s: Schedule, d: string) => s.days.find((x) => x.date === d)?.slots ?? [];
  const dates = [...new Set([...c.before.days, ...c.after.days].map((d) => d.date))].sort()
    .filter((d) => JSON.stringify(slotsOf(c.before, d).map((x) => [x.taskId, x.hours])) !== JSON.stringify(slotsOf(c.after, d).map((x) => [x.taskId, x.hours])));
  const title = (id: string) => (c.tasksAfter.find((x) => x.id === id) ?? c.tasksBefore.find((x) => x.id === id))?.title ?? "";
  const color = (sid: string) => subjects.find((s) => s.id === sid)?.color ?? "var(--color-accent)";

  const col = (slots: Slot[], other: Slot[], side: "before" | "after") => (
    <ul className="min-w-0 space-y-1">
      {slots.map((x) => {
        const o = other.find((y) => y.taskId === x.taskId);
        const tone = !o ? (side === "before" ? "bg-[#fbebe7] text-[#8a3424] line-through decoration-[#c46a58]/60" : "bg-[#e6f4ec] text-[#1f6b43]") : o.hours !== x.hours ? "bg-[#fdf3dc] text-[#7a5410]" : "text-neutral-600";
        return (
          <li key={x.taskId} className={`flex items-center gap-2 rounded-lg px-2 py-1 text-[13px] ${tone}`}>
            <Dot color={color(x.subjectId)} className="h-2 w-2 shrink-0" />
            <span className="min-w-0 flex-1 truncate">{title(x.taskId)}</span>
            <span className="shrink-0 tabular-nums">{fmtH(x.hours)}</span>
          </li>
        );
      })}
      {!slots.length && <li className="px-2 py-1 text-[13px] text-neutral-400">{t("공부 없음")}</li>}
    </ul>
  );

  return (
    <Sheet wide title={c.label} onClose={onClose}>
      <div className="space-y-3">
        <p className="text-[13px] text-neutral-500">{dates.length ? t("{n}일간의 학습 일정이 조정되었어요. 빨간색은 제외된 항목, 초록색은 추가된 항목, 노란색은 공부 시간이 변경된 항목이에요.", { n: dates.length }) : t("일정은 그대로예요.")}</p>
        {dates.length > 0 && (
          <div className="grid grid-cols-[72px_1fr_1fr] gap-x-3 gap-y-2">
            <span />
            <span className="px-2 text-[12px] font-semibold text-neutral-500">{t("변경 전")}</span>
            <span className="px-2 text-[12px] font-semibold text-neutral-500">{t("변경 후")}</span>
            {dates.map((d) => {
              const a = slotsOf(c.before, d), b = slotsOf(c.after, d);
              return [
                <span key={d} className="border-t border-neutral-200/70 pt-2.5 text-[13px] font-semibold tabular-nums">{fmtDay(d)}</span>,
                <div key={d + "a"} className="border-t border-neutral-200/70 pt-1.5">{col(a, b, "before")}</div>,
                <div key={d + "b"} className="border-t border-neutral-200/70 pt-1.5">{col(b, a, "after")}</div>,
              ];
            })}
          </div>
        )}
        {(() => {
          // 이번 시험에서 빼기로 한 공부 (일정 변경과 따로 보여 준다: 공부를 한 것이 아니라 범위를 줄인 것)
          const ex = c.tasksAfter.map((a) => {
            const b = c.tasksBefore.find((x) => x.id === a.id);
            const d = (a.excluded?.hours ?? 0) - (b?.excluded?.examDate === a.excluded?.examDate ? b?.excluded?.hours ?? 0 : 0);
            return { a, d };
          }).filter((x) => Math.abs(x.d) > 1e-6);
          return ex.length ? (
            <div className="rounded-xl bg-[#fdf3dc] px-3 py-2.5 text-[13px] text-[#7a5410]">
              <p className="font-semibold">{t("이번 시험 대비 계획에서 줄일 공부")}</p>
              <ul className="mt-1 space-y-0.5">{ex.map(({ a, d }) => <li key={a.id}>{a.title} {d > 0 ? "−" : "+"}{fmtH(Math.abs(d))}{a.excluded?.reason ? ` · ${a.excluded.reason}` : ""}</li>)}</ul>
              <p className="mt-1 text-[12px] opacity-80">{t("공부하지 않은 항목을 완료 처리하는 것이 아니라, 이번 시험을 대비한 공부 범위를 조정하는 것이므로 기존 학습 진도는 유지돼요.")}</p>
            </div>
          ) : null;
        })()}
        <div className="flex items-center gap-2 pt-2">
          {onUndo && <button className={ui.ghost} onClick={() => { onUndo(); onClose(); }}>{t("되돌리기")}</button>}
          <button className={`${ui.primary} ml-auto`} onClick={onClose}>{t("확인")}</button>
        </div>
      </div>
    </Sheet>
  );
}
