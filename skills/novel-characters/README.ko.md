[![한국어](https://img.shields.io/badge/%ED%95%9C%EA%B5%AD%EC%96%B4-8b1a1a?style=for-the-badge)](README.ko.md)
[![中文](https://img.shields.io/badge/%E4%B8%AD%E6%96%87-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.md)
[![English](https://img.shields.io/badge/English-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.en.md)

# novel-characters

소설이나 단편을 넣으면, 인물마다 완전한 설정을 내놓습니다:

- **등장인물표** — 누가 나오는지, 주인공인지 단역인지. 장마다 다른 호칭을 한 사람으로 병합합니다
- **인물상** — 성별, 나이, 신분, 외모, 성품, 동기, 캐릭터 아크, 관계망. 항목마다 **원문 그대로의 인용**이 붙습니다
- **외형 프롬프트** — 이미지 프롬프트(영어 + 한국어 대조) + 네거티브 프롬프트 + 태그. Midjourney / SD / GPT-Image 에 바로 넣을 수 있습니다. 화풍은 프롬프트에 쓰지 않고, 이미지를 만들 때 호출 측이 배치 전체에 붙입니다
- **음색 프롬프트** — 음색, 음높이, 말 속도, 억양, 감정(한국어 항목) + 영어 voice-design 프롬프트. Qwen3-TTS / ElevenLabs Voice Design 에 바로 넣을 수 있습니다
- **캐릭터 설정화 레이아웃 지시** — **인물당 한 줄**: 16:9 를 세 구역으로, 왼쪽 약 34% 는 증명사진식 흉상(얼굴 기준), 오른쪽 위는 전신 삼면도, 오른쪽 아래는 핵심 디테일 클로즈업 줄. 누끼 따기 좋은 흰 배경. **이 스킬은 이미지를 만들지 않고**, 이 지시문을 넘겨줍니다
- **관계도** — 보고서 안의 전체 보기: 누가 누구와 어떤 관계인지 한눈에. 인물 위에 마우스를 올리면 그의 관계가 모두 밝아지고, 클릭하면 그 인물 상세로 갑니다

`cast.json` + Markdown + 더블클릭으로 열리는 `report.html` 을 만듭니다.

**보고서 언어를 지정할 수 있고**, 기본은 한국어입니다:

```
/novel-characters ./book.txt --lang zh
/novel-characters ./book.txt --lang en
/novel-characters ./book.txt --lang ja
```

**한국어 / 中文 / English / 日本語** 네 벌의 화면 문구가 내장되어 있습니다. **다른 언어도 똑같이 지원합니다** — 스킬이 그 자리에서 화면 문구를 목표 언어로 번역해 `cast.json` 의 `ui` 필드에 저장하고, 렌더링할 때 합칩니다. 그래서 프랑스어, 스페인어로도 영어 화면이 드러나지 않는 완전한 보고서가 나옵니다.

번역을 직접 준비하려면:

```bash
node scripts/novel-characters.mjs ui-template fr   # 번역할 골격 출력
```

![report.html](assets/report.webp)

캐릭터 설정화(내장 예제 《渡口》의 沈知微):

![캐릭터 설정화](assets/sheet.jpg)

## 업스트림

파이프라인에서 **아웃라인은 인물의 업스트림**입니다:

```
novel-outline    → outline.json （무엇: 구조와 회차 구성, 누가 들어가고 빠지는지）
novel-characters → cast.json    （누구: 인물 자산）
```

`outline.json` 이 있으면 `seed` 로 시작합니다 — 그 `characters` 블록이 이미 인물 명단을 확정해 두었습니다:

```bash
node scripts/novel-characters.mjs seed outline.json > seed.json
```

옮겨 오는 것은 아웃라인이 결정한 사실(인물 코드, 이름, 등급, 인물 줄기, 원작의 누구를 합친 인물인지)이고, 비워 두는 것은 이 단계에서 해야 할 설계(별명, 인물상, 외형 프롬프트, 음색 프롬프트)입니다. `tier` 는 `importance` 로 매핑됩니다: `lead` → protagonist, `support` → supporting, `functional` → minor.

**아웃라인이 정한 등급을 이 단계에서 뒤집지 마세요.** 틀렸다고 생각되면 아웃라인으로 돌아가 고칩니다. 주인공 그룹 안에서는 세분해도 됩니다 — `lead` 는 「남녀 주인공 + 주요 악역」 한 묶음이라 seed 는 모두 protagonist 로 주고, `seedNote` 의 포지션을 보고 주인공이 아닌 인물을 major 로 바꿉니다.

**`outline.json` 이 없어도 그대로 돌아갑니다.** 이 스킬은 아웃라인에 의존하지 않습니다 — seed 를 건너뛰고 소설을 바로 넣으면 원문에서 직접 등장인물표를 뽑습니다.

## 사용법

설치는 [저장소 루트 README](../../README.md)를 보세요. 설치한 뒤:

```
/novel-characters ./내소설.txt
```

또는 「이 책의 등장인물 좀 정리해 줘」라고 말하고 경로를 주면 됩니다.

### 보고서 언어

기본은 한국어입니다. `--lang` 을 쓰거나 「영어로」「中文으로」라고 말하면 됩니다:

```
/novel-characters ./book.txt --lang en
/novel-characters ./book.txt --lang zh
```

언어를 따르지 않는 것이 두 가지 있습니다: **이미지와 TTS 프롬프트는 언제나 영어**(엔진이 영어에서 가장 안정적), **원문 인용은 언제나 원문 언어**(번역하면 증거가 아님).

## 보고서 모양

세 단 작업대: 상단 바에 검색, 왼쪽 패널에 줄거리 요약 + 비중순 인물 목록, 메인에는 한 번에 한 인물.

**관계도**는 왼쪽 패널 맨 위에 있고 인물 상세와 배타적입니다. 간선은 각 인물의 `relationships` 에서 바로 나오므로 모델을 다시 돌릴 필요가 없습니다:

- **이름 + 별명**으로 연결 — 老周 의 관계에 「老伯」라고 써 있어도 같은 노드로 이어집니다
- 같은 두 사람에 대한 단방향 기술 두 개는 간선 하나로 합치고, 양쪽 설명을 모두 남깁니다
- 현 위에 관계 라벨을 표시(6자까지, 전문은 마우스 툴팁과 오른쪽 관계 표에). 간선이 많으면 엉키므로
  ≤ 14 개면 기본 표시, 더 많으면 기본으로 접고 상단에 스위치
- 인물 위에 마우스를 올리면 그의 관계선이 모두 밝아지고, 관계 표의 한 줄 위에 올리면 그 선만 밝아지며, 클릭하면 그 인물로 갑니다

원형 배치는 Node 에서 계산해 인라인 SVG 로 바로 써 넣으므로 **라이브러리를 하나도 쓰지 않습니다** — report.html 은 언제나 오프라인에서 더블클릭으로 열리는 단일 파일입니다.

### JSON 내보내기

상단 바의 「JSON 내보내기」가 내려받는 것은 **`cast.json` 그 모양 그대로**이며, 별도 형식이 아닙니다:

```json
{ "source": "…", "lang": "ko", "summary": "…", "characters": [ … ] }
```

그래서 외부 도구로 고친 뒤 **바로 `render` 에 다시 넣어 보고서를 다시 만들 수** 있고, `validate` 도 통과합니다. 캐릭터 카드의 `sheetImage` 도 함께 나가서 어느 이미지가 누구의 것인지 알 수 있습니다 — 이미지는 다운스트림이 만들고, `render --images <디렉터리>` 로 이미지 디렉터리를 지정하면 가져옵니다(지정하지 않으면 cast.json 옆의 `images/` 를 찾음).

데이터는 `<script type="application/json">` 으로 보고서에 내장되어 있고, 내보내기는 그것을 Blob 으로 감싸 내려받을 뿐 **네트워크 요청을 하나도 보내지 않습니다.**

## 작동 방식

긴 텍스트를 한 번에 컨텍스트에 넣으면 인물을 놓치므로 두 패스로 나눕니다:

**1차 패스 · 스캔**(저렴)
문단 단위로 4만 자씩 겹치는 청크로 나누고, 청크마다 병렬로 「인물 이름 + 별명 + 그 청크의 구체적 묘사 + 원문 그대로의 인용」을 뽑습니다. 겹치게 나누는 것은 경계에 걸린 인물을 양쪽에서 다 볼 수 있게 하려는 것입니다.

**병합**
이름과 별명으로 색인을 만들어, `陆行远` / `陆` / `姑娘` 처럼 청크마다 다른 호칭을 한 사람으로 합칩니다. 정확 일치로 안 되는 것(「陆」과 「陆行远」은 공통 키가 없음)은 스크립트가 이름 포함 관계로 `mergeCandidates` 동일 인물 후보를 나열하고, 모델이 검토해 merges.json 으로 쓰면 결정적으로 병합됩니다. 등장한 청크 수를 비중 가중치로 삼아 정렬합니다.

**2차 패스 · 카드 생성**
비중이 가장 큰 N명(**기본 30명**)만, 병합된 묘사 전체를 넣어 완전한 캐릭터 카드를 한 번에 만듭니다. 같은 배치 인물들은 서로의 이름을 알고 있어 외모와 목소리가 겹치지 않게 합니다. 민족, 시대, 지역은 원문에서 추론해 이미지 프롬프트에 박아 둡니다 — **보고서 언어를 따르지 않으므로**, 보고서를 한국어로 낸다고 민국 시기의 늙은 뱃사공이 한국인으로 그려지지 않습니다.

**검증**(건너뛸 수 없음)
강제 규칙을 모두 스크립트가 결정적으로 검사하며, 모델의 자각에 기대지 않습니다:

| 규칙 | 이유 |
| --- | --- |
| `evidence` 는 반드시 원문 **그대로 연속된** 구절 | 지어내기 방지. 「그가 말했다」로 끊긴 대사는 이어 붙일 수 없음 |
| 이미지 프롬프트에 **인물 이름 금지** | 이미지 모델은 이름에 편향이 매우 심해서 기억 속 인물을 그림 |
| 필드 **언어 분담** | 사람용 필드는 `--lang` 을 따르고 이미지·TTS 프롬프트는 언제나 영어. 모델이 새어 나감. `ko` 에서 음색 항목을 영어로 쓰면 걸림 |
| 구조 + 열거값 | `importance` 는 네 값만 허용 |

이 규칙들은 머릿속에서 정한 것이 아니라, 모델 출력이 실제로 어겼다가 검증 스크립트에 그 자리에서 잡히면서 세워진 것입니다.

## 명령줄로 직접 쓰기

스크립트 자체는 에이전트 없이도 돌아가고, 두 번의 모델 패스만 모델이 필요합니다:

```bash
node scripts/novel-characters.mjs seed outline.json              # 아웃라인이 있으면 등장인물표 골격을 미리 채움
node scripts/novel-characters.mjs chunk book.txt /tmp/wk        # 청크 분할
node scripts/novel-characters.mjs merge /tmp/wk                 # roster-*.json 병합, 동일 인물 후보 포함
node scripts/novel-characters.mjs merge /tmp/wk --apply m.json   # 검토한 병합 반영
node scripts/novel-characters.mjs assemble /tmp/wk --source 작품명 # card-*.json 을 cast.json 으로, 같은 등급은 비중순
node scripts/novel-characters.mjs validate cast.json book.txt   # 검증
node scripts/novel-characters.mjs render cast.json --html       # report.html 출력
node scripts/novel-characters.mjs slug "胡二爷"                  # 안전한 파일 이름
```

## 한계

- 1회 최대 24개 청크(순수 커버리지 약 93만 자). 넘으면 `truncated` 를 분명히 보고하고 **조용히 자르지 않습니다**
- 사람용 필드는 `--lang` 을 따르고(기본 한국어), 이미지와 TTS 프롬프트는 **언제나 영어**입니다. 그 엔진들은 영어에서 가장 안정적이고, 보고서 언어와는 관계가 없습니다
- 기본으로 비중이 가장 큰 30명을 골라 한 명당 완전한 카드 한 장을 만듭니다. 더 적게 원하면 숫자를 주거나 주요 인물만 달라고 하면 됩니다
- **화풍은 프롬프트에 들어가지 않습니다**: 이미지를 만드는 순간 다운스트림이 배치 전체 프롬프트 앞에 붙이는 한 겹입니다. 예전에는 화풍을 프롬프트마다 박아 두어 흔들림을 어느 정도 눌렀지만, 화풍을 바꾸려면 하나씩 고쳐야 했고 그때 고른 화풍과 정면으로 부딪쳤습니다. 같은 배치 인물의 일관성도 그래서 다운스트림의 몫입니다. `references/sheet.md` 참고

## 파일

```
SKILL.md                 에이전트가 읽는 작업 흐름
scripts/
  novel-characters.mjs   chunk / merge / assemble / validate / render / slug
  selftest.mjs           375개 단언, 모델 호출 없음
references/
  roster-pass.md         1차 패스: 인물 스캔
  profile-pass.md        2차 패스: 캐릭터 카드 생성(강제 규칙 8개)
  schema.md              캐릭터 카드 구조 + 필드별 언어
  sheet.md               캐릭터 설정화 레이아웃 규격
  report-style.md        report.html 디자인 규약
examples/
  渡口.txt                내장 중국어 단편, 인물 4명
  渡口-cast.json          산출물이자 검증 자체 점검 픽스처(lang: zh)
  渡口-cast.md            렌더링 결과, 품질 기준
```

`examples/渡口.txt` 에서 행상(货郎)은 처음부터 끝까지 별명으로만, 뱃사공은 「老伯」로만 불립니다 — 별명 병합을 검증하려고 일부러 그렇게 썼습니다. 예제 데이터는 테스트 픽스처라 중국어 그대로 둡니다.

## 자체 테스트

```bash
node scripts/selftest.mjs
```

375개 단언으로 분할 / 별명 병합 / 합성 / 다국어(한국어 기본 + zh/en/ja) / 검증 / 렌더링을 다룹니다. 모델을 부르지 않고 크레딧도 쓰지 않으며 1초면 끝납니다. 스크립트를 고쳤으면 먼저 이것을 돌리세요.

**macOS + Node 24 에서만 실측했습니다.** 코드에 플랫폼 의존 호출은 없어 Linux 와 낮은 버전 Node 에서도 이론상 문제없지만 **검증하지는 않았습니다.**
