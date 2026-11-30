<div align="center">

# shuohao-skills 한국어판

**AI 숏드라마 제작을 위한 에이전트 스킬 모음 — 한국어 기본**

한국어 | [English](README.md) | [中文](README.zh.md)

</div>

> 원본: [eternityspring/shuohao-skills](https://github.com/eternityspring/shuohao-skills) (Apache 2.0). 이 포크는 작업 지시서, 검증 메시지, 리포트 화면을 **한국어 기본**으로 바꿨습니다. 중국어(`--lang zh`)와 영어(`--lang en`)도 그대로 쓸 수 있습니다. 공통 한국어화 규칙은 [KO_CONVENTIONS.md](KO_CONVENTIONS.md)에 있습니다.

## 스킬

소설을 촬영 가능한 자료로 바꿉니다: 인물 바이블, 각색 아웃라인, 장소·소품 바이블, 대본, 오프닝 동선, 스토리보드. **제작 단계 여섯 개 + 독립형 캐릭터 참조 이미지 생성 하나, 모두 일곱 개**입니다.

```mermaid
flowchart TD
    novel[원작 소설] --> outline[novel-outline]
    outline --> characters[novel-characters]
    outline --> art[novel-art]
    outline --> script[novel-script]
    characters <--> art
    art <--> script
    script <--> characters
    characters -. 인물 설정 .-> refs[character-refs]
    art --> staging[novel-staging]
    script --> staging
    staging -->|오프닝 동선 복사| storyboard[novel-storyboard]
    refs -. 참조 이미지 .-> storyboard
    storyboard --> production[영상 제작 패키지]
```

| 스킬 | 하는 일 |
| --- | --- |
| [**novel-outline**](skills/novel-outline/README.ko.md) | 소설을 숏드라마 아웃라인 5종(각색 노트, 인물, 비트, 회차별 줄거리, 에셋 목록)으로 각색. 품질 게이트 14개를 스크립트로 검사 |
| [**novel-characters**](skills/novel-characters/README.ko.md) | 아웃라인의 인물을 인물 바이블로: 프로필, 디자인 프롬프트, 음성 프롬프트, 설정화 |
| [**character-refs**](skills/character-refs/README.ko.md) | 어떤 이야기의 인물이든 참조 이미지를 **실제로 생성**. 정면 전신 기준 이미지를 먼저 만들고 나머지 각도는 그것만 참조 |
| [**novel-art**](skills/novel-art/README.ko.md) | 장소·소품 미술 바이블: 일관성 기준, 조명·상태 변형, 크기 기준, 인물 없는 배경판. 게이트 10개 |
| [**novel-script**](skills/novel-script/README.ko.md) | 씬 + 비트 흐름 대본, 낭독 속도로 회차 길이 추정(한국어 6.5음절/초), 첫 3비트 훅 검사, TTS용 인물별 대사집. 게이트 10개 |
| [**novel-staging**](skills/novel-staging/README.ko.md) | 대본과 장소 이미지로 씬 시작 위치(자리, 방향, 등장 여부, 엑스트라)를 계획. 끌어서 고치는 평면도 리포트. 게이트 8개 |
| [**novel-storyboard**](skills/novel-storyboard/README.ko.md) | 세그먼트(≤15초) → 컷(2–5초) → 키프레임, MiniMax H3 / Seedance 제작 패키지. 게이트 18개 |

## 언어 규칙 요약

- **사람이 읽는 내용**(인물 소개, 줄거리, 대사, 장면 설명, 리포트 화면)은 한국어
- **생성용 프롬프트**(이미지·TTS·영상 프롬프트)는 원본 설계대로 영어 — 생성 엔진이 영어에서 가장 안정적입니다
- **원문 인용**은 원문 언어 그대로
- `--lang zh` / `--lang en`으로 원래 중국어·영어 화면도 그대로 사용 가능

## 설치

```bash
./scripts/install.sh
```

Claude Code(`~/.claude/skills`)와 codex(`~/.codex/skills`)를 감지해 각 스킬을 **심볼릭 링크**로 연결합니다. 그래서 이 폴더를 옮기거나 지우면 링크가 끊깁니다.

```bash
./scripts/install.sh novel-characters   # 스킬 하나만
./scripts/install.sh --claude           # Claude Code에만
./scripts/install.sh --uninstall        # 링크 제거
```

설치 후 Claude Code에서 예를 들어 이렇게 요청하면 됩니다.

```
/novel-outline ./내소설.txt
/novel-characters ./내소설.txt
```

## 필요한 것

| | 필수? | 설명 |
| --- | --- | --- |
| **Node** | 예 | 18 이상. npm 의존성 없음 |
| **모델 사용량** | 예 | 현재 세션의 사용량을 씀. API 키 불필요 |
| **이미지 모델** | character-refs만 | ComfyUI(Qwen Image), codex 이미지 생성, OpenAI API 키(GPT Image 2), 직접 지정한 명령 중 하나 |

## 통합 리포트

다섯 단계(아웃라인, 인물, 미술, 대본, 스토리보드)의 리포트를 한 페이지로 합칩니다.

```bash
node scripts/report.mjs --from <데모 폴더> --out report.html
```

## 자체 테스트

```bash
for f in skills/*/scripts/selftest.mjs; do node "$f"; done
node scripts/report-selftest.mjs
```

모델을 부르지 않고 1초 안팎이면 끝납니다.

## 라이선스

[Apache 2.0](LICENSE) — 원저작자 eternityspring. 한국어화 변경은 이 포크에서 이뤄졌습니다.
