import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

test('Higgsfield 합본은 컷과 원문을 대조하고 H3 대사 태그는 요구하지 않는다', t => {
  const project = mkdtempSync(join(tmpdir(), 'drama-higgsfield-review-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const write = (file, value) => writeFileSync(join(project, file), value);
  const save = (file, value) => write(file, JSON.stringify(value));
  const produce = fileURLToPath(new URL('./produce.mjs', import.meta.url));
  const advance = () => JSON.parse(execFileSync(process.execPath, [produce, project], { encoding: 'utf8' }));

  write('제작요청.md', '경로: Higgsfield\n원문 유형: 확정 대본\n제작 범위: 영상까지');
  write('source.txt', '유진: 문을 닫아.\n유진: 이제 가자.');
  const flow = [{ speaker: '유진', line: '문을 닫아.' }, { speaker: '유진', line: '이제 가자.' }];
  save('script.json', { episodes: [{ ep: 1, scenes: [{ flow }] }] });
  const cut = { beats: [1, 2], seconds: 3 };
  const segment = { id: 'E01-01', sceneIndex: 1, h3Prompt: '문을 바라보는 장면', cuts: [cut] };
  const storyboard = { episodes: [{ ep: 1, segments: [segment] }] };
  save('storyboard.json', storyboard);
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=white:s=64x64:r=24:d=3',
    '-f', 'lavfi', '-i', 'sine=duration=3', '-c:v', 'libx264', '-c:a', 'aac', join(project, 'final.mp4')]);

  assert.equal(advance().stage, '검수 대기');
  write('제작요청.md', '경로: 직접 생성(H3)\n원문 유형: 확정 대본\n제작 범위: 영상까지');
  assert.match(advance().next, /<d>/);

  write('제작요청.md', '경로: Higgsfield\n원문 유형: 확정 대본\n제작 범위: 영상까지');
  cut.beats = [1, 1];
  save('storyboard.json', storyboard);
  assert.equal(advance().file, 'storyboard.json');

  flow.pop();
  save('script.json', { episodes: [{ ep: 1, scenes: [{ flow }] }] });
  const missing = advance();
  assert.equal(missing.file, 'script.json');
  assert.match(missing.difference.expected, /이제 가자/);
});
