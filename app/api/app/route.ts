import { spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

// 앱 관리: 끄기와 새 버전 받기.
// - 끄기: 바탕화면 아이콘으로 뒤에서 켠 서버만 (ITERLEAF_LAUNCHER=1).
// - 새 버전: 설치 한 줄로 받은 폴더(개발용 git 폴더가 아님)만. GitHub 최신 커밋과 .runtime/version 을 비교한다.
//   바꿀 때는 뒤에서 시작하기.command 를 다시 돌리고(새 버전 받기·빌드·켜기) 이 서버는 끈다.
const APP = process.cwd();
const local = (req: Request) => ["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) && !process.env.VERCEL;
const canQuit = () => process.env.ITERLEAF_LAUNCHER === "1";
const installed = () => !existsSync(path.join(APP, ".git")) && existsSync(path.join(APP, "시작하기.command"));
const current = () => { try { return readFileSync(path.join(APP, ".runtime", "version"), "utf8").trim(); } catch { return ""; } };

let cache: { at: number; latest: string } | null = null;
async function latest() {
  if (cache && Date.now() - cache.at < 25 * 60_000) return cache.latest;
  try {
    const r = await fetch("https://api.github.com/repos/t2easure/Iterleaf/commits/main", { headers: { accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(8000) });
    const j = (await r.json()) as { sha?: string };
    if (j.sha) cache = { at: Date.now(), latest: j.sha };
  } catch { /* 인터넷이 없으면 다음에 */ }
  return cache?.latest ?? "";
}

/** 지금 진행 중인 정리본이 있으면 바꾸지 않는다 (서버를 다시 켜면 끊긴다) */
function busyNotes() {
  const root = path.join(APP, "notes");
  if (!existsSync(root)) return false;
  for (const d of readdirSync(root)) {
    try { if (JSON.parse(readFileSync(path.join(root, d, "job.json"), "utf8")).status === "running") return true; } catch { /* 건너뜀 */ }
  }
  return false;
}

export async function GET(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  if (!installed()) return Response.json({ canQuit: canQuit(), update: null });
  const cur = current(), last = await latest();
  return Response.json({ canQuit: canQuit(), update: { available: !!cur && !!last && cur !== last, busy: busyNotes() } });
}

export async function POST(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  const { action } = (await req.json().catch(() => ({}))) as { action?: "quit" | "update" };
  if (action === "update") {
    if (!installed()) return Response.json({ error: "설치한 앱에서만 바꿀 수 있어요." }, { status: 403 });
    if (busyNotes()) return Response.json({ error: "만드는 중인 정리본이 끝난 뒤에 바꿀게요." }, { status: 409 });
    // 이 서버가 꺼지고 포트가 빈 뒤에 시작하기를 다시 돌린다 (새 버전 받기 → 필요하면 설치·빌드 → 켜기)
    const p = spawn("/bin/bash", ["-c", "sleep 2; mkdir -p .runtime; ITERLEAF_LAUNCHER=1 NO_OPEN=1 bash ./시작하기.command >> .runtime/server.log 2>&1"], { cwd: APP, detached: true, stdio: "ignore", env: { ...process.env, PORT: process.env.PORT ?? "3000", NO_UPDATE: "" } }); // 바꾸러 가는 길이니 업데이트 건너뛰기는 항상 끈다
    p.unref();
    setTimeout(() => process.exit(0), 300);
    return Response.json({ ok: true });
  }
  if (!canQuit()) return Response.json({ error: "끌 수 없어요." }, { status: 403 });
  setTimeout(() => process.exit(0), 300); // 응답을 보낸 뒤 끈다
  return Response.json({ ok: true });
}
