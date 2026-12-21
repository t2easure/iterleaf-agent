// 시연 영상용 사용 장면 녹화: W2에서 실제 LLM이 낸 응답을 기록에서 재생하고(새 LLM 호출 없음), 사람 속도로 화면을 조작한다.
// 준비: ITERLEAF_EXTRA_MODEL="replay:runs/submission/W2-001-…-applied.json" 로 `npm run demo -- --prod`(시연 데이터 초기화 후)
//   node demo_replay_record.mjs <출력 폴더> <모델 id(replay:…)>
// 결과: 녹화(.webm, 1600x900), marks.json(장면별 시각, 초). 화면에 마우스 커서와 클릭 표시를 그린다.
import fs from "node:fs";
import { chromium } from "playwright-core";

const out = process.argv[2], model = process.argv[3];
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 900 }, recordVideo: { dir: out, size: { width: 1600, height: 900 } } });
const page = await context.newPage();
const T0 = Date.now(), marks = [], errors = [];
const mark = (k) => { marks.push({ k, s: +((Date.now() - T0) / 1000).toFixed(2) }); console.log(marks.at(-1)); };
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript(([m]) => {
  localStorage.setItem("iterleaf-agent-dev", "1"); localStorage.setItem("iterleaf-agent-model", m);
  const sent = JSON.parse(localStorage.getItem("iterleaf-agent-sent") || "{}"); sent["material-demo-m-ec-notice"] ??= { at: Date.now() };
  localStorage.setItem("iterleaf-agent-sent", JSON.stringify(sent));
  addEventListener("DOMContentLoaded", () => { // 녹화에 보이는 커서와 클릭 표시
    const c = document.createElement("div");
    c.style.cssText = "position:fixed;z-index:2147483647;left:0;top:0;width:22px;height:22px;pointer-events:none;transform:translate(-3px,-2px)";
    c.innerHTML = '<svg width="22" height="22" viewBox="0 0 22 22"><path d="M2 2 L2 18 L7 13.5 L10.5 20 L13 19 L9.6 12.6 L16 12.6 Z" fill="#111" stroke="#fff" stroke-width="1.4"/></svg>';
    document.documentElement.appendChild(c);
    addEventListener("mousemove", (e) => { c.style.left = e.clientX + "px"; c.style.top = e.clientY + "px"; }, true);
    addEventListener("mousedown", (e) => { const r = document.createElement("div"); r.style.cssText = `position:fixed;z-index:2147483646;left:${e.clientX - 18}px;top:${e.clientY - 18}px;width:36px;height:36px;border-radius:50%;border:3px solid #6253dc;pointer-events:none;transition:all .5s;opacity:.9`; document.documentElement.appendChild(r); requestAnimationFrame(() => { r.style.transform = "scale(1.6)"; r.style.opacity = "0"; }); setTimeout(() => r.remove(), 600); }, true);
  });
}, [model]);
const wait = (ms) => page.waitForTimeout(ms);
const moveTo = async (loc) => { const b = await loc.boundingBox(); if (!b) throw new Error("not visible"); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 28 }); await wait(250); return b; };
const click = async (loc, pause = 400) => { await moveTo(loc); await page.mouse.down(); await wait(90); await page.mouse.up(); await wait(pause); };
const btn = (name, exact = false) => page.getByRole("button", { name, exact }).first();

try {
  await page.goto("http://127.0.0.1:3100/", { waitUntil: "networkidle" });
  for (let i = 0; i < 6; i++) { for (const x of ["한국어", "먼저 둘러보기"]) { const q = btn(x); if (await q.isVisible().catch(() => false)) await q.click().catch(() => {}); } await wait(700); }
  await page.mouse.move(800, 450);
  await btn("Agent", true).click(); await wait(600); await btn("데모 데이터 불러오기").click();
  await page.waitForLoadState("networkidle");
  for (const x of ["한국어", "먼저 둘러보기"]) { const q = btn(x); if (await q.isVisible().catch(() => false)) await q.click().catch(() => {}); }
  await page.getByText("Agent가 먼저 확인했어요").first().waitFor({ timeout: 60000 }); await wait(800);
  mark("제안");
  await moveTo(page.getByText("Agent가 먼저 확인했어요").first()); await wait(4500);
  mark("근거"); await click(page.getByRole("button", { name: /^근거 \d/ }).first(), 2200);
  const notice = page.getByRole("button", { name: /기말고사 안내/ }).first();
  if (await notice.isVisible().catch(() => false)) { await click(notice, 3800); mark("근거-원문"); await page.keyboard.press("Escape"); await wait(800); }
  mark("공부방법"); await click(btn("공부 방법"), 3000);
  await page.mouse.wheel(0, 320); await wait(3500); await page.mouse.wheel(0, -320); await wait(900);
  mark("수정요청"); await click(btn("수정 요청", true), 700);
  const input = page.getByPlaceholder(/줄이지 말고/); await click(input, 300);
  await page.keyboard.type("행렬식 계산 연습은 실수가 많아서 줄이지 말고 다른 걸 줄여 줘", { delay: 75 }); await wait(700);
  await click(page.getByRole("button", { name: "행렬식 계산 연습", exact: true }).first(), 700);
  const sel = page.locator("form select"); await moveTo(sel); await sel.selectOption("subject"); await wait(1200);
  mark("보내기"); await click(btn("보내기", true), 300);
  await page.getByText("요청대로 지킨 항목").first().waitFor({ timeout: 60000 }); await wait(700);
  mark("수정안"); await moveTo(page.getByText("요청대로 지킨 항목").first()); await wait(5000);
  mark("변경비교"); await click(btn("변경 내용 확인"), 4500); await page.keyboard.press("Escape"); await wait(800);
  mark("승인"); await click(btn("승인", true), 2500);
  mark("일정변화"); await page.mouse.move(800, 600, { steps: 15 }); await page.mouse.wheel(0, 420); await wait(4000); await page.mouse.wheel(0, -420); await wait(1200);
  mark("되돌리기"); await click(btn("되돌리기"), 2500);
  await page.mouse.wheel(0, 420); await wait(3000); await page.mouse.wheel(0, -420); await wait(1000);
  mark("활동"); await click(page.getByRole("button", { name: /^(활동|Agent)$/ }).first(), 4000); await page.keyboard.press("Escape"); await wait(800);
  mark("끝");
} catch (e) { mark("중단: " + e.message.split("\n")[0]); }
finally {
  fs.writeFileSync(`${out}/marks.json`, JSON.stringify({ model, marks, errors }, null, 1));
  await context.close(); await browser.close();
}
