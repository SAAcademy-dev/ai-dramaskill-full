---
name: character-refs
description: |
  인물 설명으로 정면 전신 기준 이미지와 얼굴, 측면, 후면, 세부 참조 이미지를 생성합니다.
  캐릭터 참조 이미지, 인물 설정화용 이미지, 특정 각도의 재생성을 요청할 때 사용합니다.
allowed-tools:
  - Read
  - Write
  - Bash
metadata:
  version: 2.1.0
  triggers:
    - character-refs
    - 캐릭터 레퍼런스
    - 캐릭터 이미지
    - 캐릭터 시트
    - 삼면도
    - 캐릭터 참고 사진
    - 캐릭터 그림 만들기
    - character reference images
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18, 표준 라이브러리만 사용, npm 의존성 없음
  runtimes:
    - claude-code
    - codex
---

# 캐릭터 참조 이미지

`{baseDir}`은 이 파일이 있는 스킬 폴더입니다. 인물 설명을 받아 정면 전신 기준 이미지(앵커)와 다른 각도, 세부 컷을 생성합니다. 각 파생 이미지는 같은 앵커를 참조합니다. 머리와 옷깃처럼 얼굴 근처의 세부 컷은 사용할 수 있는 정면 얼굴 이미지도 참조합니다.

## 1. 모델과 입력

현재 설정은 `config --show`로 확인합니다. 모델이 정해져 있지 않다면 [모델 연결](references/models.md)에 따라 Qwen, Codex 이미지 생성, OpenAI 이미지 API, 사용자 지정 명령 중 사용할 모델을 정합니다. 기준 이미지와 파생 이미지에 서로 다른 모델을 지정할 수 있습니다.

```bash
node {baseDir}/scripts/character-refs.mjs config --model qwen --confirm-anchor yes --qwen-env-file ~/comfy.env
node {baseDir}/scripts/character-refs.mjs intake-template
node {baseDir}/scripts/character-refs.mjs intake-check intake.json
```

사용자가 설명한 인물을 [입력 작성법](references/intake.md)에 따라 항목별로 정리합니다. 사용자가 준 정보, 추론한 정보와 기본값을 구분합니다. 나이, 성별, 시대를 추론하기 어렵다면 함께 확인합니다. 입력 검사에서 만든 확인표를 검토한 뒤 에셋을 생성합니다.

## 2. 기준 이미지와 파생 이미지

```bash
node {baseDir}/scripts/character-refs.mjs new intake.json --out out
node {baseDir}/scripts/character-refs.mjs gen out/아린/asset.json
node {baseDir}/scripts/character-refs.mjs confirm out/아린/asset.json
node {baseDir}/scripts/character-refs.mjs gen out/아린/asset.json
```

기본 화풍은 애니메이션입니다. `new --look 실사`로 다른 프리셋을 고르거나 `look-template`으로 만든 화풍 파일을 지정할 수 있습니다. 기준 이미지 확인을 켠 경우 첫 `gen`은 앵커를 만든 뒤 멈춥니다. 얼굴과 의상이 맞는지 검토하고 `confirm`을 실행한 다음 같은 `gen` 명령으로 이어서 생성합니다.

| 단계 | 내용 |
| --- | --- |
| 1 | 정면 전신 기준 이미지 |
| 2 · 기본 | 정면 얼굴 클로즈업, 오른쪽을 향한 90° 측면, 후면 |
| 3 | 머리, 옷깃, 소맷부리, 신발과 사용자가 지정한 세부 컷 |
| 4 | 왼쪽을 향한 45° 얼굴 클로즈업 |

`--tier 1`은 기준 이미지만 생성합니다. 3단계 이상이 필요하면 `--tier`와 `--reason`을 지정합니다. 이미지 한 장을 다시 만들 때는 뷰 이름을 지정하며 `--model`로 해당 요청의 모델만 바꿀 수 있습니다.

## 3. 검수, 재생성과 보고서

```bash
node {baseDir}/scripts/character-refs.mjs check out/아린/asset.json
node {baseDir}/scripts/character-refs.mjs gen out/아린/asset.json detail-neck --model codex
node {baseDir}/scripts/character-refs.mjs render out/아린/asset.json --out out/character-refs.html
```

이미지 크기, 화면비, 배경과 만료 여부는 `check`로 확인합니다. 얼굴, 구도, 각도, 일관성은 직접 검토합니다. 재생성은 새 버전을 추가합니다. 기준 이미지, 의존하는 얼굴 이미지, 설명 또는 화풍이 바뀌면 관련 이미지가 만료됩니다. `restyle`로 화풍을 바꾼 경우 앵커부터 다시 만듭니다.

보고서는 여러 에셋을 한 파일에 함께 넣을 수 있습니다. 화면은 한국어, 영어, 일본어를 지원합니다. 다른 언어는 `ui-template`으로 준비한 번역을 에셋에 넣거나 `render --ui <파일>`로 지정합니다. 완료 후 결과 경로와 이미지 수, 실패 또는 만료된 이미지를 알립니다.

에셋과 버전 정보는 [asset.json 스키마](references/schema.md)를 따릅니다. 예제는 `examples/아린-intake.json`입니다. 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
