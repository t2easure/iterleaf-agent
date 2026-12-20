# Iterleaf Agent

대학생 한 명의 시험 공부 일정을 돌보는 LangChain Deep Agents 에이전트. 새 사실이 생겼을 때만 개입하고, 일정 변경은 사용자 승인 뒤에만 적용한다.
(학습 플래너 Iterleaf에서 가져온 아이디어이며, 이 저장소는 가상 데이터만 쓴다.)

- 사용자: 선형대수·경제학원론 시험을 앞둔 학생. 목표·습관·하루 공부 상한을 가진 `profile`(바꾸면 판단과 일정이 달라짐)
- 입력: `data/events.json`의 로컬 이벤트 재생(부족 알림, 새 공지, 중복 알림, 잡담, 도움 안 되는 선택 자료)
- 판단: ① 사전 차단(중복·잡담·해결 건은 LLM 호출 없이 침묵) ② Deep Agent가 읽기 도구 4개로 원문을 읽고 **침묵**(`decide_no_action`)하거나 **항목별 우선순위**(`submit_priorities`)를 제출
- 일정: 우선순위를 코드(`allocate`)가 날짜별 시간으로 바꾼다. 시간이 모자라면 낮은 등급부터 부족분만 잘라내 "포기한 시간(분)"으로 보여 준다. 다른 과목 일정은 건드리지 않는다
- 통제: `apply_plan`만 쓰기 도구이고 `interrupt_on`으로 승인 전에는 실행되지 않음. 나중에·수정 요청·되돌리기 지원
- 기록: 이벤트마다 `runs/*.json`(게이트 판단, 실제 읽은 근거, 도구 호출, 우선순위, 포기 시간, 결정, `applied`/`final_response_ok`, 토큰, 전체 대화). LangSmith trace는 `LANGSMITH_TRACING=true`와 키로 자동
- 근거: 인용한 ref는 이번 실행에서 읽기 도구가 실제로 돌려준 것만 인정(읽은 출처가 있으면 `schedule` 외 출처 1개 이상 인용)
- 상한: 실행당 LLM 호출 `ITERLEAF_MAX_LLM_CALLS`(14), 최근 24시간 `ITERLEAF_DAILY_CAP`(90), 형식·근거 오류 재제출 2회. 한도 오류는 재시도하지 않고 기록하고 멈춘다

## 실행

```bash
uv venv --python 3.12 && uv pip install -r requirements.txt
export ITERLEAF_MODEL=groq:openai/gpt-oss-120b   # 키는 .env(gitignore) 또는 환경 변수 GROQ_API_KEY
.venv/bin/python -m iterleaf_agent.run reset
.venv/bin/python -m iterleaf_agent.run event e1                    # 터미널에서 승인/보류/수정 선택
.venv/bin/python -m iterleaf_agent.run event e1 --decisions hold   # 비대화 실행
.venv/bin/python -m iterleaf_agent.run event e2                    # 중복 -> 침묵
.venv/bin/python -m iterleaf_agent.run undo
.venv/bin/python -m iterleaf_agent.run event e1 --goal '선형대수 통과만' --habits '계산은 자신 있음;개념 이해가 약함'   # 개인화: 같은 상태, 다른 사용자
.venv/bin/python -m pytest -q                                      # 모델 없이 배선 점검(가짜 모델)
```

`--mock`은 대본 모델로 배선만 확인하는 옵션이며 제출용 실행 기록에 쓰지 않는다.

## 앱 연동 (메인 사용 방식)
- 화면은 원래 Iterleaf 앱(레포 루트, Next.js)이다. 이 폴더의 `iterleaf_agent.server`는 앱 옆에서 도는 판단 엔진 API(127.0.0.1:8765, 표준 라이브러리만)이고, 앱은 `/api/agent/*`로 요청을 넘긴다.
- 앱이 이벤트(시험 7일 이내 시간 부족, 최근 3일 안에 올라온 자료)를 스스로 감지해 지금 상태 스냅샷(앱이 계산한 일정·남은 시간·부족 시간·공부 가능 시간·기록·오답 노트·자료)과 함께 보낸다. 일정 규칙을 Python에서 다시 구현하지 않는다.
- 제안은 오늘 화면의 Agent 카드에 뜬다: 변경 내용 확인(기존 '바뀐 일정' 비교 창), 포기하는 시간, 근거 원문, 우선순위와 이유, 시험 전날 요약, 승인 / 수정 요청 / 나중에. 승인하면 앱의 'AI 일정'(`savedPlan.ai`)으로 반영되어 기존 되돌리기를 그대로 쓴다.
- 처리한 이벤트 기록(중복 침묵)과 목표·습관은 `agent/data/live/`에 남는다(gitignore).

## 모델 선택
- 제출용 실행: `groq:openai/gpt-oss-120b`(무료 한도, `runs/` 기록). 다른 `provider:model` 문자열(openai, anthropic 등)도 그대로 쓸 수 있다.
- 개발·디버깅용(선택): `claude-cli:haiku`는 Claude Code 구독으로 `claude -p`를 호출하는 어댑터다. `ANTHROPIC_API_KEY`는 자식 프로세스에서 제거하고 Claude의 기본 도구와 외부 MCP는 끈다. 기록은 `runs/dev/`에 따로 쌓인다. 설치돼 있지 않아도 제출물은 동작한다.

## 알려진 한계
- 근거 확인은 "읽은 ref를 인용했는지"까지다. 요약 문장이 원문과 일치하는지는 검증하지 않는다.
- 코드는 우선순위를 일정으로 바꿀 뿐 예상 시간(estHours)을 바꾸지 못한다.
- 이벤트는 로컬 재생이며 실시간 연동은 없다. 개인화·LLM 침묵 판단의 실제 동작은 실제 LLM 실행 기록으로만 확인한다(`--mock`은 배선 점검용).
