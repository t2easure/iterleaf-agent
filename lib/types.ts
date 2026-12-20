export type Subject = {
  id: string;
  name: string;
  shortName: string; // 화면 대부분에서 쓰는 짧은 이름
  examDate: string;
  color: string;
  sample?: boolean; // 처음 열었을 때 넣어 둔 예시 과목
  mainMaterialId?: string; // 주로 공부하는 자료 ('어디까지 했어요?'와 '이어서 공부하기'의 기준)
  semester?: string; // "2026-2"처럼. 처음엔 시험일로 정하고, 그 뒤엔 시험일을 바꿔도 그대로 (직접 고칠 수 있음)
  archivedAt?: string; // 지난 학기로 보관한 날. 없으면 현재 과목
  examDone?: string; // 시험 당일에 '시험 끝났어요'를 누른 날짜. 시험일과 같으면 그날 남은 공부를 더 넣지 않는다
  examName?: string; // 지금 준비하는 시험 이름 (예: 기말고사). 없으면 이름 없이 "시험"
  pastExams?: { name: string; date: string; base?: Record<string, number> }[]; // 같은 과목에서 이미 본 시험. base: 넘어갈 때 항목별 진행률 (다음 시험 준비도·회고는 그 뒤만 센다)
};

export type Task = {
  id: string;
  subjectId: string;
  title: string;
  estHours: number;
  extraHours?: number; // 직접 늘린 시간 (예상과 달리 더 하고 싶을 때). 진도만큼 줄어들고, 속도 보정에는 쓰지 않는다
  amount?: number; // 페이지 수
  order: number;
  kind: "study" | "practice" | "review"; // 개념 공부 · 문제풀이 · 복습
  doneFraction: number;
  /** 이번 시험에서 전략적으로 빼기로 한 시간 (Agent 제안 승인). 예상 시간·진도·준비도는 그대로 두고 일정에서만 뺀다. 시험일이 바뀌면 무효 */
  excluded?: { hours: number; examDate: string; reason?: string };
  pages?: { materialId: string; start: number; end: number }; // 이 항목을 공부할 자료의 쪽 범위 (진행률을 쪽으로 계산)
};

export type Override = { hours: number; note: string };

export type Availability = {
  weekday: number;
  weekend: number;
  overrides: Record<string, Override>; // key: YYYY-MM-DD
};

export type ProgressLog = {
  id: string;
  date: string;
  taskId: string;
  hoursSpent: number;
  fractionDelta: number;
  pagesDone?: number;
  pageReached?: number; // 자료 쪽 범위가 있는 항목: 어디까지 봤는지
  // 공부 항목이나 과목을 지운 뒤에도 기록을 알아볼 수 있도록 지울 때 남겨 둔다
  taskTitle?: string;
  subjectName?: string;
};

/** '오늘 공부하기'로 그날 일정에 고정한 항목 */
export type Pin = { taskId: string; date: string; hours: number };

export type Material = {
  id: string;
  subjectId: string;
  title: string;
  type: "file" | "link";
  fileName?: string;
  mimeType?: string;
  size?: number;
  url?: string;
  addedAt: string;
  linkedTaskIds: string[];
  pageRef?: string;
  noteId?: string; // Claude가 만든 정리본이면 그 작업 id (notes/ 폴더와 연결)
  text?: string; // 공지·안내처럼 본문이 짧은 자료의 글 (Agent가 근거로 읽는다)
};
