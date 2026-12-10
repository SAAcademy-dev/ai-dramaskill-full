import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { commonSheet, courseCuts, handoffFiles } from '../skills/novel-storyboard/scripts/handoff.mjs';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

test('기본 넘김 자료에 콘티의 컷 경계와 화자 순서가 전달된다', () => {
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
  cuts[0].sfx = '펜이 바닥에 떨어지는 소리';
  cuts[0].editCue = '시선이 내려가면 장부 너머로 화자를 다시 잡는다.';
  const board = { source: '사라진 영수증', episodes: [{ ep: 1, segments: [{ id: 'E01-01', sceneIndex: 1, cuts }] }] };
  const names = { char: id => id === 'A' ? '서영' : '정민', scene: () => '가게', prop: id => id };
  const pack = handoffFiles(board, script, { names });
  assert.equal(pack.flow, null);
  assert.ok(!pack.files.some(file => file.path.startsWith('flow/')));
  assert.throws(() => handoffFiles(board, script, { names, protocol: 'flow' }), /Higgsfield/);
  let cursor = 0;
  for (const beat of flow) {
    const text = beat.line ?? beat.action;
    const pos = pack.higgsfield.script.indexOf(text, cursor);
    assert.ok(pos >= cursor, text);
    if (beat.line) assert.equal(pack.higgsfield.script.split(text).length, 2, '대사는 배정한 위치에 한 번만 나온다.');
    cursor = pos + text.length;
  }
  assert.match(pack.higgsfield.script, /콘티 컷 03 · 8~10.51초[^\n]*\n화자 순서 · 정민/);
  assert.match(pack.higgsfield.script, /콘티 컷 04 · 10.51~13.04초[^\n]*\n대사 없음/);
  assert.match(pack.higgsfield.script, /콘티 컷 05 · 13.04~14.54초[^\n]*\n화자 순서 · 서영/);
  assert.match(pack.higgsfield.checklist, /컷 04 · 2.53초.*대사 없이 행동만/);
  const common = pack.files.find(file => file.path === '대본과-콘티.txt').content;
  assert.equal(commonSheet(board, courseCuts(board, script, names), { names }), common);
  const rows = common.split('\n').filter(row => row.startsWith('콘티 컷 '));
  assert.equal(rows.length, 5);
  assert.ok(rows[0].includes(cuts[0].sfx) && rows[0].includes(cuts[0].editCue));
  assert.match(rows[1], /컷 02 · 4~8초 \(4초\).*장부를 본다.*서영 “어제 빠진 영수증/);
  assert.match(rows[3], /컷 04 · 10.51~13.04초 \(2.53초\).*봉투를 뒤집어.*대사 없음/);
});

test('콘티 내보내기 명령은 수업 패키지와 직접 생성용 공통 자료를 구분하고 Flow 요청에서 파일을 만들지 않는다', t => {
  const root = fileURLToPath(new URL('../skills/novel-storyboard/', import.meta.url));
  const folder = mkdtempSync(join(tmpdir(), 'student-export-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const run = (protocol, directory) => spawnSync(process.execPath, [join(root, 'scripts/novel-storyboard.mjs'), 'export',
    join(root, 'examples/나루터-storyboard.json'), '--script', join(root, 'references/test-fixtures/upstream/나루터-script.json'),
    '--protocol', protocol, '--out', join(folder, directory)], { encoding: 'utf8' });
  for (const protocol of ['handoff', 'higgsfield', 'common']) {
    const output = run(protocol, protocol);
    assert.equal(output.status, 0, output.stderr);
    assert.ok(existsSync(join(folder, protocol, '대본과-콘티.txt')));
    assert.equal(existsSync(join(folder, protocol, 'higgsfield/script.txt')), protocol !== 'common');
    assert.ok(!existsSync(join(folder, protocol, 'flow')));
  }
  const rejected = run('flow', '기존 자료');
  assert.notEqual(rejected.status, 0);
  assert.match(rejected.stderr, /Higgsfield/);
  assert.ok(!existsSync(join(folder, '기존 자료')));
});

test('기존 회차의 교체 검토는 지정한 담당만 순서대로 호출하고 수신 뒤 다시 호출하지 않는다', t => {
  const project = mkdtempSync(join(tmpdir(), 'drama-followup-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('./produce.mjs', import.meta.url));
  const read = file => readFileSync(join(project, file), 'utf8');
  const write = (file, content) => {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), content);
  };
  const advance = (code = 0) => {
    const result = spawnSync(process.execPath, [cli, project], { encoding: 'utf8' });
    assert.equal(result.status, code, result.stdout + result.stderr);
    const progress = JSON.parse(result.stdout);
    assert.deepEqual(progress, JSON.parse(read('progress.json')));
    return progress;
  };
  const request = '경로: 직접 생성(Seedance)';
  const source = '확정 장면\n서영: 문을 잠가 주세요.';
  write('제작요청.md', request);
  write('source.txt', source);
  const approved = {};
  for (const role of ['writer', 'director', 'builder']) {
    const { task } = advance().crew;
    assert.equal(task.role, role);
    for (const file of task.outputs) {
      approved[file] = '확정 장면\n서영: 문을 잠가 주세요.';
      write(file, approved[file]);
    }
  }
  write('outline.json', '{}');
  write('storyboard.json', '{"episodes":[]}');
  assert.equal(advance().file, 'cast.json');

  const scope = '1화 4번 컷의 테이크 교체. 앞뒤 발화와 시선 보존.';
  const followup = `${request}\n담당 재검토: 감독, 구현`;
  const selected = 'clips/E01-04.mp4';
  write(selected, '선택 테이크 A');
  write('제작요청.md', `${followup}\n대상: 4번 컷`);
  assert.match(advance(1).next, /재검토 범위/, '대상 필드를 검토 범위로 해석하지 않는다.');
  write('제작요청.md', `${followup}\n재검토 범위: ${scope}\n재검토 파일: ${selected}`);
  const director = advance();
  assert.equal(director.stage, '담당 재검토');
  assert.equal(director.crew.task.role, 'director');
  assert.equal(director.crew.task.dispatch, 'followup_task');
  assert.ok(director.crew.task.reviewChecklist.some(check => check.includes('카메라')));
  assert.equal(director.crew.task.scope, scope);
  assert.ok(director.crew.task.inputs.includes('storyboard.json'));
  assert.ok(director.crew.task.inputs.some(file => file.endsWith('/연출설계.md')));
  assert.ok(director.crew.task.inputs.includes(selected));
  assert.deepEqual(advance().crew.task, director.crew.task, '같은 담당자에게 같은 검토를 인계한다.');
  const [directorReview] = director.crew.task.outputs;
  for (const verdict of ['미확인', '수정 필요']) {
    write(directorReview, `판정: ${verdict}\n4번 컷의 시선을 다시 확인해야 합니다.`);
    const blocked = advance();
    assert.equal(blocked.stage, '담당 재검토 대기');
    assert.deepEqual(blocked.crew.followup.waiting, { role: 'director', file: directorReview, verdict });
    assert.equal(blocked.crew.task, undefined);
  }
  write(directorReview, '판정: 확인\n\n  \n');
  const unsubstantiated = advance();
  assert.equal(unsubstantiated.stage, '담당 재검토 대기');
  assert.equal(unsubstantiated.crew.followup.waiting.verdict, '검토 근거 확인');
  assert.equal(unsubstantiated.crew.task, undefined);
  write(directorReview, '판정: 확인\n4번 컷의 시선과 원문 대사를 확인했습니다.');

  const { task: builder } = advance().crew;
  assert.equal(builder.role, 'builder');
  assert.equal(builder.dispatch, 'followup_task');
  assert.ok(builder.inputs.includes(directorReview));
  assert.ok(builder.inputs.some(file => file.endsWith('/클립표.md')));
  assert.deepEqual(builder.optionalOutputs, ['배역음성.json']);
  const [builderReview] = builder.outputs;
  write(builderReview, '판정: 확인\n4번 컷의 교체 데이터와 경계를 확인했습니다.');
  const resumed = advance();
  assert.equal(resumed.file, 'cast.json', '평소 제작 단계로 돌아간다.');
  assert.equal(resumed.crew.task, undefined);
  assert.deepEqual(resumed.crew.followup.files, [directorReview, builderReview]);
  const received = 'clips/E01-05.job.txt';
  write(received, '기존 접수 기록');
  write('clips/E01-05.mp4', '선택되지 않은 테이크');
  assert.equal(advance().crew.task, undefined);
  assert.equal(read(received), '기존 접수 기록');
  for (const [file, content] of Object.entries(approved)) assert.equal(read(file), content);

  write('source.txt', source.replace('잠가', '열어'));
  const updatedSource = advance().crew;
  assert.equal(updatedSource.task.role, 'director');
  assert.notEqual(updatedSource.followup.id, resumed.crew.followup.id);
  write('source.txt', source);
  assert.equal(advance().crew.task, undefined);

  write(directorReview, '판정: 확인\n4번 컷의 시선과 대사 및 보존할 말끝을 확인했습니다.');
  const refreshed = advance().crew;
  assert.equal(refreshed.task.role, 'builder');
  assert.notEqual(refreshed.task.outputs[0], builderReview);
  assert.equal(refreshed.followup.id, resumed.crew.followup.id);

  write(selected, '선택 테이크 B');
  const replacement = advance().crew;
  assert.equal(replacement.task.role, 'director');
  assert.notEqual(replacement.followup.id, resumed.crew.followup.id);

  write('제작요청.md', `${request}\n담당 재검토: 구현\n재검토 범위: 1화 5번 컷 음성만 확인`);
  const next = advance().crew;
  assert.equal(next.task.role, 'builder');
  assert.notEqual(next.followup.id, resumed.crew.followup.id);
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
  assert.equal(first0.route, 'higgsfield');
  assert.equal(first0.file, 'source.txt');
  for (const request of ['경로: 미정', '경로:\n영상: Higgsfield']) {
    writeFileSync(path('제작요청.md'), request);
    assert.equal(advance().route, 'higgsfield');
  }
  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- 경로: 직접 생성(Seedance)\n');
  assert.equal(advance().file, 'source.txt');
  writeFileSync(path('source.txt'), '나루터 두 자리');
  for (const role of ['writer', 'director', 'builder']) {
    const { crew } = advance();
    assert.equal(crew.task.role, role);
    assert.ok(crew.task.reviewChecklist.length > 0);
    if (role === 'builder') assert.deepEqual(crew.task.optionalOutputs, ['배역음성.json']);
    for (const file of crew.task.outputs) {
      mkdirSync(dirname(path(file)), { recursive: true });
      writeFileSync(path(file), '나루터 두 자리');
    }
  }
  const outlineStep = advance();
  assert.equal(outlineStep.file, 'outline.json');
  assert.match(outlineStep.next, /첫 행동.*갈등/);
  for (const name of ['outline', 'cast', 'art']) {
    copyFileSync(join(root, 'skills/novel-storyboard/references/test-fixtures/upstream', `나루터-${name}.json`), path(name + '.json'));
  }
  const listStep = advance();
  assert.equal(listStep.stage, '장면 목록 확인', '일반 제작은 장면 목록에서 사용자 확인을 받고 멈춘다');
  assert.equal(listStep.actor, 'user');
  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- 경로: 직접 생성(Seedance)\n- 장면 목록 확인: 완료\n');
  // 긴 작성 지침은 출력에 싣지 않고 파일 경로로 알린다.
  const promptFor = skill => join(root, 'skills', skill, 'references/generation-prompt.md');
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
  writeFileSync(path('제작요청.md'), '경로: 직접 생성(Seedance)\n장면 목록 확인: 완료');
  copyFileSync(join(root, 'skills/novel-staging/examples/나루터-staging.json'), path('staging.json'));
  const boardStep = advance();
  assert.equal(boardStep.file, 'storyboard.json');
  assert.ok(boardStep.next.includes(promptFor('novel-storyboard')));
  assert.match(readFileSync(promptFor('novel-storyboard'), 'utf8'), /editCue/);
  const board = JSON.parse(readFileSync(join(root, 'skills/novel-storyboard/examples/나루터-storyboard.json'), 'utf8'));
  const opening = '여행가방을 품에 안는 행동이 읽히면 강가에서 길을 막는 사람에게 연결한다.';
  board.episodes[0].segments[0].cuts[0].editCue = opening;
  writeFileSync(path('storyboard.json'), JSON.stringify(board));
  const pending = advance(0, '--session-images');
  assert.equal(pending.stage, '참조 이미지');
  assert.ok(readFileSync(path('production/대본과-콘티.txt'), 'utf8').includes(opening));
  for (const file of ['production/flow', 'production/higgsfield']) assert.ok(!existsSync(path(file)));
  assert.ok(pending.done.some(file => file.endsWith('seedance.md')));
  assert.equal(pending.route, 'other');
  assert.equal(pending.actor, 'agent');
  assert.match(pending.next, /세션에 연결된 이미지 생성 도구/);
  assert.ok(pending.images.some(image => image.kind === '장소'));
  writeFileSync(path('제작요청.md'), '경로: Higgsfield');
  const step = advance();
  assert.equal(step.stage, '참조 이미지');
  const episodeImages = JSON.parse(readFileSync(path('production/higgsfield/handoff.json'), 'utf8')).images.map(path);
  assert.deepEqual(new Set(step.images.map(i => i.file)), new Set(episodeImages));
  assert.ok(step.images.some(i => i.name === '나루터 잔교'));
  assert.ok(!step.images.some(i => i.name === '반대편 갈대 해변'));
  assert.ok(readFileSync(path('production/higgsfield/script.txt'), 'utf8').includes(opening));
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n참조 이미지: 서비스에서 준비');
  assert.equal(advance().stage, '참조 이미지', '서비스에서 준비할 사진도 실제 파일이 필요하다');
  for (const [scope, expected] of [['자료만', '넘김 자료'], ['프롬프트만', '넘김 자료'], ['입력만', '화면 입력']]) {
    writeFileSync(path('제작요청.md'), '경로: Higgsfield\r\n- **제작 범위**: ' + scope);
    assert.equal(advance(0, '--image-model', 'custom:unused').stage, expected, '제한된 요청에서 모델을 호출하지 않는다');
  }
  writeFileSync(path('제작요청.md'), '# 제작 요청\n\n- 경로: 직접 생성(Seedance)\n');
  assert.ok(pending.actors.every(image => image.kind === '인물') && pending.actors.length <= pending.images.length, '배우 사진만 따로');
  for (const file of ['production/대본과-콘티.txt', ...pending.handoff]) {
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
  writeFileSync(path('제작요청.md'), '경로: 직접 생성(Seedance)\n제작 범위: 참조 이미지까지');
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

  sampleClip(path('service-export.mp4'), total, 'yellow');
  rmSync(path('final.mp4'));
  writeFileSync(path('제작요청.md'), '경로: 힉스필드\n');
  const hf = advance();
  assert.equal(hf.stage, '영상 생성');
  assert.equal(hf.route, 'higgsfield');
  assert.equal(hf.skill, 'drama-browser-input');
  assert.equal(hf.upload, undefined);
  assert.match(hf.destination, /https:\/\/higgsfield\.ai\/ai\/video.*Prompt/);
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
  assert.equal(input.upload, 'production/higgsfield/script.txt');
  assert.deepEqual(readFileSync(uploadPath), edited);
  assert.equal(readFileSync(path('production/higgsfield/script.generated.txt'), 'utf8'), upload);
  rmSync(path('outline.json'));
  writeFileSync(path('제작요청.md'), '경로: Higgsfield');
  assert.match(advance().destination, /higgsfield\.ai\/ai\/video.*Prompt/, '경로 선택 직후에도 입력 위치를 미리 안내한다');
});
