import { aiName, runAI } from "@/lib/server/ai";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DATA_ROOT } from "@/lib/server/dataRoot";

// 이 Mac에 로그인된 Claude Code(구독 플랜)를 부른다. 로컬 실행 전용, 배포(Vercel)에서는 꺼진다.
// materials를 주면 data/files의 자료를 임시 폴더에 복사해 읽을 수 있게 한다 (계획 조정이 필기본을 보고 판단하도록).
const FILES = path.join(DATA_ROOT, "files");
const safeName = (s: string) => s.replace(/[/\\\0]/g, "_").replace(/^\.+/, "").slice(0, 120) || "자료";

export async function POST(req: Request) {
  if (process.env.VERCEL) return Response.json({ error: "배포된 앱에서는 쓸 수 없습니다. 로컬(npm run dev)에서 쓰세요." }, { status: 404 });
  if (!["localhost", "127.0.0.1"].includes(new URL(req.url).hostname)) return Response.json({ error: "로컬에서만 허용" }, { status: 403 });
  const { prompt, materials } = (await req.json()) as { prompt?: string; materials?: { id: string; name: string }[] };
  if (typeof prompt !== "string" || !prompt) return Response.json({ error: "prompt 없음" }, { status: 400 });

  let dir: string | undefined;
  const names: string[] = [];
  const mats = (Array.isArray(materials) ? materials : []).filter((m) => m && /^[\w-]{1,80}$/.test(m.id) && existsSync(path.join(FILES, m.id)));
  if (mats.length) {
    dir = await mkdtemp(path.join(os.tmpdir(), "sp-plan-"));
    for (const m of mats) {
      let n = safeName(String(m.name));
      while (names.includes(n)) n = "_" + n;
      await copyFile(path.join(FILES, m.id), path.join(dir, n));
      names.push(n);
    }
  }
  const notes = dir ?? process.env.NOTES_DIR; // 자료 사본 폴더, 없으면 필기본 폴더(.env.local)
  const full = notes
    ? `현재 작업 폴더에 내 필기본·정리 문서(PDF 등)가 있어${names.length ? `: ${names.join(", ")}` : ""}. 'Project 문서' 대신 이 폴더 파일을 Glob/Read로 필요한 것만 읽고 판단해줘. PDF는 Read로 pages 인자 없이 파일 전체를 한 번에 읽어 (이 Mac에는 poppler가 없어 pages 지정 읽기는 실패한다). 자료를 볼 필요가 없는 말이면 읽지 않아도 돼.\n\n${prompt}`
    : prompt;
  try {
    const { code, out, err } = await runAI({ prompt: full, cwd: notes || os.tmpdir(), tools: notes ? "read" : "none", timeoutMs: 9 * 60_000 });
    return code === 0 ? Response.json({ text: out }) : Response.json({ error: `${aiName()} 종료 코드 ${code}: ${(err || out).slice(-500)}` }, { status: 500 });
  } finally {
    if (dir) await rm(dir, { recursive: true, force: true });
  }
}
