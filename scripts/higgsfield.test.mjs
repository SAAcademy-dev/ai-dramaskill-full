import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import test from 'node:test';
import { solidPng } from '../skills/character-refs/scripts/png.mjs';
import { cutInput } from './higgsfield-cut-input.mjs';
import { digest, fileHash, receiveHiggsfield } from './higgsfield-media.mjs';
import { higgsfieldReviewFiles } from './higgsfield.mjs';
import { lessonCommand } from './student-lesson.mjs';
import { speechEvidenceFile, studentSpeech } from './student-speech.mjs';
import { inspectFrameSheets, recordShotPlayback } from './test-support/inspect-frame-sheets.mjs';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

const root = fileURLToPath(new URL('..', import.meta.url));
const readJson = file => JSON.parse(readFileSync(file, 'utf8'));
const saveJson = (file, value) => writeFileSync(file, JSON.stringify(value));
const dir = 'production/higgsfield/';
const inbox = 'clips/higgsfield/';
const projectUrl = 'https://higgsfield.ai/short-drama/project/local-test';
const job = inbox + 'episode.job.txt';
const readme = dir + 'README.md';
const upstream = join(root, 'skills/novel-storyboard/references/test-fixtures/upstream');

function project(t, { full = false, ref = false, bare = false } = {}) {
  const folder = mkdtempSync(join(tmpdir(), 'hf-'));
  t.after(() => rmSync(folder, { force: true, recursive: true }));
  const path = name => join(folder, name);
  const text = name => readFileSync(path(name), 'utf8');
  const write = (name, data) => writeFileSync(path(name), data);
  const json = (name, data) => saveJson(path(name), data);
  const request = (...fields) => write('제작요청.md', ['경로: Higgsfield', ...(fields.some(s => s.startsWith('프로젝트 주소:')) ? [] : ['프로젝트 주소: ' + projectUrl]), ...fields].join('\n'));
  const runProducer = (code = 0, ...args) => {
    const run = spawnSync(process.execPath, [join(root, 'scripts/produce.mjs'), folder, ...args], { encoding: 'utf8' });
    assert.equal(run.status, code, run.stdout + run.stderr);
    const step = JSON.parse(run.stdout);
    assert.deepEqual(step, readJson(path('progress.json')));
    return step;
  };
  const advance = (code = 0) => runProducer(code, '--browser-input');
  request();
  const helpers = { folder, path, text, write, json, request, advance, withoutBrowser: runProducer };
  if (bare) return helpers;
  for (const name of ['outline', 'cast', 'art']) copyFileSync(join(upstream, `나루터-${name}.json`), path(name + '.json'));
  const script = readJson(join(upstream, '나루터-script.json'));
  const board = readJson(join(root, 'skills/novel-storyboard/examples/나루터-storyboard.json'));
  if (!full) {
    script.episodes = script.episodes.slice(0, 1);
    script.episodes[0].scenes = script.episodes[0].scenes.slice(0, 1);
    const scene = script.episodes[0].scenes[0];
    scene.flow = scene.flow.slice(0, 5);
    script.episodes[0].targetSeconds = 15;
    board.episodes[0].segments = board.episodes[0].segments.slice(0, 1);
    if (ref) {
      const cuts = board.episodes[0].segments[0].cuts.map((cut, i) => {
        cut.referenceCut = i + 1;
        const lines = scene.flow.slice(cut.beats[0] - 1, cut.beats[1]).filter(b => b.line).map(b => ({ role: b.speaker, text: b.line }));
        return { number: i + 1, seconds: cut.seconds, title: cut.title || `장면 ${i + 1}`, where: '나루터', action: cut.shot,
          people: cut.characters, lines, speechStatus: lines.length ? '발화 확인' : '무언 확인' };
      });
      const roles = readJson(path('outline.json')).characters.filter(c => cuts.some(cut => cut.people.includes(c.id)))
        .map(({ id, name }) => ({ id, name, inReference: name, look: '시험 의상' }));
      json('reference.json', { source: '나루터', mode: '참고해서 제작', roles, cuts });
    } else write('source.txt', scene.flow.map(b => b.line || b.action).join('\n'));
  } else write('source.txt', '나루터 두 자리');
  json('script.json', script);
  copyFileSync(join(root, 'skills/novel-staging/examples/나루터-staging.json'), path('staging.json'));
  json('storyboard.json', board);
  const images = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/generate-images.mjs'), folder, '--plan'], { encoding: 'utf8' }));
  mkdirSync(path('images'), { recursive: true });
  const photo = solidPng(12, 16);
  for (const image of images) writeFileSync(image.file, photo);
  return { ...helpers, script, board };
}

function receipt(p, step, changes = {}) {
  p.json(job, { ...step.receiptExpected, projectUrl, requestId: 'local-episode-1', lastStage: 'ready', ...changes });
}

test('수업 1단계는 본문 요약과 2단계 원문을 반환하고 사진 전에 멈춘다', t => {
  const p = project(t);
  p.write('수업메모.md', '다음 수업 단계: 2');
  const step = p.withoutBrowser(0, '--higgsfield-mcp', '--session-images');
  assert.equal(step.stage, '자료 준비');
  assert.equal(step.actor, 'user');
  assert.equal(step.student.lessonCommand, lessonCommand(2));
  assert.match(step.student.preparation, /### 개요[\s\S]+### 배역[\s\S]+### 장소[\s\S]+### 소품[\s\S]+### 기준 사진 프롬프트/);
  assert.ok(!step.images && !existsSync(p.path('production')));
});

test('실제 MP4의 오디오 트랙과 현재 수신 ID의 발화 근거를 따로 확인한다', t => {
  const p = project(t, { bare: true });
  mkdirSync(p.path(inbox), { recursive: true });
  const file = inbox + '01.mp4';
  const silent = inbox + '02.mp4', noAudio = inbox + '03.mp4';
  for (const [name, audio] of [[file, 'sine=d=1'], [silent, 'anullsrc=d=1'], [noAudio]]) {
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x32:d=1',
      ...(audio ? ['-f', 'lavfi', '-i', audio] : []), '-threads', '1', p.path(name)]);
  }
  const shot = { cut: 1, lines: [{ text: '안녕하세요.' }] };
  const confirmation = { id: 'current', kind: 'clips', files: [file] };
  const check = (state = confirmation) => studentSpeech(p.folder, { confirmation: state, shots: [shot] });
  assert.equal(check().cuts[0].status, '확인 필요');
  const row = { cut: 1, file, method: '자동 전사', status: '발화 확인', text: '안녕하세요' };
  p.json(speechEvidenceFile, { id: 'old', cuts: [row] });
  assert.equal(check().complete, false);
  p.json(speechEvidenceFile, { id: 'current', cuts: [row] });
  assert.equal(check().complete, true);
  p.json(speechEvidenceFile, { id: 'current', cuts: [{ ...row, status: '미확인' }] });
  assert.equal(check().actor, 'user');
  p.json(speechEvidenceFile, { id: 'current', cuts: [{ ...row, text: '안녕' }] });
  assert.equal(check().cuts[0].status, '대사 불일치');
  assert.match(check({ ...confirmation, files: [silent] }).next, /1번 컷.*후시녹음/);
  assert.match(check({ ...confirmation, files: [noAudio] }).next, /1번 컷.*후시녹음/);
});

test('같은 작품의 서비스 전용 자료와 수동 메모는 경로를 바꿔도 독립적으로 재개된다', t => {
  const p = project(t);
  const segment = p.board.episodes[0].segments[0];
  delete segment.h3Prompt;
  segment.cuts[2].action = '빈손을 난간 위에 올린다.';
  segment.cuts[2].shot = '호루라기를 주머니에 넣고 손가락 셋을 펴며 말한다.';
  p.json('storyboard.json', p.board);
  const originals = ['source.txt', 'script.json', 'storyboard.json'].map(file => [file, fileHash(p.path(file))]);
  p.request('Flow 첨부: 이 경로에서 사용하지 않는 설정');
  const hf = p.advance();
  assert.equal(hf.stage, '영상 생성');
  assert.ok(!existsSync(p.path('production/flow')));
  assert.ok(!existsSync(p.path('production/seedance-manifest.json')));
  assert.ok(hf.handoff.every(name => name.startsWith(dir)));
  const upload = p.text(hf.upload);
  assert.ok(upload.includes(segment.cuts[2].action) && upload.includes(segment.cuts[2].shot));
  assert.equal(upload.split(p.script.episodes[0].scenes[0].flow[2].line).length, 2);
  receipt(p, hf);
  assert.equal(p.advance().stage, '영상 수신');
  p.write(hf.handoff.at(-2), p.text(hf.handoff.at(-2)) + '\r\n배역 담당 메모');
  const hfFiles = [...hf.handoff, dir + 'handoff.json', job].map(file => [file, fileHash(p.path(file))]);
  const common = 'production/대본과-콘티.txt';
  p.write(common, Buffer.from('\uFEFF' + p.text(common) + '\r\n공통 자료의 편집 메모', 'utf16le'));
  const commonHash = fileHash(p.path(common));

  p.write('제작요청.md', '경로: Google Flow\n제작 범위: 자료만\n업로드 대본: 사용하지 않는 파일.txt');
  const archived = p.advance();
  assert.equal(archived.stage, '제작 경로 전환');
  assert.equal(archived.actor, 'user');
  assert.ok(!archived.upload && !archived.skill);
  assert.ok(!existsSync(p.path('production/flow')));
  for (const [file, hash] of [...originals, ...hfFiles, [common, commonHash]]) assert.equal(fileHash(p.path(file)), hash, file);
  p.request('Flow 첨부: 이 경로에서 사용하지 않는 설정');
  assert.equal(p.advance().stage, '영상 수신');
  for (const [file, hash] of [...originals, ...hfFiles]) assert.equal(fileHash(p.path(file)), hash, file);
  const saved = 'production/대본과-콘티.previous-' + commonHash.slice(0, 16) + '.txt';
  assert.equal(fileHash(p.path(saved)), commonHash);
  assert.ok(!existsSync(p.path('production/seedance-manifest.json')));
});

test('H01 · 원문과 참고 대사를 각각 수정하면 선택 TXT와 현재 확인표까지 대조한다', t => {
  for (const ref of [false, true]) {
    const p = project(t, { ref });
    const first = p.advance();
    assert.equal(first.stage, '영상 생성');
    const from = '배 탑니다!';
    const to = '배 멈춰요!';
    const source = ref ? 'reference.json' : 'source.txt';
    p.write(source, p.text(source).replace(from, to));
    const stale = p.advance();
    assert.equal(stale.stage, '원문 대조');
    assert.equal(stale.file, 'script.json');
    assert.ok(stale.difference.expected.includes(to) && stale.difference.actual.includes(from));
    assert.ok(p.text('source.txt').includes(to));
    const digest = fileHash(p.path('source.txt'));
    for (const name of ['script.json', 'storyboard.json']) {
      const revised = JSON.parse(p.text(name).replaceAll(from, to));
      revised.sourceSha256 = digest;
      p.json(name, revised);
      if (name === 'script.json') assert.equal(p.advance().file, 'storyboard.json');
    }
    assert.equal(p.advance().stage, '대본 선택');
    p.request('업로드 대본: script.generated.txt');
    const fresh = p.advance();
    assert.equal(fresh.stage, '영상 생성');
    assert.ok(p.text(fresh.upload).includes(to));
    assert.ok(p.text(fresh.handoff.at(-1)).includes(to));
    assert.ok(p.text(first.upload).includes(from));
    p.request('업로드 대본: script.txt');
    const held = p.advance();
    p.request('업로드 대본: script.txt', '업로드 대본 확인: ' + held.comparisonId);
    assert.equal(p.advance().stage, '대본 대조', '판본 선택만으로 승인된 대사가 빠진 옛 파일을 제출할 수 없다');
  }
});

test('H02·H07 · 콘티 A→B→A와 직접 수정한 후보·배역 메모·컷 체크를 보존한다', t => {
  const p = project(t);
  const a = p.advance();
  const primary = p.text(a.upload);
  const originalBoard = p.text('storyboard.json');
  const cast = dir + 'cast-world.md';
  const list = dir + 'checklist.md';
  p.write(cast, p.text(cast) + '\n배역 메모\n');
  p.write(list, p.text(list).replace('- [ ] 1화 콘티 컷 02', '- [x] 1화 콘티 컷 02') + '\n2번 확인 기록\n');
  for (let i = 0; i < 2; i++) {
    const info = p.advance();
    assert.ok(p.text(info.handoff.at(-2)).includes('배역 메모'));
    assert.match(p.text(info.handoff.at(-1)), /\[x\] 1화 콘티 컷 02/);
  }
  p.board.episodes[0].segments[0].cuts[0].title = '두 번째 판본의 장면';
  p.json('storyboard.json', p.board);
  assert.equal(p.advance().stage, '대본 선택');
  const choice = '업로드 대본: script.generated.txt';
  p.request(choice);
  const b = p.advance();
  assert.equal(b.stage, '영상 생성');
  assert.ok(p.text(b.upload).includes('두 번째 판본의 장면'));
  assert.ok(b.handoff.includes(b.upload));
  assert.ok(p.text(readme).includes('Create Video'));
  assert.match(b.destination, /script\.generated\.txt/);
  assert.match(p.text(list), /2번 확인 기록/);
  assert.ok(p.text(b.handoff.at(-1)).includes('두 번째 판본의 장면'));
  p.write('storyboard.json', originalBoard);
  const old = p.advance();
  assert.equal(old.stage, '대본 선택');
  assert.ok(old.comparisonId);
  p.request(choice, '업로드 대본 확인: ' + old.comparisonId);
  assert.equal(p.advance().upload, b.upload, '같은 대사의 연출 차이를 확인해 지난 판본을 새로 선택할 수 있다');
  const manual = Buffer.from('\uFEFF' + p.text(b.upload).replaceAll('\n', '\r\n') + '직접 고친 후보\r\n');
  p.write(b.upload, manual);
  assert.equal(p.advance().stage, '대본 선택');
  p.board.episodes[0].segments[0].cuts[0].title = '세 번째 판본의 장면';
  p.json('storyboard.json', p.board);
  const c = p.advance();
  const current = c.choices.find(f => p.text(f).includes('세 번째 판본의 장면'));
  assert.ok(current && current !== b.upload);
  assert.deepEqual(readFileSync(p.path(b.upload)), manual);
  assert.equal(p.text(a.upload), primary);
});

test('H05·H08·H09 · 여섯 화 입력 중 콘티 회차만 내보내고 작품의 비율·스타일·유료 단계를 안내한다', t => {
  const p = project(t, { full: true });
  p.request('회차: 1화', '스타일: K-Drama');
  for (const ratio of ['16:9', '9:16']) {
    p.board.aspectRatio = ratio;
    p.json('storyboard.json', p.board);
    const result = p.advance();
    assert.equal(result.episode, 1);
    assert.equal(result.receiptExpected.unit, 'E01');
    assert.deepEqual([...p.text(result.upload).matchAll(/^나루터 (\d+)화$/gm)].map(m => m[1]), ['1']);
    assert.doesNotMatch(p.text(result.handoff.at(-1)), /\[ \] [2-6]화/);
    const guide = p.text(readme);
    for (const term of [ratio, 'K-Drama', 'Codex에서 준비', 'Create Video', '참조 이미지', '초안', 'Assets', '재생성 비용']) assert.ok(guide.includes(term), term);
  }
  p.write(dir + '지난 대본.txt', p.text(dir + 'script.txt') + '\n나루터 2화\n');
  p.request('업로드 대본: 지난 대본.txt');
  const picked = p.advance();
  p.request('업로드 대본: 지난 대본.txt', '업로드 대본 확인: ' + picked.comparisonId);
  assert.match(p.advance().next, /1화만/);
});

test('두 회차 콘티에서 선택한 Higgsfield 회차만 검증하고 내보낸다', t => {
  const p = project(t);
  const second = structuredClone(p.board.episodes[0]);
  second.ep = 2;
  second.segments[0].id = 'E02-01';
  p.board.episodes.push(second);
  p.board.episodes[0].segments[0].cuts[0].beats = [900, 901];
  p.json('storyboard.json', p.board);
  p.script.episodes.push({ ...p.script.episodes[0], ep: 2 });
  p.write('source.txt', p.script.episodes.flatMap(ep => ep.scenes.flatMap(sc => sc.flow.map(b => b.line ?? b.action))).join('\n'));
  p.json('script.json', p.script);
  assert.equal(p.advance().stage, '회차 선택');
  p.request('제작 회차: 2화');
  const chosen = p.advance();
  assert.equal(chosen.receiptExpected.unit, 'E02');
  assert.match(p.text(chosen.upload), /^나루터 2화/m);
  for (const name of [chosen.upload, chosen.handoff.at(-1), 'production/대본과-콘티.txt']) {
    assert.doesNotMatch(p.text(name), /나루터 1화|1화 콘티 컷/);
  }
  const oldFiles = ['source.txt', 'script.json', 'storyboard.json', 'cast.json', 'art.json', 'reference.json',
    'image-registration-higgsfield.json', ...new Set(readJson(p.path(dir + 'handoff.json')).images)];
  const oldInputs = Object.fromEntries(oldFiles.map(file => [file, fileHash(p.path(file))]));
  const { unit, upload, uploadSha256 } = chosen.receiptExpected;
  const settings = p.text('제작요청.md').replace(/^프로젝트 주소:[^\n]*\n/m, '');
  const version = digest(JSON.stringify(['higgsfield', unit, oldInputs, upload, uploadSha256, settings]));
  assert.notEqual(version, chosen.receiptExpected.version);
  receipt(p, chosen, { version });
  assert.equal(p.advance().stage, '영상 수신', '예전 방식으로 기록한 접수도 원래 파일이 맞으면 기존 프로젝트에서 재개한다');
  p.board.episodes[0].segments[0].cuts[0].title = '예전 접수 뒤의 다른 회차 수정';
  p.json('storyboard.json', p.board);
  assert.equal(p.advance().stage, '제출 판본 대조', '예전 전체 파일 해시를 입증할 수 없으면 다시 제출하지 않는다');
  p.request('회차: 1화');
  assert.equal(p.advance(1).stage, '수정 필요');
});

test('H10 · 처음 받은 원문과 지정 TXT를 첨부만 한다', t => {
  const p = project(t, { bare: true });
  p.request('제작 범위: 입력만');
  p.write('source.txt', '안개가 걷힌다.');
  assert.equal(p.advance().upload, 'source.txt');
  mkdirSync(p.path('자료'));
  p.write('자료/수정 대본.txt', '기다려요!');
  p.request('제작 범위: 입력만', '업로드 대본: 자료/수정 대본.txt');
  const result = p.advance();
  assert.equal(result.stage, '화면 입력');
  assert.equal(result.actor, 'agent');
  assert.equal(result.upload, '자료/수정 대본.txt');
  assert.equal(result.job, undefined);
  assert.match(result.destination, /Upload your script.*수정 대본/);
  assert.ok(!existsSync(p.path('outline.json')));
  const manual = p.withoutBrowser();
  assert.equal(manual.actor, 'user');
  assert.match(manual.next, /Upload your script.*수정 대본\.txt/);
  p.request('제작 범위: 입력만', '업로드 대본: 자료/수정 대본.txt', '브라우저 상태: 로그인 필요');
  const login = p.advance();
  assert.equal(login.stage, '로그인');
  assert.equal(login.actor, 'user');
  assert.ok(!existsSync(p.path(job)));
  p.request('제작 범위: 입력만', '업로드 대본: 자료/수정 대본.txt');
  const utf16 = Buffer.from('\uFEFF첫 대사입니다.\r\n', 'utf16le');
  p.write('자료/수정 대본.txt', utf16);
  assert.equal(p.advance().stage, '화면 입력');
  assert.deepEqual(readFileSync(p.path('자료/수정 대본.txt')), utf16);
  p.write('자료/수정 대본.txt', Buffer.from([255, 0, 128, 51]));
  assert.equal(p.advance().stage, '대본 받기');
  p.request('제작 범위: 입력만', '업로드 대본: ../외부.txt');
  assert.equal(p.advance(1).stage, '수정 필요');
});

test('H03 · 빈/끊긴/구접수·등록한 프로젝트·유실 기록과 준비/접수 단계를 구분한다', t => {
  const p = project(t);
  p.request('장면 목록 확인: 완료');
  rmSync(p.path('script.json'));
  rmSync(p.path('storyboard.json'));
  const registered = { route: 'higgsfield', project: projectUrl, sourceSha256: fileHash(p.path('source.txt')), images: [] };
  const registrationFile = 'image-registration-higgsfield.json';
  p.json(registrationFile, registered);
  const pending = p.advance();
  assert.equal(pending.stage, '기준 사진 등록');
  assert.ok(pending.images.length > 0);
  registered.images = pending.images.map(image => {
    assert.equal(image.sha256, fileHash(p.path(image.file)));
    return { ...image, remote: '등록 사진 ' + image.name };
  });
  p.json(registrationFile, registered);
  const registeredSource = p.advance();
  assert.equal(registeredSource.file, 'script.json');
  assert.equal(registeredSource.serviceProject, projectUrl);
  p.json('script.json', p.script);
  p.json('storyboard.json', p.board);
  const initial = p.advance();
  assert.equal(initial.stage, '제출 판본 대조');
  assert.equal(initial.upload, dir + 'script.txt');
  for (const raw of ['', '세션 만료', '{', projectUrl, JSON.stringify({ projectUrl, requestId: 'abc' })]) {
    p.write(job, raw);
    const invalid = p.advance();
    assert.equal(invalid.stage, '접수 확인');
    assert.ok(!invalid.destination.includes('Upload your script'));
    assert.equal(p.text(job), raw);
  }
  receipt(p, initial, { uploadSha256: 'older-hash' });
  assert.equal(p.advance().stage, '제출 판본 대조');
  receipt(p, initial, { projectUrl: projectUrl + '-other' });
  assert.equal(p.advance().receiptStatus, 'stale');
  receipt(p, initial, { lastStage: 'planned' });
  assert.equal(p.advance().stage, '회차 준비');
  receipt(p, initial);
  p.write(job, Buffer.from('\uFEFF' + p.text(job), 'utf16le'));
  assert.equal(p.advance().stage, '영상 수신');
  rmSync(p.path(job));
  const lost = p.advance();
  assert.equal(lost.stage, '접수 확인');
  assert.ok(lost.destination.includes(projectUrl));
  receipt(p, initial);
  p.request('스타일: Anime');
  assert.equal(p.advance().receiptStatus, 'stale');
});

test('새 회차는 Codex에서 준비하고 Higgsfield Create Video의 컷별 작업만 기록한다', t => {
  const p = project(t);
  p.write('제작요청.md', '경로: Higgsfield');
  const first = p.advance();
  assert.equal(first.stage, '영상 생성');
  assert.equal(first.upload, undefined);
  assert.equal(first.historyCheck.projectUrl, 'https://higgsfield.ai/ai/video');
  assert.equal(first.resolution, '720p');
  const list = p.text(first.student.file);
  assert.match(list, /참조 이미지 · .*images\//);
  assert.doesNotMatch(list + p.text(readme), /Upload your script|Analyze script|Plan episode|Continue to episodes/);
  assert.ok(!existsSync(p.path('image-registration-higgsfield.json')));
  const { historyChecked, ...unchecked } = first.historyCheck;
  const record = { ...first.receiptExpected, ...unchecked, cuts: [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted' })) };
  p.json(first.job, record);
  assert.equal(p.advance().generation, undefined, '이력 확인 없이는 새 생성 대상으로 삼지 않는다');
  p.json(first.job, { ...record, historyChecked });
  assert.deepEqual(p.advance().generation.eligibleCuts, [1, 2, 3, 4]);
  const claim = JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/higgsfield-generation.mjs'), p.folder, 'claim', '1',
    first.receiptExpected.version, first.historyCheck.projectUrl], { encoding: 'utf8' }));
  assert.deepEqual(claim.cuts, [1]);
  record.cuts[0] = { cut: 1, status: 'ready', provider: 'video', requestId: 'offline-video-01' };
  p.json(first.job, { ...record, historyChecked });
  const resumed = p.withoutBrowser();
  assert.deepEqual(resumed.generation.eligibleCuts, [2, 3, 4]);
  assert.match(resumed.student.next, /2번 컷/);

  for (const [i, seconds] of [3, 3, 4, 5].entries()) {
    const cut = i + 1;
    record.cuts[i] = { cut, status: 'ready', provider: 'video', requestId: 'offline-video-0' + cut };
    video(p.path(inbox + '0' + cut + '.mp4'), 'red', seconds);
  }
  p.json(first.job, { ...record, historyChecked });
  const received = p.advance();
  assert.equal(received.stage, '클립 대조');
  p.json(received.file, received.confirmation);
  const joined = p.advance();
  assert.equal(joined.stage, '검수 대기');
  assert.ok(Math.abs(joined.duration - 15) < 0.05);
  assert.equal(p.advance().id, joined.id);
});

test('자동 제작은 회차의 승인 한도 안에서 미접수 컷의 비용을 선점한다', async t => {
  const p = project(t);
  // 이 사례는 비용·중복 선점을 시험하므로 독립적으로 제출할 수 있는 컷으로 구성한다.
  for (const cut of p.board.episodes[0].segments[0].cuts) cut.continuesFromPrevious = false;
  p.json('storyboard.json', p.board);
  const request = (limit = '') => p.write('제작요청.md', '경로: Higgsfield\n제작 모드: 자동\n' + limit);
  request();
  const first = p.advance();
  const version = first.receiptExpected.version;
  const url = first.historyCheck.projectUrl;
  const cuts = [{ cut: 1, status: 'ready', provider: 'video', requestId: '기존-1' },
    ...[2, 3, 4].map(cut => ({ cut, status: 'unsubmitted' }))];
  p.json(first.job, { ...first.receiptExpected, ...first.historyCheck, cuts });
  const claim = (cut, credits) => promisify(execFile)(process.execPath,
    [join(root, 'scripts/higgsfield-generation.mjs'), p.folder, 'claim', String(cut), version, url,
      ...(credits === undefined ? [] : [credits])], { encoding: 'utf8' });

  const blocked = p.advance();
  assert.equal(blocked.generation.mode, 'budget');
  assert.equal(blocked.student.actor, 'user');
  assert.match(blocked.student.next, /한도를 채팅에/);
  await assert.rejects(claim(2, '8'), /크레딧 한도를 먼저/);
  request('생성 한도: 12.5');
  assert.equal(p.advance().receiptExpected.version, version);
  await assert.rejects(claim(1, '8'), /미접수로 확인된/);
  await assert.rejects(claim(2), /표시된 이 컷의 크레딧/);
  await assert.rejects(claim(2, '-1'), /표시된 이 컷의 크레딧/);

  const parallel = await Promise.allSettled([claim(2, '8'), claim(3, '8')]);
  const successes = parallel.filter(result => result.status === 'fulfilled');
  assert.equal(successes.length, 1);
  const submitted = JSON.parse(successes[0].value.stdout).cuts[0];
  const pending = submitted === 2 ? 3 : 2;
  const current = p.advance().generation;
  assert.deepEqual(current.budget, { limit: 12.5, reserved: 8, remaining: 4.5 });
  assert.ok(current.unknownCuts.includes(submitted));
  await assert.rejects(claim(pending, '4.501'), /남은 한도 4.5크레딧/);
  assert.equal(JSON.parse((await claim(pending, '4.5')).stdout).credits, 4.5);
  await assert.rejects(claim(4, '0.001'), /남은 한도 0크레딧/);
  request('자동 생성 한도: 20'); // 예전 키도 계속 읽는다.
  const resumed = p.advance();
  assert.equal(resumed.receiptExpected.version, version);
  assert.deepEqual(resumed.generation.budget, { limit: 20, reserved: 12.5, remaining: 7.5 });
  assert.deepEqual(resumed.generation.eligibleCuts, [4]);
  p.write('제작요청.md', '경로: Higgsfield');
  await assert.rejects(claim(4, '7'), /제작 모드를 자동으로/);
});

test('Higgsfield MCP 경로는 이력 조회·한도·선점·수신을 MCP 도구로 안내하고 브라우저 입력을 쓰지 않는다', async t => {
  const p = project(t);
  for (const cut of p.board.episodes[0].segments[0].cuts) cut.continuesFromPrevious = false;
  p.json('storyboard.json', p.board);
  const request = (...lines) => p.write('제작요청.md', ['경로: Higgsfield', ...lines].join('\n'));
  const mcp = (code = 0) => p.withoutBrowser(code, '--higgsfield-mcp');
  request();
  const first = mcp();
  assert.equal(first.stage, '영상 생성');
  assert.equal(first.skill, 'higgsfield-mcp');
  assert.equal(first.student.actor, 'agent', 'MCP가 연결되면 이력 조회를 수강생에게 넘기지 않는다');
  assert.match(first.next, /show_generations/);
  assert.doesNotMatch(first.next + first.destination, /Assets|화면을 보내|https:\/\/higgsfield\.ai\/ai\/video/);
  assert.match(first.destination, /computer use로 입력하지 않습니다/);

  const version = first.receiptExpected.version;
  const url = first.historyCheck.projectUrl;
  const cuts = [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted', provider: 'mcp' }));
  p.json(first.job, { ...first.receiptExpected, ...first.historyCheck, cuts });
  const budget = mcp();
  assert.equal(budget.generation.mode, 'budget', 'MCP는 자동 모드가 아니어도 회차 한도부터 받는다');
  assert.equal(budget.student.actor, 'user');
  assert.match(budget.student.next, /크레딧 한도를 채팅에/);
  assert.match(budget.generation.next, /estimate_video_cost/);

  const run = promisify(execFile);
  const claim = (cut, credits, ...flags) => run(process.execPath, [join(root, 'scripts/higgsfield-generation.mjs'), p.folder, 'claim',
    String(cut), version, url, ...(credits === undefined ? [] : [credits]), ...flags], { encoding: 'utf8' });
  await assert.rejects(claim(1, '8', '--mcp'), /크레딧 한도를 먼저/);

  request('생성 한도: 20', 'Higgsfield MCP: 연결됨');
  const ready = mcp();
  assert.equal(ready.receiptExpected.version, version, '한도와 MCP 상태 기록은 판본을 바꾸지 않는다');
  assert.equal(ready.generation.mode, 'remaining');
  assert.equal(ready.student.actor, 'agent');
  for (const word of ['1, 2, 3, 4번 컷을 한 번에', 'generate_video', 'input.prompt', 'generation.batch', '"provider": "mcp"', '남은 한도 20크레딧', 'generate_video_batch', '"index": <컷번호>', '접수 이력부터 확인', 'jobs_wait'])
    assert.ok(ready.student.next.includes(word), word + ' · ' + ready.student.next);
  assert.deepEqual(ready.generation.batch.map(item => item.cut), [1, 2, 3, 4], '앞 컷에 이어지지 않는 미접수 컷은 모두 한 번에 안내한다');
  assert.ok(ready.generation.batch.every(item => item.claim.includes(`claim ${item.cut} `) && item.claim.endsWith('--mcp') && item.duration > 0));
  await assert.rejects(claim(1), /크레딧을 숫자로/, '--mcp를 빠뜨려도 MCP 작품의 한도 규칙을 적용한다');
  const claimed = JSON.parse((await claim(1, '8', '--mcp')).stdout);
  assert.deepEqual(claimed.cuts, [1]);
  assert.equal(claimed.credits, 8);
  assert.ok(claimed.input.prompt);

  cuts[0] = { cut: 1, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-01' };
  p.json(first.job, { ...first.receiptExpected, ...first.historyCheck, cuts });
  const second = mcp();
  assert.deepEqual(second.generation.eligibleCuts, [2, 3, 4]);
  assert.deepEqual(second.generation.budget, { limit: 20, reserved: 8, remaining: 12 });
  assert.match(second.student.next, /2, 3, 4번 컷을 한 번에/);
  // 한 번에 여러 컷을 선점해도 예약 합계가 한도를 넘지 않는다.
  assert.equal(JSON.parse((await claim(2, '8', '--mcp')).stdout).credits, 8);
  const batching = mcp();
  assert.deepEqual(batching.generation.budget, { limit: 20, reserved: 16, remaining: 4 });
  assert.deepEqual(batching.generation.eligibleCuts, [3, 4], '선점만 하고 아직 기록하지 않은 컷은 다시 안내하지 않는다');
  await assert.rejects(claim(3, '8', '--mcp'), /남은 한도 4크레딧/);
  assert.equal(JSON.parse((await claim(3, '4', '--mcp')).stdout).credits, 4);
  await assert.rejects(claim(4, '1', '--mcp'), /남은 한도 0크레딧/);

  for (const cut of [2, 3, 4]) cuts[cut - 1] = { cut, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-0' + cut };
  p.json(first.job, { ...first.receiptExpected, ...first.historyCheck, cuts });
  const waiting = mcp();
  assert.equal(waiting.generation.mode, 'wait');
  assert.match(waiting.student.next, /jobs_wait/);
  assert.match(waiting.student.next, /clips\/higgsfield\/<두 자리 컷 번호>\.mp4/);

  request('생성 한도: 20', 'Higgsfield MCP: 로그인 필요');
  const login = p.withoutBrowser();
  assert.equal(login.stage, 'MCP 로그인');
  assert.equal(login.student.actor, 'user');
  assert.match(login.student.next, /codex mcp login higgsfield/);
  request('생성 한도: 20', 'Higgsfield MCP: 사용 안 함');
  assert.notEqual(mcp().skill, 'higgsfield-mcp', '사용자가 MCP를 끄면 기존 경로로 돌아간다');
});

// MCP 결함 회귀 시험의 공통 준비. 독립 컷 여부와 한도를 바꿔 가며 같은 작품을 쓴다.
function mcpProject(t, { independent = true } = {}) {
  const p = project(t);
  if (independent) for (const cut of p.board.episodes[0].segments[0].cuts) cut.continuesFromPrevious = false;
  p.json('storyboard.json', p.board);
  const request = (...lines) => p.write('제작요청.md', ['경로: Higgsfield', ...lines].join('\n') + '\n');
  const run = promisify(execFile);
  const claim = (step, cut, ...rest) => run(process.execPath, [join(root, 'scripts/higgsfield-generation.mjs'), p.folder, 'claim',
    String(cut), step.receiptExpected.version, step.historyCheck?.projectUrl ?? step.generation.projectUrl, ...rest], { encoding: 'utf8' });
  const record = (step, cuts) => p.json(step.job, { ...step.receiptExpected, projectUrl: 'https://higgsfield.ai/ai/video', lastStage: 'planned', historyChecked: true, cuts });
  return { p, request, claim, record };
}

test('수업 재견적은 기존 한도를 잠그고 회차 폴더를 조회하며 수신 뒤 합본을 기다린다', async t => {
  const { p, request, claim, record } = mcpProject(t);
  request('영상 모델: Kling 4.0 Flash', '생성 한도: 85.5');
  p.write('수업메모.md', '다음 수업 단계: 4');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.match(first.student.next, /list_project_assets.*get_project_asset_prompt/);
  const rows = [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted', provider: 'mcp' }));
  record(first, rows);
  const quote = p.withoutBrowser();
  assert.equal(quote.generation.mode, 'budget');
  assert.match(quote.student.approvalTool, /student-lesson\.mjs$/);
  assert.match(quote.generation.next, /params.folder_id.*kling_4_0_flash/);
  await assert.rejects(claim(first, 1, '8', '--mcp'), /한도를 먼저/);
  p.write('수업메모.md', '다음 수업 단계: 5');
  for (const row of rows) {
    row.status = 'ready';
    row.requestId = 'higgsfield-job-' + row.cut;
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x32:d=1',
      '-f', 'lavfi', '-i', 'sine=d=1', '-threads', '1', p.path(inbox + String(row.cut).padStart(2, '0') + '.mp4')]);
  }
  record(first, rows);
  const received = p.withoutBrowser();
  assert.equal(received.stage, '클립 대조');
  assert.equal(received.speechAudit.complete, false);
  assert.equal(received.student.lessonCommand, undefined);
  const cuts = received.speechAudit.cuts.map(({ cut, file, expected }) =>
    ({ cut, file, method: '자동 전사', status: '발화 확인', text: expected }));
  p.json(speechEvidenceFile, { id: received.speechAudit.id, cuts });
  const stop = p.withoutBrowser();
  assert.equal(stop.student.lessonCommand, lessonCommand(5));
  assert.ok(!existsSync(p.path('final.mp4')));
});

test('H2 · 제작요청.md의 Higgsfield MCP 줄과 MCP 접수 기록이 플래그 없이도 MCP 경로와 한도를 유지한다', async t => {
  const { p, request, claim, record } = mcpProject(t);
  request('생성 한도: 20');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.match(p.text('제작요청.md'), /^Higgsfield MCP: 연결됨$/m, '--higgsfield-mcp가 오면 연결됨을 기록한다');
  assert.equal(first.mcp, true);
  record(first, [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted', provider: 'mcp' })));
  for (const flags of [[], ['--browser-input']]) {
    const resumed = p.withoutBrowser(0, ...flags);
    assert.equal(resumed.skill, 'higgsfield-mcp', '플래그를 빠뜨려도 브라우저 경로로 바뀌지 않는다 ' + flags);
    assert.deepEqual(resumed.generation.budget, { limit: 20, reserved: 0, remaining: 20 });
  }
  await assert.rejects(claim(first, 1), /크레딧을 숫자로/);
  await assert.rejects(claim(first, 1, '30'), /남은 한도 20크레딧을 넘습니다.*한도를 늘릴지/);
  // 줄을 지워도 MCP 접수 기록이 있으면 MCP 작품이다.
  request('생성 한도: 20');
  assert.equal(p.withoutBrowser().skill, 'higgsfield-mcp');
  const claimed = JSON.parse((await claim(first, 1, '8')).stdout);
  assert.equal(claimed.credits, 8, '--mcp 없는 선점도 같은 한도에서 비용을 예약한다');
  assert.deepEqual(p.withoutBrowser(0, '--higgsfield-mcp').generation.budget, { limit: 20, reserved: 8, remaining: 12 });
  // 로그인 대기 상태는 MCP 도구가 보이는 실행에서 연결됨으로 바뀐다. 사용 안 함은 그대로 둔다.
  request('생성 한도: 20', 'Higgsfield MCP: 연결 안 됨');
  assert.equal(p.withoutBrowser().stage, 'MCP 로그인');
  p.withoutBrowser(0, '--higgsfield-mcp');
  assert.match(p.text('제작요청.md'), /^Higgsfield MCP: 연결됨$/m);
  request('생성 한도: 20', 'Higgsfield MCP: 사용 안 함');
  const browser = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.match(p.text('제작요청.md'), /^Higgsfield MCP: 사용 안 함$/m);
  assert.notEqual(browser.skill, 'higgsfield-mcp');
  assert.equal(browser.mcp, undefined);
});

test('H2 · MCP 줄이 없는 브라우저 작품은 기존 경로와 한도 규칙이 그대로다', async t => {
  const { p, request, claim, record } = mcpProject(t);
  request();
  const first = p.advance();
  assert.equal(first.skill, 'drama-browser-input');
  assert.equal(first.mcp, undefined);
  assert.doesNotMatch(p.text('제작요청.md'), /Higgsfield MCP/);
  record(first, [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted' })));
  const step = p.withoutBrowser();
  assert.equal(step.generation.budget, undefined);
  assert.match(step.student.next, /제출 전 화면을 보내/);
  await assert.rejects(claim(first, 1, '8'), /제작 모드를 자동으로/);
});

test('H1·M5·L6 · MCP 이력 조회와 로그인 안내는 전체 이력과 재개 문장을 쓰고 안내를 한 번만 만든다', t => {
  const { p, request } = mcpProject(t);
  request();
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  for (const word of ['only_completed false', 'next_cursor', 'type "video"', 'params.prompt', 'failed·nsfw·ip_detected', '미접수로 적지 마세요'])
    assert.ok(first.student.next.includes(word), word);
  assert.equal(first.announcement.split(' / 다음 작업 · ')[1], first.next, '안내 문구는 최종 next로 한 번만 만든다');
  request('Higgsfield MCP: 로그인 필요');
  const login = p.withoutBrowser();
  assert.equal(login.stage, 'MCP 로그인');
  assert.match(login.student.next, /“이어서 만들어줘”/);
  assert.equal(login.student.announcement, 'Higgsfield MCP 로그인이 필요합니다.');
  const doc = readFileSync(join(root, 'skills/make-drama/references/higgsfield-mcp.md'), 'utf8');
  for (const word of ['only_completed', 'next_cursor', 'quote_ref', 'media_confirm', 'unlim_choice', 'kling_4_0_flash', 'reference-to-video', 'timeout_seconds', 'previousCut', '이어서 만들어줘'])
    assert.ok(doc.includes(word), 'higgsfield-mcp.md · ' + word);
  assert.doesNotMatch(doc, /continuesFromPrevious|미접수로 기록할 수 있습니다|\.\.\/\.\.\/docs\//);
});

test('H3 · 실패한 MCP 작업은 접수 증거가 아니고 같은 컷을 새 견적과 한도 안에서 다시 선점한다', async t => {
  const { p, request, claim, record } = mcpProject(t);
  request('생성 한도: 20', 'Higgsfield MCP: 연결됨');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  const cuts = [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted', provider: 'mcp' }));
  record(first, cuts);
  JSON.parse((await claim(first, 1, '8', '--mcp')).stdout);
  cuts[0] = { cut: 1, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-01' };
  record(first, cuts);
  assert.deepEqual(p.withoutBrowser(0, '--higgsfield-mcp').generation.eligibleCuts, [2, 3, 4]);
  cuts[0] = { cut: 1, status: 'nsfw', provider: 'mcp', requestId: 'mcp-job-01' };
  record(first, cuts);
  const retry = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.deepEqual(retry.generation.eligibleCuts, [1, 2, 3, 4]);
  assert.deepEqual(retry.generation.failedCuts, [1]);
  assert.deepEqual(retry.generation.budget, { limit: 20, reserved: 8, remaining: 12 }, '실패한 시도의 예약은 남겨 과금 확인 전 중복 차감을 막는다');
  assert.match(retry.student.next, /1, 2, 3, 4번 컷을 한 번에.*1번 컷은 이전 작업이 실패해 새 견적으로 다시 제출/);
  assert.ok(retry.generation.batch.find(item => item.cut === 1).retry);
  await assert.rejects(claim(retry, 1, '13', '--mcp'), /남은 한도 12크레딧/);
  JSON.parse((await claim(retry, 1, '8', '--mcp')).stdout);
  const pending = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.ok(!pending.generation.eligibleCuts.includes(1), '새로 선점한 뒤에는 같은 실패 기록으로 다시 선점하지 않는다');
  assert.ok(pending.generation.unknownCuts.includes(1));
  cuts[0] = { cut: 1, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-01b' };
  record(first, cuts);
  const resubmitted = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.ok(resubmitted.generation.submittedCuts.includes(1));
  assert.deepEqual(resubmitted.generation.eligibleCuts, [2, 3, 4]);
});

test('M1 · 종속 컷의 MCP 안내는 앞 컷 결과를 먼저 받고 --previous와 컷 길이를 붙여 선점한다', async t => {
  const { p, request, claim, record } = mcpProject(t, { independent: false });
  request('생성 한도: 40', 'Higgsfield MCP: 연결됨');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  const cuts = [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted', provider: 'mcp' }));
  cuts[0] = { cut: 1, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-01' };
  record(first, cuts);
  const waiting = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.equal(waiting.generation.eligibleCuts[0], 2);
  assert.match(waiting.student.next, /2번 컷은 1번 컷의 실제 마지막 화면에서 이어집니다.*clips\/higgsfield\/01\.mp4/);
  assert.doesNotMatch(waiting.student.next, /claim 2/);
  video(p.path(inbox + '01.mp4'), 'blue', 1);
  const ready = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.equal(ready.stage, '회차 준비');
  const seconds = p.board.episodes[0].segments[0].cuts[1].seconds;
  assert.ok(ready.student.next.includes(`claim 2 `) && ready.student.next.includes(`--previous "${join(p.folder, inbox + '01.mp4')}"`), ready.student.next);
  assert.ok(ready.student.next.includes(`duration ${Math.ceil(seconds)}`));
  const claimed = JSON.parse((await claim(first, 2, '8', '--mcp', '--previous', p.path(inbox + '01.mp4'), '0.5')).stdout);
  assert.equal(claimed.input.previousCut, 1);
});

test('M1b · 앞 컷에 이어지는 컷만 기다리고 나머지 미접수 컷은 한 번에 안내한 뒤 앞 컷 수신 후 풀어 준다', async t => {
  const { p, request, claim, record } = mcpProject(t);
  p.board.episodes[0].segments[0].cuts[1].continuesFromPrevious = true;
  p.json('storyboard.json', p.board);
  request('생성 한도: 40', 'Higgsfield MCP: 연결됨');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  const cuts = [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted', provider: 'mcp' }));
  record(first, cuts);
  const batch = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.deepEqual(batch.generation.batch.map(item => item.cut), [1, 3, 4]);
  assert.match(batch.student.next, /1, 3, 4번 컷을 한 번에.*2번 컷은 앞 컷 결과 MP4를 받은 뒤/);
  for (const cut of [1, 3, 4]) JSON.parse((await claim(first, cut, '8', '--mcp')).stdout);
  for (const cut of [1, 3, 4]) cuts[cut - 1] = { cut, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-0' + cut };
  record(first, cuts);
  const waiting = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.equal(waiting.generation.batch, undefined);
  assert.match(waiting.student.next, /2번 컷은 1번 컷의 실제 마지막 화면에서 이어집니다.*jobs_wait/);
  video(p.path(inbox + '01.mp4'), 'blue', 1);
  const released = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.deepEqual(released.generation.batch.map(item => item.cut), [2]);
  assert.equal(released.generation.batch[0].previousCut, 1);
  assert.ok(released.student.next.includes(`claim 2 `) && released.student.next.includes('--previous'), released.student.next);
  assert.deepEqual(released.generation.budget, { limit: 40, reserved: 24, remaining: 16 });
});

test('M2 · MCP 작품은 클립 대조·편집·준비 확인에서 브라우저 입력 skill과 화면 요청을 쓰지 않는다', t => {
  const { p, request, record } = mcpProject(t);
  request('생성 한도: 40', 'Higgsfield MCP: 연결됨');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  const cuts = [1, 2, 3, 4].map(cut => ({ cut, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-0' + cut }));
  record(first, cuts);
  for (const [i, seconds] of [5, 3, 4, 5].entries()) video(p.path(inbox + '0' + (i + 1) + '.mp4'), 'red', seconds);
  const screen = /화면을 보내|화면을 채팅|스크린샷|My projects|Assets/;
  const compare = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.equal(compare.stage, '클립 대조');
  assert.equal(compare.skill, 'make-drama');
  assert.doesNotMatch(compare.student.next, screen);
  p.json(compare.file, compare.confirmation);
  const check = p.withoutBrowser();
  assert.equal(check.stage, '준비 상태 확인');
  assert.equal(check.skill, 'higgsfield-mcp');
  assert.equal(check.student.actor, 'agent');
  assert.match(check.student.next, /jobs_wait/);
  assert.doesNotMatch(check.student.next + check.destination, screen);
  record(first, cuts.map(row => ({ ...row, status: 'ready' })));
  const edit = p.withoutBrowser();
  assert.equal(edit.stage, '클립 편집');
  assert.equal(edit.skill, 'make-drama', '클립 편집은 작품 폴더에서 처리한다');
  assert.doesNotMatch(edit.student.next, screen);
  p.json(inbox + '편집구간.json', { '01': { sourceIn: 0, sourceOut: 3 } });
  const after = p.withoutBrowser();
  assert.notEqual(after.skill, 'drama-browser-input');
  assert.equal(after.stage, '검수 대기', after.stage + ' ' + after.next);
  // 합본 뒤 접수 기록을 잃으면 화면 대신 MCP 이력 조회로 접수를 복구한다.
  rmSync(p.path(job));
  const lost = p.withoutBrowser();
  assert.equal(lost.stage, '접수 확인');
  assert.equal(lost.skill, 'higgsfield-mcp');
  assert.equal(lost.student.actor, 'agent');
  assert.match(lost.student.next, /show_generations/);
  assert.doesNotMatch(lost.student.next + lost.destination, /화면을 보내|My projects|higgsfield\.ai\/short-drama/);
});

test('M2 · MCP 작품의 회차 기록이 사라지면 화면 대신 MCP 이력 조회부터 다시 한다', t => {
  const { p, request, record } = mcpProject(t);
  request('생성 한도: 40', 'Higgsfield MCP: 연결됨');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  record(first, [1, 2, 3, 4].map(cut => ({ cut, status: 'submitted', provider: 'mcp', requestId: 'mcp-job-0' + cut })));
  video(p.path(inbox + '01.mp4'), 'red', 3);
  p.withoutBrowser(0, '--higgsfield-mcp');
  rmSync(p.path(job));
  const lost = p.withoutBrowser();
  assert.equal(lost.skill, 'higgsfield-mcp', '접수 기록이 없어도 제작요청.md의 줄로 MCP 경로를 유지한다');
  assert.equal(lost.student.actor, 'agent');
  assert.match(lost.student.next, /show_generations/);
  assert.doesNotMatch(lost.student.next + lost.destination, /화면을 보내|My projects|Assets|higgsfield\.ai\/short-drama/);
});

test('M2 · MCP 작품이 Short Drama 화면 단계에 있으면 브라우저로 넘기지 않고 이어갈 경로를 묻는다', t => {
  const p = project(t);
  p.request('Higgsfield MCP: 연결됨');
  const step = p.withoutBrowser();
  assert.equal(step.stage, 'MCP 경로 확인', step.stage);
  assert.equal(step.skill, 'higgsfield-mcp');
  assert.equal(step.student.actor, 'user');
  assert.match(step.student.next, /브라우저로 이어갈지.*Higgsfield MCP로/);
  assert.doesNotMatch(step.student.next, /화면을 보내|스크린샷/);
  p.request('Higgsfield MCP: 사용 안 함');
  assert.equal(p.advance().skill, 'drama-browser-input', '사용자가 MCP를 끄면 기존 브라우저 경로를 쓴다');
});

test('M4 · 단위가 붙은 한도를 숫자로 읽고 한도를 다 쓰면 사용자에게 증액을 묻는다', async t => {
  const { p, request, claim, record } = mcpProject(t);
  request('생성 한도: 1,000크레딧', 'Higgsfield MCP: 연결됨');
  const first = p.withoutBrowser(0, '--higgsfield-mcp');
  record(first, [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted', provider: 'mcp' })));
  const parsed = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.equal(parsed.generation.mode, 'remaining');
  assert.equal(parsed.generation.budget.limit, 1000);
  request('생성 한도: 8 크레딧', 'Higgsfield MCP: 연결됨');
  JSON.parse((await claim(first, 1, '8크레딧', '--mcp')).stdout);
  const spent = p.withoutBrowser(0, '--higgsfield-mcp');
  assert.equal(spent.generation.budget.remaining, 0);
  assert.equal(spent.student.actor, 'user');
  assert.match(spent.student.next, /생성 한도 8크레딧을 모두 썼습니다.*늘릴 한도를 채팅에/);
  assert.match(spent.generation.next, /estimate_video_cost/);
});

test('Higgsfield는 지정한 화질로 이력을 대조하고 미접수 컷만 생성 대상으로 돌려준다', t => {
  const pending = [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted' }));
  const accepted = [
    { cut: 1, status: 'submitted', provider: 'kling', requestId: 'offline-gate-01' },
    { cut: 2, status: 'ready', provider: 'cli', requestId: 'offline-gate-02' },
  ];
  const checkManualHandoff = (step, cuts, quality) => {
    assert.equal(step.actor, 'user');
    const next = step.student.next;
    assert.match(step.student.file, /checklist.*\.md$/);
    for (const expected of [cuts[0] + '번 컷', quality, '크레딧', '화면']) assert.ok(next.includes(expected), next);
    assert.match(next, /보내|첨부/);
    assert.doesNotMatch(next, /누르|클릭|실행하세요/i);
  };

  for (const quality of ['720p', '1080p', '480p']) {
    const p = project(t);
    const qualityField = quality === '1080p' ? '1080p (미접수인 남은 컷에만 적용)' : quality;
    p.request(...(quality === '720p' ? [] : ['해상도: ' + qualityField]));
    const step = p.advance();
    receipt(p, step, { lastStage: 'planned' });
    const unverified = p.advance().generation;
    assert.equal(unverified.mode, 'verify', '구판 회차 접수만으로 새 컷을 제출하면 안 된다');
    assert.deepEqual(unverified.eligibleCuts, []);

    receipt(p, step, { lastStage: 'planned', cuts: pending });
    const fresh = p.advance();
    assert.equal(fresh.generation.mode, 'remaining');
    assert.equal(fresh.generation.resolution, quality);
    assert.deepEqual(fresh.generation.eligibleCuts, [1, 2, 3, 4]);
    assert.match(fresh.next, /한 컷씩/);
    assert.ok(fresh.next.includes(quality));
    checkManualHandoff(p.withoutBrowser(), [1, 2, 3, 4], quality);

    if (quality !== '720p') continue;
    receipt(p, step, { lastStage: 'planned', cuts: [accepted[0], pending[2]] });
    const incomplete = p.advance().generation;
    assert.equal(incomplete.mode, 'remaining');
    assert.deepEqual(incomplete.unknownCuts, [2, 4]);
    assert.ok(incomplete.eligibleCuts.every(c => c === 3));
    receipt(p, step, { lastStage: 'planned', cuts: [...accepted, ...pending.slice(2)] });
    const resume = p.advance().generation;
    assert.equal(resume.mode, 'remaining');
    assert.deepEqual(resume.eligibleCuts, [3, 4]);
    assert.deepEqual(resume.submittedCuts, [1, 2]);
    assert.equal(resume.resolution, quality);
    checkManualHandoff(p.withoutBrowser(), [3, 4], quality);
    for (const suffix of ['#episodes', '?view=episodes']) {
      receipt(p, step, { projectUrl: projectUrl + suffix, lastStage: 'planned', cuts: pending });
      const sameProject = p.advance().generation;
      assert.deepEqual(sameProject.eligibleCuts, [3, 4], suffix);
      assert.deepEqual(sameProject.submittedCuts, [1, 2], suffix);
    }

    p.request('해상도: 1080p');
    const requestedQuality = p.advance();
    assert.deepEqual(requestedQuality.generation?.eligibleCuts ?? [], [], '새 화질의 판본은 이력을 다시 대조한다');
    receipt(p, requestedQuality, { lastStage: 'planned', cuts: pending });
    const remembered = p.advance().generation;
    assert.ok(remembered.eligibleCuts.every(c => c === 3 || c === 4), '해상도가 바뀌어도 이미 접수한 컷은 제외한다');
    p.request();

    for (const lastStage of ['submitted', 'ready']) {
      receipt(p, step, { lastStage, cuts: pending });
      const received = p.advance();
      assert.deepEqual(received.generation?.eligibleCuts ?? [], [], lastStage);
    }
    receipt(p, step, { lastStage: 'planned', cuts: pending, version: 'old-version' });
    const stale = p.advance();
    assert.equal(stale.receiptStatus, 'stale');
    assert.deepEqual(stale.generation?.eligibleCuts ?? [], []);
    p.request('프로젝트 주소: ' + projectUrl + '-other');
    receipt(p, step, { lastStage: 'planned', cuts: pending });
    const other = p.advance();
    assert.equal(other.receiptStatus, 'stale');
    assert.deepEqual(other.generation?.eligibleCuts ?? [], []);
  }
});

test('Higgsfield는 한 컷만 선점하고 중단 후 미접수를 확인해 재개한다', async t => {
  const p = project(t);
  // 이 사례는 비용·중복 선점을 시험하므로 독립적으로 제출할 수 있는 컷으로 구성한다.
  for (const cut of p.board.episodes[0].segments[0].cuts) cut.continuesFromPrevious = false;
  p.json('storyboard.json', p.board);
  const step = p.advance();
  const rows = [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted' }));
  receipt(p, step, { lastStage: 'planned', cuts: rows });
  assert.equal(p.advance().generation.mode, 'remaining');
  const run = promisify(execFile);
  const claim = (target, version = step.receiptExpected.version, url = projectUrl) => run(process.execPath,
    [join(root, 'scripts/higgsfield-generation.mjs'), p.folder, 'claim', target, version, url], { encoding: 'utf8' });

  await assert.rejects(claim('all'), /컷 번호 하나/);
  await assert.rejects(claim('3', 'old-version'));
  await assert.rejects(claim('3', step.receiptExpected.version, projectUrl + '-other'));
  const simultaneous = await Promise.allSettled([claim('3'), claim('3')]);
  const successful = simultaneous.filter(result => result.status === 'fulfilled');
  assert.equal(successful.length, 1);
  assert.deepEqual(JSON.parse(successful[0].value.stdout).cuts, [3]);
  assert.deepEqual(p.advance().generation.eligibleCuts, [1, 2, 4]);
  await assert.rejects(claim('3'));
  await claim('4');
  const interrupted = p.advance().generation;
  assert.deepEqual(interrupted.eligibleCuts, [1, 2]);
  const attempt = interrupted.claims.find(row => row.cut === 3);
  assert.ok(attempt?.id);
  const checkAfterCrash = (clearedClaim) => receipt(p, step, { lastStage: 'planned', cuts: [
    { cut: 1, status: 'submitted', provider: 'kling', requestId: 'recovered-id-1' },
    { cut: 2, status: 'ready', provider: 'cli', requestId: 'recovered-id-2' },
    { ...rows[2], clearedClaim },
    rows[3],
  ] });
  checkAfterCrash('wrong-attempt-id');
  assert.deepEqual(p.advance().generation.eligibleCuts, []);
  await assert.rejects(claim('3'));
  checkAfterCrash(attempt.id);
  const resumed = p.advance().generation;
  assert.deepEqual(resumed.eligibleCuts, [3]);
  assert.deepEqual(resumed.submittedCuts, [1, 2]);
  const individual = await Promise.allSettled([claim('3'), claim('3')]);
  assert.equal(individual.filter(result => result.status === 'fulfilled').length, 1);
  await assert.rejects(claim('3'));
  await assert.rejects(claim('1'));
  assert.deepEqual(p.advance().generation.eligibleCuts, []);
});

function video(file, color, seconds, audio = 'sine=frequency=440', ...filters) {
  execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', '-f', 'lavfi', '-i', `color=${color}:s=32x32:r=24:d=${seconds}`,
    '-f', 'lavfi', '-i', audio, ...filters, '-t', String(seconds), '-c:v', 'libx264', '-c:a', 'aac', file]);
}

function zip(folder, out, names) {
  if (process.platform === 'win32' || process.platform === 'darwin') execFileSync('tar', ['-acf', out, ...names], { cwd: folder });
  else execFileSync('zip', ['-qr', out, ...names], { cwd: folder });
}

test('Kling과 Studio에서 받은 네 컷을 개별 Ready와 대조해 같은 회차로 합본한다', t => {
  const p = project(t);
  const initial = p.advance();
  const files = [1, 2, 3, 4].map(n => inbox + String(n).padStart(2, '0') + '.mp4');
  const colors = ['black', 'red', 'blue', 'white'];
  const seconds = [3, 3, 4, 5];
  const jobs = files.map((_, i) => ({
    cut: i + 1, provider: i < 2 ? 'kling' : 'studio', requestId: 'external-id-' + (i + 1), status: 'ready',
  }));

  const pending = jobs.map(({ cut }) => ({ cut, status: 'unsubmitted' }));
  const unnamed = p.path(inbox + '공항에서 받은 영상.mp4');
  video(unnamed, colors[0], seconds[0]);
  receipt(p, initial, { lastStage: 'planned', cuts: pending });
  const unidentified = p.advance();
  assert.ok(unidentified.media.some(file => file.kind === 'unknown'));
  assert.deepEqual(unidentified.generation?.eligibleCuts ?? [], []);
  renameSync(unnamed, p.path(files[0]));
  const partial = p.advance();
  assert.deepEqual(partial.generation.eligibleCuts, [2, 3, 4]);
  assert.deepEqual(partial.generation.localCuts, [1]);
  assert.deepEqual(partial.generation.submittedCuts, []);
  for (let i = 1; i < files.length; i++) video(p.path(files[i]), colors[i], seconds[i]);
  const confirm = p.advance();
  assert.equal(confirm.stage, '클립 대조');
  assert.deepEqual(confirm.confirmation.files, files);
  p.json(confirm.file, confirm.confirmation);
  assert.equal(p.advance().stage, '준비 상태 확인');
  const moved = p.path('옮긴 4번.mp4');
  renameSync(p.path(files[3]), moved);
  assert.deepEqual(p.advance().generation.eligibleCuts, [], '수신을 확인한 네 컷 가운데 한 파일을 옮겨도 다시 생성하지 않는다');
  renameSync(moved, p.path(files[3]));
  receipt(p, initial, { lastStage: 'planned', cuts: [...jobs.slice(0, 3), { ...jobs[3], status: 'submitted' }] });
  assert.equal(p.advance().stage, '준비 상태 확인');
  assert.equal(existsSync(p.path('final.mp4')), false);
  receipt(p, initial, { lastStage: 'planned', cuts: [...jobs.slice(0, 3), { ...jobs[3], requestId: 'pending' }] });
  assert.equal(p.advance().stage, '준비 상태 확인');

  receipt(p, initial, { lastStage: 'planned', cuts: jobs });
  const review = p.advance();
  assert.equal(review.stage, '검수 대기');
  assert.ok(Math.abs(review.duration - 15) < 0.05, review.duration);
  assert.ok(existsSync(p.path('final.mp4')));
  assert.equal(JSON.parse(p.text(job)).lastStage, 'planned');
});

test('합치기 전에 빈 파일과 손상 파일을 보류하고 정상 수신한 묶음의 작업 ID를 대조한다', t => {
  const p = project(t);
  const initial = p.advance();
  const cuts = [1, 2, 3, 4];
  const first = inbox + '01.mp4';
  const second = inbox + '02.mp4';
  receipt(p, initial, { lastStage: 'planned', cuts: cuts.map(cut => ({ cut, status: 'unsubmitted' })) });
  for (const invalid of [Buffer.alloc(0), Buffer.from('not an MP4')]) {
    p.write(first, invalid);
    const hold = p.advance();
    assert.ok(!hold.generation?.eligibleCuts.includes(1), '파일을 대조하는 동안 1번을 제출하면 안 된다');
    assert.deepEqual(readFileSync(p.path(first)), invalid);
    rmSync(p.path(first));
    assert.deepEqual(p.advance().generation.eligibleCuts, cuts, '손상 파일을 접수 증빙으로 보존하면 안 된다');
  }

  video(p.path(first), 'blue', 6);
  video(p.path(second), 'red', 9);
  const groups = [[1, 2], [3, 4]];
  const jobs = cuts.map(cut => ({
    cut, status: 'ready', provider: cut <= 2 ? 'studio' : 'kling', requestId: cut <= 2 ? 'studio-A' : 'kling-B',
  }));
  receipt(p, initial, { lastStage: 'planned', cuts: jobs });
  const receive = p.withoutBrowser();
  assert.equal(existsSync(p.path('final.mp4')), false);
  assert.match(receive.student.next, /묶|구간/);
  assert.match(receive.student.next, /콘티/);
  for (const name of ['01.mp4', '02.mp4']) assert.ok(
    JSON.stringify(receive.student).includes(name), '학생이 어떤 파일을 열어야 하는지 확인한다: ' + name);
  p.json(receive.file, { ...receive.confirmation, kind: 'clips', files: [first, second], cutGroups: groups });
  receipt(p, initial, { lastStage: 'planned', cuts: [jobs[0], { ...jobs[1], requestId: 'other-job' }, ...jobs.slice(2)] });
  assert.equal(p.advance().stage, '준비 상태 확인', '한 묶음의 파일에 서로 다른 두 작업 ID가 섞이면 다시 대조한다');
  assert.equal(existsSync(p.path('final.mp4')), false);
  receipt(p, initial, { lastStage: 'planned', cuts: [jobs[0], { ...jobs[2], cut: 2 }, ...jobs.slice(2)] });
  assert.equal(p.advance().stage, '준비 상태 확인', '서로 다른 클립 파일에 동일한 작업 ID가 걸쳐 있으면 다시 대조한다');
  assert.equal(existsSync(p.path('final.mp4')), false);
  receipt(p, initial, { lastStage: 'planned', cuts: jobs });
  const review = p.advance();
  assert.equal(review.stage, '검수 대기');
  assert.ok(Math.abs(review.duration - 15) < 0.05, review.duration);
});

test('H06·E08 · ZIP·폴더·개별 클립에서 회차와 컷을 식별하고 순서 확인·편집 후 실제 합본 검수에 들어간다', t => {
  const p = project(t);
  const initial = p.advance();
  receipt(p, initial);
  const src = p.path('서비스 자료');
  for (const group of ['Episodes', 'Episode clips', 'Cast & World']) mkdirSync(join(src, group), { recursive: true });
  const numbers = [3, 3, 4, 5];
  const clips = numbers.map((n, i) => {
    const file = join(src, 'Episode clips', '컷 0' + (i + 1) + '.mp4');
    video(file, ['black', 'white', 'red', 'blue'][i], n);
    return file;
  });
  video(join(src, 'Episodes/01.mp4'), 'green', 15);
  copyFileSync(clips[0], join(src, 'Cast & World/01.mp4'));
  copyFileSync(clips[0], join(src, 'Episodes/02.mp4'));
  const archive = p.path('download.zip');
  zip(src, archive, ['Episodes', 'Episode clips', 'Cast & World']);
  const original = fileHash(archive);
  receipt(p, initial, { lastStage: 'submitted' });
  const mixed = p.advance();
  assert.equal(mixed.stage, '클립 대조');
  assert.equal(mixed.media.length, 5);
  assert.equal(mixed.confirmation.kind, 'clips');
  assert.deepEqual(mixed.confirmation.files.map(f => fileHash(p.path(f))), clips.map(fileHash));
  p.json(mixed.file, mixed.confirmation);
  assert.equal(p.advance().stage, '준비 상태 확인');
  receipt(p, initial);
  const review = p.advance();
  assert.equal(review.stage, '검수 대기');
  assert.notEqual(fileHash(p.path('final.mp4')), fileHash(join(src, 'Episodes/01.mp4')));
  assert.ok(Math.abs(review.duration - 15) < 0.05);
  assert.equal(fileHash(archive), original);
  assert.equal(p.advance().id, review.id);
  assert.ok(higgsfieldReviewFiles(p.folder, p.text('제작요청.md')).includes('download.zip'));
  p.json(inbox + '편집구간.json', { '99': { sourceIn: 2, sourceOut: 3 } });
  assert.equal(p.advance().id, review.id, '미사용 컷의 편집 구간은 검수 대상을 바꾸지 않는다');
  rmSync(p.path('final.mp4'));
  p.request('받은 영상: 서비스 자료/Episodes/01.mp4');
  const legacy = p.advance();
  assert.equal(legacy.stage, '회차 대조');
  p.json(legacy.file, legacy.confirmation);
  const legacyReview = p.advance();
  assert.equal(legacyReview.stage, '검수 대기');
  assert.equal(fileHash(p.path('final.mp4')), fileHash(join(src, 'Episodes/01.mp4')));
  copyFileSync(p.path('final.mp4'), p.path('final (1).mp4'));
  rmSync(p.path('final.mp4'));
  const duplicate = p.advance();
  assert.equal(duplicate.stage, '검수 대상 확인', '같은 회차 MP4를 다시 복사하면 새 합본으로 승인하지 않는다');
  assert.deepEqual(duplicate.candidates, ['final.mp4', 'final (1).mp4']);
  rmSync(p.path('final (1).mp4'));
  assert.equal(p.advance().id, legacyReview.id);
  rmSync(p.path('final.mp4'));
  p.request('받은 영상: 서비스 자료');
  const expanded = p.advance();
  assert.equal(expanded.stage, '클립 대조');
  assert.deepEqual(expanded.confirmation.files.map(f => fileHash(p.path(f))), clips.map(fileHash));
  p.request('받은 영상: 클립.zip');
  zip(src, p.path('클립.zip'), ['Episodes/01.mp4', 'Episode clips/컷 04.mp4', 'Episode clips/컷 01.mp4', 'Episode clips/컷 03.mp4']);
  const incomplete = p.advance();
  assert.deepEqual(incomplete.missingCuts, [2]);
  assert.deepEqual(incomplete.generation?.eligibleCuts ?? [], [], '다운로드하지 않은 2번을 새 유료 생성 대상으로 잡지 않는다');
  copyFileSync(clips[1], p.path(incomplete.supplementDir + '/02.mp4'));
  const ordered = p.advance();
  assert.equal(ordered.stage, '클립 대조');
  const expected = ordered.confirmation.files;
  assert.deepEqual(expected.map(f => fileHash(p.path(f))), clips.map(fileHash));
  p.json(ordered.file, { ...ordered.confirmation, files: [...expected].reverse() });
  assert.equal(p.advance().stage, '클립 대조');
  p.json(ordered.file, ordered.confirmation);
  assert.equal(p.advance().stage, '검수 대기');
  assert.ok(Math.abs(p.advance().duration - 15) < 0.05);
  rmSync(p.path('final.mp4'));
  p.request('받은 영상: clips/higgsfield');
  for (const [i, file] of clips.entries()) copyFileSync(file, p.path(inbox + '0' + (i + 1) + '.mp4'));
  rmSync(p.path(inbox + '01.mp4'));
  video(p.path(inbox + '01.mp4'), 'black', 4);
  const edit = p.advance();
  p.json(edit.file, edit.confirmation);
  const range = p.advance();
  assert.equal(range.stage, '클립 편집');
  assert.equal(range.edits[0].card, '01');
  p.json(range.file, { '01': { sourceIn: 1, sourceOut: 4 } });
  const done = p.advance();
  assert.equal(done.stage, '검수 대기');
  assert.ok(Math.abs(done.duration - 15) < 0.05);
  // 같은 콘티를 서비스가 두 클립으로 돌려준 경우도 순서와 구간을 실제 재생해 대응시킬 수 있다.
  const grouped = '두 클립';
  mkdirSync(p.path(grouped));
  for (const [i, pair] of [clips.slice(0, 2), clips.slice(2)].entries()) {
    execFileSync(process.execPath, [join(root, 'scripts/join-clips.mjs'), p.path(grouped + '/0' + (i + 1) + '.mp4'), ...pair]);
  }
  p.request('받은 영상: ' + grouped);
  const nextSource = p.advance();
  assert.ok(nextSource.stage !== '검수 대기', '새로 지정한 수신 폴더를 이전 합본보다 먼저 대조한다');
  const sourceFiles = [grouped + '/01.mp4', grouped + '/02.mp4'];
  p.json(nextSource.file, { ...nextSource.confirmation, kind: 'clips', files: sourceFiles, cutGroups: [[1, 2], [3, 4]] });
  assert.equal(p.advance().stage, '기존 합본 보관');
  rmSync(p.path('final.mp4'));
  rmSync(p.path(range.file));
  const regrouped = p.advance();
  assert.equal(regrouped.stage, '검수 대기');
  assert.ok(Math.abs(regrouped.duration - 15) < 0.05);
  const finalHash = fileHash(p.path('final.mp4'));
  p.request('받은 영상: ' + grouped, '업로드 대본: script.txt');
  p.write(initial.upload, p.text(initial.upload) + '\n푸른 배경으로 변경');
  assert.equal(p.advance().stage, '제출 판본 대조');
  assert.equal(fileHash(p.path('final.mp4')), finalHash);
});

test('E02·E08 · 묶인 클립에서 대사 컷만 무음이면 합본 전 해당 컷을 지목한다', t => {
  const p = project(t);
  receipt(p, p.advance());
  const folder = '받은 클립';
  mkdirSync(p.path(folder));
  const files = ['01.mp4', '02.mp4'].map(name => folder + '/' + name);
  video(p.path(files[0]), 'blue', 6);
  video(p.path(files[1]), 'red', 9, 'sine', '-af', "volume=0:enable='lt(t,4.1)'");
  p.request('받은 영상: ' + folder);
  const confirm = step => p.json(step.file, { ...step.confirmation, kind: 'clips', files, cutGroups: [[1, 2], [3, 4]] });
  const original = fileHash(p.path(files[1]));
  confirm(p.advance());
  const silent = p.advance();
  assert.equal(silent.stage, '수정 필요');
  assert.equal(silent.file, files[1]);
  assert.match(silent.next, /1화 3번 대사 컷\(0–4초\).*무음.*다시 받/);
  assert.equal(fileHash(p.path(files[1])), original);
  assert.ok(!existsSync(p.path('final.mp4')));
  video(p.path('다시 받은.mp4'), 'red', 9);
  copyFileSync(p.path('다시 받은.mp4'), p.path(files[1]));
  confirm(p.advance());
  const fixed = p.advance();
  assert.equal(fixed.stage, '검수 대기');
  assert.equal(fixed.duration, 15);
});

test('F08·E08 · Higgsfield 선택 회차에서 짧은 클립과 무음 대사를 합본 전에 발견하고 교체본을 검수한다', t => {
  const p = project(t);
  const ep = structuredClone(p.board.episodes[0]);
  ep.ep = 2;
  ep.segments[0].id = 'E02-01';
  ep.segments[0].cuts[2].action = '표를 건넨다.';
  ep.segments[0].cuts[2].shot = '말하면서 손가락으로 출항 시간을 가리킨다.';
  p.board.episodes.push(ep);
  p.board.episodes[0].segments[0].cuts[0].beats = [900, 901];
  p.script.episodes.push({ ...structuredClone(p.script.episodes[0]), ep: 2 });
  p.json('storyboard.json', p.board);
  p.json('script.json', p.script);
  p.write('source.txt', '안개 낀 나루터에서 사람들이 배를 기다린다.');
  p.request('제작 회차: 2화', '원문 유형: 소재');
  const generation = p.advance();
  receipt(p, generation);
  const clips = ep.segments[0].cuts.map((cut, i) => ({ file: inbox + String(i + 1).padStart(2, '0') + '.mp4', seconds: cut.seconds }));
  const confirm = () => {
    const step = p.advance();
    assert.equal(step.stage, '클립 대조');
    assert.deepEqual(step.shots.map(s => [s.episode, s.cut]), [[2, 1], [2, 2], [2, 3], [2, 4]]);
    p.json(step.file, step.confirmation);
    return p.advance();
  };
  for (const clip of clips) video(p.path(clip.file), 'blue', 0.25);
  const short = confirm();
  assert.equal(short.stage, '클립 편집');
  assert.equal(short.edits.reduce((n, e) => n + e.plannedSeconds, 0), 15);
  assert.equal(short.edits.reduce((n, e) => n + e.sourceSeconds, 0), 1);
  assert.ok(!existsSync(p.path('final.mp4')));
  for (const [i, clip] of clips.entries()) video(p.path(clip.file), 'blue', clip.seconds + (i === 2 ? 1 : 0), i === 2 ? 'sine=duration=0.5,apad' : 'sine');
  const ranges = { '03': { sourceIn: 1, sourceOut: 5 } };
  p.json(inbox + '편집구간.json', ranges);
  const silent = confirm();
  assert.deepEqual([silent.stage, silent.file], ['수정 필요', clips[2].file]);
  assert.match(silent.next, /2화 3번 대사 컷\(1–5초\).*무음/);
  assert.ok(!existsSync(p.path('final.mp4')));
  video(p.path(clips[2].file), 'blue', clips[2].seconds + 1);
  const review = confirm();
  assert.deepEqual([review.stage, review.episode, review.plannedDuration, review.duration], ['검수 대기', 2, 15, 15]);
  assert.equal(review.cutPlan[2].action, '표를 건넨다. 말하면서 손가락으로 출항 시간을 가리킨다.');
  const resumed = p.advance();
  assert.equal(resumed.id, review.id, resumed.stage + ' · ' + resumed.next);
  const { inputs } = readJson(p.path('합본기록.json'));
  assert.ok([generation.upload, job, ...clips.map(c => c.file), inbox + '편집구간.json'].every(file => Object.hasOwn(inputs, file)));
  p.board.episodes[0].segments[0].cuts[0].title = '다른 회차 장면';
  p.script.episodes[0].scenes[0].flow[2].line = '다른 회차 대사';
  p.json('storyboard.json', p.board);
  p.json('script.json', p.script);
  p.json(inbox + '편집구간.json', { ...ranges, '99': { sourceIn: 1, sourceOut: 2 } });
  const otherEpisode = p.advance();
  assert.equal(otherEpisode.id, review.id, '1화와 쓰지 않은 편집 구간이 바뀐 뒤 · ' + otherEpisode.stage + ' · ' + otherEpisode.next);
  p.json(inbox + '편집구간.json', { '03': { sourceIn: 0.2, sourceOut: 3.8 } });
  assert.equal(p.advance().stage, '합본 판본 대조');
});

test('H04 · 외부 합본과 실제 선택 대본을 함께 식별하고 다른 제작 경로의 합본을 보존한다', t => {
  const p = project(t, { bare: true });
  mkdirSync(p.path(dir), { recursive: true });
  const selected = dir + 'script.generated.txt';
  p.write(selected, '흰 화면');
  p.write('source.txt', '흰 화면');
  p.json('script.json', { episodes: [{ ep: 1, scenes: [{ flow: [{ action: '흰 화면' }] }] }] });
  p.json('storyboard.json', { episodes: [{ ep: 1, segments: [{ sceneIndex: 1, cuts: [{ action: '흰 화면', beats: [1, 1], seconds: 1 }] }] }] });
  video(p.path('final.mp4'), 'white', 1);
  p.request('업로드 대본: script.generated.txt');
  const old = p.advance();
  assert.equal(old.stage, '합본 판본 대조');
  p.request('업로드 대본: script.generated.txt', '합본 출처 확인: ' + old.comparisonId);
  const review = p.advance();
  assert.equal(review.stage, '검수 대기');
  assert.equal(p.advance().id, review.id);
  assert.ok(higgsfieldReviewFiles(p.folder, p.text('제작요청.md')).includes(selected));
  const note = '0~1초의 흰 화면과 시험음을 확인했다.';
  const notes = { id: review.id, transitions: [], noTransitionReason: '1초간 같은 흰 화면이 이어진다.',
    cutReviews: [{ cut: 1, start: 0, end: 1, reviewer: '합성 영상 대조', status: '확인', note, heard: [] }],
    ...Object.fromEntries(Object.keys(review.checks).filter(key => key !== 'frames').map(key => [key, { status: '확인', note }])) };
  p.json('최종검수.json', notes);
  const frames = p.advance();
  assert.equal(frames.stage, '검수 대기');
  assert.equal(frames.frameEvidence.count, 24);
  notes.frames = inspectFrameSheets(p.folder, frames.frameEvidence, (n, pixels) => assert.ok(pixels.every(v => v > 245), `${n}번 흰 화면`));
  notes.shotReviews = recordShotPlayback(frames);
  p.json('최종검수.json', notes);
  assert.equal(p.advance().stage, '완성');
  const approved = readFileSync(p.path('final.mp4'));
  video(p.path('교체.mp4'), 'blue', 1);
  copyFileSync(p.path('교체.mp4'), p.path('final.mp4'));
  const replaced = p.advance();
  assert.equal(replaced.stage, '검수 대기');
  assert.notEqual(replaced.id, review.id);
  p.write('final.mp4', approved);
  assert.equal(p.advance().stage, '완성');
  const original = fileHash(p.path('final.mp4'));
  p.write(selected, '파랑 화면');
  assert.equal(p.advance().stage, '합본 판본 대조');
  p.request('이전 제출과 별개로 Higgsfield에서 새로 제작한다.');
  assert.equal(p.advance().stage, '자료 준비');
  assert.equal(fileHash(p.path('final.mp4')), original);
});

test('H06 · 손상 ZIP과 잘못된 ZIP 경로를 작품 밖에 풀지 않는다', t => {
  const p = project(t, { bare: true });
  mkdirSync(p.path(inbox), { recursive: true });
  const args = { source: 'download.zip', episode: 1, version: 'local', receipt: 'local', shots: [{ cut: 1 }], ready: true };
  p.write('download.zip', '중단된 다운로드');
  assert.throws(() => receiveHiggsfield(p.folder, args), /ZIP으로 열 수 없습니다/);
  mkdirSync(p.path('aa'));
  p.write('aa/01.mp4', '의미 없는 시험 데이터');
  rmSync(p.path('download.zip'));
  zip(p.folder, p.path('download.zip'), ['aa/01.mp4']);
  const bytes = readFileSync(p.path('download.zip'));
  const before = Buffer.from('aa/01.mp4');
  for (let i = bytes.indexOf(before); i >= 0; i = bytes.indexOf(before, i + before.length)) Buffer.from('../01.mp4').copy(bytes, i);
  p.write('download.zip', bytes);
  assert.throws(() => receiveHiggsfield(p.folder, args), /경로|ZIP을.*확인|다시 내려받/u);
  assert.ok(!existsSync(p.path('01.mp4')));
  rmSync(p.path('download.zip'));
  const source = inbox + '01.mp4';
  p.write(source, '손상된 영상');
  const loose = { ...args, source: 'clips/higgsfield', shots: [{ cut: 1, seconds: 1, lines: [] }] };
  assert.throws(() => receiveHiggsfield(p.folder, loose), /01\.mp4.*다시 내려받/);
  assert.equal(p.text(source), '손상된 영상');
  assert.ok(!existsSync(p.path('final.mp4')));
  rmSync(p.path(source));
  video(p.path(source), 'blue', 1);
  const ordered = receiveHiggsfield(p.folder, loose);
  p.json(ordered.file, ordered.confirmation);
  assert.ok(receiveHiggsfield(p.folder, loose).received);
});

test('같은 화자의 다음 컷을 제출하기 전에 공통 음원 또는 후시녹음 인계를 확인한다', t => {
  const p = project(t);
  const beats = p.script.episodes[0].scenes[0].flow;
  beats[4].speaker = beats[2].speaker;
  p.json('script.json', p.script);
  const step = p.advance();
  const plan = readJson(p.path(dir + 'handoff.json'));
  const speaker = plan.shots.find(row => row.cut === 3).lines[0].speaker;
  const prior = p.path('앞장면.mp4');
  video(prior, 'blue', 1);
  const previousArgs = cut => plan.shots.find(row => row.cut === cut).previousCut === null ? [] : [prior, '0.2'];
  receipt(p, step, { lastStage: 'planned', cuts: plan.shots.map(({ cut }) => ({ cut, status: 'unsubmitted' })) });
  const claim = () => JSON.parse(execFileSync(process.execPath, [join(root, 'scripts/higgsfield-generation.mjs'), p.folder,
    'claim', '3', step.receiptExpected.version, projectUrl, '--previous', ...previousArgs(3)], { encoding: 'utf8', stdio: 'pipe' }));
  assert.equal(cutInput(p.folder, 1, 1).voices, undefined);
  assert.throws(claim, /배역음성\.json/);
  const setVoice = (method, source) => p.json('배역음성.json', { [speaker]: { method, source } });
  setVoice('참조 음원', '배역.m4a');
  assert.throws(claim, /참조 음원을 준비/);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=d=0.1', p.path('배역.m4a')]);
  assert.equal(cutInput(p.folder, 1, 3, ...previousArgs(3)).voices[0].sha256, fileHash(p.path('배역.m4a')));
  setVoice('고정 보이스', 'test-model/voice-1');
  assert.deepEqual(cutInput(p.folder, 1, 3, ...previousArgs(3)).voices, cutInput(p.folder, 1, 4, ...previousArgs(4)).voices);
  setVoice('후시녹음', '배역 A 녹음 테이크');
  assert.deepEqual(claim().input.voices, [{ speaker, method: '후시녹음', source: '배역 A 녹음 테이크' }]);
});

test('감독의 연결 지시와 실제 앞 프레임이 맞아야 종속 컷을 선점한다', t => {
  const p = project(t);
  const [first, second] = p.board.episodes[0].segments[0].cuts;
  const art = readJson(p.path('art.json'));
  const view = { ...art.scenes[0], id: 'S04', name: '선실에서-갑판쪽' };
  art.scenes.push(view);
  p.json('art.json', art);
  second.locationView = view.name;
  p.write('images/선실에서-갑판쪽-sheet.png', solidPng(12, 16));
  first.editCue = '창구 오른쪽으로 향한 시선을 잇는다.';
  p.json('storyboard.json', p.board);
  const step = p.advance();
  receipt(p, step, { lastStage: 'planned', cuts: [1, 2, 3, 4].map(cut => ({ cut, status: 'unsubmitted' })) });
  const args = [join(root, 'scripts/higgsfield-generation.mjs'), p.folder, 'claim', '2', step.receiptExpected.version, projectUrl];
  const run = (...extra) => execFileSync(process.execPath, [...args, ...extra], { encoding: 'utf8', stdio: 'pipe' });
  assert.throws(() => run(), /1번 컷의 실제 영상/);
  const prior = p.path('01.mp4');
  video(prior, 'blue', 1);
  assert.throws(() => run('--previous', prior, '3'), /프레임이 없습니다/);
  copyFileSync(prior, p.path('03.mp4'));
  assert.throws(() => run('--previous', p.path('03.mp4'), '0.2'), /컷 번호가 콘티와 다릅니다/);
  const { checklist } = readJson(p.path(dir + 'handoff.json'));
  const sheet = p.text(dir + checklist.file);
  p.write(dir + checklist.file, sheet.replaceAll(first.editCue, ''));
  assert.throws(() => cutInput(p.folder, 1, 2, prior, '0.5'), /제출 본문이 다릅니다/);
  p.write(dir + checklist.file, sheet);
  const handoff = readJson(p.path(dir + 'handoff.json'));
  const old = structuredClone(handoff);
  delete old.shots[1].referenceRoles;
  p.json(dir + 'handoff.json', old);
  assert.throws(() => cutInput(p.folder, 1, 2, prior, '0.5'), /대응을 확인/);
  p.json(dir + 'handoff.json', handoff);
  const { input } = JSON.parse(run('--previous', prior, '0.5'));
  assert.ok(input.prompt.includes(first.editCue));
  assert.equal(input.previousCut, 1);
  assert.equal(input.previousFrame.use, '연결 대조 전용');
  assert.ok(input.references.includes('images/선실에서-갑판쪽-sheet.png'));
  assert.ok(input.referenceRoles.includes('장소 선실에서-갑판쪽'));
  assert.ok(readFileSync(input.previousFrame.path).subarray(1, 4).equals(Buffer.from('PNG')));
});

test('컷 입력은 여러 칸 시트의 대표 칸을 참조로 고르고 긴 프롬프트를 경고하며 외형 과장 문장을 막는다', t => {
  const p = project(t);
  p.advance();
  const plan = readJson(p.path(dir + 'handoff.json'));
  const first = plan.shots.find(row => row.cut === 1);
  const place = first.references[first.referenceRoles.findIndex(role => role.startsWith('장소 '))];
  const sheet = solidPng(120, 80, undefined, (x, y) => x === 86 || x === 87 || (y === 56 || y === 57) && x < 86
    ? [255, 255, 255] : [((x * 7 + y * 13) % 50) * 4, 40, 90]);
  p.write(place, sheet);
  const input = cutInput(p.folder, 1, 1);
  const i = first.references.indexOf(place);
  assert.match(input.references[i], /^images\/영상참조\//);
  assert.deepEqual(input.sheetPanels.map(row => row.source), [place]);
  assert.ok(readFileSync(p.path(place)).equals(sheet));
  assert.equal(input.uploads[i].file, input.references[i]);
  assert.match(input.preview, /^images\/확인용\/모음-/);
  assert.match(input.promptWarnings[0], /권장 상한 400자/);
  const cut = p.board.episodes[0].segments[0].cuts[0];
  cut.shot = `${cut.shot} 심지유의 왼쪽 볼에 있는 점이 크게 보이도록 강조한다.`;
  p.json('storyboard.json', p.board);
  p.advance();
  assert.throws(() => cutInput(p.folder, 1, 1), /기준 사진에 맡기고/);
});

test('기본 영상 모델은 Kling 4.0 Flash이고 제작요청.md의 영상 모델이 우선한다', async () => {
  const { videoModel, DEFAULT_VIDEO_MODEL } = await import('./project-files.mjs');
  assert.equal(DEFAULT_VIDEO_MODEL, 'kling_4_0_flash');
  assert.equal(videoModel('경로: Higgsfield'), 'kling_4_0_flash');
  assert.equal(videoModel('영상 모델: Kling 4.0 Flash(kling_4_0_flash)'), 'kling_4_0_flash');
  assert.equal(videoModel('- 영상 모델: seedance_2_5'), 'seedance_2_5');
});
