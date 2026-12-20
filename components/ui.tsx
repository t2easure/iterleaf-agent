"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "@/lib/i18n";

const PATHS = {
  today: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18" /><path d="m9 16 2 2 4-4" /></>,
  calendar: <><rect x="3" y="4" width="18" height="18" rx="2" /><path d="M16 2v4M8 2v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" /></>,
  book: <><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z" /><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z" /></>,
  clock: <><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>,
  settings: <><path d="M20 7h-9M14 17H5" /><circle cx="17" cy="17" r="3" /><circle cx="7" cy="7" r="3" /></>,
  check: <path d="M20 6 9 17l-5-5" />,
  pin: <><path d="M12 17v5" /><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" /></>,
  pencil: <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z" />,
  plus: <path d="M5 12h14M12 5v14" />,
  x: <path d="M18 6 6 18M6 6l12 12" />,
  trash: <><path d="M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></>,
  file: <><path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" /><path d="M14 2v4a2 2 0 0 0 2 2h4" /></>,
  link: <><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" /><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" /></>,
  chevronDown: <path d="m6 9 6 6 6-6" />,
  chevronRight: <path d="m9 18 6-6-6-6" />,
  up: <path d="m18 15-6-6-6 6" />,
  down: <path d="m6 9 6 6 6-6" />,
  sparkles: <path d="M9.94 15.5A2 2 0 0 0 8.5 14.06l-6.13-1.58a.5.5 0 0 1 0-.96L8.5 9.94A2 2 0 0 0 9.94 8.5l1.58-6.13a.5.5 0 0 1 .96 0L14.06 8.5a2 2 0 0 0 1.44 1.44l6.13 1.58a.5.5 0 0 1 0 .96l-6.13 1.58a2 2 0 0 0-1.44 1.44l-1.58 6.13a.5.5 0 0 1-.96 0z" />,
  alert: <><circle cx="12" cy="12" r="10" /><path d="M12 8v4M12 16h.01" /></>,
  moon: <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />,
  upload: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m17 8-5-5-5 5M12 3v12" /></>,
  download: <><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><path d="m7 10 5 5 5-5M12 15V3" /></>,
  folder: <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />,
  play: <path d="M7 4.5v15l12.5-7.5z" />,
  stop: <rect x="6" y="6" width="12" height="12" rx="2" />,
  chat: <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />,
  image: <><rect x="3" y="3" width="18" height="18" rx="2" /><circle cx="9" cy="9" r="2" /><path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" /></>,
  external: <><path d="M15 3h6v6M10 14 21 3" /><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" /></>,
  send: <path d="m22 2-7 20-4-9-9-4zM22 2 11 13" />,
  refresh: <><path d="M3 12a9 9 0 0 1 15-6.7L21 8" /><path d="M21 3v5h-5" /><path d="M21 12a9 9 0 0 1-15 6.7L3 16" /><path d="M3 21v-5h5" /></>,
  copy: <><rect x="8" y="8" width="14" height="14" rx="2" /><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" /></>,
} as const;
export type IconName = keyof typeof PATHS;

export function Icon({ name, className = "h-5 w-5" }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

const btn = "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 h-8 text-[13.5px] font-medium transition-[background,color,box-shadow,transform] duration-150 active:scale-[.98] disabled:opacity-40 disabled:pointer-events-none";
export const ui = {
  primary: `${btn} bg-accent text-white shadow-[0_1px_2px_rgba(60,40,160,.25),inset_0_1px_0_rgba(255,255,255,.14)] hover:bg-accent-strong`,
  secondary: `${btn} bg-paper text-neutral-800 shadow-soft hover:bg-white hover:text-neutral-900`,
  soft: `${btn} bg-accent-soft text-accent-strong hover:bg-[#e5e2fb]`,
  ghost: `${btn} px-2 text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900`,
  danger: `${btn} text-[#b3452f] hover:bg-[#fbebe7]`,
  icon: "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900",
  input: "h-8 w-full min-w-0 rounded-lg bg-paper px-3 text-sm text-neutral-900 shadow-soft outline-none transition-shadow placeholder:text-neutral-400 focus:shadow-[0_0_0_1px_#6253dc,0_0_0_4px_rgba(91,79,214,.14)]",
  // 묶음 영역: 흰 상자 대신 살짝 톤이 다른 면
  card: "rounded-2xl bg-surface",
  panel: "rounded-2xl bg-paper shadow-soft",
  panelHead: "flex items-center gap-2 px-5 pt-4 pb-2",
  label: "mb-1.5 block text-[12.5px] font-semibold text-neutral-600",
  h1: "text-[26px] font-bold tracking-[-0.03em] text-neutral-900",
  h2: "text-[15px] font-semibold tracking-[-0.01em] text-neutral-900",
  th: "px-3 py-2.5 text-left text-[12px] font-semibold text-neutral-500",
  muted: "text-neutral-600",
};

/** 과목 색을 연하게 깐 배경과 짙은 글자 */
export const tint = (c: string, bg = 15) => ({ background: `color-mix(in srgb, ${c} ${bg}%, var(--color-paper))`, color: `color-mix(in srgb, ${c} 62%, var(--ink))` });

export function Dot({ color, className = "h-2.5 w-2.5" }: { color: string; className?: string }) {
  return <span className={`inline-block shrink-0 rounded-[3px] ${className}`} style={{ background: color }} aria-hidden="true" />;
}

/** 화면에 처음 나타난 다음 프레임에 true: 막대·링이 0에서 차오르게 */
function useEntered() {
  const [on, setOn] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setOn(true)); return () => cancelAnimationFrame(r); }, []);
  return on;
}

/** 숫자가 이전 값에서 새 값으로 0.6초 동안 올라간다 */
export function CountUp({ value, suffix = "" }: { value: number; suffix?: string }) {
  const [shown, setShown] = useState(0);
  const from = useRef(0);
  useEffect(() => {
    const start = performance.now(), a = from.current, b = value;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(b); from.current = b; return; }
    let r = 0;
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 600), e = 1 - (1 - k) ** 3;
      setShown(Math.round(a + (b - a) * e));
      if (k < 1) r = requestAnimationFrame(tick); else from.current = b;
    };
    r = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(r); from.current = b; };
  }, [value]);
  return <>{shown}{suffix}</>;
}

export function Bar({ value, color, className = "", label }: { value: number; color?: string; className?: string; label?: string }) {
  const on = useEntered();
  return (
    <div className={`h-1.5 overflow-hidden rounded-full bg-neutral-200/80 ${className}`} role="progressbar" aria-label={label} aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className={`h-full rounded-full transition-[width] duration-700 ease-[var(--ease-out)] ${color ? "" : "bg-accent"}`} style={{ width: `${on ? Math.min(100, value * 100) : 0}%`, ...(color && { background: color }) }} />
    </div>
  );
}

/** 원형 진행률 */
export function Ring({ value, size = 64, stroke = 7, color = "#6253dc", children }: { value: number; size?: number; stroke?: number; color?: string; children?: ReactNode }) {
  const r = (size - stroke) / 2, c = 2 * Math.PI * r;
  const on = useEntered();
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--color-neutral-200)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={`${Math.max(0.001, on ? Math.min(1, value) : 0) * c} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} className="transition-[stroke-dasharray] duration-[900ms] ease-[var(--ease-out)]" />
      </svg>
      {children && <div className="absolute inset-0 grid place-items-center">{children}</div>}
    </div>
  );
}

const PLAY = "M8 5 L19 12 L19 12 L8 19 Z", STOP = "M5.5 5.5 L18.5 5.5 L18.5 18.5 L5.5 18.5 Z";
/** 재생↔정지 모핑 아이콘. 멈추면 잠깐 체크로 바뀌었다가 재생으로 돌아온다. */
export function PlayStop({ on, className = "h-3.5 w-3.5" }: { on: boolean; className?: string }) {
  const [done, setDone] = useState(false);
  const was = useRef(on);
  useEffect(() => {
    if (was.current && !on) { setDone(true); const t = setTimeout(() => setDone(false), 900); was.current = on; return () => clearTimeout(t); }
    was.current = on;
  }, [on]);
  return (
    <svg viewBox="0 0 24 24" className={`${className} overflow-visible`} aria-hidden="true">
      <path fill="currentColor" className="morph" style={{ ["d" as string]: `path("${on ? STOP : PLAY}")`, transform: `rotate(${on ? 90 : 0}deg) scale(${done ? 0 : 1})`, opacity: done ? 0 : 1 }} />
      {done && <path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" strokeLinejoin="round" className="animate-draw" />}
    </svg>
  );
}

/** 할 일 체크박스: 둥근 사각형, 완료 시 체크가 그려지고 불꽃이 퍼짐 */
export function Check({ checked, onClick, label, color, disabled }: { checked: boolean; onClick: () => void; label: string; color?: string; disabled?: boolean }) {
  return (
    <button onClick={onClick} disabled={disabled} aria-label={label} aria-pressed={checked}
      className="group/cb relative grid h-9 w-9 shrink-0 place-items-center rounded-lg">
      {checked && <span key="burst" aria-hidden="true" className="animate-burst pointer-events-none absolute left-1/2 top-1/2 h-[19px] w-[19px] rounded-[6px]" style={{ ["--burst" as string]: color ?? "#6253dc" }} />}
      {checked && [0, 60, 120, 180, 240, 300].map((a) => (
        <span key={a} aria-hidden="true" className="animate-spark pointer-events-none absolute left-1/2 top-1/2 -ml-[2px] -mt-[2px] h-1 w-1 rounded-full" style={{ ["--a" as string]: `${a}deg`, background: color ?? "#6253dc" }} />
      ))}
      <span key={String(checked)} className={`grid h-[19px] w-[19px] place-items-center rounded-[6px] transition-colors ${checked ? "animate-pop bg-accent text-white" : "shadow-[inset_0_0_0_1.6px_#cfc7bb] group-hover/cb:shadow-[inset_0_0_0_1.6px_var(--hover)]"}`}
        style={{ ["--hover" as string]: color ?? "#6253dc" }}>
        {checked && <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth={3.4} strokeLinecap="round" strokeLinejoin="round"><path d="M4 12.5l5 5L20 6.5" className="animate-draw" /></svg>}
      </span>
    </button>
  );
}

/** 과목 색으로 나눈 막대: 하루 공부 가능 시간 중 과목별 배정 */
export function StackBar({ parts, total, className = "" }: { parts: { color: string; value: number }[]; total: number; className?: string }) {
  return (
    <div className={`flex h-1.5 gap-[2px] overflow-hidden rounded-full bg-neutral-200/70 ${className}`} aria-hidden="true">
      {parts.map((p, i) => <div key={i} className="rounded-full" style={{ width: `${total ? (p.value / total) * 100 : 0}%`, background: p.color }} />)}
    </div>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="inline-flex rounded-[10px] bg-neutral-200/60 p-[3px]" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} onClick={() => onChange(o.value)} aria-pressed={value === o.value}
          className={`h-7 rounded-[8px] px-3 text-[13px] font-medium transition-all ${value === o.value ? "bg-paper text-neutral-900 shadow-[0_1px_2px_rgba(20,20,40,.12)]" : "text-neutral-500 hover:text-neutral-900"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#1e1e2a]/25 backdrop-blur-[1px] md:items-center md:p-6" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className={`animate-fade max-h-[88dvh] w-full overflow-y-auto rounded-t-2xl bg-paper px-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 shadow-pop md:rounded-2xl ${wide ? "md:max-w-[880px]" : "md:max-w-[460px]"}`}
      >
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 className="text-[17px] font-bold tracking-tight">{title}</h2>
          <button className={ui.icon} onClick={onClose} aria-label={t("닫기")}><Icon name="x" className="h-4 w-4" /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

/** 0.5시간 단위 선택 칩 */
/** 시간을 "□시간 □분"으로 받는다 (소수점 없이). value가 바뀌어도 사용자가 고치기 전까지는 받은 값을 그대로 둔다 */
export function HMInput({ value, onChange, label, autoFocus }: { value: number | null; onChange: (h: number | null) => void; label: string; autoFocus?: boolean }) {
  const split = (v: number | null) => {
    if (v == null) return { h: "", m: "" };
    const total = Math.round(v * 60);
    return { h: String(Math.floor(total / 60)), m: String(total % 60) };
  };
  const [hm, setHm] = useState(() => split(value));
  const set = (next: { h: string; m: string }) => {
    setHm(next);
    onChange(next.h === "" && next.m === "" ? null : (+next.h || 0) + (+next.m || 0) / 60);
  };
  const box = "h-9 w-16 rounded-lg bg-paper px-2 text-right text-[15px] font-semibold tabular-nums shadow-[inset_0_0_0_1px_var(--color-neutral-300)] outline-none focus:shadow-[inset_0_0_0_2px_var(--color-accent)]";
  return (
    <div className="flex items-center gap-1.5 text-[14px] text-neutral-600" role="group" aria-label={label}>
      <input autoFocus={autoFocus} inputMode="numeric" aria-label={t("{label} 시간", { label })} className={box} value={hm.h} placeholder="0" onChange={(e) => set({ ...hm, h: e.target.value.replace(/\D/g, "").slice(0, 2) })} onFocus={(e) => e.target.select()} />
      {t("시간")}
      <input inputMode="numeric" aria-label={t("{label} 분", { label })} className={box} value={hm.m} placeholder="0" onChange={(e) => set({ ...hm, m: e.target.value.replace(/\D/g, "").slice(0, 3) })} onFocus={(e) => e.target.select()} />
      {t("분")}
    </div>
  );
}

export function HourChips({ value, onChange, options }: { value: number; onChange: (h: number) => void; options: number[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((h) => (
        <button key={h} type="button" onClick={() => onChange(h)} aria-pressed={value === h}
          className={`h-8 rounded-lg px-3 text-[13px] font-medium transition-colors ${value === h ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-700 hover:bg-neutral-200"}`}>
          {h < 1 ? t("{m}분", { m: h * 60 }) : Number.isInteger(h) ? t("{h}시간", { h }) : t("{h}시간 {m}분", { h: Math.floor(h), m: Math.round((h % 1) * 60) })}
        </button>
      ))}
    </div>
  );
}

/** 오른쪽에서 열리는 패널 (Claude로 계획 조정 등) */
/**
 * 오른쪽에서 나오는 큰 창. passive면 뒤 화면을 가리지 않는다:
 * 바깥을 눌러도 닫히지 않고(닫기는 X·Esc), 뒤 화면도 그대로 쓸 수 있다. 긴 대화처럼 실수로 닫히면 안 되는 창에 쓴다.
 */
export function Drawer({ title, onClose, children, passive }: { title: string; onClose: () => void; children: ReactNode; passive?: boolean }) {
  useEffect(() => {
    const f = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [onClose]);
  return (
    <div className={passive ? "pointer-events-none fixed inset-0 z-50 flex justify-end p-3" : "fixed inset-0 z-50 flex justify-end bg-[#1e1e2a]/20 p-3"} onClick={passive ? undefined : onClose}>
      {/* 뒤 화면 위에 떠 있는 창은 한 단계 밝은 면(--float)으로 구분한다. Tailwind 임의 값 bg-[var(..)]는 색으로 안 잡혀 style로 준다 */}
      <aside {...(passive ? {} : { role: "dialog", "aria-modal": true })} aria-label={title} onClick={(e) => e.stopPropagation()} style={passive ? { backgroundColor: "var(--float)" } : undefined}
        className={`animate-slide pointer-events-auto flex h-full w-full max-w-[500px] flex-col overflow-hidden rounded-2xl bg-paper shadow-pop ${passive ? "chat-float" : ""}`}>
        <div className="flex h-14 shrink-0 items-center justify-between px-6">
          <h2 className="text-[17px] font-bold tracking-tight">{title}</h2>
          <button className={ui.icon} onClick={onClose} aria-label={t("닫기")}><Icon name="x" className="h-4 w-4" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-6">{children}</div>
      </aside>
    </div>
  );
}

/** 답을 기다리는 말풍선: 움직이는 점 세 개와 실제로 지난 시간 */
export function Waiting({ since, label }: { since: number; label: string }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const sec = Math.max(0, Math.round((now - since) / 1000));
  return (
    <div className="animate-rise flex items-center gap-3 text-[13px] text-neutral-500">
      <span className="flex h-8 items-center gap-1 rounded-2xl rounded-bl-md bg-surface px-3.5" aria-hidden="true">
        {[0, 1, 2].map((i) => <span key={i} className="animate-dot h-1.5 w-1.5 rounded-full bg-accent" style={{ animationDelay: `${i * 0.15}s` }} />)}
      </span>
      <span role="status">{label} · <span className="tabular-nums">{sec >= 60 ? t("{m}분 {s}초", { m: Math.floor(sec / 60), s: sec % 60 }) : t("{s}초", { s: sec })}</span></span>
    </div>
  );
}
