"""시연 영상 빌드: demo_segments.json 편집표대로 실제 화면 녹화를 자르고(배속·확대), 문장별 음성과 자막을 얹어 하나의 MP4로 만든다.
python3 docs/submission/video/build_demo.py <작업 폴더> <W2 원본.webm> <재생 녹화.webm> <침묵 녹화.webm>
음성은 macOS say(Yuna). VOICE_DIR에 <구간>-<번호>.m4a|.wav|.aiff 가 있으면 그 녹음을 쓴다.
구간 길이는 내레이션 길이에 맞춘다: 화면이 길면 배속(대기 구간이 아닌 곳은 최대 1.6배), 짧으면 마지막 화면을 멈춰 둔다."""
import json, os, subprocess, sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
work, orig, replay, gate = Path(sys.argv[1]), sys.argv[2], sys.argv[3], sys.argv[4]
SRC = {"tour": (str(ROOT / "docs/screenshots/tour.gif"), 880, 550), "orig": (orig, 1440, 900), "replay": (replay, 1600, 900), "gate": (gate, 1600, 900)}
LABEL = {"live": "실제 LLM 실시간 실행 · W2 · Claude Haiku · 최신 코드", "replay": "W2 실제 LLM 응답 재생 · 새 LLM 호출 없음",
         "gate": "실제 앱 · 규칙 기반 처리 · LLM 호출 없음", "app": "실제 앱 화면 · 시연용 가상 학생 데이터", "tour": "해커톤 이전부터 사용한 Iterleaf(기존 앱)", "eval": "Claude Haiku v3 시나리오 평가 · 출력 원문 · 각 1회 실행"}
FONT = "/System/Library/Fonts/AppleSDGothicNeo.ttc"
W, H, FPS = 1920, 1080, 30
BG = (244, 242, 251)
for d in ("tts", "png", "seg"):
    (work / d).mkdir(parents=True, exist_ok=True)


def sh(*a):
    return subprocess.run(a, check=True, capture_output=True, text=True).stdout


def dur(f):
    return float(sh("ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)))


def font(size, bold=True):
    return ImageFont.truetype(FONT, size, index=6 if bold else 0)  # 6: Bold, 0: Regular


def wrap(draw, text, f, maxw):
    lines, cur = [], ""
    for ch in text:
        if draw.textlength(cur + ch, font=f) > maxw and cur:
            cut = cur.rfind(" ")
            lines.append(cur[:cut] if cut > 0 else cur); cur = (cur[cut + 1:] if cut > 0 else "") + ch
        else:
            cur += ch
    return lines + [cur]


def subtitle_png(text, path):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im); f = font(40)
    lines = wrap(d, text, f, 1600); lh = 54; bh = lh * len(lines) + 34; y0 = 905 + (150 - bh) // 2
    d.rounded_rectangle([120, y0, W - 120, y0 + bh], 18, fill=(29, 27, 46, 225))
    for i, l in enumerate(lines):
        d.text((W / 2, y0 + 17 + i * lh + lh / 2), l, font=f, fill="white", anchor="mm")
    im.save(path)


def badge_png(label, note, path):
    im = Image.new("RGBA", (W, H), (0, 0, 0, 0)); d = ImageDraw.Draw(im)
    if label:
        f = font(28); w = d.textlength(label, font=f)
        d.rounded_rectangle([40, 32, 40 + w + 36, 32 + 52], 12, fill=(42, 37, 80, 235)); d.text((58, 58), label, font=f, fill="white", anchor="lm")
    if note:
        f = font(30); w = d.textlength(note, font=f)
        d.rounded_rectangle([W - 40 - w - 36, 32, W - 40, 32 + 54], 12, fill=(255, 243, 230, 245), outline=(232, 176, 122), width=2)
        d.text((W - 40 - w - 18, 59), note, font=f, fill=(154, 85, 18), anchor="lm")
    im.save(path)


def card_png(kind, path):
    im = Image.new("RGB", (W, H), BG); d = ImageDraw.Draw(im)
    if kind in ("title", "outro"):
        d.text((W / 2, 330), "Iterleaf Agent", font=font(52), fill=(98, 83, 220), anchor="mm")
        big = "묻기 전에 먼저 살피는 학습 Agent" if kind == "title" else "먼저 알아차리고, 근거를 보여 주고, 결정은 학생이"
        d.text((W / 2, 440), big, font=font(84), fill=(29, 27, 46), anchor="mm")
        small = "공부 계획을 대신 짜 주는 AI가 아니라, 내 공부 상황을 이해하고 필요한 순간에 먼저 돕습니다" if kind == "title" \
            else "LangChain Deep Agents · 읽기 도구 6개 · 승인 게이트 · 모든 판단 기록 · github.com/t2easure/iterleaf-agent"
        d.text((W / 2, 545), small, font=font(34, False), fill=(74, 71, 96), anchor="mm")
    elif kind == "contrast":  # 같은 시간 부족, 프로필만 다른 두 학생(v3 출력 원문)
        d.text((180, 150), "같은 시간 부족 상황, 학생마다 다른 공부 방법", font=font(54), fill=(42, 37, 80))
        cols = [("지민 유형", "계산 실수가 잦음 · 목표 B+", (98, 83, 220),
                 "\"계산 실수가 잦으시므로, 대각화 문제는 풀이 단계마다 점검하는 방식으로 진행하세요. 특성방정식 전개, 고윳값 도출, 고유벡터 계산 각각에서 대입 결과를 한 번씩 검산하면 됩니다.\""),
                ("대조 학생", "계산에 자신 있음 · 개념 이해가 약함 · 목표 통과", (91, 88, 112),
                 "\"계산 실수보다 개념 판단이 틀리는 것이 문제이므로, 계산 단계 전에 '정의 → 조건 → 결론' 순서로 적으세요.\"")]
        for k, (name, state, col, quote) in enumerate(cols):
            x0 = 160 + k * 820
            d.rounded_rectangle([x0, 250, x0 + 780, 820], 22, fill="white", outline=col, width=4)
            d.text((x0 + 40, 300), name, font=font(44), fill=col); d.text((x0 + 40, 365), state, font=font(30, False), fill=(91, 88, 112))
            for i, l in enumerate(wrap(d, quote, font(32, False), 700)[:8]):
                d.text((x0 + 40, 440 + i * 46), l, font=font(32, False), fill=(29, 27, 46))
            d.line([x0 + 40, 700, x0 + 740, 700], fill=(228, 225, 242), width=2)
            d.text((x0 + 40, 725), "이번 시험에서 생략: 행렬식 연습 120분, " + ("Ch4 30분" if k == 0 else "최종 복습 30분"), font=font(30, False), fill=(91, 88, 112))
    else:  # 자료만 다른 두 사건(v3 출력 원문)
        d.text((180, 170), "같은 학습 상태, 새 자료에 따른 판단 차이", font=font(54), fill=(42, 37, 80))
        rows = [("Ch4 보충 예제", "진도 80%, 관련 오답 없음", "침묵", (91, 88, 112),
                 "\"새 자료는 Ch4 기저·차원 보충 예제라 이미 잘 따라가는 범위이고, 시간 부족이나 범위 변경이 없어 계획과 공부 방법을 바꿀 이유가 없습니다.\""),
                ("Ch5 보충 예제", "진도 20%, 미해결 오답 2개", "오답 복습 제안", (98, 83, 220),
                 "\"이번에 새로 올라온 Ch5 보충 예제는 미해결 오답 2개와 같은 대각화 가능 조건을 다룹니다.\"")]
        y = 270
        for name, state, dec, col, quote in rows:
            d.rounded_rectangle([160, y, W - 160, y + 230], 22, fill="white", outline=col, width=4)
            d.text((200, y + 50), name, font=font(42), fill=(29, 27, 46)); d.text((200, y + 110), state, font=font(30, False), fill=(91, 88, 112))
            f = font(32); tw = d.textlength(dec, font=f)
            d.rounded_rectangle([620, y + 38, 620 + tw + 32, y + 92], 10, fill=col); d.text((636, y + 65), dec, font=f, fill="white", anchor="lm")
            for i, l in enumerate(wrap(d, quote, font(31, False), 1100)[:3]):
                d.text((620, y + 112 + i * 42), l, font=font(31, False), fill=(29, 27, 46))
            y += 270
    im.save(path)


def voice(seg, i, text):
    vd = os.environ.get("VOICE_DIR")
    for ext in ("m4a", "wav", "aiff"):
        if vd and (Path(vd) / f"{seg}-{i}.{ext}").exists():
            return Path(vd) / f"{seg}-{i}.{ext}"
    out = work / "tts" / f"{seg}-{i}.aiff"
    sh("say", "-v", "Yuna", "-r", "165", "-o", str(out), text)
    return out


plan = json.loads((HERE / "demo_segments.json").read_text())["segments"]
GAP, LEAD, TAIL = 0.35, 0.3, 0.5
report, files = [], []
for s in plan:
    sid = s["id"]
    vs = [voice(sid, i, t) for i, t in enumerate(s["say"])]
    ds = [dur(v) for v in vs]
    starts, t = [], LEAD
    for x in ds:
        starts.append(t); t += x + GAP
    D = round(t - GAP + TAIL, 2)  # 구간 길이 = 내레이션 + 앞뒤 여유
    # 오디오: 문장들을 시작 시각에 배치
    ain = sum([["-i", str(v)] for v in vs], [])
    mix = "".join(f"[{i}]aresample=48000,adelay={int(st * 1000)}:all=1[a{i}];" for i, st in enumerate(starts))
    mix += "".join(f"[a{i}]" for i in range(len(vs))) + f"amix=inputs={len(vs)}:normalize=0,apad=whole_dur={D}[aout]"
    audio = work / "seg" / f"{sid}.m4a"
    sh("ffmpeg", "-y", "-loglevel", "error", *ain, "-filter_complex", mix, "-map", "[aout]", "-t", str(D), "-c:a", "aac", "-b:a", "160k", str(audio))
    # 화면
    over = work / "png" / f"{sid}-badge.png"; badge_png(LABEL.get(s.get("label")), s.get("note"), over)
    subs = []
    for i, (text, st, x) in enumerate(zip(s["say"], starts, ds)):
        p = work / "png" / f"{sid}-sub{i}.png"; subtitle_png(text, p)
        end = (starts[i + 1] - 0.15) if i + 1 < len(starts) else D  # 다음 자막이 나오는 순간 끝낸다(겹침 없음)
        subs.append((p, st - 0.15 if i else 0, end))
    video = work / "seg" / f"{sid}.mp4"
    if s["src"] == "card":
        base = work / "png" / f"{sid}-card.png"; card_png(s["card"], base)
        vin = ["-loop", "1", "-t", str(D), "-i", str(base)]; vf = "[0]format=yuv420p,fps=30[v0]"; speed = 1.0; srcdur = D
    else:
        path, sw, shh = SRC[s["src"]]
        srcdur = s["out"] - s["in"]
        speed = srcdur / D if srcdur > D else 1.0
        if not s.get("note"):
            speed = min(speed, 1.6)  # 대기 구간이 아닌 실제 조작은 많이 빠르게 하지 않는다
        x, y, cw, ch = s.get("crop", [0, 0, sw, shh])
        BW, BH = 1422, 800  # 화면 영역: 자막 띠(아래)와 겹치지 않게 위쪽에 둔다
        fitw, fith = (BW, round(BW * ch / cw / 2) * 2) if cw / ch >= BW / BH else (round(BH * cw / ch / 2) * 2, BH)
        vin = ["-ss", str(s["in"]), "-t", str(srcdur), "-i", path]
        hold = max(0.0, D - srcdur / speed)
        vf = (f"[0]setpts=(PTS-STARTPTS)/{speed:.4f},fps=30,crop={cw}:{ch}:{x}:{y},scale={fitw}:{fith}:flags=lanczos,"
              f"pad={W}:{H}:(ow-iw)/2:{95 + (800 - fith) // 2}:color=0xF4F2FB,tpad=stop_mode=clone:stop_duration={hold:.2f},format=yuv420p[v0]")
    n = 1
    overlays = ["-i", str(over)] + sum([["-i", str(p)] for p, _, _ in subs], [])
    chain = vf + f";[v0][{n}]overlay=0:0[v1]"
    for k, (p, a, b) in enumerate(subs):
        chain += f";[v{k + 1}][{n + 1 + k}]overlay=0:0:enable='between(t,{a:.2f},{b:.2f})'[v{k + 2}]"
    sh("ffmpeg", "-y", "-loglevel", "error", *vin, *overlays, "-i", str(audio), "-filter_complex", chain,
       "-map", f"[v{len(subs) + 1}]", "-map", f"{2 + len(subs)}:a", "-t", str(D), "-c:v", "libx264", "-crf", "20", "-preset", "medium",
       "-r", str(FPS), "-c:a", "aac", "-b:a", "160k", str(video))
    files.append(video)
    report.append({"id": sid, "src": s["src"], "dur": D, "speed": round(speed, 2), "src_dur": round(srcdur, 2)})
    print(sid, s["src"], f"{D:.1f}s", f"x{speed:.2f}", flush=True)

lst = work / "list.txt"; lst.write_text("".join(f"file '{f}'\n" for f in files))
out = work / "iterleaf-agent-demo.mp4"
sh("ffmpeg", "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", str(lst), "-c:v", "libx264", "-crf", "21", "-preset", "medium",
   "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", str(out))
total = sum(r["dur"] for r in report); live = sum(r["dur"] for r in report if r["src"] != "card")
(work / "report.json").write_text(json.dumps({"segments": report, "total": round(total, 1), "screen_recording_share": round(live / total, 3)}, ensure_ascii=False, indent=1))
print(f"영상: {out} · {total:.1f}초 · 실제 화면 녹화 비율 {live / total:.0%}")
