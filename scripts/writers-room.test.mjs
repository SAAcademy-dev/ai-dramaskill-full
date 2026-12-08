import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('작가실은 선택, 현재 판본 승인, 요청한 단계만 진행하고 비용이나 영상 상태를 만들지 않는다', t => {
  const project = mkdtempSync(join(tmpdir(), 'drama-writers-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const dir = join(project, '작가실');
  mkdirSync(dir);
  const entry = fileURLToPath(new URL('./produce.mjs', import.meta.url));
  const run = (stage, ...args) => JSON.parse(execFileSync(process.execPath,
    [entry, project, '--writers-room', stage, ...args], { encoding: 'utf8' }));
  const put = (file, text) => writeFileSync(join(dir, file), text);
  assert.equal(run('outline').choice, 'relationship');
  put('선택.json', JSON.stringify({ relationship: '물건 주인과 빌리려는 동료', presentation: '손동작' }));
  assert.equal(run('outline').choice, 'conflict');
  put('선택.json', JSON.stringify({ relationship: '물건 주인과 빌리려는 동료', conflict: '허락 없이 도구를 가져간다', presentation: '손동작' }));
  assert.equal(run('outline').state, '이야깃줄 작성');
  put('이야깃줄.md', '주인이 동료에게 대여를 거절하고 도구를 돌려받는다.');
  const withoutPerformance = run('outline');
  assert.equal(withoutPerformance.selected.performance, undefined);
  const selection = {
    ...withoutPerformance.selected,
    performance: { moment: '대여를 거절한 직후', visible: '손을 편 채 시선을 유지한다' },
  };
  put('선택.json', JSON.stringify(selection));
  const { outlineId, draftFolder } = run('outline');
  assert.notEqual(outlineId, withoutPerformance.outlineId);
  const draft = join(project, draftFolder);
  mkdirSync(draft);
  writeFileSync(join(draft, '촬영대본.md'), '도구를 내려놓으며 반환한다.');
  writeFileSync(join(draft, '회차장부.md'), '사용 권한이 주인에게 돌아간다.');
  writeFileSync(join(draft, '컷패킷.md'), 'S1에서 도구와 두 인물을 보여 준다.');
  assert.equal(run('review').state, '이야깃줄 승인 대기');
  assert.equal(run('outline', '--approve-outline', outlineId).state, '이야깃줄 승인');
  assert.equal(run('script').state, '촬영대본과 장부 준비');
  assert.equal(run('shots').state, '컷패킷 준비');

  for (const name of ['brief', 'episode']) {
    copyFileSync(new URL(`../skills/korean-writers-room/production/${name}.example.json`, import.meta.url), join(draft, name + '.json'));
  }
  const soundSheet = join(draft, 'episode.sound-edit.json');
  copyFileSync(new URL('../skills/korean-writers-room/production/episode.sound-edit.example.json', import.meta.url), soundSheet);
  mkdirSync(join(project, 'images'));
  writeFileSync(join(project, 'images', 'mRef.png'), Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a/2kAAAAASUVORK5CYII=', 'base64'));
  writeFileSync(join(project, 'images', 'box.png'), 'invalid png');
  const result = run('review', '--browser-input', '--session-images');
  assert.equal(result.state, '사람 검수 대기');
  assert.equal(result.externalSpend, 0);
  assert.equal(result.plan.provider, null);
  assert.equal(result.plan.requests.length, 8);
  assert.deepEqual(result.soundEdit, { beats: 8, cues: 7, defaultMode: 'dry' });
  assert.deepEqual(result.selected.performance, selection.performance);
  assert.match(result.student.next, /대여를 거절한 직후/);
  const refs = result.plan.requests[0].references;
  assert.equal(refs.find(ref => ref.id === 'mRef').status, '참조 이미지 있음');
  assert.equal(refs.find(ref => ref.id === 'box').status, '참조 이미지 필요');
  assert.equal(result.plan.requests[1].exit.box, result.plan.requests[2].entry.box);
  assert.equal(result.plan.requests[1].lines[0].start, 0.4);
  assert.equal(existsSync(join(project, 'progress.json')), false);
  assert.equal(existsSync(join(project, 'production')), false);
  const invalid = JSON.parse(readFileSync(soundSheet, 'utf8'));
  invalid.cues.find(cue => cue.type === 'music').end = 27.1;
  writeFileSync(soundSheet, JSON.stringify(invalid));
  assert.throws(() => run('shots'), /보호 구간과 겹칩니다/);
  put('이야깃줄.md', '선택을 바꾼 새 이야기판.');
  assert.equal(run('review').state, '이야깃줄 승인 대기');
  assert.throws(() => run('review', '--approve-outline', outlineId), /현재 이야기판의 승인 ID/);
  const revised = run('outline');
  assert.notEqual(revised.draftFolder, draftFolder);
  assert.equal(run('review', '--approve-outline', revised.outlineId).state, '촬영대본과 장부 작성');
});
