# storyboard.json 구조

3단: **회차 → 세그먼트(segment) → 컷(cut)**.

- **세그먼트** = 영상 생성 호출 한 번, 총 길이 ≤ `maxSegmentSeconds`(기본 15초), 씬을 넘지 않는다 — 장소가 바뀌면 반드시 새 세그먼트
- **컷** = 세그먼트 안의 컷 한 번, `minCutSeconds`–`maxCutSeconds`(기본 2–5초), 각자 대본 비트를 맡고 숏 사이즈·카메라 무빙·콘티 이미지 한 장을 가진다
- **콘티 이미지** = 컷마다 키프레임 한 장: 1번 컷의 것이 **메인 콘티 이미지**(0.00초에 고정), 나머지는 **서브 콘티 이미지**(각자의 컷 시점에 고정). **세그먼트마다 폴더 하나**: `<세그먼트 ID>/f<컷 순번>.png` + `prompt.md`(export 가 생성, 내용은 h3Prompt)

```json
{
  "source": "나루",
  "lang": "ko",
  "aspectRatio": "16:9",
  "promptLang": "en",
  "params": { "maxSegmentSeconds": 15, "minCutSeconds": 2, "maxCutSeconds": 5, "maxOnScreen": 3, "tolerance": 0.15 },
  "episodes": [ { "ep": 1, "segments": [ ... ] } ]
}
```

`lang` 은 생략 가능하다. 두 가지 역할을 한다:

- **화면 언어**(보고서, 검증 메시지): `--lang` > `lang` > `ko`
- **내용 언어**(`frame` / `shot` 을 쓰는 언어): `lang`(`ko` / `zh`) > `frame`·`shot` 문자 자동 감지(한글 수 vs 한자 수) > `ko`. `lang: "en"` 이거나 생략하면 감지로 넘어간다. 숏 사이즈 단어 검사(`ko` 는 한국어 단어, `zh` 는 중국어 단어)와 Seedance 뼈대 언어가 이것을 따른다. 내장 샘플 渡口 는 `lang` 이 없고 중국어로 쓰여 있어 `zh` 로 감지된다

`aspectRatio` 는 콘티와 하류 이미지 생성이 함께 지키는 정식 화면비 계약이며 `"16:9"` 또는 `"9:16"` 만 받는다. 생략 가능하고 기본은 `"16:9"`. 보고서의 메인 콘티 이미지와 서브 콘티 띠가 이것에 따라 배치되고, 하류가 생성하는 모든 콘티 이미지도 같은 화면비를 써야 한다. 예전 데이터의 `_meta.orientation` 과 `frame` 끝의 화면비 태그는 호환용일 뿐이니 새 데이터에는 쓰지 않는다.

`promptLang` 은 생략 가능하다(**기본 `en` — 공식 규범 기준**): 전체 영어, 대사는 `<d>[Korean]`(중국어 대사는 `<d>[Chinese]`) 안에 원문을 유지. `ko` 로 전체 한국어, `zh` 로 전체 중국어 전환 가능(정렬 지시문, 필드 이름, 숏 표시 모두 그 언어판이 있음) — 공식 권장에서 벗어난 대안이다. **캐릭터 이름 금지는 언어를 따라 바뀌지 않는다**: 모든 모드의 H3 본문이 일반 신원을 쓴다.

**Seedance 영상 프롬프트는 JSON 에 저장하지 않는다**: 프로그램이 `shot`, 구도 정량 필드, `blocking`, `soundscape`, `music`, 대본 대사로 그때그때 조립한다(구조는 `references/seedance-prompt.md`). 보고서와 `export --protocol seedance` 가 같은 조립 방식을 쓴다.

## segment(세그먼트)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | 세그먼트 ID `E01-01`: 회차 번호 + 두 자리 순번, **순서대로 연번**. 그대로 소재 파일 이름이 된다(`E01-01.mp4` / `E01-01-f1.png`) |
| `sceneIndex` | int | 이 세그먼트가 대본 해당 회차의 몇 번째 씬인지(1부터). 세그먼트 안의 모든 컷은 같은 씬 |
| `cuts` | cut[] | 세그먼트 안의 컷, 시간 순서. 세그먼트 총 초 = 컷 초의 합이며 **따로 저장하지 않는다** — 어긋날 수 있는 중복을 하나 줄인다 |
| `h3Prompt` | string | **세그먼트마다 H3 영상 프롬프트 하나**, 본문 언어는 `promptLang`(기본 영어)을 따른다. 구조는 `references/h3-prompt.md` |
| `blocking` | string | **인물 관계와 구도 논리**: 시작하는 순간 누가 화면 왼쪽, 누가 오른쪽, 어느 쪽을 보는지, 얼마나 떨어져 있는지(센티미터나 걸음 수). 세그먼트마다 하나, 각 숏이 여기서 출발한다. 참조 이미지만으로 영상을 뽑을 때 「사람이 어디 있나」를 밝히는 유일한 곳. **필수**(`composition` 게이트) |
| `soundscape` | string | **Seedance 용 사운드스케이프**(내용 언어): 환경음, 동작 소리, 말 아닌 사람 소리, 대사는 되풀이하지 않음. 프로그램이 `<>` 를 씌우므로 필드에 직접 쓰지 않는다 |
| `music` | string | **Seedance 용 음악**(내용 언어), 편성과 템포. 없으면 필드를 생략. 프로그램이 `（）` 를 씌운다 |
| `note` | string | 메모, 선택 |

## cut(컷)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `beats` | [int, int] | 그 씬의 몇 번째 비트부터 몇 번째 비트까지 맡는지(양 끝 포함). **모든 비트는 정확히 한 컷이 맡아야 하며**, 순서대로, 연속으로 |
| `seconds` | number | 컷 길이 2–5초 — 숏드라마의 주의 리듬은 하드 게이트다. 맡은 비트의 대사 초 수가 들어가야 한다 |
| `size` | enum | 숏 사이즈: `extreme-wide` 익스트림 와이드샷(大远景) / `wide` 와이드샷(全景) / `medium` 미디엄샷(中景) / `close` 클로즈업(特写) / `extreme-close` 익스트림 클로즈업(大特写) |
| `camera` | enum | 카메라 무빙, **H3 공식 어휘표를 그대로 쓴다**(문자열 그대로): `Static Shot` `Push In` `Pull Out` `Zoom In/Out` `Pan Left/Right` `Truck Left/Right` `Tilt Up/Down` `Pedestal Up/Down` `Arc Shot` `Tracking Shot` `Shake Slightly/Strongly` `POV` `Roll Clockwise/Counterclockwise` |
| `characters` | string[] | 화면 안 인물(C 번호), 대본 해당 씬 인물의 부분집합이어야 함. 빈 화면이면 빈 배열. `maxOnScreen` 을 넘으면 `note` 필수 |
| `props` | string[] | 화면 안 소품(P 번호), 대본 해당 씬 소품의 부분집합이어야 함. 생략 가능 |
| `frame` | string | **콘티 이미지 프롬프트**(내용 언어, 기본 한국어): 이 칸의 주체, 위치 상태, 동작의 순간, 빛과 분위기. 숏 사이즈 단어(한국어 보드는 와이드샷·클로즈업 등, 중국어 보드는 全景·特写 등)가 반드시 들어가야 한다. 띄어쓰기 차이(미디엄 샷 / 미디엄샷)는 무시한다. **캐릭터 이름을 직접 부른다**(붙여 둔 설정화를 가리킴) |
| `shot` | string | **숏 본문**(내용 언어): 이 몇 초 동안 일어나는 일 — 카메라 무빙 또는 전환 방식 → 주체의 동작과 표정 → 위치나 공간의 변화, 작성법은 `shot-writing.md`. **일반 신원을 쓰고 캐릭터 이름은 쓰지 않는다**. 초 수, 숏 번호, 이미지 참조, 대사, `{}` `<>` `（）` 는 쓰지 않는다 — 프로그램이 붙인다. Seedance 프롬프트의 「화면:」 줄이 바로 이것 |
| `lens` | string | 초점거리 + 심도: `50mm 표준, 중간 얕은 심도` / `85mm 망원, 아주 얕은 심도`. 이 여섯 구도 필드는 **숏마다 필수**(`composition` 게이트) |
| `cameraPosition` | string | 카메라 위치: 누구를 향해 + 어떤 각도, `강석 + 눈높이 정면` / `투숏 + 30° 부감` |
| `composition` | string | 구도법: `삼분법` / `중앙 구도` / `대각선` / `대칭` |
| `eyeline` | string | 시선: `상대의 얼굴` / `손에 든 셔츠` / `눈을 감음` |
| `focus` | string | 초점을 무엇에 고정하나: `강석 상반신에 고정` |
| `stability` | enum | `stable` 안정 / `slight-shake` 약간 흔들림 / `handheld` 핸드헬드 |
| `sfx` | string | 이 숏만의 효과음, 세그먼트 사운드스케이프 외, 선택 |
| `lighting` | string | 이 숏만의 조명, 장소 단위 외, 선택 |
| `recipe` | string | 숏 레시피 카드 id, 선택. `--shots <카드 디렉터리>` 를 붙였을 때만 검사(`shot-recipe` 게이트). **cut 단위이지 segment 단위가 아니다** — 세그먼트 하나가 여러 레시피에 걸칠 수 있다. **여러 컷 레시피는 같은 id 를 단 컷을 연달아 놓아 표현하며**, 배열이 아니다 |
| `note` | string | 메모, 선택 |

카메라 무빙 enum 의 언어별 단어(H3 본문 검사와 보고서 표시용):

| enum | 한국어(`ko`) | 중국어(`zh`) |
| --- | --- | --- |
| Static Shot | 고정 | 固定 |
| Push In / Pull Out | 푸시 인 / 풀 아웃 | 推 / 拉 |
| Zoom In / Zoom Out | 줌 인 / 줌 아웃 | 变焦推 / 变焦拉 |
| Pan Left / Pan Right | 왼쪽 패닝 / 오른쪽 패닝 | 左摇 / 右摇 |
| Truck Left / Truck Right | 왼쪽 트럭 / 오른쪽 트럭 | 左移 / 右移 |
| Tilt Up / Tilt Down | 틸트 업 / 틸트 다운 | 仰摇 / 俯摇 |
| Pedestal Up / Pedestal Down | 페데스탈 업 / 페데스탈 다운 | 升 / 降 |
| Arc Shot | 아크 숏 | 环绕 |
| Tracking Shot | 트래킹 | 跟拍 |
| Shake Slightly / Shake Strongly | 약한 흔들림 / 강한 흔들림 | 轻微晃动 / 强烈晃动 |
| POV | 시점 숏 | 主观视角 |
| Roll Clockwise / Counterclockwise | 시계 방향 롤 / 반시계 방향 롤 | 顺旋 / 逆旋 |

`recipe` 는 **선택 마운트**다: `--shots` 를 안 주면 게이트 전체를 건너뛴다. 주면 세 가지를 본다 — id 가 카드 라이브러리에 있는지, 카드의 모든 `must_phrases` 가 그 컷의 `frame` 에 있는지(양쪽 소문자화 후 `includes`), 카드 `cuts` 하한이 2 이상이면 같은 id 연속 컷 수가 그 하한 이상인지. 카드의 **권장 숏 사이즈와 카메라 무빙은 게이트를 두지 않고** 보고서에서 차이만 안내한다: 레시피는 어휘이지 법조문이 아니다.

## h3Prompt 의 구조(게이트 세 개가 지켜보고, 두 곳은 글자 단위로 대조)

작성법은 `references/h3-prompt.md`(공식 방법론의 내장판, 이 skill 은 자체 완결이며 외부 skill 에 의존하지 않음). 뼈대:

```text
How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 2) aligns with the 3.00-second mark of the target video; ….

integrated_multimodal_description:
[Shot 1] …(첫 칸 고정 → 동작 → 카메라 무빙 → 대사; 화풍 문장 없음)
[Shot 2] At 00:03.000, the camera cuts to …(숏마다 독립된 한 줄, 컷 시점으로 시작)

overall_soundscape: …(환경음과 동작 소리, 1–4문장)

non_diegetic_music: …(1–3문장, 없으면 N/A)
```

결정적으로 검사하는 다섯 가지:

1. **첫 줄 정렬 지시문 전체를 컷 구조에서 `promptLang` 에 맞게 유도한다**(`h3AlignmentLine`): 여러 컷 세그먼트는 콘티 이미지마다 자기 컷 시점 초에 고정하고, 단일 컷 세그먼트는 고정 문형을 쓴다. validate 가 **글자 단위로 대조** — 컷 초 수를 바꾸면 예전 지시문은 곧바로 맞지 않는다
2. 필드 이름 세 개가 모두 있고 순서대로. 묘사 본문에 `[Shot 1]`(한국어 모드 `[숏 1]`)이 있다
3. **`[Shot k]`(k ≥ 2)마다 컷 시점 `At 00:0X.XXX,`(한국어 모드 `00:0X.XXX에,`)가 있어야 하고, 앞 컷 초 수의 누적과 같아야 한다** — 종이에 쓴 리듬이 프롬프트와 같아야 한다
4. 맡은 비트의 모든 대사가 **글자 그대로** `<d>[언어] …</d>` 에 들어간다. **한국어 대사는 `[Korean]` 태그여야 한다**(중국어 대사는 원본대로 태그를 묻지 않음, 관례는 `[Chinese]`). 화자 신원·음색·말투는 `<d>` 밖에 쓰고, 보이스오버는 `says in an off-screen voiceover` 로 쓰며 입술이 닫혀 있음을 밝힌다
5. `<d>` 블록 밖 본문 언어가 `promptLang` 과 일치(영어 모드에 CJK — 한글 포함 — 가 섞이면 막고, `ko` 모드는 본문에 한글이 있어야 하며, `zh` 모드는 CJK 가 있어야 함). 모든 모드에서 캐릭터 이름 금지(공식 규범, 언어를 따라 바뀌지 않음). 컷마다의 카메라 무빙 단어(한국어 모드는 어휘표 한국어 단어 「푸시 인」「고정」, 중국어 모드는 「推」「固定」, 영어는 공식 단어)가 **자기 [Shot k] 단락** 안에 있어야 한다

## 길이 제약 사슬

대사 초 수(대본 낭독 속도로 환산: 한국어 6.5음절/초, 중국어 4.5字/초, `params.charsPerSecond` 로 덮어쓰기) ≤ 컷 `seconds` ≤ 5초. 세그먼트 Σ컷 ≤ 15초. 회차 Σ세그먼트가 대본 `targetSeconds` ±15% 안. 모두 validate 가 단계별로 대조한다.
