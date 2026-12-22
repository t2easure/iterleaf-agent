import { create } from "zustand";
import { persist } from "zustand/middleware";
import type { Material } from "./types";
import { addDays, seoulToday } from "./scheduler";
import { nextReview } from "./review";

// 오른쪽 패널: 자료 보기 · 질문하기. 대화 글은 과목별로 이 브라우저에 남긴다(이미지는 저장하지 않음).
export type QuizQ = { q: string; choices: string[]; answer: number; why: string; page?: number; source?: string; picked?: number; hint?: string }; // hint: 정답 없이 떠올릴 개념·공식
export type ChatMsg = { role: "user" | "assistant"; text: string; images?: number; at: string; quiz?: QuizQ[]; mock?: { startedAt: number; endedAt?: number }; sheet?: boolean; check?: { units: string[] } }; // check: Agent가 준비한 맞춤 학습 점검
export type Memo = { id: string; subjectId: string; materialId: string; page: number; text: string; at: string };
export type Wrong = QuizQ & { id: string; subjectId: string; at: string; box?: number; due?: string }; // box·due: 간격 반복 (없으면 오늘 복습)
export type Retro = { subjectId: string; feel: number; note: string; planned: number; actual: number; at: string };
/** Mac 자동 저장·복원에 함께 넣는 공부 데이터 */
/** 계획 조정 대화. assistant의 text는 Claude 답 원문(JSON 포함). applied: 적용한 변경 수 */
export type PlanMsg = { role: "user" | "assistant"; text: string; at: string; applied?: number; error?: boolean };
export type SideData = { chats: Record<string, ChatMsg[]>; memos: Memo[]; wrong: Wrong[]; retros?: Retro[]; planChat?: PlanMsg[] };
type Side = {
  panel: "viewer" | null;
  sideW: number | null; // 자료 패널 폭(px), null이면 기본
  chatOpen: boolean;
  chatBox: { x: number; y: number; w: number; h: number } | null; // 질문 창 위치·크기 (null이면 왼쪽 아래)
  viewer: { material: Material; url: string; page?: number } | null;
  /** 마지막에 본 자료와 쪽 (오늘 화면의 '이어서 공부하기') */
  last: { materialId: string; page?: number; at: string } | null;
  /** 자료마다 마지막에 본 쪽 (주 자료를 그 쪽에서 이어서 열기) */
  pages: Record<string, number>;
  /** 한 번 연 자료의 PDF 칸: 닫거나 바꿔도 지우지 않아 보던 쪽이 유지된다 (base=blob 주소, src=현재 주소) */
  frames: Record<string, { material: Material; base: string; src: string; used: number }>;
  chatSubject: string | null;
  chats: Record<string, ChatMsg[]>;
  memos: Memo[];
  wrong: Wrong[];
  retros: Retro[];
  /** 오늘 푼 복습·퀴즈 수 (세 겹 링) */
  daily: { date: string; reviews: number; quiz: number };
  /** 과목마다 직전 퀴즈에서 고른 것: 범위(sel)·전체 범위·뺀 자료(off)·문제 수·시간 재기. 다음에 그대로 다시 골라 둔다 */
  quizPick: Record<string, { sel: string[]; whole: boolean; off: string[]; count: number; kind: "mock" | "quiz" }>;
  theme: "auto" | "light" | "night";
  planChat: PlanMsg[];
  planBusy: number | null; // 답을 기다리는 중이면 보낸 시각 (창을 닫아도 요청은 계속된다)
  planOpen: boolean;
  planUnread: boolean; // 창을 닫은 사이에 답이 왔는지
  focus: boolean;
  openNotes: string | null; // 왼쪽 바에서 누른 정리본: 그 과목의 정리본 만들기 패널을 연다
  openEst: string | null; // 왼쪽 바에서 누른 시간 계산: 그 과목의 시간 계산 창을 연다
  /** 다른 화면에서 질문 창에 맡기는 요청 (예: 기록 뒤 미니 퀴즈) */
  pendingAsk: { subjectId: string; mode: "chat" | "quiz" | "weak" | "mock" | "sheet"; text: string; count?: number; images?: string[]; moved?: string } | null;
  /** 자료에서 드래그한 글: 질문 창 입력칸 위에 인용으로 붙고, 내 질문을 덧붙여 보낸다 */
  quote: { subjectId: string; text: string; where: string } | null;
  /** 질문 창 첨부 이미지를 자료 패널의 '이미지 넣기'로 넘긴다 (data URL) */
  pendingInsert: string | null;
  /** PDF 쪽 위에 놓을 이미지 (자리를 고르는 중일 때만) */
  placing: string | null;
  show: (panel: Side["panel"]) => void;
  toggleChat: (open?: boolean) => void;
  view: (v: Side["viewer"]) => void;
  pickSubject: (id: string) => void;
  push: (subjectId: string, m: ChatMsg) => void;
  clear: (subjectId: string) => void;
  /** 메시지 하나 지우기. 질문을 지우면 그 질문의 답도 함께 (다음 질문부터 AI에게 보내지 않는다) */
  dropMsg: (subjectId: string, index: number) => void;
};

export const useSide = create<Side>()(
  persist(
    (set) => ({
      panel: null,
      sideW: null,
      chatOpen: false,
      chatBox: null,
      viewer: null,
      last: null,
      pages: {},
      frames: {},
      chatSubject: null,
      chats: {},
      memos: [],
      wrong: [],
      retros: [],
      daily: { date: "", reviews: 0, quiz: 0 },
      quizPick: {},
      theme: "auto",
      planChat: [],
      planBusy: null,
      planOpen: false,
      planUnread: false,
      focus: false,
      openNotes: null,
      openEst: null,
      pendingAsk: null,
      quote: null,
      pendingInsert: null,
      placing: null,
      show: (panel) => set({ panel }),
      toggleChat: (open) => set((s) => ({ chatOpen: open ?? !s.chatOpen })),
      view: (v) => set((s) => {
        if (!v) return { viewer: null, panel: null };
        const old = s.frames[v.material.id];
        const base = old?.base ?? v.url;
        // 쪽을 지정했을 때만 그 쪽으로 이동, 아니면 보던 상태 그대로
        const src = v.page ? `${base}#page=${v.page}` : old?.src ?? base;
        const frames = { ...s.frames, [v.material.id]: { material: v.material, base, src, used: Date.now() } };
        const ids = Object.keys(frames).sort((a, b) => frames[b].used - frames[a].used);
        for (const id of ids.slice(6)) { URL.revokeObjectURL(frames[id].base); delete frames[id]; } // 최근 6개만 살려 둔다
        const page = v.page ?? (s.last?.materialId === v.material.id ? s.last.page : undefined);
        return { frames, viewer: { material: v.material, url: src, page: v.page }, panel: "viewer", last: { materialId: v.material.id, page, at: new Date().toISOString() }, ...(page && { pages: { ...s.pages, [v.material.id]: page } }) };
      }),
      pickSubject: (chatSubject) => set({ chatSubject }),
      push: (id, m) => set((s) => ({ chats: { ...s.chats, [id]: [...(s.chats[id] ?? []), m] } })),
      clear: (id) => set((s) => ({ chats: { ...s.chats, [id]: [] } })),
      dropMsg: (id, index) => set((s) => {
        const list = s.chats[id] ?? [];
        let end = index + 1;
        if (list[index]?.role === "user") while (end < list.length && list[end].role === "assistant") end++;
        return { chats: { ...s.chats, [id]: [...list.slice(0, index), ...list.slice(end)] } };
      }),
    }),
    { name: "study-planner-chat", partialize: (s) => ({ last: s.last, pages: s.pages, chats: s.chats, chatSubject: s.chatSubject, chatBox: s.chatBox, sideW: s.sideW, memos: s.memos, wrong: s.wrong, retros: s.retros, daily: s.daily, quizPick: s.quizPick, theme: s.theme, planChat: s.planChat }) },
  ),
);

export const sideDataOf = (s: SideData): SideData => ({ chats: s.chats, memos: s.memos, wrong: s.wrong, retros: s.retros, planChat: s.planChat });

/** 퀴즈 한 문제에 답을 고른다. 틀리면 오답 노트에 넣고, 맞으면 같은 문제를 오답 노트에서 뺀다. */
const bump = (d: Side["daily"], k: "reviews" | "quiz") => {
  const today = seoulToday();
  const base = d.date === today ? d : { date: today, reviews: 0, quiz: 0 };
  return { ...base, [k]: base[k] + 1 };
};
/** 퀴즈 문제에 힌트를 붙여 둔다 (다시 열 때 또 묻지 않게) */
export function setQuizHint(subjectId: string, msgAt: string, qi: number, hint: string) {
  useSide.setState((s) => ({ chats: { ...s.chats, [subjectId]: (s.chats[subjectId] ?? []).map((m) => (m.at !== msgAt || !m.quiz ? m : { ...m, quiz: m.quiz.map((q, i) => (i === qi ? { ...q, hint } : q)) })) } }));
}

export function answerQuiz(subjectId: string, msgAt: string, qi: number, picked: number) {
  useSide.setState((s) => {
    const list = (s.chats[subjectId] ?? []).map((m) => {
      if (m.at !== msgAt || !m.quiz) return m;
      const quiz = m.quiz.map((q, i) => (i === qi ? { ...q, picked } : q));
      // 모의고사는 마지막 문제를 답한 순간을 끝난 시각으로
      const mock = m.mock && !m.mock.endedAt && quiz.every((q) => q.picked !== undefined) ? { ...m.mock, endedAt: Date.now() } : m.mock;
      return { ...m, quiz, mock };
    });
    const q = list.find((m) => m.at === msgAt)?.quiz?.[qi];
    let wrong = s.wrong;
    if (q) {
      // 바뀐 게 없으면 같은 배열을 그대로 둔다 (오답 노트를 보는 화면이 괜히 다시 그려지지 않게)
      if (wrong.some((w) => w.subjectId === subjectId && w.q === q.q)) wrong = wrong.filter((w) => !(w.subjectId === subjectId && w.q === q.q));
      if (picked !== q.answer) wrong = [...wrong, { ...q, picked, id: `${Date.now()}-${qi}`, subjectId, at: new Date().toISOString(), box: 0, due: addDays(seoulToday(), 1) }];
    }
    return { daily: bump(s.daily, "quiz"), chats: { ...s.chats, [subjectId]: list }, wrong };
  });
}

/** 오늘의 복습에서 답함: 맞히면 다음 간격으로(세 번 연속이면 오답 노트에서 뺌), 틀리면 내일 다시 */
export function reviewAnswer(id: string, picked: number, today: string) {
  useSide.setState((s) => ({ daily: bump(s.daily, "reviews") }));
  useSide.setState((s) => {
    const w = s.wrong.find((x) => x.id === id);
    if (!w) return {};
    const n = nextReview(w.box ?? 0, picked === w.answer, today);
    return { wrong: n ? s.wrong.map((x) => (x.id === id ? { ...x, ...n, picked } : x)) : s.wrong.filter((x) => x.id !== id) };
  });
}
