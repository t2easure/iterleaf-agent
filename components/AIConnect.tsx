"use client";
import { useCallback, useEffect, useState } from "react";
import { canMakeNotes } from "@/lib/notes";
import { setAIProvider } from "@/lib/aiClient";
import { Icon, ui } from "./ui";
import { t } from "@/lib/i18n";

type P = "claude" | "codex";
type St = { installed: boolean; loggedIn: boolean };
type Effort = "low" | "medium" | "high" | "xhigh";
export type AIStatus = { provider: P; model: Record<P, string>; effort: { notes: Effort; other: Effort }; claude: St; codex: St; login: { provider: P; url?: string } | null };

const INFO: Record<P, { name: string; plan: string; desc: string }> = {
  codex: { name: "ChatGPT", plan: t("ChatGPT 플랜"), desc: t("ChatGPT 계정으로 로그인해요. 채팅과 별개인 Codex 사용량에서 차감돼요.") },
  claude: { name: "Claude", plan: t("Claude 플랜"), desc: t("Claude 계정(Pro·Max)으로 로그인해요.") },
};

/** AI 연결 상태 (설정·첫 화면에서 함께 쓴다) */
export function useAIStatus() {
  const [st, setSt] = useState<AIStatus | null>(null);
  const load = useCallback(() => fetch("/api/ai").then((r) => r.json()).then((j) => { if (j.provider) { setSt(j); setAIProvider(j.provider); } }).catch(() => {}), []);
  useEffect(() => { if (canMakeNotes()) load(); }, [load]);
  // 로그인 중이면 끝날 때까지 3초마다 다시 본다
  useEffect(() => {
    if (!st?.login) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [st?.login, load]);
  return { st, load };
}

export const aiReady = (st: AIStatus | null) => !!st && st[st.provider].loggedIn;

/** 정리본·시간 계산·질문에 쓸 AI 고르기와 계정 연결 */
export function AIConnect({ st, load, full }: ReturnType<typeof useAIStatus> & { full?: boolean }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  if (!canMakeNotes()) return null;
  if (!st) return <div className={`${ui.card} p-4 text-[13.5px] text-neutral-500`}>{t("AI 연결 상태를 확인하는 중…")}</div>;

  const act = async (provider: P, action: "use" | "login" | "logout" | "config", extra: object = {}) => {
    setBusy(provider + action); setMsg("");
    try {
      const r = await fetch("/api/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider, action, ...extra }) });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      if (action === "login") setMsg(j.started ? "" : t("로그인 창을 열지 못했어요. 잠시 뒤 다시 눌러 주세요."));
      await load();
    } catch (e) { setMsg((e as Error).message || t("잠시 뒤 다시 해 주세요.")); } finally { setBusy(null); }
  };

  return (
    <div className="grid gap-3 @xl:grid-cols-2">
      {(["codex", "claude"] as const).map((p) => {
        const s = st[p], on = st.provider === p, logging = st.login?.provider === p;
        return (
          <div key={p} className={`spot rounded-2xl p-4 transition-shadow ${on ? "bg-accent-soft shadow-[inset_0_0_0_1.5px_color-mix(in_srgb,var(--color-accent)_45%,transparent)]" : "bg-surface"}`}>
            <div className="flex items-center gap-2">
              <span className="text-[15px] font-bold">{INFO[p].name}</span>
              <span className="text-[12px] text-neutral-500">{INFO[p].plan}</span>
              {on && <span className="ml-auto rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white">{t("사용 중")}</span>}
            </div>
            <p className="mt-1 text-[12.5px] leading-relaxed text-neutral-500">{INFO[p].desc}</p>
            <p className="mt-2.5 flex items-center gap-1.5 text-[13px] font-medium">
              <span className={`h-2 w-2 rounded-full ${s.loggedIn ? "bg-[#5f9e85]" : logging ? "animate-breathe bg-accent" : "bg-neutral-300"}`} />
              {!s.installed ? t("아직 설치되지 않았어요") : s.loggedIn ? t("연결됨") : logging ? t("브라우저에서 로그인하는 중…") : t("연결 안 됨")}
            </p>
            {logging && (
              <p className="animate-fade mt-2 rounded-xl bg-paper px-3 py-2 text-[12.5px] leading-relaxed text-neutral-600">
                {t("방금 열린 브라우저 창에서 {ai}에 로그인하면 여기 표시가 '연결됨'으로 바뀌어요.", { ai: INFO[p].name })}
                {st.login?.url && <> {t("창이 안 열렸으면")} <a className="font-semibold text-accent underline" href={st.login.url} target="_blank" rel="noreferrer">{t("로그인 창 열기")}</a></>}
              </p>
            )}
            {!s.installed && <p className="mt-2 text-[12.5px] text-neutral-500">{t("앱 폴더의 '시작하기'로 실행하면 자동으로 설치돼요.")}</p>}
            <div className="mt-3 flex flex-wrap gap-1.5">
              {s.installed && !s.loggedIn && (
                <button className={ui.primary} disabled={!!busy} onClick={() => act(p, "login")}>{logging ? t("다시 열기") : t("{ai} 계정 연결", { ai: INFO[p].name })}</button>
              )}
              {s.installed && !on && <button className={ui.secondary} disabled={!!busy} onClick={() => act(p, "use")}>{t("이걸로 쓰기")}</button>}
              {s.loggedIn && (
                <button className={ui.ghost} disabled={!!busy} onClick={() => confirm(t("{ai} 연결을 끊을까요?", { ai: INFO[p].name })) && act(p, "logout")}>{t("연결 끊기")}</button>
              )}
            </div>
          </div>
        );
      })}
      {full && st.model && st.effort && <ModelPicker key={st.provider + st.model[st.provider]} st={st} save={(extra) => act(st.provider, "config", extra)} />}
      {msg && <p className="text-[13px] text-[#b3452f] @xl:col-span-2">{msg}</p>}
    </div>
  );
}

const EFFORT_KO: Record<Effort, string> = { low: t("가볍게"), medium: t("보통"), high: t("깊게"), xhigh: t("아주 깊게") };
const CLAUDE_MODELS = [["claude-opus-5-5", t("Opus 5.5 · 가장 똑똑함")], ["claude-sonnet-5-5", t("Sonnet 5.5 · 빠르고 균형")], ["claude-haiku-5-5", t("Haiku 5.5 · 가장 빠름·적게 씀")], ["", t("계정 기본값")]];

/** 지금 쓰는 AI의 모델과 생각 깊이. 깊을수록 정확하지만 오래 걸리고 사용량이 많이 줄어든다 */
function ModelPicker({ st, save }: { st: AIStatus; save: (extra: object) => void }) {
  const p = st.provider;
  const [model, setModel] = useState(st.model[p]);
  const Seg = ({ k, label }: { k: "notes" | "other"; label: string }) => (
    <div>
      <p className="mb-1.5 text-[12.5px] font-medium text-neutral-600">{label}</p>
      <div className="inline-flex rounded-xl bg-surface p-1" role="radiogroup" aria-label={label}>
        {(Object.keys(EFFORT_KO) as Effort[]).map((e) => (
          <button key={e} role="radio" aria-checked={st.effort[k] === e} onClick={() => save({ effort: { [k]: e } })}
            className={`rounded-lg px-3 py-1 text-[13px] transition-colors ${st.effort[k] === e ? "bg-paper font-semibold shadow-soft" : "text-neutral-500 hover:text-neutral-800"}`}>{EFFORT_KO[e]}</button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="rounded-2xl bg-paper p-4 shadow-soft @xl:col-span-2">
      <p className="text-[14px] font-semibold">{t("{ai} 모델과 생각 깊이", { ai: INFO[p].name })}</p>
      <p className="mt-0.5 text-[12.5px] text-neutral-500">{t("깊게 생각할수록 정확하지만 오래 걸리고 플랜 사용량이 더 많이 줄어요.")}</p>
      <div className="mt-3 grid gap-4 @xl:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div>
          <p className="mb-1.5 text-[12.5px] font-medium text-neutral-600">{t("모델")}</p>
          {p === "claude" ? (
            <select aria-label={t("모델")} className={ui.input} value={model} onChange={(e) => { setModel(e.target.value); save({ model: e.target.value }); }}>
              {CLAUDE_MODELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          ) : (
            <div className="flex gap-1.5">
              <input aria-label={t("모델")} className={ui.input} value={model} onChange={(e) => setModel(e.target.value)} placeholder={t("비워 두면 계정 기본 모델")} />
              <button className={ui.secondary} disabled={model === st.model[p]} onClick={() => save({ model })}>{t("저장")}</button>
            </div>
          )}
          {p === "codex" && <p className="mt-1 text-[11.5px] text-neutral-400">{t("ChatGPT 앱의 Codex 설정에 나오는 모델 이름을 그대로 적어요. 모르면 비워 두세요.")}</p>}
        </div>
        <Seg k="notes" label={t("정리본 만들기")} />
        <Seg k="other" label={t("질문·시간 계산·계획 조정")} />
      </div>
    </div>
  );
}
