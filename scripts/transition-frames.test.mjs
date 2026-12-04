import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import test from 'node:test';
import { captureFrameSheets, captureTransitions, isEntirelyBlack } from './transition-frames.mjs';
import { inspectFrameSheets } from './test-support/inspect-frame-sheets.mjs';

const ffmpeg = (...args) => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args]);
const reviewId = 'a'.repeat(64);

test('전체 암전만 걸러내고 마지막 프레임의 작은 유색 영역도 보존한다', t => {
  const project = mkdtempSync(join(tmpdir(), 'black-review-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const black = join(project, 'black.mp4');
  ffmpeg('-f', 'lavfi', '-i', 'color=black:s=32x32:r=5:d=1', '-c:v', 'libx264', black);
  assert.equal(isEntirelyBlack(black, 0), true);
  for (const highlight of [false, true]) {
    const file = join(project, `rgb-${highlight}.mp4`);
    const pixels = Buffer.alloc(32 * 32 * 3 * 5);
    if (highlight) pixels[pixels.length - 1] = 16;
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'rawvideo', '-pixel_format', 'rgb24', '-video_size', '32x32',
      '-framerate', '5', '-i', 'pipe:0', '-c:v', 'libx264rgb', '-crf', '0', file], { input: pixels });
    assert.equal(isEntirelyBlack(file, 0), !highlight);
  }
});

test('가변 프레임의 실제 PTS로 전환 경계 양쪽의 서로 다른 화면을 추출한다', t => {
  const project = mkdtempSync(join(tmpdir(), '전환 검수-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  // 입력의 0.2~0.4초 프레임을 제거해 0.5초 직전 프레임이 0.1초가 되도록 한다.
  ffmpeg('-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono:d=1',
    '-f', 'lavfi', '-i', 'color=black:s=48x48:r=10:d=1',
    '-map', '0:a', '-map', '1:v', '-vf', "drawbox=color=white:t=fill:enable='gte(t,0.5)',select='not(between(n,2,4))'",
    '-fps_mode', 'vfr', '-c:a', 'aac', '-c:v', 'libx264', join(project, 'final.mp4'));
  const mark = { at: 0.5, label: '질문에서 거절로' };
  const betweenFrames = { at: 0.32, label: '표시 시각 사이' };
  const [cut, between] = captureTransitions(project, reviewId, 1, [mark, betweenFrames]);
  assert.equal(cut.label, mark.label);
  assert.equal(cut.at, mark.at);
  for (const pair of [cut, between]) {
    assert.deepEqual([pair.before.frame, pair.after.frame], [1, 2]);
    assert.deepEqual([pair.before.seconds, pair.after.seconds], [0.1, 0.5]);
    assert.deepEqual([pair.before.timecode, pair.after.timecode], ['00:00:00.100', '00:00:00.500']);
  }
  const pixels = frame => {
    assert.equal(isAbsolute(frame.image), false);
    return ffmpeg('-i', join(project, frame.image), '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'gray', 'pipe:1');
  };
  assert.ok(pixels(cut.before).every(value => value < 5));
  assert.ok(pixels(cut.after).every(value => value > 250));
  const all = captureFrameSheets(project, reviewId, 1);
  assert.equal(all.count, 7);
  inspectFrameSheets(project, all, (n, rgb) => assert.ok(rgb.every(v => n < 2 ? v < 5 : v > 250)));
  assert.match(readFileSync(join(project, all.report), 'utf8'), /#t=0\.5" title="00:00:00\.500">2<\/a>/);

  const image = join(project, cut.after.image);
  const original = readFileSync(image);
  writeFileSync(image, '손상된 이미지');
  const [restored] = captureTransitions(project, reviewId, 1, [mark]);
  assert.deepEqual(readFileSync(join(project, restored.after.image)), original);
  for (const at of [0, 1, 90]) {
    assert.throws(() => captureTransitions(project, reviewId, 1, [{ ...mark, at }]));
  }
});

test('음성보다 늦게 시작하는 영상도 완성본 재생 시간에 맞춘다', t => {
  const project = mkdtempSync(join(tmpdir(), 'offset-review-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  ffmpeg('-f', 'lavfi', '-i', 'anullsrc=r=8000:cl=mono:d=1',
    '-itsoffset', '0.2', '-f', 'lavfi', '-i', 'color=black:s=48x48:r=10:d=0.7',
    '-map', '0:a', '-map', '1:v', '-fps_mode', 'passthrough',
    '-c:v', 'libx264', '-c:a', 'aac', join(project, 'final.mp4'));
  const [cut] = captureTransitions(project, reviewId, 1, [{ at: 0.4, label: '영상 시작 0.2초 뒤' }]);
  assert.deepEqual([cut.before.frame, cut.after.frame], [1, 2]);
  assert.deepEqual([cut.before.timecode, cut.after.timecode], ['00:00:00.300', '00:00:00.400']);
  assert.throws(() => captureTransitions(project, reviewId, 1, [{ at: 0.15, label: '영상 시작 전' }]));
});
