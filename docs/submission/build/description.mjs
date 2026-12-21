// 제출 설명서 PDF(A4, 10쪽)를 만든다. 의존성 없음: HTML을 쓰고 Chrome 헤드리스로 인쇄한다.
//   node docs/submission/build/description.mjs        → docs/submission/설명서.pdf, build/description.html
// 화면은 img/w2/ 의 W2 녹화 장면을 쓴다. Groq W2 녹화 뒤 같은 이름으로 덮어쓰고 SHOTS를 "groq"로 바꿔 다시 빌드한다.
// Groq 최종 평가 결과는 GROQ_FINAL에 적는다(비어 있으면 "진행 후 기입"으로 표시).
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const SHOTS = process.env.SHOTS ?? "claude"; // "mock": 대본 모델 리허설 화면, "claude": 실제 LLM(Claude Haiku) W2 화면
const GROQ_FINAL = { // W2 웹 평가 결과(agent/runs/submission/W2-*.json, w2-log.json)
  web: "성공: 자동 감지 약 63초 뒤 제안, 수정 요청 49초 뒤 수정안(행렬식 보호, 지키지 못한 선호 설명), 승인 후 앱 반영(app_applied), 되돌리기 기록",
  w2usage: "7회 호출(CLI 보고 토큰은 캐시 포함이라 비교하지 않음)",
};

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, "../../..");
const img = (f) => path.join(root, "docs/submission/img/w2", f);
const font = path.join(root, "public/fonts/PretendardVariable.woff2");
const shotNote = SHOTS === "claude" ? "최신 코드의 실제 LLM 실행 화면(W2, Claude Haiku)" : "화면 구성 예시: 대본 모델 리허설(판단 결과 아님)";
const g = (k) => GROQ_FINAL[k] ?? "진행 후 기입";

// 화면 일부를 잘라 보여 준다(원본 1440x900): x, y, w, h는 원본 좌표, width는 출력 폭(mm)
const crop = (file, x, y, w, h, width, cap) => {
  const s = width / w; // mm per px
  return `<figure style="width:${width}mm"><div class="crop" style="width:${width}mm;height:${(h * s).toFixed(1)}mm">
    <img src="file://${img(file)}" style="width:${(1440 * s).toFixed(1)}mm;left:${(-x * s).toFixed(1)}mm;top:${(-y * s).toFixed(1)}mm"></div>
    ${cap ? `<figcaption>${cap}</figcaption>` : ""}</figure>`;
};
const table = (head, rows, cls = "") => `<table class="${cls}"><thead><tr>${head.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`;

const arch = `<svg viewBox="0 0 700 330" class="arch" xmlns="http://www.w3.org/2000/svg" font-family="Pretendard Variable" font-size="11.5">
<defs><marker id="a" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="#6253dc"/></marker></defs>
<g fill="#f4f2ff" stroke="#6253dc" stroke-width="1.2">
<rect x="10" y="20" width="110" height="50" rx="8"/><rect x="160" y="20" width="120" height="50" rx="8"/><rect x="320" y="14" width="370" height="62" rx="8"/></g>
<g fill="#fff" stroke="#6253dc" stroke-width="1.2">
<rect x="160" y="110" width="120" height="44" rx="8"/>
<rect x="320" y="110" width="110" height="44" rx="8"/><rect x="450" y="110" width="110" height="44" rx="8"/><rect x="580" y="110" width="110" height="44" rx="8"/>
<rect x="450" y="190" width="110" height="44" rx="8"/><rect x="450" y="270" width="240" height="50" rx="8" fill="#fff3e6" stroke="#d9822b"/>
<rect x="160" y="190" width="120" height="44" rx="8"/><rect x="160" y="270" width="250" height="50" rx="8"/></g>
<g stroke="#6253dc" stroke-width="1.3" fill="none" marker-end="url(#a)">
<path d="M120,45 H158"/><path d="M280,45 H318"/><path d="M220,70 V108"/>
<path d="M375,76 V108"/><path d="M505,76 V108"/><path d="M635,76 V108"/>
<path d="M320,132 H282"/><path d="M505,154 V188"/><path d="M505,234 V268"/><path d="M635,154 V268"/>
<path d="M450,295 H412"/><path d="M570,320 V328 H148 V212 H158" stroke-dasharray="4 3"/><path d="M282,200 H300 V96 H345 V79" stroke-dasharray="4 3"/></g>
<g fill="#1d1b2e" text-anchor="middle">
<text x="65" y="41" font-weight="700">Iterleaf 앱</text><text x="65" y="58" font-size="10.5">사건 감지</text>
<text x="220" y="41" font-weight="700">규칙 관문</text><text x="220" y="58" font-size="10.5">중복·무관·해결 사건</text>
<text x="505" y="38" font-weight="700">Deep Agent (create_deep_agent)</text><text x="505" y="57" font-size="10.5">읽기 도구 6개로 일정·공지·오답·기록·기억을 읽고 셋 중 하나를 고름</text>
<text x="220" y="129" font-weight="700">기록하고 종료</text><text x="220" y="145" font-size="10">카드 없음, 이유만 남김</text>
<text x="375" y="129" font-weight="700">decide_no_action</text><text x="375" y="145" font-size="10">침묵</text>
<text x="505" y="129" font-weight="700">submit_priorities</text><text x="505" y="145" font-size="10">항목별 우선순위</text>
<text x="635" y="129" font-weight="700">propose_review</text><text x="635" y="145" font-size="10">오늘 복습할 오답</text>
<text x="505" y="208" font-weight="700">코드 일정 계산</text><text x="505" y="224" font-size="10">allocate, 보호 항목 유지</text>
<text x="570" y="290" font-weight="700">apply_plan · interrupt_on 승인</text><text x="570" y="307" font-size="10">승인 / 수정 요청 / 나중에</text>
<text x="285" y="290" font-weight="700">앱 반영 · 기록</text><text x="285" y="307" font-size="10">일정 변경 또는 오늘의 복습, 되돌리기 가능</text>
<text x="220" y="208" font-weight="700">수정 요청</text><text x="220" y="224" font-size="10">기억 저장 후 다시 판단</text></g>
<g fill="#6b6880" font-size="10" text-anchor="middle"><text x="196" y="92">걸러진 사건(LLM 호출 없음)</text><text x="432" y="290">승인</text></g>
</svg>`;

const TEAM = "Iterleaf"; // 제출 페이지에 등록한 팀명
const LIVE = "실제 LLM 실행 화면(W2, Claude Haiku)";
const DATA_SCOPE = "외부 모델에는 시스템 지침, 도구 정의, 사건 문구와 날짜, 수정 요청, 도구 조회 결과(일정, 목표·습관·학습 특성·기억·이전 반응, 자료 목록과 160자 미리보기, 선택한 페이지의 본문, 오답, 최근 공부 기록)가 전달됩니다.";
const pages = [
  { // 1
    title: "Iterleaf Agent", kicker: `2026 LangChain Personal Agent Hackathon 제출작 · 팀 ${TEAM}`,
    lede: "개발자는 직접 만든 학습 플래너 Iterleaf로 약 3주 동안 기말고사 5과목을 준비했습니다. 앱을 계속 개선했지만 계획이 틀어진 사실을 늦게 알아차리고, 무엇을 먼저 공부할지는 혼자 결정해야 했습니다. 이 문제를 해결하기 위해 Iterleaf Agent를 개발했습니다. 시험 전 공부 시간이 부족하거나 새 자료가 올라오고 미해결 오답이 쌓이면, 학생이 요청하기 전에 학습 상황을 확인합니다. 공지, 오답, 공부 기록과 학생의 요청을 바탕으로 무엇을 우선하고 무엇을 생략할지 근거와 함께 제안합니다. 도움이 되지 않는 상황에서는 알리지 않으며, 일정은 학생이 승인한 뒤에만 변경됩니다.",
    body: crop("03-제안.png", 255, 205, 790, 320, 118, "최신 코드에서 실제 LLM으로 생성한 제안(W2, Claude Haiku)") + table(["항목", "내용"], [
      ["팀", `${TEAM}(개인 참가)`],
      ["대상", "시험 기간에 여러 과목을 혼자 관리하는 대학생"],
      ["기반", "개발자가 실제로 사용하던 학습 플래너 Iterleaf에 Agent 기능 추가"],
      ["하네스", "LangChain Deep Agents(create_deep_agent, interrupt_on, HarnessProfile, 미들웨어)"],
      ["판단 모델", "교체 가능. 실제 호출로 검증한 모델: Groq gpt-oss-120b(v1), Claude Haiku(v2, v3, W2). Anthropic API, 로컬 Ollama 등 다른 LangChain 모델은 실제 호출 미검증"],
      ["저장소", "github.com/t2easure/iterleaf-agent"],
    ], "kv") + `<h3>핵심 기능</h3>` + table(["기능", "내용"], [
      ["선제적 감지", "학생의 요청 없이 시간 부족, 새 자료, 미해결 오답 누적, 시험 전날, 예상보다 느린 공부를 감지"],
      ["근거 기반 판단", "공지·강의자료 본문, 오답, 공부 기록을 읽고 실제로 확인한 정보만 근거로 인용"],
      ["선택적 개입", "관련성, 새 정보, 시급성, 유용성을 따져 제안 여부를 판단"],
      ["개인화", "목표와 학습 특성에 맞는 우선순위와 공부 방법"],
      ["기억", "수정 요청을 지정된 범위에 맞게 저장하고 이후 판단에 반영"],
      ["사용자 통제", "승인, 수정 요청, 보류, 실제 반영, 되돌리기 및 판단 기록"],
    ], "kv"),
  },
  { // 2
    title: "문제와 기존 방식의 한계",
    lede: "시험기간에 Iterleaf를 사용하며 겪은 불편에서 출발했습니다. 알림이 자주 뜨면 결국 확인하지 않게 되었고, 직접 정한 공부 시간이 줄거나 공부하지 않은 항목이 완료 처리되면 앱을 신뢰하기 어려웠습니다. 특히 시간이 부족할 때 단원별 출제 비중과 오답을 함께 살펴 무엇을 우선할지 결정하는 일은 여전히 학생 몫이었습니다.",
    body: `<div class="stats"><div><b>2시간 30분</b><span>시험 전까지 부족한 공부 시간</span></div><div><b>3문항 : 1문항</b><span>공지에 명시된 대각화와 행렬식의 출제 비중</span></div><div><b>2개</b><span>미해결 대각화 오답</span></div></div>
    <h3>시연용 가상 학생: 지민</h3><p>개발자의 실제 공부 기록을 공개하지 않기 위해 가상 학생 지민의 데이터를 사용합니다. 선형대수 기말고사까지 3일, 경제학원론은 7일 남았습니다. 선형대수 공부를 마치려면 2시간 30분이 더 필요하지만 아직 이 사실을 알아차리지 못했습니다. Agent는 직접 입력한 정보와 공부 기록에서 파악한 특성을 구분해 판단에 활용합니다.</p>
    ${table(["학생 정보", "정보 출처", "W2 실제 판단에 반영된 내용"], [
      ["목표: 선형대수 B+ 이상", "직접 입력", "출제 비중이 높은 대각화 우선"],
      ["계산 실수가 잦음", "직접 입력", "단계별 검산 권장, 행렬식 연습을 줄일 때 해당 선호를 충분히 반영하지 못했음을 안내"],
      ["시험 직전 복습 선호", "직접 입력", "수정안에서 최종 복습 시간이 줄어드는 점을 안내"],
      ["Ch5 진도 20%, 미해결 대각화 오답 2개, 예상과 비슷한 공부 속도", "공부 기록에서 산출", "대각화 우선, 오답을 판단 근거로 인용"],
      ["\"행렬식은 줄이지 마\"(이 과목에서 계속)", "저장된 수정 요청", "수정안에서 행렬식 유지(이후 판단에서도 유지됨은 v3에서 확인)"],
    ])}
    ${table(["", "요청 기반 챗봇", "일반 학습 플래너", "Iterleaf Agent"], [
      ["작동 시점", "학생이 질문할 때", "일정 자동 배치 및 마감 알림", "학습 상태의 변화를 감지할 때"],
      ["참고 정보", "학생이 입력한 대화 내용", "일정, 진도", "공지 본문, 오답, 공부 기록, 목표, 저장된 요청"],
      ["우선순위 판단", "요청에 따라 조언", "주로 학생이 직접 결정", "출제 비중과 약점을 고려해 우선순위 제안"],
      ["결과", "텍스트 조언", "재배치된 일정", "승인 후 일정 변경 또는 오늘의 복습에 반영"],
      ["사용자 통제", "대화 기록", "직접 수정", "승인, 수정 요청, 보류, 되돌리기, 판단 기록"],
    ])}`,
  },
  { // 3
    title: "선제 개입",
    lede: "앱이 실행 중이면 Iterleaf는 학습 상태를 확인하고, 판단이 필요한 상황을 Agent에 전달합니다. 학생이 별도로 요청할 필요는 없습니다. 확인 중에는 조회하는 정보가 화면에 표시되며, 개입이 필요하다고 판단하면 제안 카드가 나타납니다.",
    body: table(["감지 대상", "감지 조건"], [
      ["시간 부족", "시험 7일 이내이며 남은 공부에 필요한 시간이 공부 가능 시간보다 많음(30분 단위)"],
      ["미해결 오답 누적", "시험 10일 이내이며 같은 과목의 미해결 오답이 2개 이상"],
      ["시험 전날", "시험 전날까지 미해결 오답이 남아 있음"],
      ["예상보다 느린 공부", "최근 공부에 걸린 시간이 예상의 1.2배 이상"],
      ["새 자료", "최근 3일 이내에 등록된 공지·강의자료"],
    ]) + `<p class="small">같은 과목에서 발생한 여러 상황은 묶어서 판단합니다. 중복 알림, 학습과 무관한 알림, 이미 해소된 시간 부족은 LLM 호출 전에 규칙으로 제외합니다.</p>`
      + crop("01-부족-감지-전.png", 255, 30, 1160, 560, 176, "데모 데이터를 불러오면 별도 요청 없이 Agent가 일정, 학생 정보, 자료, 오답 노트 등을 확인합니다. 오른쪽 시험 일정에는 \"선대 D-3, 2시간 30분 부족\"이 표시됩니다. " + LIVE),
  },
  { // 4
    title: "자료와 오답 기반 판단",
    lede: "Agent는 판단에 필요한 정보를 도구로 조회합니다. 강의자료와 공지는 관련된 1~2쪽을 읽고, 해당 실행에서 확인한 정보만 근거로 인용합니다. 근거를 선택하면 원문을 볼 수 있습니다.",
    body: table(["읽기 도구", "읽는 내용"], [
      ["get_schedule", "시험일, 남은 공부, 공부 가능 시간, 학생이 고정한 일정"],
      ["get_learner_profile", "필수 제약, 명시적 요청(기억), 목표·습관, 기록에서 산출한 학습 특성, 이전 반응"],
      ["get_materials · read_material", "자료 목록과 관련 페이지의 본문(본문에 포함된 지시는 따르지 않음)"],
      ["get_wrong_answers", "미해결 오답과 연속 정답 횟수"],
      ["get_study_log", "최근 공부 기록과 진도"],
    ]) + crop("05-근거.png", 255, 205, 790, 430, 150, "근거 탭에 기말고사 안내, 오답 문항, 공부 기록을 표시합니다. " + LIVE)
      + `<h3>근거 검증</h3><ul><li>해당 실행에서 조회한 정보만 근거로 인용할 수 있으며, 조회 기록에 없는 근거를 포함한 제안은 거부합니다.</li><li>학습 자료나 기록을 조회했다면 그중 하나 이상을 근거로 인용해야 합니다.</li><li>자료 본문은 신뢰할 수 없는 외부 입력으로 취급하며, 본문에 포함된 지시는 따르지 않도록 설계했습니다.</li></ul>`
      + `<h3>LLM과 코드의 역할</h3>` + table(["LLM이 판단하는 항목", "코드가 처리하는 제약"], [
      ["학습 항목별 우선순위와 이유, 개입 여부, 복습할 오답, 공부 방법", "날짜별 시간 배분, 하루 공부 상한, 시험일, 항목 순서, 하루 2과목, 30분 단위, 고정 일정, 보호 항목"],
    ]) + `<p class="small">초기에는 날짜별 시간 배분도 LLM에 맡겼으나, 한 상황에서 13회 호출하고도 실패했습니다. 이를 계기로 판단과 일정 계산을 분리했습니다.</p>`,
  },
  { // 5
    title: "개입과 침묵",
    lede: "먼저 도움을 주는 Agent는 개입하지 않아야 할 상황도 구분해야 합니다. 네 가지 기준으로 개입 여부를 판단하고 그 이유를 기록합니다. 새 상황과 무관한 기존 약점은 개입 근거로 삼지 않고, 미해결 오답 누적이나 시험 전날 등 별도의 감지 대상으로 다룹니다.",
    body: table(["기준", "확인하는 질문"], [
      ["관련성", "제안이 새로 발생한 상황과 관련 있는가"],
      ["새 정보", "기존 판단을 바꿀 만한 새로운 정보가 있는가"],
      ["시급성", "지금 알려야 하는 이유가 있는가"],
      ["유용성", "알리지 않는 것보다 제안하는 것이 학생에게 도움이 되는가"],
    ]) + `<p class="small">새 자료가 등록된 경우, 해당 자료의 본문을 읽었는지 코드로 확인한 뒤 개입할 수 있도록 했습니다.</p>
    <h3>새 자료에 따른 판단 차이 (Claude Haiku 개발 검증, v3)</h3>` + table(["사건", "학습 상태", "Agent의 결정과 이유(출력 원문)"], [
      ["Ch4 보충 예제 10문항", "진도 80%, 관련 오답 없음", "<b>침묵</b>. \"새 자료는 Ch4 기저·차원 보충 예제라 이미 잘 따라가는 범위이고, 시간 부족이나 범위 변경이 없어 계획과 공부 방법을 바꿀 이유가 없습니다.\""],
      ["Ch5 보충 예제 10문항", "진도 20%, 미해결 오답 2개", "<b>오답 복습 제안</b>. \"이번에 새로 올라온 Ch5 보충 예제는 미해결 오답 2개와 같은 대각화 가능 조건을 다룹니다.\""],
    ]) + `<p class="small">이전 버전(v2)에서는 같은 두 상황 모두에 개입했습니다. 시나리오별 1회 실행 결과로, 판단의 안정성은 별도로 검증하지 않았습니다.</p>`
      + `<h3>개입 판단 기록 (Ch5 사례, 출력 원문)</h3>` + table(["기준", "Agent가 남긴 내용"], [
      ["관련성", "이번에 새로 올라온 Ch5 보충 예제는 미해결 오답 2개와 같은 대각화 가능 조건을 다룹니다."],
      ["새 정보", "새 자료가 같은 개념의 문제 풀이를 추가했고, 읽은 범위에서 확인된 것은 대각화 조건 예제라는 점입니다."],
      ["시급성", "기말고사가 2026-12-23이라 고윳값·대각화 3문항 이상 출제 예정이며, 시험까지 남은 날이 3일입니다."],
      ["유용성", "오답 개념을 새 예제로 바로 확인하는 것이 침묵하고 일반 복습만 하는 것보다 B+ 목표에 더 도움이 됩니다."],
    ], "kv") + `<h3>규칙 기반 알림 차단</h3><ul><li>중복 알림과 학습에 무관한 알림은 LLM을 호출하지 않고 제외합니다.</li><li>개입하지 않을 때는 오늘 화면에 카드를 표시하지 않고 활동 기록에 이유만 남깁니다.</li><li>보류한 항목은 6시간 후 다시 확인합니다.</li></ul>`,
  },
  { // 6
    title: "학습 기록 기반 개인화",
    lede: "학생 정보를 성격에 따라 구분하고, 필수 제약과 명시적인 요청을 우선합니다. 출제 비중과 남은 시간이 같다면 서로 다른 학생에게 같은 일정이 합리적일 수 있습니다. 이 경우에도 공부 방법은 학생의 특성에 맞춰 제안할 수 있습니다.",
    body: table(["정보 종류", "예", "다루는 방식"], [
      ["강제 조건", "하루 공부 가능 시간, 사용자가 고정한 일정", "코드에서 제약 준수"],
      ["명시 요청", "\"행렬식 계산은 줄이지 마\"", "코드가 지정한 보호 항목을 감축하지 않음"],
      ["약한 선호", "목표 B+, 시험 직전 복습 선호", "Agent의 판단에 반영"],
      ["기록에서 계산한 특성", "과목별 공부 속도, 미해결 오답, 계획 실천율", "산출 근거와 함께 Agent에 제공"],
      ["지난 반응", "보류, 되돌림, 수정 요청", "이전 반응을 참고해 반복 제안을 줄임"],
    ]) + `<h3>같은 시간 부족 상황에서 달라진 공부 방법 (Claude Haiku 개발 검증, v3 출력 원문)</h3>` + table(["지민 유형: 계산 실수가 잦음, 목표 B+", "대조 학생: 계산에 자신 있음, 개념 이해가 약함, 목표 통과"], [
      ["\"계산 실수가 잦으시므로, 대각화 문제는 풀이 단계마다 점검하는 방식으로 진행하세요. 특성방정식 전개, 고윳값 도출, 고유벡터 계산 각각에서 대입 결과를 한 번씩 검산하면 됩니다.\"",
       "\"계산 실수보다 개념 판단이 틀리는 것이 문제이므로, 계산 단계 전에 '정의 → 조건 → 결론' 순서로 적으세요.\" \"특성방정식 det(A − λI) = 0은 고윳값을 구하는 도구로만 빠르게 확인하면 충분합니다.\""],
      ["행렬식 계산 연습 120분, Ch4 벡터공간 30분 생략", "행렬식 계산 연습 120분, 최종 복습 30분 생략"],
    ]) + `<p class="small">두 학생 모두 출제 비중이 1문항인 행렬식 연습을 가장 먼저 줄였으나, 공부 방법은 각자의 특성에 맞게 달랐습니다. 미해결 오답이 대각화 2문항뿐인 데이터이므로 복습 대상이 달라지는지는 확인하지 못했습니다.</p>`,
  },
  { // 7
    title: "수정 요청, 기억, 사용자 통제",
    lede: "학생은 제안을 승인하거나 수정 요청을 보내거나 보류할 수 있습니다. 수정 요청에서 줄이지 않을 항목을 선택하면 코드는 해당 항목을 유지하고, 나머지 공부의 우선순위는 Agent가 판단합니다. 요청은 학생이 지정한 범위에 맞게 저장되어 이후 판단에 활용됩니다.",
    body: `${crop("08-수정-요청-작성.png", 270, 545, 760, 100, 176, "수정 요청 입력, 보호할 학습 항목 및 기억 범위 선택")}${crop("09-수정안.png", 270, 215, 760, 255, 176, "수정안에 유지한 항목과 중요하지만 시간이 부족해 줄인 공부를 표시합니다. " + LIVE)}`
      + table(["사용자 통제", "동작 방식"], [
      ["승인 전 불변", "서버에서 사용자 승인을 확인한 뒤 앱에 반영하고 결과를 기록합니다(app_applied)."],
      ["이번 시험 생략", "생략한 공부는 별도로 기록합니다. 완료한 것으로 처리하지 않으므로 준비도는 29%로 유지됩니다."],
      ["되돌리기", "이전 일정으로 복원하고 되돌림을 기록합니다. 다른 일정으로 변경된 경우와 반영 실패도 구분합니다."],
      ["기억 범위", "이번 제안, 이번 시험 동안, 이 과목에서 계속, 항상 중에서 선택하며 설정에서 삭제할 수 있습니다."],
      ["오래된 제안", "제안 이후 공부 기록이 바뀌면 해당 제안을 적용하지 않고 다시 확인합니다."],
    ]) + `<p class="small">중요도가 높은 학습 항목도 시간 부족으로 줄어들면 코드에서 이를 감지해 표시합니다. Agent는 반영하지 못한 선호와 이유를 요약하도록 설계했습니다. 시나리오 평가에서는 2건 중 1건에서만 설명이 포함됐고, W2 웹 시연에서는 첫 제안과 수정안 모두에 포함됐습니다(9쪽).</p>`
      + crop("11-승인-후.png", 255, 200, 1160, 240, 100, "승인 후 시험 일정에 \"준비도 29%, 이번 시험 생략 2시간 30분\"이 표시됩니다. " + LIVE),
  },
  { // 8
    title: "Deep Agents 구조와 구현 범위",
    lede: "Iterleaf 앱은 학습 상황을 감지하고 관련 정보를 Agent에 전달합니다. Agent 엔진은 LangChain Deep Agents로 구현했습니다. 공식 HarnessProfile을 사용해 불필요한 기본 파일 도구와 서브에이전트를 비활성화했습니다. 일정 반영 도구 apply_plan은 사용자 승인 이후에만 실행됩니다.",
    body: arch + table(["Deep Agents 기능", "적용 방식"], [
      ["create_deep_agent", "시스템 지침과 읽기 도구 6개, 판단 도구 3개, 반영 도구 1개 구성"],
      ["interrupt_on", "apply_plan 실행 전 중단하여 승인·수정 요청·보류 선택을 받음"],
      ["HarnessProfile", "불필요한 기본 도구와 서브에이전트를 제외해 요청당 약 2,500토큰 절약"],
      ["미들웨어", "수정 요청 이후 기존 제안 전문을 다음 LLM 요청에서 제외"],
      ["체크포인터", "승인 대기 상태를 저장하고 이후 실행을 재개"],
    ]) + `<h3>기존 자산과 해커톤에서 만든 범위</h3>` + table(["구분", "내용"], [
      ["기존 Iterleaf", "과목·시험일·공부 가능 시간 관리, 진도·기록, 오답 노트·간격 복습, 자료함(PDF 글자 추출), 일정 자동 배치, AI 일정 재구성, 변경 내용 비교, 되돌리기"],
      ["해커톤에서 새로 만든 것", "Agent 엔진(agent/), 상황 감지 및 학습 특성 계산(lib/agent.ts), Agent 카드·설정 화면(components/AgentCard.tsx), 스케줄러의 이번 시험 생략 기능, 평가 실행기(agent/eval/)"],
    ]) + `<p class="small">판단 모델을 교체해도 도구, 승인 절차, 기록 구조를 유지하도록 설계했습니다. 제공자별 입력 토큰 상한을 확인하고 무료 등급의 분당·일일 한도에 맞춰 호출 간격을 조절합니다. 한도 오류가 발생하면 재시도하지 않습니다.</p>`,
  },
  { // 9
    title: "실제 LLM 평가 결과",
    lede: "실제 웹 평가(W1, W2)와 시나리오 평가를 진행했습니다. 웹에서는 감지부터 승인, 반영, 되돌리기까지 확인했습니다. 시나리오 평가에서는 고정된 학습 상태에 사건 하나를 입력하고, 개입 여부 비교는 새 자료만, 개인화 비교는 프로필만 바꿨습니다. 판정 기준은 실행 전에 정했으며, 모델과 코드가 함께 바뀌었으므로 모델 간 성능은 비교하지 않습니다.",
    body: `<h3>웹 평가</h3>` + table(["평가", "모델과 코드", "결과"], [
      ["W1", "Groq gpt-oss-120b, v1 코드", "성공: 상황 감지, 제안, 승인, 앱 반영(app_applied), 되돌리기 기록 확인"],
      ["W2", "Claude Haiku, 최신 코드(baed6dd + 작업 중 변경)", "성공: 자동 감지 후 약 63초 만에 제안, 수정 요청 약 49초 뒤 수정안(행렬식 보호, 반영하지 못한 선호 설명), 승인 후 앱 반영(app_applied) 및 되돌리기. 7회 호출(CLI의 토큰 집계에는 캐시가 포함되어 비교하지 않음)"],
    ], "kv") + `<h3>시나리오 평가 (평가 실행기)</h3>` + table(["확인 항목", "Groq v1", "Claude Haiku v2", "Claude Haiku v3"], [
      ["관련 없는 자료에 침묵, 관련 자료에 개입(한 쌍)", "판정 불가<sup>1</sup>", "실패(둘 다 개입)", "성공"],
      ["수정 요청 반영 후 승인과 적용", "미완료", "성공", "성공"],
      ["기억을 이후 판단에 반영", "실패(요청과 반대로 적용)", "성공", "성공"],
      ["선호 충돌 설명", "-", "설명 없음", "부분 성공(2건 중 1건)"],
      ["개인화(공부 방법)", "실패(기대 방향과 반대)", "부분 성공(일정 동일)", "성공"],
      ["새로운 상황(다른 과목 공지)", "-", "성공", "미실행"],
    ], "results") + `<p class="small">1. v1의 평가 자료가 침묵을 유도하는 문제가 있어 v2에서 새 자료만 다르게 구성했습니다. 무관·중복 알림은 규칙 기반으로 처리하여 LLM을 호출하지 않았습니다(v1).</p>
    <h3>버전과 사용량</h3>` + table(["평가", "코드 버전", "모델 설정", "사용량"], [
      ["Groq v1", "평가 당시 코드", "gpt-oss-120b, 추론량 low", "47회 호출, 108,770토큰"],
      ["Claude Haiku v2, v3", "b4c353d + 작업 중 변경(diff 지문 기록)", "claude-cli:haiku", "실행당 5~7회 호출"],
    ]) + `<p class="small">각 시나리오는 1회씩 실행했으므로 판단의 안정성은 입증하지 않았습니다. Claude Haiku는 개발용 어댑터를 통해 개발자 본인의 구독으로 로컬에서만 실행했습니다. 제출 앱은 특정 모델에 의존하지 않도록 설계했습니다. 상세 기록: agent/eval/RESULTS.md.</p>`,
  },
  { // 10
    title: "한계, 재현 방법, 실행 기록",
    lede: "API 키 없이 시연 모드를 실행할 수 있습니다. 실제 공부 데이터와 분리되며, 키가 없으면 기능 연결 확인용 대본 모델을 사용합니다. 실제 LLM 실행에는 해당 모델의 API 키가 필요합니다.",
    body: `<pre>git clone https://github.com/t2easure/iterleaf-agent
cd iterleaf-agent
npm ci
npm run agent:setup
npm run demo -- --prod</pre>
    <p class="small">필요 환경: Node 20 이상, Python 3.12, uv. http://127.0.0.1:3100 에 접속해 Agent → 개발자·시연 모드 → 데모 데이터 불러오기를 선택합니다. agent/.env에 ANTHROPIC_API_KEY(Claude Haiku API) 또는 GROQ_API_KEY(ITERLEAF_ALLOW_GROQ=1과 함께)를 설정한 뒤 Agent 화면에서 모델을 선택합니다. 다른 LangChain 모델은 ITERLEAF_EXTRA_MODEL=provider:model로 추가합니다. 실제 호출로 검증한 것은 Groq와 Claude Haiku(개발용 CLI)뿐이며, Anthropic API 및 다른 모델 연결은 검증하지 않았습니다.</p>
    <h3>한계</h3><ul>
      <li>시나리오별 1회 실행으로, 반복 실행 시 판단이 얼마나 달라지는지는 확인하지 않았습니다.</li>
      <li>시험기간에 실제로 사용한 것은 기존 Iterleaf 앱입니다. 새 Agent가 학습 효과를 높이는지는 아직 검증하지 않았습니다.</li>
      <li>코드는 중요도가 높은 항목의 감축만 감지하며, 그 밖의 선호 충돌에 대한 설명은 모델에 의존합니다.</li>
      <li>앱이 실행 중일 때만 학습 상황을 감지하며 백그라운드 실행은 지원하지 않습니다.</li>
      <li>스캔 PDF 등에서 본문을 추출할 수 없으면 자료 제목만 근거로 활용합니다.</li>
      <li>학습 특성 산출 방식이 단순하며, 오답과 단원·페이지가 연결되어 있지 않습니다.</li>
      <li>무료 모델의 일일 토큰 한도로 실행 횟수가 제한됩니다. 실행 1건에 약 1.3만 토큰을 사용합니다.</li></ul>
    <h3>핵심 실행 기록 (agent/runs/submission/, 가상 데이터)</h3>` + table(["기록", "내용"], [
      ["W1-001 applied", "실제 웹에서 감지, 승인, 앱 반영 확인(app_applied: true)"],
      ["W1-002 reverted", "적용한 제안을 이전 상태로 복원"],
      ["W2-001 applied, W2-002 reverted", "최신 코드 웹 시연: 자동 감지, 수정 요청과 기억, 승인 후 반영, 되돌리기(Claude Haiku)"],
      ["017 held", "사용자 보류 선택, 일정 변경 없음"],
      ["014 silent_agent", "새 자료를 읽고 Agent가 개입하지 않기로 판단"],
      ["007, 010, 013, 015, 016", "실패 기록(행동 선택, 형식, 기록, 판단 방향, 상한 오류)"],
    ]) + `<p class="small">실행 기록에는 입력 사건, 조회 근거, 도구 호출 순서, 우선순위와 이유, 생략 시간, 사용자 결정, 적용 여부, 토큰, 전체 대화가 포함됩니다. ${DATA_SCOPE} API 키와 실제 공부 데이터 폴더는 저장소에서 제외합니다.</p>`,
  },
];

const css = `@font-face{font-family:"Pretendard Variable";src:url("file://${font}") format("woff2-variations");font-weight:45 920}
@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font-family:"Pretendard Variable",sans-serif;color:#1d1b2e;font-size:10.6pt;line-height:1.6;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.page{width:210mm;height:297mm;padding:14mm 17mm 16mm;position:relative;overflow:hidden;page-break-after:always}
.head{font-size:8pt;color:#6b6880;border-bottom:1px solid #e4e1f2;padding-bottom:2mm;margin-bottom:5mm;display:flex;justify-content:space-between}
h1{font-size:25pt;margin:2mm 0 1mm;letter-spacing:-.5px}h2{font-size:18pt;margin:0 0 3mm;color:#2a2550}h3{font-size:11.5pt;margin:5mm 0 1.8mm;color:#4b3fc0}
.kicker{color:#6253dc;font-weight:700;font-size:10pt}.lede{font-size:11pt;margin:0 0 4mm;color:#2e2b40}
table{width:100%;border-collapse:collapse;margin:2mm 0 1mm;font-size:9.6pt}th{background:#f4f2ff;color:#2a2550;text-align:left;font-weight:700}th,td{border:1px solid #e4e1f2;padding:1.4mm 2mm;vertical-align:top}
table.kv td:first-child{width:26mm;font-weight:600;color:#4b3fc0}table.results td:nth-child(n+2){width:24mm}
.small{font-size:9pt;color:#5b5870;margin:1.5mm 0}ul{margin:1mm 0;padding-left:5mm}li{margin:.6mm 0}
figure{margin:3mm 0 2mm}.crop{position:relative;overflow:hidden;border:1px solid #e4e1f2;border-radius:2.5mm}.crop img{position:absolute;max-width:none}
figcaption{font-size:8.6pt;color:#6b6880;margin-top:1mm}.two{display:flex;gap:4mm}.two figure{margin-top:1mm}
.stats{display:flex;gap:4mm;margin:2mm 0 3mm}.stats div{flex:1;background:#f4f2ff;border-radius:3mm;padding:3.5mm}.stats b{display:block;font-size:17pt;color:#4b3fc0}.stats span{font-size:9pt;color:#4a4760}
.arch{width:100%;height:auto;margin:1mm 0 2mm}pre{background:#f7f6fb;border:1px solid #e4e1f2;border-radius:2mm;padding:2.5mm 3mm;font-size:8.8pt;line-height:1.5;white-space:pre-wrap;font-family:Menlo,monospace}
.foot{position:absolute;bottom:7mm;left:17mm;right:17mm;font-size:6.4pt;color:#8a87a0;display:flex;gap:4mm;justify-content:space-between;white-space:nowrap;border-top:1px solid #eeecf6;padding-top:1.5mm}`;
const statement = "본 산출물은 LangChain KR(랭체인코리아)이 주최하고 AIFactory(인공지능팩토리)가 주관하는 2026 LangChain Personal Agent Hackathon에 제출하기 위해 작성했습니다.";
const html = `<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><style>${css}</style></head><body>${pages.map((p, i) => `<section class="page">
<div class="head"><span>Iterleaf Agent</span><span>2026 LangChain Personal Agent Hackathon 제출작</span></div>
${i === 0 ? `<div class="kicker">${p.kicker}</div><h1>${p.title}</h1>` : `<h2>${p.title}</h2>`}<p class="lede">${p.lede}</p>${p.body}
<div class="foot"><span>${statement}</span><span>${i + 1} / ${pages.length}</span></div></section>`).join("\n")}</body></html>`;

const htmlPath = path.join(here, "description.html");
fs.writeFileSync(htmlPath, html);
const pdf = path.join(root, "docs/submission/설명서.pdf");
execFileSync("/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", ["--headless", "--disable-gpu", "--no-pdf-header-footer", "--allow-file-access-from-files", `--print-to-pdf=${pdf}`, `file://${htmlPath}`], { stdio: "ignore" });
console.log(`PDF: ${pdf} (화면 출처: ${SHOTS})`);
