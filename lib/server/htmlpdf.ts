import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PDFDocument } from "pdf-lib";

// HTML 정리본 조각을 PDF로 찍어(이 Mac의 Chrome·Edge·Chromium, 화면 없이) 원본 PDF의 원하는 쪽 사이에 끼운다.
const BROWSERS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
];
export const pdfBrowser = () => BROWSERS.find((b) => existsSync(b));

export async function htmlToPdf(html: string): Promise<Uint8Array> {
  const bin = pdfBrowser();
  if (!bin) throw new Error("PDF로 만들 브라우저(Chrome·Edge)가 없어요.");
  const dir = await mkdtemp(path.join(os.tmpdir(), "sp-pdf-"));
  try {
    const src = path.join(dir, "in.html"), out = path.join(dir, "out.pdf");
    await writeFile(src, html);
    await new Promise<void>((resolve, reject) => {
      const p = spawn(bin, ["--headless=new", "--disable-gpu", "--no-pdf-header-footer", `--user-data-dir=${path.join(dir, "profile")}`, `--print-to-pdf=${out}`, `file://${src}`]);
      const t = setTimeout(() => p.kill(), 120_000);
      p.on("error", reject);
      p.on("close", () => { clearTimeout(t); resolve(); });
    });
    if (!existsSync(out)) throw new Error("PDF를 만들지 못했어요.");
    return new Uint8Array(await readFile(out));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** 추가 조각들: after = 원본의 몇 쪽 뒤에 넣을지 (0이면 맨 앞, 원본 쪽 수 이상이면 맨 뒤) */
export type Insert = { after: number; pdf: Uint8Array };

/** 원본 쪽은 그대로 두고, 조각들을 지정한 쪽 뒤에 끼운 새 PDF */
export async function mergeInserts(original: Uint8Array, inserts: Insert[]): Promise<Uint8Array> {
  const src = await PDFDocument.load(original, { ignoreEncryption: true });
  const out = await PDFDocument.create();
  const n = src.getPageCount();
  const at = (k: number) => inserts.filter((x) => Math.min(n, Math.max(0, x.after)) === k);
  const add = async (pdf: Uint8Array) => {
    const d = await PDFDocument.load(pdf);
    for (const p of await out.copyPages(d, d.getPageIndices())) out.addPage(p);
  };
  // 원본 쪽은 한 번에 복사한다 (쪽마다 따로 복사하면 글꼴·이미지가 쪽 수만큼 중복돼 파일이 몇 배로 커진다)
  const pages = await out.copyPages(src, src.getPageIndices());
  for (const x of at(0)) await add(x.pdf);
  for (let i = 0; i < n; i++) {
    out.addPage(pages[i]);
    for (const x of at(i + 1)) await add(x.pdf);
  }
  return out.save();
}

/** body.html의 <section ... data-after="N"> 조각을 나눈다. 표시가 없으면 맨 뒤 */
export function splitSections(body: string): { after: number; html: string }[] {
  const out: { after: number; html: string }[] = [];
  const re = /<section\b[^>]*>[\s\S]*?<\/section>/g;
  for (const m of body.match(re) ?? []) {
    const a = m.match(/data-after\s*=\s*["']?(\d+)/);
    out.push({ after: a ? +a[1] : Number.MAX_SAFE_INTEGER, html: m });
  }
  return out;
}
