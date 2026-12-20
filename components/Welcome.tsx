"use client";
import { useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "@/lib/store";
import { canMakeNotes } from "@/lib/notes";
import { AIConnect, aiReady, useAIStatus } from "./AIConnect";
import { LogoDraw } from "./Logo";
import { Icon, ui } from "./ui";
import type { Tab } from "./App";
import { t } from "@/lib/i18n";

const DONE = "iterleaf-onboarded";
const seen = () => { try { return localStorage.getItem(DONE) === "1"; } catch { return true; } };

/** 처음 쓰는 사람용 온보딩: 전체 화면에서 한 단계씩 (AI 연결 → 과목 → 정리본). 끝내거나 건너뛰면 다시 안 나온다 */
export function Welcome({ go }: { go: (t: Tab, sid?: string) => void }) {
  const subjects = useStore((s) => s.subjects);
  const removeSubject = useStore((s) => s.removeSubject);
  const ai = useAIStatus();
  const local = canMakeNotes();
  const [closed, setClosed] = useState(seen);
  const [i, setI] = useState(0);
  const mine = subjects.filter((s) => !s.sample);
  const samples = subjects.filter((s) => s.sample);
  const aiOk = !local || aiReady(ai.st);
  // 이미 쓰고 있는 사람(내 과목이 있고 AI도 연결됨)에게는 보이지 않는다
  // AI 연결 상태를 받아 오기 전에는 그리지 않는다 (이미 연결된 사람에게 잠깐 번쩍 보이지 않게)
  if (closed || (local && !ai.st) || (mine.length && aiOk)) return null;
  const finish = (then?: () => void) => { try { localStorage.setItem(DONE, "1"); } catch { /* 저장 못 해도 이번엔 닫는다 */ } setClosed(true); then?.(); };

  const steps = [
    ...(local ? [{
      title: t("AI 연결하기"),
      desc: t("강의자료로 정리본을 만들고, 공부 시간을 계산하고, 질문에 답해 줄 AI예요. 한 번 연결하면 계속 유지돼요."),
      body: <AIConnect {...ai} />,
      ok: aiOk,
    }] : []),
    {
      title: t("과목과 시험일 넣기"),
      desc: samples.length ? t("예시 과목 2개를 넣어 뒀어요. 어떻게 보이는지 둘러본 뒤, 예시를 고쳐서 쓰거나 지우고 내 과목을 넣으세요.") : t("과목 이름, 시험 날짜, 공부할 단원을 넣어요."),
      body: (
        <div className="flex flex-wrap gap-2">
          <button className={ui.primary} onClick={() => finish(() => go("subjects", samples[0]?.id))}><Icon name={samples.length ? "pencil" : "plus"} className="h-4 w-4" />{samples.length ? t("예시 고치러 가기") : t("과목 추가하러 가기")}</button>
          {samples.length > 0 && <button className={ui.secondary} onClick={() => { if (confirm(t("예시 과목 2개와 공부 항목을 지울까요?"))) { samples.forEach((s) => removeSubject(s.id)); finish(() => go("subjects")); } }}>{t("예시 지우고 새로 넣기")}</button>}
        </div>
      ),
      ok: mine.length > 0,
    },
    {
      title: t("강의자료로 정리본 만들기"),
      desc: t("과목 화면의 '정리본 만들기'에 PDF·녹음 전사본을 넣으면 AI가 정리본과 공부 항목을 만들어 줘요."),
      body: null,
      ok: false,
    },
  ];
  const step = steps[Math.min(i, steps.length - 1)];
  const last = i >= steps.length - 1;

  // 본문 안에서 그리면 왼쪽 메뉴가 위로 보여서, 화면 맨 위(body)에 그린다
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={t("Iterleaf에 오신 걸 환영해요")} className="animate-fade fixed inset-0 z-[90] isolate grid place-items-center overflow-y-auto bg-surface p-6">
      <div className="aura" style={{ height: "100%", ["--aura" as string]: "var(--color-accent)", ["--aura2" as string]: "#cf7a6d" }} aria-hidden="true" />
      <div className="w-full max-w-lg">
        <div className="flex flex-col items-center text-center">
          <LogoDraw size={56} k={0.6} />
          <h1 className="mt-4 text-[24px] font-bold tracking-tight">{t("Iterleaf에 오신 걸 환영해요")}</h1>
          <p className="mt-1 text-[13.5px] text-neutral-500">{steps.length === 3 ? t("세 단계만 하면 시험까지 매일 할 공부가 자동으로 짜여요.") : t("두 단계만 하면 시험까지 매일 할 공부가 자동으로 짜여요.")}</p>
        </div>
        {/* 단계 표시 */}
        <ol className="mt-7 flex items-center justify-center gap-2" aria-label={t("단계")}>
          {steps.map((s, k) => (
            <li key={s.title} className="flex items-center gap-2">
              {k > 0 && <span className={`h-px w-6 ${k <= i ? "bg-accent" : "bg-neutral-300"}`} />}
              <button onClick={() => setI(k)} aria-current={k === i ? "step" : undefined} aria-label={s.title}
                className={`grid h-7 w-7 place-items-center rounded-full text-[12.5px] font-bold transition-colors ${s.ok ? "bg-[#5f9e85] text-white" : k === i ? "bg-accent text-white" : "bg-neutral-200 text-neutral-500"}`}>
                {s.ok ? <Icon name="check" className="h-3.5 w-3.5" /> : k + 1}
              </button>
            </li>
          ))}
        </ol>
        <section key={i} className="animate-rise mt-5 rounded-3xl bg-paper p-6 shadow-pop">
          <h2 className="text-[18px] font-bold tracking-tight">{step.title}</h2>
          <p className="mt-1.5 text-[13.5px] leading-relaxed text-neutral-600">{step.desc}</p>
          {step.body && <div className="mt-4">{step.body}</div>}
        </section>
        <div className="mt-5 flex items-center gap-2">
          <button className={ui.ghost} onClick={() => finish()}>{t("먼저 둘러보기")}</button>
          <span className="ml-auto" />
          {i > 0 && <button className={ui.ghost} onClick={() => setI(i - 1)}>{t("이전")}</button>}
          <button className={ui.primary} onClick={() => (last ? finish() : setI(i + 1))}>{last ? t("시작하기") : t("다음")}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
