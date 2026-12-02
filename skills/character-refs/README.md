# character-refs

[English](README.en.md)

캐릭터 설명을 바탕으로 영상 생성에 쓸 참조 이미지를 만듭니다. 정면 전신 기준 이미지(앵커)를 먼저 생성하고 얼굴, 측면, 후면과 세부 이미지를 같은 기준에 맞춥니다. 인물 원문이나 다른 스킬을 설치할 필요 없이 창작 캐릭터에도 사용할 수 있습니다.

| 단계 | 생성하는 이미지 |
| --- | --- |
| 1 | 정면 전신 기준 이미지 |
| 2 · 기본 | 정면 얼굴 클로즈업, 90° 측면, 후면 |
| 3 | 머리, 옷깃, 소맷부리, 신발이나 따로 지정한 세부 컷 |
| 4 | 45° 얼굴 클로즈업 |

## 실행

```bash
node scripts/character-refs.mjs config --model qwen --confirm-anchor yes --qwen-env-file ~/comfy.env
node scripts/character-refs.mjs intake-check examples/아린-intake.json
node scripts/character-refs.mjs new examples/아린-intake.json --out out
node scripts/character-refs.mjs gen out/아린/asset.json
node scripts/character-refs.mjs confirm out/아린/asset.json
node scripts/character-refs.mjs gen out/아린/asset.json
node scripts/character-refs.mjs check out/아린/asset.json
node scripts/character-refs.mjs render out/아린/asset.json --out out/character-refs.html
```

처음에는 한 단락으로 인물을 설명하면 됩니다. 에이전트가 입력을 얼굴, 머리, 체형, 옷과 세부 컷으로 나누고 부족한 정보는 확인표에서 확인합니다. 문서에 쓰는 설명과 이미지 모델에 보내는 영어 프롬프트를 함께 준비합니다.

첫 `gen`으로 만든 기준 이미지를 확인하고 `confirm`을 실행합니다. 같은 `gen` 명령을 한 번 더 실행하면 기본 2단계를 채웁니다. 더 많은 각도나 세부 컷은 `--tier`로 지정합니다. 한 장만 다시 만들 때는 뷰 이름을 추가합니다.

## 모델과 화풍

Qwen 이미지 모델을 연결한 ComfyUI, Codex 이미지 생성, OpenAI 이미지 API, 사용자 지정 명령을 사용할 수 있습니다. 기준 이미지와 파생 이미지에 서로 다른 모델을 지정하거나 특정 이미지만 `gen --model`로 다시 만들 수 있습니다. 설정은 [모델 연결](references/models.md)을 따릅니다.

기본 화풍은 애니메이션입니다. `new --look 실사`로 사진 프리셋을 선택합니다. 사용자 화풍은 `look-template anime`로 만들어 편집합니다. `restyle`로 기존 에셋의 화풍을 바꾸면 기준 이미지부터 다시 생성합니다.

## 검수와 보고서

`check`는 크기, 화면비와 흰 배경 기준을 검사하고 이전 참조로 생성한 이미지를 표시합니다. 실제 얼굴, 구도와 각도는 이미지를 직접 보고 결정합니다. 재생성할 때 이전 파일을 보존합니다. 보고서에서 만료된 이미지는 빨간 테두리로 표시합니다.

한국어, 영어, 일본어 화면을 지원합니다. 다른 언어는 번역한 화면 문구를 제공해야 합니다. 예제는 `examples/아린-설명.txt`와 `examples/아린-intake.json`입니다. 자체 테스트는 `node scripts/selftest.mjs`로 실행합니다.
