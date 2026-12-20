// README 캡처(docs/screenshots) 다시 찍기: 가상 예시 데이터로, 저장·AI는 가짜 응답. 화면을 바꾸면 이걸로 다시 찍는다.
// 쓰는 법: 앱을 PORT=3005로 띄우고  npx -y -p playwright-core node scripts/readme/shots.mjs <출력폴더> light|night [ko|en]  (맨 위 움직이는 미리보기는 tour.mjs)
// README 캡처: 가상의 예시 데이터로 (실제 데이터 없음, 저장·AI는 가짜 응답)
import { chromium } from "playwright-core";
import { seed, chatAnswer, chatAnswerEn, dict } from "./seed.mjs";
const U = "http://127.0.0.1:3005/", OUT = process.argv[2], theme = process.argv[3] || "light", LANG = process.argv[4] || "ko", sfx = LANG === "en" ? "-en" : "";
const r = []; const check = (n, ok, x = "") => r.push(`${ok ? "✓" : "✗"} ${n}${x ? " — " + x : ""}`);
const T = await dict(LANG);
const b = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
await ctx.addInitScript((l) => localStorage.setItem("iterleaf-lang", l), LANG);
const p = await ctx.newPage();
const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.dismiss());
let ai = { provider: "codex", model: { claude: "claude-opus-5-5", codex: "" }, effort: { notes: "high", other: "medium" }, claude: { installed: false, loggedIn: false }, codex: { installed: true, loggedIn: false }, login: null };
await p.route((u) => u.pathname === "/api/data", (rt) => rt.request().method() === "POST" ? rt.fulfill({ json: { ok: true } }) : rt.fulfill({ json: { data: null } }));
await p.route("**/api/usage", (rt) => rt.fulfill({ json: { usage: null, provider: "codex" } }));
let aiPosts = [];
await p.route("**/api/ai", (rt) => {
  if (rt.request().method() === "POST") { const j = JSON.parse(rt.request().postData()); aiPosts.push(j.action); if (j.action === "login") ai = { ...ai, login: { provider: "codex", url: "https://auth.openai.com/example" } }; return rt.fulfill({ json: { started: true, ok: true } }); }
  return rt.fulfill({ json: ai });
});
const ago = (s) => new Date(Date.now() - s * 1000).toISOString();
await p.route("**/api/chat", async (rt) => { await new Promise((r) => setTimeout(r, 600)); rt.fulfill({ json: { files: 2, text: LANG === "en" ? chatAnswerEn : chatAnswer } }); });
await p.route("**/api/notes**", (rt) => rt.fulfill({ json: { jobs: [
  { id: "n1", subjectId: "la", shortName: LANG === "en" ? "LinAlg" : "선대", title: LANG === "en" ? "Linear Algebra midterm notes" : "선형대수 중간 정리본", createdAt: ago(380), status: "running", sources: ["ch4.pdf", "ch5.pdf", LANG === "en" ? "transcript-11-26.txt" : "전사본-11-26 수업.txt"], progress: { bytes: 54 * 1024, at: ago(3) } }] } }));

// 1) 처음 연 화면: 온보딩(전체 화면) + AI 연결
await p.goto(U); await p.waitForTimeout(2500);
await p.evaluate((theme) => { localStorage.setItem("study-planner-chat", JSON.stringify({ state: { theme }, version: 0 })); }, theme);
await p.reload(); await p.waitForTimeout(2500);
const t0 = await p.locator("body").innerText();
check("처음: 환영 안내", t0.includes(T("AI 연결하기")) && t0.includes(T("{ai} 계정 연결", { ai: "ChatGPT" })));
await p.getByRole("button", { name: T("{ai} 계정 연결", { ai: "ChatGPT" }) }).first().click(); await p.waitForTimeout(3600);
check("연결 누르면 로그인 안내", (await p.locator("body").innerText()).includes(T("브라우저에서 로그인하는 중…")) && aiPosts.includes("login"));
await p.screenshot({ path: `${OUT}/welcome-${theme}${sfx}.png` });
ai = { ...ai, login: null, codex: { installed: true, loggedIn: true } };
await p.reload(); await p.waitForTimeout(2500);
await p.getByRole("button", { name: T("다음"), exact: true }).click(); await p.waitForTimeout(500);
check("연결되면 1단계 완료, 예시 안내", (await p.locator("body").innerText()).includes(T("예시 고치러 가기")));

// 2) 예시 데이터 넣기
await p.evaluate(seed);
await p.reload(); await p.waitForTimeout(3000);
const nav = p.getByRole("navigation", { name: T("메뉴") });
check("예시 데이터: 환영 안내 사라짐", !(await p.locator("body").innerText()).includes(T("AI 연결하기")));
await p.screenshot({ path: `${OUT}/today-${theme}${sfx}.png` });
const pin = p.locator(`[aria-label='${T("시험 일정 레일")}'] [tabindex]`).first(); await pin.hover(); await p.waitForTimeout(500);
await p.screenshot({ path: `${OUT}/rail-${theme}${sfx}.png`, clip: { x: 228, y: 0, width: 1212, height: 640 } });
await p.mouse.move(5, 5);
for (const [name, f] of [[T("전체 일정"), "plan"], [T("공부 기록"), "records"], [T("과목"), "subjects"]]) { await nav.getByRole("button", { name, exact: true }).click(); await p.waitForTimeout(1500); await p.screenshot({ path: `${OUT}/${f}-${theme}${sfx}.png` }); }
// 과목 질문하기 (⌘J): 자료 근거와 함께 답한다
await p.keyboard.press("Meta+j"); await p.waitForTimeout(800);
const ask = p.getByRole("textbox").last();
await ask.fill(LANG === "en" ? "Explain eigenvalues vs eigenvectors for the exam" : "고윳값이랑 고유벡터 차이를 시험 기준으로 설명해줘"); await ask.press("Enter"); await p.waitForTimeout(2500);
await p.screenshot({ path: `${OUT}/chat-${theme}${sfx}.png` });
await p.keyboard.press("Meta+j"); await p.waitForTimeout(500);
await p.getByRole("button", { name: T("정리본 만들기") }).first().click(); await p.waitForTimeout(1500);
await p.screenshot({ path: `${OUT}/notes-${theme}${sfx}.png` });
await p.getByRole("button", { name: T("닫기") }).first().click(); await p.waitForTimeout(400);
await nav.getByRole("button", { name: T("설정"), exact: true }).click(); await p.waitForTimeout(1500);
check("설정: AI 연결", (await p.locator("body").innerText()).includes(T("AI 연결")));
await p.screenshot({ path: `${OUT}/settings-${theme}${sfx}.png`, clip: { x: 228, y: 0, width: 1212, height: 560 } });
check("콘솔 오류 없음", errs.length === 0, errs.join(" | ").slice(0, 300));
await b.close(); console.log(r.join("\n"));
