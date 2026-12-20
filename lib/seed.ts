import type { Availability, Pin, Subject, Task } from "./types";

export const seedSubjects: Subject[] = [
  { id: "rp", name: "확률 및 랜덤과정", shortName: "RP", examDate: "2026-12-10", color: "#cf7a6d" },
  { id: "dv", name: "데이터시각화", shortName: "데시", examDate: "2026-12-11", color: "#cfa258" },
  { id: "db", name: "데이터베이스", shortName: "데베", examDate: "2026-12-14", color: "#5f9e85" },
  { id: "em", name: "공학수학", shortName: "공수", examDate: "2026-12-16", color: "#6d8ec3" },
  { id: "dl", name: "딥러닝", shortName: "딥러닝", examDate: "2026-12-18", color: "#9a85c6" },
];

type Row = [title: string, est: number, kind?: "review" | "practice", amount?: number];
const rows: Record<string, Row[]> = {
  rp: [["치트시트 작성", 3], ["Random Process 문제풀이", 3, "practice"], ["약한 곳 보강", 1.5], ["최종 정리", 3, "review"]],
  dv: [
    ["L7 Image Texturing", 1.5, undefined, 45],
    ["L8 Lighting", 1.5, undefined, 35],
    ["L9 Output-Merging", 1.5, undefined, 48],
    ["L10 Normal Mapping & Tessellation", 1, undefined, 40],
    ["L11 Gaussian Splatting", 1.5, undefined, 72],
    ["L12 Font and Audio", 1, undefined, 43],
    ["실습 문제 대비", 2, "practice"],
    ["2회독", 2, "review"],
    ["전범위 훑기", 1, "review"],
  ],
  db: [
    ["Ch13 Storage", 2], ["Ch17 Transactions", 1.5], ["Ch18-1 Lock-based", 1.5],
    ["Ch18-2 Timestamp & OCC", 1], ["Ch18-3 MVCC", 1], ["Ch19 Logging & Recovery", 1.5],
    ["동시성 schedule 문제 연습", 3, "practice"], ["비교표·체크리스트", 2, "review"],
  ],
  em: [
    ["lec7 (x′=Ax, eigenvalue, phase portrait)", 3.5], ["lec9", 2],
    ["lec6·lec8 훑기", 2, "review"], ["전범위 문제 다시 풀기", 3.5, "review"],
  ],
  dl: [["범위 정리 + 필기본", 4], ["1회독", 4], ["2회독", 3.5, "review"], ["마무리", 2, "review"]],
};

export const seedTasks: Task[] = Object.entries(rows).flatMap(([sid, list]) =>
  list.map(([title, estHours, kind, amount], i) => ({
    id: `${sid}-${i + 1}`,
    subjectId: sid,
    title,
    estHours,
    amount,
    order: i,
    kind: kind ?? "study",
    doneFraction: 0,
  })),
);

const o = (hours: number, note: string) => ({ hours, note });
export const EVENING = "시험 끝나고 저녁만";
export const seedAvailability: Availability = {
  weekday: 3.5,
  weekend: 8,
  overrides: {
    "2026-12-05": o(8, ""),
    "2026-12-06": o(8, ""),
    "2026-12-12": o(8, ""),
    "2026-12-13": o(8, ""),
    "2026-12-10": o(3.5, EVENING),
    "2026-12-11": o(3.5, EVENING),
    "2026-12-14": o(3.5, EVENING),
    "2026-12-16": o(3.5, EVENING),
  },
};

/** 12/2에는 데시 L7을 오늘 공부로 고정해 둔 상태에서 시작한다. */
export const seedPins: Pin[] = [{ taskId: "dv-1", date: "2026-12-02", hours: 1.5 }];

/** 문제풀이(practice)로 분류한 seed 항목: 예전 저장 데이터도 제목이 그대로면 같이 바꾼다 */
export const seedPractice: Record<string, string> = { "rp-2": "Random Process 문제풀이", "dv-7": "실습 문제 대비", "db-7": "동시성 schedule 문제 연습" };

/** 예전 저장 데이터용: 과목 id로 짧은 이름 찾기 */
export const seedShortNames: Record<string, string> = Object.fromEntries(seedSubjects.map((s) => [s.id, s.shortName]));
export const seedNames: Record<string, string> = Object.fromEntries(seedSubjects.map((s) => [s.id, s.name]));

/** 예전 원색 seed 색상 → 채도를 낮춘 새 색상 (사용자가 바꾼 색은 그대로) */
export const seedColorUpdate: Record<string, string> = { "#ef4444": "#cf7a6d", "#f59e0b": "#cfa258", "#10b981": "#5f9e85", "#3b82f6": "#6d8ec3", "#8b5cf6": "#9a85c6", "#64748b": "#8a8f99" };
