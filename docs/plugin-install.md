# AI 숏드라마 제작 키트 설치

Codex에 로그인하고 아래 설치 명령을 한 줄씩 실행하세요. 제작 명령을 실행하려면 [Node.js LTS](https://nodejs.org/en/download)가 필요합니다. 참고 영상 분석과 최종 합본에는 [FFmpeg와 ffprobe](https://ffmpeg.org/download.html)가 필요합니다. 영상 생성은 [Higgsfield Create Video](https://higgsfield.ai/ai/video) 계정을 사용합니다.

## 첫 설치

PowerShell이나 macOS 터미널에 붙여넣으세요.

```text
codex plugin marketplace add SAAcademy-dev/ai-dramaskill-full --ref main
codex plugin add ai-drama-kit@ai-dramaskill-full
```

## Higgsfield 계정 연결

플러그인에는 공식 Higgsfield MCP 서버가 포함됩니다. 설치나 업데이트 후 새 세션에서 Higgsfield를 처음 사용할 때 Codex의 MCP 연결 화면에서 로그인하고 사용할 워크스페이스를 승인하세요. 각 사용자의 권한과 크레딧은 그 계정에 연결됩니다. 컷별 영상 생성은 기본적으로 이 MCP 도구를 사용합니다. [공식 Higgsfield MCP](https://higgsfield.ai/mcp)

로그인 화면이 열리지 않으면 터미널에서 `codex mcp list`를 실행하세요. Higgsfield 서버 이름이 `higgsfield`로 표시되면 아래 명령을 실행합니다. 다른 이름이 표시되면 그 이름을 사용하고, 항목이 없으면 플러그인 설치와 활성화 상태를 확인하세요.

```text
codex mcp login higgsfield
```

로그인 후 새 Codex 세션에서 Higgsfield 도구가 보이는지 확인하세요. 이미 시작한 작품은 저장한 폴더를 열고 “이어서 만들어줘”를 보내세요. Codex가 연결을 확인하고 같은 작품의 기록에서 재개합니다.

이미 같은 서버를 수동 등록했다면 기존 인증 상태를 확인하고 한 경로에서만 생성 요청을 제출하세요. 사용 중인 Codex의 MCP 설정에 표시된 서버 이름으로 로그인할 수 있습니다.

## 첫 작품과 재개

설치한 뒤 작품을 저장할 폴더를 열고 새 세션을 시작하세요. Codex에서 플러그인 훅 검토가 표시되면 이 키트의 세션 시작·제작 진행·답변 종료 훅을 검토하고 신뢰로 설정하세요. 종료 훅은 역할 담당 호출이 남았을 때만 알립니다. 업데이트 뒤 검토가 다시 표시되면 새 훅을 확인하세요. 훅을 사용할 수 없는 환경에서는 키트의 make-drama 스킬을 선택해 같은 제작 흐름을 시작할 수 있습니다. 작품 파일이 그 폴더의 `output/` 아래에 저장됩니다. 대본이나 영상을 첨부하고 아래 문장 중 하나를 채팅에 붙여넣으세요.

새 작품은 대본을 붙여넣거나 파일을 첨부해 시작할 수 있습니다. Codex가 원문을 받은 뒤 작가·감독·구현 담당을 순서대로 호출합니다. 진행 중인 작품에는 “이어서 만들어줘”를 보내면 현재 작업부터 재개합니다. 훅 재승인 안내가 뜨면 데스크톱의 **훅 검토**, 터미널의 `/hooks`에서 이 키트의 훅을 확인하세요.

```text
AI 숏드라마 제작 키트로 이 대본을 영상까지 만들어줘.
```

한 요청으로 준비부터 합본까지 진행하려면 아래처럼 사진과 영상에 쓸 전체 한도를 알려 주세요.

```text
AI 숏드라마 제작 키트로 이 작품 자동으로 끝까지 만들어줘. 200크레딧까지 승인해.
```

자동 모드가 아니면 장면 목록 확인 때 사진과 영상을 합친 전체 견적을 보여 주고 한도를 한 번 받습니다. 그 뒤로는 컷마다 묻지 않습니다. [자동 제작 방식](../WORKFLOW.md#자동-제작-모드)

```text
AI 숏드라마 제작 키트로 이 영상을 참고해 숏드라마를 만들어줘.
```

기존 작품은 저장한 폴더를 다시 열어 아래 문장으로 이어갑니다. 진행 중인 작품이 여러 개면 같은 메시지에 이전 답변에서 받은 작품 폴더 이름을 덧붙이세요.

```text
이어서 만들어줘
```

완성 영상에 편집을 더하려면 MP4와 사용할 음원을 첨부하고 **“중앙 자막 넣고 첨부한 효과음과 배경음악을 대사에 맞춰 붙여 줘.”**라고 보내세요. [Codex에서 자막과 소리 편집하기](../WORKFLOW.md#합본에-자막효과음배경음악-넣기)

## Claude Code에서 쓰기

Claude Code 채팅에서 아래 명령을 한 줄씩 보내세요.

```text
/plugin marketplace add SAAcademy-dev/ai-dramaskill-full
/plugin install ai-drama-kit@ai-dramaskill-full
```

Claude Code 2.1.275 이상에서는 `/plugin install ai-drama-kit --marketplace SAAcademy-dev/ai-dramaskill-full` 한 줄로도 설치됩니다. 설치한 뒤 `/reload-plugins`를 보내거나 새 세션을 여세요.

- **Higgsfield 연결** · 채팅에서 `/mcp`를 열고 `plugin:ai-drama-kit:higgsfield`를 골라 브라우저에서 로그인합니다.
- **역할 분담** · 작가·감독·구현 담당은 플러그인의 하위 에이전트(`ai-drama-kit:drama-writer`, `drama-director`, `drama-builder`)로 실행됩니다.
- **기준 사진** · Claude Code에는 이미지 생성 도구가 없어 Higgsfield MCP로 사진을 만듭니다. 사진 비용은 장면 목록 확인 때 승인한 전체 생성 한도에 포함됩니다.
- **하위 에이전트 모델** · 세 담당은 모두 Opus로 실행됩니다.
- **업데이트** · `/plugin marketplace update ai-dramaskill-full` 뒤 `/reload-plugins`를 보내세요.

## 기존 설치를 조직 저장소로 전환

이전에 개인 저장소에서 설치했다면 아래 명령을 한 줄씩 한 번만 실행하세요. 마켓 등록 주소가 바뀌며 작품 폴더는 그대로 사용할 수 있습니다.

```text
codex plugin marketplace remove ai-dramaskill-full
codex plugin marketplace add SAAcademy-dev/ai-dramaskill-full --ref main
codex plugin add ai-drama-kit@ai-dramaskill-full
```

전환한 뒤 작품 폴더에서 새 Codex 세션을 여세요.

## 업데이트

조직 저장소에서 설치한 뒤에는 새 버전이 나올 때 아래 두 줄을 실행하세요.

```text
codex plugin marketplace upgrade ai-dramaskill-full
codex plugin add ai-drama-kit@ai-dramaskill-full
```

업데이트한 뒤 새 세션을 열어 사용하세요. “이 대본만 재사용하고 인물과 이미지는 전부 새로 만들어 줘”라고 요청하면 [대본만 재사용하기](../WORKFLOW.md#대본만-재사용하기) 절차로 시작합니다. 기존 작품을 그대로 이어갈 때는 해당 작품 폴더에서 재개를 요청하세요.

<!-- 배포할 때는 .codex-plugin/plugin.json의 버전을 올립니다. -->
