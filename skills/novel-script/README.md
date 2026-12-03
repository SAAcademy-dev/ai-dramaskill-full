# novel-script

[English](README.en.md)

각색 개요를 회차별 대본으로 발전시킵니다. 씬마다 행동과 대사를 비트 단위로 기록하고, 러닝타임과 대사 길이를 검사합니다. 완성한 대본은 이후 배치와 콘티의 기준이 됩니다.

```bash
node scripts/novel-script.mjs seed outline.json --eps 1-3 > script.json
node scripts/novel-script.mjs validate script.json --outline outline.json --art art.json
node scripts/novel-script.mjs checkup script.json --outline outline.json --art art.json
node scripts/novel-script.mjs render script.json --html --outline outline.json --art art.json --cast cast.json > script-report.html
```

`seed`가 개요에 지정된 목표 시간, 도입과 결말, 인물·장소 후보를 가져옵니다. [대본 생성 프롬프트](references/generation-prompt.md)로 씬별 행동과 대사를 작성합니다. 도입이 나타나는 비트는 `hookBeat`로 지정합니다.

대사는 공백 제외 초당 7.15자(기준 속도의 1.1배)로 추정합니다. 독립 행동은 비트마다 화면에 남길 `seconds`를 적습니다. 생략한 행동은 작품의 `params.actionSeconds`를 따르며 기본값은 1초입니다. 말하면서 하는 동작은 대사 시간에 포함합니다. 대사 한 줄은 공백 제외 50자 이내이며, 목표가 있을 때만 회차 추정 시간을 목표의 ±15% 범위와 대조합니다.

보고서에는 회차별 대본, 러닝타임 막대, 씬 목록, 인물별 대사집과 검증 결과가 들어갑니다. `--cast`를 주면 인물별 TTS 프롬프트도 표시합니다. 영어 화면은 `--lang en`으로 고릅니다.

`examples/나루터-script.json`에 6화 분량의 예제가 있습니다. 자체 테스트는 `node scripts/selftest.mjs`로 실행합니다.
