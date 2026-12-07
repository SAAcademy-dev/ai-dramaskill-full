import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const footer = '**다음에 할 일** ·';
const label = /다음에\s*할\s*일/g;
const guidance = '제작 채팅의 마지막 줄은 ' + footer
  + ' 현재 단계의 구체적인 행동 하나로 끝내세요. 제작 명령을 실행했다면 최신 student.next를 그 행동으로 사용하세요.';

function run(input) {
  const { hook_event_name: event, session_id: session, turn_id: turn, tool_input: tool } = input;
  if (typeof session !== 'string' || !session) return;
  const path = join(tmpdir(), 'ai-drama-kit-' + createHash('sha256').update(session).digest('hex') + '.json');
  let state = {};
  try { state = JSON.parse(readFileSync(path, 'utf8')); } catch { /* 최초 요청 */ }
  const save = value => writeFileSync(path, JSON.stringify(value), { mode: 0o600 });

  if (event === 'UserPromptSubmit') {
    const prompt = String(input.prompt ?? '').trim();
    const exempt = /다음에\s*할\s*일.{0,20}(?:빼|생략|쓰지\s*마|넣지\s*마)|(?:외에는|외에)\s*아무것도\s*(?:출력|쓰지)|(?:대사|대본|본문|한\s*줄)만\s*(?:출력|보여|답)/i.test(prompt);
    const production = /ai-drama-kit:make-drama|^\/make-drama\b|숏\s*드라마.{0,35}(?:만들|제작|시작|이어)|(?:이\s*(?:작품|영상|대본|장면)|참고\s*영상|컷\s*생성).{0,35}(?:만들|제작|이어|진행|정리|수정|영상까지)|대본.{0,15}(?:써\s*줘|작성해\s*줘|고쳐\s*줘)|\.(?:mp4|mov|mkv|webm)["']?\s*$/is.test(prompt);
    const draft = /^(?:캐릭터|등장인물|배역)[ \t]*[:：]?[ \t]*$/m.test(prompt)
      && /^(?:전체\s*상황|첫\s*장면|(?:상황|장면|씬|컷)\s*\d+)[ \t]*[.:：]/m.test(prompt);
    const resume = /^(?:이어서|계속|재개|다음\s*단계|어디까지\s*됐어|ㄱㄱ)(?:\s|[?!.]|해|만들|$)/.test(prompt);
    const postEdit = /(?:자막|효과음|배경\s*(?:음악|음)).{0,40}(?:넣어|붙여|입혀|깔아|추가해|편집해|맞춰)\s*(?:줘|주세요)/is.test(prompt);
    const active = !exempt && (production || draft || postEdit || (state.active && resume));
    save({ turn, active, exempt });
    if (active) return { hookSpecificOutput: { hookEventName: event, additionalContext: guidance } };
    return;
  }

  if (state.exempt || (state.turn && turn && state.turn !== turn)) return;
  if (event === 'PostToolUse') {
    if (!/\bnode(?:\.exe)?["']?\s+[^\r\n]*\bscripts[\\/]+(?:produce|edit-final)\.mjs(?=["'\s]|$)/i.test(tool?.command ?? '')) return;
    if (!state.active) save({ turn, active: true });
    return { hookSpecificOutput: { hookEventName: event, additionalContext: guidance } };
  }

  if (event !== 'Stop' || !state.active || input.stop_hook_active) return;
  const reply = input.last_assistant_message?.trim();
  if (!reply) return;
  const last = reply.split(/\r?\n/).at(-1).trim();
  if (last.startsWith(footer + ' ') && last.length > footer.length + 1 && reply.match(label)?.length === 1) return;
  return { decision: 'block', reason: guidance + ' 완료 보고의 마지막 줄만 보완하세요. 이미 끝낸 작업, 생성 요청, 파일 쓰기를 재실행하지 마세요.' };
}

try {
  const result = run(JSON.parse(readFileSync(0, 'utf8')));
  if (result) console.log(JSON.stringify(result));
} catch { /* 호스트 환경 오류가 제작을 막지 않도록 한다. */ }
