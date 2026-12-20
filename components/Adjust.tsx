"use client";
import { useState } from "react";
import { useAIName } from "@/lib/aiClient";
import { hoursFor, type Schedule } from "@/lib/scheduler";
import { useStore } from "@/lib/store";
import { useSide } from "@/lib/side";
import { fmtDay } from "@/lib/format";
import { Icon, type IconName, Sheet, ui } from "./ui";
import { TodayPicker } from "./sheets";
import { ReplanSheet } from "./ReplanSheet";
import { t } from "@/lib/i18n";

type Open = null | "menu" | "replan" | "hours" | "pick";

/** 일정 조정: 말로 조정·다시 짜기·오늘 할 공부·오늘 공부 시간을 버튼 하나에서 고른다 */
export function AdjustButton({ schedule, today, onAddTasks }: { schedule: Schedule; today: string; onAddTasks?: () => void }) {
  const aiName = useAIName((s) => s.name);
  const { availability, setOverride, savePlan } = useStore();
  const [open, setOpen] = useState<Open>(null);
  const resting = availability.overrides[today]?.hours === 0;
  const items: { key: Exclude<Open, null | "menu"> | "chat"; icon: IconName; title: string; desc: string }[] = [
    // 둘 다 AI에게 말로 시키지만 범위가 다르다: 대화로 일부만 고치기(제안을 골라 적용) / 전체를 한 번에 새로 짜기(바로 적용)
    { key: "chat", icon: "chat", title: t("{ai}와 대화하며 일부만 고치기", { ai: aiName }), desc: t("공부한 내용이나 바꿀 점을 말하면 고칠 곳을 제안해요. 마음에 드는 제안만 골라 적용하고, 나머지 일정은 그대로예요.") },
    { key: "replan", icon: "sparkles", title: t("전체 일정 새로 짜기"), desc: t("조건을 한 번 적으면 {ai}가 오늘부터 시험까지 모든 날을 새로 짜서 바로 적용해요. 되돌릴 수 있어요.", { ai: aiName }) },
    { key: "pick", icon: "check", title: t("오늘 할 공부 고르기"), desc: t("오늘 할 공부를 직접 넣거나 빼요.") },
    { key: "hours", icon: "clock", title: t("오늘 공부 시간 바꾸기"), desc: t("오늘 공부할 수 있는 시간을 바꾸거나 오늘은 쉬어요.") },
  ];
  const choose = (k: (typeof items)[number]["key"]) => {
    if (k === "chat") { setOpen(null); useSide.setState({ planOpen: true, planUnread: false }); }
    else setOpen(k);
  };
  return (
    <>
      <button className={ui.ghost} onClick={() => setOpen("menu")} aria-haspopup="dialog"><Icon name="sparkles" className="h-4 w-4" />{t("일정 조정")}</button>
      {open === "menu" && (
        <Sheet title={t("일정 조정")} onClose={() => setOpen(null)}>
          <ul className="-mx-2 space-y-1">
            {items.map((x) => (
              <li key={x.key}>
                <button onClick={() => choose(x.key)} className="flex w-full items-start gap-3 rounded-xl px-2 py-2.5 text-left transition-colors hover:bg-surface">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent"><Icon name={x.icon} className="h-4 w-4" /></span>
                  <span className="min-w-0">
                    <span className="block text-[14.5px] font-semibold">{x.title}</span>
                    <span className="block text-[13px] leading-snug text-neutral-500">{x.desc}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </Sheet>
      )}
      {open === "replan" && <ReplanSheet schedule={schedule} today={today} onRule={() => savePlan(undefined)} onClose={() => setOpen(null)} />}
      {open === "pick" && <TodayPicker today={today} schedule={schedule} onClose={() => setOpen(null)} onAddTasks={() => { setOpen(null); onAddTasks?.(); }} />}
      {open === "hours" && (
        <HoursSheet today={today} current={hoursFor(availability, today)} resting={resting}
          onSave={(h, note) => setOverride(today, h, note || (resting ? "" : availability.overrides[today]?.note) || "")}
          onRestore={() => setOverride(today, null)} onClose={() => setOpen(null)} />
      )}
    </>
  );
}

function HoursSheet({ today, current, resting, onSave, onRestore, onClose }: {
  today: string; current: number; resting: boolean; onSave: (h: number, note: string) => void; onRestore: () => void; onClose: () => void;
}) {
  const [h, setH] = useState(String(current));
  return (
    <Sheet title={t("오늘 공부 시간")} onClose={onClose}>
      <label className={ui.label} htmlFor="today-hours">{t("{day} 공부 가능 시간", { day: fmtDay(today) })}</label>
      <div className="flex items-center gap-2">
        <input id="today-hours" className={ui.input} inputMode="decimal" value={h} onChange={(e) => setH(e.target.value.replace(/[^\d.]/g, ""))} />
        <span className="shrink-0 text-sm text-neutral-600">{t("시간")}</span>
      </div>
      <p className="mt-2 text-[13px] text-neutral-500">{t("바꾸면 오늘 할 공부와 남은 일정을 다시 짜요.")}</p>
      <div className="mt-6 flex justify-end gap-2">
        {resting ? (
          <button className={ui.secondary} onClick={() => { onRestore(); onClose(); }}>{t("쉬기 취소")}</button>
        ) : (
          <button className={ui.secondary} onClick={() => { if (confirm(t("오늘은 쉴까요? 오늘 할 공부는 다른 날로 옮겨져요."))) { onSave(0, "쉬는 날"); onClose(); } }}>
            <Icon name="moon" className="h-4 w-4" />{t("오늘은 쉬기")}
          </button>
        )}
        <button className={ui.primary} onClick={() => { onSave(Math.min(24, +h || 0), ""); onClose(); }}>{t("저장")}</button>
      </div>
    </Sheet>
  );
}
