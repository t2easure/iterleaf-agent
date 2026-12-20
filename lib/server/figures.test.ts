import { describe, expect, it } from "vitest";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { fillFigures } from "./figures";

describe("정리본 그림 채우기", () => {
  it("PDF 쪽은 그림으로, 없는 파일은 캡션만", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "fig-"));
    await mkdir(path.join(dir, "src"));
    const d = await PDFDocument.create(); const f = await d.embedFont(StandardFonts.Helvetica);
    for (const t of ["one", "two"]) { const p = d.addPage([400, 300]); p.drawRectangle({ x: 20, y: 20, width: 200, height: 100, color: rgb(0.3, 0.3, 0.8) }); p.drawText(t, { x: 40, y: 200, font: f, size: 24 }); }
    await writeFile(path.join(dir, "src", "01-a.pdf"), await d.save());
    const body = `<h2>x</h2><figure class="slide" data-src="src/01-a.pdf" data-page="2"><figcaption>도표</figcaption></figure><figure class="slide" data-src="src/없음.pdf" data-page="1"><figcaption>없는 그림</figcaption></figure>`;
    const r = await fillFigures(body, dir);
    expect(r.count).toBe(1);
    expect(r.html).toContain("data:image/jpeg;base64,");
    expect(r.html).toContain("a.pdf p.2");
    expect(r.html).toContain("없는 그림");
  }, 30_000);
});
