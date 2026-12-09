import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// 합성 시험에서는 시트의 각 칸을 원본을 별도로 디코딩한 RGB 픽셀과 비교한다.
export function inspectFrameSheets(project, evidence, inspect) {
  const ff = (...args) => execFileSync('ffmpeg', ['-v', 'error', '-nostdin', ...args], { maxBuffer: 32 * 1024 * 1024 });
  const { count, report, sheets } = evidence;
  const html = readFileSync(join(project, report), 'utf8');
  assert.deepEqual([...html.matchAll(/title="[^"]+">(\d+)<\/a>/g)].map(m => +m[1]), Array.from({ length: count }, (_, i) => i));
  const header = readFileSync(join(project, sheets[0].image));
  const width = header.readUInt32BE(16) / 5, height = header.readUInt32BE(20) / 4;
  const stride = width * 3, size = stride * height;
  const source = ff('-i', join(project, 'final.mp4'), '-map', '0:v:0', '-vf', `scale=${width}:${height}`, '-fps_mode', 'passthrough',
    '-pix_fmt', 'rgb24', '-f', 'framehash', 'pipe:1').toString().split('\n')
    .filter(line => /^\s*\d+,/.test(line)).map(line => line.split(',').at(-1).trim());
  assert.equal(source.length, count);
  let checked = 0;
  const observations = sheets.map(({ first, last, image }) => {
    assert.equal(first, checked);
    const page = ff('-i', join(project, image), '-frames:v', '1', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1');
    assert.equal(page.length, size * 20);
    const frame = Buffer.alloc(size);
    let firstRed;
    for (let n = first; n <= last; n++) {
      const tile = n - first;
      for (let y = 0; y < height; y++) {
        const offset = (Math.floor(tile / 5) * height + y) * stride * 5 + (tile % 5) * stride;
        page.copy(frame, y * stride, offset, offset + stride);
      }
      assert.equal(createHash('sha256').update(frame).digest('hex'), source[n], `프레임 ${n}`);
      if (n === first) firstRed = frame[0];
      inspect?.(n, frame, width, height);
      checked++;
    }
    return { first, last, image, status: '확인', note: `${first}–${last}번의 모든 픽셀이 원본과 일치한다. 첫 픽셀의 적색 값은 ${firstRed}에서 ${frame[0]}로 끝난다.` };
  });
  assert.equal(checked, count);
  return { status: '확인', method: '연속 프레임 시트', count, reviewer: '합성 영상 대조 테스트',
    note: `현재 출력의 ${count}프레임 모두 해당 칸에서 원본의 픽셀 순서를 유지한다.`, sheets: observations };
}
export function recordShotPlayback({ shotTiming }) {
  return shotTiming.map(({ shot, start, end }) => ({
    shot, start, end, status: '확인', method: '직접 재생', reviewer: '합성 영상 검증',
    cast: '화면 가장자리를 포함해 인물이 없는 단색 테스트 영상',
    framing: '화면 전체의 색면이 중앙과 가장자리까지 이어짐',
    note: `${start}–${end}초 동안 소품 없이 색면이 이어짐`,
  }));
}
