# AI 숏드라마 제작 키트

대본·아이디어·소설·참고 영상으로 숏드라마를 만듭니다. **Claude Code**에서 대본과 인물·장소·소품, 콘티를 준비하고 **Higgsfield MCP**로 컷별 영상을 생성해 최종 MP4로 합칩니다.

## 바로 시작하기

Claude Code를 열고 채팅에 아래 명령을 한 줄씩 보내세요.

```text
/plugin marketplace add SAAcademy-dev/ai-dramaskill-full
/plugin install ai-drama-kit@ai-dramaskill-full
```

설치 후 `/reload-plugins`를 보내거나 새 세션을 여세요. **작품을 저장할 폴더**에서 작업을 시작하고, 영상 생성에 앞서 `/mcp`에서 `plugin:ai-drama-kit:higgsfield`를 선택해 로그인하세요. 제작 명령에는 Node.js가, 참고 영상 분석과 합본에는 FFmpeg와 ffprobe가 필요합니다. [Claude Code 설치와 연결 안내](docs/plugin-install.md#claude-code에서-쓰기)

| 시작 자료 | Claude Code 채팅에 보낼 문장 |
| --- | --- |
| 대본 | 이 대본으로 숏드라마 만들어줘. |
| 참고 영상 파일 또는 링크 | 이 영상을 참고해서 숏드라마 만들어줘. 얼굴은 새로 만들어줘. |
| 진행 중인 작품 | 이 작품 이어서 만들어줘. |

## 제작 흐름

| 단계 | Claude Code가 하는 일 | 사용자 |
| --- | --- | --- |
| 1. 원문 접수 | 대본의 대사·행동·순서·결말을 그대로 보존합니다. 참고 영상은 컷을 분석하고 바꿀 상황 3개를 제안합니다. | 대본이나 영상을 보냅니다. |
| 2. 장면 목록 확인 | 작가 → 감독 → 구현 담당 하위 에이전트가 개요·배역·장소·소품과 장면 목록을 만들고, 사진과 영상을 합친 **전체 견적과 잔액**을 한 번에 보여 줍니다. | 장면 목록을 보고 **생성 한도**를 한 번 승인합니다. |
| 3. 기준 사진 | 인물·장소·소품 사진을 한도 안에서 만듭니다. 기존 사진이 있으면 먼저 씁니다. | 기다립니다. |
| 4. 콘티 | 대본에서 바로 컷별 행동·대사·전환과 프롬프트를 씁니다. | 기다립니다. |
| 5. 클립 생성 | 15초당 1개 정도의 멀티숏 클립(보통 10~20초, 숏 2~4개)을 Seedance 2.5 Flash(480p·9:16, 대사 음성 포함)로 한 번에 제출하고 함께 기다립니다. 실패한 컷은 한도 안에서 다시 만듭니다. | 기다립니다. |
| 6. 완성본 | 받은 컷을 콘티 순서로 붙여 `final.mp4`를 전달합니다. | 고칠 컷이 있으면 번호를 말합니다. 자막·효과음은 따로 요청합니다. |

승인 뒤에는 사진과 컷마다 다시 묻지 않습니다. 키트는 승인한 한도를 넘지 않고, 이미 제출됐을 수 있는 컷을 다시 제출하지 않습니다. [제작 진행 방법](WORKFLOW.md#2-제작-진행-방법) · [MCP 컷 생성](skills/make-drama/references/higgsfield-mcp.md)

## 필요한 범위만 맡기기

- **자동 제작** · “이 작품 자동으로 끝까지 만들어줘. 200크레딧까지 승인해.” 장면 목록 확인에서도 멈추지 않습니다. [자동 제작 모드](WORKFLOW.md#자동-제작-모드)
- **대본 또는 콘티까지만** · “대본만 정리해줘” 또는 “콘티까지만 만들어줘”.
- **대본만 재사용** · “대본은 그대로 쓰고 인물과 이미지는 전부 새로 만들어줘”. [대본만 재사용하기](WORKFLOW.md#대본만-재사용하기)
- **컷 다시 만들기** · “3번 컷을 손 클로즈업으로 다시 만들어줘”. [담당 재검토](WORKFLOW.md#기존-작품의-담당-재검토)
- **자막·효과음·배경음악** · 완성본에 따로 요청합니다. [후반 편집](WORKFLOW.md#합본에-자막효과음배경음악-넣기)
- **작가실 기획** · “작가실 모드로 한국어 숏드라마를 기획해줘”. [작가실 안내](docs/korean-writers-room.md)

## 어디서 결과를 확인하나요?

작업 파일은 처음 연 폴더의 `output/<작품명>/` 아래에 저장됩니다.

| 확인할 것 | 작품 폴더에서 찾는 곳 |
| --- | --- |
| 현재 단계와 다음 행동 | `progress.json`과 채팅 마지막 줄 |
| 원문과 제작 자료 | `source.txt`, `production/대본과-콘티.txt` |
| 컷별 생성 지시 | `production/higgsfield/checklist.md` |
| 완성본 | `final.mp4` |

## 플러그인 업데이트

Claude Code 채팅에서 마켓플레이스를 새로 고친 뒤 플러그인을 업데이트하세요.

```text
/plugin marketplace update ai-dramaskill-full
/plugin update ai-drama-kit@ai-dramaskill-full
/reload-plugins
```

[전체 제작 가이드](WORKFLOW.md) · [대본·콘티 기준](docs/production-feedback.md) · [수업에서 Higgsfield를 고른 이유](WORKFLOW.md#수업에서-higgsfield를-쓰는-이유)

## 플러그인 버전별 업데이트 내역

Claude Code용 제작 키트의 최신 버전은 **0.2.0**입니다.

- **0.2.0 · 빠른 제작** · 승인은 장면 목록 확인 때 사진과 영상을 합친 **생성 한도** 한 번뿐입니다. 그 뒤 기준 사진·콘티·모든 컷을 묻지 않고 만들어 `final.mp4`까지 전달합니다. 컷별 검수, 최종 검수, 목소리 비교, 씬 배치(staging) 단계를 없앴습니다. 감독은 짧은 컷 대신 15초당 1개 정도의 긴 멀티숏 클립(숏 2~4개)을 만듭니다. 기본 영상 모델은 Seedance 2.5 Flash(480p·9:16, 대사 음성 포함, 15초 클립 약 30크레딧)이고 모든 클립을 한 번에 제출합니다. 앞 컷에서 잇는 컷은 콘티가 명시했을 때만 기다립니다. 하위 담당은 모두 Opus로 실행되고 작가는 이야기를 먼저 세웁니다. [변경 이력](CHANGELOG.md)
- **0.1.24 · 컷 묶음 제출** · Higgsfield MCP에서 제출할 수 있는 컷을 한 번에 제출하고 함께 기다립니다.
- **0.1.23 · 가벼운 역할 분담** · 확정 대본도 작가·감독·구현 담당을 한 번씩만 거쳐 장면 목록과 예상 컷 수까지 만듭니다.
- **0.1.22 · 가벼운 제작 흐름** · 장면 목록을 확인받고 멈춥니다. 참고 영상은 분석 뒤 바꿀 상황을 골라 각색합니다.
- **0.1.21 · 한 줄 수업 명령** · 단계마다 한 줄만 보내면 해당 단계의 전체 지시가 적용됩니다. [단계별 명령어](docs/student-commands.md)
- **0.1.20 · 짧은 회차 장면 밀도 검사** · 1분 회차에 사건을 몰아넣으면 대본 검사에서 막습니다.
- **0.1.19 · Claude Code 지원** · Claude Code용 플러그인 설치를 추가했습니다. [Claude Code에서 쓰기](docs/plugin-install.md#claude-code에서-쓰기)

이전 버전 내역은 [변경 이력](CHANGELOG.md)에 있습니다.

## 개발자용

<details>
<summary>통합 보고서와 테스트</summary>

단계별 설정과 입력 형식은 [제작 단계와 산출물](WORKFLOW.md#제작-단계와-산출물)에서 확인할 수 있습니다.

저장소를 내려받은 뒤 Node.js 18 이상에서 아래 명령을 실행하세요.

```bash
git clone https://github.com/SAAcademy-dev/ai-dramaskill-full.git
cd ai-dramaskill-full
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
