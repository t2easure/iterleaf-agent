import { describe, expect, it } from "vitest";
import { literalBreaks, splitCells, unflattenTables } from "./mdfix";

describe("splitCells", () => {
  it("수식 안의 |는 칸 구분이 아니다", () => {
    expect(splitCells("| 공분산 | $\\sigma^2e^{-\\beta|\\tau|}$ | $\\sigma^2a^{|k|}$ |")).toEqual(["공분산", "$\\sigma^2e^{-\\beta|\\tau|}$", "$\\sigma^2a^{|k|}$"]);
    expect(splitCells("| a | \\(|x|\\) |")).toEqual(["a", "\\(|x|\\)"]);
  });
  it("\\|는 글자, 돈 표기는 그대로 나눈다", () => {
    expect(splitCells("| a \\| b | c |")).toEqual(["a | b", "c"]);
    expect(splitCells("| $5 | $10 |")).toEqual(["$5", "$10"]);
    expect(splitCells("| 시간 | T1 | | 1 |", true)).toEqual(["시간", "T1", "", "1"]);
  });
});

describe("literalBreaks", () => {
  it("수식 밖의 \\n만 줄바꿈으로, 수식 안의 \\neq·\\nabla는 그대로", () => {
    expect(literalBreaks("가\\n나")).toBe("가\n나");
    expect(literalBreaks("$R(\\tau\\neq0)=-1$이면\\n다음")).toBe("$R(\\tau\\neq0)=-1$이면\n다음");
    expect(literalBreaks("$$\\nabla f$$")).toBe("$$\\nabla f$$");
    expect(literalBreaks("\\(a\\ne b\\)")).toBe("\\(a\\ne b\\)");
  });
  it("JSON에서 줄바꿈으로 풀린 \\neq를 되살린다", () => {
    expect(literalBreaks("$R(\\tau\neq0)=-1$")).toBe("$R(\\tau\\neq0)=-1$");
  });
});

describe("unflattenTables", () => {
  it("한 줄로 이어 쓴 표를 행으로 나눈다", () => {
    const q = "T1이 다음 순서로 실행됐다. 옳은 설명은? | 시간 | T1 | |---|---| | 1 | lock-X(A) | | 2 | write(A) |";
    expect(unflattenTables(q)).toBe("T1이 다음 순서로 실행됐다. 옳은 설명은?\n| 시간 | T1 |\n| --- | --- |\n| 1 | lock-X(A) |\n| 2 | write(A) |");
  });
  it("빈 칸이 있는 열도 자리를 지킨다", () => {
    expect(unflattenTables("| 순서 | T1 | T2 | |---|---|---| | 1 | read(A) | | | 2 | | write(A) |"))
      .toBe("| 순서 | T1 | T2 |\n| --- | --- | --- |\n| 1 | read(A) |  |\n| 2 |  | write(A) |");
  });
  it("글자 그대로의 \\n을 줄바꿈으로, 정상 표는 그대로", () => {
    const ok = "| a | b |\n|---|---|\n| 1 | 2 |";
    expect(unflattenTables(ok)).toBe(ok);
    expect(unflattenTables("문제\\n| a | b |")).toBe("문제\n| a | b |");
  });
});

import { mathParts } from "./mdfix";
describe("mathParts", () => {
  it("아래·위첨자를 나눈다", () => {
    expect(mathParts("s_a⊗m_a")).toEqual(["s", { sub: "a" }, "⊗m", { sub: "a" }]);
    expect(mathParts("(max(r·v, 0))^sh·s_s")).toEqual(["(max(r·v, 0))", { sup: "sh" }, "·s", { sub: "s" }]);
    expect(mathParts("x^{n+1}, s_{spec}")).toEqual(["x", { sup: "n+1" }, ", s", { sub: "spec" }]);
  });
  it("낱말 속 밑줄은 그대로", () => {
    expect(mathParts("file_name, snake_case")).toEqual(["file_name, snake_case"]);
  });
});

import { texBlock, texParts } from "./mdfix";
describe("texParts / texBlock", () => {
  it("인라인 수식만 나누고 돈 표기는 그대로", () => {
    expect(texParts("확산은 $\\max(n\\cdot l, 0)$ 이고 \\(r=2n\\) 이다")).toEqual(["확산은 ", { tex: "\\max(n\\cdot l, 0)" }, " 이고 ", { tex: "r=2n" }, " 이다"]);
    expect(texParts("가격은 $5와 $10")).toEqual(["가격은 $5와 $10"]);
  });
  it("끝에 공백 있는 수식, 줄 안의 $$..$$", () => {
    expect(texParts("$|\\Sigma| = $ (ㄱ), 따라서 $|\\Sigma|^{1/2} = $ (ㄴ)")).toEqual([{ tex: "|\\Sigma| =" }, " (ㄱ), 따라서 ", { tex: "|\\Sigma|^{1/2} =" }, " (ㄴ)"]);
    expect(texParts("$\\Sigma^{-1} = $ (ㄷ)")).toEqual([{ tex: "\\Sigma^{-1} =" }, " (ㄷ)"]);
    expect(texParts("$$\\frac{1}{2} x$$")).toEqual([{ tex: "\\frac{1}{2} x" }]);
  });
  it("블록 수식: 한 줄과 여러 줄", () => {
    expect(texBlock(["$$ x^2 $$"], 0)).toEqual({ tex: "x^2", end: 0 });
    expect(texBlock(["\\[", "a+b", "\\]", "다음"], 0)).toEqual({ tex: "a+b", end: 2 });
    expect(texBlock(["$$", "a"], 0)).toBeNull();
  });
});

import { scheduleTable } from "./mdfix";
describe("scheduleTable", () => {
  const q = "A=100, B=50이다. 실행 순서는 다음과 같다: T1 read(A), A:=A−50 → T2 read(A), temp:=A×0.1, write(A) → T1 write(A), read(B) → T2 B:=B+temp, write(B). 최종 A+B는?";
  it("글로 쓴 실행 순서를 트랜잭션별 열로", () => {
    expect(scheduleTable(q)).toBe([
      "A=100, B=50이다. 실행 순서는 다음과 같다:",
      "| # | T1 | T2 |", "| --- | --- | --- |",
      "| 1 | read(A), A:=A−50 |  |", "| 2 |  | read(A), temp:=A×0.1, write(A) |",
      "| 3 | write(A), read(B) |  |", "| 4 |  | B:=B+temp, write(B) |",
      "최종 A+B는?",
    ].join("\n"));
  });
  it("해당하지 않으면 그대로", () => {
    expect(scheduleTable("a → b → c")).toBe("a → b → c");
    expect(scheduleTable("표가 이미 있음\n| a |")).toBe("표가 이미 있음\n| a |");
  });
});
