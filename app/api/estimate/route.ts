import { runAI } from "@/lib/server/ai";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// 자료함 문서를 읽고 공부 항목마다 쪽 범위·예상 시간을 정한다. 이 Mac의 Claude Code(플랜)로, 로컬 전용.
export async function POST(req: Request) {
  if (!["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) || process.env.VERCEL) return Response.json({ error: "로컬에서만 쓸 수 있어요." }, { status: 403 });
  const form = await req.formData();
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  if (!files.length) return Response.json({ error: "자료함에 문서가 없어요." }, { status: 400 });
  const dir = await mkdtemp(path.join(os.tmpdir(), "sp-est-"));
  const names: string[] = [];
  for (const [i, f] of files.entries()) {
    const name = `doc${i + 1}${path.extname(f.name) || ".pdf"}`;
    await writeFile(path.join(dir, name), Buffer.from(await f.arrayBuffer()));
    names.push(`${name} = '${f.name}'`);
  }
  const history = String(form.get("history") ?? "").slice(0, 30000); // 화면이 만든 실제 공부 기록 요약 (lib/pace.ts)
  const prompt = [
    `과목: ${form.get("subjectName")}. 이 폴더의 문서들로 시험 공부를 할 거야: ${names.join(", ")}. 모두 Read로 끝까지 읽어 (PDF는 pages 인자 없이 파일 전체를 한 번에. 이 Mac에는 poppler가 없어 pages 지정 읽기는 실패한다).`,
    `공부 항목 목록: ${form.get("tasks")}`,
    history ? `이 학생의 실제 공부 기록 (앱이 기록에서 계산한 값):\n${history}` : "이 학생의 공부 기록은 아직 없어.",
    "할 일: 항목마다 그 항목을 공부할 때 볼 문서와 쪽 범위(PDF 쪽 번호, 1부터)를 정하고, '이 학생이' 그 항목 전체를 시험 대비로 공부하는 데 걸릴 시간(estHours, 0.5시간 단위)을 추정해. 개념(study)은 이해·암기, 문제풀이(practice)는 직접 풀기, 복습(review)은 해당 범위를 빠르게 다시 보기 기준.",
    "추정 방법:",
    "1) 분량과 난이도: 범위마다 쪽 수, 글·수식 밀도, 새 개념 수, 증명·계산·예제, 앞 내용 의존도를 문서에서 직접 확인하고 difficulty를 '쉬움'·'보통'·'어려움' 중 하나로 매겨.",
    "2) 학생 속도: 위 기록에서 '이 속도면 항목 전체에 약 N시간'이 있는 항목은, 네가 정한 그 항목의 쪽 수로 나눠 쪽당 시간을 구해. 이 과목 기록이 있으면 그걸 우선하고, 없으면 전체 과목 요약(기존 예상 대비 배수, 쪽당 평균)을 참고하되 과목 난이도 차이를 감안해. 기록이 전혀 없으면 일반적인 대학생 기준으로 해.",
    "3) 끝낸 항목: estHours에 '이 속도면 항목 전체에 약 N시간'을 그대로 써 (그 값이 없으면 기존 예상을 유지). 진행 중인 항목: 그 값을 기준으로 하되, 남은 쪽이 지금까지 본 부분보다 뚜렷이 쉽거나 어려울 때만 조정해. 아직 안 한 항목: 쪽 수 × 학생의 쪽당 시간 × 난이도 보정(학생이 끝낸 범위보다 쉬우면 0.7~0.9, 비슷하면 1, 어려우면 1.2~1.6).",
    "4) 문제풀이는 문제 수와 풀이 길이, 복습은 그 범위를 처음 공부하는 시간의 30~40%를 기준으로 하고, 같은 종류(문제풀이·복습)의 기록이 있으면 그 배수를 반영해.",
    "reason에는 근거를 한 줄로 쓰되 분량·난이도·적용한 속도를 모두 적어 (예: '11쪽 · 증명과 예제가 많아 어려움 · 쪽당 14분 기준').",
    "어떤 항목에도 해당하지 않는 문서 부분이 있으면 missing에 새 항목으로 제안해.",
    `결과만 out.json에 Write로 써: {"tasks":[{"taskId":"rp-1","doc":"doc1.pdf","start":1,"end":14,"estHours":2.5,"difficulty":"어려움","reason":"14쪽 · 정의·증명 많아 어려움 · 쪽당 11분 기준"}],"missing":[{"title":"…","kind":"study","doc":"doc1.pdf","start":30,"end":38,"estHours":1,"difficulty":"보통","reason":"…"}]}. 맞는 범위가 없는 항목은 tasks에서 빼. 끝나면 DONE만 출력.`,
  ].join("\n");
  const { code } = await runAI({ prompt, cwd: dir, tools: "write", timeoutMs: 20 * 60_000 });
  try {
    const out = JSON.parse(await readFile(path.join(dir, "out.json"), "utf8"));
    return Response.json(out);
  } catch {
    return Response.json({ error: `계산 결과를 받지 못했어요 (종료 코드 ${code}).` }, { status: 500 });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
