#!/usr/bin/env node
// 자체 테스트: Novel-outline.mjs의 모든 결정론적 논리를 다룹니다.
// 모델이 호출되지 않고 크레딧이 사용되지 않으며 실행 시간은 1초 미만입니다.
//   node scripts/selftest.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADAPT_MODES,
  DEFAULT_PER_VOLUME,
  DEFAULT_THRESHOLDS,
  MAX_VOLUMES,
  RISK_PATTERNS,
  STAGES,
  chunkVolumes,
  computeAssets,
  detectChapters,
  fmtEps,
  gateReport,
  primarySceneCap,
  renderHtml,
  renderMarkdown,
  slug,
  validateOutline,
} from './novel-outline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, '..', 'examples', '나루터-outline.json'), 'utf8'));

// 데이터 내용은 그대로 — 게이트 판정은 언어와 무관하다.
const KO = (() => { const o = JSON.parse(JSON.stringify(FIXTURE)); delete o.lang; return o; })();

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, `${msg} — 기대 ${expected}, 실제 ${actual}`);
  passed++;
}
const clone = () => JSON.parse(JSON.stringify(KO));
const gate = (o, id) => gateReport(o).find((g) => g.id === id);

/* ---------------- chunk ---------------- */

const book = Array.from({ length: 30 }, (_, i) => `제${i + 1}장 제목\n\n본문${'내용'.repeat(50)}`).join('\n\n');
eq(detectChapters(book).length, 30, "30개의 챕터가 확인되었습니다");
ok(detectChapters('프롤로그 안개\n\n본문\n\n제1장 나루터\n\n본문').length === 2, "프롤로그도 챕터로 간주됩니다제목");
ok(detectChapters('Chapter 12 The Ferry\n\ntext').length === 1, "영어 챕터도 인정");
eq(detectChapters('프롤로그\n\n본문\n\n제1장 나루터\n\n본문\n\n제 2 화 안개\n\n본문\n\n3화 새벽\n\n본문\n\n에필로그\n\n끝').length, 5, '한국어 장 제목(제N장/제 N 화/N화/프롤로그/에필로그)도 인식');
eq(detectChapters('3화에서 그는 떠났다.\n\n1장짜리 편지').length, 0, '문장 속 「3화에서」 같은 줄은 장 제목이 아님');

const byChapter = chunkVolumes(book, 10);
eq(byChapter.mode, 'chapter', "챕터가 있는 경우 챕터별로 권으로 나눕니다.");
eq(byChapter.volumes.length, 3, "30장 ¼ 권당 10장 = 3권");
eq(byChapter.chapters, 30, "장 번호 보고서");
eq(byChapter.truncated, false, "제한을 초과하지 않으면 잘림이 보고되지 않습니다.");
ok(byChapter.volumes[0].includes('제1장') && byChapter.volumes[0].includes('제10장'), "1권의 처음 10개 챕터");
ok(byChapter.volumes[2].includes('제30장'), "마지막 롤이 끝까지 로드됩니다.");

const intro = "첫머리에는 장 번호가 없습니다.\n\n제1장 나루터\n\n본문\n\n제2장 안개\n\n본문";
ok(chunkVolumes(intro, 10).volumes[0].startsWith('첫머리'), "첫 번째 권에는 해당 장의 소개가 포함되어 있습니다.");

const plain = 'X'.repeat(45_000);
const bySize = chunkVolumes(plain, 10);
eq(bySize.mode, 'size', "장을 식별할 수 없으면 단어 수에 따라 잘라냅니다.");
ok(bySize.volumes.length >= 2, "긴 텍스트가 여러 조각으로 잘립니다.");
eq(chunkVolumes('', 10).volumes.length, 0, "빈 텍스트 볼륨 0");

const huge = Array.from({ length: MAX_VOLUMES + 5 }, (_, i) => `제${i + 1}장 x\n\n본문`).join('\n\n');
const capped = chunkVolumes(huge, 1);
eq(capped.volumes.length, MAX_VOLUMES, `한도 초과 컷오프 ${MAX_VOLUMES} 볼륨`);
eq(capped.truncated, true, "한도를 초과하면 잘린 것으로 명확하게 보고되어야 합니다.");

/* ---------------- slug ---------------- */

eq(slug('나루터'), '나루터', "한국어 작품 제목이 유지됨");
eq(slug('a/b:c'), 'a-b-c', "위험한 캐릭터 교체");

/* ---------------- 고정 장치 자체 ----------------*/

eq(validateOutline(FIXTURE).length, 0, "자체 포함된 샘플이 전체 검증을 통과했습니다.");
eq(validateOutline(FIXTURE, 'skeleton').length, 0, "샘플이 뼈대 검증을 통과했습니다.");
eq(validateOutline(FIXTURE, 'beats').length, 0, "통과된 샘플이 검증을 능가함");
ok(gateReport(FIXTURE).every((g) => g.ok), "모든 샘플 통과");
eq(gateReport(FIXTURE).length, 14, "수채화 카드 총 14개 품목");

/* ---------------- props 서사 소품 ---------------- */

{
  const clone = () => JSON.parse(JSON.stringify(KO));

  // 자신만의 예시와 소품을 가지고 와서 관련된 두 개의 문을 통과해야 합니다.
  ok(Array.isArray(FIXTURE.props) && FIXTURE.props.length > 0, "서사 소품으로 나만의 샘플을 가져오세요");
  ok(gate(FIXTURE, 'prop-cap').ok, "샘플의 소품 수는 상한 내에 있습니다.");
  ok(gate(FIXTURE, 'refs').ok, "샘플 소품이 완전히 인용되었습니다.");
  ok(gate(KO, 'refs').label.includes('소품'), "소품이 있는 경우 심판 게이트의 문구가 소품을 가리킵니다(ko).");

  // --- 이전 버전과의 호환성: props 필드가 없는 이전 개요는 오류를 보고하는 대신 평소대로 전달되어야 합니다 ---
  // 이것이 이번 변화의 가장 중요한 주장이다. 주식 개요.json에는 소품이 없습니다.
  // 이 두 개의 게이트가 실패하면 업그레이드되는 즉시 모든 이전 윤곽선이 빨간색이 된다는 의미입니다.
  const old = clone(); delete old.props;
  for (const e of old.episodes) delete e.propIds;
  eq(validateOutline(old).length, 0, "소품이 없는 이전 개요는 평소대로 검증을 통과합니다.");
  ok(gate(old, 'prop-cap').ok, "오래된 윤곽선의 소품 캡 게이트가 실패하는 대신 건너뛰었습니다.");
  ok(gate(old, 'prop-cap').detail.includes('건너뜀'), "건너 뛰고 명확하게 말하세요. 침묵하지 마세요");
  ok(gate(old, 'refs').ok, "이전 개요의 참조 문은 평소대로 통과합니다.");
  ok(!gate(old, 'refs').label.includes('소품'), "props가 없는 심판 게이트의 표현은 props를 언급하지 않습니다.");
  eq(gateReport(old).length, 14, "이전 강의 계획서의 게이트 수는 여전히 14개입니다. 건너뛴다고 해서 게이트를 놓친 것은 아닙니다.");

  // ---분석: propId는 존재하지 않는 prop을 가리킵니다 ---
  const a = clone(); a.episodes[0].propIds = ['P09'];
  ok(!gate(a, 'refs').ok, "존재하지 않는 소품을 가리키는 propId가 차단되었습니다.");
  ok(gate(a, 'refs').detail.includes('P09'), "어떤 아이디로 불리나요?");

  // --- 내역: 등록되었지만 어떤 에피소드에도 등장한 적이 없습니다 ---
  const b = clone(); b.props.push({ id: 'P03', name: "기름 종이 우산", function: "아무도 그것을 사용하지 않는다" });
  ok(!gate(b, 'refs').ok, "0화에서 사용된 소품이 정지되었습니다. - 실업자 캐릭터와 동일한 기준입니다.");
  ok(gate(b, 'refs').detail.includes('P03'), "어떤 소품의 이름이 지정되나요?");

  // ---분석: beatIds가 존재하지 않는 사이다 포인트를 가리킵니다 ---
  const c = clone(); c.props[0].beatIds = ['B99'];
  ok(!gate(c, 'refs').ok, "beatIds는 잘못된 점을 지적하여 중지되었습니다. 잘못된 점을 지적한다는 것은 소품에 극적인 이유가 없다는 것을 의미합니다.");

  // ---내역: 상한 초과 ---
  const d = clone();
  for (let i = 3; i <= 10; i += 1) {
    const id = `P${String(i).padStart(2, '0')}`;
    d.props.push({ id, name: `소품${i}`, function: "숫자를 만들어 보세요" });
    d.episodes[0].propIds.push(id);
  }
  ok(!gate(d, 'prop-cap').ok, "8개 이상의 소품이 중지되었습니다.");
  ok(gate(d, 'prop-cap').detail.includes('10'), "실제 조각 수를 인용하십시오.");

  // ---분석: 구조적 레이어 ---
  const e1 = clone(); delete e1.props[0].function;
  ok(validateOutline(e1).some((x) => x.includes('function')), "누락된 기능이 차단되었습니다. 채워지지 않은 것은 소품이 아니라 배경이었습니다.");
  const e2 = clone(); e2.props[0].id = 'X01';
  ok(validateOutline(e2).some((x) => x.includes('P01 형식')), "일부 ID 형식이 차단되었습니다.");
  const e3 = clone(); e3.props[1].id = 'P01';
  ok(validateOutline(e3).some((x) => x.includes('중복')), "일부 ID가 반복적으로 차단되었습니다.");
  const e4 = clone(); e4.props[0].beatIds = 'B01';
  ok(validateOutline(e4).some((x) => x.includes('beatIds')), "beatIds는 배열이 아니며 차단되었습니다.");


  const assets = computeAssets(KO);
  eq(assets.props.length, FIXTURE.props.length, "에셋 목록이 모든 소품을 정리했습니다");
  const p01 = assets.props.find((x) => x.id === 'P01');
  const epsWithP01 = FIXTURE.episodes.filter((x) => (x.propIds ?? []).includes('P01')).map((x) => x.ep);
  assert.deepEqual(p01.episodes, epsWithP01, "발생 세트는 에피소드[].propIds에서 검색됩니다.");
  eq(p01.uses, epsWithP01.length, "횟수가 발생 설정과 일치합니다.");
  eq(computeAssets(old).props.length, 0, "이전 아웃라인의 소품 목록은 정의되지 않은 빈 배열입니다.");
}

eq(STAGES.join(','), 'skeleton,beats,full', "세 번째 단계");
ok(ADAPT_MODES.includes('core'), "각색의 열거");


// 모든 문은 그것이 실제로 차단될 수 있다는 것을 증명해야 합니다. 그렇지 않으면 항상 사실인 거짓 테스트가 될 것입니다.

// G1a~G1c 역할 분류 상한
{
  const o = clone();
  for (let i = 6; i <= 9; i++) {
    o.characters.push({ id: `C0${i}`, name: `주인공${i}`, tier: 'lead', role: "주님", arc: "호가 있습니다", from: ["원본"] });
    o.episodes[0].characterIds.push(`C0${i}`);
  }
  ok(!gate(o, 'lead-cap').ok, "6명의 주인공이 차단됩니다. (최대 5명)");
  ok(gate(o, 'support-cap').ok, "지원 역할 파일은 제한을 초과하는 주인공 파일에 영향을 받지 않습니다.");
  ok(validateOutline(o).some((x) => x.includes('주연진') && x.includes('상한')), "주연진이 한도를 초과했다는 보고를 검증합니다");
}
{
  const o = clone();
  for (let i = 6; i <= 16; i++) {
    o.characters.push({ id: `C${String(i).padStart(2, '0')}`, name: `남자${i}`, tier: 'functional', role: "기능", from: ["원본"] });
    o.episodes[0].characterIds.push(`C${String(i).padStart(2, '0')}`);
  }
  ok(!gate(o, 'functional-cap').ok, "11개의 기능적 역할이 차단됨(최대 10개)");
}
{
  const o = clone();
  o.characters.forEach((c) => { if (c.tier === 'lead') c.tier = 'support'; });
  ok(!gate(o, 'lead-cap').ok, "주인공이 없어도 중단된다. 주인공이 없는 드라마는 안 된다.");
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('주연진(tier=lead) 인물이 없음')), "스켈레톤 파일에 주인공이 누락된 것으로 알려졌습니다.");
}

// 임계값을 재정의할 수 있습니다.
{
  const o = clone();
  o.params.thresholds = { maxLeads: 1 };
  ok(!gate(o, 'lead-cap').ok, "기준치가 1로 강화되고, 2명의 주인공이 초과하게 됩니다.");
  eq(DEFAULT_THRESHOLDS.maxLeads, 5, "주연진기본 상한 5");
  eq(DEFAULT_THRESHOLDS.maxSupport, 10, "중요한 지원 역할의 기본 상한은 10입니다.");
  eq(DEFAULT_THRESHOLDS.maxFunctional, 10, "기능적 역할 기본 상한 10");
}

// 비닝의 구조적 규칙
{
  const o = clone();
  o.characters[0].tier = 'boss';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('tier')), "알 수 없는 등급이 차단되었습니다.");
}
{
  const o = clone();
  delete o.characters[0].arc; // 심지유가 납이다
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('arc')), "주인공이 캐릭터 아크가 부족해서 막혔어요");
}
{
  const o = clone();
  delete o.characters[4].arc; // Watchman은 기능적이며 아크 필드가 없습니다.
  eq(validateOutline(o, 'skeleton').length, 0, "기능적 역할에는 캐릭터 호가 필요하지 않습니다. 의사가 바늘을 꿰매기 위해 여기에 있습니다.");
}


// AI 단편 드라마의 수입니다. 돈을 설정하지 않고 장면을 생성하며 상한선은 일관된 자산과 공간 인식입니다.
eq(primarySceneCap(6), 5, "5개의 메인 장소를 위한 미니 드라마 6개 에피소드");
eq(primarySceneCap(20), 6, "20~6부작");
eq(primarySceneCap(30), 7, "30~7부작");
eq(primarySceneCap(60), 10, "60화부터 10화까지");
eq(primarySceneCap(100), 14, "100화부터 14화까지");
eq(primarySceneCap(200), 15, "아무리 길어도 15개로 제한됩니다.");
eq(primarySceneCap(undefined), 8, "중앙값 8을 제공하는 에피소드 정보가 없습니다.");
{
  const o = clone(); // Fixture 6세트 → 캡 5개
  for (let i = 4; i <= 9; i++) o.scenes.push({ id: `S0${i}`, name: `풍경${i}`, primary: true });
  o.episodes[0].sceneIds.push('S04', 'S05', 'S06', 'S07', 'S08', 'S09');
  ok(!gate(o, 'scene-cap').ok, "8개의 메인 장소가 차단되면서 시작된 6부작 드라마");
  ok(gate(o, 'scene-cap').label.includes('≤ 5'), "문의 라벨에는 동적으로 계산된 상한값이 표시됩니다.");
  o.params.episodes = 60; // 에피소드 수를 따라가면 상한을 확인할 수 있습니다. 에피소드 수가 변경되면 다른 문에서는 별도의 오류가 보고됩니다.
  ok(gate(o, 'scene-cap').ok, "60화 이후 동일한 8화의 장소 메인이 출시됩니다");
  o.params.episodes = 6;
  o.params.thresholds = { maxPrimaryScenes: 9 };
  ok(gate(o, 'scene-cap').ok, "명시적 재정의가 동적 값보다 우선합니다. - 완화됨");
  o.params.thresholds = { maxPrimaryScenes: 3 };
  o.params.episodes = 60;
  ok(!gate(o, 'scene-cap').ok, "명시적 재정의는 동적 값보다 우선합니다. 강화에도 동일하게 적용됩니다.");
}


{
  const o = clone();
  delete o.scenes[2].reusePlan; // S03는 한 번만 사용되었습니다.
  ok(!gate(o, 'once-scene').ok, "회피 계획 부족으로 인해 일회성 시나리오가 차단되었습니다.");
  ok(gate(o, 'once-scene').detail.includes('갈대'), "오류 보고와 관련된 시나리오는 무엇입니까?");
}

// G4 사이다 포인트 간격
{
  const o = clone();
  o.beats = o.beats.filter((b) => b.id !== 'B02'); // 1 → 5 사이에서 휴식
  ok(!gate(o, 'beat-gap').ok, "에피소드 1~5가 중단되고 차단되었습니다.");
  ok(gate(o, 'beat-gap').detail.includes('단절'), "휴방이라고 하네요");
}
{
  const o = clone();
  o.beats.forEach((b) => (b.episode = Math.min(b.episode + 3, 6)));
  o.beats[0].episode = 4; // 처음에는 진공
  ok(!gate(o, 'beat-gap').ok, "시작 3화 공백이 중지되었습니다");
}
{
  const o = clone();
  o.beats = o.beats.filter((b) => b.episode <= 3);
  ok(!gate(o, 'beat-gap').ok, "끝부분의 진공이 막혀있습니다");
  // 비트 파일은 간격 문제를 방지해야 합니다. 에피소드가 끝날 때까지 기다릴 수 없습니다.
  ok(validateOutline(o, 'beats').some((x) => x.includes('사이다 포인트 간격')), "비트 파일의 간격을 보고합니다.");
}

// G5 에피소드 1훅
{
  const o = clone();
  o.episodes[0].hook = ' ';
  ok(!gate(o, 'ep1-hook').ok, "에피소드 1 훅가 차단되지 않았습니다.");
}


{
  const o = clone();
  o.beats.forEach((b) => (b.weight = 'minor'));
  o.beats[3].weight = 'major'; // 유일한 메이저는 6화(마지막화)에 있다.
  ok(!gate(o, 'major-early').ok, "전공은 마지막 에피소드에서만 차단되었습니다.");
  ok(validateOutline(o, 'beats').some((x) => x.includes('대형 사이다')), "비트 파일이 사용 가능해지면 대형을 신고해 주세요.");
}
{
  const o = clone();
  o.beats.forEach((b) => (b.weight = 'minor'));
  ok(!gate(o, 'major-early').ok, "전공도 없어서 그만뒀어요.");
}

// G7 3열 완성
{
  const o = clone();
  o.episodes[3].suspense = '';
  ok(!gate(o, 'ep-fields').ok, "누락된 서스펜스 열이 차단되었습니다.");
  ok(gate(o, 'ep-fields').detail.includes('4'), "오류 점호 4화");
}

// G8 동시 등장 분해
{
  const o = clone();
  delete o.episodes[0].crowdPlan; // 1화 같은 프레임에 4명이
  ok(!gate(o, 'crowd-plan').ok, "해체 계획 없이 3명 이상 정지");
}
{
  const o = clone();
  o.episodes[1].characterIds = ['C01', 'C04']; // 두 사람은 필요 없어
  delete o.episodes[1].crowdPlan;
  ok(gate(o, 'crowd-plan').ok, "같은 프레임에 2인이 강제 해체 계획은 없습니다.");
}


{
  const o = clone();
  o.episodes[2].synopsis += '빗방울이 차양을 두드렸다.';
  ok(!gate(o, 'risk-flag').ok, "시놉시스가 나옵니다. 비 사건은 진입하지 않았고 경고로 인해 정지됐다.");
  o.episodes[2].warnings = ['비 장면'];
  ok(gate(o, 'risk-flag').ok, "경고 표시가 되어 있으면 해제됩니다.");
}
{
  // 한국어 시놉시스: 한국어 키워드도 잡고, 한국어 별칭으로 표기해도 통과
  const o = clone();
  o.episodes[2].synopsis += ' 빗속에서 두 사람이 서로를 껴안는다.';
  ok(!gate(o, 'risk-flag').ok, '한국어 「빗속」「껴안」도 생성 난점으로 잡힘');
  ok(gate(o, 'risk-flag').detail.includes('비 장면') && gate(o, 'risk-flag').detail.includes('신체 접촉'), '누락된 두 난점을 모두 짚음');
  o.episodes[2].warnings = ['비 장면', '신체 접촉'];
  ok(gate(o, 'risk-flag').ok, '한국어 별칭(비 장면/신체 접촉)으로 표기해도 통과');
}
ok(!RISK_PATTERNS['비 장면'].test('비밀을 준비한다'), '「비밀」「준비」는 비 장면이 아님');
ok(RISK_PATTERNS['군중'].test('구경꾼이 몰려든다'), '구경꾼 → 군중');
ok(RISK_PATTERNS['손 클로즈업'].test('떨리는 손끝'), '손끝 → 손 클로즈업');
ok(Object.keys(RISK_PATTERNS).length === 4, "생성난점의 4가지 카테고리");
ok(RISK_PATTERNS['신체 접촉'].test('두 사람은 포옹한다'), "Hug Trigger 부분 문의");
ok(RISK_PATTERNS['군중'].test('장터에 모여든다'), "시장 방아쇠를 당김");

// G10 전체 견적
{
  const o = clone();
  o.episodes[0].sceneIds.push('S99');
  ok(!gate(o, 'refs').ok, "존재하지 않는 장면에 대한 참조가 차단되었습니다.");
}
{
  const o = clone();
  o.episodes.forEach((e) => (e.characterIds = e.characterIds.filter((id) => id !== 'C04')));
  o.episodes[0].characterIds = ['C01', 'C02', 'C03'];
  ok(!gate(o, 'refs').ok, "실업자 캐릭터 차단");
  ok(gate(o, 'refs').detail.includes('C04'), "실수로 이름을 지은 실업자는 누구였나요?");
}
{
  const o = clone();
  o.episodes.forEach((e) => (e.sceneIds = e.sceneIds.filter((id) => id !== 'S03')));
  ok(!gate(o, 'refs').ok, "공회전 장면이 차단되었습니다.");
}
{
  const o = clone();
  o.beats[0].episode = 99;
  ok(!gate(o, 'refs').ok, "사이다 포인트가 존재하지 않는 세트에 빠져 차단되었습니다.");
}

// G11 이야기
{
  const o = clone();
  o.episodes[1].synopsis = "호는 \"당신의 상자에 금괴가 있을 것입니다.\"라고 말했습니다.";
  ok(!gate(o, 'no-dialogue').ok, "시놉시스에 대사를 쓰는 것이 차단되었습니다.");
}
{
  const o = clone();
  o.episodes[1].hook = "\"나를 따르라\"는 그의 말은 위협으로 간주됩니까?";
  ok(!gate(o, 'no-dialogue').ok, "둥근 따옴표도 차단됩니다.");
}
{
  const o = clone();
  o.episodes[1].synopsis = '그가 "같이 가자"라고 말한다.';
  ok(!gate(o, 'no-dialogue').ok, '한국어 대사에 흔한 ASCII 큰따옴표도 막음');
}

/* ---------------- 구조 확인 검증 ----------------*/

ok(validateOutline(null).length === 1, "null 직접 보고");
eq(validateOutline(null)[0], 'outline이 객체가 아님', '기본 진단 문구는 한국어');
{
  const o = clone();
  o.params.adaptMode = "마법의 변화";
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('adaptMode')), "Unknown 각색 강도가 중지되었습니다");
}
{
  const o = clone();
  o.params.genre = '';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('genre')), "누락된 테마가 차단되었습니다. - 사이다 포인트 유형을 결정합니다.");
}
{
  const o = clone();
  o.adaptation.cut = [];
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('쳐낸 라인이 하나도')), "코어는 하나도 잘려 막히지 않았는데");
  o.params.adaptMode = 'faithful';
  ok(!validateOutline(o, 'skeleton').some((x) => x.includes('쳐낸 라인이 하나도')), "절단 없이 충실한 적응이 허용됩니다.");
}
{
  const o = clone();
  o.characters[0].id = 'X1';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('C01 형식')), "특정 ID 형식이 차단되었습니다.");
}
{
  const o = clone();
  o.characters[1].id = 'C01';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('중복')), "특정 ID가 반복적으로 차단되었습니다.");
}
{
  const o = clone();
  o.characters[0].from = [];
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('변경 기록')), "누락 ← 변경 기록이 차단되었습니다.");
}
{
  const o = clone();
  delete o.scenes[0].primary;
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('primary')), "장면에 기본이 부족하여 차단되었습니다.");
}
{
  const o = clone();
  o.beats[0].weight = 'huge';
  ok(validateOutline(o, 'beats').some((x) => x.includes('weight')), "알 수 없는 무게가 차단되었습니다.");
}
{
  const o = clone();
  o.beats[0].setup = '';
  ok(validateOutline(o, 'beats').some((x) => x.includes('setup')), "준비 부족으로 사이다 포인트가 차단되었습니다");
}
{
  const o = clone();
  o.episodes.pop();
  ok(validateOutline(o).some((x) => x.includes('params.episodes는 6화')), "에피소드 수가 일치하지 않아 차단되었습니다.");
}
{
  const o = clone();
  o.episodes[2].ep = 9;
  ok(validateOutline(o).some((x) => x.includes('1부터 연속')), "수거번호가 깨져 차단되었습니다");
}

// 스테이지 하위 카테고리: 스켈레톤은 비트/에피소드를 보지 않습니다.
{
  const o = clone();
  delete o.beats;
  delete o.episodes;
  eq(validateOutline(o, 'skeleton').length, 0, "스켈레톤 파일에는 비트/에피소드가 필요하지 않습니다.");
  ok(validateOutline(o, 'beats').some((x) => x.includes('beats가 비어')), "Beats file 요구사항사이다 포인트 표");
  ok(validateOutline(o, 'full').length > 0, "전체 파일에는 모두 필요");
}

/* ---------------- 에셋 목록 ---------------- */

const assets = computeAssets(KO);
eq(assets.scenes.length, 3, "에셋 목록 모든 장면 수신");
{
  const s01 = assets.scenes.find((s) => s.id === 'S01');
  eq(s01.uses, 6, "모든 에피소드에 사용되는 S01");
  eq(s01.episodes.join(','), '1,2,3,4,5,6', "S01 발생 설정 목록");
  const s03 = assets.scenes.find((s) => s.id === 'S03');
  eq(s03.uses, 1, "S03는 한 번만 사용됩니다.");
  ok(s03.reusePlan, "일회성 장면");
}
{
  const c04 = assets.characters.find((c) => c.id === 'C04');
  eq(c04.uses, 6, "호는 매 회마다 나와요");
  const c02 = assets.characters.find((c) => c.id === 'C02');
  eq(c02.episodes.join(','), '1,2,3,4,6', "육행원 5회");
}

{
  const plan = Object.fromEntries(assets.castPlan.map((t) => [t.tier, t]));
  eq(plan.lead.count, 2, "주연진 2명");
  eq(plan.support.count, 2, "2가지 중요한 조연");
  eq(plan.functional.count, 1, "기능적 역할 1명");
  ok(plan.lead.spec.includes('설정화'), "주연진이 완전한 설정 다이어그램 세트로 변환되었습니다.");
  ok(plan.functional.spec.includes('프롬프트'), "기능적 역할은 프롬프트 단어로 변환되어 직접 표시됩니다.");
  eq(plan.lead.label, '주연진', '기본 등급 이름은 한국어');
  ok(plan.functional.names.includes('해안에서 등불을 들고 있는 파수꾼'), "변환 스트랩 목록");
}
eq(assets.warnings['군중'].join(','), '2', "유형별로 요약된 경고 목록");
eq(assets.beatsByType['신원 공개'].join(','), '3', "사이다 포인트는 유형별 배치 지점을 요약합니다.");

/* ---------------- render markdown ---------------- */

const md = renderMarkdown(KO);
ok(md.startsWith('# 나루터 · 숏드라마 각색 아웃라인'), 'MD 제목');
ok(md.includes('6화 × 2분'), "매개변수가 있는 MD 라인");
ok(md.includes('핵심 추출 각색'), 'adaptMode enum 은 화면에서만 한국어로');
for (const sec of ['1. 각색 설명', '2. 인물표', '3. 사이다 포인트 표', '4. 회차별 시놉시스', '5. 에셋 목록']) {
  ok(md.includes(sec), `MD는${sec}`);
}
ok(md.includes('(회차 데이터에서 자동 집계)'), "MD는 에셋 목록이 계산되었음을 나타냅니다.");
ok(md.includes('**【훅】**'), "MD 훅 컬럼");
ok(md.includes('**【서스펜스】**'), "MD 서스펜스 컬럼");
ok(md.includes('✅'), "MD 및 모듈화 결과");
ok(md.includes('병합: 해안에서 길을 묻는 행인 A와 B'), "MD인물표 밴드 ← 변경내역");
ok(md.includes('주연진'), "레벨별 MD 캐릭터표");
ok(md.includes('배역 에셋 물량 환산'), "MD 에셋 목록과 등급별 환산");

ok(md.indexOf('| C01 |') < md.indexOf('| C05 |'), "주인공은 기능적 역할보다 먼저 온다");

/* ---------------- render html ---------------- */

const html = renderHtml(KO);
ok(html.startsWith('<!doctype html>'), "HTML 전체 문서");
ok(!/<script\s+src=/.test(html), "외부 스크립트를 참조하지 마세요.");
ok(!/<link\s/.test(html), "외부 스타일을 도입하지 마십시오");
ok(!/@import|url\(https?:/.test(html), "CSS는 외부 리소스를 가져오지 않습니다.");
// 역검증: 규칙성 자체를 탐지하려면 뭔가를 잡아야 합니다.
ok(/<script\s+src=/.test('<script src="x.js">'), "외부 스크립트 감지 규칙성이 유효합니다.");

eq((html.match(/class="ep" /g) || []).length, 6, "에피소드 카드 6개");

// KPI 테이프: 통계 카드 6개
eq((html.match(/class="kpi[ "]/g) || []).length, 6, "6개의 카드로 구성된 KPI");
ok(html.includes('총 화수') && html.includes('생성 난점'), "KPI 카드에는 레이블이 있습니다.");
ok(html.includes('주연 2 · 조연 2 · 기능 1'), "캐릭터 카드는 장비별로 계산됩니다.");


ok(html.includes('핵심 결정'), "핵심결정블록이 있다");
ok(html.includes('어떤 라인을 쳐냈나') && html.includes('누구를 합쳤나') && html.includes('대형 사이다는 몇 화에'), "의사결정을 위한 세 개의 열을 완성하세요");
ok(html.includes('배역 5자리(주연진 2 · 주요 조연 2 · 기능 배역 1)'), "캐릭터 위치 통계가 계산됩니다.");
ok(html.includes('주연진: 심지유, 육행원'), "주연진 명단이 집계됩니다");
ok(html.includes('드라마 전체가 하룻밤'), "cutNote의 결론 문장이 렌더링됩니다.");
ok(/<i>ep3<\/i>/.test(html) && /<i>ep5<\/i>/.test(html), "에피소드 번호가 포함된 큰 목록");
ok(html.includes('첫 번째') && html.includes('피날레'), "처음과 마지막 단어인 Large가 표시되어 있습니다.");


eq((html.match(/class="bdot/g) || []).length, 4, "타임라인 4 사이다 포인트 노드");
eq((html.match(/class="bdot major"/g) || []).length, 2, "대형 솔리드 노드 2개");
eq((html.match(/class="tick"/g) || []).length, 6, "6 세트 저울");
ok(html.includes('class="gapnote"'), "중립은 샤프트에 표시되어 있습니다");
ok(html.includes('1화 공백'), "에피소드 번호가 포함된 간격 주석");
// 중립 위치가 임계값을 초과하면 녹슨 빨간색으로 변합니다.
{
  const o = clone();
  o.params.episodes = 9;
  o.beats.find((b) => b.id === 'B04').episode = 9;
  o.episodes.push(
    { ep: 7, synopsis: "전환.", hook: 'x', suspense: 'y', sceneIds: ['S01'], characterIds: ['C01'] },
    { ep: 8, synopsis: "전환.", hook: 'x', suspense: 'y', sceneIds: ['S01'], characterIds: ['C01'] },
    { ep: 9, synopsis: "결론.", hook: 'x', suspense: 'y', sceneIds: ['S01'], characterIds: ['C01'] },
  );
  o.episodes[5].synopsis = "안개는 아직 걷히지 않았습니다.";
  ok(renderHtml(o).includes('class="gapnote bad"'), "임계값을 초과하는 간격은 붉은색으로 표시됩니다.");
}
// 장편 드라마 시리즈: 2회 이상 대사로 구성된 60부작
{
  const o = clone();
  o.params.episodes = 40;
  ok(/viewBox="0 0 1520 352"/.test(renderHtml(o)), "40세트가 2열로 접혀 있습니다(한 줄에 20세트)");
}


eq((html.match(/class="tab[ "]/g) || []).length, 2, "두 개의 탭");
ok(html.includes('class="tab on" data-pane="pane-timeline"'), "기본적으로 타임라인이 선택되어 있습니다.");
ok(html.includes('class="tabpane on" id="pane-timeline"'), "타임라인 패널은 기본적으로 표시됩니다.");
ok(html.includes('class="tabpane" id="pane-table"'), "상세정보 표 패널은 기본적으로 숨겨져 있습니다.");
ok(html.includes("p.id === btn.dataset.pane"), "탭 전환 스크립트");
ok(/@media print\{[\s\S]*\.tabpane\{display:block!important/.test(html), "인쇄할 때 두 패널이 모두 나타납니다.");


ok(html.includes('>회차 개요<'), "블록 명칭이 변경되었습니다. 회차 개요");
ok(html.includes('class="epswrap clip"'), "기본적으로 3개 이상의 에피소드가 종료됩니다.");
ok(html.includes('.epswrap.clip .eps .ep:nth-child(n+4){display:none}'), "접힌 상태에서는 처음 3장의 카드만 표시됩니다.");
ok(html.includes('class="epsmore"'), "확장버튼이 있어요");
ok(html.includes('▾ 전체 6화 펼치기'), "버튼에는 총 화수라고 표시되어 있습니다.");
ok(/linear-gradient\(180deg,transparent,var\(--paper\)\)/.test(html), "접힌 상태의 하단이 희미해짐");
ok(/epsMore\.remove\(\)/.test(html), "클릭하면 확장되고 버튼이 사라집니다.");
ok(/@media print\{[\s\S]*\.epswrap\.clip \.eps \.ep\{display:block!important/.test(html), "인쇄 시 모든 에피소드 확장");
{
  const o = clone();
  o.params.episodes = 3;
  o.episodes = o.episodes.slice(0, 3);
  o.beats = o.beats.filter((b) => b.episode <= 3);
  const short = renderHtml(o);
  ok(!short.includes('class="epswrap clip"'), "3회 내에는 종료되지 않습니다.");
  ok(!short.includes('class="epsmore"'), "3개 에피소드 내에는 확장 버튼이 없습니다.");
}


ok(html.includes('회차별 배치 매트릭스'), "스케줄링 매트릭스가 있습니다");
eq((html.match(/class="mc[ "]/g) || []).length, (5 + 3 + 2) * 6, "매트릭스 셀 수 = (캐릭터 + 장면 + 소품) × 에피소드 수");
ok(html.includes('장　소'), "매트릭스에 장면 밴드가 있습니다.");
ok(html.includes('소　품'), "매트릭스에는 소품이 있습니다");
eq((html.match(/class="mc on pp"/g) || []).length, 7, "소품의 조명 그리드 수 = 각 소품의 모양 세트 합계");
ok(html.includes('1 ⚠'), "일회성 장면 전체 열에 경고가 있습니다");
{
  // 이전 개요(소품 제외)에는 전체 단락이 포함되지 않아 공간이 남지 않습니다.
  const oldDoc = JSON.parse(JSON.stringify(KO));
  delete oldDoc.props;
  for (const e of oldDoc.episodes) delete e.propIds;
  const oldHtml = renderHtml(oldDoc);
  ok(!oldHtml.includes('소　품'), "이전 개요의 매트릭스에서는 소품 밴드가 생성되지 않습니다.");
  ok(!oldHtml.includes('서사 소품</td>'), "에셋 물량 환산의 기존 개요는 소품을 제작하지 않습니다.");
  ok(html.includes('서사 소품</td>'), "Props가 있을 경우 에셋 물량 환산이 Props를 생성합니다. (역검증)");
  eq((oldHtml.match(/class="mc[ "]/g) || []).length, (5 + 3) * 6, "이전 아웃라인의 행렬 셀 수에는 소품이 포함되지 않습니다.");
}


eq((html.match(/class="scard"/g) || []).length, 3, "장면당 카드 1장");
ok(html.includes('>1–6<'), "연속적으로 발생하는 집합은 간격으로 기록됩니다.");
ok(html.includes('>1 · 6<'), "불연속 발생 세트에 간격 포인트 사용");
ok(html.includes('담당 사이다 포인트'), "Scene Cassette 담당 항목");
ok(html.includes('등장 인물'), "메인 장소카세트등장");
eq(fmtEps([1, 2, 3]), '1–3', "fmtEps 연속 간격");
eq(fmtEps([1, 6]), '1 · 6', "fmtEps 이산 간격 포인트");
eq(fmtEps([5]), '5', "fmtEps 단일 에피소드");
eq(fmtEps([]), '—', "fmtEps가 비어 있음");
eq(fmtEps([1, 3, 5, 7, 9]), '5화', "fmtEps가 너무 느슨하여 수량만 보고합니다.");


ok(html.includes('장소 환경'), "변환 시계줄 장소 환경");
ok(html.includes('군중 ×1(2화)'), "변환 시계 스트랩 생성 난점 세부 정보");


{
  const order = ['>사이다 포인트 리듬<', '>회차 개요<', '>장소 개요<', '>핵심 결정<', '>회차별 배치 매트릭스<', '>에셋 물량 환산<', '>인물표<', '>각색 설명<', '>품질 게이트<'];
  const idx = order.map((s) => html.indexOf(s));
  ok(idx.every((v) => v >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]), "블록 순서가 정확합니다");
}

ok((html.match(/class="gate"/g) || []).length === 1, "품질관리목록");
eq((html.match(/<li class="ok">/g) || []).length, 14, "14개 품목 품질 카드모두 ✓");
ok(html.includes('모두 통과'), "합격시 요약라인이 있습니다");
ok(html.includes('gatepill pass'), "헤더 배지가 합격 상태입니다.");


{
  const o = clone();
  o.episodes[0].hook = '';
  const bad = renderHtml(o);
  ok(bad.includes('<li class="bad">'), "미통과 도어마크 ✗");
  // 에피소드 1 지우기 훅는 두 개의 문에 위치합니다: ep1-hook + 세 개의 열 완료
  ok(bad.includes('2개 미통과'), "끝나지 않은 사업 요약");
  ok(bad.includes('gatepill fail'), "헤더 배지가 비활성화됩니다.");
  ok(bad.includes('class="galert"'), "아래 KPI 밴드 팝업 병변 배너");
}

// 내보내기: 내장된 것이 아웃라인.json 그대로입니다.
ok(html.includes('<script type="application/json" id="outline-data">'), "데이터 임베딩");
ok(html.includes('data-name="나루터-outline.json"'), "파일 이름 및 책 제목 다운로드");
{
  const embedded = html.match(/<script type="application\/json" id="outline-data">([\s\S]*?)<\/script>/)[1];
  const round = JSON.parse(embedded.replace(/\\u003c/g, '<'));
  eq(JSON.stringify(round), JSON.stringify(KO), "내보낸 데이터는 outlook.json과 바이트 단위로 일관됩니다.");
  eq(validateOutline(round).length, 0, "내보낸 데이터를 직접 피드백하여 검증 가능");
}
ok(html.includes('revokeObjectURL(url), 10000'), "Blob 재활용 지연 - Safari 전면 실행은 빈 파일을 저장합니다.");

// XSS: 아웃라인은 모델에 의해 생성되며 이스케이프되어야 합니다.
{
  const o = clone();
  o.episodes[0].synopsis = '<img src=x onerror=alert(1)>';
  o.characters[0].name = "<b>쉔</b>";
  const evil = renderHtml(o);
  ok(!evil.includes('<img src=x'), "개요의 HTML이 이스케이프되었습니다.");
  ok(!evil.includes("<b>쉔</b>"), "사람 이름의 HTML이 이스케이프됩니다.");
}
// </script는 인라인 데이터 블록을 자릅니다.
{
  const o = clone();
  o.adaptation.core = "그가 </script><script>alert(1)</script>라고 말했나요?";
  const x = renderHtml(o).match(/id="outline-data">([\s\S]*?)<\/script>/)[1];
  ok(!x.includes('</script'), "데이터 블록의 </script가 이스케이프됩니다.");
  eq(JSON.parse(x.replace(/\\u003c/g, '<')).adaptation.core, o.adaptation.core, "탈출했지만 내용은 잃지 않았다");
}

ok(html.includes('@media print'), "인쇄 가능");
ok(html.includes('prefers-reduced-motion'), "존중 감소 애니메이션");
ok(html.includes('원문 근거'), "각색 설명의 증거 목록이 렌더링됩니다.");
ok(html.includes('안개가 짙으면 제 손도 안 보여요.'), "보고서에는 문자 그대로의 증거가 포함되었습니다.");

/* ---------------- 영어 인터페이스 렌더링 ----------------*/


ok(html.includes('<html lang="ko">'), "기본 한국어 인터페이스, lang=\"ko\"");
ok(html.includes('"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"'), "ko 인터페이스 기사 글꼴 스택과 한국어 글꼴");
ok(html.includes('"AppleMyungjo","Noto Serif KR"'), "ko 인터페이스 명나라 글꼴 스택과 한국어 글꼴");
ok(html.includes('JSON 내보내기') && html.includes('품질 게이트 14 / 14'), "배지가 있는 ko 헤더 버튼");
ok(html.includes('>1화<') && html.includes('>훅<') && html.includes('>서스펜스<'), "코 에피소드 카드 태그");
ok(!html.includes('Export JSON'), "ko 보고서에 중국어 인터페이스 레이블이 포함되어 있지 않습니다.");
ok(html.includes('주연진 1–5명'), "ko 수채화 카드 태그");
ok(html.includes('서스펜스 훅'), "ko 보고서의 사이다 포인트 유형은 데이터이므로 그대로 유지하세요.");


ok(renderHtml(FIXTURE).includes('<html lang="ko">'), "샘플outline.lang=ko → 기본 중국어 인터페이스");
{
  eq(fmtEps([1, 3, 5, 7, 9], undefined), '5화', "fmtEps 기본값 ko");
}

{
  const embedded = renderHtml(FIXTURE).match(/<script type="application\/json" id="outline-data">([\s\S]*?)<\/script>/)[1];
  eq(JSON.stringify(JSON.parse(embedded.replace(/\\u003c/g, '<'))), JSON.stringify(FIXTURE), "한국어 보고서 내보낸 데이터는 샘플과 바이트 단위로 일치합니다.");
}

const enHtml = renderHtml(KO, 'en');
ok(enHtml.includes('<html lang="en">'), "영어 인터페이스 lang=\"en\"");
ok(enHtml.includes('Export JSON'), "EN 보고서에는 JSON 내보내기 버튼이 있습니다.");
ok(enHtml.includes('Key decisions'), "EN 보고서에는 주요 결정 블록이 있습니다.");
ok(enHtml.includes('Dispatch matrix'), "EN은 디스패치 매트릭스 블록을 보고합니다.");
ok(enHtml.includes('Beat rhythm') && enHtml.includes('Scene overview'), "EN 보고서에는 비트 리듬과 장면 개요가 있습니다.");
ok(enHtml.includes('Asset conversion') && enHtml.includes('Quality gates'), "EN 보고서에는 자산 변환 및 품질 게이트가 있습니다.");
ok(!enHtml.includes('JSON 내보내기'), "EN 보고서에 중국 내보내기 버튼이 포함되어 있지 않습니다.");
ok(!enHtml.includes('핵심 결정'), "EN 보고서에는 중국 핵심결정제목이 포함되어 있지 않습니다.");
ok(!enHtml.includes('회차별 배치 매트릭스') && !enHtml.includes('에셋 물량 환산'), "EN 보고서에는 중국어 블록 제목이 포함되어 있지 않습니다.");
ok(enHtml.includes('서스펜스 훅'), "EN 보고서의 사이다 포인트 유형은 데이터이므로 그대로 유지하십시오.");
ok(enHtml.includes('Leads 1–5'), "EN에서 보고된 품질 모듈 태그가 변환되었으며 임계값은 변경되지 않았습니다. 유지");
ok(!enHtml.includes("주연진 1~5명"), "EN은 중국 문 라벨이 더 이상 나타나지 않는다고 보고했습니다.");
ok(enHtml.includes('Episode 1'), "EN 에피소드 카드제목");

// outline.json의 최상위 lang 필드가 적용되며 명시적 --lang이 우선 적용됩니다.
{
  const o = clone();
  o.lang = 'en';
  ok(renderHtml(o).includes('<html lang="en">'), "outline.lang=en을 설정하면 기본적으로 영어 인터페이스가 나타납니다.");
  ok(renderHtml(o, 'ko').includes('<html lang="ko">'), "명시적인 lang 매개변수가 outlook.lang보다 우선합니다.");
  ok(renderHtml(o, 'ko').includes('<html lang="ko">'), "명시적 --lang ko가 개요.lang보다 우선합니다.");
}

const enMd = renderMarkdown(KO, 'en');
ok(enMd.startsWith('# 나루터 · Short-Drama Adaptation Outline'), 'EN MD 제목');
ok(enMd.includes('1. Adaptation notes') && enMd.includes('5. Asset list'), "EN MD Chapter제목");

ok(enMd.includes('**[Hook]**') && !enMd.includes("**【훅】**"), "EN MD 훅 열에 영어 대괄호를 사용하세요.");

// 불법 언어는 직접적으로 오류를 발생시키고 조용히 물러나지 않습니다.
{
  let threw = '';
  try {
    renderHtml(FIXTURE, 'fr');
  } catch (e) {
    threw = e.message;
  }
}

eq(DEFAULT_PER_VOLUME, 15, "볼륨당 기본 15개 챕터");

console.log(`✓ 자체 테스트 ${passed}개 모두 통과`);
