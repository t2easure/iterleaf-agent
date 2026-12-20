import { daysBetween, weekday } from "./scheduler";
import { isEn, t } from "./i18n";

const WD = isEn ? ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] : ["일", "월", "화", "수", "목", "금", "토"];

/** 1.5 → "1시간 30분", 0.5 → "30분", 2 → "2시간" */
export function fmtH(h: number) {
  const m = Math.round(h * 60);
  const hh = Math.floor(m / 60), mm = m % 60;
  if (!hh && !mm) return t("0분");
  return [hh && t("{n}시간", { n: hh }), mm && t("{n}분", { n: mm })].filter(Boolean).join(" ");
}
/** 달력·주간 칸처럼 아주 좁은 곳용. 30분 단위는 "1.5h", 그 밖에는 소수 대신 분까지: 0.67 → "40분", 1.25 → "1h15", 3.92 → "3h55" */
export function fmtShort(h: number) {
  const m = Math.round(h * 60);
  if (m % 30 === 0) return `${m / 60}h`;
  return m < 60 ? t("{n}분", { n: m }) : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}`;
}
/** 좁은 곳용: 1.5 → "1.5시간", 0.5 → "30분" */
export const fmtMD = (d: string) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
export const wdName = (d: string) => WD[weekday(d)];
export const fmtDayLong = (d: string) => (isEn ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" }) : `${+d.slice(5, 7)}월 ${+d.slice(8)}일 ${WD[weekday(d)]}요일`);
export const fmtDay = (d: string) => (isEn ? `${fmtMD(d)} ${WD[weekday(d)]}` : `${fmtMD(d)} ${WD[weekday(d)]}요일`);
export function dday(today: string, date: string) {
  const n = daysBetween(today, date);
  return n === 0 ? "D-day" : n > 0 ? `D-${n}` : `D+${-n}`;
}
/** 초 → "01:09:30" */
export const fmtClock = (sec: number) => [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), Math.floor(sec % 60)].map((n) => String(n).padStart(2, "0")).join(":");
export const pct = (x: number) => `${Math.round(x * 100)}%`;
export const KIND = { study: t("공부"), practice: t("문제풀이"), review: t("복습") };
/** 간단한 문자열 해시 (같은 Claude 답변 판별용) */
export const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return String(h >>> 0); };

/** 직접 적은 공부 시간을 시간 단위로: "1.5", "1시간 30분", "90분", "1:30", "1h 30m". 못 읽으면 null */
export function parseHours(s: string): number | null {
  const x = s.trim().toLowerCase();
  const hm = /^(\d+):(\d{1,2})$/.exec(x);
  if (hm) return +hm[1] + +hm[2] / 60;
  const h = /(\d+(?:\.\d+)?)\s*(?:시간|h)/.exec(x), m = /(\d+)\s*(?:분|m)/.exec(x);
  if (h || m) return (h ? +h[1] : 0) + (m ? +m[1] / 60 : 0);
  return /^\d+(?:\.\d+)?$/.test(x) ? +x : null;
}

/** 시험일로 학기 추정: 3~8월 1학기, 9~12월 2학기, 1~2월은 전 해 2학기 ("2026-2") */
export function semesterOf(s: { examDate: string; semester?: string }) {
  if (s.semester) return s.semester;
  const y = +s.examDate.slice(0, 4), m = +s.examDate.slice(5, 7);
  return m >= 3 && m <= 8 ? `${y}-1` : `${m <= 2 ? y - 1 : y}-2`;
}
/** "2026-2" → "2026년 2학기". 직접 붙인 이름(계절학기 등)은 그대로 */
export function semesterLabel(sem: string) {
  const m = /^(\d{4})-([12])$/.exec(sem);
  return m ? t("{y}년 {n}학기", { y: m[1], n: m[2] }) : sem;
}
