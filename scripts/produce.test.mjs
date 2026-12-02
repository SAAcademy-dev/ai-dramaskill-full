import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('대본 접수부터 요청 재개와 합본 전달까지', t => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const project = mkdtempSync(join(tmpdir(), 'drama-workflow-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = file => join(project, file);
  const advance = (code = 0) => {
    const run = spawnSync(process.execPath, [join(root, 'scripts/produce.mjs'), project], { encoding: 'utf8' });
    assert.equal(run.status, code, run.stdout + run.stderr);
    const status = JSON.parse(run.stdout);
    assert.deepEqual(status, JSON.parse(readFileSync(path('progress.json'), 'utf8')));
    return status;
  };
  assert.equal(advance().file, 'source.txt');
  writeFileSync(path('source.txt'), '나루터');
  assert.equal(advance().file, 'outline.json');
  for (const name of ['outline', 'cast', 'art', 'script']) {
    copyFileSync(join(root, 'skills/novel-storyboard/references/test-fixtures/upstream', `나루터-${name}.json`), path(name + '.json'));
  }
  for (const name of ['staging', 'storyboard']) {
    copyFileSync(join(root, `skills/novel-${name}/examples/나루터-${name}.json`), path(name + '.json'));
  }
  const pending = advance();
  assert.equal(pending.stage, '참조 이미지');
  assert.ok(pending.done.some(file => file.endsWith('seedance.md')));
  mkdirSync(path('images'));
  const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=s=32x32', '-frames:v', '1', path('sample.png')]);
  for (const image of pending.images) copyFileSync(path('sample.png'), image.file);
  const first = advance();
  assert.equal(first.stage, '영상 생성');
  assert.equal(first.number, 1);
  assert.ok(first.attachments.every(file => existsSync(path(file))));
  writeFileSync(path(first.job), '테스트 요청 1');
  assert.equal(advance().stage, '영상 수신');
  writeFileSync(path(first.clip), '손상된 클립');
  assert.equal(advance(1).stage, '수정 필요');
  ffmpeg(['-y', '-f', 'lavfi', '-i', 'color=s=32x32:d=0.25', path(first.clip)]);
  const second = advance();
  assert.equal(second.number, 2);
  const manifest = JSON.parse(readFileSync(path('production/seedance-manifest.json')));
  for (const scene of manifest.slice(1)) copyFileSync(path(first.clip), path(`clips/${scene.segment}.mp4`));
  assert.equal(advance().file, 'final.mp4');
  assert.equal(advance().stage, '완성');
});
