import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pdfToTextFile } from "./pdftext";
import { parseCodexUsage } from "../usage";
import { DATA_ROOT } from "@/lib/server/dataRoot";

// AI 엔진: 이 컴퓨터에 로그인된 Claude Code(Claude 플랜) 또는 Codex(ChatGPT 플랜). 유료 API 키는 쓰지 않는다.
export type Provider = "claude" | "codex";
const CFG = path.join(DATA_ROOT, "ai.json");

export type Effort = "low" | "medium" | "high" | "xhigh";
export const EFFORTS: Effort[] = ["low", "medium", "high", "xhigh"];
/** 설정: 어떤 AI, AI별 모델(빈 값이면 계정 기본), 정리본·그 밖의 생각 깊이 */
/** lang: 사용자에게 보일 답의 언어 (화면 언어와 같게) */
export type AIConfig = { provider: Provider; model: Record<Provider, string>; effort: { notes: Effort; other: Effort }; lang: "ko" | "en" };
const DEFAULT: AIConfig = { provider: "claude", model: { claude: "claude-opus-5-5", codex: "" }, effort: { notes: "high", other: "medium" }, lang: "ko" };

export function getConfig(): AIConfig {
  try {
    const j = JSON.parse(readFileSync(CFG, "utf8"));
    const ef = (v: unknown, d: Effort) => (EFFORTS.includes(v as Effort) ? (v as Effort) : d);
    return {
      provider: j.provider === "codex" ? "codex" : "claude",
      model: { claude: typeof j.model?.claude === "string" ? j.model.claude : DEFAULT.model.claude, codex: typeof j.model?.codex === "string" ? j.model.codex : "" },
      effort: { notes: ef(j.effort?.notes, DEFAULT.effort.notes), other: ef(j.effort?.other, DEFAULT.effort.other) },
      lang: j.lang === "en" ? "en" : "ko",
    };
  } catch { return DEFAULT; }
}
export const getProvider = () => getConfig().provider;
export function setConfig(patch: Partial<AIConfig>) {
  const next = { ...getConfig(), ...patch };
  mkdirSync(path.dirname(CFG), { recursive: true });
  writeFileSync(CFG, JSON.stringify(next, null, 2));
}
export const setProvider = (provider: Provider) => setConfig({ provider });
/** 모델 이름은 명령 인자로 넘어가므로 글자·숫자·점·대시만 허용 */
export const okModel = (m: string) => /^(\w[\w.:-]{0,59})?$/.test(m);
/** 앱 폴더에 깔린 Codex가 있으면 그것을, 없으면 PATH의 것을 쓴다 */
export const binFor = (p: Provider) => {
  if (p === "claude") return "claude";
  const local = path.join(process.cwd(), "node_modules", ".bin", "codex");
  return existsSync(local) ? local : "codex";
};
/** 플랜 로그인만 쓰도록 API 키 환경변수를 지운다 */
export function planEnv() {
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.OPENAI_API_KEY;
  return env;
}

export type Tools = "none" | "read" | "write";
export type AIOpts = { prompt: string; cwd: string; tools: Tools; heavy?: boolean; timeoutMs: number }; // heavy: 정리본처럼 길고 정확해야 하는 일
export type AIResult = { code: number; out: string; err: string };

const CLAUDE_TOOLS: Record<Tools, string[]> = {
  none: ["--tools", ""],
  read: ["--tools", "Read,Glob,Grep"],
  write: ["--tools", "Read,Write,Edit,Glob", "--permission-mode", "acceptEdits"],
};
const IMG = /\.(png|jpe?g|gif|webp)$/i;

const CODEX_NOTE = [
  "(이 앱의 안내) 아래 지시에 나오는 Read·Write·Edit·Glob·Grep은 다른 AI의 도구 이름이야. 너는 셸 명령과 파일 편집으로 같은 일을 해.",
  "PDF는 직접 열지 말고, 앱이 미리 뽑아 둔 같은 이름의 '.txt' 파일(예: a.pdf → a.pdf.txt, 쪽마다 '=== p.N ===' 표시)을 읽어. 쪽 번호는 이 표시를 따라.",
  "'pages 인자'·'poppler' 이야기는 무시해. 이 폴더의 이미지 파일은 첨부 이미지로 함께 줬어.",
  "",
].join("\n");

// 영어 화면: 지시는 한국어 그대로 두고, 사용자에게 보일 글만 영어로 쓰게 한다 (형식·키는 지시대로)
export const EN_NOTE = [
  "(Language) The user reads English. The instructions below are in Korean, but write everything the user will read (answers, notes, quiz questions and explanations, task titles, reasons, summaries) in natural English.",
  "Keep every required format exactly as instructed: JSON keys and enum values, HTML tags/classes/attributes, file names, and citation markers like (material p.N). Keep the original titles of the user's materials as they are.",
  "",
].join("\n");

/** AI를 실행한다. child는 정리본 작업처럼 오래 걸리는 일을 추적할 때 쓴다 */
export async function startAI(o: AIOpts): Promise<{ child: ChildProcess; done: Promise<AIResult> }> {
  const cfg = getConfig(), provider = cfg.provider;
  if (cfg.lang === "en") o = { ...o, prompt: EN_NOTE + o.prompt };
  const effort = o.heavy ? cfg.effort.notes : cfg.effort.other;
  const model = okModel(cfg.model[provider]) ? cfg.model[provider] : "";
  const env = planEnv();
  if (provider === "claude") {
    const args = ["-p", ...(model ? ["--model", model] : []), "--effort", effort, "--output-format", "text", "--no-session-persistence", "--setting-sources", "", "--strict-mcp-config", ...CLAUDE_TOOLS[o.tools]];
    const child = spawn(binFor("claude"), args, { cwd: o.cwd, env });
    return { child, done: collect(child, o.prompt, o.timeoutMs) };
  }
  // Codex: 자료가 필요 없는 요청은 빈 폴더에서 (임시 폴더 전체를 작업 폴더로 넘기지 않게)
  const empty = o.tools === "none" ? await mkdtemp(path.join(os.tmpdir(), "sp-empty-")) : null;
  if (empty) o = { ...o, cwd: empty };
  // PDF는 글자로 바꿔 두고, 이미지는 첨부한다
  const files = o.tools === "none" ? [] : await listFiles(o.cwd);
  for (const f of files.filter((f) => /\.pdf$/i.test(f) && !existsSync(`${f}.txt`))) await pdfToTextFile(f);
  const imgs = files.filter((f) => IMG.test(f)).slice(0, 12);
  const tmp = await mkdtemp(path.join(os.tmpdir(), "sp-codex-"));
  const last = path.join(tmp, "last.txt");
  const args = ["exec", "--json", "--skip-git-repo-check", "--ephemeral", "--color", "never", "-C", o.cwd,
    "-s", o.tools === "write" ? "workspace-write" : "read-only",
    "-c", `model_reasoning_effort="${effort}"`, ...(model ? ["-m", model] : []), "-o", last,
    ...imgs.flatMap((f) => ["-i", f]), "-"];
  const child = spawn(binFor("codex"), args, { cwd: o.cwd, env });
  const done = collect(child, CODEX_NOTE + o.prompt, o.timeoutMs).then(async (r) => {
    const out = existsSync(last) ? await readFile(last, "utf8") : "";
    await rm(tmp, { recursive: true, force: true });
    saveCodexUsage(r.out); // 실행 기록(--json)에 딸려 온 ChatGPT 플랜 사용량을 남겨 둔다
    if (empty) await rm(empty, { recursive: true, force: true });
    return { ...r, out };
  });
  return { child, done };
}

/** 끝날 때까지 기다리는 간단한 형태 */
export const runAI = async (o: AIOpts) => (await startAI(o)).done;

function collect(child: ChildProcess, input: string, timeoutMs: number): Promise<AIResult> {
  return new Promise((resolve) => {
    let out = "", err = "";
    const t = setTimeout(() => child.kill(), timeoutMs);
    child.stdout?.on("data", (d) => (out += d));
    child.stderr?.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(t); resolve({ code: -1, out, err: `${e.message}${(e as NodeJS.ErrnoException).code === "ENOENT" ? " (AI 프로그램이 설치되어 있지 않아요. 설정 > AI 연결을 확인해 주세요.)" : ""}` }); });
    child.on("close", (code) => { clearTimeout(t); resolve({ code: code ?? -1, out, err }); });
    child.stdin?.end(input);
  });
}

async function listFiles(dir: string): Promise<string[]> {
  try {
    const out: string[] = [];
    for (const e of await readdir(dir, { withFileTypes: true, recursive: true })) {
      if (e.isFile()) out.push(path.join(e.parentPath, e.name));
    }
    return out;
  } catch { return []; }
}

/** Codex 실행 기록에서 사용량을 읽어 data/usage-codex.json 에 둔다 (왼쪽 바 표시용) */
export function saveCodexUsage(jsonl: string) {
  const u = parseCodexUsage(jsonl);
  if (!u) return null;
  mkdirSync(path.dirname(CFG), { recursive: true });
  writeFileSync(path.join(path.dirname(CFG), "usage-codex.json"), JSON.stringify(u));
  return u;
}

export const aiName = (p: Provider = getProvider()) => (p === "codex" ? "ChatGPT" : "Claude");
