import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { flowCardId, flowHandoff, flowLength } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { inspectFlowCards } from './flow-production.mjs';
import { readReceipt } from './service-receipt.mjs';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

const root = fileURLToPath(new URL('../', import.meta.url));
const skill = join(root, 'skills/novel-storyboard');
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const put = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2));
const url = 'https://labs.google/fx/tools/flow/project/fixture';
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
function workspace(t) {
  const project = mkdtempSync(join(tmpdir(), 'flow-fixture-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = file => join(project, file);
  const request = text => writeFileSync(path('제작요청.md'), '경로: Google Flow\n' + text);
  const run = (code = 0, ...args) => {
    const run = spawnSync(process.execPath, [join(root, 'scripts/produce.mjs'), project, ...args], { encoding: 'utf8' });
    assert.equal(run.status, code, run.stderr + run.stdout);
    const step = json(path('progress.json'));
    assert.deepEqual(step, JSON.parse(run.stdout));
    return step;
  };
  request('');
  const advance = (code = 0, ...args) => run(code, '--browser-input', ...args);
  return { path, project, request, advance, withoutBrowser: run };
}

function fixture(t) {
  const w = workspace(t);
  const { path } = w;
  for (const type of ['cast', 'art', 'outline', 'script']) {
    copyFileSync(join(skill, 'references/test-fixtures/upstream', '나루터-' + type + '.json'), path(type + '.json'));
  }
  const board = json(join(skill, 'examples/나루터-storyboard.json'));
  const script = json(path('script.json'));
  const ep = script.episodes[0];
  script.episodes = [ep];
  delete ep.targetSeconds;
  ep.scenes = ep.scenes.slice(0, 1);
  ep.scenes[0].flow = ep.scenes[0].flow.slice(0, 5);
  const seg = board.episodes[0].segments[0];
  board.episodes[0].segments = [seg];
  const save = () => {
    const beats = script.episodes.flatMap(e => e.scenes.flatMap(s => s.flow));
    writeFileSync(path('source.txt'), beats.map(b => b.line ?? b.action).join('\n'));
    const digest = createHash('sha256').update(readFileSync(path('source.txt'))).digest('hex');
    script.sourceSha256 = digest;
    board.sourceSha256 = digest;
    put(path('storyboard.json'), board);
    put(path('script.json'), script);
  };
  save();
  copyFileSync(join(root, 'skills/novel-staging/examples/나루터-staging.json'), path('staging.json'));
  return { ...w, board, script };
}

function archivedCards(w) {
  const names = { char: id => id, scene: id => id, prop: id => id };
  const cards = flowHandoff(w.board, w.script, { names }).cards;
  mkdirSync(w.path('production/flow'), { recursive: true });
  mkdirSync(w.path('clips/flow'), { recursive: true });
  put(w.path('production/flow/flow-manifest.json'), cards);
  return cards.map(c => ({ ...c, clip: 'clips/flow/' + flowCardId(c) + '.mp4', unit: flowCardId(c) }));

}

test('구작 카드 해석과 두 서비스의 기존 접수 판정', t => {
  for (const mode of ['Text', 'Frames']) assert.deepEqual([3, 5, 8].map(s => flowLength(s, 'Veo 3.1 Lite', mode)), [4, 6, 8]);
  assert.deepEqual([3, 5, 8, 9].map(s => flowLength(s, 'Veo 3.1 Lite', 'Ingredients')), [8, 8, 8, null]);
  assert.equal(flowLength(9, 'Gemini Omni Flash 1.2', 'Ingredients'), 9);
  assert.equal(flowLength(11, 'Omni Flash 1.2', 'Frames'), null);
  assert.equal(flowLength(14.8, 'Omni Flash 1.2', 'Frames', 'Google AI Pro'), 15);
  assert.equal(flowLength(3, 'Veo 3.1 Quality', 'Ingredients'), null);
  assert.equal(flowLength(3, '미확인', 'Text'), null);
  const { path } = workspace(t);
  const file = path('episode.job.txt');
  for (const [service, projectUrl] of [['flow', url], ['higgsfield', 'https://higgsfield.ai/short-drama/fixture']]) {
    const expected = { service, unit: 'E02-01', version: 'fixture-version', projectUrl };
    assert.equal(readReceipt(file, expected).state, 'new');
    for (const content of ['', '구형 요청 3', '{', 'null', JSON.stringify({ ...expected, requestId: ' ' })]) {
      writeFileSync(file, content);
      assert.equal(readReceipt(file, expected).state, 'unverified');
    }
    put(file, { ...expected, projectUrl: 'https://example.invalid', requestId: 'test' });
    assert.equal(readReceipt(file, expected).state, 'unverified');
    const record = { ...expected, requestId: 'test' };
    const jsonWithBom = '\uFEFF' + JSON.stringify(record);
    const utf16 = Buffer.from(jsonWithBom, 'utf16le');
    for (const bytes of [Buffer.from(jsonWithBom), utf16, Buffer.from(utf16).swap16()]) {
      writeFileSync(file, bytes);
      assert.deepEqual(readReceipt(file, expected), { state: 'valid', record });
      assert.deepEqual(readReceipt(file, { ...expected, version: '이전' }), { state: 'stale', record });
      assert.deepEqual(readFileSync(file), bytes);
    }
    assert.equal(readReceipt(file, { ...expected, projectId: 'fixture' }).state, 'valid');
    assert.equal(readReceipt(file, { ...expected, projectId: 'different-project' }).state, 'unverified');
    for (const change of [{ version: '바뀐 입력' }, { unit: '다른 카드' }, { projectUrl: projectUrl + '-2' }]) {
      assert.equal(readReceipt(file, { ...expected, ...change }).state, 'stale');
    }
    writeFileSync(file, Buffer.from([0xff, 0xfe, 0x31]));
    assert.deepEqual(readReceipt(file, expected), { state: 'unverified' });
    rmSync(file);
  }
});

test('Flow를 지정한 요청은 브라우저 연결 여부와 무관하게 학생에게 전환 의향을 묻고 제출하지 않는다', t => {
  const { path, advance, withoutBrowser } = workspace(t);
  writeFileSync(path('source.txt'), '유리 “돌아와요.”');
  for (const route of ['Google Flow', '구글 플로우', 'Google Flow / Higgsfield']) {
    const request = '경로: ' + route + '\n제작 범위: 입력만';
    writeFileSync(path('제작요청.md'), request);
    for (const run of [advance, withoutBrowser]) {
      const step = run();
      assert.equal(step.stage, '제작 경로 전환');
      assert.equal(step.actor, 'user');
      assert.match(step.student.announcement, /거부/);
      assert.match(step.student.announcement, /목소리/);
      assert.match(step.student.announcement, /장면/);
      assert.match(step.student.next, /Higgsfield|힉스필드/);
      assert.doesNotMatch(JSON.stringify(step), /https?:[^" ]*(?:flow\.google\.com|labs\.google)/);
      assert.ok(!step.skill && !step.upload && !step.cards);
      assert.equal(readFileSync(path('제작요청.md'), 'utf8'), request);
      for (const folder of ['production', 'clips']) assert.ok(!existsSync(path(folder)), folder);
    }
  }
});

test('클립과 진행 기록 없이 내보낸 Flow 카드만 남은 작품도 기존 자료를 보존한다', t => {
  const w = workspace(t);
  rmSync(w.path('제작요청.md'));
  mkdirSync(w.path('production/flow'), { recursive: true });
  const file = w.path('production/flow/flow-manifest.json');
  put(file, [{ ep: 1, number: 1, sourceCuts: [1], seconds: 4 }]);
  const original = readFileSync(file);
  const step = w.advance();
  assert.equal(step.stage, '제작 경로 전환');
  assert.deepEqual(readFileSync(file), original);
  assert.ok(!existsSync(w.path('clips')) && !existsSync(w.path('production/higgsfield')));
});

test('경로가 빠진 구작은 접수와 받은 클립을 원래 폴더에 보존하고 Higgsfield에 재제출하지 않는다', t => {
  const w = fixture(t);
  const cards = archivedCards(w);
  rmSync(w.path('제작요청.md'));
  const job = 'clips/flow/' + cards[1].unit + '.job.txt';
  writeFileSync(w.path(job), '이전 접수 메모');
  const unknown = w.advance();
  assert.equal(unknown.stage, '기존 작업 확인');
  assert.ok(!unknown.skill && !unknown.upload);
  assert.equal(readFileSync(w.path(job), 'utf8'), '이전 접수 메모');
  const expected = inspectFlowCards(w.project, cards, { inputOnly: true })[1].expected;
  put(w.path(job), { ...expected, projectUrl: url, requestId: '원래 접수' });
  ff('-f', 'lavfi', '-i', 'color=green:s=32x32:r=24:d=3', w.path(cards[0].clip));
  const inputs = [job, cards[0].clip, 'production/flow/flow-manifest.json', 'source.txt', 'storyboard.json'];
  const originals = inputs.map(file => readFileSync(w.path(file)));
  for (const run of [w.advance, w.withoutBrowser]) {
    const step = run();
    assert.equal(step.stage, '제작 경로 전환');
    assert.equal(step.actor, 'user');
    assert.ok(!step.upload && !step.skill && !step.cards);
    assert.ok(!existsSync(w.path('production/higgsfield')));
    inputs.forEach((file, i) => assert.deepEqual(readFileSync(w.path(file)), originals[i], file));
  }
});

test('구작의 모든 카드를 받으면 15초 콘티의 부족한 길이와 대사 무음을 검출한 뒤 로컬 합본을 재개한다', t => {
  const w = fixture(t);
  const { path, advance } = w;
  const cards = archivedCards(w);
  assert.deepEqual(cards.map(c => c.seconds), [3, 3, 4, 5]);
  const clip = (card, seconds, audio) => ff('-f', 'lavfi', '-i', 'color=blue:s=32x32:r=24',
    '-f', 'lavfi', '-i', audio, '-t', String(seconds), path(card.clip));
  for (const card of cards) clip(card, 0.25, 'sine');
  const short = advance();
  assert.equal(short.stage, '클립 편집');
  assert.equal(short.edits.reduce((n, e) => n + e.sourceSeconds, 0), 1);
  assert.equal(short.edits.reduce((n, e) => n + e.plannedSeconds, 0), 15);
  assert.ok(!existsSync(path('final.mp4')));
  const dialogue = cards.find(c => c.sourceCuts.includes(3));
  for (const card of cards) clip(card, card.seconds + (card === dialogue ? 1 : 0), card === dialogue ? 'sine=duration=0.5,apad' : 'sine');
  put(path('clips/flow/편집구간.json'), { [dialogue.unit]: { sourceIn: 1, sourceOut: dialogue.seconds + 1 } });
  const silent = advance();
  assert.equal(silent.stage, '클립 편집');
  assert.deepEqual(silent.edits.map(e => e.clip), [dialogue.clip]);
  assert.match(silent.edits[0].audioIssue, /3번 대사 컷\(1–5초\).*무음/);
  assert.ok(!existsSync(path('final.mp4')));
  clip(dialogue, dialogue.seconds + 1, 'sine');
  const review = advance();
  assert.deepEqual([review.stage, review.episode, review.plannedDuration, review.duration], ['검수 대기', 1, 15, 15]);
  assert.equal(advance().id, review.id);
});
