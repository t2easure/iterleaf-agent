// Claude 플랜 사용량: `claude -p --output-format stream-json` 출력에 딸려 오는 rate_limit_event에서 읽는다.
// (문서에 없는 출력이라 없으면 null. 인증 정보는 쓰지 않는다.)
export type UsageWin = { utilization: number; resetsAt: number; status?: string }; // utilization 0~1, resetsAt 초 단위 시각
export type Usage = { at: string; five_hour?: UsageWin; seven_day?: UsageWin };

/** stream-json 출력에서 마지막 rate_limit_event를 찾아 창별 사용률로 바꾼다 */
export function parseUsage(out: string, at = new Date().toISOString()): Usage | null {
  let info: Record<string, unknown> | null = null;
  for (const line of out.split("\n")) {
    if (!line.includes("rate_limit_event")) continue;
    try { const j = JSON.parse(line); if (j?.type === "rate_limit_event" && j.rate_limit_info) info = j.rate_limit_info; } catch { /* 잘린 줄 */ }
  }
  if (!info) return null;
  const win = (w: unknown): UsageWin | undefined => {
    const x = w as Partial<UsageWin> | undefined;
    return x && typeof x.utilization === "number" && typeof x.resetsAt === "number" ? { utilization: x.utilization, resetsAt: x.resetsAt, status: typeof x.status === "string" ? x.status : undefined } : undefined;
  };
  const u = (info.unifiedWindows ?? {}) as Record<string, unknown>;
  const usage: Usage = { at, five_hour: win(u.five_hour), seven_day: win(u.seven_day) };
  // 창 묶음이 없으면 대표 창 하나만이라도
  const one = win(info);
  if (one && (info.rateLimitType === "five_hour" || info.rateLimitType === "seven_day") && !usage[info.rateLimitType]) usage[info.rateLimitType] = one;
  return usage.five_hour || usage.seven_day ? usage : null;
}

/**
 * ChatGPT 플랜(Codex) 사용량: `codex exec --json` 출력 어딘가의 rate_limits { primary, secondary } 에서 읽는다.
 * primary·secondary 각각 { used_percent, window_minutes, resets_at(초) 또는 resets_in_seconds }. 없으면 null.
 */
export function parseCodexUsage(out: string, at = new Date().toISOString()): Usage | null {
  let rl: Record<string, unknown> | null = null;
  const find = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    const o = x as Record<string, unknown>;
    if (o.rate_limits && typeof o.rate_limits === "object") rl = o.rate_limits as Record<string, unknown>;
    for (const v of Object.values(o)) if (v && typeof v === "object") find(v);
  };
  for (const line of out.split("\n")) {
    if (!line.includes("rate_limits")) continue;
    try { find(JSON.parse(line)); } catch { /* 잘린 줄 */ }
  }
  if (!rl) return null;
  const now = Date.parse(at) / 1000;
  const win = (w: unknown): (UsageWin & { minutes?: number }) | undefined => {
    const x = w as { used_percent?: number; window_minutes?: number; resets_at?: number; resets_in_seconds?: number } | undefined;
    if (!x || typeof x.used_percent !== "number") return undefined;
    const resetsAt = typeof x.resets_at === "number" ? x.resets_at : typeof x.resets_in_seconds === "number" ? now + x.resets_in_seconds : now;
    return { utilization: x.used_percent / 100, resetsAt, minutes: x.window_minutes, status: x.used_percent >= 100 ? "rejected" : undefined };
  };
  const a = win((rl as Record<string, unknown>).primary), b = win((rl as Record<string, unknown>).secondary);
  // 창 길이로 '5시간'과 '이번 주'를 나눈다 (모르면 primary=5시간, secondary=주)
  const wins = [a, b].filter(Boolean) as (UsageWin & { minutes?: number })[];
  const short = wins.find((w) => (w.minutes ?? 0) <= 600) ?? a, long = wins.find((w) => (w.minutes ?? 0) > 600) ?? b;
  const strip = (w?: UsageWin & { minutes?: number }) => w && { utilization: w.utilization, resetsAt: w.resetsAt, status: w.status };
  const usage: Usage = { at, five_hour: strip(short), seven_day: strip(long !== short ? long : undefined) };
  return usage.five_hour || usage.seven_day ? usage : null;
}
