# novel-art

[English](README.en.md)

AI 숏드라마에서 장소와 소품이 여러 컷에 걸쳐 같은 모습으로 나오도록 미술 설정집을 만듭니다. 결과물은 `art.json`, Markdown, 검토용 HTML 보고서입니다. 이미지 생성 단계에서 사용할 영어 프롬프트도 포함합니다.

- **장면**에는 설계 의도, 일관성 앵커 3–5개, 실제로 쓰는 조명 상태, 메인 뷰와 설정화 프롬프트를 적습니다.
- **변형 장면**은 `variantOf`와 `changes`로 원본 장면과 연결합니다. 이미지를 생성할 때 원본 설정화를 참조합니다.
- **서사 소품**에는 극적 기능, 상태 변형, 크기와 일관성 앵커를 적습니다. 설정화는 순백 배경에 사람과 손이 없는 구도로 지시합니다.

```bash
node scripts/novel-art.mjs seed outline.json > art.json
node scripts/novel-art.mjs validate art.json --cast cast.json
node scripts/novel-art.mjs checkup art.json
node scripts/novel-art.mjs render art.json --html > art-report.html
```

`seed`는 개요의 장소, 등장 회차, 서사 소품을 가져옵니다. 개요에 소품 목록이 없으면 원문에서 클로즈업으로 반복 등장하고 서사에 영향을 주는 소품을 찾습니다. `--cast`를 지정하면 프롬프트에 인물 이름이 들어갔는지도 검사합니다.

보고서는 기본적으로 한국어입니다. 영어 UI는 `--lang en`으로 선택합니다. 생성한 설정화는 `images/<slug>-sheet.png`에 두거나 `render --images <폴더>`로 위치를 지정합니다. 설정화 구도는 [설정화 규격](references/sheet.md)을 따릅니다.

`examples/나루터-art.json`에는 장소 세 곳과 소품 두 개의 설정이 들어 있습니다. 자체 테스트는 `node scripts/selftest.mjs`로 실행합니다.
