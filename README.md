# AI 숏드라마 제작 키트

대본·아이디어·소설·참고 영상으로 숏드라마를 만듭니다. **Claude Code**에서 대본과 인물·장소·소품, 콘티를 준비하고 **Higgsfield Create Video**에서 컷별 영상을 생성합니다. 받은 클립은 Claude Code에서 편집하고 검수해 최종 MP4로 전달합니다.

## 바로 시작하기

Claude Code를 열고 채팅에 아래 명령을 한 줄씩 보내세요.

```text
/plugin marketplace add SAAcademy-dev/ai-dramaskill
/plugin install ai-drama-kit@ai-dramaskill
```

설치 후 `/reload-plugins`를 보내거나 새 세션을 여세요. **작품을 저장할 폴더**에서 작업을 시작하고, 영상 생성에 앞서 `/mcp`에서 `plugin:ai-drama-kit:higgsfield`를 선택해 로그인하세요. 제작 명령에는 Node.js가 필요하고, 참고 영상 분석과 합본에는 FFmpeg와 ffprobe가 필요합니다. [Claude Code 설치와 연결 안내](docs/plugin-install.md#claude-code에서-쓰기)

대본은 채팅에 붙여넣거나 첨부하면 바로 시작합니다. 원하는 작업 범위나 편집 지시가 있으면 함께 적으세요.

| 시작 자료 | Claude Code 채팅에 보낼 문장 |
| --- | --- |
| 대본 | 이 대본으로 숏드라마 만들어줘. |
| 참고 영상 파일 또는 링크 | 이 영상을 참고해서 숏드라마 만들어줘. 얼굴은 새로 만들어줘. |
| 진행 중인 작품 | 이 작품 이어서 만들어줘. |

같은 작품은 기존 폴더에서 이어갑니다. Claude Code는 단계가 끝날 때 다음 작업을 먼저 알리고, 사용자 입력이 필요하거나 요청 범위가 끝나면 답변 마지막 줄에 **다음에 할 일**을 한 번 표시합니다.

## 제작 흐름

```mermaid
flowchart TB
    accTitle: Claude Code와 Higgsfield로 숏드라마 한 회차 만들기
    accDescr: 대본이나 참고 영상으로 시작해 작가, 감독, 구현 담당 순으로 제작안을 준비합니다. 기준 이미지와 컷 프롬프트를 Higgsfield에 넣고, 받은 개별 MP4를 Claude Code에서 합쳐 검수합니다.

    subgraph intake["01 · Claude Code 채팅에서 시작"]
        direction LR
        draft["대본 붙여넣기·첨부<br/>대사와 사건 순서 보존"]
        reference["참고 영상·링크<br/>컷 분석 · 새 얼굴 지정"]
        source["작품 폴더에 원문 저장<br/>source.txt"]
        draft --> source
        reference --> source
    end

    subgraph crew["02 · Claude Code 하위 에이전트 인계"]
        direction LR
        writer["작가<br/>지문과 대사 정리<br/>소설.md"]
        director["감독<br/>표정·동선·전환 설계<br/>연출설계.md"]
        builder["구현 담당<br/>업로드대본.txt<br/>클립표.md"]
        writer --> director --> builder
    end

    subgraph prep["03–04 · Claude Code에서 생성 자료 준비"]
        direction LR
        images["03 기준 이미지<br/>인물·장소·소품 PNG<br/>기존 사진 우선"]
        board["04 촬영 대본·콘티<br/>컷 순서·행동·대사<br/>시선·전환 확인"]
        card["컷별 입력 카드<br/>Prompt + 참조 이미지<br/>앞 컷 끝 프레임"]
        images --> board --> card
    end

    subgraph video["05 · Higgsfield Create Video에서 컷 생성"]
        direction LR
        lookup{"같은 계정<br/>생성 이력 확인"}
        existing["접수된 컷<br/>완료되면 영상 받기"]
        submit["01부터 한 컷씩<br/>기본 720p · 비용 확인<br/>접수 후 작업 ID 기록"]
        clips["개별 MP4<br/>01.mp4 · 02.mp4"]
        lookup -->|기존 접수| existing --> clips
        lookup -->|미접수 확인| submit --> clips
    end

    subgraph delivery["06 · Claude Code + FFmpeg로 합본·검수"]
        direction LR
        check["컷별 재생 검수<br/>화자·대사·행동 확인<br/>문제 컷만 수정"]
        edit["콘티 순서대로 합본<br/>중앙 자막 · 요청한 소리"]
        final["최종 MP4 전달<br/>final.mp4<br/>전환 시각·검수 기록"]
        check --> edit --> final
    end

    intake --> crew --> prep
    prep -->|컷 프롬프트와 사진| video
    video -->|MP4 받기 또는 채팅 첨부| delivery

    classDef input fill:#EAF2FF,stroke:#5479B8,color:#132C51
    classDef production fill:#F1F6FC,stroke:#537398,color:#182F46
    classDef higgs fill:#FFF2DE,stroke:#986519,color:#4F310B
    classDef result fill:#E5F6ED,stroke:#378261,color:#123C2A
    class draft,reference input
    class source,writer,director,builder,images,board,check,edit production
    class lookup,existing,submit higgs
    class card,clips,final result
    style intake fill:#F6F9FF,stroke:#9CAFCF,color:#1D3553
    style crew fill:#F6F9FF,stroke:#9CAFCF,color:#1D3553
    style prep fill:#F6F9FF,stroke:#9CAFCF,color:#1D3553
    style video fill:#FFF9EF,stroke:#CEAB72,color:#4F310B
    style delivery fill:#F0FAF4,stroke:#8CB59F,color:#123C2A
    linkStyle default stroke:#667B91,stroke-width:1.5px
```

1. **원문 접수.** 확정 대본의 대사·행동·순서·결말을 보존합니다. 지문과 대사가 한 문단에 있어도 화자와 발화 순서를 대조합니다. 참고 영상은 컷별 행동·구도·편집을 분석하고, 새 얼굴과 유지할 연출을 정합니다. [참고 영상으로 만들기](WORKFLOW.md#레퍼런스-영상으로-만들기)
2. **작가·감독·구현 담당.** Claude Code가 세 하위 에이전트를 차례로 호출합니다. 작가는 원문을 정리하고, 감독은 표정·동선·화면과 소리 연결을 설계하며, 구현 담당은 촬영용 대본과 클립표를 작성합니다. 재개하면 완료된 결과를 이어받고 남은 역할부터 실행합니다. [역할별 파일 인계](docs/korean-writers-room.md#역할별-파일-인계)
3. **기준 이미지.** 인물·장소·소품에 기존 사진을 먼저 연결하고, 누락된 사진은 Higgsfield MCP에서 비용 견적을 확인하고 승인을 받은 뒤 생성합니다. 연결이 필요하면 사진에 쓸 프롬프트와 필요한 파일을 안내합니다. [캐릭터 재사용](WORKFLOW.md#다른-작품의-캐릭터-재사용) · [이미지 모델 선택](MEDIA_MODELS.md#이미지-만들기)
4. **촬영 대본과 콘티.** Claude Code가 컷별 행동·대사·시선·전환을 정리하고, 생성 프롬프트와 참조 사진 목록을 준비합니다. 긴 여백과 반복 설명을 덜고, 분량은 작품의 대사와 동작에 맞춥니다. [콘티와 가편집 기준](WORKFLOW.md#콘티와-가편집에서-편집-기준-적용하기)
5. **Higgsfield에서 영상 생성.** **Create Video → Prompt**에 현재 컷의 프롬프트를 넣고 기준 사진을 참조 이미지에 첨부합니다. 기본 **720p**로 01번부터 한 컷씩 생성합니다. 이어서 만들 때는 같은 계정의 생성 이력에서 기존 컷을 확인하고 미접수 컷만 제출합니다. 앞 장면을 바로 이어받는 컷에는 앞 영상에서 실제로 쓸 마지막 프레임을 참조로 연결합니다. [Create Video 열기](https://higgsfield.ai/ai/video) · [컷 생성과 재개](WORKFLOW.md#higgsfield에서-한-회차-만들기와-이어-만들기)
6. **합본과 검수.** 각 MP4의 화자·대사·행동을 대조한 뒤 콘티 순서로 붙입니다. 대화 자막은 실제 발화에 맞춰 화면 중앙에 넣습니다. 효과음과 배경음악을 요청하면 사용할 음원을 확인하고 합성합니다. 빠진 컷, 발음과 입 모양, 전환 전후 화면과 타임코드를 확인하고 `final.mp4`를 전달합니다. [자막과 소리 편집](WORKFLOW.md#합본에-자막효과음배경음악-넣기) · [최종 검수](WORKFLOW.md#작품별-제작-지시와-최종-검수)

Claude Code에 Higgsfield MCP가 연결돼 있으면 입력·생성·다운로드를 맡길 수 있습니다. 직접 입력해야 하면 Claude Code가 현재 컷의 프롬프트와 사진을 안내합니다. 생성한 영상은 `01.mp4`, `02.mp4`처럼 컷 번호를 붙여 같은 채팅에 첨부하세요. [Claude Code에서 Higgsfield 연결](docs/plugin-install.md#claude-code에서-쓰기)

## 필요한 범위만 맡기기

- **자동 제작** · “이 작품 자동으로 끝까지 만들어줘. 이번 회차 Higgsfield 영상 생성은 최대 120크레딧까지 승인해.” 한도 숫자는 원하는 값으로 바꾸세요. 한도가 비어 있으면 Claude Code가 준비를 진행하고 유료 컷 제출 전에 확인합니다. [자동 제작 모드](WORKFLOW.md#자동-제작-모드)
- **대본 또는 콘티까지만** · “대본만 정리해줘” 또는 “콘티까지만 만들어줘”라고 요청하세요.
- **대본만 재사용** · “대본은 그대로 쓰고 인물과 이미지는 전부 새로 만들어줘”라고 요청하면 새 작품 폴더에서 시작합니다. [대본만 재사용하기](WORKFLOW.md#대본만-재사용하기)
- **작가실 기획** · “작가실 모드로 한국어 숏드라마를 기획해줘”라고 요청하면 인물 조합, 갈등, 연출 방식을 정하고 이야기판부터 검토합니다. [작가실 안내](docs/korean-writers-room.md)

## 어디서 결과를 확인하나요?

작업 파일은 처음 연 폴더의 `output/<작품명>/` 아래에 저장됩니다.

| 확인할 것 | 작품 폴더에서 찾는 곳 |
| --- | --- |
| 현재 단계와 다음 행동 | `progress.json`과 채팅 마지막 줄 |
| 원문과 제작 자료 | `source.txt`, `production/대본과-콘티.txt` |
| 컷별 생성 지시 | `production/higgsfield/checklist.md` |
| 완성본과 검수 기록 | `final.mp4`, `최종검수.json` |

## 플러그인 업데이트

Claude Code 채팅에서 마켓플레이스를 새로 고친 뒤 플러그인을 업데이트하세요.

```text
/plugin marketplace update ai-dramaskill
/plugin update ai-drama-kit@ai-dramaskill
/reload-plugins
```

[전체 제작 가이드](WORKFLOW.md) · [대본·연출·편집 기준](docs/production-feedback.md) · [수업에서 Higgsfield를 고른 이유](WORKFLOW.md#수업에서-higgsfield를-쓰는-이유)

## 플러그인 버전별 업데이트 내역

Claude Code용 제작 키트의 최신 버전은 **0.1.24**입니다.

- **0.1.24 · 컷 묶음 제출** · Higgsfield MCP에서 제출할 수 있는 컷을 한 번에 제출하고 함께 기다립니다. 앞 컷에 이어지는 컷만 앞 컷 결과를 받은 뒤 제출합니다. 각색 원문의 `상황:`·`메모:` 줄을 대사로 읽던 원문 대조 오류도 고쳤습니다.
- **0.1.23 · 가벼운 역할 분담** · 확정 대본도 작가·감독·구현 담당을 한 번씩만 거쳐 장면 목록과 예상 컷 수까지 만듭니다. 끝난 담당은 다시 부르지 않고, 형식 문제는 경고로만 알립니다. 하위 담당 없이 하려면 `역할 분담: 사용 안 함`을 적습니다.
- **0.1.22 · 가벼운 제작 흐름** · 확정 대본은 하위 세션 없이 바로 장면 목록까지 만들고(1단계 약 3분), 장면 목록과 대사를 확인받고 멈춥니다. 참고 영상은 분석 뒤 바꿀 상황을 골라 각색합니다. 영상 참조 사진 자르기와 프롬프트 과장 방지를 더했습니다.
- **0.1.21 · 한 줄 수업 명령** · 단계마다 「기준 사진 만들어 줘」, 「콘티 만들고 영상 견적 보여 줘」처럼 한 줄만 보내면 해당 단계의 전체 지시가 적용됩니다. 시연용으로 1번 컷만 승인해 첫 장면만 만들 수 있습니다. [단계별 명령어](docs/student-commands.md)
- **0.1.20 · 짧은 회차 장면 밀도 검사** · 1분 회차에 사건을 몰아넣으면 대본 검사에서 막고, 사건을 몇 개로 줄일지 안내합니다. 분할 화면 검수, 인물 디자인 기본 톤, 후시녹음 안내를 제작 기준에 추가했습니다.
- **0.1.19 · Claude Code 지원** · Claude Code용 플러그인 설치를 추가했습니다. 역할 분담은 Claude Code 하위 에이전트로, Higgsfield 연결은 `/mcp`로 진행합니다. [Claude Code에서 쓰기](docs/plugin-install.md#claude-code에서-쓰기)
- **0.1.18 · 기본 영상 모델 Kling 4.0 Flash** · 컷별 영상의 기본 모델을 Kling 4.0 Flash로 바꿔 같은 회차의 생성 비용을 크게 줄였습니다. [단계별 명령어와 실제 화면](docs/student-commands.md)
- **0.1.17 · Higgsfield MCP 기본 경로** · 컷별 영상 생성을 Higgsfield MCP 도구로 진행합니다. 접수 이력 조회·견적·제출·결과 수신을 MCP로 처리하고 브라우저나 computer use로 화면을 조작하지 않습니다. 유료 컷은 회차 생성 한도를 받은 뒤 한 컷씩 제출합니다. [MCP 컷 생성 절차](skills/make-drama/references/higgsfield-mcp.md) · [계정 연결](docs/plugin-install.md#claude-code에서-쓰기) · [단계별 명령어](docs/student-commands.md)
- **0.1.16 · 담당자별 검토사항 전달** · 새 작업과 재검토를 맡길 때 해당 담당자의 검토 목록이 작업 지시에 포함됩니다. [역할별 검토사항](docs/korean-writers-room.md#역할별-파일-인계)

- **0.1.15 · 숏별 콘티와 화면 검수** · 감독과 구현 담당이 촬영 방향과 실제 참조 사진을 대조합니다. 최종본은 생성 클립 안의 화면 전환까지 실제 숏별로 재생해 인원, 배경, 소품을 확인합니다. [제작 절차](WORKFLOW.md#숏별-콘티와-공간-연속성)

- **0.1.14 · 재제작 담당자와 배역 음성 검수** · 영상 수정을 맡기면 바뀌는 부분을 기존 담당자가 재검토합니다. 같은 인물이 여러 컷에서 말하면 생성 전에 목소리를 정하고, 최종본에서 앞뒤 대사를 이어 듣습니다. 청취가 남은 영상은 시사본으로 안내합니다. [담당 재검토 절차](WORKFLOW.md#기존-작품의-담당-재검토)

<details>
<summary>이전 버전 변경 내역</summary>

- **0.1.13 · 대본 접수와 다음 행동 안내** · 대사만 붙여넣거나 대본 파일로 시작하는 요청을 인식합니다. 개요를 먼저 저장했어도 진행 중인 하위 작업부터 재개하고, 제작 답변의 마지막 줄에 다음 행동을 안내합니다.
- **0.1.12 · 스킬 자동 선택** · 스킬 이름 없이 자연어로 제작, 부분 수정, 검수를 요청할 수 있습니다. 플러그인을 활성화한 모든 프로젝트에 적용됩니다.
- **0.1.11 · 연속 장면 생성과 검수** · 승인한 컷 입력과 실제 앞 프레임을 생성 경로에 연결하고 보행·소품·갈등 근거를 담당별로 확인합니다.
- **0.1.10 · 연속 대화의 컷 연결** · 컷별 첫 화면과 시선을 생성 프롬프트로 전달합니다. 합본 전에 경계 양쪽 화면에서 인물의 거리와 얼굴 가림을 대조합니다.

- **0.1.9 · 상황 전환과 배경음악** · 대본에서 상황이 바뀌는 지점을 편집 효과와 다음 첫 화면까지 연결합니다. 배경음악은 요청한 구간에만 넣습니다.

- **0.1.8 · 대본만 새로 제작** · “대본만 재사용하고 처음부터 만들어 줘”라고 하면 이전 사진·설정·생성 한도를 가져오지 않고 새 폴더에서 작가, 감독, 구현 담당이 차례로 작업합니다. 배역 소개와 실제 발화를 구분하고 Higgsfield의 생성 전후 검수 기준을 맞췄습니다. [제작 기준](docs/production-feedback.md) · [업데이트](#플러그인-업데이트)

- **0.1.7 · 작가실과 Higgsfield MCP** · 플러그인에 공식 MCP 서버 설정을 포함합니다. 상위 세션은 작가·감독·구현 담당을 독립된 하위 세션으로 호출하고 승인 판본과 질문을 인계합니다. [계정 연결](docs/plugin-install.md#claude-code에서-쓰기) · [작가실 사용법](docs/korean-writers-room.md#역할별-파일-인계)

- **0.1.6 · 조직 저장소 배포와 투명 PNG 합성** · SAAcademy-dev 조직 저장소에서 플러그인을 설치하고 업데이트할 수 있습니다. 대화·상황 자막과 카톡 문구를 투명 PNG로 만들어 원하는 구간에 합성합니다. [설치 안내](#바로-시작하기) · [투명 PNG 합성](WORKFLOW.md#자막과-카톡을-투명-png로-합성하기)

- **0.1.5 · 자막과 소리 편집** — 기존 영상이나 자동 제작 합본에 실제 발화 기준 자막, 지정 시각의 효과음, 배경음악을 로컬에서 넣습니다. [자막과 소리 편집](WORKFLOW.md#합본에-자막효과음배경음악-넣기)

- **0.1.4 · 자동 제작과 다음 작업 안내** — 대본·배역·콘티를 준비하고 승인한 크레딧 한도 안에서 Higgsfield 개별 컷 생성과 합본을 이어갑니다. 새 제작이나 재개 답변의 마지막 줄에 ‘다음에 할 일’이 빠지면 플러그인이 한 번 보완을 요청합니다. [자동 제작 방식](WORKFLOW.md#자동-제작-모드)

- **0.1.3 · 참고 영상 접수와 최종 검수** — 기존 작품에 받은 클립이 새 참고 영상으로 접수되는 경우를 줄였습니다. 확인되지 않은 발화는 제작용 대본에 옮기지 않습니다. 처음부터 끝까지 검은 합본에는 수정이 필요하다고 안내합니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/42b5acf65a4c5a8ccc023816fbf8ab15f6356877)
- **0.1.2 · 제작 지침 자동 불러오기** — 새 세션에서 제작 지침을 불러옵니다. “이 대본으로 영상 만들어줘”라고 요청하거나 파일을 첨부하는 방식으로 같은 제작 흐름을 시작할 수 있습니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f9f155954b0cd76ef8421d68ec4d336ba36b11bb)
- **0.1.1 · 기준 이미지 준비** — 영상 제작을 요청하면 기존 사진을 재사용합니다. 이미지 도구를 쓸 수 있으면 빠진 인물·장소·소품 이미지를 만들고, 도구가 없으면 필요한 사진과 프롬프트를 안내합니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f17bed7c2f6e438610eb36a9363adac1fe1fc84f)
- **0.1.0 · 플러그인 첫 배포** — 제작 키트를 플러그인으로 배포하기 시작했습니다. 대본이나 참고 영상으로 새 작품을 시작하고, 같은 작품 폴더에서 이어갈 수 있습니다. [변경 내역](https://github.com/yunho0000/ai-dramaskill/commit/f6fc8b05e850c087a69d9b00e73b43905d4f155c)

</details>

## 개발자용

<details>
<summary>통합 보고서와 테스트</summary>

단계별 설정과 입력 형식은 [제작 단계와 산출물](WORKFLOW.md#제작-단계와-산출물)에서 확인할 수 있습니다.

저장소를 내려받은 뒤 Node.js 18 이상에서 아래 명령을 실행하세요.

```bash
git clone https://github.com/SAAcademy-dev/ai-dramaskill.git
cd ai-dramaskill
```

### 통합 보고서

각색 개요, 인물 설정, 미술 설정, 대본, 콘티의 보고서를 한 페이지로 열 수 있습니다.

```bash
node scripts/report.mjs --from "<프로젝트 폴더>" --out report.html
```

### 자체 테스트

```bash
for f in skills/*/scripts/selftest.mjs; do node "$f" || exit; done
node scripts/report-selftest.mjs
```

자체 테스트는 모델을 호출하지 않습니다.

</details>

## 라이선스

[Apache License 2.0](LICENSE) · [저작권 고지](NOTICE)
