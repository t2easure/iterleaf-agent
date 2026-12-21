// 시연 모드: 실제 공부 데이터와 완전히 분리된 앱(3100)과 Agent(8766)를 함께 띄운다.
//   앱 데이터: .demo/app  ·  Agent 상태: agent/data/demo-live  ·  브라우저 저장소도 포트가 달라 따로 쓴다
// 실행 기록(agent/runs)은 실제 모드와 함께 쌓인다(모델·용도 표시로 구분).
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
const root = path.dirname(path.dirname(new URL(import.meta.url).pathname));
const env = { ...process.env, ITERLEAF_DATA_DIR: path.join(root, ".demo", "app"), ITERLEAF_AGENT_URL: "http://127.0.0.1:8766", NEXT_PUBLIC_ITERLEAF_DEMO: "1" };
// --prod: 개발 서버 대신 Production Build로 띄운다(시연 표시가 빌드에 들어가므로 이 빌드는 시연 전용)
const prod = process.argv.includes("--prod");
if (prod && spawnSync("npx", ["next", "build"], { cwd: root, stdio: "inherit", env }).status !== 0) process.exit(1);
const kids = [
  spawn(path.join(root, "agent/.venv/bin/python"), ["-m", "iterleaf_agent.server", "--port", "8766"], { cwd: path.join(root, "agent"), stdio: "inherit", env: { ...env, ITERLEAF_DATA: path.join(root, "agent/data/demo-live"), ITERLEAF_APP_FILES: path.join(root, ".demo", "app", "files"), ITERLEAF_RUNS: path.join(root, "agent/runs/demo") } }),
  spawn("npx", ["next", prod ? "start" : "dev", "-H", "127.0.0.1", "-p", "3100"], { cwd: root, stdio: "inherit", env }),
];
console.log("시연 모드: http://127.0.0.1:3100 (실제 데이터와 분리)");
const stop = () => { kids.forEach((k) => k.kill()); process.exit(0); };
process.on("SIGINT", stop); process.on("SIGTERM", stop);
kids.forEach((k) => k.on("exit", stop));
