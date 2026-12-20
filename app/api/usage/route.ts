import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { parseUsage } from "@/lib/usage";
import { getProvider, runAI } from "@/lib/server/ai";
import { DATA_ROOT } from "@/lib/server/dataRoot";

// Claude 플랜 사용량(현재 5시간 세션·이번 주). 로컬 전용.
// `claude -p`를 아주 짧게 한 번 부르면 출력(stream-json)에 rate_limit_event가 함께 온다. 그 숫자만 읽어 data/usage.json에 둔다.
// 인증 정보(키체인·토큰)는 읽지 않는다. 이 이벤트는 문서에 없는 출력이라, 없으면 '정보 없음'으로 둔다.
const FILE = path.join(DATA_ROOT, "usage.json"), CODEX_FILE = path.join(DATA_ROOT, "usage-codex.json");
const local = (req: Request) => ["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) && !process.env.VERCEL;
export async function GET(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  const provider = getProvider();
  // ChatGPT(Codex)는 AI 기능을 쓸 때마다 함께 받아 둔 값 (lib/server/ai.ts)
  const file = provider === "codex" ? CODEX_FILE : FILE;
  if (!existsSync(file)) return Response.json({ usage: null, provider });
  try { return Response.json({ usage: JSON.parse(await readFile(file, "utf8")), provider }); } catch { return Response.json({ usage: null, provider }); }
}

/** 새로 확인: Claude를 한 번 짧게 부른다 (도구·설정 없이, 약 3천 토큰) */
export async function POST(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  if (getProvider() === "codex") {
    // ChatGPT: 아주 짧게 한 번 불러 실행 기록에 딸려 오는 사용량을 받는다 (저장은 runAI 안에서)
    await runAI({ prompt: "ok 한 단어로만 답해", cwd: os.tmpdir(), tools: "none", timeoutMs: 90_000 });
    try { return Response.json({ usage: JSON.parse(await readFile(CODEX_FILE, "utf8")), provider: "codex" }); } catch { return Response.json({ error: "사용량 정보를 받지 못했어요." }, { status: 502 }); }
  }
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY; // 플랜 로그인만 사용
  const out = await new Promise<string>((resolve) => {
    const p = spawn("claude", ["-p", "--output-format", "stream-json", "--verbose", "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", "--tools", ""], { cwd: os.tmpdir(), env });
    let s = "";
    const t = setTimeout(() => p.kill(), 60_000);
    p.stdout.on("data", (d) => (s += d));
    p.stderr.on("data", () => {});
    p.on("error", () => resolve(""));
    p.on("close", () => { clearTimeout(t); resolve(s); }); // 한도에 걸려 실패해도 이벤트는 올 수 있어 종료 코드는 보지 않는다
    p.stdin.end("ok 한 단어로만 답해");
  });
  const usage = parseUsage(out);
  if (!usage) return Response.json({ error: "사용량 정보를 받지 못했어요." }, { status: 502 });
  await mkdir(path.dirname(FILE), { recursive: true });
  await writeFile(FILE, JSON.stringify(usage));
  return Response.json({ usage });
}
