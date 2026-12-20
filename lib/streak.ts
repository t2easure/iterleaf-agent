import { addDays } from "./scheduler";

const sumOn = (logs: { date: string; hoursSpent: number }[], d: string) => logs.filter((l) => l.date === d).reduce((a, l) => a + l.hoursSpent, 0);
/** 공부한 날이 이어진 일수 (오늘 아직 안 했으면 어제까지) */
export function streakOf(logs: { date: string; hoursSpent: number }[], today: string) {
  let d = sumOn(logs, today) > 0 ? today : addDays(today, -1), n = 0;
  while (sumOn(logs, d) > 0) { n++; d = addDays(d, -1); }
  return n;
}
