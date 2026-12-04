# AI 숏드라마 제작 키트 설치

Codex 또는 Claude Code에 로그인하고 사용하는 환경의 명령만 한 줄씩 실행하세요. 제작 명령을 실행하려면 [Node.js LTS](https://nodejs.org/en/download)가 필요합니다. 참고 영상 분석과 최종 합본에는 [FFmpeg와 ffprobe](https://ffmpeg.org/download.html)가 필요합니다. 영상 생성은 [Higgsfield Short Drama](https://higgsfield.ai/short-drama) 계정을 사용합니다.

## Codex

PowerShell이나 macOS 터미널에 붙여넣으세요.

```text
codex plugin marketplace add yunho0000/ai-dramaskill --ref main
codex plugin add ai-drama-kit@ai-dramaskill
```

## Claude Code

Claude Code 채팅에 아래 두 줄을 **한 줄씩** 붙여넣으세요.

```text
/plugin marketplace add yunho0000/ai-dramaskill
/plugin install ai-drama-kit@ai-dramaskill
```

## 첫 작품과 재개

설치한 뒤 작품을 저장할 폴더를 열고 새 세션을 시작하세요. Codex에서 플러그인 훅 검토가 표시되면 현재 플러그인의 세션 시작 훅을 신뢰로 설정하세요. 이 훅은 채팅에 제작 지침을 불러옵니다. 훅을 사용할 수 없는 환경에서는 키트의 make-drama 스킬을 선택해 같은 제작 흐름을 시작할 수 있습니다. 작품 파일이 그 폴더의 `output/` 아래에 저장됩니다. 대본이나 영상을 첨부하고 아래 문장 중 하나를 채팅에 붙여넣으세요.

```text
AI 숏드라마 제작 키트로 이 대본을 영상까지 만들어줘.
```

```text
AI 숏드라마 제작 키트로 이 영상을 참고해 숏드라마를 만들어줘.
```

기존 작품은 만든 폴더를 다시 열어 아래 문장으로 이어갑니다.

```text
AI 숏드라마 제작 키트로 이 작품을 이어서 만들어줘.
```

## 업데이트

**Codex 터미널**

```text
codex plugin marketplace upgrade ai-dramaskill
codex plugin add ai-drama-kit@ai-dramaskill
```

**Claude Code 채팅**

```text
/plugin marketplace update ai-dramaskill
/plugin update ai-drama-kit@ai-dramaskill
```

업데이트한 뒤 새 세션을 열어 사용하세요.

<!-- 배포할 때는 두 plugin.json과 Claude Code 마켓플레이스의 플러그인 버전을 함께 올립니다. -->
