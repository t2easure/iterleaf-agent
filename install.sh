#!/bin/bash
# Iterleaf 설치·업데이트: 터미널에 한 줄 붙여 넣으면 된다.
#   curl -fsSL https://raw.githubusercontent.com/t2easure/Iterleaf/main/install.sh | bash
# 홈 폴더의 Iterleaf 에 받고(있으면 새 버전으로 덮어쓰되 내 데이터 data·notes 는 그대로), 바탕화면에 Iterleaf 앱 아이콘을 만든 뒤 앱을 켠다.
set -e
DIR="$HOME/Iterleaf"
echo "Iterleaf를 받는 중이에요…"
mkdir -p "$DIR"
curl -fsSL https://github.com/t2easure/Iterleaf/archive/refs/heads/main.tar.gz | tar -xzm --strip-components 1 -C "$DIR"  # -m: 받은 시각으로 표시해 새 버전이면 다시 빌드되게
chmod +x "$DIR/시작하기.command"
# 지금 받은 버전을 적어 둔다 (앱을 켤 때 GitHub와 비교해 바뀌었으면 자동으로 새 버전을 받는다)
mkdir -p "$DIR/.runtime"
curl -fsS --max-time 8 https://api.github.com/repos/t2easure/Iterleaf/commits/main 2>/dev/null | grep -m1 '"sha"' | sed 's/.*"sha": *"\([0-9a-f]*\)".*/\1/' > "$DIR/.runtime/version" || true
# 바탕화면 앱: Iterleaf 아이콘이 붙은 작은 앱(Iterleaf.app). 이 Mac에서 만든 것이라 경고 없이 열린다.
# 누르면 Iterleaf 로딩 화면이 뜨고, 서버는 터미널 없이 뒤에서 켜진다 (준비되면 로딩 화면이 앱으로 넘어간다).
APP="$HOME/Desktop/Iterleaf.app"
rm -rf "$APP" "$HOME/Desktop/Iterleaf 시작.command"
mkdir -p "$APP/Contents/MacOS" "$APP/Contents/Resources"
cp "$DIR/assets/Iterleaf.icns" "$APP/Contents/Resources/AppIcon.icns"
cat > "$APP/Contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>Iterleaf</string>
<key>CFBundleDisplayName</key><string>Iterleaf</string>
<key>CFBundleIdentifier</key><string>local.iterleaf.launcher</string>
<key>CFBundleExecutable</key><string>Iterleaf</string>
<key>CFBundleIconFile</key><string>AppIcon</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSUIElement</key><true/>
</dict></plist>
PLIST
cat > "$APP/Contents/MacOS/Iterleaf" <<LAUNCH
#!/bin/bash
cd "$DIR" || exit 1
open "$DIR/assets/loading.html"
# 이미 켜져 있으면 로딩 화면이 바로 앱으로 넘어간다. 아니면 뒤에서 켠다 (기록: .runtime/server.log)
curl -s -o /dev/null http://127.0.0.1:3000 || { mkdir -p .runtime; ITERLEAF_LAUNCHER=1 NO_OPEN=1 nohup bash "$DIR/시작하기.command" > .runtime/server.log 2>&1 & }
LAUNCH
chmod +x "$APP/Contents/MacOS/Iterleaf"
touch "$APP"
echo "설치했어요. 다음부터는 바탕화면의 'Iterleaf' 아이콘을 더블클릭하면 돼요."
exec bash "$DIR/시작하기.command" < /dev/tty
