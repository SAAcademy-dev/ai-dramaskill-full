import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  advanceReference, findReferenceVideo, checkReference, compareToReference, cutsFromTimes, faceSwapBrief, sourceText, template,
} from './reference.mjs';

// 테스트는 progress.json과 같은 전체 출력을 비교한다.
process.env.AI_DRAMA_VERBOSE = '1';

const root = fileURLToPath(new URL('../', import.meta.url));

/** 밝기가 다른 세 구간(2초, 3초, 2.5초)으로 컷 세 개짜리 영상을 만든다. 색상만 다르고 밝기가 비슷하면 FFmpeg가 컷으로 보지 않는다. */
function threeCutVideo(file) {
  execFileSync('ffmpeg', ['-v', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=black:s=360x640:d=2',
    '-f', 'lavfi', '-i', 'color=white:s=360x640:d=3',
    '-f', 'lavfi', '-i', 'color=0x404040:s=360x640:d=2.5',
    '-filter_complex', '[0][1][2]concat=n=3:v=1:a=0', file]);
}

/** 우수사원 두 자리 1화 앞부분을 레퍼런스로 본 예시 내용. */
function fill(ref) {
  ref.source = '우수사원 두 자리';
  ref.reference.link = 'https://example.com/reel/1';
  ref.roles = [
    { id: 'R1', inReference: '긴 머리 여직원', name: '서진', look: '긴 흑갈색 머리, 왼쪽 광대의 점, 아이보리 니트와 차콜 스커트' },
    { id: 'R2', inReference: '정장 차림 상사', name: '한팀장', look: '짧은 검은 머리, 네이비 정장' },
  ];
  const content = [
    { title: '가방을 닦는 서진', where: '낮의 사무실', action: '서진이 서류를 옆에 두고 검은 가죽 가방을 천으로 닦는다', camera: '눈높이 고정 숏', people: ['R1'], lines: [], sound: '천이 가죽에 스치는 소리' },
    { title: '팀장이 휴가 신청서를 내려놓는다', where: '낮의 사무실', action: '한팀장이 서진의 책상에 휴가 신청서를 내려놓는다', camera: '미디엄샷', people: ['R2'], lines: [{ role: 'R2', text: '또 연휴에 붙여서요? 무슨 사정 있어요?' }], sound: '' },
    { title: '서진이 화면 밖 팀장을 바라본다', where: '낮의 사무실', action: '서진이 고개를 들어 화면 밖 팀장을 바라본다', camera: '클로즈업', people: ['R1'], lines: [{ role: 'R1', text: '이유가 어디 있어요? 연차는 제 권리인데요.' }], sound: '' },
  ];
  ref.cuts = ref.cuts.map((c, i) => ({ ...c, ...content[i], speechStatus: content[i].lines.length ? '발화 확인' : '무언 확인' }));
  return ref;
}

test('컷 경계 정리: 짧은 조각은 앞 컷에, 짧은 첫 컷은 다음 컷에 붙인다', () => {
  assert.deepEqual(cutsFromTimes([2, 5], 7.5).map((c) => [c.start, c.end]), [[0, 2], [2, 5], [5, 7.5]]);
  const merged = cutsFromTimes([2, 2.3, 5], 7.5);
  assert.deepEqual(merged.map((c) => [c.start, c.end]), [[0, 2.3], [2.3, 5], [5, 7.5]], '0.3초 조각은 앞 컷에 붙는다');
  assert.ok(merged.every((c) => c.seconds >= 0.6));
  assert.deepEqual(cutsFromTimes([0.2, 3], 6).map((c) => [c.start, c.end]), [[0, 3], [3, 6]], '0.2초 첫 컷은 다음 컷과 합친다');
  assert.deepEqual(cutsFromTimes([], 4).map((c) => c.number), [1], '전환이 없으면 컷 하나');
  assert.deepEqual(cutsFromTimes([9], 4).length, 1, '영상 길이 밖의 시각은 무시');
});

test('양식 검사: 빈 칸과 잘못된 참조를 알려 준다', () => {
  const empty = template({ cuts: cutsFromTimes([2, 5], 7.5) });
  const p = checkReference(empty);
  assert.ok(p.includes('source(작품명)가 비어 있습니다'));
  assert.ok(p.some((x) => x.startsWith('R1: 새 배역 이름(name)')));
  assert.ok(p.some((x) => x.startsWith('R1: 새 얼굴·머리·옷(look)') && x.includes('원본과 다른 얼굴')));
  assert.ok(p.includes('01: title가 비어 있습니다') && p.includes('03: action가 비어 있습니다'));
  const ref = fill(template({ cuts: cutsFromTimes([2, 5], 7.5) }));
  assert.deepEqual(checkReference(ref), []);
  const invalidSpeech = structuredClone(ref);
  invalidSpeech.cuts[1].speechStatus = '무언 확인';
  assert.match(checkReference(invalidSpeech)[0], /02:.*발화 확인/);
  assert.throws(() => sourceText(invalidSpeech), /02번 컷의 발화/);
  invalidSpeech.cuts[1].lines = { text: '대사 배열이 아님' };
  assert.match(checkReference(invalidSpeech)[0], /02:.*발화 확인/);
  assert.throws(() => sourceText(invalidSpeech), /02번 컷의 발화/);
  const old = structuredClone(ref);
  delete old.cuts[1].speechStatus;
  assert.deepEqual(checkReference(old), []);
  assert.equal(sourceText(old), sourceText(ref));
  const bad = structuredClone(ref);
  bad.cuts[1].lines[0].role = 'R9';
  bad.cuts[0].people = ['R7'];
  bad.mode = '그대로 복사';
  const q = checkReference(bad);
  assert.ok(q.includes('02: 대사의 role R9가 roles에 없습니다'));
  assert.ok(q.includes('01: people의 R7가 roles에 없습니다'));
  assert.ok(q.some((x) => x.startsWith('mode는')));
  const dup = structuredClone(ref);
  dup.roles[1].name = '서진';
  assert.ok(checkReference(dup).some((x) => x.includes('배역 이름 서진이 겹칩니다')));
});

test('source.txt: 교안 2쪽처럼 컷 번호·제목, 화자 “대사”, 새 얼굴', () => {
  const ref = fill(template({ cuts: cutsFromTimes([2, 5], 7.5) }));
  const s = sourceText(ref);
  assert.ok(s.startsWith('우수사원 두 자리 — 레퍼런스 영상으로 만들기\n\n레퍼런스: https://example.com/reel/1\n'));
  assert.ok(s.includes('01 가방을 닦는 서진 (레퍼런스 2초)\n낮의 사무실. 서진이 서류를 옆에 두고 검은 가죽 가방을 천으로 닦는다. 카메라: 눈높이 고정 숏. 대사 없음.\n소리: 천이 가죽에 스치는 소리.'));
  assert.ok(s.includes('02 팀장이 휴가 신청서를 내려놓는다 (레퍼런스 3초)\n'));
  assert.ok(s.includes('한팀장 “또 연휴에 붙여서요? 무슨 사정 있어요?”'));
  assert.ok(s.includes('등장인물 — 얼굴은 레퍼런스와 다르게\n서진: 긴 흑갈색 머리'));
  assert.ok(s.includes('(레퍼런스의 정장 차림 상사 역할)'));
});

test('채널 규칙 01: 빌릴 기능과 제외할 요소가 source.txt 머리에 들어간다', () => {
  const ref = fill(template({ cuts: cutsFromTimes([2, 5], 7.5) }));
  assert.equal(template().borrow, '');
  assert.deepEqual(template().exclude, []);
  assert.ok(!sourceText(ref).includes('빌릴 기능'), '비워 두면 줄이 생기지 않는다');
  ref.borrow = '권한이 뒤집히는 결말';
  ref.exclude = ['원본 인물명', '워터마크', '음원'];
  const s = sourceText(ref);
  assert.ok(s.includes('레퍼런스: https://example.com/reel/1\n빌릴 기능: 권한이 뒤집히는 결말\n복사하지 않을 것: 원본 인물명, 워터마크, 음원\n\n01 '));
  assert.deepEqual(checkReference(ref), [], '선택 항목이라 검사는 그대로 통과');
});

test('얼굴만 교체: 다시 만들지 않고 유지할 것과 바꿀 얼굴을 적은 지시서', () => {
  const ref = fill(template({ cuts: cutsFromTimes([2, 5], 7.5) }));
  ref.mode = '얼굴만 교체';
  const b = faceSwapBrief(ref);
  assert.ok(b.includes('몸동작, 표정과 입 모양, 대사와 소리, 구도와 카메라 움직임, 편집과 타이밍'));
  assert.ok(b.includes('레퍼런스의 **긴 머리 여직원** → **서진**'));
  assert.ok(b.includes('- [ ] 02 팀장이 휴가 신청서를 내려놓는다 (2–5초) — 한팀장'));
});

test('콘티 대조: 레퍼런스 컷 제목이 같은 순서로 있어야 한다', () => {
  const ref = fill(template({ cuts: cutsFromTimes([2, 5], 7.5) }));
  const board = (titles) => ({ episodes: [{ segments: [{ cuts: titles.map((title) => ({ title })) }] }] });
  const t = ref.cuts.map((c) => c.title);
  assert.deepEqual(compareToReference(board(t), ref), []);
  assert.deepEqual(compareToReference(board([t[0], t[1], t[1], t[2]]), ref), [], '긴 컷을 나눠 같은 제목이 이어져도 된다');
  assert.deepEqual(compareToReference(board([t[0], t[2]]), ref), ['02 팀장이 휴가 신청서를 내려놓는다']);
  assert.deepEqual(compareToReference(board([t[2], t[0], t[1]]), ref), ['03 서진이 화면 밖 팀장을 바라본다'], '순서가 바뀌면 잡는다');
});

test('제목이 같은 두 원본 컷과 분할 컷을 구별한다', () => {
  const ref = { cuts: [1, 2].map(number => ({ number, title: '반응' })) };
  const compare = ids => compareToReference({ episodes: [{ segments: [{ cuts: ids.map(referenceCut => ({ referenceCut, title: '반응' })) }] }] }, ref);
  assert.ok(compare([undefined]).length);
  assert.ok(compare([1, 1]).length);
  assert.deepEqual(compare([1, 1, 2]), []);
});

test('대문자로 저장된 작업 파일이 있으면 새 영상으로 자동 접수하지 않는다', t => {
  const project = mkdtempSync(join(tmpdir(), 'reference-existing-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const clip = join(project, 'received.MP4');
  writeFileSync(clip, '');
  assert.equal(findReferenceVideo(project), clip);
  writeFileSync(join(project, 'STORYBOARD.JSON'), '{}');
  assert.equal(findReferenceVideo(project), null);
  const reference = join(project, 'reference.MP4');
  writeFileSync(reference, '');
  assert.equal(findReferenceVideo(project), reference);
});

test('작품 폴더에서 한 걸음씩: 받기 → 분석 → 채우기 → source.txt', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'drama-reference-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = (f) => join(project, f);

  assert.equal(advanceReference(project).stage, '레퍼런스 받기');

  threeCutVideo(path('reference.mp4'));
  const analysed = advanceReference(project);
  assert.equal(analysed.stage, '레퍼런스 분석');
  assert.equal(analysed.cuts, 3);
  const ref = JSON.parse(readFileSync(path('reference.json'), 'utf8'));
  assert.deepEqual(ref.cuts.map((c) => [c.start, c.end]), [[0, 2], [2, 5], [5, ref.reference.duration]]);
  assert.equal(ref.reference.file, 'reference.mp4');
  for (const c of ref.cuts) assert.ok(existsSync(path(c.frame)), `${c.frame} 프레임`);
  assert.ok(existsSync(path('reference/contact.jpg')));

  const pending = advanceReference(project);
  assert.equal(pending.stage, '레퍼런스 분석');
  assert.ok(pending.problems.length > 0, '빈 칸이 남으면 다음으로 가지 않는다');

  writeFileSync(path('reference.json'), JSON.stringify(fill(ref), null, 2));
  const done = advanceReference(project);
  assert.equal(done.stage, '레퍼런스 완료');
  assert.ok(readFileSync(path('source.txt'), 'utf8').includes('01 가방을 닦는 서진'));

  const corrected = fill(structuredClone(ref));
  corrected.cuts[0].action = '서류를 접는다';
  writeFileSync(path('reference.json'), JSON.stringify(corrected));
  assert.equal(advanceReference(project).stage, '레퍼런스 완료');
  assert.ok(readFileSync(path('source.txt'), 'utf8').includes('서류를 접는다'));
  writeFileSync(path('source.txt'), '직접 쓴 대본');
  assert.equal(advanceReference(project).stage, '레퍼런스 완료');
  corrected.cuts[0].action = '서류를 편다';
  writeFileSync(path('reference.json'), JSON.stringify(corrected));
  assert.equal(advanceReference(project).stage, '대본 변경 확인');
  assert.equal(readFileSync(path('source.txt'), 'utf8'), '직접 쓴 대본');
  assert.ok(readFileSync(path('reference-source.new.txt'), 'utf8').includes('서류를 편다'));

  const swap = fill(structuredClone(ref));
  swap.mode = '얼굴만 교체';
  writeFileSync(path('reference.json'), JSON.stringify(swap, null, 2));
  assert.equal(advanceReference(project).stage, '외부 편집');
  assert.ok(existsSync(path('얼굴교체-지시서.md')));
});

test('제작 명령은 설명 없이 받은 영상의 컷을 분석하고 Higgsfield에서 기존 분석 기록을 이어 쓴다', (t) => {
  const project = mkdtempSync(join(tmpdir(), 'drama-reference-produce-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = (f) => join(project, f);
  const produce = () => {
    const run = spawnSync(process.execPath, [join(root, 'scripts/produce.mjs'), project], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    return JSON.parse(run.stdout);
  };
  const filename = 'UD_수강생_0001.mp4';
  threeCutVideo(path(filename));
  const original = readFileSync(path(filename));
  const first = produce();
  assert.equal(first.stage, '레퍼런스 분석');
  assert.equal(first.route, 'higgsfield');
  assert.equal(first.student.actor, 'agent');
  assert.match(first.student.destination, /higgsfield\.ai\/ai\/video.*Prompt/);
  const ref = JSON.parse(readFileSync(path('reference.json'), 'utf8'));
  assert.equal(ref.reference.file, filename);
  assert.ok(Math.abs(ref.reference.duration - 7.5) < 0.05);
  assert.deepEqual(ref.cuts.map(cut => [cut.start, cut.end]), [[0, 2], [2, 5], [5, ref.reference.duration]]);
  const images = [ref.reference.contact, ...ref.cuts.map(cut => cut.frame)];
  for (const image of images) assert.equal(readFileSync(path(image)).readUInt16BE(0), 0xffd8, image);
  assert.equal(first.student.file, ref.reference.contact);
  assert.ok(first.student.announcement.includes(`${ref.reference.duration}초`));
  assert.ok(first.student.announcement.includes('3개 컷'));
  assert.ok(!existsSync(path('source.txt')));

  ref.cuts[0].action = '수강생이 직접 적은 첫 장면';
  const annotated = JSON.stringify(ref, null, 2);
  writeFileSync(path('reference.json'), annotated);
  assert.equal(produce().student.next, first.student.next);
  writeFileSync(path('제작요청.md'), '경로: Higgsfield\n');
  const resumed = produce();
  assert.equal(resumed.stage, '레퍼런스 분석');
  assert.equal(resumed.student.actor, 'agent');
  assert.match(resumed.student.destination, /higgsfield\.ai\/ai\/video.*Prompt/);
  assert.deepEqual(readFileSync(path(filename)), original);
  assert.equal(readFileSync(path('reference.json'), 'utf8'), annotated);
  writeFileSync(path('reference.json'), JSON.stringify(fill(ref), null, 2));
  const next = produce();
  assert.equal(next.stage, '자료 준비');
  assert.equal(next.file, 'outline.json', 'source.txt는 레퍼런스에서 만들어졌다');
  assert.ok(next.done.includes('reference.json') && next.done.includes('source.txt'));
});
