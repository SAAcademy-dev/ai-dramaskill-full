import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { flowLength } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { readReceipt } from './service-receipt.mjs';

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
  mkdirSync(path('images'));
  ff('-f', 'lavfi', '-i', 'color=green:s=32x32', '-frames:v', '1', path('fixture.png'));
  const fill = () => {
    const plan = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/generate-images.mjs'), w.project, '--plan'], { encoding: 'utf8' }));
    for (const img of plan) if (!img.ready) copyFileSync(path('fixture.png'), img.file);
    return plan;
  };
  return { ...w, board, script, seg, save, fill };
}

test('공식 생성 길이와 입력 모드, 조회 가능한 서비스 접수 계약', t => {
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

test('현재 회차의 첨부·생성 길이·외국어·동시 동작을 실제 입력 자료로 내보낸다', t => {
  const { path, project, request, board, seg, script, save, fill, advance } = fixture(t);
  seg.cuts[0].flowReferences = ['S02', 'P01'];
  const beat = script.episodes[0].scenes[0].flow[2];
  seg.h3Prompt = seg.h3Prompt.replace('[Korean] ' + beat.line, '[English] Wait here.');
  Object.assign(beat, { line: 'Wait here.', delivery: '영어로 짧게.' });
  const motion = '뱃사공이 호루라기를 주머니에 넣고 손가락 셋을 펴며 말한다.';
  seg.cuts[2].shot = motion;
  seg.cuts[2].action = '빈손을 난간 위에 올린다.';
  save();
  const validateH3 = () => spawnSync(process.execPath, [join(skill, 'scripts/novel-storyboard.mjs'), 'validate', 'storyboard.json', '--script', 'script.json', '--no-log'], { cwd: project, encoding: 'utf8' });
  assert.equal(validateH3().status, 0);
  seg.h3Prompt = seg.h3Prompt.replace('[English] Wait here.', '[Korean] Wait here.');
  save();
  assert.match(validateH3().stderr, /\[English\]/);
  delete seg.h3Prompt;
  save();
  request('영상 모델: Veo 3.1 Lite');
  const pending = advance();
  assert.deepEqual(new Set(pending.images.map(i => i.kind)), new Set(['인물', '장소', '소품']));
  assert.equal(pending.images.length, 5);
  for (const img of pending.images) copyFileSync(path('fixture.png'), img.file);
  const ready = advance();
  assert.equal(ready.stage, '영상 생성');
  assert.deepEqual(ready.cards.map(c => [c.length, c.seconds]), [[8,3],[8,3],[8,4],[8,5]]);
  assert.deepEqual(ready.cards[0].ingredients.map(p => p.kind), ['인물', '장소', '소품']);
  assert.ok(ready.cards.slice(1).every(c => c.ingredients.every(p => p.kind === '인물')));
  assert.ok(ready.cards.every(c => c.canSubmit));
  const line = ready.cards[2].prompt;
  for (const text of [motion, seg.cuts[2].action, '영어로 말한다(짧게.)', beat.line]) assert.ok(line.includes(text), text);
  assert.equal(line.split(beat.line).length, 2);
  assert.doesNotMatch(line, /한국어/);
  assert.match(ready.cards[3].prompt, /한국어로 말한다/);
  assert.ok(!ready.done.some(name => /seedance|higgsfield/.test(name)));
  for (const file of ['production/higgsfield', 'production/seedance-manifest.json']) assert.ok(!existsSync(path(file)));
  seg.cuts[2].action = '“Wait here.”라고 말하며 손을 든다.';
  save();
  assert.match(advance(1).next, /콘티 컷 03.*대사/);
  delete seg.cuts[2].action;
  seg.cuts[0].beats = [2,2];
  save();
  assert.equal(advance(1).stage, '수정 필요');
  seg.cuts = [seg.cuts[0]];
  seg.cuts[0].beats = [1,1];
  seg.cuts[0].seconds = 9;
  board.params.maxCutSeconds = 9;
  script.episodes[0].scenes[0].flow.length = 1;
  save();
  request('영상 모델: Gemini Omni Flash 1.2');
  const one = advance();
  assert.deepEqual(one.cards.map(c => [c.shots,c.length]), [[1,9]]);
  assert.doesNotMatch(readFileSync(path(one.handoff[1]), 'utf8'), /Scenebuilder|컷을 나누/);
  request('영상 모델: Veo 3.1 Lite');
  assert.equal(advance().stage, 'Flow 설정 확인');
  request('영상 모델: 알 수 없는 모델');
  assert.equal(advance().currentCard.canSubmit, false);
  request('영상 모델: Omni Flash 1.2\n입력 모드: Text');
  assert.match(advance().currentCard.issue, /사진을 사용할 수 없/);
  delete seg.cuts[0].flowReferences;
  request('영상 모델: Veo 3.1 Quality\nFlow 첨부: 나루터 잔교, 낡은 여행가방');
  assert.match(advance().currentCard.issue, /Ingredients 사진 입력을 지원하지 않습니다/);
  seg.cuts[0].seconds = 5;
  seg.cuts[0].flowFrames = ['fixture.png'];
  save();
  request('영상 모델: Veo 3.1 Lite\n입력 모드: Frames');
  const framed = advance();
  assert.equal(framed.currentCard.length, 6);
  assert.deepEqual(framed.currentCard.ingredients.map(p => p.label), ['시작 프레임']);
  writeFileSync(path('fixture.png'), '잘린 프레임');
  assert.match(advance(1).next, /시작 프레임 이미지를 열 수 없/);
});

test('01 수신·02 접수 뒤 03만 수동 인계하고 기존 기록·수정한 복사본을 보존한다', t => {
  const { path, seg, save, request, fill, advance } = fixture(t);
  fill();
  const start = advance();
  const [one, two, three] = start.cards;
  ff('-f', 'lavfi', '-i', 'color=green:s=32x32:r=24:d=3', path(one.clip));
  writeFileSync(path(two.job), '');
  assert.equal(advance().stage, '기존 작업 확인');
  writeFileSync(path(two.job), '예전 프로젝트 / 두 번째 카드');
  assert.equal(advance().stage, '기존 작업 확인');
  put(path(two.job), { ...two.expected, projectUrl: url, requestId: 'local-02' });
  writeFileSync(path(two.clip), '손상');
  assert.equal(advance().stage, '클립 다시 받기');
  assert.equal(readFileSync(path(two.clip), 'utf8'), '손상');
  rmSync(path(two.clip));
  request('브라우저 상태: 로그인 필요');
  const login = advance();
  assert.equal(login.actor, 'user');
  assert.match(login.next, /같은 Flow 탭.*로그인/);
  assert.ok(!existsSync(path(three.job)));
  request('브라우저 상태: 첨부 불가');
  const manual = advance();
  assert.equal(manual.actor, 'user');
  assert.equal(manual.currentCard.number, 3);
  assert.deepEqual(manual.waiting, ['E01-02']);
  assert.ok(manual.destination.includes(url));
  const guidePath = path(manual.file);
  const sheet = readFileSync(guidePath, 'utf8');
  assert.match(sheet, /1화 03번 카드 MP4를 이 채팅에 첨부/);
  assert.ok(sheet.includes(three.prompt) && !sheet.includes(two.prompt));
  for (const [, link] of sheet.matchAll(/\]\(<([^>]+)>\)/g)) assert.ok(existsSync(resolve(dirname(guidePath), decodeURIComponent(link))));
  const check = advance();
  assert.equal(check.stage, '기존 작업 확인');
  assert.equal(check.currentCard.number, 3);
  assert.equal(readFileSync(path(check.file), 'utf8').includes(three.prompt), false);
  const intactGuide = readFileSync(guidePath);
  writeFileSync(guidePath, Buffer.concat([intactGuide, Buffer.from('\n손으로 고친 이전 인계')]));
  copyFileSync(path(one.clip), path(three.clip));
  assert.equal(advance().stage, '기존 작업 확인', '바뀐 수동 인계로 돌려받은 클립은 확인 전 사용하지 않는다.');
  writeFileSync(guidePath, intactGuide);
  request('');
  assert.equal(advance().currentCard.number, 4, '직접 받은 카드로 이어간다.');
  const guide = path(start.handoff[1]);
  const bytes = Buffer.concat([readFileSync(guide), Buffer.from('\r\n보존할 메모')]);
  writeFileSync(guide, bytes);
  const conflict = advance();
  assert.equal(conflict.stage, '입력 자료 확인');
  assert.deepEqual(readFileSync(guide), bytes);
  assert.ok(existsSync(conflict.compare));
  copyFileSync(conflict.compare, guide);
  assert.equal(advance().currentCard.number, 4);
  const priorGuide = readFileSync(guide);
  seg.cuts[1].action = '동전을 주머니에 넣는다.';
  save();
  const old = advance();
  assert.equal(old.stage, '옛 버전 확인');
  assert.equal(old.currentCard.number, 2);
  assert.equal(old.currentCard.canSubmit, false);
  assert.ok(readFileSync(path(two.job), 'utf8').includes('local-02'));
  const backup = 'flow.previous-' + createHash('sha256').update(priorGuide).digest('hex').slice(0, 16) + '.md';
  assert.deepEqual(readFileSync(join(dirname(guide), backup)), priorGuide);
});

test('묶인 카드의 한 컷 입력과 서비스 안에서 준비한 사진의 재개', t => {
  const { path, request, seg, script, save, fill, advance } = fixture(t);
  seg.cuts[1].characters = [...seg.cuts[0].characters];
  seg.cuts[1].action = '표를 접고 손을 내민다.';
  save();
  request('제작 범위: 입력만\n대상: 콘티 02번 컷만');
  fill();
  const input = advance();
  assert.equal(input.stage, '화면 입력');
  assert.deepEqual(input.cards.map(c => [c.number,c.sourceCuts,c.canSubmit]), [[1,[2],false]]);
  assert.match(input.currentCard.prompt, /표를 접고/);
  assert.doesNotMatch(input.currentCard.prompt, /콘티 컷 01/);
  assert.ok(!existsSync(path(input.currentCard.job)));
  const md = readFileSync(path(input.handoff[1]), 'utf8');
  assert.doesNotMatch(md, /콘티 컷 01|MP4를 이 채팅/);
  request('참조 이미지: 서비스에서 준비');
  const first = advance();
  assert.equal(first.stage, 'Flow 사진 준비');
  assert.match(first.next, /등록/);
  rmSync(path(first.photo.file));
  const missing = advance();
  assert.ok(missing.destination.includes('Image') && missing.prompt);
  const plan = fill();
  const registered = plan.map(p => ({ name: p.name, file: 'images/' + p.file.split(/[\\/]/).at(-1),
    sha256: createHash('sha256').update(readFileSync(p.file)).digest('hex'), remote: 'fixture-' + p.name }));
  writeFileSync(path(missing.registrationFile), '\uFEFF' + JSON.stringify({ route: 'flow', project: url, images: registered }), 'utf16le');
  const resumed = advance();
  assert.equal(resumed.stage, '영상 생성');
  assert.equal(resumed.serviceProject, url);
  assert.ok(resumed.cards.every(c => !c.submitted && c.ingredients.every(p => p.assetRef)));
  ff('-f', 'lavfi', '-i', 'color=red:s=32x32', '-frames:v', '1', path(first.photo.file));
  assert.match(advance(1).next, /등록 기록이 다릅니다/);
});

test('브라우저 연결이 없으면 현재 카드를 인계하고 직접 받은 파일 다음 카드로 재개한다', t => {
  const { path, fill, withoutBrowser } = fixture(t);
  fill();
  const manual = withoutBrowser();
  assert.equal(manual.actor, 'user');
  assert.equal(manual.currentCard.number, 1);
  assert.match(readFileSync(path(manual.file), 'utf8'), /1화 01번 카드 MP4를 이 채팅에 첨부/);
  const job = path(manual.currentCard.job);
  const handoff = readFileSync(job);
  assert.equal(readReceipt(job, manual.currentCard.expected).state, 'unverified');
  assert.equal(withoutBrowser().stage, '기존 작업 확인');
  ff('-f', 'lavfi', '-i', 'color=green:s=32x32:r=24:d=3', path(manual.currentCard.clip));
  const resumed = withoutBrowser();
  assert.equal(resumed.actor, 'user');
  assert.equal(resumed.currentCard.number, 2);
  assert.match(readFileSync(path(resumed.file), 'utf8'), /1화 02번 카드 MP4를 이 채팅에 첨부/);
  assert.deepEqual(readFileSync(job), handoff);
});

test('2화만 넘겨 실제로 합치고 1화의 기존 합본과 구별한다', t => {
  const { path, request, board, script, seg, save, fill, advance } = fixture(t);
  const second = structuredClone(board.episodes[0]);
  second.ep = 2;
  second.segments[0].id = 'E02-01';
  second.segments[0].cuts = [structuredClone(seg.cuts[0])];
  second.segments[0].cuts[0].seconds = 4;
  board.episodes.push(second);
  const s2 = structuredClone(script.episodes[0]);
  s2.ep = 2;
  s2.scenes[0].flow.length = 1;
  script.episodes.push(s2);
  request('제작 회차: 2화\n영상 모델: Omni Flash 1.2');
  save();
  fill();
  const step = advance();
  assert.deepEqual(step.cards.map(c => c.expected.unit), ['E02-01']);
  for (const file of step.handoff) {
    assert.match(readFileSync(path(file), 'utf8'), /2화/);
    assert.doesNotMatch(readFileSync(path(file), 'utf8'), /1화/);
  }
  writeFileSync(path('clips/flow/E01-01.mp4'), '다른 회차');
  ff('-f', 'lavfi', '-i', 'color=red:s=32x32:d=4', path(step.currentCard.clip));
  const joined = advance();
  assert.equal(joined.plannedDuration, 4);
  assert.equal(joined.duration, 4);
  assert.equal(joined.stage, '검수 대기');
  assert.equal(joined.episode, 2);
  const inputs = json(path('합본기록.json')).inputs;
  assert.ok(Object.hasOwn(inputs, step.currentCard.clip));
  assert.ok(!Object.hasOwn(inputs, 'clips/flow/E01-01.mp4'));
  assert.equal(advance().id, joined.id);
  request('제작 회차: 1화');
  assert.equal(advance().stage, '합본 회차·버전 확인');
  assert.equal(readFileSync(path('clips/flow/E01-01.mp4'), 'utf8'), '다른 회차');
});

test('F08 · 15초 Flow 콘티에 1초만 돌아오거나 대사 카드가 무음이면 합치기 전에 멈춘다', t => {
  const { path, fill, advance } = fixture(t);
  fill();
  const { cards } = advance();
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
  put(path('clips/flow/편집구간.json'), { [dialogue.expected.unit]: { sourceIn: 1, sourceOut: dialogue.seconds + 1 } });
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

test('대본·참고 링크·참고 영상에서 시작할 때 예정된 Flow 입력 위치를 보여 준다', t => {
  const { path, request, advance } = workspace(t);
  assert.match(advance().destination, /flow\.google\.com.*Image.*Video/);
  request('참고 영상: https://example.invalid/video');
  const brokenLink = advance();
  assert.equal(brokenLink.stage, '원문 접수');
  assert.match(brokenLink.next, /영상 파일을 첨부해 주세요/);
  request('참고 영상: https://example.invalid/video\n참고 영상 상태: 열리지 않음');
  assert.match(advance().next, /영상 파일을 첨부해 주세요/);
  request('참고 영상: 입력 영상.mp4');
  const missing = advance();
  assert.equal(missing.stage, '원문 접수');
  assert.match(missing.next, /영상 파일을 첨부해 주세요/);
  ff('-f', 'lavfi', '-i', 'color=red:s=32x32:d=1', path('입력 영상.mp4'));
  const ref = advance();
  assert.equal(ref.stage, '레퍼런스 분석');
  assert.deepEqual(readFileSync(path('reference.mp4')), readFileSync(path('입력 영상.mp4')));
  assert.equal(ref.route, 'flow');
  assert.match(ref.destination, /flow.google.com.*Video/);
});
