#!/usr/bin/env node
// novel-storyboard 자체 테스트: 모델 조정 없음, 할당량 사용 없음, 결정론적 논리만 테스트됨.

// 항상 사실인 가짜 테스트가 아니라 실제로 차단한다는 것을 증명하세요.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CAMERA_MOVES_KO,
  contentLangOf,
  dialogueTag,
  frameHasSize,
  GATE_MSG,
  SEEDANCE_NO_SUBTITLES,
  speechLangOf,
  DEFAULT_PARAMS,
  exportPack,
  H3_I2VA_LINE,
  SHOT_SIZES,
  computeStats,
  cutStarts,
  expandScript,
  GATE_LOG,
  gateLogEntries,
  gateReport,
  summarizeGateLog,
  h3AlignmentLine,
  h3CutSlices,
  h3CutTime,
  h3Remainder,
  loadRecipes,
  parseCardFields,
  paramsOf,
  recipeDrift,
  renderHtml,
  renderMarkdown,
  SEEDANCE_NO_TWINS,
  seedancePrompt,
  seedFromScript,
  segSeconds,
  shotTimes,
  shotTimesIssue,
  slug,
  validateStoryboard,
} from './novel-storyboard.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, '../examples/나루터-storyboard.json'), 'utf8'));
const SCRIPT = JSON.parse(readFileSync(join(here, '../references/test-fixtures/upstream/나루터-script.json'), 'utf8'));
const OUTLINE = JSON.parse(readFileSync(join(here, '../references/test-fixtures/upstream/나루터-outline.json'), 'utf8'));
const CAST = JSON.parse(readFileSync(join(here, '../references/test-fixtures/upstream/나루터-cast.json'), 'utf8'));
const ART = JSON.parse(readFileSync(join(here, '../references/test-fixtures/upstream/나루터-art.json'), 'utf8'));
const CTX = { script: SCRIPT, outline: OUTLINE, cast: CAST, art: ART };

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
const gate = (doc, id, ctx = CTX) => gateReport(doc, ctx).find((g) => g.id === id);

/* ---------------- expandScript ---------------- */

const expanded = expandScript(SCRIPT);
eq(expanded.size, 6, "총 6개의 대본 에피소드가 펼쳐진다");
const e1 = expanded.get(1);
eq(e1.scenes.length, 2, "1화 2회");
eq(e1.scenes[0].beats.length, 13, "1씬 13발");
eq(e1.scenes[1].beats.length, 22, "Scene 2 22비트");
eq(e1.scenes[0].beats[0].kind, 'action', "비트 1은 액션입니다");
eq(e1.scenes[0].beats[0].seconds, 3.4, '기존 대본에서 지정한 행동 시간 3.4초를 보존한다');
eq(e1.scenes[0].beats[2].speaker, 'C03', "스피커가 있는 라인");
eq(e1.targetSeconds, 120, "목표 초가 나왔습니다.");
eq(expandScript(null).size, 0, "빈 스크립트는 축소되지 않습니다.");
{
  const flow = [
    { action: '봉투를 집는다.' },
    { speaker: 'C01', line: '여기 있어요.', delivery: '봉투를 건네며 말한다.' },
    { action: '상대가 눈을 피한다.', seconds: 0.75 },
  ];
  const script = { episodes: [{ ep: 1, scenes: [{ flow }] }] };
  const board = seedFromScript(script);
  const [opening, speech, reaction] = board.episodes[0].seedScenes[0].beats;
  eq(opening.seconds, 1, '별도 시간을 적지 않은 행동을 콘티에 1초로 전달한다');
  eq(reaction.seconds, 0.75, '대본의 반응 시간을 콘티 생성 초안에 그대로 전달한다');
  eq(speech.text, flow[1].line, '확정 대사의 원문을 유지한다');
  eq(speech.seconds, 0.8, '대사와 함께하는 동작을 발화 시간에 담는다');
  eq(speech.delivery, flow[1].delivery, '동시에 할 동작도 콘티에 전달한다');
  eq(expandScript(script).get(1).targetSeconds, undefined, '새 작품에 회차 길이를 지정하지 않는다');
  script.params = { actionSeconds: 3.4, minCutSeconds: 2 };
  const custom = seedFromScript(script);
  eq(custom.params.minCutSeconds, 2, '작품에서 지정한 컷 하한을 콘티에 전달한다');
  eq(custom.episodes[0].seedScenes[0].beats[0].seconds, 3.4, '작품에서 지정한 행동 추정치를 유지한다');
  eq(custom.episodes[0].seedScenes[0].beats[2].seconds, 0.75, '작품의 공통 추정치보다 구체적인 행동 시간이 우선한다');
}

/* ---------------- H3 뼈대 도출 ----------------*/

eq(h3CutTime(3), '00:03.000', "포인트컷 시간 형식은 분:초입니다. 밀리초");
eq(h3CutTime(6.5), '00:06.500', "0.5초 컷 포인트");
eq(h3CutTime(65), '01:05.000', "분 후에 수행");
eq(cutStarts([{ seconds: 3 }, { seconds: 4 }, { seconds: 3 }]).join(','), '0,3,7', "컷팅 포인트 = 이전 촬영의 누적 초");
{
  const cuts = [2.51, 2.53, 2.001, 2].map(seconds => ({ seconds }));
  eq(cutStarts(cuts).join(','), '0,2.51,5.04,7.041', '컷 경계를 밀리초까지 보존한다');
  ok(h3AlignmentLine(cuts).includes('7.041-second mark'), 'H3 키프레임도 같은 시각을 가리킨다');
  eq(h3CutTime(7.041), '00:07.041', '밀리초를 H3 컷 시각으로 표시한다');
  eq(h3CutTime(59.9999), '01:00.000', '다음 분으로 반올림되는 시각을 올바르게 표시한다');
}
eq(h3AlignmentLine([{ seconds: 5 }]), H3_I2VA_LINE, "기본 영어: 싱글샷 세그먼트는 공식 I2VA 고정 문장 패턴을 사용합니다.");
{
  const line = h3AlignmentLine([{ seconds: 3 }, { seconds: 4 }]);
  ok(line.startsWith('How the reference pictures align with the target video — '), "기본 영어: 다층 장면에서는 공식 정렬 문장 구조를 사용합니다.");
  ok(line.includes('Picture 1 (from Shot 1) aligns with the 0.00-second mark'), "메인콘티 이미지nail 0.00초");
  ok(line.includes('Picture 2 (from Shot 2) aligns with the 3.00-second mark'), "서브스토리보드 핀은 자체 컷 포인트를 고정합니다.");
}
{
  const slices = h3CutSlices('integrated_multimodal_description:\n[Shot 1] aa\n[Shot 2] bb\n\noverall_soundscape: x', 2);
  ok(slices[0].includes('aa') && !slices[0].includes('bb'), "[Shot k] 슬라이스가 서로의 경계를 넘지 않음");
  ok(slices[1].includes('bb') && !slices[1].includes('x'), "슬라이싱은 사운드스케이프 필드를 잠식하지 않습니다.");
  const koSlices = h3CutSlices('통합 시청각 묘사:\n[숏 1] aa\n[숏 2] bb\n\n전체 사운드스케이프: x', 2, 'ko');
  ok(koSlices[0].includes('aa') && koSlices[1].includes('bb'), "한국어 모드에서 [숏 k]를 눌러 슬라이스하세요.");
}
eq(segSeconds({ cuts: [{ seconds: 3 }, { seconds: 4.5 }] }), 7.5, "세그먼트 초 = 샷의 합계");

/* ---------------- computeStats ---------------- */

const stats = computeStats(FIXTURE, SCRIPT);
eq(stats.totals.segments, 10, "10개의 단락 샘플");
eq(stats.totals.cuts, 34, "34개의 스토리보드 샘플");
eq(stats.totals.seconds, 119, "총 초");
eq(stats.totals.targetSeconds, 120, "목표 시간(초)");
ok(stats.totals.avgCutSeconds >= 3 && stats.totals.avgCutSeconds <= 4, "모든 것이 평균적으로 약 3초 동안 지속됩니다 - 짧은 플레이 리듬");
eq(stats.batches.length, 2, "두 개의 배치 생성 (S02 짙은 안개가 낀 새벽 / S01 Morning Fog)");
ok(stats.batches[0].segments.length + stats.batches[1].segments.length === 10, "배치는 모든 세그먼트를 포괄합니다.");
eq(stats.dialogue.length, 19, "1화의 19줄은 모두 맞습니다.");
ok(stats.dialogue.every((d) => /^E01-\d{2}$/.test(d.segment) && d.cut >= 1), "단일 밴드 세그먼트 번호 및 절단 순서 정렬");
eq(stats.episodes[0].withLines, 10, "세그먼트 분할 수 ——이 예는 각 단락에 줄이 있으며 순수한 그림은 스토리보드 수준에서 수집됩니다.");
eq(paramsOf({}).maxSegmentSeconds, 30, "기본 세그먼트 상한은 Seedance 2.5 Flash 한 번 생성 길이인 30초");
eq(paramsOf({}).maxCutSeconds, null, '편집 컷에는 기본 상한이 없다');
eq(paramsOf(FIXTURE).maxCutSeconds, 5, '기존 예제의 5초 설정을 존중한다');



ok(gateReport(FIXTURE, CTX).every((g) => g.ok), "샘플은 모든 업스트림 부서를 통과했습니다.");
eq(gateReport(FIXTURE, CTX).length, 18, "18개의 문");
{
  const gates = gateReport(FIXTURE, {});
  ok(gates.every((g) => g.ok), "업스트림 없이 통과(화해 게이트 건너뛰기)");
  ok(gates.find((g) => g.id === 'coverage').detail.includes('건너뜀'), "조용히 말하지 않고 명확하게 말하기 위해 건너뛰기 (기본적인 이야기는 한국어)");
}




{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[3].beats = [5, 5]; // 비트 4 청구되지 않음
  const g = gate(doc, 'coverage');
  ok(!g.ok, "비트가 있었는데 아무도 주장하지 않아서 정지당했어요");
  ok(g.detail.includes('맡은 컷이 없음'), "이름으로 전화");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[3].beats = [3, 5]; // 샷 3은 양 당사자가 주장했습니다.
  ok(gate(doc, 'coverage').detail.includes('중복으로 맡음'), "컷 번호를 얻으려면 클레임 포인트를 반복하세요.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].beats = [1, 99];
  ok(!gate(doc, 'coverage').ok, "경계를 넘을 때 비트 간격이 차단되었습니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments = doc.episodes[0].segments.filter((s) => s.sceneIndex !== 1);
  ok(gate(doc, 'coverage').detail.includes('전체에 컷이 없음'), "전체 필드가 차단되었습니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[1].sceneIndex = 2; // E01-03가 좌절을 겪다
  ok(!gate(doc, 'coverage').ok, "이벤트 순서대로 배치되어 차단됨");
}
// segment-cap
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].seconds = 30; // 세그먼트 총 시간이 30초를 넘는다
  const g = gate(doc, 'segment-cap');
  ok(!g.ok, "세그먼트 합계가 30초를 넘으면 막는다");
  ok(g.detail.includes('E01-01'), "세그먼트에 대한 롤 호출");
}
{
  const cuts = [8, 8, 8, 6.01].map(seconds => ({ seconds }));
  const seg = { id: 'E01-01', sceneIndex: 1, cuts };
  const board = { episodes: [{ ep: 1, segments: [seg] }] };
  eq(segSeconds(seg), 30.01, '컷 합계를 소수 첫째 자리로 잘라내지 않는다');
  eq(computeStats(board).totals.seconds, 30.01, '콘티 보고서도 같은 합계를 쓴다');
  ok(!gate(board, 'segment-cap', {}).ok, '네 컷이 개별 상한을 지켜도 합계 30.01초는 거부한다');
  cuts[3].seconds = 6;
  ok(gate(board, 'segment-cap', {}).ok, '정확히 30초인 세그먼트를 허용한다');
}
// cut-length
{
  const doc = clone(FIXTURE);
  delete doc.params;
  const seg = doc.episodes[0].segments[0];
  doc.episodes[0].segments = [seg];
  seg.cuts = seg.cuts.slice(0, 2);
  for (const cut of seg.cuts) cut.seconds = 4;
  ok(gate(doc, 'cut-length').ok, '4초 컷 두 개를 연속으로 쓸 수 있다');
  ok(gate(doc, 'segment-cap').ok, '두 컷을 묶은 8초 생성 세그먼트가 통과한다');
  seg.cuts[0].seconds = 9;
  ok(gate(doc, 'cut-length').ok, '기본 상한이 없어 장면에 맞춘 9초 컷도 통과한다');
  doc.params = { maxCutSeconds: 4 };
  seg.cuts[0].seconds = 4.01;
  const g = gate(doc, 'cut-length');
  ok(!g.ok && g.detail.includes('E01-01#1'), '작품에서 지정한 상한을 넘으면 해당 컷을 표시한다');
  delete doc.params;
  seg.cuts[0].seconds = 1;
  seg.cuts[1].seconds = 0.75;
  ok(gate(doc, 'cut-length').ok, '별도 설정 없이 1초 도입과 0.75초 반응을 허용한다');
  for (const seconds of [0, -1, '0.75', null, undefined]) {
    seg.cuts[0].seconds = seconds;
    ok(!gate(doc, 'cut-length').ok, '편집 컷의 길이는 0보다 큰 숫자여야 한다');
  }
  seg.cuts[0].seconds = 2;
  doc.params = { minCutSeconds: 2 };
  ok(!gate(doc, 'cut-length').ok, '작품에서 지정한 2초 하한보다 짧은 반응 컷을 표시한다');
  seg.cuts[1].seconds = 2;
  ok(gate(doc, 'cut-length').ok, '작품에서 지정한 최소 길이를 충족하면 통과한다');
}
{
  const doc = clone(FIXTURE);
  doc.params = { maxCutSeconds: 3 };
  ok(!gate(doc, 'cut-length').ok, "상한을 3초로 강화한 후에는 원본 샘플이 더 이상 표준을 충족하지 않습니다.");
}
// dialogue-fit
{
  const opening = '그날 마지막 기차가 떠나기 전에 플랫폼으로 달려갔어.';
  const ending = '그런데 네가 내 손에 쥐여 준 표에는 내일 날짜가 적혀 있었어.';
  const scene = { flow: [{ speaker: 'C01', line: opening + ' ' + ending }] };
  const ctx = { script: { episodes: [{ ep: 1, scenes: [scene] }] } };
  const segment = { id: 'E01-01', sceneIndex: 1, cuts: [{ beats: [1, 1], seconds: 4 }] };
  const doc = { episodes: [{ ep: 1, segments: [segment] }] };
  ok(!gate(doc, 'dialogue-fit', ctx).ok, '긴 발화를 4초 컷 하나에 억지로 넣으면 실패한다');
  scene.flow = [opening, ending].map(line => ({ speaker: 'C01', line }));
  segment.cuts.push({ beats: [2, 2], seconds: 4 });
  for (const id of ['coverage', 'dialogue-fit', 'cut-length', 'segment-cap']) {
    ok(gate(doc, id, ctx).ok, `같은 화자의 긴 대사를 구절 단위로 두 컷에 이어 담는다 (${id})`);
  }
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments.find((s) => s.id === 'E01-05');
  seg.cuts[0].seconds = 4; // 라인 4.4초
  const g = gate(doc, 'dialogue-fit');
  ok(!g.ok, "내 대사가 스토리보드에 맞지 않아서 차단되었습니다.");
  ok(g.detail.includes('E01-05#1'), "이름으로 전화");
}
// ep-duration
{
  const doc = clone(FIXTURE);
  for (const s of doc.episodes[0].segments) for (const c of s.cuts) c.seconds = Math.min(5, c.seconds + 2);
  ok(gate(doc, 'ep-duration').detail.includes('초과'), "총 시간을 초과하여 글을 작성하여 차단되었습니다.");
}
{
  const doc = clone(FIXTURE);
  for (const s of doc.episodes[0].segments) for (const c of s.cuts) c.seconds = Math.max(2, c.seconds - 2);
  ok(gate(doc, 'ep-duration').detail.includes('부족'), "내가 빚진 총 시간을 쓰는 것이 차단되었습니다.");
}
// crowd
{
  const doc = clone(FIXTURE);
  const cut = doc.episodes[0].segments.find((s) => s.id === 'E01-09').cuts[2];
  cut.characters = ['C01', 'C02', 'C03', 'C04'];
  ok(!gate(doc, 'crowd').ok, "같은 프레임에 탄 4명이 분해 지시도 없이 멈춰 섰다.");
  cut.note = "와이드샷 설명 후 즉시 앞뒤로 전환";
  ok(gate(doc, 'crowd').ok, "분해 지침과 함께 출시됩니다.");
}
// segment-id
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[3].id = 'E01-99';
  const g = gate(doc, 'segment-id');
  ok(!g.ok, "계정이 차단되었습니다");
  ok(g.detail.includes('E01-04'), "해당 세그먼트 번호를 보고합니다.");
}
// size-phrase
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].frame = "짙은 안개가 낀 강둑을 따라 비포장도로, 심지유가 포옹하는 나쁜은 여행가방";
  ok(!gate(doc, 'size-phrase').ok, "콘티 이미지 경관이 부족하여 차단되었습니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].size = '익스트림 와이드샷';
  ok(!gate(doc, 'size-phrase').ok, "Jingbie는 열거형에서 차단되지 않습니다.");
}
// camera-phrase
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].camera = "푸시";
  ok(!gate(doc, 'camera-phrase').ok, "카메라의 움직임은 H3 어휘 목록에 없어 차단됩니다.");
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.h3Prompt = seg.h3Prompt.replace('a tracking shot follows her', 'the camera follows her');
  const g = gate(doc, 'camera-phrase');
  ok(!g.ok, "[Shot k] 단락에 움직임 거울이라는 단어를 쓰지 않아서 차단되었습니다.");
  ok(g.detail.includes('E01-01#1'), "이름으로 전화");
}
// h3-structure — 스토리보드 구조에서 파생된 정렬 지침, 축어적으로 확인됨
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].seconds = 4; // 지속 시간이 변경되었지만 프롬프트 단어가 그에 따라 변경되지 않았습니다.
  ok(gate(doc, 'h3-structure').detail.includes('맞지 않음'), "분할 초가 변경되면 이전 정렬 지침이 더 이상 일치하지 않습니다.");
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.h3Prompt = seg.h3Prompt.replace('[Shot 2] At 00:03.000,', '[Shot 2] At 00:03.500,');
  const g = gate(doc, 'h3-structure');
  ok(!g.ok, "컷오프 순간과 샷의 누적 시간(초)이 일치하지 않아 차단되었습니다.");
  ok(g.detail.includes('컷 시점'), "어느 순간이 잘못됐는지 말해줘");
}
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.h3Prompt = seg.h3Prompt.replace('overall_soundscape:', 'ambient_sound:');
  ok(gate(doc, 'h3-structure').detail.includes('핵심 필드'), "세 개의 필드가 누락되면 차단됩니다.");
}
// h3-dialogue
{
  const doc = clone(FIXTURE);
  const seg = doc.episodes[0].segments[0];
  seg.h3Prompt = seg.h3Prompt.replace('배 탑니다! 강 건널 분은 서둘러요.', 'the ferryman calls out.');
  const g = gate(doc, 'h3-dialogue');
  ok(!g.ok, "라인이 <d> 블록에 들어가지 않아 차단되었습니다.");
  ok(gate(doc, 'h3-dialogue', {}).detail.includes('건너뜀'), "대본이 없을 땐 건너뛰고 명확하게 했어요");
}
// h3-lang — 언어 및 설정의 양방향 조정(기본 영어 = 공식 구경)
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].h3Prompt += "짙은 안개가 대기를 가득 채웠습니다.";
  ok(!gate(doc, 'h3-lang').ok, "<d> 줄 바깥쪽에 영어 프롬프트 단어가 중국어와 섞여서 차단되었습니다.");
}
{
  const doc = clone(FIXTURE);
  doc.promptLang = 'ko';
  ok(!gate(doc, 'h3-lang').ok, "설정은 중국어이지만 본문은 영어로 되어 있어 차단되어 있습니다. 언어 전환은 양방향으로 작동합니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].h3Prompt = doc.episodes[0].segments[0].h3Prompt.replace('the old ferryman squatting', '주 노인 squatting');
  ok(!gate(doc, 'prompt-no-names').ok, "영어 모드에서는 H3에 있는 사람의 이름이 차단됩니다.");
}
{
  const doc = clone(FIXTURE);
  doc.promptLang = 'ko';
  doc.episodes[0].segments[0].h3Prompt += "주 노인은 뱃머리에 섰다.";
  ok(!gate(doc, 'prompt-no-names').ok, "중국어 모드 H3는 개인 이름도 금지합니다. 공식 표준이며 언어에 따라 변경되지 않습니다.");
}
eq(h3Remainder("a <d>[Korean] 안녕하세요</d> b \"열어요\" c"), 'a   b   c', "h3Remainder는 <d> 블록과 화면 텍스트를 제거합니다.");
// frame-prompt
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].frame = 'medium shot of a young woman running through fog';
  ok(!gate(doc, 'frame-prompt').ok, "콘티 이미지 영어로 작성하면 차단되었습니다 - 중국어입니다");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].frame = '  ';
  ok(!gate(doc, 'frame-prompt').ok, "비어있는 콘티 이미지가 중지되었습니다");
}
// 프롬프트 없음 이름: 이름은 스토리보드에서 직접 호출되며, 비디오 텍스트에서는 이름이 금지됩니다.
ok(FIXTURE.episodes[0].segments[0].cuts[0].frame.includes('심지유'), "이름으로 부르는 콘티 이미지의 예시");
ok(gate(FIXTURE, 'prompt-no-names').ok, "콘티 이미지에 있는 이름은 허용됩니다 - 걸려 있는 설정 그림을 가리킵니다.");
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot += ", 심지유가 뒤를 돌아보았다.";
  const g = gate(doc, 'prompt-no-names');
  ok(!g.ok, "Seedance 긴 본문이 캐릭터명이 나와 차단되었습니다");
  ok(g.detail.includes('E01-01#1'), "이름으로 전화");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[1].shot += ' 주 어르신이 쪼그려 앉는다'; // 캐스트의 별칭
  ok(!gate(doc, 'prompt-no-names').ok, "문자 별칭도 차단됩니다.");
}
// composition
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].segments[2].blocking;
  const g = gate(doc, 'composition');
  ok(!g.ok, "Duanqi 차단이 차단되었습니다 - 순수 참고 사진이 공개되면 그 사람이 어디에 있는지 명확하게 명시할 수 있는 유일한 곳입니다.");
  ok(g.detail.includes('E01-03'), "세그먼트에 대한 롤 호출");
}
{
  const doc = clone(FIXTURE);
  delete doc.episodes[0].segments[0].cuts[2].lens;
  delete doc.episodes[0].segments[0].cuts[2].eyeline;
  const g = gate(doc, 'composition');
  ok(!g.ok && g.detail.includes('E01-01#3') && g.detail.includes('lens / eyeline'), "누락된 항목은 무엇입니까?");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].stability = "아키라";
  ok(!gate(doc, 'composition').ok, "열거형에서 안정성이 차단되지 않습니다.");
}
// seedance-shot
for (const [bad, why] of [
  ['', "카메라 텍스트 누락"],
  ['A young woman runs through the fog.', "영어"],
  ["젊은 여성이 3초 동안 달렸다", "초 단위로 기록됨"],
  ["00:03 젊은 여자가 멈춘다", "타임코드를 썼다"],
  ["【숏1】젊은 여자가 멈춘다", "카메라라는 번호를 썼습니다"],
  ['젊은 여성이 멈춘다（구도 참조 @이미지2）', '이미지 참조를 직접 쓴 경우'],
  ['젊은 여성이 멈춘다（구도 참조 @\u56fe\u72472）', '이전 이미지 참조 표기를 직접 쓴 경우'],
  ["[샷 2] 멈춰선 젊은 여성", "H3 태그를 작성했습니다."],
  ["그 젊은 여자는 {문제 없어요}라고 말했습니다.", "내가 직접 글을 썼습니다. {}"],
]) {
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].shot = bad;
  ok(!gate(doc, 'seedance-shot').ok, `Seedance 숏 본문이 ${why}중지되었습니다`);
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].soundscape = "<발소리>";
  doc.episodes[0].segments[0].music = "(베이스 현)";
  const g = gate(doc, 'seedance-shot');
  ok(!g.ok && g.detail.includes('soundscape') && g.detail.includes('music'), "사운드스케이프 및 사운드트랙에 대한 내장 기호가 차단됩니다. 프로그램이 해당 기호를 트랩합니다.");
}
// refs
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].characters = ['C05'];
  ok(!gate(doc, 'refs').ok, "자리에 없는 사람은 정지됨");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].props = ['P02'];
  ok(!gate(doc, 'refs').ok, "사이트에 없는 소품은 차단됩니다");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].sceneIndex = 9;
  ok(!gate(doc, 'refs').ok, "존재하지 않는 세션이 차단되었습니다.");
}

/* ---------------- 카메라 레시피 카드 라이브러리(옵션 장착) ----------------*/
/*
 * 제한된 서문 파싱은 이 스킬 자체로 작성됩니다(고의적으로 Shot-recipes.mjs를 가져오지 않음,
 * 두 기술 모두 누구나 실행할 수 있으므로 파서, 로더 및 게이트 수준에서 어설션이 있어야 합니다.
 */

{
  const card = parseCardFields(`---
id: demo-card
name: 시험 카드
name_en: Demo Card
category: dialogue
cuts: [2, 3]
sizes: [medium, close]
cameras: [Static Shot, Push In]
must_phrases: [어깨 너머, 흐릿한 앞쪽 어깨]
---

## 의도

텍스트를 하나도 읽지 마십시오.
`);
  eq(card.id, 'demo-card', "ID를 얻기 위한 제한된 구문 분석");
  eq(card.name_en, 'Demo Card', "영문 카드 이름도 기계 필드입니다.");
  eq(card.cuts.join(','), '2,3', "인라인 배열의 정수를 숫자로 변환");
  eq(card.must_phrases.length, 2, "필수 문구는 쉼표로 구분됩니다.");
  eq(card.category, undefined, "문에서 사용하지 않는 필드는 수집되지 않습니다.");
  eq(parseCardFields("서론 없음"), null, "머리말 없는 카드는 아니죠");
  eq(parseCardFields("---\n이름: 아이디 없음\n---"), null, "아이디가 없으면 카드가 아닙니다.");
}

const CARDS = loadRecipes(join(here, '../references/test-fixtures/shot-recipes'));

/* ---------------- 프롬프트 단어 사양의 계층화 ----------------*/

// 카메라 텍스트의 내용 규칙은 Shot-writing.md에 한 번만 작성됩니다. 두 프로토콜 사양 모두 이를 기반으로 합니다.
// 과거에 H3 사본에는 "공통 행동 원칙"이 있었지만 Seedance 사본에는 없었습니다. 이는 두 사본 모두에서 발생하게 되어 있었습니다.
{
  const refs = join(here, '../references');
  const common = readFileSync(join(refs, 'shot-writing.md'), 'utf8');
  const h3 = readFileSync(join(refs, 'h3-prompt.md'), 'utf8');
  const seedance = readFileSync(join(refs, 'seedance-prompt.md'), 'utf8');
  ok(common.includes('일반 동작 원칙'), "공통 레이어는 공통 동작 원칙(일반 동작 원칙)을 작성합니다.");
  ok(h3.includes('shot-writing.md') && seedance.includes('shot-writing.md'), "두 프로토콜 사양 모두 공통 계층을 가리킵니다.");
  // 그림 스타일은 영화 제작 시 호출자가 추가합니다. 이는 구조적 예에 하드 코딩되어 있으며 모델은 이를 복사합니다.
  ok(!/cold gray-green|회녹색|Cinematic, live-action/.test(h3), "H3 표준 예제는 더 이상 하드 코딩되지 않습니다.");

  // 사양에서는 표시가 허용되지 않는 태그의 이름을 지정합니다. 금지된 단어가 포함된 줄 전체를 제거한 후에는 나머지 텍스트에 금지된 단어가 포함되어서는 안 됩니다.
  const seedanceTaught = seedance.split('\n').filter((line) => !/쓰지 않|붙이지 않|않는다|금지|막/.test(line)).join('\n');
  ok(!/\[Shot \d|<Picture|<d>/.test(seedanceTaught), "Seedance 사양은 H3 구문을 가르치지 않습니다(열거 금지 제외).");
  // 공식 기호 사양: 라인 {}, 음향 효과 <>, 음악(). 우리는 중국어 따옴표를 스스로 만들었습니다.
  ok(/대사[^\n]*`\{\}`/.test(seedance), "Seedance 사양은 공식 {} 줄 표기법을 사용합니다.");
  ok(/효과음[^\n]*`<>`/.test(seedance) && /음악[^\n]*`（）`/.test(seedance), "Seedance 사양은 공식 <> 및 () 기호를 사용합니다.");
  // 관계자는 정확한 초가 불안정하며 시간 레이어는 카메라 시퀀스를 사용한다고 밝혔습니다.
  ok(/0–3초[^\n]*쓰지 않습니다/.test(seedance), "Seedance 사양은 텍스트 쓰기 초를 금지합니다.");
  ok(/숏 하나에는 카메라 무빙 하나만/.test(seedance), "Seedance 사양에는 단일 카메라가 필요합니다.");
  ok(/삼면도 \/ 다면도를 인물 참조로 쓰지 않는다/.test(seedance), "Seedance 사양으로 인해 다중 뷰 참조가 비활성화됩니다.");
  // 액션 시조는 같은 층에 거주하며 양쪽이 공유합니다.
  ok(/외화/.test(common) && /신체 세분화/.test(common), "공통 레이어에는 공식 액션 작성 방법이 포함되어 있습니다.");
  ok(/<d>\[Korean\]/.test(h3), 'H3 규범: 한국어 대사는 <d>[Korean]');
}
eq(CARDS.size, 3, "가장 작은 카드 소지자는 세 장의 카드를 모두 읽을 수 있습니다.");
ok(CARDS.get('ots-shot-reverse').must_phrases.includes('over-the-shoulder'), "실제 카드에서 읽어야 할 필수 문구");
eq(CARDS.get('ots-shot-reverse').cuts[0], 2, "실제 카드에서 읽을 수 있는 공백 수의 하한선");
eq(loadRecipes(join(here, "../존재하지 않는 디렉토리")).size, 0, "디렉토리가 존재하지 않으며 충돌하지 않습니다.");

const SHOTS = { ...CTX, recipes: CARDS };

const withRecipe = () => {
  const doc = clone(FIXTURE);
  const cuts = doc.episodes[0].segments.find((s) => s.id === 'E01-05').cuts;
  for (const i of [0, 1]) {
    cuts[i].recipe = 'ots-shot-reverse';
    cuts[i].frame += ', over-the-shoulder framing with a blurred foreground shoulder';
  }
  return doc;
};

// 건너뛰기 조건은 "레시피를 사용한 컷 없음"이 아니라 "샷 없음"입니다.
{
  const g = gate(FIXTURE, 'shot-recipe');
  ok(g.ok, "카드 없이 쿠벤문 통과");
  ok(g.detail.includes('건너뜀'), "건너 뛰고 명확하게 말하세요. 침묵하지 마세요");
}
{
  // 클램프 자체에는 두 개의 실제 참조(E01-06#1 직접 전달/E01-09#1 삽입 비트)가 있습니다.
  // 따라서 "전체 기사에 인용 없음"의 경우 레시피를 제거한 복사본을 시도해야 합니다.
  const bare = JSON.parse(JSON.stringify(FIXTURE));
  for (const s of bare.episodes.flatMap((e) => e.segments)) for (const c of s.cuts) delete c.recipe;
  const g = gate(bare, 'shot-recipe', SHOTS);
  ok(g.ok, "카쿠에 실패했지만 전체 기사에서 레시피를 인용하지 않은 경우에도 합격으로 간주됩니다.");
  eq(g.detail, '이번 배치의 컷은 레시피를 참조하지 않음', "인용이 없더라도 명확하게 명시하고, 침묵하지 않습니다.");
  eq(gate(bare, 'shot-recipe', { ...SHOTS, lang: 'ko' }).detail, '이번 배치의 컷은 레시피를 참조하지 않음', '레시피 미사용 안내');
}
{
  // 예는 표준입니다. 공식은 실제로 고정 장치에 걸려 있으며, 문은 걸어 놓은 후 통과할 수 있습니다.
  const refs = FIXTURE.episodes.flatMap((e) => e.segments).flatMap((s) => s.cuts).filter((c) => c.recipe);
  eq(refs.length, 2, "클램프에는 두 개의 실제 레시피 참조가 있습니다.");
  const g = gate(FIXTURE, 'shot-recipe', SHOTS);
  ok(g.ok, "고정 장치의 레시피가 전체 인용되어 있습니다.");
  eq(g.detail, '', "메모를 남기지 않고 통과");
}
{
  const g = gate(withRecipe(), 'shot-recipe', SHOTS);
  ok(g.ok, "모든 규정 준수 참조가 통과되었습니다.");
  eq(g.detail, '', "메모를 남기지 않고 통과");
}
// 고장 1: ID가 카드 라이브러리에 없습니다.
{
  const doc = withRecipe();
  doc.episodes[0].segments.find((s) => s.id === 'E01-05').cuts[0].recipe = 'no-such-card';
  const g = gate(doc, 'shot-recipe', SHOTS);
  ok(!g.ok, "존재하지 않는 레시피에 대한 참조가 차단되었습니다.");
  ok(g.detail.includes('E01-05#1') && g.detail.includes('레시피 라이브러리에 없음'), "세그먼트 번호# 컷 순서에 대한 롤 호출");
}
// 분석 2: 필수 문구가 프레임에 들어가지 않습니다.
{
  const doc = withRecipe();
  const cuts = doc.episodes[0].segments.find((s) => s.id === 'E01-05').cuts;
  cuts[1].frame = cuts[1].frame.replace('blurred foreground shoulder', 'soft foreground');
  const g = gate(doc, 'shot-recipe', SHOTS);
  ok(!g.ok, "콘티 이미지 필수 문구가 차단되었습니다");
  ok(g.detail.includes('E01-05#2'), "이름으로 전화");
  ok(g.detail.includes('오버숄더 숏과 리버스 숏') && g.detail.includes('blurred foreground shoulder'), "레시피 이름 + 누락된 문구 텍스트 - 샷 레시피 확인 문구와 일치함");
}
{
  const doc = withRecipe();
  const cuts = doc.episodes[0].segments.find((s) => s.id === 'E01-05').cuts;
  cuts[0].frame = cuts[0].frame.replace('over-the-shoulder', 'Over-The-Shoulder');
  ok(gate(doc, 'shot-recipe', SHOTS).ok, "구문 판단은 양쪽 모두 소문자이며 대문자 사용은 영향을 미치지 않습니다.");
}
// 고장 3: 다중 프레임 수식의 행 길이가 충분하지 않습니다.
{
  const doc = withRecipe();
  delete doc.episodes[0].segments.find((s) => s.id === 'E01-05').cuts[1].recipe;
  const g = gate(doc, 'shot-recipe', SHOTS);
  ok(!g.ok, "두 개의 수식 상자 중 하나만 차단되었습니다.");
  ok(g.detail.includes('E01-05#1') && g.detail.includes('2컷 연속'), "멀티프레임 레시피는 동일한 레시피의 연속된 스토리보드로 표현됩니다.");
}
// 장면 분리/이동에 대한 게이트가 없는 것을 권장하며, 편차만 보고서에 기록되어야 합니다.
{
  const doc = withRecipe();
  const cut = doc.episodes[0].segments.find((s) => s.id === 'E01-05').cuts[0];
  cut.size = 'extreme-wide';
  ok(gate(doc, 'shot-recipe', SHOTS).ok, "다양한 장면에서 편차가 발생하지 않도록 하는 것이 좋습니다. 공식은 법적 규칙이 아닌 어휘입니다.");
  const d = recipeDrift(cut, CARDS.get('ots-shot-reverse'));
  eq(d.sizes.join(' / '), 'medium / close', "일탈시 추천 장면");
  eq(d.cameras.length, 0, "미러 움직임이 벗어나지 않으면 보고되지 않습니다.");
  eq(recipeDrift(cut, null).sizes.length, 0, "카드가 없으면 편차가 없습니다.");
}
// 레시피는 구조 검사를 거치지 않습니다. 선택적 필드 참고의 선례를 따르세요.
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].recipe = 'no-such-card';
  eq(validateStoryboard(doc, CTX).length, 0, "카드 라이브러리가 설치되지 않으면 레시피의 구조가 확인되지 않습니다.");
}

/* ---------------- 도어 고장 누적 ----------------*/

// 각 유효성 검사의 결과는 실행 후 손실됩니다. "모델이 가장 자주 위반하는 규칙은 무엇입니까?" 노출에만 의존할 수 있습니다.
// 순수기능+CLI가 IO를 담당하므로 디스크를 놓지 않고도 테스트가 가능합니다.
{
  const gates = [
    { id: 'cut-length', label: "입구마다 2~5초", ok: false, detail: "E01-01#1 9초" },
    { id: 'coverage', label: "전체 비트 범위", ok: true, detail: '' },
    { id: 'segment-cap', label: "각 세그먼트 ≤ 15초", ok: false, detail: "E01-01 총 21초" },
  ];
  const rows = gateLogEntries(gates, { doc: 'x.json', at: 'T0' });
  eq(rows.length, 3, "각 실행에 대해 하나의 실행 + 각 실패에 대해 한 줄 기록");
  eq(rows[0].kind, 'run', "첫 번째 줄은 실행 기록입니다.");
  eq(rows[0].gates, 3, "달리다. 이번에는 몇 개의 문을 통과했는지 적어보세요.");
  eq(rows[0].failed, 2, "run: 이번에는 몇 개의 프로세스가 중단되었는지 기록합니다.");
  ok(rows.slice(1).every((r) => r.kind === 'fail'), "나머지는 실패");
  ok(rows.every((r) => r.at === 'T0' && r.doc === 'x.json'), "시간과 파일 이름을 한 줄씩 가져옵니다.");
  eq(gateLogEntries([], {}).length, 0, "문 없이는 아무것도 쓰지 마세요");

  const all = ['cut-length', 'coverage', 'segment-cap', 'refs'];
  const sum = summarizeGateLog([...rows, ...gateLogEntries(gates, { doc: 'y.json', at: 'T1' })], all);
  eq(sum.runs, 2, "실행 횟수에 대한 통계");
  eq(sum.cleanRuns, 0, "통계를 몇 번이나 통과하셨나요?");
  eq(sum.fails, 4, "누적 실패 횟수 통계");
  eq(sum.ranked[0].gate, 'cut-length', "실패 횟수를 기준으로 정렬(가장 빈번한 것부터)");
  eq(sum.ranked[0].count, 2, "같은 문을 통과하는 동안 누적");
  ok(sum.ranked[0].samples.length >= 1, "설치해야 하는데 설치되지 않은 문이 있는지 확인할 수 있도록 세부 샘플을 가져오세요.");
  eq(sum.silent.join(','), 'coverage,refs', "절대 두드리지 않는 문 목록을 작성하세요. 어쩌면 죽음의 문일 수도 있고, 규칙이 내면화되었을 수도 있습니다.");
  eq(summarizeGateLog([], all).silent.length, 4, "로그가 0이면 모든 문이 열려 있는 것으로 간주됩니다.");
  eq(summarizeGateLog([null, 'x', { kind: 'run', failed: 0 }], all).runs, 1, "나쁜 행동을 건너 뛰고 폭발하지 마십시오");
}
eq(GATE_LOG, '.gates.jsonl', "로그 파일 이름이 수정되었습니다.");



{
  const names = {
    char: (id) => new Map(OUTLINE.characters.map((c) => [c.id, c.name])).get(id) ?? id,
    scene: (id) => new Map(ART.scenes.map((x) => [x.id, x.name])).get(id) ?? id,
    prop: (id) => new Map(ART.props.map((x) => [x.id, x.name])).get(id) ?? id,
  };
  const ep1 = expandScript(SCRIPT).get(1);
  const segOf = (id) => FIXTURE.episodes[0].segments.find((x) => x.id === id);
  const sceneOf = (seg) => ep1.scenes[seg.sceneIndex - 1];
  const build = (id, extra = {}) => {
    const seg = segOf(id);
    return seedancePrompt(seg, { scene: sceneOf(seg), names, ...extra });
  };

  // 참고 사진 경로(스토리보드 없음): 장면 → 캐릭터 → 소품, 이름은 첨부 태그입니다.
  const e06 = build('E01-06');
  eq(e06.refs.map((r) => r.label).join(','), '페리 선실,심지유,호 영감,주 노인,낡은 여행가방', "부착 순서 : 장면 → 캐릭터(첫 등장 순서) → 소품");
  ok(!/^@\[이미지\d+\] =/mu.test(e06.prompt), '프롬프트에 첨부 선언 줄이 없습니다.');
  ok(e06.refs.every((r) => r.kind === 'sheet' && r.file.endsWith('-sheet.png')), "참조 사진 경로는 설정 사진과 함께 걸려있습니다.");
  ok(e06.prompt.includes(`【인물 관계와 구도 논리】\n${segOf('E01-06').blocking}`), "세그먼트 수준의 이동은 그대로 수행됩니다.");
  eq((e06.prompt.match(/【숏\d+】/g) ?? []).length, 4, "[숏k]가 잘릴 때마다 프로그램에 의해 숫자가 추가됩니다.");
  ok(!/\d+(\.\d+)?\s*초|\d{2}:\d{2}/.test(e06.prompt), "전체 텍스트에는 초가 기록되지 않습니다. 시간 레이어는 카메라 순서로 표현됩니다.");
  ok(e06.prompt.includes('카메라 무빙: 고정 숏\n숏 사이즈: 클로즈업'), "거울을 움직여 풍경을 구별한다는 뜻의 한자어");
  ok(e06.prompt.includes('대사: {가는 곳은 묻지 말고, 남의 짐은 건들지 마오.}'), "청구된 줄은 그대로 입력됩니다. {}");
  ok(e06.prompt.includes('【숏1】') && e06.prompt.split('【숏2】')[0].includes('대사: {}'), "자동 카메라는 {}를 씁니다.");
  ok(e06.prompt.includes('효과음: 손바닥이 가죽 표면을 두드리자 둔탁한 소리가 났다.'), "거울 수준의 음향 효과는 재능이 있습니다");
  eq((e06.prompt.match(/^효과음: /gm) ?? []).length, 1, "SFX가 없는 카메라에는 음향 효과 라인이 없습니다.");
  ok(e06.prompt.includes('안정성: 안정'), "의 열거형 to Chinese");
  ok(e06.prompt.includes(`<${segOf('E01-06').soundscape}>`), "무대 수준의 사운드스케이프 패키지 <>");
  ok(!/^（/m.test(e06.prompt), "사운드트랙이 없으면 사운드트랙 산업도 존재할 수 없습니다.");
  ok(e06.prompt.endsWith(`【제약】\n1. ${SEEDANCE_NO_SUBTITLES}\n2. ${SEEDANCE_NO_TWINS}`), "제약 번호: 자막 없음; 여러 사람이 같은 프레임에 있는 경우 쌍둥이는 금지됩니다.");
  ok(!/시각 스타일|화풍|cinematic/i.test(e06.prompt), "스타일을 작성하지 마십시오. 시각적 스타일은 호출자가 첨부합니다.");


  ok(build('E01-10').prompt.includes('대사: 보이스오버로 말한다{아무도 손대지 마세요. 읍내에 가서 말할게요.}'), "보이스오버는 공식 표기 방법에 따라 {} 밖에 표시되어 있습니다.");
  // 사운드트랙 세트()
  ok(build('E01-09').prompt.includes(`（${segOf('E01-09').music}）`), "섹션별 사운드트랙 세트()");
  // 단일 세그먼트에서는 쌍둥이를 금지하지 않습니다. 호출자 제약 조건이 첫 번째로 지정되며 중복이 없습니다.
  {
    const e10 = build('E01-10', { constraints: ["화면 비율 16:9", SEEDANCE_NO_SUBTITLES] });
    ok(e10.prompt.endsWith(`【제약】\n1. 화면 비율 16:9\n2. ${SEEDANCE_NO_SUBTITLES}`), "호출자의 제약 조건이 먼저 오고 기본 제약 조건이 반복되지 않으며 단일 세그먼트에서 쌍이 금지되지 않습니다.");
  }

  ok(build('E01-10').prompt.includes('조명: 저 멀리 따뜻한 노란 빛이 꺼진 뒤 구리 버클의 차가운 빛만이 남았다'), "거울 수준의 빛과 그림자는 재능이 있습니다");

  // 스토리보드 경로: 이 섹션의 모든 항목에는 스토리보드가 있습니다. → 스토리보드만 걸고, 화면 라인에 구성 참조를 표시합니다.
  {
    const all = build('E01-10', { image: (kind, rel) => (kind === 'frame' ? rel : null) });
    eq(all.refs.map((r) => r.file).join(','), 'E01-10/f1.png,E01-10/f2.png', "스토리보드 경로는 스토리보드만 정지합니다.");
    ok(all.prompt.includes('（구도 참조 @이미지1）') && all.prompt.includes('（구도 참조 @이미지2）'), "각 샷에 대해 어떤 샷이 구성의 참조로 사용되었는지 표시합니다.");
  }
  {
    const part = build('E01-10', { image: (kind, rel) => (rel === 'E01-10/f2.png' ? rel : null) });
    eq(part.refs.map((r) => r.kind).join(','), 'sheet,sheet,sheet,frame', "불완전한 스토리보드: 설정 그림이 앞쪽에 있고 기존 스토리보드가 뒤쪽에 있습니다.");
    ok(part.prompt.includes('（구도 참조 @이미지4）') && !part.prompt.split('【숏2】')[0].includes("구성 참고"), "사진이 포함된 샷만 구도 참조를 나타냅니다.");
  }
  // 이름은 첨부문과 위치에만 나오며, 본문에는 카메라가 나오지 않습니다.
  {
    const body = e06.prompt.split('【숏1】')[1];
    ok(!['심지유', '호 영감', '주 노인'].some((n) => body.includes(n)), "샷별 텍스트에는 캐릭터 이름이 포함되지 않습니다.");
  }
}

/* ----------------exportPack(H3 프로덕션 패키지) ----------------*/

{
  const pack = exportPack(FIXTURE, SCRIPT, { imageExists: () => false, lang: 'ko' });
  eq(pack.files.length, 11, "Prompt.md의 10개 단락 + 매니페스트");
  ok(pack.files.some((f) => f.path === 'E01-01/prompt.md'), "단락당 하나의 폴더에 있는 Prompt.md");
  const p01 = pack.files.find((f) => f.path === 'E01-01/prompt.md');
  ok(p01.content.startsWith('# E01-01 · H3 프롬프트'), "제목이 있는 프롬프트.md");
  ok(p01.content.includes('Picture 1 = f1.png(**첫 프레임**, 0.00초 고정)'), "어떤 파일이 첫 번째 프레임인지 명시적으로 지정");
  ok(p01.content.includes('Picture 4 = f4.png(10.00초 고정)'), "각 사진의 컷오프 지점(초)이 명시되어 있습니다.");
  ok(p01.content.includes('---\n\nHow the reference pictures align'), "구분선 아래는 h3Prompt 그대로(공식 영문판)");
  ok(!JSON.stringify(pack).includes('recipe'), "레시피는 창작 기간의 어휘이며, H3 생산 패키지에는 이를 위한 자리가 없습니다.");
  const m = pack.manifest.find((x) => x.segment === 'E01-01');
  eq(m.pictures.join(','), 'E01-01/f1.png,E01-01/f2.png,E01-01/f3.png,E01-01/f4.png', "그림 순서 = 폴더의 f1..fn");
  eq(m.cutStarts.join(','), '0,3,6,10', "컷오프 시간표와 함께 명시");
  eq(m.missing.length, 4, "누락된 사진은 하나씩 표시됩니다.");
  ok(pack.missingTotal > 0, "누락된 사진의 총 개수를 신고하세요.");
}
{
  const pack = exportPack(FIXTURE, SCRIPT, { imageExists: () => true, dir: 'out' });
  eq(pack.missingTotal, 0, "그림이 완성되면 다이어그램이 누락되지 않습니다.");
  ok(pack.files.some((f) => f.path === 'out/manifest.json'), "--out 내보내기 디렉터리를 변경합니다.");
  ok(pack.files.some((f) => f.path === 'out/E01-01/prompt.md'), "세그먼트 폴더는 --out을 따릅니다.");
}

/* ----------------exportPack(시드생산패키지) ----------------*/

{
  const names = { char: (id) => new Map(OUTLINE.characters.map((c) => [c.id, c.name])).get(id) ?? id };
  const pack = exportPack(FIXTURE, SCRIPT, { protocol: 'seedance', names, sheetExists: (f) => f === '심지유-sheet.png', dir: 'sd', lang: 'ko' });
  eq(pack.files.length, 11, "Seedance.md 섹션 10개 + Seedance-manifest.json 1개");
  ok(pack.files.some((f) => f.path === 'sd/seedance-manifest.json'), "Seedance의 매니페스트에는 다른 이름이 있으므로 H3와 충돌하지 않습니다.");
  ok(!pack.files.some((f) => f.path.endsWith('prompt.md')), "Seedance 패키지에는 H3 Prompt.md가 없습니다.");
  const md = pack.files.find((f) => f.path === 'sd/E01-06/seedance.md').content;
  ok(md.startsWith('# E01-06 · Seedance 프롬프트'), "제목이 있는 Seedance.md");
  ok(md.includes('- @이미지2 = 심지유 → ref-2.png'), "헤더에는 각 첨부 파일에 해당하는 패키지의 파일이 나열됩니다.");
  ok(md.includes('- @이미지3 = 호 영감 → ref-3.png(없음)'), "찾을 수 없는 첨부 파일은 \"누락\"으로 표시됩니다.");
  ok(md.includes('시각 스타일'), "그림의 스타일이 가방에 없다는 것이 분명합니다");
  ok(md.includes('---\n\n【인물 관계와 구도 논리】'), '구분선 바로 아래에서 프롬프트가 시작합니다.');
  const m = pack.manifest.find((x) => x.segment === 'E01-06');
  eq(m.attachments.length, 5, "첨부파일이 하나씩 나열됩니다.");
  eq(m.attachments[1].path, 'sd/E01-06/ref-2.png', "설정 이미지를 ref-<n>.png에 복사합니다.");
  eq(m.missing.length, 4, "누락된 첨부파일은 하나씩 표시됩니다.");
  ok(pack.copies.some((c) => c.file === '심지유-sheet.png' && c.to === 'sd/E01-06/ref-2.png'), "찾은 구성 맵을 CLI에 제공하고 패키지에 복사합니다.");
  ok(!JSON.stringify(pack).includes('recipe'), "레시피는 Seedance 패키지에도 포함되어 있지 않습니다.");
}
{
  // 스토리보드가 완성되면 스토리보드 경로를 따르세요. 첨부 파일은 패키지에 f<k>.png이며 더 이상 설정 그림이 없습니다.
  const pack = exportPack(FIXTURE, SCRIPT, { protocol: 'seedance', imageExists: () => true });
  const m = pack.manifest.find((x) => x.segment === 'E01-01');
  eq(m.attachments.map((a) => a.path).join(','), 'E01-01/f1.png,E01-01/f2.png,E01-01/f3.png,E01-01/f4.png', "스토리보드 경로에 대한 첨부 파일은 스토리보드입니다.");
  eq(pack.missingTotal, 0, "모든 것이 완벽하고 누락된 부분이 없습니다.");
  eq(pack.copies.length, 0, "설정을 복사하지 않은 스토리보드 경로");
}

/* ---------------- 검증스토리보드 구조 확인 ----------------*/

eq(validateStoryboard(FIXTURE, CTX).length, 0, "샘플 제로 위반");
ok(validateStoryboard(null).length > 0, "null은 축소되지 않습니다.");
ok(validateStoryboard({}).some((p) => p.includes('source')), "누락된 소스 신고");
ok(validateStoryboard({ source: 'x', episodes: [] }).some((p) => p.includes('episodes')), "빈 에피소드가 보고됩니다.");
{
  const doc = clone(FIXTURE);
  doc.aspectRatio = '1:1';
  ok(validateStoryboard(doc, CTX).some((p) => p.includes('aspectRatio')), "공식 형식은 16:9 또는 9:16만 허용합니다.");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0] = { id: 'E01-01' };
  const problems = validateStoryboard(doc, CTX);
  ok(problems.some((p) => p.includes('sceneIndex')), "누락된 sceneIndex가 보고되었습니다.");
  ok(problems.some((p) => p.includes('h3Prompt')), "H3 누락이 보고되었습니다.");
  ok(problems.some((p) => p.includes('컷이 없음')), "누락된 컷 신고");
}
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0] = { beats: [1, 1] };
  const problems = validateStoryboard(doc, CTX);
  ok(problems.some((p) => p.includes('seconds')), "분할 샷에서 누락된 시간(초)이 보고됩니다.");
  ok(problems.some((p) => p.includes('frame')), "누락된 스토리보드 신고하기");
}
{
  const doc = clone(FIXTURE);
  doc.episodes.push(clone(doc.episodes[0]));
  ok(validateStoryboard(doc, CTX).some((p) => p.includes('중복')), "중복 세트 번호 신고");
}

/* ---------------- seed ---------------- */

const seeded = seedFromScript(SCRIPT);
eq(seeded.source, '나루터', "드라마 제목의 씨앗");
eq(seeded.aspectRatio, '16:9', "시드는 기본적으로 공식 가로 화면 형식에 기록됩니다.");
eq(seeded.params.maxCutSeconds, undefined, '새 콘티 초안에는 컷 길이 상한을 넣지 않는다');
eq(seeded.multiShotClips, true, '새 콘티 초안은 여러 숏을 담은 긴 클립으로 만든다');
eq(seedFromScript({ params: { maxCutSeconds: 6 } }).params.maxCutSeconds, 6, '작품에서 따로 정한 상한을 콘티 초안에 전달한다');
eq(seeded.episodes.length, 6, "Seed의 전 6화");
eq(seeded.episodes[0].segments.length, 0, "모델이 잘라낼 수 있도록 세그먼트가 비어 있습니다.");
eq(seeded.episodes[0].seedScenes.length, 2, "두 세션으로 구성된 작업 보고서");
eq(seeded.episodes[0].seedScenes[0].beats.length, 13, "모든 비트가 포함된 원고");
ok(seeded.episodes[0].seedScenes[0].beats[0].seconds > 0, "비트당 초");
eq(seeded.episodes[0].seedScenes[0].beats[2].delivery, SCRIPT.episodes[0].scenes[0].flow[2].delivery, "대본의 연기 지시를 콘티 초안에 전달한다");
eq(seedFromScript(SCRIPT, [2, 3]).episodes.map((e) => e.ep).join(','), '2,3', "--eps 간격 필터링");
eq(seedFromScript(SCRIPT, null, '9:16').aspectRatio, '9:16', "--aspect는 공식 수직 화면 형식을 작성합니다.");
ok((() => { try { seedFromScript(SCRIPT, null, '1:1'); return false; } catch (e) { return /aspectRatio/.test(e.message); } })(), "시드는 지원되지 않는 프레임을 거부합니다.");
eq(seedFromScript({}).episodes.length, 0, "빈 스크립트는 축소되지 않습니다.");

/* ---------------- 슬러그/열거 ----------------*/

eq(slug('나루터'), '나루터', "한국어 그대로");
eq(slug('  '), 'storyboard', "빈 이름");
ok(Object.values(SHOT_SIZES).every((s) => s.ko && s.phrase), "중국어 이름과 영어 문구가 포함된 풍경 열거");
ok(Object.keys(CAMERA_MOVES_KO).length >= 18, "동작 어휘는 H3의 모든 동작 유형을 다룹니다.");
ok(CAMERA_MOVES_KO['Static Shot'] === '고정' && CAMERA_MOVES_KO['Push In'] === '푸시 인', "무브먼트 미러의 중국어 및 영어 용어집");

/* ---------------- render markdown ---------------- */

const md = renderMarkdown(FIXTURE, { ...CTX, lang: 'ko' });
ok(md.includes('# 나루터 · 콘티(1화)'), "MD 제목");
ok(md.includes('### E01-01 · 나루터 잔교(짙은 안개가 낀 새벽)'), "장면 이름과 조명이 포함된 md 세그먼트 헤더");
ok(md.includes('H3 영상 프롬프트'), "세그먼트별로 MD를 사용하는 H3 채용");
ok(md.includes('How the reference pictures align'), "다중 슬라이스 세그먼트에 대한 정렬 지침이 완료되었으며 복사할 수 있습니다.");
ok(md.includes('[Shot 2] At 00:03.000,'), "컷오프 지점에 있는 md를 그대로 입력하세요.");
ok(md.includes('주 노인'), "MD 스피커 표시 이름");
eq((md.match(/\*\*Seedance 영상 프롬프트\*\*\n\n```text\n(?:【인물 관계와 구도 논리】|【숏1】)/g) ?? []).length, 10, 'Markdown 보고서에는 각 세그먼트의 Seedance 본문이 표시됩니다.');
ok(md.includes(`> 블로킹：${FIXTURE.episodes[0].segments[0].blocking}`), "md는 각 세그먼트마다 비트를 사용합니다.");
ok(md.includes('생성 배치표') && md.includes('더빙 정렬표'), "두 개의 작업 주문이 있는 MD");
ok(renderMarkdown(FIXTURE, { script: SCRIPT }).includes('C03'), "윤곽선 없이 기본 ID 반환");
{
  const koMd = renderMarkdown(FIXTURE, CTX);
  ok(koMd.includes('# 나루터 · 콘티(1화)'), 'ko md 제목(기본 화면 언어)');
  ok(koMd.includes('### E01-01 · 나루터 잔교(짙은 안개가 낀 새벽)') && koMd.includes('**H3 영상 프롬프트**'), 'ko md 세그먼트 머리와 H3 절 제목');
  ok(koMd.includes('## 생성 배치표') && koMd.includes('## 더빙 정렬표'), 'ko md 작업표 제목');
  ok(koMd.includes('카메라 무빙: 고정 숏'), 'Seedance 프롬프트의 카메라 무빙은 한국어');
}

/* ---------------- render html ---------------- */

const html = renderHtml(FIXTURE, { ...CTX, lang: 'ko' });
ok(html.includes('<!doctype html>'), "HTML 전체 문서");
ok(!/src="http|href="http|@import|url\(http/.test(html), "외부 리소스 없음");
ok(html.includes('컷 리듬 띠'), '01 컷 리듬 띠');
ok(html.includes('회차별 콘티표'), '02 회차별 콘티표');
ok(html.includes('생성 배치표'), '03 생성 배치표');
ok(html.includes('더빙 정렬표'), '04 더빙 정렬표');
ok(html.includes('✓ 품질 게이트 18 / 18'), "헤더 배지는 모두 녹색입니다.");
// 프롬프트 단어 패널: H3 및 Seedance 두 탭이 나란히 있으며 기본값은 H3입니다. 복사 키는 현재 탭을 따릅니다. (프런트 엔드 전환 시 데이터-복사로 변경)
eq((html.match(/<button class="ptab on" data-i="0">H3 프롬프트<\/button><button class="ptab" data-i="1">Seedance 프롬프트<\/button>/g) ?? []).length, 10, "각 단락에는 두 개의 탭이 있습니다: H3 / Seedance");
eq((html.match(/<pre class="pp">(?:【인물 관계와 구도 논리】|【숏1】)/g) ?? []).length, 10, 'HTML 미리보기에는 각 세그먼트의 Seedance 본문이 표시됩니다.');
ok(html.includes("panel.querySelector('.pp-h .copy').dataset.copy"), "탭 전환 시 복사 키를 현재 키로 변경");
ok(html.includes(`<p class="seg-block"><b>블로킹</b>${FIXTURE.episodes[0].segments[0].blocking}</p>`), "세그먼트 카드는 이동 위치를 보여줍니다.");
ok(html.includes('class="rseg"'), "섹션별로 그룹화된 리듬 스트립(대략 분리)");
ok(html.includes('#seg-E01-01'), "리듬 밴드 섹션을 건너뛸 수 있습니다.");
ok(html.includes('메인 콘티 이미지 · #1 미생성'), "메인콘티 이미지 사진이 누락된 경우 플레이스홀더가 설치되지 않은 것으로 표시됩니다.");
ok(html.includes('#2 미생성'), "하위 스토리보드가 누락되어 공간이 작습니다.");

{
  const nCuts = FIXTURE.episodes.reduce((n, e) => n + e.segments.reduce((m, s) => m + s.cuts.length, 0), 0);
  ok((html.match(/class="frame ph fcell"/g) ?? []).length === nCuts, "그림이 없으면 모든 것이 전각 프롬프트 단어 카드입니다.");
  const c0 = FIXTURE.episodes[0].segments[0].cuts;
  ok(html.includes(`data-copy="${c0[0].frame}"`), "메인 프레임 복사 버튼은 프레임을 자릅니다. 원본 텍스트");
  ok(html.includes(`data-copy="${c0[1].frame}"`), "하위 스토리보드 복사 버튼에도 프레임 원본 텍스트가 있습니다.");
}
ok(html.includes('class="shots clip"'), "세그먼트 카드 영역은 기본적으로 잘립니다.");
ok(html.includes('세그먼트 모두 펼치기'), "각 에피소드에는 확장 버튼이 제공됩니다.");
ok(html.includes('H3 프롬프트'), "세그먼트 카세트 H3 모듈 패널");
ok(html.includes('class="duo"'), "스토리보드 목록 및 프롬프트 단어 패널 5~5열");
ok(html.includes('static shot'), "영어 프롬프트 단어 텍스트가 패널에 입력됩니다.");
ok(html.includes('integrated_multimodal_description'), "공식 스켈레톤 필드 입력 패널");
ok(html.includes('[Shot 2] At'), "패널에 렌즈별로 래핑된 구조화된 텍스트");
ok(html.includes('콘티 이미지 프롬프트'), "각 스토리보드 콘티 이미지 의무 복사 버튼");
ok(html.includes('id="lightbox"'), "확대하려면 이미지를 클릭하세요.");
ok(html.includes('나루터-storyboard.json'), "내보내기 파일 이름");
ok(html.includes('배치 01'), "배치 카드 번호");
ok(html.includes('@media print'), "인쇄 스타일");
ok(html.includes('주 노인'), "ID를 html의 이름으로 바꾸기");
{
  const withImg = renderHtml(FIXTURE, { ...CTX, image: (kind, rel) => rel });
  ok(withImg.includes('"E01-01/f1.png"'), "메인콘티 이미지세그먼트 폴더에서 읽기");
  ok(withImg.includes('"E01-01/f2.png"'), "하위 스토리보드도 세그먼트 폴더에서 읽습니다.");
  ok(!withImg.includes("생성되지 않음"), "사진이 있을 때 자리 표시자가 더 이상 표시되지 않습니다.");
  ok(!withImg.includes('class="frame ph fcell"'), "그림은 전체 시간이 더 이상 전폭 프롬프트 단어 카드가 아님을 보여줍니다.");
  ok(withImg.includes('class="subs"'), "사진은 풀타임 유지 서브 스토리보드를 보여줍니다.");
  ok(withImg.includes('class="subf"'), "하위 스토리보드에 작은 축소판 사용");
}
// 스토리보드 비트는 공식 프레임을 따릅니다. 이전 _meta 및 프레임 접미사는 유지와만 호환되는 경로입니다.
{
  const styleOf = (h) => h.match(/<style>[\s\S]*?<\/style>/)[0];
  ok(html.includes('.frame{width:100%;aspect-ratio:16/9;') && !html.includes('aspect-ratio:9/16'), "기본 가로 화면: 스토리보드 비트 16:9, 세로 화면 스타일이 삽입되지 않음");
  const defaulted = clone(FIXTURE);
  delete defaulted.aspectRatio;
  ok(styleOf(renderHtml(defaulted, CTX)) === styleOf(html), "공식 형식을 생략하면 기본값은 16:9이고 스타일은 바이트 단위로 변경되지 않습니다.");
  const port = clone(FIXTURE);
  port.aspectRatio = '9:16';
  const ph = renderHtml(port, { ...CTX, image: (kind, rel) => rel });
  ok(ph.includes('.frame,.subf{aspect-ratio:9/16}'), "양상비율=9:16: 메인 이미지와 하위 스토리보드 이미지가 9:16으로 변경됩니다.");
  ok(ph.includes('img.frame{width:min(100%,300px)'), "세로 화면의 메인 이미지는 좁아져 한 화면 높이까지 늘어나지 않습니다.");
  ok(ph.includes('.bimg{width:100%;aspect-ratio:16/9;'), "장면 설정 이미지는 여전히 16:9로 방송 형식을 따르지 않습니다.");
  port._meta = { orientation: 'landscape' };
  ok(renderHtml(port, CTX).includes('aspect-ratio:9/16'), "공식적인 측면 비율은 이전 _meta.orientation보다 우선합니다.");
  const legacy = clone(FIXTURE);
  delete legacy.aspectRatio;
  legacy._meta = { orientation: 'V' };
  ok(renderHtml(legacy, CTX).includes('aspect-ratio:9/16'), "이전 _meta.orientation의 약어 v는 여전히 세로 화면과 호환됩니다.");
  // 샘플 프레임 자체에는 프레임 레이블이 없습니다(프레임 크기는 다운스트림에 의해 결정됨). 여기서 다운스트림 애플리케이션의 작성 방식에 따라 마지막에 `, 9:16`가 붙는다.
  const tail = clone(FIXTURE);
  delete tail.aspectRatio;
  for (const ep of tail.episodes) for (const s of ep.segments) for (const c of s.cuts) c.frame = `${c.frame ?? ''}, 9:16`;
  ok(renderHtml(tail, CTX).includes('aspect-ratio:9/16'), "_meta가 기억나지 않는다면 프레임 끝의 9:16 라벨을 눌러 세로 화면을 식별하세요.");
  tail._meta = { orientation: 'landscape' };
  ok(!renderHtml(tail, CTX).includes('aspect-ratio:9/16'), "_meta.orientation은 프레임 태그보다 우선합니다.");
}
// 병변 배너
{
  const doc = clone(FIXTURE);
  doc.episodes[0].segments[0].cuts[0].seconds = 6;
  const h = renderHtml(doc, CTX);
  ok(h.includes('class="galert"'), "문은 오래되지 않았으며 페이지 상단에 포커스 배너가 걸려 있습니다.");
  ok(h.includes('gatepill fail'), "배지가 빨간색으로 변합니다.");
}
// XSS: 모든 모델 데이터가 esc를 통해 전달됩니다.
{
  const doc = clone(FIXTURE);
  doc.source = '<script>alert(1)</script>';
  doc.episodes[0].segments[0].note = '<img src=x onerror=alert(1)>';
  const h = renderHtml(doc, { script: SCRIPT });
  ok(!h.includes('<script>alert(1)</script>'), "제목이 이스케이프되었습니다.");
  ok(!h.includes('<img src=x'), "메모가 이스케이프되었습니다");
  ok(h.includes('\\u003c'), "</script 잘림을 방지하려면 포함된 JSON <을 \\u003c로 변환하세요.");
}

/* ---------------- 보고서 인터페이스 언어(promptLang과 별개인 --lang) ----------------*/

{
  const en = renderHtml(FIXTURE, { ...CTX, lang: 'en' });
  ok(en.includes('<html lang="en">'), "en에 의해 보고된 html lang 속성은 언어를 따릅니다.");
  ok(en.includes('Export JSON'), "en 인터페이스: 영어로 내보내기 버튼");
  ok(en.includes('Quality gates 18 / 18'), "en 인터페이스: 헤더 배지 영어");
  ok(en.includes('>Seedance prompt</button>') && en.includes('<b>Blocking</b>') && en.includes('· slight shake</p>'), "en 인터페이스: 탭, 내비게이션, 그리고 모두 영어 라벨이 있습니다");
  ok(en.includes('Cut rhythm strip'), "en 인터페이스: 영어로 된 리듬 섹션 제목");
  ok(en.includes('Segment cards'), "en 인터페이스: 영어로 된 스토리보드 섹션 제목");
  ok(en.includes('Generation batches'), "en 인터페이스: 영어로 된 배치 섹션 제목");
  ok(en.includes('Audio alignment'), "en 인터페이스: 영어로 더빙 정렬된 섹션 제목");
  ok(en.includes('master frame'), "en 인터페이스: 메인 콘티 이미지 영어 자리 표시자 라벨");
  ok(!en.includes('JSON 내보내기'), "en 인터페이스에는 중국어 내보내기 버튼이 남아 있지 않습니다.");
  ok(!en.includes('생성 배치표'), "en 인터페이스는 중국어 배치 제목을 유지하지 않습니다");
  ok(!en.includes('더빙 정렬표'), "en 인터페이스는 중국어 정렬 제목을 유지하지 않습니다.");
  ok(en.includes('How the reference pictures align'), "H3 데이터는 en 인터페이스에서 변경되지 않은 상태로 유지됩니다.");
  ok(en.includes('[Shot 2] At 00:03.000,'), "en 인터페이스 아래 컷오프 지점의 데이터는 변경되지 않습니다.");
}
{
  const enMd = renderMarkdown(FIXTURE, { ...CTX, lang: 'en' });
  ok(enMd.includes('# 나루터 · Storyboard (Episode 1)') && enMd.includes('Audio alignment'), "en 마크다운 제목 및 섹션 제목(영어)");
}
{
  const koDefault = renderHtml(FIXTURE, CTX);
  ok(koDefault.includes('<html lang="ko">') && koDefault.includes('JSON 내보내기'), '기본은 한국어 화면');
  ok(koDefault.includes('품질 게이트 18 / 18') && koDefault.includes('컷 리듬 띠') && koDefault.includes('회차별 콘티표'), 'ko 화면: 배지와 절 제목');
  ok(koDefault.includes('생성 배치표') && koDefault.includes('더빙 정렬표') && koDefault.includes('메인 콘티 이미지 · #1 미생성'), 'ko 화면: 작업표와 자리표시');
  ok(koDefault.includes('"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"') && koDefault.includes('"AppleMyungjo","Noto Serif KR"'), 'ko 글꼴 스택');
  ok(koDefault.includes('컷마다 최대 5초'), '한국어 보고서에 작품에서 지정한 상한만 표시한다');
}
{
  const doc = clone(FIXTURE);
  doc.lang = 'en';
  ok(renderHtml(doc, CTX).includes('Export JSON'), "JSON 최상위 언어 필드는 인터페이스 언어를 선택할 수 있습니다.");
  ok(renderHtml(doc, { ...CTX, lang: 'ko' }).includes('JSON 내보내기'), "ctx.lang(--lang)은 JSON의 lang 필드보다 우선합니다.");
}
{
  // 한국어판 규칙: 표에 없는 화면 언어는 오류 대신 ko 로 떨어진다
  const ja = renderHtml(FIXTURE, { ...CTX, lang: 'ja' });
  ok(ja.includes('<html lang="ko">') && ja.includes('JSON 내보내기'), '알 수 없는 화면 언어는 ko 로 떨어짐');
}


{
  const gateEn = renderHtml(FIXTURE, { ...CTX, lang: 'en' });
  ok(gateEn.includes('Every cut at most 5s'), '영어 보고서에 작품에서 지정한 상한만 표시한다');
  ok(!gateEn.includes("입구마다 2~5초"), "EN은 중국 문 라벨이 더 이상 나타나지 않는다고 보고했습니다.");
  ok(gateEn.includes('no recipe card library mounted'), "EN 보고된 건너뛰기 지침도 번역되었습니다.");
}

/* ---------------- 보고서의 "레시피" 열(편차에 대한 프롬프트만 표시되고 게이트 없음) ----------------*/

{
  const doc = withRecipe();
  const rmd = renderMarkdown(doc, { ...SHOTS, lang: 'ko' });
  ok(renderMarkdown(doc, SHOTS).includes('| 레시피 |'), 'ko md 의 레시피 열 머리');
  ok(rmd.includes('| 레시피 |'), "MD 스토리보드에는 레시피 열이 있습니다.");
  ok(rmd.includes('| 오버숄더 숏과 리버스 숏 |'), "md는 카드 이름을 표시하며, 편차가 없으면 표시되지 않습니다 ≠");
  ok(renderMarkdown(doc, { ...SHOTS, lang: 'en' }).includes('| Recipe |'), "en md의 레시피 목록 헤더는 영어로 되어 있습니다.");
  const rhtml = renderHtml(doc, { ...SHOTS, lang: 'ko' });
  ok(rhtml.includes('class="cut-rc">오버숄더 숏과 리버스 숏</span>'), "HTML 스토리보드 행에 레시피 태그가 있음");
  ok(!rhtml.includes('≠'), "편차가 없으면 나오지 않습니다 ≠ 윗첨자");
}
{
  const doc = withRecipe();
  doc.episodes[0].segments.find((s) => s.id === 'E01-05').cuts[0].size = 'extreme-wide';
  const rhtml = renderHtml(doc, { ...SHOTS, lang: 'ko' });
  ok(rhtml.includes('<sup title="레시피 권장 숏 사이즈 medium / close — 안내만 하고 게이트는 없음">≠</sup>'), "편차는 ≠ 위 첨자로 추가하며, 제목에는 해당 값을 기재하는 것을 권장합니다.");
  ok(renderMarkdown(doc, { ...SHOTS, lang: 'ko' }).includes('오버숄더 숏과 리버스 숏 ≠（레시피 권장 숏 사이즈 medium / close — 안내만 하고 게이트는 없음）'), "md에는 제목이 없습니다. 값을 그리드에 직접 쓰는 것이 좋습니다.");
  ok(renderHtml(doc, SHOTS).includes('<sup title="레시피 권장 숏 사이즈 medium / close — 안내만 하고 게이트는 없음">≠</sup>'), 'ko 보고서의 차이 안내');
  ok(renderHtml(doc, { ...SHOTS, lang: 'en' }).includes('Recipe suggests size medium / close — advisory, not gated'), "en 보고된 편차 프롬프트는 영어로 표시됩니다.");
  ok(gate(doc, 'shot-recipe', SHOTS).ok, "보고서에는 편차가 기록되어 있지만 문은 확인되었습니다. 문의 신용이 수량보다 더 중요합니다.");
}
{
  const doc = withRecipe();
  ok(renderMarkdown(doc, CTX).includes('| ots-shot-reverse |'), "카드 라이브러리가 연결되지 않은 경우 레시피 열은 네이키드 ID를 반환합니다.");
  ok(renderMarkdown(FIXTURE, CTX).includes('| — |'), "레시피가 인용되지 않은 경우 레시피란에 적어주세요 -");
}

/* ---------------- 한국어 보드(ko 기본) ---------------- */
/*
 * 작은 한국어 보드 하나로 한국어판 규칙을 검증한다: 한국어 숏 사이즈 단어, <d>[Korean],
 * 한국어 콘티 이미지 프롬프트 통과, ko 모드에서 중국어 단어만 있으면 실패, 7.15자/초, ko 렌더.
 */
{
  const KS = {
    source: '나루',
    episodes: [{
      ep: 1, targetSeconds: 10,
      scenes: [{
        sceneId: 'S01', lighting: '새벽 안개', characters: ['C01', 'C02'], props: [],
        flow: [
          { action: '젊은 여자가 안개 속 나루로 달려온다' },
          { speaker: 'C02', line: '배 떠납니다, 서두르세요.' },
          { speaker: 'C01', line: '잠깐만요!' },
        ],
      }],
    }],
  };
  const KO_OUTLINE = { characters: [{ id: 'C01', name: '서연' }, { id: 'C02', name: '박 노인' }] };
  const KCTX = { script: KS, outline: KO_OUTLINE };
  const comp = { lens: '35mm 광각, 중간 심도', cameraPosition: '인물 + 눈높이 정면', composition: '삼분법', eyeline: '앞쪽 안개', focus: '인물 상반신에 고정', stability: 'stable' };
  const cuts = [
    { beats: [1, 1], seconds: 3, size: 'wide', camera: 'Tracking Shot', characters: ['C01'], props: [],
      frame: '와이드샷, 안개 낀 새벽 나루, 서연이 낡은 가방을 안고 달려온다', shot: '카메라가 뒤에서 젊은 여자를 따라가고, 그녀는 가방을 안은 채 젖은 나무 발판 위를 빠르게 달린다', ...comp, stability: 'slight-shake' },
    { beats: [2, 2], seconds: 3, size: 'close', camera: 'Static Shot', characters: ['C02'], props: [],
      frame: '클로즈업, 박 노인이 뱃머리에서 손을 입가에 모으고 외친다', shot: '고정 숏, 늙은 뱃사공이 손을 입가에 모으고 느긋하게 외친다', ...comp },
    { beats: [3, 3], seconds: 3, size: 'medium', camera: 'Push In', characters: ['C01'], props: [],
      frame: '미디엄 샷, 서연이 숨을 몰아쉬며 한 손을 번쩍 든다', shot: '카메라가 천천히 다가가고, 젊은 여자가 숨을 몰아쉬며 한 손을 높이 든다', ...comp },
  ];
  const enH3 = `${h3AlignmentLine(cuts)}

integrated_multimodal_description:
[Shot 1] Following <Picture 1>, a young woman runs through the fog toward the ferry, hugging a worn bag; a tracking shot follows her from behind.
[Shot 2] At 00:03.000, the camera cuts to <Picture 2>: in a static shot, an old ferryman (S1, elderly man, gravelly unhurried voice) cups a hand to his mouth and calls out <d>[Korean] 배 떠납니다, 서두르세요.</d>
[Shot 3] At 00:06.000, the camera cuts to <Picture 3>: a slow push in on the young woman (S2, breathless young voice) as she raises a hand and shouts <d>[Korean] 잠깐만요!</d>

overall_soundscape: Lapping water against the hull, quick footsteps on wet planks.

non_diegetic_music: N/A`;
  const KB = {
    source: '나루', aspectRatio: '16:9',
    episodes: [{ ep: 1, segments: [{ id: 'E01-01', sceneIndex: 1, blocking: '여자는 화면 왼쪽에서 달려오고, 뱃사공은 오른쪽 뱃머리에 서 있다. 둘은 약 다섯 걸음 떨어져 있다.', soundscape: '물결 소리와 젖은 발판 위 발소리', cuts, h3Prompt: enH3 }] }],
  };
  const kg = (doc, id, ctx = KCTX) => gateReport(doc, ctx).find((g) => g.id === id);

  eq(speechLangOf(KS), 'ko', '대사 언어 자동 감지: 한국어 대본');
  eq(speechLangOf(SCRIPT), 'ko', '나루터의 대본은 한국어');
  eq(expandScript(KS).get(1).scenes[0].beats[1].seconds, 1.7, '한국어 대사는 7.15자/초(공백 제외 12자 → 1.7초)');
  eq(expandScript({ ...KS, lang: 'ko' }).get(1).scenes[0].beats[1].seconds, 1.7, "명시한 lang=ko에도 초당 7.15자 적용");
  eq(expandScript({ ...KS, params: { charsPerSecond: 4 } }).get(1).scenes[0].beats[1].seconds, 3, 'params.charsPerSecond 덮어쓰기 유지');
  eq(contentLangOf(KB), 'ko', '내용 언어 감지: 한국어 보드');
  eq(contentLangOf(FIXTURE), 'ko', '나루터의 콘티 본문은 한국어');
  eq(contentLangOf({ episodes: [] }), 'ko', '내용이 없으면 ko');
  eq(contentLangOf({ ...FIXTURE, lang: 'ko' }), 'ko', '최상위 lang 이 감지보다 우선');
  eq(dialogueTag('잠깐만요!'), 'Korean', '한국어 대사 태그');
  ok(Object.values(SHOT_SIZES).every((x) => x.ko), '숏 사이즈 enum 에 한국어 단어');
  ok(Object.keys(CAMERA_MOVES_KO).join() === Object.keys(CAMERA_MOVES_KO).join(), '카메라 무빙 한국어 표기가 H3 어휘표 전체를 덮음');
  eq(CAMERA_MOVES_KO['Push In'], '푸시 인', "밀어넣기 → 밀어넣기");

  const kgates = gateReport(KB, KCTX);
  ok(kgates.every((g) => g.ok), `한국어 보드 전 게이트 통과 ${kgates.filter((g) => !g.ok).map((g) => g.id + ':' + g.detail).join(' | ')}`);
  eq(kgates.length, 18, '한국어 보드도 18도 게이트');
  eq(validateStoryboard(KB, KCTX).length, 0, '한국어 보드 위반 0');
  ok(kgates.find((g) => g.id === 'size-phrase').label.includes('한국어 숏 사이즈'), 'ko 보드의 게이트 라벨은 한국어 단어 기준');
  ok(frameHasSize('미디엄 샷, 서연', 'medium', 'ko'), '띄어쓰기 차이(미디엄 샷)는 무시');
  ok(frameHasSize('익스트림 클로즈업, 손', 'close', 'ko'), "익숙하지 않은 경우에도 맞음(클로즈업/익스트림과 같은 방식)");
  ok(!frameHasSize('와이드샷, 나루', 'extreme-wide', 'ko'), '익스트림 와이드샷은 와이드샷만으로는 안 됨');
  {
    const doc = clone(KB);
    doc.episodes[0].segments[0].cuts[1].frame = "클로즈업, 노인이 뱃머리에서 소리쳤다";
    const g = kg(doc, 'size-phrase');
  }
  {
    const doc = clone(FIXTURE);
    doc.lang = 'ko';
  }
  {
    const doc = clone(KB);
    doc.episodes[0].segments[0].cuts[0].frame = 'wide shot of a young woman running';
    const g = kg(doc, 'frame-prompt');
    ok(!g.ok && g.detail.includes('한국어(또는 CJK)가 아님'), '영어 콘티 이미지 프롬프트는 한국어 메시지로 실패');
  }
  {
    const doc = clone(KB);
    doc.episodes[0].segments[0].h3Prompt = enH3.replace('<d>[Korean] 잠깐만요!</d>', '<d>[Chinese] 잠깐만요!</d>');
    const g = kg(doc, 'h3-dialogue');
    ok(!g.ok && g.detail.includes('[Korean]'), '한국어 대사를 <d>[Chinese] 로 감싸면 실패');
  }
  {
    const doc = clone(KB);
    doc.episodes[0].segments[0].h3Prompt = enH3 + '\n안개가 짙다.';
    ok(!kg(doc, 'h3-lang').ok, 'en 모드: <d> 밖의 한글은 실패(<d>[Korean] 안의 대사는 허용)');
    doc.episodes[0].segments[0].h3Prompt = enH3.replace('an old ferryman', '박 노인');
    ok(!kg(doc, 'prompt-no-names').ok, '한국어 캐릭터 이름도 H3 본문에서 막음');
  }
  {
    const doc = clone(KB);
    doc.episodes[0].segments[0].cuts[0].shot = '젊은 여자가 3초 동안 달린다';
    ok(!kg(doc, 'seedance-shot').ok, '숏 본문의 「3초」 는 막음');
    doc.episodes[0].segments[0].cuts[0].shot = '【숏2】젊은 여자가 멈춘다';
    ok(!kg(doc, 'seedance-shot').ok, '숏 본문의 숏 번호는 막음');
    doc.episodes[0].segments[0].cuts[0].shot = '젊은 여자가 멈춘다（구도 참조 @이미지2）';
    ok(kg(doc, 'seedance-shot').detail.includes('이미지 참조'), '@이미지 참조는 막고 한국어로 알림');
  }
  // promptLang=ko — H3 뼈대 token 한국어판
  {
    const koH3 = `${h3AlignmentLine(cuts, 'ko')}

통합 시청각 묘사:
[숏 1] <Picture 1> 의 구도대로, 젊은 여자가 가방을 안고 안개 속 나루로 달려온다. 카메라가 트래킹으로 뒤를 따른다.
[숏 2] 00:03.000에, <Picture 2> 로 컷: 고정 카메라, 늙은 뱃사공(S1, 노년 남성, 거칠고 느긋한 목소리)이 손을 입가에 모으고 외친다 <d>[Korean] 배 떠납니다, 서두르세요.</d>
[숏 3] 00:06.000에, <Picture 3> 로 컷: 카메라가 천천히 푸시 인, 젊은 여자(S2, 숨찬 젊은 목소리)가 손을 들며 외친다 <d>[Korean] 잠깐만요!</d>

전체 사운드스케이프: 뱃전에 부딪히는 물결, 젖은 발판 위의 빠른 발소리.

비디제틱 음악: 없음`;
    ok(h3AlignmentLine(cuts, 'ko').startsWith('참조 그림과 타깃 영상의 정렬 — 그림 1(숏 1)는 타깃 영상의 0.00초 지점에 정렬; '), 'ko 정렬 지시문');
    eq(h3AlignmentLine([{ seconds: 5 }], 'ko'), '타깃 영상의 0.00초 지점에서 그림 1(숏 1)을 완전히 참조한다.', 'ko I2VA 고정 문장');
    const doc = clone(KB);
    doc.promptLang = 'ko';
    doc.episodes[0].segments[0].h3Prompt = koH3;
    ok(gateReport(doc, KCTX).every((g) => g.ok), `promptLang=ko 보드 전 게이트 통과 ${gateReport(doc, KCTX).filter((g) => !g.ok).map((g) => g.detail).join(' | ')}`);
    doc.episodes[0].segments[0].h3Prompt = koH3.replace('푸시 인', '줌');
    ok(kg(doc, 'camera-phrase').detail.includes('[숏 3]') && kg(doc, 'camera-phrase').detail.includes('푸시 인'), 'ko 모드: 자기 [숏 k] 줄에 한국어 카메라 무빙 단어가 없으면 실패');
    doc.episodes[0].segments[0].h3Prompt = koH3.replace('00:06.000에,', '00:06.500에,');
    ok(!kg(doc, 'h3-structure').ok, 'ko 모드: 컷 시점 대조');
    const enBody = clone(KB);
    enBody.promptLang = 'ko';
    ok(!kg(enBody, 'h3-lang').ok, 'promptLang=ko 인데 본문이 영어면 실패');
  }
  // Seedance — 한국어 보드는 뼈대까지 한국어
  {
    const sd = seedancePrompt(KB.episodes[0].segments[0], { scene: expandScript(KS).get(1).scenes[0], names: { char: (id) => KO_OUTLINE.characters.find((c) => c.id === id)?.name ?? id } });
    ok(sd.prompt.includes('【인물 관계와 구도 논리】') && sd.prompt.includes('【숏1】'), 'ko Seedance: 블록 제목 한국어');
    ok(sd.prompt.includes('카메라 무빙: 트래킹 숏\n숏 사이즈: 와이드샷'), 'ko Seedance: 카메라 무빙과 숏 사이즈 한국어');
    ok(sd.prompt.includes('대사: {배 떠납니다, 서두르세요.}'), 'ko Seedance: 대사는 {} 에 글자 그대로');
    ok(sd.prompt.includes('안정성: 약간 흔들림'), 'ko Seedance: 안정성 enum 한국어');
    ok(sd.prompt.endsWith(`【제약】\n1. ${SEEDANCE_NO_SUBTITLES}`), 'ko Seedance: 한국어 제약, 1인 컷만 있으면 쌍둥이 금지 없음');
    ok(!/[一-鿿]/.test(sd.prompt), 'ko Seedance 프롬프트에 한자 없음');
    const pack = exportPack(KB, KS, { protocol: 'seedance' });
    ok(pack.manifest[0].attachments[0].ref === '@이미지1', 'ko 보드의 Seedance manifest 참조 표기');
    ok(pack.files[0].content.startsWith('# E01-01 · Seedance 프롬프트'), 'export 머리말 기본 한국어');
    const h3pack = exportPack(KB, KS, {});
    ok(h3pack.files[0].content.includes('Picture 1 = f1.png(**첫 프레임**, 0.00초 고정)'), 'H3 prompt.md 머리말 한국어');
  }
  // ko 렌더
  {
    const kh = renderHtml(KB, KCTX);
    ok(kh.includes('<html lang="ko">') && kh.includes('✓ 품질 게이트 18 / 18'), 'ko 보드 html: lang=ko, 전 게이트 통과 배지');
    ok(kh.includes('와이드샷 · Tracking Shot') && kh.includes('세그먼트 모두 펼치기'), 'ko html: 숏 사이즈 한국어, 펼치기 버튼');
    ok(kh.includes('<b>블로킹</b>') && kh.includes('· 약간 흔들림</p>'), 'ko html: 블로킹·안정성 라벨');
    const km = renderMarkdown(KB, KCTX);
    ok(km.includes('| Tracking Shot(트래킹) |') && km.includes('서연: 「잠깐만요!」'), 'ko md: 카메라 무빙 한국어 병기, 화자 이름');
    ok(renderHtml(KB, { ...KCTX, lang: 'en' }).includes('Quality gates 18 / 18'), 'ko 보드도 --lang en 렌더');
  }
  ok(validateStoryboard({}).some((x) => x.includes('source(작품명)가 없음')), '구조 검사 메시지 기본 한국어');
  ok(GATE_MSG.ko, '한국어 검증 메시지 표');
}

/* ---------------- 여러 숏 클립 ---------------- */
{
  const shot = 'Shot 1 (0–4s): 와이드, 문을 연다. Shot 2 (4–9s): 미디엄, 화자 A가 첫 대사. Shot 3 (9–14s): 클로즈업, 화자 B가 답한다.';
  eq(shotTimes(shot).length, 3, '숏 구간 세 개를 읽는다');
  eq(shotTimesIssue(shot, 14), '', '0초에서 시작해 클립 끝까지 이어지는 숏 구간은 통과');
  eq(shotTimesIssue('숏 1 (0–6초): 문을 연다. 숏 2 (6–12초): 돌아선다.', 12), '', '한국어 「숏 1 (0–6초)」 표기도 읽는다');
  ok(shotTimesIssue(shot, 20).includes('20초'), '마지막 숏이 클립 길이에서 끝나지 않으면 막는다');
  ok(shotTimesIssue(shot.replace('(4–9s)', '(5–9s)'), 14).includes('4초에서 시작'), '숏 사이 빈틈을 막는다');
  ok(shotTimesIssue(shot + ' Shot 4 (14–16s): a. Shot 5 (16–18s): b.', 18).includes('4개까지'), '클립 하나에 숏 다섯 개는 막는다');
  ok(shotTimesIssue('문을 연다.', 15, { required: true }).includes('Shot 1'), '10초 이상 클립에 숏 구간이 없으면 안내한다');
  eq(shotTimesIssue('문을 연다.', 6), '', '숏 구간을 쓰지 않은 짧은 클립은 그대로 둔다');

  const cut = (seconds, text) => ({ seconds, beats: [1, 1], characters: [], shot: text });
  const board = (cuts) => ({ multiShotClips: true, episodes: [{ ep: 1, segments: [{ id: 'E01-01', sceneIndex: 1, cuts }] }] });
  const long = board([cut(15, 'Shot 1 (0–5s): a 문. Shot 2 (5–10s): b 문. Shot 3 (10–15s): c 문.')]);
  eq(gate(long, 'clip-count', {}).ok, true, '15초 클립 하나는 통과');
  eq(gate(long, 'shot-times', {}).ok, true, '구간이 맞는 여러 숏 클립은 통과');
  const short = board(Array.from({ length: 7 }, () => cut(4, '문을 연다.')));
  const g = gate(short, 'clip-count', {});
  ok(!g.ok && g.detail.includes('최대 3개'), '28초에 짧은 컷 일곱 개는 막고 클립을 합치라고 안내한다');
  eq(gate({ ...short, multiShotClips: undefined }, 'clip-count', {}), undefined, '기존 콘티에는 클립 수 게이트를 붙이지 않는다');
  ok(!gate(board([cut(15, 'Shot 1 (0–5s): a. Shot 2 (5–12s): b.')]), 'shot-times', {}).ok, '숏 구간이 클립 길이와 다르면 막는다');
}

{
  const { flowHandoff, handoffFiles } = await import('./handoff.mjs');
  const board = { source: '닫히는 창구', episodes: [{ ep: 1, segments: [{
    id: 'E01-01', sceneIndex: 1, soundscape: '환풍기 소리', cuts: [
      { seconds: 3, beats: [1, 1], characters: ['C01'], action: '고개를 든다.', frame: '오른쪽 끝에 상대의 어깨만 보인다.', eyeline: '오른쪽 창구 너머 상대의 눈', sfx: '종이 넘기는 소리', editCue: '손이 서류에서 떨어질 때 잇는다.', note: '제작자 내부 메모' },
      { seconds: 2, beats: [2, 2], characters: ['C01'], action: '창구를 닫는다.', sfx: '걸쇠 소리', editCue: '걸쇠가 잠기는 순간 암전한다.' },
    ],
  }] }] };
  const script = { episodes: [{ ep: 1, scenes: [{ flow: [{ speaker: 'C01', line: '마감입니다.' }, { action: '창구를 닫는다.' }] }] }] };
  const names = { char: () => '서연', scene: () => '창구', prop: id => id };
  const { files, higgsfield } = handoffFiles(board, script, { names });
  ok(files.every(f => !f.path.startsWith('flow/')), '수강생에게는 Higgsfield 넘김 자료만 제공');
  ok([higgsfield.guide, higgsfield.checklist].every(text => text.includes('목소리') && text.includes('인물·장소·행동')), '학생이 각 컷의 목소리와 장면을 확인할 기준');
  const prompts = [...higgsfield.checklist.matchAll(/```text\n([\s\S]*?)```/g)].map(match => match[1]);
  eq(prompts.length, 2, '콘티 컷마다 복사할 프롬프트 하나');
  ok(prompts[0].includes('한 컷만 생성한다') && !prompts[0].includes('시간 구간 순서대로'), '숏 구간이 없는 컷은 한 컷 생성 머리줄');
  {
    const multi = structuredClone(board);
    multi.episodes[0].segments[0].cuts[0].shot = 'Shot 1 (0–1.5s): 와이드, 고개를 든다. Shot 2 (1.5–3s): 클로즈업, 화자가 말한다.';
    const head = [...handoffFiles(multi, script, { names }).higgsfield.checklist.matchAll(/```text\n([\s\S]*?)```/g)][0][1];
    ok(head.includes('시간 구간 순서대로') && head.includes('Shot 2 (1.5–3s)'), '여러 숏 클립은 숏 구간 순서대로 한 클립을 생성하라고 지시한다');
  }
  const reverse = structuredClone(board);
  reverse.episodes[0].segments[0].cuts[1].locationView = '창구-안에서-밖';
  reverse.episodes[0].segments[0].cuts[1].continuesFromPrevious = true;
  const withView = structuredClone(script);
  withView.episodes[0].scenes[0].sceneId = 'L01';
  const fromOutside = { names, ctx: { art: { scenes: [{ id: 'L01', name: '창구' }, { id: 'L02', name: '창구-안에서-밖' }] } } };
  const angles = handoffFiles(reverse, withView, fromOutside).higgsfield;
  assert.deepEqual(angles.shots.map(s => s.references[1]), ['images/창구-sheet.png', 'images/창구-안에서-밖-sheet.png']);
  assert.deepEqual(angles.shots[1].referenceRoles, ['인물 서연', '장소 창구-안에서-밖']);
  assert.equal(angles.shots[1].previousFrameUse, '연결 대조 전용');
  assert.ok(angles.checklist.includes('참조 이미지 2 = 장소 창구-안에서-밖'));
  assert.ok(angles.images.includes(angles.shots[1].references[1]) && angles.castWorld.includes('images/창구-안에서-밖-sheet.png'));
  assert.throws(() => handoffFiles(reverse, withView, { names }), /locationView/);
  assert.deepEqual(higgsfield.shots.map(s => s.previousCut), [null, null], '연결을 명시하지 않은 컷은 앞 결과를 기다리지 않음');
  ok(prompts[0].includes('손이 서류에서 떨어질 때 잇는다.') && prompts[1].includes('앞 컷에서 이어받을 상태 (편집 메모): 손이 서류에서 떨어질 때 잇는다.'), '실제 복사하는 두 프롬프트로 연결 지시 인계');
  const independent = structuredClone(board);
  independent.episodes[0].segments[0].cuts[1].continuesFromPrevious = false;
  independent.episodes[0].segments.push({ ...independent.episodes[0].segments[0], sceneIndex: 2, cuts: [board.episodes[0].segments[0].cuts[0]] });
  assert.deepEqual(handoffFiles(independent, script, { names }).higgsfield.shots.map(s => s.previousCut), [null, null, null], '독립 인서트와 다른 상황은 이전 컷 대기 제외');
  independent.higgsfieldPromptVersion = 2;
  independent.episodes[0].segments[1].cuts[0] = { ...independent.episodes[0].segments[1].cuts[0], continuesFromPrevious: true };
  const current = handoffFiles(independent, script, { names }).higgsfield;
  assert.deepEqual(current.shots.map(s => s.previousCut), [null, null, 2], '장면 번호가 달라도 명시한 앞 컷에서 연결');
  const currentPrompts = [...current.checklist.matchAll(/```text\n([\s\S]*?)```/g)].map(match => match[1]);
  assert.ok(currentPrompts.every(prompt => !/서류에서 떨어질 때|잠기는 순간 암전/.test(prompt)), '후반 전환 메모를 생성 프롬프트에서 제외');
  assert.ok(current.checklist.includes('01→02 전환 — 손이 서류에서 떨어질 때 잇는다.'), '전환 메모를 컷 경계 검수에 보존');
  ok(prompts[0]?.includes('서연: “마감입니다.”') && prompts[0]?.includes('고개를 든다'), '첫 컷 프롬프트의 화자와 행동');
  ok(prompts[1]?.includes('대사 없음.') && prompts[1]?.includes('창구를 닫는다') && !prompts[1]?.includes('마감입니다.'), '둘째 컷 프롬프트는 해당 컷의 행동만 포함');
  ok(prompts[0].includes('첫 화면: 오른쪽 끝에 상대의 어깨만 보인다.') && prompts[0].includes('시선: 오른쪽 창구 너머 상대의 눈'), '개별 생성 프롬프트에 해당 컷의 첫 화면과 시선 전달');
  ok(higgsfield.script.includes('첫 화면: 오른쪽 끝에 상대의 어깨만 보인다.') && higgsfield.script.includes('시선: 오른쪽 창구 너머 상대의 눈'), 'Studio 업로드 대본에도 컷 구도 전달');
  ok(!prompts[1].includes('오른쪽 끝에 상대의 어깨') && !prompts[1].includes('시선:'), '다음 컷에는 이전 구도와 시선을 복사하지 않는다');
  ok(higgsfield.checklist.split('01→02 전환')[1]?.includes('화자의 얼굴 가림'), '검수표의 실제 컷 경계에 얼굴 가림 대조 표시');
  ok(higgsfield.checklist.split('01→02 전환')[1]?.includes('다음 컷의 등장 위치를 광원 기준으로 대조'), '그림자 예고와 실제 등장 위치를 같은 경계에서 검수');
  const flow = flowHandoff(board, script, { names });
  eq(flow.cards.length, 1, '대사와 무언 반응 한 카드');
  for (const text of [higgsfield.guide, higgsfield.checklist]) {
    ok(text.includes('그 요청 한 건') && text.includes('한 컷씩'), '개별 Kling 승인과 컷별 생성 안내');
    ok(text.includes('Kling 생성 이력') && text.includes('CLI 작업 ID') && text.includes('연결 여부를 확인'), '원래 제출한 경로에서 Studio 연결 여부를 대조하도록 안내');
  }
  for (const resolution of ['720p', '1080p']) {
    const options = resolution === '720p' ? { names } : { names, resolution };
    const pack = handoffFiles(board, script, options);
    eq(pack.flow, null, '새 회차는 Flow 카드 생성 생략');
    eq(pack.higgsfield.settings.resolution, resolution, 'Higgsfield 회차 생성 해상도');
    ok([pack.higgsfield.guide, pack.higgsfield.checklist].every(text => text.includes(resolution)), '서비스별 화면 입력 자료에 생성 해상도 표시');
    ok([pack.higgsfield.guide, pack.higgsfield.checklist].every(text => text.includes('한 컷씩') && text.includes('미접수로 확인한 번호')), 'Higgsfield의 최초 생성과 재개 모두 개별 컷을 사용');
    const direct = exportPack(board, script, { ...options, protocol: 'seedance' });
    eq(direct.manifest[0].resolution, resolution, 'Seedance 생성 설정의 해상도');
    ok(direct.files[0].content.split('---')[0].includes(resolution), 'Seedance 프롬프트 앞에 제출할 해상도 표시');
  }
  for (const text of [flow.cards[0].prompt, higgsfield.script.split('컷별 연출')[1]]) {
    const order = ['환풍기 소리', '고개를 든다', '종이 넘기는 소리', '창구를 닫는다', '걸쇠 소리', '걸쇠가 잠기는 순간 암전'];
    let pos = -1;
    for (const phrase of order) {
      const next = text.indexOf(phrase, pos + 1);
      ok(next > pos, `구간·컷 순서로 전달: ${phrase}`);
      pos = next;
    }
    ok(!text.includes('제작자 내부 메모') && !text.includes('음악:'), '내부 메모와 미지정 음악 제외');
  }
  ok(flow.cards[0].prompt.indexOf('마감입니다.') < flow.cards[0].prompt.indexOf('종이 넘기는 소리'), '말하는 컷의 효과음 보존');
  const noMusic = '배경음악 없이 생성한다.';
  const seedance = () => exportPack(board, script, { protocol: 'seedance', names }).files[0].content;
  ok(seedance().includes('걸쇠가 잠기는 순간 암전'), 'Seedance에도 컷 경계의 편집 지시 전달');
  ok([flow.cards[0].prompt, higgsfield.script, higgsfield.checklist, seedance()].every(s => s.includes(noMusic)), '미지정 배경음악은 생성 단계에서 제외하도록 지시');

  board.episodes[0].segments[0].music = '승인한 피아노 한 음';
  const musical = handoffFiles(board, script, { names });
  ok([flowHandoff(board, script, { names }).cards[0].prompt, musical.higgsfield.script].every(s => s.includes('승인한 피아노 한 음')), '지정된 음악 전달');

  ok([flowHandoff(board, script, { names }).cards[0].prompt, seedance()].every(s => s.includes('승인한 피아노 한 음') && !s.includes(noMusic)), '음악을 지정한 구간에는 무음악 지시를 넣지 않는다');

  const seg = board.episodes[0].segments[0];
  seg.h3Prompt = '[Shot 1] Holding her breath before the final word, she says <d>[Korean] 마감입니다.</d>';
  script.episodes[0].scenes[0].flow[0].delivery = '마지막 단어 앞에 숨을 고른다.';
  function generationPrompts() {
    const pack = handoffFiles(board, script, { names });
    return [
      flowHandoff(board, script, { names }).cards[0].prompt, pack.higgsfield.script,
      exportPack(board, script, { protocol: 'seedance', names }).files[0].content,
      exportPack(board, script, { protocol: 'h3', names }).files[0].content,
    ];
  }
  const normal = generationPrompts();
  ok(normal.every(s => (s.match(/1\.1[배×]/g) || []).length === 1), '네 경로의 실제 프롬프트에 기본 대사 속도가 한 번만 쓰인다');
  ok(normal.slice(0, 3).every(s => s.includes('마지막 단어 앞에 숨을 고른다.')) &&
    normal[3].includes('Holding her breath before the final word'), '기본 속도와 함께 대사별 호흡을 보존한다');
  script.params = { charsPerSecond: 5 };
  const custom = generationPrompts();
  ok(custom.every(s => !s.includes('1.1')) && custom.slice(0, 3).every(s => s.includes('초당 5음절')) &&
    custom[3].includes('5 Korean syllables per second'), '작품에서 정한 속도를 중복 배속 없이 전달한다');
  delete script.params;
  board.promptLang = 'ko';
  ok(generationPrompts()[3].includes('평소 말속도의 1.1배'), '한국어 H3에는 한국어 연기 지시를 넣는다');
  script.episodes[0].scenes[0].flow[0] = { action: '고개를 든다.' };
  seg.h3Prompt = '[숏 1] 고개를 든다.';
  ok(generationPrompts().every(s => !s.includes('1.1')), '대사가 없는 구간과 무언 작품에는 발화 배속을 넣지 않는다');
}

console.log(`✓ ${passed}개 자체 테스트 모두 통과`);
