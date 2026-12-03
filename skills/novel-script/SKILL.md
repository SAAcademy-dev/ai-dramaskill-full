---
name: novel-script
version: 2.0.0
description: |
  각색 개요에서 회차별 대본을 만듭니다. 씬과 행동·대사 비트를 작성하고 목표 러닝타임, 훅과 대사 길이를 검증합니다.
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
triggers:
  - novel-script
  - 대본
  - 대본 쓰기
  - 대사
  - 씬 구성
  - 스크립트
  - screenplay
  - script
metadata:
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18, 표준 라이브러리만 사용, npm 의존성 없음
  runtimes:
    - claude-code
    - codex
---

# 숏드라마 대본

`{baseDir}`은 이 파일이 있는 폴더입니다. 대본은 회차, 씬, 행동과 대사 비트로 구성합니다. 컷 분할과 영상 프롬프트는 다음 단계인 콘티에서 결정합니다.

## 1. 회차 범위와 초안

각색 개요에서 목표 회차와 줄거리를 확인합니다. 장소와 소품은 `art.json`, 인물의 성격과 말투는 `cast.json`을 참고합니다. 기본적으로 한 배치에서 세 회차까지 작성합니다.

사용자와 대표님이 지정한 내용, 대사, 순서와 연출을 그대로 따릅니다. 검증 기준과 충돌하면 지정한 부분을 보존하고, 충돌하는 기준과 필요한 선택을 알려줍니다.

```bash
node {baseDir}/scripts/novel-script.mjs seed outline.json --eps 1-3 > script.json
```

초안에는 목표 시간, 훅과 클리프행어, 사이다 포인트와 후보 장소·인물이 들어 있습니다. `scenes`는 [회차 작성 기준](references/script-pass.md)과 [script.json 스키마](references/schema.md)에 따라 채웁니다.

## 2. 씬과 비트 작성

- 한 비트에는 행동 또는 대사 한 가지를 적습니다. 대사는 독립된 항목으로 두고, 화자의 ID와 필요한 연기 지시를 넣습니다.
- 훅을 보여 주는 위치를 `hookBeat`에 적습니다. 기본 검사 범위는 첫 세 비트입니다. 회차 마지막에는 다음 화로 이어지는 질문이나 사건을 남깁니다.
- 행동 비트는 화면에서 볼 수 있는 구체적인 동작으로 씁니다. 씬을 수정하면 앞뒤 비트를 함께 읽으며 인물의 위치와 소품 상태를 확인합니다.
- 대사와 행동, 연기 지시는 한국어로 작성합니다. 한국어 추정 기본값은 초당 7.15자(기준 속도의 1.1배), 행동 비트당 2.5초입니다. 대사 한 줄은 공백을 제외하고 50자 이내입니다.

## 3. 검증과 보고서

```bash
node {baseDir}/scripts/novel-script.mjs validate script.json --outline outline.json --art art.json
node {baseDir}/scripts/novel-script.mjs render script.json --md --outline outline.json --art art.json > script.md
node {baseDir}/scripts/novel-script.mjs render script.json --html --outline outline.json --art art.json --cast cast.json > script-report.html
```

검증은 회차별 러닝타임(기본 허용 오차 ±15%), 대사 길이와 화자, 훅과 클리프행어, 행동 비트, 사이다 포인트와 장소·인물·조명·소품 참조를 확인합니다. 위반을 고친 뒤 다시 검증합니다. 사용자가 목표 분량을 지정한 경우에만 길이를 조정합니다. 확정 대본과 목표가 충돌하면 확인합니다. 새로 작성하는 대본이 목표를 넘기면 중복 대사와 불필요한 행동을 줄이고, 부족하면 갈등이나 결정을 보여 주는 비트를 보강합니다.

보고서의 러닝타임과 씬 목록, 인물별 대사집을 검토합니다. `--cast`를 지정하면 인물별 음성 프롬프트를 볼 수 있습니다. 영어 보고서는 `--lang en`으로 선택합니다. 대본만 요청받았다면 검증된 대본과 회차별 추정 시간을 전달합니다. 저장소의 전체 제작 요청에서는 검증된 대본을 저장하고 상위 제작 명령으로 돌아가 씬 배치와 콘티를 이어서 작성합니다.

### 대본 전달 직후

초안과 수정본 모두 채팅에 **완료한 작업**과 **다음에 할 일**을 표시합니다. 대본을 채팅에 실을 때는 마지막 대사와 검증 메모 뒤에 다음 행동을 둡니다. 사용자가 본문만 출력하도록 지정한 경우에는 그 형식을 따릅니다.

- 전체 제작을 맡았고 경로가 정해졌다면 “다음은 각 장면에서 인물이 어디에 서고 어떻게 움직이는지 정하는 작업입니다.”라고 알리고 같은 요청에서 씬 배치와 콘티를 작성합니다.
- 제작 경로를 골라야 한다면 “**다음에 할 일** · Google Flow와 Higgsfield 중 어디에서 제작할까요?”라고 묻습니다. 이미 선택한 서비스는 다시 묻지 않습니다.
- 대본 작성이나 수정만 맡았다면 완성된 대본을 전달하고 이어서 쓸 문장 하나를 줍니다. 예를 들어 “**다음에 할 일** · 콘티로 넘어가려면 ‘이 대본으로 장면별 콘티를 만들어줘’라고 보내세요.”라고 적습니다.

예제는 `examples/나루터-script.json`입니다. 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
