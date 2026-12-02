#!/usr/bin/env node
// 자체 테스트: Novel-art.mjs에서 모든 결정론적 논리(장면 + 소품)를 다룹니다.
// 모델이 호출되지 않고 크레딧이 사용되지 않으며 실행 시간은 1초 미만입니다.
//   node scripts/selftest.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANCHOR_RANGE,
  castNamesOf,
  gateReport,
  renderHtml,
  renderMarkdown,
  seedFromOutline,
  slug,
  PROP_SCALES,
  LANGS,
  validateArt,
} from './novel-art.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, '..', 'examples', '나루터-art.json'), 'utf8'));
const OUTLINE = JSON.parse(
  readFileSync(join(here, '..', 'references', 'test-fixtures', 'upstream', '나루터-outline.json'), 'utf8'),
);
const CAST = JSON.parse(
  readFileSync(join(here, '..', 'references', 'test-fixtures', 'upstream', '나루터-cast.json'), 'utf8'),
);

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, `${msg} — 기대 ${expected}, 실제 ${actual}`);
  passed++;
}
const clone = () => JSON.parse(JSON.stringify(FIXTURE));
const gate = (d, id, names = null) => gateReport(d, names).find((g) => g.id === id);

/* ---------------- 그림 스타일 ----------------*/

// 페인팅 스타일은 사진이 제작되는 순간 결정되며 전체 배치는 호출자가 첨부한 스타일 명령을 공유합니다. 단일 프롬프트 단어를 작성하고,
// 스타일을 바꾸면 하나씩 바꿔야 하고, 그때 선택한 스타일과 정면으로 싸워야 한다.
{
  const assets = [...FIXTURE.scenes, ...FIXTURE.props];
  for (const k of [/semi-?realistic/i, /painterly/i, /concept art/i, /\bphotoreal/i]) {
    ok(
      assets.every((a) => !k.test(`${a.image.sheet} ${a.image.tags.join(' ')}`)),
      `팁: 단어에 그림 스타일을 쓰지 마세요.${k.source}`,
    );
  }

  ok(
    assets.every((a) => !/photorealistic|3d render|\banime\b/i.test(a.image.negativePrompt)),
    "negativePrompt는 스타일 단어를 그릴 수밖에 없습니다.",
  );
  // 표면 처리를 유지하되 두 가지 수준 중 하나를 선택하십시오. 이 공간을 누가 사용하고 어느 정도 유지되는지에 대해 이야기합니다.
  // 이는 모든 사람에게 적용되는 상수가 아니라 이 개체에 관한 사실입니다. 알고 보니 A 파일이 여기에 못 박혀 있는 것 같으니
  // Jinluan Temple은 또한 "페인트 벗겨짐 및 물 얼룩"을 받았으며 "각 프롬프트 단어에는 단어 하나하나가 동일한 그림 스타일을 포함해야 합니다."
  // 단어만 다를 뿐 똑같은 실수입니다.
  ok(
    assets.every((a) => /Weathered, lived-in materials|Well-kept, actively maintained materials/
      .test(a.image.sheet)),
    "표면 처리 문장 유지 전체 문단 (일상 사용/지속 유지, 둘 중 하나 선택)",
  );
}

/* ---------------- slug ---------------- */

eq(slug('페리 선실'), '페리-선실', "중국어 장면 이름 유지");
eq(slug("군 지역 종합병원·한의학 독립 진료소"), "군-지역-종합병원-한의학-독립-진료소", "스페이서 교체");
eq(slug('a/b:c'), 'a-b-c', "위험한 캐릭터 교체");
eq(slug('나루터 선실'), '나루터-선실', '한국어 장면 이름 유지(공백만 치환)');

/* ---------------- seed ---------------- */

const seeded = seedFromOutline(OUTLINE);
eq(seeded.source, '나루터', "책 제목이 있는 씨앗");
eq(seeded.scenes.length, 3, "씨앗은 모든 장면을 움직인다");
{
  const s01 = seeded.scenes.find((s) => s.id === 'S01');
  eq(s01.usage.episodes.join(','), '1,2,3,4,5,6', "Seed Calculate의 등장인물");
  eq(s01.usage.beats.join(','), '서스펜스 훅,신원 공개,반전,마무리', "시드 계산 사이다 포인트");
  eq(s01.summary, '', "설계 필드는 모델이 채워야 합니다.");
  const s03 = seeded.scenes.find((s) => s.id === 'S03');
  ok(s03.seedNote?.includes('재사용 계획'), "아웃라인의 재사용 계획은 변형을 위한 시드노트 프롬프트가 됩니다.");
  ok(!seeded.scenes.find((s) => s.id === 'S01').seedNote, "재사용 솔루션이 없는 시나리오에서는 SeedNote를 사용하지 않습니다.");
}
{
  // 소품 : 개요에는 1.1.0부터 소품이 있으며 씨앗을 먹어야합니다.
  eq(seeded.props.length, OUTLINE.props.length, "씨앗은 모든 소품을 이동");
  const p01 = seeded.props.find((pr) => pr.id === 'P01');
  const src = OUTLINE.props.find((pr) => pr.id === 'P01');
  eq(p01.name, src.name, "소품 이름이 개요에서 이동되었습니다.");
  // 양측 모두 같은 것을 언급합니다. 물질적 설명이 아니라 극에서 이 물체가 무엇을 하고 있습니까?
  eq(p01.summary, src.function, "개요의 기능은 여기서 요약으로 완료됩니다.");
  const epsWithP01 = OUTLINE.episodes.filter((e) => (e.propIds ?? []).includes('P01')).map((e) => e.ep);
  eq(p01.usage.episodes.join(','), epsWithP01.join(','), "Seed 해당 아이템의 기호 회차를 계산합니다.");
  // beatIds는 id이고, 여기서 아트가 원하는 것은 사이다 포인트 유형이며, 시드는 번역을 담당합니다.
  eq(p01.usage.beats.join(','), src.beatIds.map((id) => OUTLINE.beats.find((b) => b.id === id).type).join(','),
    "beatId는 사이다 포인트 유형으로 변환됩니다.");
  // 디자인 분야는 모델에 맡김
  eq(p01.scale, '', "눈금을 비워 두십시오. 이것이 아트 레이어의 작업입니다.");
  eq(p01.states.length, 0, "상태 변형");
  eq(p01.image.prompt, '', "그림 프롬프트 단어를 비워 두세요.");
  eq(p01.carriedBy.length, 0, "누구와 함께 따라갈 것인가?");
}

// 이전 개요에는 props 필드가 없습니다. 빈 배열이 반환되고 이전과 마찬가지로 prop-pass.md에 따라 원본 텍스트에서 모델이 추출됩니다.
{
  const noProps = JSON.parse(JSON.stringify(OUTLINE));
  delete noProps.props;
  const r = seedFromOutline(noProps);
  eq(r.props.length, 0, "이전 개요 시드는 정의되지 않은 빈 소품 목록을 생성합니다.");
  ok(Array.isArray(r.props), "빈 props 테이블은 여전히 배열이므로 호출자는 null을 확인할 필요가 없습니다.");
}

ok(seedFromOutline({}).scenes.length === 0, "빈 윤곽선은 폭발하지 않습니다.");
ok(seedFromOutline({}).props.length === 0, "빈 아웃라인의 prop 목록도 빈 배열입니다.");

/* ---------------- castNamesOf ---------------- */

const NAMES = castNamesOf(CAST);
ok(NAMES.includes('심지유') && NAMES.includes('주 노인'), "캐스트 이름 제안");
ok(NAMES.includes('주 어르신'), "별칭도 나왔어요");
ok(castNamesOf({ characters: [] }).length === 0, "빈 캐스트가 폭발하지 않습니다");

/* ---------------- 고정 장치 자체 ----------------*/

eq(validateArt(FIXTURE, NAMES).length, 0, "자체 포함된 샘플이 확인(역할 이름 확인 포함)을 통과했습니다.");
ok(gateReport(FIXTURE, NAMES).every((g) => g.ok), "모든 샘플 통과");
eq(gateReport(FIXTURE).length, 10, "꽃잎 모듈 총 10개 트랙(장면 6 + 소품 4)");


// 모든 문은 그것이 실제로 차단될 수 있다는 것을 증명해야 합니다. 그렇지 않으면 항상 사실인 거짓 테스트가 될 것입니다.

// G1 앵커 포인트 3~5
eq(ANCHOR_RANGE.join('-'), '3-5', "앵커 범위 3~5");
{
  const d = clone();
  d.scenes[0].anchors = d.scenes[0].anchors.slice(0, 2);
  ok(!gate(d, 'anchors').ok, "앵커 포인트 2개만 차단됨");
  ok(gate(d, 'anchors').detail.includes('페리 선실'), "오류 보고 장면");
}
{
  const d = clone();
  d.scenes[0].anchors = Array.from({ length: 6 }, (_, i) => ({ name: `앵커${i}`, desc: 'x' }));
  ok(!gate(d, 'anchors').ok, "6개의 앵커 포인트도 차단되었습니다. QC에서는 이를 확인할 수 없었습니다.");
}

// G3 조명 상태
{
  const d = clone();
  d.scenes[2].lighting = [];
  ok(!gate(d, 'lighting').ok, "조명 상태가 차단되지 않았습니다. 기간을 변경하면 조명이 다시 켜지는 것이 아니라 재생된다는 의미입니다.");
}

// G4 빈 장면
{
  const d = clone();
  d.scenes[0].image.negativePrompt = 'plastic CG look, text, watermark';
  ok(!gate(d, 'no-people').ok, "네거티브 행동은 누구도 멈추지 않습니다. 환경 참조 맵은 비어 있어야 합니다.");
}

// G5 프롬프트 단어 영어
{
  const d = clone();
  d.scenes[0].image.prompt = "오래된 나무 보트의 선실";
  ok(!gate(d, 'english').ok, "메인 프롬프트 단어를 중국어로 작성할 때 차단되었습니다.");
}
{
  const d = clone();
  d.scenes[0].lighting[0].prompt = "짙은 안개와 평평한 빛";
  ok(!gate(d, 'english').ok, "조명 프롬프트 문구를 중국어로 쓰다가 막히기도 했어요.");
}

// G6 프롬프트에 캐릭터 이름 없음
{
  const d = clone();
  d.scenes[0].image.prompt += ' where 주 노인 stands';
  ok(!gate(d, 'no-names', NAMES).ok, "프롬프트 단어에 캐릭터 이름이 나타나 차단되었습니다.");
  ok(gate(d, 'no-names', NAMES).detail.includes('주 노인'), "오류 보고서에는 누구의 이름이 기재되어 있나요?");
  ok(gate(d, 'no-names').ok, "캐스트를 지정하지 않으면 이 문을 건너뜁니다(통과로 간주).");
  ok(gate(d, 'no-names').detail.includes('건너뜀'), "건너뛸 때 명확하게 말하고, 확인하는 척하지 마세요. (ko 기본)");
}
{
  const d = clone();
  d.scenes[1].lighting[0].prompt += ' with 주 어르신 in frame';
  ok(!gate(d, 'no-names', NAMES).ok, "별칭도 차단됩니다(가벼운 프롬프트 단어도 확인됨).");
}

// G7 변형 참조
{
  const d = clone();
  d.scenes[2].variantOf = 'S99';
  ok(!gate(d, 'variants').ok, "존재하지 않는 상위 장면을 가리키는 것이 차단되었습니다.");
}
{
  const d = clone();
  d.scenes[2].variantOf = 'S03';
  ok(!gate(d, 'variants').ok, "정지당했다고 하더군요");
}
{
  const d = clone();
  delete d.scenes[2].changes;
  ok(!gate(d, 'variants').ok, "변형에 변경 사항이 없어 차단되었습니다. 변경된 내용을 말하지 않으면 아무 말도 하지 않은 것입니다.");
}

/* ---------------- 구조 확인 검증 ----------------*/

ok(validateArt(null).length === 1, "null 직접 보고");
ok(validateArt({}).some((x) => x.includes('source')), "책 제목 누락으로 인해 차단됨");
{
  const d = clone();
  d.scenes[0].id = 'X1';
  ok(validateArt(d).some((x) => x.includes('S01 형식')), "장면 ID 형식이 차단되었습니다.");
}
{
  const d = clone();
  d.scenes[1].id = 'S01';
  ok(validateArt(d).some((x) => x.includes('장면 id S01 중복')), "장면 ID가 반복적으로 차단되었습니다.");
}
{
  const d = clone();
  d.scenes[0].summary = ' ';
  ok(validateArt(d).some((x) => x.includes('summary')), "설계 의도 부족으로 차단됨");
}
{
  const d = clone();
  delete d.scenes[0].primary;
  ok(validateArt(d).some((x) => x.includes('primary')), "Missing 주 사건 표시가 차단되었습니다.");
}
{
  const d = clone();
  d.scenes[0].anchors[0] = { name: "이름만" };
  ok(validateArt(d).some((x) => x.includes('앵커에 name 또는 desc가 없습니다')), "설명 부족으로 앵커 포인트가 막혔습니다.");
}
{
  const d = clone();
  d.scenes[0].lighting[0] = { state: "야간 쇼" };
  ok(validateArt(d).some((x) => x.includes("야간 쇼")), "빛 부족, 프롬프트 단어, 차단 및 롤 호출 상태");
}
{
  const d = clone();
  delete d.scenes[0].image.sheet;
  ok(validateArt(d).some((x) => x.includes('image.sheet')), "설정 다이어그램 프롬프트 단어가 부족하여 차단되었습니다.");
}
{
  const d = clone();
  d.scenes[0].usage = { episodes: 'not-array', beats: [] };
  ok(validateArt(d).some((x) => x.includes('usage.episodes')), "사용 구조 오류가 차단되었습니다.");
}

/* ---------------- render markdown ---------------- */

const md = renderMarkdown(FIXTURE);
ok(md.startsWith('# 나루터 · 미술 설정집'), "MD 제목 (ko 기본)");
ok(md.includes('## 장면 목록'), "MD에 기록이 있습니다.");
ok(md.includes('변형 ← S02'), "변형된 MD 목록 표시");
ok(md.includes('## S01 페리 선실'), "MD 장면당 한 섹션");
ok(md.includes('일관성 앵커'), "MD에는 앵커 포인트가 있습니다.");
ok(md.includes('**패치 캐노피**'), "이름이 있는 MD 앵커 포인트");
ok(!md.includes("고정 위치") && !md.includes('고정 카메라 위치'), "MD에는 더 이상 위치 지정 라이브러리가 없습니다. AI가 생성한 공간 앵커는 텍스트가 아닌 참조 이미지에 있습니다.");
ok(md.includes('조명과 시간대'), "MD가 상태가 좋아요");
ok(md.includes('```text'), "MD는 코드 블록을 입력하라는 메시지를 표시합니다.");
{
}

/* ---------------- render html ---------------- */

const html = renderHtml(FIXTURE);
ok(html.startsWith('<!doctype html>'), "HTML 전체 문서");
ok(!/<script\s+src=/.test(html), "외부 스크립트를 참조하지 마세요.");
ok(!/<link\s/.test(html), "외부 스타일을 도입하지 마십시오");
ok(!/@import|url\(https?:/.test(html), "CSS는 외부 리소스를 가져오지 않습니다.");
ok(/<script\s+src=/.test('<script src="x.js">'), "외부 스크립트 감지 규칙성이 유효합니다.");

eq((html.match(/class="kpi[ "]/g) || []).length, 4, "4개의 카드가 있는 KPI(장면/소품/앵커/조명)");
ok(html.includes('주 장면 2 · 변형 1'), "KPI 장면 카세트 분류");
ok(html.includes('서사 소품'), "KPI에는 서사 소품 카드가 있습니다.");
eq((html.match(/class="scene" /g) || []).length, 5, "설정 카드 5개(장면 3개 + 소품 2개)");
ok(html.includes('>장면 목록<') && html.includes('>장면 설정 카드<') && html.includes('>소품 목록<') && html.includes('>소품 설정 카드<') && html.includes('>품질 게이트<'), "5개 블록이 모두 있어요");
ok(html.indexOf('>장면 설정 카드<') < html.indexOf('>소품 목록<') && html.indexOf('>소품 설정 카드<') < html.indexOf('>품질 게이트<'), "소품은 무대 뒤와 꽃화재 앞에 있습니다.");
ok(html.indexOf('>장면 목록<') < html.indexOf('>장면 설정 카드<'), "카드 앞 목록");
eq((html.match(/class="anchors"/g) || []).length, 5, "각 카드에는 앵커 목록이 있습니다(장면 3개 + 소품 2개).");
ok(html.includes('변형 원본: <b>S02</b>'), "변형 카드 표준 장면");
ok(html.includes('plate-empty'), "그림이 표시되지 않을 때 자리 표시자가 있습니다.");
ok(html.includes('class="cards"'), "연속된 두 장의 카드로 구성된 그리드를 설정하세요.");
ok(/\.cards\{[^}]*grid-template-columns:1fr 1fr/.test(html), "두 개의 열 레이아웃");
// 이미지 팝업 레이어 클릭
ok(html.includes('class="lightbox"'), '이미지 확대 창');
ok(/closeLb\(\)/.test(html), "탄성층을 닫을 수 있습니다.");
ok(/e\.key === 'Escape'/.test(html), "Esc는 탄성 레이어를 닫습니다.");
{
  const d = clone();
  d.scenes[0].sheetImage = 'images/x-sheet.png';
  const withImg = renderHtml(d);
  ok(withImg.includes('class="zoom" data-src="images/x-sheet.png"'), '이미지를 클릭하면 확대 창으로 경로가 전달됨');
  ok(withImg.includes('cursor:zoom-in'), "마우스 팁으로 확대 가능");
}
eq((html.match(/<li class="ok">/g) || []).length, 10, "10도 품질 카드전체 ✓");
ok(html.includes('gatepill pass'), "헤더 배지 통과 상태");
ok(html.includes('cast.json 미제공'), "캐릭터 이름을 사실대로 라벨링하는 보고서 확인을 건너뜁니다.");


{
  const d = clone();
  d.scenes[0].anchors = [];
  const bad = renderHtml(d);
  ok(bad.includes('gatepill fail'), "실패 시 헤더 배지가 빨간색으로 변합니다.");
  ok(bad.includes('class="galert"'), "실패 시 병변 배너 팝업");
  ok(bad.includes('<li class="bad">'), "미통과 도어마크 ✗");
}

// 내보내기: 내장된 것이 art.json 그대로입니다.
ok(html.includes('<script type="application/json" id="art-data">'), "데이터 임베딩");
ok(html.includes('data-name="나루터-art.json"'), "파일명 및 책 제목 다운로드(art.json)");
{
  const embedded = html.match(/<script type="application\/json" id="art-data">([\s\S]*?)<\/script>/)[1];
  const round = JSON.parse(embedded.replace(/\\u003c/g, '<'));
  eq(JSON.stringify(round), JSON.stringify(FIXTURE), "내보낸 데이터는 바이트 단위로 art.json과 일치합니다.");
  eq(validateArt(round, NAMES).length, 0, "내보낸 데이터를 직접 피드백하여 검증 가능");
}
ok(html.includes('revokeObjectURL(url), 10000'), "Blob 재활용 지연 - Safari 전면 실행은 빈 파일을 저장합니다.");

// XSS: 데이터는 모델에 의해 생성되며 이스케이프되어야 합니다.
{
  const d = clone();
  d.scenes[0].name = '<img src=x onerror=alert(1)>';
  d.scenes[0].anchors[0].desc = "<b>굵게</b>";
  const evil = renderHtml(d);
  ok(!evil.includes('<img src=x'), "장면 이름의 HTML이 이스케이프되었습니다.");
  ok(!evil.includes("<b>굵게</b>"), "앵커 설명의 HTML이 이스케이프되었습니다.");
}
// </script는 인라인 데이터 블록을 자릅니다.
{
  const d = clone();
  d.scenes[0].summary = "그가 </script><script>alert(1)</script>라고 말했나요?";
  const x = renderHtml(d).match(/id="art-data">([\s\S]*?)<\/script>/)[1];
  ok(!x.includes('</script'), "데이터 블록의 </script가 이스케이프됩니다.");
  eq(JSON.parse(x.replace(/\\u003c/g, '<')).scenes[0].summary, d.scenes[0].summary, "이스케이프되었지만 콘텐츠는 손실되지 않았습니다.");
}

ok(html.includes('@media print'), "인쇄 가능");
ok(html.includes('prefers-reduced-motion'), "존중 감소 애니메이션");
ok(/@media print\{[\s\S]*\.pr p\{display:block!important/.test(html), "인쇄 시 프롬프트 단어가 완전히 확장됩니다.");
ok(html.includes('참조 이미지에는 사람을 넣지 않습니다'), "바닥글에는 사람이 없는 원칙이 명시되어 있습니다(소품에는 손이 없는 흰색 배경도 포함되어 있음).");



eq(Object.keys(PROP_SCALES).join(','), '휴대급,탁상급,가구급', "표준 3단계");
eq(FIXTURE.props.length, 2, "샘플은 서사 소품 2개와 함께 제공됩니다.");

// 소품의 4개 게이트가 하나씩 분해됩니다.
{
  const d = clone();
  d.props[0].states = [];
  ok(!gate(d, 'prop-states').ok, "소품에 상태가 없으며 차단되었습니다. 닫힘과 열림은 두 가지 참조입니다.");
}
{
  const d = clone();
  d.props[0].scale = "거대한";
  ok(!gate(d, 'prop-scale').ok, "알 수 없는 규모가 차단됨");
}
{
  const d = clone();
  d.props[0].image.prompt = d.props[0].image.prompt.replace('handheld scale', 'nice size');
  ok(!gate(d, 'prop-scale').ok, "프롬프트 단어에 축척 문구가 부족하여 차단되었습니다. AI가 휴대용 소품을 가구로 그립니다.");
  ok(gate(d, 'prop-scale').detail.includes('handheld scale'), "오류 보고서에 누락된 문구는 무엇입니까?");
}
{
  const d = clone();
  d.props[1].image.negativePrompt = 'people, plastic CG look, text';
  ok(!gate(d, 'prop-hands').ok, "손을 잡지 않았다는 이유로 네거티브 활동이 중단되었습니다. 소품을 들고 있는 손이 가장 흔한 오염입니다.");
}
{
  const d = clone();
  d.props[0].image.sheet = d.props[0].image.sheet.replace(/pure white background/gi, 'soft grey backdrop');
  ok(!gate(d, 'prop-white').ok, "배경이 흰색인 경우 설정 사진이 가려져서는 안 됩니다. 소품 사진은 잘라낼 수 있어야 합니다.");
}
// 공유 문도 소품을 덮습니다.
{
  const d = clone();
  d.props[0].anchors = d.props[0].anchors.slice(0, 1);
  ok(!gate(d, 'anchors').ok, "소품의 앵커 포인트가 부족하여 앵커 도어에 의해 막혔습니다.");
}
{
  const d = clone();
  d.props[0].states[0].prompt = "닫힌 여행 가방";
  ok(!gate(d, 'english').ok, "소품 상태 프롬프트 단어는 중국어로 작성되었지만 영어 문에 의해 차단되었습니다.");
}
{
  const d = clone();
  d.props[0].image.prompt += ' carried by 심지유';
  ok(!gate(d, 'no-names', NAMES).ok, "소품 프롬프트 단어에 캐릭터 이름이 나타나 차단됩니다.");
}
// 소품에는 조명 문에 대한 의무가 없습니다.
{
  const d = clone();
  ok(gate(d, 'lighting').ok, "소품은 조명을 확인하지 않습니다. 그것이 현장의 문입니다.");
}
// 구조검사
{
  const d = clone();
  d.props[0].id = 'X1';
  ok(validateArt(d).some((x) => x.includes('P01 형식')), "Prop ID 형식이 차단되었습니다.");
}
{
  const d = clone();
  d.props[1].id = 'P01';
  ok(validateArt(d).some((x) => x.includes('소품 id P01 중복')), "소품 ID가 반복적으로 차단되었습니다.");
}
{
  const d = clone();
  d.props[0].relatedScenes = ['S99'];
  ok(validateArt(d).some((x) => x.includes('S99가 존재하지 않습니다')), "소품 연관이 존재하지 않는 장면은 차단됩니다.");
}
{
  const d = clone();
  d.props[0].states[0] = { state: "닫기" };
  ok(validateArt(d).some((x) => x.includes("닫기")), "상태에는 프롬프트 단어가 부족하고 중지되었으며 이름으로 호출되었습니다.");
}
// 소품이 없는 문서: 소품 게이트 릴리스, 보고서가 소품 블록을 렌더링하지 않음
{
  const d = clone();
  delete d.props;
  eq(validateArt(d, NAMES).length, 0, "소품 블록이 없어도 가능 - 소품은 선택 레이어입니다.");
  ok(gateReport(d).filter((g) => g.id.startsWith('prop-')).every((g) => g.ok), "소품이 없을 때는 4개의 소품 게이트를 통해 통과할 수 있습니다.");
  ok(!renderHtml(d).includes('>소품 목록<'), "props가 없을 때 props 블록이 렌더링되지 않음을 보고합니다.");
}
// 렌더링
{
  ok(md.includes('## 소품 목록'), "MD에는 간략한 목록이 있습니다.");
  ok(md.includes('## P01 낡은 여행가방'), "MD 각 소품당 섹션 1개");
  ok(md.includes('상태 변형'), "MD가 변형된 상태");
  ok(html.includes('>P01<') || html.includes('P01'), "HTML 소품 카드에는 ID가 있습니다.");
  ok(html.includes('휴대급'), "HTML 소품 카세트 스케일 배지");
  ok(html.includes('관련 장면: <b>S01</b>'), "HTML 소품 카세트 관련 내용");
}

/* ---------------- 영어 인터페이스 렌더링 (--lang en)----------------*/

{
  const en = renderHtml(FIXTURE, 'en');
  ok(en.includes('lang="en"'), "영문 보고서 <html lang=\"ko\">");
  ok(en.includes('Export JSON'), "영어 보고서에는 JSON 내보내기가 있습니다.");
  ok(en.includes('>Scene list<'), "영어 보고서에는 장면 목록이 있습니다.");
  ok(en.includes('>Quality gates<'), "영어 보고서에는 품질 게이트 블록이 있습니다.");
  ok(en.includes('Consistency anchors'), "영어 보고서에는 일관성 앵커가 있습니다.");
  ok(!en.includes('JSON 내보내기'), "영어 보고서에는 \"JSON 포함\"이 포함되어 있지 않습니다.");
  ok(!en.includes('장면 목록'), "영문보고서에는 \"장면목록\"이 포함되어 있지 않습니다.");
  ok(!en.includes('품질 게이트'), "영어 보고서에는 \"품질 MP3\"가 포함되어 있지 않습니다. (문의 중국어 라벨은 품질 MP3 레이어에 속하며 인터페이스 테이블에 없습니다.)");
  ok(html.includes('lang="ko"'), "기본 보고서는 <html lang=\"ko\">입니다.");
  ok(renderMarkdown(FIXTURE, 'en').includes('## Scene list'), "MD 영어 인터페이스에는 장면 목록이 있습니다.");
}
{
  const d = clone();
  d.lang = 'en';
  ok(renderHtml(d).includes('lang="en"'), "art.json의 최상위 lang 필드가 적용됩니다.");
  ok(renderHtml(d, 'ko').includes('lang="ko"'), "--lang은 lang 필드보다 우선합니다.");
}
{
  // 규칙: 내장되지 않은 언어는 ko로 떨어진다(I18N[lang] ?? I18N.ko)
  let threw = false;
  let jp = '';
  try { jp = renderHtml(FIXTURE, 'jp'); } catch { threw = true; }
  ok(!threw && jp.includes('lang="ko"') && jp.includes('>장면 목록<'), "내장되지 않은 언어는 ko로 대체됩니다.");
  eq(LANGS.join(','), 'ko,en', '내장 언어 ko / zh / en');
}


{
  const gateEn = renderHtml(FIXTURE, 'en');
  ok(gateEn.includes('Consistency anchors, 3–5'), "EN에서 보고된 품질 모듈 태그가 변환되었으며 임계값은 변경되지 않았습니다. 유지");
  ok(!gateEn.includes("일관성 앵커 3–5"), "EN은 중국 문 라벨이 더 이상 나타나지 않는다고 보고했습니다.");
}



{
  const ko = renderHtml(FIXTURE, 'ko');
  eq(ko, html, '기본 렌더 = --lang ko');
  ok(ko.includes('<html lang="ko">'), 'ko 보고서 <html lang="ko">');
  ok(ko.includes('JSON 내보내기') && ko.includes('품질 게이트 10 / 10') && ko.includes('일관성 앵커'), 'ko 화면 라벨');
  ok(ko.includes('일관성 앵커 3–5개'), 'ko 게이트 라벨(임계값 그대로)');
  ok(ko.includes('"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"'), 'ko 본문 글꼴 스택에 한국어 글꼴');
  ok(ko.includes('"AppleMyungjo","Noto Serif KR"'), 'ko 명조 글꼴 스택');
}
{
  const en = renderHtml(FIXTURE, 'en');
  ok(en.includes('Quality gates') && !en.includes('품질 게이트'), '--lang en 화면에 한글 없음');
}
// 크기 한국어 별칭: 추가로 받아 줄 뿐 원래 값은 그대로
{
  eq(Object.keys(PROP_SCALES).join(','), '휴대급,탁상급,가구급', '한국어 크기 별칭');
  const d = clone();
  d.props[0].scale = '휴대급';
  ok(gate(d, 'prop-scale').ok, '휴대급 = 휴대급, handheld scale로 검사');
  d.props[0].image.prompt = d.props[0].image.prompt.replace('handheld scale', 'nice size');
  ok(!gate(d, 'prop-scale').ok, '별칭이어도 영어 구절 누락은 막힘');
}
// CLI 메시지 한국어
{
  const d = clone();
  d.scenes[0].anchors = [];
  ok(validateArt(d).some((x) => x.startsWith('품질 게이트 미통과: 일관성 앵커')), 'validate 게이트 메시지 한국어');
}
console.log(`✓ ${passed}개 자체 테스트 모두 통과`);
