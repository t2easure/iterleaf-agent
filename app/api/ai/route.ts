import { spawn, type ChildProcess } from "node:child_process";
import { binFor, EFFORTS, getConfig, okModel, planEnv, setConfig, setProvider, type Effort, type Provider } from "@/lib/server/ai";

// AI 연결 상태 확인·엔진 고르기·로그인/로그아웃. 로그인은 각 회사 공식 프로그램이 브라우저를 열어 처리한다.
const local = (req: Request) => ["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) && !process.env.VERCEL;
const PROVIDERS: Provider[] = ["claude", "codex"];
let pending: { provider: Provider; child: ChildProcess; url?: string } | null = null; // 진행 중인 로그인

function run(bin: string, args: string[], ms = 15_000): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    let out = "";
    const p = spawn(bin, args, { env: planEnv() });
    const t = setTimeout(() => p.kill(), ms);
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("error", () => { clearTimeout(t); resolve({ code: -127, out: "" }); });
    p.on("close", (c) => { clearTimeout(t); resolve({ code: c ?? -1, out }); });
    p.stdin.end();
  });
}

/** 설치 여부와 로그인 여부 (로그인 정보 자체는 읽지 않고 공식 status 명령의 결과만 본다) */
async function status(p: Provider) {
  const r = p === "claude" ? await run(binFor(p), ["auth", "status", "--json"]) : await run(binFor(p), ["login", "status"]);
  if (r.code === -127) return { installed: false, loggedIn: false };
  let loggedIn = r.code === 0;
  if (p === "claude") { try { const j = JSON.parse(r.out); if (typeof j.loggedIn === "boolean") loggedIn = j.loggedIn; } catch { /* 종료 코드로 판단 */ } }
  else loggedIn = r.code === 0 && !/not logged in/i.test(r.out);
  return { installed: true, loggedIn };
}

export async function GET(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬에서만 쓸 수 있어요." }, { status: 403 });
  if (new URL(req.url).searchParams.has("quick")) return Response.json({ provider: getConfig().provider }); // 화면 문구용
  const [claude, codex] = await Promise.all(PROVIDERS.map(status));
  const cfg = getConfig();
  return Response.json({ provider: cfg.provider, model: cfg.model, effort: cfg.effort, claude, codex, login: pending && { provider: pending.provider, url: pending.url } });
}

export async function POST(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬에서만 쓸 수 있어요." }, { status: 403 });
  const b = (await req.json()) as { provider?: Provider; action?: "use" | "login" | "logout" | "config"; model?: string; effort?: { notes?: Effort; other?: Effort }; lang?: string };
  if (b.action === "config") {
    const cfg = getConfig();
    if (b.provider && PROVIDERS.includes(b.provider) && typeof b.model === "string") {
      if (!okModel(b.model.trim())) return Response.json({ error: "모델 이름에는 영문·숫자·점·대시만 쓸 수 있어요." }, { status: 400 });
      cfg.model[b.provider] = b.model.trim();
    }
    if (b.effort?.notes && EFFORTS.includes(b.effort.notes)) cfg.effort.notes = b.effort.notes;
    if (b.effort?.other && EFFORTS.includes(b.effort.other)) cfg.effort.other = b.effort.other;
    if (b.lang === "ko" || b.lang === "en") cfg.lang = b.lang;
    setConfig(cfg);
    return Response.json({ ok: true });
  }
  const p = b.provider;
  if (!p || !PROVIDERS.includes(p)) return Response.json({ error: "알 수 없는 AI예요." }, { status: 400 });
  if (b.action === "use") { setProvider(p); return Response.json({ ok: true }); }
  if (b.action === "logout") {
    const r = await run(binFor(p), p === "claude" ? ["auth", "logout"] : ["logout"]);
    // 끊은 뒤 상태를 다시 확인한다: 명령이 성공해도 로그인이 남아 있으면 그대로 알린다
    const after = await status(p);
    if (r.code !== 0 || after.loggedIn) return Response.json({ error: `연결을 끊지 못했어요.${r.out.trim() ? ` (${r.out.trim().slice(-200)})` : ""}` }, { status: 500 });
    return Response.json({ ok: true });
  }
  if (b.action === "login") {
    pending?.child.kill();
    const child = spawn(binFor(p), p === "claude" ? ["auth", "login", "--claudeai"] : ["login"], { env: planEnv() });
    const cur: NonNullable<typeof pending> = { provider: p, child };
    pending = cur;
    // 프로그램이 브라우저를 직접 열지만, 안 열릴 때를 위해 주소를 찾아 화면에 보여 준다
    const url = await new Promise<string | undefined>((resolve) => {
      const t = setTimeout(() => resolve(undefined), 6000);
      const look = (d: Buffer) => { const m = String(d).match(/https:\/\/\S+/); if (m) { clearTimeout(t); resolve(m[0]); } };
      child.stdout.on("data", look);
      child.stderr.on("data", look);
      child.on("error", () => { clearTimeout(t); resolve(undefined); });
    });
    cur.url = url;
    const t = setTimeout(() => child.kill(), 10 * 60_000); // 10분 안에 로그인하지 않으면 접는다
    child.on("close", () => { clearTimeout(t); if (pending === cur) pending = null; });
    child.on("error", () => { if (pending === cur) pending = null; });
    return Response.json({ url, started: !child.killed && child.exitCode == null });
  }
  return Response.json({ error: "할 일을 골라 주세요." }, { status: 400 });
}
