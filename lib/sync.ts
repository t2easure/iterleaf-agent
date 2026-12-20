import { loadBlob } from "./files";
import { canMakeNotes } from "./notes";
import { dataOf, migrateData, useStore, type Data } from "./store";
import { sideDataOf, useSide, type SideData } from "./side";
import { locale, t as tr } from "./i18n";

// 이 Mac의 서버(localhost)에 상태·자료 파일을 자동으로 복사해 둔다. 파일로 연 HTML에서는 아무것도 하지 않는다.
let timer: ReturnType<typeof setTimeout> | undefined;
let last = "";

export function startAutosave() {
  if (!canMakeNotes()) return () => {};
  const save = () => {
    const d = dataOf(useStore.getState());
    if (!d.subjects.some((s) => !s.sample) && !d.logs.length && !d.materials.length) return; // 예시뿐이면 저장본을 건드리지 않는다
    const body = JSON.stringify({ data: d, side: sideDataOf(useSide.getState()) });
    if (body === last) return;
    fetch("/api/data", { method: "POST", headers: { "content-type": "application/json" }, body }).then((r) => { if (r.ok) last = body; }).catch(() => {});
  };
  const later = () => { clearTimeout(timer); timer = setTimeout(save, 1500); };
  const u1 = useStore.subscribe(later), u2 = useSide.subscribe(later);
  const unsub = () => { u1(); u2(); };
  save();
  syncFiles();
  return unsub;
}

/** 서버에 없는 자료 파일을 올린다 */
export async function syncFiles() {
  const mats = useStore.getState().materials.filter((m) => m.type === "file");
  if (!mats.length) return;
  try {
    const r = await fetch(`/api/data?has=${mats.map((m) => m.id).join(",")}`);
    const { have } = await r.json();
    for (const m of mats.filter((x) => !have.includes(x.id))) {
      const b = await loadBlob(m.id);
      if (b) await fetch(`/api/data?file=${m.id}`, { method: "POST", body: b });
    }
  } catch { /* 다음에 다시 */ }
}

/** 브라우저 저장소가 비었는데 Mac에 저장본이 있으면 복원을 권한다 */
export async function offerRestore() {
  if (!canMakeNotes()) return;
  const st = useStore.getState();
  if (st.logs.length || st.materials.length) return;
  try {
    const j = await (await fetch("/api/data")).json();
    const d: Data | null = j?.data;
    const side: SideData | undefined = j?.side;
    if (!d || (!d.logs?.length && !d.materials?.length)) return;
    if (!confirm(tr("이 브라우저에는 공부 기록이 없어요. 이 Mac에 자동 저장된 데이터({at})로 복원할까요?", { at: new Date(j.savedAt).toLocaleString(locale) }))) return;
    useStore.getState().set(migrateData(d));
    if (side?.chats) useSide.setState({ chats: side.chats, memos: side.memos ?? [], wrong: side.wrong ?? [], retros: side.retros ?? [], planChat: side.planChat ?? [] });
  } catch { /* 저장본 없음 */ }
}
