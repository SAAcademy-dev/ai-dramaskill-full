# AI 드라마 스킬

소설을 AI 숏드라마 제작에 필요한 자료로 바꾸는 에이전트 스킬 모음입니다. 각색 개요부터 인물·미술 설정, 대본, 씬 배치, 콘티까지 만들 수 있습니다. 캐릭터 참조 이미지 스킬은 창작 인물에도 독립적으로 사용할 수 있습니다.

## 바로 시작하기

Codex 또는 Claude Code에서 저장소를 열고 대본을 첨부한 뒤 한 줄을 보내세요.

> 이 대본으로 Google Flow에서 숏드라마 만들어줘.

Higgsfield를 쓰려면 같은 문장의 서비스 이름만 바꾸세요. 에이전트가 대본과 콘티를 정리하고, 기존 이미지를 재사용하고, 빠진 인물·장소·소품 이미지를 만듭니다. 이어서 선택한 서비스에서 회차 전체를 생성하고 검수한 `final.mp4`를 전달합니다. 이미지는 Codex에서 기본으로 생성합니다. Claude Code에서는 연결한 이미지 도구를 사용합니다. 경로를 생략하면 처음 한 번 선택합니다.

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
    cast --> script["회차 대본 · 장면별 행동과 대사<br/>대본을 쓴 뒤 분량 추정"]
    art --> script
    cast --> refs["기존 참조 이미지 재사용 · 필요한 인물·장소·소품 PNG 생성"]
    script --> staging["씬 시작 배치 · 인물 위치·시선·동선"]
    staging --> board["컷별 콘티 · 구도·카메라·행동·대사"]
    art --> refs
    board --> pack["원문 대사와 컷 순서 검증 · 선택한 서비스에서 생성 시작"]
    refs --> pack
    end
    subgraph flow["Google Flow · 컷별 제작"]
    kit["Codex / Claude Code · 대본과 콘티, flow.md 열기"] --> photo{"배우 기준 사진이 있나요?"}
    photo -->|있음| use["기존 캐릭터 사진 불러오기"]
    photo -->|없음| make["배우 사진 생성 · Codex가 기본<br/>사용자가 지정하면 Flow Image에서 생성"]
    use --> video["Flow Video · 01번 카드부터 입력<br/>배우 사진 첨부, 영상 모델·화면 비율 확인"]
    make --> video
    video --> render["컷별 생성 · 독립 컷은 동시 작업 한도 안에서 제출<br/>앞 컷 결과가 필요한 컷은 해당 결과를 받은 뒤 제출"]
    render --> review{"얼굴·의상·행동·대사가 콘티와 맞나요?"}
    review -->|수정 필요| retry["해당 컷의 사진·프롬프트를 조정해 재생성"]
    retry --> review
    review -->|확인 완료| edit["Add to Scene → Scenebuilder<br/>번호순으로 배치하고 앞뒤 여백 정리"]
    edit --> download["전체 장면 다운로드"]
    end
    subgraph higgs["Higgsfield Short Drama · 회차 제작"]
    hfKit["Codex / Claude Code · 업로드 대본과 설정표 준비<br/>script.txt · cast-world.md · checklist.md"]
    hfKit --> upload["Upload your script · 사용할 대본 첨부<br/>기존 편집본과 새 생성본이 있으면 비교 후 선택"]
    upload --> analyze["Analyze script · 회차와 장면 분석<br/>원문 대사·행동·순서 대조"]
    analyze --> hfCast["Cast & World · 준비한 배우 사진 첨부<br/>Higgsfield 얼굴 후보는 사용자가 지정한 경우 선택"]
    hfCast --> plan["Plan episode · 첫 컷부터 화자와 행동 확인"]
    plan --> gen["생성 비용 확인 후 초안 생성"]
    gen --> check{"확인표의 대사·행동·목소리와 맞나요?"}
    check -->|수정 필요| fix["해당 컷의 지시를 고치고 다시 생성"]
    fix --> check
    check -->|모든 클립 Ready| exportZip["Export → Download ZIP · 압축 풀기"]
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
