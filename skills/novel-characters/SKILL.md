---
name: novel-characters
description: |
  소설 원문과 각색 개요에서 등장인물을 찾아 인물 설정집을 만듭니다. 원문 인용, 외형과 음성 프롬프트, 관계도와 검토 보고서를 제공합니다.
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
metadata:
  version: 2.0.0
  triggers:
    - novel-characters
    - 등장인물 분석
    - 소설 인물
    - 인물 정리
    - 캐릭터 카드
    - 캐릭터 시트
    - 삼면도
    - 인물 프로필
    - character sheet from novel
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18, 표준 라이브러리만 사용, npm 의존성 없음
  runtimes:
    - claude-code
    - codex
---

# 소설 인물 설정집

`{baseDir}`은 이 파일이 있는 폴더입니다. 원문에서 등장인물을 조사하고 별칭을 병합한 뒤, 프로필과 원문 근거, 이미지·음성 프롬프트를 작성합니다.

Windows PowerShell 5.1에서 아래 출력 예시를 사용할 때는 먼저 같은 창에서 `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`를 실행해 한글을 보존하세요.

## 1. 입력과 화면 언어

원문 파일을 사용합니다. 본문을 붙여 넣었다면 인용을 검증할 수 있도록 텍스트 파일에 저장합니다. `ko`가 기본이며 `en`, `ja` 화면을 지원합니다. 다른 언어는 `ui-template <lang>`으로 만든 화면 문구를 번역해 `ui.json`으로 준비합니다.

각색 개요가 있으면 아래 명령으로 인물 목록을 가져옵니다. 선택된 인물과 비중은 개요를 따르고 세부 관찰은 원문에서 모읍니다. 개요가 없다면 원문에서 목록을 작성합니다.

```bash
node {baseDir}/scripts/novel-characters.mjs seed outline.json > seed.json
node {baseDir}/scripts/novel-characters.mjs chunk book.txt work
```

## 2. 인물 조사와 병합

[인물 조사 기준](references/roster-pass.md)에 따라 각 `chunk-NN.txt`의 인명, 별칭, 관찰과 원문 인용을 `work/roster-NN.json`에 기록합니다. 한 구간뿐이면 직접 작성합니다. 여러 구간은 환경과 작업 지시에 따라 독립 처리할 수 있습니다. 원문의 일부가 잘렸다면 최종 보고에서 알립니다.

```bash
node {baseDir}/scripts/novel-characters.mjs merge work > work/merged.json
node {baseDir}/scripts/novel-characters.mjs merge work --apply merges.json > work/merged.json
```

`mergeCandidates`는 자동 병합 결과가 아닙니다. 별칭과 각 인물의 역할을 대조해 실제로 같은 인물인지 확인한 뒤 필요한 병합만 적용합니다. 인물 카드는 기본 30명까지 만들며 사용자가 지정한 수를 우선합니다.

## 3. 카드와 줄거리 요약

[프로필 작성 기준](references/profile-pass.md)에 따라 인물별 `card-*.json`을 작성합니다. 다른 인물과 외형 및 음색이 구분되게 하며 인물의 직업, 나이, 차림과 관계를 원문에 근거해 정리합니다.

줄거리 요약은 배경, 핵심 상황, 주요 인물이 만나는 계기를 3–5문장으로 씁니다. `work/summary.txt`에 저장합니다. 추가 언어용 문구를 만들었다면 `assemble`에 `--ui work/ui.json`도 지정합니다.

```bash
node {baseDir}/scripts/novel-characters.mjs assemble work --source "작품명" --lang ko --summary work/summary.txt --out cast.json
node {baseDir}/scripts/novel-characters.mjs validate cast.json book.txt
```

조립은 `merged.json`의 인물 순서를 참고합니다. 다른 순서 파일은 `--order`로 지정합니다. 위반한 카드만 수정한 뒤 다시 조립하고 검증합니다. 인용, 이미지·TTS 프롬프트의 언어, 인물 이름과 프롬프트 중복도를 확인합니다.

## 4. 출력

```bash
node {baseDir}/scripts/novel-characters.mjs render cast.json --md > cast.md
node {baseDir}/scripts/novel-characters.mjs render cast.json --html > report.html
```

생성한 설정화는 `images/<slug>-sheet.png`에 두거나 `--images`로 폴더를 지정합니다. 보고서에서 인물 검색과 관계도, 프롬프트와 데이터 내보내기를 확인합니다. 출력 경로, 작성한 인물 수와 예외를 알려 줍니다.

예제는 `examples/나루터.txt`와 `examples/나루터-cast.json`입니다. 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
