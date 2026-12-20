import { aiName, startAI } from "@/lib/server/ai";
import { htmlToPdf, mergeInserts, pdfBrowser, splitSections } from "@/lib/server/htmlpdf";
import { fillFigures } from "@/lib/server/figures";
import { PDFDocument } from "pdf-lib";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { NOTE_STYLE_GUIDE, noteDocument } from "@/lib/noteTemplate";

// 정리본 만들기: 이 Mac에 로그인된 Claude Code(구독 플랜)로 강의자료·전사본을 읽고 정리본을 만든다. 로컬 전용.
// 결과는 notes/<폴더>/ 에 남는다: src/(원본), body.html(Claude가 쓴 본문), 정리본.html(완성), items.json(공부 항목 제안), job.json(상태)
const ROOT = path.join(process.cwd(), "notes");
const running = new Set<string>(); // 이 서버 프로세스에서 진행 중인 작업

type Job = {
  id: string; dir: string; subjectId: string; shortName: string; title: string; createdAt: string;
  status: "running" | "done" | "failed"; error?: string; finishedAt?: string; sources: string[];
  baseNoteId?: string; // 이 정리본을 고친 새 버전이면 원래 정리본 작업 id
  baseFile?: string; // 사용자의 기존 필기본 PDF를 바탕으로 했으면 그 파일 이름
  pdf?: boolean; // 원본 PDF에 끼워 넣은 결과(정리본.pdf)가 있다
  hidden?: boolean; // 자료함에서 지운 정리본: 다시 가져오지 않는다 (파일은 notes 폴더에 남음)
  replaces?: string; // 자료 창에서 말로 고친 결과: 이 자료(id)를 바꾼다
  shifts?: { after: number; n: number }[]; // 원본 PDF에 끼운 쪽: after쪽 뒤에 n쪽 (공부 범위·메모 쪽 번호를 밀 때 쓴다)
};

const localOnly = (req: Request) => ["localhost", "127.0.0.1"].includes(new URL(req.url).hostname) && !process.env.VERCEL;
const safe = (s: string) => s.replace(/[^\w.\-가-힣ㄱ-ㅎㅏ-ㅣ ]/g, "_").replace(/\s+/g, " ").trim().slice(0, 60) || "file";

async function readJob(dir: string): Promise<Job | null> {
  try {
    const j: Job = JSON.parse(await readFile(path.join(ROOT, dir, "job.json"), "utf8"));
    // 서버가 다시 켜져 진행 중이던 작업이 끊긴 경우
    if (j.status === "running" && !running.has(j.id)) return { ...j, status: "failed", error: "서버가 다시 시작돼서 중단됐어요. 다시 만들어 주세요." };
    return j;
  } catch {
    return null;
  }
}
const saveJob = (j: Job) => writeFile(path.join(ROOT, j.dir, "job.json"), JSON.stringify(j, null, 2));

export async function GET(req: Request) {
  if (!localOnly(req)) return Response.json({ error: "로컬에서만 쓸 수 있어요." }, { status: 403 });
  const id = new URL(req.url).searchParams.get("id");
  const dirs = existsSync(ROOT) ? await readdir(ROOT) : [];
  const jobs = (await Promise.all(dirs.map(readJob))).filter((j): j is Job => !!j);
  if (!id) {
    // 만드는 중인 작업은 지금까지 쓴 분량과 마지막으로 쓴 시각을 함께 준다 (화면에서 진행 중인지 보이게)
    const withProgress = await Promise.all(jobs.map(async (j) => {
      if (j.status !== "running") return j;
      try { const st = await stat(path.join(ROOT, j.dir, "body.html")); return { ...j, progress: { bytes: st.size, at: st.mtime.toISOString() } }; } catch { return { ...j, progress: { bytes: 0 } }; }
    }));
    return Response.json({ jobs: withProgress.sort((a, b) => b.createdAt.localeCompare(a.createdAt)) });
  }
  const j = jobs.find((x) => x.id === id);
  if (!j || j.status !== "done") return Response.json({ error: "아직 없어요." }, { status: 404 });
  if (new URL(req.url).searchParams.get("raw") === "pdf") {
    if (!j.pdf) return Response.json({ error: "PDF가 없어요." }, { status: 404 });
    return new Response(new Uint8Array(await readFile(path.join(ROOT, j.dir, "정리본.pdf"))), { headers: { "content-type": "application/pdf" } });
  }
  const html = await readFile(path.join(ROOT, j.dir, "정리본.html"), "utf8");
  let items: unknown = [];
  try { items = JSON.parse(await readFile(path.join(ROOT, j.dir, "items.json"), "utf8")).items ?? []; } catch { /* 제안 없음 */ }
  return Response.json({ job: j, html, items });
}

/** 자료함에서 정리본을 지우면 그 작업을 숨김으로 표시한다 */
export async function PATCH(req: Request) {
  if (!localOnly(req)) return Response.json({ error: "로컬에서만 쓸 수 있어요." }, { status: 403 });
  const { id } = (await req.json()) as { id?: string };
  const dirs = existsSync(ROOT) ? await readdir(ROOT) : [];
  const j = (await Promise.all(dirs.map(readJob))).find((x) => x?.id === id);
  if (!j) return Response.json({ error: "없어요." }, { status: 404 });
  await saveJob({ ...j, hidden: true });
  return Response.json({ ok: true });
}

export async function POST(req: Request) {
  if (!localOnly(req)) return Response.json({ error: "로컬에서만 쓸 수 있어요." }, { status: 403 });
  const form = await req.formData();
  const get = (k: string) => String(form.get(k) ?? "").trim();
  const subjectId = get("subjectId"), shortName = get("shortName"), subjectName = get("subjectName"), title = get("title") || `${shortName} 정리본`;
  const files = form.getAll("files").filter((f): f is File => f instanceof File && f.size > 0);
  const transcript = get("transcript");
  // 말로 고치기: 새 자료 없이 기준 정리본(또는 PDF)과 지시사항만으로
  const edit = get("edit") === "1" && !!get("scope").trim() && (!!get("baseNoteId") || form.get("baseFile") instanceof File);
  const replaces = get("replaces");
  if (!subjectId || (!files.length && !transcript && !edit)) return Response.json({ error: "새로 넣을 자료나 전사본을 골라 주세요." }, { status: 400 });
  const baseNoteId = get("baseNoteId");
  const baseFile = form.get("baseFile");
  const dirsNow = existsSync(ROOT) ? await readdir(ROOT) : [];
  const baseJob = baseNoteId ? (await Promise.all(dirsNow.map(readJob))).find((j) => j?.id === baseNoteId && j.status === "done") : undefined;
  if (baseNoteId && !baseJob) return Response.json({ error: "기준 정리본을 notes 폴더에서 찾지 못했어요." }, { status: 400 });

  const id = crypto.randomUUID().slice(0, 8);
  const stamp = new Date().toISOString().slice(0, 10);
  const dir = `${safe(shortName)}-${stamp}-${safe(title)}-${id}`;
  const base = path.join(ROOT, dir);
  await mkdir(path.join(base, "src"), { recursive: true });
  const sources: string[] = [];
  for (const [i, f] of files.entries()) {
    const name = `${String(i + 1).padStart(2, "0")}-${safe(f.name)}`;
    await writeFile(path.join(base, "src", name), Buffer.from(await f.arrayBuffer()));
    sources.push(name);
  }
  let baseName: string | undefined, basePages = 0;
  if (baseJob) await copyFile(path.join(ROOT, baseJob.dir, "body.html"), path.join(base, "body.html"));
  else if (baseFile instanceof File && baseFile.size) {
    baseName = `00-기존필기본-${safe(baseFile.name)}`;
    const buf = Buffer.from(await baseFile.arrayBuffer());
    await writeFile(path.join(base, "src", baseName), buf);
    try { basePages = (await PDFDocument.load(buf, { ignoreEncryption: true })).getPageCount(); } catch { /* 쪽 수를 모르면 AI가 직접 센다 */ }
  }
  // 내 정리 스타일(참고용): 정리할 자료(src/)와 다른 폴더에 두어 내용으로 섞이지 않게 한다
  const styleFile = form.get("style");
  let styleName: string | undefined;
  if (styleFile instanceof File && styleFile.size) {
    await mkdir(path.join(base, "style"), { recursive: true });
    styleName = `style/${safe(styleFile.name)}`;
    await writeFile(path.join(base, styleName), Buffer.from(await styleFile.arrayBuffer()));
  }
  if (transcript) {
    await writeFile(path.join(base, "src", "transcript.txt"), transcript);
    sources.push("transcript.txt");
  }
  const job: Job = { id, dir, subjectId, shortName, title, createdAt: new Date().toISOString(), status: "running", sources,
    ...(baseJob && { baseNoteId: baseJob.id }), ...(baseName && { baseFile: baseName }), ...(replaces && /^[\w-]{1,80}$/.test(replaces) && { replaces }) };
  await saveJob(job);

  const prompt = [
    `너는 대학생의 시험 대비 정리본을 만드는 조교야. 과목: ${subjectName} (${shortName}). 정리본 제목: ${title}.`,
    sources.length
      ? `현재 폴더의 src/ 안에 새 강의자료와 전사본이 있어: ${sources.join(", ")}. 모두 Read로 끝까지 읽어 (PDF는 pages 인자 없이 파일 전체를 한 번에. 이 Mac에는 poppler가 없어 pages 지정 읽기는 실패한다).`
      : "이번에는 새 자료가 없어. 아래 '내 지시사항'대로 고치거나 더하는 작업이야. 지시와 상관없는 부분은 건드리지 마. 이 방식으로 할 수 없는 요청이면(원본 PDF 쪽 지우기·순서 바꾸기·원본 글자 고치기 등) 아무것도 만들지 말고 body.html에 <p data-cannot>할 수 없는 이유 한 문장</p> 하나만 써.",
    baseJob && !sources.length
      ? "현재 폴더의 body.html은 이미 만든 정리본이야. 먼저 끝까지 읽고, 내 지시사항대로만 Edit로 고쳐 (처음부터 다시 쓰지 말 것). 지시와 상관없는 내용은 그대로 둬."
      : baseJob
      ? "현재 폴더의 body.html은 이미 만든 정리본이야. 먼저 끝까지 읽고, 새 자료의 내용을 여기에 통합해: 새 내용은 알맞은 장·절에 추가하거나 새 장을 만들고(목차도 갱신), 겹치는 내용은 보강·수정하고, 최종 정리 비교표·체크리스트도 갱신해. 기존 내용은 틀린 게 아니면 지우지 마. body.html을 Edit로 고쳐 (처음부터 다시 쓰지 말 것)."
      : baseName
        ? [
            `src/${baseName}은 내가 직접 쓴 원본 필기본 PDF${basePages ? `(${basePages}쪽)` : ""}야. 앱이 이 원본을 한 쪽도 바꾸지 않고 그대로 두고, 네가 쓴 '추가 내용'만 원본의 알맞은 쪽 사이에 끼워 넣어 새 PDF를 만들어. 그러니 원본 내용을 옮겨 적거나 다시 정리하지 마.`,
            (sources.length
              ? "할 일: 1) 원본을 끝까지 읽고 쪽마다 무슨 내용인지 파악해. 2) 새 자료에서 원본에 없거나 부족한 내용만 골라. 원본에 이미 있는 내용은 다시 쓰지 마. 3) 추가"
              : "할 일: 1) 원본을 끝까지 읽고 쪽마다 무슨 내용인지 파악해. 2) 내 지시사항이 요구하는 내용만 써. 원본의 글자는 바꿀 수 없으니, 고쳐 달라는 요청이면 '바로잡기' 박스로 그 쪽 바로 뒤에 써. 3) 추가") + " 내용을 들어갈 자리별로 나눠 body.html에 <section class=\"chapter\" data-after=\"N\">…</section>로 써. N은 그 내용이 바로 뒤에 들어갈 원본 쪽 번호(맨 앞이면 0).",
            "각 section의 <h1>은 '+ 추가: 주제 (원본 p.N 다음)'처럼, 원본 어디에 이어지는지 보이게 써. 원본의 펜 색 체계(정의 파랑, 시험·중요 빨강, 예시 초록, 주의 주황)를 아래 양식의 박스·글자 색으로 똑같이 맞춰.",
            "이번에는 아래 양식의 표지·목차·최종 정리 장은 만들지 마. 추가할 내용이 정말 없으면 그 사실을 한 문장으로 쓴 section 하나만 원본 맨 뒤(data-after가 원본 쪽 수)에 둬.",
          ].join("\n")
        : "다 읽은 뒤 아래 양식대로 정리본 본문을 body.html에 써. 길면 Write로 처음 부분을 쓰고 Edit로 장마다 이어 붙여. 자료의 모든 절을 빠짐없이 다뤄.",
    NOTE_STYLE_GUIDE,
    styleName && [
      "# 내 정리 스타일 (위 기본 양식보다 우선)",
      `${styleName}은 내가 예전에 직접 만든 정리야. 정리본을 쓰기 전에 먼저 끝까지 읽어. 이건 참고용이라 그 안의 내용은 이번 정리본에 옮겨 쓰지 마 (이번 정리본의 내용은 src/ 자료에서만).`,
      "대신 이 정리의 방식을 최대한 똑같이 따라 해: 장·절을 나누는 방식과 제목 형식, 말투·문체(반말/존댓말, 문장 길이, 개조식인지), 강조 방식(굵게·색·밑줄·박스·기호·이모지 여부), 분량과 자세함, 예제·표·그림을 쓰는 방식, 순서(정의→설명→예제 같은 흐름).",
      "위 기본 양식(펜 색 박스, 최종 정리 장 등)과 부딪히면 내 스타일을 따라. 다만 앱이 읽는 HTML 형식(figure 그림 자리, section 등)은 지켜.",
      "다 쓴 뒤 내 스타일 파일과 body.html을 나란히 놓고 비교해서, 구성·말투·강조가 다른 곳이 있으면 Edit로 고쳐.",
    ].join("\n"),
    sources.length > 0 && "# 그림 넣기 (반드시 지킬 것)",
    sources.length > 0 && "강의자료 PDF의 그림·도표·다이어그램·그래프·표 이미지와, 첨부한 사진·캡처는 정리본에 반드시 넣어. 글로만 옮기지 말고, 그 개념을 설명하는 바로 그 자리에 넣어.",
    sources.length > 0 && "넣는 법: <figure class=\"slide\" data-src=\"src/파일이름\" data-page=\"PDF 쪽 번호(1부터)\"><figcaption>이 그림이 보여 주는 것과 볼 포인트 한두 줄</figcaption></figure>. 사진·캡처 파일(png·jpg)은 data-page 없이 data-src만. 앱이 그 쪽을 실제 그림으로 바꿔 넣는다.",
    sources.length > 0 && "기준: 장(chapter)마다 최소 1개, 그림이 많은 장은 핵심 그림 위주로 2~4개. 구조도·흐름도·그래프·비교 그림·예제 그림은 빠뜨리지 마. 글만 있는 쪽은 넣지 마.",
    sources.length > 0 && "다 쓴 뒤 body.html 의 figure 개수를 장마다 세어 보고, 그림이 있는 자료인데 figure가 없는 장이 있으면 추가해.",
    sources.length > 0 && "# 공부 항목 제안",
    sources.length > 0 && "정리본을 다 쓴 뒤 items.json에 이 자료를 시험 전에 공부할 항목을 제안해: {\"items\":[{\"title\":\"Ch13 Storage\",\"kind\":\"study|practice|review\",\"estHours\":2,\"reason\":\"슬라이드 40쪽, 계산 예제 많음\"}]}.",
    sources.length > 0 && "estHours는 0.5 단위로, 자료 분량·난이도를 보고 정리본을 읽고 이해하는 데 걸릴 현실적인 시간으로.",
    sources.length > 0 && get("existing") && `이미 있는 공부 항목(겹치면 같은 제목을 쓰고 시간만 다시 추정): ${get("existing")}`,
    get("scope").trim() && [
      "# 내 지시사항 (가장 우선)",
      "아래는 내가 직접 쓴 요청이야. 위의 양식·규칙(분량, bullet 위주, 장 구성, 최종 정리 등)과 부딪히면 이 지시를 따라. HTML 태그·클래스 형식만 유지하면 돼.",
      "범위·분량·자세함·강조할 것·뺄 것·구성·문체 요청을 글자 그대로 반영해. 다 쓴 뒤 body.html을 다시 읽으면서 지시를 한 줄씩 확인하고, 안 지켜진 게 있으면 Edit로 고쳐.",
      `"""\n${get("scope").trim()}\n"""`,
    ].join("\n"),
    "끝나면 'DONE' 한 단어만 출력해.",
  ].filter(Boolean).join("\n");

  running.add(id);
  const finish = async (error?: string, err = "") => {
    running.delete(id);
    let body = existsSync(path.join(base, "body.html")) ? await readFile(path.join(base, "body.html"), "utf8") : "";
    // 그림 자리를 강의자료의 실제 그림으로 채운다 (body.html 은 자리 표시 그대로 두어 다음 업데이트에서도 쓴다)
    if (body.includes("<figure")) { try { body = (await fillFigures(body, base)).html; } catch { /* 그림 없이 */ } }
    if (!body.trim()) error ??= "정리본 본문이 만들어지지 않았어요.";
    // AI가 할 수 없다고 한 요청: 자료를 바꾸지 않고 이유만 남긴다
    const cannot = /<p[^>]*data-cannot[^>]*>([\s\S]*?)<\/p>/.exec(body);
    if (cannot) error ??= cannot[1].replace(/<[^>]+>/g, "").trim() || "이 요청은 할 수 없어요.";
    if (!error) await writeFile(path.join(base, "정리본.html"), noteDocument(title, body));
    let pdf = false;
    // 원본 PDF 기준: 원본은 그대로, 추가 조각만 PDF로 찍어 알맞은 쪽 뒤에 끼운다
    if (!error && baseName) {
      try {
        if (!pdfBrowser()) throw new Error("이 Mac에 Chrome이 없어 원본 PDF에 끼워 넣지 못했어요. 추가 내용만 따로 저장했어요.");
        const parts = splitSections(body);
        const inserts = [];
        for (const s of parts.length ? parts : [{ after: Number.MAX_SAFE_INTEGER, html: body }]) inserts.push({ after: s.after, pdf: await htmlToPdf(noteDocument(title, s.html)) });
        // 끼운 쪽 수를 남겨 둔다 (앱이 공부 범위·메모의 쪽 번호를 그만큼 민다)
        const n0 = basePages || (await PDFDocument.load(await readFile(path.join(base, "src", baseName)), { ignoreEncryption: true })).getPageCount();
        job.shifts = await Promise.all(inserts.map(async (x) => ({ after: Math.min(n0, Math.max(0, x.after)), n: (await PDFDocument.load(x.pdf)).getPageCount() })));
        await writeFile(path.join(base, "정리본.pdf"), await mergeInserts(new Uint8Array(await readFile(path.join(base, "src", baseName))), inserts));
        pdf = true;
      } catch (e) { err = `${(e as Error).message} ${err}`; }
    }
    await saveJob({ ...job, ...(pdf && { pdf }), status: error ? "failed" : "done", error: error && `${error} ${err.slice(-300)}`.trim(), finishedAt: new Date().toISOString() });
  };
  // 응답은 바로 돌려주고, 정리본은 뒤에서 계속 만든다
  startAI({ prompt, cwd: base, tools: "write", heavy: true, timeoutMs: 40 * 60_000 })
    .then(({ done }) => done)
    .then((r) => finish(r.code === 0 ? undefined : `${aiName()} 종료 코드 ${r.code}`, r.err))
    .catch((e) => finish(`${aiName()} 실행 실패: ${(e as Error).message}`));
  return Response.json({ job });
}
