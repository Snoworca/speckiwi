# `--auto` 공용 옵션 (kiwi-* 사용자 게이트 자동 결정)

본 모듈은 13개 kiwi-* 스킬이 공유하는 `--auto` 의미·토폴로지·합치 알고리즘·전파·로깅 SSOT 다. 본문 수정 없이 §0 에 본 모듈 참조 한 줄과 §X 의 `critical_gates[]` 인라인만으로 작동하는 read-time replace 패턴을 따른다.

## 0. 한 줄 정의

`--auto` 플래그가 지정되면, 본 스킬 실행 중 **사용자 결정이 필요한 게이트**(AskUserQuestion / NEEDS_USER / 사용자 확인 의무) 또는 **복구 가능한 에러로 인한 차단**이 발생할 때, **격리된 서브에이전트가 컨텍스트를 분석해 결정을 내리고 그 결정대로 자동 진행**한다. 단, 스킬별 §0.X 에 인라인 선언된 `critical_gates[]` 에 해당하는 게이트는 `--auto` 무관 사용자 강제 HALT.

## 1. 활성 조건

| 채널 | 우선순위 | 활성 조건 |
|---|---|---|
| (1) Skill/Agent 도구 인자 | 1 | `Skill(args: "--auto ...")` / `Agent({ description: "... --auto" })` 정규식 `--auto\b` 매칭 |
| (2) prompt 본문 정확 문자열 | 2 | 사용자 메시지에 `--auto` 정확 토큰 |
| (3) 자연어 신호 | 3 | "자동", "묻지 말고", "확인 없이", "auto" 등 §8 매핑 어휘 — 사용자에게 1회 확인 후 활성 |
| (4) 부모 호출 전파 | 4 | §7 표에 따른 자동 전파 |

활성 시 분석 로그의 `mode_flags` 에 `"--auto"` 기록. `--auto --max` / `--auto --model` 시 함께 기록.

**비활성 조건 (silent skip)**:
- `kiwi-srs-research --mode=subagent` 호출 (mutation 0건 — 게이트 자체 부재)
- 본 모듈을 참조하지 않는 스킬
- 스킬의 `critical_gates[]` 가 미선언 상태 → `--auto` 비활성 (안전 디폴트)

## 2. 결정 위원회 토폴로지

게이트 옵션 중 하나가 구조화 마커 `recommended: true` 를 달고 있으면 위원회를 소집하지 않는다 (§3 0단계 fast path). 그 외에 `--auto` 가 활성화되면 단일 거수기 작업자 대신 **리서치 수행 결정 위원회 3인**을 소집한다. 3인 위원 각각은 격리된 서브에이전트로서 게이트 컨텍스트를 독립적으로 조사(research)하고 가장 합리적인 옵션을 선택·채택하도록 1표를 던진다. 위원회는 **단순 과반(simple majority)** — 던져진 표의 **절반을 초과**하는 표를 얻은 옵션 — 으로 결정하고 그 옵션을 **즉시** 채택한다. 만장일치는 요구하지 않는다. 위원은 `--model <name>` 로 위원회 모델을 덮어쓰지 않는 한 **현재 세션 모델**을 상속한다.

| 모드 조합 | 위원회 규모 | 합치 규칙 |
|---|---|---|
| `--auto` | 3인 위원회 | 3인 단순 과반(2표 이상)으로 결정하고 즉시 채택. 만장일치 불요 |
| `--auto --max` | 5인 위원회 | `--max` 는 결정 위원회를 5인 규모로 소집한다. 5인 단순 과반(3표 이상)으로 결정하고 즉시 채택. 만장일치 불요 |
| `--auto --model <name>` | 3인 위원회 | 전 위원 모델을 지정 모델로 고정 |
| `--auto --max --model <name>` | 5인 위원회 | 위 5인 규칙 + 전 위원 지정 모델 |

위원회 우회(fast path)·합치·과반 미형성 처리 SSOT 는 §3.

### 2.1 서브에이전트 입력 (편향 없음)

각 결정 서브에이전트에 전달할 입력 (CLAUDE.md §5 — 본인 결론·정당화 전달 금지):

- `gate_id` — 게이트 식별자 (스킬별 §0.G* 라벨 또는 NEEDS_USER reason)
- `gate_context` — 결정이 필요한 사유, 관련 데이터 (코드 diff / spec / 에러 메시지 등)
- `options[]` — 선택지 (있는 경우. AskUserQuestion 의 옵션 그대로 또는 enum 값들)
- `severity` — `clarification` / `business-decision` / `rollback-confirmation` 중 하나
- `safety_rules[]` — 본 스킬 §0 의 안전 규약 발췌 (외부 모듈 보호, 비가역 차단 등)
- `available_evidence` — 결정 근거가 될 수 있는 사실 데이터 (테스트 결과, MCP 응답 등)

**전달 금지**: 메인 세션의 잠정 결정, 호출자의 선호, 다른 서브에이전트의 결정 (병렬 분석 시).

### 2.2 서브에이전트 출력 형식

```json
{
  "decision": "<option_id 또는 enum value>",
  "rationale": ["근거 1", "근거 2", "근거 3"],
  "risk_assessment": "low|medium|high",
  "side_effects": ["부수 효과 1", "..."],
  "fallback_if_decision_fails": "<다음 단계 권고>",
  "confidence": 0.0
}
```

### 2.3 위원 spawn 표준 의사코드

본 모듈을 따르는 스킬이 위원회를 소집할 때 다음 표준 호출 형식을 따른다 (LLM 환각 방지). K = 위원회 규모(`--auto`=3, `--auto --max`=5). K 명의 위원은 **단일 메시지에서 K회 동시 호출**(병렬·격리 보장)하며 모든 위원의 prompt 는 완전히 동일하다. 단 run 이 `--serial`(또는 자연어 직렬 요청, `parallel-waves.md` §2)로 돌면 위원을 **한 명씩 차례로** 부른다 — 각 위원은 여전히 새로 띄운 격리 서브에이전트이고 같은 prompt 를 받으며 앞 위원의 표를 보지 않는다. 바뀌는 것은 동시성뿐이다. description 만 "위원 #1 … 위원 #K" 로 구분한다. 번호는 식별용일 뿐이며 어떤 위원도 다른 위원보다 큰 표결권을 갖지 않는다.

#### 위원 1인 호출 (모든 위원 동일 형식)

```
Agent(
  description: "결정 위원 #i/K: <gate_id 요약>",
  subagent_type: "general-purpose",
  model: "<model_resolution>",   # §2.3.1 참조
  prompt: """
    당신은 '--auto' 결정 위원회의 위원 #i 다. CLAUDE.md §5: 편향 없는 입력만 받았다. 게이트 컨텍스트를 독립적으로 조사(research)하고 가장 합리적인 옵션을 선택해 1표를 던진다.

    ## 게이트
    gate_id: <gate_id>
    severity: <clarification | business-decision | rollback-confirmation>

    ## 컨텍스트
    <gate_context 본문 — 결정 사유, 관련 데이터>

    ## 선택지 (있는 경우)
    <options[] — 각 항목 id + 설명 1줄>

    ## 안전 규약 (스킬 §0 발췌)
    <safety_rules[]>

    ## 근거 데이터
    <available_evidence>

    ## 출력 (필수, JSON only — 코드블럭 없이 raw JSON)
    {"decision": "<options[].id 와 정확히 일치하는 값>",
     "rationale": ["근거 1", "근거 2", "근거 3"],
     "risk_assessment": "low|medium|high",
     "side_effects": ["..."],
     "fallback_if_decision_fails": "<다음 단계 권고>",
     "confidence": <0.0-1.0 float>}
  """
)
```

#### 2.3.1 위원 model 결정 (FN-003)

| 모드 조합 | `model` 파라미터 값 |
|---|---|
| `--auto` / `--auto --max` | 전 위원 **현재 세션 모델** 상속 (모델명 미지정) |
| `--auto --model <name>` / `--auto --max --model <name>` | 전 위원 지정 모델 `<name>` |

본 §2.3.1 표가 위원 호출의 model 파라미터 SSOT. 위원회는 이중 모델 평가자 패널을 쓰지 않고 단일 현재 세션 모델(또는 `--model` 지정 모델)로 통일한다.

### 2.4 decision 적용 (dispatch) 규약

SA 가 반환한 `decision` 값을 메인 세션이 본문 분기에 매핑하는 표준:

#### 2.4.1 매핑 우선순위

1. **`decision` 값이 원본 게이트의 `options[].id` 와 정확 일치** → 해당 옵션의 본문 분기 실행. 예: AskUserQuestion 4옵션 게이트에서 `decision="proceed"` → "proceed" 분기 코드 그대로 실행.
2. **NEEDS_USER reason enum 게이트** → `decision` 값을 NEEDS_USER payload 의 `resolution` 필드로 적재 후 본 스킬의 NEEDS_USER 처리 분기로 진입 (각 스킬이 정의한 resolution → next-step 매핑).
3. **`default_if_auto` 가 정의된 게이트** → `decision == default_if_auto` 이면 해당 default 분기 실행. 다르면 매핑 우선순위 1로 fallback.
4. **위 3종 모두 매핑 실패** → critical 격상, 사용자 HALT (안전 디폴트).

본 표는 위원회가 낸 `decision` 을 본문 분기에 **매핑**하는 규칙이다. 애초에 위원회를 소집할지 여부(우회 우선순위 `recommended` > `default_if_auto` > 위원회) 는 §3 이 정한다.

#### 2.4.2 본문 분기 라벨 규약

스킬은 AskUserQuestion / NEEDS_USER 호출 site 마다 다음 형식의 라벨을 의사코드 주석으로 보유 가능 (필수 아님, 모호한 경우만):

```
# AUTO_DISPATCH: gate_id=<...>, options=[proceed|block|defer]
AskUserQuestion(...)
# AUTO_BRANCH[proceed]: <분기 코드>
# AUTO_BRANCH[block]: <분기 코드>
# AUTO_BRANCH[defer]: <분기 코드>
```

본 라벨은 §2.4.1 매핑 우선순위 1 의 lookup 키. 라벨 없으면 LLM 이 본문 컨텍스트로 추론.

## 3. 결정 규칙 (fast path → 단순 과반 → 과반 미형성 시 critical)

`--auto` 게이트는 아래 0~3 단계 순서로 결정한다. 두 우회(bypass) 의 우선순위는 **`recommended` > `default_if_auto` > 위원회** 다 — 한 옵션이 두 마커를 **모두** 달고 있으면 `recommended` 분기로 해소되고, 게이트의 어느 옵션도 `recommended` 도 `default_if_auto` 도 **없으면** 위원회로 내려간다. 위원은 §2.3 표준 의사코드로 병렬·격리 spawn 한다.

**0~3 단계의 판정은 도구가 낸다.** ballot 을 만들어 MCP `orchestrate_auto_gate` 에 넘긴다 — CLI 대체는 `speckiwi orchestrate auto-gate decide --payload <payload>` 다. 돌아오는 `action` 이 아래 네 단계에 그대로 대응하고, 그 값이 `escalate-critical` 이면 ballot 이 지목한 게이트에서 사용자에게 중단한다. `gateId` 가 오케스트레이터의 닫힌 게이트 어휘 밖이면 그 호출이 거절하며, 그 어휘 밖의 게이트에 대해서는 아래 산문이 그대로 유일한 규칙이다.

0. **`recommended` fast path (0표 채택)**: 게이트 옵션 중 하나가 구조화 마커 `recommended: true` 를 달고 있으면 `--auto` 는 그 옵션을 **즉시** 채택한다. 위원회를 **소집하지 않고**, 위원을 한 명도 **spawn 하지 않는다**. 표를 세지 않으므로 confidence 비교도 없다.
   - 마커는 `kiwi-pm` 의 NEEDS_USER 옵션 스키마에 `key` / `label` / `consequence` 와 나란히 선언된 **구조화 boolean 필드**이며, opt-in — 필드가 없는 옵션은 권장이 아니다.
   - 본문에 적힌 산문 `(권장)` 라벨은 **기계적 의미가 없으며** 권장으로 **파싱하지 않는다**. (기존 `kiwi-pm` 의 `(권장)` 라벨 2개는 모두 HALT 옵션에 붙어 있다 — 산문 스캔은 권장 HALT 를 자동 채택하게 된다.)
   - 본 계약은 **어떤 옵션이 왜 권장되는지 판단하지 않는다** — 권장 사유를 기술하는 필드도, 그것을 심사하는 기준도 두지 않는다.
1. **`default_if_auto` fast path (0표 채택)**: `recommended` 옵션이 없고 게이트에 `default_if_auto` 가 선언돼 있으면 그 default 를 채택한다. 역시 위원회를 소집하지 않는다.
2. **위원회 단순 과반**: 위 두 우회가 모두 없으면 §2 규모의 위원회(`--auto` 3인 / `--auto --max` 5인)를 소집하고 **단순 과반** — 던져진 표의 **절반을 초과**하는 표를 얻은 옵션 — 으로 결정해 그 옵션을 **즉시** 채택한다(`side_effects` 합집합 기록). 만장일치는 요구하지 않는다 — 3인 위원회의 2-1 은 그 자리에서 결정된다. 위원회 규모는 §2 표가 정한 값으로 고정이며 결정 과정에서 달라지지 않는다. 표는 한 번만 받는다.
3. **과반 미형성 → critical HALT**: 어떤 옵션도 절반을 초과하지 못하면 게이트를 `critical` 로 격상하고 사용자에게 HALT 한다. 3인 위원회의 1-1-1, `--auto --max` 5인 위원회의 동점(tie) 이 여기에 해당한다 — 동점은 과반 미형성의 한 형태이며 동일하게 처리한다. 위원회 규모는 그대로 두고, 표를 한 번 더 받지 않으며, 특정 위원이 단독으로 결과를 정하지 않는다.
4. **critical / business-decision 가드**: critical 게이트와 `critical_gates[]` 에 등록된 business-decision 은 `--auto` 여부와 무관하게 여전히 사용자에게 중단(halt)된다 — 위원회도 fast path 도 critical 중단을 절대 덮어쓰지 않는다.
5. 결정 + 합치 과정 전체를 `docs/analysis/{run-id}/auto_decisions.json` 에 적재(§10). `merge_method.rule` 어휘는 `majority` / `recommended-fastpath` / `default-if-auto` 3종이 전부이며, `unanimous` 는 규칙이 아니라 투표 결과(outcome) 로만 기록한다.

**금지**: 위원회 단순 과반도 아니고 선언된 `recommended: true` / `default_if_auto` 우회도 아닌 임의 결정을 채택 — 즉시 HALT. 0표 fast path 채택은 선언된 우회이므로 본 금지에 걸리지 않는다.

### 3.1 위원 실패 fallback (FN-004)

| 실패 시나리오 | 처리 |
|---|---|
| 위원 timeout / 빈 응답 | 해당 위원 1회 재spawn. 재실패 시 정족수(quorum) 손상으로 보아 **무조건 `critical` 격상 + 사용자 HALT** — 그 위원을 제외하고 진행하지 않는다 |
| 위원 응답 JSON 파싱 실패 / `decision` 필드 없음 | 해당 위원 1회 재spawn (동일 prompt). 재실패 시 위와 동일 처리 |
| 위원 과반 이상 실패 | critical HALT (안전 디폴트) |

3인 위원회에서 1인이 빠지면 남은 2인의 1-1 에는 과반이 없고, 그 상태를 진행시키면 사실상 단독 결정이 된다. 그래서 정족수 손상은 §3 3단계의 과반 미형성과 같은 처리를 받는다.

### 3.2 decision 정규화 (FN-005)

`normalize()` 함수 규약:
1. 양끝 whitespace 제거
2. 소문자 변환
3. options[].id 와 정확 일치 비교 (substring 매칭 금지)

예: `"Proceed "` / `"PROCEED"` / `"proceed"` → 모두 `"proceed"` 로 정규화 후 비교.

**enum/id 외 자유 텍스트 decision 은 §2.2 출력 형식 위반** — `decision` 필드 값은 반드시 `options[].id` 와 정확히 일치하거나 NEEDS_USER reason enum 값과 일치. 자유 텍스트 반환 시 위원 실패로 간주 (§3.1 의 "decision 필드 없음" 분기).

## 4. severity 분기 정책

| severity | `--auto` 동작 | 비고 |
|---|---|---|
| `clarification` | 서브에이전트 자동 결정 | 단순 모호성 해결. confidence ≥ 0.5 채택 |
| `business-decision` | 서브에이전트 자동 결정 | 정책·선호 결정. confidence ≥ 0.7 채택, 미만이면 critical 격상 |
| `rollback-confirmation` | 서브에이전트 자동 승인 (기본 "YES") | 명시적 rollback 거부 신호 시에만 HALT |
| `critical` | **HALT** (`--auto` 무관) | 스킬별 `critical_gates[]` 에 매핑된 게이트 |

**severity 가 명시되지 않은 게이트**: 본 스킬의 `critical_gates[]` 에 포함되면 `critical`, 아니면 `business-decision` 으로 기본 분류.

**critical 행의 판정도 도구에서 받는다.** `critical_gates[]` 에 오른 게이트는 ballot 의 `critical` 을 참으로 실어 MCP `orchestrate_auto_gate` 에 넘기고 그 값을 받는다 — CLI 대체는 `speckiwi orchestrate auto-gate decide --payload <payload>` 다. 그 호출은 두 fast path 보다 먼저 `critical` 을 읽으므로 `recommended` 가 달린 옵션이 있어도 `escalate-critical` 로 돌아오고, 정족수가 손상되었거나 과반이 형성되지 않은 경우에도 같은 값으로 돌아온다.

### 4.1 confidence 신뢰성 검증 (FN-006 대응)

SA 자기보고 `confidence` 가 무비판 채택되면 critical 격상 트리거가 형해화된다. 다음 보정 규약 적용:

#### 4.1.1 confidence 하향 조정

| 조건 | confidence 조정 |
|---|---|
| `rationale[]` 항목 수 < 3 | ×0.7 |
| `rationale[]` 각 항목 평균 길이 < 20 자 | ×0.8 |
| `risk_assessment == "high"` 이고 `confidence > 0.7` | ×0.6 (high-risk 고확신 의심) |
| `side_effects[]` 가 빈 배열인데 mutation 게이트 (MCP write/git push 등) | ×0.7 |

위 조정은 **각 위원의 confidence 에 개별 적용**한다.

**결정을 지배하는 confidence (governing confidence)**: 위 조정을 각 위원에게 적용한 **뒤**, 채택된 옵션에 투표한 위원들(승리 블록, winning bloc) 중 **최소값**을 취한다. 만장일치면 승리 블록이 곧 위원회 전체다. 분할 투표(2-1 등)에서 이 값은 승리 블록의 **평균**도, **전 위원**의 최소·평균도, 선임 위원의 값도 아니다 — 반대(dissent) 한 위원의 confidence 는 값이 무엇이든 이 비교에 들어가지 않는다. 오직 이 한 값이 현재 임계값(§4 `clarification` 0.5 / `business-decision` 0.7, §4.1.3 해당 시 각 +0.1) 미만일 때만 `critical` 로 격상한다.

예 (`business-decision`, 임계값 0.7):

| 표결 | 승리 블록의 조정 confidence | governing | 결과 |
|---|---|---|---|
| 2-1 | 0.9, 0.6 | 0.6 | 0.7 미만 → `critical` 격상 + HALT |
| 2-1 | 0.9, 0.75 | 0.75 | 0.7 이상 → 채택 (반대 위원의 값은 비교에 미포함) |

#### 4.1.2 위원 confidence 교차 검증 (§4.1.1 임계값 기제에 흡수)

위원회 내 최고·최저 confidence 차이(spread) ≥ 0.3 은 §10 결정 감사(audit) 행에 `confidence_spread` 로 **기록**하되, 그 자체로는 **아무것도 구동하지 않는다**. spread 는 표결에도 위원회 구성에도 어떤 영향을 주지 않으며, **자체 confidence 보정도 하지 않는다** (별도 하향 계수를 두지 않는다 — §4.1.1 의 네 계수 외에 보정 상수를 신설하지 않는다).

spread 가 큰 상태의 잔여 효과는 §4.1.1 의 위원별 보정과 위 governing confidence(승리 블록 최소값) 규칙이 흡수하며, `critical` 격상은 그 한 값과 임계값의 **단 한 번의 비교**로만 발생한다. 따라서 만장일치 위원회가 spread ≥ 0.3 을 보고했더라도 governing confidence 가 임계값 이상이면 그 결정을 **채택하고 HALT 하지 않는다**.

#### 4.1.3 안전 임계 (`--model` tier 판정)

`--auto --model <name>` 로 위원 모델을 덮어쓸 때, 지정 모델이 현재 세션 모델보다 **낮은 tier** 면 임계값 +0.1 (기본 모델 대비 보수적):
- clarification: 기본 0.5 → 0.6
- business-decision: 기본 0.7 → 0.8

**모델 tier SSOT** (성능 순위, 높음→낮음): `opus` > `sonnet` > `haiku`. 세션·지정 모델의 tier 를 이 순위표로 결정적으로 비교한다 — 지정 모델 tier < 세션 모델 tier 일 때만 +0.1. 같거나 높으면 조정 없음 (예: 세션 sonnet + `--model opus` → 조정 없음).

**tier 판정 불가 시 안전 디폴트**: `<name>` 이 순위표에 없거나 세션 모델을 알 수 없어 tier 비교가 불가능하면, 안전측으로 항상 +0.1 을 적용한다 (미확인 모델을 저성능으로 간주).

## 5. `critical_gates[]` 인터페이스

각 스킬은 본 모듈을 참조하는 §0.X 라인 옆에 자신의 `critical_gates[]` 를 인라인 선언한다:

```markdown
| §0.X | `--auto` SSOT. 본 스킬은 `_shared/kiwi/auto-option.md` v1.0 을 따른다.
        critical_gates = [
          {gate_id: "external-module-impact", reason: "외부 시스템 비가역 변경"},
          {gate_id: "lifecycle-gate-policy-stop", reason: "deprecated / frozen REQ 구현 정책 차단"},
          {gate_id: "sha-mismatch-on-resume", reason: "SDS 무결성 손상"}
        ] |
```

**critical_gates[] 미선언 = `--auto` 비활성** (안전 디폴트).

### 5.0.1 critical_gates 선언 위치 자유

위 예시는 §0.X 표 셀 안 인라인 형식이지만, 스킬별 구조에 따라 다음 위치도 허용:

| 위치 패턴 | 사용 스킬 예시 |
|---|---|
| §0.X 표 셀 인라인 | (간결한 스킬, ≤3개 critical_gates) |
| §0.G* 별도 결정표 절 | kiwi-coder §0.G6, kiwi-pm §0.G7, kiwi-review-fix-loop §0.G8 등 (다른 G* 게이트와 일관) |
| §0.AG 별도 절 | kiwi-pipeline (§0.G 표가 없는 평면 구조) |
| §1.X 절 신설 | kiwi-srs-from-code §1.4, kiwi-srs-feasibility §1.5, kiwi-srs-research §1.7 (옵션 표 §1.2 와 인접 배치) |
| §0.X 본문 인라인 | kiwi-srs-sync §0.16 (단일 표가 짧을 때) |
| 진입 문서가 가리키는 references 파일 | kiwi-orchestrator §0.G · §0.S (`references/gates.md`) — 진입 문서를 컴팩션 예산 안에 두려고 옮겼을 때만 쓴다 |
| §N.M kiwi 통합 절 | kiwi-commit-auto-pr §14.9, kiwi-commit-auto-push §11.10 (§0 SSOT 표가 없는 스킬) |

SSOT 가 요구하는 것은 `critical_gates[]` **존재** 와 **gate_id / reason / 발생 위치** 3열 표 형식. 위치 라벨은 스킬 컨텍스트에 맞게 자유롭게 선택.

### 5.1 critical_gates 표준 카탈로그 (참고)

다음 게이트는 본 SSOT 가 권장하는 critical 후보. 스킬은 자기 컨텍스트에 맞춰 채택:

- `external-module-impact` — cwd 외부 / 다른 패키지 / 다른 서비스에 영향
- `protected-branch-direct-push` — main/master 등 보호 브랜치 직접 push
- `fork-repo-pr-create` — 외부 fork repo 에 PR 생성
- `stability-stable-promotion` — REQ stability=stable 승급 (정책 무관 항상 확인)
- `stability-frozen-violation` — frozen REQ 본문 변경
- `sha-mismatch-on-resume` — 재개 시 입력 SDS 의 SHA256 불일치 — SDS 가 있는 run 에서만 발동한다
- `t-final-backward-transition` — 라이프사이클 역방향 전이
- `push-conflict-rebase-merge-choice` — push 충돌 시 rebase/merge 자동 선택 (비가역)
- `mcp-cli-both-unavailable` — speckiwi 도구 전부 부재
- `transition-guard-bypass` — Stability transition guard 강제 우회 시도
- `mock-detection` — 통합 테스트 Mock 검출 (CRITICAL finding)
- `plan-code-divergence-critical` — SDS-코드 CRITICAL 불일치 — SDS 가 있는 run 에서만 발동한다
- `self-recursive-spawn` — 자기 스킬 무한 호출 가드
- `pipeline-event-needs-user-or-failed` — 직전 이벤트 NEEDS_USER/FAILED

`lifecycle-gate-draft` 는 **철회**됐다 — draft 차단은 per-REQ skip 으로 대체되었고(FR-FLOW-053) `kiwi-pm` 을 비롯한 파이프라인 스킬의 canonical 집합에서 제거되었다. 신규 스킬은 이 id 를 채택하지 않는다.

## 6. 의사코드 해석 규약 (read-time replace)

본 모듈을 참조하는 스킬의 본문에 다음 표현이 나오면 `--auto` 활성 시 해석을 수정:

- "AskUserQuestion 호출" → "§2 서브에이전트 결정 + decision 적용"
- "NEEDS_USER bubble-up" → "severity 평가 → critical 이면 bubble-up, 아니면 §2 서브에이전트 결정"
- "사용자 확인 의무" → "critical_gates[] 매칭 시 HALT, 아니면 §2 서브에이전트 결정"
- "options[].recommended: true" → 해당 옵션을 즉시 채택 (위원회 미소집 — 최상위 fast path, §3 0단계). 산문 `(권장)` 라벨은 여기에 해당하지 않는다
- "default_if_auto: <X>" → 해당 default 값을 `severity=clarification` confidence=1.0 결정으로 채택 (서브에이전트 우회 가능 — fast path). `recommended` 옵션이 있으면 그쪽이 우선한다

**사본을 만들지 않는다**. 스킬 본문은 그대로 두고 §0 참조 + `critical_gates[]` 인라인만으로 충분.

## 7. 자식 스킬 호출 전파

부모 스킬이 `--auto` 활성 상태에서 자식 kiwi-* 스킬을 spawn 하면 자식 호출 args 에 `--auto` 명시 전파 의무.

| 부모 모드 | 자식 호출 args 추가 |
|---|---|
| `--auto` | `--auto` |
| `--auto --max` | `--auto --max` |
| `--auto --model <name>` | `--auto --model <name>` |
| `--auto --max --model <name>` | `--auto --max --model <name>` |

> **루프 라운드 상한 전파 (FR-FLOW-035)**: `--mini` / `--loops N` (검증-개선 루프 라운드 상한) 의 자식 전파 SSOT 는 `_shared/kiwi/loop-option.md §6` 이다. `--auto` 와 동일하게 부모→자식 전파하며 위 표에 additive — 예: `kiwi-pm --loops 5` → `kiwi-coder --loops 5`, `kiwi-pipeline --mini` → 전 하위 스킬 `--mini`.

### 7.1 자식 전파 시 옵션 처리

자식 스킬로 전파할 때, 부모 `--auto` 는 자식의 안전 게이트(dry-run 선행·사용자 승인)를 우회하는 옵션(`--auto-apply` / `--yes-all` 등)을 자동으로 생성하지 않는다. 예외는 사용자가 **그 이름 자체를 명시한** 단일 플래그다 — `kiwi-wave-master` 의 `--drive` (FR-FLOW-119) 처럼 하나의 이름이 자식 게이트 옵션 집합을 함의한다고 **선언된** 경우, 사용자는 여전히 명시 입력을 준 것이므로 본 금지에 걸리지 않는다. 금지되는 것은 부모가 **사용자 입력 없이 스스로** 만들어내는 경우다. 아래 전파 규칙을 따른다:

| 부모 스킬 | 자식 스킬 | 자식 호출 전파 |
|---|---|---|
| `kiwi-hot-fix --auto` | `kiwi-srs-sync` | `--auto` 만 전파. `--auto-apply` / `--yes-all` 는 자동으로 추가하지 않으며, 사용자가 직접 그 플래그를 지정한 경우에만 전파 |
| `kiwi-pm --auto` | `kiwi-coder` | `--auto` (별개 옵션 `--yes-all`/`--auto-integration` 은 사용자 명시 시에만 추가) |

전파 누락 시 자식이 사용자 게이트에 막혀 비-자동 동작 — LOW severity 로 보고.

## 8. 호환 / 자연어 매칭

- `--max` 와 공존 가능 — `--auto --max` = 5인 위원회 (단순 과반 결정, §2/§3)
- `--model <name>` 와 공존 가능 — `--auto --model <name>` = 결정 서브에이전트 모델 지정
- `--dry-run` 과 공존 가능 — dry-run 게이트는 `--auto` 영향 없음 (사용자 검토 필수)
- `--no-auto` 부정 플래그 없음 — 옵션 미지정이 곧 사용자 결정 활성
- 미지원 스킬에 `--auto` 전달 시 silent ignore (스킬이 본 모듈 참조 안 하거나 `critical_gates[]` 미선언)
- 사용자 자연어 신호: "자동", "묻지 말고", "확인 없이", "auto", "바로 진행", "질문 없이" → `--auto` 매핑

## 9. 인자 매칭 규약

본 모듈을 참조하는 스킬은 다음 순서로 `--auto` 활성 여부를 판정 (§1 채널 우선순위):

1. Skill/Agent 인자 또는 description token
2. prompt 본문 정확 문자열
3. 자연어 신호 (사용자에게 1회 확인 후 활성)
4. 부모 호출 전파 (§7)

## 10. 분석 로그 / 산출물

`--auto` 활성 시 **모든 채택**을 `docs/analysis/{skill-run-id}/auto_decisions.json` 에 적재한다 — 0표 우회 2종(`recommended` / `default_if_auto`) 도 포함한다. 심의를 전혀 거치지 않은 결정이 증거를 전혀 남기지 않는 상태를 막기 위해서다.

`merge_method.rule` 어휘는 **`majority` / `recommended-fastpath` / `default-if-auto` 3종이 전부**다. 이 셋 외의 값은 쓰지 않는다. `unanimous` 는 규칙이 아니라 `vote_outcome` (투표 결과) 로만 기록한다. `critical` 로 격상돼 HALT 한 게이트는 채택이 아니므로 `critical_halts[]` 에 기록한다.

0표 우회는 `committee_size: 0` + 마커 선언 위치(`marked_by`) 를 싣고 `committee_votes` 는 **빈 배열**로 둔다 — 빈 배열은 "위원이 없었다" 는 주장이고, 필드 부재는 침묵이다.

```json
{
  "run_id": "...",
  "skill": "kiwi-pm",
  "mode_flags": ["--auto", "--max"],
  "decisions": [
    {
      "gate_id": "lifecycle-gate-evolving",
      "severity": "clarification",
      "options": ["proceed", "block"],
      "committee_votes": [
        {"member": "#1", "decision": "proceed", "rationale": ["...", "...", "..."], "confidence": 0.85},
        {"member": "#2", "decision": "proceed", "rationale": ["...", "...", "..."], "confidence": 0.78},
        {"member": "#3", "decision": "proceed", "rationale": ["...", "...", "..."], "confidence": 0.81}
      ],
      "merged_decision": "proceed",
      "vote_outcome": "unanimous",
      "confidence_spread": 0.07,
      "governing_confidence": 0.78,
      "merge_method": {"rule": "majority", "committee_size": 3},
      "applied_at": "2026-05-26T14:30:00Z"
    },
    {
      "gate_id": "srs-sync-apply-selected",
      "severity": "business-decision",
      "options": ["apply-all", "apply-selected", "dry-run-only", "abandon"],
      "committee_votes": [
        {"member": "#1", "decision": "apply-selected", "rationale": ["...", "...", "..."], "confidence": 0.90},
        {"member": "#2", "decision": "apply-selected", "rationale": ["...", "...", "..."], "confidence": 0.88},
        {"member": "#3", "decision": "apply-selected", "rationale": ["...", "...", "..."], "confidence": 0.75},
        {"member": "#4", "decision": "dry-run-only", "rationale": ["...", "...", "..."], "confidence": 0.62},
        {"member": "#5", "decision": "apply-selected", "rationale": ["...", "...", "..."], "confidence": 0.81}
      ],
      "merged_decision": "apply-selected",
      "vote_outcome": "split",
      "confidence_spread": 0.28,
      "governing_confidence": 0.75,
      "merge_method": {"rule": "majority", "committee_size": 5},
      "applied_at": "2026-05-26T14:31:00Z"
    },
    {
      "gate_id": "route-proposal",
      "severity": "business-decision",
      "options": ["stay-and-orchestrate", "hand-off"],
      "committee_votes": [],
      "merged_decision": "stay-and-orchestrate",
      "merge_method": {"rule": "recommended-fastpath", "committee_size": 0, "marked_by": "kiwi-orchestrator §0.G1 route-proposal"},
      "applied_at": "2026-05-26T14:32:00Z"
    },
    {
      "gate_id": "frozen-note-skip",
      "severity": "clarification",
      "options": ["skip", "attach"],
      "committee_votes": [],
      "merged_decision": "skip",
      "merge_method": {"rule": "default-if-auto", "committee_size": 0, "marked_by": "kiwi-srs-sync §0.G4 default_if_auto"},
      "applied_at": "2026-05-26T14:33:00Z"
    }
  ],
  "critical_halts": [
    {"gate_id": "external-module-impact", "halted_at": "..."},
    {"gate_id": "plan-scope-choice", "halted_at": "...", "reason": "no majority (1-1-1)"}
  ]
}
```

## 11. 마이그레이션 정합 (기존 6개 보유 스킬)

본 SSOT 도입 시점에 이미 `--auto` 를 자체 정의한 스킬과의 호환 정책:

| 스킬 | 기존 시맨틱 | SSOT 도입 시 변환 |
|---|---|---|
| `kiwi-pm` | 3종 severity enum (clarification/business-decision/rollback-confirmation), business-decision = HALT | severity enum 유지, **business-decision = 서브에이전트 자동 결정** (사용자 사양에 따라 변경, **kiwi-pm §5.1 / §0.G7 / description / 관련 본문 6+ 위치 갱신 의무**), 기존 business-decision 중 비가역/외부영향 큰 항목은 `critical_gates[]` 로 인라인 |
| `kiwi-review-fix-loop` | keep/drop → 액션 매핑 (차단 kept → 자동 수정, 기록 kept → 선언된 한계로 자동 보고, dropped → 자동 보고, residual → 사용자 결정) | finding 분류용 매핑은 별개 정책으로 유지. `--auto` 게이트 결정만 SSOT 적용 |
| `kiwi-hot-fix` | `--auto` 는 사용자 게이트 자동 결정. sync 위임 시 `--auto` 만 전파하고 `--auto-apply` / `--yes-all` 는 사용자가 직접 지정한 경우에만 전파 | SSOT §7.1 전파 표에 명시. 본 스킬 게이트 결정은 SSOT |
| `kiwi-srs` | `--auto` = AskUserQuestion 발동 대신 **차단** | 차단 대상 게이트(외부 모듈/scope-boundary)를 `critical_gates[]` 로 인라인. 나머지는 SSOT |
| `kiwi-pipeline` | NEEDS_USER/FAILED/자기호출/다지선다 차단 | 4개 모두 `critical_gates[]` 인라인. `--auto --run` 단독 spawn 시맨틱은 유지 |
| `kiwi-coder` | `--auto` 자체 미정의, `--yes-all`/`--auto-integration`/`--auto-cost-warning` 3종 분리 | 3종 옵션 그대로 유지 (fine-grained 자유도 보존). 신설 `--auto` 는 **§8.4 후속 review-fix-loop 게이트 + 메인 게이트 결정** 에만 적용. `--auto` 활성이 3종 옵션을 자동 활성하지는 않음 (별도 의사) |

**kiwi-pm 마이그레이션 노트**: 기존 본문의 "business-decision = 강제 HALT" 표현은 SSOT 도입 시 **모두 갱신 의무**. line 3 (description), §0.G7, §5.1 severity 분기 표 본문, 자식 spawn 안내 등. critical_gates[] 표에 등록된 항목(`path-heuristic-business-decision`, `auto-skip-lifecycle-gate-combo` 등) 은 critical 로 유지 — business-decision 자동 결정 변경의 예외.

### 11.1 `--auto-apply` / `--yes-all` (kiwi-srs-sync) 와의 의미 분리

`kiwi-srs-sync` 는 기존 `--auto-apply` / `--yes-all` 보유. SSOT `--auto` 와 의미 분리:

| 옵션 | 의미 |
|---|---|
| `--auto-apply` / `--yes-all` | dry-run 단계 자체 skip (MCP mutation 즉시 적용) |
| `--auto` | 모든 사용자 게이트 자동 결정 (서브에이전트). dry-run 게이트도 자동 결정 → 결과적으로 `--auto-apply` 와 유사 효과 가능, 단 `--auto` 는 서브에이전트가 선택지 평가 후 결정 (apply-selected 도 가능) |

동시 명시 시 `--auto-apply` 가 우선 (dry-run 단계 skip → `--auto` 의 다른 게이트 결정은 그대로 적용).

부모 스킬의 `--auto` 전파는 이 두 플래그를 자동 생성하지 않는다 — `--auto-apply` / `--yes-all` 는 사용자가 직접 지정한 경우에만 자식에 전달된다 (§7.1). 따라서 `kiwi-srs-sync` 는 부모 `--auto` 단독으로는 dry-run 선행 + 사용자 승인 게이트를 유지한다.
