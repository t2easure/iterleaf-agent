// W2: 자동 확인을 켠 실제 웹 전체 흐름을 녹화한다(영상·설명서용 원본). 실제 LLM을 부르므로 한도를 확인한 뒤 한 번만 실행한다.
// 준비: 시연 데이터 초기화 후 `ITERLEAF_ALLOW_GROQ=1 npm run demo -- --prod`, playwright-core가 설치된 폴더에서 실행
//   node w2_record.mjs <출력 폴더> [모델] [지킬 항목 제목]   (모델 기본값 groq:openai/gpt-oss-120b, 리허설은 mock)
// - 지킬 항목 제목을 주면 승인 전에 수정 요청(그 항목은 줄이지 않기, '이 과목에서 계속' 기억)을 보내고 수정안을 승인한다.
//   첫 제안이 그 항목을 줄이지 않았으면 수정 요청은 건너뛴다(판단 결과에 맞춰 대본을 바꾸지 않는다).
// - 녹화 환경에서만 경제학원론 공지 사건을 '이미 보낸 사건'으로 적어 두어, 선형대수 사건 뒤에 이어서 실행되지 않게 한다(토큰 절약).
//   앱의 사건 감지·판단 로직은 그대로이며, 브라우저 저장소의 보낸 사건 목록만 미리 채운다.
// - 어떤 단계가 실패해도 그때까지의 장면·녹화 파일·기록(w2-log.json)은 남긴다. 실패해도 LLM 실행을 자동으로 다시 하지 않는다.
// - 장면 파일 이름은 장면마다 고정이다(건너뛴 장면은 파일이 없을 뿐 번호가 밀리지 않는다).
import fs from "node:fs";
import { chromium } from "playwright-core";

const out = process.argv[2] ?? ".";
const model = process.argv[3] ?? "groq:openai/gpt-oss-120b";
const keep = process.argv[4];
fs.mkdirSync(out, { recursive: true });
const T0 = Date.now(), log = [], errors = [];
const note = (k, v = "") => { log.push({ s: Math.round((Date.now() - T0) / 1000), k, v }); console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${k} ${v}`); };
const ENDED = /끝까지 처리하지 못했어요|제안을 만들지 못했어요|확인했지만 알리지 않았어요|바꿀 것이 없었어요|제안을 수정하지 못했어요|모델 사용 한도|확인 중 문제가 발생했어요|변경할 내용이 없었어요|별도 제안은 하지 않았어요|수정안을 만들지 못했어요|AI 모델의 사용 한도/;
let browser, context, page, status = "started";

const shot = async (name) => { try { await page.screenshot({ path: `${out}/${name}.png` }); note("장면", name); } catch (e) { note("장면 실패", `${name}: ${e.message.split("\n")[0]}`); } };
const step = async (label, fn) => { try { await fn(); return true; } catch (e) { note("단계 실패", `${label}: ${e.message.split("\n")[0]}`); return false; } };
const btn = (name, exact = false) => page.getByRole("button", { name, exact }).first();
const visible = (re) => page.getByText(re).first().isVisible().catch(() => false);
const rail = async () => ((await page.locator("text=/준비도 \\d+%/").allInnerTexts().catch(() => []))[0] ?? "").replace(/\s+/g, " ");
// 여러 결과 중 먼저 나타나는 것을 기다린다: 실패 상태도 감지해 8분을 다 기다리지 않는다
const waitFor = async (targets, timeoutS) => {
  for (let i = 0; i < timeoutS * 2; i++) {
    for (const [name, re] of Object.entries(targets)) if (await visible(re)) return name;
    await page.waitForTimeout(500);
  }
  return "timeout";
};
const waitRail = async (re, timeoutS = 30) => { for (let i = 0; i < timeoutS * 2; i++) { if (re.test(await rail())) return true; await page.waitForTimeout(500); } return false; };
const settle = async () => {
  let calm = 0;
  for (let i = 0; i < 25 && calm < 4; i++) {
    const ok = (await btn("Agent", true).isVisible().catch(() => false)) && !(await page.locator("div[role=dialog]").count());
    calm = ok ? calm + 1 : 0;
    for (const x of ["한국어", "먼저 둘러보기"]) { const b = page.getByRole("button", { name: x }).first(); if (await b.isVisible().catch(() => false)) await b.click().catch(() => {}); }
    await page.waitForTimeout(1000);
  }
};

try {
  browser = await chromium.launch({ executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
  context = await browser.newContext({ viewport: { width: 1440, height: 900 }, recordVideo: { dir: out, size: { width: 1440, height: 900 } } });
  page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  const SKIP = ["material-demo-m-ec-notice"];
  await page.addInitScript(([m, skip]) => {
    localStorage.setItem("iterleaf-agent-dev", "1"); localStorage.setItem("iterleaf-agent-model", m);
    const sent = JSON.parse(localStorage.getItem("iterleaf-agent-sent") || "{}");
    for (const id of skip) sent[id] = sent[id] ?? { at: Date.now() };
    localStorage.setItem("iterleaf-agent-sent", JSON.stringify(sent));
  }, [model, SKIP]);
  note("녹화에서 제외한 사건", SKIP.join(", "));
  note("모델", model);
  await page.goto("http://127.0.0.1:3100/", { waitUntil: "networkidle" }); await settle();
  if (!(await step("데모 데이터 불러오기", async () => { await btn("Agent", true).click(); await page.waitForTimeout(800); await btn("데모 데이터 불러오기").click(); }))) throw new Error("시작 실패");
  await page.waitForLoadState("networkidle"); await settle();
  note("시작 레일", await rail()); await shot("01-부족-감지-전");

  // 사용자는 아무것도 누르지 않는다. Agent 실행이 시작된 시각부터 잰다
  const begun = await waitFor({ checking: /(Agent가|학습 상황을) 확인하고 있어요/, proposal: /Agent가 먼저 확인했어요|^Agent 제안$/, ended: ENDED }, 90);
  const tRun = Date.now(); note("자동 시작", begun);
  if (begun === "timeout") throw new Error("90초 안에 Agent가 시작하지 않음");
  if (begun === "checking") await shot("02-자동으로-확인-시작");
  const first = await waitFor({ proposal: /Agent가 먼저 확인했어요|^Agent 제안$/, ended: ENDED }, 480);
  note("실행 시작부터 첫 결과까지(초)", Math.round((Date.now() - tRun) / 1000));
  if (first !== "proposal") { status = `첫 결과: ${first}`; await shot("03-결과-제안-아님"); throw new Error(status); }
  await page.waitForTimeout(800); await shot("03-제안");
  for (const [b, name] of [[/^(바꾸는 이유|조정 이유|제안 이유)$/, "04-바꾸는-이유"], [/^근거 \d/, "05-근거"], [/^항목별 (이유|설명)$/, "06-항목별-이유"], ["공부 방법", "07-공부-방법"]])
    if (await step(name, () => page.getByRole("button", { name: b }).first().click())) { await page.waitForTimeout(1200); await shot(name); }

  if (keep) {
    if (await visible(new RegExp(`(생략|줄이기)\\s*${keep}`))) {
      const ok = await step("수정 요청 작성", async () => {
        await btn("수정 요청", true).click(); await page.waitForTimeout(800);
        await page.getByPlaceholder(/줄이지 말고/).fill(`${keep}은 실수가 많아서 줄이지 말고 다른 걸 줄여 줘`);
        await page.getByRole("button", { name: keep, exact: true }).first().click();
        await page.locator("form select").selectOption("subject");
      });
      if (ok) {
        await page.waitForTimeout(600); await shot("08-수정-요청-작성");
        const t1 = Date.now(); await step("보내기", () => btn("보내기", true).click());
        const rev = await waitFor({ revised: /요청(대로 지킨|에 따라 유지한) 항목/, ended: ENDED }, 480);
        note("수정 요청부터 수정안까지(초)", `${Math.round((Date.now() - t1) / 1000)} (${rev})`);
        if (rev !== "revised") { status = `수정 결과: ${rev}`; await shot("09-수정-결과-제안-아님"); throw new Error(status); }
        await page.waitForTimeout(800); await shot("09-수정안");
      }
    } else note("수정 요청 건너뜀", `첫 제안이 ${keep}을(를) 줄이지 않음`);
  }

  if (await step("변경 내용 확인", () => btn("변경 내용 확인").click())) { await page.waitForTimeout(2000); await shot("10-변경-비교"); await page.keyboard.press("Escape"); await page.waitForTimeout(600); }
  await step("승인", () => btn("승인", true).click());
  const applied = await waitRail(/이번 시험 (생략|대비 학습량)/, 30) || await visible(/(제안을 (적용|반영)했어요|학습 일정을 변경했어요)/);
  note("승인 후 레일", `${await rail()} (${applied ? "반영 확인" : "반영 미확인"})`); await shot("11-승인-후");
  if (!applied) { status = "승인 후 반영 미확인"; throw new Error(status); }
  await step("되돌리기", () => btn("되돌리기").click());
  const undone = await waitRail(/부족/, 30);
  note("되돌린 뒤 레일", `${await rail()} (${undone ? "되돌림 확인" : "되돌림 미확인"})`); await shot("12-되돌린-뒤");
  if (await step("활동 기록 열기", () => page.getByRole("button", { name: /^(활동|활동 기록|Agent)$/ }).first().click({ timeout: 5000 }))) { await page.waitForTimeout(1500); await shot("13-활동-기록"); await page.keyboard.press("Escape"); }
  status = undone ? "완료" : "되돌림 미확인";
} catch (e) {
  note("중단", e.message.split("\n")[0]);
  if (page) await shot("99-중단-시점");
} finally {
  note("상태", status);
  const counted = Object.entries(errors.reduce((m, e) => ({ ...m, [e]: (m[e] ?? 0) + 1 }), {})).map(([e, n]) => (n > 1 ? `${e} (x${n})` : e));
  fs.writeFileSync(`${out}/w2-log.json`, JSON.stringify({ model, keep: keep ?? null, status, console_errors: counted, log }, null, 1));
  await context?.close().catch(() => {}); await browser?.close().catch(() => {}); // 녹화 파일(.webm)은 context를 닫을 때 저장된다
  console.log("콘솔 오류:", errors.length ? `${errors.length}건 (w2-log.json)` : "없음");
}
