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
      workflow,
    ].join('\n\n'),
  },
}));
