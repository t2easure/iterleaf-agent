import { loadBlob, saveBlob } from "./files";
import { useSide } from "./side";
import { shiftPagesMany } from "./pdfEdit";
import { uid, useStore } from "./store";
import type { Task } from "./types";
import { t as tr } from "./i18n";

export type NoteJob = {
  id: string; subjectId: string; shortName: string; title: string; createdAt: string;
  status: "running" | "done" | "failed"; error?: string; finishedAt?: string; sources: string[];
  baseNoteId?: string; baseFile?: string; hidden?: boolean; pdf?: boolean;
  replaces?: string; shifts?: { after: number; n: number }[]; // 자료 창에서 말로 고친 결과: 이 자료를 바꾸고, 끼운 쪽만큼 쪽 번호를 민다
  progress?: { bytes: number; at?: string }; // 만드는 중: 지금까지 쓴 본문 크기, 마지막으로 쓴 시각
};
export type NoteItem = { title: string; kind: Task["kind"]; estHours: number; reason?: string };

// 이 Mac에서 띄운 앱(npm run dev)일 때만 정리본을 만들 수 있다
export const canMakeNotes = () =>
  typeof location !== "undefined" && location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname);

export async function listNoteJobs(): Promise<NoteJob[]> {
  const r = await fetch("/api/notes");
  if (!r.ok) throw new Error(tr("정리본 목록을 불러오지 못했어요."));
  return (await r.json()).jobs;
}

/** 자료함에 넣을 완성본: 지운 것(hidden)과 새 버전으로 대체된 옛 버전은 뺀다 */
export const importable = (all: NoteJob[]) =>
  all.filter((x) => x.status === "done" && !x.hidden && !all.some((y) => y.baseNoteId === x.id && y.status !== "failed"));

/** 자료함에서 지운 정리본을 서버에 숨김으로 표시 (다시 들어오지 않게) */
export const hideNote = (id: string) => fetch("/api/notes", { method: "PATCH", body: JSON.stringify({ id }) }).catch(() => {});

/** 완성된 정리본을 자료함(IndexedDB)에 넣는다. 이미 넣은 것은 건너뛴다. 제안 공부 항목을 돌려준다. */
export async function importNote(job: NoteJob, add = true): Promise<NoteItem[]> {
  const r = await fetch(`/api/notes?id=${job.id}`);
  if (!r.ok) return [];
  const { html, items } = (await r.json()) as { html: string; items: NoteItem[] };
  const st = useStore.getState();
  if (add && !st.materials.some((m) => m.noteId === job.id) && st.subjects.some((s) => s.id === job.subjectId)) {
    // 원본 PDF에 끼워 넣은 정리본이면 그 PDF를, 아니면 HTML 정리본을 넣는다
    const pdf = job.pdf ? await fetch(`/api/notes?id=${job.id}&raw=pdf`).then((x) => (x.ok ? x.blob() : null)) : null;
    const blob = pdf ?? new Blob([html], { type: "text/html" });
    // 기존 정리본을 고친 새 버전이면 같은 자료를 새 내용으로 바꾼다 (연결한 공부 항목 유지, 이전 버전은 notes 폴더에 남음)
    const prev = job.baseNoteId ? st.materials.find((m) => m.noteId === job.baseNoteId) : undefined;
    const target = job.replaces ? st.materials.find((m) => m.id === job.replaces) : undefined;
    if (target && pdf) {
      // 말로 고친 PDF: 원본은 백업해 두고 같은 자료를 바꾼다. 끼운 쪽만큼 공부 범위·메모 쪽 번호를 민다
      const old = await loadBlob(target.id);
      if (old) await saveBlob(`${target.id}-backup-${Date.now()}`, old);
      await saveBlob(target.id, pdf);
      const side = useSide.getState();
      const next = shiftPagesMany(target.id, job.shifts ?? [], st.tasks, st.logs, side.memos);
      st.set({ tasks: next.tasks, logs: next.logs, materials: st.materials.map((m) => (m.id === target.id ? { ...m, noteId: job.id, size: pdf.size, mimeType: "application/pdf" } : m)) });
      const f = side.frames[target.id];
      if (f) URL.revokeObjectURL(f.base);
      const frames = { ...side.frames }; delete frames[target.id];
      useSide.setState({ memos: next.memos, frames });
      return [];
    }
    if (prev) {
      await saveBlob(prev.id, blob);
      st.set({ materials: st.materials.map((m) => (m.id === prev.id ? { ...m, noteId: job.id, size: blob.size, addedAt: new Date().toISOString() } : m)) });
      return Array.isArray(items) ? items.filter((x) => x && typeof x.title === "string" && x.estHours > 0) : [];
    }
    const id = uid();
    await saveBlob(id, blob);
    st.addMaterial({ id, subjectId: job.subjectId, title: job.title, type: "file", fileName: `${job.title}.${pdf ? "pdf" : "html"}`, mimeType: pdf ? "application/pdf" : "text/html", size: blob.size, addedAt: new Date().toISOString(), linkedTaskIds: [], noteId: job.id });
  }
  return Array.isArray(items) ? items.filter((x) => x && typeof x.title === "string" && x.estHours > 0) : [];
}
