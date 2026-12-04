# AI 숏드라마 제작 키트

아이디어 한 줄, 소설, 대본, 참고 영상 중 하나로 **숏드라마 한 편**을 만들 수 있습니다. Codex나 Claude Code에서 촬영 대본과 장면별 콘티, 등장인물 이미지를 준비합니다. Higgsfield에서 장면을 영상으로 만든 뒤, 컷을 편집하고 화면과 소리를 확인해 최종 영상(MP4)을 완성합니다.

## 바로 시작하기

수강생은 [플러그인 설치와 복사해서 쓰는 명령](docs/plugin-install.md)을 열고 Codex 또는 Claude Code 중 사용하는 환경의 명령을 붙여넣으세요. 설치한 뒤 작업을 저장할 폴더를 열고 새 세션에서 시작합니다.

대본을 첨부하거나 붙여넣고 아래 문장을 채팅에 보냅니다.

```text
AI 숏드라마 제작 키트로 이 대본을 영상까지 만들어줘.
```

참고 영상으로 시작하려면 영상 한 개를 첨부한 뒤 아래 문장을 보냅니다.

```text
AI 숏드라마 제작 키트로 이 영상을 참고해 숏드라마를 만들어줘.
```

같은 작품을 이어갈 때는 기존 작업 폴더에서 아래 문장을 보냅니다.

```text
AI 숏드라마 제작 키트로 이 작품을 이어서 만들어줘.
```

영상은 **Higgsfield Short Drama**에서 만듭니다. 대본만 필요하면 **“이 대본만 정리해줘”**라고 보내세요. [Higgsfield Short Drama 열기](https://higgsfield.ai/short-drama)

[사용자용 워크플로우](WORKFLOW.md) · [다른 작품의 캐릭터 재사용](WORKFLOW.md#다른-작품의-캐릭터-재사용) · [이미지 일괄 생성과 모델 연결](MEDIA_MODELS.md)

## 플러그인 버전별 업데이트 내역

Codex와 Claude Code용 제작 키트의 최신 버전은 **0.1.3**입니다.

- **0.1.3 · 참고 영상 접수와 최종 검수** — 기존 작품에 받은 클립이 새 참고 영상으로 접수되는 경우를 줄였습니다. 확인되지 않은 발화는 제작용 대본에 옮기지 않습니다. 처음부터 끝까지 검은 합본에는 수정이 필요하다고 안내합니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/42b5acf65a4c5a8ccc023816fbf8ab15f6356877)
- **0.1.2 · 제작 지침 자동 불러오기** — 새 세션에서 제작 지침을 불러옵니다. “이 대본으로 영상 만들어줘”라고 요청하거나 파일을 첨부하는 방식으로 같은 제작 흐름을 시작할 수 있습니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f9f155954b0cd76ef8421d68ec4d336ba36b11bb)
- **0.1.1 · Codex에서 기준 이미지 준비** — 영상 제작을 요청하면 기존 사진을 재사용합니다. 이미지 도구를 쓸 수 있으면 빠진 인물·장소·소품 이미지를 만들고, 도구가 없으면 필요한 사진과 프롬프트를 안내합니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f17bed7c2f6e438610eb36a9363adac1fe1fc84f)
- **0.1.0 · 플러그인 첫 배포** — Codex와 Claude Code에서 제작 키트를 설치할 수 있게 했습니다. 대본이나 참고 영상으로 새 작품을 시작하고, 같은 작품 폴더에서 이어갈 수 있습니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f6fc8b05e850c087a69d9b00e73b43905d4f155c)

기존 사용자는 [업데이트 명령](docs/plugin-install.md#업데이트)을 실행한 뒤 작품 폴더에서 새 채팅을 열어 이어갈 수 있습니다.

## 편집 문법

[편집 문법 인수인계](skills/novel-storyboard/references/editing-grammar.md)는 콘티·생성 지시·합본 검수에 공통으로 적용합니다. 40초에 고정하지 않고 정보와 감정이 전달되면 전환하며, 여백 정리와 필요한 배속으로 리듬을 만듭니다. 최종 출력은 전체 프레임과 음성을 확인합니다. 전체 저장소 ZIP과 개별 `novel-storyboard` 스킬 설치에 이 문서가 포함됩니다.

## 제작 흐름

**대본·참고 영상 → 기준 이미지 준비 → Higgsfield에 사진 등록 → 촬영 대본·콘티 → 영상 생성 → 합본과 검수** 순서로 진행합니다. Codex와 Claude Code는 한 단계를 마칠 때마다 완료한 작업과 다음 작업을 알려줍니다. [수업에서 Higgsfield를 쓰는 이유와 컷 확인 방법](WORKFLOW.md#수업에서-higgsfield를-쓰는-이유)

```mermaid
flowchart TD
    subgraph prep["Codex 또는 Claude Code · 공통 준비"]
    start["작품 폴더 열기"] --> input{"시작 자료"}
    input -->|소설 또는 줄거리| adapt["각색 개요 · 사건과 결말 정리"]
    input -->|확정 대본| keep["대사·사건 순서·결말 보존"]
    input -->|참고 영상 파일 또는 링크| ref["컷별 행동·대사·카메라 확인<br/>얼굴 교체 지시와 유지할 연출 기록"]
    adapt --> outline["회차별 줄거리와 장면 목록"]
    keep --> outline
    ref --> outline
    outline --> cast["인물 설정 · 얼굴·의상·말투"]
    outline --> art["미술 설정 · 장소·조명·소품"]
    cast --> refs["기존 참조 이미지 재사용 · 필요한 인물·장소·소품 PNG 생성"]
    art --> refs
    refs --> register["Higgsfield Cast &amp; World · 같은 작품에 사진 등록<br/>대본이 먼저 필요하면 Upload your script에 확정 원문 첨부"]
    register --> script["촬영 대본 · 장면별 행동과 대사"]
    script --> staging["씬 시작 배치 · 인물 위치·시선·동선"]
    staging --> board["컷별 콘티 · 구도·카메라·행동·대사"]
    board --> pack["원문 대사와 컷 순서 검증"]
    end
    subgraph higgs["Higgsfield Short Drama · 회차 제작"]
    hfKit["Codex / Claude Code · 업로드 대본과 설정표 준비<br/>script.txt · cast-world.md · checklist.md"]
    hfKit --> upload["같은 프로젝트 · Upload your script<br/>편집본과 새 생성본을 비교해 선택한 파일 첨부"]
    upload --> analyze["Analyze script · 표시된 분석 비용 확인<br/>작품 비율·스타일로 회차 분석"]
    analyze --> hfCast["Cast & World · 등록한 배우 사진 대조<br/>추가 참조 시트의 준비 비용 확인<br/>준비가 끝나면 Continue to episodes"]
    hfCast --> plan["Plan episode · 계획 비용 확인<br/>첫 컷부터 대사와 행동 대조"]
    plan --> history{"이 회차에서 이미 접수한 컷이 있나요?"}
    history -->|모두 미접수| gen["기본 720p와 총 크레딧 확인<br/>Generate all 한 번"]
    history -->|일부 접수| resume["기존 작업을 조회하고<br/>미접수로 확인된 컷만 생성"]
    history -->|상태 불명| lookup["같은 계정의 History에서 작업 확인"]
    lookup --> history
    resume --> check
    gen --> check{"확인표의 대사·행동·목소리와 맞나요?"}
    check -->|수정 필요| fix["History · 해당 컷 결과와 재생성 비용 확인"]
    fix --> check
    check -->|모든 클립 Ready| exportZip["Export → Download ZIP · 받은 ZIP을 채팅에 넣기"]
    end
    pack --> hfKit
    exportZip --> finalVideo["Codex / Claude Code · 컷을 콘티 순서대로 합치기<br/>화면과 소리를 검수한 final.mp4 전달"]
    style prep fill:#f3f6fd,stroke:#537198,color:#14283e
    style higgs fill:#faf1fd,stroke:#81578f,color:#42264c
```

영상은 기본 **720p**로 만듭니다. 다른 화질을 원하면 처음에 “1080p로 만들어 줘”처럼 알려 주세요. Higgsfield에서는 “이어서 만들어 줘”라고 하면 에이전트가 같은 회차의 접수 내역부터 확인합니다. [Higgsfield에서 한 회차 만들기와 이어 만들기](WORKFLOW.md#higgsfield에서-한-회차-만들기와-이어-만들기)

개별 클립으로 받은 회차는 에이전트가 편집 길이와 순서를 확인한 뒤 FFmpeg로 합쳐 작품 폴더에 `final.mp4`로 저장합니다.

완성본의 재생 시간을 콘티와 대조하고, 목표 분량을 지정한 작품은 그 시간도 확인합니다. 대사·입 모양·빠진 컷과 장면 연결은 실제로 재생해 확인합니다. [편집과 최종 검수 방법](WORKFLOW.md#작품별-제작-지시와-최종-검수)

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
