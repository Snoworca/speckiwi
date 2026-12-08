# kiwi-orchestrator — run contract 와 저널 (§1.1, §2)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 1.1-2.1 -->
### 1.1 `00.run-contract.md`

Phase 0 에 만들고 **정확히 두 지점**에서만 수정한다 — Phase 1 끝(`intake_autonomy`)과 Phase 2.d 커버리지 게이트 뒤(불변 wave 순서). 수정마다 저널에 기록하고 `commit-run-artifacts` 로 다시 커밋하며 재개 카드의 `run_contract` 해시를 다시 쓴다. 매 재개 시 디스크 파일을 카드가 현재 지시하는 값과 대조하고 불일치는 `run-invariant-drift` 다. 담기는 것은 닫힌 목록이다.

- `run_id`, `work_root`, 저널 경로, 고정된 run root, 동결된 `isolation_profile` 값(`worktree-parallel` 또는 `worktree-serial`)과 그 `isolation.reason`, **`base_branch` 와 `integration_branch`**;
- **P.5 pin** — Preflight P.5 의 `lock` 이 돌려준 holder 넷(`owner` · `pid` · `host` · `acquiredAt`). Phase 0 의 생성 시점에 적으며, 종료 해제 앞의 대조가 이 값을 입력으로 쓴다(§3.1);
- **`clean_code_skip`** — 사용자 요청이나 호출 인자가 빠른 처리를 요구하거나 클린 코드 원칙을 지키지 않아도 된다고 하면(`kiwi-review-fix-loop` 클린 코드 라운드 블록의 신호) Phase 0 에서 이 파일을 만들기 전에 클린 코드 검사를 건너뛸지 한 번만 묻고(`--auto` 면 묻지 않고 건너뛴다), 그 답을 생성 시점에 `true` 또는 `false` 로 적는다. `true` 면 `--skip-clean-code` 를, `false` 면 `--keep-clean-code` 를 이 run 이 부르는 모든 리뷰 hop — R-STEP 리뷰 hop(§4.5.1), 3.k 호스트 hop, 3.m 과 `verify-loop.md` §7 의 위임, run 창 종료 리뷰(§V.final-verify), 그리고 dispatch 카드로 받는 워커의 자기 창 리뷰(`parallel-waves.md` PW-6) — 의 args 에 더한다. 재개는 다시 묻지 않고 이 값을 따른다;
- run 의 **고정 경로 규약** — `design/00.design.lock.json`, `design/constraints.json`, `design/convergence-registry.json`, `waves/waves.lock.json`, `docs/research/{work}/waves/stage-{s}/lanes.lock.json`(stage lock 은 도구 인자로 넘기고 도구는 경로를 run root 기준으로 풀므로 전체 경로로 적는다), 그리고 wave SDS 경로 `docs/sds/{run_id}-wave-{n}.sds.md`;
- **wave 순서** — 2.d 수정에서 기록. dispatch 한 wave 의 순서·범위·의존은 바뀌지 않고 남은 wave 는 `wave-decomposition.md §6` 의 규칙으로만 바뀐다. `R-STEP` 에는 없다(wave 를 나누지 않는다);
- **`intake_autonomy` 블록** — Phase 1 끝 수정에서 기록(§5.2);
- **금지 행동의 닫힌 목록**: dispatch 한 wave 의 재분해 금지; Phase 2.a 와 3.i′ 밖에서 Requirement ID 할당 금지; 완료된 wave 편집 금지; 살아 있을 수 있는 워커 재-dispatch 금지; 워커의 SRS·`docs/spec/`·`docs/sds/` 쓰기 금지; 테스트 약화·삭제 금지; lease 밖 쓰기 금지; `kiwi/waves.jsonl` 직접 append 금지; **`git add -A` 와 `git commit -a` 절대 금지 — 모든 커밋은 명시 pathspec 으로 stage 한다**; **`integration_branch` 를 `base_branch` 로 병합 금지, PR 생성 금지**;
- 정확한 재개 명령.

---

## 2. 저널 쓰기 규율

동사마다 **네 단계**를 이 순서로 수행한다.

```
1. orchestrate journal append  {event:"intent",  schema_version, verb, run_id, engine, wave, lane?, inputs_digest}
2. …동사를 수행한다…
3. orchestrate journal append  {event:"result", schema_version, verb, run_id, engine, …, outputs, proof, card_digest}
4. orchestrate card write      (전체 재작성, 상한 검사, 스키마 검증)
```

`journal append` 는 줄을 쓰기 전에 그 줄의 범위가 요구하는 필드를 검사하고, 빠진 필드를 이름으로 대며 거절한다:

| 범위 | 필수 필드 |
|---|---|
| `intent` (`event = "intent"`) | `event` · `schema_version` · `run_id` · `engine` · `verb` · `inputs_digest` |
| `result` (`event = "result"`) | `event` · `schema_version` · `run_id` · `engine` · `verb` · `proof` |
| `wave-state` (`event` · `round` 없음) | `schema_version` · `run_id` · `wave` · `order` · `target` · `status` · `summary` |

`round` 를 실은 줄은 `round record` 가, run 중단 줄은 `run abort` 가 지으므로 이 검사 대상이 아니다. `ts` 는 `journal append` 가 채운다 — 준 값은 그대로 둔다. 줄은 `--payload` 대신 `--payload-file <path>` 로 넘길 수 있다. `invariant_digest` 와 `written_at` 은 카드 페이로드에서 빼고 `card write` 가 채운다 — 이전 카드에서 옮겨 적지 않는다. 도구는 받은 `invariant_digest` 를 그대로 두고 대조하므로 옮겨 적은 옛 값은 `invariant-digest-mismatch` 로 거절된다.

`intent` 는 동사 **앞**에, `result` 는 동사 **뒤**에 붙는다. 두 저널 쓰기는 모두 `orchestrate journal append` 도구를 통과하며 에이전트가 `kiwi/waves.jsonl` 에 **직접 append 하지 않는다**.

재개 세션이 가장 먼저 평가하는 불변식:

- 현재 run 에 대해 각 `(verb, wave, lane)` 키의 **마지막 줄은 `result`** 여야 한다. `result` 가 짝지어지지 않은 `intent` 는 그 동사가 **중단**되었다는 뜻이다.

### 2.1 세 recovery class 와 중단 복구

`recovery_class` 는 닫힌 enum 이고 원소는 정확히 `pure-reauthor` · `idempotent-by-key` · `externally-visible` 셋이다.

- 중단된 `pure-reauthor` 와 `idempotent-by-key` 는 **게이트 없이 그냥 다시 한다**.
- 중단된 `externally-visible` 은 **자기 §V 섹션이 지명한 점검을 재진입 전에 먼저 실행하고**, 그 점검으로도 외부 효과가 **해소되지 않을 때에만** `interrupted-external-action` 을 올린다. 이 게이트는 `--auto` 라도 중단한다 — 반쯤 끝난 외부 행위가 무엇을 했는지 위원회는 알 수 없다. 점검이 상태를 확정하면 남은 부분만 게이트 없이 재진입한다.

**커밋 식별은 git trailer 로 하고 subject 텍스트로 하지 않는다.** `git log` 를 점검하는 동사는 모두 `Orch-*` trailer 튜플로 거른다. 커밋 제목에 단계 표식을 넣는 것은 상시 금지 사항이고, 이 설계가 복구 기제를 그 위반으로 사서는 안 된다. trailer 는 구조화된 값이고 subject 는 rebase 나 amend 가 바꿔 쓸 수 있는 자유 텍스트다.

```
git log --format='%H%x00%(trailers:key=Orch-Verb,valueonly)%x00%(trailers:key=Orch-Run,valueonly)%x00%(trailers:key=Orch-Wave,valueonly)%x00%(trailers:key=Orch-Stage,valueonly)'
```

---
