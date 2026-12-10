import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { writersRoom } from './writers-room.mjs';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

test('crew는 승인한 회차에서 역할별 입력을 제한하고 질문과 수정 판본을 다시 연결한다', t => {
  const project = mkdtempSync(join(tmpdir(), 'drama-crew-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const put = (file, text) => {
    mkdirSync(dirname(join(project, file)), { recursive: true });
    writeFileSync(join(project, file), text);
  };
  const crew = approval => writersRoom(project, 'crew', approval);
  put('작가실/선택.json', JSON.stringify({ relationship: '두 동료', conflict: '분실', presentation: '행동' }));
  const outline = crew().task;
  assert.equal(outline.role, 'writer');
  put(outline.outputs[0], '두 사람이 잃어버린 열쇠를 찾는다.');
  assert.equal(crew().task, undefined);
  const author = crew(crew().outlineId).task;
  const story = author.outputs[0];
  put(story, '동료: 여기요.\n주인: 고마워요.');
  const director = crew().task;
  assert.deepEqual(director.inputs, [story]);
  put(director.questions.writer, '누가 열쇠를 받나요?');
  assert.equal(crew().task.role, 'writer');
  put(story, '주인이 열쇠를 받는다.\n동료: 여기요.\n주인: 고마워요.');
  const revised = crew().task;
  assert.notDeepEqual(revised.outputs, director.outputs);
  const design = revised.outputs[0];
  put(design, 'S1 정적과 금속음');
  const builder = crew().task;
  assert.deepEqual(builder.inputs, [story, design]);
  const expectedChecks = {
    writer: ['화자', '소지자', '미확인'],
    director: ['인원수', '카메라', '내부 전환'],
    builder: ['첨부', '내부 전환', '승인'],
  };
  for (const task of [outline, author, director, builder]) {
    assert.equal(task.fork_turns, 'none');
    const document = readFileSync(new URL('../' + task.instructions, import.meta.url), 'utf8');
    for (const term of expectedChecks[task.role]) {
      assert.ok(task.reviewChecklist.some(check => check.includes(term)));
    }
    assert.ok(task.reviewChecklist.every(check => document.includes('- ' + check)));
  }
  put(builder.questions.director, 'S1에서 소리가 들리나요?');
  const review = crew().task;
  assert.equal(review.role, 'director');
  assert.deepEqual(review.reviewChecklist, director.reviewChecklist);
  assert.deepEqual(review.outputs, [design]);
  assert.ok(review.inputs.includes(builder.questions.director));
  put(design, 'S1 금속음 후 정적');
  const [upload, clips] = crew().task.outputs;
  assert.notEqual(upload, builder.outputs[0]);
  put(upload, '주인: 고마워요.\n동료: 여기요.');
  assert.equal(crew().state, '구현 자료 작성');
  put(clips, '01 — S1');
  assert.equal(crew().state, '대사 대조 필요');
  put(upload, '[열쇠를 건넨다]\r\n동료: 여기요.\r\n주인: 고마워요.');
  assert.deepEqual(crew().files, { story, design, upload, clips });
  assert.equal(crew().externalSpend, 0);
  const studio = () => writersRoom(project, 'studio');
  const { version, file } = studio();
  const expected = { shots: ['01', '02'], cast: ['주인', '동료'], moves: ['02 전진'], sounds: ['01 금속음', '02 정적'] };
  const assets = { faces: true, wardrobe: true, locations: true, props: true };
  const actual = { ...expected, firstFrameMatches: true, cast: ['동료', '주인'] };
  const record = { version, assets, expected: [expected], actual: [actual] };
  put(file, JSON.stringify(record));
  assert.equal(studio().state, 'Studio 계획 대조 완료');
  put(file, JSON.stringify({ ...record, assets: { ...assets, faces: false, props: false },
    actual: [{ ...actual, firstFrameMatches: false, cast: [...actual.cast, '행인'],
      moves: ['01 기울임', '02 전진'], sounds: [], shots: ['02', '02'] }] }));
  const failed = studio();
  assert.equal(failed.state, 'Studio 수정 필요');
  for (const item of ['faces', 'props', '첫 화면', 'cast', 'moves', 'sounds', 'shots', '중복']) {
    assert.ok(failed.issues.some(issue => issue.includes(item)));
  }
  put(file, JSON.stringify(record));
  put(clips, '수정한 클립표');
  assert.equal(studio().state, 'Studio 대조 대기');
  put('작가실/연출조건.md', '첫 장면을 고정한다.');
  assert.equal(crew().task.role, 'director');
  put('작가실/이야깃줄.md', '바뀐 결말');
  assert.equal(crew().state, '이야깃줄 승인 대기');
  assert.equal(existsSync(join(project, 'progress.json')), false);
});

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
  assert.match(run('outline').student.next, /기·승·전·결/);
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
  assert.equal(run('review').state, '이야깃줄 승인 대기');
  assert.equal(run('outline', '--approve-outline', outlineId).state, '이야깃줄 승인');
  assert.equal(run('script').state, '촬영대본과 장부 준비');
  assert.match(run('shots').student.next, /새 감독 세션에서 승인된 촬영대본/);
  writeFileSync(join(draft, '컷패킷.md'), 'S1에서 도구와 두 인물을 보여 준다.');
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
