// 수식 구간: $$..$$, \[..\], \(..\), $..$ (한 줄 안)
const MATH_SPAN = /\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|\\\([\s\S]*?\\\)|\$[^$\n]+\$/g;
// JSON에서 \n 으로 풀려 버리는 LaTeX 명령의 나머지 글자 (\neq, \nabla, \nu, \not, \neg, \ne, \ni …)
const N_CMD = /^(?:eq|abla|u\b|ot|eg|e\b|i\b|leq|geq|mid|parallel|subseteq|supseteq|exists|less|gtr|vdash|ewline)/;

/**
 * 글자 그대로의 "\n"을 줄바꿈으로. 수식 안의 \neq, \nabla 같은 LaTeX 명령은 건드리지 않는다.
 * JSON에서 \neq 가 진짜 줄바꿈 + "eq"로 풀려 버린 것도 한 줄짜리 $..$ 안이면 되살린다.
 */
export function literalBreaks(text: string): string {
  const fixed = text.replace(/\$([^$\n]*)\n([^$\n]*)\$/g, (m, a: string, b: string) => (N_CMD.test(b) ? `$${a}\\n${b}$` : m));
  let out = "", at = 0;
  for (const m of fixed.matchAll(MATH_SPAN)) {
    out += fixed.slice(at, m.index).replace(/\\n/g, "\n") + m[0];
    at = m.index! + m[0].length;
  }
  return out + fixed.slice(at).replace(/\\n/g, "\n");
}

// 표 칸 안 인라인 수식의 시작 위치에서 수식 끝까지 (텍스트 렌더링과 같은 규칙: "$5 | $10" 같은 돈 표기는 수식이 아님)
const CELL_TEX = /^(?:\$\$[\s\S]*?\$\$|\$[^$\s](?:[^$]*?[^$\s])?\$(?!\d)|\$[^$\s]\$(?!\d)|\\\([\s\S]*?\\\))/;

/** 표 한 줄을 칸으로 나눈다. 수식($…$, \(…\)) 안의 |(절댓값 |τ| 등)와 \| 는 칸 구분이 아니다 */
export function splitCells(line: string, raw = false): string[] {
  const s = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  const out: string[] = [];
  let cur = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "$" || (c === "\\" && s[i + 1] === "(")) {
      const m = CELL_TEX.exec(s.slice(i));
      if (m) { cur += m[0]; i += m[0].length - 1; continue; }
    }
    if (c === "\\" && s[i + 1] === "|") { cur += raw ? "\\|" : "|"; i++; continue; } // 마크다운의 \| 는 글자 | (raw: 다시 표로 쓸 때는 그대로 둔다)
    if (c === "|") { out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

/**
 * AI가 표를 줄바꿈 없이 한 줄로 이어 쓴 경우("문제 | 시간 | T1 | |---|---| | 1 | lock-X(A) |")
 * 행을 다시 나눈다. 행 사이에는 "| |"가 끼어 있어 셀 n개 + 빈 칸 1개씩 끊으면 된다.
 */
export function unflattenTables(text: string): string {
  return literalBreaks(text).split("\n").map((line) => {
    if (!/\|\s*:?-{2,}:?\s*\|/.test(line) || /^\s*\|.*\|\s*$/.test(line) && !/\|\s+\|\s*:?-{2,}/.test(line)) return line;
    const at = line.indexOf("|");
    const prose = line.slice(0, at).trim();
    const tokens = splitCells(line.slice(at), true);
    const dash = (x: string) => /^:?-{2,}:?$/.test(x);
    const n = tokens.findIndex(dash) - 1; // 머리 셀 수 (머리 n개, 빈 칸 1개, 그다음 구분선)
    if (n < 1 || tokens[n] !== "" || !tokens.slice(n + 1, 2 * n + 1).every(dash) || (tokens.length + 1) % (n + 1)) return line;
    const rows: string[] = [];
    for (let i = 0; i < tokens.length; i += n + 1) rows.push(`| ${tokens.slice(i, i + n).join(" | ")} |`);
    return [prose, ...rows].filter(Boolean).join("\n");
  }).join("\n");
}

export type MathPart = string | { sub: string } | { sup: string };
// 아래첨자: 한 글자 문자·)·‖ 뒤의 _a, _{..} (file_name 같은 낱말은 건드리지 않게 앞 글자가 한 글자일 때만)
// 위첨자: 문자·숫자·) 뒤의 ^2, ^sh, ^{n+1}
const MATH = /(?<=(?:^|[^A-Za-z])[A-Za-z]|[)\]‖])_(\{[^{}]+\}|[A-Za-z0-9]{1,3})(?![A-Za-z0-9])|(?<=[A-Za-z0-9)\]‖])\^(\{[^{}]+\}|-?[A-Za-z0-9]{1,4})/g;
const unbrace = (x: string) => (x.startsWith("{") ? x.slice(1, -1) : x);

/** 답변 글 속 s_a, x^2, x^{n+1} 를 아래·위첨자 조각으로 나눈다 */
export function mathParts(s: string): MathPart[] {
  const out: MathPart[] = [];
  let at = 0;
  for (const m of s.matchAll(MATH)) {
    if (m.index! > at) out.push(s.slice(at, m.index));
    out.push(m[1] != null ? { sub: unbrace(m[1]) } : { sup: unbrace(m[2]) });
    at = m.index! + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}

export type TexPart = string | { tex: string };
// 인라인 수식: $...$ (여는 $ 뒤·닫는 $ 앞이 공백이 아니고, 닫는 $ 뒤가 숫자가 아닐 때만. "$5와 $10" 같은 돈 표기는 그대로), \( ... \)
// 줄 안의 $$..$$, 그리고 "$|\Sigma| = $"처럼 끝에 공백이 있어도 LaTeX 명령(\Sigma 등)이 들어 있으면 수식으로 본다
const TEX = /\$\$(.+?)\$\$|\$([^$\s](?:[^$]*?[^$\s])?)\$(?!\d)|\\\((.+?)\\\)|\$([^$]*?\\[A-Za-z][^$]*?)\$/g;

/** 한 줄 안의 인라인 수식을 나눈다 */
export function texParts(s: string): TexPart[] {
  const out: TexPart[] = [];
  let at = 0;
  for (const m of s.matchAll(TEX)) {
    if (m.index! > at) out.push(s.slice(at, m.index));
    out.push({ tex: (m[1] ?? m[2] ?? m[3] ?? m[4]).trim() });
    at = m.index! + m[0].length;
  }
  if (at < s.length) out.push(s.slice(at));
  return out;
}

/** 블록 수식: $$...$$ 또는 \[...\] 이 lines[i]에서 시작하면 수식과 끝난 줄 번호를 돌려준다 */
export function texBlock(lines: string[], i: number): { tex: string; end: number } | null {
  const l = lines[i].trim();
  const open = l.startsWith("$$") ? "$$" : l.startsWith("\\[") ? "\\[" : null;
  if (!open) return null;
  const close = open === "$$" ? "$$" : "\\]";
  const rest = l.slice(2);
  if (rest.trimEnd().endsWith(close) && rest.trim().length > close.length - 1) return { tex: rest.trimEnd().slice(0, -2).trim(), end: i };
  const body = [rest];
  for (let j = i + 1; j < lines.length; j++) {
    const k = lines[j].indexOf(close);
    if (k >= 0) { body.push(lines[j].slice(0, k)); return { tex: body.join("\n").trim(), end: j }; }
    body.push(lines[j]);
  }
  return null; // 닫히지 않으면 글로 둔다
}

/**
 * 글로만 쓴 트랜잭션 실행 순서("… 다음과 같다: T1 read(A), A:=A−50 → T2 read(A) … → T2 write(B). 최종 A+B는?")를
 * 트랜잭션마다 열을 나눈 표로 바꾼다. 앞뒤 문장은 그대로 둔다. 해당하지 않으면 원문 그대로.
 */
export function scheduleTable(text: string): string {
  if ((text.match(/→/g) ?? []).length < 2 || /\n\s*\|/.test(text)) return text;
  const segs = text.split(/\s*→\s*/);
  const k = segs[0].search(/\bT\d+\s/);
  if (k < 0) return text;
  const prose = segs[0].slice(0, k).trim();
  segs[0] = segs[0].slice(k);
  if (!segs.every((s) => /^T\d+\s/.test(s))) return text;
  // 마지막 동작 뒤의 질문 문장: ")." 다음에 오는 글
  let tail = "";
  const last = /^([\s\S]*\))\.\s+(\S[\s\S]*)$/.exec(segs.at(-1)!);
  if (last) { segs[segs.length - 1] = last[1]; tail = last[2].trim(); }
  const steps = segs.map((s) => ({ t: s.match(/^T\d+/)![0], op: s.replace(/^T\d+\s+/, "").replace(/\.$/, "").trim() }));
  const cols = [...new Set(steps.map((x) => x.t))].sort();
  const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
  const table = [row(["#", ...cols]), row(["---", ...cols.map(() => "---")]), ...steps.map((x, i) => row([String(i + 1), ...cols.map((c) => (c === x.t ? x.op : ""))]))];
  return [prose, ...table, tail].filter(Boolean).join("\n");
}
