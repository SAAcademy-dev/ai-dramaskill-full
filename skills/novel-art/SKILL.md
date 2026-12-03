---
name: novel-art
version: 2.0.0
description: |
  AI 숏드라마의 장소와 서사 소품을 위한 미술 설정집을 만듭니다.
  설계 의도, 일관성 앵커, 조명과 상태 변형, 크기 기준, 영어 설정화 프롬프트를 정리합니다.
  장면·환경·소품 설정이나 생성 이미지의 일관성 관리를 요청할 때 사용합니다.
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
triggers:
  - novel-art
  - 미술 설정
  - 장면 설정
  - 환경 설정
  - 소품 설정
  - 아트 설정
  - scene bible
  - prop sheet
metadata:
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18, 표준 라이브러리만 사용, npm 의존성 없음
  runtimes:
    - claude-code
    - codex
---

# 숏드라마 미술 설정집

`{baseDir}`은 이 파일이 있는 폴더입니다. 여러 컷에서 같은 장소와 소품을 일관되게 생성할 수 있도록 설계 의도, 일관성 앵커, 상태와 영어 프롬프트를 작성합니다.

Windows PowerShell 5.1에서 아래 출력 예시를 사용할 때는 먼저 같은 창에서 `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`를 실행해 한글을 보존하세요.

## 1. 입력과 초안

원문 또는 각색 개요를 읽고 작품의 시대를 정합니다. 개요가 있다면 `seed`로 장소, 등장 회차, 사이다 포인트와 서사 소품을 가져옵니다. 개요가 없으면 원문을 바탕으로 목록을 만듭니다.

```bash
node {baseDir}/scripts/novel-art.mjs seed outline.json > art.json
```

인물 목록이 있으면 검증할 때 `--cast`로 지정합니다. 제작에 필요한 장소와 소품을 [art.json 스키마](references/schema.md)에 맞춰 정리합니다.

## 2. 장면과 소품 설정

- [장면 설정](references/scene-pass.md)에 따라 장소마다 설계 의도와 일관성 앵커 3–5개, 실제로 쓰는 조명 상태, 빈 공간의 영어 프롬프트를 만듭니다.
- 기존 장소의 시간대나 조건만 달라진다면 `variantOf`와 `changes`를 사용합니다. 변형 이미지를 생성할 때 원본 설정화를 참조하도록 명시합니다.
- 반복해서 클로즈업하고 이야기에 영향을 주는 물건은 [서사 소품](references/prop-pass.md)으로 정리합니다. 크기, 상태 변형과 확인할 특징을 적고, 순백 배경에 사람과 손이 없는 이미지를 지시합니다.
- 장면과 소품의 `image.sheet`는 [설정화 규격](references/sheet.md)에 맞춥니다. 작품 공통 화풍은 이미지를 생성하는 단계에서 적용합니다.

## 3. 검증과 출력

```bash
node {baseDir}/scripts/novel-art.mjs validate art.json --cast cast.json
node {baseDir}/scripts/novel-art.mjs render art.json --md > art.md
node {baseDir}/scripts/novel-art.mjs render art.json --html > art-report.html
```

위반이 있으면 해당 장면이나 소품을 고친 뒤 검증을 다시 실행합니다. 인물 목록을 주면 프롬프트의 인물 이름도 검사합니다. 보고서는 기본 한국어이며 `--lang en`으로 영어 화면을 선택합니다.

생성한 설정화를 `images/<slug>-sheet.png`에 두면 보고서에 표시됩니다. 파일 이름은 `slug` 명령으로 확인할 수 있습니다. 다른 폴더는 `--images`로 지정합니다. 완료 후 작업 파일과 HTML 경로, 장면·변형·소품 수, 남은 검증 항목을 알립니다.

예제 `examples/나루터-art.json`에는 장소 세 곳과 소품 두 개가 들어 있습니다. 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
