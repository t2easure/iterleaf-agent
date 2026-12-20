#!/bin/bash
# Iterleaf 시작하기: 더블클릭하면 필요한 것을 앱 폴더 안에만 설치하고, 앱을 띄운 뒤 브라우저를 연다.
# 처음 한 번은 5~10분 걸린다. 다음부터는 몇 초. 이 창을 닫으면 앱이 꺼진다.
cd "$(dirname "$0")" || exit 1
APP="$PWD"; RT="$APP/.runtime"; export PORT=${PORT:-3000}; URL="http://127.0.0.1:$PORT"
say() { printf "\n\033[1m%s\033[0m\n" "$1"; }
fail() { printf "\n\033[31m%s\033[0m\n" "$1"; echo "이 창을 캡처해서 만든 사람에게 보내 주세요."; read -r -p "엔터를 누르면 닫혀요." _; exit 1; }

# 이미 켜져 있으면 브라우저만 연다
if curl -s -o /dev/null "$URL"; then [ -z "$NO_OPEN" ] && open "$URL"; exit 0; fi

# 0) 새 버전 받기: 설치 한 줄로 받은 폴더면(개발용 git 폴더가 아니면) GitHub의 최신 버전과 비교해 바뀌었으면 받는다.
#    내 데이터(data·notes)와 설치된 도구(.runtime·node_modules)는 그대로 둔다. 인터넷이 없으면 건너뛴다.
if [ ! -d .git ] && [ -z "$NO_UPDATE" ]; then
  LATEST=$(curl -fsS --max-time 8 https://api.github.com/repos/t2easure/Iterleaf/commits/main 2>/dev/null | grep -m1 '"sha"' | sed 's/.*"sha": *"\([0-9a-f]*\)".*/\1/')
  CUR=$(cat .runtime/version 2>/dev/null)
  if [ -n "$LATEST" ] && [ "$LATEST" != "$CUR" ]; then
    say "새 버전을 받는 중이에요"
    LOCK=$(shasum package-lock.json 2>/dev/null)
    TMP=$(mktemp -d)
    if curl -fsSL --max-time 120 https://github.com/t2easure/Iterleaf/archive/refs/heads/main.tar.gz | tar -xzm --strip-components 1 -C "$TMP"; then
      # 지금 돌고 있는 이 스크립트는 덮어쓰지 않고 이름 바꾸기로 교체한 뒤, 새 스크립트로 다시 시작한다
      rsync -a --exclude "시작하기.command" "$TMP/" "$APP/" && mv -f "$TMP/시작하기.command" "$APP/시작하기.command" && chmod +x "$APP/시작하기.command"
      mkdir -p .runtime && echo "$LATEST" > .runtime/version
      [ "$LOCK" != "$(shasum package-lock.json)" ] && rm -rf node_modules/next  # 부품 목록이 바뀌었으면 다시 설치
      rm -rf "$TMP"
      exec env NO_UPDATE=1 bash "$APP/시작하기.command"
    fi
    rm -rf "$TMP"
  fi
fi

# 바탕화면 아이콘이 예전 방식(터미널을 띄움)이면 터미널 없이 뒤에서 켜는 방식으로 바꾼다
L="$HOME/Desktop/Iterleaf.app/Contents/MacOS/Iterleaf"
if [ -f "$L" ] && grep -q "open -a Terminal" "$L" && grep -qF "$APP/" "$L"; then
  cat > "$L" <<LAUNCH
#!/bin/bash
cd "$APP" || exit 1
open "$APP/assets/loading.html"
curl -s -o /dev/null http://127.0.0.1:3000 || { mkdir -p .runtime; ITERLEAF_LAUNCHER=1 NO_OPEN=1 nohup bash "$APP/시작하기.command" > .runtime/server.log 2>&1 & }
LAUNCH
fi

# 1) Node.js (앱을 돌리는 프로그램): 앱 폴더 안 .runtime 에만 받는다
if [ ! -x "$RT/node/bin/node" ]; then
  say "1/4 앱 실행에 필요한 Node.js를 받는 중이에요"
  ARCH=$([ "$(uname -m)" = "arm64" ] && echo arm64 || echo x64)
  BASE="https://nodejs.org/dist/latest-v24.x"
  LINE=$(curl -fsSL "$BASE/SHASUMS256.txt" | grep "darwin-$ARCH.tar.gz$") || fail "Node.js 정보를 받지 못했어요. 인터넷 연결을 확인해 주세요."
  SUM=${LINE%% *}; FILE=${LINE##* }
  mkdir -p "$RT" && curl -fL --progress-bar "$BASE/$FILE" -o "$RT/node.tgz" || fail "Node.js를 받지 못했어요."
  [ "$(shasum -a 256 "$RT/node.tgz" | cut -d' ' -f1)" = "$SUM" ] || fail "받은 파일이 손상됐어요. 다시 실행해 주세요."
  rm -rf "$RT/node" && mkdir -p "$RT/node" && tar -xzf "$RT/node.tgz" -C "$RT/node" --strip-components 1 && rm "$RT/node.tgz" || fail "Node.js 압축을 풀지 못했어요."
fi
export PATH="$RT/node/bin:$PATH"

# 2) 앱 부품과 Codex(ChatGPT 연결 프로그램)
# 인터넷이 잠깐 끊겨도(ECONNRESET 등) 바로 멈추지 않게: npm 자체 재시도 + 통째로 세 번까지 다시
NPM_NET="--fetch-retries=5 --fetch-retry-mintimeout=5000 --fetch-retry-maxtimeout=60000"
retry() { for n in 1 2 3; do "$@" && return 0; [ $n -lt 3 ] && { echo "   인터넷이 잠깐 끊긴 것 같아요. 10초 뒤 다시 시도해요 ($n/3)"; sleep 10; }; done; return 1; }
NET_HINT="와이파이를 확인하고, 바탕화면의 Iterleaf 아이콘(또는 같은 설치 명령)을 다시 실행해 주세요. 받은 부분은 이어서 받아요."
if [ ! -d node_modules/next ]; then
  say "2/4 앱 부품을 설치하는 중이에요"
  retry npm ci --no-audit --no-fund $NPM_NET || fail "앱 부품을 설치하지 못했어요. $NET_HINT"
fi
if [ ! -x node_modules/.bin/codex ]; then
  say "   ChatGPT 연결 프로그램(Codex)을 설치하는 중이에요"
  retry npm i --no-save --no-audit --no-fund $NPM_NET @openai/codex || fail "Codex를 설치하지 못했어요. $NET_HINT"
fi
# 처음이고 Claude Code가 없으면 ChatGPT(Codex)를 기본으로
if [ ! -f data/ai.json ] && ! command -v claude >/dev/null; then mkdir -p data && echo '{"provider":"codex"}' > data/ai.json; fi

# 3) 앱 만들기 (처음 한 번, 또는 코드가 바뀌었을 때)
if [ ! -f .next/BUILD_ID ] || [ -n "$(find app components lib package.json -newer .next/BUILD_ID -print -quit)" ]; then
  say "3/4 앱을 준비하는 중이에요 (1~2분)"
  rm -rf .next/cache # 빌드 캐시가 옛 CSS를 남기는 일이 있어 새 버전은 처음부터 만든다
  npx next build || fail "앱을 준비하지 못했어요."
fi

# 4) 켜고 브라우저 열기
say "4/4 앱을 켜는 중이에요"
npx next start -H 127.0.0.1 -p $PORT &
PID=$!
trap 'kill $PID 2>/dev/null' EXIT
for _ in $(seq 1 60); do curl -s -o /dev/null "$URL" && break; sleep 1; done
[ -z "$NO_OPEN" ] && open "$URL"
say "앱이 켜졌어요: $URL"
echo "이 창을 닫으면 앱이 꺼져요. 공부하는 동안은 열어 두세요(최소화해도 괜찮아요)."
wait $PID
