// README 움직이는 그림(docs/screenshots/*.gif): 단일 HTML을 가짜 localhost 주소로 열고 가상 예시 데이터로 장면을 녹화한다.
// 서버 API는 모두 가짜 응답이라 AI 사용량·실제 데이터와 무관하다.
// 쓰는 법: npm run build:html 뒤  node scripts/readme/clips.mjs ko|en [장면...]   (ffmpeg·playwright-core 필요, 영어는 이름 끝에 -en)
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { seed, chatAnswer, chatAnswerEn, dict } from "./seed.mjs";

const LANG = process.argv[2] || "ko", en = LANG === "en", only = process.argv.slice(3);
const T = await dict(LANG), L = (ko, e) => (en ? e : ko);
const U = "http://localhost:3999/", html = readFileSync(new URL("../../share/study-planner.html", import.meta.url));
const AI = "ChatGPT";
const day = (n) => new Date(Date.now() - 5 * 3600e3 + n * 864e5).toLocaleDateString("en-CA");

// 가상 정리본 (드래그해서 묻기용)
const NOTE = `<!doctype html><meta charset="utf-8"><style>body{font:16px/1.75 -apple-system,"Apple SD Gothic Neo",sans-serif;max-width:680px;margin:28px auto;padding:0 24px;color:#222;background:#fffdf8}h1{font-size:24px}h2{font-size:19px;margin-top:26px}.def{color:#1d4ed8}.exam{color:#c2410c;font-weight:600}.ex{color:#15803d}</style>
<h1>${L("선형대수 Ch5 정리본", "Linear Algebra Ch5 notes")}</h1>
<h2>${L("5.1 고윳값과 고유벡터", "5.1 Eigenvalues and eigenvectors")}</h2>
<p id="target"><span class="def">${L("정의: 0이 아닌 벡터 v에 대해 Av = λv를 만족하는 수 λ를 행렬 A의 고윳값, v를 고유벡터라고 한다.", "Definition: a scalar λ is an eigenvalue of A if Av = λv for some nonzero vector v, called an eigenvector.")}</span></p>
<p class="exam">${L("시험: 특성방정식 det(A − λI) = 0 을 세우는 과정을 꼭 쓸 것", "Exam: always show how you set up det(A − λI) = 0")}</p>
<p class="ex">${L("예) A = [[2, 1], [1, 2]] 이면 λ = 1, 3", "e.g. A = [[2, 1], [1, 2]] gives λ = 1, 3")}</p>
<h2>${L("5.2 대각화", "5.2 Diagonalization")}</h2>
<p>${L("서로 다른 고윳값이 n개면 A = PDP⁻¹ 로 쓸 수 있다. P의 열은 고유벡터, D는 고윳값을 대각에 둔 행렬.", "With n distinct eigenvalues, A = PDP⁻¹, where P's columns are eigenvectors and D holds the eigenvalues.")}</p>`;

const QUIZ = { quiz: en ? [
  { q: "Which equation gives the eigenvalues of A?", choices: ["det(A − λI) = 0", "A − λI = 0", "det(A) = λ", "Av = 0"], answer: 0, why: "Eigenvalues are the roots of the characteristic equation det(A − λI) = 0.", page: 4, source: "LinAlg Ch5 slides" },
  { q: "When can a 3×3 matrix definitely be diagonalized?", choices: ["When det(A) = 0", "When it has 3 distinct eigenvalues", "When it is upper triangular", "Always"], answer: 1, why: "n distinct eigenvalues give n independent eigenvectors.", page: 11, source: "LinAlg Ch5 slides" },
] : [
  { q: "행렬 A의 고윳값을 구하는 식은?", choices: ["det(A − λI) = 0", "A − λI = 0", "det(A) = λ", "Av = 0"], answer: 0, why: "고윳값은 특성방정식 det(A − λI) = 0의 해예요.", page: 4, source: "선대 Ch5 강의자료" },
  { q: "3×3 행렬이 반드시 대각화되는 경우는?", choices: ["det(A) = 0일 때", "서로 다른 고윳값이 3개일 때", "위삼각행렬일 때", "항상"], answer: 1, why: "서로 다른 고윳값 n개면 일차독립인 고유벡터가 n개예요.", page: 11, source: "선대 Ch5 강의자료" },
] };

// 계획 조정 답: 진도와 시험일 변경 제안
const planReply = () => `${L("좋아요. Ch5는 절반쯤으로 올리고, 선대 시험일을 이틀 뒤로 옮길게요.", "Got it. I'll mark Ch5 about half done and move the LinAlg exam two days later.")}
\`\`\`json
${JSON.stringify({ changes: [
  { op: "progress", taskId: "la-1", done: 80, hoursSpent: 1, reason: L("Ch5 절반 더 함", "Did another half of Ch5") },
  { op: "exam", subjectId: "la", date: day(7), reason: L("시험이 이틀 밀림", "Exam moved two days later") },
] })}
\`\`\``;
// 다시 짜기 답: AI가 날짜별 일정을 직접 짠다 (내일 선대 기출, 주말엔 경제만)
const replanReply = () => `${L("내일은 선대 기출만, 토요일은 경제만 하도록 짰어요.", "Tomorrow is LinAlg past exams only, and Saturday is Econ only.")}
\`\`\`json
${JSON.stringify({ plan: [
  { date: day(1), slots: [{ taskId: "la-3", hours: 3 }] },
  { date: day(2), slots: [{ taskId: "ec-1", hours: 3 }, { taskId: "ec-2", hours: 3 }] },
], changes: [] })}
\`\`\``;

async function record(name, fn) {
  const out = `docs/screenshots/${name}${en ? "-en" : ""}.gif`, dir = mkdtempSync(`${tmpdir()}/clip-`);
  const b = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, recordVideo: { dir, size: { width: 1280, height: 800 } } });
  await ctx.addInitScript((l) => localStorage.setItem("iterleaf-lang", l), LANG);
  const p = await ctx.newPage();
  p.setDefaultTimeout(8000);
  const errs = []; p.on("pageerror", (e) => errs.push(e.message)); p.on("dialog", (d) => d.accept());
  const ai = { provider: "codex", model: { claude: "", codex: "" }, effort: { notes: "high", other: "medium" }, lang: LANG, claude: { installed: false, loggedIn: false }, codex: { installed: true, loggedIn: true }, login: null };
  await p.route(`${U}**`, async (rt) => {
    const u = new URL(rt.request().url()), post = rt.request().method() === "POST", body = rt.request().postData() ?? "";
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    if (u.pathname === "/") return rt.fulfill({ body: html, contentType: "text/html" });
    if (u.pathname === "/api/chat") { await wait(1500); return rt.fulfill({ json: /"mode":"(quiz|mock)"/.test(body) ? QUIZ : { files: 2, text: en ? chatAnswerEn : chatAnswer } }); }
    if (u.pathname === "/api/claude") { await wait(1800); return rt.fulfill({ json: { text: body.includes("다시 짜기") ? replanReply() : planReply() } }); }
    if (u.pathname === "/api/data" && u.searchParams.get("file") === "m3") return rt.fulfill({ body: NOTE, contentType: "text/html" });
    const json = { "/api/data": post ? { ok: true } : { data: null }, "/api/ai": ai, "/api/usage": { usage: null, provider: "codex" }, "/api/notes": { jobs: [] }, "/api/app": {} }[u.pathname];
    return json ? rt.fulfill({ json }) : rt.fulfill({ status: 404, body: "" });
  });
  await p.goto(U); await p.waitForTimeout(1200);
  await p.evaluate(() => localStorage.setItem("study-planner-chat", JSON.stringify({ state: { theme: "light" }, version: 0 })));
  await p.evaluate(seed);
  await p.evaluate((t) => { const d = JSON.parse(localStorage.getItem("study-planner")); d.state.materials.push({ id: "m3", subjectId: "la", title: t, type: "file", fileName: t + ".html", mimeType: "text/html", size: 4e4, addedAt: d.state.materials[0].addedAt, linkedTaskIds: [] }); localStorage.setItem("study-planner", JSON.stringify(d)); }, L("선대 Ch5 정리본", "LinAlg Ch5 notes"));
  // 마지막에 본 자료: 오늘 화면의 '이어서 공부하기'
  await p.evaluate(() => { const d = JSON.parse(localStorage.getItem("study-planner-chat")); d.state.last = { materialId: "m3", at: new Date().toISOString() }; localStorage.setItem("study-planner-chat", JSON.stringify(d)); });
  await p.reload(); await p.waitForTimeout(2500);
  const start = Date.now();
  await fn(p);
  const len = (Date.now() - start) / 1000;
  await ctx.close(); await b.close();
  if (errs.length) throw new Error(`${name}: ${errs.join(" | ")}`);
  const v = `${dir}/${readdirSync(dir)[0]}`;
  // 녹화는 페이지를 연 순간부터라, 장면 구간만 끝에서부터 잘라 쓴다
  execFileSync("ffmpeg", ["-v", "error", "-y", "-sseof", `-${len}`, "-i", v, "-vf", "fps=10,scale=880:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle", out]);
  rmSync(dir, { recursive: true });
  console.log(out, `${len.toFixed(1)}초`);
}

const nav = (p, n) => p.getByRole("navigation", { name: T("메뉴") }).getByRole("button", { name: T(n), exact: true }).click();
const typeIn = (loc, s) => loc.pressSequentially(s, { delay: 55 });

const CLIPS = {
  // 첫 화면 둘러보기 → 질문하기
  tour: async (p) => {
    await p.waitForTimeout(1800);
    await p.locator(`[aria-label='${T("시험 일정 레일")}'] [tabindex]`).first().hover(); await p.waitForTimeout(1600);
    await p.mouse.move(5, 5);
    for (const n of ["전체 일정", "과목", "공부 기록"]) { await nav(p, n); await p.waitForTimeout(2300); }
    await nav(p, "오늘"); await p.waitForTimeout(1200);
    await p.keyboard.press("Meta+j"); await p.waitForTimeout(700);
    await typeIn(p.getByRole("textbox").last(), L("고윳값이랑 고유벡터 차이 시험 기준으로", "Eigenvalues vs eigenvectors for the exam")); await p.keyboard.press("Enter");
    await p.waitForTimeout(5200);
  },
  // 정리본에서 드래그 → AI에게 물어보기 → 질문 창에 답
  "ask-drag": async (p) => {
    await p.getByRole("button", { name: T("자료 보기"), exact: true }).click(); await p.waitForTimeout(900);
    await p.getByLabel(T("자료 패널")).getByRole("button", { name: L("선대 Ch5 정리본", "LinAlg Ch5 notes"), exact: true }).click();
    await p.waitForTimeout(2200);
    // headless Chrome은 정리본(iframe) 위에서 마우스로 끌면 창이 닫혀서, 선택을 글자 단위로 늘려 끄는 모습을 대신한다
    const fr = p.frames().find((f) => f !== p.mainFrame());
    for (let k = 1; k <= 25; k++) {
      await fr.evaluate((k) => { const t = document.querySelector("#target .def").firstChild, r = document.createRange(); r.setStart(t, 0); r.setEnd(t, Math.round(t.length * k / 25)); getSelection().removeAllRanges(); getSelection().addRange(r); }, k);
      await p.waitForTimeout(40);
    }
    await fr.evaluate(() => document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true })));
    await p.waitForTimeout(900);
    await p.getByRole("button", { name: T("{ai}에게 물어보기", { ai: AI }) }).click(); await p.waitForTimeout(900);
    // 질문 창 입력칸 위에 인용으로 붙고, 내 질문을 덧붙여 보낸다
    await typeIn(p.getByRole("textbox", { name: T("질문") }), L("시험에선 어떻게 나와?", "How does this show up on exams?"));
    await p.keyboard.press("Enter");
    await p.waitForTimeout(5000);
  },
  // 범위를 골라 퀴즈 → 답을 고르면 바로 채점과 해설
  quiz: async (p) => {
    await p.keyboard.press("Meta+j"); await p.waitForTimeout(900);
    await p.getByRole("button", { name: T("퀴즈"), exact: true }).first().click(); await p.waitForTimeout(1300);
    await p.getByRole("button", { name: T("시작"), exact: true }).click(); await p.waitForTimeout(2600);
    await p.getByRole("button", { name: QUIZ.quiz[0].choices[0] }).first().click(); await p.waitForTimeout(1800);
    await p.getByRole("button", { name: QUIZ.quiz[1].choices[0] }).first().click(); await p.waitForTimeout(2600);
  },
  // 말로 계획 조정: 진도·시험일을 말하면 변경 제안 → 적용
  "plan-chat": async (p) => {
    await p.getByRole("button", { name: T("{ai}로 계획 조정", { ai: AI }) }).first().click(); await p.waitForTimeout(900);
    await typeIn(p.getByRole("textbox", { name: T("계획 조정 메시지") }), L("선대 Ch5 1시간 더 해서 거의 끝났고, 시험이 이틀 밀렸어", "Did 1 more hour of LinAlg Ch5, almost done. The exam moved 2 days later"));
    await p.keyboard.press("Enter"); await p.waitForTimeout(3600);
    await p.getByRole("button", { name: T("선택한 {n}개 적용", { n: 2 }) }).click(); await p.waitForTimeout(1800);
    await p.getByRole("button", { name: T("{ai}로 계획 조정", { ai: AI }) }).first().click(); await p.waitForTimeout(2200);
  },
  // 다시 짜기: 지시사항을 적으면 AI가 다시 짜고 달력이 바뀐다
  replan: async (p) => {
    await nav(p, "전체 일정"); await p.waitForTimeout(1500);
    await p.getByRole("button", { name: T("일정 조정") }).first().click(); await p.waitForTimeout(700);
    await p.getByRole("dialog").getByRole("button", { name: new RegExp(T("전체 일정 새로 짜기")) }).click(); await p.waitForTimeout(900);
    await typeIn(p.locator("textarea").last(), L("주말에는 경제 몰아서, 선대 기출은 내일 해 줘", "Econ on the weekend, LinAlg past exams tomorrow"));
    await p.waitForTimeout(400);
    await p.getByRole("button", { name: T("{ai}에게 다시 짜기 맡기기", { ai: AI }) }).click();
    await p.waitForTimeout(5200);
  },
  // 이어서 공부하기: 마지막에 본 자료가 열리고 타이머가 켜진다
  continue: async (p) => {
    await p.waitForTimeout(1200);
    await p.getByRole("button", { name: new RegExp(T("이어서 공부하기")) }).first().click();
    await p.waitForTimeout(3500);
  },
};

for (const [name, fn] of Object.entries(CLIPS)) if (!only.length || only.includes(name)) await record(name, fn);
