import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const skill = fileURLToPath(new URL('../skills/make-drama/SKILL.md', import.meta.url));
const claudeCode = Boolean(process.env.CLAUDE_PLUGIN_ROOT) && !process.env.PLUGIN_ROOT;

// 제작 절차 전문은 세션마다 주입하지 않고, 제작을 시작하거나 이어갈 때 스킬로 한 번 읽게 한다.
console.log(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'SessionStart',
    additionalContext: [
      'AI 숏드라마 제작 키트가 활성화되었습니다. 숏드라마 제작과 재개에만 적용하세요. 플러그인 폴더: ' + root,
      `첨부만 보내거나 자연어, 슬래시 명령, 스킬 선택으로 요청해도 같은 제작 순서를 실행하세요. 제작을 시작하거나 이어가기 전에 make-drama 스킬(${claudeCode ? 'Skill 도구의 ai-drama-kit:make-drama' : skill})을 한 번 읽고 따르세요.`,
      'Higgsfield 컷 생성의 기본은 Higgsfield MCP입니다. MCP 도구가 보이면 제작 명령에 --higgsfield-mcp를 붙이고, 이 MCP 경로의 컷 생성에는 브라우저나 computer use를 사용하지 마세요. 기존 Studio(short-drama) 작품과 사용자가 브라우저 입력을 지정한 작품은 화면 절차를 따르고, 브라우저 입력을 지정했다면 제작요청.md에 Higgsfield MCP: 사용 안 함을 기록하세요.',
      '사용자 입력을 기다리거나 맡은 범위를 마치면 마지막 줄을 **다음에 할 일** · 행동 하나로 끝내세요(수업 종료점이 없으면 student.next).',
      ...(claudeCode ? [[
        '이 세션은 Claude Code입니다. Codex 전용 표현은 이렇게 바꿔 적용하세요.',
        '- spawn_agent → Agent 도구의 subagent_type ai-drama-kit:drama-writer, ai-drama-kit:drama-director, ai-drama-kit:drama-builder(프롬프트에 crew.task JSON과 플러그인 폴더, GPT 모델·fork_turns 무시). 백그라운드로 호출했으면 완료 알림을 기다리세요.',
        '- followup_task → 기존 담당 에이전트에 SendMessage(없으면 같은 역할을 새로 호출).',
        '- 기준 사진 → Higgsfield MCP generate_image. estimate_image_cost 견적을 보여 주고 승인을 받으세요.',
        '- Higgsfield MCP는 mcp__plugin_ai-drama-kit_higgsfield__* 또는 mcp__claude_ai_HiggsField__* 중 보이는 쪽을 쓰고, 둘 다 없으면 /mcp에서 plugin:ai-drama-kit:higgsfield 인증을 안내하세요.',
      ].join('\n')] : []),
    ].join('\n\n'),
  },
}));
