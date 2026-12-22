# 실행 기록 안내

- `submission/`: 제출용 실행 기록 11건. 가상 시연 데이터로만 만들었다. Skills·Memory 구조로 바꾸기 전에 받은 실제 LLM 실행이다.
  - 행동: `W1-001`, `W2-001`(승인 후 반영) / 되돌림: `W1-002`, `W2-002`
  - 침묵(Agent가 판단): `007`, `013`, `014`, `015` / 보류: `017`
  - 실패: `010`(검증 실패), `016`(오류)
- 기록에는 `outcome`, `applied`(실제 적용 여부), `final_response_ok`(마무리 응답 성공 여부), `reads`(실제 읽은 근거), `evidence`, `priorities`, `cuts`, `usage`(토큰), `trace`(전체 대화), `provider`, `purpose`(final/dev)가 있다. Skills·Memory 구조의 기록에는 `skills_used`(대화에 들어간 Skill)도 남는다.
- 새 실행 기록은 git에 올리지 않는다(`.gitignore`의 `agent/runs/*`). 실제 사용 기록의 `trace`에는 공부 기록·오답·자료 본문·목표가 들어가기 때문이다.
- 실행하면 이 폴더에 쌓인다: API 모델 기록은 `runs/`, Claude CLI·대본 모델 기록은 `runs/dev/`, 시연 모드 기록은 `runs/demo/`, LLM 호출 원장은 `api_ledger.jsonl`(최근 24시간 합이 한도를 넘으면 호출하지 않는다). 평가 결과 요약은 `agent/eval/results/`에 쌓인다.
- 지난 제안에 대한 반응(past feedback)은 같은 데이터 폴더의 제출용 기록만 참고한다. 대본 모델·개발 기록은 판단에 섞이지 않는다.
