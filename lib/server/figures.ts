import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";

// 정리본의 그림 자리 <figure class="slide" data-src="src/파일" data-page="N">…</figure> 를 실제 그림으로 바꾼다.
// PDF는 그 쪽을 그림(JPEG)으로 그리고, 사진 파일은 그대로 넣는다. 결과 HTML 하나에 다 들어가게 data URL로.
const FIG = /<figure\b([^>]*)>([\s\S]*?)<\/figure>/g;
const attr = (a: string, k: string) => new RegExp(`data-${k}\\s*=\\s*["']([^"']+)["']`).exec(a)?.[1];
const MIME: Record<string, string> = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp" };

/** PDF 한 쪽을 JPEG로 그린다 (가로 약 1400px) */
export async function renderPdfPage(buf: Uint8Array, page: number): Promise<Buffer> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const { createCanvas } = await import("@napi-rs/canvas");
  const doc = await pdfjs.getDocument({ data: buf, useSystemFonts: true }).promise;
  try {
    const p = await doc.getPage(Math.min(Math.max(1, page), doc.numPages));
    const base = p.getViewport({ scale: 1 });
    const vp = p.getViewport({ scale: Math.min(3, 1400 / base.width) });
    const canvas = createCanvas(Math.ceil(vp.width), Math.ceil(vp.height));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await p.render({ canvasContext: ctx as unknown as CanvasRenderingContext2D, canvas: canvas as unknown as HTMLCanvasElement, viewport: vp }).promise;
    return canvas.toBuffer("image/jpeg", 82);
  } finally {
    await doc.cleanup();
  }
}

/** 본문의 그림 자리를 채운다. 못 그린 자리는 캡션만 남긴다. 넣은 그림 수를 함께 돌려준다 */
export async function fillFigures(body: string, base: string): Promise<{ html: string; count: number }> {
  const cache = new Map<string, Uint8Array>();
  const load = async (rel: string) => {
    const file = path.join(base, rel.replace(/^\/+/, ""));
    const alt = path.join(base, "src", path.basename(rel));
    const f = existsSync(file) && file.startsWith(base) ? file : existsSync(alt) ? alt : null;
    if (!f) return null;
    if (!cache.has(f)) cache.set(f, new Uint8Array(await readFile(f)));
    return { f, buf: cache.get(f)! };
  };
  let count = 0;
  const parts: string[] = [];
  let last = 0;
  for (const m of body.matchAll(FIG)) {
    parts.push(body.slice(last, m.index));
    last = m.index! + m[0].length;
    const src = attr(m[1], "src"), page = Number(attr(m[1], "page") ?? 0);
    const caption = m[2];
    let img = "";
    try {
      const got = src ? await load(src) : null;
      if (got) {
        const ext = path.extname(got.f).toLowerCase();
        if (ext === ".pdf") img = `data:image/jpeg;base64,${(await renderPdfPage(got.buf, page || 1)).toString("base64")}`;
        else if (MIME[ext]) img = `data:${MIME[ext]};base64,${Buffer.from(got.buf).toString("base64")}`;
      }
    } catch { /* 그리지 못하면 캡션만 */ }
    if (img) count++;
    parts.push(`<figure class="slide">${img ? `<img src="${img}" alt="">` : ""}${caption}${src ? `<p class="src">${path.basename(src).replace(/^\d+-/, "")}${page ? ` p.${page}` : ""}</p>` : ""}</figure>`);
  }
  parts.push(body.slice(last));
  return { html: parts.join(""), count };
}
