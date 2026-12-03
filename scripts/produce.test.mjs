import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { commonSheet, courseCuts, handoffFiles } from '../skills/novel-storyboard/scripts/handoff.mjs';

const ROUTE_FILES = {
  flow: ['production/대본과-콘티.txt', 'production/flow/flow.md'],
  higgsfield: ['production/higgsfield/README.md', 'production/higgsfield/script.txt', 'production/higgsfield/cast-world.md', 'production/higgsfield/checklist.md'],
};

test('두 서비스에 콘티의 컷 경계와 화자 순서가 전달된다', () => {
  const flow = [
    { speaker: 'A', line: '문을 잠그기 전에 장부부터 확인해 주세요.' },
    { speaker: 'A', line: '어제 빠진 영수증도 그 안에 있을 거예요.' },
    { speaker: 'B', line: '제가 찾아볼게요.' },
    { action: '봉투를 뒤집어 영수증을 꺼낸다.' },
    { speaker: 'A', line: '거기 있었네요.' },
  ];
  const script = { episodes: [{ ep: 1, scenes: [{ flow }] }] };
  const cuts = [4, 4, 2.51, 2.53, 1.5].map((seconds, index) => ({
    seconds, beats: [index + 1, index + 1], characters: ['A', 'B'],
    title: `장부 확인 ${index + 1}`, action: flow[index].action || '장부를 본다.',
  }));
  cuts[0].editCue = '시선이 내려가면 장부 너머로 화자를 다시 잡는다.';
  const board = { source: '사라진 영수증', episodes: [{ ep: 1, segments: [{ id: 'E01-01', sceneIndex: 1, cuts }] }] };
  const names = { char: id => id === 'A' ? '서영' : '정민', scene: () => '가게', prop: id => id };
  const pack = handoffFiles(board, script, { names });
  const cards = pack.flow.cards;
  assert.deepEqual(cards.map(c => [c.shots, c.seconds, c.length]), [[2, 8, 8], [2, 5.04, 6], [1, 1.5, 4]]);
  assert.match(cards[0].prompt, /콘티 컷 01 · 0~4초.*장부부터 확인해 주세요.*시선이 내려가면.*콘티 컷 02 · 4~8초.*어제 빠진 영수증/);
  assert.match(cards[1].prompt, /콘티 컷 03 · 0~2.51초.*정민이.*제가 찾아볼게요.*콘티 컷 04 · 2.51~5.04초.*봉투를 뒤집어.*대사 없음/);
  assert.match(cards[2].prompt, /콘티 컷 05 · 0~1.5초.*서영이.*거기 있었네요/);
  assert.ok(cards.every(card => pack.flow.markdown.includes(card.prompt)));
  assert.match(pack.flow.markdown, /생성 길이 6초 · 편집에 쓸 길이 5.04초/);
  for (const output of [cards.map(c => c.prompt).join(' '), pack.higgsfield.script]) {
    let cursor = 0;
    for (const beat of flow) {
      const text = beat.line ?? beat.action;
      const pos = output.indexOf(text, cursor);
      assert.ok(pos >= cursor, text);
      if (beat.line) assert.equal(output.split(text).length, 2, '대사는 배정한 위치에 한 번만 나온다.');
      cursor = pos + text.length;
    }
  }
  assert.match(pack.higgsfield.script, /콘티 컷 03 · 8~10.51초[^\n]*\n화자 순서 · 정민/);
  assert.match(pack.higgsfield.script, /콘티 컷 04 · 10.51~13.04초[^\n]*\n대사 없음/);
  assert.match(pack.higgsfield.script, /콘티 컷 05 · 13.04~14.54초[^\n]*\n화자 순서 · 서영/);
  assert.match(pack.higgsfield.checklist, /컷 04 · 2.53초.*대사 없이 행동만/);
  const common = pack.files.find(file => file.path === '대본과-콘티.txt').content;
  assert.equal(commonSheet(board, courseCuts(board, script, names), { names }), common);
  const rows = common.split('\n').filter(row => row.startsWith('콘티 컷 '));
  assert.equal(rows.length, 5);
  assert.match(rows[1], /컷 02 · 4~8초 \(4초\).*장부를 본다.*서영 “어제 빠진 영수증/);
  assert.match(rows[3], /컷 04 · 10.51~13.04초 \(2.53초\).*봉투를 뒤집어.*대사 없음/);
});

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
  const higgsfieldHandoff = advance();
  assert.equal(higgsfieldHandoff.stage, '넘김 자료');
  assert.deepEqual(higgsfieldHandoff.actors, flowImages.actors, 'Higgsfield에 올릴 누락 배우 사진도 안내한다');
  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- 경로: 직접 생성(Seedance)\n');
  assert.ok(pending.actors.every(image => image.kind === '인물') && pending.actors.length <= pending.images.length, '배우 사진만 따로');
  for (const file of ['production/대본과-콘티.txt', 'production/higgsfield/README.md', 'production/flow/flow.md', 'production/higgsfield/script.txt', 'production/higgsfield/cast-world.md', 'production/higgsfield/checklist.md']) {
    assert.ok(pending.done.includes(file) && existsSync(path(file)), `${file} 넘김 자료`);
  }
  mkdirSync(path('images'));
  const ffmpeg = args => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  ffmpeg(['-f', 'lavfi', '-i', 'color=s=32x32', '-frames:v', '1', path('sample.png')]);
  for (const image of pending.actors) copyFileSync(path('sample.png'), image.file);
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n');
  assert.deepEqual(advance().actors, [], '기존 배우 사진이 있으면 새로 만들지 않는다');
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
