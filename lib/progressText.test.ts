import { describe, expect, it } from "vitest";
import { parseProgress } from "./progressText";

const rng = { start: 11, end: 30 }; // 20쪽
describe("어디까지 했는지 말로 적기", () => {
  it("쪽은 자료 범위 안의 위치로 바꾼다", () => {
    expect(parseProgress("p.20까지", { base: 0, rng })).toEqual({ pct: 50, reached: 20 });
    expect(parseProgress("24쪽", { base: 0, rng })).toEqual({ pct: 70, reached: 24 });
    expect(parseProgress("page 99", { base: 0, rng })).toEqual({ pct: 100, reached: 30 });
    expect(parseProgress("15페이지", { base: 0, amount: 30 })).toEqual({ pct: 50 });
    expect(parseProgress("p.10", { base: 0 })).toBeNull(); // 쪽 정보가 없으면 모른다
  });
  it("퍼센트·분수·말을 알아듣는다", () => {
    expect(parseProgress("70%", { base: 0 })?.pct).toBe(70);
    expect(parseProgress("3분의 1", { base: 0 })?.pct).toBe(33);
    expect(parseProgress("1/4", { base: 0 })?.pct).toBe(25);
    expect(parseProgress("절반쯤", { base: 0.2 })?.pct).toBe(50);
    expect(parseProgress("거의 다 했어", { base: 0.2 })?.pct).toBe(90);
    expect(parseProgress("다 했어", { base: 0.2 })?.pct).toBe(100);
    expect(parseProgress("끝까지 봤어", { base: 0 })?.pct).toBe(100);
    expect(parseProgress("조금", { base: 0.4 })?.pct).toBe(50);
    expect(parseProgress("almost done", { base: 0 })?.pct).toBe(90);
  });
  it("단원 이름은 앱이 모른다 (AI에게 맡긴다)", () => {
    expect(parseProgress("5.2절까지", { base: 0, rng })).toBeNull();
    expect(parseProgress("대각화 전까지", { base: 0, rng })).toBeNull();
    expect(parseProgress("5.2절 끝까지", { base: 0, rng })).toBeNull();
    expect(parseProgress("ch5 다 했어", { base: 0, rng })).toBeNull();
  });
});
