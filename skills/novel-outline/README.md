# novel-outline

[English](README.en.md)

소설을 숏드라마 각색 개요로 정리합니다. 각색 설명, 인물표, 사이다 포인트, 회차별 시놉시스, 에셋 목록이 한 세트입니다. 핵심 각색 결정에는 원문 근거를 인용합니다.

1. 목표 회차 수, 회당 러닝타임, 장르와 각색 방향을 정합니다. `faithful`은 원작에 충실하게, `core`는 핵심 사건 위주로, `borrow`는 설정을 빌려 각색합니다.
2. 원문을 읽고 긴 소설은 권별로 요약합니다. 유지할 사건, 삭제할 줄거리, 병합할 인물을 정합니다.
3. 사용자가 큰 방향을 확인하면 사이다 포인트와 서사 소품을 확정하고 회차별 시놉시스를 씁니다.
4. 검증을 통과한 `outline.json`으로 보고서를 만듭니다. 에셋 목록은 회차별 장면·인물·소품 참조에서 계산합니다.

```bash
node scripts/novel-outline.mjs validate outline.json --stage full
node scripts/novel-outline.mjs checkup outline.json
node scripts/novel-outline.mjs assets outline.json
node scripts/novel-outline.mjs render outline.json --html > outline-report.html
```

검증은 작성 단계에 따라 `skeleton`, `beats`, `full` 중 하나를 선택합니다. 영어 화면은 `render --lang en`으로 선택합니다. 필드 형식은 [outline.json 스키마](references/schema.md)를 따릅니다.

`examples/나루터-outline.json`에 6화 분량의 예제가 있습니다. 자체 테스트는 `node scripts/selftest.mjs`로 실행합니다.
