import { readFile, writeFile } from "node:fs/promises";

/** PDF에서 쪽마다 글자를 뽑는다 (Codex는 PDF를 직접 못 읽어서). 그림 속 글자는 못 뽑는다 */
export async function pdfText(buf: Uint8Array): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const doc = await pdfjs.getDocument({ data: buf, useSystemFonts: true, disableFontFace: true }).promise;
  const out: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    let line = "";
    const lines: string[] = [];
    for (const it of tc.items as { str?: string; hasEOL?: boolean }[]) {
      line += it.str ?? "";
      if (it.hasEOL) { lines.push(line); line = ""; }
    }
    if (line) lines.push(line);
    out.push(`=== p.${i} ===\n${lines.join("\n").trim()}`);
  }
  await doc.cleanup();
  return out.join("\n\n");
}

/** 파일 옆에 '<이름>.txt'로 글자를 써 둔다. 실패하면 false */
export async function pdfToTextFile(file: string): Promise<boolean> {
  try {
    await writeFile(`${file}.txt`, await pdfText(new Uint8Array(await readFile(file))));
    return true;
  } catch {
    return false;
  }
}
