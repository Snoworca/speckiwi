---
name: kiwi-pm
description: "요구 ID 집합(--req-filter, 없으면 활성 target 의 열린 작업 후보를 확인받는다)을 입력으로 받아 — SDS 는 사용자가 --sds <path>(별칭 SDS_PATH=)로 줄 때만 쓴다 — 그 작업을 격리된 Agent 서브에이전트(kiwi-coder) 실행 하나로 구현시키는 runner v0.1 — 호출 하나 = kiwi-coder 실행 하나. 3상태 프로토콜(TASK_DONE / NEEDS_USER / FAILED) 로 메인 세션과 대화하며, 부팅 시 Stability lifecycle gate(evolving/stable 만 진행 — --sds 면 speckiwi sds check 도), 종료 시 요구 집합 중 테스트 충분성 gap 이 없는 요구의 implemented 승급 + add_completed_work(req-summary — --sds 면 sds-summary), doculight MCP 가용 시 보고서 표시, 단독 실행이면 끝에서 항상 kiwi-review-fix-loop 로 넘긴다. --auto 시 severity 가드레일(clarification 자동 / business-decision 서브에이전트 자동 결정 — confidence ≥ 0.7 미만 시 critical 격상 / rollback-confirmation 자동승인, SSOT `_shared/kiwi/auto-option.md` §4). `--model <name>` 로 kiwi-coder 검증 서브에이전트 모델 지정 전파. --resume 재개 가능. 트리거 — SDS 구현, SDS 돌려, kiwi pm, kiwi 코더 실행, 자동 코딩 실행, sds 실행, coder runner. 범위 외 — SRS/feasibility/SDS 작성 스킬 호출 안 함(`--sds` 실행의 §6.4.1 `kiwi-sds --close` 마감 호출만 예외), /snoworca-* 호출 절대 금지."
---
> Kiwi MCP rule: normal target-scoped SRS reads and writes (status, stability, criteria, evidence, trace links, completed work) require working `speckiwi mcp`. CLI is diagnostic/remediation only, except one worktree case outside orchestrator runs (root instructions, Per-call workspace root item 4).
# kiwi-pm v0.1

> Working root (root instructions, Per-call workspace root item 4): at start run `git branch --show-current` in the working directory, and do not declare when it prints a branch under `kiwi/orch/` (an orchestrator run's lane branch `kiwi/orch/{run_id}/{laneId}` or integration branch `kiwi/orch/{run_id}/integration`, which keeps its own rule), prints nothing (detached HEAD) or fails. Otherwise pass `workspace.root` of `speckiwi doctor --json` run there to MCP `declare_working_root`. A server answering without that tool predates 5.12.2: stop, tell the user, and ask them to restart the session or reconnect MCP when `mcpWorkspace.packageVersion` differs from `speckiwi --version` (root instructions, tool check item 4); never use read tools' `workspaceRoot` instead. When it answers `matched: false`, do every SRS read and write and every run-record call of this run with the `speckiwi` CLI run with that checkout as its working directory, never pointed at it with `--root`: read each `--json` answer both at its top level and inside `value`, because the shape differs by command, use `check-ac` or `uncheck-ac` for `check_acceptance_criteria` and `--format` for the `projection` of `list_requirements`, and skip the `--sds` close-out (`kiwi-sds --close`) and report it skipped. Declare again before calling a sub-skill and right before the final SRS writes (the kiwi-pm T-final writes, the kiwi-coder SRS mutations, the `--close-reqs` promotion), and report that the fence stays on until the session ends. Take other worktrees one run at a time, each with that worktree as working directory so the steps above apply, as a session holds one declaration.

요구 ID 집합(`--req-filter`)을 입력으로 받아 — 사용자가 `--sds <path>` 로 SDS 를 주면 그 SDS 를 — 격리된 `Agent` 서브에이전트(`kiwi-coder`) 실행 하나로 구현시키는 runner. 호출 하나가 실행 단위다 — PM 은 요구 집합이나 SDS 를 나누거나 합치지 않는다.

PM 자체는 read-only orchestrator 에 가깝다 — 구현/TDD/회귀/MCP mutation 4종 중 3종은 자식 `kiwi-coder` 전권. PM 은 부팅 시 요구 집합을 확정하고(`--sds` 면 `check_sds` 로 SDS 를 검사하고) speckiwi read(요구 집합 실행은 요구마다 `get_requirement`)로 Stability lifecycle gate 적용하고, 실행이 끝나면 T-final 단계에서 `update_status("implemented")` + `add_completed_work(req-summary)`(`--sds` 면 `add_completed_work(sds-summary)`) 2종 mutation 으로 마무리한다. 보고서는 `Agent` 가용 시 doculight MCP `open_markdown` 으로 표시.

---

## Workflow 도구 정책

pipeline 이벤트 기록의 **정상 경로**는 MCP `workflow_pipeline_emit` 이며, 동일 기능의 `speckiwi workflow pipeline-emit` CLI 도 같은 자리에 기록한다. `_shared/kiwi/pipeline-event.md` §5.1 의 손으로 짠 bash append 는 그 도구를 쓸 수 없을 때의 **degraded 폴백**이고 그대로 남는다 — 이벤트가 놓이는 자리는 같은 문서 §1 의 위치 규칙(git 루트 → `./kiwi` → `$HOME/.kiwi`)이 정하며, 도구 경로도 그 자리를 바꾸지 않는다. degraded 로 내려간 실행은 도구 진단·산출물 경로·active target 을 사용자 보고에 함께 남긴다.

세션 상태 조회의 정상 경로도 같다 — `--resume` 이 읽는 `pm-state.json` 은 MCP `workflow_session_status` 로 읽고, 실행 기록 `worklog.jsonl` 은 `workflow_worklog_tail` 로 조회한다. 파일을 직접 읽는 것은 같은 degraded 폴백이다.

---

## 핵심 규칙 — 컴팩션 뒤에도 남는 실행 규칙 (FR-FLOW-223)

- **요구는 ID 로 읽는다** — `--req-filter` 의 요구는 하나씩 `get_requirement` 로 읽는다. 그 요구가 어느 target 에 있든 읽고, 활성 target 에 없다는 이유로 빼지 않는다 (§1.1).
- **테스트 커밋이 먼저다** — `--commit-lane-work` 로 커밋할 때 요구마다 테스트 커밋이 구현 커밋보다 앞선다. 두 커밋 모두 `REQ: <요구 ID>` 와 `Commit-Kind: test` · `Commit-Kind: implementation` trailer 를 싣는다 (§1.5).

---

## 0. 공통 규약 (SSOT)

| 키 | 규칙 |
|---|---|
| §0.1 | **TDD 강제 위임**. PM 은 TDD 게이트 직접 호출 안 함 — kiwi-coder §0.1/§0.G1 가 자체 처리. 자식이 요구 집합(`--sds` 면 SDS)의 TDD 사이클(test → red → impl → green) 책임 |
| §0.2 | **작업 입력 SSOT**. 기본 입력은 요구 ID 집합이다(`--req-filter <REQ-ID,...>`, 없으면 활성 target 의 열린 작업 후보 — §1.1). SDS 는 사용자가 `--sds <path>`(별칭 `SDS_PATH=<path>`)로 주거나 말로 요청할 때만 쓴다 — opt-in 이 없으면 SDS 를 쓰지 않고 SDS 로 구현하지도 않는다. `docs/sds/` 에 SDS 가 있다는 것만으로는 요청이 아니다(§1.1). SDS 를 받으면 그것은 `/kiwi-sds` 가 합의한 lite SDS 한 파일이다 — `docs/sds/<sds-id>.sds.md`, `Profile = lite`, Status `agreed`, `speckiwi sds check` error 0. 문법과 진단 코드는 `docs/rule/SDS-MD-Rules-v2.6.0.md` §9 가 정본이며 본 스킬에 다시 적지 않는다. 위반 시 §7.1 입력 무결성 게이트 차단. PM 도 자식도 SDS 를 고치지 않는다 — 설계가 틀렸으면 NEEDS_USER 로 올린다 |
| §0.3 | **`/snoworca-*` 호출 절대 금지** + `_shared/snoworca/` 모듈 import 절대 금지. snoworca-pm 의 로직만 차용했으며 실행은 본 스킬 내부에서 직접 수행. kiwi-* 시리즈 독립 운영 원칙 |
| §0.4 | **검증은 서브에이전트**. 판단이 끼는 모든 작업은 `Agent` 서브에이전트로 위임 (CLAUDE.md §5). 자기검증 금지. SDS 의 결정적 검사는 `speckiwi sds check` 가 한다 |
| §0.5 | **메인 세션의 직접 파일 수정 금지** — PM 은 코드 파일도 SDS 도 수정하지 않고, 자기 상태 파일(`pm-state.json` · `pm.lock` · `reports/`)만 쓴다. PM 은 자동 commit 하지 않는다 — `--commit-lane-work` 를 명시한 오케스트레이션 실행이 그 **유일한 예외**다 (§1.5) |
| §0.6 | **Mock 검출은 kiwi-coder 책임** (kiwi-coder §0.6). PM 은 무대응 |
| §0.7 | **실행 단위 = 호출 하나 = kiwi-coder 실행 하나**. 기본은 요구 ID 집합 하나, `--sds` 면 SDS 하나다. PM 은 집합이나 SDS 를 나누거나 합치지 않는다 — 한 실행에 너무 큰 SDS 는 `/kiwi-sds` 가 여러 SDS 로 나눈다 (kiwi-coder §0.15 정합) |
| §0.8 | **사용자 확인 의무** — 다음 시점에 `AskUserQuestion` 강제: ① lifecycle gate 차단 (§4) ② NEEDS_USER severity=business-decision (§5.1) ③ T-final mutation 제안 승인 (§6.2) — `--review-hop-owned-by-parent` 로 불린 실행은 묻지 않고 §6.2 의 승급 규칙(FR-FLOW-194 AC-7, `--sds` 면 AC-9)대로 승급한다 ④ MCP 미가용 시 진행 동의 ⑤ `--sds` 실행의 SDS SHA256 mismatch on `--resume` (§5.4) |
| §0.9 | **외부 모듈 영향 처리는 kiwi-coder 책임** (kiwi-coder §0.G2). 자식이 `NEEDS_USER + severity=business-decision` 으로 PM 에 버블업하면 §5 가드레일 적용 |
| §0.10 | **CLAUDE.md §6 시그니처 금지** + **§7 변경 이력 금지**. 본 스킬 본문에 `## 변경 이력` / `## Changelog` / `### v0.x.y` 섹션 없음 — git history 가 SSOT. 커밋 메시지·코드 주석·산출물 어디에도 AI 식별 정보 금지 |
| §0.11 | **`.kiwi/sessions/{run_id}/pm-state.json` 영속 의무**. 실행 종료 / NEEDS_USER 버블업 / FAILED / `--resume` 진입 / lifecycle gate 평가 직후 SAVE_STATE. 손상 시 `.bak` 복구 (§7.2) |
| §0.12 | **MCP 호출 분담 + 시그니처 SSOT** — speckiwi MCP 실제 schema 기준. PM 호출 2종: (a) `update_status(id, status)` — T-final 조건부 implemented 승급, dryRun 옵션 없음. (b) `add_completed_work(date, summary, [requirementIds, target, scope, reportPaths, allowIncomplete, dryRun])` — T-final sds-summary, sds_id 같은 임의 필드는 summary 텍스트에 인코딩. read 4종: `get_active_target` / `get_requirement` / `list_requirements` / `check_sds`. 자식 kiwi-coder 4종 mutation: `add_trace_link(id, type, reference, relation)` / `add_verification_evidence(id, type, reference, [covers, notes])` / `update_status(id, status="in_progress")` / `add_completed_work(date, summary, ...)`. doculight MCP: `open_markdown` / `update_markdown` (§6.3) |
| §0.13 | **회귀 테스트는 kiwi-coder §0.13 책임**. PM 은 별도 회귀 호출 안 함. 종합 통합 테스트가 필요하면 사용자에게 별도 안내 |
| §0.14 | **세션 id SSOT**. SDS 없는 실행의 `run_id` 는 `--run-id <id>`, 없으면 `<target>-<정렬한 REQ ID 의 sha256 앞 8 hex>`. `<target>` 은 활성 target 의 이름이고, 활성 target 이 없으면 `none` 이다(`--req-filter` 실행은 활성 target 없이도 돈다). 그 `run_id` 의 세션이 있고 끝나지 않았으면 이어서 돌고, 끝났으면 다음 빈 접미사 `<run_id>-2`, `-3`, … 를 쓴다. `--sds` 면 `run_id` = sds-id(SDS 파일 이름에서 `.sds.md` 를 뺀 값) — work-order 와 세션 해석기가 sds-id 로 세션을 찾는다. `--sds` 와 `--req-filter` 를 함께 주면 `run_id` 는 `<sds-id>-<정렬한 REQ ID 의 sha256 앞 8 hex>` 다 — 같은 SDS 에 다른 요구를 준 두 실행은 다른 run 이다. SDS 없는 실행에는 SDS sha pin 도 `sha-mismatch-on-resume` 의 SDS 경우도 없다. `run_id` = `[a-z0-9.-]{4,128}` — 벗어나면 §7.1 차단. 이 정규식은 **세션 식별자** 전용이며 **이벤트 emit 키**에는 **적용하지 않는다** — 재진입 emit 키 `{run_id}#r{n}` 는 다른 id 공간이다(`pipeline-event.md` §5.4) |
| §0.15 | **spawn 모드 단일** — `Agent` 도구만. 자식 모델 = 현재 세션 모델 (또는 `--model <name>` 로 kiwi-coder 검증 서브에이전트 모델 override). snoworca-pm 의 `--headless` (claude CLI subprocess) 폐기. `Skill` 도구 직접 호출 금지 (메인 컨텍스트 격리가 PM 본질 가치). 본 결정의 영향 — T1/T2/T3 forbidden_patterns 게이트 / ENV_WHITELIST / sentinel parser / process group / Python self-heal hook 모두 불필요해져 제거 |
| §0.16 | **`--auto` 옵션 SSOT**. 본 스킬은 `_shared/kiwi/auto-option.md` v1.0 을 따른다. 본 스킬의 severity enum 은 4종 (`clarification` / `business-decision` / `rollback-confirmation` / `critical`) 이며 §3.5 에 정의되고 §5.1 에서 유지되며, SSOT §4 severity 분기 정책의 정확한 mapping 대상이다. 넷째 값 `critical` 은 자식이 자기 `critical_gates[]` 로 선언한 게이트의 버블업을 표현하며 `--auto` 무관 항상 HALT 다 (§0.G7 자식 선언 승계) (SSOT §11 마이그레이션 표 참조: 기존 business-decision HALT 중 비가역/외부영향 큰 항목은 본 §0.G7 critical_gates 로 인라인). 본 스킬의 `critical_gates[]` 는 §0.G7 (아래) 참조 |
| §0.17 | **`--mini` / `--loops N` 옵션 SSOT**. 본 스킬은 `_shared/kiwi/loop-option.md` v1.0 을 따른다. `--mini` = 검증-개선 루프 라운드 상한 3, `--loops N` = 라운드 상한 N(정수 ≥1). 동시 지정 시 **`--loops` 우선(경고)**. `--max` 와 직교(조합). 상한 도달 시 잔여 finding 보고(안전 게이트 불우회) |
| §0.18 참고 | `--mini`/`--loops N` 는 kiwi-coder 자식 spawn 과 §6.4 hand-off 에 전파 (loop-option.md §6) |

### §0.G — 핵심 게이트 결정표

#### §0.G1 — 입력 무결성

첫 행은 모든 실행에, 나머지 행은 `--sds` 실행에만 적용한다.

| IF | THEN |
|---|---|
| 요구 집합이 비었음 — `--req-filter` 의 ID 가 없거나 Stability gate 뒤 남은 요구가 없음 (§4) | HALT |
| `--sds <path>` 의 파일이 없음 | HALT + `/kiwi-sds` 로 SDS 를 먼저 작성·합의하라고 안내 (§1.1) |
| 경로가 `docs/sds/` 바로 아래가 아니거나 이름이 `.sds.md` 로 끝나지 않음 | HALT — lite SDS 가 놓이는 자리가 아니다 |
| `Profile ≠ lite` | HALT — tdd step 의 `design.md` 는 `/kiwi-tdd` 몫이다 |
| Status ≠ `agreed` | HALT + `/kiwi-sds` 로 합의 안내 |
| `check_sds` (MCP) / `speckiwi sds check <path> --json` (CLI) 가 error 급 진단을 하나라도 돌려줌 | HALT + 진단 코드 목록 + `/kiwi-sds` 로 수정 안내 |
| SDS `@req` 집합이 비어 있음 | HALT — 승급할 요구가 없다 |
| `run_id` 정규식 위반 (§0.14) | HALT |

#### §0.G2 — Lifecycle gate (Stability)

§4 의 표를 SSOT 로 참조. 진행 가능 = `evolving` / `stable` 만. 요구 집합 실행은 `draft` · `deprecated` · `frozen` 요구를 집합에서 빼고 보고하며 남은 요구가 없으면 HALT 한다(§4). `--sds` 실행에서 `draft` 는 interactive 2지선다 / `--auto` 는 그 SDS 를 실행하지 않고 `/kiwi-sds` 요구 필터로 돌려보낸다 (§4.3), `deprecated` / `frozen` 은 즉시 HALT.

#### §0.G3 — NEEDS_USER 누적 상한

같은 실행에서 NEEDS_USER 3회 누적 시 (재spawn 한도) 2지선다 게이트 발동:
- (A) 추가 질문 1회 더 시도
- (B) 중단 + `run.status = "blocked"` 기록 (`--resume` 으로 이어간다)

#### §0.G4 — FAILED 분기

자식이 `status = "FAILED"` 반환 시 2지선다:
- (A) 같은 실행 재시도 (처음부터)
- (B) 중단 — `run.status = "failed"` 로 확정

`--auto` 모드에서는 (A) 1회 자동 재시도 후에도 FAILED 면 사용자에게 에스컬레이션.

#### §0.G5 — T-final mutation backward transition

`update_status` 가 REQ status 를 역방향 (예: `implemented → in_progress`) 으로 전이시키는 호출은 PM 측에서 차단 + 경고. forward only (planned/in_progress → implemented) 만 허용.

#### §0.G6 — T-final dryRun 거부 / transition guard 거부

speckiwi `apply-patch.ts` 또는 `stability-transition.js` 가 mutation 을 거부할 경우, dryRun 단계에서 미리 감지 → 사용자에게 거부 사유 / 대체 옵션 제시. 강제 우회 없음.

#### §0.G7 — `--auto` critical_gates[] 선언

본 스킬의 `--auto` 활성 시 사용자 강제 HALT 게이트 (SSOT `_shared/kiwi/auto-option.md` §5 인터페이스 준수). §5.1 severity 가드레일 표의 `business-decision` 카테고리 중 비가역/외부영향이 큰 항목을 본 표로 인라인 — 이들은 결정 서브에이전트로 우회 금지:

| gate_id | reason | 발생 위치 |
|---|---|---|
| `lifecycle-gate-policy-stop` | (`--sds` 실행 — 요구 집합 실행은 그 요구를 빼고 보고한다) REQ stability=`deprecated` / `frozen` 차단 (§4 lifecycle gate) — 정책 위반 / 의도된 제거, 자동 우회 금지. `draft` 는 본 행에 포함되지 않는다 (§4.3 요구 필터로 돌려보냄) | §4 / §5.1 예외 |
| `task-failure-escalation` | `--auto` 자동 재시도 1회 후에도 kiwi-coder 실행이 FAILED — 사용자 에스컬레이션 (§0.G4 / §5.3). 본 표만 읽고도 중단 지점을 예측할 수 있어야 하므로 본문에만 있던 HALT 를 등재 | §5.3 |
| `existing-public-contract-change` | 자식 kiwi-coder 가 기존 public 심볼의 삭제 · 시그니처 변경을 버블업 (kiwi-coder 동명 게이트) — **경로와 무관**하게 critical. 아래 `path-heuristic-business-decision` 은 `migration`/`schema`/`auth` 경로 토큰에만 걸리므로 그 밖의 경로에서 깨지는 공개 계약을 잡지 못한다 | §5.1 예외 |
| `existing-test-weakened-or-deleted` | 자식 kiwi-coder 가 기존 테스트 파일 삭제 · 케이스 제거 · 단언 약화를 버블업 (kiwi-coder 동명 게이트) — 회귀 안전망 자체를 제거하는 가장 비가역적 변경. 본 행이 없으면 `business-decision` 기본 분류로 떨어져 `--auto` 에서 결정 서브에이전트가 승인한다 | §5.1 예외 |
| `sha-mismatch-on-resume` | `--resume` 진입 시 SDS SHA256 mismatch (§5.4) — 외부 변경 의심, business-decision — SDS 가 있는 run 에서만 발동한다 | §5.4 / §0.8 ⑤ |
| `t-final-backward-transition` | `update_status` REQ status 역방향 전이 (§0.G5) | §0.G5 |
| `mcp-cli-both-unavailable` | speckiwi MCP + CLI 모두 부재 (§0.8 ④) — sync 위임 차단 | §0.8 ④ |
| `auto-skip-lifecycle-gate-combo` | `--auto` + `--skip-lifecycle-gate` 동시 명시 (§1.3 후미) — HALT 강제 | §1.3 |
| `path-heuristic-business-decision` | 변경 경로(`--sds` 면 SDS Files 경로)에 `migration` / `schema` / `auth` 토큰 — business-decision 강제 (§3.5 후미 휴리스틱) | §3.5 |
| `mcp-mutation-batch-large` | MCP mutation ≥10건 batch (kiwi-coder §0.8 인용, §5.1 예외) | §5.1 예외 |
| `t-final-dryrun-rejected` | T-final dryRun 거부 / transition guard 거부 (§0.G6) | §0.G6 |
| `external-module-impact` | 외부 모듈 영향 (kiwi-coder §0.G2 버블업) — §5.1 예외 | §5.1 예외 |
| `followup-review-fix-loop-close-unsafe` | §6.4 hand-off 에 `--close-reqs` 를 붙이려는 시점에 kiwi-coder 실행이 `done` 으로 끝나지 않았거나 critical 로 격상된 NEEDS_USER 가 잔존 — 그 상태로 `--close-reqs` 를 시작하면 되감을 수 없는 `verified` 를 향한다. 자식 `kiwi-coder` 가 §8.4 에 같은 이름으로 이미 선언한 게이트이며, 본 행이 없으면 PM 자신의 판단이라 승계되지 않고 `business-decision` 기본 분류로 떨어져 `--auto` 에서 결정 위원회가 승인한다 | §6.4 hand-off |
| `validate-spec-error` | `validate_spec` 가 error 급 진단을 하나라도 돌려줌 — 오류를 안은 요구 위에 증거와 승급을 쌓으면 그 통과가 무엇을 근거로 기록되었는지 되읽을 수 없다 | T-final — `add_completed_work` 직전 |

**이 게이트를 관측하는 자리**: 위 표에서 이 행의 세 번째 칸이 가리키는 홉에서 MCP `validate_spec` 을 실행한다 — MCP 가 없으면 CLI `speckiwi validate --json` 이다. error 급 진단이 하나라도 남아 있으면 그 홉을 진행하지 않고 `validate-spec-error` 로 중단하며, `--auto` 도 이 중단을 덮지 못한다. 실행하지 않은 채 통과로 기록하지 않는다.

**자식 선언 승계 (일반 규칙)**: 자식 스킬이 `NEEDS_USER` payload 의 `gate_id` 로 올린 게이트가 그 **자식 자신의** `critical_gates` 목록에 있으면, 본 표에 동명 행이 **없더라도** severity 로 재분류하지 않고 **무조건 HALT** 한다. 게이트별 수동 전사는 자식이 게이트를 추가할 때마다 누락되며, 누락된 게이트는 `auto-option.md` §4 의 기본 분류에 따라 `business-decision` 으로 떨어져 `--auto` 에서 결정 위원회가 승인한다 — 승계는 표의 동기화가 아니라 규칙으로 성립해야 한다.

**기존 severity enum 유지 + `critical` 추가**: §3.5 / §5.1 의 `clarification` / `business-decision` / `rollback-confirmation` 3종은 그대로 유지되며 SSOT `_shared/kiwi/auto-option.md` §4 severity 분기 정책에 매핑됨. 여기에 넷째 값 `critical` 이 추가되어 (§3.5 표 4행) 자식이 자기 `critical_gates[]` 로 선언한 게이트의 버블업을 표현한다 — §5.1 가드레일 표의 `--auto` 분기 대상은 앞 3종이고, `critical` 은 §5.1 예외 목록과 같은 always HALT 채널이다. `business-decision` 은 **서브에이전트 자동 결정** (confidence ≥ 0.7 채택, 미만이면 critical 격상) — 강제 HALT 가 아님. 본 §0.G7 critical_gates 의 항목은 그 중 SSOT §11 마이그레이션 표에 따라 "비가역/외부영향 큰" 항목만 인라인하여 auto 무관 항상 critical 로 격상한 케이스 (severity enum 자체와 별개 채널).

---

## 1. 입력 / 출력

### 1.1 필수 입력

작업 입력은 요구 ID 집합이고, 사용자가 SDS 를 줄 때만 SDS 다.

- **`--req-filter <REQ-ID,...>`** — 구현할 요구 ID 집합. 없으면 활성 target 의 열린 작업 후보(`list_requirements` 의 `planned` · `in_progress` 요구)를 집합으로 출력하고 kiwi-coder 를 띄우기 전에 사용자 게이트에서 확인받는다(`--auto` 면 결정 위원회가 정한다, `_shared/kiwi/auto-option.md`). 확인된 집합은 `pm-state.json` 의 `req_ids` 로 기록한다. `--req-filter` 가 있으면 lifecycle gate 와 T-final `implemented` 승급은 집합의 요구를 하나씩 `get_requirement` 로 ID 로 읽는다 — 그 요구가 어느 target 에 있든 읽고, 활성 target 에 없다는 이유로 빼지 않는다. `--req-filter` 의 ID 가운데 `get_requirement` 가 찾지 못하는 것이 있으면 kiwi-coder 를 띄우기 전에 멈추고 그 ID 를 적는다. `--sds` 와 함께 주면 실행 집합(gate · kiwi-coder 에 넘기는 요구 · 승급)은 `--req-filter` 의 ID 이고 SDS 는 그 요구들의 설계만 준다 — SDS 의 `@req` 에 없는 ID 가 있으면 kiwi-coder 를 띄우기 전에 멈추고 그 ID 를 적는다. SDS 가 없다는 이유로 멈추지 않는다.
- **`--sds <path>` (별칭 `SDS_PATH=<path>`)** — 사용자가 주거나 말로 요청할 때만 쓰는 SDS: `/kiwi-sds` 가 합의(`agreed`)한 lite SDS 한 파일, `docs/sds/<sds-id>.sds.md`. 문법과 검사는 `docs/rule/SDS-MD-Rules-v2.6.0.md` §9 가 정본이다. 그 파일이 없으면 HALT 하고 `/kiwi-sds` 로 SDS 를 먼저 작성·합의하라고 안내한다. Status 가 `agreed` 가 아니거나 `speckiwi sds check` 가 error 를 내면 HALT 하고 `/kiwi-sds` 로 돌려보낸다.
- **열린 SDS 는 보고만 한다** — SDS 를 받지 않았는데 `docs/sds/` 의 열린(`agreed`, `closed` 아님) SDS 가 집합의 요구를 `@req` 로 지명하면 그 경로를 정보로 보고만 하고, 읽지도 검사하지도 그것으로 구현하지도 않는다 — `--auto` 와 워커 모드에서도 같다. `docs/sds/` 에서 파일을 골라 대신 쓰지 않는다.

### 1.2 선택 입력 + 자연어 매핑

| 자연어 신호 | 인자 | 기본값 |
|---|---|---|
| "SDS 로", "SDS 써서", "SDS 를 써", "use SDS", "with an SDS", "SDS X 로" | `--sds <path>` (`SDS_PATH=<path>` 는 같은 인자의 별칭 — 사용자가 SDS 를 줄 때만, §1.1. SDS 는 기존 코드에서 약한 구현 모델을 도울 수 있으나 자동으로 켜지 않는다) | off (요구 ID 집합으로 구현) |
| "이 요구들 구현", "X 구현", "REQ 구현" | `--req-filter <REQ-ID,...>` | 활성 target 의 열린 작업 후보 — 사용자 게이트에서 확인 (§1.1) |
| "이 run 으로", "run id" | `--run-id <id>` | `<target>-<sha256 8 hex>` (§0.14) |
| "코드는 Y 디렉토리에서" | `CODE_PATH` | 현재 작업 디렉토리 |
| "자동", "auto", "묻지 말고" | `--auto` (SSOT: auto-option.md v1.0) | false (interactive) |
| "재개", "이어서", "resume" | `--resume` | false (신규 세션) |
| "검증 모델 지정", "다른 모델로 검증" | `--model <name>` | 현재 세션 모델 |
| "이전 lock 무시", "강제" | `--force` | false |
| "lifecycle 무시" (위험) | `--skip-lifecycle-gate` | false |
| "doculight 끄고" | `--no-doculight` | doculight 자동 표시 |
| "레인 세션", "세션 분리" (오케스트레이터 전달) | `--session-suffix <lane>` (세션 디렉터리 재배치, §1.5) | off (평면 배치) |
| "T-final 승급 생략" (오케스트레이터 전달) | `--no-final` (T-final 요구 승급 skip, §1.5) | off |
| "파이프라인 이벤트 억제" (오케스트레이터 전달) | `--no-pipeline-emit` (인자 없음 — `kiwi/pipeline.jsonl` append 를 수행하지 않는다, §1.5) | off (emit 수행) |
| "unit 산출물 commit" (오케스트레이터 전달) | `--commit-lane-work` (인자 없음 — 이 실행이 바꾼 경로만, `--sds` 면 SDS 쓰기 집합만 stage, §1.5) | off (자동 commit 없음 — `--commit-lane-work` 가 유일한 예외, §1.5) |
| "mutation 이연" (오케스트레이터 전달) | `--defer-srs-mutation <path>` (kiwi-coder spawn 프롬프트로 그대로 전달, §1.5) | off (coder 가 즉시 호출) |
| "리뷰는 부모가" (부모 전달) | `--review-hop-owned-by-parent` (인자 없음 — 부모가 이 실행 뒤 리뷰 홉을 직접 돈다, §6.4) | off (§6.4 hand-off 수행) |
| "미니 모드", "빠른 모드", "3라운드" | `--mini` | off (스킬 기본 상한) |
| "루프 N회", "N라운드", "N번 돌려" | `--loops N` | off (스킬 기본 상한) |
| "max 모드", "정밀하게" | `--max` | off — PM 자체는 소비하지 않고 kiwi-coder 로 pass-through (§3.2) |
| "비용 경고 자동 skip" (부모 전달) | `--auto-cost-warning` | off — 명시 입력만 kiwi-coder 로 pass-through (§3.2) |
| "통합 테스트 자동 동의" (부모 전달) | `--auto-integration` | off — 명시 입력만 kiwi-coder 로 pass-through (§3.2) |
| "무인 완주" (부모 전달) | `--drive` | off — 명시 입력만 kiwi-coder 로 pass-through (§3.2, FR-FLOW-119) |
| "현재 동작 고정" (부모 전달) | `--test-kind characterization` | off — 명시 입력만 kiwi-coder 로 pass-through. 없으면 실패하는 시험 먼저 (kiwi-coder §4.5) |

### 1.3 CLI 인자 요약

```
/kiwi-pm [--req-filter <REQ-ID,...>]      # 기본 입력 — 없으면 열린 작업 후보를 확인받는다 (§1.1)
         [--sds <path>]                   # 별칭 SDS_PATH=<path> — 사용자가 SDS 를 줄 때만 (§1.1)
         [--run-id <id>]                  # 세션 id (§0.14)
         [CODE_PATH=.]                   # 부재 시 cwd
         [--auto]                         # severity 가드레일 활성, business-decision = 서브에이전트 자동 결정 (§5.1)
         [--model <name>]                 # kiwi-coder 자식에 --model 전파 (검증 서브에이전트 모델 지정)
         [--max]                          # kiwi-coder 자식에 --max 전파 (PM 자체는 소비 안 함, §3.2)
         [--auto-cost-warning]            # 명시 입력 시에만 kiwi-coder 로 pass-through (§3.2)
         [--auto-integration]             # 명시 입력 시에만 kiwi-coder 로 pass-through (§3.2)
         [--drive]                        # 명시 입력 시에만 kiwi-coder 로 pass-through (§3.2, FR-FLOW-119)
         [--regression-baseline <path>]   # 부모가 pin 한 회귀 기준선을 kiwi-coder 로 pass-through
         [--test-kind characterization]   # kiwi-coder 로 pass-through — 지금 동작을 고정하는 시험 (kiwi-coder §4.5)
         [--resume]                       # .kiwi/sessions/{run_id}/pm-state.json 이어가기
         [--force]                        # stale lock 강제 해제 (주의 경고 후 진행)
         [--skip-lifecycle-gate]          # §4 게이트 우회 (사용자 책임, --auto 와 함께 사용 불가)
         [--session-suffix <lane>]        # 세션 디렉터리를 .kiwi/sessions/{run_id}/lanes/{lane}/ 로 재배치 (§1.5)
         [--no-final]                     # T-final 요구 승급과 §6.4 hand-off skip (§1.5)
         [--no-pipeline-emit]             # 인자 없음 — kiwi/pipeline.jsonl append 를 수행하지 않는다 (§1.5)
         [--commit-lane-work]             # 인자 없음 — 이 실행이 바꾼 경로만(--sds 면 SDS 쓰기 집합만) stage 해 요구마다 테스트 커밋과 구현 커밋 2개 (§1.5)
         [--defer-srs-mutation <path>]    # kiwi-coder spawn 프롬프트로 그대로 전달 (§1.5)
         [--review-hop-owned-by-parent]   # 인자 없음 — §6.4 hand-off 를 부모가 소유 (§6.4)
         [--no-doculight]                 # doculight MCP 표시 강제 skip
```

**`--auto` 와 `--skip-lifecycle-gate` 동시 사용 금지** — lifecycle gate 의 정책 차단(`deprecated` / `frozen`)은 §0.G7 critical_gates `lifecycle-gate-policy-stop` / `auto-skip-lifecycle-gate-combo` 매핑으로 `--auto` 무관 항상 HALT (business-decision 자동 결정의 예외). 두 플래그가 함께 명시되면 HALT + 안내.

### 1.4 산출물

| 산출물 | 시점 | 주체 |
|---|---|---|
| `.kiwi/sessions/{run_id}/pm-state.json` | 실행 종료 / NEEDS_USER / FAILED / `--resume` 진입 시 갱신 | PM |
| `.kiwi/sessions/{run_id}/pm.lock` | 시작 시 생성, 종료/HALT 시 삭제 (finally) | PM |
| `.kiwi/sessions/{run_id}/state.json` | 실행의 TDD 단계 영속 | kiwi-coder (자식) |
| `.kiwi/sessions/{run_id}/worklog.jsonl` | append-only 이벤트 로그 | PM + 자식 공유 |
| `.kiwi/sessions/{run_id}/reports/pm-{ts}.md` | T-final 단계 | PM |
| 이 실행이 바꾼 경로(`--sds` 면 SDS 쓰기 집합)의 커밋 — 요구마다 테스트 커밋과 구현 커밋 | `--commit-lane-work` 가 있고 실행이 `done` 일 때 (§1.5) | PM |
| speckiwi REQ status `implemented` 승급 | T-final mutation | PM (조건부) |
| speckiwi `add_completed_work(req-summary)`(`--sds` 면 `add_completed_work(sds-summary)`) | T-final mutation | PM |
| doculight viewer 표시 | T-final 보고서 작성 직후 | PM (가용 시) |

### 1.5 오케스트레이션 위임 플래그 (`--session-suffix` / `--no-final` / `--no-pipeline-emit` / `--commit-lane-work` / `--defer-srs-mutation`)

상위 오케스트레이터(`kiwi-orchestrator` · `kiwi-wave-master`)의 워커가 wave 하나(그 요구 집합, `--sds` 면 그 SDS)를 실행할 때 쓰는 5개 플래그. 단독 실행에는 어느 것도 필요 없고, 명시하지 않으면 본 스킬의 기존 동작이 그대로 유지된다.

#### `--session-suffix <lane>` — 세션 디렉터리 재배치

세션 디렉터리 **전체**를 `.kiwi/sessions/{run_id}/lanes/{lane}/` 로 옮긴다 — §2.1 의 `pm-state.json` · `pm.lock` · `worklog.jsonl` · `state.json` · `reports/` 다섯 산출물이 **모두** 그 아래로 간다. 일부만 옮기면 공유된 파일 하나가 남고, 그 하나가 곧 race 다.

§3.2 spawn 프롬프트의 **`RUN_ID`** 줄도 같은 재배치를 따른다 — `kiwi-coder` 가 자기 `.kiwi/` 경로를 그 줄에서 도출하므로, 이 줄이 따라가지 않으면 자식이 평면 경로에 쓴다. unit 마다 자기 파일을 갖는다.

#### `--no-final` — T-final 승급 skip

§6.2 T-final 의 **요구 승급을 건너뛴다**(보고서 작성은 그대로). 근거: 한 요구는 여러 unit 에 걸치므로, 한 unit 이 구현한 몫을 `all_done` **분모**로 삼으면 부분 증거로 승급하게 된다. 이 플래그가 있으면 §6.4 hand-off 도 하지 않는다 — 리뷰는 호출자가 돈다.

#### `--no-pipeline-emit` — 자식 파이프라인 기록 억제

- **`--no-pipeline-emit`** — **인자를 받지 않는다**. 명시하면 §10 의 `kiwi/pipeline.jsonl` append 를 수행하지 않는다. 플래그가 **없으면** 기존 emit 동작이 그대로다.
- 오케스트레이터의 실행기는 **매 unit** 실행마다 `--no-pipeline-emit` 을 넘긴다. 빠뜨리면 그 unit 이 **거짓 파이프라인 기록**을 남긴다 — 저널에는 `kiwi-pm` run 하나가 완료한 것으로 보이지만 실제로는 한 wave · 한 stage 의 unit 하나가 끝났을 뿐이고, 그 기록을 부모가 자식 대신 정정하는 것은 허용되지 않는다.
- `kiwi-pipeline` 은 `--no-pipeline-emit` 을 **갖지 않는다** — 오케스트레이션된 unit 이 `kiwi-pipeline` 을 호출하지 않기 때문이다.

#### `--commit-lane-work` — unit 산출물 commit

- **`--commit-lane-work`** — **인자를 받지 않는다**. SDS 없는 실행은 kiwi-coder 가 보고한 변경 경로와 그 실행이 쓴 테스트만 stage 한다 — 작업 트리 전체를 stage 하지 않는다. 그 경로가 lane 의 쓰기 집합 안에 드는지는 stage 가 아니라 호스트가 PW-8 에서 판정한다(`_shared/kiwi/parallel-waves.md`). `--sds` 면 그 SDS 의 쓰기 집합 — Files 경로와 Test Plan 테스트 파일 — 을 그대로 stage 한다.
- 요구마다 커밋 두 개를 만든다 — 먼저 그 요구의 새 테스트와 바뀐 테스트만 stage 한 **테스트 커밋**, 그다음 그 요구의 구현을 stage 한 **구현 커밋**이다. 테스트 커밋이 구현 커밋보다 앞선다 — 테스트가 먼저였음을 git 이 보인다. 요구의 테스트는 테스트 줄이 그 요구의 `<REQ-ID> AC-<n>` 을 인용한 테스트 파일이고, 요구가 여럿인 실행은 요구 순서대로 요구마다 두 커밋을 만든다. 실행이 `done` 으로 끝났을 때만 커밋한다. 두 커밋 모두 `REQ: <요구 ID>` 와 `Commit-Kind: test` 또는 `Commit-Kind: implementation`, 그리고 run 좌표(`Orch-Run` · `Orch-Wave` · `Orch-Stage` · `Orch-Lane`)를 trailer 로 싣는다 — 워커의 재개 커서가 이 trailer 다(`_shared/kiwi/parallel-waves.md §6`). stage 대상은 그 집합에서 뽑은 **명시 pathspec** 이며, **작업 트리 전체를 stage 하지 않는다**(`git add -A` 금지) — unit 밖의 미커밋 변경과 오케스트레이터 자신의 상태 파일까지 딸려 들어간다.
- **`Test-Only` 요구** — `--test-kind characterization` 실행에서 kiwi-coder 가 그 요구에 대해 제품 경로를 하나도 바꾸지 않았다고 보고하면, 그 요구는 테스트 커밋 하나로 끝난다. 그 커밋은 `Commit-Kind: test` 와 함께 `Test-Only: <이유>` trailer 를 싣고, 구현 커밋은 만들지 않으며 `run.commits` 의 `implementation_sha` 는 null 이다. `red-first` 실행에서는 이 형식을 쓰지 않는다 — 구현 없이 통과하는 red-first 테스트는 red 였던 적이 없다. 호스트가 이 착지를 받아들이는 조건은 `parallel-waves.md` PW-8 이 정한다.
- run 좌표(`Orch-Run` · `Orch-Wave` · `Orch-Stage` · `Orch-Lane`)는 git **trailer** 로 싣는다. commit **제목**에는 run 좌표를 **넣지 않는다** — 제목의 단계·진행 표식은 CLAUDE.md §6 이 금지한다.
- **pathspec 파일은 쓰지 않는다**: 오케스트레이터 자신의 상태 디렉터리(`kiwi/orchestrator/`) 아래 경로는 git-ignore 대상이라 격리된 워크스페이스에는 아예 존재하지 않는다. pathspec 은 같은 호출의 실행 결과(`--sds` 면 그 SDS)에서 와야 한다.
- **플래그를 생략하면** 본 스킬은 **아무것도 commit 하지 않는다**. 그 unit 의 산출물은 **미커밋** 작업 트리로 남고, **다음 unit** 의 실행이 그것을 밟는다. §0.5 의 "PM 은 자동 commit 하지 않는다" 는 이 플래그를 명시하지 않은 경우의 규칙이며, `--commit-lane-work` 가 그 유일한 예외다.

#### `--defer-srs-mutation <path>` — kiwi-coder 로 그대로 전달 (FR-FLOW-121)

`kiwi-pm` 은 이 플래그를 해석하지 않고, 자신이 spawn 하는 `kiwi-coder` 의 프롬프트에 **그대로 전달**한다. 큐 파일을 열지도, 읽지도, 쓰지도 않는다.

전달이 없으면 플래그는 도달하지 않는다 — `kiwi-pm` 이 spawn 을 소유하므로 `kiwi-coder` 만 아는 플래그에는 호출자가 없다. 반대로 `kiwi-coder` 가 읽지 않으면 전달된 값은 버려진다. 두 절반은 따로 랜딩하면 무력하다.

## 2. 상태 관리

### 2.1 디렉토리 SSOT

`.kiwi/sessions/{run_id}/` — kiwi-coder 의 `.kiwi/` 영역을 공유. `run_id` 는 §0.14 가 정한다(`--sds` 면 sds-id, `--sds` 와 `--req-filter` 면 `<sds-id>-<sha8>`).

```
.kiwi/sessions/{run_id}/
├── pm-state.json           # pm 진행 상태 (본 스킬 소유)
├── pm.lock                 # pm 동시 실행 방지 (본 스킬 소유)
├── state.json              # kiwi-coder 소유 — 자식이 실행 진행 영속
├── worklog.jsonl           # 공유 append-only 로그 (PM + 자식)
└── reports/pm-{ts}.md      # 종료 보고서 (PM 소유)
```

자식 `kiwi-coder` 는 자기 영역 (`state.json`) 만 수정. PM 은 자기 영역 (`pm-state.json` / `pm.lock` / `reports/`) 만 수정. `worklog.jsonl` 만 양쪽이 append (race 없음 — 실행이 하나다).

### 2.2 pm-state.json 스키마

```json
{
  "run_id": "4.0.0-todo-service",
  "base_sha": "abc1234",
  "sds_path": "docs/sds/4.0.0-todo-service.sds.md",
  "sds_sha256": "abcdef0123...",
  "target_slug": "4.0.0",
  "req_ids": ["REQ-CORE-001", "REQ-CORE-002"],
  "req_filter": null,
  "write_set": ["src/service.ts", "test/service.test.ts"],
  "started_at": "2026-09-27T09:00:00Z",
  "last_updated_at": "2026-09-27T11:30:00Z",
  "pm_version": "0.1",
  "run": {
    "status": "done",
    "started_at": "2026-09-27T09:01:00Z",
    "ended_at": "2026-09-27T09:48:00Z",
    "coder_run_id": "4.0.0-todo-service",
    "result_summary": "테스트 7개 PASS, 구현 완료",
    "changed": true,
    "commit_sha": null,
    "commits": [],
    "questions": [],
    "attempts": 1
  },
  "last_question": null,
  "last_error": null,
  "lifecycle_gate_state": {
    "evaluated_at": "2026-09-27T09:00:30Z",
    "blocked_req_ids": [],
    "stability_snapshot": {
      "REQ-CORE-001": "evolving",
      "REQ-CORE-002": "stable"
    },
    "status_snapshot": {
      "REQ-CORE-001": "planned",
      "REQ-CORE-002": "in_progress"
    }
  },
  "req_coverage": {},
  "final_mutations": [],
  "pending_mutations": [],
  "report_path": null,
  "doculight_viewer_id": null
}
```

**필드 의미**:

- `run_id` — §0.14. `base_sha` — 실행 시작 시 HEAD (이 실행이 바꾼 경로의 기준)
- `sds_path` / `sds_sha256` — `--sds` 실행의 입력 SDS 와 부팅 SHA256 (외부 변경 감지, §5.4 `--resume`). SDS 없는 실행은 둘 다 `null` 이다
- `req_ids` — 확인된 요구 집합(§1.1, `--sds` 면 부팅 시 `check_sds` 요약에서 옮긴 SDS `@req` 집합, `--req-filter` 도 주면 그 ID), `req_filter` — `--req-filter` 로 받은 ID 목록(없으면 `null`) — gate · T-final 의 ID 분기와 재개가 이 값으로 갈린다, `write_set` — `--sds` 면 SDS 쓰기 집합(Files 경로 ∪ Test Plan 테스트 파일), SDS 없는 실행은 kiwi-coder 가 보고한 변경 경로(실행 뒤 채운다)
- `run.status` enum: `pending` | `running` | `done` | `failed` | `blocked`
- `run.changed` — 이번 실행이 쓰기 집합 안에 commit 이나 작업 트리 변경을 남겼는지 (§10 무동작 판정)
- `run.commit_sha` — `--commit-lane-work` 가 §1.5 대로 요구마다 만든 테스트 커밋 · 구현 커밋 가운데 마지막 구현 커밋, 없으면 null
- `run.commits` — 요구마다 `{req_id, test_sha, implementation_sha}` 하나: 요구 ID, 테스트 커밋 sha, 구현 커밋 sha. `--commit-lane-work` 가 §1.5 대로 커밋할 때 요구 순서대로 채운다. `--commit-lane-work` 가 없으면 빈 목록 `[]` 이다 — 실행이 테스트를 먼저 커밋했는지 상태만 보고 확인할 수 있다
- `run.attempts` — Agent spawn 횟수 (재spawn 포함). §0.G3/§0.G4 카운터
- `lifecycle_gate_state` — 부팅 T0 평가 결과 캐싱. stability_snapshot 은 부팅 시점의 REQ Stability 스냅샷 (종료 시 drift 감지 가능)
- `req_coverage` — T-final 단계에 채워짐. REQ-ID 별 `{status_at_start, status_at_end, all_done: bool}`
- `final_mutations[]` — T-final mutation 로그. 각 항목: `{ts, kind, req_id, from, to, dry_run, summary?}`
- `pending_mutations[]` — MCP 일시 미가용 / transition guard 거부 등으로 보류된 mutation proposal. 보고서 §4 에 명시 + 사용자 수동 처리 안내
- `report_path` — T-final mutation 호출 전 결정적으로 계산된 종료 보고서 path. `add_completed_work` 의 `reportPaths` 인자에 전달. 실제 파일 작성은 T-final 직후
- `doculight_viewer_id` — doculight `open_markdown` 1회 호출 후 viewer ID 보존 (`--resume` 후속 실행 시 `update_markdown` 으로 재사용)

### 2.3 동시 실행 방지 (pm.lock)

```json
{
  "pid": 12345,
  "started_at": "2026-05-19T09:00:00Z",
  "host": "hostname"
}
```

**부팅 시 동작**: lock 의 나이는 `started_at` 으로 잰다 — `started_at` 이 없으면 파일 수정 시각(mtime)으로 잰다.

1. lock 존재 + 30분 이내 + 동일 host → "다른 세션 실행 중" HALT. 메시지에 lock 파일 경로, `host`, `started_at` 과 두 길을 적는다: 30분이 지날 때까지 기다리거나, 다른 세션이 끝났음을 사용자가 안 뒤 `--force` 로 다시 부른다
2. lock 존재 + 30분 경과 → stale 자동 해제 + 경고 log
3. lock 존재 + 다른 host → 네트워크 파일 시스템 의심, 명시적 차단 (`--force` 필요)
4. lock 없음 → 신규 lock 생성 후 진행

pid 를 확인하지 않는다 — 에이전트가 lock 에 찍을 수 있는 pid 는 잠깐 사는 자식 프로세스의 것이라, 살아 있는 세션도 늘 죽은 것으로 읽히기 때문이다. `pid` 는 사람이 읽을 정보로만 남는다.

**종료 시 동작** (정상 / HALT / FAILED 무관, finally):
- `pm.lock` 파일 삭제

`--force` 사용 시: 사용자에게 "lock 강제 해제 — 다른 PM 인스턴스가 실행 중이라면 충돌 위험" 경고를 출력한 뒤 진행 (interactive). `--auto --force` 조합은 허용 (자율 운영 의도).

---

## 3. 메인 루프 + 3상태 프로토콜

### 3.1 실행 의사코드

```
FUNCTION MAIN(args):
    # T-1: 부팅
    IF args.resume:                              # §5.4 — 저장된 집합으로 돈다. 집합을 다시 정하지 않는다
        state = LOAD_STATE(FIND_SESSION(args))   # --run-id, 없으면 재개 호출의 --sds · --req-filter 로 다시 계산한 run_id (§0.14). 못 찾으면 HALT 하고 --run-id 를 묻는다
    ELSE:
        IF args.sds_path:                            # --sds <path> (별칭 SDS_PATH=) — 사용자가 준 SDS 만
            sds = LOAD_AND_CHECK_SDS(args.sds_path)
            req_ids = sds.req_ids
            IF args.req_filter:                      # §1.1 — 두 플래그면 실행 집합은 --req-filter 의 ID, SDS 는 그 요구들의 설계만 준다
                HALT_ON_IDS_OUTSIDE_SDS(args.req_filter, sds.req_ids)   # SDS @req 에 없는 --req-filter ID 를 적고 kiwi-coder 전에 멈춘다
                req_ids = args.req_filter
        ELSE:
            sds = None
            req_ids = RESOLVE_REQ_SET(args)          # §1.1 — --req-filter 또는 열린 작업 후보 + 사용자 게이트
            REPORT_OPEN_SDS(req_ids)                 # §1.1 — 정보로 보고만, 읽지 않는다
             # §7.1 — check_sds (MCP) / speckiwi sds check --json (CLI). 위반 시 HALT
        state = LOAD_OR_INIT_STATE(sds, req_ids, args)   # §0.14 run_id · base_sha · req_filter 기록
    IF state.req_filter: HALT_ON_MISSING_IDS(state.req_filter)   # §1.1 — 처음 실행과 재개가 같은 확인을 부른다: ID 마다 get_requirement, 찾지 못한 ID 를 적고 kiwi-coder 전에 멈춘다
    ACQUIRE_LOCK(state.run_id, args.force)
    SAVE_STATE(state)

    # T0: lifecycle gate
    IF NOT args.skip_lifecycle_gate:
        APPLY_LIFECYCLE_GATE(state, args)   # §4 — draft/deprecated/frozen 차단

    # T-run: 호출 하나 = kiwi-coder 실행 하나
    IF state.run.status NOT IN {done, failed}:
        state.run.status = "running"; state.run.started_at = NOW(); SAVE_STATE(state)
        user_answers = None
        WHILE True:
            result = AGENT_SPAWN_KIWI_CODER(sds, state, args, user_answers)
            state.run.attempts += 1
            SWITCH result.status:
              CASE "TASK_DONE":
                state.run.status = "done"
                state.run.result_summary = result.summary
                state.run.coder_run_id = result.coder_run_id
                state.run.regression_baseline_path = result.regression_baseline_path
                state.run.ended_at = NOW()
                BREAK
              CASE "NEEDS_USER":
                IF state.run.attempts >= 3 AND AskUserQuestion(§0.G3 2지선다) == "B":
                    state.run.status = "blocked"; state.last_question = result.questions
                    SAVE_STATE(state); RELEASE_LOCK(); RETURN   # 멈춤 — --resume 으로 이어간다
                user_answers = HANDLE_QUESTIONS(result.questions, args)   # §5 — severity 분기
              CASE "FAILED":
                state.last_error = result.error
                IF HANDLE_FAILED(result, args) == "B":              # §0.G4 2지선다
                    state.run.status = "failed"; BREAK
        state.run.changed = WRITE_SET_CHANGED(state.write_set)      # §6.1
        IF args.commit_lane_work AND state.run.status == "done":
            state.run.commit_sha = COMMIT_PER_REQUIREMENT(state)    # §1.5 — 요구마다 테스트 커밋 뒤 구현 커밋, 값은 마지막 구현 커밋 sha
            # 같은 호출이 요구마다 {req_id, test_sha, implementation_sha} 를 요구 순서대로 state.run.commits 에 더한다 (§2.2)
        SAVE_STATE(state)

    # T-final: 종료 마무리 (§6.2 ~ §6.4)
    state.report_path = COMPUTE_REPORT_PATH(state)   # .kiwi/sessions/{run_id}/reports/pm-{ts}.md
    IF NOT args.no_final AND state.run.status == "done":
        T_FINAL_SRS_MUTATION(state, args)            # update_status implemented + add_completed_work(req-summary | sds-summary)
    WRITE_REPORT(state)                              # state.report_path 에 8섹션 보고서 작성
    DOCULIGHT_DISPLAY(state.report_path, args, state)
    RELEASE_LOCK()
    EMIT_PIPELINE_EVENT(state, args)                 # §10 — hand-off 앞에 쓴다
    HAND_OFF_REVIEW(state, args)                     # §6.4 — 단독 실행이면 항상
    PRINT_FINAL_SUMMARY(state)

FUNCTION HALT_ON_MISSING_IDS(ids):               # §1.1 · §7.1 — 처음 실행과 재개가 MAIN 의 한 곳에서 부른다
    missing = [id FOR id IN ids IF MCP_CALL(get_requirement, id=id) IS NOT_FOUND]
    IF missing: HALT(f"--req-filter 의 요구를 찾지 못함: {missing}")   # kiwi-coder 를 띄우기 전
```

### 3.2 Agent 자식 spawn 프롬프트

`Agent` 도구 호출 시 다음 프롬프트를 자식에게 전달. `subagent_type = "general-purpose"`, `model = "opus"` (또는 `--model <name>` 로 kiwi-coder 검증 서브에이전트 모델 override).

```
당신은 kiwi-coder 스킬을 실행하는 격리된 서브에이전트입니다.

## INPUTS
- REQ_IDS={state.req_ids}             # 구현할 요구 ID 집합 (기본 입력)
- SDS_PATH={state.sds_path OR "없음"}   # --sds 일 때만 — 없으면 kiwi-coder 는 SDS 없이 요구 집합을 구현한다
- RUN_ID={state.run_id}                # .kiwi/sessions/{run_id}/ 영속화에 사용. --session-suffix 지정 시 .kiwi/sessions/{run_id}/lanes/{lane}/ (§1.5)
- TARGET={state.target_slug}           # lifecycle gate 일관성 확인용
- CODE_PATH={args.code_path}
- LOOP_FLAGS={forward --mini / --loops N round-cap to the kiwi-coder child}
- PASS_THROUGH_FLAGS={부모에게서 명시 입력으로 받은 --auto-cost-warning / --auto-integration / --regression-baseline / --drive / --test-kind / --defer-srs-mutation 을 그대로 재현}
- LIFECYCLE_BLOCKED_REQS={state.lifecycle_gate_state.blocked_req_ids}
- SPAWN_CONTEXT=pm-child   # 이 자식 호출이 PM 자식임을 식별 — args 에도 싣는다. coder 는 이 값으로 §8.4 자동 시작 게이트를 건너뛰고 §3.3 에서 부모의 lifecycle override 를 승계한다
- 이전 NEEDS_USER 답변 (재spawn 시):
{user_answers OR "없음"}

## 실행 지침

**1단계: kiwi-coder 스킬 로드**
`Skill` 도구로 `kiwi-coder` 를 호출하라:
  Skill(skill="kiwi-coder",
        args="--req-filter {state.req_ids 를 쉼표로 이음}{(' --sds ' + state.sds_path) if state.sds_path else ''} RUN_ID={state.run_id} SPAWN_CONTEXT=pm-child\
              {' --auto' if args.auto else ''}\
              {' --max' if args.max else ''}\
              {' --model ' + args.model if args.model else ''}\
              {LOOP_FLAGS}{PASS_THROUGH_FLAGS}")

**`--auto` 자식 전파**: 본 스킬이 `--auto` 활성 상태에서 `kiwi-coder` 를 spawn 할 때 자식 args 에 `--auto` 명시 전파 (SSOT auto-option.md §7). 단, kiwi-coder 의 `--yes-all` / `--auto-integration` / `--auto-cost-warning` 3종 옵션은 별개이며 자동 활성하지 않음.

**pass-through 전파**: `--max` 와 `--mini` / `--loops N` (loop-option.md §6), 그리고 부모(`/kiwi-pipeline` / `/kiwi-wave-master`)에게서 **명시 입력으로 받은** `--auto-cost-warning` / `--auto-integration` / `--drive` 는 자식 args 에 그대로 전달한다 — `kiwi-pipeline → kiwi-pm → kiwi-coder` 사슬과 `kiwi-wave-master`/`kiwi-orchestrator` → 워커(`_shared/kiwi/parallel-waves.md` PW-6) → `kiwi-pm` → `kiwi-coder` 사슬에서 중간 홉이 옵션을 떨어뜨리면 kiwi-coder 의 비용 경고 · 통합 테스트 동의 게이트가 무인 실행을 멈춘다. 위 §0.16 원칙은 그대로다 — 본 스킬은 그 3종을 `--auto` 만으로 **스스로 만들어내지 않으며**, 명시 입력을 중계할 뿐이다.

부모가 pin 한 `--regression-baseline <path>` 도 같은 방식으로 자식 args 에 그대로 전달한다 — 중간 홉이 이 값을 떨어뜨리면 kiwi-coder 가 자기 시점 기준선을 다시 캡처해, 앞 실행이 만든 실패가 "원래 있던 실패"로 분류된다.

`--test-kind characterization` 도 같은 방식으로 자식 args 에 그대로 전달한다 — 중간 홉이 이 값을 떨어뜨리면 kiwi-coder 가 실패하는 시험 먼저로 돌아, 지금 동작을 고정하는 시험이 red 확인에서 막힌다(kiwi-coder §4.5).

스킬 내용을 추측하거나 우회하지 말 것. 반드시 실제로 로드.

**2단계: 이 요구 집합을 구현** (`--sds` 면 이 SDS 하나)
`--sds` 면 SDS 의 Files 밖 파일을 고치지 않고, SDS 자체도 고치지 않는다 — 설계가 틀렸으면 NEEDS_USER 로 올린다. SDS 없이 구현하면 바꾼 경로를 모두 보고한다.

**3단계: 중단 조건**
다음 발생 시 즉시 중단하고 아래 JSON 반환:
- 구현 세부 모호성 (severity = clarification)
- 외부 관찰 가능 변경 필요 (severity = business-decision — 의심되면 이쪽으로 상향. `--auto` 시 서브에이전트가 SSOT auto-option.md §4 분기로 자동 결정)
- rollback 실행 승인 필요 (severity = rollback-confirmation)
- 복구 불가 오류 (status = FAILED)

## 절대 금지 사항
- **SDS 수정 금지** — 설계 반증은 NEEDS_USER 로 올린다. `--sds` 면 본 자식은 SDS Files 의 코드와 Test Plan 의 테스트 파일만 수정.
- **`/snoworca-*` 호출 금지** — `_shared/snoworca/` 모듈 import 금지 (kiwi 시리즈 독립 운영).
- **JSON 외 텍스트 출력 금지** — 첫 글자 `{`, 마지막 글자 `}`. markdown code fence (```) 금지. 설명 산문 금지.

## 반환 형식 (단일 JSON 객체)

{{
  "status": "TASK_DONE" | "NEEDS_USER" | "FAILED",
  "coder_run_id": "<kiwi-coder 가 쓴 run_id>",
  "summary": "<1~3줄 요약>",
  "regression_baseline_path": "<kiwi-coder §3.5 가 돌려준 기준선 파일 경로, 없으면 null>",

  // NEEDS_USER 시 필수
  "questions": [
    {{
      "id": "Q-001",
      "severity": "clarification | business-decision | rollback-confirmation | critical",
      "gate_id": "<자기 §0.G6 게이트 id — severity=critical 시 필수, 그 외 null>",
      "question": "...",
      "context": "<왜 묻는가 + 근거>",
      "options": [
        // "recommended": opt-in 구조화 boolean. 생략 가능하며 생략 시 false — 필드가 없는 옵션은 권장이 아니다.
        // true 인 옵션은 `--auto` 가 위원회 없이 즉시 채택한다 (`_shared/kiwi/auto-option.md` §3 0단계).
        // 산문으로 적힌 권장 표기는 이 필드가 아니며 기계적 의미가 없다.
        // 어떤 옵션이 왜 권장되는지를 기술하는 필드는 두지 않는다 — 권장 동기를 심사하는 게이트는 본 버전의 범위 밖이다.
        {{ "key": "A", "label": "...", "consequence": "...", "recommended": false }},
        {{ "key": "B", "label": "...", "consequence": "...", "recommended": false }}
      ],
      "default_if_auto": "A | null"  // clarification 권장. business-decision 은 null (부모 PM 이 서브에이전트로 결정 — SSOT auto-option.md §4)
    }}
  ],

  // FAILED 시 필수
  "error": {{
    "reason": "<원인 1~2줄>",
    "attempted": ["<시도한 것 1>", "<시도한 것 2>"],
    "suggestion": "retry | rollback-and-halt | user-decision"
  }}
}}
```

### 3.3 자식 내부에서 자체 해결되는 영역 (메인까지 안 올라옴)

kiwi-coder §0.G4 자체 게이트가 처리. PM 무대응:

- TDD red 실패 → kiwi-coder 시니어 코더 재시도
- TDD 검증 finding → kiwi-coder Phase 1.3 개선 루프
- 까칠 코드 리뷰어 finding → kiwi-coder Phase 2.g 개선 루프
- 회귀 테스트 fail → kiwi-coder §0.13 개선 루프
- Mock 검출 (§0.6) → kiwi-coder CRITICAL 자체 차단

이들은 자식 안에서 처리되며 외부에서 보면 단순히 자식 spawn 시간이 길어질 뿐 PM 메인의 NEEDS_USER 인터럽트 없음.

### 3.4 메인까지 올라오는 NEEDS_USER

다음 시점에만 자식이 PM 으로 버블업:

- 외부 모듈 영향 (kiwi-coder §0.G2) — cwd 외부 path 수정 필요 시
- 비즈니스 결정 (severity=business-decision) — UX/API/권한/세션 정책 변경
- MCP mutation guard 위반 (kiwi-coder §0.G5) — backward status 시도 등
- 개선 루프 발산 (kiwi-coder §0.G4) — 시니어 3회 / 리뷰어 2회 / TDD 검증 3회 누적 + 동일 finding 잔존
- 사용자 결정 의무 (kiwi-coder §0.8) — 외부 모듈 / 통합 테스트 / MCP mutation ≥10건 batch / `--sds` 면 SDS Files 밖 파일 변경
- SDS 반증(`--sds`) — SDS 의 설계가 코드나 SRS 와 맞지 않아 자식이 SDS 를 고쳐야만 진행할 수 있을 때

자식(`kiwi-coder`) 이 자기 §0.G6 게이트로 중단한 경우 그 payload 의 `gate_id` 를 그대로 읽어 **동명**의 §0.G7 게이트로 매핑한다 — severity 로 재분류하지 않는다. 재분류하면 always-HALT 로 선언한 두 보존 게이트가 `business-decision` 기본 분류로 되돌아간다.
§0.G7 에 동명 행이 없는 `gate_id` 는 §0.G7 **자식 선언 승계** 규칙으로 처리한다 — 전사 누락이 곧 자동 승인이 되는 경로를 닫는 잔여 규칙이다.

### 3.5 severity enum + 판단 휴리스틱

| severity | 의미 | 예시 |
|---|---|---|
| `clarification` | 구현 세부의 모호성 해소 | 파일명 camelCase ↔ snake_case, 에러 메시지 문구, 로그 레벨, private 함수 시그니처 |
| `business-decision` | 외부 관찰 가능 동작 변경 | 기존 API 응답 스키마 변경, UX 문구 수정, 권한 정책 변경, 세션 타임아웃 정책, 마이그레이션 호환성 |
| `rollback-confirmation` | 실패 후 rollback 실행 승인 | `git reset --hard HEAD~1`, 부분 커밋 폐기, 직전 mutation 되돌리기 |
| `critical` | 자식이 자기 `critical_gates` 로 선언한 게이트의 버블업 | `existing-public-contract-change` / `existing-test-weakened-or-deleted` / `existing-file-deleted-or-moved` — `--auto` 무관 항상 **HALT** (`auto-option.md` §4 severity 분기 / §0.G7 자식 선언 승계) |

**판단 휴리스틱** (자식이 severity 분류 시 적용):

- **의심되면 business-decision 으로 상향** — clarification 은 confidence ≥ 0.5 채택, business-decision 은 confidence ≥ 0.7 채택 + 미만 시 critical 격상 (SSOT auto-option.md §4). 외부 영향이 의심되면 보수적으로 상향하여 서브에이전트가 더 엄격한 게이트로 평가하게 한다.
- 외부 관찰 가능 (API / UX / 권한 / 세션 / 호환성) → business-decision
- 순수 구현 세부 (naming / 로그 레벨 / 내부 private 함수) → clarification
- 명시적 rollback 키워드 (`git reset` / `revert` / `되돌` / `복구`) → rollback-confirmation
- 변경 경로(`--sds` 면 SDS Files 목록)에 `migration` / `schema` / `auth` 경로 토큰 포함 → business-decision 강제 (path 기반 휴리스틱)
- 기존 테스트의 **약화·삭제** 버블업은 severity 로 분류하지 않는다 → §0.G7 `existing-test-weakened-or-deleted` 로 always HALT (§5.1) — 회귀 안전망 제거는 결정 서브에이전트의 판단 대상이 아니다

---

## 4. Lifecycle Gate

부팅 T0 단계 — `--req-filter` 가 있으면 `--sds` 실행도 요구 집합 실행처럼 읽는다. 요구 집합(§2.2 `req_ids`)을 평가한다 — 요구 집합 실행은 요구마다 `get_requirement` 로 ID 로 읽고(§1.1), `--sds` 실행은 1회 `list_requirements` read 로 일괄 평가한다. `--skip-lifecycle-gate` 명시 시 SKIP (사용자 책임, worklog `lifecycle_override` 기록).

### 4.1 차단 분류

| 분류 | REQ Stability | 동작 |
|---|---|---|
| 진행 가능 | `evolving` / `stable` | OK |
| 진행 불가 (정상) | `draft` | 요구 집합 실행: 요구 집합에서 빼고 보고한다. `--sds` 실행: **차단** + interactive 2지선다 / `--auto` 는 그 SDS 를 실행하지 않고 요구 필터로 돌려보낸다 (§4.3) |
| 진행 불가 (정책) | `deprecated` / `frozen` | 요구 집합 실행: 요구 집합에서 빼고 보고한다. `--sds` 실행: **즉시 HALT** — frozen=정책 위반, deprecated=의도된 제거 |
| target 비어있음 (`--req-filter` 실행은 제외) | — | **차단** + "speckiwi `set_active_target` 으로 활성 target 지정 후 재실행" |

요구 집합 실행에서 남은 요구가 없으면 HALT 한다.

### 4.2 interactive 2지선다 (draft 차단 시)

아래 2지선다는 `--sds` 실행에만 적용한다 — SDS 하나는 실행 하나라 요구 하나만 떼어 내 진행할 수 없다. 요구 단위로 나누는 일은 SDS 범위를 정하는 `/kiwi-sds` 의 몫이다.

- **(A) HALT** — `/kiwi-srs-feasibility` 로 승급하거나 `/kiwi-sds` 요구 필터로 그 REQ 를 뺀 SDS 를 다시 쓴 뒤 재시도 (권장)
- **(B) override 진행** — 사용자 책임. worklog `lifecycle_override` 기록 + 보고서에 경고 명시

### 4.3 `--auto` 동작

- 요구 집합 실행은 draft REQ 를 빼고 남은 집합으로 돈다(남은 요구가 없으면 §4 대로 멈춘다). `--sds` 실행에서 `draft` 차단 → 이 SDS 를 실행하지 않는다(자식 spawn 없음). 요구 단위 부분 진행은 SDS 범위에서 한다 — `/kiwi-sds` 요구 필터로 draft REQ 를 SDS 범위에서 뺀 SDS 를 다시 쓰게 돌려보낸다
- draft REQ 목록은 skip 목록으로 보고한다 (worklog `lifecycle_skip_per_req`, 보고서 §7). 실행은 `NEEDS_USER` 로 끝나며 사유에 그 목록과 요구 필터 재작성 안내를 싣는다
- skip 된 REQ 는 조용히 사라지지 않는다 — `reason_class = "draft-stability-skip"` 로 종료 보고서 §7 과 부모 wave 검증의 `verification.residual` 에 잔여로 표면화한다
- `deprecated` / `frozen` → 즉시 HALT (정책 위반 / 의도된 제거, §0.G7 `lifecycle-gate-policy-stop`)
- target 비어있음 → HALT (`--req-filter` 실행은 제외)
- `--auto --skip-lifecycle-gate` 조합은 §1.3 에서 차단

본 절의 완화는 `draft` 한 종류에 한정한다 — `deprecated` / `frozen` 의 HALT, `--auto` 가 자식의 안전 우회 옵션(`--yes-all` 등)을 자동 생성하지 않는다는 §0.16 원칙, §5.1 의 나머지 예외는 그대로 유지한다.

### 4.4 MCP 미가용 fallback

1. `mcp__speckiwi__list_requirements(target, projection: "compact")` 호출 시도 — 요구 집합 실행은 요구마다 `mcp__speckiwi__get_requirement(id)`
2. 실패 시 `speckiwi list --target {target} --json` CLI fallback (요구 집합 실행은 요구마다 `speckiwi show <ID> --json`)
3. CLI 도 실패 시:
   - interactive → `AskUserQuestion("lifecycle gate 평가 불가 — 진행 여부 결정")` + worklog `lifecycle_gate_mcp_unavailable` 기록
   - `--auto` → HALT (안전 우선)
4. 평가 결과는 `state.lifecycle_gate_state.stability_snapshot` 에 저장 (REQ-ID → stability)

### 4.5 의사코드

```
FUNCTION APPLY_LIFECYCLE_GATE(state, args):
    IF args.skip_lifecycle_gate:
        worklog.append({event: "lifecycle_override", reason: "--skip-lifecycle-gate"})
        RETURN

    IF state.sds_path OR NOT state.req_filter:    # 1. 활성 target 확인 — --sds 없는 --req-filter 실행은 요구를 ID 로 읽으므로 활성 target 에 매이지 않는다 (§1.1)
        target = MCP_CALL_OR_CLI("get_active_target", fallback_cli="speckiwi active-target --json")
        IF NOT state.req_filter:                  # 활성 target 이 없어 멈추는 것은 --req-filter 없는 실행뿐 (§1.1)
            IF NOT target:
                HALT("활성 target 없음. speckiwi set_active_target 으로 지정 후 재실행")
        IF target != state.target_slug AND state.target_slug:
            AskUserQuestion(f"SDS target={state.target_slug} vs 활성 target={target} 불일치 — 진행?")

    # 2. read — 대상은 요구 집합(req_ids). --req-filter 실행과 요구 집합 실행은 요구마다 ID 로 읽는다 (§1.1)
    IF state.sds_path AND NOT state.req_filter:
        TRY:
            reqs = MCP_CALL(list_requirements, target=target, projection="compact")
        CATCH mcp_unavailable:
            TRY: reqs = CLI_FALLBACK(f"speckiwi list --target {target} --json")
            CATCH cli_failed:
                IF args.auto: HALT("MCP/CLI 모두 미가용, --auto 안전 우선 HALT")
                ELSE: AskUserQuestion("lifecycle gate 평가 불가, 진행 여부?")
    ELSE:
        TRY:
            reqs = [MCP_CALL(get_requirement, id=id) FOR id IN state.req_ids]   # --req-filter 실행과 요구 집합 실행 — 요구마다 ID 로 읽는다 (§1.1)
        CATCH mcp_unavailable:
            TRY: reqs = CLI_FALLBACK([f"speckiwi show {id} --json" FOR id IN state.req_ids])
            CATCH cli_failed:
                IF args.auto: HALT("MCP/CLI 모두 미가용, --auto 안전 우선 HALT")
                ELSE: AskUserQuestion("lifecycle gate 평가 불가, 진행 여부?")

    # 3. 분류
    stability_snapshot = {}
    status_snapshot = {}
    blocked = []
    FOR req IN reqs IF req.id IN state.req_ids:
        stability_snapshot[req.id] = req.stability
        status_snapshot[req.id] = req.status         # T-final 의 status_at_start 비교에 사용
        IF req.stability IN {"draft", "deprecated", "frozen"}:
            blocked.append(req)

    state.lifecycle_gate_state = {
        evaluated_at: NOW(),
        blocked_req_ids: [r.id FOR r IN blocked],
        stability_snapshot: stability_snapshot,
        status_snapshot: status_snapshot
    }
    SAVE_STATE(state)

    # 4. 차단 처리
    IF NOT blocked: RETURN

    IF NOT state.sds_path:                       # 요구 집합 실행 — 빼고 보고, 남은 요구가 없으면 HALT
        state.req_ids = [id FOR id IN state.req_ids IF id NOT IN [r.id FOR r IN blocked]]
        state.lifecycle_skips = [{req_id: r.id, reason_class: "draft-stability-skip"} FOR r IN blocked]
        SAVE_STATE(state)
        IF NOT state.req_ids: HALT("Stability gate 뒤 남은 요구 없음")
        RETURN

    deprecated_or_frozen = [r FOR r IN blocked IF r.stability IN {"deprecated", "frozen"}]
    IF deprecated_or_frozen:
        HALT(f"deprecated/frozen REQ 발견 (즉시 차단): {[r.id for r in deprecated_or_frozen]}")

    # draft 만 남은 경우 — SDS 는 나눌 수 없으므로 실행하지 않고 요구 필터로 돌려보낸다
    IF args.auto:
        worklog.append({event: "lifecycle_skip_per_req", auto: True, req_ids: [r.id FOR r IN blocked]})
        state.lifecycle_skips = [{req_id: r.id, reason_class: "draft-stability-skip"} FOR r IN blocked]
        SAVE_STATE(state)
        END_NEEDS_USER(f"[auto] draft REQ {[r.id for r in blocked]} — /kiwi-sds 요구 필터로 뺀 SDS 를 다시 쓰십시오")
    ELSE:
        choice = AskUserQuestion("draft REQ 차단", options=[
            "A) HALT — /kiwi-srs-feasibility 로 승급하거나 /kiwi-sds 요구 필터로 뺀 SDS 로 재시도 (권장)",
            "B) override 진행 (사용자 책임)"
        ])
        IF choice == "A": HALT("사용자 선택: HALT")
        worklog.append({event: "lifecycle_override", req_ids: [r.id FOR r IN blocked]})
        SAVE_STATE(state)
```

`END_NEEDS_USER(msg)` 는 자식을 띄우지 않고 실행을 끝낸다 — `run.status = "blocked"` 와 사유를 기록해 SAVE_STATE, 보고서(§6.3, 7번 절에 돌려보낸 draft REQ 목록)를 쓰고, §10 이벤트를 `NEEDS_USER` 로 emit 한 뒤 락을 풀고 반환한다. MAIN 으로 돌아가지 않으므로 spawn 도 §6.4 hand-off 도 없다.

종료 시 (T-final) `state.lifecycle_gate_state.stability_snapshot` 과 현재 stability 를 비교하여 drift 가 감지되면 보고서에 경고로 명시 (의도된 변경일 수도 있으므로 차단은 안 함).

---

## 5. `--auto` 가드레일 + 재개

### 5.1 severity 가드레일

| severity | `--auto` 동작 | interactive 동작 |
|---|---|---|
| `clarification` | `default_if_auto` 자동 채택 (부재 시 보수적 default) | 사용자에게 옵션 제시 |
| `business-decision` | **서브에이전트 자동 결정** (confidence ≥ 0.7 채택, 미만이면 critical 격상 — SSOT auto-option.md §4). §0.G7 critical_gates 매칭 항목은 예외로 HALT | 사용자에게 옵션 제시 |
| `rollback-confirmation` | "YES" 자동 승인 | 사용자에게 옵션 제시 |

**예외 (always HALT, 모드 무관)**:
- §4 lifecycle gate `deprecated`/`frozen` 차단 (`draft` 는 §4.3 요구 필터로 분리 — 예외 아님)
- 외부 모듈 영향 (kiwi-coder §0.G2)
- 기존 public 심볼의 삭제 · 시그니처 변경 버블업 (§0.G7 `existing-public-contract-change`) — 경로와 무관
- 기존 테스트의 **약화·삭제** 버블업 (§0.G7 `existing-test-weakened-or-deleted`) — 회귀 안전망 제거는 위원회 결정 대상이 아니다
- MCP mutation ≥10건 batch (kiwi-coder §0.8)
- T-final dryRun 거부 / transition guard 거부 (§0.G6)
- `--sds` 실행의 SDS SHA256 mismatch on `--resume` (§5.4)

### 5.2 NEEDS_USER 재spawn 상한 (§0.G3 재기재)

같은 실행에서 NEEDS_USER 3회 누적 시 (재spawn 한도) 2지선다:

- **(A) 추가 질문 1회 더 시도** — `attempts` 카운터는 계속 증가, 다음 NEEDS_USER 도착 시 다시 2지선다
- **(B) 중단 + blocked 기록** — `run.status = "blocked"`, `state.last_question` 보존, SAVE_STATE 후 RETURN (사용자가 `--resume` 으로 재개 가능)

### 5.3 FAILED 2지선다 (§0.G4 재기재)

- **(A) 같은 SDS 재시도** (처음부터) — `attempts` 증가, 재spawn
- **(B) 중단** — `run.status = "failed"`, `state.last_error` 보존

`--auto` 모드 동작: (A) 자동 재시도 1회 → 또 FAILED 면 사용자에게 에스컬레이션 (`--auto` 라도 무한 재시도 금지). 이 HALT 는 §0.G7 critical_gates `task-failure-escalation` 로 선언되어 있어, 게이트 표만 읽어도 중단 지점을 예측할 수 있다.

### 5.4 `--resume` 동작

`.kiwi/sessions/{run_id}/pm-state.json` 로드 후:

1. **`run.status = "done"` → 실행 skip**, T-final 이후 단계만 이어간다
2. **`run.status = "blocked"` + `last_question` 존재 → 재제시**: 사용자에게 질문 다시 보여주고 답변 받음 → 답변 주입 후 재spawn
3. **`run.status = "failed"` → 사용자 재시도 게이트**: 재시도/중단 2지선다
4. **`run.status = "running"` → 비정상 종료 의심**: 이전 세션이 강제 종료된 흔적. `pending` 으로 복구 후 사용자 확인 (interactive). `--auto` 시 자동 `pending` 복구 + 진행
5. **`sds_sha256` mismatch** (`--sds` 실행만): 외부에서 SDS 가 바뀌었다. 사용자 게이트 3지선다:
   - (A) 새 SHA 로 갱신 + `speckiwi sds check` 재실행 후 계속 진행 (의도적 수정)
   - (B) 중단 (멀티 PM 인스턴스 / 외부 변경 의심)
   - (C) diff 표시 후 재결정 (재귀)

재개는 pm-state 의 `req_ids` · `req_filter` · `sds_path` 로 돈다 — 재개 호출이 `--req-filter` 나 `--sds` 를 다시 주지 않아도 gate · kiwi-coder · T-final 은 처음 실행과 같은 집합을 같은 방식으로 읽고, 재개 호출의 인자가 이 값을 덮어쓰지 않는다.

재개할 세션은 `--run-id` 로, 없으면 재개 호출이 준 `--sds` · `--req-filter` 로 §0.14 의 공식을 다시 계산한 `run_id` 로 찾는다(`--sds` 와 `--req-filter` → `<sds-id>-<sha8>`, `--sds` 만 → sds-id, `--req-filter` 만 → `<target>-<sha8>`) — 찾으면 MAIN 은 집합을 다시 정하지 않고(열린 작업 후보 제안과 사용자 게이트 없음) 저장된 값으로 돌며, 찾지 못하면 새 실행을 시작하지 않고 멈춰 `--run-id` 를 묻는다.

재개 후 이번 실행이 쓰기 집합 안에 아무 변경도 남기지 않았으면 §10 의 무동작 재진입 규칙을 적용한다 — 이미 끝난 실행을 다시 부른 재개는 완료가 아니다.

`--auto + SHA mismatch` → §0.G7 critical_gates `sha-mismatch-on-resume` 인라인 — `--auto` 무관 HALT.

### 5.5 의사코드

```
FUNCTION HANDLE_QUESTIONS(questions, args):
    answers = {}
    FOR q IN questions:
        IF args.auto:
            SWITCH q.severity:
                CASE "clarification":
                    answers[q.id] = q.default_if_auto OR CONSERVATIVE_DEFAULT(q)
                    LOG(f"[auto] {q.id} = {answers[q.id]}")
                CASE "business-decision":
                    # SSOT auto-option.md §4: 서브에이전트 자동 결정. confidence ≥ 0.7 채택, 미만이면 critical 격상.
                    # §0.G7 critical_gates 매칭 항목 (path-heuristic-business-decision 등) 은 예외로 HALT.
                    IF MATCH_CRITICAL_GATES(q):
                        PRINT(f"⚠️ critical_gate 매칭 (§0.G7) — --auto 무관 HALT")
                        answers[q.id] = AskUserQuestion(q)
                    ELSE:
                        result = SPAWN_DECISION_SUBAGENT(q)   # SSOT §2 토폴로지
                        IF result.confidence >= 0.7:
                            answers[q.id] = result.decision
                            LOG(f"[auto] {q.id} = {result.decision} (subagent, conf={result.confidence})")
                        ELSE:
                            PRINT(f"⚠️ business-decision confidence<0.7 — critical 격상 HALT")
                            answers[q.id] = AskUserQuestion(q)
                CASE "rollback-confirmation":
                    answers[q.id] = "YES"
                    LOG(f"[auto] {q.id} = YES (rollback 자동 승인)")
        ELSE:
            PRINT(f"❓ [{q.severity}] {q.question}")
            PRINT(f"근거: {q.context}")
            FOR opt IN q.options:
                PRINT(f"  {opt.key}) {opt.label} → {opt.consequence}")
            answers[q.id] = COLLECT_ANSWER()
    RETURN answers


FUNCTION CONSERVATIVE_DEFAULT(q):
    # default_if_auto 부재 시 보수적 default:
    # - "기본값 유지", "변경 안 함", "기존 동작 보존" 같은 옵션 우선 선택
    # - 옵션 라벨에서 "유지" / "보존" / "기본" / "현행" 키워드 매칭
    FOR opt IN q.options:
        IF MATCH(opt.label, /유지|보존|기본|현행|skip|preserve|keep/i):
            RETURN opt.key
    # 매칭 실패 → 첫 옵션 (관습)
    RETURN q.options[0].key


FUNCTION HANDLE_FAILED(result, args):
    PRINT(f"⚠️ FAILED: {result.error.reason}")
    PRINT(f"시도한 것: {result.error.attempted}")

    IF args.auto AND state.run.attempts < 2:
        LOG("[auto] FAILED 1회 자동 재시도")
        RETURN "A"
    ELSE:
        RETURN AskUserQuestion(§0.G4 2지선다)


FUNCTION VERIFY_SHA_ON_RESUME(state, args):
    current_sds_sha = SHA256(state.sds_path)
    IF state.sds_sha256 == current_sds_sha:
        RETURN True

    IF args.auto:
        HALT("SDS SHA mismatch — §0.G7 critical_gates `sha-mismatch-on-resume` HALT")

    choice = AskUserQuestion("SDS 외부 변경 감지", options=[
        "A) 새 SHA 로 갱신 + sds check 재실행 후 계속 진행 (의도적 SDS 수정)",
        "B) 중단 (멀티 PM 의심)",
        "C) git diff 보기 후 재결정"
    ])
    SWITCH choice:
        CASE "A":
            LOAD_AND_CHECK_SDS(state.sds_path)
            state.sds_sha256 = current_sds_sha
            SAVE_STATE(state)
            RETURN True
        CASE "B":
            HALT("사용자 중단 — SHA mismatch")
        CASE "C":
            SHOW_DIFF(state.sds_path, state.sds_sha256, current_sds_sha)
            RETURN VERIFY_SHA_ON_RESUME(state, args)
```

---

## 6. 종료 마무리

### 6.1 실행 결과 판정

kiwi-coder 실행이 끝나면 PM 이 결과를 `run` 에 확정한다. `run.changed` 는 실행 시작 이후 쓰기 집합(`--sds` 면 SDS 쓰기 집합, 아니면 `base_sha` 이후 이 실행이 바꾼 경로 — 워커면 lane 쓰기 집합) 안에 새 commit 이 생겼거나 `git status --porcelain -- <쓰기 집합>` 이 비어 있지 않으면 `true` 다 — §10 의 무동작 판정이 이 값을 읽는다. `--commit-lane-work` 가 있고 `run.status = "done"` 이면 이 시점에 §1.5 대로 요구마다 테스트 커밋과 그 뒤의 구현 커밋을 만든다 — `run.commit_sha` 는 그 가운데 마지막 구현 커밋이다. 요구마다 두 커밋의 sha 는 `run.commits` 에 적는다(§2.2).

### 6.2 T-final SRS Status 마무리

`--no-final` 이 명시되면 본 절의 **요구 승급을 수행하지 않는다** (§1.5) — 한 요구가 여러 unit 에 걸칠 때 `all_done` 분모가 한 unit 의 몫이 되기 때문이다. 보고서 작성(§6.3)은 그대로 수행한다.

**SDS 없는 실행**: `req_ids` 의 요구마다 `speckiwi coverage --tests --ids <그 요구>` (MCP `check_test_sufficiency`) 가 gap 을 보고하지 않고 그것을 인용한 테스트가 통과한 요구만 `implemented` 로 올리고, 나머지는 gap 과 함께 보고한다. `nonTest` 에 실린 표식 AC 는 gap 이 아니어서 승급을 막지 않는다 — `implemented` 는 gap 만 보고 올리고, `evidenced=false` 인 미확인 비시험 AC 목록은 보고서에 적는다. `add_completed_work` 는 그 집합으로 기록하며 요약 종류는 `req-summary` 다. `--no-final` 이면 종전처럼 건너뛴다. 아래 의사코드가 두 경우를 함께 적는다 — `covered` 가 SDS 없는 실행의 coverage 조건이다.

**문제**: kiwi-coder 는 `update_status(in_progress)` 만 호출한다. 한 SDS 가 여러 요구를 구현하고 한 요구가 여러 SDS 에 걸칠 수 있어 자식 시야에서는 `implemented` 승급을 판단할 수 없다. PM 이 실행이 끝난 뒤 요구 집합(`--sds` 면 SDS `@req` 집합, `--req-filter` 도 주면 그 ID)을 일괄 마무리한다.

**의사코드**:

```
FUNCTION T_FINAL_SRS_MUTATION(state, args):
    # 1. read REQ 현재 status — --req-filter 실행과 요구 집합 실행은 요구마다 ID 로 읽는다 (§1.1)
    IF state.sds_path AND NOT state.req_filter:
        reqs = MCP_CALL(list_requirements, target=state.target_slug, projection="compact")
    ELSE:
        reqs = [MCP_CALL(get_requirement, id=id) FOR id IN state.req_ids]   # --req-filter 실행과 요구 집합 실행 — 요구마다 ID 로 읽는다 (§1.1)
    reqs_by_id = {r.id: r for r in reqs}

    # 2. proposals 생성 (forward-only) — 대상은 요구 집합(req_ids)
    STATUS_ORDER = ["planned", "in_progress", "implemented", "verified"]
    all_done = (state.run.status == "done")
    covered = state.req_ids IF state.sds_path ELSE COVERAGE_CLEAR(state.req_ids)   # SDS 없는 실행: coverage --tests --ids 가 gap 없고 인용 테스트가 통과한 요구
    proposals = []
    FOR req_id IN state.req_ids:
        req = reqs_by_id.get(req_id)
        IF NOT req: CONTINUE   # --req-filter 없는 --sds 실행: SDS 가 가리키지만 활성 target 에 없는 REQ — 무시 (--req-filter 실행은 부팅에서 없는 ID 로 멈춘다)
        current_idx = STATUS_ORDER.index(req.status) IF req.status IN STATUS_ORDER ELSE -1
        target_idx = STATUS_ORDER.index("implemented")

        state.req_coverage[req_id] = {
            status_at_start: state.lifecycle_gate_state.status_snapshot.get(req_id, req.status),   # 부팅 T0 시점 Status
            status_at_end: req.status,                                                              # T-final read 직후 Status (mutation 적용 전)
            stability_at_start: state.lifecycle_gate_state.stability_snapshot.get(req_id),
            all_done: all_done
        }

        IF all_done AND req_id IN covered AND current_idx < target_idx AND current_idx >= 0:
            proposals.append({ req_id: req_id, from: req.status, to: "implemented" })

    # 3. 사용자 승인 (--auto 면 자동, 단 backward transition 차단)
    # --review-hop-owned-by-parent(kiwi-pipeline 사이클)면 묻지 않고 FR-FLOW-194 AC-7(`--sds` 면 AC-9)대로 승급한다 — 역방향 차단·dryRun·validate_spec 게이트는 그대로 둔다
    IF proposals:
        IF NOT args.auto AND NOT args.review_hop_owned_by_parent:
            choice = AskUserQuestion(
                f"T-final 제안: {len(proposals)} 개 REQ 를 implemented 로 승급?",
                details=proposals,
                options=["A) 적용", "B) skip (pending_mutations 로 보고서 적재)", "C) per-REQ 개별 확인"]
            )
            IF choice == "B":
                state.pending_mutations = proposals
                worklog.append({event: "t_final_user_skipped"})
                RETURN
            IF choice == "C":
                proposals = [p FOR p IN proposals IF AskUserQuestion(f"{p.req_id}: {p.from} → {p.to} 적용?") == "yes"]

        # 4. 실제 mutation (사전 guard → apply → 기록)
        #
        # speckiwi `update_status` MCP schema (SSOT): { id: string, status: string } — 그 외 인자 없음 (dryRun 미지원)
        # speckiwi `add_completed_work` MCP schema (SSOT):
        #   필수 { date: "YYYY-MM-DD", summary: string }
        #   선택 { requirementIds: string[], target?: string, scope?: string,
        #          reportPaths?: string[], allowIncomplete?: boolean, dryRun?: boolean }
        # → MCP 에 sds_id / run_id / kind / entries 같은 임의 필드 전달 불가.
        #   sds-summary 메타는 summary 텍스트에 인코딩하고, 보고서 파일은 reportPaths 로 전달.
        is_pm_dry_run = (args.dry_run == True)

        FOR p IN proposals:
            TRY:
                IF is_pm_dry_run:
                    worklog.append({event: "t_final_dryrun_only", req_id: p.req_id, kind: "update_status"})
                ELSE:
                    MCP_CALL(update_status, id=p.req_id, status="implemented")
                state.final_mutations.append({
                    ts: NOW(), kind: "update_status", req_id: p.req_id,
                    from: p.from, to: "implemented", dry_run: is_pm_dry_run
                })

                # req-summary / sds-summary completed-work entry — REQ 별 1회 호출. speckiwi 표준 필드만 사용.
                summary_text = (
                    f"[{'sds' if state.sds_path else 'req'}-summary] run_id={state.run_id} "
                    f"sds={state.sds_path} "
                    f"— SDS 구현 완료, coder_run_id={state.run.coder_run_id}"
                )
                MCP_CALL(add_completed_work,
                    date=TODAY_DATE_YYYY_MM_DD(),
                    summary=summary_text,
                    requirementIds=[p.req_id],
                    target=state.target_slug,
                    reportPaths=([state.report_path] IF state.report_path ELSE []),
                    dryRun=is_pm_dry_run
                )
                state.final_mutations.append({
                    ts: NOW(), kind: "add_completed_work_sds_summary", req_id: p.req_id,
                    summary: summary_text, dry_run: is_pm_dry_run
                })
            CATCH mcp_error AS e:
                # MCP 일시 미가용 / transition guard 거부 등
                state.pending_mutations = state.pending_mutations + [p]
                worklog.append({event: "t_final_mcp_error", req_id: p.req_id, error: str(e)})

        SAVE_STATE(state)
```

**MCP 호출 시그니처 SSOT (요약)**:

| 호출 | 필수 인자 | 선택 인자 | 비고 |
|---|---|---|---|
| `update_status` | `id, status` | — | 본 호출에 `dryRun` 옵션 없음. PM 의 --dry-run flag 시 호출 자체를 skip |
| `add_completed_work` | `date, summary` | `requirementIds, target, scope, reportPaths, allowIncomplete, dryRun` | `requirementIds[]` 로 다중 REQ 묶기 가능하지만, REQ 별 1회 호출로 기록을 요구별로 남긴다 |

**실행이 성공으로 끝나지 않았을 때** (실패·차단) 해당 REQ 의 `all_done == False` → `update_status` 호출 안 함 (REQ 는 in_progress 또는 blocked 그대로 유지). `add_completed_work(req-summary)` · `add_completed_work(sds-summary)` 도 skip. 보고서 §6.3 에서 미완료 REQ 목록을 명시.

**Stability 변경 / verified 승급**: PM 권한 아님. Stability 변경은 kiwi-srs-feasibility, verified 전이는 kiwi-review-fix-loop `--close-reqs` 영역.

### 6.3 종료 보고서 + doculight 표시

`.kiwi/sessions/{run_id}/reports/pm-{ts}.md` 작성. **8개 섹션**:

1. **요약** — 요구 집합(`--sds` 면 SDS 경로) / 실행 status / attempts / 소요 시간
2. **실행 결과** — coder_run_id / result_summary / `run.changed` / commit sha (`--commit-lane-work` 일 때)
3. **req_coverage 표** — REQ-ID / 진입 시 status / 종료 시 status / all_done / verified 여부
4. **SRS mutation 로그** — `state.final_mutations` 시간순. `pending_mutations` 도 별도 명시 (MCP 미가용으로 보류된 항목, 사용자 수동 처리 안내)
5. **NEEDS_USER 이력** — severity 분포 + 질문 본문 요약
6. **`--auto` 자동 해소 항목** (있을 때만)
7. **lifecycle gate 초기 차단 항목** — `state.lifecycle_gate_state.blocked_req_ids` + 사용자 선택 (A/B) 또는 `--auto` 로 돌려보낸 draft REQ 목록. 돌려보낸 REQ 는 `reason_class` (`draft-stability-skip`) 와 함께 잔여로 열거하며, 잘라내지 않고 **전량** 적는다
8. **§6.4 hand-off** — 넘긴 인자와 (`--sds` 실행이면) `kiwi-sds --close` 두 호출의 결과(옮긴 결정, 지운 SDS 파일 — 미커밋), 또는 hand-off 하지 않은 사유 (`--no-final` / `--review-hop-owned-by-parent`). 보고서는 hand-off 앞에 쓰이므로 두 `kiwi-sds --close` 결과와 review-fix-loop 의 "후속 close 결과" 는 hand-off 가 끝난 뒤 이 절 끝에 덧붙인다

**Stability drift 경고** (§4 종료 시 비교): `lifecycle_gate_state.stability_snapshot` vs 종료 시점 stability 비교. drift 발견 시 §1 또는 §7 섹션 끝에 경고 박스 추가 (의도된 변경일 수도 있어 차단 안 함, 단 보고서에 명시).

**doculight MCP 표시**:

```
FUNCTION DOCULIGHT_DISPLAY(report_path, args, state):
    IF args.no_doculight:
        worklog.append({event: "doculight_skip", reason: "--no-doculight"})
        RETURN

    IF NOT MCP_TOOL_AVAILABLE("mcp__doculight__open_markdown"):
        worklog.append({event: "doculight_skip", reason: "mcp_unavailable"})
        PRINT(f"보고서: {report_path}")   # fallback: 경로만 출력
        RETURN

    TRY:
        IF state.doculight_viewer_id:
            # --resume 후속 실행 — 기존 viewer 갱신
            MCP_CALL(mcp__doculight__update_markdown,
                     viewer_id=state.doculight_viewer_id,
                     file=report_path)
            worklog.append({event: "doculight_updated", viewer_id: state.doculight_viewer_id})
        ELSE:
            # 신규 viewer 열기
            result = MCP_CALL(mcp__doculight__open_markdown, file=report_path)
            state.doculight_viewer_id = result.viewer_id
            SAVE_STATE(state)
            worklog.append({event: "doculight_opened", viewer_id: result.viewer_id})
            PRINT(f"보고서 viewer 열림: viewer_id={result.viewer_id}")
    CATCH AS e:
        worklog.append({event: "doculight_skip", reason: f"call_failed: {e}"})
        PRINT(f"보고서: {report_path}")
```

doculight 호출은 best-effort. 실패해도 PM 정상 종료 흐름 유지 (보고서 마크다운은 디스크에 작성되어 있음).

### 6.4 kiwi-review-fix-loop hand-off

단독 실행은 끝에서 **항상** `kiwi-review-fix-loop` 로 넘긴다 — 미루거나 건너뛰는 갈래는 두지 않는다. 끝은 실행이 `done` 또는 `failed` 로 확정된 때다. `blocked` 는 끝이 아니라 멈춤이며 `--resume` 으로 이어간다.

```
Skill(skill="kiwi-review-fix-loop",
      args="--req-filter {state.req_ids 를 쉼표로 이음}\
            {' --close-reqs' if CLOSE_SAFE(state) else ''}\
            {' --auto' if args.auto else ''}{' --max' if args.max else ''}\
            {' --model ' + args.model if args.model else ''}{LOOP_FLAGS}{' --skip-clean-code' if state.clean_code_skip is True else ' --keep-clean-code' if state.clean_code_skip is False else ''}")
```

- SDS 없는 실행은 `kiwi-sds --close` 를 부르지 않는다 — 닫을 SDS 가 없다. 열린 SDS 를 보고만 한 실행(§1.1)도 그 SDS 를 닫지 않는다(FR-FLOW-183 AC-1). `--sds` 실행은 §6.4.1 의 세 호출로 넘긴다.
- `--req-filter` 는 이 실행의 요구 범위를 넘긴다(`--sds` 실행은 `--sds` 도) — review-fix-loop 의 마지막 단계인 테스트 충분성 확인(`_shared/kiwi/test-sufficiency.md`)이 이 실행의 범위를 본다.
- `--close-reqs` 는 실행이 `done` 으로 끝나 T-final 이 요구를 `implemented` 로 올렸을 때(`CLOSE_SAFE`) — `--sds` 실행은 옮기기도 끝났을 때(`MOVED`) — 만 붙인다. 실행이 `failed` 이거나 critical 로 격상된 NEEDS_USER 가 남은 채로 `--close-reqs` 를 붙이는 것은 §0.G7 `followup-review-fix-loop-close-unsafe` 가 막는다 — 되감을 수 없는 `verified` 를 향하기 때문이며 `--auto` 도 이 멈춤을 덮지 못한다. 그 경우에도 hand-off 는 `--close-reqs` 없이 돈다.
- `--no-final` 이 있으면 hand-off 하지 않는다 — 워커 실행이며 리뷰는 호출자가 돈다.
- 빠른 처리 신호(`kiwi-review-fix-loop` 클린 코드 라운드 블록)가 있으면 부팅 때 클린 코드 검사를 건너뛸지 한 번만 묻고(`--auto` 면 묻지 않고 건너뛴다) 답을 받은 즉시 `pm-state.json` 의 `clean_code_skip` 에 `true` 또는 `false` 로 기록한다 — `true` 면 위 hand-off 호출과 §6.4.1 의 리뷰 호출에 `--skip-clean-code` 를, `false` 면 `--keep-clean-code` 를 더하고, `--resume` 은 다시 묻지 않고 기록된 값을 따른다. `--no-final` 이나 `--review-hop-owned-by-parent` 로 hand-off 하지 않는 실행은 묻지 않는다 — 리뷰 hop 과 그 질문은 호출자의 것이다.
- 부모(호출자)가 `--skip-clean-code` 나 `--keep-clean-code` 를 넘겼으면 묻지 않고 그 답을 부팅 때 `pm-state.json` 의 `clean_code_skip` 에 기록하고, 위 hand-off 호출과 §6.4.1 의 리뷰 호출에 그 인자를 그대로 더한다 — 리뷰 hop 을 넘겨받지 않는 부모(예: `kiwi-pipeline` 의 단일 단계 `--run`)가 받은 답도 이렇게 리뷰 hop 에 닿는다(`kiwi-review-fix-loop` 클린 코드 라운드 블록).
- `--review-hop-owned-by-parent` 를 **명시적 인자로** 받으면 hand-off 하지 않는다 — 부모(`kiwi-pipeline` 사이클)가 이 실행 뒤 리뷰 홉을 직접 돈다. 인자가 없으면 진입 경로를 추론하지 않고 언제나 넘긴다.
- 부모 PM 의 `--model` / `--max` / `--mini` / `--loops N` 은 args 에 전파한다 (loop-option.md §6).
- review-fix-loop 의 종료 상태 (`closed_reqs.json`) 는 본 PM 보고서 8번 절 끝의 "후속 close 결과" 에 첨부 (review-fix-loop 종료 직후 갱신, best-effort).
- PM 자체는 `update_status("verified")` 를 호출하지 않는다 — verified 전이는 review-fix-loop §6.6 의 몫이다 (§0.12 mutation 분담 SSOT 불변).

#### 6.4.1 `--sds` 실행의 hand-off (FR-FLOW-183)

`--sds` 실행은 리뷰 앞뒤로 `kiwi-sds --close` 를 부른다 — 위 호출 대신 아래 세 호출이다:

```
Skill(skill="kiwi-sds", args="--close {state.run_id}{' --auto' if args.auto else ''}{' --max' if args.max else ''}{' --model ' + args.model if args.model else ''}{LOOP_FLAGS}")          # CLOSE_SAFE 일 때만 — 옮기기
MOVED = CLOSE_SAFE(state) AND check_sds(state.sds_path).status == "closed"
Skill(skill="kiwi-review-fix-loop",
      args="--req-filter {state.req_ids 를 쉼표로 이음} --sds {state.sds_path}\
            {' --close-reqs' if MOVED else ''}\
            {' --auto' if args.auto else ''}{' --max' if args.max else ''}\
            {' --model ' + args.model if args.model else ''}{LOOP_FLAGS}{' --skip-clean-code' if state.clean_code_skip is True else ' --keep-clean-code' if state.clean_code_skip is False else ''}")
Skill(skill="kiwi-sds", args="--close {state.run_id}{' --auto' if args.auto else ''}{' --max' if args.max else ''}{' --model ' + args.model if args.model else ''}{LOOP_FLAGS}")          # MOVED 일 때만 — 삭제
```

- `kiwi-sds --close` 는 `CLOSE_SAFE` 일 때, 곧 hand-off 가 `--close-reqs` 를 붙일 때만 두 번 부른다 — 리뷰 앞에서 SDS 의 해석 결정을 SRS 로 옮기고(승급 전이어야 한다, FR-FLOW-183), 리뷰와 그 마지막 단계인 테스트 충분성 확인 뒤에 요구가 모두 승급됐으면 SDS 파일을 지운다 (`kiwi-sds` §3). 인자는 이 실행의 SDS id(`state.run_id`, §0.14)와 리뷰 호출과 같은 `--auto` / `--max` / `--model` / 루프 플래그다. 첫 호출 뒤 `check_sds` 로 SDS Status 를 다시 읽어 `closed` 가 아니면(옮기기가 `sds-close-after-promotion` · `stability-frozen-violation` · `validate-spec-error` 등으로 멈춤) 옮기기가 끝나지 않은 것이다 — 리뷰는 `--close-reqs` 없이 돌고, 두 번째 호출은 하지 않으며, 멈춘 gate id 를 보고서 8번 절에 적는다. 승급은 옮기기가 끝난 뒤에만 온다(FR-FLOW-183). `--close-reqs` 없이 넘기는 실행은 승급하지 않으므로 SDS 를 닫지 않는다 — 닫힌 SDS 는 다음 kiwi-pm 실행이 받지 않는다(§1.1). 지운 파일은 커밋하지 않으므로 보고서에 그렇게 적는다.

---

## 7. 호환성 / 에러 처리

### 7.1 입력 무결성 게이트 (T-1)

| 실패 조건 | 동작 |
|---|---|
| 요구 집합이 비었음 (§1.1 · §4) | HALT |
| `--req-filter` 의 ID 를 `get_requirement` 가 찾지 못함 — 처음 실행과 재개 모두 (§1.1) | HALT — kiwi-coder 전에 그 ID 를 적는다 |
| `--sds` 와 함께 준 `--req-filter` 의 ID 가 SDS `@req` 집합에 없음 (§1.1) | HALT — kiwi-coder 전에 그 ID 를 적는다 |
| `--sds <path>` 의 파일 없음 | HALT — "`/kiwi-sds` 로 SDS 를 먼저 작성·합의하십시오" |
| 경로가 `docs/sds/*.sds.md` 가 아님 | HALT |
| `Profile ≠ lite` | HALT — tdd step `design.md` 는 `/kiwi-tdd` 몫 |
| Status ≠ `agreed` | HALT — `/kiwi-sds` 로 합의 |
| `check_sds` / `speckiwi sds check` error ≥1 | HALT — 진단 코드와 줄을 보고하고 `/kiwi-sds` 로 수정 |
| SDS `@req` 집합이 비어 있음 | HALT |
| `run_id` 정규식 위반 (§0.14) | HALT |

### 7.2 런타임 에러

| 상황 | 대응 |
|---|---|
| Agent 자식 timeout | 2회 재시도 후 FAILED → 2지선다 (§0.G4) |
| 자식 JSON 파싱 실패 | 1회 재spawn 시 "단일 JSON 만" 강조 재주입, 실패 시 FAILED |
| 자식이 빈 응답 / 산문만 반환 | JSON 파싱 실패와 동일 처리 |
| `pm-state.json` 손상 (parse error) | `.bak` 복구 시도 → 실패 시 사용자 동의 후 새 상태 생성 |
| MCP 미가용 (`check_sds` / lifecycle gate read) | speckiwi CLI fallback → 둘 다 실패 시 사용자 진행 동의 또는 `--auto` HALT (§4.4) |
| MCP 미가용 (T-final update_status) | `state.pending_mutations[]` 적재 + 보고서 명시 + 사용자 수동 처리 안내 |
| `update_status` transition guard 거부 (MCP 응답 reject) | catch → `state.pending_mutations[]` 적재 + 보고서 명시 + 사용자 수동 처리 안내. 강제 우회 없음. (`update_status` MCP 에 dryRun 옵션 없음 — 사전 시뮬레이션 불가, 호출 시점에 거부 가능성 catch) |
| 자식이 `update_status` backward 시도 | kiwi-coder §0.G5 자체 차단. PM 무대응 |
| `--auto` + business-decision NEEDS_USER | 서브에이전트 자동 결정 (conf ≥ 0.7 채택, 미만 시 critical 격상 HALT — SSOT auto-option.md §4). §0.G7 critical_gates 매칭 시 즉시 HALT |
| `--auto` + lifecycle gate `draft` | 요구 집합 실행은 그 요구를 빼고 진행 + 잔여 보고. `--sds` 실행은 SDS 를 실행하지 않고 요구 필터로 돌려보냄 + 잔여 보고 (§4.3). `deprecated`/`frozen` 은 종전대로 HALT |
| `--sds` 실행의 SDS SHA256 mismatch on `--resume` | 사용자 게이트 3지선다 (§5.4). `--auto` 면 HALT |
| `pm.lock` 30분 stale | 자동 해제 + 경고 log |
| `pm.lock` 다른 host 활성 | 명시적 차단 (`--force` 필요) |
| `run.status="running"` 잔존 on `--resume` | `pending` 으로 복구 + 사용자 확인 (interactive) / `--auto` 자동 복구 |

### 7.3 Out of Scope (v0.1)

- SRS / feasibility / SDS / PRD 작성 스킬 자체 호출 (각각 kiwi-srs, kiwi-srs-feasibility, kiwi-sds, kiwi-prd 영역) — §6.4.1 의 `kiwi-sds --close` 마감 호출(`--sds` 실행)만 예외다. 사이클은 kiwi-srs 에서 시작한다(PRD 가 없으면 kiwi-srs 가 kiwi-prd 를 먼저 부른다)
- SDS 수정 (kiwi-sds 영역 — 설계가 틀렸으면 NEEDS_USER 로 올린다)
- 구현 리뷰 (kiwi-review-fix-loop 영역 — kiwi-pm 은 §6.4 에서 그 스킬로 넘길 뿐 직접 리뷰하지 않는다)
- 풀 파이프라인 오케스트레이션 (kiwi-pipeline 영역)
- Stability 변경 (kiwi-srs-feasibility 영역)
- verified 승급 (kiwi-review-fix-loop `--close-reqs` 영역에 위임)
- `--headless` 모드 (Agent 도구 단일 모드 정책)
- 비용 / 토큰 추적 (Agent 도구 usage 노출 후 검토)
- 여러 SDS 동시 실행 (`pm.lock` 의도 — 병렬 wave 는 워크트리마다 kiwi-pm 하나가 돈다)
- snoworca 시리즈 호출 (CLAUDE.md / .skillfactory CLAUDE.md 금지)

---

## 8. 호출 예시

```bash
# 기본 실행 (interactive) — 요구 ID 집합
/kiwi-pm --req-filter FR-TODO-001,FR-TODO-002

# 사용자가 준 SDS 로 구현
/kiwi-pm --sds docs/sds/4.0.0-todo-service.sds.md

# 자동 모드 + 비용 절감
/kiwi-pm SDS_PATH=docs/sds/4.0.0-todo-service.sds.md --auto --model claude-sonnet-4-6

# 이전 세션 재개
/kiwi-pm SDS_PATH=docs/sds/4.0.0-todo-service.sds.md --resume

# stale lock 강제 해제 후 재개
/kiwi-pm SDS_PATH=docs/sds/4.0.0-todo-service.sds.md --resume --force

# doculight 끄고 자동 실행 (CI 환경 등)
/kiwi-pm SDS_PATH=docs/sds/4.0.0-todo-service.sds.md --auto --no-doculight
```

---

## 9. 설계 요약

`/kiwi-pm` v0.1 은 요구 ID 집합(사용자가 주면 합의된 lite SDS 한 파일)을 입력으로 받아 **그 작업을 `Agent` 도구로 kiwi-coder 자식 실행 하나에 격리 spawn** 하는 runner. PM 책임 6항:

1. **부팅 입력 확정 + lifecycle gate** — 요구 집합을 확정하고(`--sds` 면 `check_sds` 로 lite SDS 를 검사하고), speckiwi `get_requirement`(요구 집합 실행) 또는 `list_requirements` read 로 그 집합의 Stability ∈ {evolving, stable} 만 진행 허용 (§4)
2. **호출 하나 = kiwi-coder 실행 하나 + 3상태 프로토콜** — `Agent` 자식 결과를 TASK_DONE / NEEDS_USER / FAILED 로 분기 (§3)
3. **`--auto` severity 가드레일** — clarification 자동 / business-decision 서브에이전트 자동 결정 (conf ≥ 0.7 채택, 미만 시 critical 격상) / rollback-confirmation 자동 승인 (§5.1, SSOT auto-option.md §4)
4. **T-final REQ status 마무리** — 실행이 성공으로 끝났으면 요구 집합(`--sds` 면 SDS `@req` 집합)에 `update_status(id, "implemented")` + `add_completed_work(date, summary, requirementIds, target, reportPaths)` (§6.2) — `--sds` 와 `--req-filter` 를 함께 주면 대상은 `--req-filter` 의 ID 다
5. **보고서 작성 + doculight MCP 표시** — 8섹션 마크다운 + (가용 시) `open_markdown` (§6.3)
6. **리뷰 hand-off** — 단독 실행이면 끝에서 항상 `kiwi-review-fix-loop` 로 넘긴다. `--sds` 실행이 `--close-reqs` 를 붙이면 그 앞뒤로 `kiwi-sds --close` 를 부른다 (§6.4.1)

### MCP 호출 분담 표 (speckiwi 실제 schema)

| 호출 | 호출자 | 시점 | 시그니처 |
|---|---|---|---|
| `check_sds` (read) | **kiwi-pm** | T-1 입력 검사 (`--sds`) | `{path}` |
| `get_active_target` (read) | **kiwi-pm** | T0 lifecycle gate (`--sds` 없는 `--req-filter` 실행은 제외) | `{}` |
| `get_requirement` (read) | **kiwi-pm** | T-1 `--req-filter` 확인 · T0 / T-final (`--req-filter` · 요구 집합 실행) | `{id}` |
| `list_requirements` (read) | **kiwi-pm** | T-1 열린 작업 후보 · T0 / T-final (필터 없는 `--sds` 실행) | `{target?, status?, stability?, scope?, tag?, type?}` |
| `add_trace_link` | kiwi-coder (자식) | 실행 종료 시 (Code anchor) | `{id, type, reference, relation, [notes]}` (flat) |
| `add_verification_evidence` | kiwi-coder (자식) | 실행 종료 시 | `{id, type, reference, [covers, notes]}` |
| `update_status(in_progress)` | kiwi-coder (자식) | 실행 시작 시 | `{id, status: "in_progress"}` |
| `add_completed_work` (실행 요약) | kiwi-coder (자식) | 실행 종료 시 — SDS-AC/test 증거 | `{date, summary, [requirementIds, target, scope, reportPaths, allowIncomplete, dryRun]}` |
| `update_status("implemented")` | **kiwi-pm** | T-final, 실행이 성공으로 끝났을 때 (조건부, forward-only) | `{id, status: "implemented"}` (dryRun 인자 없음) |
| `add_completed_work`(`req-summary` / `sds-summary`) | **kiwi-pm** | T-final, 실행 단위 요약 메타 entry |
| `mcp__doculight__open_markdown` / `update_markdown` | **kiwi-pm** | T-final 보고서 작성 직후 (가용 시) |

---

## 10. Pipeline event emit (의무)

`~/.claude/skills/_shared/kiwi/pipeline-event.md` v1.0.0 의 §2 schema 와 §5 emit 패턴을 따라 본 스킬 1회 실행 의 §6.4 hand-off 직전 `./kiwi/pipeline.jsonl` 에 정확히 1줄 append. 멱등성: 동일 `run_id` 의 이벤트가 이미 존재하면 skip.

- 멱등 키: 재진입 실행은 `{run_id}#r{n}` 를 쓴다(`pipeline-event.md` §5.4) — 멱등 skip 은 **같은 키**에만 적용되며, 같은 키가 아니면 skip 하지 않는다. `--resume` 로 같은 SDS 를 다시 도는 재진입이 이벤트를 남기지 못하면 체인이 볼 새 `TASK_DONE` 이 없다.

**자식 emit 흡수 책임**: kiwi-pm 이 자식(`kiwi-coder`) 을 spawn 하는 경우 자식은 자체 emit 하지 않는다 (§7 자식 컨텍스트 SSOT). 본 스킬이 실행 종료 시 1줄로 통합 emit.

- `skill`: `"kiwi-pm"`
- `status`: 실행 `done` + T-final mutation 성공 = `TASK_DONE`; business-decision 버블업 또는 `--sds` 실행에서 `--auto` 가 draft REQ 로 SDS 를 돌려보냄(§4.3, `draft-stability-skip`) = `NEEDS_USER`; 실행 `failed` = `FAILED`
  - **무동작 재진입은 완료가 아니다**: 이번 kiwi-coder 실행이 쓰기 집합(워커면 stage lanes lock 이 기록한 lane 쓰기 집합, `--sds` 면 SDS 쓰기 집합) 안에 commit 도 작업 트리 변경도 남기지 않았으면(`run.changed = false`) `TASK_DONE` 이 아니라 `no-op` 사유를 실은 `NEEDS_USER` 를 반환한다 — 아무것도 하지 않은 재진입이 성공으로 기록되면 부모의 개선 루프가 같은 finding 을 상한 소진까지 반복한다.
- `next_hint`: SDS 없는 실행은 `"kiwi-review-fix-loop"` (`CLOSE_SAFE` 면 `--close-reqs` 와 함께). `--sds` 실행은 `CLOSE_SAFE` 면 `"kiwi-sds"` — 다음 단계는 승급 전 옮기기 `kiwi-sds --close <sds-id>` 이고 그 뒤가 `kiwi-review-fix-loop --close-reqs` 다 (FR-FLOW-183, §6.4). 아니면 `"kiwi-review-fix-loop"` (`--close-reqs` 없이 리뷰). 이벤트는 §6.4 hand-off 앞에 쓴다 — 이미 돈 홉을 가리키지 않는다
- `req_ids`: T-final 에서 `update_status("implemented")` 호출한 REQ-ID 배열
- `artifacts.sds_files`: `--sds` 실행이면 입력 SDS 경로 하나를 담은 배열, 아니면 빈 배열 (`pipeline-event.md` §2 스키마)
- `artifacts.analysis_dir`: `.kiwi/sessions/{run_id}/`
- `artifacts.regression_baseline`: 자식 kiwi-coder 가 반환 JSON 에 실어 돌려준 `regression_baseline_path`(`state.run.regression_baseline_path`). `null` 이면 이 키를 싣지 않는다 — kiwi-pipeline 이 이 값을 리뷰 홉의 `--regression-baseline` 으로 넘긴다
- `notes`: 실행 통계 ("attempts:1 changed:true") + req-summary / sds-summary entry id 권장

`--no-pipeline-emit` 이 명시되면 본 절의 append 를 **수행하지 않는다** (§1.5) — 오케스트레이션된 unit 이 자기 이름으로 남기는 기록은 run 을 잘못 기술하기 때문이다.

emit 실패는 best-effort.
