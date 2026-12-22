# Iterleaf Agent

대학생 한 명의 시험 공부 일정을 돌보는 LangChain Deep Agents 에이전트. 새 사실이 생겼을 때만 개입하고, 일정 변경은 사용자 승인 뒤에만 적용한다.
(학습 플래너 Iterleaf에서 가져온 아이디어이며, 이 저장소는 가상 데이터만 쓴다.)

- 사용자: 선형대수·경제학원론 시험을 앞둔 학생. 목표·습관·하루 공부 상한을 가진 `profile`(바꾸면 판단과 일정이 달라짐)
- 입력: `data/events.json`의 로컬 이벤트 재생(부족 알림, 새 공지, 중복 알림, 잡담, 도움 안 되는 선택 자료)
- 판단: ① 사전 차단(중복·잡담·해결 건은 LLM 호출 없이 침묵) ② Deep Agent가 읽기 도구 6개로 원문을 읽고 **침묵**(`decide_no_action`), **항목별 우선순위**(`submit_priorities`), **오답 복습**(`propose_review`) 중 하나를 고른다. 개입할 때는 관련성·새 정보·시급성·유용성(`why_now`)을 남긴다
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
- 화면은 원래 Iterleaf 앱(레포 루트, Next.js)이다. `iterleaf_agent.server`는 앱 옆에서 도는 판단 엔진 API(127.0.0.1, 표준 라이브러리만)이고 앱은 `/api/agent/*`로 넘긴다.
- 사건 감지(`lib/agent.ts`의 `detectEvents`, 앱을 열어 둔 동안): 시험 전날 남은 오답, 시험 7일 이내 시간 부족(30분 단위 부족 구간이 키), 반복 오답(미해결 2개 이상), 예상보다 느린 공부(속도 보정 1.2배 이상), 최근 3일 새 자료. 같은 과목의 일은 묶어서 한 번에 판단한다.
- 앱은 지금 상태 스냅샷(앱이 계산한 일정·남은 시간·부족 시간·공부 가능 시간·기록·오답·자료 목록)과 `learnerTraits`(기록에서 계산한 특성과 그 근거)를 보낸다. PDF 본문은 원래 앱의 추출 기능(`/api/agent-text`)으로 `data/files/<id>.txt`를 만들어 두고, Agent가 `read_material`로 관련 쪽만 읽는다.
- Agent 도구: 읽기 `get_schedule`, `get_learner_profile`(직접 입력 / 관찰 특성 / 기억 / 지난 반응을 구분), `get_materials`, `read_material`, `get_wrong_answers`, `get_study_log` · 판단 `decide_no_action`, `submit_priorities`, `propose_review` · 반영 `apply_plan`(승인 게이트). 근거는 이번 실행에서 실제로 읽은 것만 인용할 수 있다. 적용·침묵 뒤 마무리 LLM 호출은 없다(`return_direct`).
- 승인: 서버가 받은 뒤에만 앱에 반영. 일정은 '이번 시험 제외'(`Task.excluded`, 시험일이 바뀌면 무효) + 기존 'AI 일정'(`savedPlan.ai`), 복습은 오답을 오늘의 복습에 올린다. 되돌리기·다른 일정 변경·반영 실패는 각각 `reverted`/`superseded`/`apply_failed`로 기록되고 같은 일은 6시간 뒤 다시 확인한다.
- 기억(`agent/data/live/memory.json`): 수정 요청을 보낼 때 사용자가 범위(이번 시험 / 이 과목 / 항상)를 골라 저장하며 Agent 시트에서 지울 수 있다. 처리한 사건·목표·기억은 gitignore 대상이다.
- 시연 모드(`npm run demo`): 앱 데이터 `.demo/app`, Agent 상태 `agent/data/demo-live`, 포트 3100/8766. 실제 데이터와 섞이지 않는다.

## 모델 선택
- 제출용 실행: `groq:openai/gpt-oss-120b`(무료 한도, `runs/` 기록). 다른 `provider:model` 문자열(openai, anthropic 등)도 그대로 쓸 수 있다.
- 개발·디버깅용(선택, `ITERLEAF_ALLOW_CLAUDE_CLI=1`일 때만 목록에 보임): `claude-cli:haiku`는 Claude Code 구독으로 `claude -p`를 호출하는 어댑터다. `ANTHROPIC_API_KEY`는 자식 프로세스에서 제거하고 Claude의 기본 도구와 외부 MCP는 끈다. 기록은 `runs/dev/`에 따로 쌓인다. 설치돼 있지 않아도 제출물은 동작한다.

## Agent 구조 (Deep Agents)
한 번의 실행은 이렇게 조립된다(`iterleaf_agent/agent.py`).

1. 앱이 감지한 사건 종류로 코드가 Skill을 고른다(`tools.event_skills`). 함께 생긴 일의 Skill, 단원 상태표가 있을 때의 해석 Skill도 여기서 정한다. 첫 요청의 `pinned_skills`로 넘기면 Deep Agents가 그 `SKILL.md` 본문을 대화에 붙인다.
2. 학생의 목표·습관·적용되는 저장된 요청을 앱 데이터에서 글로 만들어 Memory 파일(`/memories/AGENTS.md`)로 올린다(`tools.memory_markdown`). 읽기 전용이고, 실행마다 새로 만든다.
3. Backend는 `CompositeBackend`다. `/skills`는 저장소의 `skills/` 폴더, 나머지(Memory, 실행 중 정보)는 실행 상태다. 모델에게 파일 도구는 주지 않고, 권한은 Skill·Memory 읽기 말고 모두 거부다.
4. 오답 복습 제안(`propose_review`)과 맞춤 학습 점검(`propose_test`) 도구는 Skill의 `include_tools`에 적힌 상황에서만 모델에 보인다.
5. `apply_plan` 직전에 멈춘다(`interrupt_on`). 승인과 수정 요청은 같은 대화를 재개하고, 수정 요청 때는 `revision-request` Skill을 붙인다. 보류는 재개하지 않는다.

실행 기록의 `skills_used`에 그 실행의 대화에 들어간 Skill이 남는다.

## 알려진 한계
- 근거 확인은 "읽은 ref를 인용했는지"까지다. 요약 문장이 원문과 일치하는지는 검증하지 않는다.
- 코드는 우선순위를 일정으로 바꿀 뿐 예상 시간(estHours)을 바꾸지 못한다.
- 이벤트는 로컬 재생이며 실시간 연동은 없다. 개인화·LLM 침묵 판단의 실제 동작은 실제 LLM 실행 기록으로만 확인한다(`--mock`은 배선 점검용).
