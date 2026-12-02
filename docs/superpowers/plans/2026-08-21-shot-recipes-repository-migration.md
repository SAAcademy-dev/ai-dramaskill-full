# 숏 레시피 저장소 분리 작업 계획

이 문서는 2026년 8월 21일에 작성한 이전 작업 기록입니다. 현재 콘티 스킬은 선택적으로 카드 폴더를 읽으며 자체 테스트에는 저장소 안의 카드만 사용합니다.

## 1. 이전 대상 확정

- 두 작업 트리의 상태를 확인합니다. 커밋되지 않은 작업은 누가 무엇을 수정했는지 확인한 뒤 보존합니다.
- `skills/shot-recipes/`의 카드, 문서, 스크립트와 예제를 스냅샷에 포함합니다. 생성된 `gallery*.html`, 운영체제 임시 파일, 별도 초안은 제외합니다.
- 릴리스 1.1.0에 해당하는 숏 레시피 변경 이력과 `LICENSE`, `NOTICE`를 함께 준비합니다.

## 2. 별도 저장소에서 확인

새 비공개 저장소의 작업 브랜치에 `skills/shot-recipes/`를 만들고 준비한 스냅샷을 복사합니다. 파일 목록을 대조하고 아래 명령을 실행한 뒤 이전 결과를 검토합니다.

```bash
node skills/shot-recipes/scripts/selftest.mjs
node skills/shot-recipes/scripts/shot-recipes.mjs lint
node skills/shot-recipes/scripts/shot-recipes.mjs check skills/shot-recipes/examples/vocab-reel.json
node skills/shot-recipes/scripts/shot-recipes.mjs check skills/shot-recipes/examples/no-such-person.json
```

## 3. 콘티 자체 테스트를 독립시킴

`skills/novel-storyboard/references/test-fixtures/shot-recipes/`에 카드 세 장을 둡니다. 단일 컷과 복수 컷, 필수 문구 검사, 연속 컷 검사, 리포트 표시를 확인합니다. 테스트가 읽는 기본 위치와 실패 메시지를 새 자료에 맞춥니다.

```bash
node skills/novel-storyboard/scripts/selftest.mjs
```

## 4. 기존 저장소 정리

이전 결과를 확인한 뒤 기존 작업 브랜치에서 숏 레시피 본체, 관련 소개 영역, 전용 무시 규칙을 정리합니다. 인접 폴더를 전제로 한 예제를 `--shots <카드 폴더>` 사용법으로 바꿉니다.

## 5. 검토

- 새 저장소의 작업 트리와 이전 파일을 확인합니다.
- 기존 저장소에서 콘티 자체 테스트를 다시 실행합니다.
- 두 브랜치의 차이에 이전 작업과 관련된 파일만 포함됐는지 검토합니다.
- 새 저장소의 검증이 끝난 뒤 기존 저장소의 정리 변경을 반영합니다.
