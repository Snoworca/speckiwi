# kiwi code-placement v1.0.0

코드를 어느 파일에 둘지와 파일 크기를 정하는 SSOT (FR-FLOW-249). 코드를 쓰거나 고치는 스킬은 코드를 쓰기 전과 쓴 뒤에 이 문서를 따르고, 이 문서를 경로로 인용하며 규칙을 다시 적지 않는다. 코드 줄 한도는 MCP `get_work_mode` 응답의 `codeLineLimit` 이다(MCP 가 없으면 CLI `speckiwi code-size limit --json`, 값이 없으면 800, IR-CLI-131). 한도와 pre-commit 크기 게이트 스위치는 MCP `set_code_size` 나 CLI `speckiwi code-size limit <n>` · `speckiwi code-size gate on|off` 로 바꾸며, 에이전트는 사용자가 요청할 때만 바꾼다.

## 1. 쓰기 전 (before)

- 새 책임마다 넣을 곳을 정해 작업 보고에 적는다: 확장할 기존 파일이나 만들 새 파일, 그렇게 정한 이유, 재사용하려고 살펴본 기존 모듈과 그 줄 수.
- 줄 수가 이미 한도를 넘은 파일은 확장하지 않는다. 새 책임은 새 파일에 두고, 그 파일에 이미 있는 심볼은 옮기지 않는다.
- 한도를 넘은 기존 파일은 보고에 적기만 하고 쪼개지 않는다. 쪼개는 일은 요청 범위 밖의 변경이다.
- 줄 수는 빈 줄과 주석을 포함한 전체 줄 수로 본다. 전체 줄 수는 코드 줄 수의 상한이므로, 이 판단은 안전한 쪽으로 기운다.

## 2. 쓴 뒤 (after)

- 변경을 마치면 run 의 기준 커밋을 `--base` 로 주고 `speckiwi code-size check` 를 돌린다(MCP `check_code_size`). 기준 커밋을 따로 잡지 않는 run 은 `HEAD` 를 쓴다.
- `violated` 는 통과를 막는 finding 이고, 그 명령 출력이 증거다. 고칠 때는 1절대로 새 책임을 새 파일로 옮긴다.
- `incomplete` 는 세지 못한 파일(`unchecked`)과 함께 보고에 적는다.
- 커밋 전 크기 게이트 스위치(`Size Gate`, IR-CLI-131)는 pre-commit 훅만 켜고 끈다. 이 검사는 스위치와 관계없이 돈다.
