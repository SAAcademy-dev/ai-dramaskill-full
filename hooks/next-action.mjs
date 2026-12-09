import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const footer = '**다음에 할 일** ·';
const label = /다음에\s*할\s*일/g;
const crew = '새 숏드라마 제작의 상위 세션은 먼저 받은 원문을 작품 폴더에 보존하고 플러그인의 scripts/produce.mjs를 실행하세요. 작가 → 감독 → 구현 담당은 반환된 crew.task 순서대로 spawn_agent로 실제 호출하세요. 각 도구의 스키마에 맞게 작업 이름과 안내를 전달하고 GPT-6.2 Sol, low, 대화 상속 없음(fork_turns="none", 지원되는 경우)을 사용하세요. 하위 담당자는 재위임하지 않습니다.';
const guidance = '제작 채팅의 마지막 줄은 ' + footer
  + ' 현재 단계의 구체적인 행동 하나로 끝내세요. 제작 명령을 실행했다면 최신 student.next를 그 행동으로 사용하세요.';

const roles = { writer: '작가', director: '감독', builder: '구현 담당' };

function isScript(prompt) {
  const dialogue = [...prompt.matchAll(/(?:^|[.!?。！？”][ \t]+)[ \t]*(?:[-*][ \t]+)?([\p{L}][\p{L}\d _·-]{0,23})[ \t]*[:：][ \t]*\S/gmu)]
    .map(([, speaker]) => speaker.trim())
    .filter(speaker => !/^(?:제목|장르|캐릭터|등장인물|배역|장소|시간|행동|지문|줄거리|장면 ?\d*|씬 ?\d*|컷 ?\d*)$/.test(speaker));
  return new Set(dialogue).size >= 2 || dialogue.length > 0 &&
    /^\s*(?:\[\s*)?(?:#\s*\d+|(?:씬|장면|컷|SCENE|S\s*#)\s*\d+)(?:[\s.\]:：]|$)/im.test(prompt);
}

function productionResult(response) {
  const output = response?.output ?? response?.stdout ?? response;
  if (typeof output !== 'string') return output;
  const body = output.trim();
  // Codex shell results can prefix stdout with metadata before the JSON.
  const start = body.startsWith('{') ? 0 : body.indexOf('\n{') + 1;
  try { return JSON.parse(body.slice(start)); } catch { return; }
}

function run(input) {
  const { hook_event_name: event, session_id: session, turn_id: turn, tool_input: tool } = input;
  if (input.agent_id || typeof session !== 'string' || !session) return;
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
    const filePrompt = prompt.replace(/^@/, '').replace(/^(["'])(.+)\1$/, '$2');
    const sourcePath = /^(?:[A-Za-z]:[\\/])?[^\r\n?:!]+\.(?:txt|docx|mp4|mov|m4v|webm)$/i.test(filePrompt);
    const attachment = !prompt && Array.isArray(input.attachments) && input.attachments.some(file =>
      /\.(?:txt|docx|mp4|mov|m4v|webm)$/i.test(file?.path ?? file?.name ?? file));
    const create = production || draft || isScript(prompt) || sourcePath || attachment ||
      /^(?:영상|드라마|숏폼|쇼츠|\d+화)\s*(?:을|를)?\s*(?:만들어|제작해|시작해)/.test(prompt);
    const active = !exempt && (create || postEdit || state.active && resume);
    save({ turn, active, exempt });
    if (active) return { hookSpecificOutput: { hookEventName: event, additionalContext: create && !postEdit ? crew + '\n' + guidance : guidance } };
    return;
  }

  if (state.exempt || (state.turn && turn && state.turn !== turn)) return;
  if (event === 'PostToolUse') {
    if (!/\bnode(?:\.exe)?["']?\s+[^\r\n]*\bscripts[\\/]+(?:produce|edit-final)\.mjs(?=["'\s]|$)/i.test(tool?.command ?? '')) return;
    const producing = /\bproduce\.mjs\b/i.test(tool.command);
    const result = producing ? productionResult(input.tool_response) : undefined;
    const pendingRole = typeof result?.project === 'string' && result?.stage && Object.hasOwn(roles, result.crew?.task?.role)
      ? result.crew.task.role : undefined;
    save({ turn, active: true, pendingRole: result?.stage ? pendingRole : state.pendingRole });
    const dispatch = pendingRole
      ? `제작 명령이 ${roles[pendingRole]}의 crew.task를 반환했습니다. 이 턴에서 바로 해당 하위 에이전트를 호출하고 결과 확인 뒤 제작 명령을 다시 실행하세요. 호출이 실제로 차단되면 역할과 원인을 알려 주세요.\n`
      : '';
    return { hookSpecificOutput: { hookEventName: event, additionalContext: dispatch + guidance } };
  }

  if (event !== 'Stop' || !state.active || input.stop_hook_active) return;
  const reply = input.last_assistant_message?.trim();
  if (!reply) return;
  const last = reply.split(/\r?\n/).at(-1).trim();
  if (Object.hasOwn(roles, state.pendingRole)) return { decision: 'block',
    reason: `마지막 제작 명령에서 ${roles[state.pendingRole]} 작업이 남았습니다. 이미 호출했다면 기존 담당자의 결과를 확인하고 제작 명령을 다시 실행하세요. 아직 호출 전이면 현재 crew.task를 수행하세요. 도구가 없거나 차단됐다면 실제 사유를 알려 주세요. ${guidance}` };
  if (last.startsWith(footer + ' ') && last.length > footer.length + 1 && reply.match(label)?.length === 1) return;
  return { decision: 'block', reason: guidance + ' 완료 보고의 마지막 줄만 보완하세요. 이미 끝낸 작업, 생성 요청, 파일 쓰기를 재실행하지 마세요.' };
}

try {
  const result = run(JSON.parse(readFileSync(0, 'utf8')));
  if (result) console.log(JSON.stringify(result));
} catch { /* 호스트 환경 오류가 제작을 막지 않도록 한다. */ }
