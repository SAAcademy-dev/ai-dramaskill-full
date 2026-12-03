import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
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
  assert.deepEqual(cards.map(c => [c.shots, c.seconds, c.length]), [[2, 8, 8], [2, 5.04, 8], [1, 1.5, 8]]);
  assert.match(cards[0].prompt, /콘티 컷 01 · 0~4초.*장부부터 확인해 주세요.*시선이 내려가면.*콘티 컷 02 · 4~8초.*어제 빠진 영수증/);
  assert.match(cards[1].prompt, /콘티 컷 03 · 0~2.51초.*정민이.*제가 찾아볼게요.*콘티 컷 04 · 2.51~5.04초.*봉투를 뒤집어.*대사 없음/);
  assert.match(cards[2].prompt, /콘티 컷 05 · 0~1.5초.*서영이.*거기 있었네요/);
  assert.ok(cards.every(card => pack.flow.markdown.includes(card.prompt)));
  assert.match(pack.flow.markdown, /생성 길이 8초 · 편집에 쓸 길이 5.04초/);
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
  const advance = (code = 0, ...args) => {
    const run = spawnSync(process.execPath, [join(root, 'scripts/produce.mjs'), project, '--browser-input', ...args], {
      encoding: 'utf8', env: { ...process.env, CHARACTER_REFS_CONFIG: path('image-config.json') },
    });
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
  writeFileSync(path('제작요청.md'), '경로: Google Flow\n제작 범위: 대본만');
  assert.equal(advance().stage, '대본 완료');
  writeFileSync(path('제작요청.md'), '경로: 직접 생성(Seedance)');
  copyFileSync(join(root, 'skills/novel-staging/examples/나루터-staging.json'), path('staging.json'));
  const boardStep = advance();
  assert.equal(boardStep.file, 'storyboard.json');
  assert.ok(boardStep.next.includes(promptFor('novel-storyboard')));
  assert.match(boardStep.next, /editCue/);
  const board = JSON.parse(readFileSync(join(root, 'skills/novel-storyboard/examples/나루터-storyboard.json'), 'utf8'));
  const opening = '여행가방을 품에 안는 행동이 읽히면 강가에서 길을 막는 사람에게 연결한다.';
  board.episodes[0].segments[0].cuts[0].editCue = opening;
  writeFileSync(path('storyboard.json'), JSON.stringify(board));
  const pending = advance(0, '--session-images');
  assert.equal(pending.stage, '참조 이미지');
  for (const file of ['production/flow/flow.md', 'production/higgsfield/script.txt']) {
    assert.ok(readFileSync(path(file), 'utf8').includes(opening), file + '에 콘티의 전환 지시를 보존한다.');
  }
  assert.ok(pending.done.some(file => file.endsWith('seedance.md')));
  assert.equal(pending.route, 'other');
  assert.equal(pending.actor, 'agent');
  assert.match(pending.next, /세션에 연결된 이미지 생성 도구/);
  assert.ok(pending.images.some(image => image.kind === '장소'));
  for (const file of [...ROUTE_FILES.flow, ...ROUTE_FILES.higgsfield]) assert.ok(existsSync(path(file)), file);
  for (const route of ['Google Flow', 'Higgsfield']) {
    writeFileSync(path('제작요청.md'), '경로: ' + route);
    const step = advance();
    assert.equal(step.stage, '참조 이미지');
    if (route === 'Google Flow') {
      assert.deepEqual(step.images, pending.actors);
    } else {
      const episodeImages = JSON.parse(readFileSync(path('production/higgsfield/handoff.json'), 'utf8')).images.map(path);
      assert.deepEqual(new Set(step.images.map(i => i.file)), new Set(episodeImages));
      assert.ok(step.images.some(i => i.name === '나루터 잔교'));
      assert.ok(!step.images.some(i => i.name === '반대편 갈대 해변'));
    }
  }
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n참조 이미지: 서비스에서 준비');
  assert.equal(advance().stage, '참조 이미지', '서비스에서 준비할 사진도 실제 파일이 필요하다');
  for (const [scope, expected] of [['자료만', '넘김 자료'], ['프롬프트만', '넘김 자료'], ['입력만', '참조 이미지']]) {
    writeFileSync(path('제작요청.md'), '경로: Google Flow\r\n- **제작 범위**: ' + scope);
    assert.equal(advance(0, '--image-model', 'custom:unused').stage, expected, '제한된 요청에서 모델을 호출하지 않는다');
  }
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
  const remaining = advance();
  assert.deepEqual(remaining.actors, [], '기존 배우 사진을 재사용한다');
  const location = remaining.images.find(image => image.kind === '장소');
  assert.ok(location, '빠진 장소 이미지부터 이어간다');
  writeFileSync(path('image-config.json'), JSON.stringify({ models: { custom: {
    fixture: { cmd: 'ffmpeg -v error -f lavfi -i color=red:s=32x32 -frames:v 1 {out}' },
  } } }));
  assert.equal(advance(0, '--image-model', 'custom:fixture').stage, '영상 생성');
  const actorPng = readFileSync(path('sample.png'));
  assert.ok(pending.actors.every(image => readFileSync(image.file).equals(actorPng)), '생성 명령이 기존 배우 사진을 유지한다');
  assert.ok(remaining.images.every(image => !readFileSync(image.file).equals(actorPng)), '모델 어댑터가 빠진 장소·소품 PNG를 생성했다');
  assert.ok(readFileSync(path('production/higgsfield/cast-world.md'), 'utf8').includes(location.file.split(/[\\/]/).pop()));
  writeFileSync(path('제작요청.md'), '경로: Google Flow\n제작 범위: 참조 이미지까지');
  const otherPhotos = advance();
  assert.equal(otherPhotos.stage, '참조 이미지');
  assert.deepEqual(otherPhotos.images.map(i => i.file), pending.images.filter(i => !existsSync(i.file)).map(i => i.file));
  assert.equal(advance(0, '--image-model', 'custom:fixture').stage, '넘김 자료');
  const cuts = board.episodes[0].segments.flatMap(seg => seg.cuts);
  const total = cuts.reduce((sum, cut) => sum + cut.seconds, 0);
  ffmpeg(['-f', 'lavfi', '-i', `color=s=32x32:r=24:d=${total}`, path('final.mp4')]);
  const savedBoard = readFileSync(path('storyboard.json'));
  rmSync(path('storyboard.json'));
  writeFileSync(path('제작요청.md'), '경로: Higgsfield');
  assert.equal(advance().stage, '콘티 대조 준비', '외부 합본도 기존 제작 대본과 함께 받으면 콘티를 대조한다');
  writeFileSync(path('storyboard.json'), savedBoard);
  for (const route of ['Google Flow', 'Higgsfield']) {
    rmSync(path('합본기록.json'), { force: true }); // 두 서비스에서 각각 처음 받은 회차를 대조한다.
    writeFileSync(path('제작요청.md'), '경로: ' + route);
    assert.match(advance().next, /오디오 트랙이 없습니다/);
  }
  rmSync(path('final.mp4'));
  writeFileSync(path('제작요청.md'), '경로: 직접 생성(Seedance)');
  const first = advance();
  assert.equal(first.stage, '영상 생성');
  assert.equal(first.number, 1);
  assert.ok(first.attachments.every(file => existsSync(path(file))));
  writeFileSync(path(first.job), '테스트 요청 1');
  assert.equal(advance().stage, '영상 수신');
  writeFileSync(path(first.clip), '손상된 클립');
  assert.equal(advance(1).stage, '수정 필요');
  const sampleClip = (destination, seconds, color = 'blue') => {
    const sample = path(`sample-${seconds}-${color}.mp4`);
    if (!existsSync(sample)) ffmpeg(['-f', 'lavfi', '-i', `color=${color}:s=32x32:r=24:d=${seconds}`,
      '-f', 'lavfi', '-i', `sine=duration=${seconds}`, sample]);
    copyFileSync(sample, destination);
  };
  const manifest = JSON.parse(readFileSync(path('production/seedance-manifest.json')));
  sampleClip(path(first.clip), manifest[0].seconds);
  const second = advance();
  assert.equal(second.number, 2);
  for (const scene of manifest.slice(1)) sampleClip(path(`clips/${scene.segment}.mp4`), scene.seconds);
  const review = advance();
  assert.equal(review.file, 'final.mp4');
  assert.equal(review.stage, '검수 대기');
  assert.ok(Math.abs(review.duration - total) < 1 / 24);
  assert.deepEqual(review.pacingCues[0], { episode: 1, cut: 1, editCue: opening });
  assert.match(review.checks.pacing, /pacingCues.*실제 시각/);
  assert.match(review.checks.sound, /자막.*화면 중앙.*지정/);

  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- **경로**: Google Flow\n');
  rmSync(path('final.mp4'));
  const flow = advance();
  assert.equal(flow.stage, '영상 생성');
  assert.equal(flow.actor, 'agent');
  assert.equal(flow.skill, 'drama-browser-input');
  assert.match(flow.destination, /https:\/\/flow\.google\.com.*Video.*01번/);
  assert.ok(readFileSync(path('production/flow/flow.md'), 'utf8').includes(flow.destination));
  assert.deepEqual(flow.handoff, ROUTE_FILES.flow);
  const { cards } = flow;
  const exported = JSON.parse(readFileSync(path('production/flow/flow-manifest.json')));
  assert.deepEqual(cards.map(c => c.prompt), exported.map(c => c.prompt));
  assert.ok(cards.length > 1 && cards.every(c => !c.submitted && c.ingredients.every(img => existsSync(path(img.file)))));
  assert.equal(new Set(cards.map(c => c.clip)).size, cards.length);
  const recordFlow = card => writeFileSync(path(card.job), JSON.stringify({ ...card.expected,
    projectUrl: 'https://flow.google.com/project/fixture', requestId: 'fixture-' + card.number }));
  recordFlow(cards[1]);
  const mixed = advance();
  assert.equal(mixed.stage, '영상 생성');
  assert.deepEqual(mixed.cards.filter(c => c.submitted).map(c => c.clip), [cards[1].clip]);
  sampleClip(path(cards[0].clip), cards[0].seconds);
  for (const card of cards.slice(2)) recordFlow(card);
  const receiving = advance();
  assert.equal(receiving.stage, '영상 수신');
  assert.deepEqual(receiving.cards.map(c => c.clip), cards.slice(1).map(c => c.clip));
  const short = path('short.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=32x32:r=24:d=0.25', short]);
  for (const card of cards.slice(1)) copyFileSync(short, path(card.clip));
  const incomplete = advance();
  assert.equal(incomplete.stage, '클립 편집');
  assert.equal(incomplete.edits.length, 30);
  assert.equal(incomplete.edits.filter(edit => edit.audioIssue).length, 19);
  assert.ok(!existsSync(path('final.mp4')));
  ffmpeg(['-f', 'lavfi', '-i', 'color=red:s=32x32:r=24:d=10.5', '-f', 'lavfi', '-i', 'anullsrc=d=10.5', path('final.mp4')]);
  const external = advance();
  assert.deepEqual([external.plannedDuration, external.duration, external.stage], [119, 10.5, '수정 필요']);
  writeFileSync(path('최종검수.json'), JSON.stringify({ id: external.id, transitions: [], noTransitionReason: '미확인',
    ...Object.fromEntries(Object.keys(external.checks).map(key => [key, { status: '확인', note: '미확인' }])) }));
  assert.equal(advance().stage, '수정 필요');
  rmSync(path('final.mp4'));
  rmSync(path('최종검수.json'));
  for (const card of cards.slice(1)) {
    const shots = card.sourceCuts.map(n => {
      const shot = path(`clips/test-cut-${n}.mp4`);
      sampleClip(shot, cuts[n - 1].seconds, n % 2 ? 'blue' : 'red');
      return shot;
    });
    if (shots.length === 1) copyFileSync(shots[0], path(card.clip));
    else {
      const grouped = path(`clips/test-card-${card.number}.mp4`);
      execFileSync(process.execPath, [join(root, 'scripts/join-clips.mjs'), grouped, ...shots]);
      copyFileSync(grouped, path(card.clip));
    }
  }
  const dialogue = cards.find(card => card.sourceCuts.includes(3));
  const withSound = readFileSync(path(dialogue.clip));
  ffmpeg(['-y', '-f', 'lavfi', '-i', `color=blue:s=32x32:r=24:d=${dialogue.seconds}`,
    '-f', 'lavfi', '-i', `anullsrc=d=${dialogue.seconds}`, path(dialogue.clip)]);
  const silent = advance();
  assert.equal(silent.stage, '클립 편집');
  assert.deepEqual(silent.edits.map(edit => edit.card), [dialogue.expected.unit]);
  assert.match(silent.edits[0].audioIssue, /3번 대사 컷.*무음/);
  assert.ok(!existsSync(path('final.mp4')));
  writeFileSync(path(dialogue.clip), withSound);
  const firstCard = cards[0];
  const id = 'E01-01';
  const rangesFile = path('clips/flow/편집구간.json');
  const longClip = path(firstCard.clip);
  const rawSeconds = firstCard.seconds + 1;
  ffmpeg(['-y', '-f', 'lavfi', '-i', `color=black:s=32x32:r=24:d=${rawSeconds}`, longClip]);
  const originalBytes = readFileSync(longClip);
  const editing = advance();
  assert.equal(editing.stage, '클립 편집');
  assert.equal(editing.actor, 'agent');
  assert.equal(editing.edits.length, 1);
  assert.deepEqual([editing.edits[0].card, editing.edits[0].plannedSeconds], [id, firstCard.seconds]);
  assert.ok(!existsSync(path('final.mp4')), '긴 생성 원본을 임의로 자르거나 그대로 합치지 않는다');
  writeFileSync(rangesFile, JSON.stringify({ [id]: { sourceIn: 1, sourceOut: rawSeconds + 2 } }));
  assert.match(advance().edits[0].reason, /원본 안의 시작/);
  writeFileSync(rangesFile, JSON.stringify({ [id]: { sourceIn: 1, sourceOut: rawSeconds } }));
  const selected = advance();
  assert.equal(selected.stage, '검수 대기');
  assert.ok(Math.abs(selected.duration - total) < 1 / 24);
  assert.deepEqual(readFileSync(longClip), originalBytes, '승인한 구간을 합칠 때 생성 원본을 보존한다');
  rmSync(path('final.mp4'));
  rmSync(rangesFile);
  sampleClip(longClip, firstCard.seconds);
  const joined = advance();
  assert.equal(joined.stage, '검수 대기');
  assert.equal(joined.actor, 'agent');
  assert.equal(joined.file, 'final.mp4');
  assert.ok(Math.abs(joined.duration - total) < 1 / 24, '모든 카드가 콘티 분량으로 합본에 들어간다');
  let elapsed = 0;
  const notes = {
    id: joined.id,
    transitions: cuts.slice(1).map((_, i) => {
      elapsed += cuts[i].seconds;
      return { label: '콘티 컷 ' + (i + 2), at: elapsed };
    }),
    scenes: { status: '확인', note: '각 컷이 콘티 순서대로 파랑·빨강으로 바뀐다.' },
    picture: { status: '확인', note: '색면의 실제 전환 프레임을 확인했다.' },
    pacing: { status: '확인', note: '색면마다 콘티에 지정한 시간 동안 유지된다.' },
    sound: { status: '확인', note: '합성 시험음만 들리고 화자와 발화는 미확인' },
  };
  writeFileSync(path('최종검수.json'), JSON.stringify(notes));
  const boundaries = advance();
  assert.deepEqual(boundaries.transitionEvidence.map(pair => pair.after.frame), notes.transitions.map(mark => mark.at * 24));
  notes.확인한전환ID = boundaries.transitionSetId;
  assert.ok(notes.확인한전환ID);
  writeFileSync(path('최종검수.json'), JSON.stringify(notes));
  const unheard = advance();
  assert.equal(unheard.stage, '검수 대기');
  assert.equal(unheard.actor, 'user');
  assert.ok(unheard.playback.lines.length);
  assert.match(unheard.next, /배 탑니다/);

  const modified = new Date(Date.now() + 5000);
  utimesSync(path(cards[0].clip), modified, modified);
  assert.equal(advance().id, joined.id, '같은 바이트의 수정 시각만 바뀌면 같은 검수 대상이다');
  sampleClip(longClip, firstCard.seconds, 'green');
  const oldTime = new Date(0);
  utimesSync(longClip, oldTime, oldTime);
  assert.equal(advance().stage, '검수 대상 확인', '과거 수정 시각을 보존한 원본 교체를 찾는다');
  rmSync(longClip);
  assert.ok(advance().changed.includes(cards[0].clip), '합본에 쓰인 클립의 유실을 찾는다');
  sampleClip(longClip, firstCard.seconds);
  assert.equal(advance().id, joined.id);

  sampleClip(path('service-export.mp4'), total, 'yellow');
  rmSync(path('final.mp4'));
  writeFileSync(path('제작요청.md'), '경로: 힉스필드\n');
  const hf = advance();
  assert.equal(hf.stage, '영상 생성');
  assert.equal(hf.route, 'higgsfield');
  assert.equal(hf.skill, 'drama-browser-input');
  assert.equal(hf.upload, 'production/higgsfield/script.txt');
  assert.match(hf.destination, /https:\/\/higgsfield\.ai\/short-drama.*Upload your script/);
  assert.ok(readFileSync(path('production/higgsfield/README.md'), 'utf8').includes(hf.destination));
  writeFileSync(path(hf.job), JSON.stringify({ ...hf.receiptExpected, projectUrl: 'https://higgsfield.ai/short-drama/project/test-1',
    requestId: 'test-1', lastStage: 'ready' }));
  const resumed = advance();
  assert.equal(resumed.stage, '영상 수신');
  assert.equal(resumed.job, hf.job);
  writeFileSync(path('제작요청.md'), '경로: 힉스필드\n받은 영상: service-export.mp4');
  const delivery = advance();
  assert.equal(delivery.stage, '회차 대조');
  writeFileSync(path(delivery.file), JSON.stringify(delivery.confirmation));
  assert.equal(advance().stage, '검수 대기');
  rmSync(path(hf.file));
  rmSync(path(hf.job));
  const uploadPath = path('production/higgsfield/script.txt');
  const upload = readFileSync(uploadPath, 'utf8');
  const script = JSON.parse(readFileSync(path('script.json')));
  let cursor = 0;
  for (const episode of script.episodes.filter(e => e.ep === hf.episode)) {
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
  const choose = advance();
  assert.equal(choose.stage, '대본 선택');
  assert.match(choose.next, /script\.generated\.txt/);
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n업로드 대본: script.generated.txt');
  assert.equal(advance().upload, 'production/higgsfield/script.generated.txt');
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n제작 범위: 입력만');
  assert.equal(advance().stage, '대본 선택');
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n제작 범위: 입력만\n업로드 대본: script.txt');
  const input = advance();
  assert.equal(input.stage, '화면 입력');
  assert.equal(input.upload, hf.upload);
  assert.deepEqual(readFileSync(uploadPath), edited);
  assert.equal(readFileSync(path('production/higgsfield/script.generated.txt'), 'utf8'), upload);
  rmSync(path('outline.json'));
  assert.match(advance().destination, /higgsfield\.ai\/short-drama.*Upload your script/, '경로 선택 직후에도 입력 위치를 미리 안내한다');
});
