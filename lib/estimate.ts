import { create } from "zustand";
import { loadBlob } from "./files";
import { paceText } from "./pace";
import { t as tr } from "./i18n";
import type { Material, ProgressLog, Subject, Task } from "./types";

// 자료로 시간 계산: 창과 따로 돈다. 창을 닫아도 계산은 이어지고, 왼쪽 바에 진행·완료가 보인다.
// (새로고침하면 진행 중인 계산은 결과를 받지 못한다: 메모리에만 둔다)
export type Est = { taskId?: string; title?: string; kind?: Task["kind"]; doc: string; start: number; end: number; estHours: number; difficulty?: string; reason?: string };
export type EstResult = { tasks: Est[]; missing: Est[]; docIds: string[] };
export type EstJob = { subjectId: string; shortName: string; since: number; docTitles: string[]; status: "running" | "done" | "failed"; res?: EstResult; error?: string };

export const useEst = create<{ jobs: Record<string, EstJob> }>(() => ({ jobs: {} }));
const put = (sid: string, patch: Partial<EstJob>) => useEst.setState((s) => ({ jobs: { ...s.jobs, [sid]: { ...s.jobs[sid], ...patch } as EstJob } }));
export const clearEst = (sid: string) => useEst.setState((s) => { const jobs = { ...s.jobs }; delete jobs[sid]; return { jobs }; });

const extOf = (name: string) => /\.[^./\\]*$/.exec(name)?.[0] || ".pdf";

export async function startEstimate(p: { subject: Subject; docs: Material[]; list: Task[]; tasks: Task[]; logs: ProgressLog[] }) {
  const sid = p.subject.id;
  if (useEst.getState().jobs[sid]?.status === "running") return;
  put(sid, { subjectId: sid, shortName: p.subject.shortName, since: Date.now(), docTitles: p.docs.map((m) => m.title), status: "running", res: undefined, error: undefined });
  try {
    const fd = new FormData();
    fd.set("subjectName", p.subject.name);
    fd.set("tasks", JSON.stringify(p.list.map((t) => ({ taskId: t.id, title: t.title, kind: t.kind, 현재예상: t.estHours, 완료율: Math.round(t.doneFraction * 100) }))));
    const ids: string[] = [], names: string[] = [];
    for (const m of p.docs) {
      const b = await loadBlob(m.id);
      const fileName = m.fileName ?? `${m.title}.pdf`;
      if (b) { fd.append("files", new File([b], fileName, { type: m.mimeType })); ids.push(m.id); names.push(`doc${ids.length}${extOf(fileName)}`); }
    }
    // 이미 한 공부의 실제 시간·진도·쪽당 속도 (이 과목 자세히 + 전체 요약)
    fd.set("history", paceText({ subjectId: sid, tasks: [...p.list, ...p.tasks.filter((t) => t.subjectId !== sid)], logs: p.logs, docName: (id) => names[ids.indexOf(id)] }));
    const r = await fetch("/api/estimate", { method: "POST", body: fd });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    const t: Est[] = (j.tasks ?? []).filter((x: Est) => p.list.some((y) => y.id === x.taskId) && x.end >= x.start && x.estHours > 0);
    const mi: Est[] = (j.missing ?? []).filter((x: Est) => x.title && x.end >= x.start && x.estHours > 0);
    put(sid, { status: "done", res: { tasks: t, missing: mi, docIds: ids } });
  } catch (e) {
    put(sid, { status: "failed", error: (e as Error).message || tr("계산하지 못했어요.") });
  }
}
