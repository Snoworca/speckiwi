# kiwi-orchestrator — 워크트리 절차 (§18)

SKILL.md 에서 옮긴 절을 문장 그대로 담는다. 언제 읽는지는 SKILL.md 의 가리킴 줄이 적는다.

<!-- block: 18 -->
## 18 워크트리 절차 — 만들고, 그 안에서 일하고, 되돌려준다

**적용 대상: 이 run 이 `~/.claude/skills/_shared/kiwi/parallel-waves.md` 아래 격리 워커에 dispatch 하는 각 wave.** `--serial` 이어도 같다 — 동시성만 1 이다.

사유와 경계와 해서는 안 되는 것은 `~/.claude/skills/_shared/kiwi/worktree-lane.md` 가 소유한다. 여기에 다시 적지 않는다. 수확과 재생 사이의 join · 판정 · 병합은 `parallel-waves.md` PW-7 ~ PW-9 가 소유한다. 아래는 순서뿐이다.

1. **만든다** — 레인 브랜치 준비는 `worktree-lane.md` §2 를 따른다. 그 절의 조상 판정이 붙일지 `<base_sha>` 에서 다시 만들지 정하고, 다시 만들 때는 base 를 같은 명령의 인자로 준다(호스트가 만들면 `git worktree add -B`, 런타임이 건넨 워크트리면 `switch -C` — 둘 다 `<base_sha>` 가 마지막 인자다). base 를 따로 체크아웃하지 않는다. `<base_sha>` 는 그 wave 의 dispatch base — 3.d 의 입력 커밋 sha 다.

2. **배치를 승인받는다** — 가정하지 않고 게이트에 묻는다.

   ```
   speckiwi orchestrate preflight --json --mcp-root <path> --git-root <path> --role <id> --lane-id <id> --lane-plan <path>
   ```

   `--mcp-root` 는 MCP `mcp_workspace_info` 의 `workspaceRoot`, `--git-root` 는 레인 워크트리, `--lane-id` 는 `lane-{waveId}`, `--lane-plan` 은 `docs/research/{work}/waves/stage-{s}/lanes.lock.json` 이다 — lock 은 dispatch base 뒤에 커밋되어 워크트리에 없으므로 호스트 run root 를 앞에 붙인 **전체 경로(absolute path)**로 준다. `--role` 은 `host` 또는 `lane` 이고, 레인 배치를 승인받을 때는 **`--role lane`** 이다. exit 0 이 아니면 그 배치에서 아무것도 하지 않는다 — 거부 사유가 무엇을 고쳐야 하는지 말한다.

   같은 판정을 MCP 에서도 받는다 — `orchestrate_preflight` 바인딩이 `role`·`laneId`·`lanePlan` 을 그대로 노출한다. 이 인자들이 없으면 MCP 호출은 언제나 기본 `role=host` 로 판정되고, 호스트 루트와 레인 루트가 다르면 등가 검사가 `roots-differ` 로 거부하므로 워크트리 세션이 실제로 쓰는 표면에서 게이트에 닿을 수 없다. `orchestrate_preflight` 는 `workspaceRoot` 를 받지 않는다 — 판정 대상인 두 root 를 이미 필수 인자로 받기 때문이다.

   그 밖의 `orchestrate_*` 도구와 `workflow_*` 계열 전부는 선택적 인자 `workspaceRoot` (absolute path) 를 받는다. 호스트에 고정된 MCP 서버로도 레인 워크트리의 세션 상태·파이프라인·워크로그를 그 root 기준으로 다룰 수 있다는 뜻이다. `orchestrate_replay_apply` 는 거부한다 — 유예된 SRS mutation 은 호스트 root 에서만 재생되며, 그것이 유예가 존재하는 이유다. 어느 체크아웃의 SRS 를 읽되 아무것도 쓰지 않는 조회 계열도 같은 인자를 받아 그 체크아웃의 SRS 로 답하므로, 레인의 요구 상태를 호스트 세션에서 그대로 물을 수 있다. 그 계열은 지명된 체크아웃에 `docs/spec/00.index.md` 가 없으면 거부하며, 거부는 수리 명령이 아니라 검사한 체크아웃을 이름으로 밝힌다. `docs/spec` 아래에 쓰거나 Requirement ID 를 발급하는 도구는 전부 거부하고, 자기가 어느 root 에 결속되었는지 답하는 도구도 거부한다 — 그 답을 인자로 받으면 P.1 대조의 두 변이 한 출처에서 나온다. 수용된 root 라도 `docs/spec` 아래로 떨어지는 경로 인자는 거부된다. 다만 호출자가 넘기는 경로 인자를 아예 받지 않는다고 선언한 도구는 예외이고, SRS 조회가 `docs/spec` 참조로 필터링할 수 있는 것이 그 선언 덕분이다. 계열마다 어느 도구가 인자를 받는지는 README 의 per-call `workspaceRoot` 표가 이름으로 싣는다. **`workspaceRoot` 를 빠뜨린 SRS 쓰기는 거부되지 않고 호스트 root 에 조용히 떨어진다** — 3.g 의 `worker-touched-srs` 비교가 그 경로를 잡는다.

   **target 범위의 조회·mutation 전에 응답의 `mcpWorkspace.workspaceRoot` 와 `mcpWorkspace.rootSource` 로 워크스페이스 정체를 확인한다** — `rootSource` 가 `per-call-workspace-root` 인 호출만 넘긴 root 에서 답한 것이고, `server-cwd-discovery` 면 기동 root 가 답한 것이다. 기동 때 `docs/spec/00.index.md` 를 찾지 못한 서버는 미결속 상태로 남아 모든 호출을 `MCP_WORKSPACE_UNBOUND`(SRS-E077) 로 거절하고 아무것도 쓰지 않는다.

   `MCP_WORKSPACE_UNBOUND` 을 받으면 멈추고, 사용자에게 프로젝트 안에서 세션을 다시 시작하라고 알린다 — 그 프로젝트에 SRS 가 없으면 먼저 그곳에서 `speckiwi init` 을 실행한 뒤 다시 시작한다. 다른 도구로 재시도하지 않는다.

3. **부트스트랩** — 레인에서 1회.

   ```
   npm ci --include=dev --ignore-scripts
   ```

4. **코드 작업** — 레인 안에서, 워커가 §10 의 실행자로. SRS mutation 은 `--defer-srs-mutation <queue>` 로 큐에만 적는다.

5. **수확(harvest)** — 큐와 매니페스트, 그리고 워크트리에만 있는 세션 worklog · `pm-state.json` · `docs/analysis/kiwi-pm-…` 번들 · 리뷰 분석 디렉터리를 호스트 run 디렉터리 `waves/stage-{s}/{laneId}/` 로 가져온다(`parallel-waves.md` PW-7). 그 뒤 join · 판정 · 병합은 `parallel-waves.md` PW-7 ~ PW-9 를 따른다.

6. **재생** — 호스트 root 에서.

   ```
   speckiwi orchestrate replay apply --json --plan <path> --applied <path> --frozen-target <id>
   ```

   `--applied` 는 `kiwi/orchestrator/{run_id}/replay-applied.jsonl`, `--frozen-target` 은 제품 target 이다.

7. **반납(release)** — **수확이 끝난 뒤에만.** 워크트리를 먼저 제거하면 그 안의 ignored 산출물이 함께 증발한다.
