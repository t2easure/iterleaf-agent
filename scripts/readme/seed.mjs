// README 캡처·움직이는 미리보기에 쓰는 가상 예시 데이터 (브라우저 안에서 실행: p.evaluate(seed)). 화면 언어가 영어면 영어 데이터
export function seed() {
  const en = localStorage.getItem("iterleaf-lang") === "en", L2 = (ko, e) => (en ? e : ko);
  const day = (n) => { const d = new Date(Date.now() - 5 * 3600e3 + n * 864e5); return d.toLocaleDateString("en-CA"); };
  const subjects = [
    { id: "la", name: L2("선형대수", "Linear Algebra"), shortName: L2("선대", "LinAlg"), examDate: day(5), color: "#cf7a6d" },
    { id: "ds", name: L2("자료구조", "Data Structures"), shortName: L2("자구", "DS"), examDate: day(7), color: "#6d8ec3" },
    { id: "ec", name: L2("경제학원론", "Economics"), shortName: L2("경제", "Econ"), examDate: day(10), color: "#5f9e85" },
    { id: "ch", name: L2("일반화학", "Chemistry"), shortName: L2("일화", "Chem"), examDate: day(13), color: "#cfa258" },
  ];
  const T = en ? { la: [["Ch4 Vector spaces", 3, "study", 1], ["Ch5 Eigenvalues", 3.5, "study", .6], ["Determinant practice", 2, "practice", .3], ["Past exams", 3, "practice", 0], ["Final review", 2, "review", 0]],
    ds: [["Stacks & queues", 1.5, "study", 1], ["Trees & heaps", 3, "study", .5], ["Graph search", 3, "study", 0], ["Sorting", 2.5, "study", 0], ["Coding problems", 3, "practice", 0], ["Final review", 2, "review", 0]],
    ec: [["Supply & demand", 2, "study", .4], ["Market failure", 2.5, "study", 0], ["Macro indicators", 2, "study", 0], ["Graph problems", 2, "practice", 0], ["Final review", 1.5, "review", 0]],
    ch: [["Atomic structure", 2, "study", 0], ["Chemical bonds", 3, "study", 0], ["Thermochemistry", 2.5, "study", 0], ["Calculations", 2.5, "practice", 0], ["Final review", 1.5, "review", 0]] }
  : { la: [["Ch4 벡터공간", 3, "study", 1], ["Ch5 고윳값·대각화", 3.5, "study", .6], ["행렬식 계산 연습", 2, "practice", .3], ["기출 풀이", 3, "practice", 0], ["최종 복습", 2, "review", 0]],
    ds: [["스택·큐", 1.5, "study", 1], ["트리·힙", 3, "study", .5], ["그래프 탐색", 3, "study", 0], ["정렬 알고리즘", 2.5, "study", 0], ["코딩 문제 연습", 3, "practice", 0], ["최종 복습", 2, "review", 0]],
    ec: [["수요와 공급", 2, "study", .4], ["시장 실패", 2.5, "study", 0], ["거시 지표", 2, "study", 0], ["그래프 문제", 2, "practice", 0], ["최종 복습", 1.5, "review", 0]],
    ch: [["원자 구조", 2, "study", 0], ["화학 결합", 3, "study", 0], ["열화학", 2.5, "study", 0], ["계산 문제", 2.5, "practice", 0], ["최종 복습", 1.5, "review", 0]] };
  const tasks = Object.entries(T).flatMap(([sid, l]) => l.map(([title, estHours, kind, doneFraction], i) => ({ id: `${sid}-${i}`, subjectId: sid, title, estHours, kind, order: i, doneFraction })));
  const logs = [], L = [[-6, "la-0", 2.5, .8], [-5, "la-0", 1, .2], [-5, "ds-0", 1.5, 1], [-4, "la-1", 2, .35], [-3, "ds-1", 1.5, .3], [-3, "ec-0", 1, .25], [-2, "la-1", 1.5, .25], [-2, "la-2", .5, .3], [-1, "ds-1", 1, .2], [-1, "ec-0", .5, .15], [0, "la-1", 1, 0]];
  L.forEach(([n, taskId, hoursSpent, fractionDelta], i) => logs.push({ id: "l" + i, date: day(n), taskId, hoursSpent, fractionDelta }));
  const materials = (en ? [["LinAlg Ch4 slides", "la"], ["LinAlg Ch5 slides", "la"], ["DS Trees slides", "ds"]] : [["선대 Ch4 강의자료", "la"], ["선대 Ch5 강의자료", "la"], ["자구 트리 슬라이드", "ds"]]).map(([title, subjectId], i) => ({ id: "m" + i, subjectId, title, type: "file", fileName: title + ".pdf", mimeType: "application/pdf", size: 2.1e6, addedAt: day(-3), linkedTaskIds: [] }));
  localStorage.setItem("study-planner", JSON.stringify({ state: { subjects, tasks, availability: { weekday: 4, weekend: 7, overrides: {} }, logs, materials, pins: [], memo: "", appliedAnswers: [], timer: null, pendingRecord: null }, version: 5 }));
  localStorage.setItem("study-planner-brief-seen", day(0));
  const c = JSON.parse(localStorage.getItem("study-planner-chat")); c.state.daily = { date: day(0), reviews: 2, quiz: 3 }; localStorage.setItem("study-planner-chat", JSON.stringify(c));
}

// 과목 질문하기(⌘J) 가짜 답 (자료 근거 표시 예)
export const chatAnswerEn = "**Eigenvalues** are the scale factors λ for vectors v whose direction doesn't change when multiplied by A: Av = λv.\n\n- How to find them: solve **det(A − λI) = 0** (the characteristic equation) (LinAlg Ch5 slides p.4)\n- Diagonalization: with n distinct eigenvalues, A = PDP⁻¹ (LinAlg Ch5 slides p.11)\n\n| | Eigenvalue | Eigenvector |\n|---|---|---|\n| Meaning | Scale factor λ | Vector v that keeps its direction |\n| Equation | det(A − λI) = 0 | (A − λI)v = 0 |\n\nExams often ask you to find them for a 2×2 matrix.";
export const chatAnswer = "**고윳값(eigenvalue)**은 행렬 A를 곱해도 방향이 바뀌지 않는 벡터 v에 대해 Av = λv를 만족하는 λ예요.\n\n- 구하는 법: **det(A − λI) = 0** (특성방정식)을 풀어요 (선대 Ch5 강의자료 p.4)\n- 대각화: 서로 다른 고윳값이 n개면 A = PDP⁻¹로 쓸 수 있어요 (선대 Ch5 강의자료 p.11)\n\n| 구분 | 고윳값 | 고유벡터 |\n|---|---|---|\n| 뜻 | 늘어나는 배수 λ | 방향이 그대로인 v |\n| 구하는 식 | det(A − λI) = 0 | (A − λI)v = 0 |\n\n시험에는 2×2 행렬로 직접 구하는 문제가 자주 나와요.";

/** 캡처 스크립트가 화면 문구(버튼 이름 등)를 찾을 때: 영어면 앱 사전으로 바꾼다 */
export async function dict(lang) {
  const parts = lang === "en" ? await Promise.all(["core", "shell", "today", "subjects", "side"].map((n) => import(new URL(`../../lib/i18n/en-${n}.ts`, import.meta.url)))) : [];
  const EN = Object.assign({}, ...parts.map((m) => m.default));
  return (ko, v = {}) => Object.entries(v).reduce((s, [k, x]) => s.replaceAll(`{${k}}`, x), EN[ko] ?? ko);
}
