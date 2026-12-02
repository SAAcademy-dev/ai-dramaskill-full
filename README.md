# AI 드라마 스킬

소설을 AI 숏드라마 제작에 필요한 자료로 바꾸는 에이전트 스킬 모음입니다. 각색 개요부터 인물·미술 설정, 대본, 씬 배치, 콘티까지 만들 수 있습니다. 캐릭터 참조 이미지 스킬은 창작 인물에도 독립적으로 사용할 수 있습니다.

## 바로 시작하기

1. **이미지까지 만들려면 Codex**에서 저장소 폴더를 여세요. **Claude Code**에서도 대본·콘티·이미지 프롬프트를 만들 수 있습니다. 사용 중인 이미지 서비스에서 만든 PNG를 가져와 제작을 이어갈 수 있습니다.
2. **대본을 보내고 제작 경로를 선택하세요.** Google Flow 또는 Higgsfield를 대본과 함께 지정하면 바로 진행합니다. 참조 영상으로 제작하거나 모델·캐릭터를 지정하려면 [공용 프롬프트](WORKFLOW.md#복사해서-쓰는-프롬프트)를 이용하세요.
3. 모델을 골라야 하거나 직접 만든 파일이 필요할 때 안내된 **다음에 할 일** 한 가지만 따라 하세요. 제작 도중 채팅을 바꿨다면 같은 폴더에서 **“이 작품 이어서 만들어줘”**라고 하세요. 모든 클립이 준비되면 번호순으로 합친 `final.mp4`를 받습니다.

[사용자용 워크플로우](WORKFLOW.md) · [다른 작품의 캐릭터 재사용](WORKFLOW.md#다른-작품의-캐릭터-재사용) · [이미지 일괄 생성과 모델 연결](MEDIA_MODELS.md)

## 제작 흐름

```mermaid
flowchart TD
    novel[소설 원문] --> outline[각색 개요]
    outline --> characters[인물 설정]
    outline --> art[미술 설정]
    outline --> script[대본]
    characters <--> art
    art <--> script
    script <--> characters
    characters -. 인물 설명 .-> refs[캐릭터 참조 이미지]
    art --> staging[씬 시작 배치]
    script --> staging
    staging --> storyboard[콘티]
    refs -. 참조 이미지 .-> storyboard
    storyboard --> production[영상 제작 패키지]
```

| 스킬 | 만드는 것 |
| --- | --- |
| [novel-outline](skills/novel-outline/README.md) | 각색 방향, 인물표, 사이다 포인트, 회차별 줄거리, 에셋 목록 |
| [novel-characters](skills/novel-characters/README.md) | 인물 프로필, 관계도, 설정화 및 음성 생성 프롬프트 |
| [character-refs](skills/character-refs/README.md) | 정면 전신 기준 이미지와 얼굴·측면·후면·세부 참조 이미지 |
| [novel-art](skills/novel-art/README.md) | 장소·소품 설정, 일관성 기준, 조명·상태 변형, 설정화 프롬프트 |
| [novel-script](skills/novel-script/README.md) | 씬과 비트로 구성한 회차별 대본, 러닝타임 추정, 인물별 대사집 |
| [novel-staging](skills/novel-staging/README.md) | 씬이 시작될 때 인물이 있는 자리와 방향, 편집 가능한 평면도 |
| [novel-storyboard](skills/novel-storyboard/README.md) | 세그먼트별 컷, 키프레임 프롬프트, H3·Seedance 제작 패키지 |

인물 소개, 줄거리, 대사, 장면 설명과 보고서는 기본적으로 한국어입니다. 영어 화면은 `--lang en`으로 선택할 수 있습니다. 이미지·TTS 프롬프트와 H3 기본 프롬프트는 영어로 작성합니다. 원문을 인용할 때는 원래 언어와 문장을 유지합니다.

## 선택 설치

Node.js 18 이상과 스킬을 실행할 수 있는 에이전트 환경이 필요합니다. 별도 npm 패키지 설치는 필요하지 않습니다.

```bash
git clone https://github.com/yunho0000/ai-dramaskill.git
cd ai-dramaskill
./scripts/install.sh
```

설치 스크립트는 Claude Code와 Codex의 스킬 폴더를 찾아 심볼릭 링크를 만듭니다. 저장소를 옮기면 새 위치에서 설치 스크립트를 다시 실행하세요. 다른 에이전트에서는 스킬 폴더를 통째로 복사하거나 `SKILL.md`를 읽게 하면 됩니다.

```bash
./scripts/install.sh novel-characters   # 스킬 하나만 설치
./scripts/install.sh --claude           # Claude Code에만 설치
./scripts/install.sh --uninstall        # 심볼릭 링크 제거
```

`character-refs`에서 이미지를 생성하려면 ComfyUI, Codex의 이미지 생성 기능, OpenAI 이미지 API, 사용자 지정 명령 중 하나를 설정합니다.

## 통합 보고서

각색 개요, 인물 설정, 미술 설정, 대본, 콘티의 보고서를 한 페이지로 열 수 있습니다.

```bash
node scripts/report.mjs --from "<프로젝트 폴더>" --out report.html
```

## 자체 테스트

```bash
for f in skills/*/scripts/selftest.mjs; do node "$f" || exit; done
node scripts/report-selftest.mjs
```

자체 테스트는 모델을 호출하지 않습니다.

## 라이선스

[Apache License 2.0](LICENSE) · [저작권 고지](NOTICE)
