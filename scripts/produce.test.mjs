import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const ROUTE_FILES = {
  flow: ['production/대본과-콘티.txt', 'production/flow/flow.md'],
  higgsfield: ['production/higgsfield/README.md', 'production/higgsfield/script.txt', 'production/higgsfield/cast-world.md', 'production/higgsfield/checklist.md'],
};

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
  const first0 = advance();
  assert.equal(first0.stage, '경로 선택', '작업 전에 Flow·Higgsfield 중 어느 경로인지 먼저 묻는다');
  assert.ok(first0.next.includes('Google Flow로 만들까요, Higgsfield로 만들까요?'));
  for (const request of ['경로: 미정', '경로: Google Flow / Higgsfield', '경로:\n영상: Higgsfield']) {
    writeFileSync(path('제작요청.md'), request);
    assert.equal(advance().stage, '경로 선택');
  }
  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- 경로: 직접 생성(Seedance)\n');
  assert.equal(advance().file, 'source.txt');
  writeFileSync(path('source.txt'), '나루터 두 자리');
  const outlineStep = advance();
  assert.equal(outlineStep.file, 'outline.json');
  assert.match(outlineStep.next, /첫 행동.*갈등/);
  for (const name of ['outline', 'cast', 'art']) {
    copyFileSync(join(root, 'skills/novel-storyboard/references/test-fixtures/upstream', `나루터-${name}.json`), path(name + '.json'));
  }
  const promptFor = skill => readFileSync(join(root, 'skills', skill, 'references/generation-prompt.md'), 'utf8').trim();
  const scriptStep = advance();
  assert.equal(scriptStep.file, 'script.json');
  assert.ok(scriptStep.next.includes(promptFor('novel-script')));
  copyFileSync(join(root, 'skills/novel-storyboard/references/test-fixtures/upstream/나루터-script.json'), path('script.json'));
  const afterScript = advance();
  assert.equal(afterScript.actor, 'agent');
  assert.equal(afterScript.file, 'staging.json');
  assert.equal(afterScript.announcement, '완료한 작업 · 대본 정리 / 다음 작업 · 장면별 인물 배치와 동선 정리');
  copyFileSync(join(root, 'skills/novel-staging/examples/나루터-staging.json'), path('staging.json'));
  const boardStep = advance();
  assert.equal(boardStep.file, 'storyboard.json');
  assert.ok(boardStep.next.includes(promptFor('novel-storyboard')));
  assert.match(boardStep.next, /editCue/);
  const board = JSON.parse(readFileSync(join(root, 'skills/novel-storyboard/examples/나루터-storyboard.json'), 'utf8'));
  const opening = '여행가방을 품에 안는 행동이 읽히면 강가에서 길을 막는 사람에게 연결한다.';
  board.episodes[0].segments[0].cuts[0].editCue = opening;
  writeFileSync(path('storyboard.json'), JSON.stringify(board));
  const pending = advance();
  assert.equal(pending.stage, '참조 이미지');
  for (const file of ['production/flow/flow.md', 'production/higgsfield/script.txt']) {
    assert.ok(readFileSync(path(file), 'utf8').includes(opening), file + '에 콘티의 전환 지시를 보존한다.');
  }
  assert.ok(pending.done.some(file => file.endsWith('seedance.md')));
  assert.equal(pending.route, 'other');
  assert.ok(pending.next.startsWith('선택한 이미지 도구로 남은 기준 이미지'), '직접 생성 경로는 기준 이미지를 모두 만든다');
  for (const file of [...ROUTE_FILES.flow, ...ROUTE_FILES.higgsfield]) assert.ok(existsSync(path(file)), `${file} 넘김 자료`);
  writeFileSync(path('제작요청.md'), '경로: Google Flow\n');
  const flowImages = advance();
  assert.match(flowImages.next, /https:\/\/flow\.google\.com.*Image/);
  assert.equal(flowImages.stage, '참조 이미지');
  assert.deepEqual(flowImages.images, flowImages.actors);
  assert.deepEqual(flowImages.handoff, ROUTE_FILES.flow);
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n');
  assert.equal(advance().stage, '넘김 자료');
  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- 경로: 직접 생성(Seedance)\n');
  assert.ok(pending.actors.every(image => image.kind === '인물') && pending.actors.length <= pending.images.length, '배우 사진만 따로');
  for (const file of ['production/대본과-콘티.txt', 'production/higgsfield/README.md', 'production/flow/flow.md', 'production/higgsfield/script.txt', 'production/higgsfield/cast-world.md', 'production/higgsfield/checklist.md']) {
    assert.ok(pending.done.includes(file) && existsSync(path(file)), `${file} 넘김 자료`);
  }
  mkdirSync(path('images'));
  const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=s=32x32', '-frames:v', '1', path('sample.png')]);
  for (const image of pending.actors) copyFileSync(path('sample.png'), image.file);
  writeFileSync(path('제작요청.md'), '경로: Google Flow');
  assert.equal(advance().stage, '넘김 자료');
  ffmpeg(['-f', 'lavfi', '-i', 'color=s=32x32:d=0.25', path('final.mp4')]);
  for (const route of ['Google Flow', 'Higgsfield']) {
    writeFileSync(path('제작요청.md'), '경로: ' + route);
    assert.match(advance().next, /오디오 트랙이 없습니다/);
  }
  rmSync(path('final.mp4'));
  writeFileSync(path('제작요청.md'), '경로: 직접 생성(Seedance)');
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
  const review = advance();
  assert.equal(review.file, 'final.mp4');
  assert.equal(review.stage, '검수 대기');
  assert.deepEqual(review.pacingCues[0], { episode: 1, cut: 1, editCue: opening });
  assert.match(review.checks.pacing, /pacingCues.*실제 시각/);
  assert.match(review.checks.sound, /자막.*화면 중앙.*지정/);

  // 경로가 Google Flow면 모든 사진이 있어도 Seedance 클립 생성 대신 넘김 자료 단계에서 멈춘다
  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- **경로**: Google Flow\n');
  rmSync(path('final.mp4'));
  const flow = advance();
  assert.equal(flow.stage, '넘김 자료');
  assert.equal(flow.route, 'flow');
  assert.match(flow.next, /https:\/\/flow\.google\.com.*Video.*01번/);
  assert.ok(readFileSync(path('production/flow/flow.md'), 'utf8').includes(flow.next));
  assert.deepEqual(flow.handoff, ['production/대본과-콘티.txt', 'production/flow/flow.md']);
  writeFileSync(path('제작요청.md'), '경로: 힉스필드\n');
  const hf = advance();
  assert.equal(hf.route, 'higgsfield', '한글 표기도 알아본다');
  assert.match(hf.next, /https:\/\/higgsfield\.ai\/short-drama.*Upload your script.*script\.txt/);
  assert.ok(readFileSync(path('production/higgsfield/README.md'), 'utf8').includes(hf.next));
  const uploadPath = path('production/higgsfield/script.txt');
  const upload = readFileSync(uploadPath, 'utf8');
  const script = JSON.parse(readFileSync(path('script.json')));
  let cursor = 0;
  for (const episode of script.episodes) {
    for (const scene of episode.scenes) {
      for (const beat of scene.flow) {
        const text = beat.line ?? beat.action;
        const pos = upload.indexOf(text, cursor);
        assert.ok(pos >= cursor, `대본 순서대로 포함: ${text}`);
        cursor = pos + text.length;
      }
    }
  }
  assert.ok(!existsSync(path('production/higgsfield/script.generated.txt')));
  const edited = Buffer.from('\uFEFF수강생이 수정한 대본\r\n');
  writeFileSync(uploadPath, edited);
  assert.match(advance().next, /script\.generated\.txt/);
  assert.deepEqual(readFileSync(uploadPath), edited);
  assert.equal(readFileSync(path('production/higgsfield/script.generated.txt'), 'utf8'), upload);
  rmSync(path('outline.json'));
  assert.equal(advance().destination, hf.next, '경로 선택 직후에도 입력 위치를 미리 안내한다');
});
