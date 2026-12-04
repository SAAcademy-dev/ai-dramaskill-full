---
name: novel-storyboard
version: 2.0.0
description: |
  숏드라마 대본을 세그먼트와 컷으로 나누고 키프레임, 참조 이미지 목록과 H3·Seedance 영상 프롬프트를 준비합니다.
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
triggers:
  - novel-storyboard
  - 콘티
  - 스토리보드
  - 숏 리스트
  - 컷 나누기
  - 첫 프레임
  - 키프레임
  - storyboard
  - shot list
metadata:
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18, 표준 라이브러리만, npm 의존성 없음
  runtimes:
    - claude-code
    - codex
---

# 숏드라마 콘티

`{baseDir}`은 이 파일이 있는 폴더입니다. 대본에서 세그먼트와 컷을 나누고, 컷별 키프레임 프롬프트와 참조 목록, H3와 Seedance용 영상 프롬프트를 만듭니다.

Windows PowerShell 5.1에서 아래 출력 예시를 사용할 때는 먼저 같은 창에서 `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`를 실행해 한글을 보존하세요.

## 1. 입력과 작업 범위

`script.json`은 필수입니다. 각색 개요나 인물 설정집이 있으면 이름 검증에 쓰고, 미술 설정집은 장소와 소품 식별에 씁니다. 씬 배치 문장이 있으면 해당 씬의 첫 세그먼트에 그대로 옮깁니다.

사용자가 참조 영상의 얼굴만 교체해 달라고 하면, 제작 지시에 교체할 얼굴을 명시하고 몸동작, 표정과 입 모양, 대사와 소리, 구도와 카메라 움직임, 편집과 타이밍을 원본대로 유지하도록 적습니다. 이 스킬은 제작 지시를 준비합니다. 실제 얼굴 교체에는 참조 영상 편집을 지원하는 도구가 필요합니다.

```bash
node {baseDir}/scripts/novel-storyboard.mjs seed script.json --eps 1-3 --aspect 16:9 > storyboard.json
```

`seed`에서 회차별 씬과 비트, 예상 시간, 화자와 대사별 연기 지시를 확인합니다. 가로 화면은 `16:9`, 세로 화면은 `9:16`을 선택하며 모든 키프레임에 같은 비율을 사용합니다.

## 2. 세그먼트와 컷 작성

[편집 문법 인수인계](references/editing-grammar.md)를 먼저 읽습니다. 40초나 특정 배율을 새 작품에 강제하지 않고 정보·감정의 전달, 여백, 말끝과 반응으로 컷을 정합니다. 합본까지 맡으면 문서의 전체 프레임 및 음성 검수를 수행합니다.

[콘티 생성 프롬프트](references/generation-prompt.md)를 읽고 대본에서 각 컷의 시작과 끝을 정합니다. 이어서 [컷 분할](references/storyboard-pass.md)에 따라 생성할 구간을 묶습니다.

- 컷에는 한국어 콘티 이미지 프롬프트 `frame`, 숏 본문 `shot`, 렌즈·카메라 위치·구도·시선·초점·안정성을 적습니다. 녹화·생성 단계에 이미지를 전달할 때 [키프레임 지침](references/frame.md)을 따릅니다.
- 세그먼트에는 시작 배치, 환경음, 필요한 경우 음악을 씁니다. 첫 컷의 이미지 `f1.png`를 0.00초에, 이후 이미지를 해당 컷 시점에 맞춥니다.
- Flow로 넘기면 회차별 컷·화자·행동과 사진을 검증하고 카드에 표시합니다. 모델·입력 모드별 생성 길이, 기준 사진, 한 컷 입력과 MP4 반납은 [서비스 넘김 자료](references/handoff.md)를 따릅니다. Flow 전용 콘티 검증은 `validate … --protocol flow`입니다.
- 영상 생성의 기본 해상도는 720p입니다. 사용자가 지정한 해상도는 `export … --resolution 1080p`처럼 넘깁니다.
- Higgsfield는 `validate … --protocol higgsfield --episode 2`처럼 맡긴 회차를 검증하고 같은 옵션으로 내보냅니다. 작품 안내에 연결된 TXT를 첨부합니다. 새 회차는 Episodes에서 컷별 계획과 비용을 확인하고 Generate all로 생성합니다. 이어 만들 때는 같은 프로젝트의 이력과 작업 ID를 대조해 미접수 컷만 생성합니다. 받은 영상은 회차의 컷별 확인표와 대조합니다.
- H3를 사용할 때는 [H3 작성법](references/h3-prompt.md)에 따라 정렬 문장과 숏마다 한 줄의 `h3Prompt`를 작성합니다. 본문은 기본 영어이며, 한국어 대사는 `<d>[Korean] …</d>`에 그대로 인용합니다. 한국어 프롬프트는 `promptLang: 'ko'`를 지정합니다.
- 한국어 대사의 기본 연기 속도는 평소 말속도의 1.1배입니다. Flow 영상 카드, Higgsfield 업로드 대본, Seedance 및 H3 영상 프롬프트를 내보낼 때 반영됩니다. 회차에 반전이나 의도적인 침묵이 있으면 대사별 연기 지시에 호흡과 말끝을 적습니다. 작품에서 지정한 속도와 연기가 우선합니다.
- [Seedance 작성법](references/seedance-prompt.md)에 따라 `shot`에 보이는 동작을 씁니다. 참조 이미지 번호와 구도, 대사, 효과음, 음악과 제약은 스크립트가 조합합니다.
- 영상 프롬프트는 인물의 이름 대신 보이는 특징을 씁니다. 콘티 이미지에서는 이름으로 인물 설정화를 가리킬 수 있습니다.

초안용 `seedScenes`는 컷 작성이 끝나면 제거합니다. 필드 형식은 [스토리보드 스키마](references/schema.md)에 있습니다.

## 3. 검증

```bash
node {baseDir}/scripts/novel-storyboard.mjs validate storyboard.json --script script.json --outline outline.json --cast cast.json
node {baseDir}/scripts/novel-storyboard.mjs checkup storyboard.json --script script.json
```

검증은 비트 할당, 길이, 대사, 세그먼트 ID, 숏 사이즈, 카메라 무빙, 이미지 정렬, 프롬프트 언어와 이름, 구도, Seedance 본문, 참조 정보를 확인합니다. 실패한 항목을 수정하고 다시 검사합니다. 숏 레시피를 쓸 때는 `--shots <카드 폴더>`를 지정합니다. 같은 레시피가 여러 컷에 걸치면 같은 ID를 연속된 컷에 씁니다.

검증 결과는 기본적으로 `.gates.jsonl`에 기록합니다. `stats`에서 반복된 실패를 확인할 수 있고 `--no-log`로 이번 기록을 생략할 수 있습니다.

## 4. 보고서와 제작 패키지

```bash
node {baseDir}/scripts/novel-storyboard.mjs render storyboard.json --html --script script.json --outline outline.json --art art.json > storyboard-report.html
node {baseDir}/scripts/novel-storyboard.mjs render storyboard.json --md --script script.json > storyboard.md
node {baseDir}/scripts/novel-storyboard.mjs export storyboard.json --script script.json --out h3
node {baseDir}/scripts/novel-storyboard.mjs export storyboard.json --script script.json --protocol seedance --out seedance
```

생성한 키프레임은 `--frames <폴더>`로 지정합니다. 폴더 안의 `<세그먼트 ID>/f<컷 순번>.png`를 찾아 보고서와 제작 패키지에 사용합니다. 장소·소품 설정화는 `--images`로 위치를 지정할 수 있습니다. 보고서에는 컷 리듬, 프롬프트, 생성 배치와 더빙 정렬을 표시합니다. 최종 전달에는 파일 경로, 회차와 컷 수, 예상 길이, 생성 배치 수를 포함합니다.

예제는 `examples/나루터-storyboard.json`입니다. 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
