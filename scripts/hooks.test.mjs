import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { approvalCommand, lessonCommand, lessonDetail, lessonRequest } from './student-lesson.mjs';

const nextAction = fileURLToPath(new URL('../hooks/next-action.mjs', import.meta.url));
const sessionStart = fileURLToPath(new URL('../hooks/session-start.mjs', import.meta.url));
const footer = /\*\*다음에 할 일\*\*/;
const resumePrompts = [
  '이어서 만들어줘',
  '같은 작품 이어서 해',
  '이 작품 이어서 만들어줘',
  '계속해 줘',
  'AI 숏드라마 제작 키트로 이 작품을 이어서 만들어줘.',
  '이 작품 이어서 만들어줘. 이전 설정을 유지해 줘.',
  '이어서 만들어줘\n은하수',
  '이어서',
];

function fixture(t, extraEnv = {}) {
  const cwd = mkdtempSync(join(tmpdir(), '제작 훅 '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const env = { ...process.env, PLUGIN_ROOT: '', CLAUDE_PLUGIN_ROOT: '', TMPDIR: cwd, TMP: cwd, TEMP: cwd, ...extraEnv };
  function run(input, hook = nextAction) {
    const result = spawnSync(process.execPath, [hook], { input: JSON.stringify({ cwd, ...input }), encoding: 'utf8', env });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout ? JSON.parse(result.stdout) : undefined;
  }
  function prompt(text, session_id, turn_id = '1') {
    return run({ hook_event_name: 'UserPromptSubmit', session_id, turn_id, prompt: text })?.hookSpecificOutput.additionalContext;
  }
  function project(name, stage = '영상 생성') {
    const folder = join(cwd, 'output', name);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, 'progress.json'), JSON.stringify({ stage }));
    return folder;
  }
  return { run, prompt, project };
}

test('새 세션의 재개 요청은 진행 중인 작품의 기록을 안내한다', t => {
  const f = fixture(t);
  f.project('은하수');
  f.project('이미 완성', '완성');
  f.project('대본만 완료', '대본 완료');
  for (const [i, text] of resumePrompts.entries()) {
    const context = f.prompt(text, '새 세션 ' + i);
    assert.match(context, /제작요청\.md, progress\.json과 접수 기록/);
    assert.match(context, /은하수/);
    assert.match(context, footer);
    assert.doesNotMatch(context, /spawn_agent|이미 완성|대본만 완료/);
  }
});

test('작품이 여러 개면 선택을 안내하고 작품 폴더를 직접 열면 그 기록을 사용한다', t => {
  const f = fixture(t);
  const project = f.project('아침', '자료 준비');
  f.project('저녁', '검수 대기');
  const context = f.prompt('이어서 만들어줘', '후보 선택');
  assert.match(context, /후보:.*아침.*저녁/);
  assert.match(context, /작품 하나를 선택/);
  const direct = f.run({ cwd: project, session_id: '작품 폴더', turn_id: '1', hook_event_name: 'UserPromptSubmit', prompt: '이어서 만들어줘' });
  assert.match(direct.hookSpecificOutput.additionalContext, /작업 폴더에서 찾은 이 작품/);
  assert.doesNotMatch(direct.hookSpecificOutput.additionalContext, /저녁/);
});

test('같은 세션에서 일반 질문 뒤에도 재개하고 일반 답변에는 꼬리말을 강제하지 않는다', t => {
  const f = fixture(t);
  const session_id = '수업 채팅';
  assert.match(f.prompt('이 대본으로 숏드라마 만들어줘', session_id), /spawn_agent/);
  assert.equal(f.prompt('오늘 점심 메뉴 추천해 줘', session_id, '2'), undefined);
  assert.equal(f.run({ hook_event_name: 'Stop', session_id, turn_id: '2', last_assistant_message: '비빔밥을 추천해요.' }), undefined);
  for (const [i, text] of resumePrompts.entries()) {
    if (i > 0) assert.equal(f.prompt('오늘 점심 메뉴 추천해 줘', session_id, String(i * 2 + 2)), undefined);
    const context = f.prompt(text, session_id, String(i * 2 + 3));
    assert.match(context, /남은 작업을 이어가세요/);
    assert.match(context, footer);
    assert.doesNotMatch(context, /spawn_agent/);
  }
});

test('대본 본문과 일반 문장을 재개로 처리하지 않는다', t => {
  const f = fixture(t);
  assert.equal(f.prompt('이어서 만들어줘', '작품 없음'), undefined);
  f.project('은하수');
  assert.equal(f.prompt('이어서 점심 메뉴를 소개합니다.', '일반 문장'), undefined);
  assert.equal(f.prompt('“이어서 만들어줘”라고 말하는 장면이야.', '인용'), undefined);
  const script = '이어서\n장면 2: 부엌\n윤서: 계속해 줘.\n태우: 여기서 기다릴게.';
  const session_id = '대본 채팅';
  assert.match(f.prompt('이 대본으로 숏드라마 만들어줘', session_id), /spawn_agent/);
  const context = f.prompt(script, session_id, '2');
  assert.match(context, /spawn_agent/);
  assert.doesNotMatch(context, /기존 작품의 제작요청/);
});

test('세션 시작 훅은 MCP 방식의 컷 생성에만 화면 조작 제한을 적용한다', t => {
  const f = fixture(t);
  const { additionalContext } = f.run({}, sessionStart).hookSpecificOutput;
  assert.match(additionalContext, /이 MCP 경로의 컷 생성에는 브라우저나 computer use를 사용하지 마세요/);
  assert.match(additionalContext, /기존 Studio\(short-drama\) 작품과 사용자가 브라우저 입력을 지정한 작품/);
  assert.match(additionalContext, /Higgsfield MCP: 사용 안 함/);
});

test('수업 훅은 지정 모델을 확인하고 계정 전체 갤러리만 차단한다', t => {
  const f = fixture(t);
  const prompt = 'AI 숏드라마 제작 키트와 Higgsfield MCP 도구가 이 채팅에서 사용 가능한지 확인해 줘.';
  assert.match(f.prompt(prompt, '기본'), /action "get", model_id "kling_4_0_flash"/);
  const project = f.project('작품 A');
  writeFileSync(join(project, '제작요청.md'), '영상 모델: Seedance 2.5(seedance_2_5)');
  assert.match(f.prompt(prompt, '선택'), /model_id "seedance_2_5"/);
  const event = { hook_event_name: 'PreToolUse', session_id: '선택', turn_id: '1' };
  assert.equal(f.run({ ...event, tool_name: 'mcp__higgsfield__show_generations' }).hookSpecificOutput.permissionDecision, 'deny');
  assert.equal(f.run({ ...event, tool_name: 'mcp__higgsfield__list_project_assets' }), undefined);
  assert.equal(f.run({ ...event, tool_name: 'mcp__higgsfield__show_generations', session_id: '일반' }), undefined);
});

test('수업 훅은 요약, 정확한 다음 문장과 승인 문장을 검사한다', t => {
  const f = fixture(t);
  const project = f.project('수업');
  const session = { session_id: '정확한 수업 문장', turn_id: '1' };
  f.prompt('AI 숏드라마를 만들어줘. 수업 단계와 확인 대기를 기록해 줘.', session.session_id);
  const post = { ...session, hook_event_name: 'PostToolUse', tool_input: { cmd: 'node scripts/produce.mjs' } };
  const check = message => f.run({ ...session, hook_event_name: 'Stop', last_assistant_message: message + '\n**다음에 할 일** · 위 문장을 보내 주세요.' });
  const fence = content => '```text\n' + content + '\n```';
  const command = lessonCommand(2);
  f.run({ ...post, tool_response: JSON.stringify({ project, stage: '자료 준비', student: { lessonCommand: command, preparation: '요약' } }) });
  assert.match(check('사진부터 만들어 주세요.').reason, /원문 그대로/);
  assert.match(check(fence(command)).reason, /채팅 본문/);
  const summary = ['개요', '배역', '장소', '소품', '기준 사진 프롬프트'].map(heading => '### ' + heading + '\n설정').join('\n');
  assert.match(check(summary + '\n**12번 컷(52.917–56.542초)**\n' + fence(command)).reason, /굵은 표시/);
  assert.match(check(summary + '\n**“대사”**\n' + fence(command)).reason, /굵은 표시/);
  assert.equal(check(summary + '\n' + fence(command)), undefined);
  for (const [model, cost] of [['Seedance 2.5', '399'], ['Kling 4.0 Flash', '85.5']]) {
    const approval = approvalCommand(1, model, cost);
    assert.equal(approval, `1화 ${model} ${cost}크레딧 승인, 영상 만들어 줘`);
    assert.match(lessonDetail(4), /감독이 앞 영상의 화면·화자·대사와 실제 사용할 연결 프레임을 확인/);
    f.run({ ...post, tool_response: JSON.stringify({ project, stage: '회차 준비' }) });
    f.run({ ...post, tool_input: { cmd: 'node scripts/student-lesson.mjs' }, tool_response: approval });
    assert.match(check(fence(approval.replace(' 승인', ''))).reason, /출력 전문/);
    assert.equal(check(fence(approval)), undefined);
  }
});

test('수업 단계는 한 줄 명령만으로 전체 지시를 적용한다', t => {
  const f = fixture(t);
  assert.equal(f.prompt('기준 사진 만들어 줘. 비용 견적 먼저 보여 줘', '작품 없음'), undefined);
  const first = f.prompt('첨부한 대본으로 실사풍 숏드라마 만들어 줘. 장면 목록이랑 컷 수 먼저 보여 주고 사진 만들기 전에 멈춰 줘', '한 줄 수업');
  assert.match(first, /수업 1단계 한 줄 명령/);
  assert.ok(first.includes(lessonDetail(1)));
  assert.match(first, /spawn_agent/);
  assert.match(first, /다음 수업 단계: N/);
  for (const text of ['첨부한 영상 참고해서 실사풍 숏드라마 만들어 줘. 장면 목록이랑 컷 수 먼저 보여 주고 사진 만들기 전에 멈춰 줘',
    '이 링크 영상 참고해서 애니메이션풍 숏드라마 만들어 줘. 장면 목록이랑 컷 수 먼저 보여 주고 사진 만들기 전에 멈춰 줘: https://youtube.com/shorts/abc']) {
    assert.equal(lessonRequest(text)?.number, 1, text);
  }
  f.project('수업 작품');
  const steps = [
    ['기준 사진 만들어 줘. 비용 견적 먼저 보여 줘', 2],
    ['콘티 만들고 영상 견적 보여 줘', 3],
    ['합본 만들어 줘', 5],
    ['검수 결과: 3번 컷 0:12~0:18 발음 정상', 6],
  ];
  for (const [i, [text, number]] of steps.entries()) {
    const context = f.prompt(text, '한 줄 수업', String(i + 2));
    assert.match(context, new RegExp(`수업 ${number}단계 한 줄 명령`));
    assert.ok(context.includes(number === 6 ? lessonDetail(6) + '\n수강생이 보낸 검수 내용: ' + text : lessonDetail(number)));
    assert.match(context, /남은 작업을 이어가세요/);
  }
  const approval = f.prompt('100크레딧 승인, 영상 만들어 줘', '새 채팅 승인');
  assert.match(approval, /현재 회차의 작품에 지정한 영상 모델 영상 생성 한도를 100크레딧으로 승인해/);
  assert.match(approval, /수업 작품/);
  const filled = f.prompt(approvalCommand(1, 'Kling 4.0 Flash(720p·9:16)', '85.5'), '복사한 승인');
  assert.match(filled, /이어서 1화의 Kling 4\.0 Flash\(720p·9:16\) 영상 생성 한도를 85\.5크레딧으로 승인해/);
  const single = f.prompt('1번 컷만 7.5크레딧 승인, 영상 만들어 줘', '첫 장면 시연');
  assert.match(single, /한도를 7\.5크레딧으로 승인해/);
  assert.match(single, /1번 컷만 제출해 줘/);
  assert.match(f.prompt('사진 견적 승인', '사진 승인'), /남은 작업을 이어가세요/);
  assert.match(f.prompt('숏드라마 키트랑 Higgsfield 연결됐는지 확인해 줘', '짧은 연결 확인'), /model_id "kling_4_0_flash"/);
  assert.equal(f.prompt('오늘 점심 메뉴 추천해 줘', '일반 질문'), undefined);
  const block = session_id => f.run({ hook_event_name: 'Stop', session_id, turn_id: '1', last_assistant_message: '정리했습니다.\n**다음에 할 일** · 확인해 주세요.' });
  const changed = '첨부한 영상 참고해서 실사풍 숏드라마 만들어 줘. 장면 목록이랑 컷 수 먼저 보여 주고 사진 만들기 전에 멈춰 줘. 상황은 호텔 레스토랑 상견례로, 아들은 변호사로 바꿔 줘';
  assert.match(f.prompt(changed, '상황 변경 신작'), /수업 1단계 한 줄 명령/);
  assert.equal(block('상황 변경 신작'), undefined);
  f.prompt('레퍼런스 영상이랑 링크 쓸때는 상황만 살짝 바꿔서. 어떻게 바꿀거야?', '변경 질문');
  assert.equal(block('변경 질문'), undefined);
  assert.match(f.prompt('이 영상 3번 컷 목소리 바꿔 줘', '실제 수정'), /담당 재검토/);
});

test('Claude Code 훅은 하위 에이전트와 이미지·로그인 안내를 Claude Code 방식으로 바꾼다', t => {
  const f = fixture(t, { CLAUDE_PLUGIN_ROOT: fileURLToPath(new URL('..', import.meta.url)) });
  const start = f.run({ hook_event_name: 'SessionStart', session_id: 'claude-start' }, sessionStart).hookSpecificOutput.additionalContext;
  assert.match(start, /이 세션은 Claude Code입니다/);
  assert.match(start, /ai-drama-kit:drama-writer/);
  assert.match(start, /\/mcp/);
  const context = f.prompt('이 대본으로 숏드라마 만들어줘', 'claude-crew');
  assert.match(context, /subagent_type ai-drama-kit:drama-writer/);
  assert.doesNotMatch(context, /spawn_agent/);
  const codex = fixture(t, { PLUGIN_ROOT: 'codex' });
  assert.doesNotMatch(codex.run({ hook_event_name: 'SessionStart', session_id: 'codex-start' }, sessionStart).hookSpecificOutput.additionalContext, /이 세션은 Claude Code입니다/);
});

test('하위 담당자를 호출한 뒤에는 Stop 훅이 대기 응답을 반복해서 막지 않는다', t => {
  const f = fixture(t, { CLAUDE_PLUGIN_ROOT: fileURLToPath(new URL('..', import.meta.url)) });
  const project = f.project('대기');
  const waiting = '작가 결과를 기다리고 있습니다.\n**다음에 할 일** · 작가 결과가 오면 제작 명령을 다시 실행하세요.';
  const produce = session_id => f.run({ hook_event_name: 'PostToolUse', session_id, tool_name: 'Bash', tool_input: { command: 'node scripts/produce.mjs "output/대기"' },
    tool_response: JSON.stringify({ project, stage: '대본 정리', crew: { task: { role: 'writer' } } }) });
  const stop = (session_id, message = waiting) => f.run({ hook_event_name: 'Stop', session_id, last_assistant_message: message });

  // 호출 전: 한 번 안내하고, 같은 사유로 다시 막지 않는다.
  f.prompt('이 대본으로 숏드라마 만들어줘', '호출 전');
  assert.match(produce('호출 전').hookSpecificOutput.additionalContext, /Agent 도구로 ai-drama-kit:drama-writer를 호출/);
  assert.match(stop('호출 전').reason, /작가 작업이 남았습니다/);
  assert.equal(stop('호출 전'), undefined);

  // 호출 후: 대기 응답은 막지 않고, 마지막 줄 누락도 한 번만 안내한다.
  f.prompt('이 대본으로 숏드라마 만들어줘', '호출 후');
  produce('호출 후');
  const call = { hook_event_name: 'PostToolUse', session_id: '호출 후', tool_name: 'Agent' };
  f.run({ ...call, tool_input: { subagent_type: 'Explore' } });
  f.run({ ...call, tool_input: { subagent_type: 'ai-drama-kit:drama-writer', run_in_background: true } });
  for (let i = 0; i < 5; i++) assert.equal(stop('호출 후'), undefined);
  assert.match(stop('호출 후', '아직 작업 중입니다.').reason, /마지막 줄만 보완/);
  assert.equal(stop('호출 후', '아직 작업 중입니다.'), undefined);

  // 같은 결과의 제작 명령은 안내를 다시 주입하지 않지만, 남은 역할은 다시 한 번 안내한다.
  assert.equal(produce('호출 후'), undefined);
  assert.match(stop('호출 후').reason, /작가 작업이 남았습니다/);
});

test('Codex처럼 호출 도구의 PostToolUse가 없어도 대화 기록의 spawn_agent 호출을 인정한다', t => {
  const f = fixture(t);
  const project = f.project('기록');
  const transcript = join(project, 'rollout.jsonl');
  const session = { session_id: 'codex 대기', turn_id: '1' };
  f.prompt('이 대본으로 숏드라마 만들어줘', session.session_id);
  f.run({ ...session, hook_event_name: 'PostToolUse', tool_input: { cmd: 'node scripts/produce.mjs "output/기록"' },
    tool_response: JSON.stringify({ project, stage: '대본 정리', crew: { task: { role: 'director' } } }) });
  const stop = () => f.run({ ...session, hook_event_name: 'Stop', transcript_path: transcript,
    last_assistant_message: '감독 결과를 기다립니다.\n**다음에 할 일** · 감독 결과를 확인하세요.' });
  writeFileSync(transcript, [
    { type: 'function_call', name: 'spawn_agent', arguments: '{}' },
    { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: 'node scripts/produce.mjs "output/기록"' }) },
  ].map(line => JSON.stringify(line)).join('\n'));
  // 제작 명령 앞의 호출은 이번 역할의 호출이 아니다.
  assert.match(stop().reason, /감독 작업이 남았습니다/);
  f.run({ ...session, hook_event_name: 'PostToolUse', tool_input: { cmd: 'node scripts/produce.mjs "output/기록"' },
    tool_response: JSON.stringify({ project, stage: '대본 정리', crew: { task: { role: 'director' } } }) });
  writeFileSync(transcript, [
    { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: 'node scripts/produce.mjs "output/기록"' }) },
    { type: 'function_call', name: 'spawn_agent', arguments: '{}' },
  ].map(line => JSON.stringify(line)).join('\n'));
  assert.equal(stop(), undefined);
});

test('훅 안내는 짧고 같은 내용을 반복해서 주입하지 않는다', t => {
  const f = fixture(t, { CLAUDE_PLUGIN_ROOT: fileURLToPath(new URL('..', import.meta.url)) });
  const project = f.project('짧게');
  const start = f.run({ hook_event_name: 'SessionStart', session_id: '길이' }, sessionStart).hookSpecificOutput.additionalContext;
  // 이전에는 make-drama SKILL.md 전문을 실어 9천 자가 넘었다.
  assert.ok(start.length < 1500, String(start.length));
  assert.match(start, /Skill 도구의 ai-drama-kit:make-drama/);
  assert.ok(f.prompt('이 대본으로 숏드라마 만들어줘', '길이').length < 320);
  const produce = role => f.run({ hook_event_name: 'PostToolUse', session_id: '길이', tool_name: 'Bash', tool_input: { command: 'node scripts/produce.mjs "output/짧게"' },
    tool_response: JSON.stringify({ project, stage: '대본 정리', crew: role ? { task: { role } } : { files: {} } }) });
  const first = produce('writer').hookSpecificOutput.additionalContext;
  assert.ok(first.length < 80, first);
  assert.equal(produce('writer'), undefined);
  assert.equal(produce(), undefined);
  assert.match(produce('director').hookSpecificOutput.additionalContext, /감독 crew.task/);
  f.run({ hook_event_name: 'PostToolUse', session_id: '길이', tool_name: 'Agent', tool_input: { subagent_type: 'ai-drama-kit:drama-director' } });
  produce();
  const stop = message => f.run({ hook_event_name: 'Stop', session_id: '길이', last_assistant_message: message });
  const reason = stop('정리했습니다.').reason;
  assert.ok(reason.length < 120, reason);
  assert.equal(stop('정리했습니다.'), undefined);
  assert.equal(stop('정리했습니다.\n**다음에 할 일** · 사진을 첨부해 주세요.'), undefined);
  assert.equal(stop('다시 정리했습니다.').reason, reason);
});
