import { create } from "zustand";

/** 화면 문구에 쓸 지금 AI 이름 (ChatGPT / Claude). 서버 설정을 한 번 읽어 둔다 */
export const useAIName = create<{ provider: "claude" | "codex"; name: string }>(() => ({ provider: "claude", name: "Claude" }));
export const setAIProvider = (provider: "claude" | "codex") => useAIName.setState({ provider, name: provider === "codex" ? "ChatGPT" : "Claude" });
export const loadAIName = () => fetch("/api/ai?quick").then((r) => r.json()).then((j) => { if (j.provider) setAIProvider(j.provider); }).catch(() => {});
