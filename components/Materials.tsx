"use client";
import { useState } from "react";
import { saveBlob, openMaterial } from "@/lib/files";
import { hideNote } from "@/lib/notes";
import { uid, useStore } from "@/lib/store";
import type { Material, Task } from "@/lib/types";
import { Icon, ui } from "./ui";
import { t } from "@/lib/i18n";

/** 공부 항목에 연결된 자료를 바로 여는 작은 링크 */
export function MaterialLinks({ taskId }: { taskId: string }) {
  const all = useStore((s) => s.materials);
  const rng = useStore((s) => s.tasks.find((t) => t.id === taskId)?.pages);
  const base = rng && all.find((m) => m.id === rng.materialId);
  const mats = all.filter((m) => m.linkedTaskIds.includes(taskId) && m.id !== base?.id);
  if (!mats.length && !base) return null;
  return (
    <div className="mt-1.5 flex flex-wrap gap-1.5">
      {base && rng && (
        <button onClick={() => openMaterial(base, rng.start)} title={t("{title} p.{p} 열기", { title: base.title, p: rng.start })} aria-label={t("{title} 열기", { title: base.title })}
          className="flex max-w-full items-center gap-1 rounded-lg bg-accent-soft px-2 py-1 text-[13px] text-accent-strong hover:bg-indigo-100">
          <Icon name="file" className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{base.title} · p.{rng.start}–{rng.end}</span>
        </button>
      )}
      {mats.map((m) => (
        <button key={m.id} onClick={() => openMaterial(m)} title={t("{title} 열기", { title: m.title })} aria-label={t("{title} 열기", { title: m.title })}
          className="flex max-w-full items-center gap-1 rounded-lg bg-neutral-100 px-2 py-1 text-[13px] text-neutral-700 hover:bg-neutral-200">
          <Icon name={m.type === "link" ? "link" : "file"} className="h-3.5 w-3.5 shrink-0" />
          <span className="truncate">{m.title}{m.pageRef ? ` · ${m.pageRef}` : ""}</span>
        </button>
      ))}
    </div>
  );
}

const Chip = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button onClick={onClick} aria-pressed={on}
    className={`rounded-md px-2 py-0.5 text-[12.5px] ${on ? "bg-neutral-900 text-white" : "bg-white text-neutral-500 shadow-soft hover:text-neutral-900"}`}>{children}</button>
);

export function MaterialBox({ subjectId, tasks }: { subjectId: string; tasks: Task[] }) {
  const { materials, addMaterial, removeMaterial, set, subjects } = useStore();
  const mine = materials.filter((m) => m.subjectId === subjectId);
  const [linked, setLinked] = useState<string[]>([]);
  const [pageRef, setPageRef] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<string | null>(null); // 공부 항목 연결을 펼친 자료 (새 자료는 "new")
  const [tr, setTr] = useState<{ title: string; text: string } | null>(null); // 붙여 넣는 녹취 전사본
  const saveTr = async () => {
    if (!tr?.text.trim()) return;
    const name = tr.title.trim() || new Date().toISOString().slice(0, 10);
    const safe = name.replace(/[/\\:]/g, "-");
    await upload([new File([tr.text], `전사본-${safe}.txt`, { type: "text/plain" })], t("전사본 · {title}", { title: name }));
    setTr(null);
  };

  const base = () => ({ id: uid(), subjectId, addedAt: new Date().toISOString(), linkedTaskIds: linked, pageRef: pageRef.trim() || undefined });

  async function upload(files: FileList | File[] | null, title?: string) {
    if (!files?.length) return;
    setBusy(true);
    setError("");
    try {
      for (const f of Array.from(files)) {
        const m: Material = { ...base(), title: title ?? f.name.replace(/\.[^.]+$/, ""), type: "file", fileName: f.name, mimeType: f.type, size: f.size };
        await saveBlob(m.id, f);
        addMaterial(m);
      }
      setPageRef("");
    } catch (e) {
      setError((e as Error | null)?.message || t("파일을 저장하지 못했어요."));
    } finally {
      setBusy(false);
    }
  }

  function addLink() {
    let host = "";
    try { host = new URL(url).hostname; } catch { /* 아래에서 안내 */ }
    if (!/^https?:\/\//.test(url) || !host) return setError(t("https:// 로 시작하는 주소를 넣어 주세요."));
    addMaterial({ ...base(), title: host.replace(/^www\./, ""), type: "link", url });
    setUrl("");
    setError("");
  }

  const toggle = (m: Material, tid: string) =>
    set({ materials: materials.map((x) => (x.id !== m.id ? x : { ...x, linkedTaskIds: x.linkedTaskIds.includes(tid) ? x.linkedTaskIds.filter((y) => y !== tid) : [...x.linkedTaskIds, tid] })) });
  const rename = (m: Material, patch: Partial<Material>) => set({ materials: materials.map((x) => (x.id === m.id ? { ...x, ...patch } : x)) });
  // 잘못 넣은 자료를 다른 과목으로 (이 과목 공부 항목 연결은 풀린다)
  const moveTo = (m: Material, sid: string) => set({ materials: materials.map((x) => (x.id === m.id ? { ...x, subjectId: sid, linkedTaskIds: [] } : x)) });

  return (
    <div className="space-y-4 pb-2 pt-2">
      {mine.length > 0 && (
        <ul className="@container divide-y divide-neutral-200/70 rounded-xl bg-neutral-50">
          {mine.map((m) => {
            const on = tasks.filter((t) => m.linkedTaskIds.includes(t.id));
            return (
            <li key={m.id} className="px-3 py-2.5">
              {/* 좁으면 제목은 윗줄 전체, 쪽·크기·옮기기·삭제는 아랫줄 */}
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <button className="flex min-w-0 flex-1 basis-full items-center gap-2 text-left text-[15px] hover:underline @[30rem]:basis-0" onClick={() => openMaterial(m)}>
                  <Icon name={m.type === "link" ? "link" : "file"} className="h-4 w-4 shrink-0 text-neutral-500" />
                  <span className="truncate">{m.title}</span>
                </button>
                <input className="ml-4 h-7 w-24 shrink-0 @[30rem]:ml-0 rounded-md bg-transparent px-2 text-[13px] outline-none placeholder:text-neutral-400 hover:bg-white focus:bg-white focus:shadow-soft" placeholder={t("열 쪽 p.12")} aria-label={t("열 쪽")} value={m.pageRef ?? ""}
                  onChange={(e) => rename(m, { pageRef: e.target.value || undefined })} />
                {m.size != null && <span className="w-12 shrink-0 text-right text-[13px] tabular-nums text-neutral-400">{(m.size / 1e6).toFixed(1)}MB</span>}
                {subjects.length > 1 && (
                  <select value="" onChange={(e) => e.target.value && moveTo(m, e.target.value)} aria-label={t("{title} 다른 과목으로 옮기기", { title: m.title })} title={t("다른 과목으로 옮기기")}
                    className="h-8 w-[76px] shrink-0 cursor-pointer rounded-lg bg-transparent px-1.5 text-[12.5px] text-neutral-500 outline-none hover:bg-white hover:text-neutral-900 focus-visible:ring-2 focus-visible:ring-accent">
                    <option value="">{t("옮기기")}</option>
                    {subjects.filter((s) => s.id !== subjectId).map((s) => <option key={s.id} value={s.id}>{s.shortName}</option>)}
                  </select>
                )}
                <button className={`${ui.icon} ml-auto h-8 w-8 hover:text-red-600 @[30rem]:ml-0`} aria-label={t("{title} 삭제", { title: m.title })} onClick={() => { if (!confirm(t("'{title}' 자료를 지울까요?", { title: m.title }))) return; if (m.noteId) hideNote(m.noteId); removeMaterial(m.id); }}>
                  <Icon name="trash" className="h-4 w-4" />
                </button>
              </div>
              {tasks.length > 0 && (
                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-6">
                  {open === m.id
                    ? tasks.map((t) => <Chip key={t.id} on={m.linkedTaskIds.includes(t.id)} onClick={() => toggle(m, t.id)}>{t.title}</Chip>)
                    : on.map((t) => <span key={t.id} className="rounded-md bg-white px-2 py-0.5 text-[12.5px] text-neutral-700 shadow-soft">{t.title}</span>)}
                  <button className="rounded-md px-1.5 py-0.5 text-[12.5px] text-accent hover:bg-white" onClick={() => setOpen(open === m.id ? null : m.id)} aria-expanded={open === m.id}>
                    {open === m.id ? t("완료") : on.length ? t("연결 바꾸기") : t("공부 항목에 연결")}
                  </button>
                </div>
              )}
            </li>
            );
          })}
        </ul>
      )}

      <div className="space-y-2">
        {tasks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[13px] text-neutral-500">{t("새 자료 연결:")}</span>
            {open === "new"
              ? tasks.map((t) => <Chip key={t.id} on={linked.includes(t.id)} onClick={() => setLinked(linked.includes(t.id) ? linked.filter((x) => x !== t.id) : [...linked, t.id])}>{t.title}</Chip>)
              : tasks.filter((t) => linked.includes(t.id)).map((t) => <span key={t.id} className="rounded-md bg-neutral-100 px-2 py-0.5 text-[12.5px] text-neutral-700">{t.title}</span>)}
            <button className="rounded-md px-1.5 py-0.5 text-[12.5px] text-accent hover:bg-neutral-100" onClick={() => setOpen(open === "new" ? null : "new")} aria-expanded={open === "new"}>
              {open === "new" ? t("완료") : linked.length ? t("바꾸기") : t("공부 항목 고르기")}
            </button>
          </div>
        )}
        <input className={ui.input} placeholder={t("열 쪽 (선택, 예: p.12–20)")} aria-label={t("새 자료의 열 쪽")} value={pageRef} onChange={(e) => setPageRef(e.target.value)} />
        <label
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); upload(e.dataTransfer.files); }}
          className={`flex cursor-pointer flex-col items-center gap-1 rounded-xl border-[1.5px] border-dashed px-4 py-5 text-center text-[15px] transition-colors ${drag ? "border-neutral-900 bg-neutral-50" : "border-neutral-300 text-neutral-500 hover:border-neutral-400"}`}>
          <Icon name="upload" className="h-5 w-5" />
          {busy ? t("저장하는 중이에요…") : t("PDF나 파일을 끌어다 놓거나 눌러서 고르세요")}
          <input type="file" multiple className="sr-only" onChange={(e) => { upload(e.target.files); e.target.value = ""; }} />
        </label>
        {/* 녹취 전사본: 붙여 넣으면 텍스트 자료로 저장 (정리본 만들 때 골라 쓸 수 있다) */}
        {tr ? (
          <div className="animate-rise rounded-xl bg-surface p-2.5">
            <input className={`${ui.input} h-8 text-[13px]`} placeholder={t("전사본 제목 (예: 12/1 수업)")} aria-label={t("전사본 제목")} value={tr.title} onChange={(e) => setTr({ ...tr, title: e.target.value })} />
            <textarea autoFocus className={`${ui.input} mt-1.5 h-28 resize-y py-2 text-[13px]`} placeholder={t("클로바노트 등에서 받은 전사본을 그대로 붙여 넣어 주세요.")} aria-label={t("전사본 내용")} value={tr.text} onChange={(e) => setTr({ ...tr, text: e.target.value })} />
            <div className="mt-1.5 flex justify-end gap-2">
              <button className={ui.ghost} onClick={() => setTr(null)}>{t("취소")}</button>
              <button className={ui.primary} onClick={saveTr} disabled={busy || !tr.text.trim()}>{t("자료함에 저장")}</button>
            </div>
          </div>
        ) : (
          <button className={`${ui.secondary} w-full`} onClick={() => setTr({ title: "", text: "" })}><Icon name="file" className="h-4 w-4" />{t("녹취 전사본 붙여넣기")}</button>
        )}
        <div className="flex gap-2">
          <input className={ui.input} placeholder={t("링크 (Google Drive, Claude 공유 링크 등)")} aria-label={t("링크 주소")} value={url} onChange={(e) => setUrl(e.target.value)} />
          <button className={ui.secondary} onClick={addLink} disabled={!url.trim()}>{t("추가")}</button>
        </div>
        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </div>
  );
}
