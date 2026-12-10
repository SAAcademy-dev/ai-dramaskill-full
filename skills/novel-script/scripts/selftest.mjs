#!/usr/bin/env node
// 소설 스크립트 자체 테스트: 모델 조정 없음, 할당량 사용 없음, 결정론적 논리만 테스트됨.

// 항상 사실인 가짜 테스트가 아니라 실제로 차단한다는 것을 증명하세요.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PARAMS,
  SPEECH_DEFAULTS,
  computeStats,
  gateReport,
  lineChars,
  paramsOf,
  renderHtml,
  renderMarkdown,
  sceneSeconds,
  seedFromOutline,
  speechLangOf,
  slug,
  validateScript,
} from './novel-script.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, '../examples/나루터-script.json'), 'utf8'));
const OUTLINE = JSON.parse(readFileSync(join(here, '../references/test-fixtures/upstream/나루터-outline.json'), 'utf8'));
const ART = JSON.parse(readFileSync(join(here, '../references/test-fixtures/upstream/나루터-art.json'), 'utf8'));
const CAST = JSON.parse(readFileSync(join(here, '../references/test-fixtures/upstream/나루터-cast.json'), 'utf8'));
const CTX = { outline: OUTLINE, art: ART };

let passed = 0;
function ok(cond, label) {
  assert.ok(cond, label);
  passed += 1;
}
function eq(actual, expected, label) {
  assert.equal(actual, expected, `${label} — 기대 ${expected}, 실제 ${actual}`);
  passed += 1;
}
const clone = (x) => structuredClone(x);
const gate = (doc, id, ctx = {}) => gateReport(doc, ctx).find((g) => g.id === id);

/* ---------------- 기간 엔진 ----------------*/

eq(lineChars("안녕하세요."), 6, "구두점은 시간을 계산합니다. 일시 정지도 시간을 계산합니다.");
eq(lineChars("  안 녕  "), 2, "공백은 문자로 간주되지 않습니다.");
eq(lineChars(''), 0, "빈 문자열은 0입니다.");
eq(lineChars(null), 0, "null은 축소되지 않습니다.");

const sc = {
  flow: [
    { action: "안개가 떴다." },
    { speaker: 'C01', line: "일이삼사오육칠팔구" }, // 9단어 → 2초
    { action: "보트가 해안을 떠납니다." },
  ],
};
const KO_PARAMS = paramsOf({});
const sec = sceneSeconds(sc, KO_PARAMS);
eq(sec.action, 2, '길이를 적지 않은 독립 행동 두 개는 각각 1초로 추정한다');
eq(sec.dialogue, 1.3, "9자 ÷ 초당 7.15자 = 약 1.3초");
eq(sec.total, 3.3, '대사와 별도 행동의 시간만 더한다');
eq(sceneSeconds({ flow: [] }).total, 0, "빈 비트 스트림은 0초입니다.");
{
  const flow = [
    { action: '봉투를 뒤집는다.', seconds: 0.75 },
    { speaker: 'C01', line: '받으세요.', delivery: '봉투를 건네며 말한다.' },
    { action: '빈 우편함이 보인다.' },
  ];
  const scene = { flow };
  eq(sceneSeconds(scene, { ...DEFAULT_PARAMS, actionSeconds: 2.5 }).action, 3.25, '비트에 적은 0.75초와 작품에서 지정한 2.5초를 합산한다');
  eq(sceneSeconds(scene).action, 1.75, '말하면서 봉투를 건네는 시간은 따로 더하지 않는다');
  for (const seconds of [0, -1, '0.75', null]) {
    const doc = clone(FIXTURE);
    doc.episodes[0].scenes[0].flow[0].seconds = seconds;
    ok(validateScript(doc).some(message => message.includes('행동 비트의 seconds')), '독립 행동의 길이는 양수로 기록한다');
  }
}

eq(paramsOf({}).charsPerSecond, DEFAULT_PARAMS.charsPerSecond, "기본 매개변수가 적용됩니다.");
eq(paramsOf({ params: { charsPerSecond: 6 } }).charsPerSecond, 6, "params는 말하기 속도를 다룰 수 있습니다");
eq(paramsOf({ params: { charsPerSecond: 6 } }).tolerance, DEFAULT_PARAMS.tolerance, "주어진 키만 재정의");
eq(sceneSeconds(sc, { ...DEFAULT_PARAMS, charsPerSecond: 9 }).dialogue, 1, "말하기 속도 매개변수가 계산에 포함됩니다.");

/* ---------------- 대사 언어별 낭독 속도(한국어판) ---------------- */

eq(DEFAULT_PARAMS.charsPerSecond, 7.15, '기본 낭독 속도는 한국어 7.15자/초');
eq(SPEECH_DEFAULTS.ko.charsPerSecond, 7.15, "한국어 설정과 공통 기본값이 일치");
eq(lineChars('안녕, 세상아.'), 7, '한국어도 공백 제외 글자 수(문장부호 포함)');
{
  const ko = { flow: [{ action: '안개가 밀려온다.' }, { speaker: 'C01', line: '이 상자는 내가 들고 갈게요 됐죠' }] };
  eq(lineChars(ko.flow[1].line), 13, '한국어 대사 13음절');
  eq(sceneSeconds(ko).dialogue, 1.8, '13자 ÷ 초당 7.15자 ≈ 1.8초');
  const koDoc = { source: '나루터', episodes: [{ ep: 1, scenes: [ko] }] };
  eq(speechLangOf(koDoc), 'ko', '한글 대사는 ko로 감지');
  eq(paramsOf(koDoc).charsPerSecond, 7.15, '한국어 대본은 7.15');
  eq(paramsOf(koDoc).maxLineChars, 50, '한국어 대사 한 줄 상한 50자');
  eq(computeStats(koDoc).episodes[0].dialogueSeconds, 1.8, 'computeStats도 한국어 속도로 계산');
  eq(paramsOf({ ...koDoc, params: { charsPerSecond: 5 } }).charsPerSecond, 5, '사용자 덮어쓰기는 언어 기본값보다 우선');
  eq(paramsOf({ ...koDoc, lang: 'ko' }).charsPerSecond, 7.15, 'JSON lang 명시가 자동 감지보다 우선');
}
eq(speechLangOf(FIXTURE), 'ko', 'lang 없는 나루터 중국어 샘플은 한자로 감지 → zh');
eq(paramsOf(FIXTURE).charsPerSecond, 6.5, "기존 나루터 예제의 지정 낭독 속도 보존");
eq(paramsOf(FIXTURE).maxLineChars, 50, "나루터 샘플은 35 단어 상한");
eq(speechLangOf({}), 'ko', '대사가 없으면 ko');
eq(speechLangOf({ lang: 'en' }), 'ko', '속도 표에 없는 lang은 자동 감지로(대사 없으면 ko)');

/* ---------------- computeStats ---------------- */

const stats = computeStats(FIXTURE);
eq(stats.totals.episodes, 6, "전6화 샘플");
eq(stats.totals.scenes, 9, "9개 게임 샘플");
eq(stats.totals.lines, 123, "샘플 라인 및 문장 수");
ok(Math.abs(stats.totals.estSeconds - stats.totals.targetSeconds) / stats.totals.targetSeconds < 0.15, "예상 총 러닝타임 목표 구역 근처");
eq(stats.totals.targetSeconds, 735, "목표 초 요약");
ok(stats.episodes.every((e) => Math.abs(e.est - e.target) / e.target <= 0.15), "각 에피소드는 ±15% 허용 범위 내에 속합니다.");
ok(stats.episodes[0].dialogueSeconds > 0 && stats.episodes[0].actionSeconds > 0, "라인과 액션은 별도로 계산됩니다.");
eq(stats.sceneTable.length, 9, '씬 총괄표 아홉 줄');
eq(stats.sceneTable[0].sceneId, 'S02', "씬팽표 등장순");
ok(stats.sceneTable[0].lineCount > 0, "대사와 문장이 포함된 장면 테이블");
eq(stats.castLines.length, 6, "대사집화자 6명 (보이스 오버 포함, 6화에서만 발언한 파수꾼 포함)");
ok(stats.castLines[0].count >= stats.castLines[stats.castLines.length - 1].count, "대사집문장번호 내림차순");
const voEntry = stats.castLines.find((c) => c.id === 'VO');
ok(voEntry, "보이스오버그룹에서 혼자");
eq(voEntry.lines[0].ep, 1, "에피소드 번호가 포함된 줄 항목");
ok(voEntry.lines[0].sceneId === 'S01', "장면이 포함된 줄 항목");



ok(gateReport(FIXTURE, CTX).every((g) => g.ok), "샘플 벨트는 모든 상류 부서에서 통과되었습니다.");
ok(gateReport(FIXTURE).every((g) => g.ok), "업스트림을 가져오지 않아도 괜찮습니다. (화해의 문은 건너뛰세요)");
eq(gateReport(FIXTURE).length, 11, "열한 개의 문");

// 씬 밀도 — 1분 회차에 씬 아홉 개를 몰아넣으면 막는다
{
  const scene = (i) => ({ sceneId: `S${i}`, characters: ['C01'], flow: [{ action: '문을 연다.', seconds: 3 }, { speaker: 'C01', line: '왔어요.', delivery: '웃는다' }, { action: '돌아선다.', seconds: 3 }] });
  const doc = { episodes: [{ ep: 1, scenes: Array.from({ length: 9 }, (_, i) => scene(i + 1)) }] };
  const g = gateReport(doc).find((x) => x.id === 'scene-density');
  ok(!g.ok && g.detail.includes('씬 9개'), "씬당 평균이 12초 미만이면 사건을 줄이라고 안내한다");
  doc.params = { minSceneSeconds: 5 };
  ok(gateReport(doc).find((x) => x.id === 'scene-density').ok, "작품에서 하한을 낮추면 그 값을 따른다");
}



// 기간 — 쓰기 기간
{
  const doc = clone(FIXTURE);
  for (let i = 0; i < 30; i++) doc.episodes[0].scenes[0].flow.push({ action: `자시디 ${i} 쏴.` });
  const g = gate(doc, 'duration');
  ok(!g.ok, "쓰기 시간 초과가 차단되었습니다.");
  ok(g.detail.includes('초과'), "시간 초과 후 초 수를 가져옵니다(ko).");
}
// 기간 - 적어두세요
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes = [doc.episodes[0].scenes[0]];
  const g = gate(doc, 'duration');
  ok(!g.ok, "시간 제한이 있어서 글쓰기가 차단되었습니다.");
  ok(g.detail.includes('부족'), "시간이 부족할 때 얻은 초 수(ko)");
}
// 기간 — 구성 가능한 허용오차
{
  const doc = clone(FIXTURE);
  doc.params = { tolerance: 0.01 };
  ok(!gate(doc, 'duration').ok, "허용 오차가 1%로 강화되면 원본 샘플은 더 이상 표준을 충족하지 않습니다.");
}
// line-length
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ speaker: 'C03', line: '가'.repeat(51) });
  const g = gate(doc, 'line-length');
  ok(!g.ok, "매우 긴 줄로 인해 차단됨");
  ok(g.detail.includes('자'), "단어 수 보고(ko)");
}
{
  // 한국어 대본: 50자 상한
  const mk = (line) => ({ source: 'x', episodes: [{ ep: 1, scenes: [{ sceneId: 'S01', characters: ['C01'], flow: [{ action: '걷는다.' }, { speaker: 'C01', line }] }] }] });
  ok(gate(mk('가'.repeat(50)), 'line-length').ok, '한국어 50자 대사는 통과');
  ok(!gate(mk('가'.repeat(51)), 'line-length').ok, '한국어 51자 대사는 차단');
  ok(gate(mk('가'.repeat(51)), 'line-length').label.includes('50'), '게이트 라벨에 언어별 상한 표시');
}
// speaker
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ speaker: 'C99', line: "나는 여기에 있지 않습니다." });
  ok(!gate(doc, 'speaker').ok, "참석하지 않은 발언자는 중지됩니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ speaker: 'VO', line: "보이스오버는 이 장면의 등장인물에 제한을 받지 않습니다." });
  ok(gate(doc, 'speaker').ok, "법적 문제");
}
// hook-cliff
{
  const doc = clone(FIXTURE);
  doc.episodes[0].hook = ' ';
  ok(!gate(doc, 'hook-cliff').ok, "빈 훅가 차단되었습니다.");
}
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].cliff;
  ok(!gate(doc, 'hook-cliff').ok, "누락된 클리프행어가 중지되었습니다");
}
// 후크 오픈 — 훅는 전체 에피소드의 처음 3비트 이내에 현금화되어야 합니다(청구 메커니즘).
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].hookBeat;
  const g = gate(doc, 'hook-open');
  ok(!g.ok, "HookBeat가 누락되어 차단되었습니다.");
  ok(g.detail.includes('hookBeat'), "누락된 필드 신고");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].hookBeat = [2, 1]; // 장면 2, 비트 1 = 전체 에피소드의 비트 14
  const g = gate(doc, 'hook-open');
  ok(!g.ok, "훅는 14번째 샷에서 넘어져 막혔습니다. - 콜드 오픈는 제안이 아닌 게이트입니다.");
  ok(g.detail.includes('14번째 비트'), "실제 위치 보고(ko)");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].hookBeat = [9, 9];
  ok(gate(doc, 'hook-open').detail.includes('존재하지 않는'), "존재하지 않는 비트를 가리키는 것이 차단되었습니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].hookBeat = [2, 1];
  doc.params = { hookWindow: 20 };
  ok(gate(doc, 'hook-open').ok, "훅 창은 필요에 따라 확장될 수 있습니다.");
}
// has-action
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow = [{ speaker: 'C01', line: '여기 있어요.' }];
  const g = gate(doc, 'has-action');
  ok(!g.ok, "순수한 대사가 있는 장면(라디오 드라마)이 차단되었습니다.");
  ok(g.detail.includes('S02'), "점호에 참석하세요");
  doc.episodes[0].scenes[0].flow[0].delivery = '표를 내밀며 말한다.';
  ok(gate(doc, 'has-action').ok, '대사 중 동작이 있는 씬에 독립 행동을 추가하지 않아도 된다');
}
// action-prose
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ action: "주 노인이 “꼭 앉아”라고 말하며 장대를 잡았다." });
  ok(!gate(doc, 'action-prose').ok, "작업 중에 줄에 따옴표를 섞어서 차단되었습니다.");
}
// beats-claimed
{
  const doc = clone(FIXTURE);
  doc.episodes[0].beatsClaimed = [];
  ok(!gate(doc, 'beats-claimed', CTX).ok, "큰장사이다 포인트가 소유권을 주장하지 않고 중지되었습니다.");
  ok(gate(doc, 'beats-claimed').ok, "개요가 제공되지 않으면 이 문을 건너뜁니다.");
  ok(gate(doc, 'beats-claimed').detail.includes('건너뜀'), "건너뛰고 명확하게 말해 침묵하지 말고 (ko)");
}
// refs-characters
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].characters.push('C99');
  ok(!gate(doc, 'refs-characters', CTX).ok, "큰 윤곽선에 없는 문자는 차단됩니다.");
  ok(gate(doc, 'refs-characters').ok, "개요가 제공되지 않으면 이 문을 건너뜁니다.");
}
// refs-scenes: 장면/조명/소품은 세 방향 모두에서 차단되어야 합니다.
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].sceneId = 'S99';
  ok(!gate(doc, 'refs-scenes', CTX).ok, "존재하지 않는 장면은 차단됩니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].lighting = "한낮의 뜨거운 태양";
  const g = gate(doc, 'refs-scenes', CTX);
  ok(!g.ok, "등록되지 않은 조명 조건이 차단됩니다.");
  ok(g.detail.includes("한낮의 뜨거운 태양"), "조명 위반은 유명합니다");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].props.push('P99');
  ok(!gate(doc, 'refs-scenes', CTX).ok, "존재하지 않는 소품이 차단되었습니다.");
  ok(gate(doc, 'refs-scenes').ok, "아트 설정이 없으면 이 문을 건너뜁니다.");
}

/* ---------------- verifyScript 구조 확인 ----------------*/

eq(validateScript(FIXTURE, CTX).length, 0, "샘플 제로 위반");
ok(validateScript(null).length > 0, "null은 축소되지 않습니다.");
ok(validateScript({}).some((p) => p.includes('source')), "누락된 소스 신고");
ok(validateScript({}).some((p) => p.includes('없음')), '기본 검증 메시지는 한국어');
ok(validateScript({ source: 'x', episodes: [] }).some((p) => p.includes('episodes')), "빈 에피소드가 보고됩니다.");
{
  const doc = clone(FIXTURE);
  doc.episodes.push(clone(doc.episodes[0]));
  ok(validateScript(doc).some((p) => p.includes('중복')), "중복 세트 번호 신고");
}
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].targetSeconds;
  ok(!validateScript(doc).some((p) => p.includes('targetSeconds')), "분량을 지정하지 않아도 검증합니다.");
  doc.episodes[0].targetSeconds = -1;
  ok(validateScript(doc).some((p) => p.includes('targetSeconds')), "지정한 목표 시간은 양수여야 합니다.");
}
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].beatsClaimed;
  ok(validateScript(doc).some((p) => p.includes('beatsClaimed')), "사이다 포인트 클레임 필드 누락이 보고되었습니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].sceneId = "선실";
  ok(validateScript(doc).some((p) => p.includes('S01 같은 형식')), "sceneId 형식이 보고됩니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow = [];
  ok(validateScript(doc).some((p) => p.includes('비트 흐름이 비어')), "빈 비트가 보고됩니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ action: "행동", line: "라인", speaker: 'C01' });
  ok(validateScript(doc).some((p) => p.includes('하나만')), "비트는 액션이면서 대사도 될 수 없다");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ delivery: "유일한 톤" });
  ok(validateScript(doc).some((p) => p.includes('하나만')), "양쪽 끝이 막히지 않음");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ speaker: 'C03', line: '   ' });
  ok(validateScript(doc).some((p) => p.includes('빈 대사')), "빈 줄 신고");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ line: "스피커가 없습니다." });
  ok(validateScript(doc).some((p) => p.includes('speaker')), "대사를 발표할 스피커가 없습니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].scenes[0].flow.push({ action: '  ' });
  ok(validateScript(doc).some((p) => p.includes('빈 액션')), "빈 액션 비트가 보고됩니다");
}
ok(validateScript(clone(FIXTURE)).length === 0, "업스트림 검증 없이 통과");

/* ---------------- seed ---------------- */

const seeded = seedFromOutline(OUTLINE);
ok(!('targetSeconds' in seedFromOutline({ episodes: [{ ep: 1 }] }).episodes[0]), "목표를 생략한 대본에는 기본 분량이 없습니다.");
eq(seeded.source, '나루터', "책 제목이 있는 씨앗");
eq(seeded.lang, 'ko', '개요의 lang을 seed가 넘겨줌(나루터 = zh → 4.5)');
ok(seedFromOutline(OUTLINE, null, 'ko').episodes[0].seedNote.includes('후보 장면'), 'seed --lang ko seedNote');
ok(seedFromOutline({ episodes: [{ ep: 1, synopsis: 'x' }] }).episodes[0].seedNote.includes('후보 장면'), 'lang 없는 개요는 ko seedNote');
ok(!('lang' in seedFromOutline({})), '개요에 lang이 없으면 seed도 lang을 만들지 않음');
eq(seeded.episodes.length, 6, "Seed의 전 6화");
eq(seeded.episodes[0].targetSeconds, 120, "목표 초 = 에피소드당 분 × 60");
eq(seeded.episodes[0].hook, OUTLINE.episodes[0].hook, "훅는 빅갱에서 옮겨왔습니다.");
eq(seeded.episodes[0].cliff, OUTLINE.episodes[0].suspense, "서스펜스는 빅갱에서 옮겨왔습니다.");
eq(seeded.episodes[0].beatsClaimed.join(','), '서스펜스 훅', "1화 Prefilled서스펜스 슬라이스");
eq(seeded.episodes[2].beatsClaimed.join(','), '신원 공개', "Episode 3 Prefilled신원 공개");
eq(seeded.episodes[1].beatsClaimed.length, 0, "사이다 포인트가 없는 집합은 빈 배열입니다.");
eq(seeded.episodes[0].scenes.length, 0, "장면은 모델이 장면을 쓸 수 있는 공간을 남겨둡니다.");
ok(seeded.episodes[0].seedNote.includes('S01'), "후보 시나리오가 포함된 SeedNote");
ok(seeded.episodes[0].seedNote.includes(OUTLINE.episodes[0].synopsis.slice(0, 10)), "요약이 포함된 시드노트");
eq(seedFromOutline(OUTLINE, [3, 5]).episodes.map((e) => e.ep).join(','), '3,4,5', "--eps 간격 필터링");
eq(seedFromOutline(OUTLINE, [2, 2]).episodes.length, 1, "단일 에피소드 간격");
eq(seedFromOutline({}).episodes.length, 0, "빈 윤곽선은 접히지 않습니다.");
eq(seedFromOutline({ params: {} }).episodes.length, 0, "누락된 분의 기본값은 충돌하지 않습니다.");

/* ---------------- slug ---------------- */

eq(slug('나루터'), '나루터', "한국어 그대로");
eq(slug('a b/c'), 'a-b-c', "공백 슬래시를 대시로 변환");
eq(slug('  '), 'script', "빈 이름");



const ZH = { ...CTX, lang: 'ko' };
const md = renderMarkdown(FIXTURE, ZH);
ok(md.includes('# 나루터 · 대본 (1–6화)'), "에피소드 번호 간격이 있는 MD 제목");
ok(md.includes('1씬 · 나루터 잔교 (짙은 안개가 낀 새벽)'), "md 필드 헤더에는 장면 이름과 조명이 표시됩니다.");
ok(md.includes('**주 노인**'), "MD 스피커의 표시 이름은 ID가 아닙니다");
ok(md.includes('**보이스오버**'), "md에서는 VO가 보이스오버로 표시됩니다.");
ok(md.includes('씬 총괄표'), "MD와 함께하는 배터리표");
ok(md.includes('대사집'), "MD with 대사집");
ok(md.includes('1씬 1비트에서 제시'), "md 훅 라인이 소유권 주장 위치로 연결됩니다.");
const mdBare = renderMarkdown(FIXTURE);
ok(mdBare.includes('**C03**'), "업스트림에 제공되지 않은 경우 기본 ID를 반환합니다.");
ok(mdBare.includes('S02'), "장면은 ID도 반환합니다.");

/* ---------------- render markdown（한국어 기본） ---------------- */
{
  const mdKo = renderMarkdown(FIXTURE, CTX);
  ok(mdKo.includes('# 나루터 · 대본 (1–6화)'), 'ko md 제목(기본 언어)');
  ok(mdKo.includes('## 1화'), 'ko md 회차 제목');
  ok(mdKo.includes('1씬 · 나루터 잔교 (짙은 안개가 낀 새벽)'), 'ko md 씬 머리 — 데이터 내용은 원문 그대로');
  ok(mdKo.includes('**보이스오버**'), 'ko md VO 표기');
  ok(mdKo.includes('## 씬 총괄표') && mdKo.includes('## 대사집'), 'ko md 씬 총괄표·대사집');
  ok(mdKo.includes('1씬 1비트에서 제시'), 'ko md 훅 위치');
  ok(!mdKo.includes("스크립트("), 'ko md에 중국어 화면 라벨 없음');
}



const html = renderHtml(FIXTURE, ZH);
ok(html.includes('<!doctype html>'), "HTML 전체 문서");
ok(!/src="http|href="http|@import|url\(http/.test(html), "외부 리소스 없음");
ok(html.includes('러닝타임 게이지'), '01 러닝타임 게이지');
ok(html.includes('회차별 대본'), '02 회차별 대본');
ok(html.includes('씬 총괄표'), '03 씬 총괄표');
ok(html.includes('대사집'), '04 대사집');
ok(html.includes('품질 게이트'), '05 품질 게이트');
ok(html.includes('✓ 품질 게이트 11 / 11'), "헤더 배지는 모두 녹색입니다.");
ok(html.includes('class="band"'), "기간 스트립 목표를 정한다");
ok(html.includes('JSON 내보내기'), "내보내기 버튼은");
ok(html.includes('id="script-data"'), "데이터 임베딩");
ok(html.includes('나루터-script.json'), "내보내기 파일 이름");
ok(html.includes('data-copy'), "복사 버튼");
ok(html.includes('대사 전체 복사'), "자막집풀세트 사본");
ok(html.includes('@media print'), "인쇄 스타일");
ok(html.includes('prefers-reduced-motion'), "애니메이션을 끌 수 있습니다");
ok(html.includes('class="eps"'), "차별대본 두 개의 연속된 격자무늬");
ok(html.includes('class="scenes clip"'), "이벤트 영역의 기본 제한은 300px 잘림입니다.");
ok(html.includes('씬 전체 펼치기'), "각 에피소드에는 확장 및 축소 버튼이 제공됩니다.");
ok(html.includes('class="casts"'), "대사집두 개의 그리드가 연속으로");
ok(html.includes('max-height:186px'), "줄 목록 6줄 높이, 수직 스크롤");
{
  const solo = renderHtml({ source: '나루터', episodes: [clone(FIXTURE.episodes[0])] }, ZH);
  ok(solo.includes('eps solo'), "단일 열의 단일 에피소드, 절반 열을 비워 두지 마세요.");
  ok(solo.includes('대본 (1화)'), "간격 없는 단일 에피소드 제목");
}
ok(html.includes('주 노인'), "ID를 html의 이름으로 바꾸기");
ok(html.includes('짙은 안개가 낀 새벽'), "조명 칩");
ok(html.includes('1씬 1비트에서 제시'), "훅 벨트 청구 배지");
ok(html.includes('act-line hooked'), "주장의 핵심이 텍스트에 강조표시되어 있습니다.");
ok(!html.includes('보이스 프롬프트'), "--cast가 없으면 톤 버튼이 없습니다. 추측할 필요가 없습니다.");
{
  const withCast = renderHtml(FIXTURE, { ...ZH, cast: CAST });
  ok(withCast.includes('보이스 프롬프트'), "보이스 처리 버튼을 사용하여 --cast 대사집을 제공했습니다.");

  // 하드 코딩된 문자열이 중단될 것이라는 주장과 그들이 테스트하는 것은 "콘텐츠의 모양"이 아닙니다.
  const anyPrompt = CAST.characters.find((c) => c?.voice?.prompt)?.voice?.prompt ?? '';
  ok(anyPrompt.length > 0, "예시 캐스트에는 보이스 활동이 포함되어 있습니다.");
  // HTML의 문자는 이스케이프됩니다. 비교를 위해 특수 문자가 포함되지 않은 조각을 가져옵니다.
  const frag = anyPrompt.split(',')[0].trim();
  ok(frag.length > 5 && withCast.includes(frag), "보이스 아이돌은 출연진의 목소리입니다.prompt 원본 텍스트입니다.");
}
ok(html.includes('lang="ko"'), "--lang ko 보고서 html lang은 zh입니다.");
ok(html.includes('--serif:"AppleMyungjo"'), 'zh 화면은 중국어 명조가 맨 앞');

/* ---------------- render html（한국어 기본） ---------------- */
{
  const ko = renderHtml(FIXTURE, CTX);
  ok(ko.includes('<html lang="ko">'), '기본 보고서 html lang은 ko');
  ok(ko.includes('"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"'), 'ko 본문 글꼴 스택');
  ok(ko.includes('--serif:"AppleMyungjo","Noto Serif KR"'), 'ko 명조가 맨 앞');
  ok(ko.includes('러닝타임 게이지'), 'ko 01 러닝타임 게이지');
  ok(ko.includes('회차별 대본'), 'ko 02 회차별 대본');
  ok(ko.includes('씬 총괄표'), 'ko 03 씬 총괄표');
  ok(ko.includes('대사집'), 'ko 04 대사집');
  ok(ko.includes('✓ 품질 게이트 11 / 11'), 'ko 머리 배지 전부 통과');
  ok(ko.includes('JSON 내보내기'), 'ko 내보내기 버튼');
  ok(ko.includes('대사 전체 복사'), 'ko 대사집 전체 복사');
  ok(ko.includes('씬 전체 펼치기'), 'ko 펼치기 버튼');
  ok(ko.includes('회차별 러닝타임이 목표 ±15% 이내'), 'ko 게이트 라벨');
  ok(ko.includes('1씬 1비트에서 제시'), 'ko 훅 배지');
  ok(renderHtml(FIXTURE, { ...CTX, cast: CAST }).includes('보이스 프롬프트'), 'ko --cast 보이스 프롬프트 버튼');
  const bare = renderHtml(FIXTURE);
  ok(bare.includes('건너뜀(통과로 간주)'), 'ko 건너뛴 게이트를 명시');

  const est = computeStats(FIXTURE).episodes[0].est;
  ok(ko.includes(`예상 ${est}초`) && html.includes(`예상 ${est}초`), '화면 언어와 무관하게 나루터는 4.5로 추정');
}

/* ---------------- 렌더링 — 영어 인터페이스 ----------------*/

{
  const en = renderHtml(FIXTURE, { ...CTX, lang: 'en' });
  ok(en.includes('lang="en"'), "en에서 보고한 html lang 속성이 정확합니다.");
  ok(en.includes('Export JSON'), "ko 내보내기 버튼 라벨");
  ok(en.includes('Quality gates 11 / 11'), "en 헤더 배지는 모두 녹색입니다.");
  ok(en.includes('Line book'), "ko 번역집제목");
  ok(en.includes('Duration gauge'), "en 러닝타임 점수Title");
  ok(!en.includes('JSON 내보내기'), "en 보고서에 중국 수출 태그가 포함되어 있지 않습니다.");
  ok(!en.includes('품질 게이트'), "en 보고서에 중국 꽃 카드 태그가 포함되어 있지 않습니다.");
  ok(!en.includes('대사집'), "en 보고서에는 중국어 번역집 태그가 포함되어 있지 않습니다.");
  ok(!en.includes('품질 게이트') && !en.includes('대사집'), 'en 보고서에 한국어 화면 라벨 없음');
  const enBare = renderHtml(FIXTURE, { lang: 'en' });
  ok(enBare.includes('outline.json not provided'), 'en 건너뜀 안내도 영어로');
}
{
  const mdEn = renderMarkdown(FIXTURE, { ...CTX, lang: 'en' });
  ok(mdEn.includes('## Episode 1'), "en md 에피소드 제목이 영어로 되어 있어요");
  ok(mdEn.includes('## Line book'), "en md 번역집The title is in English");
}
{
  const doc = clone(FIXTURE);
  doc.lang = 'en';
  ok(renderMarkdown(doc, CTX).includes('## Episode 1'), "script.json 최상위 lang 필드가 적용됩니다.");
  ok(renderMarkdown(doc, { ...CTX, lang: 'ko' }).includes('## 1화'), "--lang은 JSON의 lang 필드보다 우선합니다.");
  ok(renderMarkdown(doc, { ...CTX, lang: 'ko' }).includes('## 1화'), '--lang ko 가 JSON lang보다 우선');
  doc.lang = 'ko';
  ok(renderMarkdown(doc, CTX).includes('## 1화'), 'JSON lang ko → 중국어 화면');
}
{
  // 한국어판 규칙: 알 수 없는 언어는 ko로 떨어진다(I18N[lang] ?? I18N.ko)
  const fr = renderHtml(FIXTURE, { ...CTX, lang: 'fr' });
  ok(fr.includes('<html lang="ko">') && fr.includes('품질 게이트'), '비내장 언어는 ko로 회귀');
}

// 병변 배너
{
  const doc = clone(FIXTURE);
  doc.episodes[1].hook = ''; // 갈고리 절벽 문을 뚫고
  const h = renderHtml(doc, CTX);
  ok(h.includes('class="galert"'), "문은 오래되지 않았으며 페이지 상단에 포커스 배너가 걸려 있습니다.");
  ok(h.includes('gatepill fail'), "배지가 빨간색으로 변합니다.");
  ok(h.includes('1개 미통과'), 'ko 미통과 배너 문구');
}

// XSS: 모든 모델 데이터가 esc를 통해 전달됩니다.
{
  const doc = clone(FIXTURE);
  doc.source = '<script>alert(1)</script>';
  doc.episodes[0].scenes[0].flow.push({ speaker: 'C03', line: '<img src=x onerror=alert(1)>' });
  const h = renderHtml(doc);
  ok(!h.includes('<script>alert(1)</script>'), "제목이 이스케이프되었습니다.");
  ok(!h.includes('<img src=x'), "줄이 이스케이프되었습니다.");
  ok(h.includes('\\u003c'), "</script 잘림을 방지하려면 포함된 JSON <을 \\u003c로 변환하세요.");
}


{
  const gateEn = renderHtml(FIXTURE, { ...CTX, lang: 'en' });
  ok(gateEn.includes('Episode duration within ±15%'), "EN에서 보고된 품질 모듈 태그가 변환되었으며 임계값은 변경되지 않았습니다. 유지");
  ok(gateEn.includes('Every line ≤ 50 characters'), '영어 화면에서도 대사 상한은 50자');
  ok(!gateEn.includes("각 에피소드의 지속 시간이 목표에 맞춰져 있습니다."), "EN은 중국 문 라벨이 더 이상 나타나지 않는다고 보고했습니다.");
  ok(!gateEn.includes('회차별 러닝타임'), 'EN 보고서에 한국어 게이트 라벨 없음');
}
console.log(`✓ ${passed} 항목 자체 테스트 모두 통과`);
