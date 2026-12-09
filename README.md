# AI 숏드라마 제작 키트

아이디어 한 줄, 소설, 대본, 참고 영상 중 하나로 **숏드라마 한 편**을 만들 수 있습니다. Codex에서 촬영 대본과 장면별 콘티, 등장인물 이미지를 준비합니다. Higgsfield에서 장면을 영상으로 만든 뒤, 컷을 편집하고 화면과 소리를 확인해 최종 영상(MP4)을 완성합니다.

## 바로 시작하기

수강생은 [조직 저장소 기준 Codex 플러그인 설치 안내](docs/plugin-install.md#첫-설치)의 명령을 한 줄씩 실행하세요. 설치한 뒤 작업을 저장할 폴더를 열고 새 세션에서 시작합니다.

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

대본 분석·인물 설정·콘티는 Codex에서 진행합니다. 컷별 영상은 **Higgsfield Create Video**에서 만듭니다. 대본만 필요하면 **“이 대본만 정리해줘”**라고 보내세요. [Higgsfield Create Video 열기](https://higgsfield.ai/ai/video)

[사용자용 워크플로우](WORKFLOW.md) · [다른 작품의 캐릭터 재사용](WORKFLOW.md#다른-작품의-캐릭터-재사용) · [이미지 일괄 생성과 모델 연결](MEDIA_MODELS.md)

## 플러그인 버전별 업데이트 내역

Codex용 제작 키트의 최신 버전은 **0.1.13**입니다.

- **0.1.13 · 대본 접수와 다음 행동 안내** · 대사만 붙여넣거나 대본 파일로 시작하는 요청을 인식합니다. 개요를 먼저 저장했어도 진행 중인 하위 작업부터 재개하고, 제작 답변의 마지막 줄에 다음 행동을 안내합니다.

- **0.1.12 · 스킬 자동 선택** · 스킬 이름 없이 자연어로 제작, 부분 수정, 검수를 요청할 수 있습니다. 플러그인을 활성화한 모든 프로젝트에 적용됩니다.
- **0.1.11 · 연속 장면 생성과 검수** · 승인한 컷 입력과 실제 앞 프레임을 생성 경로에 연결하고 보행·소품·갈등 근거를 담당별로 확인합니다.
- **0.1.10 · 연속 대화의 컷 연결** · 컷별 첫 화면과 시선을 생성 프롬프트로 전달합니다. 합본 전에 경계 양쪽 화면에서 인물의 거리와 얼굴 가림을 대조합니다.

- **0.1.9 · 상황 전환과 배경음악** · 대본에서 상황이 바뀌는 지점을 편집 효과와 다음 첫 화면까지 연결합니다. 배경음악은 요청한 구간에만 넣습니다.

- **0.1.8 · 대본만 새로 제작** · “대본만 재사용하고 처음부터 만들어 줘”라고 하면 이전 사진·설정·생성 한도를 가져오지 않고 새 폴더에서 작가, 감독, 구현 담당이 차례로 작업합니다. 배역 소개와 실제 발화를 구분하고 Higgsfield의 생성 전후 검수 기준을 맞췄습니다. [제작 기준](docs/production-feedback.md) · [업데이트](docs/plugin-install.md#업데이트)

- **0.1.7 · 작가실과 Higgsfield MCP** · 플러그인에 공식 MCP 서버 설정을 포함합니다. 상위 세션은 작가·감독·구현 담당을 독립된 하위 세션으로 호출하고 승인 판본과 질문을 인계합니다. [계정 연결](docs/plugin-install.md#higgsfield-계정-연결) · [작가실 사용법](docs/korean-writers-room.md#역할별-파일-인계)

- **0.1.6 · 조직 저장소 배포와 투명 PNG 합성** · SAAcademy-dev 조직 저장소에서 플러그인을 설치하고 업데이트할 수 있습니다. 대화·상황 자막과 카톡 문구를 투명 PNG로 만들어 원하는 구간에 합성합니다. [설치 안내](docs/plugin-install.md) · [투명 PNG 합성](WORKFLOW.md#자막과-카톡을-투명-png로-합성하기)

- **0.1.5 · Codex 후반 편집** — 기존 영상이나 자동 제작 합본에 실제 발화 기준 자막, 지정 시각의 효과음, 배경음악을 로컬에서 넣습니다. [자막과 소리 편집](WORKFLOW.md#합본에-자막효과음배경음악-넣기)

- **0.1.4 · 자동 제작과 다음 작업 안내** — Codex에서 대본·배역·콘티를 준비하고 승인한 크레딧 한도 안에서 Higgsfield 개별 컷 생성과 합본을 이어갑니다. 새 제작이나 재개 답변의 마지막 줄에 ‘다음에 할 일’이 빠지면 플러그인이 한 번 보완을 요청합니다. [자동 제작 방식](WORKFLOW.md#자동-제작-모드)

- **0.1.3 · 참고 영상 접수와 최종 검수** — 기존 작품에 받은 클립이 새 참고 영상으로 접수되는 경우를 줄였습니다. 확인되지 않은 발화는 제작용 대본에 옮기지 않습니다. 처음부터 끝까지 검은 합본에는 수정이 필요하다고 안내합니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/42b5acf65a4c5a8ccc023816fbf8ab15f6356877)
- **0.1.2 · 제작 지침 자동 불러오기** — 새 세션에서 제작 지침을 불러옵니다. “이 대본으로 영상 만들어줘”라고 요청하거나 파일을 첨부하는 방식으로 같은 제작 흐름을 시작할 수 있습니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f9f155954b0cd76ef8421d68ec4d336ba36b11bb)
- **0.1.1 · Codex에서 기준 이미지 준비** — 영상 제작을 요청하면 기존 사진을 재사용합니다. 이미지 도구를 쓸 수 있으면 빠진 인물·장소·소품 이미지를 만들고, 도구가 없으면 필요한 사진과 프롬프트를 안내합니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f17bed7c2f6e438610eb36a9363adac1fe1fc84f)
- **0.1.0 · 플러그인 첫 배포** — 제작 키트를 플러그인으로 배포하기 시작했습니다. 대본이나 참고 영상으로 새 작품을 시작하고, 같은 작품 폴더에서 이어갈 수 있습니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f6fc8b05e850c087a69d9b00e73b43905d4f155c)

개인 저장소에서 설치한 사용자는 [조직 저장소로 전환](docs/plugin-install.md#기존-설치를-조직-저장소로-전환)하세요. 전환 이후에는 [업데이트 명령](docs/plugin-install.md#업데이트)을 실행하고 작품 폴더에서 새 채팅을 열면 됩니다.

## 편집 문법

[편집 문법 인수인계](skills/novel-storyboard/references/editing-grammar.md)는 콘티·생성 지시·합본 검수에 공통으로 적용합니다. 40초에 고정하지 않고 정보와 감정이 전달되면 전환하며, 여백 정리와 필요한 배속으로 리듬을 만듭니다. 최종 출력은 전체 프레임과 음성을 확인합니다. 전체 저장소 ZIP과 개별 `novel-storyboard` 스킬 설치에 이 문서가 포함됩니다.

## 제작 흐름

**대본·참고 영상 → 캐릭터·장소 설정 → 기준 이미지 준비 → 촬영 대본·콘티 → 영상 생성 → 합본과 검수** 순서로 진행합니다. Codex는 한 단계를 마칠 때마다 완료한 작업과 다음 작업을 알려줍니다. [수업에서 Higgsfield를 쓰는 이유와 컷 확인 방법](WORKFLOW.md#수업에서-higgsfield를-쓰는-이유)

```mermaid
flowchart TD
    subgraph prep["Codex · 공통 준비"]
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
    refs --> script["촬영 대본 · 장면별 행동과 대사"]
    script --> staging["씬 시작 배치 · 인물 위치·시선·동선"]
    staging --> board["컷별 콘티 · 구도·카메라·행동·대사"]
    board --> pack["원문과 콘티 대조 · 컷별 프롬프트와 참조 사진 목록"]
    end
    subgraph higgs["Higgsfield Create Video · 컷 생성"]
    history{"같은 계정의 Assets에 접수한 컷이 있나요?"}
    history -->|모두 미접수| gen["컷별 프롬프트와 참조 이미지 입력<br/>기본 720p · 크레딧 확인 후 한 컷씩 생성"]
    history -->|일부 접수| resume["기존 작업을 조회하고<br/>미접수로 확인된 컷만 한 컷씩 생성"]
    history -->|상태 불명| lookup["같은 계정의 History에서 작업 확인"]
    lookup --> history
    resume --> check
    gen --> check{"확인표의 대사·행동·목소리와 맞나요?"}
    check -->|수정 필요| fix["History · 해당 컷 결과와 재생성 비용 확인"]
    fix --> check
    check -->|모든 클립 Ready| exportZip["개별 MP4 저장 · 01.mp4, 02.mp4<br/>ZIP으로 받은 경우 Episode clips 사용"]
    end
    pack --> history
    exportZip --> finalVideo["Codex · 콘티 순서대로 합본<br/>자막·효과음·배경음악 편집과 final.mp4 검수"]
    style prep fill:#f3f6fd,stroke:#537198,color:#14283e
    style higgs fill:#faf1fd,stroke:#81578f,color:#42264c
```

영상은 기본 **720p**로 만듭니다. 다른 화질을 원하면 처음에 “1080p로 만들어 줘”처럼 알려 주세요. Higgsfield에서는 “이어서 만들어 줘”라고 하면 에이전트가 같은 회차의 접수 내역부터 확인합니다. [Higgsfield에서 한 회차 만들기와 이어 만들기](WORKFLOW.md#higgsfield에서-한-회차-만들기와-이어-만들기)

에이전트는 개별 클립의 편집 길이와 순서를 확인한 뒤 FFmpeg로 합쳐 작품 폴더에 `final.mp4`로 저장합니다.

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

Node.js 18 이상과 Codex가 필요합니다. 별도 npm 패키지 설치는 필요하지 않습니다.

```bash
git clone https://github.com/SAAcademy-dev/ai-dramaskill.git
cd ai-dramaskill
./scripts/install.sh
```

설치 스크립트는 Codex의 스킬 폴더에 심볼릭 링크를 만듭니다. 저장소를 옮기면 새 위치에서 설치 스크립트를 다시 실행하세요.

```bash
./scripts/install.sh novel-characters   # 스킬 하나만 설치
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
