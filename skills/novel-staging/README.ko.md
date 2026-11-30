[![한국어](https://img.shields.io/badge/%ED%95%9C%EA%B5%AD%EC%96%B4-8b1a1a?style=for-the-badge)](README.ko.md)
[![中文](https://img.shields.io/badge/%E4%B8%AD%E6%96%87-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.md)
[![English](https://img.shields.io/badge/English-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.en.md)

# novel-staging

AI 숏드라마의 씬마다 **오프닝 배치**를 잡습니다. 씬이 시작되는 순간, 출연하는 사람이 저마다 어느 물건 곁에 있는지, 앉았는지 섰는지, 어디를 향하는지입니다.

**왜 따로 잡나**: 숏드라마의 영상 구간은 하나하나 따로 생성되고, 누가 어디 앉는지도 구간마다 제멋대로 정합니다. 여섯 명이 긴 식탁에 둘러앉는 군중 씬에서 첫 구간에는 이름 없는 손님이 다섯 명 늘어나고, 셋째 구간에는 술잔을 든 사람이 주인공의 옷을 입고 앉아 있습니다. 스토리보드의 블로킹 문장은 구간에서 구간으로 이어지지만, 씬마다 **첫 구간**의 문장은 스토리보드가 지어낸 것입니다. 그래서 스토리보드 전에 씬마다 배치를 먼저 정하고, 스토리보드는 그것을 그대로 옮깁니다.

- **먼저 그림 판독** — 장소 설정화의 메인 뷰에서 사람이 곁에 서거나 위에 앉을 물건(4–20개)을 판독해 위에서 본 평면에 옮깁니다. 배치는 그림에 실제로 있는 물건 곁에만 놓입니다. 프롬프트에는 있지만 그림에는 없는 단상에 사람을 앉히면 영상 구간마다 모습이 달라집니다
- **그다음 배치** — 누가 처음부터 있고 누가 나중에 들어오는지, 앉았는지 섰는지는 대본대로. 어른은 상석, 대립하는 두 편은 탁자를 사이에 두고 마주, 따돌림받는 사람은 끝자리. 대본에 다른 사람이 없으면 보조 출연자도 없습니다
- **블로킹 문장은 프로그램이 씀** — 「호 영감, 셋째 줄 좌판 위에 앉아 북쪽을 향해 있다. 나머지 자리는 비어 있고 다른 사람은 없다.」 스토리보드는 그 씬 첫 구간에 이것을 그대로 옮깁니다
- **고칠 수 있는 보고서** — 씬마다 위에서 본 평면 한 장. 사람을 끌고, 눌러서 앉기·서기와 시선 방향을 고치고, 내보내면 그대로 새 staging.json

**기본 산출물은 `staging-report.html` HTML 도구 보고서입니다**: 더블클릭으로 열어 인물 위치·자세·시선을 끌어서 고치고, 페이지 안에서 고친 JSON을 내보냅니다. `staging.json`은 작업 데이터로 함께 저장하고, Markdown은 텍스트판이 필요할 때만 `--md`로 내보냅니다. 화면 언어는 `--lang` > staging.json 최상위 `lang` > 한국어 순이고, `--lang zh`는 중국어, `--lang en`은 영어 화면입니다(영어 블로킹 문장은 판독할 때 적은 영어 이름을 씀).

![staging-report.html](assets/report.webp)

## 품질 게이트: 8개, 모두 코드

| 게이트 | 규칙 |
| --- | --- |
| 그림 판독 | 장소마다 물건 4–20개 |
| 물건 표기 | 이름이 겹치지 않음. 평면 위치가 올바른 상자. 그림으로 판독했으면 그림 위 상자 필수 |
| 장소 연결 | 씬마다 장소에 판독 결과가 있음(art.json을 주면 장소 번호도 대조) |
| 출연 인물 | 사람마다 정확히 한 줄, 빠짐도 넘침도 없음. script.json을 주면 대본과 대조하고, 안 주면 **대조하지 않았다고 밝힘** |
| 등장 여부 | 사람마다 오프닝에 있는지 정해졌고, 적어도 한 명은 있음 |
| **판독한 물건에 놓임** | 등장한 사람의 물건이 판독 결과에 있음. 앉거나 설 수 있는 물건만 「그 위에」를 쓸 수 있음. 방향·자세·시선이 올바름 |
| 겹치지 않음 | 같은 물건의 같은 쪽에 있는 두 사람은 그 변을 따라 떨어져 있음 |
| 보조 출연자 | 수가 정수. 있으면 위치를 적고, 없으면 적지 않음 |

자체 테스트에는 게이트마다 **뚫리는 경우**가 있어, 정말로 막는지 확인합니다.

## 보고서: 끌 수 있는 평면

- 사람을 눌러 평면의 다른 곳으로 끌면, 놓을 때 가장 가까운 물건의 가장 가까운 쪽에 붙습니다. 앉을 수 있는 물건 안에 놓으면 그 위에 앉습니다. 쪽이 바뀌면 사람은 자동으로 돌아서 그 물건을 향합니다
- 평면 아래는 「오프닝에 없음」 트레이: 평면으로 끌어 오면 등장, 트레이로 끌어 놓으면 없음
- 사람을 누르면 앉아 있음/서 있음, 여덟 방위의 시선 방향을 고칠 수 있습니다
- 보조 출연자 수를 늘리고 줄이고, 어디 있는지 적습니다. 오프닝 블로킹 문장과 이 씬의 검사가 실시간으로 바뀝니다
- 설정화가 있으면 물건에 마우스를 올릴 때 그림의 해당 상자가 밝아져 그림과 대조할 수 있습니다
- 고친 내용은 브라우저에 저장되어 새로 고쳐도 남습니다. 「JSON 내보내기」로 고친 staging.json을 내려받아 `validate`에 그대로 넣을 수 있습니다

페이지의 알고리즘은 명령줄과 같은 것입니다. 끌어 놓기 위치, 평면의 점, 블로킹 문장, 검사 규칙을 모두 `stagingCore()`가 계산하고, 이 함수를 통째로 페이지에 넣습니다.

## 한국어 블로킹 문장

대본 지문 투로 씁니다. 사람 이름 뒤에 조사 대신 쉼표를 찍으므로 받침을 따질 필요가 없습니다.

> 민수, 긴 식탁 동쪽의 북쪽 끝 쪽에 앉아 서쪽을 향해 있다. 지아, 긴 식탁 동쪽의 북쪽 끝 쪽, 민수의 남쪽 옆에 앉아 서쪽을 향해 있다. 그 밖에 보조 출연자 3명이 긴 식탁 서쪽 남쪽 끝에 있고, 배경으로만 보인다.

씬 표기는 `1화 2씬`. 중국어·영어 문장은 원본과 똑같습니다.

## 파이프라인에서의 위치

```
novel-outline    → outline.json （인물 이름）
novel-art        → art.json     （장소 + 장소 설정화）
novel-script     → script.json  （씬마다 누가 나오고 어떻게 연기하나）
novel-staging    → staging.json （씬마다 오프닝에 누가 어디 있나）
novel-storyboard → storyboard.json
```

- `seed <script.json> --art <art.json> --outline <outline.json>`이 장소, 씬, 출연 인물을 결정적으로 미리 채웁니다
- novel-storyboard는 지금 staging.json을 자동으로 읽지 않습니다: `blocking` 명령이 씬마다 오프닝 블로킹 문장을 출력하면, 스토리보드 각 씬 첫 구간의 `blocking`에 적어 넣습니다

## 명령줄에서 바로 쓰기

```bash
node scripts/novel-staging.mjs seed script.json --art art.json --outline outline.json > staging.json
node scripts/novel-staging.mjs validate staging.json --script script.json --art art.json
node scripts/novel-staging.mjs checkup staging.json                 # 품질 게이트만
node scripts/novel-staging.mjs render staging.json > staging-report.html  # 기본 HTML 도구 보고서
node scripts/novel-staging.mjs render staging.json --lang zh > staging-report.html # 중국어 화면
node scripts/novel-staging.mjs render staging.json --lang en > staging-report.html # 영어 화면
node scripts/novel-staging.mjs render staging.json --md > staging.md # 필요할 때만 텍스트판
node scripts/novel-staging.mjs blocking staging.json                 # 씬마다 오프닝 블로킹 문장
```

함께 들어 있는 예시 데이터로 바로 해 보려면(예시는 중국어 데이터 `lang: "zh"`라 한국어 화면은 `--lang ko`):

```bash
node scripts/novel-staging.mjs validate examples/渡口-staging.json \
  --script references/test-fixtures/upstream/渡口-script.json \
  --art references/test-fixtures/upstream/渡口-art.json --lang ko
node scripts/novel-staging.mjs render examples/渡口-staging.json --lang ko > staging-report.html
node scripts/novel-staging.mjs blocking examples/渡口-staging.json --lang ko
```

## 파일

```
SKILL.md                 에이전트가 읽는 작업 흐름
scripts/
  novel-staging.mjs      seed / validate / checkup / blocking / render / slug
  selftest.mjs           단언 133개, 모델을 부르지 않음
references/
  schema.md              staging.json 구조 + 좌표계
  read-pass.md           설정화에서 물건을 판독하는 법(그림이 없을 때 추정하는 법)
  staging-pass.md        오프닝 배치를 잡는 법, 한 문장으로 고치는 법
  report-style.md        보고서와 끌기 캔버스의 디자인 규칙
  test-fixtures/upstream/  상류 예시의 사본, 자체 테스트 전용
examples/
  渡口-staging.json       『나루터(渡口)』 장소 세 곳, 아홉 씬의 오프닝 배치, 품질 게이트 모두 통과
assets/
  report.webp            보고서 스크린숏
```

## 자체 테스트

```bash
node scripts/selftest.mjs
```

단언 133개. 평면 기하 / 끌어 놓기 위치 / 블로킹 문장(한·중·영) / seed / 8개 게이트를 하나씩 뚫어 보기 / 렌더링(한·중·영 화면, 이스케이프, 그림 삽입)을 다루고, 페이지에 넣은 알고리즘 사본을 소스에서 따로 다시 만들어 대조합니다. 모델을 부르지 않고, 비용도 없고, 1초 안에 끝납니다. 스크립트를 고쳤으면 먼저 이것부터 돌리세요.

**macOS + Node에서만 실제로 확인했습니다.** 코드에 플랫폼 의존 호출은 없어 Linux나 더 낮은 Node 버전에서도 이론상 문제없지만, **확인하지는 않았습니다.**
