import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const skill = readFileSync(new URL('../skills/make-drama/SKILL.md', import.meta.url), 'utf8');
const workflow = skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n\s*/, '').trim();

console.log(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'SessionStart',
    additionalContext: [
      'AI 숏드라마 제작 키트가 활성화되었습니다. 이 지침은 숏드라마 제작과 재개에만 적용하세요.',
      '첨부만 보내거나 자연어, 슬래시 명령, 스킬 선택으로 요청해도 같은 제작 순서를 실행하세요. 요청 표현만으로 범위나 도구를 바꾸지 마세요.',
      '플러그인 폴더: ' + root,
      '새 작품에서 대본만 붙여넣거나 대본·영상 파일만 첨부하면 원문을 보존하고 제작 명령으로 시작하세요. crew.task가 있으면 지정된 하위 에이전트를 실제로 호출하고 결과를 확인한 뒤 계속하세요.',
      'Higgsfield Create Video 컷 생성의 기본 경로는 Higgsfield MCP입니다. MCP 도구가 보이면 제작 명령에 --higgsfield-mcp를 붙이세요. 이 MCP 경로의 컷 생성에는 브라우저나 computer use를 사용하지 마세요. 기존 Studio(short-drama) 작품과 사용자가 브라우저 입력을 지정한 작품은 해당 화면 절차를 따르세요. 브라우저 입력을 지정했다면 제작요청.md에 Higgsfield MCP: 사용 안 함을 기록하세요.',
      '사용자 입력을 기다리거나 맡은 범위를 마치면 마지막 줄에 **다음에 할 일** · 행동 한 가지를 쓰세요. 사용자가 지정한 수업 단계에서 멈췄다면 그때 필요한 행동을 안내하세요. 그 외에는 student.next를 사용하세요.',
      workflow,
    ].join('\n\n'),
  },
}));
