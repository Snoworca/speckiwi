# kiwi-orchestrator — `--sds` wave SDS (§9)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 9 -->
## 9. Phase 3.c — `--sds` 면 wave 마다 SDS 하나

노드의 요구 집합은 그래프 `acs` 에서 계산된다(`wave-decomposition.md §3`) — 손으로 채우는 목록이 없다. `--sds` 가 없으면 3.c 는 없다.

`--sds` 면 wave 마다 `/kiwi-sds` 가 `docs/sds/{run_id}-wave-{n}.sds.md` 하나를 lite 프로필로 저작한다(§4.5.3 의 호출). sds-id 는 `{run_id}-wave-{n}` 이고, `--req-filter` 는 그 노드의 요구 집합이다. SDS 는 에이전트용이다 — `speckiwi sds check` 를 통과하면 `kiwi-sds` 가 스스로 `agreed` 로 올리고, 사용자 승인 게이트는 없다. 사용자 판단이 필요한 설계 문제는 SDS 검토가 아니라 질문(또는 `--auto` 의 결정 위원회)으로 올라온다.

**3.c′ readiness 와 승급**: 준비된 노드의 `draft` 요구를 `parallel-waves.md` PW-4 대로 올린 뒤 readiness 를 파생한다(§V.derive-readiness). `--sds` 면 wave 의 SDS 파일마다(조각으로 나뉘었으면 조각 전부) `speckiwi sds check <path> --json` 요약의 요구 ID 를 모은 합집합이 그 노드의 요구 집합과 같아야 한다 — 밖의 요구가 있거나 노드의 요구가 빠졌으면(`kiwi-sds` 가 `draft` 등으로 범위에서 뺀 요구) `child-pipeline-needs-user-or-failed` 다(`parallel-waves.md` PW-2).

선언 파일(`--sds` 면 SDS 도)은 3.d 의 wave 입력 커밋에 함께 실린다 — 워커의 dispatch base 에 있어야 워커가 그것을 읽는다. **워커는 선언도 SDS 도 고치지 않는다.** 구현이 설계 항목을 반증하면 워커는 매니페스트로 보고하고 멈춘다(§13.4).

`--sds` 면 SDS 는 일회성이다. 3.n 의 close-out 이 해석 결정을 SRS 로 옮기고 승급 뒤 파일을 지운다(§14). 닫혔거나 지워진 SDS 를 현재 설계로 읽지 않는다 — 현재 설계는 코드다.

---
