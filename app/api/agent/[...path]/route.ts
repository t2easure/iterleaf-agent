// Iterleaf Agent(Python Deep Agents, agent/ 폴더)로 요청을 그대로 넘긴다. 로컬 전용.
const AGENT = process.env.ITERLEAF_AGENT_URL ?? "http://127.0.0.1:8765";
const local = (req: Request) => ["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) && !process.env.VERCEL;
type Ctx = { params: Promise<{ path: string[] }> };

async function pass(req: Request, { params }: Ctx) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  const path = (await params).path.map(encodeURIComponent).join("/");
  try {
    const r = await fetch(`${AGENT}/api/${path}${new URL(req.url).search}`, {
      method: req.method, headers: { "content-type": "application/json" }, cache: "no-store",
      body: req.method === "POST" ? await req.text() : undefined,
    });
    return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json" } });
  } catch {
    return Response.json({ error: "Agent가 꺼져 있어요. agent 폴더에서 서버를 켜 주세요.", offline: true }, { status: 503 });
  }
}
export const GET = pass;
export const POST = pass;
