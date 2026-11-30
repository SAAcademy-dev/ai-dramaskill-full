[![한국어](https://img.shields.io/badge/%ED%95%9C%EA%B5%AD%EC%96%B4-8b1a1a?style=for-the-badge)](README.ko.md)
[![中文](https://img.shields.io/badge/%E4%B8%AD%E6%96%87-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.md)
[![English](https://img.shields.io/badge/English-f2e3e3?style=for-the-badge&labelColor=f2e3e3&color=b07070)](README.en.md)

# novel-art

AI 숏드라마의 **미술 설정집**을 만듭니다: 장면 + 서사 소품. 전제는 하나입니다: **이건 AI 생성이지 실사 촬영이 아닙니다** — 로케이션 헌팅도, 세트 제작도, 소품 구매도 없습니다. 환경과 소품은 수십 번 생성돼도 똑같이 나와야 하는 자산입니다. 결과물은 세트 목록이 아니라 일관성 방안입니다.

**장면 층**:

- **설계 의도** — 이 공간이 어느 장면을 위해 존재하는지. 평면도 설명이 아닙니다
- **일관성 앵커**(장면당 3–5개) — 생성할 때마다 반드시 나오는 식별 가능한 특징(덧댄 배 지붕, 부러진 일곱 번째 잔교 널). 관객은 이걸로 장소를 알아보고, QC는 이걸로 생성된 숏이 흔들렸는지 대조합니다
- **조명 시간대 변형** — AI에서 시간대 변경은 **조명을 다시 치는 게 아니라 다시 생성하는 것**. 상태마다 완전한 영어 프롬프트로 적습니다
- **변형 메커니즘** — `variantOf` + `changes`로 파생 장면을 원본 장면에 걸고, 이미지를 만들 때 원본 장면 결과물을 참조 이미지로 쓰라고 프롬프트에 명시합니다

**소품 층**(**서사 소품**만: 클로즈업이 있고, 여러 회차에 나오고, 이야기를 싣는 것, 보통 3–8개):

- **극적 기능** — 가죽 트렁크는 작품 전체의 서스펜스, 낡은 벼루는 폭로의 실물 — 먼저 극 중에서 무엇을 하는지 말합니다
- **상태 변형** — 닫힘/열림, 숨김/펼침: 소품에는 상태 곡선이 있고, 상태마다 참조 이미지 한 장
- **크기 기준** — 휴대급/탁상급/가구급(원래 값 `手持级`/`桌面级`/`家具级`), 영어 구절을 프롬프트에 못 박습니다 — AI가 손에 드는 소품을 가구 크기로 그리는 건 흔한 사고입니다
- **흰 배경·손 없음** — 소품 이미지는 여러 숏에 합성되므로 순백 배경으로 누끼가 가능해야 합니다. 소품을 든 손이 가장 흔한 오염입니다

장면 진열 소품은 장면 앵커가, 일회성 손 소품은 숏 단위 프롬프트가 해결합니다 — 둘 다 따로 자산을 만들지 않습니다.

`art.json` + Markdown + 더블클릭으로 열리는 `art-report.html`을 만듭니다. 보고서 화면은 기본이 한국어이고, render에 `--lang zh` / `--lang en`을 붙이면 중국어 / 영어 화면으로 나옵니다(또는 art.json 최상위에 `"lang": "en"`, `--lang`이 우선). 품질 게이트 라벨도 화면 언어를 따르고(임계값은 그대로), 데이터 내용은 원문 그대로 둡니다.

![art-report.html](assets/report.webp)

## 품질 게이트: 10개, 전부 코드

저장소의 다른 스킬과 같은 원칙: **체크리스트를 모델의 자율에 맡기는 건 믿을 수 없습니다.**

| 게이트 | 규칙 |
| --- | --- |
| 일관성 앵커 | 3–5개(장면과 소품 같은 규칙) |
| 조명 상태 | 장면마다 ≥1, 영어 프롬프트로 작성 |
| **무인** | 네거티브 프롬프트에서 사람 금지(장면과 소품 모두 검사) |
| 프롬프트 언어 | 전부 영어(한글 포함 CJK가 섞이면 막힘) |
| 프롬프트에 캐릭터 이름 없음 | `validate --cast cast.json`일 때만 검사, 안 주면 **건너뛴다고 분명히 말함** |
| 변형 참조 완전 | `variantOf`가 존재하는 장면을 가리키고 `changes`가 있음 |
| **소품 상태** | ≥1, 영어 프롬프트로 작성 |
| **소품 크기** | scale 열거값에 대응하는 영어 구절이 프롬프트에 반드시 있음 |
| **소품 손 없음** | 네거티브 프롬프트에서 hands/fingers 금지 |
| **소품 흰 배경** | 설정화에 반드시 pure white background |

자체 테스트에는 게이트마다 **뚫리는 경우**가 있어, 실제로 막는다는 걸 증명합니다.

## 다른 두 스킬과의 이어달리기

```
novel-outline    → outline.json （무엇: 구조와 회차）
novel-characters → cast.json    （누구: 인물 자산）
novel-art        → art.json     （어디 + 손에 든 것: 미술 자산）
```

- `seed <outline.json>`이 장면과 소품 두 목록을 결정적으로 미리 채우고, 등장 회차와 싣는 사이다 포인트까지 함께 옮겨 옵니다. 개요에 `props`가 없으면 소품은 비워 두고 모델이 `prop-pass.md`를 따라 원문에서 추출합니다
- `validate --cast <cast.json>`이 인물 표로 프롬프트에 캐릭터 이름이 섞였는지 검사합니다

## 명령줄에서 바로 사용하기

```bash
node scripts/novel-art.mjs seed outline.json > art.json      # 개요에서 장면 골격 미리 채우기
node scripts/novel-art.mjs validate art.json --cast cast.json
node scripts/novel-art.mjs checkup art.json                  # 품질 게이트만 실행
node scripts/novel-art.mjs render art.json --html            # 보고서(화면 기본 한국어)
node scripts/novel-art.mjs render art.json --html --lang zh  # 중국어 화면 보고서
node scripts/novel-art.mjs render art.json --html --lang en  # 영어 화면 보고서
```

CLI 출력과 검증 메시지는 한국어입니다. 내장되지 않은 언어 코드를 주면 경고를 출력하고 한국어로 렌더링합니다.

## 설정화 레이아웃 규격

**이 스킬은 이미지를 만들지 않습니다.** 결과물은 `image.sheet` — 이미지 모델에게 주는 완전한 레이아웃 지시입니다. 이미지는 다운스트림에서 만들고,
거기서 모델, 화풍, 화면 비율을 고릅니다. 이 층에서는 셋 중 어느 것도 답할 수 없습니다.

장면과 소품마다 하나씩, 레이아웃은 모두 **메인 뷰 큰 그림 + 하단과 우측의 L자형 디테일 테두리**: 장면 디테일 칸에는 앵커 클로즈업,
소품 디테일 칸에는 앵커 클로즈업 + 다른 상태 + 측면. 장면은 **무인**, 소품은 여기에 **손 없음, 순백 배경**.
변형 장면의 지시에는 원본 장면 결과물을 참조 이미지로 쓰라고 명시합니다. 전체 규격은 `references/sheet.md`.

## 파일

```
SKILL.md                 에이전트가 읽는 워크플로
scripts/
  novel-art.mjs          seed / validate / checkup / render / slug
  selftest.mjs           단언 175개, 모델 호출 없음
references/
  schema.md              art.json 구조 + 하드 규칙
  scene-pass.md          장면 설정 채우는 법(AI 숏드라마의 사고방식)
  prop-pass.md           서사 소품 고르는 법과 채우는 법
  sheet.md               설정화 레이아웃 규격
  report-style.md        보고서 디자인 약속
examples/
  渡口-art.json           《渡口》 장면 3개 + 소품 2개 예시(중국어 데이터), 모든 품질 게이트 통과
assets/
  report.webp            보고서 스크린숏
```

## 자체 테스트

```bash
node scripts/selftest.mjs
```

단언 175개, seed / 게이트 10개 하나씩 뚫기 / 렌더링(한·중·영 화면) / 내보내기를 다룹니다. 모델을 부르지 않고, 크레딧을 쓰지 않고, 1초 안에 끝납니다. 스크립트를 고쳤으면 먼저 이걸 돌립니다.

**macOS + Node 22/24에서만 실제로 확인했습니다.** 플랫폼에 따른 호출은 없어 Linux나 더 낮은 Node 버전에서도 이론상 문제없지만, **확인하지는 않았습니다.**
