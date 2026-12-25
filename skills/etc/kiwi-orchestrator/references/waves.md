# kiwi-orchestrator — wave 실행부터 승급까지 (§10 – §14)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 10-14 -->
## 10. Phase 3.f – 3.j — wave 워커 실행

실행 절차는 `../_shared/kiwi/parallel-waves.md` §5 의 PW-5 ~ PW-11 이 소유한다 — dispatch, 워커가 하는 일, join, 판정, 병합, 재생, 반납. 본 절은 그 절차에 대해 이 스킬이 약속하는 것만 적는다.

**lane 하나는 wave 하나의 워커다.** 한 stage 의 워커들은 **기본이 병렬**로 한꺼번에 dispatch 되고, `--serial` 이면 하나씩이다 — 이 etc 렌더링은 기본이 직렬이다(§0.I). 직렬도 같은 실행 경로 — 워크트리 워커를 동시성 1 로 — 이며, 격리 워커를 띄울 수 없는 런타임은 직렬로 돌고 이유를 기록한다(§0.I). stage 계획 lock 의 경로는 `docs/research/{work}/waves/stage-{s}/lanes.lock.json` 하나뿐이고, 그 경로를 읽거나 쓰는 명령에는 언제나 명시적으로 넘긴다.

각 wave 의 워커는 노드의 요구를 `acs` 에서 요구 ID 가 처음 나오는 순서대로 하나씩, 요구마다 이 실행자를 부른다(`parallel-waves.md` PW-6):

```
$kiwi-pm --req-filter <요구 하나> --run-id {run_id}-wave-{n}[-r{m}]-<요구 ID 소문자>
         --session-suffix w{n}s{s}l{k} --no-final --no-pipeline-emit --commit-lane-work --defer-srs-mutation <queue>
         [--sds <그 조각>] [--test-kind characterization] [--resume] [--auto] [--max] [--model <name>] [--mini|--loops N]
         [--regression-baseline <the P.4 pin>]
```

`--test-kind characterization` 은 카드의 `requirement_test_kinds` 에서 그 요구의 값이 `characterization` 일 때만 싣는다(`parallel-waves.md` PW-6). `--sds` 면 그 요구를 `@req` 로 담은 SDS 조각을 `--sds` 로 함께 준다. 그 SDS 가 조각으로 나뉜 wave 도 워커 하나다(`parallel-waves.md §3` · PW-6). 앞 요구가 `TASK_DONE` 으로 끝나야 다음 요구로 가고, 요구 하나가 실패하면 노드를 멈춘다. 마지막 요구 뒤에 워커는 자기 창을 `--close-reqs` 없이 한 번 리뷰하고(`parallel-waves.md` PW-6 의 호출, `[--auto] [--max] [--mini|--loops N]` 을 싣는다), wave 범위의 테스트 충분성 확인을 돈다.

노드의 `verification_cmd` 가 있으면 워커는 그 명령을 그 wave 안의 빠른 선행 검사로 먼저 돌릴 수 있다. 판정 · 재시도 · 착지는 여전히 run 이 pin 한 `verification_cmd` 로 한다(`parallel-waves.md`).

### 10.1 워커 실행자의 세 약속

1. **`--commit-lane-work` 는 여전히 필수**다 — 없으면 `kiwi-pm` 이 **아무것도 커밋하지 않아** wave 의 산출물이 워커 워크트리의 커밋되지 않은 변경으로 남고 호스트가 병합할 것이 없다.
2. **커밋은 네 `Orch-*` trailer 를 유지한다** — `Orch-Run` · `Orch-Wave` · `Orch-Stage` · `Orch-Lane` — 그리고 **subject 표식을 담지 않는다**.
3. **`--serial` 은 동시성만 바꾸고 실행자를 바꾸지 않는다** — 직렬 run 도 `--defer-srs-mutation` 을 넘기고, `kiwi-coder` 의 네 의무 MCP mutation 은 호스트의 재생(3.i)이 run root 에서 적용한다.

### 10.2 `serial-unit-failed` 의 세 disjunct

- wave 의 `verification_cmd` 가 **같은 단위로 1회 재시도한 뒤에도** 비-0 으로 끝났다;
- wave 의 워커가 **커밋을 하나도 만들지 않았고** 워커가 그 `$kiwi-pm` 실행 자신의 `docs/analysis/` 번들에 `intentionally_empty` 사유를 선언하지도 않았다;
- 워커의 `$kiwi-pm` 이 `NEEDS_USER` 또는 `FAILED` 를 반환했다.

### 10.3 `intentionally_empty` 처분

**wave 단위**이며 운반체는 워커의 `docs/analysis/kiwi-pm-…` 번들이다. 항목은 그 wave 의 단위 id 와 **20자 이상의 `reason`** 을 담는다.

**허용 조건은 두 연언이다**: 그 wave 의 `verification_cmd` 가 0 으로 끝나고, 그 wave 의 lane 쓰기 집합(lock 의 `writeSet`)의 어떤 경로도 워커의 base 와 head 사이에서 **달라지지 않았을 것**. 두 번째 연언은 **워커의 주장이 아니라 호스트가 트리에서 다시 계산한다**.

**처분은 `checked` 이지 `expected` 에서의 제거가 아니다.** wave 는 `expected` 에 남고 위 두 연언 위에서 `checked` 에 들어간다. 승급(§14)에서는 **landed** 로 세되 `type="test"` 증거만 갖고 **`type="commit"` 참조는 없다**.

### 10.4 분할 공개와 재개 계약

stage 계획은 **3.e 에서 동결되고 3.e′ 에서 dispatch 전에 공개된다.** `partition-review-unrecorded` 는 `business-decision` 게이트이며(§0.S), **3.e** 에서 동결된 lane 계획 **digest** 와 같은 digest 를 기록하고 verdict 가 `pass` 인 `review-partition` result line 이 없는 wave 를 거부한다.

실행자의 재개 계약: 복구는 `Orch-Run` · `Orch-Wave` · `Orch-Stage` · `Orch-Lane` 과 요구 ID trailer 를 읽는다 — 요구의 구현 커밋이 이번 dispatch base 이후(`<base_sha>..`)의 **워커 브랜치나 `frozen.integration_branch`** 에 이미 있으면 그 요구의 `$kiwi-pm` 을 다시 돌리지 않고, `Test-Only` trailer 를 단 테스트 커밋이 있으면 끝난 것으로 보고, 그 밖에 테스트 커밋만 있으면 그 구현부터 잇는다(`parallel-waves.md §6`). 그 요구의 `pm-state.json` 이 있으면 `$kiwi-pm` 에 `--resume` 을 준다. 살아 있는 워커는 다시 dispatch 하지 않는다(`parallel-waves.md §6`).

---

## 11. Phase 3.k — stage 마감

### 11.1 중복 감사

charter 의 무-중복 요구는 **선적된 탐지 기제 하나와 기록된 부재 하나**로 이행한다.

중복 감사는 **Phase 3.k activity (2) 에서**, 그 wave 의 작업이 `frozen.integration_branch` 에 착지한 뒤에 실행된다. 입력은 `frozen.integration_branch` 위 **그 wave 자신의 커밋 범위와, 같은 stage 의 다른 wave 들 중 착지한 것들의 커밋 범위**이며, 각 범위는 lanes lock 이 기록한 자기 wave 의 쓰기 집합으로 제한한다 — 비교되는 lane 은 한 stage 의 워커들이다. 한 stage 의 쓰기 집합은 서로소이므로 감사가 찾는 것은 같은 파일의 겹침이 아니라 **서로 다른 파일에 같은 심볼이나 블록이 두 번 생긴 것**이다. 워커 자신의 브랜치에서 입력을 가져오지 않는다.

산출물은 `waves/wave-{n}/duplication-audit.md` 이고 finding 마다 한 행이 `symbol_or_block` · `lanes[]` · `paths[]` · `verdict` 를 담는다. verdict 는 **닫힌 3값** `duplicate` · `parallel-evolution` · `acceptable` 이다.

`duplicate` 행의 해소는 **정확히 한 형태**만 허용한다: `issue:{id}` — 그 wave 의 `issues.md` 에 열린 `local-defect` 행을 지명하는 것. **메모는 해소가 아니다.** 그 형태가 아닌 `duplicate` 행에서 `cross-lane-duplication-unresolved` 가 발화한다.

verdict 는 **기록된 서브에이전트 판단이고, 도구는 산출된 후보마다 닫힌 enum 의 verdict 가 기록되었는지만 검사한다**.

**무-중복의 예방 절반은 주장하지 않고 부재로 기록한다.** 파일 수준에서는 한 stage 의 wave 들이 이미 서로소인 쓰기 집합을 갖고, 심볼 수준에서는 wave 들이 선언한 심볼(`--sds` 면 SDS Interfaces)을 wave 사이에서 비교하는 검사가 **없다**. 이 부재는 **X-04** 로 격상되어 있다. `shared-substrate` 충돌 사유도 그에 딸린 게이트도 선언하지 않는다.

### 11.2 병합 뒤 호스트가 만든 커밋의 리뷰

3.k activity (5) 는 병합 뒤 **호스트가 만든 커밋만** 리뷰한다 — 수렴 레시피, 재생, 인덱스 동기화가 만든 커밋이다. 워커의 창은 그 워커가 이미 리뷰했으므로 다시 보지 않는다. 호출은 §4.5.3 의 마지막 줄이며 `--base` 는 그 stage 의 마지막 병합 커밋, `--head` 는 호스트의 tip 이다. 호스트가 만든 커밋이 없으면 창이 비고 `not-applicable-empty-window` 다. 커밋은 있지만 그 창의 파일을 `kiwi-review-fix-loop` §11 의 부류 표로 걸렀을 때 코드 파일이 하나도 없으면 — 수렴 레시피·재생·인덱스 동기화의 `docs/spec/` · 인덱스 · README · 스킬 미러 커밋뿐이면 — hop 을 부르지 않고 `no-host-code-commits`(호스트 코드 커밋 없음)를 그 stage 마감의 저널 줄 `notes` 와 run 리포트에 적는다(`parallel-waves.md` PW-12). 그 스킬은 코드 전용이라 불러도 `empty-code-scope` 로 멈출 뿐이고, 워커 창은 워커가, run 전체는 run 창 종료 리뷰가 본다. 리뷰가 고친 것은 3.l 앞에서 커밋한다.

### 11.3 stage 마감의 `validate` → `sync-index`

`speckiwi validate` 다음 `sync-index` 를 **Phase 3.k activity (3)** 에서 stage 마다 정확히 한 번 실행한다 — 그 stage 의 모든 wave 의 워커가 병합되고(3.h) 그 유예 SRS mutation 이 재생된(3.i) **뒤**, 그리고 **3.l 의 loop P 앞**이다. 그래서 각 wave 는 자기 착지 뒤에 이 실행을 정확히 한 번 거친다.

두 명령의 순서는 **`validate` 가 먼저, `sync-index` 가 나중**이다.

`sync_index` 가 실행된 뒤에도 `validate --fail-on-warning` 이 드리프트를 보고하면 `post-merge-index-drift` 로 run 을 중단한다.

이 실행은 **wave 워커의 병합과 그 유예 SRS mutation 의 재생 뒤**에 오므로, charter C4 의 "모든 병합 뒤" 의무가 붙는 자리가 바로 여기다. lane 하나가 wave 하나의 워커이므로 lane 의 병합이 곧 wave 의 병합이다.

---

## 12. Phase 3.l — loop P

### 12.1 검증 범위와 착지

loop P 는 `verify-loop.md` 의 wave 종료 검증을 그대로 돈다 — 기계 검사가 먼저이고(그 문서 §2), 라운드마다 새 검증자가 red 테스트만 kept finding 으로 남긴다(§3 · §4). 검증자에게 주는 것은 그 문서 §3 의 목록뿐이다 — 그 노드의 `prd_items` 와 요구 ID · AC(`orchestrate wave show`), run 의 PRD 경로와 제외 항목, 그 wave 의 diff 창, 통합 항목, run 의 제약 파일(`constraints_path`). `00.charter.md` · `01.intake.md` · 설계 문서 · `lanes.lock.json` · 워커 매니페스트는 호스트가 기계 검사와 착지 판정에 읽고 검증자에게 넘기지 않는다. SDS 가 있으면 3.n 의 close-out 이 지우기 전에 읽는다.

**착지는 기계 판정이다** — 검증자가 아니라 호스트가 센다.

- `expected` = `lanes.lock.json` 이 그 wave 에 배정한 lane — 그 wave 의 워커 하나;
- `checked` = 그 wave 의 `Orch-Wave` 와 `Orch-Lane` trailer 를 운반하는 구현 커밋이 통합 head 에서 도달 가능하고(PW-8 이 받아들인 `Test-Only` 요구면 그 테스트 커밋이 구현 커밋 자리에 선다) **그리고** `verification_cmd` 가 통과한 그 lane, 또는 허용 가능한 `intentionally_empty` 선언을 운반하는 그 wave. 그런 wave 는 `expected` 에 남고 `checked` 에 들어가며 **`expected` 에서 제거되지 않는다**.

스케줄되었으나 **착지하지 않은 워커 하나가 통과를 금지한다**. 워커 자신의 **worklog `TASK_DONE` 은 착지의 증거로 인정하지 않는다** — 같은 주체가 쓴 것이므로 독립성을 더하지 않는다.

loop P 의 단위 계층과 착지 판정이 세는 명령은 run 이 pin 한 `verification_cmd` 다 — 노드의 `verification_cmd` 는 wave 안의 빠른 선행 검사일 뿐 loop P 의 판정에 들지 않는다.

**loop P 가 병합된 결과를 SRS · SDS · 기록된 결정과 다르다고 판정하면, 원래 워커가 아닌 독립 서브에이전트가 고치고 loop P 가 다시 검증한다** — 경로는 `verify-loop.md` §7 이다(`parallel-waves.md` PW-13).

### 12.2 진동

공용 검증 엔진(`verify-loop.md`)은 같은 `finding_id` 가 2 라운드 이상에 걸쳐 닫혔다 다시 열리거나 같은 hunk 가 되돌려졌다 다시 적용되면 남은 라운드 cap 을 소진하지 않고 **즉시 종료**한다. `verdict = fail-residual` 과 `reason_class` 값 `oscillation` 을 함께 기록하고 `verification-oscillation` 을 올린다. 이 규칙은 엔진에 있으므로 D·W·P·F 모든 루프에 도달한다.

---

## 13. Phase 3.m — wave 경계 이슈 프로토콜

### 13.1 입력 합집합

3.m 의 분류 입력은 loop P 의 `verification.residual[]` 만이 아니라 run 이 산출한 **모든 pre-merge 검증 루프의 잔여분** — **loop D · W** — 을 함께 담는다. 공용 엔진에 **pass-with-residual** 로 닫는 경로가 있고 모든 루프가 그것을 쓰므로 **통과한 루프도 잔여를 운반할 수 있다** — 합집합은 깨끗한 run 에서도 **공허하지 않다**. 워커 매니페스트가 보고한 `out_of_lease_paths[]` 와 워커 리뷰 보고서의 잔여도 합집합에 들어간다.

합집합에 들어온 잔여는 아래 **닫힌 6값 분류**를 받고 `P-WAVE-ISSUES-CLOSED` 의 적용을 받는다. 분류되지 않은 잔여는 3.m 에서 `wave-issues-open` 을 발화시킨 채로 남는다.

### 13.2 닫힌 분류 목록

`wave-issue-triage` 는 **3.m 에서, loop P 뒤·`promote-requirements` 앞**에 실행되며 `waves/wave-{n}/issues.md` 와 생성된 `issues.lock.json` 을 쓴다. 이 verb 와 `promote-requirements` 의 줄이 loop P 의 `pass` 를 가리지 않는다: `verification` 을 싣지 않은 줄 — verb 의 `intent`·`result` 원장 줄 등 — 은 `phase` 를 `wave-verify` 로 달아도 wave-verify 기록이 아니며, 게이트는 `verification` 을 실은 wave-verify 줄(`orchestrate round record` 가 쓰는 라운드 줄) 가운데 최신 1줄만 본다 — `journal append` 의 `complete-without-latest-pass` 거절은 그 줄의 번호와 verdict 를 적는다. **모든 이슈는 정확히 하나의 분류를 받고 목록은 닫혀 있다.**

합집합의 잔여는 MCP `orchestrate_issue_open` 에 `payload` 로 행 하나를 주어 원장에 열고, MCP 가 없으면 CLI `speckiwi orchestrate issue open --payload <payload> --ledger <path> --json` 이다. 이 호출은 아래 여섯 밖의 분류를 거절하고, 원장이 이미 들고 있는 `issueId` 도 함께 거절한다 — 같은 id 가 둘이면 중복 감사의 `issue:{id}` 해소가 어느 행을 가리키는지 정해지지 않으며, `orchestrate wave close` 의 분류 검사는 중복 id 를 보지 않는다. 그래서 원장에 행을 더하는 자리는 이 호출이고, 거절은 `wave-issues-open` 으로 온다.

원장 행의 형태: `issueId` 는 비어 있지 않은 문자열이고, `wave` 는 양의 정수 또는 `wave-<n>` 이며 도구가 정수로 저장한다. 나머지 필드(`class` · `source` · `resolutionKind` · `resolutionRef` · `userDecisionRef` · `designLockDigest` · `deferralReason`)는 문자열 또는 null 이다. `issue open` 과 `orchestrate wave close` 에는 같은 `--ledger` 를 준다 — `wave close` 는 원장 파일이 없으면 오류로 거절하므로 run 은 첫 wave 를 dispatch 하기 전에 원장 파일을 내용 `[]` 로 만든다(잔여가 0건인 wave 도 닫을 원장이 있어야 한다). `--wave` 는 `1` 과 `wave-1` 을 둘 다 받으며, `wave` 를 정수로 읽을 수 없는 행이 있으면 거절한다. 경로가 갈리면 `wave close` 가 `issue open` 이 연 행을 보지 못한다.

| class | 뜻 | 경로 |
|---|---|---|
| **`local-defect`** | 코드가 틀렸고 설계는 맞다 | 그 wave 의 커밋 범위에 대한 `$kiwi-review-fix-loop`, **의존하는 wave 의 dispatch 전에 해소** |
| **`missing-task`** | 설계는 맞고 구현 범위(요구 집합, 있으면 SDS)가 불완전하다 | 빠진 요구의 `--req-filter` 와 kiwi-pm `--run-id {run_id}-wave-{n}-r{m}` 를 준 wave 재진입 — 새 워커를 띄운다. `--sds-id` 는 이미 `--sds` 로 opt-in 한 run 에서만 더하고 그때 `kiwi-sds` 로 빠진 부분의 새 SDS 를 쓴다. **의존하는 wave 의 dispatch 전에 해소** |
| **`design-gap`** | 설계가 덜 규정되었다 | 설계 항목을 **새 아티팩트**로 덧붙이고 증분 `$kiwi-srs`, 선언 갱신부터(`--sds` 면 SDS 작성부터) 재진입. 새 `00.design.lock.json` 을 쓰고 `invariant_digest` 가 정당하게 바뀐다 |
| **`new-wave-required`** | 자기 wave 가 필요하다 | wave 를 추가한다. **run 당 3개 상한**, 초과는 `wave-append-cap-exhausted` |
| **`design-contradiction`** | 설계 항목이 **거짓**이다 | `design-contradiction-at-wave-boundary`. 중단하고, 모순되는 두 `[D-nnn]` id 를 **증거와 함께 지명**하고, `abort-run` 으로 run 을 끝낸다. **위원회가 결정할 수 없다** — 위원회는 설계의 어느 쪽 절반을 버릴지에 투표하게 되기 때문이다 |
| **`out-of-run`** | 어느 wave 에도 속하지 않는다 | 닫힌 어휘의 `exclusion_class` 와 함께 기록 |

### 13.3 `P-WAVE-ISSUES-CLOSED`

wave 의 워커 dispatch 는 그 wave 가 의존하는 모든 wave — 선언된 `depends_on[]`, 없으면 앞 wave 전부 — 가 이 전제조건을 통과할 때까지 막히며 **`orchestrate wave close --wave N` 이 평가**한다. **네 연언이다.**

1. 모든 이슈가 **종단 분류**를 갖는다;
2. 모든 `local-defect` 와 `missing-task` 가 **해소 증거** — 해소 가능한 `file:line`, **테스트 id**, 또는 **커밋 sha** — 를 갖는다;
3. 모든 `design-gap` 이 새 설계 lock digest 를 지명한다;
4. 모든 `out-of-run` 과 `new-wave-required` 가 **기록된 사용자 결정**을 갖는다.

**유예는 자유로운 탈출구가 아니다. `out-of-run` 은 `--auto` 라도 사용자 동의를 요구한다.** `--auto` 나 위원회가 이를 대신 이행할 수 없다.

**기록된 한계**: 도구는 분류의 **형식**을 검사하고 그 **옳음**을 검사하지 않는다. 보상 장치는 wave 의 loop P 가 그 wave 가 의존하는 모든 wave 의 `out-of-run` 항목을 다시 검사하는 것이다.

### 13.4 mid-wave — 워커가 설계 항목을 반증했을 때

동결된 `[D-nnn]` 설계 항목을 기술대로 구현할 수 없다고 판단한 워커는 **`design_item_id` 와 증거를 보고하고 멈춘다**. 운반체는 호스트에 돌아오는 워커의 **lane 매니페스트의 `status: design-refuted`** 이며, 호스트는 `lane-design-refuted`(critical)를 **Phase 3.g** 에서 올린다.

그 워커의 커밋은 워커 브랜치에 **되돌려지지 않은 채 그대로 남는다** — 병합되지 않고 보존된다. 그 lane 의 `verify-lane` result line 에 기록되는 **`lane_disposition` 종류는 종단값 `refuted`** 다.

**승인된 mid-wave 설계 수정**은 `amend-design` 동사로 쓴다.

1. 수정본을 **새** `design/00.design.{seq}.md` 로 저작하고 **새** `00.design.lock.json` 으로 동결한다. **어느 쪽도 제자리에서 편집하지 않는다.**
2. **옛 lock digest**, **새 lock digest**, 반증된 `[D-nnn]`, 그리고 보고 워커의 **증거**를 지명하는 **저널 줄을 append** 한다.
3. 카드의 `frozen.design_lock` 포인터가 새 lock 으로 옮겨가고, `invariant_digest` 를 뺀 카드 페이로드로 `card write` 가 그 값을 다시 계산한다. 그래서 `run-invariant-drift` 는 digest 가 **카드가 현재 지시하는** lock 과 불일치할 때에만 발화한다 — **포인터를 그대로 두면** 정당한 수정이 드리프트로 읽힌다.
4. 옛 설계 항목 위에 동결되었던 loop **D** 의 분모를 새 lock 에서 **다시 동결**하고 영향받은 라운드를 **다시 시작**한다.
5. 영향받은 각 wave 의 선언 항목을 고치고(`--sds` 면 그 SDS 를 `kiwi-sds` 로 **다시 저작**하고), 그것으로 stage 계획 lock 을 다시 동결해 재개가 드리프트를 읽지 않게 한 뒤, 그 wave 를 워커 하나에 **다시 dispatch** 한다.

**mid-wave 수정은 wave 당 2회로 제한된다.** **세 번째는 `design-contradiction-at-wave-boundary` 로 분류된다.**

---

## 14. Phase 3.n — 테스트 충분성, SDS close-out, 요구 승급

승급은 **wave 당 한 번, host root 에서, Phase 3.n 에**, 그리고 **loop P 의 3.l verdict 가 `pass` 인 뒤에만** 일어난다. 한 stage 의 wave 들이 끝나도 3.n 은 wave 하나씩 직렬로 돈다 — SRS 쓰기는 호스트에서 하나씩이다. 순서는 넷이고 바꾸지 않는다: 테스트 충분성 확인 → SDS close-out(옮김) → 승급 → SDS close-out(삭제). 두 SDS close-out 단계는 SDS 파일이 있는 wave(`--sds`)에서만 돈다.

**1. 테스트 충분성 확인** — 승급 **바로 앞**에 `../_shared/kiwi/test-sufficiency.md` 를 그 노드의 요구 집합으로 돈다 — SDS 파일이 있는 wave 면 그 wave 의 SDS 파일마다 `--sds <그 파일>` 을 주어 돈다. 나뉘지 않았으면 `docs/sds/{run_id}-wave-{n}.sds.md` 하나다(`parallel-waves.md §3`). 재진입이 쓴 SDS(`docs/sds/{run_id}-wave-{n}-r{m}.sds.md`)도 그 wave 의 SDS 파일이다. 공백이 남으면 `test-sufficiency-gap` 으로 멈추고 그 wave 의 요구를 `verified` 로 쓰지 않는다. 도구가 AC 마다 돌려준 인용이 아래 `type="test"` 증거의 테스트 식별자다. 도구 결과의 `nonTest` 가운데 `evidenced=false` 인 표식 AC 가 있으면 그 AC 를 사용자 확인 항목으로 보고하고 그 요구를 `verified` 로 쓰지 않는다 — 사람이 해야 하는 확인이라 `--auto` 로 풀지 않는다.

**2. SDS close-out, 옮김 (`--sds` 만)** — SDS-AC 의 해석 결정을 SRS AC 의 명확화로 옮기고, durable 로 표시된 규칙만 제약 요구로 올린다. 그 wave 의 sds-id 마다 부른다 — 기본 id `{run_id}-wave-{n}` 과 저널에 기록된 재진입 id `{run_id}-wave-{n}-r{m}` 각각이며, 아래 호출의 `{run_id}-wave-{n}` 자리에 그 id 를 넣는다(`parallel-waves.md` PW-15). `kiwi-sds --close <base id>` 는 조각만 찾고 재진입 파일은 찾지 않기 때문이다:

```
Skill({ skill: "kiwi-sds", args: "--close {run_id}-wave-{n} --no-pipeline-emit [--auto]" })
```

**3. 승급** — 집합·전이·증거는 아래와 같다.

**집합**: 그 wave 의 한 워커가 착지했을 때 그 노드의 요구 집합, 착지하지 않았을 때 공집합. **landed** 는 그 wave 의 `Orch-Wave` 와 `Orch-Lane` trailer 를 운반하는 워커 커밋이 `frozen.integration_branch` 위에 있고 `verification_cmd` 가 통과한 것, 또는 그 wave 의 허용 가능한 `intentionally_empty` 선언이다. **lane head 에 대한 `git-ancestor` 증명이나 통과한 클레임 감사나 워커 자신의 보고로 landed 를 정의하지 않는다.**

**두 단계 전이**:

| From | To | 조건 |
|---|---|---|
| `planned` / `in_progress` | `implemented` | 3.n 에서 **그 wave 가 landed** |
| `implemented` | `verified` | **추가로** 이 wave 의 **loop P verdict 가 `pass`** 이고 그 요구를 **지명하는 잔여가 없으며**, 그 wave 가 통과한 `verification_cmd` 를 운반 |

그래프에 `scope.acs` 가 있는 run 은 이 전이를 하지 않는다 — 요구의 Status 는 그대로 두고 맡은 AC 만 체크한다(`parallel-waves.md` PW-16).

**증거 두 행**:

- `type="test"` — `test-sufficiency.md` §4 대로 AC 마다 한 행이다 — 참조는 1 이 그 AC 에 돌려준 인용의 테스트 파일(`경로` 또는 `경로:줄`), `covers` 는 그 AC, notes 는 `verification_cmd` 와 워커의 `docs/analysis/kiwi-pm-…` 번들(3.g 에서 수확한 사본)이다. **`verification_cmd` 는 참조에 넣지 않는다** — `verified` 전이는 test 증거의 참조를 파일 경로로 해석해, 파일로 풀리지 않는 명령을 거절한다;
- 표식 AC(`[NON-TEST]`, 1 의 `nonTest`)는 AC 마다 test 한 행의 예외다 — test 행 대신 그 AC 를 지명한 비시험 증거 행(그 항목의 `evidence`)이 증거이고, 그런 행이 없으면(`evidenced=false`) 1 처럼 사용자 확인으로 보고하고 그 요구를 `verified` 로 쓰지 않는다;
- `type="commit"` — 참조는 `frozen.integration_branch` 위 그 wave 의 `Orch-Wave` trailer 가 붙은 워커 커밋 sha 각각.

**lane `audit.json` 이나 `integrate-lane` 병합 sha 를 증거 참조로 지명하지 않는다.** `intentionally_empty` 선언으로 landed 한 wave 는 워커가 커밋을 만들지 않았으므로 **`type="test"` 증거만 운반하고 commit 참조가 없다**.

승급 증거의 `verification_cmd` 는 run 이 pin 한 명령이다 — 노드의 `verification_cmd` 는 wave 안의 빠른 선행 검사라 증거의 notes 에도 전이 조건에도 쓰지 않는다.

**landed 하지 않은 wave 의 요구는 현재 status 에 그대로 두고** 그 wave 의 `issues.md` 에 `missing-task` 로 기록한다. 허용 가능한 `intentionally_empty` 선언을 운반하는 wave 는 **landed 이므로 `missing-task` 가 아니다**.

`add_completed_work` 도 여기서 호스트만 한다.

**4. SDS close-out, 삭제 (`--sds` 만)** — 같은 호출을 2 와 같은 sds-id 마다 한 번 더 한다. `@req` 요구가 모두 `verified` 또는 `discarded` 이면 SDS 파일이 지워지고, 그 삭제를 wave 의 close-out 커밋이 싣는다:

```
Skill({ skill: "kiwi-sds", args: "--close {run_id}-wave-{n} --no-pipeline-emit [--auto]" })
```

---
