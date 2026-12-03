---
name: novel-staging
version: 1.0.1
description: |
  숏드라마의 씬이 시작되는 순간 각 인물이 어디에 있고, 어떤 자세로 어느 곳을 향하는지 정합니다.
  대본의 출연 정보를 장소 설정화에 대조해 배치하고, 편집 가능한 HTML 평면도와 콘티에 옮길 블로킹 문장을 만듭니다.
  씬 배치, 자리 배치, 오프닝 위치, 블로킹을 요청할 때 사용합니다.
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
triggers:
  - novel-staging
  - 배치
  - 오프닝 배치
  - 자리 배치
  - 동선
  - 블로킹
  - 포지션
  - 오프닝 위치
  - 움직임
  - blocking
  - staging
metadata:
  license: Apache-2.0
  requires:
    bins:
      - node
  runtimes:
    - claude-code
    - codex
---

# 씬 시작 배치

씬을 여러 세그먼트로 나눠 생성할 때도 인물의 첫 위치와 방향이 일관되도록 배치를 먼저 정합니다. `{baseDir}`은 이 파일이 있는 스킬 폴더입니다.

Windows PowerShell 5.1에서 아래 출력 예시를 사용할 때는 먼저 같은 창에서 `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`를 실행해 한글을 보존하세요.

## 1. 입력과 초안

`script.json`에서 회차, 씬, 장소 ID, 조명, 출연 인물을 읽습니다. `art.json`과 `outline.json`은 각각 장소 이름과 인물 이름을 보완합니다. 장소 설정화는 기본적으로 `images/<장소 slug>-sheet.png`에 둡니다.

```bash
node {baseDir}/scripts/novel-staging.mjs seed script.json --art art.json --outline outline.json > staging.json
```

일부 회차만 작업하려면 `--eps 1-3`을 붙입니다. 초안의 회차·씬 번호, 장소, 출연 인물은 대본과 일치해야 합니다.

## 2. 장소 판독과 배치

1. [장소 판독](references/read-pass.md)에 따라 한 장소에서 기준물 4–20개를 고릅니다. 설정화에서 보이는 물건만 적고, 그림의 원근을 평면 좌표로 환산합니다.
2. 설정화가 아직 없으면 미술 설정으로 임시 배치를 잡습니다. `readFrom: prompt`로 표시하고, 이미지가 생기면 다시 확인합니다.
3. [씬 배치](references/staging-pass.md)에 따라 씬마다 인물의 등장 여부, 기준물, 방향, 위치, 자세와 시선을 적습니다. 늦게 등장하는 인물은 `present: false`로 표시합니다. 대본에 명시된 보조 출연자는 수와 위치를 적습니다.
4. 같은 장소에서 이어지는 씬은 앞 씬의 배치를 확인하며 작성합니다. 구조와 좌표는 [staging.json 스키마](references/schema.md)를 따릅니다.

## 3. 검증과 보고서

```bash
node {baseDir}/scripts/novel-staging.mjs validate staging.json --script script.json --art art.json
node {baseDir}/scripts/novel-staging.mjs render staging.json > staging-report.html
```

검증기는 기준물 4–20개, 기준물 이름과 그림 좌표, 씬의 장소와 출연 인물, 오프닝 등장 여부, 자세와 방향, 인물 간 겹침, 보조 출연자 정보를 검사합니다. 실패한 항목을 수정한 뒤 검증을 다시 실행합니다.

기본 산출물은 편집 가능한 HTML 보고서입니다. 인물을 평면도로 끌어 놓으면 가장 가까운 기준물과 변에 붙습니다. 대기 영역으로 옮기면 오프닝에 등장하지 않는 상태가 됩니다. 보고서에서 자세와 시선도 바꿀 수 있습니다. 브라우저에 저장한 편집을 파일로 반영하려면 **JSON 내보내기**로 내려받아 다시 검증합니다.

이미지 폴더는 `--images`, 영어 화면은 `--lang en`으로 지정합니다. 텍스트 보고서는 요청받았을 때 `--md`로 생성합니다. 사용자에게 HTML 경로와 작업 파일을 전달하고, 장소·씬 수와 임시 판독이 남아 있는지 알려 줍니다.

## 4. 콘티에 인계

```bash
node {baseDir}/scripts/novel-staging.mjs blocking staging.json
```

각 씬의 출력 문장을 해당 씬 첫 세그먼트의 `blocking`에 옮깁니다. 콘티는 이후 세그먼트에서 앞 세그먼트의 마지막 배치부터 이어 갑니다. 장소의 동서남북을 기준으로 설명하면 카메라 방향이 바뀌어도 위치를 해석할 수 있습니다.

## 예제와 자체 테스트

`examples/나루터-staging.json`에는 세 장소와 아홉 씬이 들어 있으며 장소 배치는 프롬프트에서 추정했습니다. 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
