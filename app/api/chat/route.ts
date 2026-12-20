import { aiName, runAI } from "@/lib/server/ai";
import { pdfToTextFile } from "@/lib/server/pdftext";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DATA_ROOT } from "@/lib/server/dataRoot";

// 과목 자료를 임시 폴더에 복사해 두고, 이 Mac의 Claude Code(구독 플랜)에게 질문한다. 로컬 전용.
type Body = {
  subject: string;
  materials: { id: string; name: string }[];
  messages: { role: "user" | "assistant"; text: string }[];
  images?: string[]; // data:image/...;base64,...
  viewing?: { name: string; page?: number };
  mode?: "chat" | "quiz" | "weak" | "mock" | "sheet";
  count?: number;
  memos?: { name: string; page: number; text: string }[];
  wrong?: { q: string; why: string; page?: number }[];
  others?: { id: string; name: string }[]; // 다른 과목: 질문이 그쪽 것이면 옮기게
};
const FILES = path.join(DATA_ROOT, "files");
const safeName = (s: string) => s.replace(/[/\\\0]/g, "_").replace(/^\.+/, "").slice(0, 120) || "자료";

export async function POST(req: Request) {
  if (process.env.VERCEL || !["localhost", "127.0.0.1"].includes(new URL(req.url).hostname))
    return Response.json({ error: "이 Mac(localhost)에서만 쓸 수 있어요" }, { status: 403 });
  const b: Body = await req.json();
  const mode = b?.mode ?? "chat";
  if (!b?.subject || !Array.isArray(b.messages) || (mode === "chat" && !b.messages.length)) return Response.json({ error: "질문이 없어요" }, { status: 400 });

  const dir = await mkdtemp(path.join(os.tmpdir(), "sp-chat-"));
  try {
    const names: string[] = [];
    for (const m of b.materials ?? []) {
      if (!/^[\w-]{1,80}$/.test(m.id) || !existsSync(path.join(FILES, m.id))) continue;
      let n = safeName(m.name);
      while (names.includes(n)) n = "_" + n;
      await copyFile(path.join(FILES, m.id), path.join(dir, n));
      names.push(n);
      // PDF는 글자 파일(쪽 표시 포함)을 한 번만 만들어 data/files에 두고 재사용한다: 매 질문마다 PDF 전체를 다시 읽지 않게
      if (/\.pdf$/i.test(n)) {
        const cache = path.join(FILES, `${m.id}.txt`);
        if (!existsSync(cache) && (await pdfToTextFile(path.join(dir, n)))) await copyFile(path.join(dir, `${n}.txt`), cache);
        else if (existsSync(cache)) await copyFile(cache, path.join(dir, `${n}.txt`));
      }
    }
    const imgs: string[] = [];
    for (const [i, d] of (b.images ?? []).slice(0, 6).entries()) {
      const mm = /^data:image\/(png|jpe?g|gif|webp);base64,(.+)$/.exec(d);
      if (!mm) continue;
      const n = `첨부이미지-${i + 1}.${mm[1].replace("jpeg", "jpg")}`;
      await writeFile(path.join(dir, n), Buffer.from(mm[2], "base64"));
      imgs.push(n);
    }
    const history = (mode === "chat" ? b.messages.slice(0, -1) : mode === "weak" ? b.messages : []).slice(-12).map((m) => `${m.role === "user" ? "학생" : "나(답변)"}: ${m.text}`).join("\n\n");
    const q = b.messages.at(-1)?.text ?? "";
    const memoLines = (b.memos ?? []).slice(-40).map((m) => `- ${m.name} p.${m.page}: ${m.text}`).join("\n");
    const wrongLines = (b.wrong ?? []).slice(-30).map((w) => `- ${w.q} (해설: ${w.why}${w.page ? `, p.${w.page}` : ""})`).join("\n");
    const task =
      mode === "quiz" || mode === "mock"
        ? [mode === "mock"
            ? `실제 시험처럼 모의고사 객관식 ${Math.min(50, Math.max(1, Math.round(b.count ?? 15)))}문제를 만들어. ${q ? `범위는 다음으로 한정해: ${q}. 학생이 아직 공부하지 않은 부분은 내면 안 되니, 이 범위 밖의 내용은 문제·선택지·해설 어디에도 쓰지 마. 범위 안에서 고르게 섞이게,` : "자료 전체 범위에서 단원이 고르게 섞이게,"} 쉬운 문제 30%·보통 50%·어려운 문제 20%로.`
            : `시험 대비 객관식 퀴즈 ${Math.min(50, Math.max(1, Math.round(b.count ?? 5)))}문제를 만들어.${q ? ` 범위·주제: ${q}` : " 자료 전체에서 시험에 나올 만한 핵심(★ 표시, 정의, 비교, 계산)을 고르게."}`,
           wrongLines ? `학생이 전에 틀린 문제(같은 개념을 다른 각도로 다시 물어도 좋아${mode === "mock" && q ? ". 단, 위 범위 안의 것만" : ""}):\n${wrongLines}` : "",
           '문제는 자료를 펴 보지 않아도 그것만 읽고 무엇을 묻는지 알 수 있게 써. 자료 속 이름표(Discussion 2, Example 3, 그림 5, 슬라이드 12, 위 표 같은 것)로만 가리키지 말고, 그 내용(무슨 상황·질문·비교인지)을 문제 안에 한두 문장으로 풀어 써. 이름표를 쓰고 싶으면 내용 설명 뒤에 괄호로만 덧붙여.',
           '선택지는 4개, 헷갈릴 만한 오답을 섞어. 다만 문제의 20~30%는 OX 문제로 내: 맞는지 틀리는지 판단할 한 문장을 q에 쓰고 choices는 정확히 ["O","X"], answer는 맞으면 0·틀리면 1. 정의·성질을 살짝 바꿔 틀리게 만든 문장도 섞어. 결과는 다른 말 없이 JSON 하나만 출력해: {"questions":[{"q":"문제","choices":["…","…","…","…"],"answer":0,"why":"해설 한두 문장","hint":"정답이나 정답 번호를 말하지 않고, 이 문제를 풀 때 떠올려야 할 개념·공식·정의를 한두 줄로","source":"자료 파일명","page":12}]}. answer는 0부터 시작하는 정답 번호, page는 근거 쪽. 트랜잭션 실행 순서·스케줄 문제는 반드시 표로 내고 화살표(→)로 이어 쓰지 마. 그 밖에도 글로만 읽으면 헷갈리는 문제(트랜잭션 실행 순서·스케줄, 단계별 값 변화, 표로 주어진 데이터, 트리·그래프·구조)는 q 안에 마크다운 표(표는 반드시 행마다 줄을 바꿔, 머리 줄 다음 줄에 |---|, | T1 | T2 | 처럼 열을 나눠 시간 순서대로 한 줄에 한 동작)나 ``` 코드 블록 그림으로 보여 주고, 문장은 짧게. 해설(why)도 값이 바뀌는 과정이면 단계별 표로. JSON 문자열 안의 줄바꿈은 \\n으로, LaTeX의 \\ 는 JSON 안에서 \\\\ 로 (예: "$\\\\frac{a}{b}$").'].filter(Boolean).join("\n")
        : mode === "weak"
          ? ["학생의 약점 노트를 한 장으로 만들어. 아래 질문 기록·틀린 문제·메모에서 반복해서 헷갈리는 개념을 찾아 묶고, 개념마다: 핵심 한 줄, 헷갈린 지점, 다시 볼 쪽(자료명 p.N)을 써. 마지막에 '시험 전 다시 볼 순서'를 3~5개 목록으로.",
             wrongLines ? `틀린 문제:\n${wrongLines}` : "틀린 문제: 없음",
             memoLines ? `학생 메모:\n${memoLines}` : "학생 메모: 없음"].join("\n")
          : mode === "sheet"
            ? ["시험 직전에 볼 A4 한 장 최종 요약을 만들어. 자료 전체에서 시험에 꼭 나올 정의·공식·비교·절차만 단원별로 아주 짧게. 각 줄 끝에 (자료명 p.N). 맨 끝에 '자주 틀린 것' 목록으로 아래 틀린 문제·메모의 핵심을 넣어. 표 대신 목록(-)과 굵게(**)만 써. 전체 50줄 이내.",
               wrongLines ? `틀린 문제:\n${wrongLines}` : "", memoLines ? `학생 메모:\n${memoLines}` : ""].filter(Boolean).join("\n")
            : `학생의 새 질문: ${q}`;
    const prompt = [
      `너는 대학생의 '${b.subject}' 시험공부를 돕는 튜터야. 한국어로 답해.`,
      names.length
        ? `현재 폴더에 이 과목 자료가 있어: ${names.join(", ")}. PDF마다 글자만 뽑아 둔 '파일명.txt'(쪽마다 '=== p.N ===' 표시)가 있어. 빠르게 답하도록 먼저 Grep으로 질문과 관련된 낱말을 .txt에서 찾고, 그 근처 쪽만 Read로 읽어. 그림·도표·수식 모양을 꼭 봐야 할 때만 PDF를 Read로 열어 (pages 인자 없이, 이 Mac에는 poppler가 없다). 앞 대화에서 이미 근거를 찾았으면 자료를 다시 읽지 말고 바로 답해. 근거로 쓴 자료 이름과 쪽을 (자료명 p.N) 식으로 밝혀 (PDF 이름 기준, .txt 이름 말고). 자료에 없는 내용은 '자료에는 없지만' 이라고 구분해.`
        : "이 과목에는 올린 자료가 없어. 일반 지식으로 답하되 그 점을 한 줄로 밝혀.",
      (mode === "chat" || mode === "quiz") && b.others?.length
        ? `학생의 다른 과목: ${b.others.map((o) => `${o.name}(id: ${o.id})`).join(", ")}. 학생의 새 질문(첨부 이미지 포함)이나 퀴즈 범위가 지금 과목 '${b.subject}'이 아니라 이 중 한 과목의 내용이 분명하면, 자료를 찾거나 답하지 말고 다른 말 없이 "@과목:<id>" 한 줄만 출력해. 애매하면 지금 과목으로 답해.`
        : "",
      // 수업 녹취 전사본이 있으면: 그 부분을 교수님이 수업에서 어떻게 설명했는지 찾아 답에 자연스럽게 녹인다
      (() => {
        const trs = names.filter((n) => /\.txt$/i.test(n) && /전사본|녹취|녹음|transcript/i.test(n));
        if (!trs.length || !["chat", "quiz", "mock", "sheet", "weak"].includes(mode)) return "";
        return `수업 녹취 전사본도 있어: ${trs.join(", ")}. 질문과 관련된 낱말을 전사본에서도 Grep으로 찾아, 그 부분을 교수님이 수업에서 어떻게 설명했는지(강조한 점, 든 예시, 시험에 낸다고 한 말)를 확인하고 답에 자연스럽게 녹여 보충해. '교수님 답변', '전사본에 따르면' 같은 굵은 표시나 따로 떼어 낸 단락을 만들지 말고, 설명 흐름 안에 한 문장처럼 섞어 (필요하면 "수업에서도 ~를 강조했어요" 정도로). 전사본은 말을 받아 적은 거라 오타·끊긴 문장이 있으니 뜻만 가져와.${mode === "quiz" || mode === "mock" ? " 퀴즈는 전사본에서 강조하거나 시험에 낸다고 한 부분을 우선해서 내." : ""}`;
      })(),
      b.viewing ? `학생은 지금 '${b.viewing.name}'${b.viewing.page ? ` ${b.viewing.page}쪽` : ""}을 보고 있어. '이거', '여기'는 이 자료를 가리킬 가능성이 높아.` : "",
      imgs.length ? `학생이 캡처 이미지를 첨부했어: ${imgs.join(", ")}. 먼저 Read로 이미지를 보고 답해.` : "",
      "너는 파일을 고칠 수 없지만, 이 앱에는 자료 패널의 '이미지 넣기'(PDF의 원하는 쪽 뒤에 이미지를 새 쪽으로 넣기, 원본 백업)와 질문 창 첨부 이미지의 '자료에 넣기' 버튼이 있어. 학생이 PDF에 그림·캡처를 넣거나 고치고 싶어하면 '못 한다'로 끝내지 말고 이 버튼으로 몇 쪽 뒤에 넣으면 되는지 알려줘.",
      "답은 시험공부에 바로 쓸 수 있게: 핵심 먼저, 필요하면 짧은 예시나 단계. 굵게(**)와 목록(-)을 쓰고, 여러 항목을 비교할 때는 마크다운 표(| 머리 | … |, 다음 줄 |---|)를 써. 마크다운 제목(#)은 쓰지 마. 수식은 LaTeX로 써: 문장 안에서는 $...$ (예: $\\max(\\mathbf{n}\\cdot\\mathbf{l}, 0)$, $s_a \\otimes m_a$), 따로 한 줄로 보일 식은 $$...$$. 화면이 KaTeX로 그려 줘. 돈 같은 $ 기호는 쓰지 마.",
      mode === "chat" && memoLines ? `학생이 자료에 남긴 메모(참고):\n${memoLines}` : "",
      history ? `\n지금까지 ${mode === "weak" ? "학생이 한 질문과 답" : "대화"}:\n${history}` : "",
      `\n${task}`,
    ].filter(Boolean).join("\n");

    const { code, out, err } = await runAI({ prompt, cwd: dir, tools: "read", timeoutMs: 8 * 60_000 });
    // 다른 과목 질문이면 그 과목 대화로 옮겨 다시 묻게 한다
    const move = /^\s*@과목:\s*([\w-]+)/.exec(out)?.[1];
    if (code === 0 && move && b.others?.some((o) => o.id === move)) return Response.json({ moveTo: move });
    if (code === 0 && out.trim() && (mode === "quiz" || mode === "mock")) {
      try {
        const j = JSON.parse(out.slice(out.indexOf("{"), out.lastIndexOf("}") + 1));
        // JSON에서 탭·폼피드·백스페이스·CR 로 풀려 버린 LaTeX 명령(\theta, \frac, \beta, \rho)을 되살린다
        const fixTex = (x: unknown): unknown => typeof x === "string" ? x.replace(/\t/g, "\\t").replace(/\f/g, "\\f").replace(/\x08/g, "\\b").replace(/\r(?!\n)/g, "\\r") : Array.isArray(x) ? x.map(fixTex) : x;
        for (const q of j.questions ?? []) for (const k of ["q", "choices", "why", "hint"]) q[k] = fixTex(q[k]);
        const qs = (j.questions ?? []).filter((x: { q?: string; choices?: unknown[]; answer?: number }) => x.q && Array.isArray(x.choices) && x.choices.length >= 2 && Number.isInteger(x.answer) && x.answer! >= 0 && x.answer! < x.choices.length);
        return qs.length ? Response.json({ quiz: qs }) : Response.json({ error: "퀴즈를 만들지 못했어요. 다시 눌러 주세요." }, { status: 500 });
      } catch { return Response.json({ error: "퀴즈 형식이 깨졌어요. 다시 눌러 주세요." }, { status: 500 }); }
    }
    return code === 0 && out.trim() ? Response.json({ text: out.trim(), files: names.length }) : Response.json({ error: `${aiName()} 종료 코드 ${code}: ${err.slice(-400)}` }, { status: 500 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
