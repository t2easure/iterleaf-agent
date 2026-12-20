import { describe, expect, it } from "vitest";
import { fmtShort, parseHours, semesterLabel, semesterOf } from "./format";

describe("fmtShort: 좁은 칸의 시간 표기", () => {
  it("30분 단위는 h로", () => { expect(fmtShort(0.5)).toBe("0.5h"); expect(fmtShort(1)).toBe("1h"); expect(fmtShort(1.5)).toBe("1.5h"); expect(fmtShort(8)).toBe("8h"); expect(fmtShort(0)).toBe("0h"); });
  it("그 밖에는 소수 대신 분까지", () => { expect(fmtShort(0.67)).toBe("40분"); expect(fmtShort(1.25)).toBe("1h15"); expect(fmtShort(3.92)).toBe("3h55"); expect(fmtShort(2.1)).toBe("2h06"); });
  it("반올림해서 30분 단위가 되면 h로", () => expect(fmtShort(1.4999)).toBe("1.5h"));
});


describe("parseHours", () => {
  it("여러 표기를 시간으로", () => {
    expect(parseHours("1.5")).toBe(1.5);
    expect(parseHours("1시간 30분")).toBe(1.5);
    expect(parseHours("90분")).toBe(1.5);
    expect(parseHours("1:30")).toBe(1.5);
    expect(parseHours("2h 15m")).toBe(2.25);
    expect(parseHours("2시간")).toBe(2);
  });
  it("못 읽으면 null", () => {
    expect(parseHours("많이")).toBeNull();
    expect(parseHours("")).toBeNull();
  });
});

describe("semesterOf", () => {
  it("시험일로 학기를 정하고, 정해 둔 학기는 그대로 쓴다", () => {
    expect(semesterOf({ examDate: "2026-12-18" })).toBe("2026-2");
    expect(semesterOf({ examDate: "2026-04-20" })).toBe("2026-1");
    expect(semesterOf({ examDate: "2027-02-03" })).toBe("2026-2");
    expect(semesterOf({ examDate: "2027-03-02" })).toBe("2027-1");
    expect(semesterOf({ examDate: "2027-04-20", semester: "2026-2" })).toBe("2026-2");
    expect(semesterLabel("2026-2")).toBe("2026년 2학기");
    expect(semesterLabel("여름 계절학기")).toBe("여름 계절학기");
  });
});
