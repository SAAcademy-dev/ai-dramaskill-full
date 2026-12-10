import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { reviewFinal } from './final-review.mjs';
import { clipDialogueIssue, editRangeIssue, joinClips, probe } from './join-clips.mjs';
import { inspectFrameSheets, recordShotPlayback } from './test-support/inspect-frame-sheets.mjs';
import { captureFrameSheets } from './transition-frames.mjs';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

function fixture(t) {
  const project = mkdtempSync(join(tmpdir(), 'drama-review-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = f => join(project, f);
  const write = (f, value) => {
    mkdirSync(dirname(path(f)), { recursive: true });
    writeFileSync(path(f), typeof value === 'string' ? value : JSON.stringify(value));
  };
  const board = (seconds, params) => write('storyboard.json', { params, episodes: [{ ep: 1, segments: [{ sceneIndex: 1,
    cuts: seconds.map((s, i) => ({ seconds: s, action: '색면 ' + (i + 1), beats: [i + 1, i + 1] })) }] }] });
  const status = (request = '', options = {}) => reviewFinal(project, request, 'higgsfield', options);
  return { project, path, write, board, status };
}
const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-y', ...args]);
const sample = (file, seconds, rate = '24', ...args) => ff('-f', 'lavfi', '-i', `color=black:s=32x32:r=${rate}:d=${seconds}`, ...args, file);
const mark = at => ({ label: '검은 화면에서 흰 화면', at });
const whiteAt = at => ['-vf', `drawbox=c=white:t=fill:enable='gte(t,${at})'`];
const notes = status => Object.fromEntries(Object.keys(status.checks).filter(key => key !== 'frames')
  .map(key => [key, { status: '확인', note: '합성 영상의 색과 경계를 입력과 대조함' }]));
const row = (cut, start, end) => ({ cut, start, end, reviewer: '합성 입력 검증 테스트', status: '확인', note: `${start}–${end}초의 색면을 대조함`, heard: [] });
const approved = { approvedBy: '편집 승인 테스트', reason: '두 색면에 남기기로 한 실제 구간' };
const produce = fileURLToPath(new URL('./produce.mjs', import.meta.url));
function advance(project, env) {
  const run = spawnSync(process.execPath, [produce, project], { encoding: 'utf8', env });
  const s = JSON.parse(run.stdout);
  assert.deepEqual(s, JSON.parse(readFileSync(join(project, 'progress.json'))));
  return { ...s, exit: run.status };
}

test('선택한 원본의 대사 구간만 디코딩하고 무성 행동 컷과 승인된 축약을 허용한다', t => {
  const { path, board, write, status } = fixture(t);
  const speak = { cut: 2, seconds: 1, lines: [{ speaker: '가', text: '왔어요.' }] };
  const action = { cut: 1, seconds: 1, lines: [] };
  const raw = path('02.mp4');
  sample(raw, 3);
  assert.throws(() => joinClips(path('final.mp4'), [raw], [{ sourceIn: 0, sourceOut: 1 }], [[speak]]), /02.mp4.*2번 대사 컷.*오디오 트랙/);
  assert.ok(!existsSync(path('final.mp4')));
  sample(raw, 3, '24', '-f', 'lavfi', '-i', 'sine=duration=3', '-af', "volume=0:enable='between(t,0.75,2.25)'");
  const info = probe(raw);
  assert.match(clipDialogueIssue(info, { sourceIn: 0, sourceOut: 2 }, [action, speak]), /2번 대사 컷\(1–2초\).*무음/);
  assert.equal(clipDialogueIssue(info, { sourceIn: 0, sourceOut: 1 }, [speak]), null);
  assert.match(editRangeIssue(info, { sourceIn: 0, sourceOut: 1 }, 2), /빠진 대사/);
  assert.equal(editRangeIssue(info, { sourceIn: 0, sourceOut: 1, ...approved }, 2), null);
  assert.match(editRangeIssue(info, { sourceIn: 1, sourceOut: 5, ...approved }, 2), /원본 안의/);
  const silent = path('01.mp4');
  sample(silent, 1);
  joinClips(path('final.mp4'), [silent, raw], [undefined, { sourceIn: 0, sourceOut: 1 }], [[action], [speak]]);
  assert.equal(probe(path('final.mp4')).duration, 2, '승인한 순서와 구간으로 합친다');
  const exported = path('서로 다른 트랙 길이.mkv');
  sample(exported, 1, '24', '-f', 'lavfi', '-i', 'sine=duration=4', '-c:a', 'pcm_s16le');
  const streams = probe(exported);
  assert.ok(Math.abs(streams.duration - 1) < 0.01 && streams.playbackDuration === 4, '오디오가 4초여도 영상은 1초다');
  board([1]);
  sample(path('final.mp4'), 1, '24', '-f', 'lavfi', '-i', 'sine=duration=4');
  const tail = status();
  assert.match(tail.next, /1–4초.*소리만/);
  write('최종검수.json', { id: tail.id, audioTail: { start: 1, end: 4, approvedBy: '마무리 편집 테스트', reason: '화면이 끝난 뒤 효과음을 이어 둠' } });
  assert.equal(status().stage, '검수 대기');
});

test('회차의 다른 소리가 대사 구간의 무음을 가리지 않으며 미청취는 해당 화자에게 연결한다', t => {
  const { path, write, board, status } = fixture(t);
  board([1, 1]);
  write('script.json', { episodes: [{ ep: 1, scenes: [{ flow: [{ action: '검은 화면' }, { speaker: '다온', line: '왔어요.' }] }] }] });
  const media = (...args) => sample(path('final.mp4'), 2, '24', ...args, ...whiteAt(1));
  media();
  assert.match(status().next, /오디오 트랙/);
  media('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono:d=2');
  assert.match(status().next, /전체가 무음/);
  media('-f', 'lavfi', '-i', 'sine=duration=2', '-af', "volume=0:enable='gte(t,0.7)'");
  write('최종검수.json', { id: status().id, transitions: [mark(1)] });
  assert.match(status().next, /2번 대사 컷 1–2초.*무음/);
  media('-f', 'lavfi', '-i', 'sine=duration=2');
  const s = status();
  const record = { id: s.id, ...notes(s), transitions: [mark(1)], cutReviews: [row(1, 0, 1), row(2, 1, 2)] };
  record.sound.note = '대사 미확인';
  write('최종검수.json', record);
  const pending = status();
  assert.equal(pending.actor, 'user');
  assert.match(pending.next, /final.mp4.*2번 컷\(1–2초\).*다온의 “왔어요.”.*발음/);
  record.sound.note = '발화가 들리지 않음';
  write('최종검수.json', record);
  assert.equal(status().stage, '검수 대기');
  record.sound.note = '시험음만 들림';
  record.cutReviews[1].heard = [{ speaker: '다른 인물', text: '왔어요.' }];
  write('최종검수.json', record);
  record.확인한전환ID = status().transitionSetId;
  write('최종검수.json', record);
  assert.match(status().next, /다온의 “왔어요.”.*발음/);
  assert.equal(status().stage, '검수 대기');
  record.cutReviews[1].heard = [{ speaker: '다온', text: '왔어요.' }];
  record.cutReviews[1].status = '수정 필요';
  record.cutReviews[1].note = '1.25초의 “왔어요”가 “앉아요”로 들림';
  write('최종검수.json', record);
  const mispronounced = status();
  assert.equal(mispronounced.stage, '수정 필요');
  assert.match(mispronounced.next, /2번 컷.*1.25초.*앉아요/);
});

test('제작 명령은 전사 일치만으로 완성하지 않고 같은 화자의 교체 전후 컷에 청취 기록을 요구한다', t => {
  const { project, path, write, board } = fixture(t);
  const check = () => advance(project);
  board([1, 1, 1]);
  write('제작요청.md', '경로: 직접 생성(Seedance)');
  write('script.json', { episodes: [{ ep: 1, scenes: [{ flow: [
    { speaker: '다온', line: '왔어요.' }, { action: '기다린다.' }, { speaker: '다온', line: '갈게요.' },
  ] }] }] });
  const render = frequency => sample(path('final.mp4'), 3, '24', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2',
    '-f', 'lavfi', '-i', `sine=frequency=${frequency}:duration=1`, '-filter_complex', '[1:a][2:a]concat=n=2:v=0:a=1[a]',
    '-map', '0:v', '-map', '[a]',
    '-vf', "drawbox=c=white:t=fill:enable='gte(t,1)',drawbox=c=blue:t=fill:enable='gte(t,2)'");
  render(440);
  const start = check();
  const record = { id: start.id, ...notes(start), transitions: [mark(1), mark(2)],
    cutReviews: [{ ...row(1, 0, 1), heard: [{ speaker: '다온', text: '왔어요.' }] },
      row(2, 1, 2), { ...row(3, 2, 3), heard: [{ speaker: '다온', text: '갈게요.' }] }] };
  const save = () => write('최종검수.json', record);
  save();
  const pending = check();
  assert.equal(pending.stage, '검수 대기');
  assert.equal(pending.reviewStatus, '청취 검수 대기');
  assert.equal(pending.preview, 'final.mp4');
  assert.equal(pending.student.file, 'final.mp4');
  assert.match(pending.next, /sound에 직접 청취/);

  Object.assign(record.sound, { method: '자동 전사', reviewer: '자동 전사 검사', note: '오디오 파일과 전사가 모두 일치한다.' });
  save();
  assert.equal(check().reviewStatus, '청취 검수 대기');
  Object.assign(record.sound, { method: '직접 청취', reviewer: '합성 기록 검증 테스트', note: 'ASR 결과만 확인' });
  save();
  assert.match(check().next, /sound에 직접 청취/);
  record.sound.note = '1번 컷의 말끝과 3번 컷 첫음, 중간 무대사 구간을 재생하고 기록함';
  save();
  const continuity = check();
  assert.match(continuity.next, /다온의 1번 컷\(0–1초\)과 3번 컷\(2–3초\)/);
  assert.deepEqual(continuity.playback.ranges, [{ start: 0, end: 1 }, { start: 2, end: 3 }]);

  const observation = { speaker: '다온', fromCut: 1, toCut: 3, status: '수정 필요', note: '3번 교체 테이크에서 음색이 갑자기 높아짐' };
  record.sound.continuity = [observation];
  save();
  assert.equal(check().stage, '수정 필요');
  assert.match(check().next, /3번 교체 테이크.*음색/);
  Object.assign(observation, { status: '확인', note: '자동 전사 일치' });
  save();
  assert.equal(check().reviewStatus, '청취 검수 대기');
  observation.note = '원본과 교체 구간 양쪽에서 같은 낮은 음색과 비슷한 문장 끝 호흡을 확인함';
  record.확인한전환ID = check().transitionSetId;
  save();
  record.frames = inspectFrameSheets(project, check().frameEvidence);
  record.shotReviews = recordShotPlayback(check());
  save();
  const completed = check();
  assert.equal(completed.stage, '완성');
  assert.equal(completed.reviewStatus, undefined);

  render(660);
  const replaced = check();
  assert.notEqual(replaced.id, completed.id);
  assert.equal(replaced.reviewStatus, '청취 검수 대기');
});

test('같은 전체 길이에서도 각 컷 변경과 두 편집 기준을 따로 확인한다', t => {
  const { project, path, write, board, status } = fixture(t);
  board([6, 3], { maxCutSeconds: 6 });
  const plan = JSON.parse(readFileSync(path('storyboard.json')));
  plan.episodes[0].segments[0].cuts[0].editCue = '흰 화면으로 넘긴다.';
  write('storyboard.json', plan);
  sample(path('final.mp4'), 9, '24', ...whiteAt(4));
  const request = '편집 기준: 첫 화면 전환\n편집 기준: 마지막 반응';
  const check = () => status(request);
  const s = check();
  const record = { id: s.id, ...notes(s), transitions: [mark(4)], cutReviews: [row(1, 0, 4), row(2, 4, 9)] };
  const save = () => write('최종검수.json', record);
  save();
  assert.deepEqual(check().cutTiming.map(c => [c.planned, c.actual]), [[6, 4], [3, 5]]);
  assert.match(check().next, /1번 컷.*계획 6초.*실제 4초/);
  Object.assign(record.cutReviews[0], approved);
  save();
  assert.match(check().next, /2번 컷.*계획 3초.*실제 5초/);
  Object.assign(record.cutReviews[1], approved);
  save();
  assert.match(check().next, /1번 컷.*흰 화면으로 넘긴다/);
  record.cutReviews[0].cueAt = 4;
  record.benchmark.items = [{ criterion: '첫 화면 전환', cut: 1, at: 4, reviewer: '프레임 대조 테스트', note: '경계 직후 흰 화면' }];
  save();
  assert.match(check().next, /마지막 반응/);
  record.benchmark.items.push({ criterion: '마지막 반응', cut: 2, at: 9, reviewer: '프레임 대조 테스트', note: '흰 화면을 9초까지 유지' });
  record.확인한전환ID = check().transitionSetId;
  save();
  record.frames = inspectFrameSheets(project, check().frameEvidence);
  record.shotReviews = recordShotPlayback(check());
  save();
  assert.equal(check().stage, '완성');
  assert.equal(check().id, s.id);
  board([4, 4]);
  sample(path('final.mp4'), 4, '24', ...whiteAt(2));
  assert.match(status().next, /컷 합계는 8초.*합본은 4초.*4–8초/);
  const shortened = status();
  const decision = { id: shortened.id, ...notes(shortened), transitions: [mark(2)],
    cutReviews: [{ ...row(1, 0, 2), ...approved }, { ...row(2, 2, 4), ...approved }] };
  write('최종검수.json', decision);
  assert.equal(status().stage, '검수 대기');
  decision.확인한전환ID = status().transitionSetId;
  write('최종검수.json', decision);
  decision.frames = inspectFrameSheets(project, status().frameEvidence);
  decision.shotReviews = recordShotPlayback(status());
  write('최종검수.json', decision);
  assert.equal(status().stage, '완성');
  assert.match(status('최종 분량: 8초').next, /목표 8초/);
});

test('29.97fps의 실제 경계, 같은 프레임, 누락·초과 전환 확인', t => {
  const { path, write, board, status } = fixture(t);
  board([4, 4]);
  sample(path('final.mp4'), 8.008, '30000/1001', ...whiteAt(4));
  let record = { id: status().id, transitions: [mark(4)] };
  write('최종검수.json', record);
  const ntsc = status();
  assert.equal(ntsc.stage, '검수 대기');
  assert.equal(ntsc.transitionEvidence[0].after.seconds, 4.004);
  assert.match(ntsc.timingNote, /4.004초.*프레임 반올림/);
  board([2, 2]);
  sample(path('final.mp4'), 4);
  const s = status();
  record = { id: s.id, ...notes(s), transitions: [mark(2)], cutReviews: [row(1, 0, 2), row(2, 2, 4)] };
  write('최종검수.json', record);
  record.확인한전환ID = status().transitionSetId;
  write('최종검수.json', record);
  assert.equal(status().stage, '검수 대기');
  assert.match(status().next, /직전과 직후 화면이 같습니다/);
  sample(path('final.mp4'), 4, '24', ...whiteAt(2));
  record.id = status().id;
  record.transitions = [mark(1), mark(2)];
  write('최종검수.json', record);
  assert.equal(status().stage, '검수 대기', '승인 없는 추가 경계로 완료할 수 없다');
  record.transitions = [];
  Object.assign(record, { shotMap: [[1, 2]], transitionApprovedBy: '검사 입력', transitionDifferenceReason: '두 색면을 한 컷으로 촬영하기로 함', noTransitionReason: '원테이크로 기록됨' });
  write('최종검수.json', record);
  assert.deepEqual(status().sceneChangeCandidates, [2], '병합 승인 기록이 있어도 실제 흑백 경계는 재생 확인해야 한다');
});

test('전환 두 장 사이의 한 프레임 오류와 수정본의 마지막 시트까지 대조한다', t => {
  const { project, path, write, board, status } = fixture(t);
  board([1, 1]);
  const render = defect => sample(path('final.mp4'), 2, '24', '-vf', whiteAt(1)[1] +
    (defect ? ",drawbox=x=8:y=8:w=6:h=6:c=red:t=fill:enable='eq(n,7)'" : ''));
  render(true);
  const start = status();
  const record = { id: start.id, ...notes(start), transitions: [mark(1)], cutReviews: [row(1, 0, 1), row(2, 1, 2)] };
  const save = () => write('최종검수.json', record);
  save();
  const pair = status();
  assert.deepEqual(pair.transitionEvidence.map(p => [p.before.frame, p.after.frame]), [[23, 24]]);
  record.확인한전환ID = pair.transitionSetId;
  const check = frames => {
    record.frames = frames;
    save();
    return status();
  };
  for (const note of ['전체 프레임을 확인했습니다', '전환 전후 두 장만 확인했습니다']) {
    const pending = check({ status: '확인', note, evidence: pair.transitionReport });
    assert.equal(pending.stage, '검수 대기');
    assert.match(pending.next, /전체 프레임.*0–19/);
  }
  const old = status().frameEvidence;
  assert.deepEqual(old.sheets.map(s => [s.first, s.last]), [[0, 19], [20, 39], [40, 47]]);
  const inspectColors = defect => (n, pixels, width) => {
    const pos = (10 * width + 10) * 3;
    if (defect && n === 7) assert.ok(pixels[pos] > 200 && pixels[pos + 1] < 40 && pixels[pos + 2] < 40, '7번에만 빨간 조각');
    else assert.ok(pixels.every(v => n < 24 ? v < 5 : v > 250), `${n}번의 흑백 화면`);
  };
  const flagged = inspectFrameSheets(project, old, inspectColors(true));
  Object.assign(flagged.sheets[0], { status: '수정 필요', note: '7번 화면 왼쪽 위에 빨간 조각이 보인다.' });
  const fix = check(flagged);
  assert.equal(fix.stage, '수정 필요');
  assert.match(fix.next, /7번.*빨간 조각/);

  render(false);
  record.id = status().id;
  assert.notEqual(record.id, start.id);
  save();
  record.확인한전환ID = status().transitionSetId;
  const changed = check(flagged);
  assert.equal(changed.stage, '검수 대기');
  assert.notEqual(changed.frameEvidence.report, old.report);
  const verified = inspectFrameSheets(project, changed.frameEvidence, inspectColors(false));
  for (const invalid of [{ count: 47 }, { method: '자동 검출' }, { sheets: verified.sheets.slice(0, -1) },
    { sheets: [...verified.sheets, verified.sheets[0]] }, { sheets: [verified.sheets[0], ...verified.sheets.slice(0, 2)] },
    { sheets: verified.sheets.map(s => ({ ...s, last: s.last - 1 })) },
    { sheets: verified.sheets.map(s => ({ ...s, image: pair.transitionEvidence[0].after.image })) },
    { sheets: verified.sheets.map(s => ({ ...s, note: '전체 프레임을 확인했습니다' })) },
    { sheets: verified.sheets.map(s => ({ ...s, note: '이상 없음' })) },
    { note: '전환 전후 두 장만 확인했습니다' }]) {
    assert.equal(check({ ...verified, ...invalid }).stage, '검수 대기');
  }
  assert.match(check({ ...verified, sheets: verified.sheets.slice(0, -1) }).next, /40–47/);
  record.shotReviews = recordShotPlayback(status());
  assert.equal(check(verified).stage, '완성');
});

test('기존 최종검수의 같은 판본에서 콘티 한 컷 안의 두 실제 숏을 각각 재생해야 완료한다', t => {
  const { project, path, write, board, status } = fixture(t);
  board([2]);
  sample(path('final.mp4'), 2, '24', ...whiteAt(1));
  const initial = status();
  const record = { id: initial.id, ...notes(initial), transitions: [mark(1)], shotMap: [[1], [1]],
    transitionApprovedBy: '편집 승인 테스트', transitionDifferenceReason: '하나의 콘티 컷을 실제 두 숏으로 편집',
    cutReviews: [row(1, 0, 2)] };
  const save = () => write('최종검수.json', record);
  save();
  record.확인한전환ID = status().transitionSetId;
  save();
  record.frames = inspectFrameSheets(project, status().frameEvidence);
  save();
  const priorRecord = readFileSync(path('최종검수.json'));
  const pending = status();
  assert.equal(pending.stage, '검수 대기');
  assert.equal(pending.id, initial.id);
  assert.deepEqual(readFileSync(path('최종검수.json')), priorRecord);
  assert.deepEqual(pending.shotTiming, [
    { shot: 1, cuts: [1], start: 0, end: 1 },
    { shot: 2, cuts: [1], start: 1, end: 2 },
  ]);
  assert.equal(pending.playback.shot, 1);
  const [first, second] = recordShotPlayback(pending);
  record.shotReviews = [first];
  save();
  assert.equal(status().playback.shot, 2, '같은 콘티 컷의 둘째 숏도 별도로 확인한다');
  for (const invalid of [
    { start: 0.5 }, { method: '자동 검출' }, { framing: '화면을 확인했습니다' }, { cast: '이상 없음' },
  ]) {
    record.shotReviews = [first, { ...second, ...invalid }];
    save();
    assert.equal(status().playback.shot, 2);
  }
  record.shotReviews = [first, { ...second, status: '수정 필요', framing: '배경 문이 오른쪽에 한 장 더 겹친다' }];
  save();
  assert.equal(status().stage, '수정 필요');
  record.shotReviews = [first, second, second];
  save();
  assert.match(status().next, /겹치거나/);
  record.shotReviews = [first, second];
  save();
  assert.equal(status().stage, '완성');
  assert.equal(status().id, initial.id);
});

test('검수한 회차의 선택 대본·배우·접수·클립·구간·참고본과 다운로드 판본을 식별한다', t => {
  const { project, path, write, status } = fixture(t);
  const board = { episodes: [1, 2].map(ep => ({ ep, segments: [{ sceneIndex: 1,
    cuts: [{ seconds: ep, action: '색면', characters: [ep === 1 ? '배우' : '다른 배우'], beats: [1, 1] }] }] })) };
  const script = { episodes: [{ ep: 1, scenes: [{ flow: [{ action: '색면' }] }] },
    { ep: 2, scenes: [{ flow: [{ speaker: '다른 배우', line: '다른 회차' }] }] }] };
  write('storyboard.json', board);
  write('script.json', script);
  sample(path('final.mp4'), 1, '24', ...whiteAt(0));
  const image = 'images/배우-sheet.png';
  write(image, '이미지 바이트 A');
  const regFile = 'image-registration-higgsfield.json';
  const reg = { route: 'higgsfield', project: '시험 프로젝트', images: [
    { file: image, name: '배우', remote: '배우 사진 A' }, { file: 'images/다른-배우-sheet.png', remote: '다른 사진' }] };
  write(regFile, reg);
  const selected = 'production/higgsfield/이번 회차의 승인 대본.txt';
  const job = 'clips/higgsfield/episode.job.txt';
  const clip = 'clips/higgsfield/01.mp4';
  const edits = 'clips/higgsfield/편집구간.json';
  const files = [selected, job, clip, edits, regFile];
  write(selected, '첫 회차 대본');
  write(job, '테스트 접수 A');
  copyFileSync(path('final.mp4'), path(clip));
  write(edits, { '01': { sourceIn: 0, sourceOut: 1 } });
  const check = () => status('업로드 대본: script.generated.txt', { episode: 1, reviewFiles: files });
  const s = check();
  assert.equal(s.plannedDuration, 1);
  const record = { id: s.id, ...notes(s), transitions: [], noTransitionReason: '색면 한 장', cutReviews: [row(1, 0, 1)] };
  write('최종검수.json', record);
  record.frames = inspectFrameSheets(project, check().frameEvidence);
  record.shotReviews = recordShotPlayback(check());
  write('최종검수.json', record);
  assert.equal(check().stage, '완성');
  board.episodes[1].segments[0].cuts[0].seconds = 8;
  script.episodes[1].scenes[0].flow[0].line = '다른 회차 대사 수정';
  write('storyboard.json', board);
  write('script.json', script);
  write('production/higgsfield/script.txt', '선택하지 않은 대본 변경');
  reg.images[1].remote = '다른 사진 B';
  write(regFile, reg);
  assert.equal(check().id, s.id);
  assert.equal(check().stage, '완성');
  for (const [file, changed] of [[selected, '바뀐 업로드 대본'], [job, '접수 B'], [image, '이미지 B'], [edits, { '01': { sourceIn: 0.2, sourceOut: 1 } }]]) {
    const previous = readFileSync(path(file));
    write(file, changed);
    const stale = check();
    assert.notEqual(stale.id, s.id);
    assert.equal(stale.stage, '검수 대상 확인');
    assert.ok(stale.changed.includes(file));
    writeFileSync(path(file), previous);
  }
  reg.images[0].remote = '배우 사진 B';
  write(regFile, reg);
  assert.ok(check().changed.includes(regFile));
  reg.images[0].remote = '배우 사진 A';
  write(regFile, reg);
  rmSync(path(clip));
  assert.ok(check().changed.includes(clip));
  copyFileSync(path('final.mp4'), path(clip));
  write('reference.json', { reference: { file: 'reference.mp4' } });
  copyFileSync(path('final.mp4'), path('reference.mp4'));
  assert.ok(check().changed.includes('reference.json') && check().changed.includes('reference.mp4'));
  rmSync(path('reference.json'));
  rmSync(path('reference.mp4'));
  assert.equal(check().id, s.id);
  copyFileSync(path('final.mp4'), path('final (1).mp4'));
  const ambiguous = check();
  assert.deepEqual(ambiguous.candidates, ['final.mp4', 'final (1).mp4']);
  write('최종검수.json', { id: ambiguous.id, sourceConfirmation: { id: ambiguous.id, file: 'final.mp4', reviewer: '검수 테스트', note: '동일한 영상 해시의 중복 다운로드를 대조함' } });
  assert.equal(check().stage, '검수 대기', '선택한 뒤에는 이 판본의 재생 기록이 필요하다');
  assert.equal(JSON.parse(readFileSync(path('합본기록.json'))).confirmation.id, ambiguous.id);
});

test('외부 합본과 참고 원본을 함께 받을 때의 우선순위 및 명시한 다른 경로 재제작', t => {
  const { project, path, write, board } = fixture(t);
  write('제작요청.md', '경로: 직접 생성(Seedance)');
  sample(path('final.mp4'), 2, '24', ...whiteAt(1));
  const original = readFileSync(path('final.mp4'));
  copyFileSync(path('final.mp4'), path('reference.mp4'));
  assert.equal(advance(project).stage, '레퍼런스 분석');
  assert.equal(JSON.parse(readFileSync(path('reference.json'))).cuts.length, 2);
  write('storyboard.json', {});
  assert.equal(advance(project).stage, '레퍼런스 분석');
  const reference = JSON.parse(readFileSync(path('reference.json')));
  Object.assign(reference, { source: '외부 편집 회차', mode: '얼굴만 교체', roles: [
    { id: 'R1', inReference: '손님', name: '손님', look: '짧은 머리' }] });
  reference.cuts.forEach((cut, i) => Object.assign(cut, { title: '장면 ' + (i + 1), where: '가게', action: '고개를 돌린다.',
    lines: i === 1 ? [{ role: 'R1', text: '여기요.' }] : [] }));
  const utf16Reference = Buffer.from('\uFEFF' + JSON.stringify(reference), 'utf16le').swap16();
  writeFileSync(path('reference.json'), utf16Reference);
  assert.equal(advance(project).stage, '콘티 대조 준비', '외부 편집에서 돌아온 최종본은 참고 계획과 대조한다');
  board([1, 1]);
  const compare = JSON.parse(readFileSync(path('storyboard.json')));
  compare.episodes[0].segments[0].cuts.forEach((cut, i) => { cut.referenceCut = i + 1; });
  const utf16Board = Buffer.from('\uFEFF' + JSON.stringify(compare), 'utf16le');
  writeFileSync(path('storyboard.json'), utf16Board);
  assert.match(advance(project).next, /오디오 트랙/, '얼굴 교체에서 참고 원본의 발화를 임의로 무대사 처리하지 않는다');
  assert.deepEqual(readFileSync(path('reference.json')), utf16Reference);
  assert.deepEqual(readFileSync(path('storyboard.json')), utf16Board);
  rmSync(path('reference.mp4'));
  rmSync(path('reference.json'));
  write('storyboard.json', {});
  assert.equal(advance(project).stage, '콘티 대조 준비');
  board([1, 1]);
  const changed = advance(project);
  assert.equal(changed.stage, '검수 대상 확인');
  write('최종검수.json', { id: changed.id, sourceConfirmation: { id: changed.id, file: 'final.mp4',
    reviewer: '입력 대조 테스트', note: '참고본을 별도로 보관한 뒤 같은 색면 합본을 재검수하기로 함' } });
  assert.equal(advance(project).stage, '검수 대기');
  write('최종검수.json', { note: '이전 편집 메모' });
  write('제작요청.md', '경로: Higgsfield\n다시 제작하지 말고 받은 합본을 확인해 주세요.');
  assert.equal(advance(project).stage, '검수 대상 확인');
  assert.deepEqual(readFileSync(path('final.mp4')), original);
  write('제작요청.md', '경로: Higgsfield\n이전 제출과 별개로 새로 제작한다.');
  assert.equal(advance(project).stage, '자료 준비');
  const archive = join(path('이전합본'), readdirSync(path('이전합본'))[0]);
  assert.deepEqual(readFileSync(join(archive, 'final.mp4')), original);
  assert.deepEqual(readFileSync(join(archive, '최종검수.json')), readFileSync(path('최종검수.json')));
});

test('손상 영상·검수 JSON·PATH 오류가 파일이나 도구를 지목하고 복원 뒤 같은 작품을 재개한다', t => {
  const { project, path, write, board } = fixture(t);
  write('제작요청.md', '경로: Higgsfield');
  board([1, 1]);
  write('final.mp4', '손상');
  assert.match(advance(project).next, /final.mp4.*다시 받으세요/);
  sample(path('final.mp4'), 2, '24', ...whiteAt(1));
  write('최종검수.json', '{\n"id": ,\n}');
  const broken = advance(project);
  assert.equal(broken.exit, 1);
  assert.match(broken.next, /최종검수.json.*오류 위치.*2행/);
  assert.equal(readFileSync(path('최종검수.json'), 'utf8'), '{\n"id": ,\n}');
  rmSync(path('최종검수.json'));
  const s = advance(project);
  write('최종검수.json', { id: s.id, transitions: [mark(1)] });
  const tool = process.platform === 'win32' ? 'ffprobe.exe' : 'ffprobe';
  const executable = process.env.PATH.split(delimiter).map(dir => join(dir, tool)).find(existsSync);
  const bin = path('bin');
  mkdirSync(bin);
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key];
  env.PATH = bin;
  assert.match(advance(project, env).next, /ffprobe.*ffprobe -version/);
  try { linkSync(executable, join(bin, tool)); }
  catch { copyFileSync(executable, join(bin, tool)); }
  assert.match(advance(project, env).next, /ffmpeg.*ffmpeg -version/);
  const restored = advance(project);
  assert.equal(restored.exit, 0);
  assert.equal(restored.id, s.id);
  assert.equal(restored.transitionEvidence.length, 1);
});

test('깊은 작품 폴더에서도 현재 판본의 짧은 보고서와 PNG를 열 수 있다', t => {
  const { project } = fixture(t);
  const deep = join(project, '작품'.repeat(Math.max(4, Math.ceil((138 - project.length) / 2))));
  mkdirSync(deep);
  writeFileSync(join(deep, 'storyboard.json'), JSON.stringify({ episodes: [{ segments: [{ cuts: [
    { seconds: 1, action: '검은 색면' }, { seconds: 1, action: '흰 색면' }] }] }] }));
  const check = () => reviewFinal(deep, '', 'higgsfield');
  sample(join(deep, 'final.mp4'), 2, '24', ...whiteAt(1));
  const capture = at => {
    writeFileSync(join(deep, '최종검수.json'), JSON.stringify({ id: check().id, transitions: [mark(at)] }));
    return check();
  };
  const first = capture(1);
  const revised = capture(0.999);
  assert.notEqual(revised.transitionSetId, first.transitionSetId);
  assert.notEqual(revised.transitionReport, first.transitionReport);
  const md = readFileSync(join(deep, revised.transitionReport), 'utf8');
  assert.ok(md.includes(revised.id) && md.includes(revised.transitionSetId));
  const pair = revised.transitionEvidence[0];
  const full = captureFrameSheets(deep, revised.id, 0);
  const files = [revised.transitionReport, pair.before.image, pair.after.image, full.report, ...full.sheets.map(s => s.image)]
    .map(file => join(deep, file));
  for (const file of files) assert.ok(file.length < 250 && readFileSync(file).length);
  if (process.platform === 'win32') {
    const run = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      '$files = ConvertFrom-Json $env:REVIEW_LINKS; foreach ($f in $files) { if (!(Test-Path -LiteralPath $f) -or !([IO.File]::ReadAllBytes($f).Length)) { exit 1 } }'],
    { env: { ...process.env, REVIEW_LINKS: JSON.stringify(files) } });
    assert.equal(run.status, 0, String(run.stderr));
  }
  sample(join(deep, 'final.mp4'), 2, '24', '-vf', "drawbox=c=red:t=fill:enable='gte(t,1)'");
  const replacement = capture(1);
  assert.notEqual(replacement.id, revised.id);
  assert.notDeepEqual(readFileSync(join(deep, replacement.transitionEvidence[0].after.image)), readFileSync(files[2]));
});
