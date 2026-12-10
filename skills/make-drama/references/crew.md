# 역할 분담과 하위 세션

제작 명령이 `crew.task`나 `crew.files`를 반환하거나, 기존 작품의 담당 재검토가 필요할 때 읽습니다. 핵심 규칙은 [제작 스킬](../SKILL.md)의 플러그인 최우선 규칙입니다.

## 호출 방법

확정 대본은 `mode: "확정 대본"`인 가벼운 역할 분담으로 작가(형식 정리) → 감독(장면·배역·장소·소품 요점) → 구현 담당(outline·cast·art와 장면 요약)을 한 번씩만 거칩니다. 경로는 `작가실/확정대본/`이고, 끝난 역할은 `담당 재검토`를 적지 않는 한 다시 나오지 않습니다. 작가 의견과 대사 차이는 `crew.warnings`로만 남습니다. `역할 분담: 사용 안 함`이면 `fastPath: "확정 대본"`으로 하위 세션 없이 진행합니다. 소재·소설·줄거리 원문이나 `역할 분담: 사용` 작품은 전체 역할 분담을 엽니다. 작가는 이야기를 먼저 세우고, 감독과 구현 담당은 그 이야기를 받아 씁니다.

`crew.task`가 나올 때마다 해당 역할을 독립 하위 세션으로 부르고, 결과를 받은 뒤 다음 역할을 시작합니다. 상위 세션이 세 역할을 대신 쓰지 않고, 하위 담당자는 지정된 파일만 처리하며 다시 위임하지 않습니다.

- **Claude Code** · Agent 도구의 `subagent_type`으로 `ai-drama-kit:drama-writer`, `drama-director`, `drama-builder`를 부르고 프롬프트에 `crew.task` 전체(JSON)와 플러그인 폴더를 넣습니다. 세 에이전트는 Opus로 실행됩니다. `followup_task`는 기존 담당에게 SendMessage로 이어 맡기고, 없으면 같은 역할을 새로 부릅니다.
- **Codex** · `spawn_agent`에 `crew.task`의 `model`, `reasoning_effort`, `fork_turns`를 그대로 넘기고 대화 상속을 끕니다(`fork_turns: "none"` 또는 `fork_context: false`). `task_name`에는 역할명을 씁니다.
- 호출 도구가 없거나 실패하면 역할과 원인을 알리고, 하위 에이전트를 쓸 수 있는 세션에서 재개하도록 안내합니다.

## `crew.task` 처리

**`crew.task`가 있으면 그 역할부터 끝냅니다.** 작품 절대 경로, `instructions`, `inputs`·`outputs`·`questions`, `reviewChecklist`를 담당자에게 전달합니다. `crew.warnings`는 되돌리지 않습니다. 완료를 기다려 결과 파일을 확인한 뒤 같은 제작 명령을 다시 실행합니다. `crew.files`가 나오면 그 자료로 콘티와 생성 입력을 준비합니다.

작가실 기획을 따로 요청받았으면 [작가실 스킬](../../korean-writers-room/SKILL.md)의 `--writers-room crew`를 씁니다.

## 재제작·부분 수정

기존 콘티로 다시 만들거나 특정 컷·대사를 바꿀 때는 [담당 재검토](../../../WORKFLOW.md#기존-작품의-담당-재검토)에 따라 달라지는 역할을 `제작요청.md`에 적고 제작 명령을 실행합니다. `crew.task.dispatch`가 `followup_task`이면 기존 담당자에게 맡기고, 그 세션을 쓸 수 없을 때만 새로 부릅니다. 상위 세션은 유료 제출을 맡습니다.
