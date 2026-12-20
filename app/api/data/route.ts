import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DATA_ROOT } from "@/lib/server/dataRoot";

// 브라우저 저장소가 지워져도 남도록, 이 Mac의 study-planner/data 폴더에 자동으로 저장한다. 로컬 전용.
//   data/autosave.json      가장 최근 상태
//   data/daily/날짜.json     하루 한 벌 (최근 30일)
//   data/files/<자료 id>     자료함 파일
const ROOT = DATA_ROOT;
const local = (req: Request) => ["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) && !process.env.VERCEL;
const safeId = (id: string | null) => (id && /^[\w-]{1,80}$/.test(id) ? id : null);

export async function GET(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  const u = new URL(req.url);
  const id = safeId(u.searchParams.get("file"));
  if (id) {
    const f = path.join(ROOT, "files", id);
    if (!existsSync(f)) return new Response("없음", { status: 404 });
    return new Response(await readFile(f), { headers: { "content-type": u.searchParams.get("type") || "application/octet-stream" } });
  }
  // 자료 백업 목록 (최근 것부터): 쪽 위에 이미지 놓기·쪽 지우기·AI로 고치기 전에 남긴 원본
  const bk = safeId(u.searchParams.get("backups"));
  if (bk) {
    const dir = path.join(ROOT, "files");
    const list = existsSync(dir) ? (await readdir(dir)).filter((f) => f.startsWith(`${bk}-backup-`)).sort().reverse() : [];
    return Response.json({ backups: list });
  }
  const has = u.searchParams.get("has"); // 쉼표로 나눈 id들 중 이미 있는 것
  if (has !== null) {
    const ids = has.split(",").map(safeId).filter((x): x is string => !!x);
    return Response.json({ have: ids.filter((x) => existsSync(path.join(ROOT, "files", x))) });
  }
  const f = path.join(ROOT, "autosave.json");
  if (!existsSync(f)) return Response.json({ data: null });
  return new Response(await readFile(f), { headers: { "content-type": "application/json" } });
}

export async function POST(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  const id = safeId(new URL(req.url).searchParams.get("file"));
  if (id) {
    await mkdir(path.join(ROOT, "files"), { recursive: true });
    await writeFile(path.join(ROOT, "files", id), Buffer.from(await req.arrayBuffer()));
    await rm(path.join(ROOT, "files", `${id}.txt`), { force: true }); // 질문하기용 글자 파일은 새 파일로 다시 만든다
    return Response.json({ ok: true });
  }
  const body = await req.text();
  const j = JSON.parse(body);
  if (!j?.data || !Array.isArray(j.data.subjects) || !Array.isArray(j.data.tasks)) return Response.json({ error: "형식이 아니에요" }, { status: 400 });
  // 빈 브라우저가 열리자마자 보내는 빈 데이터가 기존 기록을 덮어쓰지 않게 막는다
  // 예시 과목만 있는 것도 빈 데이터로 본다 (처음 연 브라우저)
  const empty = (d: { subjects?: { sample?: boolean }[]; logs?: unknown[]; materials?: unknown[] }) => !d.subjects?.some((s) => !s.sample) && !d.logs?.length && !d.materials?.length;
  if (empty(j.data)) {
    try { const old = JSON.parse(await readFile(path.join(ROOT, "autosave.json"), "utf8")); if (old?.data && !empty(old.data)) return Response.json({ ok: false, skipped: "빈 데이터로 덮어쓰지 않았어요" }); } catch { /* 저장본 없음 */ }
  }
  const out = JSON.stringify({ savedAt: new Date().toISOString(), data: j.data, side: j.side ?? null });
  await mkdir(path.join(ROOT, "daily"), { recursive: true });
  await writeFile(path.join(ROOT, "autosave.json.tmp"), out);
  await writeFile(path.join(ROOT, "autosave.json"), out); // 같은 내용으로 두 번: 쓰다 끊겨도 tmp가 남는다
  await writeFile(path.join(ROOT, "daily", `${new Date().toLocaleDateString("en-CA")}.json`), out);
  await icloudCopy(out).catch(() => {}); // iCloud가 없거나 실패해도 로컬 저장은 이미 끝났다
  const days = (await readdir(path.join(ROOT, "daily"))).sort();
  for (const d of days.slice(0, -30)) await rm(path.join(ROOT, "daily", d));
  return Response.json({ ok: true });
}

// iCloud Drive에 하루 한 벌: 이 Mac이 고장 나도 기록이 남도록. 자료 파일은 없는 것만 복사한다.
const ICLOUD = path.join(os.homedir(), "Library", "Mobile Documents", "com~apple~CloudDocs");
let lastIcloud = 0;
async function icloudCopy(out: string) {
  if (!existsSync(ICLOUD)) return;
  const dir = path.join(ICLOUD, "study-planner-backup");
  const today = path.join(dir, `${new Date().toLocaleDateString("en-CA")}.json`);
  await mkdir(path.join(dir, "files"), { recursive: true });
  if (Date.now() - lastIcloud > 10 * 60_000) { await writeFile(path.join(dir, "latest.json"), out); lastIcloud = Date.now(); } // 10분에 한 번

  if (existsSync(today)) return; // 날짜별 사본은 하루 첫 저장 때만
  await writeFile(today, out);
  const src = path.join(ROOT, "files");
  if (existsSync(src)) for (const f of await readdir(src)) if (!f.endsWith(".txt") && !existsSync(path.join(dir, "files", f))) await copyFile(path.join(src, f), path.join(dir, "files", f));
}

/** 되돌리기에 쓴 백업 지우기 (백업 파일만) */
export async function DELETE(req: Request) {
  if (!local(req)) return Response.json({ error: "로컬 전용" }, { status: 403 });
  const id = safeId(new URL(req.url).searchParams.get("file"));
  if (!id || !/-backup-\d+$/.test(id)) return Response.json({ error: "백업 파일만 지울 수 있어요" }, { status: 400 });
  await rm(path.join(ROOT, "files", id), { force: true });
  return Response.json({ ok: true });
}
