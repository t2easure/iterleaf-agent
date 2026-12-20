/** Iterleaf 아이콘: 보라 둥근 사각형, 펼친 책, 위에 작은 + (공부할수록 더해진다) */
export const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="228" fill="#6253dc"/><g fill="none" stroke="#fff" stroke-width="46" stroke-linecap="round" stroke-linejoin="round"><path d="M512 418c-58-50-150-66-222-46v330c72-20 164-4 222 58 58-62 150-78 222-58V372c-72-20-164-4-222 46z"/><path d="M512 418v342"/><path d="M352 478c34-22 74-26 108-8M672 478c-34-22-74-26-108-8"/></g><path d="M512 214v84M470 256h84" stroke="#c9c2ff" stroke-width="30" stroke-linecap="round"/></svg>`;

export function Logo({ className = "" }: { className?: string }) {
  return <span className={`inline-block ${className}`} aria-hidden="true" dangerouslySetInnerHTML={{ __html: LOGO_SVG.replace("<svg ", '<svg width="100%" height="100%" ') }} />;
}

/** 로고를 펜으로 그리듯 한 번 그린다: 책 테두리 → 책등 → 글줄 → 위의 + (반복 없음). k: 시간 배율(작을수록 빠름) */
export function LogoDraw({ size = 84, k = 1 }: { size?: number; k?: number }) {
  const at = (delay: number, dur: number) => ({ animationDelay: `${delay * k}s`, animationDuration: `${dur * k}s` });
  const line = (d: string, delay: number, dur: number) => <path className="ld-line" pathLength={1} d={d} style={at(delay, dur)} />;
  return (
    <svg viewBox="0 0 1024 1024" width={size} height={size} aria-hidden="true">
      <rect width="1024" height="1024" rx="228" fill="var(--color-accent)" />
      <g fill="none" stroke="#fff" strokeWidth="46" strokeLinecap="round" strokeLinejoin="round">
        {line("M512 418c-58-50-150-66-222-46v330c72-20 164-4 222 58 58-62 150-78 222-58V372c-72-20-164-4-222 46z", 0.25, 1.3)}
        {line("M512 418v342", 1.25, 0.45)}
        {line("M352 478c34-22 74-26 108-8", 1.5, 0.4)}
        {line("M672 478c-34-22-74-26-108-8", 1.6, 0.4)}
      </g>
      <path className="ld-plus" d="M512 214v84M470 256h84" stroke="#c9c2ff" strokeWidth="30" strokeLinecap="round" style={at(1.95, 0.5)} />
    </svg>
  );
}
