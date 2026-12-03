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
node {baseDir}/scripts/novel-script.mjs seed outline.json --eps 1-3 --out script.json
```

이 명령은 새 작품의 뼈대를 만들 때 사용합니다. 기존 작품을 수정할 때는 저장된 대본을 엽니다. 목표 시간은 사용자가 지정한 경우에만 가져옵니다.

## 2. 씬과 비트 작성

[대본 생성 프롬프트](references/generation-prompt.md)를 적용해 `script.json`의 씬별 `flow`에 행동과 대사를 순서대로 저장합니다. 동작을 별도 비트로 나눌지 판단할 때는 [회차 작성 예시](references/script-pass.md)를 참고합니다.

확정 대본은 원문을 보존해 [기존 스키마](references/schema.md)의 비트에 대응시킵니다. 한 줄 수정 요청은 앞뒤 대사와 화자의 관계를 확인한 뒤 요청된 줄만 고칩니다. `hookBeat`는 도입이 실제로 드러나는 비트의 위치, `cliff`는 해당 회차를 닫는 말이나 행동의 의미를 가리킵니다.

## 3. 검증과 보고서

```bash
node {baseDir}/scripts/novel-script.mjs validate script.json --outline outline.json --art art.json
node {baseDir}/scripts/novel-script.mjs render script.json --md --outline outline.json --art art.json --out script.md
node {baseDir}/scripts/novel-script.mjs render script.json --html --outline outline.json --art art.json --cast cast.json --out script-report.html
```

검증은 목표가 있을 때의 러닝타임(기본 허용 오차 ±15%), 대사 길이와 화자, 도입과 결말, 행동 비트와 개요·미술 설정 참조를 확인합니다. 목표 시간이 없으면 추정 시간만 보고합니다. 확정 대본이 목표나 작성 기준과 충돌하면 원문을 보존하고 충돌한 지점을 알립니다.

보고서의 러닝타임과 씬 목록, 인물별 대사집을 검토합니다. `--cast`를 지정하면 인물별 음성 프롬프트를 볼 수 있습니다. 영어 보고서는 `--lang en`으로 선택합니다. 대본만 요청받았다면 검증된 대본과 회차별 추정 시간을 전달합니다. 저장소의 전체 제작 요청에서는 검증된 대본을 저장하고 상위 제작 명령으로 돌아가 씬 배치와 콘티를 이어서 작성합니다.

### 대본 전달 직후

초안과 수정본 모두 채팅에 **완료한 작업**과 **다음에 할 일**을 표시합니다. 대본을 채팅에 실을 때는 마지막 대사와 검증 메모 뒤에 다음 행동을 둡니다. 사용자가 본문만 출력하도록 지정한 경우에는 그 형식을 따릅니다.

- 전체 제작을 맡았고 경로가 정해졌다면 “다음은 각 장면에서 인물이 어디에 서고 어떻게 움직이는지 정하는 작업입니다.”라고 알리고 같은 요청에서 씬 배치와 콘티를 작성합니다.
- 제작 경로를 골라야 한다면 “**다음에 할 일** · Google Flow와 Higgsfield 중 어디에서 제작할까요?”라고 묻습니다. 이미 선택한 서비스는 다시 묻지 않습니다.
- 대본 작성이나 수정만 맡았다면 완성된 대본을 전달하고 이어서 쓸 문장 하나를 줍니다. 예를 들어 “**다음에 할 일** · 콘티로 넘어가려면 ‘이 대본으로 장면별 콘티를 만들어줘’라고 보내세요.”라고 적습니다.

예제는 `examples/나루터-script.json`입니다. 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
