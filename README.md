# AI 숏드라마 제작 키트

아이디어 한 줄, 소설, 대본, 참고 영상 중 하나로 **숏드라마 한 편**을 만들 수 있습니다. Codex나 Claude Code에서 촬영 대본과 장면별 콘티, 등장인물 이미지를 준비합니다. Google Flow나 Higgsfield에서 장면을 영상으로 만든 뒤, 컷을 편집하고 화면과 소리를 확인해 최종 영상(MP4)을 완성합니다.

## 바로 시작하기

**처음 한 번**만 아래 순서대로 준비하세요. 프로젝트가 열려 있다면 4번부터 시작하세요.

1. Windows에서는 받은 ZIP을 우클릭해 **압축 풀기**, macOS에서는 ZIP을 더블클릭합니다. 압축을 푼 폴더 안에서 이 README와 `scripts`, `skills`가 나란히 보이는 폴더를 찾으세요.
2. Node.js LTS를 설치합니다. Windows는 설치 프로그램(.msi), macOS는 설치 프로그램(.pkg)을 선택하세요. 설치 후 열려 있던 터미널을 다시 엽니다. [Node.js 다운로드](https://nodejs.org/en/download)
3. 사용하는 에이전트에서 **폴더 열기**로 위 폴더를 여세요. 처음이라면 Codex 또는 Claude Code 중 하나를 설치하고 로그인합니다. Claude Code 터미널을 쓴다면 Windows는 폴더에서 우클릭 → 터미널에서 열기, macOS는 터미널에 `cd `를 쓰고 폴더를 끌어 넣어 Enter를 누른 뒤 `claude`를 입력하세요. [Codex](https://openai.com/codex/) · [Claude Code 시작하기](https://code.claude.com/docs/en/quickstart)
4. **영상으로 시작하려면** 새 채팅에 참고 영상 한 개만 첨부하세요. 설명을 쓰지 않아도 에이전트가 영상 길이와 컷별 미리보기를 보여 줍니다. 제작 경로를 물으면 Google Flow와 Higgsfield 중 하나를 고르세요. **대본으로 시작하려면** 파일이나 본문과 함께 아래 한 줄을 보내세요.

> 이 대본으로 Google Flow에서 숏드라마 만들어줘.

Claude Code가 작품 파일 저장을 요청하면 화면의 경로가 이번 작품의 `output` 폴더인지 보고 승인하세요. 터미널에서 `claude -p`로 실행해 승인 창 없이 끝났다면, 같은 폴더에서 `claude`를 열고 위 요청을 다시 보내세요.

터미널의 `codex exec`에서 `Not inside a trusted directory`가 보이면 Codex 앱의 **폴더 열기**로 압축을 푼 폴더를 선택하고, 위 요청을 채팅에 보내세요.

컷별로 만들려면 **Google Flow**, 대본을 올려 회차로 만들려면 **Higgsfield**를 쓰세요. 대본만 필요하면 **“이 대본만 정리해줘”**라고 보내세요. [Google Flow 열기](https://flow.google.com/) · [Higgsfield Short Drama 열기](https://higgsfield.ai/short-drama)

에이전트가 이 폴더와 Node.js를 확인하고 원문에서 배우·장소·소품의 사진을 준비합니다. 선택한 서비스에 사진이 등록된 것을 확인한 뒤 촬영 대본과 콘티, 영상, 합본 검수로 이어갑니다. 이미지 생성이나 화면 입력을 연결할 수 없으면 지금 쓸 사진·입력 위치와 할 일 하나를 알려줍니다. 참고 영상 분석과 합본에는 FFmpeg와 ffprobe가 필요합니다. [운영체제별 FFmpeg 다운로드](https://ffmpeg.org/download.html)

작업을 재개할 때는 같은 폴더에서 **“이 작품 이어서 만들어줘”**라고 하세요. [참조 영상·모델·재사용 캐릭터를 지정하는 방법](WORKFLOW.md#복사해서-쓰는-프롬프트)

[사용자용 워크플로우](WORKFLOW.md) · [다른 작품의 캐릭터 재사용](WORKFLOW.md#다른-작품의-캐릭터-재사용) · [이미지 일괄 생성과 모델 연결](MEDIA_MODELS.md)

## 편집 문법

[편집 문법 인수인계](skills/novel-storyboard/references/editing-grammar.md)는 콘티·생성 지시·합본 검수에 공통으로 적용합니다. 40초에 고정하지 않고 정보와 감정이 전달되면 전환하며, 여백 정리와 필요한 배속으로 리듬을 만듭니다. 최종 출력은 전체 프레임과 음성을 확인합니다. 전체 저장소 ZIP과 개별 `novel-storyboard` 스킬 설치에 이 문서가 포함됩니다.

## 제작 흐름

대본이나 참고 자료를 보내고 **Google Flow 또는 Higgsfield**를 한 번 선택하세요. Codex와 Claude Code는 한 단계를 마칠 때마다 완료한 작업과 다음 작업을 알려주고, 맡긴 범위 안에서 계속 진행합니다.

```mermaid
flowchart TD
    subgraph prep["Codex 또는 Claude Code · 공통 준비"]
    start["작품 폴더 열기 · 제작 경로 선택"] --> input{"시작 자료"}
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
    refs --> register["같은 작품에 사진 등록 · 미리보기 확인<br/>Flow Image 또는 Higgsfield Cast &amp; World<br/>Higgsfield가 대본을 먼저 요구하면 확정 원문 업로드"]
    register --> script["촬영 대본 · 장면별 행동과 대사"]
    script --> staging["씬 시작 배치 · 인물 위치·시선·동선"]
    staging --> board["컷별 콘티 · 구도·카메라·행동·대사"]
    board --> pack["원문 대사와 컷 순서 검증 · 선택한 서비스에서 생성 시작"]
    end
    subgraph flow["Google Flow · 컷별 제작"]
    kit["같은 Flow 프로젝트 · 남은 컷의 제작 카드 열기"] --> video["Flow Video · 해당 카드의 사진 첨부<br/>모델·화면 비율·생성 길이 확인"]
    video --> render["컷별 생성 · 독립 컷은 동시 작업 한도 안에서 제출<br/>앞 컷 결과가 필요한 컷은 해당 결과를 받은 뒤 제출"]
    render --> review{"얼굴·의상·행동·대사가 콘티와 맞나요?"}
    review -->|수정 필요| retry["기존 접수를 조회해 수정할 컷 확인"]
    retry --> review
    review -->|확인 완료| edit["카드 MP4를 채팅으로 반납<br/>여러 카드는 Scenebuilder 합본도 가능"]
    edit --> download["전체 장면 다운로드"]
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
    pack -->|Google Flow| kit
    pack -->|Higgsfield| hfKit
    download --> finalVideo["작품 폴더에 final.mp4 저장<br/>재생하며 장면 순서와 대사 확인"]
    exportZip --> finalVideo
    style prep fill:#f3f6fd,stroke:#537198,color:#14283e
    style flow fill:#ecf7ef,stroke:#397146,color:#183b20
    style higgs fill:#faf1fd,stroke:#81578f,color:#42264c
```

[Google Flow 열기](https://flow.google.com/) · [Higgsfield Short Drama 열기](https://higgsfield.ai/short-drama)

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
