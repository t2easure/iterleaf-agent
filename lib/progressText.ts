// "어디까지 했어요?"에 적은 말을 진행률로 바꾼다 (AI 없이 알아듣는 것만). 못 알아들으면 null
export type Said = { pct: number; reached?: number };

/** base: 기록 전 진행률(0~1), rng: 항목의 자료 쪽 범위, amount: 항목 전체 쪽수 */
export function parseProgress(text: string, ctx: { base: number; rng?: { start: number; end: number }; amount?: number }): Said | null {
  const s = text.trim().toLowerCase();
  if (!s) return null;
  const clamp = (x: number) => Math.max(0, Math.min(100, Math.round(x)));
  // 쪽: p.24, p24, 24쪽, 24페이지, page 24
  const pg = s.match(/(?:p\.?\s*|page\s*|페이지\s*)(\d{1,4})|(\d{1,4})\s*(?:쪽|페이지|pages?\b|p\b)/);
  if (pg) {
    const n = +(pg[1] ?? pg[2]);
    if (ctx.rng) {
      const r = Math.max(ctx.rng.start, Math.min(ctx.rng.end, n));
      return { pct: clamp(((r - ctx.rng.start + 1) / (ctx.rng.end - ctx.rng.start + 1)) * 100), reached: r };
    }
    if (ctx.amount) return { pct: clamp((n / ctx.amount) * 100) };
    return null;
  }
  // 단원·절·챕터 이름이 들어가면 앱이 추측하지 않는다 ("5.2절 끝까지"를 100%로 오해하지 않게): AI에게 맡긴다
  if (/\d+\.\d+|\d\s*절|단원|챕터|chapter|section|ch\.?\s*\d|\d+\s*장/.test(s)) return null;
  const pc = s.match(/(\d{1,3})\s*(?:%|퍼센트|percent)/);
  if (pc) return { pct: clamp(+pc[1]) };
  const fr = s.match(/(\d)\s*분의\s*(\d)/) ?? null;
  if (fr && +fr[1] > 0) return { pct: clamp((+fr[2] / +fr[1]) * 100) };
  const fr2 = s.match(/(?:^|\s)(\d)\s*\/\s*(\d)(?:\s|$)/);
  if (fr2 && +fr2[2] > 0) return { pct: clamp((+fr2[1] / +fr2[2]) * 100) };
  if (/거의|almost|nearly/.test(s)) return { pct: Math.max(90, clamp(ctx.base * 100)) };
  if (/다\s*(했|끝|봤|풀)|끝(냈|났|까지)|완료|마쳤|done|finish|complete|all of it/.test(s)) return { pct: 100 };
  if (/절반|반\s*(쯤|정도|만)?\s*(했|봤)?$|^반|half/.test(s)) return { pct: Math.max(50, clamp(ctx.base * 100)) };
  if (/조금|살짝|약간|a bit|a little|slightly/.test(s)) return { pct: clamp(ctx.base * 100 + 10) };
  if (/못\s*했|안\s*했|진도\s*없|no progress|nothing/.test(s)) return { pct: clamp(ctx.base * 100) };
  return null;
}
