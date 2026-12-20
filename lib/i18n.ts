// 화면 언어: 한국어 원문을 그대로 키로 쓰고, 영어일 때만 사전(lib/i18n/en*.ts)에서 바꾼다. 사전에 없으면 한국어로 보인다.
import { EN } from "./i18n/en";

export type Lang = "ko" | "en";
const KEY = "iterleaf-lang";

// 주소에 ?lang=en|ko가 있으면 그 언어로 연다 (README의 체험판 링크)
try {
  const q = new URLSearchParams(location.search).get("lang");
  if (q === "ko" || q === "en") localStorage.setItem("iterleaf-lang", q);
} catch { /* 서버 렌더링 중 */ }

/** 고른 적이 없으면 null (처음 화면에서 언어를 고르게 한다) */
export function chosenLang(): Lang | null {
  try { const v = localStorage.getItem(KEY); return v === "ko" || v === "en" ? v : null; } catch { return null; }
}
// 언어는 바꿀 때 새로고침하므로 처음 읽은 값을 그대로 쓴다
export const lang: Lang = typeof window === "undefined" ? "ko" : chosenLang() ?? "ko";
export const isEn = lang === "en";
/** 날짜·숫자 표기용 */
export const locale = isEn ? "en-US" : "ko-KR";

/** 한국어 문구를 지금 언어로. {이름} 자리는 v로 채운다: t("{n}시간", { n: 3 }) */
export function t(ko: string, v?: Record<string, string | number>): string {
  let s = isEn ? EN[ko] ?? ko : ko;
  if (v) for (const k in v) s = s.replaceAll(`{${k}}`, String(v[k]));
  return s;
}

/** 언어를 바꾸고 다시 연다. 서버가 있으면 AI 답 언어도 같이 바꾼다 */
export async function setLang(l: Lang, reload = true) {
  localStorage.setItem(KEY, l);
  if (location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname))
    await fetch("/api/ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "config", lang: l }) }).catch(() => {});
  if (reload) location.reload();
}
