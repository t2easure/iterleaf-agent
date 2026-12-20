import type { Subject, Task } from "./types";
import { addDays, seoulToday } from "./scheduler";
import { isEn } from "./i18n";

// 처음 여는 사람용 예시: 어떻게 쓰는지 보이도록 과목 2개와 공부 항목을 넣어 둔다. 고치거나 지워서 쓴다.
export function sampleData(today = seoulToday()): { subjects: Subject[]; tasks: Task[] } {
  const subjects: Subject[] = [
    { id: "sample-a", name: isEn ? "Example) Linear Algebra" : "예시) 선형대수", shortName: isEn ? "LinAlg" : "선대", examDate: addDays(today, 10), color: "#cf7a6d", sample: true },
    { id: "sample-b", name: isEn ? "Example) Principles of Economics" : "예시) 경제학원론", shortName: isEn ? "Econ" : "경제", examDate: addDays(today, 14), color: "#6d8ec3", sample: true },
  ];
  const rows: Record<string, [string, number, Task["kind"], number][]> = isEn ? {
    "sample-a": [["Ch4 Vector spaces", 3, "study", 0.4], ["Ch5 Eigenvalues & diagonalization", 3.5, "study", 0], ["Determinant practice", 2, "practice", 0], ["Final review", 2, "review", 0]],
    "sample-b": [["Supply and demand", 2, "study", 0], ["Market failure", 2.5, "study", 0], ["Graph problem practice", 2, "practice", 0], ["Final review", 1.5, "review", 0]],
  } : {
    "sample-a": [["Ch4 벡터공간", 3, "study", 0.4], ["Ch5 고윳값·대각화", 3.5, "study", 0], ["행렬식 계산 연습", 2, "practice", 0], ["최종 복습", 2, "review", 0]],
    "sample-b": [["수요와 공급", 2, "study", 0], ["시장 실패", 2.5, "study", 0], ["그래프 문제 연습", 2, "practice", 0], ["최종 복습", 1.5, "review", 0]],
  };
  const tasks = Object.entries(rows).flatMap(([subjectId, list]) =>
    list.map(([title, estHours, kind, doneFraction], order) => ({ id: `${subjectId}-${order}`, subjectId, title, estHours, kind, order, doneFraction })));
  return { subjects, tasks };
}
