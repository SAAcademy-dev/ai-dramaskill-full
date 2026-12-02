# novel-characters

[English](README.en.md)

소설에서 등장인물을 찾고 별칭을 정리해 인물 설정집을 만듭니다. 인물 카드에는 관계와 변화, 원문 근거, 이미지와 음성 생성 프롬프트가 들어갑니다. 검토용 HTML에서는 인물을 검색하고 관계도와 설정화를 볼 수 있습니다.

```bash
node scripts/novel-characters.mjs chunk book.txt work
node scripts/novel-characters.mjs merge work
node scripts/novel-characters.mjs assemble work --source "작품명" --lang ko --summary work/summary.txt --out cast.json
node scripts/novel-characters.mjs validate cast.json book.txt
node scripts/novel-characters.mjs render cast.json --html > report.html
```

`chunk`와 `merge` 사이에는 각 원문 구간에서 인물을 조사합니다. `assemble` 전에 병합 후보를 확인하고 인물별 `card-*.json`과 줄거리 요약을 작성합니다. 각색 개요가 있다면 `seed outline.json`으로 인물 목록과 비중을 가져올 수 있습니다. 단계별 작업은 [스킬 지시서](SKILL.md)를 따릅니다.

보고서는 한국어, 영어, 일본어 화면을 지원합니다. 다른 언어는 `ui-template <언어 코드>`로 만든 화면 문구를 번역해 `cast.json`의 `ui`에 넣습니다. 인용은 원문 그대로 유지하고 이미지·TTS 프롬프트는 영어로 작성합니다.

생성한 인물 설정화는 `images/<slug>-sheet.png`에 두거나 `--images <폴더>`로 지정합니다. 예제는 `examples/나루터.txt`와 `examples/나루터-cast.json`입니다. 자체 테스트는 `node scripts/selftest.mjs`로 실행합니다.
