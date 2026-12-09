# storyboard.json 구조

3단: **회차 → 세그먼트(segment) → 컷(cut)**.

- **세그먼트** = 영상 생성 호출 한 번, 총 길이 ≤ `maxSegmentSeconds`(기본 15초), 씬을 넘지 않는다 — 장소가 바뀌면 반드시 새 세그먼트
- **컷** = 다음 화면으로 전환할 때까지의 편집 구간. 대본 비트에 맞춰 0초보다 길고 기본 4초 이내로 정하고, 숏 사이즈·카메라 움직임·콘티 이미지 한 장을 지정한다.
- **콘티 이미지** = 컷마다 키프레임 한 장: 1번 컷의 것이 **메인 콘티 이미지**(0.00초에 고정), 나머지는 **서브 콘티 이미지**(각자의 컷 시점에 고정). **세그먼트마다 폴더 하나**: `<세그먼트 ID>/f<컷 순번>.png` + `prompt.md`(export 가 생성, 내용은 h3Prompt)

```json
{
  "source": "나루",
  "lang": "ko",
  "aspectRatio": "16:9",
  "promptLang": "en",
  "params": { "maxSegmentSeconds": 15, "maxCutSeconds": 4, "maxOnScreen": 3, "tolerance": 0.15 },
  "episodes": [{ "ep": 1, "segments": [] }]
}
```

`lang` 은 생략 가능하다. 두 가지 역할을 한다:

- **화면 언어**(보고서, 검증 메시지): `--lang` > `lang` > `ko`
- 콘티 이미지 프롬프트와 숏 본문은 한국어로 씁니다.

`aspectRatio`는 콘티와 이미지의 공통 화면비입니다. `16:9`와 `9:16`을 지원하며 생략하면 `16:9`입니다. `_meta.orientation`과 예전 `frame` 끝의 태그는 기존 자료를 읽기 위한 호환 형식입니다.

H3 프롬프트 언어는 `promptLang`으로 정합니다. 영어가 기본이며 `ko`로 한국어를 선택할 수 있습니다. 대사는 `<d>[Korean] …</d>`에 원문 그대로 넣습니다.

**Seedance 영상 프롬프트는 JSON 에 저장하지 않는다**: 프로그램이 `shot`, 구도 정량 필드, `blocking`, `soundscape`, `music`, 대본 대사로 그때그때 조립한다(구조는 `references/seedance-prompt.md`). 보고서와 `export --protocol seedance` 가 같은 조립 방식을 쓴다.

## segment(세그먼트)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | 세그먼트 ID `E01-01`: 회차 번호 + 두 자리 순번, **순서대로 연번**. 그대로 소재 파일 이름이 된다(`E01-01.mp4` / `E01-01-f1.png`) |
| `sceneIndex` | int | 이 세그먼트가 대본 해당 회차의 몇 번째 씬인지(1부터). 세그먼트 안의 모든 컷은 같은 씬 |
| `cuts` | cut[] | 세그먼트 안의 컷, 시간 순서. 세그먼트 총 초 = 컷 초의 합이며 **따로 저장하지 않는다** — 어긋날 수 있는 중복을 하나 줄인다 |
| `h3Prompt` | string | **H3 경로에서 세그먼트마다 영상 프롬프트 하나**(Higgsfield 전용 검증에서는 선택), 본문 언어는 `promptLang`(기본 영어)을 따른다. 구조는 `references/h3-prompt.md` |
| `blocking` | string | **인물 관계와 구도 논리**: 시작하는 순간 누가 화면 왼쪽, 누가 오른쪽, 어느 쪽을 보는지, 얼마나 떨어져 있는지(센티미터나 걸음 수). 세그먼트마다 하나, 각 숏이 여기서 출발한다. 참조 이미지만으로 영상을 뽑을 때 「사람이 어디 있나」를 밝히는 유일한 곳. **필수**(`composition` 게이트) |
| `soundscape` | string | **Seedance 용 사운드스케이프**(내용 언어): 환경음, 동작 소리, 말 아닌 사람 소리, 대사는 되풀이하지 않음. 프로그램이 `<>` 를 씌우므로 필드에 직접 쓰지 않는다 |
| `music` | string | **Seedance 용 음악**(내용 언어), 사용자가 요청한 구간의 편성과 템포. 요청이 없으면 필드를 생략하고 H3 음악란에는 없음 또는 N/A를 쓴다. 프로그램이 `（）` 를 씌운다 |
| `note` | string | 메모, 선택 |

## cut(컷)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `beats` | [int, int] | 그 씬의 몇 번째 비트부터 몇 번째 비트까지 맡는지(양 끝 포함). **모든 비트는 정확히 한 컷이 맡아야 하며**, 순서대로, 연속으로 |
| `seconds` | number | 편집본에서 해당 비트가 보이는 시간. 0초보다 커야 하며 기본 상한은 4초입니다. 작품에서 최소 컷 길이나 더 긴 컷을 지정하면 `params.minCutSeconds`와 `params.maxCutSeconds`에 해당 값을 기록합니다. |
| `size` | 열거형 | 숏 사이즈: `extreme-wide` 익스트림 와이드샷(익스트림 와이드샷)/ `medium` 미디엄샷(미디엄샷) / `close`(클로즈업) / `extreme-close`Z(익스트림 클로즈업) |
| `camera` | enum | 카메라 무빙, **H3 공식 어휘표를 그대로 쓴다**(문자열 그대로): `Static Shot` `Push In` `Pull Out` `Zoom In/Out` `Pan Left/Right` `Truck Left/Right` `Tilt Up/Down` `Pedestal Up/Down` `Arc Shot` `Tracking Shot` `Shake Slightly/Strongly` `POV` `Roll Clockwise/Counterclockwise` |
| `characters` | string[] | 화면 안 인물(C 번호), 대본 해당 씬 인물의 부분집합이어야 함. 빈 화면이면 빈 배열. `maxOnScreen` 을 넘으면 `note` 필수 |
| `props` | string[] | 화면 안 소품(P 번호), 대본 해당 씬 소품의 부분집합이어야 함. 생략 가능 |
| `locationView` | 문자열, 선택 | Higgsfield에서 이 숏에 첨부할 시점별 장소 사진의 이름. 예를 들어 `현관-밖에서-집안`은 `art.json`의 `scenes[].name`과 일치시킨다. 기본 장소 사진이 해당 시점과 맞을 때는 생략할 수 있다. |
| `frame` | 문자열 | 동작의 순간, 빛과 침묵. 보드는 와이드샷·클로즈업 등)가지고 들어가야 합니다. 띄어쓰기 차이(미디엄 샷 / **킴 캐릭터 이름을 직접적으로**(붙여 넣기 설정화를 가리켜) |
| `shot` | string | **숏 본문**(내용 언어): 이 몇 초 동안 일어나는 일 — 카메라 무빙 또는 전환 방식 → 주체의 동작과 표정 → 위치나 공간의 변화, 작성법은 `shot-writing.md`. **일반 신원을 쓰고 캐릭터 이름은 쓰지 않는다**. 초 수, 숏 번호, 이미지 참조, 대사, `{}` `<>` `（）` 는 쓰지 않는다 — 프로그램이 붙인다. Seedance 프롬프트의 「화면:」 줄이 바로 이것 |
| `lens` | string | 초점거리 + 심도: `50mm 표준, 중간 얕은 심도` / `85mm 망원, 아주 얕은 심도`. 이 여섯 구도 필드는 **숏마다 필수**(`composition` 게이트) |
| `cameraPosition` | string | 카메라 위치: 누구를 향해 + 어떤 각도, `강석 + 눈높이 정면` / `투숏 + 30° 부감` |
| `composition` | string | 구도법: `삼분법` / `중앙 구도` / `대각선` / `대칭` |
| `eyeline` | string | 시선: `상대의 얼굴` / `손에 든 셔츠` / `눈을 감음` |
| `focus` | string | 초점을 무엇에 고정하나: `강석 상반신에 고정` |
| `stability` | enum | `stable` 안정 / `slight-shake` 약간 흔들림 / `handheld` 핸드헬드 |
| `sfx` | string | 이 숏만의 효과음, 세그먼트 사운드스케이프 외, 선택 |
| `editCue` | string | 이 컷에서 다음 컷으로 이어지는 편집 지시. 같은 상황은 연결할 동작이나 시선을, 시간·장소·상황이 바뀌면 전환 효과와 길이, 새 상황을 보여 줄 첫 화면을 적습니다. 예: “대답의 끝음절에 암전한다.” Higgsfield에 그대로 전달되므로 출처, 검토 메모, 추정은 제외합니다. |
| `lighting` | string | 이 숏만의 조명, 장소 단위 외, 선택 |
| `recipe` | string | 숏 레시피 카드 id, 선택. `--shots <카드 디렉터리>` 를 붙였을 때만 검사(`shot-recipe` 게이트). **cut 단위이지 segment 단위가 아니다** — 세그먼트 하나가 여러 레시피에 걸칠 수 있다. **여러 컷 레시피는 같은 id 를 단 컷을 연달아 놓아 표현하며**, 배열이 아니다 |
| `note` | string | 메모, 선택 |

카메라 무빙 enum 의 언어별 단어(H3 본문 검사와 보고서 표시용):

| enum | 한국어 |
| --- | --- |
| `Static Shot` | 고정 |
| `Push In` | 푸시 인 |
| `Pull Out` | 풀 아웃 |
| `Zoom In` | 줌 인 |
| `Zoom Out` | 줌 아웃 |
| `Pan Left` | 왼쪽 패닝 |
| `Pan Right` | 오른쪽 패닝 |
| `Truck Left` | 왼쪽 트럭 |
| `Truck Right` | 오른쪽 트럭 |
| `Tilt Up` | 틸트 업 |
| `Tilt Down` | 틸트 다운 |
| `Pedestal Up` | 페데스탈 업 |
| `Pedestal Down` | 페데스탈 다운 |
| `Arc Shot` | 아크 숏 |
| `Tracking Shot` | 트래킹 |
| `Shake Slightly` | 약한 흔들림 |
| `Shake Strongly` | 강한 흔들림 |
| `POV` | 시점 숏 |
| `Roll Clockwise` | 시계 방향 롤 |
| `Roll Counterclockwise` | 반시계 방향 롤 |

`recipe`는 컷에 지정하는 선택 항목입니다. `--shots <폴더>`를 주면 카드 ID, `frame`의 필수 문구와 연속 컷 수를 확인합니다. 권장 숏 사이즈와 카메라 무빙이 다르면 보고서에 표시합니다.

## h3Prompt 의 구조(게이트 세 개가 지켜보고, 두 곳은 글자 단위로 대조)

자세한 구조와 언어별 표현은 [H3 프롬프트 작성법](h3-prompt.md)을 따릅니다.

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
4. 맡은 비트의 모든 대사가 **글자 그대로** `<d>[언어] …</d>` 에 들어간다. **한국어 대사는 `[Korean]` 태그여야 한다**(대사별 언어를 지정하면 해당 태그 사용, 예를 들어 영어 대사는 `[English]`). 화자 신원·음색·말투는 `<d>` 밖에 쓰고, 보이스오버는 `says in an off-screen voiceover` 로 쓰며 입술이 닫혀 있음을 밝힌다
5. `<d>` 바깥은 `promptLang`을 따릅니다. 카메라 무빙은 각 숏 단락에 쓰고 인물은 일반적인 외형이나 역할로 묘사합니다.

## 길이 제약 사슬

한국어 대사의 예상 시간은 공백을 제외한 글자 수를 초당 7.15자(기준 속도의 1.1배)로 나눠 계산합니다. 대본에 `params.charsPerSecond`가 있으면 그 속도를 그대로 사용합니다. 세그먼트의 컷 길이 합은 15초 이내로 두고, 회차에 목표 시간(`targetSeconds`)이 있으면 세그먼트 길이 합이 목표의 ±15% 안에 드는지 검증합니다.

레퍼런스로 제작할 때 각 컷의 `referenceCut`에는 원본 컷 번호(1부터 시작하는 정수)를 기록합니다. 한 원본 컷을 나눈 연속 컷은 같은 번호를 사용합니다.
