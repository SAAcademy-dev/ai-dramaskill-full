# novel-staging

[English](README.en.md)

대본과 장소 설정을 바탕으로 씬 첫 순간의 인물 배치를 만듭니다. 인물마다 어느 물건 곁에 있는지, 앉았는지 섰는지, 어느 쪽을 향하는지 정합니다. 늦게 등장하는 인물과 보조 출연자도 구분합니다.

| 결과물 | 용도 |
| --- | --- |
| `staging.json` | 작업 데이터. 검증, 보고서 재생성, 다음 단계 인계에 사용합니다. |
| `staging-report.html` | 인물 위치와 방향을 평면도에서 편집하고 JSON으로 내보냅니다. |
| `staging.md` | 필요할 때 생성하는 텍스트 보고서입니다. |

## 실행

```bash
node scripts/novel-staging.mjs seed script.json --art art.json --outline outline.json > staging.json
node scripts/novel-staging.mjs validate staging.json --script script.json --art art.json
node scripts/novel-staging.mjs render staging.json > staging-report.html
node scripts/novel-staging.mjs blocking staging.json
```

`script.json`이 필수입니다. `art.json`은 장소 이름과 설정을, `outline.json`은 인물 이름을 보완합니다. 보고서는 `images/<장소 slug>-sheet.png`를 찾습니다. 다른 폴더에 있는 설정화는 `--images <폴더>`로 지정합니다.

HTML 보고서는 브라우저에서 열 수 있습니다. 인물을 끌어 옮기고, 자세와 방향을 선택한 뒤 **JSON 내보내기**로 저장합니다. 수정한 파일로 검증을 다시 실행합니다. 영어 보고서와 배치 문장은 `--lang en`으로, Markdown 보고서는 `render staging.json --md`로 생성합니다.

`blocking`이 출력한 문장은 해당 씬의 첫 콘티 세그먼트 `blocking` 필드에 옮깁니다. 씬이 시작된 뒤의 움직임은 콘티에서 정합니다.

한국어 예제 `examples/나루터-staging.json`에는 세 장소와 아홉 씬의 배치가 들어 있습니다. 자체 테스트는 `node scripts/selftest.mjs`로 실행합니다.
