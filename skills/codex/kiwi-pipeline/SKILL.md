---
name: kiwi-pipeline
description: "kiwi-* 스킬 파이프라인 메타 오케스트레이터. 공식 workflow tools(`workflow_pipeline_tail`, `workflow_pipeline_status`, `get_next_work_order`, `workflow_pipeline_emit`)로 직전 이벤트를 읽고 다음 단계를 추천한 뒤 사용자 게이트 후 자동 진행한다. 결정표 T1 (직전 skill × status → next_hint) 적용 + Codex clarification gate 다지선다 + --auto 모드 자동 진행 (FAILED/NEEDS_USER 는 자동 진행 차단). 이벤트 부재 시 시작 후보 (kiwi-srs / kiwi-srs-from-code) 제안. 마지막 N 이벤트 통계 출력 (스킬별 횟수 / 평균 소요 / 마지막 실행 시각). 트리거 — kiwi pipeline, 파이프라인 상태, 다음 단계 추천, kiwi 다음 뭐 해, pipeline status, kiwi next step, 파이프라인 진행, kiwi 자동 진행, pipeline resume, 다음 스킬 추천. 옵션 — --auto (사용자 게이트 우회 자동 진행), --tail=N (마지막 N 이벤트 표시), --stats (통계만 출력), --run (추천 후보 즉시 실행). 기본 동작은 §2.5 전체 사이클(kiwi-srs → … → kiwi-review-fix-loop)이며, 체인을 돌리지 않으려면 --none-cycle 을 명시한다."
---
> Kiwi MCP rule: normal target-scoped SRS reads and writes (status, stability, criteria, evidence, trace links, completed work) require working `speckiwi mcp`. CLI is diagnostic/remediation only, except one worktree case outside orchestrator runs (root instructions, Per-call workspace root item 4).
# kiwi-pipeline v0.1

> Codex clarification gate means: ask the user directly in Default mode; use `request_user_input` only in Plan mode when that tool is available.
> Model tier terms are role guidance, not provider names: `high-reasoning`, `standard`, and `lightweight` map to the current Codex model and effort options available in the session.

## Official Workflow Tool Policy

Workflow 상태 조회·다음 작업 선택·이벤트 기록의 정상 경로는 MCP `workflow_pipeline_tail`, `workflow_pipeline_status`, `get_next_work_order`, `workflow_pipeline_emit` 또는 동일 기능의 `speckiwi workflow ...` CLI 이다. Raw file append/read 는 degraded mode 에서만 허용하며, 반드시 capturing tool diagnostics, affected artifact paths, active target, follow-up requirement or candidate ID 를 사용자 보고와 pipeline notes 에 남긴다.

`kiwi-*` 스킬 시리즈의 **파이프라인 상태 추적·다음 단계 추천·자동 진행** 메타 스킬. SSOT 는 공식 workflow tools 가 해석한 pipeline event stream 이며, raw JSONL 파일은 degraded mode fallback artifact 이다.

이 스킬은 *직접 작업을 수행하지 않는다* — 다른 kiwi-* 스킬을 순서대로 spawn 하거나, 작업 입력도 `--run` 도 없으면 다음 호출 순서를 권고한다. spawn 여부는 작업 입력이 정하며 `--auto` 가 정하지 않는다(§1.2).

본 스킬의 책임:
1. 작업 입력이 실린 호출에서 §2.5 전체 사이클을 순서대로 spawn (기본값)
2. `workflow_pipeline_tail` / `workflow_pipeline_status` 로 마지막 N 이벤트 읽기
3. `get_next_work_order` 와 직전 이벤트 분석으로 다음 단계 후보 도출 (Table T1)
4. 사용자 게이트 (`Codex clarification gate`) 또는 자동 진행
5. 자기 실행도 `workflow_pipeline_emit` 로 1줄 이벤트 기록

---

## 0. 공통 규약 (SSOT)

| 키 | 규칙 |
|---|---|
| §0.1 | **이벤트 SSOT**: `../_shared/kiwi/pipeline-event.md` v1.0.0 가 schema·파일위치·emit 규칙의 SSOT. 본 문서는 *사이클 오케스트레이션 · read · 다음 단계 추천* 을 담당. |
| §0.2 | **기본값은 §2.5 전체 사이클이고, 그 사이클은 mutation 한다**: 기본 호출은 자식 스킬을 거쳐 SRS(`kiwi-srs`), 작업 트리(`kiwi-pm` · `kiwi-coder` 와 테스트 충분성 확인이 띄우는 채우기 서브에이전트), 요구 status(`kiwi-review-fix-loop --close-reqs`)에 닿는다. `--sds` 면 SRS(`kiwi-sds --close` 마감), 작업 트리(`kiwi-sds`), git 기록(SDS 마감이 지우는 SDS 파일 — 본 스킬은 커밋하지 않으므로 다음 커밋이 싣는다)이 더해진다. 본 스킬이 **직접** mutation 하는 것은 없다 — **예외 하나 — §2.6 워크트리 격리**(`--wt` 또는 격리 요청)에서 `git worktree add` 로 전용 worktree 를 생성한다(FR-FLOW-027). 그 외 부작용 = `workflow_pipeline_emit` 로 자기 실행 이벤트 1줄 기록. |
| §0.3 | **/snoworca-\* 호출 절대 금지**. kiwi-* 시리즈만 Codex skill invocation prose로 안내하거나 실행한다. |
| §0.4 | **--auto 안전 게이트**: 직전 이벤트 `status ∈ {NEEDS_USER, FAILED}` 시 --auto 라도 자동 진행 차단 + 사용자 결정 강제. |
| §0.5 | **자기 무한 루프 방지**: 본 스킬의 `next_hint` 가 `kiwi-pipeline` 인 경우 자동 진행 불가 (사용자 확인 의무). 직전 본 스킬 이벤트의 `next_hint` 가 `kiwi-pipeline` 이고 **이번 호출이 그 이벤트를 따라 자동 진행된 것**이면 ERROR. 사용자가 직접 다시 부른 것은 루프가 아니므로 발동하지 않는다 — 사이클 뒤에 상태를 한 번 보고 다음 작업을 시작하는 흐름이 정확히 그것이다. 자동 진행 여부가 불명하면 발동하지 않는다(fail-open). |
| §0.6 | **project signature-ban instruction** + **project change-history policy**. 본 스킬 본문에 변경 이력 섹션 없음 — git history 가 SSOT. |
| §0.7 | **사용자 확인 의무**: 추천 후보 ≥2 개 / `next_hint = null` 이고 `notes` 가 모호 사유를 적은 경우 / 자기 호출 충돌 / schema major mismatch — 모두 `Codex clarification gate` 단일 호출 분해. §2.5 체인 핸드오프로 다음 단계가 고정된 경우에 한해 "추천 후보 ≥2 개" 항목에서 제외한다 (§6.2). `status` 가 `TASK_DONE` 인 이벤트의 그 밖의 `next_hint = null` 은 §5.3 대로 묻지 않고 종료를 보고하고, `status` 가 `NEEDS_USER`·`FAILED` 인 이벤트는 §0.4 대로 사용자 결정을 받는다. |
| §0.8 | **best-effort emit**: 자기 jsonl emit 실패가 본 작업 (추천 출력) 의 실패로 이어지면 안 됨. emit 실패 시 stderr WARN. |
| §0.9 | **외부 스킬 spawn 모드**: 작업 입력이 실렸거나 `--run` 이 지정되면 대상 스킬을 Codex skill invocation prose로 실행하거나, 가능한 delegation 도구가 있으면 해당 스킬을 별도 작업으로 위임한다. 추가 옵션은 prompt 끝에 인계. |
| §0.10 | **`--auto` 옵션 SSOT**. 본 스킬은 `../_shared/kiwi/auto-option.md` v1.0 을 따른다. 본 스킬의 고유 `--auto --run` semantics 는 유지하되 §0.AG critical_gates[] 는 항상 HALT. |
| §0.11 | **`--mini` / `--loops N` 옵션 SSOT**. 본 스킬은 `../_shared/kiwi/loop-option.md` v1.0 을 따른다. `--mini` = 검증-개선 루프 라운드 상한 3, `--loops N` = 라운드 상한 N(정수 ≥1). 동시 지정 시 **`--loops` 우선(경고)**. `--max` 와 직교(조합). 상한 도달 시 잔여 finding 보고(안전 게이트 불우회) |
| §0.12 | **SDS 는 opt-in**. 사이클이 `kiwi-sds` 를 부르고 SDS 로 구현하는 것은 사용자가 `--sds` 를 주거나(`--from=sds` · 사용자가 준 `--sds-id` 포함, §1.2) 말로 요청할 때뿐이다 — opt-in 이 없으면 SDS 를 쓰지 않고 SDS 로 구현하지도 않는다. `docs/sds/` 에 SDS 가 있다는 것만으로는 요청이 아니다 (§2.5.5) |
| §0.13 | **클린 코드 답은 멈춘 사이클을 넘어 이어진다**: 빠른 처리 신호로 받은 클린 코드 답은 자기 이벤트 `notes` 에 `clean_code_skip=true` 또는 `clean_code_skip=false` 로 남고, 리뷰 홉 전에 멈춘 사이클을 잇는 호출(`--from=<stage>` · 자식 `--resume` 뒤 T1 추천)은 그 값을 읽어 다시 묻지 않고 같은 플래그를 리뷰 홉에 넘긴다 (§2.5.3) |
| §0.14 | **클린 코드 답은 한 단계만 부르는 자식에도 간다**: 작업 입력 없는 단일 단계 `--run` 이나 T1 추천으로 리뷰 홉에 이르는 자식(`kiwi-pm` · 단독 `kiwi-coder` · `kiwi-tdd` · `kiwi-review-fix-loop`)을 부를 때도 §0.13 의 답을 `--skip-clean-code` 또는 `--keep-clean-code` 로 넘긴다 (§7) |
| §7 참고 | `--mini`/`--loops N` 를 spawn 하는 모든 kiwi 하위 스킬에 전파 (loop-option.md §6) |

### §0.AG — `--auto` critical_gates[]

| gate_id | reason | location |
|---|---|---|
| `pipeline-event-needs-user-or-failed` | 직전 이벤트가 NEEDS_USER/FAILED 이면 원 작업자의 사용자 결정이 필요 | §6.3 / §6.4 |
| `self-recursive-spawn` | `kiwi-pipeline` 자기 호출 반복 방지. 직전 두 이벤트만 보는 검사로는 기본 사이클의 자식 다섯에 가려 발동하지 못한다 — **자기 자신을 자동 진행으로 다시 부른 경우에만** 발동한다(직전 본 스킬 이벤트의 `next_hint == kiwi-pipeline` + 자동 진행). 사용자의 재호출과 사이가 빈 조회성 실행은 발동 대상이 아니다 | §6.5 |
| `multi-candidate-ambiguous` | 다음 단계 후보 ≥2 개 — 사용자 의도 모호로 자동 결정 금지 (§0.7 / §6.2). 판정은 **후보 수**로 한다: 다음 단계가 유일하게 결정되면 비적용(§2.5 체인 핸드오프가 대개 여기 해당한다), **후보가 둘 이상이면 체인 안이든 밖이든 그대로 발동한다**. Table T1(§5.1) feasibility 행이 `kiwi-pm` 과 `kiwi-srs-research` 로 가르는 경우가 후자이며, 체인이 그 홉을 잇는다는 사실만으로 면제되지 않는다 | §6.2 |
| `pipeline-start-candidate-ambiguous` | pipeline 미시작 시 시작 후보 선택은 사용자 의도 영역. **작업 입력이 첫 홉을 고정하면 비적용**, 다만 역추출을 뜻하는 작업 입력은 후보를 가르므로 그대로 발동 | §3 |
| `pipeline-schema-major-mismatch` | major schema mismatch 는 자동 해석 금지 | §4 |
| `test-sufficiency-gap` | 사이클의 테스트 충분성 확인(사이클 끝 확인, `--sds` 면 나뉜 SDS 의 승급 전 확인도)이 채우기 1회 뒤에도 인용 gap 을 남김 — 승급 전이면 승급하지 않고, 사이클 끝이면 멈춘다(`--sds` 면 SDS 삭제로 가지 않는다) (`../_shared/kiwi/test-sufficiency.md`) | §2.5.4 2번 · §2.5.5 2번 · 4번 |

---

## 1. 입력 / 출력

### 1.1 필수 입력

(없음) — `workflow_pipeline_tail` / `get_next_work_order` 결과로부터 자동 추론.

### 1.2 선택 입력 + 자연어 매핑

**기본 동작은 §2.5 전체 사이클이다** — `kiwi-srs → … → kiwi-review-fix-loop` 체인이 기본이고, 체인을 돌리지 않으려면 `--none-cycle` 을 명시한다.

체인이 **실행**까지 가는 것은 이 호출이 **작업 입력(work input)** 을 실을 때뿐이다. 작업 입력은 다음으로 닫힌다: 인라인 작업 서술 · 연구 문서 경로 · PRD 경로(`docs/prd/*.prd.md`, §7.2.1) · GitHub 이슈 번호 · `--from=<stage>` · `--req-filter` · `--sds-id`. `--run` 은 여기에 **들지 않는다** — "실행하라"는 뜻이지 "무엇을 하라"는 뜻이 아니므로, `--run` 단독은 종전대로 T1 의 다음 **한 단계**를 게이트 뒤에서 spawn 한다(§6.1). 작업 입력과 함께 오면 체인이 돈다. `--target` 단독은 작업 입력이 아니다 — 범위를 지명할 뿐 할 일을 지명하지 않는다. 어느 쪽인지 판단이 갈리면 **작업 입력 없음**으로 해석하고 추천만 출력한다.

사용자가 준 `--from=sds` 와 `--sds-id` 는 `--sds` 로 본다 — 둘 다 SDS 를 쓰라는 명시 지시다(§2.5.5). 재진입이 스스로 붙인 `--sds-id` 는 사용자가 준 것이 아니므로 opt-in 이 아니다(§7).

`--cycle` 은 계속 받아들이되 아무 동작도 바꾸지 않는다(inert) — 설치된 스킬 사본은 저장소보다 뒤처지고 `kiwi-wave-master` 는 계속 이 토큰을 실어 보내는데, agent-read 자연어에서 미지의 플래그는 정의된 처리가 없기 때문이다. 동작이 없다는 것과 의도가 없다는 것은 다르다 — 사용자가 직접 타이핑한 `--cycle` 은 여전히 "체인을 돌려라"라는 의도이므로 `--none-cycle` 과 겹치면 아래대로 거부한다.

`--none-cycle` 이 사이클을 전제하는 인자 — `--cycle` · `--from=` · `--wt` — 와 함께 오면 **진입 시점에 거부**한다. 우선순위로 해소하지 않는다: 두 갈래는 저장소를 바꾸는 다섯 단계만큼 다르고, 갈린 값은 코드가 이미 쓰인 뒤에야 드러난다.

`--stats` 는 `--none-cycle` 을 **함의**한다 — `--none-cycle` 은 "도는가"를, `--stats` 는 "무엇을 출력하는가"를 답한다. 한 개념에 주인은 하나다. 그 함의 때문에 `--stats --wt` 도 `--none-cycle --wt` 와 같이 **진입 시점에 거부**한다.

`--no-cycle` 은 인식되지 않는 철자다. 조용히 무시하지 않고 이름을 들어 거부한다 — 스위트의 다른 opt-out 이 모두 `--no-*` 여서 이 철자가 자주 입력될 텐데, 무시된 opt-out 은 체인 전체를 돌린다.

| 자연어 신호 | 인자 | 기본값 |
|---|---|---|
| "자동", "auto", "묻지 말고", "바로" | `--auto` | off |
| "마지막 N 개", "tail N" | `--tail=N` | 10 |
| "통계만", "stats" | `--stats` | off (추천 + 통계 모두 출력) |
| "실행해", "run", "진행해" | `--run` | off (추천만 출력) |
| "이전 단계로", "이전" | `--prev` | off (마지막 이벤트 무시하고 그 직전으로) |
| "체인 말고 한 단계만", "추천만", "상태", "status", "다음 단계 추천", "next step", "다음 뭐 해" | `--none-cycle` (단일 다음-단계 추천 §5.1) | off (기본은 §2.5 전체 사이클) |
| "풀 사이클", "처음부터 끝까지", "연구부터 구현까지", "cycle" | `--cycle` (기본값과 동일 — 아무것도 바꾸지 않는다) | n/a (동작 없음) |
| "중간부터", "feasibility 부터", "설계부터" | `--from=<stage>` (skip-authoring 진입 §2.5.2) | off (kiwi-srs 부터) |
| "연구 문서로", "리서치 문서 첨부" | 연구 문서 경로 (research document → `$kiwi-srs` passthrough §7.2) | (없음) |
| "max 모드", "고강도" | `--max` (모든 하위 스킬로 전파 §7.1) | off |
| "워크트리에서", "격리해서", "worktree isolation" | `--wt` (전용 git worktree 격리 사이클 §2.6) | off |
| "미니 모드", "빠른 모드", "3라운드" | `--mini` (모든 하위 스킬로 전파 §7.3) | off (스킬 기본 상한) |
| "루프 N회", "N라운드", "N번 돌려" | `--loops N` (모든 하위 스킬로 전파 §7.3) | off (스킬 기본 상한) |
| "이 REQ 만", "미해소 요구만 다시" | `--req-filter <REQ-ID[,…]>` (재진입 범위 한정 §7) | off (target 의 열린 요구 전체) |
| "SDS 로", "SDS 써서", "SDS 를 써", "use SDS", "with an SDS" | `--sds` (사이클에 `kiwi-sds` 와 SDS close-out 을 더한다 §2.5.5. SDS 는 기존 코드에서 약한 구현 모델을 도울 수 있으나 자동으로 켜지 않는다) | off (SDS 없이 요구 ID 로 구현) |
| "같은 SDS 로", "SDS 재사용" | `--sds-id <id>` (기존 SDS 재사용 — 다시 쓰지 않는다 §7. 사용자가 준 `--sds-id` 는 SDS 지시이므로 `--sds` 를 함의한다) | off (SDS 없음) |
| "target X 로", "이 target 만" | `--target <target>` (그 사이클의 SRS target 명시 §7) | `get_active_target` |

옵션 매트릭스:
- `--stats` 단독 → 통계만, 추천·실행 없음
- `--run` 단독 → 추천 + 사용자 게이트 → 선택 시 spawn
- `--auto --run` → 추천 후보가 명확하면 즉시 spawn (FAILED/NEEDS_USER 시 차단)
- `--auto` 단독 (--run 없음, 작업 입력 없음) → 추천만 자동 결정 (다지선다 게이트 skip), 실행은 안 함. 작업 입력이 실리면 `--auto` 는 사이클을 끝까지 무인 완주시킨다 (§6.6)
- 작업 입력이 실린 진입 → `--run` **암묵 활성** (§2.5) — 그 진입은 추천 출력에 그치지 않고 §2.5 체인의 각 단계를 직접 spawn 한다. 위 `--auto` 단독 줄은 그 진입에 적용되지 않는다
- 작업 입력도 `--run` 도 없는 진입 → spawn 하지 않고 Table T1(§5.1) 로 다음 한 단계만 추천한다
- `--wt` 단독 → `--wt` 는 작업 입력이 아니므로 사이클이 돌지 않고 worktree 도 **만들지 않는다**. 작업 입력과 **함께** 올 때만 §2.6 이 발동해 `git worktree add` 가 일어나고, `--auto` 와 겹치면 완료 시 PR 까지 열린다 (§2.6.3).

### 1.3 출력

- **대화 메시지** (파일 아님):
  - 직전 이벤트 요약
  - 사이클을 돈 경우: 완주한 홉과 중단 게이트
  - 추천 다음 단계 (단일 / 다지선다 / 종료)
  - 통계 (스킬별 실행 횟수 / 평균 duration / 마지막 실행 시각)
  - 다음 행동 (사용자 결정 또는 자동 spawn)
- **Pipeline event append** (의무): 본 호출도 1줄 이벤트로 `workflow_pipeline_emit` 에 기록
- **마커 파일**: `{pipeline_dir}/.pipeline-path` (절대 경로 1줄, 같은 cwd 의 모든 스킬이 동일 경로 사용)

---

## 2. Phase 흐름

```
Phase 0  : workflow tool 상태 조회 + 이벤트 tail (마지막 N 줄)
Phase 1  : 직전 이벤트 파싱 + schema 검증
Phase 2  : 다음 단계 후보 도출 (Table T1)
Phase 3  : 사용자 게이트 또는 자동 결정
Phase 4  : (--run 시, 또는 작업 입력이 실려 암묵 활성일 때) 선택된 스킬 spawn
Phase 5  : 통계 출력 + 자기 이벤트 emit
```

작업 입력이 실린 호출에서 위 Phase 0~5 는 단일 다음-단계가 아니라 §2.5 의 전체 사이클을 순차 오케스트레이션하는 루프로 확장된다 — 그것이 기본값이다. 작업 입력이 없으면 Phase 0~5 는 다음 한 단계를 도출하고 끝난다.

---

## 2.5 End-to-end 사이클 오케스트레이션 (research → design → implement)

작업 입력을 실어 호출하면 — 그리고 그것이 기본값이다 — 본 스킬은 단일 다음-단계 추천을 넘어 전체 연구→설계→구현 사이클을 하나의 체인으로 오케스트레이션한다. 자연어 "처음부터 끝까지" · "풀 사이클" · "연구부터 구현까지" 는 이 기본값을 다시 확인할 뿐 켜지 않는다. 각 단계는 직전 단계의 `TASK_DONE` 이벤트를 게이트로 다음 단계를 spawn 한다. 사이클 계약의 공유 참조는 `../_shared/kiwi/pipeline-v1.md` 이다.

**체인 순서** (기본):

`kiwi-srs → (조건부) kiwi-srs-feasibility → kiwi-pm --req-filter <사이클 요구 ID> --review-hop-owned-by-parent → kiwi-review-fix-loop --close-reqs --req-filter <사이클 요구 ID>`

즉 본 스킬은 하나의 다음 단계에서 멈추지 않고 위 단계를 연결된 사이클로 진행하며, 체인 뒤에는 테스트 충분성 확인(`../_shared/kiwi/test-sufficiency.md`)이 온다(§2.5.4). 사이클 요구 ID 는 이번 `kiwi-srs` 가 등록·갱신한 요구 ID 다(`--req-filter` 로 들어오면 그 ID). 기본 사이클은 `kiwi-sds` 를 부르지 않고 SDS 를 쓰지도 읽지도 않는다 — `docs/sds/` 에 SDS 가 있어도 마찬가지다.

`--sds` 면 `kiwi-pm` 앞에 `kiwi-sds` 가 들고 SDS close-out 이 붙는다(§2.5.5). 그때 `kiwi-sds` 뒤의 단계 사이 게이트는 — 승인된 PRD 로 들어와 단계 사이 질문이 없는 경우(§7.2.1)를 빼면 — 계속할지만 묻고, SDS 검토나 승인은 묻지 않는다 — SDS 는 코딩 에이전트용이고 `kiwi-sds` 가 결정적 검사 뒤 스스로 합의한다(FR-FLOW-182 AC-7).

작업 입력을 실은 진입은 `--run` 을 **함의한다** — 사이클 모드의 각 단계는 추천 출력이 아니라 실제 spawn 이므로, `--run` 을 함께 적지 않아도 체인이 실행된다 (§1.2 옵션 매트릭스 · §6.1). 이 함의는 **실행 여부에만** 적용되고 게이트를 낮추지 않는다 — §0.4 안전 게이트, §0.5 자기 무한 루프 방지, §6.6 의 critical gate 즉시 중단은 기본 사이클에서도 그대로 발동한다.

사이클의 **마지막 홉**은 코드 리뷰 홉 `kiwi-review-fix-loop` 이며, 그 뒤에는 테스트 충분성 확인(`--sds` 면 SDS close-out 도)만 오고 사이클은 거기서 종료한다(§2.5.4 · §2.5.5).

`kiwi-commit-auto-push` 는 사이클이 자동으로 **잇지 않는다** — 커밋·push 는 외부 부작용이고, wave 마다 자동으로 일어나면 되돌릴 수 없다. Table T1(§5.1)의 그 행은 **체인이 스스로 잇는 홉이 아니다** — 사이클이 마지막 홉에서 종료한 뒤 다음 한 단계를 도출하는 경로에서만 후보가 된다.

### 2.5.1 조건부 feasibility (AC-2)

`kiwi-srs` 가 방금 작성·갱신한 요구사항이 **draft** stability 이거나 implementability(구현 가능성)가 **unverified**(미검증) 인 경우에만 `kiwi-srs-feasibility` 를 실행한다. 신규 요구사항이 모두 evolving 이상 + 구현 가능성 확인 상태면 feasibility 단계를 **skip**(생략)하고 곧바로 `kiwi-pm` 으로(`--sds` 면 `kiwi-sds` 로) 진행한다. 즉 feasibility 는 conditional(조건부) 단계이며, draft/미검증 요구가 없으면 건너뛴다. 부를 때는 `kiwi-srs-feasibility --req-filter <사이클 요구 ID>` 로 이 사이클의 요구만 평가한다 — 이 사이클과 무관한 요구의 stable·deprecated 제안이 질문에 오르지 않게 하기 위해서다. 평가 결과의 stable 승급 질문은 그대로 남는다.

### 2.5.2 skip-authoring / resume-from-stage 진입

SRS 가 이미 저작되어 있으면 `--from=feasibility` 또는 `--from=sds` 로 `kiwi-srs` 저작을 건너뛰고 사이클을 중간 단계에서 시작한다. `--from=sds` 는 `--sds` 다(§1.2). `--from=sds` 에 `--sds-id` 가 함께 오고 그 SDS 가 이미 `agreed` 면 `kiwi-sds` 는 다시 쓰지 않고 그대로 쓴다(`kiwi-sds` §2.1).

### 2.5.3 사이클 게이트·전파 요약

- `--auto` 위원회 자동 결정 + 완주 규약: §6.6.
- `--max` 하위 스킬 전파: §7.1.
- 연구 문서 `$kiwi-srs` passthrough: §7.2.
- 클린 코드 건너뛰기: 빠른 처리 신호(`kiwi-review-fix-loop` 클린 코드 라운드 블록)가 있으면 Phase 0 에서 한 번만 묻고(`--auto` 면 묻지 않고 건너뛴다), 사용자가 확인했으면 사이클의 리뷰 홉(§2.5.4 1번 · §2.5.5 3번)과 자체 리뷰 홉을 도는 `kiwi-tdd`(§2.8.2)에 `--skip-clean-code` 를, 거절했으면 `--keep-clean-code` 를 넘긴다. 이 스킬에는 재개 상태 파일이 없으므로 그 답은 리뷰 홉이 자기 `state.json` 의 `clean_code_skip` 에 기록하고, 이 호출이 끝에 쓰는 `pipeline.jsonl` 이벤트의 `notes` 에도 `clean_code_skip=true` 또는 `clean_code_skip=false` 로 적는다 — 사이클이 리뷰 홉 전에 멈춰도 이 이벤트는 쓰인다(§8.2). 리뷰 홉 전에 멈춘 사이클을 잇는 호출 — `--from=<stage>` 진입, 또는 자식 `--resume` 뒤 T1 추천을 따르는 호출 — 은 리뷰 홉을 부르기 전에 저널에서 가장 최근의 `kiwi-pipeline` 이벤트를 읽고, 그 이벤트가 리뷰 홉 전 중단을 적었고 `notes` 에 `clean_code_skip` 값이 있으면 다시 묻지 않고 기록된 답을 따라 같은 플래그를 넘기며, 자기 이벤트 `notes` 에도 같은 값을 적는다. 그런 값이 없으면 이 호출이 받은 신호로 위 규칙을 따른다.

### 2.5.4 사이클 끝 — 코드 리뷰 홉과 테스트 충분성 확인 (FR-FLOW-186 AC-4 · FR-FLOW-193)

`kiwi-pm` 은 `--req-filter <사이클 요구 ID> --review-hop-owned-by-parent` 로 부른다 — 리뷰 홉은 이 사이클이 아래 1번에서 돌므로 `kiwi-pm` 의 자체 hand-off 는 돌지 않는다(`kiwi-pm` §6.4). `kiwi-pm` 이 `TASK_DONE` 을 낸 뒤 사이클은 아래 순서로 끝난다.

1. 코드 리뷰 홉 `kiwi-review-fix-loop --close-reqs --req-filter <사이클 요구 ID>` — `--close-reqs` 의 승급 범위가 이 ID 로 정해진다(`kiwi-review-fix-loop` §6.6.1 `scoped`). 리뷰·수정·회귀 뒤 마지막 단계로 테스트 충분성 확인을 돌리고 gap 없는 요구만 `verified` 로 올린다. 직전 `kiwi-pm` 이벤트에 `artifacts.regression_baseline` 이 있으면 `--regression-baseline <그 경로>` 를 함께 붙인다 — kiwi-coder 가 구현 전에 잡은 기준선이므로 kiwi-coder 가 만든 실패도 새 실패로 잡히고, 전체 스위트를 다시 돌리지 않는다. 그 키가 없으면 붙이지 않고 리뷰 루프가 스스로 캡처한다.
2. 테스트 충분성 확인 — `../_shared/kiwi/test-sufficiency.md` 를 사이클 요구 ID 로, `--sds` 없이 따른다. 1번 홉이 승급 전에 같은 확인을 이미 돌렸으므로 여기서 gap 이 나오면 승급 뒤에 드러난 것이다 — `test-sufficiency-gap` 으로 멈춘다(§0.AG).
3. 확인 결과의 `verdict` 를 최종 보고(§9.6)에 적는다.

### 2.5.5 `--sds` 분기 — SDS 작성과 close-out (FR-FLOW-193 AC-2 · FR-FLOW-183)

`--sds` 면(`--from=sds` · 사용자가 준 `--sds-id` 포함, §1.2) 체인은 다음과 같다:

`kiwi-srs → (조건부) kiwi-srs-feasibility → kiwi-sds → kiwi-pm → kiwi-review-fix-loop --close-reqs`

`kiwi-pm` 은 SDS 파일마다 한 번씩 `kiwi-pm --sds docs/sds/<sds-id>.sds.md --review-hop-owned-by-parent` 로 부른다 — `kiwi-sds` 가 SDS 를 여러 개로 나눴으면(그 이벤트의 `artifacts.sds_files`) 그 순서대로 돈다. `kiwi-pm` 이 `TASK_DONE` 을 낸 뒤 사이클은 아래 순서로 끝난다. 1번과 6번은 기본 `<sds-id>` 로 한 번 부르면 조각 전부를 처리한다(`kiwi-sds` §3). 3번은 SDS 가 하나일 때만 `--sds` 를 넘기고, 4번은 SDS 마다 그 파일의 `Requirements` ID 와 `--sds <그 파일>` 로 돈다.

1. `kiwi-sds --close <sds-id>` — SDS 의 해석 결정을 SRS AC 명확화로 옮기고 durable 구조 규칙을 제약 요구로 올린다(`kiwi-sds` §3.1). 3번 홉의 `--close-reqs` 가 승급하므로 옮기기는 그보다 먼저여야 한다(FR-FLOW-183).
2. (SDS 가 여럿일 때만) 승급 전 테스트 충분성 확인 — 3번 홉은 `--sds` 를 하나만 받으므로, SDS 마다 그 파일의 `Requirements` ID 와 `--sds <그 파일>` 로 `../_shared/kiwi/test-sufficiency.md` 를 따른다. gap 이 남으면 `test-sufficiency-gap` 으로 멈추고 3번으로 가지 않는다.
3. 코드 리뷰 홉 `kiwi-review-fix-loop --close-reqs [--sds docs/sds/<sds-id>.sds.md] --req-filter <이 사이클의 요구 ID>` — `--sds` 는 SDS 가 하나일 때만 넘기고, `--req-filter` 는 SDS 가 나뉘었든 아니든 언제나 넘긴다(나뉘었으면 조각들 `Requirements` 의 합집합). `--close-reqs` 의 승급 범위가 이 ID 로 정해져야 조각 SDS 의 요구가 휴리스틱에 빠져 SDS 가 삭제되지 않고 남는 일이 없다(`kiwi-review-fix-loop` §6.6.1 `scoped`). 리뷰·수정·회귀 뒤 마지막 단계로 테스트 충분성 확인을 돌리고 gap 없는 요구만 `verified` 로 올린다. 직전 `kiwi-pm` 이벤트의 `artifacts.regression_baseline` 도 §2.5.4 1번과 같이 붙인다.
4. 테스트 충분성 확인 — `../_shared/kiwi/test-sufficiency.md` 를 따른다. 범위는 이 사이클의 요구 범위(`kiwi-sds` 가 `@req` 로 지명한 요구 ID)와 `--sds docs/sds/<sds-id>.sds.md` 다 — SDS 가 여러 파일로 나뉘었으면 그 파일은 없으므로 파일마다 그 파일의 `Requirements` ID 와 `--sds <그 파일>` 로 한 번씩 돈다. 3번 홉이 승급 전에 같은 확인을 이미 돌렸으므로 여기서 gap 이 나오면 승급 뒤에 드러난 것이다 — `test-sufficiency-gap` 으로 멈추고 6번으로 가지 않는다(§0.AG).
5. 확인 결과의 `verdict` 를 최종 보고(§9.6)에 적는다.
6. `kiwi-sds --close <sds-id>` — 요구가 모두 승급됐으면 SDS 파일을 지운다(`kiwi-sds` §3.2). 승급되지 않은 요구가 남으면 파일은 남고, 보고에 그 요구를 적는다. 본 스킬은 커밋하지 않으므로 그 삭제는 다음 커밋이 싣는다 — 보고에 그렇게 적는다.

1번과 6번은 같은 진입점이다 — `kiwi-sds --close` 는 부를 때마다 SDS 상태가 허락하는 다음 단계를 한다(`kiwi-sds` §3).

---

## 2.6 Worktree 격리 + 완료 게이트 (merge-or-PR, FR-FLOW-027)

`--wt` 인자 또는 워크트리 격리(worktree isolation) 요청("워크트리에서 돌려", "격리해서 진행")이 **작업 입력과 함께** 오면, 본 스킬은 사이클 전체를 현재 작업 트리와 분리된 공간에서 실행하기 위해 전용 worktree 를 준비한다. `--wt` 단독은 작업 입력이 아니므로(§1.2) 격리할 사이클이 없고, 아무것도 만들지 않는다. `--wt` 미지정 + 격리 요청이 없으면 현재 작업 트리에서 그대로 진행한다.

### 2.6.1 Worktree 격리 진입 (AC-1)

`--wt` 또는 worktree 격리 요청이 작업 입력과 함께 온 경우, 본 스킬은 현재 작업 트리를 오염시키지 않도록 **전용(dedicated) git worktree** 를 새로 **생성(create)** 한다 — `git worktree add <path> -b <cycle-branch>` 로 사이클 전용 브랜치를 별도 worktree 에 배치한다. 이후 §2.5 의 전체 연구→계획→구현 사이클은 그 생성된 **worktree 안에서(inside the worktree)** 실행되며, 원래 작업 트리(base 작업 공간)는 건드리지 않는다.

### 2.6.2 완료 게이트 — 비-auto 대화형 (AC-2)

비-auto(non-auto) 대화형(interactive) 모드에서 사이클이 성공적으로 **완료(completion)** 되면, 본 스킬은 격리에 사용한 worktree 브랜치를 어떻게 통합할지 사용자에게 **묻는다(ask)**: worktree 브랜치를 base 로 **머지(merge)** 할지, 아니면 **PR** 을 열지 여부를 `Codex clarification gate` 2지선다로 질문한다. 사용자가 선택하기 전에는 어느 통합도 자동으로 수행하지 않는다.

### 2.6.3 완료 게이트 — --auto 자동 PR (AC-3)

`--auto` 활성 시에는 위 merge-or-PR 질문을 사용자에게 묻지 않고, 완료(completion) 후 항상 `kiwi-commit-auto-pr` 를 호출하여 **PR 을 연다**. 이때 **base 브랜치(base branch)** 를 **직접 병합하지 않는다**(base 브랜치로의 direct-merge 금지) — `--auto` 라도 base 브랜치에 직접 merge 하지 않고 반드시 PR 경로로만 통합한다. `kiwi-commit-auto-pr` 는 편집 없이 그대로(as-is) 호출한다(OQ-027-autopr).

---

## 2.7 GitHub 이슈 진입 모드 — research-first 흐름 (FR-FLOW-028)

GitHub 이슈 번호(github issue number, "이슈 #123", "이슈 번호")가 진입 인자 또는 프롬프트 참조로 제공되면, 본 스킬은 Phase 0(§3)에서 이를 이슈 진입 큐로 감지하고 요구사항 저작 이전에 연구를 먼저 수행하는 **research-first** 흐름으로 분기한다. 이슈 번호가 없으면 §2.5 의 일반 사이클(또는 단일 다음-단계 추천)로 진행한다.

### 2.7.1 이슈 해결 + 구현 접근 연구 (AC-1)

이슈 번호(issue number)가 감지되면, 본 스킬은 곧바로 저작 단계로 가지 않고 먼저 `kiwi-srs-research` 를 실행하여 (1) 이슈의 해결(resolution) 방향과 (2) 추가로 구현 접근(implementation-approach)을 연구한다. 즉 이슈가 트리거하는 첫 파이프라인 단계는 반드시 `kiwi-srs-research` 이며, 이 연구가 끝난 뒤에야 `kiwi-srs` 로 SRS 저작을 시작한다 (research-first order). 이슈 진입 큐와 `kiwi-srs` 시작 사이에는 오직 `kiwi-srs-research` 만 위치하고, 연구 없이 `kiwi-srs` 를 곧바로 시작하지 않는다.

### 2.7.2 불충분한 연구 시 --qna-force 에스컬레이션 (AC-2)

`kiwi-srs-research` 연구만으로 요구사항이 여전히 모호(ambiguous)하거나 불충분(insufficient)하면, 본 스킬은 `kiwi-srs` 를 `--qna-force` 로 시작하여 남은 미해결(unresolved) 모호성을 사용자와 해소한다. 단 `--auto` 활성 시에는 `--qna-force` 를 **억제(suppress)**하여 --qna-force 없이 진행하고, 남은 모호성은 FR-FLOW-025 결정 위원회(decision committee)가 자동 결정한다.

### 2.7.3 이슈 흐름의 사이클 계속 (AC-3)

이슈 번호(issue number) 기반의 연구와 SRS 저작이 끝나면, 이 이슈 진입 흐름은 §2.5 의 표준 사이클로 **계속(continue)**되어 `kiwi-pm` → `kiwi-review-fix-loop` 로 이어진다(`--sds` 면 그 앞에 `kiwi-sds`). 즉 이슈에서 시작한 작업도 연구·저작 이후 pm/review 단계를 그대로 진행한다.

### 2.7.4 이슈 본문 획득과 kiwi-srs 승격 인자 (FR-FLOW-174)

이슈 본문은 `gh issue view {N} --json title,body,comments` 로 읽는다. 저장소에서 같은 일을 하는 다른 자리도 같은 필드 목록을 쓰므로, 여기에 다른 필드를 적으면 같은 이슈가 스킬마다 다른 내용으로 읽힌다.

`kiwi-srs-research` 가 끝나면 그 연구가 따로 쓴 요구 진술 발췌본을 `kiwi-srs` 로 넘긴다. 넘기는 인자는 `REQ_PATH=docs/analysis/kiwi-srs-research-{run-id}/issue-excerpt.md` 이고, 연구 보고서 자체는 `--research-doc` 자리에 함께 넘겨 `kiwi-srs` §9.6 의 A/B 검증 루프를 돌린다. 즉 발췌본이 무엇을 만들지를 정하고 보고서가 그것을 검증한다. 다만 무엇을 만들지의 범위는 `kiwi-srs` 가 `kiwi-prd` 로 이슈 원문에서 만든 PRD 가 최종으로 정하고, 발췌본은 그 PRD 의 초안이자 참고 자료다 — `U-1` 은 이슈 원문이다. 이슈 본문을 `REQ_TEXT` 로 인라인하지 않는다 — `REQ_TEXT` 는 positional 이라 본문의 줄바꿈과 따옴표와 코드 블록이 인자 자리에 그대로 들어가고, 길이 상한도 정해져 있지 않다.

이 흐름에서 등록되는 요구는 그 이슈의 링크를 요구 블록에 남긴다. 등록 호출에 어떤 필드로 싣는지와 값 형식은 `kiwi-srs` §9.2 의 new-feature 절이 정한다 — 값은 `https://github.com/{owner}/{repo}/issues/{N}` 형식의 URL 이고, 번호만 적으면 `speckiwi links check` 가 `SRS-W004` 로 경고한다.

---

## 2.8 work-mode 라우팅 게이트 (tdd step-scoped 라우팅, FR-FLOW-039)

사이클 시작 시(Phase 0), 본 스킬은 §2.5 의 sdd 체인(`kiwi-srs → … → kiwi-review-fix-loop`)으로 진입하기 전에 먼저 현재 **work-mode** 를 읽어 라우팅을 결정한다. 이 게이트는 §2.5 체인 본문과 독립된 별도 절이며, 체인 자체는 변경하지 않는다.

### 2.8.1 work-mode 조회 (MCP-first, fail-open)

1. MCP `get_work_mode`(가용 시 우선)로 현재 work-mode 를 읽는다.
2. MCP 부재 시 CLI `speckiwi mode`(fallback)로 읽는다.
3. 둘 다 부재 시 `wait` 로 간주한다(**fail-open**) — work-mode 를 못 읽는다고 사이클을 막지 않는다.

### 2.8.2 라우팅 결정 (tdd + step-scoped → kiwi-tdd)

- work-mode 가 **`tdd`** 이고 요청 작업이 **step-scoped**(단일 기능 / step 규모)이면, §2.5 의 sdd 체인 **대신** `kiwi-tdd` 스킬로 **라우팅**한다 (acceptance 선행 TDD First 사이클). 이때 사이클 오케스트레이션은 kiwi-tdd 가 담당한다. 라우팅한 `kiwi-tdd` 호출에도 `--max` 를 전파한다(§7.1).
- 이 라우팅에서 호출이 `--sds` 를 받았으면 `kiwi-tdd` 에도 `--sds` 를 넘긴다 — step SDS(design.md)는 그때만 쓴다.
- 그 외 — work-mode 가 tdd 가 아니거나, 작업이 **body-scope** REQ 수정 또는 대규모 아키텍처 변경이면 — §2.5 의 sdd 체인을 그대로 **유지**한다.
- 이 경계 원칙은 agent snippet 규칙 6(tdd step 은 step-scoped 작업만; body-scope·대형 아키텍처 변경은 sdd 체인)과 동일하다.
- **위임 진입은 본 라우팅의 적용 대상이 아니다** — `--from=<stage>` skip-authoring 진입, 부모 wave·orchestrator 가 spawn 한 진입, 또는 호출자가 명시한 **body-scope** 선언 중 하나에 해당하는 run 을 말한다(§2.5.2, `kiwi-wave-master` FR-FLOW-029). 그런 run 은 work-mode 가 `tdd` 여도 `kiwi-tdd` 로 라우팅하지 않고 §2.5 의 sdd 체인을 그대로 **유지**한다. 근거 둘: (1) `kiwi-tdd` 는 `critical_gates[]` 를 선언하지만(`kiwi-tdd` §0.AG) 그 표의 3개 게이트는 `--auto` 무관 항상 HALT 이므로, wave 사이클이 요구하는 무인 완주가 성립하지 않는다. (2) `kiwi-tdd` 의 산출물은 design.md · step SRS · 승격된 요구 블록뿐이어서 wave 종료 검증이 요구하는 SDS · worklog · 리뷰 산출물이 없고, 따라서 증거 번들이 성립하지 않는다.
- **기본 사이클을 돈다는 사실만으로는 본 라우팅에서 제외되지 않는다** — 그 배제를 떠받치는 위 두 사유는 전부 위임된 wave run 의 성질이지 체인이 도는지 여부가 아니다. 기본값 전환 이후 "사이클 진입"은 사실상 모든 호출이므로, 그것을 키로 삼으면 §2.8 은 영영 발화하지 못한다.
- **부모도 `--from=` 도 없는 사용자 직접 호출에는 본 라우팅이 그대로 적용된다** — 그 호출자는 무인 완주도, wave 종료 증거 번들도 요구하지 않으므로 아래 근거 둘 중 어느 것도 성립하지 않는다.
- **`kiwi-orchestrator` run 이 route 를 freeze 한 경우** — 그 run 의 `docs/research/{work}/routing/route.lock.json` 이 §2.8 의 **step-scoped 연언지(conjunct)를 충족**하며, 본 절은 그 판정을 **재판정하지 않는다**. 세 가지를 함께 기록한다:
  - §2.8 이 선언만 하고 정의하지 않는 step-scoped 판정의 실제 정의는 라우팅 분류기의 **disqualifier**(실격 조건) 집합이다 — 그 정의는 step rung 을 **좁히기만 하고 넓히지 않는다**. 따라서 lock 을 받아들이는 것은 본 절의 범위를 넓히는 일이 아니다.
  - 이 조항은 오늘 **실제로 실행되지 않는다**: 바로 위 줄대로 위임 진입은 본 라우팅의 적용 대상이 아니고, `kiwi-orchestrator` 는 각 단계를 **개별**로 호출하므로 §2.8 이 오케스트레이터 run 안에서 도는 경로가 없다. 그럼에도 적어 두는 이유는, 위 배제가 나중에 바뀔 때 서로 다른 판정을 내리는 **두 라우터**가 한 run 안에 조용히 생기는 것을 막기 위해서다.
  - 본 조항은 오케스트레이터 run **밖의** §2.8 동작을 바꾸지 않는다 — work-mode 연언지(§2.8.1)와 step-scoped 가 아닌 작업의 sdd 체인 유지 규칙은 그대로다.
- 이 배제는 **본 라우팅 한정**이다 — §0.4 안전 게이트, §0.5 자기 무한 루프 방지, §6.6 의 critical gate 즉시 중단은 위임 진입에서도 그대로 적용된다.

---

## 3. Phase 0 — workflow 상태 해석

우선 MCP `workflow_pipeline_status` 와 `workflow_pipeline_tail { limit: N }` 를 호출한다. MCP 가 없으면 CLI `speckiwi workflow pipeline-status --json` / `speckiwi workflow pipeline-tail --limit <N> --json` 을 사용한다. 다음 작업 추천은 가능하면 `get_next_work_order` 또는 CLI `speckiwi workflow work-order next --json` 결과를 우선한다.

`../_shared/kiwi/pipeline-event.md` §1 의 해석 순서:

1. `git rev-parse --show-toplevel` exit 0 → `{git_root}/kiwi/pipeline.jsonl`
2. 위 실패 + cwd 에 `kiwi/` 디렉토리 존재 → `{cwd}/kiwi/pipeline.jsonl`
3. 둘 다 부재 → `~/.kiwi/pipeline.jsonl`

위 경로 해석과 `{dir}/.pipeline-path` 갱신은 공식 도구가 모두 실패한 degraded mode 에서만 수행한다. 이 경우 capturing tool diagnostics, affected artifact paths, active target, follow-up requirement or candidate ID 를 기록한 뒤 `./kiwi/pipeline.jsonl` raw file fallback 을 사용한다.

이벤트 부재 시:
- 메시지 "파이프라인 미시작. 시작 후보:" 출력
- `Codex clarification gate` 2지선다:
  - (A) `kiwi-srs` — 신규 요구사항 → SRS 작성
  - (B) `kiwi-srs-from-code` — 기존 코드 → SRS 역추출
- 작업 입력이 있으면 첫 홉이 고정되므로 후보가 갈리지 않는다 — 일반 진입은 §2.5 의 `kiwi-srs`, 이슈 번호 진입은 §2.7.1 의 `kiwi-srs-research` 다. 어느 쪽이든 이 게이트는 발동하지 않는다.
- 단, 작업 입력이 **기존 코드에서 요구를 역추출하라는 뜻**이면 첫 홉이 `kiwi-srs-from-code` 와 `kiwi-srs` 로 갈리므로, 작업 입력이 있어도 이 게이트는 **그대로 발동한다**.
- 작업 입력이 없을 때만 `--auto` 라도 사용자에게 시작 후보 선택 의무 (자동 결정 불가 — 의도 모호)

---

## 4. Phase 1 — 직전 이벤트 파싱

마지막 N 이벤트 (`--tail=N`, 기본 10) 는 공식 workflow tool 응답을 기준으로 읽는다. degraded mode 에서만 현재 OS에 맞는 방식으로 raw file tail 을 읽음:

```powershell
Get-Content -LiteralPath $PIPE_FILE -Tail $N -Encoding UTF8
```

```bash
tail -n "$N" "$PIPE_FILE"
```

각 줄을 JSON parse. parse 실패 줄은 WARN + skip. schema 검증:

| 검사 | severity |
|---|---|
| 필수 9개 필드 누락 | WARN (해당 줄 skip) |
| `schema_version` major mismatch (현재 `1.x.x`) | ERROR (사용자 안내 후 종료) |
| `skill` enum 외 값 | WARN (해당 줄 skip) |
| `status` enum 외 값 | WARN (해당 줄 skip) |

`--prev` 옵션 시 마지막 줄 무시하고 그 직전 줄 사용.

직전 이벤트 = parse 통과한 마지막 줄.

---

## 5. Phase 2 — 다음 단계 후보 도출

### 5.1 Table T1 (Decision)

`pipeline-event.md` §4 의 표를 그대로 적용.

| 직전 skill | 직전 status | 후보 |
|---|---|---|
| kiwi-srs / kiwi-srs-from-code | TASK_DONE | `kiwi-srs-feasibility` |
| kiwi-srs-sync | TASK_DONE | `kiwi-pipeline` (재평가 — 사용자 결정) |
| kiwi-srs-feasibility | TASK_DONE | `kiwi-pm` 우선(`--sds` 가 실린 호출이면 `kiwi-sds`); 블로커 모호 시 `kiwi-srs-research` 도 후보 |
| kiwi-srs-research | TASK_DONE | `kiwi-srs-feasibility` (재평가) |
| kiwi-sds | TASK_DONE | `kiwi-pm` (작성 실행). `--close` 실행은 자기 이벤트의 `next_hint` 를 따른다(§5.2) |
| kiwi-pm | TASK_DONE | `kiwi-review-fix-loop --close-reqs --req-filter <그 이벤트의 req_ids> [--regression-baseline <그 이벤트의 artifacts.regression_baseline>]`. 그 이벤트의 `artifacts.sds_files` 가 비어 있지 않으면(`--sds` 실행) 먼저 `kiwi-sds --close <sds-id>` (§2.5.5 1번, 승급 전 옮기기 — `CLOSE_SAFE` 일 때) — 그 close 이벤트의 `next_hint` 로 `kiwi-review-fix-loop --close-reqs` 가 오고, `CLOSE_SAFE` 가 아니면 `kiwi-review-fix-loop` (`--close-reqs` 없이) |
| kiwi-coder (단독) | TASK_DONE | `kiwi-review-fix-loop --req-filter <그 이벤트의 req_ids>`. 그 이벤트의 `artifacts.sds_files` 가 비어 있지 않으면(`--sds` 실행) 먼저 `kiwi-sds --close <sds-id>` (승급 전 옮기기 — `CLOSE_SAFE` 일 때) — 그 close 이벤트의 `next_hint` 로 `kiwi-review-fix-loop --close-reqs` 가 오고, `CLOSE_SAFE` 가 아니면 `kiwi-review-fix-loop` (`--close-reqs` 없이) |
| kiwi-review-fix-loop | TASK_DONE | `kiwi-commit-auto-push` 또는 종료 — `--sds` 사이클은 먼저 §2.5.5 4~6번 |
| kiwi-hot-fix | TASK_DONE | `kiwi-commit-auto-push` 또는 `kiwi-pipeline` |
| kiwi-bug-repro | TASK_DONE | 단독 실행이면 재현됨(`reproduced`) → `kiwi-hot-fix`, 버그가 아님 → `kiwi-srs`. 자동 테스트 없이 재현됨(`reproduced-no-test`)은 `null` 이다: `kiwi-hot-fix` 는 `TDD_EXEMPT_REASON` 없이 그 결과에서 멈춘다. 호출자(`kiwi-hot-fix` · `kiwi-orchestrator`)가 부른 실행은 `null` — 다음 단계는 호출자가 정한다 |
| kiwi-commit-auto-push | TASK_DONE | `kiwi-pipeline` (다음 작업 or 종료, 사용자 결정) |
| kiwi-commit-auto-pr | TASK_DONE | `kiwi-pipeline` (다음 작업 or 종료, 사용자 결정) |
| any | NEEDS_USER | (없음 — 사용자 결정 강제) |
| any | FAILED | (없음 — 재시도/건너뛰기/중단 3지선다) |
| any | DRY_RUN | (직전 동일 skill 의 실제 실행) |
| kiwi-pipeline | TASK_DONE | (앞의 본 스킬 이벤트의 next_hint 사용. 그 next_hint 가 `kiwi-pipeline` 이고 자동 진행이면 §0.5 ERROR) |

### 5.2 후보 추가 신호

직전 이벤트의 `next_hint` 필드가 명시되어 있으면 Table T1 보다 우선:

- 직전 이벤트가 자신의 결과에 따라 `next_hint` 를 직접 결정한 경우 (e.g. feasibility 가 blocker 발견 → `kiwi-srs-research`) 이를 우선 채택.
- T1 행이 조건에 따라 후보를 둘 적었고 `next_hint` 가 그중 하나면 다른 것이 아니다 — `next_hint` 를 채택한다(예: `kiwi-pm` 행의 `kiwi-sds` 와 `kiwi-review-fix-loop`).
- Table T1 결과와 다르면 두 후보를 모두 제시.

### 5.3 종료 신호

- 직전 이벤트의 `next_hint == null` → "파이프라인 종료. 다음 작업 대기."
- `--auto` 라도 종료는 자동 결정 (사용자 게이트 없이 종료 보고).

---

## 6. Phase 3 — 사용자 게이트 또는 자동 결정

### 6.1 후보 1개 (명확)

- `--auto --run` → 즉시 Phase 4 spawn
- `--auto` (no --run) → 추천만 출력 ("다음 단계: `kiwi-X`. 진행 시 본 스킬 `--auto --run` 또는 직접 `$kiwi-X` 호출.")
- `--auto` 미지정 → `Codex clarification gate` 2지선다 (진행 / 건너뛰기)
- 작업 입력을 실은 진입 → `--run` 암묵 활성 (§2.5) — 위 `--auto` (no --run) 줄은 그 진입에 적용되지 않고, 추천 출력 대신 §2.5 체인의 다음 단계를 그대로 spawn 한다. `--auto` 미지정이면 **단계 사이마다 위 2지선다 게이트가 그대로 적용된다** — 암묵 `--run` 이 여는 것은 체인의 실행이지 단계별 확인의 면제가 아니다(FR-FLOW-026 AC-3). 면제는 작업 입력이 승인된 PRD 일 때 하나뿐이다 (§7.2.1). `--auto` 일 때만 그 게이트가 §6.6 의 위원회로 대체된다

### 6.2 후보 2개 이상

- `Codex clarification gate` 다지선다 — 후보 각각 + "건너뛰기" + "다른 스킬 직접 지정"
- `--auto` 라도 다지선다는 자동 결정 불가 (사용자 의도 모호) — 사용자 게이트 발동 (§0.7)
- **후보가 유일한 핸드오프 제외** — 다음 단계가 유일하게 결정되면 `multi-candidate-ambiguous` 게이트가 발동하지 않는다. **후보가 둘 이상이면 §2.5 체인 안이라도 그대로 발동한다** — Table T1(§5.1) feasibility 행이 `kiwi-pm` 과 `kiwi-srs-research` 로 갈리는 경우가 그것이다. 그 밖의 critical gate — §0.4 `NEEDS_USER` / `FAILED` 차단, §0.5 자기 재귀 방지 — 는 기본 사이클에서도 그대로 발동한다 (§0.AG)

### 6.3 NEEDS_USER 처리

직전 이벤트 `status == NEEDS_USER`:
- 직전 이벤트 `notes` / `summary` 에서 사용자에게 요구한 결정 추출 → 출력
- `Codex clarification gate` 으로 결정 요청
- 결정 후 해당 스킬을 `--resume` 옵션으로 재호출 제안

### 6.4 FAILED 처리

직전 이벤트 `status == FAILED`:
- `Codex clarification gate` 3지선다: (A) 재시도 / (B) 건너뛰기 (다음 스킬 추천) / (C) 중단

### 6.5 자기 재귀 진입 충돌 (§0.5)

직전 이벤트가 `skill: "kiwi-pipeline"` 인 경우:
- 그 이벤트의 `next_hint` 가 `kiwi-pipeline` 이 **아니면** 정상 재진입이다 — 그 next_hint 로 계속한다 (`--tail=N` 창 안에서 위로 훑는다; 창 안에 앞의 본 스킬 이벤트가 없으면 충돌 없음으로 본다)
- `next_hint` 가 `kiwi-pipeline` 이고 이번 호출이 **자동 진행**이면 → ERROR (사용자가 직접 다시 부른 경우는 제외) + "kiwi-pipeline 이 연속 2회 호출됨. 직접 다음 스킬 호출 권장." 메시지 출력 후 종료

### 6.6 사이클 모드 게이트 (--auto 위원회 자동 결정, AC-3)

작업 입력이 실린 호출에 `--auto` 가 붙으면 단계 사이의 모든 게이트(inter-stage gate)는 `../_shared/kiwi/auto-option.md` 의 결정 위원회(decision committee)가 자동 결정하며, 사이클은 사용자 개입 없이 **끝까지**(to the end) 완주한다. 단, 어떤 하위 스킬이 `NEEDS_USER` 또는 `FAILED` 를 반환하거나 §0.AG 의 critical gate 에 도달하면 위원회 자동 결정을 우회하지 않고 즉시 **중단**(halt)하여 사용자 결정을 받는다 — `--auto` 라도 이 게이트는 항상 중단한다.

---

## 7. Phase 4 — 외부 스킬 실행 (--run 시)

선택된 kiwi-* 스킬을 Codex skill invocation prose로 실행한다. 직접 실행 API가 없으면 사용자에게 다음 명령형 안내를 출력한다:

```
Use $kiwi-<chosen> <inherited-or-empty-args> [--skip-clean-code | --keep-clean-code]
```

추가 인자 인계:
- `--auto` (kiwi-pipeline) → 자식 스킬에도 전파 (자식의 `--auto` 의미는 자체 SSOT 따름)
- `--model <name>` (kiwi-pipeline 본 스킬에는 정의 안 됨; 그러나 사용자가 명시한 경우 자식에 전파)
- 선택 스킬이 `kiwi-sds` 이고 직전 skill 이 `kiwi-pm` 또는 standalone `kiwi-coder` 이며 그 이벤트의 `artifacts.sds_files` 가 비어 있지 않으면(`--sds` 실행) `--close <그 이벤트의 run_id — 곧 sds-id>` 를 붙인다(승급 전 옮기기). 붙이지 않으면 `kiwi-sds` 가 작성 모드로 돌아 새 SDS 를 쓴다.
- 선택 스킬이 `kiwi-review-fix-loop` 이고 직전 이벤트가 `kiwi-pm` 또는 standalone `kiwi-coder` 뒤의 `kiwi-sds --close`(옮기기) 실행이면 `--close-reqs` 를 부착한다. `--auto` 활성 시 `--close-reqs --auto` 로 호출한다. 그때 그 SDS 의 요구 ID(`check_sds` 요약 — 조각이면 조각들 `Requirements` 의 합집합)를 요구 필터 인자로 함께 넘긴다(§2.5.4 3번). 직전 skill 이 `kiwi-pm` · `kiwi-coder` 자신이면 붙이지 않는다(§5.2).
- 선택 스킬이 리뷰 홉에 이르는 자식(`kiwi-pm` · 단독 `kiwi-coder` · `kiwi-tdd` · `kiwi-review-fix-loop`)이면 — 작업 입력 없는 단일 단계 `--run` 이나 T1 추천으로 spawn 해도 — 클린 코드 답(§2.5.3 이 저널에서 읽은 `clean_code_skip`, 없으면 이 호출이 받은 답)이 건너뛰기면 `--skip-clean-code` 를, 유지면 `--keep-clean-code` 를 붙인다. 답이 없으면 둘 다 붙이지 않는다 — 신호를 받은 자식이 스스로 한 번 묻는다.
- `--sds` 가 없으면 `--req-filter` 를 `kiwi-pm` 과 리뷰 홉 `kiwi-review-fix-loop` 에(그 테스트 충분성 범위, `kiwi-review-fix-loop` §6.5.1) 넘기고, 어느 자식에도 `--sds` · `--sds-id` 를 붙이지 않는다 — 재진입도 마찬가지다(§7.5).
- `--sds` 면 `kiwi-tdd`(§2.8.2) 에 `--sds` 를, `kiwi-pm` 에 SDS 파일마다 `--sds <그 파일>` 을, 리뷰 홉에 `--sds <그 파일>`(SDS 가 하나일 때) 을 넘긴다(§2.5.5).
- `--sds` 사이클에서 `--req-filter` 와 `--sds-id` 는 함께 `kiwi-sds` 에 넘기고, `--req-filter` 는 리뷰 홉 `kiwi-review-fix-loop` 에도(그 테스트 충분성 범위, `kiwi-review-fix-loop` §6.5.1) 넘기며, `kiwi-pm` 에는 `--sds-id` 가 가리키는 `--sds docs/sds/{sds-id}.sds.md` 만 넘긴다 — `kiwi-sds` 는 `--req-filter` 로 SDS 범위를 좁히고 `--sds-id` 의 SDS 가 이미 `agreed` 면 다시 쓰지 않고 그대로 쓰며(`kiwi-sds` §2.1), `kiwi-pm` 은 그 경로를 고정해 다른 SDS 를 추정하지 않는다. `--req-filter` 만 흘리면 `kiwi-sds` 가 새 id 로 SDS 를 새로 쓰고, `--sds-id` 만 흘리면 범위가 좁혀지지 않는다 (§7.5)
- `--target` 은 그 사이클이 spawn 하는 SRS 계열 하위 스킬(`kiwi-srs` · `kiwi-srs-feasibility` · `kiwi-sds`)에 각자의 `TARGET` 입력으로 전달한다 — 세 스킬 모두 `TARGET` 미지정 시 `get_active_target` 으로 되돌아가므로, 명시 전달이 없으면 그 사이클이 어느 target 을 대상으로 도는지가 활성 target 의 부수효과에 좌우된다 (§1.2)

spawn 결과는 사용자 메시지로 직접 출력. 자식 스킬도 `workflow_pipeline_emit` 로 자기 이벤트를 기록하므로 본 스킬이 별도 기록할 필요 없음.

### 7.1 --max 전파 (AC-4)

`--max` 로 본 스킬을 호출하면 사이클이 spawn 하는 **모든 하위 스킬(every spawned sub-skill)** — `kiwi-srs` · `kiwi-srs-feasibility` · `kiwi-pm` · `kiwi-review-fix-loop`, `--sds` 면 `kiwi-sds` — 에 `--max` 를 그대로 **전파**(propagate)한다. 하위 스킬의 `--max` 의미는 각자의 SSOT 를 따른다.

§2.8.2 가 사이클 **대신** `kiwi-tdd` 로 라우팅할 때도 `--max` 를 그 `kiwi-tdd` 호출에 **전파**한다 — 위 목록만 읽으면 이 경로가 빠진다. `kiwi-tdd` 는 `_shared/kiwi/auto-option.md` 를 따르므로 `--auto` 와 함께일 때 결정 위원회를 5인으로 소집하고, 부모가 리뷰 홉 소유를 알리지 않는 이 경로에서는 자체 리뷰 홉(`kiwi-tdd` §2.6.1)에도 `[--max]` 를 넘긴다.

사이클 밖에서 spawn 하는 자식에도 같은 기준을 쓴다 — 작업 입력 없는 단일 단계 `--run` 이 고른 스킬, T1 `DRY_RUN` 행이 다시 실행하는 직전 스킬(`kiwi-srs-sync` · `kiwi-hot-fix` 등), §6.2 에서 사용자가 직접 지정한 스킬이 여기 든다. 이 가운데 자기 `--max` 옵션이 있는 자식과, 자기 옵션은 없지만 자기 자식에게 `--max` 를 넘기는 자식(`kiwi-tdd`)에는 `--max` 를 그대로 **전파**한다. 아래 문단의 네 자식은 이 경로로 spawn 되어도 이 문단이 아니라 그 문단을 따른다.

사이클 밖에서 spawn 하는 자식 가운데 자기 `--max` 옵션이 없는 `kiwi-srs-research`(§2.7.1) · `kiwi-srs-from-code`(§3) · `kiwi-commit-auto-pr`(§2.6.3) · `kiwi-commit-auto-push`(§5.1 T1)에는 `--auto` 가 함께 켜졌을 때 `--auto --max` 를 전파한다(`auto-option.md` §7) — 이들에게 `--max` 가 바꾸는 것은 결정 위원회 규모뿐이다. `--auto` 없이 `--max` 만 켜졌으면 이 넷에는 `--max` 도 `--auto` 도 붙이지 않는다 — 사용자가 주지 않은 `--auto` 를 부모가 만들지 않는다(`auto-option.md` §7 표는 부모가 `--auto` 일 때만 자식 인자를 정한다).

### 7.2 연구 문서 passthrough (AC-5)

사용자가 **연구 문서**(research document)를 인자 또는 프롬프트 참조로 제공하면, 사이클 시작 시 본 스킬은 그 문서를 `$kiwi-srs` 로 **전달**(passthrough)하여 SRS 저작의 입력으로 공급한다. `kiwi-srs` 는 이를 FR-FLOW-023 research verify/improve 루프의 입력으로 사용한다.

`--run` 이 명시도 암묵(§1.2 작업 입력)도 아닐 때만 본 Phase skip.

### 7.2.1 PRD 경로 passthrough (FR-FLOW-243)

작업 입력이 PRD 경로(`docs/prd/*.prd.md`)이면 사이클의 첫 `/kiwi-srs` 를 `REQ_PATH=<그 경로> PRD_PATH=<그 경로>` 로 부른다. 본 스킬은 `kiwi-prd` 를 부르지 않는다 — `kiwi-srs` 는 `PRD_PATH` 를 받으면 `kiwi-prd` 를 건너뛰므로, 그 요청에서 `kiwi-prd` 는 한 번만 돈다.

그 PRD 의 `Status` 행이 승인 값(`kiwi-prd` 가 승인 때 쓰는 값)이면 §6.1 의 단계 사이 2지선다를 묻지 않는다 — PRD 승인이 체인 전체에 대한 진행 의사이기 때문이다. 그래도 §0.4 `NEEDS_USER` · `FAILED`, §0.AG critical gate, `test-sufficiency-gap`, 다음 단계 후보가 둘 이상인 경우(§6.2)는 그대로 멈춘다. 이 면제는 자식에 `--auto` 를 붙이지 않는다 — `--auto` 는 결정까지 위원회에 넘기므로 범위가 다르다. `Status` 행이 승인 값이 아니면 이 면제는 없고 2지선다가 그대로 적용된다.

### 7.3 `--mini` / `--loops N` 전파

`--mini` 또는 `--loops N` 으로 본 스킬을 호출하면 (`../_shared/kiwi/loop-option.md` v1.0 SSOT), 사이클이 spawn 하는 **모든 하위 스킬(every spawned sub-skill)** — `kiwi-srs` · `kiwi-srs-feasibility` · `kiwi-pm` · `kiwi-review-fix-loop`, `--sds` 면 `kiwi-sds` — 에 해당 플래그를 그대로 **전파**(propagate)한다. 하위 스킬의 라운드 상한 시맨틱은 각자의 `loop-option.md` 참조를 따른다.

### 7.4 pass-through 옵션 전파 (→ kiwi-pm → kiwi-coder)

호출자가 넘긴 아래 옵션은 본 스킬이 해석하지 않고 하위 스킬로 그대로 **전달**(pass-through)한다. 본 스킬은 전파 경로의 중간 홉이며, 여기서 누락되면 옵션이 `kiwi-coder` 게이트에 도달하지 못해 무인 실행이 그 게이트에서 멈춘다.

| 옵션 | 도달 대상 | 본 스킬의 전달 경로 |
|---|---|---|
| `--drive` | 부모 `kiwi-wave-master` 의 무인 완주 모드 (FR-FLOW-119) | kiwi-pipeline → `kiwi-pm` → `kiwi-coder` |
| `--auto-cost-warning` | `kiwi-coder` 비용 확인 게이트 | kiwi-pipeline → `kiwi-pm` → `kiwi-coder` |
| `--auto-integration` | `kiwi-coder` 통합 테스트 동의 게이트 | kiwi-pipeline → `kiwi-pm` → `kiwi-coder` |
| `--force` | `kiwi-pm` 의 stale `pm.lock` 해제 | kiwi-pipeline → `kiwi-pm` (**명시** 입력만) |
| `--regression-baseline` | `kiwi-coder` / `kiwi-review-fix-loop` 의 회귀 델타 기준선 | kiwi-pipeline → `kiwi-pm` → `kiwi-coder`. 리뷰 홉에는 `kiwi-pm` 이벤트의 `artifacts.regression_baseline` → kiwi-pipeline → `kiwi-review-fix-loop` |

각 옵션의 시맨틱은 그 도달 대상 스킬(`kiwi-pm` · `kiwi-coder`)의 SSOT 를 따른다 — 본 스킬은 값을 판단하거나 변형하지 않고 그대로 인계한다.

### 7.5 재진입 emit 키 규약

같은 사이클을 `--req-filter` · `--sds-id` 로 좁혀 다시 부른 **재진입** 실행은 자기 emit 키를 새로 만든다.

이 접미사 규약의 SSOT 는 `../_shared/kiwi/pipeline-event.md` **§5.4** 다 — 본 절은 그 규약을 사이클 관점에서 인용할 뿐이며, 자식 스킬은 본 절이 아니라 그 공유 계약을 읽는다.

재진입 실행의 emit **멱등 키**는 `{run_id}#r{n}` 이다(`n` = 그 run 의 재진입 회차, 1-based) — bare `run_id` 를 재사용하면 같은 날 재진입이 멱등 skip 되어 체인이 볼 새 `TASK_DONE` 이 생기지 않는다.

같은 접미사 규약을 `--sds-id` 로 SDS 를 재사용하는 자식(`kiwi-sds` · `kiwi-pm`)의 emit 에도 적용한다 — 그 자식들의 규칙은 "동일 `run_id` 이벤트가 이미 존재하면 skip" 이므로, run 을 재사용한 재진입은 회차 접미사 없이 이벤트를 남기지 못한다.

---

## 8. Phase 5 — 통계 + 자기 이벤트 emit

### 8.1 통계 출력

```markdown
## kiwi-pipeline 상태

- pipeline file: `/c/path/kiwi/pipeline.jsonl`
- 총 이벤트: 23
- 마지막 N (10) 줄 분석:

| skill | 횟수 | 평균 duration (sec) | 마지막 ts |
|---|---:|---:|---|
| kiwi-srs | 3 | 145.2 | 2026-05-19T10:00:00Z |
| kiwi-srs-feasibility | 2 | 88.1 | 2026-05-19T10:15:00Z |
| kiwi-sds | 1 | 213.5 | 2026-05-19T10:30:00Z |
| kiwi-pm | 1 | 1245.8 | 2026-05-19T11:00:00Z |
| kiwi-commit-auto-push | 4 | 12.3 | 2026-05-19T11:30:00Z |
```

`--stats` 단독 호출 시 위 표만 출력하고 Phase 1~4 skip.

### 8.2 자기 이벤트 emit

기본 호출은 §2.5 체인을 실행하므로, 이 한 줄은 추천 하나가 아니라 그 사이클이 어디까지 갔는지를 싣는다 — 마지막으로 완주한 홉과, 중단이 있었다면 그 게이트를 `notes` 에 적는다. 작업 입력 없이 추천만 낸 호출은 종전과 같은 추천 형태로 적는다.

본 호출 종료 직전 `workflow_pipeline_emit` 로 1줄 기록:

```json
{
  "ts": "<now>",
  "schema_version": "1.0.0",
  "skill": "kiwi-pipeline",
  "run_id": "pipeline-<ISO-time-short>",
  "target": null,
  "status": "TASK_DONE",
  "summary": "사이클 완주: 마지막 홉 kiwi-X | 중단: 게이트 G | 추천: kiwi-X | 종료 보고",
  "next_hint": "kiwi-X" | null,
  "artifacts": { "spec_files": [], "sds_files": [], "analysis_dir": null },
  "dry_run": false,
  "duration_sec": 0.8,
  "notes": "작업 입력 유무, 완주한 홉 / 중단 게이트, 테스트 충분성 verdict, 추천 단일-다지선다, --auto, --run 여부 등"
}
```

run_id = `pipeline-{YYYYMMDDHHMMSS}` (`pipeline-` prefix + UTC 압축 시각). 멱등성은 본 스킬에 일반적이지 않으므로 (매 호출 새 run_id) 항상 append. degraded mode 에서만 동일 schema 로 `./kiwi/pipeline.jsonl` 에 raw append 하며, 이 경우 진단과 artifact 경로를 함께 보고한다.

---

## 9. 보고 양식 (사용자 메시지)

### 9.1 단일 추천 (명확한 다음 단계)

```markdown
## kiwi-pipeline 추천

**직전 단계**: `kiwi-srs` (TASK_DONE)
- run_id: 2026-05-19.skillfactory.add-auth
- 요약: 신규 FR-AUTH-003 등록
- 산출물: docs/spec/01.auth.srs.md

**다음 추천**: `kiwi-srs-feasibility`
- 근거: Table T1 (srs → feasibility)
- 옵션: `$kiwi-srs-feasibility` 또는 본 스킬 `--auto --run` 으로 자동 호출

(--stats 옵션 시 통계 표 첨부)
```

### 9.2 다지선다

```markdown
## kiwi-pipeline 추천

**직전 단계**: `kiwi-srs-feasibility` (TASK_DONE)
- notes: 블로커 2건 모호

**다음 후보 (사용자 결정 필요)**:
  (A) kiwi-pm — stability ≥ evolving REQ 가 있어 구현 가능
  (B) kiwi-srs-research — 블로커 모호성 해소 필요
  (C) 건너뛰기
```

### 9.3 NEEDS_USER

```markdown
## kiwi-pipeline 사용자 결정 요청

**직전 단계**: `kiwi-pm` (NEEDS_USER)
- run_id: 2026-05-19.skillfactory.task-13
- 요약: T-PH001-04 에서 business-decision severity 발견
- notes: "API rate limit 정책 미정 — 사용자 결정 필요"

→ pm 의 NEEDS_USER 응답을 본 메시지에 답변 후 `$kiwi-pm --resume` 으로 재진입.
```

### 9.4 FAILED

```markdown
## kiwi-pipeline FAILED 처리

**직전 단계**: `kiwi-coder` (FAILED)
- run_id: ...
- 요약: 테스트 실패 후 자동 복구 실패

**선택지**:
  (A) 재시도 — `$kiwi-coder --resume`
  (B) 건너뛰기 — 다음 후보 (`kiwi-commit-auto-push`) 진행
  (C) 중단
```

### 9.5 종료

```markdown
## kiwi-pipeline 종료

**직전 단계**: `kiwi-commit-auto-push` (TASK_DONE, next_hint=null)

파이프라인이 종료되었습니다. 새로운 요구사항이 있으면 `$kiwi-srs` 로 시작하십시오.
```

### 9.6 사이클 완주 / 중단

```
[kiwi-pipeline] 사이클 {완주|중단}
  작업 입력: {한 줄 요약}
  진행: kiwi-srs → {…} → kiwi-review-fix-loop
  마지막 홉: {skill} ({status})
  테스트 충분성: {pass | gap | no-scope} (`../_shared/kiwi/test-sufficiency.md` §5 의 verdict)
  SDS (`--sds` 사이클만): {삭제됨 | 남음 — 승급되지 않은 요구 {ids}}
  {중단 시} 중단 게이트: {gate_id} — {사유}
  다음: {next_hint 또는 "없음 — 사이클 종료"}
```

---
## 10. 결정 표 우선순위

```
직전 이벤트 status:
  NEEDS_USER → §9.3 (사용자 결정 강제)
  FAILED     → §9.4 (3지선다)
  DRY_RUN    → 직전 동일 skill 의 실제 실행 추천
  CORRECTION → 정정 대상 이벤트로 재추론
  TASK_DONE  →
    직전 이벤트.next_hint == null → §9.5 (종료)
    직전 skill == kiwi-pipeline    → §0.5 무한 루프 가드 → 앞의 본 스킬 이벤트의 next_hint 로 재추론; 그 next_hint 가 `kiwi-pipeline` 이고 **자동 진행**이면 ERROR
    그 외 → Table T1 + next_hint 신호 결합 →
      후보 1개 → §9.1
      후보 ≥2 → §9.2
```

---

## 11. 자연어 호출 예시

| 사용자 입력 | 본 스킬 동작 |
|---|---|
| "$kiwi-pipeline" | 작업 입력이 있으면 §2.5 전체 사이클을 spawn; 없으면 직전 이벤트 분석 + 다음 한 단계 제안 |
| "$kiwi-pipeline --none-cycle" | 사이클을 돌리지 않고 다음 한 단계만 제안 |
| "$kiwi-pipeline --auto" | 작업 입력이 없으면 후보 명확 시 자동 결정만, 실행 없음; 작업 입력이 있으면 사이클을 무인 완주 (§6.6) |
| "$kiwi-pipeline --auto --run" | 후보 명확 시 즉시 spawn |
| "kiwi 다음 뭐 해" | 상태 질문이므로 `--none-cycle` 로 해석 — 다음 한 단계만 제안, 실행 없음 (§1.2) |
| "$kiwi-pipeline --stats" | 통계만 출력 (추천·실행 없음) |
| "$kiwi-pipeline --tail=20" | 마지막 20 이벤트 분석 |
| "$kiwi-pipeline --prev" | 마지막 이벤트 무시하고 그 직전 기준 |

---

## 12. 외부 의존성

| 도구 | 용도 | 부재 시 |
|---|---|---|
| `git rev-parse` | 파일 경로 해석 §3 | cwd 의 `kiwi/` 또는 `~/.kiwi/` fallback |
| PowerShell `Get-Content -Tail` or POSIX `tail` | jsonl 읽기 §4 | 파일 전체를 읽은 뒤 마지막 N개 줄만 사용 |
| Codex skill invocation | 외부 kiwi-* 실행 §7 | 기본 사이클(§2.5)을 포함해 spawn 불가 — 추천 출력만 가능, 사용자에게 다음 스킬 안내 |
| `Codex clarification gate` procedure | 사용자 게이트 | --auto 시 일부 게이트 자동 결정 |
| `check_test_sufficiency` (MCP) / `speckiwi coverage --tests` (CLI) | 테스트 충분성 확인 §2.5.4 · §2.5.5 | 둘 다 부재 시 `../_shared/kiwi/test-sufficiency.md` §3 대로 `gap` — `test-sufficiency-gap` |

본 스킬이 직접 부르는 speckiwi 도구는 위 표의 테스트 충분성 도구, pipeline 이벤트 도구, work-mode 조회(§2.8.1)뿐이다. doculight / 기타 외부 MCP 의존성 없음.

---

## 13. 안전성 / 멱등성

- 기본 사이클은 자식 스킬을 거쳐 SRS · 작업 트리 · 요구 status 를 바꾼다(§0.2). 본 스킬 자신이 되돌릴 수 있는 것은 없으므로, 되돌리기는 각 자식 스킬과 git 이 소유한다.

- 본 스킬의 *읽기* 는 multiple-call safe (jsonl read-only).
- 본 스킬의 *spawn* 은 매 호출 새 run_id 생성하므로 자식 스킬의 멱등성은 자식 책임.
- 자기 이벤트 emit 은 best-effort — emit 실패가 본 작업 실패로 이어지지 않음.

---

## 14. 향후 마일스톤

- v0.2: 통계 강화 (스킬별 성공률 / FAILED 빈도 / 재시도 분포)
- v0.3: jsonl 회전 정책 옵션 (--rotate=N)
- v1.0: 멀티-cwd 동시 실행 안전 추적
