import { describe, expect, it } from "vitest";
import { humanize } from "./agent";

const tasks = [{ id: "demo-la-2", title: "Ch5 고윳값·대각화" }, { id: "demo-la-3", title: "행렬식 계산 연습" }];
describe("사용자에게 보일 문장 정리", () => {
  it("항목 id·근거 ref·등급 영어·어색한 표현을 바꾼다", () => {
    const s = humanize("demo-la-2 (Ch5 고윳값·대각화): 오늘 2시간 (ref: trait:wrong-demo-linalg). demo-la-3은 low 수준이라 포기했고 150분을 절감합니다.", tasks);
    expect(s).toBe("Ch5 고윳값·대각화: 오늘 2시간. 행렬식 계산 연습은 낮은 우선순위라 생략했고 150분을 줄입니다.");
    expect(humanize("근거 (material:demo-m-la-notice) 확인", tasks)).toBe("근거 확인");
  });
});
