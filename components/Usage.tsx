"use client";
import { useEffect, useRef, useState } from "react";
import { useAIName } from "@/lib/aiClient";
import { canMakeNotes } from "@/lib/notes";
import type { Usage, UsageWin } from "@/lib/usage";
import { Icon } from "./ui";
import { locale, t } from "@/lib/i18n";

const EVERY = 30 * 60_000; // 이보다 오래된 값이면 다시 확인 (한 번에 약 3천 토큰)
const clock = (sec: number) => {
  const d = new Date(sec * 1000), t = d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.toDateString() === new Date().toDateString() ? t : `${d.getMonth() + 1}/${d.getDate()} ${t}`;
};
/** 좁은 칸용: 오늘이면 시각, 다른 날이면 날짜 */
const short = (sec: number) => { const d = new Date(sec * 1000); return d.toDateString() === new Date().toDateString() ? clock(sec) : `${d.getMonth() + 1}/${d.getDate()}`; };
const ago = (ms: number) => (ms < 60_000 ? t("방금") : ms < 3600_000 ? t("{n}분 전", { n: Math.floor(ms / 60_000) }) : t("{n}시간 전", { n: Math.floor(ms / 3600_000) }));

/** 사이드바: Claude 플랜 사용량 (현재 5시간 세션 · 이번 주). 이 Mac에서 연 앱에서만 보인다. */
export function UsageMini() {
  const ai = useAIName((s) => s.name);
  const [usage, setUsage] = useState<Usage | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const last = useRef(0); // 마지막으로 확인(시도)한 시각
  const running = useRef(false);
  const refresh = async () => {
    if (running.current) return;
    running.current = true; last.current = Date.now();
    setBusy(true); setErr(false);
    try {
      const r = await fetch("/api/usage", { method: "POST" });
      const j = await r.json();
      if (!r.ok || !j.usage) throw new Error();
      setUsage(j.usage);
    } catch { setErr(true); } finally { running.current = false; setBusy(false); setNow(Date.now()); }
  };
  useEffect(() => {
    if (!canMakeNotes()) return;
    const auto = !navigator.webdriver; // 자동화 테스트에서는 저절로 Claude를 부르지 않는다 (할당량 보호)
    fetch("/api/usage").then((r) => r.json()).then((j) => {
      if (j.usage) { setUsage(j.usage); last.current = Date.parse(j.usage.at) || 0; }
      if (auto && Date.now() - last.current > EVERY) refresh();
    }).catch(() => {});
    // 화면을 보고 있을 때만, 30분이 지났으면 다시 확인
    const t = setInterval(() => { setNow(Date.now()); if (auto && document.visibilityState === "visible" && Date.now() - last.current > EVERY) refresh(); }, 60_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!canMakeNotes() || (!usage && !busy && !err)) return null;

  const Row = ({ label, w }: { label: string; w?: UsageWin }) => {
    const reset = !!w && w.resetsAt * 1000 <= now; // 확인한 뒤에 초기화 시각이 지났다
    const pct = w && !reset ? Math.min(100, Math.round(w.utilization * 100)) : null;
    const color = pct == null ? "var(--color-neutral-300)" : pct >= 95 || w?.status === "rejected" ? "#cf7a6d" : pct >= 80 ? "#cfa258" : "var(--color-accent)";
    return (
      <div className="flex items-center gap-2 text-[12px] tabular-nums" title={w ? (reset ? t("초기화됐어요. 새로 고치면 지금 값이 보여요.") : t("{time}에 초기화", { time: clock(w.resetsAt) })) : t("아직 정보가 없어요")}>
        <span className="w-[34px] shrink-0 text-neutral-500">{label}</span>
        <span className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-neutral-200"><span className="block h-full rounded-full transition-[width] duration-700 ease-out" style={{ width: `${pct ?? 0}%`, background: color }} /></span>
        <span className="w-[30px] shrink-0 text-right font-semibold" style={{ color: pct == null ? undefined : color }}>{pct == null ? "–" : `${pct}%`}</span>
        <span className="w-[34px] shrink-0 text-right text-[11px] text-neutral-400">{w ? (reset ? t("초기화") : short(w.resetsAt)) : ""}</span>
      </div>
    );
  };
  return (
    <div className="mb-2 space-y-1 px-2.5" role="group" aria-label={t("{ai} 플랜 사용량", { ai })}>
      <p className="flex items-center text-[11.5px] font-semibold tracking-[0.04em] text-neutral-400">
        {t("{ai} 사용량", { ai })}
        <span className="ml-1.5 font-normal tracking-normal">{busy ? t("확인 중…") : err && !usage ? t("확인 실패") : usage ? ago(now - Date.parse(usage.at)) : ""}</span>
        <button onClick={refresh} disabled={busy} aria-label={t("사용량 새로 고침")} title={t("지금 다시 확인 ({ai}를 한 번 짧게 불러요)", { ai })}
          className="ml-auto grid h-5 w-5 place-items-center rounded text-neutral-400 transition-colors hover:text-neutral-700 disabled:opacity-40"><Icon name="refresh" className={`h-3 w-3 ${busy ? "animate-spin" : ""}`} /></button>
      </p>
      <Row label={t("세션")} w={usage?.five_hour} />
      <Row label={t("이번 주")} w={usage?.seven_day} />
    </div>
  );
}
