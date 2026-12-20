"use client";
import { useEffect, useState, type ReactNode } from "react";
import { BrandLoader, Skeleton, StateCard } from "./States";
import { useAIName } from "@/lib/aiClient";
import { loadBlob, openMaterial, saveBlob } from "@/lib/files";
import { canMakeNotes, importable, importNote, listNoteJobs, type NoteItem, type NoteJob } from "@/lib/notes";
import { orderedTasks } from "@/lib/scheduler";
import { uid, useStore } from "@/lib/store";
import { fmtH, KIND } from "@/lib/format";
import type { Material, Subject } from "@/lib/types";
import { Icon, Segmented, ui } from "./ui";
import { locale, t } from "@/lib/i18n";

/** 단계 카드와 체크 표시 (컴포넌트 밖에 두어야 입력 중 다시 그려져도 포커스를 잃지 않는다) */
// 단계: 회색 상자 대신 왼쪽 번호와 세로선으로 이어 보여 준다
const Step = ({ n, title, hint, last, children }: { n: number; title: string; hint?: string; last?: boolean; children: ReactNode }) => (
  <div className="relative pb-5 pl-9">
    {!last && <span aria-hidden="true" className="absolute bottom-0 left-[11px] top-7 w-px bg-neutral-200" />}
    <span className="absolute left-0 top-0 grid h-6 w-6 place-items-center rounded-full bg-accent text-[12px] font-bold text-white">{n}</span>
    <p className="mb-2.5 flex min-h-6 items-center gap-2 text-[14.5px] font-semibold">
      {title}
      {hint && <span className="ml-auto text-[12px] font-normal text-neutral-500">{hint}</span>}
    </p>
    {children}
  </div>
);
const Check = ({ on }: { on: boolean }) => (
  <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-[5px] transition-colors ${on ? "bg-accent text-white" : "shadow-[inset_0_0_0_1.5px_var(--color-neutral-300)]"}`}>{on && <Icon name="check" className="h-3 w-3" />}</span>
);


/** 과목의 강의자료·전사본으로 정리본 만들기 (오른쪽 패널) */
export default function NotesPanel({ subject }: { subject: Subject }) {
  const aiName = useAIName((s) => s.name);
  const { materials, tasks, commit, addMaterial } = useStore();
  const [picked, setPicked] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [trs, setTrs] = useState<{ title: string; text: string }[]>([]); // 녹취 전사본 여러 개, 각각 제목(강의 날짜 등)을 붙인다
  const [title, setTitle] = useState(t("{name} 필기본", { name: subject.shortName }));
  const [scope, setScope] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [jobs, setJobs] = useState<NoteJob[]>([]);
  const [items, setItems] = useState<Record<string, { list: NoteItem[]; on: boolean[] }>>({});
  const [mode, setMode] = useState<"new" | "update">("new");
  const [baseId, setBaseId] = useState(""); // 기준 정리본: 자료함 자료 id
  const [drag, setDrag] = useState(false);
  const [loaded, setLoaded] = useState(false); // 정리본 목록을 받아 오기 전에는 자리 잡기
  // 내 정리 스타일(참고용): 자료함 파일은 과목마다 기억하고, 새로 올린 파일은 이번만 쓴다
  const STYLE_KEY = `iterleaf-note-style-${subject.id}`;
  const [styleId, setStyleIdRaw] = useState(() => { try { return localStorage.getItem(STYLE_KEY) ?? ""; } catch { return ""; } });
  const setStyleId = (id: string) => { setStyleIdRaw(id); try { if (id) localStorage.setItem(STYLE_KEY, id); else localStorage.removeItem(STYLE_KEY); } catch { /* 기억 못 해도 이번엔 쓴다 */ } };
  const [styleFile, setStyleFile] = useState<File | null>(null);
  const OK = /\.(pdf|txt|md)$/i;
  const addFiles = (list: FileList | File[] | null) => {
    const ok = Array.from(list ?? []).filter((f) => OK.test(f.name));
    setFiles((cur) => [...cur, ...ok.filter((f) => !cur.some((c) => c.name === f.name && c.size === f.size))]);
  };

  // 기준이 될 수 있는 것: 앱이 만든 정리본, 또는 사용자가 올린 필기본 PDF
  const bases = materials.filter((m) => m.subjectId === subject.id && m.type === "file" && (m.noteId || m.mimeType === "application/pdf"));
  const base = mode === "update" ? materials.find((m) => m.id === baseId) : undefined;
  const styleOptions = materials.filter((m) => m.subjectId === subject.id && m.type === "file");
  const styleMat = styleOptions.find((m) => m.id === styleId);
  // 스타일로 고른 파일은 정리할 자료에서 뺀다 (내용으로 섞이지 않게)
  const sources = materials.filter((m) => m.subjectId === subject.id && m.type === "file" && !m.noteId && m.id !== base?.id && m.id !== styleMat?.id);
  const mine = jobs.filter((j) => j.subjectId === subject.id);
  const existing = orderedTasks(tasks, subject.id);

  async function refresh() {
    try {
      const all = await listNoteJobs();
      setJobs(all);
      setLoaded(true);
      for (const j of all.filter((x) => x.subjectId === subject.id && x.status === "done" && !items[x.id])) {
        const list = await importNote(j, importable(all).includes(j));
        const has = (t: string) => existing.some((e) => e.title.trim() === t.trim());
        setItems((m) => ({ ...m, [j.id]: { list, on: list.map((x) => !has(x.title)) } }));
      }
    } catch { setLoaded(true); /* 서버가 꺼져 있으면 다음에 */ }
  }
  useEffect(() => {
    if (!canMakeNotes()) return;
    refresh();
    const t = setInterval(refresh, 5000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function start() {
    setBusy(true);
    setMsg("");
    try {
      const fd = new FormData();
      fd.set("subjectId", subject.id);
      fd.set("shortName", subject.shortName);
      fd.set("subjectName", subject.name);
      fd.set("title", title);
      fd.set("scope", scope);
      fd.set("existing", existing.map((t) => `${t.title}(${t.estHours}시간)`).join(", "));
      if (base?.noteId) fd.set("baseNoteId", base.noteId);
      else if (base) {
        const b = await loadBlob(base.id);
        if (!b) throw new Error(t("기준 필기본 파일이 이 기기에 없어요."));
        fd.set("baseFile", new File([b], base.fileName ?? `${base.title}.pdf`, { type: base.mimeType }));
      }
      if (mode === "update" && !base) throw new Error(t("업데이트할 정리본을 골라 주세요."));
      for (const id of picked) {
        const m = materials.find((x) => x.id === id);
        const b = m && (await loadBlob(m.id));
        if (b) fd.append("files", new File([b], m.fileName ?? `${m.title}.pdf`, { type: m.mimeType }));
      }
      // 새로 넣은 파일·전사본·스타일 파일은 자료함에도 넣어 둔다 (다음엔 다시 붙여 넣지 않고 골라 쓰게, 같은 이름·크기는 한 번만)
      const keep = async (f: File, title: string) => {
        if (materials.some((m) => m.subjectId === subject.id && m.fileName === f.name && m.size === f.size)) return;
        const m: Material = { id: uid(), subjectId: subject.id, title, type: "file", fileName: f.name, mimeType: f.type || "text/plain", size: f.size, addedAt: new Date().toISOString(), linkedTaskIds: [] };
        await saveBlob(m.id, f);
        addMaterial(m);
      };
      const trFiles = trs.filter((x) => x.text.trim()).map((x, i) => ({ f: new File([x.text], `전사본-${(x.title.trim() || new Date().toISOString().slice(0, 10) + "-" + (i + 1)).replace(/[/\\:]/g, "-")}.txt`, { type: "text/plain" }), title: t("전사본 · {title}", { title: x.title.trim() || String(i + 1) }) }));
      for (const f of files) await keep(f, f.name.replace(/\.[^.]+$/, ""));
      for (const x of trFiles) await keep(x.f, x.title);
      if (styleFile) await keep(styleFile, styleFile.name.replace(/\.[^.]+$/, ""));
      for (const f of files) fd.append("files", f);
      if (styleFile) fd.set("style", styleFile);
      else if (styleMat) {
        const sb = await loadBlob(styleMat.id);
        if (sb) fd.set("style", new File([sb], styleMat.fileName ?? `${styleMat.title}.${styleMat.noteId ? "html" : "pdf"}`, { type: styleMat.mimeType }));
      }
      for (const x of trFiles) fd.append("files", x.f);
      const r = await fetch("/api/notes", { method: "POST", body: fd });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error);
      setMsg(mode === "update"
        ? base?.noteId ? t("업데이트를 시작했어요. 끝나면 같은 정리본이 새 내용으로 바뀌어요 (이전 버전은 notes 폴더에 남아요).") : t("시작했어요. 끝나면 원본 쪽 사이에 추가 쪽이 끼워진 새 PDF가 자료함에 들어가요. 원본 PDF는 그대로예요.")
        : t("만들기 시작했어요. 자료 분량에 따라 5~30분쯤 걸려요. 창을 닫아도 계속 만들어지고, 끝나면 자료함에 들어가요."));
      setFiles([]);
      setStyleFile(null);
      setPicked([]);
      setBaseId("");
      setTrs([]);
      refresh();
    } catch (e) {
      setMsg((e as Error).message || t("시작하지 못했어요."));
    } finally {
      setBusy(false);
    }
  }

  function addItems(jobId: string) {
    const it = items[jobId];
    const chosen = it.list.filter((_, i) => it.on[i]);
    if (!chosen.length) return;
    let order = (existing.at(-1)?.order ?? -1) + 1;
    const fresh = chosen.map((x) => ({ id: uid(), subjectId: subject.id, title: x.title, estHours: Math.round(x.estHours * 2) / 2, kind: (["study", "practice", "review"].includes(x.kind) ? x.kind : "study") as typeof x.kind, order: order++, doneFraction: 0 }));
    commit(t("공부 항목 {n}개를 추가했어요", { n: fresh.length }), { tasks: [...tasks, ...fresh] });
    setItems((m) => ({ ...m, [jobId]: { ...m[jobId], on: m[jobId].on.map(() => false) } }));
  }

  if (!canMakeNotes()) {
    return <p className="text-sm text-neutral-700">{t("정리본 만들기는 이 Mac에서 서버로 연 앱(http://localhost:3000)에서만 쓸 수 있어요.")}</p>;
  }

  const nNew = picked.length + files.length + trs.filter((t) => t.text.trim()).length;
  return (
    <div className="space-y-3 text-sm">
      <p className="text-[13.5px] leading-relaxed text-neutral-600">{t("강의자료와 녹취 전사본을 넣으면 {ai}가 다 읽고 필기본 양식으로 정리해 줘요. 창을 닫아도 계속 만들어져요.", { ai: aiName })}</p>

      <Step n={1} title={t("어떻게 정리할까요")}>
        <Segmented label={t("정리 방식")} value={mode} onChange={setMode} options={[{ value: "new", label: t("새 정리본") }, { value: "update", label: t("기존 정리본에 더하기") }]} />
        {mode === "update" && (
          <div className="mt-3 space-y-1">
            {bases.map((m) => {
              const on = baseId === m.id;
              return (
                <button key={m.id} onClick={() => { setBaseId(m.id); setTitle(m.noteId ? m.title : t("{title} (업데이트)", { title: m.title })); }} aria-pressed={on}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] transition-colors ${on ? "bg-paper shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "hover:bg-surface"}`}>
                  <span className={`grid h-4 w-4 shrink-0 place-items-center rounded-full ${on ? "bg-accent" : "shadow-[inset_0_0_0_1.5px_var(--color-neutral-300)]"}`}>{on && <span className="h-1.5 w-1.5 rounded-full bg-white" />}</span>
                  <span className="min-w-0 flex-1 truncate font-medium">{m.title}</span>
                  <span className="shrink-0 rounded-md bg-neutral-100 px-1.5 py-px text-[11.5px] text-neutral-500">{m.noteId ? t("정리본") : "PDF"}</span>
                </button>
              );
            })}
            {!bases.length && <p className="text-[13px] text-neutral-500">{t("자료함에 정리본이나 필기본 PDF가 없어요. 필기본 PDF를 먼저 올려 주세요.")}</p>}
            {base && <p className="px-1 pt-1 text-[12.5px] text-neutral-500">{base.noteId ? t("이 정리본에 새 자료 내용을 넣어 보강해요. 기존 내용은 지우지 않아요.") : t("원본 PDF는 한 쪽도 바꾸지 않아요. 새 자료에서 원본에 없는 내용만 같은 펜 색 양식으로 정리해, 알맞은 쪽 사이에 끼운 새 PDF를 만들어요.")}</p>}
          </div>
        )}
      </Step>

      <Step n={2} title={mode === "update" ? t("더할 자료") : t("정리할 자료")} hint={nNew ? t("{n}개 골랐어요", { n: nNew }) : undefined}>
        {sources.length > 0 && (
          <>
            <div className="mb-1 flex items-center">
              <p className="text-[12.5px] text-neutral-500">{t("자료함")}</p>
              <button className="ml-auto text-[12.5px] font-medium text-accent" onClick={() => setPicked(picked.length === sources.length ? [] : sources.map((m) => m.id))}>
                {picked.length === sources.length ? t("전체 해제") : t("전체 선택")}
              </button>
            </div>
            <ul className="mb-2.5 max-h-44 space-y-0.5 overflow-y-auto">
              {sources.map((m) => {
                const on = picked.includes(m.id);
                return (
                  <li key={m.id}>
                    <button role="checkbox" aria-checked={on} onClick={() => setPicked(on ? picked.filter((x) => x !== m.id) : [...picked, m.id])}
                      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-[13.5px] transition-colors hover:bg-surface">
                      <Check on={on} /><Icon name="file" className="h-3.5 w-3.5 shrink-0 text-neutral-400" />
                      <span className={`min-w-0 flex-1 truncate ${on ? "font-medium" : "text-neutral-700"}`}>{m.title}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
        <div
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles(e.dataTransfer.files); }}
          className={`flex flex-wrap items-center gap-2 rounded-xl px-3 py-2.5 transition-colors ${drag ? "bg-accent-soft shadow-[inset_0_0_0_1.5px_var(--color-accent)]" : "bg-paper shadow-[inset_0_0_0_1px_var(--color-neutral-200)]"}`}>
          <Icon name="upload" className="h-4 w-4 text-neutral-400" />
          <span className="flex-1 text-[12.5px] text-neutral-500">{t("새 파일은 끌어다 놓거나")}</span>
          <label className={`${ui.ghost} h-7 cursor-pointer text-[12.5px]`}>{t("파일 고르기")}
            <input type="file" multiple accept=".pdf,.txt,.md" className="sr-only" onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
          <label className={`${ui.ghost} h-7 cursor-pointer text-[12.5px]`}>{t("폴더째")}
            <input type="file" multiple className="sr-only" {...({ webkitdirectory: "", directory: "" } as object)} onChange={(e) => { addFiles(e.target.files); e.target.value = ""; }} />
          </label>
        </div>
        {files.length > 0 && (
          <ul className="mt-2 space-y-0.5">
            {files.map((f, i) => (
              <li key={f.name + i} className="animate-rise flex items-center gap-2 rounded-lg px-2 py-1 text-[13px]">
                <Check on /><span className="min-w-0 flex-1 truncate">{f.name}</span>
                <button className={`${ui.icon} h-6 w-6`} onClick={() => setFiles(files.filter((_, k) => k !== i))} aria-label={t("{name} 빼기", { name: f.name })}><Icon name="x" className="h-3.5 w-3.5" /></button>
              </li>
            ))}
          </ul>
        )}
        {trs.map((tr, i) => (
          <div key={i} className="animate-rise mt-2.5 rounded-xl bg-paper p-2 shadow-[inset_0_0_0_1px_var(--color-neutral-200)]">
            <div className="flex items-center gap-1.5">
              <Icon name="file" className="ml-1 h-3.5 w-3.5 shrink-0 text-neutral-400" />
              <input aria-label={t("전사본 {n} 제목", { n: i + 1 })} className="min-w-0 flex-1 bg-transparent px-1 py-1 text-[13px] font-semibold outline-none placeholder:font-normal placeholder:text-neutral-400"
                value={tr.title} onChange={(e) => setTrs(trs.map((x, k) => (k === i ? { ...x, title: e.target.value } : x)))} placeholder={t("전사본 {n} 제목 (예: 12/1 수업)", { n: i + 1 })} />
              <button className={`${ui.icon} h-6 w-6`} onClick={() => setTrs(trs.filter((_, k) => k !== i))} aria-label={t("전사본 {n} 빼기", { n: i + 1 })}><Icon name="x" className="h-3.5 w-3.5" /></button>
            </div>
            <textarea aria-label={t("전사본 {n} 내용", { n: i + 1 })} className={`${ui.input} mt-1 h-24 resize-y py-2`} value={tr.text} onChange={(e) => setTrs(trs.map((x, k) => (k === i ? { ...x, text: e.target.value } : x)))}
              placeholder={t("클로바노트 등에서 받은 전사본을 그대로 붙여 넣어 주세요.")} autoFocus={!tr.text && i === trs.length - 1} />
          </div>
        ))}
        <button className={`${ui.ghost} mt-1.5 h-7 text-[12.5px]`} onClick={() => setTrs([...trs, { title: "", text: "" }])}><Icon name="plus" className="h-3.5 w-3.5" />{trs.length ? t("전사본 하나 더") : t("녹취 전사본 붙여넣기")}</button>
      </Step>

      <Step n={3} last title={t("마무리")}>
        <div className="space-y-2">
          <input aria-label={t("제목")} className={ui.input} value={title} onChange={(e) => setTitle(e.target.value)} placeholder={t("제목")} />
          <div>
            <span className="mb-1 flex items-baseline gap-2 text-[12.5px] font-semibold text-neutral-600">{t("내 정리 스타일")}<span className="font-normal text-neutral-400">{t("선택 · 예전에 직접 만든 정리")}</span></span>
            <div className="flex items-center gap-1.5">
              <select aria-label={t("내 정리 스타일")} className={`${ui.input} flex-1`} value={styleFile ? "__file" : styleId}
                onChange={(e) => { setStyleFile(null); setStyleId(e.target.value === "__file" ? "" : e.target.value); setPicked((p) => p.filter((x) => x !== e.target.value)); }}>
                <option value="">{t("기본 양식 (펜 색 박스)")}</option>
                {styleOptions.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
                {styleFile && <option value="__file">{styleFile.name}</option>}
              </select>
              <label className={`${ui.ghost} h-8 shrink-0 cursor-pointer text-[12.5px]`}>{t("파일 고르기")}
                <input type="file" accept=".pdf,.txt,.md,.html" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) setStyleFile(f); e.target.value = ""; }} />
              </label>
            </div>
            {(styleMat || styleFile) && <p className="mt-1 text-[12px] text-neutral-500">{t("이 정리의 구성·말투·강조 방식·분량만 따라 하고, 내용은 가져오지 않아요.")}{styleMat && !styleFile ? ` ${t("다음 정리본에도 기억해 둬요.")}` : ""}</p>}
          </div>
          <label className="block">
            <span className="mb-1 flex items-baseline gap-2 text-[12.5px] font-semibold text-neutral-600">{t("지시사항")}<span className="font-normal text-neutral-400">{t("기본 양식보다 우선해서 따라요")}</span></span>
            <textarea aria-label={t("지시사항")} className={`${ui.input} h-28 resize-y py-2 leading-relaxed`} value={scope} onChange={(e) => setScope(e.target.value)}
              placeholder={t("{ai}에게 말하듯 자유롭게 적어 주세요.\n예) Ch13~Ch19만. 시험범위 필기에서 강조한 부분 위주로\n증명은 단계별로 자세히, 계산 예제는 숫자 대입까지\n교수님이 말한 팁은 따로 박스로 모아 줘", { ai: aiName })} />
          </label>
        </div>
      </Step>

      <button className={`${ui.primary} h-10 w-full text-[14px]`} onClick={start} disabled={busy || !nNew || (mode === "update" && !base)}>
        <Icon name="sparkles" className="h-4 w-4" />{busy ? t("보내는 중…") : mode === "update" ? (base ? t("'{title}'에 {n}개 더하기", { title: base.title, n: nNew }) : t("더할 정리본을 골라 주세요")) : nNew ? t("자료 {n}개로 정리본 만들기", { n: nNew }) : t("자료를 골라 주세요")}
      </button>
      {msg && <p className="animate-rise rounded-xl bg-accent-soft px-3.5 py-2.5 text-[13px] text-neutral-800">{msg}</p>}
      <p className="text-[12px] text-neutral-400">{t("녹음 파일은 전사본으로 붙여 넣어 주세요. 새로 넣은 파일과 전사본은 자료함에도 저장돼서 다음엔 위 목록에서 고르면 돼요. 결과는 자료함과 앱 폴더의 notes 폴더에 저장돼요.")}</p>

      <section className="pt-3">
        <h3 className={`${ui.h2} mb-2`}>{t("이 과목 정리본")}</h3>
        {!loaded ? <Skeleton lines={3} className="rounded-2xl bg-surface p-4" /> : !mine.length && <StateCard compact icon="file" title={t("아직 만든 정리본이 없어요")} desc={t("위에서 자료를 고르고 만들면 여기에 진행 상황과 결과가 보여요.")} />}
        <ul className="space-y-2">
          {mine.map((j) => {
            const m = materials.find((x) => x.noteId === j.id);
            const it = items[j.id];
            return (
              <li key={j.id} className="overflow-hidden rounded-2xl bg-surface">
                <div className="flex items-center gap-2.5 px-3.5 pt-3">
                  {/* 만드는 중이면 Iterleaf 책장이 넘어간다 */}
                  {j.status === "running" ? <BrandLoader size={32} /> : (
                    <span className={`grid h-8 w-8 shrink-0 place-items-center rounded-xl ${j.status === "failed" ? "bg-[#fbebe7] text-[#b3452f]" : "bg-paper text-accent shadow-soft"}`}>
                      <Icon name={j.status === "failed" ? "alert" : "file"} className="h-4 w-4" />
                    </span>
                  )}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[14px] font-semibold">{j.title}</span>
                    <span className="block text-[12px] text-neutral-500">{new Date(j.createdAt).toLocaleString(locale, { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })} · {j.baseNoteId ? t("업데이트") : j.baseFile ? t("필기본 PDF +") : t("새 정리본")} · {t("자료 {n}개", { n: j.sources.length })}</span>
                  </span>
                  {j.status === "running" && <span className="rounded-full bg-accent-soft px-2.5 py-1 text-[12px] font-semibold text-accent-strong">{t("만드는 중")}</span>}
                  {j.status === "failed" && <span className="rounded-full bg-[#fbebe7] px-2.5 py-1 text-[12px] font-semibold text-[#b3452f]">{t("실패")}</span>}
                  {j.status === "done" && m && <button className={ui.soft} onClick={() => openMaterial(m)}>{t("열기")}</button>}
                </div>
                {/* 만드는 중: 흐르는 막대 + 실제로 진행되는지 (걸린 시간, 쓴 분량, 마지막으로 쓴 때) */}
                {j.status === "running" ? <RunningInfo job={j} /> : <div className="h-3" />}
                {j.status === "failed" && <p className="-mt-1 px-3.5 pb-3 text-[12px] text-[#b3452f]">{j.error}</p>}
                {it && it.list.length > 0 && (
                  <div className="border-t border-neutral-200/70 px-3.5 py-2.5">
                    <p className="mb-1.5 text-[12.5px] font-semibold text-neutral-500">{t("제안된 공부 항목 {n}개", { n: it.list.length })}</p>
                    <div className="divide-y divide-neutral-200/70">
                    {it.list.map((x, i) => {
                      const dup = existing.find((e) => e.title.trim() === x.title.trim());
                      return (
                      <button key={i} role="checkbox" aria-checked={it.on[i]} onClick={() => setItems((s) => ({ ...s, [j.id]: { ...s[j.id], on: s[j.id].on.map((v, k) => (k === i ? !v : v)) } }))}
                        className="flex w-full items-start gap-2.5 rounded-lg px-1.5 py-2.5 text-left hover:bg-paper">
                        <span className="mt-[3px]"><Check on={it.on[i]} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-start gap-2">
                            <span className="min-w-0 flex-1 text-[13.5px] font-semibold leading-snug">{x.title}</span>
                            <span className="shrink-0 text-[12.5px] font-semibold tabular-nums">{fmtH(Math.round(x.estHours * 2) / 2)}</span>
                          </span>
                          <span className="mt-1 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                            <span className="rounded-md bg-paper px-1.5 py-px text-neutral-600">{KIND[x.kind] ?? t("공부")}</span>
                            {dup && <span className="rounded-md bg-paper px-1.5 py-px text-neutral-500">{t("이미 있음 · 지금 {h}", { h: fmtH(dup.estHours) })}</span>}
                          </span>
                          {x.reason && <span className="mt-1 line-clamp-2 block text-[12px] leading-relaxed text-neutral-500" title={x.reason}>{x.reason}</span>}
                        </span>
                      </button>
                      );
                    })}
                    </div>
                    <button className={`${ui.secondary} mt-1.5`} onClick={() => addItems(j.id)} disabled={!it.on.some(Boolean)}>{t("고른 항목 추가")}</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

/** 만드는 중인 정리본: 단계(읽기 → 쓰기), 걸린 시간, 지금까지 쓴 분량. 쓴 만큼 문서 미리보기 줄이 하나씩 차오른다 */
function RunningInfo({ job }: { job: NoteJob }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const sec = Math.max(0, Math.floor((now - Date.parse(job.createdAt)) / 1000));
  const kb = Math.round((job.progress?.bytes ?? 0) / 1024);
  const since = job.progress?.at ? Math.floor((now - Date.parse(job.progress.at)) / 1000) : null;
  const writing = kb > 0 && since != null && since < 60;
  const stage = !kb ? 0 : writing ? 1 : 2; // 0 읽는 중, 1 쓰는 중, 2 더 읽거나 다듬는 중
  const lines = Math.min(9, Math.max(1, Math.ceil(kb / 6))); // 6KB마다 한 줄
  const W = [92, 78, 85, 64, 88, 72, 95, 58, 80];
  return (
    <div className="px-3.5 pb-3.5 pt-3">
      <div className="flex gap-3">
        {/* 문서 미리보기: 줄이 차오르고 마지막 줄 끝에서 커서가 깜빡인다 */}
        <div className="relative h-[86px] w-[66px] shrink-0 overflow-hidden rounded-lg bg-paper p-2 shadow-soft" aria-hidden="true">
          <div className="mb-1.5 h-1.5 w-3/5 rounded-full bg-accent/70" />
          {Array.from({ length: lines }).map((_, i) => (
            <div key={i} className="note-line mb-[5px] h-[3px] rounded-full bg-neutral-300" style={{ width: `${W[i]}%`, animationDelay: `${i * 0.12}s` }} />
          ))}
          {stage !== 1 && <div className="note-scan pointer-events-none absolute inset-x-0 h-6 bg-gradient-to-b from-transparent via-accent/15 to-transparent" />}
          {stage === 1 && <span className="note-caret absolute h-2 w-[2px] rounded bg-accent" style={{ left: `calc(8px + ${W[lines - 1]}% * 0.68)`, top: 14 + lines * 8 - 2 }} />}
        </div>
        <div className="min-w-0 flex-1">
          <ol className="flex items-center gap-1.5 text-[12px] font-medium">
            {[t("자료 읽기"), t("정리본 쓰기"), t("다듬기")].map((x, i) => (
              <li key={x} className="flex items-center gap-1.5">
                {i > 0 && <span className={`h-px w-3 ${i <= stage ? "bg-accent" : "bg-neutral-300"}`} />}
                <span className={`flex items-center gap-1 rounded-full px-2 py-0.5 transition-colors ${i === stage ? "bg-accent-soft text-accent-strong" : i < stage ? "text-accent" : "text-neutral-400"}`}>
                  {i === stage ? <span className="animate-breathe h-1.5 w-1.5 rounded-full bg-accent" /> : i < stage ? <Icon name="check" className="h-3 w-3" /> : <span className="h-1.5 w-1.5 rounded-full bg-neutral-300" />}
                  {x}
                </span>
              </li>
            ))}
          </ol>
          <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-neutral-200"><div className="note-flow h-full w-1/3 rounded-full bg-accent" /></div>
          <p role="status" className="mt-1.5 flex flex-wrap gap-x-2 text-[12px] tabular-nums text-neutral-500">
            <span>{t("{m}분 {s}초째", { m: Math.floor(sec / 60), s: String(sec % 60).padStart(2, "0") })}</span>
            {kb > 0 && <span>· <b key={kb} className="animate-pop inline-block font-semibold text-neutral-700">{kb}KB</b> {t("작성")}{since != null ? ` · ${t("{when} 갱신", { when: since < 10 ? t("방금") : since < 60 ? t("{n}초 전", { n: since }) : t("{n}분 전", { n: Math.floor(since / 60) }) })}` : ""}</span>}
            <span className="text-neutral-400">· {t("보통 5~30분 · 창을 닫아도 계속돼요")}</span>
          </p>
        </div>
      </div>
    </div>
  );
}
