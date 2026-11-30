---
name: novel-characters
description: |
  소설이나 단편에서 등장인물표, 인물상, 외형 프롬프트, 음색 프롬프트를 뽑아냅니다.
  외형 프롬프트에는 캐릭터 설정화 한 장의 전체 레이아웃 지시(왼쪽 흉상 + 오른쪽 전신 삼면도 + 디테일 줄)가 들어갑니다.
  JSON + Markdown + 인터랙티브 report.html 을 만듭니다.
  보고서 언어는 지정할 수 있고(--lang), 기본은 한국어이며 어떤 언어든 지원합니다. 의존성 0, API 키 0, 이미지는 생성하지 않습니다.
  Use when asked to 소설 인물 분석, 등장인물 정리, 캐릭터 카드 만들기, 캐릭터 시트, character sheets from a novel.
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
    - 拆角色
    - character sheet from novel
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18, 표준 라이브러리만 사용, npm 의존성 없음
  runtimes:
    - claude-code
    - codex
---

## novel-characters

소설이나 단편을 넣으면 인물마다 인물상, 외형 프롬프트, 음색 프롬프트, 캐릭터 설정화 레이아웃 지시를 내놓습니다.

**이 스킬은 이미지를 만들지 않고 프롬프트만 만듭니다.** 이미지 생성은 다운스트림의 일입니다. 모델, 화풍, 화면비를 골라야 하는데, 이 단계에서는 그 셋 중 어느 것도 정할 수 없습니다.

`{baseDir}` = 이 파일이 있는 디렉터리. 스크립트는 `{baseDir}/scripts/novel-characters.mjs`, 의존성이 없어 `node` 로 바로 실행합니다.

**실행 환경**: Claude Code 와 codex 모두에서 똑같이 돌아갑니다. 이 파이프라인은 node 스크립트와 모델의 읽기·쓰기뿐이고, 로컬 실행 파일은 건드리지 않습니다.

---

### Step 0 — 보고서 언어 정하기

사용자가 「영어로」「--lang en」「日本語で」처럼 언어를 지정할 수 있습니다. **말이 없으면 한국어(`ko`)입니다.**

이 `lang` 은 끝까지 따라갑니다. 2차 패스에서 캐릭터 카드를 만들 때 사람용 필드를 어떤 언어로 쓸지 정하고, `validate` 와 `render` 에도 넘겨야 합니다.

**화면 문구는 두 경우로 나뉩니다.**

- `ko` / `zh` / `en` / `ja` — 내장되어 있으니 신경 쓰지 않아도 됩니다
- **그 밖의 모든 언어** — 그 자리에서 번역본을 만들어야 합니다. 다음을 실행하면

  ```bash
  node {baseDir}/scripts/novel-characters.mjs ui-template <lang>
  ```

  영어 골격이 출력됩니다. 값마다 목표 언어로 번역해 통째로 `cast.json` 최상위 `ui` 필드에 넣습니다. 렌더링할 때 내장 표 위에 합쳐집니다.

  **`ui` 가 없으면 `validate` 가 바로 오류를 냅니다.** 그러지 않으면 「인물 내용은 프랑스어, 화면 라벨은 영어」인 어중간한 보고서가 나옵니다.

지원 언어는 내장 표에 묶이지 않습니다. 프랑스어, 스페인어 등 어떤 언어로도 완전한 보고서를 낼 수 있습니다.

### Step 1 — 입력 위치 확인

사용자가 파일 경로를 주면 그대로 씁니다. 본문을 붙여 넣었다면 **먼저 임시 .txt 로 저장합니다.** 뒤에서 「인용이 원문 그대로인지」를 원문과 대조하는데, 원문 파일이 없으면 이 단계를 할 수 없습니다.

출력 디렉터리를 정합니다. 사용자가 지정하면 그곳, 아니면 원작 파일과 같은 디렉터리입니다.

**`outline.json`(novel-outline 의 산출물)이 있으면 함께 받아 seed 로 시작합니다.** 아웃라인은 캐릭터 설정의 업스트림이고, 그 `characters` 블록이 이미 인물 명단을 확정해 두었습니다.

```bash
node {baseDir}/scripts/novel-characters.mjs seed <outline.json> > <workdir>/seed.json
```

옮겨 오는 것은 아웃라인이 이미 결정한 사실이고, 비워 두는 것은 이 단계에서 해야 할 설계입니다.

| outline 필드 | seed 이후 |
| --- | --- |
| `id` | 인물 코드로 그대로 유지 — 다운스트림 script / storyboard 가 이 코드로 인물을 참조합니다 |
| `name` | 등장인물표는 이 명단을 따릅니다. **누가 들어갈지 다시 판단하지 않습니다** |
| `tier` | `importance` 로 매핑: `lead` → `protagonist`, `support` → `supporting`, `functional` → `minor` |
| `arc` | 그대로 `persona.arc` 에 들어갑니다 |
| `role` / `from` | `seedNote` 로 들어갑니다. 포지션(여주인공 / 악역)과 「원작의 누구를 합친 인물인지」— 원문을 훑을 때 어느 줄기의 장면을 챙길지 알려 줍니다 |

비워 두는 항목: `aliases`(원문을 읽어야 알 수 있음), `oneLiner`, `persona` 의 나머지, `image`, `voice`. **seed 결과는 완성품이 아니라 골격입니다.** 바로 `validate` 를 돌리면 필드 누락이 잔뜩 나오는데, 예상된 일입니다. 뒤의 Step 2–6 이 그것을 채우는 과정입니다.

지켜야 할 기준 두 가지:

- **아웃라인이 정한 등급을 뒤집지 마세요.** 누가 중요한지는 각색 단계에서 결정된 일이고, 이 단계는 정해진 인물을 깊게 파는 일만 합니다. 등급이 정말 틀렸다고 생각되면 아웃라인으로 돌아가 고치고, 여기서 몰래 다르게 바꾸지 마세요
- **주인공 그룹 안에서는 세분해도 됩니다.** outline 의 `lead` 는 「남녀 주인공 + 주요 악역」 한 묶음으로, `protagonist` 와 `major` 두 등급에 해당합니다. seed 는 모두 `protagonist` 로 줍니다. `seedNote` 의 포지션을 보고 주인공이 아닌 인물을 `major` 로 바꾸세요. 이것은 등급을 뒤집는 것이 아닙니다

**`outline.json` 이 없어도 그대로 돌아갑니다.** 이 스킬은 아웃라인에 의존하지 않습니다. seed 를 건너뛰고 Step 2 부터 원문에서 직접 등장인물표를 뽑으면 됩니다.

### Step 2 — 청크 분할

```bash
node {baseDir}/scripts/novel-characters.mjs chunk <book.txt> <workdir>
```

`{"chunks": N, ...}` 이 출력됩니다.

- **N == 1**: Step 3 을 건너뛰고, 현재 세션에서 원문을 읽어 1차 패스를 직접 하고 결과를 `<workdir>/roster-00.json` 에 씁니다
- **N > 1**: Step 3 으로
- `truncated: true`: 뒷부분을 스캔하지 못했다고 사용자에게 분명히 알리세요. 조용히 넘어가지 마세요

### Step 3 — 1차 스캔 (N > 1 일 때만)

**현재 환경이 서브에이전트를 지원하면 병렬로** 돌립니다(Claude Code 의 Task, codex 의 subagent). 청크마다 서브에이전트 하나, **모든 호출을 한 메시지 안에 넣어야** 진짜 병렬입니다. 지원하지 않으면 한 청크씩 순서대로 읽습니다. 결과는 같고 느릴 뿐입니다.

각 서브에이전트의 일:
1. `{baseDir}/references/roster-pass.md` 를 읽고 그대로 수행
2. `<workdir>/chunk-NN.txt` 읽기
3. roster JSON 을 `<workdir>/roster-NN.json` 에 쓰기
4. 「done NN, 인물 X명 추출」 한 줄만 회신

### Step 4 — 병합 + 검토

```bash
node {baseDir}/scripts/novel-characters.mjs merge <workdir> | tee <workdir>/merged.json
```

`merged.json` 으로 남기는 것은 기록용만이 아닙니다. Step 6 의 assemble 이 여기서 같은 등급 인물의 비중 순서를 가져옵니다.

이름+별명의 정확 일치로 합칩니다(어느 청크가 「陆」을 「陆行远」의 별명으로 적었다면 두 항목이 한 사람으로 합쳐짐). notes 는 누적, quotes 는 중복 제거, 등장 청크 수 내림차순으로 정렬합니다 — 등장한 청크가 많을수록 비중이 큽니다.

출력은 `{ "characters": [...], "mergeCandidates": [...] }` 입니다. **`mergeCandidates` 는 하나씩 검토해야 합니다.** 정확 일치는 두 청크가 우연히 같은 호칭을 쓴 경우만 합칠 수 있고, 나머지는 의미 판단이라 스크립트가 할 수 없습니다. 후보는 이름 포함 관계(`「陆」⊂「陆行远」`)에서 나옵니다. 강한 신호이지 판결이 아닙니다. 성이 같은 부자나 형제는 합치면 안 됩니다. 후보 밖에서 직접 알아본 동일 인물(「陆先生」과 「行远」은 포함 관계가 없어 후보에 오르지 않음)도 합쳐야 합니다.

합치려면 merges.json 을 써서 반영합니다:

```json
{ "merges": [{ "keep": "陆行远", "absorb": ["陆", "陆先生"] }] }
```

```bash
node {baseDir}/scripts/novel-characters.mjs merge <workdir> --apply merges.json | tee <workdir>/merged.json
```

`keep`/`absorb` 는 이름이나 아무 별명으로나 지정할 수 있고, 찾지 못하면 바로 오류가 납니다. 출력에는 여전히 `mergeCandidates` 가 붙어 있으니, 남은 것이 모두 서로 다른 사람으로 확인되면(또는 비면) 다음 단계로 갑니다. 합칠 것이 없으면 그냥 진행하되, `merged.json` 은 꼭 남겨 두세요.

### Step 5 — 캐스팅

앞에서부터 N명을 고릅니다. 기본 30명, 사용자가 말하면 그 숫자를 따릅니다. 나머지 인물은 마지막 보고에서 「인물상을 만들지 않은 인물 X명을 더 식별했습니다」라고 한 줄 언급합니다.

### Step 6 — 2차 패스: 카드 생성

인물마다 한 장씩, 역시 가능하면 병렬로 만듭니다.

각 작업에 넘기는 것:
- `{baseDir}/references/profile-pass.md` 와 `{baseDir}/references/schema.md`(읽고 그대로 따름)
- **보고서 언어 `lang`**(Step 0 에서 정한 값)
- 그 인물의 병합 후 `name` / `aliases` / `notes` / `quotes`
- **같은 배치 다른 인물들의 이름**(외모와 목소리가 겹치지 않게)

`profile-pass.md` 에 따라 신분–외형 의미 자체 점검을 마친 뒤 카드를 넘깁니다. 인물 자료, 외형 프롬프트, 로컬 번역, 설정화 본문이 각기 다른 신분을 말하면 안 됩니다. 아웃라인은 명단과 각색 취사를 정하고, 원문 관찰이 외형 근거를 채웁니다. 아웃라인만 넘기고 Step 2–4 의 원문 스캔을 건너뛰지 마세요.

캐릭터 카드 JSON 은 `<workdir>/card-<slug>.json` 에 씁니다. **이어서 실행하기**: `card-<slug>.json` 이 이미 있는 인물은 다시 돌릴 필요가 없습니다.

**줄거리 요약도 함께 씁니다.** `lang` 으로 지정된 언어로 3–5문장, 시공간 배경, 핵심 상황, 이 인물들이 한자리에 모인 계기를 담습니다. 단편은 원문에서 바로, 장편은 각 청크의 roster note 에서 정리합니다. 결말을 스포일러하지 말고 추천사처럼 쓰지도 마세요. `<workdir>/summary.txt` 에 씁니다. 내장되지 않은 언어라면 Step 0 에서 번역한 ui 를 통째로 `<workdir>/ui.json` 에 저장합니다.

그다음 cast.json 을 합성합니다 — **assemble 을 쓰고 손으로 이어 붙이지 마세요**(손으로 하면 필드가 빠지고 최상위 키를 잘못 씁니다):

```bash
node {baseDir}/scripts/novel-characters.mjs assemble <workdir> \
  --source <작품명> --lang <lang> \
  --out <출력 디렉터리>/<작품명>-cast.json
```

망가진 카드는 하나씩 이름이 불립니다. 어느 `card-*.json` 이 망가졌는지 보고 그 인물만 다시 돌리면 되고, 나머지는 건드리지 않아도 됩니다.

같은 등급 인물의 순서는 비중 순서이며, Step 4 에서 남긴 `<workdir>/merged.json` 에서 옵니다(assemble 이 자동으로 읽고, `--order` 로 다른 파일을 지정할 수도 있음). 보고서 왼쪽 패널 「비중순」 번호가 이것에 기댑니다. 「같은 등급 인물은 파일 이름순으로 정렬됩니다」 경고가 보이면 merged.json 이 없어진 것이니 Step 4 로 돌아가 다시 만드세요.

### Step 7 — 검증 ⛔ 건너뛸 수 없음

```bash
node {baseDir}/scripts/novel-characters.mjs validate <cast.json> <book.txt>
```

`--lang`(Step 0 에서 정한 값)을 꼭 붙이세요. 검사 항목: 구조, `importance` 열거값, **인용이 원문 그대로인지**, **이미지 프롬프트에 인물 이름이 없는지**, **언어 분담**(사람용 필드는 `lang` 을 따르고 이미지/TTS 프롬프트는 언제나 영어), 그리고 **내장되지 않은 언어는 `ui` 필수**.

**위반이 있으면 오류 메시지대로 하나씩 고치고 다시 돌려 통과할 때까지 반복합니다.** 이 네 종류의 실수는 모델이 실제로 저지릅니다. 이 검사들은 실제 출력에 얻어맞으며 생겨난 것입니다.

### Step 8 — 출력

```bash
cd <출력 디렉터리>
node {baseDir}/scripts/novel-characters.mjs render <cast.json> --md   > <작품명>-cast.md
node {baseDir}/scripts/novel-characters.mjs render <cast.json> --html > report.html
```

언어는 `cast.json` 의 `lang` 을 따르고, 일시적으로 바꾸려면 `--lang <code>` 를 붙입니다.

`render` 는 기본적으로 cast.json 옆의 `images/<slug>-sheet.png` 에서 이미지를 찾습니다. 이미지가 다른 곳에 있으면 `--images <디렉터리>` 로 지정합니다(임의 경로). **이 스킬은 이 파일들을 만들지 않습니다.** 다운스트림이 이미지를 만든 뒤 render 를 한 번 더 돌리면 보고서에 들어갑니다.

report.html 의 스타일 규약은 `{baseDir}/references/report-style.md` 에 있습니다. 스타일을 바꾸려면 먼저 읽으세요. 흔한 카드 벽으로 되돌리지 마세요.

최종 결과:

```
<출력 디렉터리>/
├── <작품명>-cast.json
├── <작품명>-cast.md
├── report.html                    ← 더블클릭으로 열림
└── images/                        ← 이 스킬은 이 디렉터리에 쓰지 않음
    └── <slug>-sheet.png           ← 다운스트림이 이미지를 만들면 여기에 두고, render 가 가져감
```

### Step 9 — 보고

인물 수와 보고서 경로를 한 문장으로 알립니다. 검증을 한 번에 통과하지 못했다면 무엇을 고쳤는지 말합니다. 원문이 잘렸다면 분명히 말합니다.

**「이미지를 생성했습니다」「설정화를 만들었습니다」라고 말하지 마세요.** 그 단계는 이제 없고, 넘겨주는 것은 프롬프트입니다.

---

## 한계

- 1회 최대 24개 청크(순수 커버리지 약 93만 자). 넘으면 `truncated` 를 분명히 보고하고, 조용히 자르지 않습니다
- 사람용 필드는 `--lang` 을 따릅니다(기본 한국어). 이미지와 TTS 프롬프트는 **언제나 영어** — 그 엔진들은 영어에서 가장 안정적입니다
- **이 스킬은 이미지를 만들지 않습니다.** `image.sheet` 는 다운스트림용 레이아웃 지시입니다. 레이아웃이 가장 쉽게 무너지는 곳(한 장에 두 얼굴, 디테일을 넣으려고 인물을 찌그러뜨림, 왼쪽 칸 마무리)은 프롬프트에 박아 둔 몇 문장으로 누릅니다. `references/sheet.md` 참고
- 실시간으로 편집하며 진행을 보는 인터랙티브 화면은 다른 물건이고, 이 스킬에는 없습니다

## 자체 테스트

```bash
node {baseDir}/scripts/selftest.mjs
```

375개 단언. 모델을 부르지 않고 크레딧도 쓰지 않으며, 분할 / 병합 / 합성 / 다국어 / 검증 / 렌더링의 결정적 로직 전체를 다룹니다. 스크립트를 고쳤으면 먼저 이것을 돌리세요.

## 내장 예제

`{baseDir}/examples/渡口.txt` 는 인물 4명이 나오는 중국어 단편입니다. 그중 행상(货郎)은 처음부터 끝까지 별명으로만, 뱃사공은 「老伯」로만 불립니다 — 별명 병합을 검증하려고 일부러 그렇게 썼습니다. 대응하는 산출물 `渡口-cast.json` / `渡口-cast.md` 는 품질 기준이자 검증 자체 점검용 픽스처입니다(`lang: "zh"` 그대로 유지).
