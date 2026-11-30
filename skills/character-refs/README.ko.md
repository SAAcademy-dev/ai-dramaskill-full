[![한국어](https://img.shields.io/badge/%ED%95%9C%EA%B5%AD%EC%96%B4-8b1a1a?style=for-the-badge)](README.ko.md)
[![中文](https://img.shields.io/badge/%E4%B8%AD%E6%96%87-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.md)
[![English](https://img.shields.io/badge/English-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.en.md)

# character-refs

어떤 이야기의 캐릭터든 레퍼런스 이미지를 **실제로 뽑아 줍니다.** 소설 각색, 직접 만든 이야기, 캐릭터 하나만 따로 디자인하는 경우 모두 되고, 소설 원문은 필요 없습니다. 캐릭터를 한 단락으로 설명하면 영상 모델(H3 / Wan / Seedance)에 바로 붙일 수 있는 레퍼런스 이미지 한 세트가 나옵니다.

![캐릭터 레퍼런스 리포트](assets/report.webp)

**세트마다 뿌리는 하나**: 정면 전신 앵커입니다. 텍스트로만 생성하는 이미지는 이것뿐이고, 얼굴 클로즈업·측면·뒷모습·세부 컷은 모두 이 앵커만 참고하며 서로는 참고하지 않습니다. 그래서 한 장이 잘못 나와도 그 한 장만 다시 뽑으면 되고 다른 이미지는 건드리지 않습니다.

## 단계: 기본은 2단계까지

| 단계 | 내용 | 언제 |
| --- | --- | --- |
| 1 | 정면 전신(앵커) | 항상, 첫 장 |
| 2(기본) | 정면 얼굴 클로즈업, 90° 측면, 뒷모습 | 기본으로 뽑음 |
| 3 | 세부 컷: 사용자가 지목한 곳, 또는 캐릭터를 가장 잘 알아볼 수 있는 곳. 없으면 머리 / 머리 장식, 옷깃, 소맷부리, 신발 | 액세서리나 의상 일부의 클로즈업 |
| 4(기본은 안 뽑음) | 45° 얼굴 클로즈업 | 요청할 때만 |

H3 실측 기준: 전신 앵커만 붙이면 의상과 뒷모습은 맞지만 얼굴이 흐트러지고, 얼굴 클로즈업을 더하면 얼굴이 가장 비슷해집니다. 그래서 2단계를 기본으로 뽑고 세부 컷과 45° 얼굴 클로즈업은 필요할 때 더합니다.

## 한 번에 받는 입력

채울 양식이 없습니다. 한 단락이면 충분합니다. agent가 신원, 얼굴, 머리, 체형, 피부, 상의, 하의, 세부 필드로 나누고, 빈 곳을 채우고, 필드마다 출처(원문 / 추론 / 기본값)를 표시한 뒤 확인표를 출력합니다. 나이, 성별, 시대를 추론할 수 없을 때만 묻습니다.

## 모델

네 가지 중 처음 쓸 때 고르고 그 뒤로 계속 씁니다.

| | 설명 |
| --- | --- |
| `qwen` | 자체 ComfyUI의 Qwen Image 2.1. 장당 25–50초, 크기 정확, 구독 한도 안 씀 |
| `codex` | 로컬 codex 내장 이미지 생성(GPT). API key는 필요 없지만 ChatGPT 구독 한도를 씀(Plus는 약 25장에서 한도) |
| `openai` | OpenAI Images API, 기본 gpt-image-2, 사용량 과금 |
| `custom:<이름>` | 내 명령, `{prompt_file}` `{refs}` `{out}` `{width}` `{height}` 템플릿 |

**앵커와 파생 이미지에 다른 모델을 쓸 수 있고, 어느 한 장이든 다른 모델로 다시 뽑을 수 있습니다.** 일관성은 같은 앵커에서 나오지 같은 모델에서 나오지 않습니다. Qwen 앵커 + GPT 파생, GPT 앵커 + Qwen 파생, 한 세트 안에서 섞어 쓰기 모두 실측에서 자연스럽게 이어졌습니다. 이미지마다 모델을 기록하고, 섞어 쓰면 알려 주기만 합니다.

## 화풍

내장 프리셋 두 가지, 한국어·중국어·영어 이름을 모두 알아듣습니다.

```bash
node scripts/character-refs.mjs new examples/아린-intake.json --out out/        # 기본은 애니메이션. 사진은 --look 실사
node scripts/character-refs.mjs looks                                         # 전체 프리셋 목록
```

| 프리셋 | 이름 | 실측 |
| --- | --- | --- |
| 애니메이션(기본) | `애니메이션` / `애니` / `anime` / `动漫` | Qwen, 4단계 모두 통과 |
| 실사 사진 | `실사` / `realistic` / `写实` | Qwen과 GPT, 여러 캐릭터 |

내 화풍을 쓰려면 `look-template anime > my-look.json`으로 뽑아 고친 뒤 `--look my-look.json`. 기존 캐릭터의 화풍을 바꾸려면 `restyle`을 쓰며, 모든 이미지가 만료되므로 앵커부터 다시 뽑습니다. 화풍과 캐릭터는 다른 레이어이고 캐릭터 설명에 화풍 단어를 쓰면 막힙니다. 같은 캐릭터를 다른 프리셋으로 돌리면 그냥 다른 방식으로 그려질 뿐입니다.

## 식별자와 재생성

이미지마다 `캐릭터/의상/뷰/버전` 식별자(예: `아린/default/face-front/v2`)가 파일 이름, `asset.json`, PNG 메타데이터(UTF-8 iTXt라 한글도 그대로)에 들어갑니다.

```bash
node scripts/character-refs.mjs gen out/아린/asset.json detail-neck --model codex   # 한 장만 새 버전으로 다시 뽑기
```

옛 버전은 절대 덮어쓰지 않습니다. 고정되는 것은 앵커 파일, 화풍 스냅숏, 텍스트 설명 세 가지뿐입니다. 하나가 바뀌면 그것에 기대는 이미지가 만료로 표시됩니다. 새 앵커 → 나머지 전부 만료, 새 얼굴 클로즈업 → 머리 / 옷깃 세부 만료, 설명 수정 → 전부 만료. 만료된 이미지는 표시만 하고 지우지 않습니다.

## 품질 게이트

코드로 검사하며 실패하면 `check`가 exit 1: 한 변 300–5760px, 가로세로비 0.4–2.5, 뷰의 목표 비율(2:3 / 4:5 / 1:1), ≤ 20MB(H3 / Wan / Seedance 참고 이미지 조건의 교집합), 흰 배경(전신은 네 가장자리, 얼굴 클로즈업은 윗변과 양옆 위쪽만, 세부 컷은 건너뛴다고 명시), 만료 여부. **게이트는 생김새, 각도, 구도를 판단하지 못합니다.** 이미지를 직접 보세요.

## 리포트

`render`는 외부 의존성 없는 HTML 한 장을 씁니다. 1단계는 카드 한 장, 2단계부터는 설정화 레이아웃(왼쪽 얼굴 클로즈업, 오른쪽 위 정면 / 측면 / 뒷모습, 오른쪽 아래 세부 컷 줄)이며, 세부 컷은 기본으로 숨기고 버튼 한 번으로 전환합니다. 만료된 이미지는 빨간 테두리가 붙고 위쪽 범례가 설명하며, 마우스를 올리면 이유가 보입니다. 레이아웃은 한 장의 합성 이미지로 생성하지 않고 코드로 짭니다. 합성 이미지를 참고로 쓰면 모델이 사람을 작게 그리기 때문입니다.

리포트 화면은 한국어(기본)·중국어·영어·일본어가 내장되어 있습니다(`render --lang zh`). 그 밖의 언어는 agent가 그 자리에서 화면 문구를 번역합니다. 캐릭터 설명은 쓴 그대로 두고, 이미지 프롬프트는 항상 영어입니다. 한국어 리포트는 `<html lang="ko">`와 한국어 글꼴(Apple SD Gothic Neo, Noto Sans KR, Malgun Gothic)을 앞에 둔 글꼴 스택을 씁니다. 이미지 라벨은 PNG에 그려 넣지 않고 HTML로 겹쳐 표시하므로 한글이 그대로 나옵니다.

## 명령줄

```bash
node scripts/character-refs.mjs config --model qwen --confirm-anchor yes --qwen-env-file ~/comfy.env
node scripts/character-refs.mjs intake-check examples/아린-intake.json
node scripts/character-refs.mjs new examples/아린-intake.json --out out/
node scripts/character-refs.mjs gen out/아린/asset.json          # 앵커를 뽑고 확인을 기다리며 멈춤
node scripts/character-refs.mjs confirm out/아린/asset.json
node scripts/character-refs.mjs gen out/아린/asset.json          # 2단계 채우기: 얼굴 클로즈업, 측면, 뒷모습
node scripts/character-refs.mjs gen out/아린/asset.json --tier 3 --reason "3화에 머리 장식 클로즈업"
node scripts/character-refs.mjs check out/아린/asset.json
node scripts/character-refs.mjs render out/아린/asset.json --out out/character-refs.html
```

## 예시

- `examples/아린-설명.txt` / `아린-intake.json`: 1970년대 부산 자갈치 시장의 열일곱 살 소녀(`lang: "ko"`)
- `examples/阿禾-描述.txt` / `阿禾-intake.json`: 원본의 중국어 예시(`lang: "zh"`), 테스트 픽스처로 그대로 둠

## 자체 테스트

```bash
node scripts/selftest.mjs
```

274개 단언, 모델 호출 없음, 한도 사용 없음. Qwen과 GPT Image 어댑터는 로컬 가짜 서버로 검사하고, 전체 흐름은 흰 빈 이미지를 만드는 사용자 명령으로 처음부터 끝까지 돌립니다. 한국어 기본 동작과 `--lang zh / en / ja` 전환도 검사합니다.

## 알려진 한계

- 실측한 화풍은 실사와 애니메이션뿐입니다. 애니메이션의 45° 얼굴 클로즈업도 덜 돌아갑니다(Qwen에서 약 20–30°)
- 작은 흉터가 새 상처처럼 보이기 쉽고, 더블 버튼 같은 넓은 세부는 구도가 너무 넓어집니다
- Qwen은 옷깃 세부 컷의 거친 무명을 벨벳 같은 광택으로 그립니다. 그 한 장은 codex로 다시 뽑으세요
- `openai` 어댑터는 요청 형식만 검증했고 실제 key로 돌려 보지 않았습니다
- **macOS + Node 24에서만 테스트했습니다**
