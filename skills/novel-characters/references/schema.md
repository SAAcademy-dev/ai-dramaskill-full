# 캐릭터 카드 구조

`cast.json` 최상위:

```json
{
  "source": "渡口",
  "lang": "ko",
  "summary": "민국 시기의 어느 새벽, 강 나루터에 짙은 안개가 걷히지 않았다. 사십 년째 배를 모는 늙은 뱃사공이 여느 때처럼 배를 띄우고, 차례로 배에 오르는 것은……",
  "characters": [ /* 캐릭터 카드 */ ]
}
```

| 최상위 필드 | 필수 | 설명 |
| --- | --- | --- |
| `source` | 예 | 작품명/편명, 보고서 제목에 씀 |
| `lang` | 예 | 보고서 언어, 기본 `ko` |
| `ui` | 경우에 따라 | 화면 문구 번역. `lang` 이 `ko`/`zh`/`en`/`ja` 이면 **필요 없음**(내장). 그 밖의 언어는 **필수**, 없으면 `validate` 가 오류를 냄. `ui-template <lang>` 으로 골격을 만들어 번역. 일부 키만 덮어써도 되고, 빠진 키는 내장 영어로 채움 |
| `summary` | 예 | **줄거리 요약**, 보고서 언어(기본 한국어)로 3–5문장. 시공간 배경, 핵심 상황, 인물들이 한자리에 모인 계기. 보고서 상단에 표시되어 원문을 보지 않아도 이 인물들이 어떤 관계인지 알 수 있게 함. 결말 스포일러 금지, 추천사처럼 쓰지 않음 |
| `characters` | 예 | 캐릭터 카드 배열 |

`summary` 가 없으면 `validate` 가 위반으로 판정합니다 — 보고서 상단이 비게 됩니다.

캐릭터 카드 한 장:

```json
{
  "name": "老周",
  "aliases": ["老伯"],
  "importance": "major",
  "oneLiner": "나루터에서 사십 년 동안 배를 몬 늙은 뱃사공. 한쪽 눈이 하얗게 흐려 있다.",

  "persona": {
    "gender": "남성",
    "ageRange": "일흔 살 안팎(추정)",
    "identity": "나루터 뱃사공",
    "appearance": "허리가 시위를 끝까지 당긴 활처럼 굽었다. 왼쪽 눈은 바람과 모래에 닳아 하얀 백태만 남았다. ……",
    "personality": ["과묵함", "끈기", "노련함"],
    "temperament": "입을 열면 목구멍에 강물이 반쯤 걸린 듯 웅얼거리고 가라앉는다. ……",
    "motivation": "배를 건너편까지 몰고 가는 것. 안개가 아무리 짙어도 배를 띄운다.",
    "arc": "정지. 그는 이 강의 일부다.",
    "relationships": [{ "name": "沈知微", "relation": "그에게 길을 묻는 젊은 손님" }],
    "evidence": ["雾一厚，连自己的手都看不清。"]
  },

  "image": {
    "prompt": "Character design sheet of an elderly Chinese ferryman ...",
    "promptLocal": "캐릭터 설정화: 일흔 살 안팎의 중국인 늙은 뱃사공……",
    "negativePrompt": "young face, smooth poreless skin, perfectly symmetrical face, dead eyes without catchlights, helmet hair, extra fingers, ...",
    "tags": ["character sheet", "three-quarter view", "neutral background"],
    "sheet": "Single character model sheet on ONE 16:9 landscape canvas ... LEFT ZONE ... about 34% ... one bust portrait ... RIGHT-TOP ZONE ... three FULL-BODY views ... PROPORTIONS ARE CRITICAL ... RIGHT-BOTTOM ZONE ... four to five small isolated close-up studies ..."
  },

  "voice": {
    "timbre": "쉬고 낮게 깔린 남성 중저음, 목울림이 강함",
    "pitch": "낮음",
    "pace": "느림, 음절 사이에 숨을 끈다",
    "accent": "남방 강변 마을 사투리, 말끝이 뭉개짐",
    "emotion": "지쳤지만 담담함",
    "referenceHint": "같은 나루터에서 사십 년 동안 「배 떠나요」를 외친 사람 같은",
    "prompt": "An elderly male voice, around seventy-five. Low bass-baritone ..."
  }
}
```

## 언어 분담

「로컬 언어」= 최상위 `lang` 이 지정한 언어, 기본 한국어.

| 필드 | 타입 | 언어 | 설명 |
| --- | --- | --- | --- |
| `name` | string | 원문 | 원문에서 가장 많이 쓰인 호칭 |
| `aliases` | string[] | 원문 | 다른 호칭. 직업 명사(예: 「货郎」)는 `identity` 로 가고 여기에는 넣지 않음 |
| `importance` | enum | — | `protagonist` / `major` / `supporting` / `minor`, **이 넷만 허용** |
| `oneLiner` | string | **로컬 언어** | 이 사람을 한 문장으로 |
| `persona.*` | — | **로컬 언어** | `personality` 는 3–5개 단어 |
| `persona.evidence` | string[] | **원문 언어** | **글자 그대로 인용**, 절대 번역하지 않음 — 번역하면 증거가 아님. 없으면 빈 배열 |
| `image.prompt` | string | **영어** | 단일 인물 이미지. **인물 이름 금지**. **민족/시대/지역을 반드시 쓰고, 신분에 맞는 보이는 디자인을 유지**. 렌더링 화풍은 지정하지 않음 |
| `image.promptLocal` | string | 로컬 언어 | 위 항목의 번역. `lang=en` 이면 생략. **역시 인물 이름 금지** |
| `image.negativePrompt` | string | **영어** | 쉼표로 구분 |
| `image.tags` | string[] | **영어** | 4–8개 검색 태그: 장르, 시대, 색 팔레트, 재질, 조명. **화풍 태그는 달지 않음**(`semi-realistic`, `painterly` 류). 화풍은 이미지 생성 때 정함 |
| `image.sheet` | string | **영어** | **캐릭터 설정화**, 16:9 세 구역 레이아웃: 왼쪽 약 34% 흉상(얼굴 기준) / 오른쪽 위 전신 삼면도 / 오른쪽 아래 디테일 줄, 가는 선으로 구분. **인물 이름 금지**. **민족/시대/지역 필수** |
| `voice.timbre/pitch/pace/accent/emotion/referenceHint` | string | **로컬 언어** | 가장 쉽게 언어가 새는 곳이니 주의 |
| `voice.prompt` | string | **영어** | TTS 음색 설계 엔진용. **`promptLocal` 대조본이 없는 것은 의도적** — 위 여섯 항목이 이미 로컬 언어인데 한국어 산문을 한 단락 더 주면 사람들이 잘못 복사해 TTS 에 넣음(실제 운영에서 겪음) |

**영어 필드는 `lang` 을 따르지 않습니다.** 이미지 모델과 TTS 엔진은 영어에서 가장 안정적이고, 보고서 언어와는 관계가 없습니다.

## 설정화의 세 구역 레이아웃

16:9 가로 구도, 가는 선으로 세 칸:

- **왼쪽(약 34%)** 흉상을 **얼굴 디자인 기준**으로 삼아 크게, 이목구비를 세밀하게. 그대로 표정 디자인에 쓸 수 있게
- **오른쪽 위** 삼면도는 실루엣, 비율, 의상을 담당하고, 얼굴은 왼쪽 칸을 따라 그림
- **오른쪽 아래** 디테일 줄, 핵심 디테일 4–5개의 작은 클로즈업(장신구, 소품, 흉터, 신발……)

가장 잘 무너지는 두 곳: **한 장에 두 얼굴이 나오는 것**, 그리고 **디테일을 넣으려고 인물을 찌그러뜨리는 것**. 프롬프트에 박아 두어야 합니다 — 디테일이 안 들어가면 오른쪽 가장자리로 늘리고, **언제나 디테일이 양보하지 인물이 양보하지 않습니다**.

## 검증

`scripts/novel-characters.mjs validate <cast.json> <book.txt>` 가 검사하는 것: 구조 완결성, `importance` 열거값, **인용 원문 일치**, **이미지 프롬프트에 인물 이름 없음**, **언어 분담**. 위반은 하나씩 나열하고 exit 1.

`lang=ko` 에서 사람용 음색 필드는 한글을 포함한 CJK 문자가 하나도 없으면(예: 영어로 씀) 위반이고, 일본어 가나가 섞여도 위반입니다. 원작이 중국어일 때 한자 고유명사가 섞이는 것은 허용합니다.

스크립트는 옷차림이 인물 신분에 맞는지 판단하지 않습니다. 그것은 카드를 만들 때 `profile-pass.md` 의 신분–외형 의미 자체 점검으로 해결합니다. 구조 검증을 통과했다고 외형 설계의 의미까지 통과한 것은 아닙니다.
