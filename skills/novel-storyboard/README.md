# novel-storyboard

[English](README.en.md)

회차별 대본을 생성 가능한 세그먼트와 컷으로 나눕니다. 컷마다 키프레임과 참조 이미지 목록을 정하고, 세그먼트마다 H3·Seedance 영상 프롬프트를 준비합니다.

```bash
node scripts/novel-storyboard.mjs seed script.json --eps 1 --aspect 16:9 > storyboard.json
node scripts/novel-storyboard.mjs validate storyboard.json --script script.json --outline outline.json --cast cast.json
node scripts/novel-storyboard.mjs render storyboard.json --html --script script.json --outline outline.json --art art.json > storyboard-report.html
node scripts/novel-storyboard.mjs export storyboard.json --script script.json
node scripts/novel-storyboard.mjs export storyboard.json --script script.json --protocol seedance
```

[콘티 생성 프롬프트](references/generation-prompt.md)로 각 컷에서 보여 줄 행동과 전환점을 정한 뒤 생성 구간을 묶습니다. 대본 비트는 순서대로 한 번씩 맡기고, 씬 배치는 첫 세그먼트에 옮깁니다. 가로 화면은 `16:9`, 세로 화면은 `9:16`을 지정합니다.

H3의 본문은 기본적으로 영어이며 `promptLang: 'ko'`로 바꿀 수 있습니다. 정렬 문장과 컷 시점은 컷 길이와 일치해야 합니다. 한국어 대사는 `<d>[Korean] …</d>`에 원문대로 넣습니다. Seedance는 컷별 `shot`과 구도 필드, 대사와 참조 이미지를 조합해 한국어 프롬프트를 만듭니다.

## 보고서와 검증

HTML 보고서에서 컷 길이, 키프레임 프롬프트, 영상 프롬프트, 생성 배치와 대사 정렬을 확인합니다. 영어 보고서는 `--lang en`으로 선택합니다. 생성한 키프레임 폴더는 `--frames <폴더>`로 지정하며, 파일은 `<세그먼트 ID>/f<컷 순번>.png` 형식을 따릅니다. 장소 설정화 위치는 `--images <폴더>`로 지정합니다.

`checkup`은 게이트별 결과를 보여 줍니다. `validate`와 `checkup`은 기본적으로 결과를 `.gates.jsonl`에 기록합니다. `stats`에서 반복되는 실패를 확인합니다. 이번 실행 결과를 기록하지 않으려면 `--no-log`를 씁니다.

숏 레시피를 사용할 때는 컷의 `recipe`에 카드 ID를 쓰고 `--shots <카드 폴더>`로 검증합니다. 필수 문구와 연속 컷 수는 검사하고 권장 구도와 다른 부분은 보고서에서 안내합니다.

`examples/나루터-storyboard.json`의 1화는 10세그먼트, 34컷입니다. 자체 테스트는 `node scripts/selftest.mjs`로 실행합니다.
