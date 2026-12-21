// W2: 자동 확인을 켠 실제 웹 전체 흐름을 녹화한다(영상 제작용 원본). 실제 LLM을 부르므로 한도를 확인한 뒤에만 실행.
// 준비: npm run demo 를 ITERLEAF_ALLOW_GROQ=1 로 띄운 상태, playwright-core 설치된 폴더에서 실행
//   node w2_record.mjs <출력 폴더> [모델] [지킬 항목 제목]   (모델 기본값 groq:openai/gpt-oss-120b, 리허설은 mock)
//   지킬 항목 제목을 주면 승인 전에 수정 요청(그 항목은 줄이지 않기, '이 과목에서 계속' 기억)을 보내고 수정안을 승인한다.
//   첫 제안이 그 항목을 줄이지 않았으면 수정 요청은 건너뛴다(판단 결과에 맞춰 대본을 바꾸지 않는다).
import { chromium } from "playwright-core";
const out = process.argv[2] ?? ".";
const model = process.argv[3] ?? "groq:openai/gpt-oss-120b";
const keep = process.argv[4];
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } });
const page = await context.newPage();
const errors = []; page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
await page.addInitScript((m) => { localStorage.setItem("iterleaf-agent-dev", "1"); localStorage.setItem("iterleaf-agent-model", m); }, model);
const btn = (name, exact = false) => page.getByRole("button", { name, exact }).first();
const rail = async () => (await page.locator("text=/준비도 \\d+%/").allInnerTexts()).map((x) => x.replace(/\s+/g, " "))[0];
let n = 0; const shot = async (name) => { n++; await page.screenshot({ path: `${out}/${String(n).padStart(2, "0")}-${name}.png` }); };
const settle = async () => { let calm = 0; for (let i = 0; i < 25 && calm < 4; i++) { const ok = await btn("Agent", true).isVisible().catch(() => false) && !(await page.locator("div[role=dialog]").count()); calm = ok ? calm + 1 : 0; for (const x of ["한국어", "먼저 둘러보기"]) { const b = page.getByRole("button", { name: x }).first(); if (await b.isVisible().catch(() => false)) await b.click().catch(() => {}); } await page.waitForTimeout(1000); } };
await page.goto("http://127.0.0.1:3100/", { waitUntil: "networkidle" }); await settle();
await btn("Agent", true).click(); await page.waitForTimeout(800);
await btn("데모 데이터 불러오기").click(); // 자동 확인은 켜 둔다: 이후 사용자는 아무것도 누르지 않는다
await page.waitForLoadState("networkidle"); await settle();
console.log("시작:", await rail()); await shot("시작-부족-감지-전");
await page.getByText(/Agent가 확인하고 있어요|Agent가 먼저 확인했어요/).first().waitFor({ timeout: 60000 }); await shot("자동으로-확인-시작"); // 대본 모델은 즉시 끝나 확인 중 화면이 지나갈 수 있다
const t0 = Date.now();
await page.getByText("Agent가 먼저 확인했어요").first().waitFor({ timeout: 480000 });
console.log("자동 감지부터 제안까지(초):", Math.round((Date.now() - t0) / 1000)); await page.waitForTimeout(1000); await shot("제안");
for (const [b, name] of [["바꾸는 이유", "바꾸는-이유"], [/^근거 \d/, "근거"], ["항목별 이유", "항목별-이유"], ["공부 방법", "공부-방법"]]) {
  await page.getByRole("button", { name: b }).first().click().catch(() => {}); await page.waitForTimeout(1500); await shot(name);
}
if (keep && await page.getByText(new RegExp(`(생략|줄이기)\\s*${keep}`)).first().isVisible().catch(() => false)) {
  await btn("수정 요청", true).click(); await page.waitForTimeout(800);
  await page.getByPlaceholder(/줄이지 말고/).fill(`${keep}은 실수가 많아서 줄이지 말고 다른 걸 줄여 줘`);
  await page.getByRole("button", { name: keep, exact: true }).first().click();
  await page.locator("form select").selectOption("subject"); await page.waitForTimeout(800); await shot("수정-요청-작성");
  const t1 = Date.now(); await btn("보내기", true).click();
  await page.getByText("요청대로 지킨 항목").first().waitFor({ timeout: 480000 });
  console.log("수정 요청부터 수정안까지(초):", Math.round((Date.now() - t1) / 1000)); await page.waitForTimeout(1000); await shot("수정안");
} else if (keep) console.log("첫 제안이", keep, "을(를) 줄이지 않아 수정 요청을 건너뜀");
await btn("변경 내용 확인").click().catch(() => {}); await page.waitForTimeout(2500); await shot("변경-비교"); await page.keyboard.press("Escape"); await page.waitForTimeout(800);
await btn("승인", true).click(); await page.waitForTimeout(4000); console.log("승인 후:", await rail()); await shot("승인-후");
await btn("되돌리기").click(); await page.waitForTimeout(3000); console.log("되돌린 뒤:", await rail()); await shot("되돌린-뒤");
await btn(/^(활동|Agent)$/).click().catch(() => {}); await page.waitForTimeout(1500); await shot("활동-기록");
console.log("콘솔 오류:", JSON.stringify(errors));
await context.close(); await browser.close(); // 녹화 파일(.webm)은 out 폴더에 저장된다
