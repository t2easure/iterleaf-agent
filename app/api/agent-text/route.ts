import { existsSync } from "node:fs";
import path from "node:path";
import { DATA_ROOT } from "@/lib/server/dataRoot";
import { pdfToTextFile } from "@/lib/server/pdftext";

// Agent가 자료 본문을 읽을 수 있게 PDF 글자를 미리 뽑아 둔다(질문하기와 같은 '<자료 id>.txt'). 로컬 전용.
const local = (req: Request) => ["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) && !process.env.VERCEL;
const safeId = (id: unknown) => (typeof id === "string" && /^[\w-]{1,80}$/.test(id) ? id : null);

export async function POST(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  const { ids } = await req.json().catch(() => ({ ids: [] }));
  const out: Record<string, boolean> = {};
  for (const id of (Array.isArray(ids) ? ids : []).map(safeId).filter((x): x is string => !!x).slice(0, 20)) {
    const f = path.join(DATA_ROOT, "files", id);
    out[id] = existsSync(`${f}.txt`) || (existsSync(f) && (await pdfToTextFile(f)));
  }
  return Response.json({ ready: out });
}
