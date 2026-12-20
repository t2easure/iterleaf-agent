import { loadBlob, saveBlob } from "./files";
import { useStore } from "./store";
import { useSide, type Memo } from "./side";
import type { Material, ProgressLog, Task } from "./types";
import { t as tr } from "./i18n";

/** after쪽 뒤에 한 쪽이 끼면, 그보다 뒤를 가리키던 쪽 번호를 하나씩 민다 (같은 자료만) */
export function shiftPages(materialId: string, after: number, tasks: Task[], logs: ProgressLog[], memos: Memo[]) {
  const sh = (n: number) => (n > after ? n + 1 : n);
  const ofMat = new Set(tasks.filter((t) => t.pages?.materialId === materialId).map((t) => t.id));
  return {
    tasks: tasks.map((t) => (t.pages?.materialId === materialId ? { ...t, pages: { ...t.pages, start: sh(t.pages.start), end: sh(t.pages.end) } } : t)),
    logs: logs.map((l) => (ofMat.has(l.taskId) && l.pageReached != null ? { ...l, pageReached: sh(l.pageReached) } : l)),
    memos: memos.map((m) => (m.materialId === materialId ? { ...m, page: sh(m.page) } : m)),
  };
}

/** 여러 곳에 쪽이 끼었을 때: 원본 after쪽 뒤에 n쪽씩 (after는 모두 원본 쪽 번호 기준) */
export function shiftPagesMany(materialId: string, shifts: { after: number; n: number }[], tasks: Task[], logs: ProgressLog[], memos: Memo[]) {
  const sh = (p: number) => p + shifts.filter((s) => s.after < p).reduce((a, s) => a + s.n, 0);
  const ofMat = new Set(tasks.filter((t) => t.pages?.materialId === materialId).map((t) => t.id));
  return {
    tasks: tasks.map((t) => (t.pages?.materialId === materialId ? { ...t, pages: { ...t.pages, start: sh(t.pages.start), end: sh(t.pages.end) } } : t)),
    logs: logs.map((l) => (ofMat.has(l.taskId) && l.pageReached != null ? { ...l, pageReached: sh(l.pageReached) } : l)),
    memos: memos.map((m) => (m.materialId === materialId ? { ...m, page: sh(m.page) } : m)),
  };
}

/** from~to쪽을 지웠을 때: 그 뒤 쪽 번호는 당기고, 지운 범위 안을 가리키던 것은 from(맨 끝이면 앞 쪽)으로 */
export function unshiftPages(materialId: string, from: number, to: number, total: number, tasks: Task[], logs: ProgressLog[], memos: Memo[]) {
  const cnt = to - from + 1, last = Math.max(1, total - cnt);
  const sh = (p: number) => Math.min(last, Math.max(1, p > to ? p - cnt : p >= from ? from : p));
  const ofMat = new Set(tasks.filter((t) => t.pages?.materialId === materialId).map((t) => t.id));
  return {
    tasks: tasks.map((t) => (t.pages?.materialId === materialId ? { ...t, pages: { ...t.pages, start: sh(t.pages.start), end: sh(t.pages.end) } } : t)),
    logs: logs.map((l) => (ofMat.has(l.taskId) && l.pageReached != null ? { ...l, pageReached: sh(l.pageReached) } : l)),
    memos: memos.filter((m) => !(m.materialId === materialId && m.page >= from && m.page <= to)).map((m) => (m.materialId === materialId ? { ...m, page: sh(m.page) } : m)),
  };
}

/** "p.30 지워 줘", "30~32쪽 삭제", "이 쪽 빼 줘" 같은 쪽 지우기 요청이면 지울 범위. 다른 요청이 섞여 있으면 null (AI에 맡긴다) */
export function parsePageDelete(text: string, current?: number): { from: number; to: number } | null {
  const s = text.trim();
  if (!/(지워|지우|삭제|빼|없애|제거|delete|remove)/i.test(s) || /(추가|더해|더하|넣어|설명|고쳐|바꿔|요약|정리|옮겨)/.test(s)) return null;
  // 숫자(또는 범위)에 p·쪽·페이지 표시가 붙은 첫 덩어리
  for (const m of s.matchAll(/(p\.?\s*)?(\d+)(?:\s*(?:~|-|–|부터)\s*(?:p\.?\s*)?(\d+))?\s*(p\b|쪽|페이지|page)?/gi)) {
    if (!m[1] && !m[4]) continue;
    const a = +m[2], b = m[3] ? +m[3] : a;
    return a > 0 && b >= a ? { from: a, to: b } : null;
  }
  if (current && /(이|현재|지금)\s*(쪽|페이지)/.test(s)) return { from: current, to: current };
  return null;
}

/** from~to쪽을 지운다. 원본은 백업하고, 공부 범위·메모 쪽 번호를 맞춘다 */
export async function deletePages(m: Material, from: number, to: number) {
  const { PDFDocument } = await import("pdf-lib");
  const orig = await loadBlob(m.id);
  if (!orig) throw new Error(tr("이 기기에 자료 파일이 없어요"));
  const doc = await PDFDocument.load(await orig.arrayBuffer());
  const n = doc.getPageCount();
  if (from < 1 || to > n || to - from + 1 >= n) throw new Error(tr("{n}쪽짜리 자료라 그 범위는 지울 수 없어요.", { n }));
  for (let i = to; i >= from; i--) doc.removePage(i - 1);
  await replacePdf(m, orig, await doc.save(), (st) => {
    const next = unshiftPages(m.id, from, to, n, st.tasks, st.logs, useSide.getState().memos);
    st.set({ tasks: next.tasks, logs: next.logs });
    useSide.setState({ memos: next.memos });
  });
}

/** 가장 최근 백업으로 되돌린다 (그 백업은 지운다). 되돌린 백업이 없으면 false */
export async function restoreLatest(m: Material): Promise<boolean> {
  const r = await fetch(`/api/data?backups=${m.id}`);
  const { backups } = (await r.json()) as { backups: string[] };
  const id = backups?.[0];
  const b = id && (await loadBlob(id));
  if (!id || !b) return false;
  const cur = await loadBlob(m.id);
  await replacePdf(m, cur ?? b, new Uint8Array(await b.arrayBuffer()), undefined, false);
  await fetch(`/api/data?file=${id}`, { method: "DELETE" }).catch(() => {});
  return true;
}

/** 이미지를 PNG 바이트로 (PNG·JPG가 아니어도 캔버스로 바꿔 넣는다) */
async function toPng(img: Blob) {
  const bmp = await createImageBitmap(img);
  const c = document.createElement("canvas");
  c.width = bmp.width; c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  const out = await new Promise<Blob>((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error(tr("이미지를 읽지 못했어요")))), "image/png"));
  return new Uint8Array(await out.arrayBuffer());
}

/** 원본을 백업한 뒤 고친 PDF로 바꾸고, 열려 있던 PDF 칸을 버려 새 파일로 다시 열리게 한다 */
async function replacePdf(m: Material, orig: Blob, bytes: Uint8Array, patch?: (st: ReturnType<typeof useStore.getState>) => void, backup = true) {
  if (backup) await saveBlob(`${m.id}-backup-${Date.now()}`, orig); // 되돌릴 수 있게 원본 보관
  const out = new Blob([bytes as BlobPart], { type: "application/pdf" });
  await saveBlob(m.id, out);
  const st = useStore.getState();
  st.set({ materials: st.materials.map((x) => (x.id === m.id ? { ...x, size: out.size } : x)) });
  patch?.(useStore.getState());
  const side = useSide.getState(), f = side.frames[m.id];
  if (f) URL.revokeObjectURL(f.base);
  const frames = { ...side.frames }; delete frames[m.id];
  useSide.setState({ frames });
}

/**
 * page쪽 위에 이미지를 그려 넣는다. rect는 쪽 크기 대비 비율(왼쪽 위 기준 x·y·w·h, 0~1)이고, 그 칸 안에 비율을 지켜 맞춘다.
 * shortcut: 돌려 놓은(rotate) 쪽이나 잘린 영역(CropBox)이 다른 쪽은 위치가 어긋날 수 있다. 그런 자료가 생기면 회전·CropBox를 반영한다.
 */
export async function placeImageOnPage(m: Material, pageNo: number, rect: { x: number; y: number; w: number; h: number }, image: Blob) {
  const { PDFDocument } = await import("pdf-lib");
  const orig = await loadBlob(m.id);
  if (!orig) throw new Error(tr("이 기기에 자료 파일이 없어요"));
  const doc = await PDFDocument.load(await orig.arrayBuffer());
  const page = doc.getPage(Math.min(Math.max(1, pageNo), doc.getPageCount()) - 1);
  const { width: W, height: H } = page.getSize();
  const png = await doc.embedPng(await toPng(image));
  const bw = rect.w * W, bh = rect.h * H;
  const k = Math.min(bw / png.width, bh / png.height);
  const w = png.width * k, h = png.height * k;
  const x = rect.x * W + (bw - w) / 2, top = rect.y * H + (bh - h) / 2;
  page.drawImage(png, { x, y: H - top - h, width: w, height: h });
  await replacePdf(m, orig, await doc.save());
}

/**
 * PDF의 after쪽 뒤에 이미지를 새 쪽으로 넣는다. 원본은 '<id>-backup-<시각>'으로 남긴다.
 * 넣은 쪽 번호를 돌려준다.
 */
export async function insertImagePage(m: Material, after: number, image: Blob) {
  const { PDFDocument } = await import("pdf-lib");
  const orig = await loadBlob(m.id);
  if (!orig) throw new Error(tr("이 기기에 자료 파일이 없어요"));
  const doc = await PDFDocument.load(await orig.arrayBuffer());
  const n = doc.getPageCount();
  const at = Math.min(Math.max(0, Math.round(after)), n); // 0이면 맨 앞, n이면 맨 뒤
  const ref = doc.getPage(Math.max(0, Math.min(at, n) - 1)).getSize(); // 앞 쪽과 같은 크기
  const png = await doc.embedPng(await toPng(image));
  const margin = 28;
  const k = Math.min((ref.width - margin * 2) / png.width, (ref.height - margin * 2) / png.height, 2);
  const w = png.width * k, h = png.height * k;
  const page = doc.insertPage(at, [ref.width, ref.height]);
  page.drawImage(png, { x: (ref.width - w) / 2, y: ref.height - margin - h, width: w, height: h }); // 위쪽부터
  await replacePdf(m, orig, await doc.save(), (st) => {
    const next = shiftPages(m.id, at, st.tasks, st.logs, useSide.getState().memos);
    st.set({ tasks: next.tasks, logs: next.logs });
    useSide.setState({ memos: next.memos });
  });
  return at + 1;
}
