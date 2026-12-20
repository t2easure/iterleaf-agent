"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./ui";
import { t } from "@/lib/i18n";

/** Iterleaf 로딩: 책장이 한 장씩 넘어간다 (AI가 일하는 동안). 움직임 줄이기면 멈춘 책 */
export function BrandLoader({ label, sub, size = 40 }: { label?: ReactNode; sub?: ReactNode; size?: number }) {
  return (
    <div className="flex items-center gap-3" role="status">
      <span className="brand-loader relative shrink-0" style={{ width: size, height: size }} aria-hidden="true">
        <svg viewBox="0 0 48 48" className="absolute inset-0">
          <rect width="48" height="48" rx="12" fill="var(--color-accent)" />
          <path d="M24 16c-3-2.6-7.6-3.4-11-2.4v17c3.4-1 8 .4 11 3.4 3-3 7.6-4.4 11-3.4v-17c-3.4-1-8-.2-11 2.4z" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" />
          {/* 오른쪽 책장과 똑같은 모양이 책등(x=24)을 축으로 넘어간다 */}
          <path className="bl-page" d="M24 16c3-2.6 7.6-3.4 11-2.4v17c-3.4-1-8 .4-11 3.4z" fill="color-mix(in srgb, #fff 82%, var(--color-accent))" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round" />
        </svg>
      </span>
      {(label || sub) && <span className="min-w-0"><span className="block text-[13.5px] font-semibold">{label}</span>{sub && <span className="block text-[12px] text-neutral-500">{sub}</span>}</span>}
    </div>
  );
}

/** 자리 잡기(Skeleton): 내용이 오기 전 모양만 */
export function Skeleton({ lines = 3, className = "" }: { lines?: number; className?: string }) {
  return (
    <div className={`space-y-2.5 ${className}`} aria-hidden="true">
      {[...Array(lines)].map((_, i) => <div key={i} className="skeleton h-3.5 rounded-md" style={{ width: `${[92, 78, 64, 85, 70][i % 5]}%` }} />)}
    </div>
  );
}

type Tone = "empty" | "error" | "success";
const TONE: Record<Tone, { icon: IconName; tile: string; bg: string }> = {
  empty: { icon: "sparkles", tile: "bg-accent-soft text-accent", bg: "bg-surface" },
  error: { icon: "alert", tile: "bg-[#fbe7e2] text-[#b3452f]", bg: "bg-[#fdf3ef]" },
  success: { icon: "check", tile: "bg-[#e3f1e8] text-[#2f6b4c]", bg: "bg-[#eff7f1]" },
};

/** 빈 화면·오류·목표 달성: 같은 모양의 카드 (아이콘 타일, 제목, 설명, 할 일) */
export function StateCard({ tone = "empty", icon, title, desc, action, compact }: { tone?: Tone; icon?: IconName; title: ReactNode; desc?: ReactNode; action?: ReactNode; compact?: boolean }) {
  const tone_ = TONE[tone];
  return (
    <div className={`animate-rise flex ${compact ? "items-center gap-3 px-4 py-3" : "flex-col items-center gap-2 px-6 py-10 text-center"} rounded-2xl ${tone_.bg}`} role={tone === "error" ? "alert" : undefined}>
      <span className={`grid ${compact ? "h-8 w-8" : "h-11 w-11"} shrink-0 place-items-center rounded-xl ${tone_.tile} ${tone === "success" ? "animate-pop" : ""}`}><Icon name={icon ?? tone_.icon} className={compact ? "h-4 w-4" : "h-5 w-5"} /></span>
      <div className={compact ? "min-w-0 flex-1" : ""}>
        <p className={`${compact ? "text-[13.5px]" : "text-[15px]"} font-semibold text-neutral-800`}>{title}</p>
        {desc && <p className="mt-0.5 text-[13px] leading-relaxed text-neutral-500">{desc}</p>}
      </div>
      {action && <div className={compact ? "shrink-0" : "mt-2"}>{action}</div>}
    </div>
  );
}

/** 몇 초째인지 (1초마다) */
export function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const sec = Math.max(0, Math.floor((now - since) / 1000));
  return <span className="tabular-nums">{sec >= 60 ? t("{m}분 {s}초째", { m: Math.floor(sec / 60), s: String(sec % 60).padStart(2, "0") }) : t("{s}초째", { s: sec })}</span>;
}
