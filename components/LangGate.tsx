"use client";
import { useEffect, useState, type ReactNode } from "react";
import { chosenLang, lang, setLang, type Lang } from "@/lib/i18n";
import { LogoDraw } from "./Logo";

/** 이미 쓰던 사람(예시가 아닌 과목이 있음)은 한국어로 보고 묻지 않는다 */
function hasOwnData() {
  try { return (JSON.parse(localStorage.getItem("study-planner") ?? "{}").state?.subjects ?? []).some((s: { sample?: boolean }) => !s.sample); } catch { return false; }
}

const SPLASH = "iterleaf-splash";
/** 이 창에서 처음 열 때만 (새로고침·언어 바꾸기·자동 업데이트 뒤엔 다시 안 나온다). 움직임 줄이기·자동화 도구에선 생략 */
function firstOpen() {
  try {
    if (sessionStorage.getItem(SPLASH) || navigator.webdriver || matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    sessionStorage.setItem(SPLASH, "1");
    return true;
  } catch { return false; }
}

/** 앱을 열 때 전체 화면으로 로고를 한 번 그리고 부드럽게 앱으로 넘어간다. 앱은 그동안 뒤에서 준비되고, 누르면 바로 넘어간다 */
function Splash() {
  const [stage, setStage] = useState<"draw" | "out" | "gone">(() => (firstOpen() ? "draw" : "gone"));
  useEffect(() => {
    if (stage !== "draw") return;
    const id = setTimeout(() => setStage("out"), 3200);
    return () => clearTimeout(id);
  }, [stage]);
  if (stage === "gone") return null;
  return (
    <div className={`fixed inset-0 z-[200] isolate grid cursor-pointer place-items-center overflow-hidden bg-surface ${stage === "out" ? "splash-out" : ""}`}
      onClick={() => setStage("out")} onAnimationEnd={(e) => { if (e.animationName === "splash-out") setStage("gone"); }} aria-hidden="true">
      <div className="aura" style={{ height: "100%", ["--aura" as string]: "var(--color-accent)", ["--aura2" as string]: "#cf7a6d" }} />
      <div className="flex flex-col items-center">
        <span className="drop-shadow-[0_12px_28px_rgba(91,79,214,.35)]"><LogoDraw size={112} /></span>
        <span className="animate-rise mt-6 text-[30px] font-bold tracking-tight" style={{ animationDelay: "1300ms" }}>Iterleaf</span>
        <span className="animate-rise mt-1 text-[13px] font-medium tracking-wide text-neutral-500" style={{ animationDelay: "1550ms" }}>Learn. Reflect. Evolve.</span>
      </div>
    </div>
  );
}

/** 처음 열 때 언어를 고르게 하고, 고른 뒤에는 앱을 그린다 */
export function LangGate({ children }: { children: ReactNode }) {
  const [ask] = useState(() => {
    const a = chosenLang() === null && !hasOwnData();
    if (a) try { sessionStorage.setItem(SPLASH, "1"); } catch { /* 언어 고르는 화면이 이미 로고를 그린다 */ }
    return a;
  });
  useEffect(() => {
    document.documentElement.lang = lang;
    // 서버의 AI 답 언어를 화면 언어에 맞춰 둔다 (다시 설치했거나 다른 곳에서 바꾼 경우)
    if (!ask) void setLang(lang, false);
  }, [ask]);
  if (!ask) return <>{children}<Splash /></>;
  const pick = (l: Lang) => void setLang(l);
  const opt = (l: Lang, name: string, sub: string, i: number) => (
    <button onClick={() => pick(l)} style={{ animationDelay: `${260 + i * 70}ms` }}
      className="animate-rise group flex flex-col items-start gap-0.5 rounded-2xl bg-paper px-5 py-4 text-left shadow-soft outline-none ring-accent/50 transition-[transform,box-shadow] duration-[var(--dur-s)] ease-[var(--ease-out)] hover:-translate-y-0.5 hover:shadow-[0_8px_24px_-8px_rgba(60,40,160,.35),inset_0_0_0_1.5px_var(--color-accent)] focus-visible:ring-2">
      <span className="text-[17px] font-semibold tracking-tight group-hover:text-accent">{name}</span>
      <span className="text-[12.5px] text-neutral-500">{sub}</span>
    </button>
  );
  return (
    <main className="lang-gate relative isolate grid min-h-dvh place-items-center overflow-hidden bg-surface p-6">
      <div className="aura" style={{ height: "100%", ["--aura" as string]: "var(--color-accent)", ["--aura2" as string]: "#cf7a6d" }} aria-hidden="true" />
      <div className="flex w-full max-w-md flex-col items-center text-center">
        <span className="animate-rise drop-shadow-[0_10px_24px_rgba(91,79,214,.35)]"><LogoDraw size={88} /></span>
        <h1 className="animate-rise mt-6 text-[30px] font-bold tracking-tight" style={{ animationDelay: "80ms" }}>Iterleaf</h1>
        <p className="animate-rise mt-1 text-[13px] font-medium tracking-wide text-neutral-500" style={{ animationDelay: "140ms" }}>Learn. Reflect. Evolve.</p>
        <p className="animate-rise mt-8 text-[14px] text-neutral-600" style={{ animationDelay: "200ms" }}>언어를 골라 주세요 · Choose your language</p>
        <div className="mt-4 grid w-full grid-cols-2 gap-3">
          {opt("ko", "한국어", "Korean", 0)}
          {opt("en", "English", "영어", 1)}
        </div>
        <p className="animate-rise mt-5 text-[12px] text-neutral-400" style={{ animationDelay: "420ms" }}>설정에서 언제든 바꿀 수 있어요 · You can change this anytime in Settings</p>
      </div>
    </main>
  );
}
