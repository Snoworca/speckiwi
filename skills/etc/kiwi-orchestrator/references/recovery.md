# kiwi-orchestrator — 복구와 드문 경로 (§3.1, §7.3, §13.4)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 3.1 -->
### 3.1 Preflight P.5 의 run lock — 취득과 해제를 판정하는 명령

P.5 의 lock 은 이 run root(워크트리)의 lock 이다 — 워크트리 자신의 git dir 를 키로 하므로 같은 체크아웃의 두 run 만 하나의 lease 를 두고 경합하고, 같은 저장소의 다른 워크트리에서 도는 run 은 각자 lease 를 잡는다. 그 취득과 해제와 조회는 MCP `orchestrate_run_lock` 에 `action` 을 `lock` · `unlock` · `status` 중 하나로 주어 수행하고, MCP 가 없으면 CLI `speckiwi orchestrate run lock|unlock|status --json` 으로 같은 판정을 받는다. 이미 다른 run 이 lease 를 들고 있으면 `lock` 이 `orchestrator-run-lock-held` 로 거절하며, 거절 응답이 보유자와 lock 파일 경로를 함께 싣는다. 그 게이트를 내는 것은 세 action 가운데 `lock` 뿐이다. `releaseIfAbandoned` 는 Windows 에서 `fence: "free"` 인 거절만 싣고, fence 를 쥔 살아 있는 프로세스가 없다는 뜻이다 — 거절이 실은 `pid`, `host`, `acquiredAt`, `leaseExpiresAt` 을 보여 주고 그 run 이 버려졌는지 사용자에게 묻는다. `run unlock` 이나 MCP `orchestrate_run_lock` 의 `unlock` 은 사용자가 그렇다고 답한 뒤에만 호출한다 — 그 명령은 보유 run 이 버려진 경우에만 쓴다. 살아 있는 run 의 lock 을 풀면 두 run 이 한 체크아웃을 함께 바꾼다. `orchestrator-run-lock-held` 는 `--auto` 여도 critical 이다.

lock 파일이 디스크에 있는지를 읽어 스스로 내리는 판단은 이 판정을 대신하지 못한다. abort 로 끝나는 run 의 해제는 §15 가 지배한다. abort 가 아닌 종료의 해제도 같은 도구의 `unlock` 이며, 그때 응답의 `heldBy` 는 해제 자신이 본 보유자다. `unlock` 은 Windows 에서 lease 의 fence 를 살아 있는 다른 프로세스가 쥐고 있으면 `run-lock-held-by-live-session` 으로 거절할 수 있으므로 그 lease 를 취득한 이 세션의 MCP 로 부르고, 종료 해제는 이 run 이 취득한 lease 에 대해서만 부른다. `status` 는 아무것도 바꾸지 않는 조회이며, 보유자와 함께 lease 만료 시각 `leaseExpiresAt` 과 fence 상태 `fence` 를 보고한다.

P.5 에서 `lock` 이 성공하면 그 응답이 방금 취득한 lease 의 `holder` 를 함께 싣는다 — `owner` · `pid` · `host` · `acquiredAt` 네 값이다. 그 넷을 P.5 pin 으로 `00.run-contract.md` 에 적어 둔다 — 대화에만 남긴 값은 컴팩션에서 없어지고, §1 의 고정 절차가 그 파일을 첫 단계로 읽으므로 재개한 세션이 대조의 한쪽을 그 파일에서 되찾는다. §15 의 abort 를 포함해 P.5 의 lease 를 해제하는 모든 자리 앞에서 `status` 를 불러 그 응답의 `holder` 를 P.5 pin 과 대조한다. 네 값이 전부 같을 때에만 `unlock` 을 부른다. 하나라도 다르면 그 lease 는 이 run 이 취득한 것이 아니고, `holder` 가 `null` 이면 보유자를 이름 붙일 근거가 없으므로, 두 경우 모두 해제 대상에서 제외한다. 재개된 run 이 stale 회수로 교체된 lease 를 만나는 것이 그 대표적인 경우다. `owner` 하나로는 갈리지 않는다 — 그 기본값이 모든 run 에서 같은 문자열이기 때문이다.
- `holderUnreadable: true`: lock 파일이 막 쓰이는 중이라 읽히지 않는다 — 5 초 이상 기다린 뒤 한 번 다시 시도한다.
- `fence: "held-by-this-session"`: 답한 MCP 서버, 곧 이 세션이 fence 를 쥐고 있다 — 이 세션의 MCP `orchestrate_run_abort` 나, 위의 run lock 도구에 `action` 을 `unlock` 으로 준 호출로 해제한다.
- `fence: "held-by-another-session"`: 다른 세션이 쥐고 있다 — 사용자에게 그 세션에서 해제하거나 그 세션을 닫으라고 요청한다.
- `fence: "held"`: CLI 프로세스의 답이라 이 세션인지 다른 세션인지 가르지 못한다 — 보유자를 모르는 것으로 보고 사용자에게 묻는다. 이 세션이 쥔 것이면 이 세션의 MCP 로 해제하고, 아니면 그 세션에서 해제하거나 그 세션을 닫는다.
- `fence: "not-applicable"`: POSIX 라 fence 가 없어 살아 있는 보유자를 확인할 수 없다 — 거절이 주는 `run unlock` 명령은 보유 run 이 버려진 경우에만, 사용자가 그렇다고 답한 뒤에만 쓴다. 살아 있는 run 의 lock 을 풀면 두 run 이 한 체크아웃을 함께 바꾼다.
- `fence` 가 held 값(`held-by-this-session`, `held-by-another-session`, `held`)인데 보유자 필드가 모두 `null` 이다(`owner` 도 `null`): lock 파일 없이 fence 만 남은 상태(ghost)다 — 몇 초 넘게 이어지면 열린 세션이 lock 을 쥔 것이므로, 그 세션에서 해제하거나 그 세션을 닫는다.
- `run-lock-held-by-live-session` 거절: 빠져나가는 길은 보유 세션 자신의 MCP 호출과 그 세션을 닫는 것 둘뿐이다. lock 파일을 손으로 지우지 않고, 다른 프로세스에서 다시 시도하지 않는다.

<!-- block: 7.3 -->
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

<!-- block: 13.4 -->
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
