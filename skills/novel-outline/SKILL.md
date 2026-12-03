---
name: novel-outline
version: 2.0.0
description: |
  소설을 숏드라마 개요로 각색합니다. 각색 설명, 인물표, 사이다 포인트, 회차별 시놉시스와 에셋 목록을 작성합니다.
allowed-tools:
  - Read
  - Write
  - Bash
  - Task
  - Glob
triggers:
  - novel-outline
  - 각색 개요
  - 각색 아웃라인
  - 숏드라마 아웃라인
  - 아웃라인 진단
  - 소설 숏드라마 각색
  - adaptation outline
metadata:
  license: Apache-2.0
  requires:
    bins:
      - node          # >= 18, 표준 라이브러리만 사용, npm 의존성 없음
  runtimes:
    - claude-code
    - codex
---

# 숏드라마 각색 개요

`{baseDir}`은 이 파일이 있는 폴더입니다. 각색 설명, 인물표, 사이다 포인트, 회차별 시놉시스와 에셋 목록을 만듭니다.

Windows PowerShell 5.1에서 아래 출력 예시를 사용할 때는 먼저 같은 창에서 `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)`를 실행해 한글을 보존하세요.

## 1. 입력과 목표

총 회차 수와 장르를 확인합니다. 회당 러닝타임은 사용자가 지정했을 때만 기록합니다. 기본 각색 방식은 `core`입니다. 원작 충실형은 `faithful`, 설정 차용은 `borrow`입니다. 남기고 싶은 인물·장면이 있으면 `params.preferences`에 기록합니다.

사용자가 지정한 장, 목차와 소개글, 권별 요약 순으로 활용합니다. 본문을 붙여 넣었다면 검증과 인용을 위해 텍스트 파일에 저장합니다. 입력이 길면 아래 명령으로 나눈 뒤 [권별 요약](references/volume-pass.md)을 작성합니다. `truncated: true`면 읽지 못한 부분을 알립니다.

```bash
node {baseDir}/scripts/novel-outline.mjs chunk book.txt work
```

장 제목이 있으면 기본 15장씩 나눕니다. `--per-volume`으로 조정할 수 있습니다. 보고서와 작업 데이터의 출력 위치는 사용자가 지정한 곳을 우선합니다.

## 2. 각색 골격 확정

[골격 작성 기준](references/outline-pass.md)에 따라 유지·삭제·병합과 그 이유, 주연진 변경, 장소, 사이다 포인트와 소품을 정리합니다. 이미 인물 설정집이 있으면 참고합니다. `protagonist`·`major`는 `lead`, `supporting`은 `support`, `minor`는 `functional`에 대응합니다.

주연진은 1–5명, 주요 조연과 기능 배역은 각각 최대 10명입니다. 주 장소 상한은 회차 수에 따라 5–15곳으로 계산합니다. 필요한 조정은 `params.thresholds`에 적습니다. 사이다 포인트의 기본 최대 간격은 3화입니다.

```bash
node {baseDir}/scripts/novel-outline.mjs validate work/outline.json --stage beats
```

빠른 골격에서 삭제한 줄거리, 병합한 인물, 주요 사이다 포인트의 위치를 확인받습니다. 피드백을 반영한 뒤 같은 검증을 다시 실행합니다. 핵심 결정의 `evidence`에는 원문 구절을 그대로 옮깁니다.

## 3. 회차별 시놉시스와 검증

[회차 작성 기준](references/episode-pass.md)에 따라 10화 이내의 배치로 쓴 뒤 회차 번호순으로 합칩니다. `episodes`에서 인물, 장소, 소품 ID를 참조하고 필요한 생성 난점을 표시합니다. [데이터 스키마](references/schema.md)를 확인하며 작성합니다.

```bash
node {baseDir}/scripts/novel-outline.mjs validate outline.json --stage full
node {baseDir}/scripts/novel-outline.mjs render outline.json --md > outline.md
node {baseDir}/scripts/novel-outline.mjs render outline.json --html > outline-report.html
```

위반을 수정한 뒤 다시 검증합니다. 에셋 목록은 회차별 참조에서 계산합니다. 기존 개요의 상태만 진단하려면 `checkup`을 사용합니다. 결과를 전달할 때 JSON과 보고서 경로, 회차 수와 핵심 각색 결정을 함께 알립니다.

예제는 `examples/나루터-outline.json`이며 모델 호출 없는 자체 테스트는 `node {baseDir}/scripts/selftest.mjs`로 실행합니다.
