import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { mergeInserts, splitSections } from "./htmlpdf";

const pdf = async (n: number, w: number) => { const d = await PDFDocument.create(); for (let i = 0; i < n; i++) d.addPage([w, 800]); return d.save(); };

describe("원본에 끼워 넣기", () => {
  it("원본 쪽 순서는 그대로, 조각은 지정한 쪽 뒤에", async () => {
    const merged = await PDFDocument.load(await mergeInserts(await pdf(3, 500), [{ after: 1, pdf: await pdf(2, 600) }, { after: 99, pdf: await pdf(1, 700) }, { after: 0, pdf: await pdf(1, 650) }]));
    expect(merged.getPages().map((p) => p.getWidth())).toEqual([650, 500, 600, 600, 500, 500, 700]);
  });
  it("조각 나누기: data-after 없으면 맨 뒤", () => {
    const s = splitSections(`<p>x</p><section class="chapter" data-after="4"><h1>A</h1></section><section class="chapter"><h1>B</h1></section>`);
    expect(s.map((x) => x.after)).toEqual([4, Number.MAX_SAFE_INTEGER]);
    expect(s[0].html).toContain("<h1>A</h1>");
  });
});

import { htmlToPdf, pdfBrowser } from "./htmlpdf";
import { noteDocument } from "../noteTemplate";
import { writeFileSync } from "node:fs";

describe.skipIf(!pdfBrowser())("Chrome으로 PDF 찍기", () => {
  it("정리본 조각이 A4 PDF가 된다", async () => {
    const body = `<section class="chapter" data-after="2"><h1>+ 추가: Wiener filter 보충 (원본 p.2 다음)</h1><p class="sub">orthogonality principle</p>
<div class="box def"><p class="t">정의</p><ul><li><b>Wiener filter</b>: MSE를 최소로 하는 LTI 필터</li></ul></div>
<div class="box exam"><p class="t">★★★ 시험 핵심</p><p>S_YY = S_XX |H|²</p></div></section>`;
    const pdf = await htmlToPdf(noteDocument("테스트", body));
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThan(0);
    if (process.env.KEEP_PDF) writeFileSync(process.env.KEEP_PDF, pdf);
  }, 60_000);
});
