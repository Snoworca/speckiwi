# kiwi-orchestrator — intake, 설계, 분해 (§5 – §9)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 5-9 -->
## 5. Phase 1 — intake

### 5.1 세 단계

1. **소스 분류** — **닫힌 분류**다. **얇은 의도**, **연구 또는 설계 문서**, **GitHub 이슈** 셋뿐이고 각각 자기 동사를 갖는다: `intake-qna` · `intake-document` · `intake-issue`. 같은 단계에서 소스와 무관하게 **입력이 버그를 보고하는지** 판정한다 — 판정 기준과 버그 입력의 처리는 §5.3 이다.
2. **조사** — **조사자 3 기를 병렬로** 실행한다(`--serial` 이면 하나씩). stance 는 **intent** · **code-context** · **architecture-fit** 셋이며 동사는 `intake-investigate` 다.
3. **갭 열거** — **조사자가 닫지 못한 갭은 전부 사용자에게 QnA** 로 낸다.

intake 기록은 `01.intake.md` 에 쓴다. **loop D** 의 열린 질문 **분모**는 이 문서의 미해소 항목에서 계산된다(§6.2).

### 5.2 `--auto` 아래에서 위원회가 답한 intake 질문

`--auto` 때문에 intake 설계 질문을 사용자가 아니라 위원회가 답하면, 그 사실을 **세 곳에** 기록한다. **셋 중 둘만 기록하는 것은 이 규칙을 만족시키지 못한다.**

1. **Phase 0 고지** — run 헤더에 `--auto` 가 유효하며 설계 질문을 사용자가 아니라 위원회가 답한다고 적는다. 그리고 별도로 **Phase 1.c 줄**에 갭 열거가 산출한 **실제 질문 개수**를 적는다. 개수는 갭 열거 전에 존재하지 않으므로 **Phase 0 헤더에 개수를 넣지 않는다**;
2. `00.run-contract.md` 의 **`intake_autonomy` 블록** — **Phase 1 끝** 수정에서 기록하며 세 가지를 담는다: `--auto` 가 설계 질문에 답했는지, **몇 개인지**, per-decision **감사 기록이 어디** 있는지;
3. 위원회가 결정한 intake 행마다 `kiwi/waves.jsonl` 한 줄 — v1.4.0 `decision` 필드 위에 `question` · `options` · `decision` · `rule` · `committee_size` · `confidence` 와 `origin: "intake"` **일곱 키를 전부** 운반한다. 이 줄은 run 전체 줄이라 `wave: "all"` · `order: 0` · `target: "all"` 을 싣는다 — intake 는 그래프가 생기기 전이라 어느 노드의 줄도 아니고, `orchestrate journal append` 는 `wave-<n>`(n≥1) 과 `"all"` 밖의 wave 값을 `journal-wave-invalid` 로 거절한다. 예전 run 이 `wave-0` 으로 쓴 intake 줄은 고치지 않고 그대로 둔다 — `orchestrate wave check` 가 `phase: "intake"` 줄을 노드 대조에서 뺀다.

intake 질문은 게이트 어휘 밖이므로 `orchestrate auto-gate` 로 내지 않는다 — `--auto` 아래에서는 `auto-option.md` §3 의 산문 규칙으로 결정한다.

이 라우팅은 **기록된 이탈**이지 **사용자가 수락한 저하가 아니다**. 어떤 사용자도 수락하지 않았고 설계가 선택했다. 세 기록은 이 이탈의 격상이 어떻게 판정되든 그대로 유지된다. `design-intake-insufficient` 는 loop D 의 **cap 소진**에 `needs-decision` 또는 `contradicts-existing` 행이 열려 있을 때 그대로 발화한다 — 기록은 기존 게이트를 대체하지 않고 보완한다.

### 5.3 버그 입력: 라우팅과 설계보다 재현이 먼저다

**버그 판정** (1.a). 입력이 아래 표지 가운데 하나라도 분명히 지니면 버그 입력이다:

- 이슈에 버그 라벨이나 버그 이슈 유형이 붙어 있다;
- 입력이 기대 동작과 실제 동작을 대비해 증상을 서술한다;
- 사용자가 그것을 버그라고 부른다.

셋 다 없으면 버그가 아닌 입력이다. 표지가 애매하면(기대 동작 없이 이상하다고만 하거나, 증상과 기능 요청이 섞여 있거나, 라벨과 본문이 어긋나면) **서브에이전트 1개**가 입력만 받아 판정한다. 메인의 짐작은 주지 않는다. 판정과 그 이유는 분명한 경우에도 `01.intake.md` 에 적고, 서브에이전트가 판정했으면 그 사실도 함께 적는다.

**버그가 아닌 입력**은 `kiwi-bug-repro` 를 부르지 않고 Phase 1 을 지금까지와 그대로 돈다.

**버그 입력**인데 run root 에서 run 자신이 쓴 경로(`docs/research/{work}/`, `kiwi/` 등)와 이 run 이 부른 `kiwi-bug-repro` 가 남긴 파일(그 보고서 디렉토리와 그 `state.json` 에 적힌 파일) 밖의 추적되는 파일에 커밋하지 않은 변경이 있으면 `kiwi-bug-repro` 를 부르지 않고 멈춰서 사용자에게 묻는다(`bug-input-dirty-tree`, `--auto` 에서도). 그 변경이 증상을 가릴 수 있고, Phase 1 의 명시 pathspec 커밋이 재현이 건드린 파일에 섞인 사용자의 수정까지 담을 수 있기 때문이다. Phase 1 커밋은 재현 테스트 파일과 보고서 디렉토리를 경로로 지명해 담으므로, 추적되지 않는 다른 파일은 그 커밋에 섞이지 않는다. 다만 재현이 git 이 추적하지 않던 기존 파일을 고쳤으면 그 파일에는 사용자의 커밋하지 않은 내용이 있을 수 있으므로, Phase 1 커밋 전에 멈춰서 묻는다(`bug-input-dirty-tree`, `--auto` 에서도). 사용자가 그 파일을 함께 커밋해도 된다고 답하면 그대로 커밋하고, 아니라고 답하면 그 파일을 커밋하지 않은 채 사용자가 재현 케이스를 정리한 뒤 재개하게 한다. 재개하면 `01.intake.md` 의 재현 기록을 지우고 `kiwi-bug-repro` 를 다시 부른다.

**버그 입력**이면 1.b 조사자와 1.c′ 라우팅보다 먼저, 1.a 가 읽은 입력 그대로 `kiwi-bug-repro` 를 부른다:

```
Skill({ skill: "kiwi-bug-repro", args: "<1.a 가 읽은 입력 그대로> --no-pipeline-emit [--auto] [--max] [--mini|--loops N] [--model <name>]" })
```

돌아온 결과로 가른다:

- **재현됨**(`reproduced`): 재현 테스트(파일, 테스트 이름, red 출력), 가장 유력한 원인과 `file:line`, 관련 요구 ID, 보고서 경로를 `01.intake.md` 에 기록하고 1.b 로 간다. 재현 결과로 1.b 에 가는 것은 자동 테스트가 있는 재현을 돌려받았을 때만이고, 그 밖에는 아래 질문에서 사용자가 계속하기로 고른 때뿐이다. 조사자들은 이 기록을 입력으로 읽는다. 재현 테스트 파일과 보고서 디렉토리는 Phase 1 끝의 intake 커밋에 들어간다(§15). 이 재현 테스트가 run 이 구현하는 요구의 **실패하는 테스트**이며, 같은 증상을 단언하는 테스트를 새로 쓰지 않는다:
  - `R-STEP`: `kiwi-tdd` 에 넘기는 작업 개요 문단에 재현 테스트와 그 red 출력을 적는다. `kiwi-tdd` 는 버그를 고치는 acceptance 줄을 먼저 쓴 뒤 이 재현 테스트를 그 줄의 테스트로 채택하고(제목 줄에 그 `AC-<n>` 을 달고 red 를 다시 확인한다), 새 테스트를 쓰지 않는다(`kiwi-tdd` §0.4 의 예외).
  - `R-ORCH`: 재현 테스트는 Phase 1 끝에 그 테스트 도구의 **건너뛰기 표시**(예: `it.skip`, `@Disabled`, `#[ignore]`, `@pytest.mark.skip`)를 단 채로 커밋한다. 건너뛴 테스트는 실패로 세지 않으므로, 버그를 맡지 않은 wave 의 워커 회귀, wave 판정, loop P, stage 병합 회귀와 검증 도구가 그 테스트 때문에 실패하지 않고, P.4 기준선과 공용 계약도 그대로 쓴다. 건너뛰기 표시는 재현 케이스 하나에만 달고, 파일이나 묶음 전체에 달지 않는다. 커밋 전에 그 재현 테스트 제목 줄의 기존 요구 인용은 걷어 `01.intake.md` 에 옮겨 적는다: 건너뛴 테스트가 그 AC 의 테스트 충분성 근거로 잡히지 않게 하기 위해서다. 테스트 도구에 건너뛰기 표시가 없으면 빨간 테스트를 커밋하지 않고 멈춰서 사용자에게 묻는다(`bug-test-unskippable`, `--auto` 에서도). 질문에는 그 테스트를 건너뛰게 할 다른 방법(조건부 실행, 별도 테스트 파일 등)을 적고, 사용자가 고른 방법으로 Phase 1 커밋을 다시 한다. 그 버그를 맡는 wave 의 선언 항목 `files[]` 에 그 재현 테스트 파일을 넣어 그 wave 의 쓰기 집합에 들이고, 2.a 가 저작하는 그 요구의 Implementation Notes 에 재현 테스트 경로와 red 출력을 적어 그 요구의 실패하는 테스트로 지정한다. 테스트 파일은 Phase 1 커밋으로 이미 모든 dispatch base 에 있으므로 3.d 에서 다시 커밋하지 않는다. 그 wave 의 워커는 같은 증상의 테스트를 새로 쓰지 않고 그 재현 테스트를 채택한다: 워커가 건너뛰기 표시를 걷고 제목 줄에 그 요구의 `<REQ-ID> AC-<n>` 을 단 뒤 red 를 확인하고, 고쳐서 green 으로 끝낸다. 승급(§14) 전에 그 재현 테스트에 건너뛰기 표시가 남아 있으면 그 요구를 승급하지 않는다. 3.c′ 배정 검사는 그 재현 테스트 파일이 정확히 한 wave 의 `files[]` 에 있는지도 보고, 아니면 멈춰서 묻는다(`bug-repro-test-unresolved`, `--auto` 에서도). 재현 케이스가 든 기존 테스트 파일을 두 wave 이상이 고쳐야 하면 3.c′ 는 같은 게이트로 멈추고, 질문에 그 케이스를 새 테스트 파일로 떼어 낼지 적는다. Phase 4 의 run 최종 검사 전에 그 재현 테스트에 건너뛰기 표시가 남아 있거나 green 이 아니면, run 을 완료로 끝내지 않고 멈춰서 보고한다(`bug-repro-test-unresolved`, `--auto` 에서도). 질문에는 원인(어느 wave 에도 배정되지 않음, 소유 wave 의 실패)을 적고, 사용자가 바로잡은 뒤 재개하면 같은 검사를 다시 한다. run 이 이 게이트나 다른 이유로 멈추거나 중단되면 리포트에 그 재현 테스트가 아직 건너뛰어진 채라고 적는다.
- **재현하지 못함**(`not-reproduced`): `kiwi-bug-repro` 의 질문을 그대로 사용자에게 내고 멈춘다(`bug-not-reproduced`, `--auto` 에서도). 사용자가 모자란 것을 답하면 이 run 이 그 답을 입력에 더해 `kiwi-bug-repro` 를 다시 부른다.
- **자동 테스트 없이 재현됨**(`reproduced-no-test`): 실패하는 테스트가 아니므로 멈추고(`bug-not-reproduced`, `--auto` 에서도) 재현 스크립트와 관찰을 보여 주며 사용자에게 두 가지 중에서 고르게 한다. 하나는 자동 테스트에 모자란 것(환경, 테스트 도구)을 답하는 것이고, 그러면 위처럼 `kiwi-bug-repro` 를 다시 부른다. 다른 하나는 재현 스크립트를 근거로 계속하는 것이다. 계속하기로 하면 그 결정과 재현 스크립트 경로를 `01.intake.md` 에 적고 1.b 로 간다. 이때 실패하는 테스트는 R-STEP 이면 `kiwi-tdd` 가, R-ORCH 면 2.a 와 워커가 평소대로 쓰고, 재현 스크립트는 fix 전과 뒤에 `kiwi-bug-repro` §0.2 의 격리된 임시 사본에서 다시 돌려 확인한다.
- **입력 부족**(`input-insufficient`): 자식이 올린 `repro-input-insufficient` 이므로 §0.4 대로 `--auto` 에서도 멈추고 그 질문을 그대로 내며, 사용자가 답하면 이 run 이 그 답을 입력에 더해 `kiwi-bug-repro` 를 다시 부른다.
- **그 밖의 질문**: `kiwi-bug-repro` 가 결과 대신 질문(`repro-restore-conflict` 등)으로 멈추면 §0.4 대로 `--auto` 에서도 멈추고 그 질문을 그대로 내며, 사용자가 답하면 이 run 이 그 답을 입력에 더해 `kiwi-bug-repro` 를 다시 부른다.
- **버그가 아님**(`not-a-bug`): 멈추고, 요구사항 변경으로 계속할지 사용자에게 묻는다(`bug-not-a-bug`). 계속하면 그 결정(요구사항 변경으로 계속)을 `01.intake.md` 에 적고, 그 입력을 요구사항 변경으로 다시 적은 뒤 Phase 1 을 1.b 부터 그대로 돈다. `kiwi-bug-repro` 보고서가 그 근거로 함께 간다.

재개한 세션은 이 절이 아니라 1.a 동사의 §V 항목(`intake-qna` · `intake-document` · `intake-issue`)을 읽으므로, 버그 판정과 재현의 재개 규칙은 그 항목들에 적혀 있다.

---

## 6. 설계 문서와 loop D

### 6.1 `design/00.design.md` — 표시된 구조

run 의 설계 문서는 **영문**으로, **body scope** 작업으로 저작한다. `tdd` 모드의 step 스코프 라우팅은 오케스트레이터 자신의 wave 흐름을 다시 라우팅하지 않는다.

마킹 규칙:

- 설계 항목은 **최하위 heading 아래의 최상위 목록 행**이며 `[D-nnn]` 로 시작한다. 통합 항목은 `[I-nnn]` 을 쓰고 같은 규칙을 따른다. id 는 **고유하고 연속이며** 한 run 안에서 **재사용되지 않는다**;
- 표시된 항목은 **정확히 한 개의 규범 토큰 출현**을 담는다. `MUST NOT` 은 한 번으로 세고 두 번으로 세지 않는다. **출현이 없는 항목은 거부되고 둘인 항목은 쪼갠다**;
- **인용문과 코드펜스 내용은 항목 스캔과 미표시 산문 스캔 양쪽에서 제외**된다;
- 최하위 heading 아래 문단이 `[D-nnn]` 또는 `[I-nnn]` 행 **밖에서** 규범 토큰을 운반하면 `unmarked-normative-prose` 를 올린다. 경고가 아니라 **critical 게이트**이며 **정확한 줄 번호를 지명**한다. 구제책은 **그 줄을 표시하거나 다시 쓰는 것 둘뿐**이다.

경고가 아니라 게이트인 이유: 누락은 조용하고 개수는 하중을 진다. **적게 센 `design_items[]`** 는 loop D 의 **동결 분모를 줄이는데** `invariant_digest` 는 드리프트를 보고하지 않으므로 설계 안의 다른 어떤 것도 이를 잡지 못한다.

**`P-DESIGN-FROZEN` 이 성립하기 전에는 어떤 구현 동사도 실행되지 않는다.** 위반은 `design-not-frozen` 이다. 순서는 **동결 다음 구현**이며 그 반대가 아니다.

### 6.2 loop D 의 동결 분모

**정확히 세 집합**이며 **라운드 1 전에 외부에서 계산**되고 라운드 진입 시 동결되며 **검증자가 계산하지 않는다**.

1. **열린 질문 집합** — `01.intake.md` 의 모든 미해소 항목, 즉 QnA 잔여분에 `$kiwi-srs-research` 가 보존한 모든 **이견 항목**을 더한 것;
2. **구현가능성 집합** — `[D-nnn]` **설계 항목마다 한 행**, verdict 는 닫힌 3값 `implementable` · `needs-decision` · `contradicts-existing`. **`contradicts-existing` 은** 기존 코드베이스를 가리키는 **`file:line` 포인터를 요구한다** — 없으면 finding 이 아니라 **의견**이다;
3. **제약 집합** — **비어 있어도 항상 기록되는** `design/constraints.json`.

**PASS 는 다섯 연언이 모두 성립할 때다**:

1. 모든 열린 질문이 **답 포인터로 해소**되었거나 지명된 사유로 유예되었을 것;
2. `needs-decision` 0;
3. `contradicts-existing` 0;
4. 제약 위반 0;
5. 그 라운드에서 **어떤 수정도 적용되지 않았을 것**.

**`needs-decision` 행을 낸** `verify-design` 라운드는 그 행을 질문으로 삼아 `intake-qna` 동사로 되돌아가고 루프가 **재진입**한다. 이것이 "설계가 아직 약한 곳은 사용자에게 묻는다"가 실제로 일어나는 자리이며, 열망이 아니라 동사다. cap 이 `needs-decision` 또는 `contradicts-existing` 행을 남긴 채 소진되면 `design-intake-insufficient` 다.

---

## 7. Phase 2 — 분해, 수렴 레시피, 거부 하한

### 7.1 wave 분할

`wave-decomposition.md` §2 의 순서를 그대로 따른다 — 2.a 처음 저작, 2.a′ feasibility 한 번, 2.b PRD 커버리지, 2.d 영향 분석 → `orchestrate wave propose` → 메타데이터 → `orchestrate wave check` → 그래프 커밋. artifact root 는 `docs/research/{work}/` 이고, `constraints_path` 는 loop D 가 비어 있어도 기록하는 `design/constraints.json` 이다.

### 7.2 수렴 레시피와 lane 적격

모든 수렴점은 **닫힌 4값 enum** 에서 `recipe.kind` 를 선언한다: `exclusive-lane` · `orchestrator-only` · `regenerate` · `replay`. 그 enum 의 recipe 를 갖지 않은 수렴점은 Phase 2.c 에서 `convergence-without-recipe` 로 거부한다.

lane 적격은 매칭된 수렴점의 `recipe.kind` 에서 결정하며 **가장 제약적인 것이 이기는 우선순위**를 따른다.

```
orchestrator-only > replay > regenerate > exclusive-lane
```

이 순서는 경로를 레지스트리에 매칭하는 **모든 자리에서 동일하게 적용**한다. lane 하나는 wave 하나의 워커다.

| recipe.kind | lane 적격 | 결과 |
|---|---|---|
| **`exclusive-lane`** | 적격 | wave 전체 **유일성 제약** 아래 — 그 경로를 건드리는 wave 는 모두 그것을 자기 쓰기 집합(`files[]`, `--sds` 면 SDS 쓰기 집합도)에 적으므로, 쓰기 집합 겹침이 그 wave 들을 서로 다른 stage 로 가른다. 한 stage 에서 그 경로를 소유하는 워커는 최대 하나다 |
| **`orchestrator-only`** | 부적격 | wave 항목의 `files[]` 에도 (`--sds` 면) wave SDS 의 Files 에도 적지 않는다. 호스트가 병합 뒤 3.k activity (1) 에서 처리한다 |
| **`regenerate`** | 부적격 | wave 항목의 `files[]` 에도 (`--sds` 면) wave SDS 의 Files 에도 적지 않는다. 생성기는 호스트가 병합 뒤 3.k activity (1) 에서 돌린다 |
| **`replay`** | 부적격 | wave 항목의 `files[]` 에도 (`--sds` 면) wave SDS 의 Files 에도 적지 않는다. 호스트 root 의 재생(3.i)이 적용한다 |

부적격 경로를 노드의 `files` 에서 빼는 것은 2.d 의 영향 분석이(`wave-decomposition.md §2`), `--sds` 면 SDS 에서 빼는 것은 `kiwi-sds` 가 `--convergence-registry design/convergence-registry.json` 으로 받은 레지스트리를 읽어서 한다(`parallel-waves.md §3`). 스케줄 도구는 레지스트리 경로를 빼지 않으므로, 그 경로가 `files[]` 나 SDS 에 남으면 겹친 wave 들이 서로 다른 stage 로 갈라질 뿐 오류는 나지 않는다.

### 7.3 거부 하한과 유일하게 합법인 하향

거부 하한은 **Phase 2 끝**에서 평가한다. 거부 하한은 **`--serial` 로의 저하를 제안하지 않는다** — stage 안의 동시성은 wave 의존과 쓰기 집합이 정하고, `--serial` 은 사용자의 선택이다. 하한에서의 **유일한 명시적 거부는 `decomposition-input-missing`** 이다.

`route-downgrade-available` 은 `business-decision` 이고 §0.G 표 밖이며, Phase 2 끝에서 거부 하한 평가와 나란히 **세 조건이 모두 성립할 때** 발화한다.

1. 분해가 정확히 **wave 하나**를 돌려주었다;
2. 1.c′ 에서 **어떤 disqualifier 도 `R-STEP` 을 제거하지 않았다**;
3. 이 run 의 어떤 SRS mutation 도 요구의 **`status` 나 `stability` 를 움직이지 않았다**.

세 번째 조건은 **통합 브랜치 커밋의 부재가 아니다**. 이유를 함께 적는다: 모든 run 이 통합 브랜치에 `commit-run-artifacts` 커밋을 착지시키므로 커밋 기반 조건은 **항상 거짓**이 된다.

loop D 가 동결한 run 설계 lock(`design/00.design.lock.json`)의 **`design_items` 개수는 게이트 증거에 실려 나가고 어떤 술어도 구동하지 않는다.** wave 마다 설계 항목을 두지 않으므로(FR-FLOW-215) 이 개수는 run 의 것이다. 설계 항목 규모에 대한 네 번째 조건은 없다.

**선택지는 정확히 둘이다**: `continue-orchestrated` — **구조화 필드 `recommended: true` 를 운반** — 와 `downgrade-to-step`. 표식이 비싼 쪽에 붙어 있으므로 `--auto` 는 위원회 없이 그것을 채택하고 **무인 실행을 조용히 하향시키지 않는다**.

**합법 구간**: 이 게이트는 **2.e 에 존재하고 그 뒤 어디에도 없다**. Phase 2 이후에는 `route-deescalation-refused` 가 대신 적용된다.

**`downgrade-to-step` 이 하는 일**: 영속 work-mode 가 tdd 가 아니면 `route-step-requires-mode-switch` 를 **다시 올려** 모드 전제조건을 우회하지 않고 `switch-and-step` 만 진행시킨다; 동사 `downgrade-route` 와 **append-new-artifact** 규칙 아래 rung `R-STEP` 을 담은 **새** `routing/route.lock.json` 을 쓰며 새 digest 가 `invariant_digest` 에 다시 들어간다; 그리고 `design/00.design.md` 와 분해 결과를 **매몰 아티팩트**로 디스크에 남겨 run 리포트에 지명하되 `kiwi-tdd` 에 넘기지 않는다.

---

## 8. wave 설계 문서는 없다 (FR-FLOW-215)

wave 마다 설계 문서를 쓰지 않는다 — 설계는 1.d 의 run 설계 하나이고, wave 의 범위는 그래프 노드의 `acs` 다. 동사 `author-wave-design` · `verify-wave-design` 은 옛 run 의 저널 줄을 읽기 위해 enum 에만 남는다(§V).

---

## 9. Phase 3.c — `--sds` 면 wave 마다 SDS 하나

노드의 요구 집합은 그래프 `acs` 에서 계산된다(`wave-decomposition.md §3`) — 손으로 채우는 목록이 없다. `--sds` 가 없으면 3.c 는 없다.

`--sds` 면 wave 마다 `$kiwi-sds` 가 `docs/sds/{run_id}-wave-{n}.sds.md` 하나를 lite 프로필로 저작한다(§4.5.3 의 호출). sds-id 는 `{run_id}-wave-{n}` 이고, `--req-filter` 는 그 노드의 요구 집합이다. SDS 는 에이전트용이다 — `speckiwi sds check` 를 통과하면 `kiwi-sds` 가 스스로 `agreed` 로 올리고, 사용자 승인 게이트는 없다. 사용자 판단이 필요한 설계 문제는 SDS 검토가 아니라 질문(또는 `--auto` 의 결정 위원회)으로 올라온다.

**3.c′ readiness 와 승급**: 준비된 노드의 `draft` 요구를 `parallel-waves.md` PW-4 대로 올린 뒤 readiness 를 파생한다(§V.derive-readiness). `--sds` 면 wave 의 SDS 파일마다(조각으로 나뉘었으면 조각 전부) `speckiwi sds check <path> --json` 요약의 요구 ID 를 모은 합집합이 그 노드의 요구 집합과 같아야 한다 — 밖의 요구가 있거나 노드의 요구가 빠졌으면(`kiwi-sds` 가 `draft` 등으로 범위에서 뺀 요구) `child-pipeline-needs-user-or-failed` 다(`parallel-waves.md` PW-2).

선언 파일(`--sds` 면 SDS 도)은 3.d 의 wave 입력 커밋에 함께 실린다 — 워커의 dispatch base 에 있어야 워커가 그것을 읽는다. **워커는 선언도 SDS 도 고치지 않는다.** 구현이 설계 항목을 반증하면 워커는 매니페스트로 보고하고 멈춘다(§13.4).

`--sds` 면 SDS 는 일회성이다. 3.n 의 close-out 이 해석 결정을 SRS 로 옮기고 승급 뒤 파일을 지운다(§14). 닫혔거나 지워진 SDS 를 현재 설계로 읽지 않는다 — 현재 설계는 코드다.

---
