import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { lessonModel, lessonRequest, nextLesson } from '../scripts/student-lesson.mjs';

const footer = '**다음에 할 일** ·';
const label = /다음에\s*할\s*일/g;
// Claude Code는 CLAUDE_PLUGIN_ROOT만, Codex는 PLUGIN_ROOT를 훅 환경에 넣는다.
export const claudeCode = Boolean(process.env.CLAUDE_PLUGIN_ROOT) && !process.env.PLUGIN_ROOT;
const claudeAgents = 'ai-drama-kit:drama-writer, ai-drama-kit:drama-director, ai-drama-kit:drama-builder';
const claudeCrew = '새 숏드라마 제작의 상위 세션은 먼저 받은 원문을 작품 폴더에 보존하고 플러그인의 scripts/produce.mjs를 실행하세요. 작가 → 감독 → 구현 담당은 반환된 crew.task 순서대로 Agent 도구의 subagent_type ' + claudeAgents + '로 실제 호출하세요. 프롬프트에 crew.task 전체(JSON)와 플러그인 폴더 경로를 넣고, 앞 대화는 넘기지 마세요. 하위 담당자는 재위임하지 않습니다.';
const codexCrew = '새 숏드라마 제작의 상위 세션은 먼저 받은 원문을 작품 폴더에 보존하고 플러그인의 scripts/produce.mjs를 실행하세요. 작가 → 감독 → 구현 담당은 반환된 crew.task 순서대로 spawn_agent로 실제 호출하세요. 각 도구의 스키마에 맞게 작업 이름과 안내를 전달하고 GPT-6.2 Sol, low, 대화 상속 없음(fork_turns="none", 지원되는 경우)을 사용하세요. 하위 담당자는 재위임하지 않습니다.';
const crew = claudeCode ? claudeCrew : codexCrew;
const guidance = '제작 채팅의 마지막 줄은 ' + footer
  + ' 현재 단계의 구체적인 행동 하나로 끝내세요. 사용자가 수업 단계의 종료점이나 확인 대기를 지정했으면 그때 필요한 확인 또는 다음 명령을 안내하세요. 그 외에는 최신 제작 명령의 student.next를 사용하세요.';

const roles = { writer: '작가', director: '감독', builder: '구현 담당' };
const revision = `기존 작품의 연출·대사·음성·테이크를 바꾸는 요청이면 제작요청.md에 담당 재검토와 재검토 범위를 적고 scripts/produce.mjs를 실행하세요. 반환된 역할의 기존 담당자에게 ${claudeCode ? 'SendMessage로 이어서(세션이 없으면 같은 역할 에이전트를 새로 호출)' : 'followup_task로'} 맡기고 결과를 확인하세요. 목소리 교체는 감독이 연기와 연결을 판정하고 구현 담당이 음원과 적용 구간을 인계합니다. 단순 재개는 남은 작업부터 진행하세요.`;
// 하위 담당자 호출 도구: Claude Code는 Agent(구 Task)·SendMessage, Codex는 spawn_agent·followup_task·send_input.
const agentTools = /^(?:Agent|Task|SendMessage|spawn_agent|followup_task|send_input)$/;
const roleAgent = role => new RegExp(`drama-(?:${Object.hasOwn(roles, role) ? role : Object.keys(roles).join('|')})\\b`);

// 호스트가 PostToolUse를 보내지 않는 도구도 있으므로, 마지막 제작 명령 뒤의 대화 기록에서 호출을 찾는다.
function dispatchedInTranscript(path, role) {
  if (typeof path !== 'string' || !path) return false;
  try {
    const size = statSync(path).size;
    const length = Math.min(size, 4 * 1024 * 1024);
    const buffer = Buffer.alloc(length);
    const fd = openSync(path, 'r');
    try { readSync(fd, buffer, 0, length, size - length); } finally { closeSync(fd); }
    const text = buffer.toString('utf8');
    const runs = [...text.matchAll(/scripts[\\/]+produce\.mjs/g)];
    const after = text.slice(runs.length ? runs.at(-1).index : 0);
    return /"name"\s*:\s*"(?:SendMessage|spawn_agent|followup_task|send_input)"/.test(after)
      || [...after.matchAll(/"(?:subagent_type|agent_type)"\s*:\s*"([^"]*)"/g)].some(([, type]) => roleAgent(role).test(type));
  } catch { return false; }
}
const resumeWork = '기존 작품의 제작요청.md, progress.json과 접수 기록부터 읽고 남은 작업을 이어가세요. 기존 제작 경로와 수업 단계의 확인 대기를 유지하세요.';
const lessonWork = '수업 상태는 작품의 수업메모.md에 다음 수업 단계: N으로 기록하세요. 1단계 작업은 2, 사진 요청은 3, 견적은 4, 한도 승인과 수신은 5로 기록한 뒤 제작 명령을 실행하세요. 5단계 합본 요청이 오면 6으로 업데이트하세요. 응답에서 따옴표나 괄호로 시작하거나 끝나는 어절은 굵게 표시하지 마세요.';
const lessonHeadings = ['개요', '배역', '장소', '소품', '기준 사진 프롬프트'];

function lessonReply(state, reply) {
  const codeBlocks = [...reply.matchAll(/^`{3}text[ \t]*\r?\n([\s\S]*?)\r?\n^`{3}[ \t]*$/gm)].map(match => match[1].replace(/\r\n/g, '\n'));
  if (state.lessonCommand && !codeBlocks.includes(state.lessonCommand)) return '제작 명령이 반환한 student.lessonCommand를 text 코드 블록에 원문 그대로 넣으세요.';
  if (state.approvalCommand && !codeBlocks.includes(state.approvalCommand)) return '승인 문장 도구의 출력 전문을 text 코드 블록에 원문 그대로 넣으세요.';
  const prose = reply.replace(/^`{3}[^\n]*\n[\s\S]*?^`{3}[^\n]*$/gm, '').replace(/`[^`\n]+`/g, '');
  if (state.preparation && !lessonHeadings.every(heading => {
    const section = reply.split(new RegExp(`^### ${heading}[ \\t]*$`, 'm'))[1]?.split(/^### /m)[0];
    return section?.trim().length > 0;
  })) return 'student.preparation의 개요·배역·장소·소품·기준 사진 프롬프트를 채팅 본문에 표시하세요.';
  if ([...prose.matchAll(/\*\*([^*\n]+)\*\*/g)].some(([, part]) => /^[“”"'‘’〈〉《》()[\]{}]|[“”"'‘’〈〉《》()[\]{}]$/u.test(part.trim()))) {
    return '따옴표나 괄호로 시작하거나 끝나는 구간의 굵은 표시를 평문으로 고치세요.';
  }
}
const resumeOrder = /^(?:AI\s*숏드라마\s*제작\s*키트로\s*)?(?:(?:같은|이)\s*(?:작품|회차)(?:을|를)?\s*)?(?:이어서\s*(?:만들어|해|진행해)|계속\s*(?:만들어|해|진행해)?|재개\s*(?:해)?|이어서|ㄱㄱ)[ \t]*(?:줘|주세요)?(?:[.!?。！？](?=\s|$)|\s*$|\r?\n|[ \t]+(?:output[\\/]|작품\s*폴더))/i;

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

function projectsIn(cwd) {
  const inProgress = project => {
    try {
      const { stage } = JSON.parse(readFileSync(join(project, 'progress.json'), 'utf8'));
      return typeof stage === 'string' && stage.trim() && stage !== '완성' && stage !== '대본 완료';
    } catch { return false; }
  };
  if (inProgress(cwd)) return [cwd];
  const output = join(cwd, 'output');
  try {
    return readdirSync(output, { withFileTypes: true })
      .filter(entry => entry.isDirectory())
      .map(entry => join(output, entry.name))
      .filter(inProgress)
      .sort();
  } catch { return []; }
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
    // 새 작품을 만들며 참고 영상의 상황을 바꾸라는 문장과, 바꿀 방법을 묻는 질문은 기존 작품 수정이 아니다.
    const newWork = /(?:대본|원고|영상|링크).{0,40}(?:참고해서|으로|로)\s*.{0,20}(?:숏\s*드라마|영상)\s*(?:을|를)?\s*(?:만들어|제작해)/s.test(prompt);
    const question = /(?:어떻게|뭘로|무엇으로).{0,20}(?:바꿀|할|고칠)|[?？]\s*$/.test(prompt);
    const revise = !newWork && !question && (state.active || /영상|드라마|콘티|테이크|\d+\s*(?:컷|숏)/.test(prompt))
      && /(?:콘티|컷|숏|테이크|목소리|더빙|연출|영상).{0,45}(?:다시\s*(?:만들|만드|짜|찍|생성)|교체해|바꿔|통일해|고쳐|재제작)/s.test(prompt);
    const filePrompt = prompt.replace(/^@/, '').replace(/^(["'])(.+)\1$/, '$2');
    const sourcePath = /^(?:[A-Za-z]:[\\/])?[^\r\n?:!]+\.(?:txt|docx|mp4|mov|m4v|webm)$/i.test(filePrompt);
    const attachment = !prompt && Array.isArray(input.attachments) && input.attachments.some(file =>
      /\.(?:txt|docx|mp4|mov|m4v|webm)$/i.test(file?.path ?? file?.name ?? file));
    const script = isScript(prompt);
    const create = production || draft || script || sourcePath || attachment ||
      /^(?:영상|드라마|숏폼|쇼츠|\d+화)\s*(?:을|를)?\s*(?:만들어|제작해|시작해)/.test(prompt);
    const hasProduction = state.hasProduction ?? state.active;
    const explicitResume = !script && !draft && resumeOrder.test(prompt);
    const cwd = resolve(typeof input.cwd === 'string' && input.cwd ? input.cwd : process.cwd());
    if (/(?:제작\s*)?키트(?:와|랑|하고)?\s*Higgsfield(?:\s*MCP)?.{0,50}(?:사용\s*가능한지|연결\s*(?:됐|되었|되어\s*있)는지)/i.test(prompt)) {
      const candidates = projectsIn(cwd).filter(project => existsSync(join(project, '제작요청.md')));
      const selected = existsSync(join(cwd, '제작요청.md')) ? cwd : candidates.length === 1 ? candidates[0] : undefined;
      const { id, name } = lessonModel(selected ?? cwd);
      save({ turn, lesson: true });
      return { hookSpecificOutput: { hookEventName: event, additionalContext: `제작 키트와 Higgsfield MCP 연결을 확인하세요. ${selected ? '선택 작품' : '작품 미지정 시 기본'} 모델은 ${name}(${id})입니다. MCP models_explore에 action "get", model_id "${id}"를 전달해 이 모델을 조회하세요. 서비스 기본 목록의 모델은 수업 모델 선택에 쓰지 마세요.` } };
    }
    // 수업 단계의 한 줄 명령: 1단계는 새 작품, 나머지는 진행 중인 작품을 이어 간다.
    const step = !exempt && !script && !draft ? lessonRequest(prompt) : null;
    const quoteApproval = /(?:견적|비용)\s*(?:을|를)?\s*승인/.test(prompt);
    const stepResume = step?.number > 1 || quoteApproval;
    const projects = !exempt && !hasProduction && (explicitResume || stepResume) ? projectsIn(cwd) : [];
    const continuing = !script && !draft && (
      explicitResume && (production || projects.length > 0) || hasProduction && (resume || explicitResume)
      || stepResume && (hasProduction || projects.length > 0)
    );
    const active = !exempt && (create || step?.number === 1 || postEdit || revise || continuing);
    const keepPending = continuing || !active;
    const lesson = /수업\s*(?:단계|메모)|[2-6]\s*단계\s*(?:문장|승인)|합본\s*전에\s*멈춰/.test(prompt) || Boolean(step) && active || state.lesson && continuing;
    save({ turn, active, exempt, lesson, hasProduction: hasProduction || active,
      needsFollowup: keepPending ? revise || state.needsFollowup : revise,
      pendingRole: keepPending ? state.pendingRole : undefined });
    if (active) {
      const paths = projects.map(project => relative(cwd, project) || '.');
      let resumeContext = resumeWork;
      if (paths.length === 1) resumeContext += ' 사용자가 작품을 따로 지정하지 않았다면 작업 폴더에서 찾은 이 작품을 사용하세요. ' + JSON.stringify(paths[0]);
      if (paths.length > 1) resumeContext = '진행 중 작품 후보: ' + JSON.stringify(paths)
        + '. 요청이나 앞 대화에서 작품을 특정할 수 없으면 먼저 후보를 보여 주고 작품 하나를 선택받으세요. ' + resumeWork;
      const instruction = continuing ? [resumeContext, revision].join('\n') : revise ? revision : (create || step) && !postEdit ? crew : '';
      const stepWork = step && `수업 ${step.number}단계 한 줄 명령입니다. 아래 전체 지시를 이 요청의 내용으로 따르세요.\n${step.detail}`;
      return { hookSpecificOutput: { hookEventName: event, additionalContext: [instruction, stepWork, lesson && lessonWork, guidance].filter(Boolean).join('\n') } };
    }
    return;
  }

  if (state.exempt || (state.turn && turn && state.turn !== turn)) return;
  if (event === 'PreToolUse' && state.lesson && /^mcp__[^\s]*higgsfield[^\s]*__show_generations$/i.test(input.tool_name ?? '')) {
    return { hookSpecificOutput: { hookEventName: event, permissionDecision: 'deny',
      permissionDecisionReason: '계정 전체 위젯에는 다른 작품이 나타납니다. 이번 작품·회차 폴더로 제한한 list_project_assets 또는 확인된 작업 ID의 jobs_wait를 사용하세요.' } };
  }
  if (event === 'PostToolUse' && agentTools.test(input.tool_name ?? '')) {
    // 역할 에이전트를 호출했으면 Stop 훅이 그 결과를 기다리는 응답을 막지 않는다.
    const type = tool?.subagent_type ?? tool?.agent_type;
    const counts = !/^(?:Agent|Task)$/.test(input.tool_name) || typeof type === 'string' && roleAgent(state.pendingRole).test(type);
    if (counts && (state.pendingRole || state.needsFollowup)) save({ ...state, dispatched: true });
    return;
  }
  if (event === 'PostToolUse') {
    const command = tool?.command ?? tool?.cmd ?? '';
    if (/\bnode(?:\.exe)?["']?\s+[^\r\n]*\bscripts[\\/]+student-lesson\.mjs(?=["'\s]|$)/i.test(command)) {
      const response = input.tool_response?.output ?? input.tool_response?.stdout ?? input.tool_response;
      const approvalCommand = typeof response === 'string' && response.replace(/\r\n/g, '\n').match(/^\d+화 [^\n]+ \d+(?:\.\d{1,3})?크레딧 승인, 영상 만들어 줘$/m)?.[0];
      if (approvalCommand) save({ ...state, turn, active: true, approvalCommand });
      return;
    }
    if (!/\bnode(?:\.exe)?["']?\s+[^\r\n]*\bscripts[\\/]+(?:produce|edit-final)\.mjs(?=["'\s]|$)/i.test(command)) return;
    const producing = /\bproduce\.mjs\b/i.test(command);
    const result = producing ? productionResult(input.tool_response) : undefined;
    const pendingRole = typeof result?.project === 'string' && result?.stage && Object.hasOwn(roles, result.crew?.task?.role)
      ? result.crew.task.role : undefined;
    save({ ...state, turn, active: true, hasProduction: true, needsFollowup: state.needsFollowup && !result?.crew?.followup,
      lesson: state.lesson || (typeof result?.project === 'string' && Boolean(nextLesson(result.project))),
      lessonCommand: result?.student?.lessonCommand, preparation: Boolean(result?.student?.preparation),
      pendingRole: result?.stage ? pendingRole : state.pendingRole, dispatched: false, waitNotified: false, waitFooterBlocked: false });
    const dispatch = pendingRole
      ? `제작 명령이 ${roles[pendingRole]}의 crew.task를 반환했습니다. ${result.crew.task.dispatch === 'followup_task' ? (claudeCode ? '기존 담당 에이전트에 SendMessage로 이어서 맡기고 없으면 같은 역할만 새로 호출하세요.' : '기존 담당자를 followup_task로 호출하고 세션이 없으면 같은 역할만 새로 여세요.') : (claudeCode ? `이 턴에서 바로 Agent 도구로 ai-drama-kit:drama-${pendingRole} 하위 에이전트를 호출하세요.` : '이 턴에서 바로 해당 하위 에이전트를 호출하세요.')} 결과 확인 뒤 제작 명령을 다시 실행하세요. 호출이 실제로 차단되면 역할과 원인을 알려 주세요.\n`
      : '';
    const lessonContext = [
      result?.student?.lessonCommand && 'student.lessonCommand를 text 코드 블록에 원문 그대로 싣고 마지막 줄은 student.next를 사용하세요.',
      result?.student?.preparation && 'student.preparation의 다섯 항목과 프롬프트 예시를 채팅 본문에 표시하세요.',
      result?.student?.approvalTool && '실제 컷별 견적을 확인한 뒤 student.approvalTool을 작품 경로·회차·합계로 실행하고 출력 전문을 text 코드 블록에 넣으세요.',
    ].filter(Boolean).join('\n');
    return { hookSpecificOutput: { hookEventName: event, additionalContext: [dispatch, lessonContext, guidance].filter(Boolean).join('\n') } };
  }

  if (event !== 'Stop' || !state.active || input.stop_hook_active) return;
  const reply = input.last_assistant_message?.trim();
  if (!reply) return;
  const issue = lessonReply(state, reply);
  if (issue) return { decision: 'block', reason: issue };
  const last = reply.split(/\r?\n/).at(-1).trim();
  const footerDone = last.startsWith(footer + ' ') && last.length > footer.length + 1 && reply.match(label)?.length === 1;
  const footerReason = guidance + ' 완료 보고의 마지막 줄만 보완하세요. 이미 끝낸 작업, 생성 요청, 파일 쓰기를 재실행하지 마세요.';
  const pending = Object.hasOwn(roles, state.pendingRole);
  if (pending || state.needsFollowup) {
    // 하위 담당자를 이미 불렀거나 한 번 안내했으면 결과를 기다리는 응답을 반복해서 막지 않는다.
    if (state.dispatched || state.waitNotified || dispatchedInTranscript(input.transcript_path, state.pendingRole)) {
      if (footerDone || state.waitFooterBlocked) return;
      save({ ...state, dispatched: true, waitFooterBlocked: true });
      return { decision: 'block', reason: footerReason };
    }
    save({ ...state, waitNotified: true });
    if (state.needsFollowup) return { decision: 'block', reason: '이번 수정 요청의 담당 재검토가 아직 확인되지 않았습니다. 맡은 역할과 범위를 기록하고 기본 제작 명령의 crew.task를 수행하세요. 호출이나 기록이 차단되면 해당 단계와 원인을 알려 주세요.' };
    return { decision: 'block',
      reason: `마지막 제작 명령에서 ${roles[state.pendingRole]} 작업이 남았습니다. 아직 호출 전이면 현재 crew.task를 수행하세요. 이미 호출해 작업 중이면 결과를 기다리고, 끝나면 결과를 확인한 뒤 제작 명령을 다시 실행하세요. 도구가 없거나 차단됐다면 실제 사유를 알려 주세요. ${guidance}` };
  }
  if (footerDone) return;
  return { decision: 'block', reason: footerReason };
}

try {
  const result = run(JSON.parse(readFileSync(0, 'utf8')));
  if (result) console.log(JSON.stringify(result));
} catch { /* 호스트 환경 오류가 제작을 막지 않도록 한다. */ }
