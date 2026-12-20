import { get, set } from "idb-keyval";
import JSZip from "jszip";
import type { Material } from "./types";
import { dataOf, migrateData, useStore, type Data } from "./store";
import { useSide } from "./side";
import { t as tr } from "./i18n";

// 파일 본문은 브라우저 IndexedDB에만 둔다 (repo·public/에 절대 넣지 않음).
export const isQuota = (e: unknown) =>
  e instanceof DOMException && (e.name === "QuotaExceededError" || e.name === "NS_ERROR_DOM_QUOTA_REACHED");

export async function saveBlob(id: string, blob: Blob) {
  // localhost면 이 Mac의 data/files에도 복사 (브라우저 저장소가 지워져도 남도록)
  if (typeof location !== "undefined" && location.protocol === "http:" && ["localhost", "127.0.0.1"].includes(location.hostname))
    fetch(`/api/data?file=${id}`, { method: "POST", body: blob }).catch(() => {});
  try {
    await set(id, blob);
  } catch (e) {
    if (isQuota(e)) throw new Error(tr("저장 공간이 부족해요. 안 쓰는 자료를 지운 뒤 다시 올려 주세요."));
    // Safari 비공개 창 등은 Blob 저장을 거부한다: 파일 내용(ArrayBuffer)으로 다시 저장해 본다
    try {
      await set(id, { buf: await blob.arrayBuffer(), type: blob.type });
    } catch (e2) {
      if (isQuota(e2)) throw new Error(tr("저장 공간이 부족해요. 안 쓰는 자료를 지운 뒤 다시 올려 주세요."));
      throw new Error(tr("이 브라우저 창에서는 파일을 저장할 수 없어요. 비공개 창이라면 일반 창에서 열어 주세요."));
    }
  }
}

/** 저장한 파일 읽기 (Blob 또는 ArrayBuffer로 저장된 것 모두) */
export async function loadBlob(id: string): Promise<Blob | undefined> {
  const v = await get<Blob | { buf: ArrayBuffer; type: string }>(id);
  if (!v) {
    // 브라우저에 없으면 이 Mac에 저장해 둔 사본에서 가져온다
    if (typeof location !== "undefined" && location.protocol === "http:") {
      try {
        const r = await fetch(`/api/data?file=${id}`);
        if (r.ok) { const b = await r.blob(); await set(id, b).catch(() => {}); return b; }
      } catch { /* 없음 */ }
    }
    return undefined;
  }
  return v instanceof Blob ? v : new Blob([v.buf], { type: v.type });
}

const pageOf = (ref?: string) => ref?.match(/\d+/)?.[0];

/** 팝업 차단을 피하려고 창을 먼저 연 뒤 주소를 넣는다. */
/** 자료를 앱 오른쪽 패널에서 연다. newTab이면 예전처럼 새 탭. 링크는 항상 새 탭. */
export async function openMaterial(m: Material, pageOverride?: number, newTab = false) {
  if (m.type === "link") return void window.open(m.url, "_blank", "noopener");
  const w = newTab ? window.open("", "_blank") : null;
  const page0 = Number(pageOverride ?? pageOf(m.pageRef)) || undefined;
  const kept = useSide.getState().frames[m.id];
  if (kept && !newTab) return useSide.getState().view({ material: m, url: kept.base, page: pageOverride ? page0 : undefined }); // 이미 연 자료: 보던 쪽 유지
  const blob = await loadBlob(m.id);
  if (!blob) {
    w?.close();
    return alert(tr("이 기기에는 파일이 없어요. 전체 백업(zip)에서 가져와 주세요."));
  }
  const page = Number(pageOverride ?? pageOf(m.pageRef)) || undefined;
  // Mac 사본에서 온 파일은 형식이 octet-stream이라 그대로면 화면에 안 뜨고 내려받아진다
  const typed = m.mimeType && blob.type !== m.mimeType ? new Blob([blob], { type: m.mimeType }) : blob;
  const url = URL.createObjectURL(typed) + (page ? `#page=${page}` : "");
  if (newTab) {
    if (w) w.location.href = url;
    else window.location.href = url;
    return;
  }
  useSide.getState().view({ material: m, url, page });
}

const download = (blob: Blob, name: string) => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
const stamp = () => new Date().toISOString().slice(0, 10);

export const exportJson = () =>
  download(new Blob([JSON.stringify(dataOf(useStore.getState()), null, 2)], { type: "application/json" }), `study-planner-${stamp()}.json`);

function applyData(d: unknown) {
  useStore.getState().commit(tr("백업을 불러왔어요"), migrateData(d));
}

export async function importJson(file: File) {
  applyData(JSON.parse(await file.text()));
}

export async function exportZip() {
  const zip = new JSZip();
  const d = dataOf(useStore.getState());
  zip.file("data.json", JSON.stringify(d, null, 2));
  for (const m of d.materials.filter((m) => m.type === "file")) {
    const b = await loadBlob(m.id);
    if (b) zip.file(`files/${m.id}`, b);
  }
  download(await zip.generateAsync({ type: "blob" }), `study-planner-full-${stamp()}.zip`);
}

export async function importZip(file: File) {
  const zip = await JSZip.loadAsync(file);
  const json = zip.file("data.json");
  if (!json) throw new Error(tr("플래너 전체 백업 파일이 아니에요."));
  const d: Data = migrateData(JSON.parse(await json.async("string")));
  for (const m of d.materials ?? []) {
    const f = zip.file(`files/${m.id}`);
    if (f) await saveBlob(m.id, new Blob([await f.async("arraybuffer")], { type: m.mimeType }));
  }
  applyData(d);
}
