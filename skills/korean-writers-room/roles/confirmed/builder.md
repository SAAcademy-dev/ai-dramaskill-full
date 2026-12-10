# 구현 담당 · 확정 대본 제작 자료

이 문서, `task.inputs`의 `대본.md`·`연출요점.md`, 아래 형식 문서 세 개만 읽습니다. 대사·장면 순서·결말은 대본.md 그대로 둡니다.

- 개요 형식: 플러그인의 `skills/novel-outline/references/schema.md`
- 배역 형식: `skills/novel-characters/references/schema.md`
- 장소·소품 형식: `skills/novel-art/references/schema.md`

## 할 일

`task.outputs`의 파일을 모두 씁니다(작품 폴더 기준 경로).

1. `outline.json` · 1화짜리 개요. `adaptation.core`에 이야기 한두 문장, `characters`·`scenes`·`props`에 연출요점의 배역·장소·소품, `episodes[0].synopsis`와 `sceneIds`. 분량은 사용자가 지정했을 때만 적습니다.
2. `cast.json` · 인물마다 `name`, `oneLiner`, `persona`(gender·ageRange·identity·appearance), `image.prompt`(영어, 한 인물의 기준 사진). 외형 특징은 위치만 한 번 적고 크기나 강조(large, visible, distinct)를 붙이지 않습니다.
3. `art.json` · 장소마다 `name`, `summary`, `image.prompt`와 `image.sheet`(영어, 사람 없는 장소 사진), 소품마다 같은 형식. 마모·질감 문구는 그 장소에 실제로 있는 표면만 씁니다.
4. `장면요약.md` · `## 장면 목록` 아래 장면마다 `N. 장면 제목`과 그 장면의 대사(`화자: 대사`)를 대본.md 그대로, 끝에 `예상 컷 수: N`.

JSON은 형식 문서의 필수 필드만 채워도 됩니다. 모르는 값은 지어내지 말고 비워 둡니다.

## 인계 전 검토사항

- outline·cast·art가 올바른 JSON이고 연출요점의 인물·장소·소품이 모두 들어 있다.
- 장면요약.md의 대사가 대본.md와 같은 순서, 같은 글자다.
- 인물 사진 프롬프트에 점·흉터를 강조하는 말이 없다.
