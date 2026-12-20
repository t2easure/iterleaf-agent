"use client";
import { useEffect, useRef, useState } from "react";
import { canMakeNotes } from "@/lib/notes";
import { useStore } from "@/lib/store";
import { useEst } from "@/lib/estimate";
import { BrandLoader } from "./States";
import { ui } from "./ui";
import { t } from "@/lib/i18n";

// 켜져 있는 동안 새 버전 받기: 30분마다 확인한다.
// 앱 창을 안 보고 있고 아무것도 돌지 않을 때(정리본·시간 계산·타이머)는 저절로 바꾸고, 보고 있으면 알림만 띄운다.
export function Updater() {
  const [avail, setAvail] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [msg, setMsg] = useState("");
  const [slow, setSlow] = useState(false);
  const [ready, setReady] = useState(false); // 서버는 새 버전으로 켜졌고 새로고침만 남음
  const info = useRef<{ available: boolean; busy: boolean } | null>(null);

  const idle = () => !useStore.getState().timer && !Object.values(useEst.getState().jobs).some((j) => j.status === "running") && !info.current?.busy;
  const apply = async () => {
    setMsg("");
    const r = await fetch("/api/app", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "update" }) }).catch(() => null);
    if (!r?.ok) { setMsg((await r?.json().catch(() => null))?.error ?? t("지금은 바꾸지 못했어요.")); return; }
    setUpdating(true);
    // 서버가 꺼졌다가 다시 켜지면 새로고침. 끝내 꺼지지 않으면(30초) 그냥 새로고침, 다시 켜지지 않으면(5분) 직접 켜 달라고 안내한다
    let down = false;
    const start = Date.now();
    setTimeout(() => setSlow(true), 5 * 60_000);
    const poll = () => {
      const i = new Image();
      // 공부 흐름을 끊지 않게: 화면을 보고 있으면 바로 새로고침하지 않고, 다음에 앱을 떠날 때(또는 버튼으로) 바꾼다
      i.onload = () => (down || Date.now() - start > 30_000 ? (document.hidden ? location.reload() : setReady(true)) : setTimeout(poll, 1500));
      i.onerror = () => { down = true; setTimeout(poll, 2000); };
      i.src = `/icon.svg?${Date.now()}`;
    };
    setTimeout(poll, 1500);
  };
  const check = async () => {
    const j = await fetch("/api/app").then((r) => r.json()).catch(() => null);
    info.current = j?.update ?? null;
    setAvail(!!j?.update?.available);
    if (j?.update?.available && document.hidden && idle() && !navigator.webdriver) apply();
  };

  useEffect(() => {
    if (!ready) return;
    const go = () => document.hidden && location.reload();
    document.addEventListener("visibilitychange", go);
    return () => document.removeEventListener("visibilitychange", go);
  }, [ready]);

  useEffect(() => {
    if (!canMakeNotes()) return;
    check();
    const t = setInterval(check, 30 * 60_000);
    const onHide = () => { if (document.hidden && info.current?.available && idle() && !navigator.webdriver) apply(); }; // 자동화 테스트에서는 저절로 바꾸지 않는다
    document.addEventListener("visibilitychange", onHide);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onHide); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 화면을 덮지 않는 작은 카드 (오른쪽 위). 바뀌는 1~2분 동안 AI 기능만 잠깐 안 될 수 있다
  if (updating) return (
    <div role="status" className="animate-rise fixed right-4 top-4 z-[90] flex max-w-xs items-center gap-3 rounded-2xl bg-paper px-3.5 py-2.5 shadow-pop ring-1 ring-neutral-900/5">
      <BrandLoader size={22} />
      <div className="min-w-0 flex-1">
        <p className="text-[13px] font-semibold">{ready ? t("새 버전이 준비됐어요") : t("새 버전으로 바꾸는 중이에요")}</p>
        <p className="text-[12px] text-neutral-500">{ready ? t("앱을 잠시 떠나면 저절로 바뀌어요.") : slow ? t("너무 오래 걸리고 있어요. 앱 폴더의 '시작하기'를 더블클릭해 주세요. 문제가 있으면 창에 이유가 보여요.") : t("공부는 그대로 계속해도 돼요. 1~2분 걸려요.")}</p>
      </div>
      {ready && <button className={ui.primary} onClick={() => location.reload()}>{t("새로고침")}</button>}
    </div>
  );
  if (!avail) return null;
  return (
    <div className="animate-rise fixed bottom-5 right-5 z-[60] flex max-w-sm items-center gap-3 rounded-2xl bg-paper px-4 py-3 shadow-pop ring-1 ring-neutral-900/5">
      <BrandLoader size={28} />
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-semibold">{t("새 버전이 있어요")}</p>
        <p className="text-[12px] text-neutral-500">{msg || t("앱을 잠시 안 볼 때 저절로 바뀌어요.")}</p>
      </div>
      <button className={ui.primary} onClick={apply}>{t("지금 바꾸기")}</button>
    </div>
  );
}
