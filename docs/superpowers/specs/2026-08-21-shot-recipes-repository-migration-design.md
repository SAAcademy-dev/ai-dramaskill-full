# `shot-recipes` 창고 마이그레이션 설계

## 타겟

`shot-recipes`를 `shuohao-skills`에서 새로운 단편 비디오 제작 기술 웨어하우스로 마이그레이션
`shuohao-video-skills`. 새 창고는 현재 비공개로 유지되며 이후 스토리보드 작성, 편집, 사운드, 자막, 메시지 및 출판에 사용될 것입니다.
짧은 비디오 주변 기술을 위한 컨테이너입니다.

마이그레이션이 완료되면 `shot-recipes`의 신뢰할 수 있는 복사본이 하나만 남게 됩니다. 두 저장소 모두 독립적으로 설치, 테스트 및 유지 관리할 수 있습니다.

## 창고 및 디렉토리

새로운 지역 창고:

```text
/Users/wesley/workspace/shuohao-video-skills/
├── README.md
├── README.en.md
├── CHANGELOG.md
├── LICENSE
├── NOTICE
├── .gitignore
└── skills/
    └── shot-recipes/
```

새로운 GitHub 저장소: `eternityspring/shuohao-video-skills`, 가시성은 비공개입니다.

유지 `skills/shot-recipes/` 이 레이어는 스킬을 창고의 루트 디렉터리에 직접 배치하는 대신 나중에 동일한 창고에 추가할 수 있도록 합니다.
기타 단편 영상 제작 기술.

## 마이그레이션 범위

다음을 포함하여 현재 작업 공간에 있는 `skills/shot-recipes/`의 전체 스냅샷이 새 저장소로 이동되었습니다.

- 추적된 카드, 스크립트, 문서, 리소스 및 예시
- 1.1.0 업데이트는 현재 커밋되지 않았습니다.
- 새로 추가된 복합 거울 움직임, 카메라 위치 캐리어 및 속도 램프 카드와 중국어 및 영어 버전
- "해당 사람을 찾을 수 없습니다" JSON, Markdown 및 `examples/film/` 자료;
- CLI, 자체 테스트 및 `dolly-zoom` 카드에 대한 현재 수정 사항.

새 창고의 `CHANGELOG.md`에는 `shot-recipes`의 자체 역사적 항목이 포함되어 있지만 새로운 조립 라인 및 기타 기술은 포함되지 않습니다.
변화. 라이선스는 현재 저장소에서 Apache-2.0 `LICENSE` 및 `NOTICE`를 상속합니다.

루트 디렉터리의 `별도의 세그먼트 설명 파일`는 스킬에 속하지 않으며 마이그레이션되거나 제출되지 않습니다.

## 역사적 전략

클린 스냅샷 마이그레이션을 사용하고 이전 웨어하우스의 Git 기록을 이동하지 마세요. 그 이유는 기존 창고에 제출된 `shot-recipes`가 하나만 있기 때문입니다.
현재 주요 업데이트가 아직 커밋되지 않은 상태에서 커밋을 도입합니다. 새 저장소는 첫 번째 공식 버전으로 현재 완전하고 검증된 1.1.0 상태를 가지고 있습니다.
기록을 다시 쓰는 것보다 훨씬 명확합니다.

## 오래된 창고 청소

마이그레이션 및 확인이 성공한 후 `shuohao-skills`에서 `skills/shot-recipes/`를 삭제하고 동시에 정리합니다.

- 루트 디렉터리에는 `shot-recipes`가 중국어 및 영어 README 줄과 그림과 함께 내장 스킬로 표시됩니다.
- 이 디렉토리에만 서비스를 제공하는 루트 `.gitignore`의 규칙
- `shot-recipes` 1.1.0에 속하는 `CHANGELOG.md`의 문단은 현재 제출되지 않았으며 해당 문단이 새로운 창고로 이동되었습니다.
- `novel-storyboard` 문서의 원래 인접 디렉터리에 대한 내부 링크 및 예제 경로입니다.

`novel-storyboard`의 `--shots` 인터페이스는 모든 카드 카탈로그를 계속 수용하므로 기능 인터페이스는 변경되지 않습니다. 자체 테스트가 더 이상 읽히지 않습니다.
실제 기술이 제거되고 대신 구문 분석, 필수 구문 확인 및 오류 메시지를 처리하기 위해 최소한의 카드 고정 장치가 추가되어 이전 저장소가
새로운 창고에 의존하지 않고도 완전한 자체 테스트가 가능합니다.

기존 창고에 있는 '그런 사람 없음'의 변경 로그 내용과 다른 소설 '스킬'과 관련된 기타 미제출 파일은 그대로 유지되며 포함되지 않습니다.
이 마이그레이션이 제출되었습니다.

## 커밋 및 GitHub 프로세스

두 리포지토리 모두 `codex/` 접두사가 있는 마이그레이션 분기에서 작동하며 이 마이그레이션에 명확하게 속하는 단계 경로만 작동합니다.

새 창고:

1. 개인 GitHub 저장소를 생성하고 기본 분기를 초기화합니다.
2. `codex/import-shot-recipes` 지점에 완전히 새로운 창고 구조를 제출합니다.
3. 브랜치를 푸시하고 검토용 PR 초안을 생성합니다.

오래된 창고:

1. 현재 `codex/migrate-shot-recipes` 분기를 사용합니다.
2. 스킬 삭제, README 정리 및 `novel-storyboard` 디커플링을 제출합니다.
3. `별도의 세그먼트 설명 파일` 또는 기타 새로운 스킬 변경 사항을 혼합하지 않고 브랜치를 푸시하고 초안 PR을 만듭니다.

## 확인

새 저장소는 최소한 다음과 같이 실행됩니다.

```bash
node skills/shot-recipes/scripts/selftest.mjs
node skills/shot-recipes/scripts/shot-recipes.mjs lint
node skills/shot-recipes/scripts/shot-recipes.mjs check skills/shot-recipes/examples/vocab-reel.json
node skills/shot-recipes/scripts/shot-recipes.mjs check skills/shot-recipes/examples/no-such-person.json
```

이전 저장소는 최소한 다음과 같이 실행됩니다.

```bash
node skills/novel-storyboard/scripts/selftest.mjs
rg 'skills/shot-recipes|\.\./shot-recipes' README.md README.en.md skills
```

최종 확인:

- 새로운 GitHub 저장소는 실제로 비공개입니다.
- 새 창고의 작업 트리가 깨끗해졌고 마이그레이션 분기가 푸시되었습니다.
- 이전 웨어하우스 마이그레이션 제출에는 사용자가 수행한 관련 없는 변경 사항이 포함되어 있지 않습니다.
- 두 PR 초안 모두 입주와 퇴사의 경계를 명확하게 보여줄 수 있습니다.

## 실패와 회복

새 창고의 모든 테스트를 통과하고 성공적으로 푸시될 때까지 이전 창고 삭제가 제출되지 않습니다. 이전 저장소의 원본 콘텐츠는 마이그레이션 중에 Git 기록에 남아 있습니다.
파일 이동이나 확인에 실패하더라도 `main`에서 복구할 수 있습니다. 사용자의 기존 커밋되지 않은 콘텐츠가 숨김, 재설정 또는 체크아웃을 통과하지 못합니다.
다시 작성하세요.
