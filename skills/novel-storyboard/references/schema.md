# storyboard.json 구조

3단: **회차 → 세그먼트(segment) → 컷(cut)**.

- **세그먼트** = 생성 클립 하나(영상 생성 호출 한 번). 15초당 1개 정도, 보통 10~20초(4~30초 허용)이고 숏 2~4개를 담습니다. 상한은 `maxSegmentSeconds`이며 한 장소를 넘지 않습니다. [클립 기준](storyboard-pass.md#클립-기준)
- **컷** = 클립 안의 숏 하나. 숏 사이즈·카메라 움직임·콘티 이미지 한 장을 지정합니다.
- **콘티 이미지** = 컷마다 키프레임 한 장. 1번 컷 것이 0.00초에 고정되는 메인 이미지이고, 나머지는 각 컷 시점에 고정됩니다. 세그먼트마다 `<세그먼트 ID>/f<컷 순번>.png`와 `prompt.md`(export가 생성)를 둡니다.

```json
{
  "source": "나루",
  "lang": "ko",
  "aspectRatio": "16:9",
  "promptLang": "en",
  "higgsfieldPromptVersion": 2,
  "params": { "maxSegmentSeconds": 15, "maxOnScreen": 3, "tolerance": 0.15 },
  "episodes": [{ "ep": 1, "segments": [] }]
}
```

- `lang`(선택)은 보고서 언어(`--lang` > `lang` > `ko`), `aspectRatio`는 `16:9`(기본) 또는 `9:16`, `promptLang`은 H3 프롬프트 언어(기본 영어)입니다. 새 Higgsfield 콘티에는 `higgsfieldPromptVersion: 2`를 씁니다.
- Seedance 프롬프트는 저장하지 않고 프로그램이 `shot`, 구도 필드, `blocking`, `soundscape`, `music`, 대사로 조립합니다([Seedance 작성법](seedance-prompt.md)).

## segment(세그먼트)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | `E01-01`: 회차 + 두 자리 연번. 파일 이름이 됩니다. |
| `sceneIndex` | int | 대본 해당 회차의 몇 번째 씬인지(1부터). 세그먼트 안의 컷은 모두 같은 씬입니다. |
| `cuts` | cut[] | 시간 순서의 컷. 세그먼트 길이는 컷 초의 합이며 따로 저장하지 않습니다. |
| `h3Prompt` | string | H3 경로에서 세그먼트마다 영상 프롬프트 하나(Higgsfield 검증에서는 선택). [H3 작성법](h3-prompt.md) |
| `blocking` | string | **필수.** 시작하는 순간 누가 화면 어느 쪽에서 어디를 보는지, 얼마나 떨어져 있는지. 각 숏이 여기서 출발합니다. |
| `soundscape` | string | 환경음·동작 소리·말 아닌 사람 소리. 대사는 되풀이하지 않습니다. |
| `music` | string | 사용자가 요청한 구간의 음악. 요청이 없으면 생략합니다. |
| `note` | string | 메모, 선택 |

## cut(컷)

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `beats` | [int, int] | 그 씬의 몇 번째 비트부터 몇 번째까지 맡는지(양 끝 포함). 모든 비트는 순서대로 정확히 한 컷이 맡습니다. |
| `seconds` | number | 편집본에서 보이는 시간. 0보다 크고 장면 내용에 맞게 정합니다. 작품이 지정했을 때만 `params.minCutSeconds`·`maxCutSeconds`를 씁니다. |
| `title` | string | 짧은 컷 제목(「가방을 닦는 서진」). 확인표에 씁니다. |
| `size` | enum | `extreme-wide` 익스트림 와이드샷 / `wide` 와이드샷 / `medium` 미디엄샷 / `close` 클로즈업 / `extreme-close` 익스트림 클로즈업 |
| `camera` | enum | H3 공식 어휘 그대로: `Static Shot` `Push In` `Pull Out` `Zoom In/Out` `Pan Left/Right` `Truck Left/Right` `Tilt Up/Down` `Pedestal Up/Down` `Arc Shot` `Tracking Shot` `Shake Slightly/Strongly` `POV` `Roll Clockwise/Counterclockwise` |
| `characters` | string[] | 화면 안 인물(C 번호), 씬 인물의 부분집합. `maxOnScreen`을 넘으면 `note` 필수 |
| `props` | string[] | 화면 안 소품(P 번호), 선택 |
| `locationView` | string | 이 숏에 첨부할 시점별 장소 사진 이름(`art.json`의 `scenes[].name`). 기본 사진이 맞으면 생략 |
| `frame` | string | 콘티 이미지 프롬프트(한국어). 동작의 순간, 숏 사이즈, 빛 |
| `shot` | string | 숏 본문: 카메라 → 주체의 동작과 표정 → 공간 변화. 이름 대신 보이는 특징을 쓰고 초 수·대사·이미지 번호·`{}` `<>` `（）`는 쓰지 않습니다. [작성법](shot-writing.md) |
| `lens`, `cameraPosition`, `composition`, `eyeline`, `focus`, `stability` | string | **숏마다 필수**(`composition` 게이트). 예: `50mm 표준, 중간 얕은 심도` / `강석 + 눈높이 정면` / `삼분법` / `상대의 얼굴` / `강석 상반신에 고정` / `stable` |
| `sfx` | string | 이 숏만의 효과음, 선택 |
| `editCue` | string | 다음 컷으로 넘어가는 전환 신호·효과와 길이·다음 첫 화면·소리 연결. 메모는 쓰지 않습니다. |
| `continuesFromPrevious` | boolean | 사용자나 대본이 앞 컷 마지막 화면에서 이어 찍으라고 명시한 컷만 `true`. 이 컷만 앞 컷 결과를 기다립니다. |
| `referenceCut` | int | 원본 이야기를 유지하거나 얼굴만 바꾸는 레퍼런스 작품에서 원본 컷 번호(1부터). 나눈 컷은 같은 번호를 연속으로 씁니다. 각색 작품에는 쓰지 않습니다. |
| `lighting` | string | 이 숏만의 조명, 선택 |
| `recipe` | string | 숏 레시피 카드 ID, 선택(`--shots <폴더>`일 때 검사) |
| `note` | string | 메모, 선택 |

## h3Prompt 검사

구조는 [H3 작성법](h3-prompt.md)을 따릅니다. 검증기는 첫 줄 정렬 문장(`h3AlignmentLine`과 글자 단위 일치), 세 필드의 순서, `[Shot k]`마다 누적 컷 시점, 모든 대사가 `<d>[Korean] …</d>`에 그대로 들어갔는지, `<d>` 밖의 언어와 이름 미사용을 확인합니다.

## 길이 제약

한국어 대사 시간은 공백 제외 글자 수를 초당 7.15자(1.1배)로 나눠 계산합니다. `params.charsPerSecond`가 있으면 그 값을 씁니다. 세그먼트 길이는 `maxSegmentSeconds` 이내이고, 회차 `targetSeconds`가 있으면 합이 ±15% 안에 들어야 합니다.
