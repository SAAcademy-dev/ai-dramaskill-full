# outline.json 구조

5종 세트를 담는 그릇입니다. **모델은 이 JSON만 채웁니다.** Markdown과 report.html은 `render`가 렌더링하고, 에셋 목록은 스크립트가 집계합니다 — 5종 세트는 모델이 쓰는 넷 + 계산되는 하나입니다.

사람이 읽는 값(`core`, `why`, `role`, `arc`, `setup`, `payoff`, `synopsis`, `hook`, `suspense`, `reusePlan`, `crowdPlan`, `function` 등)은 **한국어**로 씁니다. `evidence`는 원문 언어 그대로입니다. 키 이름과 enum 값은 바꾸지 않습니다.

```json
{
  "source": "작품명",
  "lang": "ko",
  "params": { "episodes": 60, "minutesPerEpisode": 2, "genre": "여성향 역전극", "adaptMode": "core", "preferences": [] },
  "adaptation": { "core": "…", "keep": [], "cut": [], "merge": [], "risks": [] },
  "characters": [ { "id": "C01", "name": "…", "role": "…", "arc": "…", "from": ["원작 …", "합침: …"] } ],
  "scenes": [ { "id": "S01", "name": "…", "primary": true, "reusePlan": "…" } ],
  "beats": [ { "id": "B01", "type": "참교육", "weight": "major", "episode": 3, "setup": "…", "payoff": "…" } ],
  "episodes": [ { "ep": 1, "synopsis": "…", "hook": "…", "suspense": "…", "sceneIds": ["S01"], "characterIds": ["C01"], "propIds": ["P01"], "crowdPlan": "…", "warnings": [] } ]
}
```

`lang`은 선택입니다(`ko` / `en`, 없으면 `ko`). 보고서 화면 언어와 검증기 진단 문구 언어를 정하며, CLI의 `--lang`이 우선합니다.

## params

| 필드 | 필수 | 설명 |
| --- | --- | --- |
| `episodes` | 예 | 총 화수, 양의 정수. 회차 수가 이것과 같아야 함 |
| `minutesPerEpisode` | 예 | 회당 분량(분) |
| `genre` | 예 | 장르, **사이다 포인트 유형을 결정**하므로 빠지면 안 됨. 플랫폼 차이는 따로 필드를 두지 않고 `thresholds`에 반영 |
| `adaptMode` | 예 | `faithful`(충실) / `core`(핵심 추출) / `borrow`(설정 차용), 이 셋만 가능. 보고서 화면에는 한국어 이름으로 표시 |
| `preferences` | 아니요 | 사용자가 꼭 살리라고 지목한 인물, 장면 |
| `thresholds` | 아니요 | 품질 게이트 기준을 항목별로 덮어씀: `maxLeads`(5) / `maxSupport`(10) / `maxFunctional`(10) / `maxBeatGap`(3) / `maxPrimaryScenes`(기본값은 상수가 아니라 **화수 연동**: 4 + ⌈화수/10⌉을 5–15로 고정, 60화 → 10. AI 숏드라마 기준 — 장소는 생성하는 것이라 상한이 지키는 건 세트 제작비가 아니라 일관성 에셋). 단편은 배역 등급을 조이기를 권장 |

## adaptation 각색 설명

`core`는 한 줄 핵심, 필수. `keep` / `cut` / `merge`는 항목마다 `{what, why}`, `keep`은 최소 하나; **`adaptMode`가 충실이 아니면 `cut`이 비어 있으면 안 됩니다**. `keep`에는 `evidence`를 붙일 수 있습니다 — **원문 그대로의 발췌**이며, 작품명만 보고 지어내지 않기 위한 장치가 바로 이것입니다: 핵심 선택은 원문을 가리킬 수 있어야 합니다. `risks`는 항목마다 `{what, plan}`.

선택 사항인 **결정 보충 문장** 두 개는 보고서의 「핵심 결정」 블록에 나옵니다:

- `cutNote` — 쳐낸 것의 결론 문장(「즉, 전체 이야기의 종착점은……원작 후반 30장은 거의 쓰지 않음」 같은 것). 쳐낸 뒤 이야기의 종착점이 어디로 바뀌었는지 밝힘
- `mergeNote` — 합친 것의 보충. 보통 주연진 선정 이유(누가 완전한 변화 아크를 가졌는지)

있으면 빈 문자열이면 안 되며, `validate`가 막습니다. 대형 사이다 배치 목록은 **쓰지 않아도 됩니다** — 보고서가 `beats`에서 자동으로 계산합니다.

## characters 인물표

모든 필드는 검증기가 기준입니다. 하나도 더하지도 빼지도 않습니다:

| 필드 | 필수 | 설명 |
| --- | --- | --- |
| `id` | 예 | `C01` 형식, 전역 고유, 회차가 이것으로 참조 |
| `name` | 예 | 이름. 기능 배역은 호칭 라벨(「응급실 의사」) |
| `role` | 예 | 포지션 한 줄: 여주인공 / 판을 흔드는 조연 / 나루터의 시각 알리는 사람…… |
| `tier` | 예 | 세 등급 중 하나, 아래 표 참고 |
| `arc` | lead / support 필수 | 인물 아크. functional은 생략 가능 — 의사는 꿰매러 온 것뿐 |
| `from` | 예 | **← 변경 기록**, 비지 않은 배열: 원작의 누구에 해당하는지, 누구를 합쳤는지, 순수 창작이면 `["창작"]` |

- `tier`는 세 등급만 — 일률적인 배역 상한은 「시청자가 누구를 기억해야 하나」와 「제작이 얼굴 몇 개를 유지해야 하나」를 뒤섞습니다. 등급은 이를 나눕니다:

  | tier | 누구 | 상한 | 규칙 |
  | --- | --- | --- | --- |
  | `lead` | 주연진(남녀 주인공 + 메인 악역) | 1–5명 | `arc` 필수 |
  | `support` | 이름 있는 주요 조연(가족, 절친, 서브 악역) | ≤ 10 | `arc` 필수 |
  | `functional` | 기능 배역(의사, 비서, 점원) | ≤ 10 | **얼굴은 있어도 이름은 없음**: `name`은 호칭 라벨(「응급실 의사」); `arc` 생략 가능 — 의사는 꿰매러 온 것뿐 |

  이름 없는 배경 인물은 표에 넣지 않고, 추적하지 않고, 수를 제한하지 않습니다.

  **이 표는 하류 novel-characters의 캐릭터 목록입니다**: 누가 들어가고 누가 빠지는지, 누가 주연진인지가 여기서 확정되며, 캐릭터 설정은 이대로 만들고 비중을 다시 판단하지 않습니다(`tier`는 `importance`에 대응: `lead` → protagonist, `support` → supporting, `functional` → minor). 반대로 이미 cast.json이 있다면 매핑해 들여올 수도 있습니다: protagonist/major → `lead`, supporting → `support`, minor → `functional`

## scenes

- `id`는 `S01` 형식, 전역 고유; `name` 필수; `primary` 필수 불리언(메인 장소 상한은 화수 연동, `thresholds` 참고)
- **전체 극에서 한 번만 나오는 장소는 반드시 `reusePlan`을 가짐**(회피 방안: 기존 환경 에셋 중 무엇을 재사용하고, 시간대·날씨를 어떻게 바꿔 만들지)

## props 서사 소품

- **선택 필드**. 없어도 모든 품질 게이트를 그대로 통과합니다(`prop-cap`과 `refs` 두 게이트가 건너뜀을 명시). 쓰면 아래대로 검사합니다
- `id`는 `P01` 형식, 전역 고유; `name` 필수
- **`function` 필수 — 이 층에서 유일하게 확정해야 할 것: 이 물건이 극 중에서 무엇을 떠받치는가.** 못 채우면 서사 소품이 아니라 세트 장식이고, 그건 `novel-art`의 장소 앵커가 맡으니 이 표에 넣지 않습니다
- `beatIds` 선택: 어느 사이다 포인트를 떠받치는지. 쓰면 `beats`에 실제로 있는 id를 가리켜야 함
- 상한 `maxProps` 기본 8개(`params.thresholds`로 덮어쓰기 가능). 주연 수와 같은 규모 — **클로즈업이 있고, 회차를 넘나들고, 이야기를 떠받치는 것만 받습니다**
- 회차에서는 `episodes[].propIds`로 참조. **어느 회차에서도 참조되지 않는 소품은 `refs` 게이트가 지목합니다** — 노는 인물, 안 쓰는 장소와 같은 기준

경계: 크기, 앵커, 상태 변형, 흰 배경 프롬프트는 모두 `novel-art`의 일이고 여기서 정하지 않습니다. 이 표는 「어떤 물건이 이야기를 떠받치고 각각 무엇을 떠받치는가」에 답하고, 미술 층은 「어떻게 생겼고, 여섯 화 내내 똑같아 보이게 하려면 어떻게 하나」에 답합니다.

## beats 사이다 포인트 표

- `id`는 `B01` 형식; `type`은 자유 텍스트(참교육/정체 폭로/반전…); `weight`는 `major` / `minor`만(생략 시 minor)
- `episode`가 **유일한 데이터 출처** — 회차에는 beatIds를 따로 적지 않으며, 리듬 막대와 에셋 목록 모두 여기서 계산
- 강제 규칙: 인접 사이다 포인트 간격 ≤ `maxBeatGap`, 처음과 끝에 공백 없음; **major가 최소 하나 있어야 하고, 가장 이른 major가 마지막 화에 있으면 안 됨**

## episodes 회차별 시놉시스

- `ep`는 1부터 연속 번호, 총수는 `params.episodes`와 같음
- `synopsis` / `hook` / `suspense` 세 칸 **모두 필수** — 【훅】【서스펜스】가 비면 미완성으로 봄
- **서술체**: 세 칸에 `「」『』“”"` 따옴표 대사가 나오면 대본을 쓰는 것이므로 범위를 넘은 것이고, validate가 막습니다(한국어 대사에 흔한 ASCII 큰따옴표도 포함)
- `sceneIds` / `characterIds` 필수이며 등록된 id를 가리켜야 함. 모든 인물은 최소 한 화에 등장하고, 모든 장소는 최소 한 번 쓰여야 함
- `propIds` 선택(`props`를 썼을 때만 의미 있음), 등록된 소품 id를 가리켜야 함. 모든 소품은 최소 한 화에 등장
- `characterIds` ≥ 3인 회차는 `crowdPlan`(동시 등장 분해 방안) 필수. **검사는 인원수로 판단하는 대리 지표** — 이 회차에서 세 사람이 실제로는 한 화면에 없다면(다른 장면에 나뉨) 그 사실을 방안으로 쓰면 됩니다: 「세 사람은 두 장면에 나뉘어 있어 동시 등장 없음, 장면별 촬영」, 그대로 통과
- `warnings`의 허용 값은 `비 장면`, `신체 접촉`, `군중`, `손 클로즈업`입니다.

## 검증

```bash
node scripts/novel-outline.mjs validate outline.json --stage skeleton|beats|full [--lang ko]
node scripts/novel-outline.mjs checkup outline.json   # 품질 게이트 14개 ✓/✗만 출력
```

stage가 곧 흐름 게이트입니다: 골격 확정 전에는 `skeleton`, **회차를 쓰기 전에는 반드시 `beats`**(사이다 포인트 간격과 major 시점이 틀리면 회차를 다 쓴 뒤 전부 버림), 납품 전에는 `full`을 통과합니다.
