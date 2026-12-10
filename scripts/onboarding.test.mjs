import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { solidPng } from '../skills/character-refs/scripts/png.mjs';
import { fileSha256, readJson, readText } from './project-files.mjs';
import { prepareImages } from './generate-images.mjs';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

const root = fileURLToPath(new URL('../', import.meta.url));
const command = join(root, 'scripts/produce.mjs');
const upstream = 'skills/novel-storyboard/references/test-fixtures/upstream';
const json = (file, data) => writeFileSync(file, JSON.stringify(data));
const png = solidPng(12, 16);
const ffmpeg = args => execFileSync('ffmpeg', ['-y', '-v', 'error', ...args]);
const fixtures = {
  outline: upstream, cast: upstream, art: upstream, script: upstream,
  staging: 'skills/novel-staging/examples', storyboard: 'skills/novel-storyboard/examples',
};

function project(t, request, source) {
  const dir = mkdtempSync(join(tmpdir(), '입문 검증 '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = f => join(dir, f);
  writeFileSync(file('제작요청.md'), request);
  if (source !== undefined) writeFileSync(file('source.txt'), source);
  const env = { ...process.env, CHARACTER_REFS_CONFIG: file('model-config.json') };
  const copy = (...names) => {
    for (const name of names) copyFileSync(join(root, fixtures[name], '나루터-' + name + '.json'), file(name + '.json'));
  };
  function run(...args) {
    const r = spawnSync(process.execPath, [command, dir, ...args], { encoding: 'utf8', env });
    assert.ok(r.stdout, r.stderr);
    const state = JSON.parse(r.stdout);
    assert.deepEqual(state, readJson(file('progress.json')));
    return state;
  }
  async function runWeb(...args) {
    const { stdout } = await promisify(execFile)(process.execPath, [command, dir, ...args], { env });
    return JSON.parse(stdout);
  }
  return { dir, file, env, copy, run, runWeb };
}

function completeCrewFixture(p) {
  for (const role of ['writer', 'director', 'builder']) {
    const { crew } = p.run();
    assert.equal(crew.task.role, role);
    for (const output of crew.task.outputs) {
      mkdirSync(dirname(p.file(output)), { recursive: true });
      writeFileSync(p.file(output), readText(p.file('source.txt')));
    }
  }
}

function confirmed(p) {
  const script = readJson(p.file('script.json'));
  const names = new Map(readJson(p.file('outline.json')).characters.map(c => [c.id, c.name]));
  return script.episodes.flatMap(e => e.scenes.flatMap(s => s.flow.map(b => b.action ?? ((names.get(b.speaker) ?? '?') + ' “' + b.line + '”')))).join('\n');
}

// 제작 CLI와 그 자식 프로세스에만 OS 오류를 재현하고 실제 폴더 권한은 그대로 둔다.
async function denied(project, method, target, code) {
  const preload = `
    import fs from 'node:fs';
    import { syncBuiltinESMExports } from 'node:module';
    import { basename, resolve } from 'node:path';
    const method = ${JSON.stringify(method)}, target = ${JSON.stringify(target)};
    const original = fs[method];
    fs[method] = function (...args) {
      const file = args[method === 'renameSync' ? 1 : 0];
      if (typeof file === 'string' && (target ? resolve(file) === target : /^\\.progress-\\d+\\.tmp$/.test(basename(file)))) {
        const syscall = { mkdirSync: 'mkdir', writeFileSync: 'open', openSync: 'open', renameSync: 'rename' }[method];
        const code = ${JSON.stringify(code)};
        throw Object.assign(new Error(code + ": permission denied, " + syscall + " '" + file + "'"), {
          code, syscall, path: args[0], ...(method === 'renameSync' && { dest: file }),
        });
      }
      return original.apply(this, args);
    };
    syncBuiltinESMExports();`;
  const url = 'data:text/javascript;base64,' + Buffer.from(preload).toString('base64');
  const r = await promisify(execFile)(process.execPath, [command, project], { encoding: 'utf8',
    env: { ...process.env, NODE_OPTIONS: [process.env.NODE_OPTIONS, '--import=' + url].filter(Boolean).join(' ') } }).catch(error => error);
  assert.equal(r.code, 1, r.stderr);
  assert.ok(r.stdout, r.stderr);
  const s = JSON.parse(r.stdout);
  assert.equal(s.actor, 'user');
  assert.equal(s.student.actor, 'user');
  assert.equal(s.code, code);
  assert.equal(s.progressSaved, false);
  if (target) assert.equal(s.failedPath, target);
  assert.ok(s.student.announcement.includes(s.failedPath));
  assert.match(s.student.next, /저장할 수 있는 다른 폴더.*채팅/);
  assert.doesNotMatch(s.student.next, /관리자|승인 버튼/);
  return s;
}

test('운영체제가 작품 폴더나 자료 쓰기를 거부해도 이전 진행을 보존하고 다음 행동을 출력한다', async t => {
  const p = project(t, '경로: Higgsfield\n제작 범위: 콘티만', '두 자리');
  const fresh = p.file('새 작품');
  const creation = await denied(fresh, 'mkdirSync', fresh, 'EACCES');
  assert.equal(creation.student.file, undefined);
  assert.ok(!existsSync(fresh));
  completeCrewFixture(p);
  const old = p.run();
  assert.equal(old.file, 'outline.json');
  const progress = readFileSync(p.file('progress.json'));
  p.copy('outline');
  const blocked = await denied(p.dir, 'mkdirSync', p.file('읽기자료'), 'EROFS');
  assert.equal(blocked.student.file, 'source.txt');
  assert.deepEqual(readFileSync(p.file('progress.json')), progress);
  assert.equal(p.run().file, 'cast.json');
});

test('진행 기록의 임시 쓰기와 교체가 거부돼도 실제 대본을 전달하고 이전 기록에서 이어간다', async t => {
  const p = project(t, '제작 범위: 대본만');
  p.run();
  const progress = readFileSync(p.file('progress.json'));
  p.copy('script', 'art', 'outline');
  const deniedTemp = await denied(p.dir, 'openSync', null, 'EACCES');
  assert.match(basename(deniedTemp.failedPath), /^\.progress-\d+\.tmp$/);
  assert.deepEqual(readFileSync(p.file('progress.json')), progress);
  const deniedReplace = await denied(p.dir, 'renameSync', p.file('progress.json'), 'EPERM');
  assert.equal(deniedReplace.stageBeforeSave, '대본 완료');
  assert.equal(deniedReplace.student.file, deniedTemp.student.file);
  assert.match(readText(p.file(deniedReplace.student.file)), /서둘러요/);
  assert.ok(deniedReplace.done.includes(deniedReplace.student.file));
  assert.deepEqual(readFileSync(p.file('progress.json')), progress);
  assert.ok(!readdirSync(p.dir).some(name => name.startsWith('.progress-')));
  const recovered = p.run();
  assert.equal(recovered.stage, '대본 완료');
  assert.equal(recovered.student.file, deniedReplace.student.file);
});

test('제작 보고서의 자식 명령이 쓰지 못한 파일을 확인하고 같은 폴더에서 복구한다', async t => {
  const p = project(t, '경로: Higgsfield\n제작 범위: 콘티만');
  p.run();
  const progress = readFileSync(p.file('progress.json'));
  p.copy(...Object.keys(fixtures));
  writeFileSync(p.file('source.txt'), confirmed(p));
  const report = p.file('production-report.html');
  await denied(p.dir, 'writeFileSync', report, 'EACCES');
  assert.ok(!existsSync(report));
  assert.deepEqual(readFileSync(p.file('progress.json')), progress);
  assert.equal(p.run().stage, '넘김 자료');
  assert.ok(existsSync(report));
});

test('TXT 링크가 열려도 원본첨부 쓰기가 거부되면 기존 원문·진행을 보존한다', async t => {
  const p = project(t, '경로: Higgsfield', '기존 원문');
  p.run();
  const source = readFileSync(p.file('source.txt'));
  const progress = readFileSync(p.file('progress.json'));
  let requests = 0;
  const server = createServer((req, res) => {
    requests++;
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('새 원문');
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  writeFileSync(p.file('제작요청.md'), `경로: Higgsfield\n원문 링크: http://127.0.0.1:${server.address().port}/대본.txt`);
  const blocked = await denied(p.dir, 'mkdirSync', p.file('원본첨부'), 'EROFS');
  assert.equal(requests, 1);
  assert.equal(blocked.student.file, 'source.txt');
  assert.deepEqual(readFileSync(p.file('source.txt')), source);
  assert.deepEqual(readFileSync(p.file('progress.json')), progress);
  assert.ok(!existsSync(p.file('원본첨부')));
  assert.equal((await p.runWeb()).stage, '대본 변경 확인');
  assert.deepEqual(readFileSync(p.file('source.txt')), source);
});

test('Codex의 세션 시작에서 제작 지침을 불러온다', t => {
  const { hooks: { SessionStart } } = readJson(join(root, 'hooks/hooks.json'));
  const [{ hooks: [{ command }] }] = SessionStart;
  const p = project(t, '');
  const run = spawnSync(command, {
    cwd: p.dir, shell: true, encoding: 'utf8', env: { ...process.env, PLUGIN_ROOT: root },
  });
  assert.equal(run.status, 0, run.stderr);
  const { hookSpecificOutput } = JSON.parse(run.stdout);
  assert.equal(hookSpecificOutput.hookEventName, 'SessionStart');
  assert.match(hookSpecificOutput.additionalContext, /첨부만.*자연어.*슬래시 명령.*같은 제작 순서/);
  assert.ok(hookSpecificOutput.additionalContext.includes(root));
  // 제작 절차 전문 대신 make-drama 스킬 경로만 싣는다.
  assert.ok(hookSpecificOutput.additionalContext.includes(join(root, 'skills', 'make-drama', 'SKILL.md')));
  assert.match(hookSpecificOutput.additionalContext, /--higgsfield-mcp/);
  assert.match(hookSpecificOutput.additionalContext, /다음에 할 일.*student.next/);
});

test('플러그인이 새 제작과 재개 응답에서 빠진 마지막 줄을 한 번 보완한다', t => {
  const { hooks } = readJson(join(root, 'hooks/hooks.json'));
  const p = project(t, '');
  const env = { ...process.env, PLUGIN_ROOT: root, TEMP: p.dir, TMP: p.dir };
  const run = (event, fields) => {
    const command = hooks[event][0].hooks[0].command;
    const result = spawnSync(command, { cwd: p.dir, shell: true, encoding: 'utf8', env,
      input: JSON.stringify({ hook_event_name: event, session_id: 'codex-footer-test', ...fields }) });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim() ? JSON.parse(result.stdout) : undefined;
  };
  const stop = (reply, fields) => run('Stop', { last_assistant_message: reply, ...fields });
  const missing = '대본을 저장했습니다.';
  const next = '**다음에 할 일** · 윤서 사진 한 장을 이 채팅에 첨부해 주세요.';
  for (const prompt of ['이 대본으로 영상 만들어줘', '영상 만들어줘', '2화 제작해줘']) {
    assert.match(run('UserPromptSubmit', { prompt }).hookSpecificOutput.additionalContext, /작가 → 감독 → 구현 담당.*spawn_agent/);
  }
  assert.match(stop(missing).reason, /student.next/);
  assert.equal(stop(missing, { stop_hook_active: true }), undefined);
  assert.equal(stop(missing + '\n\n' + next), undefined);
  assert.equal(stop(next + '\n' + missing).decision, 'block');
  // 같은 사유로 연속해서 막지 않고, 통과한 응답 뒤에는 다시 안내한다.
  assert.equal(stop(next + '\n' + next), undefined);
  assert.equal(stop(missing + '\n\n' + next), undefined);
  assert.equal(stop(next + '\n' + next).decision, 'block');
  assert.ok(run('UserPromptSubmit', { prompt: '계속 진행해 줘' }));
  assert.equal(stop(missing).decision, 'block');

  assert.equal(run('UserPromptSubmit', { prompt: '대본 본문만 출력해 줘.' }), undefined);
  const tool_input = { command: 'node "' + join(root, 'scripts/produce.mjs') + '" "output/작품"' };
  assert.equal(run('PostToolUse', { tool_input }), undefined);
  assert.equal(stop(missing), undefined);
  run('UserPromptSubmit', { prompt: '첨부 파일로 시작해 줘.' });
  assert.ok(run('PostToolUse', { tool_input }));
  assert.equal(stop(missing).decision, 'block');
  run('UserPromptSubmit', { prompt: '내일 일정 알려 줘.' });
  assert.equal(stop('내일 오후 두 시입니다.'), undefined);
  assert.ok(run('UserPromptSubmit', { prompt: '캐릭터\n소은: 회사원\n첫장면: 소은이 결재서류를 건넨다.' }));
  assert.equal(stop(missing).decision, 'block');
  assert.equal(run('UserPromptSubmit', { prompt: '회의: 오후 두 시\n장소: 3층' }), undefined);
  for (const fields of [
    { prompt: '[#1 회사 복도]\n팀장이 서류를 뒤집는다.\n서진: 제가 가져갈게요.' },
    { prompt: '서진: 제가 가져갈게요.\n팀장: 여기 두세요.' },
    { prompt: '서진: 제가 가져갈게요. 팀장: 여기 두세요.' },
    { prompt: '@"C:\\Work\\First draft.docx"' },
    { prompt: '', attachments: [{ path: '촬영 대본.txt' }] },
  ]) {
    assert.match(run('UserPromptSubmit', fields).hookSpecificOutput.additionalContext, /spawn_agent/);
    assert.equal(stop(missing).decision, 'block');
  }
  const state = { project: p.dir, stage: '자료 준비', crew: { task: { role: 'director' } } };
  assert.match(run('PostToolUse', { tool_input, tool_response: 'Output:\n' + JSON.stringify(state) })
    .hookSpecificOutput.additionalContext, /감독.*호출/);
  assert.match(stop(next).reason, /감독 작업이 남았습니다/);
  assert.match(run('UserPromptSubmit', { prompt: '이어서' }).hookSpecificOutput.additionalContext, /남은 작업/);
  assert.match(stop(next).reason, /감독 작업이 남았습니다/);
  assert.equal(stop(next, { stop_hook_active: true }), undefined);
  assert.equal(run('PostToolUse', { tool_input, tool_response: state, agent_id: 'child-1' }), undefined);
  run('PostToolUse', { tool_input, tool_response: { ...state, crew: { files: {} } } });
  assert.equal(stop(next), undefined);
  for (const prompt of ['이 17숏 콘티로 영상 다시 만들어봐', '부장 목소리 통일해 줘']) {
    assert.match(run('UserPromptSubmit', { prompt }).hookSpecificOutput.additionalContext, /담당 재검토.*followup_task/);
  }
  assert.match(stop(next).reason, /담당 재검토가 아직/);
  run('PostToolUse', { tool_input, tool_response: { ...state, crew: { files: {} } } });
  assert.match(stop(next).reason, /담당 재검토가 아직/);
  const followup = { ...state, crew: { followup: { roles: ['director'] }, task: { role: 'director', dispatch: 'followup_task' } } };
  assert.match(run('PostToolUse', { tool_input: { cmd: tool_input.command }, tool_response: followup }).hookSpecificOutput.additionalContext, /기존 담당자를 followup_task/);
  assert.match(stop(next).reason, /감독 작업이 남았습니다/);
  run('PostToolUse', { tool_input, tool_response: { ...state, crew: { followup: { roles: ['director'], files: ['감독.md'] } } } });
  assert.equal(stop(next), undefined);
  assert.doesNotMatch(run('UserPromptSubmit', { prompt: '이 영상에 중앙 자막을 넣어 줘.' }).hookSpecificOutput.additionalContext, /spawn_agent/);
  assert.equal(stop(missing).decision, 'block');
  run('UserPromptSubmit', { prompt: '첨부한 자료로 작업해 줘.' });
  assert.ok(run('PostToolUse', { tool_input: { command: 'node scripts/edit-final.mjs 원본.mp4 편집본.mp4 --music 배경.mp3 -24' } }));
  assert.equal(stop(missing).decision, 'block');
});

test('대본만 재제작하면 원문만 보존하고 이전 이미지·대화 조건·예산을 가져오지 않는다', async t => {
  const p = project(t, '생성 한도: 120\n해상도: 480p', '손님: 안녕하세요.');
  writeFileSync(p.file('기존.png'), png);
  json(p.file('character-reuse.json'), { 손님: 'old' });
  const fresh = p.file('새 작품');
  const args = [command, fresh, '--fresh-script', p.file('source.txt'), '--session-images'];
  const state = JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8' }));
  // 확정 대본으로 새로 시작하므로 가벼운 역할 분담의 작가부터 맡긴다.
  assert.equal(state.crew.task.role, 'writer');
  assert.equal(state.crew.task.mode, '확정 대본');
  assert.equal(state.fastPath, undefined);
  assert.equal(fileSha256(join(fresh, 'source.txt')), fileSha256(p.file('source.txt')));
  assert.doesNotMatch(readText(join(fresh, '제작요청.md')), /생성 한도|480p/);
  assert.ok(!existsSync(join(fresh, 'character-reuse.json')));
  assert.match(spawnSync(process.execPath, args, { encoding: 'utf8' }).stderr, /새 작품 폴더/);
  const cast = { characters: [{ name: '손님', image: { file: p.file('기존.png') } }] };
  json(join(fresh, 'cast.json'), cast);
  json(join(fresh, 'art.json'), { scenes: [], props: [] });
  await assert.rejects(prepareImages(fresh, { reuseOnly: true }), /이번 작품 폴더/);
  mkdirSync(p.file('이전사진'));
  copyFileSync(p.file('기존.png'), p.file('이전사진/기존.png'));
  symlinkSync(p.file('이전사진'), join(fresh, 'linked'), 'junction');
  cast.characters[0].image.file = 'linked/기존.png';
  json(join(fresh, 'cast.json'), cast);
  await assert.rejects(prepareImages(fresh, { reuseOnly: true }), /이번 작품 폴더/);
  mkdirSync(join(fresh, 'images'));
  writeFileSync(join(fresh, 'images', 'new.png'), png);
  cast.characters[0].image.file = 'images/new.png';
  json(join(fresh, 'cast.json'), cast);
  assert.ok((await prepareImages(fresh, { reuseOnly: true }))[0].ready);
  json(join(fresh, 'character-reuse.json'), { 손님: 'old' });
  await assert.rejects(prepareImages(fresh, { reuseOnly: true }), /재사용 목록/);
});

/** 가벼운 역할 분담에서 crew.task의 출력 파일을 채운다. builder는 나루터 자료로 outline·cast·art를 쓴다. */
function completeLightTask(p, task) {
  for (const output of task.outputs) {
    const name = output.match(/^(outline|cast|art)\.json$/)?.[1];
    if (name) { p.copy(name); continue; }
    mkdirSync(dirname(p.file(output)), { recursive: true });
    writeFileSync(p.file(output), output.endsWith('장면요약.md') ? '## 장면 목록\n1. 현관\n   - 서영: 문을 잠가 주세요.\n\n예상 컷 수: 3\n'
      : output.endsWith('대본.md') ? '## 장면 1 · 현관 · 밤\n서영: 문을 잠가 주세요.\n민호: 벌써 잠갔어요.\n' : '## 장면 목록\n1. 현관 · 밤 · 서영, 민호\n');
  }
}

test('확정 대본은 작가 → 감독 → 구현을 한 번씩만 거쳐 장면 목록 단계로 간다', t => {
  const source = '서영: 문을 잠가 주세요.\n민호: 벌써 잠갔어요.';
  for (const request of ['원문 유형: 확정 대본', '원문 상태: 확정 대본', '']) {
    const p = project(t, request, source);
    const roles = [];
    let state = p.run();
    while (state.crew?.task) {
      const task = state.crew.task;
      assert.equal(task.mode, '확정 대본');
      assert.match(task.instructions, /roles\/confirmed\//);
      assert.equal(task.fork_turns, 'none');
      roles.push(task.role);
      if (task.role === 'writer') assert.deepEqual(task.inputs, ['source.txt']);
      if (task.role === 'director') assert.deepEqual(task.inputs, ['작가실/확정대본/대본.md']);
      if (task.role === 'builder') {
        assert.deepEqual(task.inputs, ['작가실/확정대본/대본.md', '작가실/확정대본/연출요점.md']);
        assert.deepEqual(task.outputs, ['outline.json', 'cast.json', 'art.json', '작가실/확정대본/장면요약.md']);
      }
      completeLightTask(p, task);
      // 메모 표기나 제작요청 기록이 바뀌어도 같은 역할을 다시 맡기지 않는다.
      if (task.role === 'director') {
        writeFileSync(p.file('source.txt'), '메모: 표기 추가\n' + source);
        writeFileSync(p.file('제작요청.md'), (request ? request + '\n' : '') + '메모: 기록 추가');
      }
      state = p.run();
      assert.ok(roles.length <= 3, roles.join(','));
    }
    assert.deepEqual(roles, ['writer', 'director', 'builder'], request);
    const listed = state;
    assert.equal(listed.stage, '장면 목록 확인', '일반 제작도 장면 목록에서 사용자 확인을 받는다.');
    assert.equal(listed.actor, 'user');
    assert.match(listed.student.preparation, /### 장소/);
    assert.match(listed.student.preparation, /### 장면 목록과 대사\n\n장면 1개\. 예상 컷 수: 3개[\s\S]+- 서영: 문을 잠가 주세요\.\n   - 민호: 벌써 잠갔어요\./, '장면 목록에 장면과 대사, 컷 수를 함께 보여 준다');
    assert.match(listed.confirm, /장면 목록 확인: 완료/);
    assert.equal(p.run().crew?.task, undefined, '완료 후 다시 실행해도 같은 역할이 나오지 않는다');
    writeFileSync(p.file('제작요청.md'), (request ? request + '\n' : '') + '장면 목록 확인: 완료');
    const next = p.run();
    assert.equal(next.crew?.task, undefined);
    assert.equal(next.stage, '참조 이미지', '개요·배역·미술 다음 단계로 바로 넘어간다.');
    if (!request) {
      // 기본 출력은 짧게 하고 전체 기록은 progress.json에 남긴다.
      const { AI_DRAMA_VERBOSE, ...env } = p.env;
      const stdout = execFileSync(process.execPath, [command, p.dir], { encoding: 'utf8', env });
      const compact = JSON.parse(stdout);
      const full = readJson(p.file('progress.json'));
      assert.equal(compact.stage, full.stage);
      assert.equal(compact.detail, p.file('progress.json'));
      assert.equal(compact.done, undefined);
      assert.deepEqual(compact.student, full.student);
      assert.ok(compact.images.every(image => image.text === undefined && image.file));
      assert.ok(stdout.length * 2 < JSON.stringify(full, null, 2).length, `${stdout.length}자`);
      const verbose = execFileSync(process.execPath, [command, p.dir, '--verbose'], { encoding: 'utf8', env });
      assert.deepEqual(JSON.parse(verbose), readJson(p.file('progress.json')));
    }
  }
});

test('확정 대본 작가 의견과 대사 차이는 경고로만 남기고 작가에게 되돌리지 않는다', t => {
  const p = project(t, '', '서영: 문을 잠가 주세요.\n민호: 벌써 잠갔어요.');
  assert.equal(p.run().crew.task.role, 'writer');
  mkdirSync(p.file('작가실/확정대본'), { recursive: true });
  writeFileSync(p.file('작가실/확정대본/대본.md'), '서영: 문 좀 잠가 줘.\n민호: 벌써 잠갔어요.\n');
  writeFileSync(p.file('작가실/확정대본/작가의견.md'), '- 2행 대사가 짧아 보입니다.\n');
  const director = p.run().crew;
  assert.equal(director.task.role, 'director');
  assert.ok(director.warnings.some(w => /작가 의견 · 2행 대사/.test(w)));
  assert.ok(director.warnings.some(w => /source\.txt와 다릅니다/.test(w)));
});

test('역할 분담을 끈 확정 대본은 하위 세션 없이 개요·배역·미술을 한 번에 작성한다', t => {
  const p = project(t, '역할 분담: 사용 안 함', '서영: 문을 잠가 주세요.\n민호: 벌써 잠갔어요.');
  const first = p.run();
  assert.equal(first.crew, undefined);
  assert.equal(first.fastPath, '확정 대본');
  assert.match(first.next, /outline\.json, cast\.json, art\.json을 모두 저장/);
  assert.ok(!existsSync(p.file('작가실')));
  p.copy('outline', 'cast', 'art');
  assert.equal(p.run().stage, '장면 목록 확인');
});

test('0.1.22에서 개요·배역·미술을 이미 만든 확정 대본은 역할 분담을 새로 시작하지 않는다', t => {
  const p = project(t, '원문 유형: 확정 대본', '서영: 문을 잠가 주세요.');
  p.copy('outline', 'cast', 'art');
  writeFileSync(p.file('progress.json'), JSON.stringify({ stage: '자료 준비', crew: { task: { role: 'writer' } } }));
  const state = p.run();
  assert.equal(state.crew, undefined);
  assert.equal(state.stage, '장면 목록 확인');
});

test('제작요청 기록이나 메모 줄 표기만 바뀌면 작가실 판본 경로를 유지한다', t => {
  const source = '손님: 고맙습니다.';
  const p = project(t, '역할 분담: 사용', source);
  const writer = p.run().crew.task;
  assert.equal(writer.role, 'writer');
  const story = writer.outputs[0];
  mkdirSync(dirname(p.file(story)), { recursive: true });
  writeFileSync(p.file(story), '손님: 고맙습니다.');
  const director = p.run().crew.task;
  assert.equal(director.role, 'director');
  writeFileSync(p.file('제작요청.md'), '역할 분담: 사용\n원문 유형: 확정 대본\n원문 상태: 확정 대본\n메모: 기록 추가');
  assert.deepEqual(p.run().crew.task.outputs, director.outputs);
  writeFileSync(p.file(story), '이름: 손님\r\n손님 :  고맙습니다.  \r\n');
  const same = p.run().crew;
  assert.equal(same.task.role, 'director');
  assert.deepEqual(same.task.outputs, director.outputs);
  mkdirSync(dirname(p.file(director.outputs[0])), { recursive: true });
  writeFileSync(p.file(director.outputs[0]), '01 고정');
  const builder = p.run().crew;
  assert.equal(builder.task.role, 'builder');
  assert.match(builder.warnings[0], /메모 줄 1개/);
  const [upload, clips] = builder.task.outputs;
  mkdirSync(dirname(p.file(upload)), { recursive: true });
  writeFileSync(p.file(upload), '손님: 고맙습니다.');
  writeFileSync(p.file(clips), '01 고정');
  assert.equal(p.run().crew.files.upload, upload, '메모 줄 때문에 구현 담당을 다시 부르지 않는다.');
});

test('일반 제작 명령이 역할 분담을 지정한 확정 대본에서 독립된 세 역할을 순서대로 지정하고 원문을 보존한다', t => {
  const source = '손님: 고맙습니다.';
  const p = project(t, '원문 유형: 확정 대본\n역할 분담: 작가, 감독, 구현', source);
  function complete(role, contents) {
    const state = p.run();
    const task = state.crew.task;
    assert.match(state.next, /하위 세션/);
    assert.equal(task.role, role);
    assert.equal(task.fork_turns, 'none');
    assert.equal(task.model, 'gpt-6.2-sol');
    assert.equal(task.reasoning_effort, 'low');
    assert.equal(task.outputs.length, contents.length);
    for (const [i, output] of task.outputs.entries()) {
      mkdirSync(dirname(p.file(output)), { recursive: true });
      writeFileSync(p.file(output), contents[i]);
    }
    return task;
  }
  assert.equal(p.run().crew.task.role, 'writer');
  p.copy('outline'); // 미리 만든 개요가 진행 중인 역할을 건너뛰게 하면 안 된다.
  const writer = complete('writer', [source]);
  assert.deepEqual(writer.inputs, ['source.txt']);
  const director = complete('director', ['01 고정']);
  assert.deepEqual(director.inputs, writer.outputs);
  const builder = complete('builder', [source, '01 고정']);
  assert.deepEqual(builder.inputs, [...writer.outputs, ...director.outputs]);
  assert.equal(p.run().crew.files.upload, builder.outputs[0]);
  const studio = JSON.parse(execFileSync(process.execPath, [command, p.dir, '--writers-room', 'studio'], { encoding: 'utf8' }));
  assert.equal(studio.state, 'Studio 대조 대기');
  assert.equal(studio.files.upload, builder.outputs[0]);
  assert.equal(readText(p.file('source.txt')), source);
  p.copy('outline');
  assert.equal(p.run().crew, undefined);
});

test('O01·O09·O10 플러그인 시작 안내와 첫 원문 접수 경로를 확인한다', t => {
  const readme = readText(join(root, 'README.md')).split('## 제작 흐름')[0];
  assert.match(readme, /docs\/plugin-install\.md/);
  const install = readText(join(root, 'docs/plugin-install.md'));
  for (const command of [
    'codex plugin marketplace add SAAcademy-dev/ai-dramaskill --ref main',
    'codex plugin marketplace remove ai-dramaskill',
    'codex plugin add ai-drama-kit@ai-dramaskill',
    'codex plugin marketplace upgrade ai-dramaskill',
  ]) assert.ok(install.includes(command));
  assert.ok(install.includes('AI 숏드라마 제작 키트로 이 대본을 영상까지 만들어줘.'));
  const p = project(t, '');
  writeFileSync(p.file('첨부한 원문.txt'), '두 자리\n');
  let s = p.run();
  assert.equal(s.route, 'higgsfield');
  assert.equal(readText(p.file('source.txt')), '두 자리\n');
  assert.equal(s.file, 'outline.json');
  writeFileSync(p.file('제작요청.md'), '경로: Higgsfield');
  s = p.run();
  assert.equal(s.file, 'outline.json');
  assert.equal(s.student.file, 'source.txt');
  assert.match(s.student.destination, /higgsfield\.ai\/ai\/video.*Prompt/);
  completeCrewFixture(p);
  p.copy('outline');
  s = p.run();
  assert.equal(s.file, 'cast.json');
  assert.match(readText(p.file(s.student.file)), /나루터/);
  writeFileSync(p.file('제작요청.md'), '제작 범위: 콘티만');
  assert.equal(p.run().file, 'cast.json');
});

test('O06·O10 대본 한정은 기존 JSON도 검증하고 읽을 대본으로 전달한다', t => {
  const p = project(t, '제작 범위: 대본만');
  json(p.file('script.json'), {});
  const bad = p.run();
  assert.equal(bad.stage, '대본 보완');
  assert.ok(bad.problems.some(x => x.includes('episodes')));
  p.copy('script', 'art', 'outline');
  const ok = p.run();
  assert.equal(ok.stage, '대본 완료');
  assert.equal(ok.actor, 'user');
  assert.match(readText(p.file(ok.student.file)), /서둘러요/);
  writeFileSync(p.file(ok.file), '수강생 메모');
  assert.notEqual(p.run().file, ok.file);
  assert.equal(readText(p.file(ok.file)), '수강생 메모');
  assert.ok(!existsSync(p.file('images')));
  writeFileSync(p.file('제작요청.md'), '경로: Google Flow\n제작 범위: 대본만');
  writeFileSync(p.file('image-registration-flow.json'), '예전 등록 메모');
  assert.equal(p.run().stage, '대본 완료');
});

test('O02 소재를 받은 새 작품은 대본 업로드를 거치지 않고 로컬에서 준비한다', t => {
  const p = project(t, '경로: Higgsfield\n원문 유형: 소재', '표 한 장 때문에 둘이 만난다.');
  let s = p.run();
  assert.equal(s.file, 'outline.json');
  assert.ok(!existsSync(p.file('회차원문.txt')));
  writeFileSync(p.file('제작요청.md'), '경로: Higgsfield\n원문 유형: 소재\n제작 범위: 입력만\n대상: 배역 사진');
  assert.equal(p.run().stage, '원문 접수');
  p.copy('script');
  assert.equal(p.run().file, '회차원문.txt');
  writeFileSync(p.file('회차원문.txt'), '선희 “기다려요.”');
  rmSync(p.file('script.json'));
  s = p.run();
  assert.equal(s.file, 'outline.json');
  assert.equal(readText(p.file('source.txt')), '표 한 장 때문에 둘이 만난다.');
  p.copy('outline', 'cast', 'art');
  const pending = p.run();
  mkdirSync(p.file('images'));
  for (const image of pending.images) writeFileSync(image.file, png);
  s = p.run();
  assert.equal(s.upload, '회차원문.txt');
  assert.equal(s.sourceSha256, fileSha256(p.file(s.upload)));
});

for (const [label, initialRoute] of [['기본 경로', ''], ['Higgsfield 지정', '경로: Higgsfield\n']]) {
  test(`O02·O05·O08·O09·O13 ${label}에서 기존 사진과 도구로 콘티 전에 등록하고 같은 작품에서 재개한다`, t => {
    const route = 'higgsfield';
    const p = project(t, initialRoute + '장면 목록 확인: 완료\n기준 이미지: 제공 배우.jpg, 제공 장소.png, 제공 소품.png\n계정: 원래 계정', '원문 두 자리');
    p.copy('outline', 'cast', 'art');
    writeFileSync(p.file('제공 장소.png'), png);
    writeFileSync(p.file('제공 소품.png'), solidPng(16, 16, [20, 30, 40]));
    ffmpeg(['-i', p.file('제공 장소.png'), '-frames:v', '1', p.file('제공 배우.jpg')]);
    const inputHash = fileSha256(p.file('제공 배우.jpg'));
    let s = p.run();
    assert.equal(s.stage, '기준 사진 연결');
    assert.ok(!existsSync(p.file('images')));
    const cast = readJson(p.file('cast.json')), art = readJson(p.file('art.json'));
    cast.characters[0].image = { file: '제공 배우.jpg' };
    art.scenes[0].image = { file: '제공 장소.png' };
    art.props[0].image = { file: '제공 소품.png' };
    json(p.file('cast.json'), cast); json(p.file('art.json'), art);
    mkdirSync(p.file('이전 작품'));
    writeFileSync(p.file('이전 작품/기준.png'), solidPng(16, 12));
    const role = cast.characters[1].name;
    json(p.file('character-reuse.json'), { [role]: '이전 작품' });
    json(p.file('이전 작품/asset.json'), { outfits: { default: { views: { 'front-full': { versions: [{ v: 1, file: '기준.png' }], current: 1 } } } } });
    const missing = p.run();
    assert.equal(missing.stage, '참조 이미지', missing.next);
    assert.equal(missing.actor, 'user');
    assert.equal(missing.images.length, 5);
    assert.ok(existsSync(missing.resultFile));
    assert.deepEqual(readFileSync(p.file('images/' + art.scenes[0].name.replace(/ /g, '-') + '-sheet.png')), png);
    assert.ok(missing.manual.prompt && missing.manual.saveAs && missing.manual.resume);
    const photo = missing.images[0];
    assert.ok(missing.student.next.includes(photo.name));
    assert.match(missing.student.next, /이 채팅에 첨부/);
    assert.deepEqual([missing.student.prompt, missing.student.ratio], [photo.text, photo.ratio]);
    assert.equal(missing.student.destination, missing.manual.destination);
    assert.equal(missing.student.destination, undefined);
    assert.ok(existsSync(p.file(missing.student.promptFile)));
    assert.match(missing.student.announcement, /4장/);
    assert.ok(!missing.next.includes('Codex'));
    const active = p.run('--session-images', '--browser-input');
    assert.equal(active.stage, '참조 이미지');
    assert.equal(active.actor, 'agent');
    assert.match(active.next, /현재 세션에 연결된 이미지 생성 도구/);
    assert.equal(active.destination, undefined);
    assert.equal(active.student.destination, undefined);
    assert.equal(active.skill, undefined);
    const first = active.manual.saveAs;
    writeFileSync(first, png);
    assert.ok(!p.run().images.some(i => i.file === first));
    json(p.file('model-config.json'), { models: { custom: { local: { cmd: 'ffmpeg -v error -f lavfi -i color=red:s=12x16 -frames:v 1 {out}' } } } });
    s = p.run('--image-model', 'custom:local', '--browser-input');
    assert.equal(s.stage, '자료 준비', s.next);
    assert.equal(s.file, 'script.json');
    assert.equal(s.upload, undefined);
    assert.ok(!existsSync(p.file('image-registration-higgsfield.json')));
    const request = readText(p.file('제작요청.md'));
    writeFileSync(p.file('제작요청.md'), request + '\n제작 범위: 입력만\n대상: 배역 사진\n');
    s = p.run('--browser-input');
    assert.equal(s.stage, '기준 사진 등록', s.next);
    assert.equal(s.images.length, 9);
    assert.equal(s.actor, 'agent');
    assert.ok(!existsSync(p.file('script.json')));
    assert.equal(fileSha256(p.file('제공 배우.jpg')), inputHash);
    assert.deepEqual(readFileSync(first), png);
    assert.match(readText(p.file('제작요청.md')), /계정: 원래 계정/);
    assert.equal(s.upload, 'source.txt');
    assert.equal(s.sourceSha256, fileSha256(p.file(s.upload)));
    const record = { route, project: 'project-123', images: s.images.map(i => ({ ...i, remote: '소재 ' + i.name })), sourceSha256: s.sourceSha256 };
    const firstPhoto = record.images.shift();
    json(p.file(s.registrationFile), record);
    assert.deepEqual(p.run('--browser-input').images.map(i => i.name), [firstPhoto.name]);
    record.images.push({ ...firstPhoto, remote: '미확인' });
    json(p.file(s.registrationFile), record);
    assert.equal(p.run().stage, '기준 사진 등록');
    record.images.pop();
    record.images.push(firstPhoto);
    json(p.file(s.registrationFile), record);
    writeFileSync(p.file('제작요청.md'), request);
    const ready = p.run();
    assert.equal(ready.file, 'script.json');
    assert.equal(ready.serviceProject, record.project);
    assert.match(ready.announcement, /등록 확인/);
    writeFileSync(p.file('제작요청.md'), '제작 범위: 입력만');
    assert.equal(p.run().stage, '화면 입력 완료');
    writeFileSync(p.file('제작요청.md'), '제작 범위: 참조 이미지까지');
    assert.ok(existsSync(p.run().file));
    writeFileSync(p.file('제작요청.md'), '경로: Higgsfield\n장면 목록 확인: 완료');
    writeFileSync(first, solidPng(12, 12, [55, 60, 20]));
    const changed = p.run();
    assert.equal(changed.stage, '기준 사진 등록');
    assert.deepEqual(changed.images.map(i => basename(i.file)), [basename(first)]);
  });
}

test('O03 원문 한 줄·화자·순서 변경을 옛 카드와 외부 합본보다 먼저 대조한다', t => {
  const p = project(t, '경로: Higgsfield\n제작 범위: 콘티만');
  p.copy(...Object.keys(fixtures));
  const source = confirmed(p), old = '강 건널 분은 서둘러요.', changed = '강 건널 분은 기다려요.';
  writeFileSync(p.file('source.txt'), source.replace(old, changed));
  let s = p.run();
  assert.equal(s.stage, '원문 대조');
  assert.ok(s.difference.expected.includes(changed) && s.difference.actual.includes(old));
  assert.ok(!existsSync(p.file('production')));
  for (const file of ['script.json', 'storyboard.json']) {
    const revised = JSON.parse(readText(p.file(file)).replaceAll(old, changed));
    revised.sourceSha256 = fileSha256(p.file('source.txt'));
    json(p.file(file), revised);
  }
  s = p.run();
  assert.equal(s.stage, '넘김 자료', s.next);
  const checkLine = file => {
    const text = readText(p.file(file));
    assert.ok(text.includes(changed) && !text.includes(old), file);
  };
  checkLine('production/대본과-콘티.txt');
  checkLine('production/higgsfield/script.txt');
  assert.ok(!existsSync(p.file('production/flow')));
  assert.ok(!existsSync(p.file('production/seedance-manifest.json')));
  writeFileSync(p.file('제작요청.md'), '경로: Higgsfield');
  writeFileSync(p.file('final.mp4'), '이전 합본 보존');
  writeFileSync(p.file('source.txt'), source.replace('주 노인 “', '다른 화자 “').replace(old, changed));
  s = p.run();
  assert.equal(s.stage, '원문 대조');
  assert.match(s.difference.expected, /다른 화자/);
  assert.equal(readText(p.file('final.mp4')), '이전 합본 보존');
  assert.ok(!s.upload && !s.cards);
  const lines = source.replace(old, changed).split('\n');
  const first = lines.findIndex(line => line.includes(changed));
  const second = lines.findIndex((line, i) => i > first && line.includes(' “'));
  assert.ok(first >= 0 && second > first);
  [lines[first], lines[second]] = [lines[second], lines[first]];
  writeFileSync(p.file('source.txt'), lines.join('\n'));
  const reordered = p.run();
  assert.equal(reordered.stage, '원문 대조');
  assert.equal(reordered.difference.expected, lines[first]);
  assert.equal(reordered.difference.actual, lines[second]);
  assert.equal(readText(p.file('final.mp4')), '이전 합본 보존');
});

test('O03 장면 앞의 배역 설명과 장면 안의 실제 대사를 구분한다', t => {
  const p = project(t, '경로: Higgsfield\n제작 범위: 콘티만');
  p.copy(...Object.keys(fixtures));
  const source = '등장인물\n주 노인: 강을 건네주는 뱃사공.\n\n장면 1. 나루터\n' + confirmed(p);
  writeFileSync(p.file('source.txt'), source);
  const script = readJson(p.file('script.json'));
  script.sourceSha256 = fileSha256(p.file('source.txt'));
  json(p.file('script.json'), script);
  assert.equal(p.run().stage, '넘김 자료');
  writeFileSync(p.file('source.txt'), source.replace('강 건널 분은 서둘러요.', '강 건널 분은 기다려요.'));
  const changed = p.run();
  assert.equal(changed.stage, '원문 대조');
  assert.match(changed.difference.expected, /기다려요/);
});

test('O03 한 문단의 지문과 대사를 화자별로 대조하고 원문을 보존한다', t => {
  const opening = '새벽 우체국. 소은이 젖은 편지를 창구에 올린다.';
  const reply = '직원이 시계를 멈추고 대답한다.';
  const question = { speaker: 'C01', line: '오늘도 보낼 수 있죠?' };
  const answer = { speaker: 'C02', line: '오늘 날짜로 찍어 드릴게요.' };
  const source = `${opening} 소은: “${question.line}” ${reply} 직원: “${answer.line}”`;
  const p = project(t, '원문 유형: 확정 대본\n제작 범위: 콘티만', source);
  json(p.file('outline.json'), { characters: [{ id: 'C01', name: '소은' }, { id: 'C02', name: '직원' }] });
  const flow = [{ action: opening }, question, { action: reply }, answer];
  const script = { episodes: [{ ep: 1, scenes: [{ flow }] }] };
  json(p.file('script.json'), script);
  assert.equal(p.run().file, 'cast.json');

  script.sourceSha256 = fileSha256(p.file('source.txt'));
  const first = `소은 “${question.line}”`, second = `직원 “${answer.line}”`;
  for (const [lines, expected, actual] of [
    [[{ ...question, speaker: 'C02' }, answer], first, `직원 “${question.line}”`],
    [[question, { ...answer, line: '어제 날짜로요.' }], second, '직원 “어제 날짜로요.”'],
    [[answer, question], first, second],
    [[question], second, '(대본에서 누락)'],
    [[question, answer, question], '(원문에 없는 대사)', first],
  ]) {
    script.episodes[0].scenes[0].flow = [flow[0], lines[0], flow[2], ...lines.slice(1)];
    json(p.file('script.json'), script);
    const s = p.run();
    assert.equal(s.stage, '원문 대조');
    assert.equal(s.difference.expected, expected);
    assert.equal(s.difference.actual, actual);
  }
  assert.deepEqual(readFileSync(p.file('source.txt')), Buffer.from(source));
});

test('O03 한 문단에서 안내판과 대사 속 화자 표기를 새 발화로 세지 않는다', t => {
  const action = '오전 09:30. 창구에 “직원: 접수 마감” 팻말이 걸려 있다. 주소는 https://example.com이다.';
  const line = '여기 보세요. 직원: 접수 마감이라고 쓰였네요.';
  const source = `${action} 소리: "${line}"직원: 「아직 열려 있어요.」`;
  const p = project(t, '원문 유형: 확정 대본\n제작 범위: 콘티만', source);
  json(p.file('outline.json'), { characters: [{ id: 'C01', name: '소리' }, { id: 'C02', name: '직원' }] });
  const flow = [{ action }, { speaker: 'C01', line }, { speaker: 'C02', line: '아직 열려 있어요.' }];
  json(p.file('script.json'), { episodes: [{ ep: 1, scenes: [{ flow }] }] });
  assert.equal(p.run().file, 'cast.json');
});

test('O03 따옴표가 있거나 없는 한 문단에서 띄어 쓴 배역명과 대사 사이 지문을 구분한다', t => {
  const action = '창구 문이 열린다.', pause = '직원이 시계를 본다.';
  const ask = '오늘이죠?', answer = '네, 오늘이에요.';
  for (const source of [
    `${action} 주 노인 “${ask}” ${pause} 소은 「${answer}」`,
    `${action} 주 노인：${ask} ${pause} 소은: ${answer}`,
  ]) {
    const p = project(t, '원문 유형: 확정 대본\n제작 범위: 콘티만', source);
    json(p.file('outline.json'), { characters: [{ id: 'C01', name: '주 노인' }, { id: 'C02', name: '소은' }] });
    const flow = [{ action }, { speaker: 'C01', line: ask }, { action: pause }, { speaker: 'C02', line: answer }];
    json(p.file('script.json'), { episodes: [{ ep: 1, scenes: [{ flow }] }] });
    assert.equal(p.run().file, 'cast.json', source);
  }
});

test('O03 구작에서 촬영 대본만 고친 경우 이전 콘티와 합본을 보완 대상으로 돌린다', t => {
  const p = project(t, '경로: Higgsfield');
  p.copy(...Object.keys(fixtures));
  const before = '강 건널 분은 서둘러요.', after = '강 건널 분은 기다려요.';
  writeFileSync(p.file('source.txt'), confirmed(p).replace(before, after));
  writeFileSync(p.file('script.json'), readText(p.file('script.json')).replace(before, after));
  writeFileSync(p.file('final.mp4'), '구작 합본');
  let s = p.run();
  assert.equal(s.stage, '원문 대조', s.next);
  assert.equal(s.file, 'storyboard.json');
  writeFileSync(p.file('storyboard.json'), readText(p.file('storyboard.json')).replaceAll(before, after));
  s = p.run();
  assert.equal(s.stage, '원문 대조', s.next);
  assert.equal(s.file, 'final.mp4');
  assert.equal(readText(p.file('final.mp4')), '구작 합본');
});

test('O04·O07 일반 이름 영상에서 확인한 무언과 미확인을 구별한다', t => {
  const p = project(t, '경로: Higgsfield\n원본 이야기: 유지');
  ffmpeg(['-f', 'lavfi', '-i', 'color=white:s=32x32:d=1', '-f', 'lavfi', '-i', 'sine=d=1', '-shortest', p.file('보낸 영상.mp4')]);
  const first = p.run();
  assert.equal(first.stage, '레퍼런스 분석');
  assert.match(first.student.destination, /higgsfield\.ai\/ai\/video.*Prompt/);
  assert.ok(existsSync(p.file(first.student.file)));
  const ref = readJson(p.file(first.file));
  ref.source = '표';
  ref.roles = [{ id: 'R1', name: '서현', inReference: '매표원', look: '단발머리' }];
  Object.assign(ref.cuts[0], { title: '표', where: '역', action: '표를 꺼낸다' });
  json(p.file(first.file), ref);
  assert.match(p.run().next, /0~1초/);
  assert.ok(!existsSync(p.file('source.txt')));
  ref.cuts[0].speechStatus = '무언 확인';
  json(p.file(first.file), ref);
  assert.equal(p.run().file, 'outline.json');
  assert.match(readText(p.file('source.txt')), /대사 없음/);
  ref.cuts[0].speechStatus = '발화 확인';
  ref.cuts[0].lines = [{ role: 'R1', text: '표는 제 주머니에 있습니다.' }];
  json(p.file(first.file), ref);
  assert.equal(p.run().file, 'outline.json');
  assert.match(readText(p.file('source.txt')), /서현 “표는 제 주머니에 있습니다.”/);
});

test('O07 DOCX 본문, 링크 원문·접근 실패와 대체 파일 접수', async t => {
  const p = project(t, '경로: Higgsfield');
  mkdirSync(p.file('word'));
  writeFileSync(p.file('word/document.xml'), '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>선희 “기다</w:t></w:r><w:r><w:t>려요.”</w:t></w:r></w:p><w:p><w:r><w:t>표 &amp; 장부</w:t></w:r></w:p></w:body></w:document>');
  if (process.platform === 'win32') execFileSync('tar', ['-a', '-cf', '원문.zip', 'word/document.xml'], { cwd: p.dir });
  else execFileSync('zip', ['-q', '원문.zip', 'word/document.xml'], { cwd: p.dir });
  renameSync(p.file('원문.zip'), p.file('내가 보낸 대본.docx'));
  assert.equal(p.run().file, 'outline.json');
  assert.equal(readText(p.file('source.txt')), '선희 “기다려요.”\n표 & 장부\n');
  const split = spawnSync(process.execPath, [join(root, 'skills/novel-outline/scripts/novel-outline.mjs'), 'chunk', p.file('내가 보낸 대본.docx'), p.file('volumes')]);
  assert.notEqual(split.status, 0);
  assert.ok(!existsSync(p.file('volumes')));
  const video = p.file('link-video.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'color=s=32x32:d=1', video]);
  const server = createServer((req, res) => {
    if (req.url === '/text') res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end('선희 “기다려요.”');
    else if (req.url === '/clip') res.writeHead(200, { 'Content-Type': 'video/mp4' }).end(readFileSync(video));
    else if (req.url === '/page') res.writeHead(200, { 'Content-Type': 'text/html' }).end('<html>로그인</html>');
    else res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const q = project(t, '경로: Higgsfield', base + '/text');
  assert.equal((await q.runWeb()).file, 'outline.json');
  assert.equal(readText(q.file('source.txt')), '선희 “기다려요.”');
  const v = project(t, '경로: Higgsfield\n참고 영상: ' + base + '/clip');
  assert.equal((await v.runWeb()).stage, '레퍼런스 분석');
  assert.equal(readJson(v.file('reference.json')).reference.link, base + '/clip');
  const h = project(t, '경로: Higgsfield\n참고 영상: ' + base + '/missing');
  assert.equal((await h.runWeb()).next, '영상 파일을 첨부해 주세요.');
  copyFileSync(video, h.file('보충 자료.mp4'));
  assert.equal((await h.runWeb()).stage, '레퍼런스 분석');
  const page = project(t, '경로: Higgsfield\n원문 링크: ' + base + '/page');
  assert.equal((await page.runWeb('--browser-input')).stage, '링크 확인');
  assert.equal((await page.runWeb()).next, '대본 본문을 채팅에 붙여 주세요.');
  assert.ok(!existsSync(page.file('source.txt')));
  writeFileSync(page.file('source.txt'), '채팅으로 보낸 실제 대사');
  assert.equal((await page.runWeb()).file, 'outline.json');
  assert.equal((await page.runWeb()).file, 'outline.json');
  assert.equal(readText(page.file('source.txt')), '채팅으로 보낸 실제 대사');
  const prior = project(t, '경로: Higgsfield\n원문 링크: ' + base + '/missing', '이전 대본');
  assert.equal((await prior.runWeb()).stage, '원문 접수');
  assert.equal((await prior.runWeb()).stage, '원문 접수');
  writeFileSync(prior.file('source.txt'), '다시 보낸 원문');
  assert.equal((await prior.runWeb()).file, 'outline.json');
  const shortcut = project(t, '경로: Higgsfield');
  writeFileSync(shortcut.file('대본 주소.url'), '[InternetShortcut]\nURL=' + base + '/text');
  assert.equal((await shortcut.runWeb()).file, 'outline.json');
  assert.equal(readText(shortcut.file('source.txt')), '선희 “기다려요.”');
});

test('O07 외부 원문 업데이트와 작품 안의 편집이 겹치면 비교본을 남긴다', t => {
  const p = project(t, '경로: Higgsfield\n원문 파일: 신청서.txt');
  writeFileSync(p.file('신청서.txt'), '첫 원문');
  assert.equal(p.run().file, 'outline.json');
  writeFileSync(p.file('신청서.txt'), '고친 원문');
  assert.equal(p.run().file, 'outline.json');
  assert.equal(readText(p.file('source.txt')), '고친 원문');
  writeFileSync(p.file('source.txt'), '수강생 편집');
  writeFileSync(p.file('신청서.txt'), '두 번째 수정');
  const s = p.run();
  assert.equal(s.stage, '대본 변경 확인');
  assert.equal(readText(p.file(s.file)), '수강생 편집');
  assert.equal(readText(p.file(s.compare)), '두 번째 수정');
});

test('O11 Windows의 UTF-16 JSON과 UTF-8 BOM 콘티가 검증·보고서·이미지 단계까지 이어진다', t => {
  const p = project(t, '경로: Higgsfield', '나루터');
  p.copy(...Object.keys(fixtures));
  for (const key of ['cast', 'art', 'outline', 'script', 'staging']) {
    const file = p.file(key + '.json');
    writeFileSync(file, Buffer.from('\uFEFF' + readText(file), 'utf16le'));
  }
  const board = p.file('storyboard.json');
  writeFileSync(board, '\uFEFF' + readText(board));
  const bytes = readFileSync(board);
  const s = p.run();
  assert.equal(s.stage, '참조 이미지', s.next);
  assert.ok(existsSync(p.file('production/대본과-콘티.txt')));
  assert.deepEqual(readFileSync(board), bytes);
  if (process.platform === 'win32') {
    const cli = join(root, 'skills/novel-script/scripts/novel-script.mjs').replaceAll("'", "''");
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '& node ' + "'" + cli + "' seed outline.json --eps 1 --out 새대본.json"], { cwd: p.dir });
    assert.equal(readJson(p.file('새대본.json')).source, '나루터');
  }
});

test('O12 손상 PNG를 대상 하나로 지목하고 원본을 보존한 채 복구한다', t => {
  const p = project(t, '경로: Higgsfield\n장면 목록 확인: 완료', '나루터');
  p.copy('outline', 'cast', 'art');
  const first = p.run().images[0].file;
  mkdirSync(p.file('images'));
  const broken = png.subarray(0, 33);
  writeFileSync(first, broken);
  let s = p.run('--image-model', 'custom:unused');
  assert.equal(s.stage, '사진 다시 받기');
  assert.equal(s.file, first);
  assert.deepEqual(readFileSync(first), broken);
  const badPlan = spawnSync(process.execPath, [join(root, 'scripts/generate-images.mjs'), p.dir, '--plan'], { encoding: 'utf8' });
  assert.notEqual(badPlan.status, 0);
  assert.ok(badPlan.stderr.includes(basename(first)));
  renameSync(first, first + '.보관');
  writeFileSync(first, png);
  s = p.run();
  assert.equal(s.stage, '참조 이미지');
  assert.ok(!s.images.some(i => i.file === first));
  assert.deepEqual(readFileSync(first + '.보관'), broken);
});
