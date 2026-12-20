"use client";
import katex from "katex";
import { mathParts, scheduleTable, splitCells, texBlock, texParts, unflattenTables } from "@/lib/mdfix";
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import { createPortal } from "react-dom";
import { PdfView } from "./PdfView";
import { BrandLoader, Skeleton } from "./States";
import { useAIName } from "@/lib/aiClient";
import { useStore } from "@/lib/store";
import { answerQuiz, setQuizHint, useSide, type ChatMsg, type QuizQ } from "@/lib/side";
import { chapterStats, mockRanges, normName, rangeText } from "@/lib/review";
import { fmtClock } from "@/lib/format";
import { seoulToday } from "@/lib/scheduler";
import { loadBlob, openMaterial } from "@/lib/files";
import { deletePages, insertImagePage, parsePageDelete, placeImageOnPage, restoreLatest } from "@/lib/pdfEdit";
import { canMakeNotes, importNote, listNoteJobs } from "@/lib/notes";
import { syncFiles } from "@/lib/sync";
import type { Material } from "@/lib/types";
import { Dot, Icon, Segmented, Sheet, ui } from "./ui";
import { t, isEn } from "@/lib/i18n";

const EXT: Record<string, string> = { "application/pdf": ".pdf", "text/html": ".html", "text/plain": ".txt", "text/markdown": ".md" };
/** Claude가 읽을 파일 이름: 원래 파일명, 없으면 제목+확장자 */
const pdfOf = (m: Material) => (m.mimeType ?? "").includes("pdf") || /\.pdf$/i.test(m.fileName ?? "");
const fileNameOf = (m: Material) => m.fileName || m.title + (EXT[m.mimeType ?? ""] ?? "");

/** 오른쪽 패널: 자료 보기 (Claude 채팅처럼 본문 옆에 나란히) */
export default function SidePanel() {
  const { panel, show, sideW, frames } = useSide(useShallow((s) => ({ panel: s.panel, show: s.show, sideW: s.sideW, frames: s.frames })));
  if (!panel && !Object.keys(frames).length) return null;
  // 왼쪽 가장자리를 끌어 폭을 바꾼다 (본문은 최소 360px 남김)
  const resize = (e: React.PointerEvent) => {
    e.preventDefault();
    const aside = (e.currentTarget as HTMLElement).parentElement!;
    const sx = e.clientX, sw = aside.getBoundingClientRect().width;
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const frames = [...document.querySelectorAll("iframe")];
    frames.forEach((f) => (f.style.pointerEvents = "none"));
    const move = (ev: PointerEvent) => useSide.setState({ sideW: Math.round(Math.min(Math.max(sw - (ev.clientX - sx), 360), innerWidth - 228 - 380)) });
    const up = () => {
      frames.forEach((f) => (f.style.pointerEvents = ""));
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };
  return (
    <aside aria-label={t("자료 패널")}
      aria-hidden={!panel} className={`${panel ? "animate-slide" : "invisible pointer-events-none"} fixed inset-0 z-50 flex flex-col bg-paper lg:inset-y-2.5 lg:left-auto lg:right-2.5 lg:z-30 lg:w-[var(--side)] lg:rounded-[20px] lg:shadow-panel`}>
      <div onPointerDown={resize} role="separator" aria-orientation="vertical" aria-label={t("자료 패널 폭 조절")} title={t("끌어서 자료 패널 넓히기")}
        className="group absolute inset-y-0 -left-2 z-10 hidden w-4 cursor-ew-resize lg:block">
        <span className="absolute inset-y-[45%] left-[5px] w-1.5 rounded-full bg-neutral-300 transition-colors group-hover:bg-accent" />
      </div>
      <div className="flex items-center gap-2 px-5 pb-2 pt-4">
        <p className="text-[14px] font-semibold">{t("자료")}</p>
        {sideW && <button className={`${ui.ghost} h-7 text-[12.5px]`} onClick={() => useSide.setState({ sideW: null })}>{t("기본 폭")}</button>}
        <button className={`${ui.icon} ml-auto`} onClick={() => show(null)} aria-label={t("자료 패널 닫기")}><Icon name="x" className="h-4 w-4" /></button>
      </div>
      <Viewer />
    </aside>
  );
}

const MIN_W = 340, MIN_H = 380;
type Box = { x: number; y: number; w: number; h: number };
/** 질문 창: 화면 위에 떠 있는 카드. 머리를 잡고 끌어 옮기고, 오른쪽 아래 모서리로 크기를 바꾼다. */
export function ChatWindow({ defaultSubject }: { defaultSubject?: string | null }) {
  const { chatOpen, chatBox, toggleChat } = useSide(useShallow((s) => ({ chatOpen: s.chatOpen, chatBox: s.chatBox, toggleChat: s.toggleChat })));
  const [box, setBox] = useState(chatBox);
  useEffect(() => { setBox(chatBox); }, [chatBox]);
  const fit = (b: { x: number; y: number; w: number; h: number }) => {
    const w = Math.min(Math.max(b.w, MIN_W), innerWidth - 16), h = Math.min(Math.max(b.h, MIN_H), innerHeight - 16);
    return { w, h, x: Math.min(Math.max(b.x, 8), innerWidth - w - 8), y: Math.min(Math.max(b.y, 8), innerHeight - h - 8) };
  };
  // 창 크기가 바뀌어도 화면 밖으로 나가지 않게
  useEffect(() => {
    const on = () => setBox((b) => (b ? fit(b) : b));
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  if (!chatOpen) return null;
  const cur = box ?? fit({ x: innerWidth >= 1024 ? 240 : 8, y: innerHeight, w: 420, h: Math.min(600, innerHeight - 40) });

  const drag = (mode: "move" | "size") => (e: React.PointerEvent) => {
    if (mode === "move" && (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    const sx = e.clientX, sy = e.clientY, start = cur;
    let last = start;
    // 끄는 동안 PDF(iframe) 위를 지나도 움직임을 놓치지 않게 포인터를 붙잡는다
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    const frames = [...document.querySelectorAll("iframe")];
    frames.forEach((f) => (f.style.pointerEvents = "none")); // PDF(iframe)가 마우스를 가져가지 않게
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      last = fit(mode === "move" ? { ...start, x: start.x + dx, y: start.y + dy } : { ...start, w: start.w + dx, h: start.h + dy });
      setBox(last);
    };
    const up = () => {
      frames.forEach((f) => (f.style.pointerEvents = ""));
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      useSide.setState({ chatBox: last });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
  };

  return (
    <section aria-label={t("질문하기 창")} style={{ left: cur.x, top: cur.y, width: cur.w, height: cur.h, backgroundColor: "var(--float, var(--color-paper))" }}
      className="chat-float animate-fade fixed z-[45] flex flex-col overflow-hidden rounded-2xl shadow-[0_18px_50px_-8px_rgba(20,20,40,.28),0_0_0_1px_rgba(20,20,40,.08)]">
      <div onPointerDown={drag("move")} className="flex cursor-grab select-none items-center gap-2 px-4 pb-1.5 pt-3 active:cursor-grabbing" title={t("끌어서 옮기기")}>
        <Icon name="chat" className="h-4 w-4 text-accent" />
        <p className="text-[14px] font-semibold">{t("질문하기")}</p>
        <button className={`${ui.icon} ml-auto h-7 w-7`} onClick={() => toggleChat(false)} aria-label={t("질문 창 닫기")}><Icon name="x" className="h-4 w-4" /></button>
      </div>
      <Chat defaultSubject={defaultSubject} box={cur} />
      <div onPointerDown={drag("size")} aria-hidden="true" title={t("끌어서 크기 바꾸기")}
        className="absolute bottom-1 right-1 h-4 w-4 cursor-nwse-resize bg-[linear-gradient(135deg,transparent_55%,#c9c3b8_55%,#c9c3b8_62%,transparent_62%,transparent_75%,#c9c3b8_75%,#c9c3b8_82%,transparent_82%)]" />
    </section>
  );
}

/** 자료에서 고른 글을 그 과목 질문 창 입력칸 위에 인용으로 붙인다 (내 질문을 덧붙여 보낸다) */
function askAbout(subjectId: string, passage: string, where: string) {
  useSide.setState({ chatSubject: subjectId, chatOpen: true, quote: { subjectId, text: passage.trim().slice(0, 1500), where } });
}

/** 안에서 글을 드래그하면 그 위에 '물어보기' 버튼을 띄운다 (AI 답변을 다시 물어볼 때) */
export function SelectAsk({ onAsk, className = "", children }: { onAsk: (text: string) => void; className?: string; children: ReactNode }) {
  const aiName = useAIName((s) => s.name);
  const box = useRef<HTMLDivElement>(null);
  const [sel, setSel] = useState<{ text: string; x: number; y: number } | null>(null);
  const check = () => setTimeout(() => {
    const s = window.getSelection(), text = s?.toString().trim() ?? "", el = box.current;
    if (!text || !s?.rangeCount || !el || !el.contains(s.getRangeAt(0).commonAncestorContainer)) return setSel(null);
    const r = s.getRangeAt(0).getBoundingClientRect(), host = el.getBoundingClientRect();
    setSel({ text, x: r.left - host.left + r.width / 2, y: r.top - host.top });
  }, 0);
  return (
    <div ref={box} className={`relative ${className}`} onMouseUp={check} onKeyUp={check}>
      {children}
      {sel && (
        <button className="animate-pop absolute z-20 flex -translate-x-1/2 -translate-y-full items-center gap-1.5 whitespace-nowrap rounded-full bg-neutral-900 px-3 py-1.5 text-[12.5px] font-semibold text-white shadow-pop"
          style={{ left: sel.x, top: sel.y - 8 }} onMouseDown={(e) => e.preventDefault()} onMouseUp={(e) => e.stopPropagation()}
          onClick={() => { onAsk(sel.text); setSel(null); window.getSelection()?.removeAllRanges(); }}>
          <Icon name="chat" className="h-3.5 w-3.5" />{t("{ai}에게 물어보기", { ai: aiName })}
        </button>
      )}
    </div>
  );
}

function Viewer() {
  const [loaded, setLoaded] = useState<Record<string, boolean>>({}); // 자료별로 다 불러왔는지
  const [sel, setSel] = useState<{ text: string; x: number; y: number } | null>(null); // 정리본에서 드래그한 글
  const [pdfFail, setPdfFail] = useState<Record<string, boolean>>({}); // 앱이 못 그린 PDF는 브라우저 기본 뷰어로
  const [selPage, setSelPage] = useState<number | undefined>(undefined);
  const aiName = useAIName((s) => s.name);
  const { viewer, frames } = useSide(useShallow((s) => ({ viewer: s.viewer, frames: s.frames })));
  const { materials, subjects } = useStore();
  // 이미지를 PDF 쪽 위에 놓기: 끌어서 칸을 고르면(그냥 누르면 그 자리 가운데) 그 쪽에 그려 넣는다
  const placing = useSide((s) => s.placing);
  const host = useRef<HTMLDivElement>(null);
  const drag0 = useRef<{ pg: HTMLElement; x: number; y: number } | null>(null);
  const [box, setBox] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [placeMsg, setPlaceMsg] = useState("");
  useEffect(() => { if (!placeMsg || placeMsg === t("넣는 중…")) return; const id = setTimeout(() => setPlaceMsg(""), 6000); return () => clearTimeout(id); }, [placeMsg]);
  useEffect(() => {
    if (!placing) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { useSide.setState({ placing: null }); setBox(null); drag0.current = null; } };
    addEventListener("keydown", esc);
    return () => removeEventListener("keydown", esc);
  }, [placing]);
  if (!viewer) {
    const files = materials.filter((m) => m.type === "file");
    return (
      <div className="flex-1 overflow-y-auto px-4 pb-4">
        <p className="mb-3 mt-1 text-[13px] text-neutral-500">{t("열 자료를 고르세요. 과목 화면의 자료 버튼을 눌러도 여기 열려요.")}</p>
        {subjects.filter((s) => !s.archivedAt).map((s) => { // 지난 학기 과목 자료는 과목 화면의 자료함에서 연다
          const ms = files.filter((m) => m.subjectId === s.id);
          if (!ms.length) return null;
          return (
            <div key={s.id} className="mb-4">
              <p className="mb-1 flex items-center gap-2 text-[12.5px] font-semibold text-neutral-500"><Dot color={s.color} />{s.shortName}</p>
              {ms.map((m) => (
                <button key={m.id} onClick={() => openMaterial(m)} className="flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-[14px] hover:bg-neutral-100">
                  <Icon name="file" className="h-4 w-4 shrink-0 text-neutral-400" /><span className="truncate">{m.title}</span>
                </button>
              ))}
            </div>
          );
        })}
        {!files.length && <p className="text-[14px] text-neutral-500">{t("아직 올린 자료가 없어요.")}</p>}
      </div>
    );
  }
  const m = viewer.material;
  const siblings = materials.filter((x) => x.subjectId === m.subjectId && x.type === "file");
  return (
    <div className="flex min-h-0 flex-1 flex-col px-3 pb-3">
      <div className="mb-2 flex items-center gap-2 px-1">
        <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none]" role="tablist" aria-label={t("자료 바꾸기")}>
          {siblings.map((x) => (
            <button key={x.id} role="tab" aria-selected={x.id === m.id} onClick={() => x.id !== m.id && openMaterial(x)} title={x.title}
              className={`flex h-8 max-w-[220px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-[13px] font-medium transition-colors ${x.id === m.id ? "bg-neutral-900 text-white" : "text-neutral-600 hover:bg-neutral-100"}`}>
              <Icon name="file" className="h-3.5 w-3.5 shrink-0 opacity-70" /><span className="truncate">{x.title}</span>
            </button>
          ))}
        </div>
        {viewer.page && <span key={viewer.page} className="animate-pop shrink-0 rounded-md bg-accent-soft px-2 py-0.5 text-[12.5px] font-semibold tabular-nums text-accent-strong">p.{viewer.page}</span>}
        <button className={`${ui.ghost} shrink-0`} onClick={() => openMaterial(m, viewer.page, true)} title={t("새 탭으로 열기")}><Icon name="external" className="h-4 w-4" />{t("새 탭")}</button>
      </div>
      <div className="flex flex-wrap items-start gap-x-1">
        <MemoBar material={m} page={viewer.page} />
        {pdfOf(m) && <ImageInsert material={m} page={viewer.page} />}
        {(pdfOf(m) || (m.noteId && /html/.test(m.mimeType ?? ""))) && <AiEdit material={m} page={viewer.page} />}
      </div>
      {/* PDF는 브라우저 내장 뷰어(샌드박스 불가), 정리본 HTML 등은 스크립트 없이 */}
      <div ref={host} className={`relative min-h-0 flex-1 ${placing ? "select-none [&_*]:!cursor-crosshair" : ""}`}
        onPointerDownCapture={(e) => {
          if (!placing || !pdfOf(m) || pdfFail[m.id]) return;
          const pg = document.elementsFromPoint(e.clientX, e.clientY).map((x) => x.closest<HTMLElement>("[data-page]")).find(Boolean);
          if (!pg) return;
          e.preventDefault(); e.stopPropagation();
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag0.current = { pg, x: e.clientX, y: e.clientY };
          setBox({ x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY });
        }}
        onPointerMove={(e) => { if (drag0.current) setBox((b) => b && { ...b, x1: e.clientX, y1: e.clientY }); }}
        onPointerUp={async (e) => {
          const d = drag0.current;
          if (!d || !placing) return;
          drag0.current = null; setBox(null);
          const r = d.pg.getBoundingClientRect();
          const clamp = (v: number) => Math.min(1, Math.max(0, v));
          const moved = Math.abs(e.clientX - d.x) > 12 && Math.abs(e.clientY - d.y) > 12;
          // 끌지 않고 누르기만 하면: 누른 자리를 가운데로 쪽 너비 절반 크기
          const fx = moved ? clamp((Math.min(d.x, e.clientX) - r.left) / r.width) : clamp((d.x - r.left) / r.width - 0.25);
          const fy = moved ? clamp((Math.min(d.y, e.clientY) - r.top) / r.height) : clamp((d.y - r.top) / r.height - 0.15);
          const rect = moved
            ? { x: fx, y: fy, w: Math.min(1 - fx, Math.abs(e.clientX - d.x) / r.width), h: Math.min(1 - fy, Math.abs(e.clientY - d.y) / r.height) }
            : { x: Math.min(fx, 0.5), y: Math.min(fy, 0.7), w: 0.5, h: 0.3 };
          const pageNo = Number(d.pg.dataset.page);
          setPlaceMsg(t("넣는 중…"));
          try {
            await placeImageOnPage(m, pageNo, rect, await (await fetch(placing)).blob());
            useSide.setState({ placing: null });
            setPlaceMsg(t("p.{n}에 넣었어요. 원본은 백업해 뒀어요.", { n: pageNo }));
            openMaterial(m, pageNo);
          } catch (err) { setPlaceMsg(t("넣지 못했어요: {err}", { err: err instanceof Error ? err.message : String(err) })); }
        }}>
        {placing && (
          <div className="absolute inset-x-3 top-3 z-30 flex items-center gap-2 rounded-xl bg-neutral-900/90 px-3 py-2 text-[12.5px] text-white shadow-pop">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={placing} alt="" className="h-7 w-7 rounded object-cover" />
            <span className="min-w-0 flex-1">{pdfOf(m) && !pdfFail[m.id] ? t("이미지를 놓을 자리를 PDF 위에서 끌어서 고르세요. 누르기만 하면 그 자리에 놓아요. (Esc 취소)") : t("이 자료에는 쪽 위에 놓을 수 없어요. 앱이 그리는 PDF에서만 돼요.")}</span>
            <button className="rounded-md px-2 py-1 font-semibold hover:bg-white/15" onClick={() => useSide.setState({ placing: null })}>{t("취소")}</button>
          </div>
        )}
        {box && host.current && (() => {
          const hr = host.current.getBoundingClientRect();
          return <span aria-hidden="true" className="pointer-events-none absolute z-30 rounded-md bg-accent/10 bg-contain bg-center bg-no-repeat shadow-[inset_0_0_0_2px_var(--color-accent)]"
            style={{ left: Math.min(box.x0, box.x1) - hr.left, top: Math.min(box.y0, box.y1) - hr.top, width: Math.abs(box.x1 - box.x0), height: Math.abs(box.y1 - box.y0), backgroundImage: placing ? `url(${placing})` : undefined }} />;
        })()}
        {placeMsg && !placing && <p role="status" onClick={() => setPlaceMsg("")} className="animate-fade absolute inset-x-3 bottom-3 z-30 rounded-lg bg-neutral-900/90 px-3 py-2 text-[12.5px] text-white">{placeMsg}</p>}
        {/* 불러오는 동안: 자리 잡기와 Iterleaf 로딩 */}
        {!loaded[m.id] && (
          <div className="absolute inset-0 z-10 flex flex-col gap-5 rounded-xl bg-paper p-6 shadow-soft">
            <BrandLoader size={32} label={t("{title} 여는 중", { title: m.title })} />
            <Skeleton lines={5} />
          </div>
        )}
        {Object.values(frames).map((f) => {
          const on = f.material.id === m.id;
          const isPdf = (f.material.mimeType ?? "").includes("pdf") || /\.pdf$/i.test(f.material.fileName ?? "");
          // PDF는 앱이 직접 그린다 (드래그한 글을 물어볼 수 있게). 못 그리면 브라우저 기본 뷰어로
          if (isPdf && !pdfFail[f.material.id]) return (
            <div key={f.material.id} aria-hidden={!on} className={`absolute inset-0 transition-[opacity,transform] duration-[var(--dur-m)] ease-[var(--ease-out)] ${on ? "translate-x-0 opacity-100" : "invisible translate-x-3 opacity-0"}`}>
              <PdfView url={f.base} page={on ? viewer.page : undefined} title={f.material.title}
                onLoad={() => setLoaded((x) => ({ ...x, [f.material.id]: true }))}
                onFail={() => setPdfFail((x) => ({ ...x, [f.material.id]: true }))}
                onPage={(p) => on && useSide.setState((s) => ({ last: { materialId: f.material.id, page: p, at: new Date().toISOString() }, pages: { ...s.pages, [f.material.id]: p } }))}
                onSelect={(v) => { setSel(v && { text: v.text, x: v.x, y: v.y }); setSelPage(v?.page); }} />
            </div>
          );
          // 자료를 바꾸면 새 자료가 살짝 옆에서 들어온다
          return <iframe key={f.material.id} src={f.src} title={f.material.title} aria-hidden={!on} tabIndex={on ? 0 : -1} onLoad={() => setLoaded((x) => ({ ...x, [f.material.id]: true }))}
            className={`absolute inset-0 h-full w-full rounded-xl bg-white shadow-soft transition-[opacity,transform] duration-[var(--dur-m)] ease-[var(--ease-out)] ${on ? "translate-x-0 opacity-100" : "invisible translate-x-3 opacity-0"}`}
            {...(!isPdf && { sandbox: "allow-popups allow-modals allow-same-origin" })}
            ref={(el) => {
              // 정리본(HTML): 드래그하면 고른 글 위에 '물어보기' 버튼을 띄운다 (스크립트는 여전히 막혀 있다)
              if (!el || isPdf || (el as HTMLIFrameElement & { _sel?: boolean })._sel) return;
              (el as HTMLIFrameElement & { _sel?: boolean })._sel = true;
              const hook = () => {
                const doc = el.contentDocument;
                if (!doc) return;
                doc.addEventListener("mouseup", () => setTimeout(() => {
                  const s = doc.getSelection(), t = s?.toString().trim() ?? "";
                  if (!t || !s?.rangeCount) return setSel(null);
                  const r = s.getRangeAt(0).getBoundingClientRect(), box = el.getBoundingClientRect(), host = el.parentElement!.getBoundingClientRect();
                  setSel({ text: t, x: box.left - host.left + r.left + r.width / 2, y: box.top - host.top + r.top });
                }, 0));
                doc.addEventListener("mousedown", () => setSel(null));
                doc.addEventListener("scroll", () => setSel(null), true);
              };
              el.addEventListener("load", hook);
              hook();
            }} />;
        })}
        {sel && (
          <button className="animate-pop absolute z-20 flex -translate-x-1/2 -translate-y-full items-center gap-1.5 whitespace-nowrap rounded-full bg-neutral-900 px-3 py-1.5 text-[12.5px] font-semibold text-white shadow-pop"
            style={{ left: sel.x, top: sel.y - 8 }} onMouseDown={(e) => e.preventDefault()}
            onClick={() => { const pg = selPage ?? viewer.page; askAbout(m.subjectId, sel.text, `'${m.title}'${pg ? ` p.${pg}` : ""}`); setSel(null); window.getSelection()?.removeAllRanges(); }}>
            <Icon name="chat" className="h-3.5 w-3.5" />{t("{ai}에게 물어보기", { ai: aiName })}
          </button>
        )}
      </div>
    </div>
  );
}

const readImage = (f: File) => new Promise<string>((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = no; r.readAsDataURL(f); });

function Chat({ defaultSubject, box: winBox }: { defaultSubject?: string | null; box?: Box }) {
  const aiName = useAIName((s) => s.name);
  const { subjects, materials, tasks, logs } = useStore();
  const { chats, chatSubject, pickSubject, push, clear, viewer } = useSide(useShallow((s) => ({ chats: s.chats, chatSubject: s.chatSubject, pickSubject: s.pickSubject, push: s.push, clear: s.clear, viewer: s.viewer })));
  const sid = chatSubject && subjects.some((s) => s.id === chatSubject) ? chatSubject : defaultSubject ?? viewer?.material.subjectId ?? subjects[0]?.id;
  const subject = subjects.find((s) => s.id === sid);
  const msgs = (sid && chats[sid]) || [];
  const [text, setText] = useState("");
  const quoteAll = useSide((s) => s.quote);
  const quote = quoteAll && quoteAll.subjectId === sid ? quoteAll : null;
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { if (quote) input.current?.focus(); }, [quote]);
  const [images, setImages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [quizOpen, setQuizOpen] = useState<string | null>(null); // 큰 창으로 연 퀴즈 (메시지 at)
  const [err, setErr] = useState("");
  const end = useRef<HTMLDivElement>(null);
  // 새 질문·답이 오면 내가 보낸 마지막 질문이 창 맨 위에 오도록 부드럽게 올린다 (답 끝까지 끌어내리지 않는다).
  // 답이 짧아 그만큼 올라갈 수 없으면 아래에 빈 자리를 둔다
  const box = useRef<HTMLDivElement>(null);
  const [pad, setPad] = useState(0);
  const [jump, setJump] = useState(0);
  const lastQ = () => [...(box.current?.querySelectorAll<HTMLElement>("[data-q]") ?? [])].at(-1);
  useEffect(() => {
    const el = box.current, q = lastQ();
    if (!el || !q || !end.current) return void setPad(0);
    setPad(Math.max(0, el.clientHeight - (end.current.getBoundingClientRect().top - q.getBoundingClientRect().top) - 24));
    setJump((x) => x + 1);
  }, [msgs.length, busy, sid]);
  useEffect(() => {
    const el = box.current, q = lastQ();
    if (el && q) el.scrollTo({ top: el.scrollTop + q.getBoundingClientRect().top - el.getBoundingClientRect().top - 8, behavior: jump > 1 ? "smooth" : "auto" });
  }, [jump]);

  const addFiles = async (fs: Iterable<File>) => {
    const add = await Promise.all([...fs].filter((f) => f.type.startsWith("image/")).map(readImage));
    if (add.length) setImages((v) => [...v, ...add].slice(0, 6));
  };
  const files = materials.filter((m) => m.subjectId === sid && m.type === "file");
  // 답변 속 "p.23"을 누르면: 같은 줄에 이름이 나온 자료 → 보고 있는 자료 → 과목 첫 자료 순으로 그 쪽을 연다
  const citeNow = (page: number, line: string) => {
    const l = normName(line);
    const m = files.find((f) => l.includes(normName(f.fileName || f.title)) || l.includes(normName(f.title)))
      ?? (viewer?.material.subjectId === sid ? viewer.material : files[0]);
    if (m) openMaterial(m, page);
  };
  // 늘 같은 함수로 넘겨야 답변·퀴즈가 다시 그려지지 않는다 (안에서는 최신 것을 부른다)
  const citeRef = useRef(citeNow);
  useEffect(() => { citeRef.current = citeNow; });
  const cite = useCallback((page: number, line: string) => citeRef.current(page, line), []);
  const citeFromQuiz = useCallback((page: number, line: string) => { setQuizOpen(null); citeRef.current(page, line); }, []);
  const closeQuiz = useCallback(() => setQuizOpen(null), []);

  const send = () => ask("chat");
  // 다른 화면이 맡긴 요청: 그 과목 창이 열리면 바로 보낸다
  const pending = useSide((s) => s.pendingAsk);
  useEffect(() => {
    if (!pending || pending.subjectId !== sid || busy) return;
    useSide.setState({ pendingAsk: null });
    if (pending.mode === "mock" && !pending.text) return openMock(true); // 모의고사는 범위부터 묻는다 (시험 전날 카드에서 오면 전체 범위를 골라 둠)
    // 다른 과목 창에서 옮겨 온 질문이면 어디서 왔는지 한 줄 남기고 다시 묻는다
    if (pending.moved) push(pending.subjectId, { role: "assistant", text: t("'{from}' 창에서 물어본 내용이 이 과목 것이라 여기로 옮겨 왔어요.", { from: pending.moved }), at: new Date().toISOString() });
    ask(pending.mode, { text: pending.text, count: pending.count, images: pending.images, moved: pending.moved });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, sid, busy]);
  /** chat: 질문 / quiz: 입력 칸 글을 범위로 퀴즈 5문제 / weak: 약점 노트 */
  const ask = async (mode: "chat" | "quiz" | "weak" | "mock" | "sheet", override?: { text: string; count?: number; label?: string; images?: string[]; moved?: string; mats?: string[] }) => {
    // 인용이 붙어 있으면: 「인용」 + 어디서 + 내 질문 (질문이 없으면 쉽게 설명해 달라고)
    const useQuote = mode === "chat" && !override && quote;
    const q = override ? override.text : useQuote
      ? `「${quote.text}」\n\n${text.trim() ? `${t("{where}에 있는 부분이에요.", { where: quote.where })} ${text.trim()}` : t("{where}에 있는 이 부분을 시험공부하는 사람이 이해하기 쉽게 설명해 줘.", { where: quote.where })}`
      : text.trim();
    if (!subject || busy || (mode === "chat" && !q)) return;
    if (useQuote) useSide.setState({ quote: null });
    const label = override?.label ?? (mode === "quiz" ? t("퀴즈 {n}문제", { n: override?.count ?? 5 }) + (q ? `: ${q}` : "") : mode === "mock" ? t("모의고사 {n}문제", { n: override?.count ?? 15 }) : mode === "sheet" ? t("시험 전 한 장 요약 만들어 줘") : mode === "weak" ? t("약점 노트 만들어 줘") : q);
    const imgs = mode === "chat" ? override?.images ?? images : []; if (mode === "chat" && !override?.images) setImages([]);
    const mine: ChatMsg = { role: "user", text: label, images: imgs.length || undefined, at: new Date().toISOString() };
    push(subject.id, mine);
    if (!override) setText("");
    setErr(""); setBusy(true);
    const st = useSide.getState();
    try {
      await syncFiles(); // 이 Mac 폴더에 아직 없는 자료를 먼저 올린다
      const r = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          subject: subject.name,
          mode,
          count: override?.count ?? (mode === "mock" ? 15 : undefined),
          materials: (override?.mats ? files.filter((m) => override.mats!.includes(m.id)) : files).map((m) => ({ id: m.id, name: fileNameOf(m) })), // 퀴즈는 고른 자료만
          messages: mode === "quiz" || mode === "mock" || mode === "sheet" ? [{ role: "user", text: q }] : [...msgs, ...(mode === "chat" ? [mine] : [])].filter((m) => !m.quiz).map(({ role, text }) => ({ role, text })),
          images: imgs,
          viewing: viewer && viewer.material.subjectId === subject.id ? { name: fileNameOf(viewer.material), page: viewer.page } : undefined,
          memos: st.memos.filter((m) => m.subjectId === subject.id).map((m) => ({ name: fileNameOf(materials.find((x) => x.id === m.materialId) ?? ({ title: "자료" } as Material)), page: m.page, text: m.text })),
          wrong: st.wrong.filter((w) => w.subjectId === subject.id).map(({ q, why, page }) => ({ q, why, page })),
          others: override?.moved ? undefined : subjects.filter((s) => s.id !== subject.id && !s.archivedAt).map((s) => ({ id: s.id, name: s.name })), // 한 번 옮긴 질문은 다시 옮기지 않는다
        }),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || t("실패"));
      if (j.moveTo && subjects.some((s) => s.id === j.moveTo)) {
        // 다른 과목 질문: 이 창에서 빼고 그 과목 창으로 넘어가 그 과목 자료로 다시 묻는다
        useSide.setState((s) => ({ chats: { ...s.chats, [subject.id]: (s.chats[subject.id] ?? []).filter((m) => m !== mine) }, chatSubject: j.moveTo, pendingAsk: { subjectId: j.moveTo, mode, text: q, count: override?.count, images: imgs, moved: subject.shortName } }));
        return;
      }
      const at = new Date().toISOString();
      if (j.quiz && override?.count && j.quiz.length > override.count) j.quiz = j.quiz.slice(0, override.count); // 고른 문제 수보다 많이 오면 자른다
      push(subject.id, j.quiz
        ? { role: "assistant", text: mode === "mock" ? t("모의고사 {n}문제", { n: j.quiz.length }) : t("퀴즈 {n}문제", { n: j.quiz.length }), quiz: j.quiz, at, ...(mode === "mock" && { mock: { startedAt: Date.now() } }) }
        : { role: "assistant", text: j.text, at, ...(mode === "sheet" && { sheet: true }) });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      if (mode === "chat") { setText(q); setImages(imgs); } // 다시 보낼 수 있게 되돌린다
      useSide.setState((s) => ({ chats: { ...s.chats, [subject.id]: (s.chats[subject.id] ?? []).filter((m) => m !== mine) } }));
    } finally {
      setBusy(false);
    }
  };
  // 모의고사 범위: 공부한 곳까지 미리 고르고, 진행 중인 항목은 본 쪽까지만
  // 퀴즈(kind: quiz)도 같은 범위 고르기를 쓴다
  const [review, setReview] = useState(false); // 복습 묶음 (틀린 문제·약점 노트·한 장 요약)
  // off: 문제를 내지 않을 자료 / kept: 지난번에 고른 그대로 열었는지
  const [mock, setMock] = useState<null | { kind: "mock" | "quiz"; sel: string[]; whole: boolean; extra: string; count: number; off: string[]; kept: boolean }>(null);
  const ranges = sid ? mockRanges(tasks, logs, materials, sid) : [];
  const openMock = (whole = false, kind: "mock" | "quiz" = "mock") => {
    const studied = ranges.filter((r) => r.studied).map((r) => r.id);
    // 직전 퀴즈에서 고른 범위·자료·문제 수를 그대로 다시 골라 둔다 (그사이 없어진 항목은 뺀다)
    const last = sid ? useSide.getState().quizPick[sid] : undefined;
    const off = (last?.off ?? []).filter((id) => files.some((f) => f.id === id));
    const sel = (last?.sel ?? []).filter((id) => ranges.some((r) => r.id === id));
    // 시험 전날 카드에서 오면(whole) 전체 범위 모의고사로 연다. 자료 선택만 지난번 그대로
    if (!last || whole || (!last.whole && !sel.length)) return setMock({ kind, sel: studied, whole, extra: "", count: kind === "quiz" ? 5 : 15, off, kept: false });
    setMock({ kind: last.kind, sel, whole: last.whole, extra: "", count: last.count, off, kept: true });
  };
  useEffect(() => { setMock(null); setReview(false); }, [sid]); // 과목을 바꾸면 범위도 다시 고른다
  // 시작할 수 있는지: 문제 수가 있고, 범위(또는 직접 쓴 범위)와 자료가 하나라도 골라져 있을 때
  const canStart = !!mock && !busy && mock.count > 0 && (mock.whole || mock.sel.length > 0 || !!mock.extra.trim()) && !(files.length > 0 && mock.off.length >= files.length);
  const startMock = () => {
    if (!mock || !canStart) return;
    const rows = ranges.filter((r) => mock.sel.includes(r.id));
    const extra = mock.extra.trim();
    const q = mock.whole ? extra : [...rows.map(rangeText), extra].filter(Boolean).join("; ");
    const short = mock.whole ? t("전체 범위") : rows.length ? rows.slice(0, 2).map((r) => r.title).join(", ") + (rows.length > 2 ? t(" 외 {n}개", { n: rows.length - 2 }) : "") : extra;
    const use = files.filter((f) => !mock.off.includes(f.id));
    const from = mock.off.length ? ` · ${use.length === 1 ? use[0].title : t("자료 {n}개", { n: use.length })}` : ""; // 자료를 골라 냈으면 어디서 냈는지도 남긴다
    if (sid) useSide.setState((st) => ({ quizPick: { ...st.quizPick, [sid]: { sel: mock.sel, whole: mock.whole, off: mock.off, count: mock.count, kind: mock.kind } } }));
    setMock(null);
    ask(mock.kind, { text: q, count: mock.count, label: `${t(mock.kind === "quiz" ? "퀴즈 {n}문제" : "모의고사 {n}문제", { n: mock.count })} · ${short}${from}`, mats: mock.off.length ? use.map((f) => f.id) : undefined });
  };
  const wrongAll = useSide((s) => s.wrong); // 선택자 안에서 filter하면 매번 새 배열이라 무한 렌더
  const wrongHere = wrongAll.filter((w) => w.subjectId === sid);
  /** 틀린 문제를 다시 풀기: 답을 지운 퀴즈로 대화에 넣는다 */
  const retry = () => {
    if (!sid || !wrongHere.length) return;
    push(sid, { role: "assistant", text: t("틀린 문제 다시 풀기 {n}개", { n: wrongHere.length }), quiz: wrongHere.map(({ q, choices, answer, why, page, source }) => ({ q, choices, answer, why, page, source })), at: new Date().toISOString() });
  };

  if (!canMakeNotes()) return <p className="px-5 py-4 text-[14px] text-neutral-600">{t("질문하기는 이 Mac에서 연 앱(http://127.0.0.1:3000)에서만 쓸 수 있어요.")}</p>;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-1.5 px-4 pb-2">
        {subjects.filter((s) => !s.archivedAt || s.id === sid).map((s) => (
          <button key={s.id} onClick={() => pickSubject(s.id)} aria-pressed={s.id === sid}
            className={`flex h-7 items-center gap-1.5 rounded-full px-2.5 text-[13px] font-medium ${s.id === sid ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200"}`}>
            <Dot color={s.color} className="h-2 w-2" />{s.shortName}
          </button>
        ))}
        {msgs.length > 0 && <button className={`${ui.ghost} ml-auto h-7 text-[12.5px]`} onClick={() => sid && confirm(t("이 과목 대화를 지울까요?")) && clear(sid)}>{t("대화 지우기")}</button>}
      </div>
      <div ref={box} className="min-h-0 flex-1 overflow-y-auto px-4 py-2"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); addFiles(e.dataTransfer.files); }}>
      <SelectAsk onAsk={(x) => sid && askAbout(sid, x, t("{ai} 답변", { ai: aiName }))}>
        {!msgs.length && (
          <div className="mt-6 rounded-2xl bg-surface p-5 text-[14px] leading-relaxed text-neutral-600">
            <p className="font-semibold text-neutral-900">{t("{name}에 대해 물어보세요", { name: subject?.name ?? "" })}</p>
            <p className="mt-1">{files.length ? t("올린 자료 {n}개를 {ai}가 직접 찾아 읽고, 근거가 된 쪽(자료명 p.N)까지 밝혀 답해요.", { n: files.length, ai: aiName }) : t("자료함에 강의자료를 올리면 {ai}가 그 자료를 읽고 근거 쪽까지 밝혀 답해요. 지금은 일반 지식으로 답해요.", { ai: aiName })} {t("캡처는 붙여넣기(⌘V)나 끌어다 놓기로 넣을 수 있어요.")}</p>
            {viewer?.material.subjectId === sid && <p className="mt-1">{t("지금 보고 있는 「{title}」를 기준으로 답해요.", { title: viewer.material.title })}</p>}
          </div>
        )}
        <div className="space-y-3">
          {msgs.map((m, i) => (
            <div key={m.at + i} data-q={m.role === "user" ? "" : undefined} className={`animate-rise group/msg relative ${m.role === "user" ? "flex items-start justify-end gap-1" : "pr-5"}`}>
              {/* 아주 작은 지우기: 마우스를 올리면 보인다. 질문을 지우면 답도 함께, 다음 질문부터 AI에게 보내지 않는다 */}
              <button onClick={() => sid && useSide.getState().dropMsg(sid, i)} disabled={busy && i >= msgs.length - 1}
                aria-label={m.role === "user" ? t("이 질문과 답 지우기") : t("이 답 지우기")} title={m.role === "user" ? t("이 질문과 답 지우기") : t("이 답 지우기")}
                className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-neutral-400 opacity-0 transition-opacity hover:bg-neutral-200 hover:text-neutral-700 focus:opacity-100 group-hover/msg:opacity-100 disabled:hidden ${m.role === "user" ? "order-first mt-1.5" : "absolute right-0 top-0.5"}`}>
                <Icon name="x" className="h-3 w-3" />
              </button>
              <div className={m.quiz ? "w-full" : m.role === "user" ? "max-w-[85%] rounded-2xl rounded-br-md bg-accent-soft px-3.5 py-2 text-[14px] leading-relaxed text-neutral-900" : "text-[14.5px] leading-[1.7] text-neutral-800"}>
                {m.images ? <p className="mb-1 flex items-center gap-1 text-[12px] text-neutral-500"><Icon name="image" className="h-3.5 w-3.5" />{t("이미지 {n}개", { n: m.images })}</p> : null}
                {m.role === "user" ? <p className="whitespace-pre-wrap">{m.text}</p> : m.quiz ? (m.quiz.length > BIG_QUIZ ? <QuizCard msg={m} onOpen={() => setQuizOpen((cur) => (cur === m.at ? null : m.at))} /> : <Quiz msg={m} subjectId={sid!} onCite={cite} />) : <>
                  <Md text={m.text} onCite={cite} />
                  {m.sheet && <button className={`${ui.secondary} mt-2`} onClick={() => printSheet(subject?.name ?? "", m.text)}><Icon name="download" className="h-4 w-4" />{t("인쇄·PDF로 저장")}</button>}
                </>}
              </div>
            </div>
          ))}
          {busy && <Thinking files={files.length} />}
          {(() => {
            const qm = quizOpen ? msgs.find((x) => x.at === quizOpen && x.quiz) : undefined;
            return qm && sid ? createPortal(
              <QuizDock box={winBox} title={t("퀴즈 풀기")} onClose={closeQuiz}>
                {/* 문제 글을 드래그하면 질문 창에 인용으로 붙여 물어볼 수 있다. 근거 쪽을 누르면 창을 닫고 자료를 연다 (푼 답은 남아 있어 다시 열면 이어서) */}
                <SelectAsk onAsk={(x) => askAbout(sid, x, t("퀴즈 문제"))}>
                  <Quiz msg={qm} subjectId={sid} onCite={citeFromQuiz} />
                </SelectAsk>
              </QuizDock>, document.body) : null;
          })()}
          {err && <p role="alert" className="rounded-lg bg-[#fbebe7] px-3 py-2 text-[13px] text-[#b3452f]">{t("답을 받지 못했어요: {err}", { err })}</p>}
          <div ref={end} />
          <div aria-hidden="true" style={{ height: pad }} />
        </div>
      </SelectAsk>
      </div>
      <div className="max-h-[80%] shrink-0 overflow-y-auto border-t border-neutral-200/70 p-3">
        {images.length > 0 && (
          <div className="mb-2 flex gap-2">
            {images.map((src, i) => (
              <div key={i} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={t("첨부 {n}", { n: i + 1 })} className="h-14 w-14 rounded-lg object-cover shadow-soft" />
                <button onClick={() => { if (viewer && pdfOf(viewer.material)) { useSide.setState({ placing: src }); useSide.getState().show("viewer"); } else alert(t("먼저 이미지를 넣을 PDF를 자료 패널에 열어 주세요.")); }}
                  className="absolute inset-x-0 bottom-0 rounded-b-lg bg-neutral-900/70 py-0.5 text-[10.5px] font-semibold text-white" title={t("열린 PDF의 쪽 위에 놓기")}>{t("자료에 넣기")}</button>
                <button onClick={() => setImages((v) => v.filter((_, j) => j !== i))} aria-label={t("첨부 {n} 빼기", { n: i + 1 })}
                  className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-neutral-900 text-white"><Icon name="x" className="h-3 w-3" /></button>
              </div>
            ))}
          </div>
        )}
        {mock && (
          <div className="animate-rise mb-2.5 rounded-2xl bg-surface p-3" role="group" aria-label={t("퀴즈 범위")}>
            <div className="mb-2 flex items-center gap-2">
              <p className="text-[13.5px] font-semibold">{t("퀴즈 범위")}</p>
              <span className="min-w-0 truncate text-[12px] text-neutral-500">{mock.whole ? t("자료 전체에서 내요") : mock.kept ? t("지난번에 고른 그대로예요") : ranges.some((r) => r.studied) ? t("공부한 곳까지 골라 뒀어요") : t("아직 공부 기록이 없어요. 범위를 골라 주세요")}</span>
              <button className={`${ui.icon} ml-auto h-7 w-7`} onClick={() => setMock(null)} aria-label={t("범위 선택 닫기")}><Icon name="x" className="h-3.5 w-3.5" /></button>
            </div>
            <div className="mb-1.5 flex gap-1.5">
              {([["공부한 곳까지", false], ["전체 범위", true]] as const).map(([label, whole]) => (
                <button key={label} aria-pressed={mock.whole === whole} onClick={() => setMock({ ...mock, whole, kept: false, sel: ranges.filter((r) => r.studied).map((r) => r.id) })}
                  className={`h-7 rounded-full px-2.5 text-[12.5px] font-medium transition-colors ${mock.whole === whole ? "bg-accent text-white" : "bg-paper text-neutral-600 shadow-soft hover:text-neutral-900"}`}>{t(label)}</button>
              ))}
            </div>
            <ul className="max-h-36 space-y-0.5 overflow-y-auto">
              {ranges.map((r) => {
                const on = mock.whole || mock.sel.includes(r.id);
                const toggle = () => { const base = mock.whole ? ranges.map((x) => x.id) : mock.sel; setMock({ ...mock, whole: false, kept: false, sel: base.includes(r.id) ? base.filter((x) => x !== r.id) : [...base, r.id] }); };
                return (
                  <li key={r.id}>
                    <button role="checkbox" aria-checked={on} onClick={toggle} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[13px] transition-colors hover:bg-paper">
                      <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-[5px] transition-colors ${on ? "bg-accent text-white" : "shadow-[inset_0_0_0_1.5px_var(--color-neutral-300)]"}`}>{on && <Icon name="check" className="h-3 w-3" />}</span>
                      <span className={`min-w-0 flex-1 truncate ${on ? "font-medium" : "text-neutral-600"}`}>{r.title}</span>
                      <span className="shrink-0 text-[12px] tabular-nums text-neutral-500">
                        {r.from != null ? `p.${r.from}–${mock.whole ? r.end : r.to}` : ""}
                        {!mock.whole && r.partial ? ` · ${t("본 데까지")}` : !r.studied ? `${r.from != null ? " · " : ""}${t("아직 안 함")}` : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
              {!ranges.length && <li className="px-1.5 py-1 text-[12.5px] text-neutral-500">{t("이 과목에는 공부 항목이 없어요. 아래에 범위를 직접 적어 주세요.")}</li>}
            </ul>
            {/* 어느 자료에서 낼지: 체크를 빼면 그 자료는 읽지 않는다 */}
            {files.length > 0 && (
              <div className="mt-2 border-t border-neutral-200 pt-2" role="group" aria-label={t("문제 낼 자료")}>
                <p className="mb-0.5 flex items-baseline gap-2 px-1.5 text-[12.5px] font-semibold text-neutral-600">{t("문제 낼 자료")}
                  <span className="font-normal tabular-nums text-neutral-500">{mock.off.length >= files.length ? t("자료를 하나 이상 골라 주세요") : t("{n}개 중 {k}개", { n: files.length, k: files.length - mock.off.length })}</span>
                </p>
                <ul className="max-h-28 space-y-0.5 overflow-y-auto">
                  {files.map((f) => {
                    const on = !mock.off.includes(f.id);
                    return (
                      <li key={f.id}>
                        <button role="checkbox" aria-checked={on} onClick={() => setMock({ ...mock, kept: false, off: on ? [...mock.off, f.id] : mock.off.filter((x) => x !== f.id) })} className="flex w-full items-center gap-2 rounded-lg px-1.5 py-1.5 text-left text-[13px] transition-colors hover:bg-paper">
                          <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-[5px] transition-colors ${on ? "bg-accent text-white" : "shadow-[inset_0_0_0_1.5px_var(--color-neutral-300)]"}`}>{on && <Icon name="check" className="h-3 w-3" />}</span>
                          <span className={`min-w-0 flex-1 truncate ${on ? "font-medium" : "text-neutral-600"}`}>{f.title}</span>
                          {subject?.mainMaterialId === f.id && <span className="shrink-0 text-[12px] text-neutral-500">{t("주 자료")}</span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            <input aria-label={t("범위 직접 쓰기")} value={mock.extra} onChange={(e) => setMock({ ...mock, extra: e.target.value })} placeholder={t("더 적을 범위·주제 (예: p.9~30, 2PL 위주)")} className={`${ui.input} mt-2 h-8 text-[13px]`}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) startMock(); }} />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <Segmented label={t("문제 수")} value={String(mock.count)} onChange={(v) => setMock({ ...mock, count: +v })} options={[5, 10, 15, 20].map((n) => ({ value: String(n), label: String(n) }))} />
              {/* 원하는 문제 수를 직접 적는다 (1~50) */}
              <label className="flex items-center gap-1 text-[12.5px] text-neutral-600">
                <input aria-label={t("문제 수 직접 입력")} inputMode="numeric" value={mock.count ? String(mock.count) : ""} placeholder="1–50"
                  onChange={(e) => setMock({ ...mock, count: Math.min(MAX_QUIZ, parseInt(e.target.value.replace(/\D/g, "")) || 0) })}
                  onKeyDown={(e) => { if (e.key === "Enter") startMock(); }}
                  className={`${ui.input} h-7 w-14 px-1.5 text-center text-[13px] tabular-nums`} />{t("문제")}
              </label>
              {/* 시간을 재면 모의고사: 실제 시험처럼 난이도를 섞고, 끝나면 걸린 시간과 결과를 보여 준다 */}
              <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] text-neutral-600" title={t("실제 시험처럼 난이도를 섞고, 끝나면 걸린 시간과 결과를 보여 줘요")}>
                <input type="checkbox" className="h-3.5 w-3.5 accent-[var(--color-accent)]" checked={mock.kind === "mock"} onChange={(e) => setMock({ ...mock, kind: e.target.checked ? "mock" : "quiz" })} />{t("시간 재기")}
              </label>
              <button className={`${ui.primary} ml-auto`} disabled={!canStart} onClick={startMock}>{t("시작")}</button>
            </div>
          </div>
        )}
        {review && (
          <div className="animate-rise mb-2.5 rounded-2xl bg-surface p-2" role="group" aria-label={t("복습")}>
            <div className="mb-1 flex items-center gap-2 px-1.5">
              <p className="text-[13.5px] font-semibold">{t("복습")}</p>
              <button className={`${ui.icon} ml-auto h-7 w-7`} onClick={() => setReview(false)} aria-label={t("복습 닫기")}><Icon name="x" className="h-3.5 w-3.5" /></button>
            </div>
            {/* 복습 방법을 한곳에: 틀린 문제 → 약점 노트 → 한 장 요약 */}
            {([
              { key: "retry", title: t("틀린 문제 다시 풀기"), desc: wrongHere.length ? t("{n}개 · 오늘 다시 볼 차례 {d}개", { n: wrongHere.length, d: wrongHere.filter((w) => !w.due || w.due <= seoulToday()).length }) : t("아직 틀린 문제가 없어요"), off: !wrongHere.length, run: retry },
              { key: "weak", title: t("약점 노트"), desc: t("질문 기록·틀린 문제·메모로 한 장 정리"), off: busy, run: () => ask("weak") },
              { key: "sheet", title: t("한 장 요약"), desc: t("시험 직전에 볼 A4 한 장"), off: busy, run: () => ask("sheet", { text: "" }) },
            ]).map((x) => (
              <button key={x.key} disabled={x.off} onClick={() => { setReview(false); x.run(); }}
                className="flex w-full items-baseline gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-paper disabled:opacity-50 disabled:hover:bg-transparent">
                <span className="shrink-0 text-[13px] font-medium">{x.title}</span>
                <span className="min-w-0 truncate text-[12px] text-neutral-500">{x.desc}</span>
              </button>
            ))}
          </div>
        )}
        <div className="mb-2 flex flex-wrap gap-1.5">
          <button className={`${ui.soft} h-7 text-[12.5px]`} disabled={busy} onClick={() => { setReview(false); text.trim() ? ask("quiz") : mock ? setMock(null) : openMock(false, "quiz"); }} aria-expanded={!!mock} title={t("범위를 고르고 퀴즈 풀기. 시간을 재면 모의고사처럼 (입력 칸에 범위를 적으면 바로 그 범위로)")}><Icon name="check" className="h-3.5 w-3.5" />{t("퀴즈")}</button>
          <button className={`${ui.ghost} h-7 text-[12.5px]`} onClick={() => { setMock(null); setReview(!review); }} aria-expanded={review} title={t("틀린 문제·약점 노트·한 장 요약")}>
            <Icon name="sparkles" className="h-3.5 w-3.5" />{t("복습")}{wrongHere.length > 0 && <span className="rounded-full bg-[#fbe7e2] px-1.5 text-[11px] font-semibold tabular-nums text-[#b3452f]">{wrongHere.length}</span>}
          </button>
        </div>
        <div className="rounded-xl bg-surface p-1.5 shadow-soft">
        {quote && (
          <div className="animate-rise mx-0.5 mb-1.5 flex items-start gap-2 rounded-lg bg-paper px-2.5 py-2 shadow-soft">
            <span className="mt-0.5 h-full w-[3px] shrink-0 self-stretch rounded-full bg-accent/60" aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <span className="block text-[11.5px] font-semibold text-accent">{quote.where}</span>
              <span className="line-clamp-2 text-[12.5px] leading-snug text-neutral-600">{quote.text}</span>
            </span>
            <button className={`${ui.icon} h-6 w-6`} onClick={() => useSide.setState({ quote: null })} aria-label={t("인용 빼기")}><Icon name="x" className="h-3.5 w-3.5" /></button>
          </div>
        )}
        <div className="flex items-end gap-2">
          <label className={`${ui.icon} cursor-pointer`} title={t("이미지 첨부")}>
            <Icon name="image" className="h-4 w-4" />
            <input type="file" accept="image/*" multiple className="sr-only" onChange={(e) => { if (e.target.files) addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <textarea ref={input} aria-label={t("질문")} rows={2} value={text} placeholder={quote ? t("이 부분에 대해 물어볼 것 (비워 두면 쉽게 설명해 줘요)") : t("{name} 질문 (Enter 보내기, Shift+Enter 줄바꿈)", { name: subject?.shortName ?? "" })}
            className="max-h-40 min-h-9 flex-1 resize-none bg-transparent px-1 py-1.5 text-[14px] outline-none placeholder:text-neutral-400"
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => { const fs = [...e.clipboardData.files]; if (fs.length) { e.preventDefault(); addFiles(fs); } }}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
          <button className={`${ui.primary} h-9 w-9 px-0`} onClick={send} disabled={busy || (!text.trim() && !quote)} aria-label={t("보내기")}><Icon name="send" className="h-4 w-4" /></button>
        </div>
        </div>
      </div>
    </div>
  );
}

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l);
const isSep = (l: string) => /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*\|?\s*$/.test(l);
const cells = (l: string) => splitCells(l);

/** 답변용 아주 작은 마크다운: 목록(-, 1.)과 **굵게**, `코드`, 누를 수 있는 쪽수(p.N) */
// KaTeX는 느리다: 같은 수식은 한 번만 그려 두고 다시 쓴다
const texCache = new Map<string, string>();
function texHtml(src: string, display: boolean): string {
  const k = (display ? "D" : "I") + src;
  let html = texCache.get(k);
  if (html === undefined) {
    html = katex.renderToString(src, { throwOnError: false, displayMode: display });
    if (texCache.size > 3000) texCache.clear();
    texCache.set(k, html);
  }
  return html;
}

export const Md = memo(function Md({ text, onCite }: { text: string; onCite?: (page: number, line: string) => void }) {
  // 수식의 s_a, x^2 를 아래·위첨자로
  const math = (s: string, k: string) => mathParts(s).map((x, i): ReactNode =>
    typeof x === "string" ? x : "sub" in x ? <sub key={k + "m" + i} className="text-[0.75em]">{x.sub}</sub> : <sup key={k + "m" + i} className="text-[0.75em]">{x.sup}</sup>);
  const pages = (s: string, line: string, k: string) => s.split(/(p\.\s?\d+(?:\s?[–~-]\s?\d+)?)/g).map((q, j): ReactNode =>
    /^p\.\s?\d/.test(q) && onCite
      ? <button key={k + j} onClick={() => onCite(parseInt(q.slice(2)), line)} title={t("오른쪽에서 이 쪽 열기")}
          className="mx-px rounded-md bg-accent-soft px-1 py-px text-[12.5px] font-semibold tabular-nums text-accent-strong transition-colors hover:bg-accent hover:text-white">{q}</button>
      : math(q, k + j));
  // LaTeX 수식은 KaTeX로 (틀린 수식은 빨간 글자로 보여 주고 멈추지 않는다)
  const tex = (src: string, k: string, display = false) => (
    <span key={k} className={display ? "block overflow-x-auto overflow-y-hidden py-1" : undefined}
      dangerouslySetInnerHTML={{ __html: texHtml(src, display) }} />
  );
  const rich = (s: string, line: string, k: string) => texParts(s).map((x, i): ReactNode => (typeof x === "string" ? <span key={k + i}>{pages(x, line, `${k}${i}`)}</span> : tex(x.tex, `${k}x${i}`)));
  // 순서: `코드` → **굵게** → $수식$ → 쪽수·첨자
  const inline = (s: string, line: string) => s.split(/(`[^`]+`)/g).map((c, ci): ReactNode =>
    c.length > 1 && c.startsWith("`") && c.endsWith("`") ? <code key={ci} className="rounded bg-neutral-100 px-1 text-[13px]">{c.slice(1, -1)}</code>
      : <span key={ci}>{c.split(/(\*\*[^*]+\*\*)/g).map((p, i): ReactNode =>
          p.length > 4 && p.startsWith("**") && p.endsWith("**") ? <strong key={i} className="font-semibold text-neutral-900">{rich(p.slice(2, -2), line, `b${ci}-${i}`)}</strong> : rich(p, line, `t${ci}-${i}`))}</span>);
  const out: ReactNode[] = [];
  const lines = unflattenTables(scheduleTable(text)).split("\n"); // 한 줄로 이어 쓴 표, 글로 쓴 실행 순서(T1 … → T2 …)도 표로
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    // 코드 블록(```): 그림·코드는 줄바꿈과 공백을 그대로 고정폭으로
    if (/^\s*```/.test(l)) {
      const block: string[] = [];
      while (++i < lines.length && !/^\s*```/.test(lines[i])) block.push(lines[i]);
      out.push(<pre key={i} className="my-1 overflow-x-auto rounded-xl bg-surface px-3 py-2.5 font-mono text-[12.5px] leading-[1.55] text-neutral-800 shadow-[inset_0_0_0_1px_var(--color-neutral-200)]">{block.join("\n")}</pre>);
      continue;
    }
    // 블록 수식: $$ ... $$ 또는 \[ ... \]
    const tb = texBlock(lines, i);
    if (tb) { out.push(tex(tb.tex, `tb${i}`, true)); i = tb.end; continue; }
    // 마크다운 표: '|'로 시작하는 줄이 이어지면 표로 (구분선 |---| 은 건너뜀)
    if (isRow(l)) {
      const block: string[] = [];
      while (i < lines.length && isRow(lines[i])) block.push(lines[i++]);
      i--;
      const rows = block.filter((r) => !isSep(r)).map(cells);
      const head = block.length > 1 && isSep(block[1]) ? rows.shift() : undefined;
      out.push(
        <div key={i} className="my-1 overflow-x-auto rounded-xl shadow-[inset_0_0_0_1px_var(--color-neutral-200)]">
          <table className="w-full border-collapse text-[13px] leading-snug">
            {head && <thead><tr>{head.map((c, k) => <th key={k} className="bg-surface px-2.5 py-2 text-left font-semibold text-neutral-900">{inline(c, l)}</th>)}</tr></thead>}
            <tbody>{rows.map((r, ri) => <tr key={ri} className="border-t border-neutral-200/70">{r.map((c, k) => <td key={k} className={`px-2.5 py-2 align-top ${k === 0 ? "font-medium text-neutral-900" : ""}`}>{inline(c, block[ri] ?? l)}</td>)}</tr>)}</tbody>
          </table>
        </div>,
      );
      continue;
    }
    const b = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(l);
    if (b) out.push(<p key={i} className="flex gap-2 pl-1"><span className="text-neutral-400">{/^\s*\d/.test(l) ? l.trim().split(".")[0] + "." : "•"}</span><span>{inline(b[1], l)}</span></p>);
    else if (!l.trim()) out.push(<div key={i} className="h-1" />);
    else if (/^#+\s/.test(l)) out.push(<p key={i} className="pt-1 text-[15px] font-semibold text-neutral-900">{inline(l.replace(/^#+\s*/, ""), l)}</p>);
    else out.push(<p key={i}>{inline(l, l)}</p>);
  }
  return <div className="space-y-1.5">{out}</div>;
});

/** 답을 기다리는 동안: 움직이는 점 세 개와 실제 경과 시간 */
function Thinking({ files }: { files: number }) {
  const [sec, setSec] = useState(0);
  useEffect(() => { const t = setInterval(() => setSec((x) => x + 1), 1000); return () => clearInterval(t); }, []);
  return (
    <div className="animate-rise flex items-center gap-3 text-[13px] text-neutral-500">
      <span className="flex h-8 items-center gap-1 rounded-2xl rounded-bl-md bg-surface px-3.5" aria-hidden="true">
        {[0, 1, 2].map((i) => <span key={i} className="animate-dot h-1.5 w-1.5 rounded-full bg-accent" style={{ animationDelay: `${i * 0.15}s` }} />)}
      </span>
      <span role="status">{files ? t("자료 {n}개에서 찾아 읽는 중", { n: files }) : t("생각하는 중")} · <span className="tabular-nums">{t("{n}초", { n: sec })}</span></span>
    </div>
  );
}

// 이보다 많은 문제는 대화 안에 펼치지 않고 큰 창으로 연다
const BIG_QUIZ = 10;
// 한 번에 낼 수 있는 가장 많은 문제 수 (서버 app/api/chat/route.ts의 상한과 같게)
const MAX_QUIZ = 50;

/**
 * 큰 퀴즈 창: 질문 창 바로 옆에 붙어서 뜬다. 화면을 가리지 않아 풀다가 질문 창에 바로 물어볼 수 있다.
 * 질문 창을 옮기거나 크기를 바꾸면 따라온다. 옆에 자리가 없으면(좁은 화면) 가운데 창으로 연다.
 */
function QuizDock({ box, title, onClose, children }: { box?: Box; title: string; onClose: () => void; children: ReactNode }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const on = () => tick((n) => n + 1);
    addEventListener("resize", on);
    return () => removeEventListener("resize", on);
  }, []);
  const GAP = 8, MIN = 380;
  const right = box ? innerWidth - (box.x + box.w) - GAP - 8 : 0, left = box ? box.x - GAP - 8 : 0;
  const docked = !!box && Math.max(left, right) >= MIN;
  useEffect(() => {
    if (!docked) return; // 가운데 창(Sheet)은 스스로 Esc를 받는다
    // 질문을 쓰는 중의 Esc(한글 조합 취소 등)로는 닫지 않는다
    const f = (e: KeyboardEvent) => { if (e.key === "Escape" && !(e.target as HTMLElement | null)?.closest?.("input, textarea")) onClose(); };
    window.addEventListener("keydown", f);
    return () => window.removeEventListener("keydown", f);
  }, [docked, onClose]);
  if (!box || !docked) return <Sheet wide title={title} onClose={onClose}>{children}</Sheet>;
  const onRight = right >= left;
  const w = Math.min(880, onRight ? right : left);
  const h = Math.min(innerHeight - 16, Math.max(box.h, 860));
  const y = Math.min(Math.max(box.y + box.h - h, 8), innerHeight - h - 8); // 질문 창과 아래를 맞춘다
  const x = onRight ? box.x + box.w + GAP : box.x - GAP - w;
  return (
    <section role="dialog" aria-label={title} style={{ left: x, top: y, width: w, height: h, backgroundColor: "var(--float, var(--color-paper))" }}
      className="chat-float animate-fade fixed z-[45] flex flex-col overflow-hidden rounded-2xl shadow-[0_18px_50px_-8px_rgba(20,20,40,.28),0_0_0_1px_rgba(20,20,40,.08)]">
      <div className="flex items-center gap-2 px-5 pb-2 pt-3">
        <Icon name="check" className="h-4 w-4 text-accent" />
        <h2 className="text-[14px] font-semibold">{title}</h2>
        <button className={`${ui.icon} ml-auto h-7 w-7`} onClick={onClose} aria-label={t("닫기")}><Icon name="x" className="h-4 w-4" /></button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5">{children}</div>
    </section>
  );
}

/** 문제가 많은 퀴즈: 대화에는 작은 카드만, 누르면 큰 창에서 푼다 */
function QuizCard({ msg, onOpen }: { msg: ChatMsg; onOpen: () => void }) {
  const qs = msg.quiz!;
  const done = qs.filter((q) => q.picked !== undefined).length;
  const right = qs.filter((q) => q.picked !== undefined && q.picked === q.answer).length;
  return (
    <button onClick={onOpen} className="group w-full rounded-2xl bg-accent-soft p-4 text-left shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--color-accent)_30%,transparent)] transition-shadow hover:shadow-[inset_0_0_0_1.5px_var(--color-accent)]">
      <span className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-accent text-white"><Icon name="check" className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-bold">{msg.text}</span>
          <span className="block text-[12.5px] tabular-nums text-neutral-600">
            {done === 0 ? t("{n}문제 · 큰 창에서 풀어요", { n: qs.length }) : t("{done}/{total} 풀었어요 · {right}개 맞음", { done, total: qs.length, right })}
          </span>
        </span>
        <span className="shrink-0 rounded-full bg-accent px-3.5 py-1.5 text-[13px] font-semibold text-white transition-transform group-hover:scale-[1.04]">{done === 0 ? t("풀기") : done < qs.length ? t("이어 풀기") : t("결과 보기")}</span>
      </span>
      {done > 0 && <span className="mt-3 block h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--color-accent)_18%,transparent)]"><span className="block h-full rounded-full bg-accent" style={{ width: `${(done / qs.length) * 100}%` }} /></span>}
    </button>
  );
}

/** 힌트: 눌러서 펼친다. 문제에 힌트가 없으면(예전 퀴즈) 처음 펼칠 때 AI에게 정답 없이 개념·공식만 받아 붙여 둔다 */
function Hint({ q, onHint }: { q: QuizQ; onHint: (h: string) => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const toggle = async () => {
    setOpen(!open);
    if (open || q.hint || busy) return;
    setBusy(true); setErr("");
    try {
      const prompt = ["시험 대비 객관식 문제야. 정답이나 정답 번호, 어느 보기가 맞는지는 절대 말하지 마.",
        "이 문제를 풀 때 떠올려야 할 개념·공식·정의만 한두 줄로 알려 줘. 수식은 $...$ LaTeX로. 다른 말 없이 힌트만.",
        `문제: ${q.q}`, `보기: ${q.choices.map((c, k) => `${k + 1}) ${c}`).join(" / ")}`].join("\n");
      const r = await fetch("/api/claude", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ prompt, materials: [] }) });
      const j = await r.json();
      if (!r.ok || !String(j.text ?? "").trim()) throw new Error(j.error || "");
      onHint(String(j.text).trim());
    } catch { setErr(t("힌트를 받지 못했어요. 다시 눌러 주세요.")); setOpen(false); }
    finally { setBusy(false); }
  };
  return (
    <div className="mt-2">
      <button onClick={toggle} aria-expanded={open} className="flex h-7 items-center gap-1 rounded-lg px-2 text-[12.5px] font-medium text-neutral-500 transition-colors hover:bg-paper hover:text-neutral-900">
        <Icon name="sparkles" className="h-3.5 w-3.5" />{busy ? t("힌트 받는 중…") : t("힌트")}
        <Icon name="chevronDown" className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && q.hint && <div className="animate-fade mt-1 rounded-xl bg-paper px-3 py-2 text-[13px] leading-relaxed text-neutral-700"><Md text={q.hint} /></div>}
      {err && <p className="mt-1 text-[12px] text-[#b3452f]">{err}</p>}
    </div>
  );
}

/** 퀴즈 한 문제. 답한 문제만 다시 그려지게 따로 뗐다 */
const QuizItem = memo(function QuizItem({ q, i, subjectId, at, onCite }: { q: QuizQ; i: number; subjectId: string; at: string; onCite: (page: number, line: string) => void }) {
  const answered = q.picked !== undefined;
  const ox = q.choices.length === 2 && q.choices.join() === "O,X"; // OX 문제: 번호 없이 큰 O/X 두 칸
  return (
    <div style={{ animationDelay: `${Math.min(i, 8) * 50}ms` }} className="animate-rise rounded-2xl bg-surface p-3.5">
      {/* 문제에 표·그림(코드 블록)이 있으면 그대로 그린다 */}
      <div className="mb-2 flex gap-1.5 text-[14px] font-semibold leading-snug [&_pre]:font-normal [&_table]:font-normal"><span className="shrink-0 text-accent">Q{i + 1}.</span><div className="min-w-0 flex-1"><Md text={q.q} /></div></div>
      <div className={ox ? "grid grid-cols-2 gap-1.5" : "space-y-1.5"}>
        {q.choices.map((c, ci) => {
          const isAns = ci === q.answer, isPick = ci === q.picked;
          const tone = !answered ? "bg-paper hover:shadow-[inset_0_0_0_1.5px_#6253dc]" : isAns ? "bg-[#e6f2ea] text-[#24603f] shadow-[inset_0_0_0_1.5px_#8cc3a3]" : isPick ? "bg-[#fbebe7] text-[#a8402c] shadow-[inset_0_0_0_1.5px_#eab0a2]" : "bg-paper opacity-60";
          return (
            <button key={ci} disabled={answered} onClick={() => answerQuiz(subjectId, at, i, ci)}
              className={`flex w-full items-start gap-2 rounded-xl px-3 py-2 text-left text-[13.5px] transition-[background-color,box-shadow,opacity] duration-200 ${tone} ${answered && (isAns || isPick) ? "animate-pick" : ""}`}>
              {ox ? <span className="flex-1 text-center text-[18px] font-bold">{c}</span> : <><span className="mt-px w-4 shrink-0 font-semibold tabular-nums opacity-60">{ci + 1}</span><span className="min-w-0 flex-1"><Md text={c} /></span></>}
              {answered && isAns && <Icon name="check" className="animate-pop mt-0.5 h-4 w-4 shrink-0" />}
              {answered && isPick && !isAns && <Icon name="x" className="animate-pop mt-0.5 h-4 w-4 shrink-0" />}
            </button>
          );
        })}
      </div>
      {!answered && <Hint q={q} onHint={(h) => setQuizHint(subjectId, at, i, h)} />}
      {answered && (
        <div className="animate-fade mt-2.5 text-[13px] leading-relaxed text-neutral-600">
          <Md text={q.why} />
          {q.page ? <> <button onClick={() => onCite(q.page!, q.source ?? "")} className="rounded-md bg-accent-soft px-1 py-px text-[12.5px] font-semibold tabular-nums text-accent-strong transition-colors hover:bg-accent hover:text-white">p.{q.page}</button></> : null}
        </div>
      )}
    </div>
  );
});

/** 퀴즈 카드: 고르면 바로 채점, 해설과 근거 쪽수 */
function Quiz({ msg, subjectId, onCite }: { msg: ChatMsg; subjectId: string; onCite: (page: number, line: string) => void }) {
  const qs = msg.quiz!;
  const done = qs.filter((q) => q.picked !== undefined);
  const right = done.filter((q) => q.picked === q.answer).length;
  const { tasks, materials } = useStore();
  const ended = msg.mock?.endedAt;
  const stats = ended ? chapterStats(tasks.filter((t) => t.subjectId === subjectId), materials, qs) : {}; // 이 과목 항목만 (다른 과목과 쪽 번호가 겹친다)
  const missedPages = [...new Set(qs.filter((q) => q.picked !== undefined && q.picked !== q.answer && q.page).map((q) => q.page!))].sort((a, b) => a - b);
  return (
    <div className="space-y-3">
      {msg.mock && <MockClock startedAt={msg.mock.startedAt} endedAt={ended} />}
      <p className="flex items-center gap-2 text-[13px] font-semibold text-neutral-500">
        {msg.text}
        {done.length > 0 && <span key={right} className="animate-pop rounded-full bg-accent-soft px-2 py-0.5 tabular-nums text-accent-strong">{t("{right} / {total} 맞음", { right, total: qs.length })}</span>}
      </p>
      {qs.map((q, i) => <QuizItem key={i} q={q} i={i} subjectId={subjectId} at={msg.at} onCite={onCite} />)}
      {ended && (
        <div className="animate-rise rounded-2xl bg-[linear-gradient(135deg,#f1effd,#fbf6ee)] p-4">
          <p className="text-[13px] font-semibold text-neutral-500">{t("모의고사 결과")}</p>
          <p className="mt-0.5 text-[28px] font-bold tabular-nums tracking-[-0.03em]">{right}<span className="text-[16px] font-semibold text-neutral-500"> / {qs.length}</span> <span className="text-[15px] font-semibold text-accent">{t("{n}점", { n: Math.round((right / qs.length) * 100) })}</span></p>
          <p className="text-[12.5px] text-neutral-500">{t("걸린 시간")} {fmtClock((ended - msg.mock!.startedAt) / 1000)}</p>
          {Object.keys(stats).length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {Object.entries(stats).sort((a, b) => a[1].right / a[1].total - b[1].right / b[1].total).map(([tid, st]) => {
                const pct = st.right / st.total;
                return (
                  <li key={tid} className="flex items-center gap-2 text-[13px]">
                    <span className="min-w-0 flex-1 truncate">{tasks.find((t) => t.id === tid)?.title}</span>
                    <span className="h-1.5 w-20 overflow-hidden rounded-full bg-neutral-200"><span className="animate-grow block h-full origin-left rounded-full" style={{ width: `${pct * 100}%`, background: pct >= 0.8 ? "#5f9e85" : pct >= 0.5 ? "#cfa258" : "#cf7a6d" }} /></span>
                    <span className="w-10 text-right tabular-nums text-neutral-500">{st.right}/{st.total}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {missedPages.length > 0 && (
            <p className="mt-3 flex flex-wrap items-center gap-1 text-[13px] text-neutral-600">{t("다시 볼 쪽")}
              {missedPages.map((pg) => <button key={pg} onClick={() => onCite(pg, qs.find((q) => q.page === pg)?.source ?? "")} className="rounded-md bg-accent-soft px-1.5 py-px font-semibold tabular-nums text-accent-strong hover:bg-accent hover:text-white">p.{pg}</button>)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** 자료 쪽 메모: 질문할 때 맥락으로도 쓰이고, 시험 전날 다시 볼 목록이 된다 */
function MemoBar({ material, page }: { material: Material; page?: number }) {
  const all = useSide((s) => s.memos);
  const memos = all.filter((x) => x.materialId === material.id).sort((a, b) => a.page - b.page);
  const [open, setOpen] = useState(false);
  const [pg, setPg] = useState(String(page ?? 1));
  const [text, setText] = useState("");
  useEffect(() => { if (page) setPg(String(page)); }, [page]);
  const add = () => {
    const n = parseInt(pg);
    if (!text.trim() || !(n > 0)) return;
    useSide.setState((s) => ({ memos: [...s.memos, { id: `${Date.now()}`, subjectId: material.subjectId, materialId: material.id, page: n, text: text.trim(), at: new Date().toISOString() }] }));
    setText("");
  };
  return (
    <div className="mb-2 px-1">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-neutral-600 transition-colors hover:bg-neutral-100">
        <Icon name="pencil" className="h-3.5 w-3.5" />{t("쪽 메모")}{memos.length ? ` ${memos.length}` : ""}
        <Icon name="chevronDown" className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="animate-fade mt-1 space-y-1.5 rounded-xl bg-surface p-2">
          {memos.map((x) => (
            <div key={x.id} className="group flex items-start gap-2 text-[13px]">
              <button onClick={() => openMaterial(material, x.page)} className="shrink-0 rounded-md bg-accent-soft px-1.5 py-px font-semibold tabular-nums text-accent-strong hover:bg-accent hover:text-white">p.{x.page}</button>
              <span className="min-w-0 flex-1 leading-snug">{x.text}</span>
              <button onClick={() => useSide.setState((s) => ({ memos: s.memos.filter((y) => y.id !== x.id) }))} aria-label={t("p.{n} 메모 지우기", { n: x.page })}
                className="opacity-0 transition-opacity group-hover:opacity-100 focus:opacity-100"><Icon name="x" className="h-3.5 w-3.5 text-neutral-400" /></button>
            </div>
          ))}
          <div className="flex gap-1.5">
            <input aria-label={t("쪽")} inputMode="numeric" value={pg} onChange={(e) => setPg(e.target.value.replace(/\D/g, ""))} className={`${ui.input} h-8 !w-14 shrink-0 text-center tabular-nums`} />
            <input aria-label={t("메모")} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) add(); }}
              placeholder={t("이 쪽에서 헷갈린 점, 외울 것")} className={`${ui.input} h-8 min-w-0 flex-1`} />
            <button className={`${ui.primary} h-8`} onClick={add} disabled={!text.trim()}>{t("추가")}</button>
          </div>
        </div>
      )}
    </div>
  );
}

/** 캡처·이미지를 PDF의 원하는 쪽 뒤에 새 쪽으로 넣는다 (원본은 백업) */
/** 자료 창에서 말로 고치기. 쪽 지우기는 앱이 바로 하고, 내용 더하기·고치기는 정리본 업데이트로 보낸다 (끝나면 이 자료가 바뀌고 원본은 백업) */
function AiEdit({ material, page }: { material: Material; page?: number }) {
  const aiName = useAIName((s) => s.name);
  const subjects = useStore((s) => s.subjects);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [job, setJob] = useState<{ id: string; at: number } | null>(null); // 보낸 작업: 끝날 때까지 지켜본다
  const [typical, setTypical] = useState<number | null>(null); // 지난 고치기 작업이 보통 걸린 분
  const [now, setNow] = useState(Date.now());
  const html = !!material.noteId && /html/.test(material.mimeType ?? "");
  useEffect(() => {
    if (!job) return;
    const tick = async () => {
      setNow(Date.now());
      try {
        const all = await listNoteJobs();
        const j = all.find((x) => x.id === job.id);
        if (!j || j.status === "running") return;
        setJob(null);
        if (j.status === "failed") return setMsg({ ok: false, text: t("고치지 못했어요: {err}", { err: (j.error ?? "").slice(0, 200) }) });
        await importNote(j); // 30초 주기를 기다리지 않고 바로 반영
        setMsg({ ok: true, text: t("다 고쳤어요. 이 자료가 바뀌었어요 (원본은 백업, 아래 '되돌리기'로 돌아갈 수 있어요).") });
      } catch { /* 다음에 다시 */ }
    };
    const id = setInterval(tick, 3000);
    return () => clearInterval(id);
  }, [job]);
  const elapsed = job ? Math.max(0, Math.round((now - job.at) / 1000)) : 0;
  const send = async () => {
    const s = subjects.find((x) => x.id === material.subjectId);
    if (!text.trim() || !s || busy || job) return;
    setBusy(true); setMsg(null);
    try {
      // 쪽 지우기는 AI 없이 바로
      const del = !html && parsePageDelete(text, page);
      if (del) {
        const label = del.from === del.to ? `p.${del.from}` : `p.${del.from}–${del.to}`;
        if (!confirm(t("{p}를 지울까요? 원본은 백업해 둬요.", { p: label }))) return;
        await deletePages(material, del.from, del.to);
        setText("");
        setMsg({ ok: true, text: t("{p}를 지웠어요. 공부 범위·쪽 메모 번호도 맞췄어요.", { p: label }) });
        openMaterial(material, Math.max(1, del.from - 1));
        return;
      }
      const fd = new FormData();
      fd.set("subjectId", s.id); fd.set("shortName", s.shortName); fd.set("subjectName", s.name); fd.set("title", material.title);
      fd.set("scope", `${text.trim()}${page ? `\n\n(학생이 지금 보고 있는 쪽: p.${page}. '여기', '이 쪽'은 이 쪽을 말해)` : ""}`);
      fd.set("edit", "1");
      if (html) fd.set("baseNoteId", material.noteId!);
      else {
        const b = await loadBlob(material.id);
        if (!b) throw new Error(t("이 기기에 자료 파일이 없어요"));
        fd.set("baseFile", new File([b], material.fileName ?? `${material.title}.pdf`, { type: "application/pdf" }));
        fd.set("replaces", material.id);
      }
      const r = await fetch("/api/notes", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setText(""); setJob({ id: j.job.id, at: Date.now() }); setNow(Date.now());
      // 지난 고치기 작업이 걸린 시간으로 대략 얼마나 걸릴지
      listNoteJobs().then((all) => {
        const mins = all.filter((x) => x.status === "done" && !x.sources.length && x.finishedAt).map((x) => (Date.parse(x.finishedAt!) - Date.parse(x.createdAt)) / 60000).sort((a, b) => a - b);
        setTypical(mins.length ? Math.max(1, Math.round(mins[Math.floor(mins.length / 2)])) : null);
      }).catch(() => {});
    } catch (e) { setMsg({ ok: false, text: t("보내지 못했어요: {err}", { err: e instanceof Error ? e.message : String(e) }) }); }
    finally { setBusy(false); }
  };
  const restore = async () => {
    if (html || !confirm(t("'{title}'을 바로 전 백업으로 되돌릴까요?", { title: material.title }))) return;
    try {
      setMsg((await restoreLatest(material)) ? { ok: true, text: t("바로 전 백업으로 되돌렸어요.") } : { ok: false, text: t("되돌릴 백업이 없어요.") });
      openMaterial(material, page);
    } catch (e) { setMsg({ ok: false, text: t("되돌리지 못했어요: {err}", { err: e instanceof Error ? e.message : String(e) }) }); }
  };
  return (
    <div className="mb-2 px-1">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-neutral-600 transition-colors hover:bg-neutral-100">
        <Icon name="sparkles" className="h-3.5 w-3.5" />{t("AI로 고치기")}
        {job && <span className="rounded-full bg-accent-soft px-1.5 text-[11.5px] font-semibold tabular-nums text-accent-strong">{fmtClock(elapsed)}</span>}
        <Icon name="chevronDown" className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="animate-fade mt-1 w-[min(460px,100%)] space-y-2 rounded-xl bg-surface p-2.5">
          {job ? (
            <div role="status" className="flex items-center gap-2.5 rounded-lg bg-paper px-3 py-2.5 text-[13px]">
              <span className="flex gap-1" aria-hidden="true">{[0, 1, 2].map((i) => <span key={i} className="animate-dot h-1.5 w-1.5 rounded-full bg-accent" style={{ animationDelay: `${i * 0.15}s` }} />)}</span>
              <span className="min-w-0 flex-1">
                <b className="font-semibold">{t("{ai}가 고치는 중", { ai: aiName })}</b> · <span className="tabular-nums">{t("{t} 지남", { t: fmtClock(elapsed) })}</span>
                <span className="block text-[12px] text-neutral-500">{typical ? t("보통 {n}분쯤 걸려요. 창을 닫아도 계속되고, 끝나면 이 자료가 바뀌어요.", { n: typical }) : t("보통 몇 분 걸려요. 창을 닫아도 계속되고, 끝나면 이 자료가 바뀌어요.")}</span>
              </span>
            </div>
          ) : (
            <>
              <textarea autoFocus rows={2} aria-label={t("고칠 내용")} value={text} onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void send(); } }}
                placeholder={page ? t("예: p.{n}에 예시 더해 줘 · p.{n} 지워 줘", { n: page }) : t("예: OIT 부분에 예시 더해 줘")}
                className={`${ui.input} h-auto resize-y py-2 text-[13px]`} />
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 text-[12px] text-neutral-500">{html ? t("정리본 내용을 바로 고쳐요.") : t("쪽 지우기는 바로 돼요. 내용 더하기는 해당 쪽 뒤에 새 쪽으로 끼워요.")}</span>
                <button className={`${ui.primary} h-8`} onClick={send} disabled={!text.trim() || busy}>{busy ? t("보내는 중…") : t("고치기")}</button>
              </div>
            </>
          )}
          {msg && <p role="status" className={`text-[12.5px] ${msg.ok ? "text-[#24603f]" : "text-[#b3452f]"}`}>{msg.text}</p>}
          {!html && !job && <button className="text-[12px] font-medium text-neutral-500 underline-offset-2 hover:text-neutral-900 hover:underline" onClick={restore}>{t("되돌리기 (바로 전 백업으로)")}</button>}
        </div>
      )}
    </div>
  );
}

function ImageInsert({ material, page }: { material: Material; page?: number }) {
  const pending = useSide((s) => s.pendingInsert);
  const [open, setOpen] = useState(false);
  const [img, setImg] = useState<string | null>(null);
  const [after, setAfter] = useState(String(page ?? 1));
  const [state, setState] = useState<"" | "busy" | "done">("");
  const [msg, setMsg] = useState("");
  useEffect(() => { if (pending) { setImg(pending); setOpen(true); setState(""); setMsg(""); useSide.setState({ pendingInsert: null }); } }, [pending]);
  useEffect(() => { if (page) setAfter(String(page)); }, [page]);
  const take = async (fs: Iterable<File>) => { const f = [...fs].find((x) => x.type.startsWith("image/")); if (f) { setImg(await readImage(f)); setState(""); setMsg(""); } };
  const insert = async () => {
    if (!img || state === "busy") return;
    setState("busy"); setMsg("");
    try {
      const at = await insertImagePage(material, parseInt(after) || 0, await (await fetch(img)).blob());
      setState("done"); setMsg(t("p.{n}에 넣었어요. 원본은 백업해 뒀고, 뒤쪽 쪽 번호(공부 범위·메모)도 맞춰 밀었어요.", { n: at })); setImg(null);
      openMaterial(material, at);
    } catch (e) { setState(""); setMsg(t("넣지 못했어요: {err}", { err: e instanceof Error ? e.message : String(e) })); }
  };
  return (
    <div className="mb-2 px-1">
      <button onClick={() => setOpen(!open)} aria-expanded={open} className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-medium text-neutral-600 transition-colors hover:bg-neutral-100">
        <Icon name="image" className="h-3.5 w-3.5" />{t("이미지 넣기")}
        <Icon name="chevronDown" className={`h-3.5 w-3.5 transition-transform duration-200 ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="animate-fade mt-1 w-[min(420px,100%)] space-y-2 rounded-xl bg-surface p-2.5" onPaste={(e) => { if (e.clipboardData.files.length) { e.preventDefault(); take(e.clipboardData.files); } }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); take(e.dataTransfer.files); }}>
          <label className="flex min-h-20 cursor-pointer items-center justify-center rounded-lg bg-paper p-2 text-[12.5px] text-neutral-500 shadow-[inset_0_0_0_1.5px_#e5dfd5] hover:shadow-[inset_0_0_0_1.5px_#6253dc]" tabIndex={0}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {img ? <img src={img} alt={t("넣을 이미지")} className="max-h-40 rounded" /> : t("캡처를 붙여넣기(⌘V)·끌어다 놓기·눌러서 고르기")}
            <input type="file" accept="image/*" className="sr-only" onChange={(e) => { if (e.target.files) take(e.target.files); e.target.value = ""; }} />
          </label>
          {/* 기본: 지금 보는 쪽 위에 끌어서 자리를 골라 놓기. 새 쪽으로 끼우기는 따로 */}
          <button className={`${ui.primary} h-8 w-full`} disabled={!img || state === "busy"} onClick={() => { useSide.setState({ placing: img }); setOpen(false); setMsg(""); }}>
            <Icon name="image" className="h-3.5 w-3.5" />{t("PDF 쪽 위에 놓기 (자리 고르기)")}
          </button>
          <div className="flex items-center gap-1.5 text-[13px]">
            <span className="text-neutral-500">{t("또는")} p.</span>
            <input aria-label={t("이 쪽 뒤에 넣기")} inputMode="numeric" value={after} onChange={(e) => setAfter(e.target.value.replace(/\D/g, ""))} className={`${ui.input} h-8 !w-14 shrink-0 text-center tabular-nums`} />
            <span className="flex-1 text-neutral-500">{t("뒤에 새 쪽으로")}</span>
            <button className={`${ui.ghost} h-8`} onClick={insert} disabled={!img || state === "busy"}>{state === "busy" ? t("넣는 중…") : t("새 쪽 넣기")}</button>
          </div>
          {msg && <p role="status" className={`text-[12.5px] ${state === "done" ? "text-[#24603f]" : "text-[#b3452f]"}`}>{msg}</p>}
        </div>
      )}
    </div>
  );
}

/** 모의고사 시간: 푸는 동안 흐르고, 끝나면 멈춘다 */
function MockClock({ startedAt, endedAt }: { startedAt: number; endedAt?: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { if (endedAt) return; const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, [endedAt]);
  return <p className="sticky top-0 z-10 -mx-1 flex items-center gap-1.5 rounded-lg bg-paper/90 px-1 py-1 text-[13px] font-semibold tabular-nums text-neutral-600 backdrop-blur"><Icon name="clock" className="h-3.5 w-3.5 text-accent" />{endedAt ? t("끝") : t("푸는 중")} {fmtClock(((endedAt ?? now) - startedAt) / 1000)}</p>;
}

/** 한 장 요약을 인쇄용 창으로 (브라우저 인쇄에서 PDF로 저장 가능) */
function printSheet(subject: string, text: string) {
  const esc = (x: string) => x.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  // 인쇄 창에는 KaTeX 스타일이 없어서 수식은 브라우저가 직접 그리는 MathML로
  const mml = (tex: string, displayMode = false) => katex.renderToString(tex, { throwOnError: false, output: "mathml", displayMode });
  const inline = (x: string) => texParts(x).map((p) => (typeof p === "string" ? esc(p).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/`([^`]+)`/g, "<code>$1</code>") : mml(p.tex))).join("");
  const lines = unflattenTables(text).split("\n"), parts: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const tb = texBlock(lines, i);
    if (tb) { parts.push(`\u0000<p>${mml(tb.tex, true)}</p>`); i = tb.end; continue; }
    if (!isRow(lines[i])) { parts.push(lines[i]); continue; }
    const block: string[] = [];
    while (i < lines.length && isRow(lines[i])) block.push(lines[i++]);
    i--;
    const rows = block.filter((r) => !isSep(r)).map(cells);
    const head = block.length > 1 && isSep(block[1]) ? rows.shift() : undefined;
    parts.push(`\u0000<table>${head ? `<tr>${head.map((c) => `<th>${inline(c)}</th>`).join("")}</tr>` : ""}${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join("")}</tr>`).join("")}</table>`);
  }
  const body = parts.map((l) => {
    if (l.startsWith("\u0000")) return l.slice(1);
    const li = /^\s*(?:[-*]|\d+\.)\s+(.*)$/.exec(l);
    if (li) return `<li>${inline(li[1])}</li>`;
    return l.trim() ? `<p>${inline(l.replace(/^#+\s*/, ""))}</p>` : "";
  }).join("").replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);
  const w = window.open("", "_blank");
  if (!w) return alert(t("팝업이 막혀 있어요. 이 사이트의 팝업을 허용해 주세요."));
  w.document.write(`<!doctype html><html lang="${isEn ? "en" : "ko"}"><meta charset="utf-8"><title>${esc(t("{name} 한 장 요약", { name: subject }))}</title><style>
    @page{size:A4;margin:12mm} body{font-family:"Pretendard Variable",-apple-system,sans-serif;font-size:10.5pt;line-height:1.45;color:#202027;columns:2;column-gap:8mm}
    h1{column-span:all;font-size:15pt;margin:0 0 4mm} p{margin:0 0 1.5mm} ul{margin:0 0 2mm;padding-left:4mm} li{margin:0 0 .8mm} b{color:#3d3470} table{border-collapse:collapse;width:100%;margin:1mm 0 2mm;break-inside:avoid;font-size:9.5pt} th,td{border:.3mm solid #ddd6ca;padding:.8mm 1.5mm;text-align:left;vertical-align:top} th{background:#f5f5f7} code{background:#f1effd;padding:0 2px}
  </style><h1>${esc(t("{name} · 시험 전 한 장 요약", { name: subject }))}</h1>${body}<script>onload=()=>print()<\/script>`);
  w.document.close();
}
