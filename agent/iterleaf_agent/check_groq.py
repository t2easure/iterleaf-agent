"""Groq 연결·모델·호출 한도 점검. 최소 호출 1회만 보내고 키는 출력하지 않는다."""
import json, os, urllib.request, urllib.error
from .run import load_dotenv

MODEL = os.environ.get("GROQ_MODEL", "openai/gpt-oss-120b")


def call(path: str, body: dict | None = None):
    req = urllib.request.Request("https://api.groq.com/openai/v1" + path, method="POST" if body else "GET",
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": f"Bearer {os.environ['GROQ_API_KEY']}", "Content-Type": "application/json",
                                          "User-Agent": "iterleaf-agent-check"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, dict(r.headers), json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, dict(e.headers), e.read().decode()[:300]


if __name__ == "__main__":
    load_dotenv()
    if not os.environ.get("GROQ_API_KEY"):
        raise SystemExit("GROQ_API_KEY 없음: 환경 변수나 .env에 설정하세요")
    st, _, body = call("/models")
    ids = [m["id"] for m in body["data"]] if st == 200 else []
    print("models:", st, "| 대상 모델 목록에 있음:", MODEL in ids)
    st, h, body = call("/chat/completions", {"model": MODEL, "max_tokens": 16, "messages": [{"role": "user", "content": "ok라고만 답해"}]})
    print("chat:", st, body if st != 200 else body["choices"][0]["message"]["content"], "| usage:", body.get("usage") if st == 200 else None)
    for k, v in sorted(h.items()):
        if "ratelimit" in k.lower() or k.lower() == "retry-after":
            print(f"  {k}: {v}")
