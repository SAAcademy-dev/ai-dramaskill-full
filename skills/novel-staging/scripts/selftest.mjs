#!/usr/bin/env node
// 자체 테스트: Novel-staging.mjs의 모든 결정론적 논리를 다룹니다.
// 모델이 호출되지 않고 크레딧이 사용되지 않으며 실행 시간은 1초 미만입니다.
//   node scripts/selftest.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ITEM_RANGE,
  MIN_APART,
  blockingLines,
  defaultFacing,
  gateReport,
  moveTo,
  nearestPlace,
  parseEps,
  placePoint,
  placePoints,
  placeSentence,
  renderHtml,
  renderMarkdown,
  sceneLabel,
  sceneProblems,
  seedFromScript,
  slug,
  stagingBlocking,
  stagingCore,
  validateStaging,
} from './novel-staging.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const read = (...p) => JSON.parse(readFileSync(join(here, '..', ...p), 'utf8'));
const FIXTURE = read('examples', '나루터-staging.json');
const SCRIPT = read('references', 'test-fixtures', 'upstream', '나루터-script.json');
const ART = read('references', 'test-fixtures', 'upstream', '나루터-art.json');
const OUTLINE = read('references', 'test-fixtures', 'upstream', '나루터-outline.json');

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(actual, expected, msg) {
  assert.deepStrictEqual(actual, expected, `${msg} — 기대 ${JSON.stringify(expected)}, 실제 ${JSON.stringify(actual)}`);
  passed++;
}
const clone = () => JSON.parse(JSON.stringify(FIXTURE));
/** 최상위 lang이 없는 문서: 기본값(ko)이 적용된다. */
const noLangDoc = () => { const d = clone(); delete d.lang; return d; };
const gate = (d, id, opts = {}) => gateReport(d, opts).find((g) => g.id === id);
const near = (a, b) => Math.abs(a - b) < 1e-9;

/* ---------------- 평면 기하학 ----------------*/

const TABLE = { name: '긴 식탁', alt: 'long table', plan: [0.3, 0.3, 0.7, 0.6], on: false };
const CHAIR = { name: "추장의 의자", alt: 'armchair', plan: [0.45, 0.1, 0.55, 0.2], on: true };
const ROUND = { name: "마호가니 라운드 테이블", alt: 'round table', plan: [0.3, 0.3, 0.7, 0.7], on: false };
{
  const n = placePoint(TABLE, 'north', 0);
  ok(near(n.x, 0.3) && near(n.y, 0.26), "0을 따라 북쪽 테이블의 북서쪽 모퉁이에서 약간 바깥쪽");
  const e = placePoint(TABLE, 'east', 1);
  ok(near(e.x, 0.74) && near(e.y, 0.6), "1을 따라 동쪽 남동쪽 모퉁이에서 약간 바깥쪽(동쪽과 서쪽이 남북으로 늘어남)");
  const s = placePoint(TABLE, 'south', 0.5);
  ok(near(s.x, 0.5) && near(s.y, 0.64), "남쪽의 중간 부분은 남쪽의 중심에서 약간 벗어났습니다.");
  const on = placePoint(CHAIR, 'on', 0.3);
  ok(near(on.x, 0.5) && near(on.y, 0.15), "어떤 것: 중간에 놓으면 작동하지 않습니다.");
  const r = placePoint(ROUND, 'south', 0.5);
  ok(near(r.x, 0.5) && r.y > 0.7, "원의 동쪽과 서쪽: 남쪽의 중간 부분은 원주 바로 아래에 있고 바깥쪽에 있습니다.");
  const edge = placePoint({ name: "벽 캐비닛", plan: [0, 0, 0.1, 0.1], on: false }, 'west', 0.5);
  ok(edge.x === 0, "평면 외부의 점은 0-1로 후퇴됩니다.");
}
{
  const pts = placePoints([
    { id: 'A', present: true, item: "추장의 의자", side: 'on', along: 0.5 },
    { id: 'B', present: true, item: "추장의 의자", side: 'on', along: 0.5 },
    { id: 'C', present: false, item: null },
    { id: 'D', present: true, item: "존재하지 않는 것", side: 'north', along: 0.5 },
  ], [TABLE, CHAIR]);
  ok(pts.has('A') && pts.has('B') && !pts.has('C') && !pts.has('D'), "현장에 있고 사물을 인식하는 사람만 포함됩니다.");
  ok(pts.get('A').x !== pts.get('B').x, "서로의 위에 있지 않고 같은 것 위에 나란히 서있는 두 사람");
}
{
  eq(nearestPlace({ x: 0.5, y: 0.15 }, [TABLE, CHAIR]), { item: "추장의 의자", side: 'on', along: 0.5 }, "앉을 물건이 느슨하다: 그 위에 앉다");
  const t = nearestPlace({ x: 0.75, y: 0.36 }, [TABLE, CHAIR]);
  ok(t.item === '긴 식탁' && t.side === 'east' && near(t.along, 0.2), "테이블 동쪽 소나무 : 북쪽과 남쪽을 따라 측정한 동쪽");
  const inside = nearestPlace({ x: 0.5, y: 0.32 }, [TABLE]);
  ok(inside.item === '긴 식탁' && inside.side === 'north', "테이블 위에서 느슨하게: 가장 가까운 가장자리로 떨어뜨립니다.");
  const r = nearestPlace({ x: 0.5, y: 0.8 }, [ROUND]);
  ok(r.item === "마호가니 라운드 테이블" && r.side === 'south' && Math.abs(r.along - 0.5) < 0.01, "원탁 바로 아래: 남쪽 중앙 부분");
  eq(nearestPlace({ x: 0.5, y: 0.5 }, []), null, "아무것도 없으면 넘어질 곳도 없습니다.");
}
{
  eq(defaultFacing('east', TABLE), 'west', "서쪽을 향한 동쪽에");
  eq(defaultFacing('north', TABLE), 'south', "북쪽에서 남쪽을 향하고 있음");
  eq(defaultFacing('on', { plan: [0, 0.4, 0.1, 0.6] }), 'east', "서쪽 벽에 기대어 있는 것 위: 동쪽을 향함(방)");
  eq(defaultFacing('on', CHAIR), 'south', "중앙에 있는 것 위: 남쪽을 향함");
}
{
  const absent = { id: 'C01', name: "장샤오바이", present: false, item: null, side: null, along: null, posture: null, facing: null };
  const m = moveTo(absent, { item: '긴 식탁', side: 'east', along: 0.333 }, [TABLE]);
  ok(m.present && m.posture === 'stand' && m.facing === 'west' && m.along === 0.33, "팔레트에서 드래그하세요: 현재, 서 있음, 물체를 향함, 두 자리 숫자와 함께");
  const sat = moveTo(m, { item: "추장의 의자", side: 'on', along: 0.5 }, [TABLE, CHAIR]);
  ok(sat.posture === 'sit' && sat.along === 0.5, "앉을 수 있는 곳으로 드래그하세요. 앉으세요.");
  const turned = { ...m, facing: 'north' };
  eq(moveTo(turned, { item: '긴 식탁', side: 'east', along: 0.8 }, [TABLE]).facing, 'north', "같은 쪽으로 이동: 방향은 동일하게 유지됩니다.");
  eq(moveTo(turned, { item: '긴 식탁', side: 'west', along: 0.8 }, [TABLE]).facing, 'east', "변경된 면: 정면을 향하도록 돌림");
}

/* ---------------- 움직이는 문장 ----------------*/

{
  const p = { id: 'C04', name: '호 영감', present: true, item: '셋째 줄 좌석', side: 'on', along: 0.5, posture: 'sit', facing: 'north' };
  eq(placeSentence(p, 'ko'), '호 영감, 셋째 줄 좌석 위에 앉아 북쪽을 향해 있다', "뭔가에 대한 표현");
  eq(placeSentence(p, 'en', undefined, 'third bench row'), '호 영감 sits on the third bench row, facing north', "다른 언어로 이름을 나타내는 영어 표현");
  eq(placeSentence({ ...p, present: false }, 'ko'), null, "참석하지 않은 사람에 대한 문장은 없습니다.");
  const a = { id: 'A', name: '김용', present: true, item: '긴 식탁', side: 'east', along: 0.1, posture: 'sit', facing: 'west' };
  const b = { id: 'B', name: '이연', present: true, item: '긴 식탁', side: 'east', along: 0.2, posture: 'sit', facing: 'west' };
  const s = stagingBlocking({ places: [a, b], extras: 0, extrasWhere: null }, 'ko');
  ok(s.includes('김용') && s.includes('이연') && s.includes('김용의 남쪽'), '두 사람이 같은 쪽에 있을 때 상대 위치를 말한다');
  ok(s.endsWith('나머지 자리는 비어 있고 다른 사람은 없다.'), "엑스트라 없음: 다른 사람이 없음을 분명히 하세요.");
  ok(stagingBlocking({ places: [a], extras: 3, extrasWhere: '긴 식탁 서쪽 남단' }, 'ko').includes('보조 출연자 3명이 긴 식탁 서쪽 남단에 있고, 배경으로만 보인다'), "추가 항목이 있습니다. 몇 개이며 어디에 있나요?");
  eq(stagingBlocking({ places: [{ ...a, present: false, item: null }], extras: 0 }, 'ko'), null, "오프닝에는 아무도 참석하지 않았습니다. 감동적인 문장도 없었습니다.");
}
{
  const lines = blockingLines(FIXTURE, 'en');
  ok(lines[0].blocking.includes('earth bank at the shore'), "영어 위치 문장은 그림 인식 시 alt로 표기됩니다.");
  eq(lines.length, FIXTURE.scenes.length, "모든 장면에 한 문장씩");
}

/* ---------------- seed ---------------- */

{
  const d = seedFromScript(SCRIPT, { art: ART, outline: OUTLINE });
  eq(d.locations.map((l) => l.sceneId), ['S02', 'S01', 'S03'], "위치는 처음 나온 순서대로");
  eq(d.locations[0].name, '나루터 잔교', "art.json 위치에 이름을 지정하세요.");
  eq(d.scenes.length, 9, "9개의 게임");
  eq(d.scenes[1].cast.map((c) => c.name), ['심지유', '육행원', '주 노인', '호 영감'], "outlook.json 문자에 이름을 지정하세요.");
  ok(d.scenes.every((s) => s.places.length === s.cast.length && s.places.every((p) => p.present === null)), "등장하는 각 캐릭터마다 하나씩, 존재 여부를 결정하는 것은 모델에 맡깁니다.");
  eq(d.scenes[0].lighting, '짙은 안개가 낀 새벽', "스크립트의 조명 기간을 이동하세요.");
  eq(seedFromScript(SCRIPT).scenes[0].cast[0].name, 'C01', "outlook.json이 제공되지 않습니다. 먼저 숫자를 사용하세요.");
  eq(seedFromScript(SCRIPT, { eps: parseEps('5-6') }).scenes.map((s) => s.ep), [5, 5, 6, 6], "--eps 이 에피소드만 가져가세요");
  eq([...parseEps('1,3-4')], [1, 3, 4], "세트번호 작성방법 : 콤마, 하이픈");
  const fresh = seedFromScript(SCRIPT, { art: ART, outline: OUTLINE });
  ok(!gate(fresh, 'items-read').ok && !gate(fresh, 'present-set').ok && !gate(fresh, 'extras').ok, "해골 자체는 문을 통과할 수 없습니다. 사진의 식별, 존재 여부, 추가 항목이 아직 결정되지 않았습니다.");
}

/* ---------------- 품질 게이트 ---------------- */

{
  const opts = { script: SCRIPT, art: ART };
  const gates = gateReport(FIXTURE, opts);
  eq(gates.length, 8, "여덟 개의 문");
  ok(gates.every((g) => g.ok), "모든 자체 포함 샘플이 통과되었습니다(샘플 스크립트 및 아트에 대해).");
  eq(validateStaging(FIXTURE, opts), [], "샘플에 위반 사항이 없습니다");
  ok(gate(FIXTURE, 'cast-complete').detail.includes('script.json 없음'), "대본이 주어지지 않았습니다. 대본을 확인하지 않았다는 점을 분명히 밝혔습니다.");
}
{
  const d = clone();
  d.locations[0].items = [];
  ok(!gate(d, 'items-read').ok, "사진을 인식하지 못했습니다. 항목을 읽었지만");
  const d2 = clone();
  d2.locations[2].items = d2.locations[2].items.slice(0, ITEM_RANGE[0] - 1);
  ok(!gate(d2, 'items-read').ok, `미만 ${ITEM_RANGE[0]} 파일: items-read 그러나`);
  const d3 = clone();
  d3.locations[0].readFrom = null;
  ok(!gate(d3, 'items-read').ok, "readFrom을 쓰지 않았습니다: 사진을 인식하지 못했습니다.");
}
{
  const d = clone();
  d.locations[0].items[1].name = d.locations[0].items[0].name;
  ok(!gate(d, 'item-shape').ok, "중복된 이름: item-shape 그러나");
  const d2 = clone();
  d2.locations[0].items[0].plan = [0.5, 0.2, 0.4, 0.3];
  ok(!gate(d2, 'item-shape').ok, "계획 오른쪽이 왼쪽보다 작습니다. 그러나 항목 모양");
  const d3 = clone();
  d3.locations[0].readFrom = 'picture';
  ok(!gate(d3, 'item-shape').ok, "그림으로 설명하지만 상자 없음: item-shape But");
  d3.locations[0].items.forEach((i) => { i.box = [0.1, 0.1, 0.2, 0.2]; });
  ok(gate(d3, 'item-shape').ok, "상자를 채우고 통과하면 됩니다.");
  const d4 = clone();
  d4.locations[0].items[0].on = 'yes';
  ok(!gate(d4, 'item-shape').ok, "on은 불리언이 아닙니다: item-shape");
}
{
  const d = clone();
  d.scenes[0].sceneId = 'S09';
  ok(!gate(d, 'location-ref').ok, "이 장면의 위치에 대한 이미지 인식 결과가 없습니다: location-ref 그러나");
  const art = JSON.parse(JSON.stringify(ART));
  art.scenes = art.scenes.filter((s) => s.id !== 'S03');
  ok(!gate(FIXTURE, 'location-ref', { art }).ok, "위치가 art.json에 없습니다. 그러나 location-ref");
}
{
  const d = clone();
  d.scenes[1].places.pop();
  ok(!gate(d, 'cast-complete').ok, "한 명 적음: 캐스팅 완료되었지만");
  const d2 = clone();
  d2.scenes[1].places.push({ ...d2.scenes[1].places[0], id: 'C09', name: "지나가는 사람들" });
  ok(!gate(d2, 'cast-complete').ok, "또 하나의 이 입자의 특징이 아닌 사람: 캐스팅이 완료되었지만");
  const d3 = clone();
  d3.scenes[1].places.push({ ...d3.scenes[1].places[1] });
  ok(!gate(d3, 'cast-complete').ok, "동일인에 대해 2개: 캐스팅 완료되었지만");
  const script = JSON.parse(JSON.stringify(SCRIPT));
  script.episodes[0].scenes[0].characters.push('C02');
  ok(!gate(FIXTURE, 'cast-complete', { script }).ok, "문자가 스크립트와 일치하지 않습니다. 캐스트가 완료되었지만");
}
{
  const d = clone();
  d.scenes[2].places[0].present = null;
  ok(!gate(d, 'present-set').ok, "존재 여부 미정: 현재-설정 그러나");
  const d2 = clone();
  d2.scenes[2].places = d2.scenes[2].places.map((p) => ({ ...p, present: false, item: null, side: null, along: null }));
  ok(!gate(d2, 'present-set').ok, "하지만: 현재로 설정되어 있지 않습니다.");
}
{
  const breakIt = (change) => {
    const d = clone();
    Object.assign(d.scenes[2].places[0], change);
    return gate(d, 'place-valid').ok;
  };
  ok(!breakIt({ item: "스크린" }), "인식된 사진에 없는 물체 옆에 서 있는 경우: 장소 유효하지만");
  ok(!breakIt({ side: 'up' }), "측면이 잘못 작성되었습니다: place-valid 그러나");
  ok(!breakIt({ item: '서쪽 격벽', side: 'on' }), "앉거나 설 수 없는 물건에 쓴 것 : 장소에 유효하지만");
  ok(!breakIt({ item: '서쪽 격벽', side: 'east', along: 1.5 }), "0-1 너머: 그러나 장소는 유효함");
  ok(breakIt({ item: '서쪽 격벽', side: 'east', along: 0.4, posture: 'stand', facing: 'east' }), "격벽 동쪽에 서 있음: 법적");
  ok(!breakIt({ posture: 'lie' }), "자세가 잘못 작성되었습니다: place-valid 그러나");
  ok(!breakIt({ facing: 'up' }), "오타에 직면함: place-valid 그러나");
  const d = clone();
  d.scenes[1].places[0].item = "첫 번째 줄 좌석";
  ok(!gate(d, 'place-valid').ok, "참석하지 않은 사람이 항목을 작성했습니다: 장소는 유효하지만");
}
{
  const d = clone();
  const [a, b] = d.scenes[2].places;
  Object.assign(a, { item: '서쪽 격벽', side: 'east', along: 0.5, posture: 'stand', facing: 'east' });
  Object.assign(b, { item: '서쪽 격벽', side: 'east', along: 0.5 + MIN_APART / 2, posture: 'stand', facing: 'east' });
  ok(!gate(d, 'no-overlap').ok, "같은 면에서 서로 너무 가까움: 겹치지 않음 그러나");
  b.along = 0.5 + MIN_APART * 1.5;
  ok(gate(d, 'no-overlap').ok, "그냥 당겨서 지나가세요");
  Object.assign(b, { item: "첫 번째 줄 좌석", side: 'on', along: 0.5 });
  Object.assign(a, { item: "첫 번째 줄 좌석", side: 'on', along: 0.5, posture: 'sit' });
  ok(gate(d, 'no-overlap').ok, "같은 벤치에 여러 사람이 앉아 있는 것은 쌓은 것으로 간주되지 않습니다. 나란히 그립니다.");
}
{
  const d = clone();
  d.scenes[0].extras = null;
  ok(!gate(d, 'extras').ok, "추가 항목의 수는 언급되지 않았습니다. 추가 항목은 있지만");
  const d2 = clone();
  d2.scenes[0].extras = 2;
  ok(!gate(d2, 'extras').ok, "추가 사항이 있지만 기록되지 않았습니다. 추가 사항");
  d2.scenes[0].extrasWhere = '강가 비탈 서쪽 끝';
  ok(gate(d2, 'extras').ok, "그냥 글 쓰는 곳으로 가세요");
  const d3 = clone();
  d3.scenes[0].extrasWhere = '강가 비탈';
  ok(!gate(d3, 'extras').ok, "추가 항목은 없지만 어디에 기록되어 있습니까? 추가 항목 그러나");
}
{
  const d = clone();
  d.scenes[0].places[0].item = "스크린";
  const problems = validateStaging(d);
  ok(problems.length === 1 && problems[0].startsWith('1화 1씬: 심지유'), "각 스트립의 번호와 사람을 확인하세요");
  const live = sceneProblems(d.scenes[0], d.locations[0], 'en');
  ok(live[0].text.includes('is not one of the things'), "보고서 페이지의 검사에는 영어 설명이 있습니다.");
}

/* ----------------신고----------------*/

{
  const md = renderMarkdown(FIXTURE);
  ok(md.startsWith('# 나루터 · 오프닝 배치'), "마크다운 제목");
  ok(md.includes('심지유, 강가 비탈 위에 서서 북쪽을 향해 있다. 주 노인, 정박된 페리 위에 앉아 남쪽을 향해 있다'), "장면마다 움직이는 문장이 포함된 마크다운");
  ok(md.includes('오프닝에 없음: 호 영감'), "Markdown은 누가 부활에 없는지 나타냅니다.");
  ok(renderMarkdown(FIXTURE, 'en').includes('Opening staging'), "마크다운 영어 인터페이스");
}
{
  const html = renderHtml(FIXTURE);
  ok(html.includes('id="staging-data"') && html.includes('function stagingCore()'), "보고서에는 데이터와 동일한 알고리즘이 함께 제공됩니다.");
  ok(html.includes('class="card scene"') && html.includes('class="room"'), "필드당 드래그할 수 있는 평면 1개");
  ok(html.includes('JSON 내보내기') && html.includes('파일 버전으로 되돌리기'), "내보내기 및 복원 버튼");
  ok(html.includes('✓ 품질 게이트 8/8'), "헤더 품질 모듈 배지");
  const d = clone();
  d.scenes[0].places[0].name = '</script><b>x';
  const bad = renderHtml(d);
  ok(!bad.includes('</script><b>x'), "데이터의 </script가 이스케이프되고 스크립트가 잘립니다.");
  ok(renderHtml(FIXTURE, 'en').includes('lang="en"') && renderHtml(FIXTURE, 'en').includes('Opening blocking'), "--lang en 영어 인터페이스를 표시합니다.");
  let threw = false;
  try { renderHtml(FIXTURE, 'jp'); } catch { threw = true; }
  ok(threw, "내장되지 않은 언어(현재 내장된 ko/zh/en)에 대해 직접 오류를 발생시킵니다.");
  const withPic = clone();
  withPic.locations[1].readFrom = 'picture';
  withPic.locations[1].items.forEach((i) => { i.box = [0.1, 0.2, 0.3, 0.4]; });
  const pic = renderHtml(withPic, 'ko', { S01: "images/페리-선실-sheet.png" });
  ok(pic.includes("src=\"images/페리-선실-sheet.png\"") && pic.includes('class="pbox"'), "그림이 있으면 삽입하고, 알아낸 것이 있으면 그림 위에 액자를 그려주세요.");
  ok(!renderHtml(FIXTURE).includes('class="pbox"'), "그림 없음, 프레임 없음, 표시 자리 표시자");
}
{
  // 페이지의 알고리즘은 그대로 stageCore의 소스 코드에 포함되어 있습니다. 소스 코드를 가져와 별도로 다시 빌드하면 결과가 동일해야 합니다.
  const rebuilt = new Function(`${stagingCore.toString()}\nreturn stagingCore();`)();
  eq(rebuilt.nearestPlace({ x: 0.75, y: 0.36 }, [TABLE, CHAIR]), nearestPlace({ x: 0.75, y: 0.36 }, [TABLE, CHAIR]), "페이지에 내장된 알고리즘은 외부 사물에 의존하지 않습니다.");
  eq(rebuilt.stagingBlocking(FIXTURE.scenes[3], 'ko'), stagingBlocking(FIXTURE.scenes[3], 'ko'), "페이지에서 계산된 위치 지정 문장은 명령줄의 문장과 동일합니다.");
}
{
  eq(slug("나루터 잔교/동쪽"), "나루터-잔교-동쪽", "슬러그는 공백과 슬래시를 제거합니다.");
  eq(slug('  '), 'scene', "빈 이름에는 단서가 있습니다");
}

/* ---------------- 한국어(기본 언어) ---------------- */
{
  // 한국어 블로킹 문장: 지문 투 「이름, 어디에 앉아 …쪽을 향해 있다」
  const p = { id: 'C04', name: '호 영감', present: true, item: '셋째 줄 좌판', side: 'on', along: 0.5, posture: 'sit', facing: 'north' };
  eq(placeSentence(p, 'ko'), '호 영감, 셋째 줄 좌판 위에 앉아 북쪽을 향해 있다', '한국어: 물건 위에 앉음');
  eq(placeSentence({ ...p, side: 'south', along: 0.5, posture: 'stand', facing: 'northeast' }, 'ko'), '호 영감, 셋째 줄 좌판 남쪽에 서서 북동쪽을 향해 있다', '한국어: 남북 변 가운데는 방향 말만');
  const a = { id: 'A', name: '민수', present: true, item: '긴 식탁', side: 'east', along: 0.1, posture: 'sit', facing: 'west' };
  const b = { ...a, id: 'B', name: '지아', along: 0.2 };
  const c = { ...a, id: 'C', name: '서윤', along: 0.5 };
  const s = stagingBlocking({ places: [a, b, c], extras: 0, extrasWhere: null }, 'ko');
  eq(s, '민수, 긴 식탁 동쪽의 북쪽 끝 쪽에 앉아 서쪽을 향해 있다. 지아, 긴 식탁 동쪽의 북쪽 끝 쪽, 민수의 남쪽 옆에 앉아 서쪽을 향해 있다. 서윤, 긴 식탁 동쪽 가운데, 지아의 남쪽 옆에 앉아 서쪽을 향해 있다. 나머지 자리는 비어 있고 다른 사람은 없다.', '한국어: 같은 쪽 순서와 「북쪽 끝 쪽」「가운데」, 다른 사람 없음');
  eq(stagingBlocking({ places: [a], extras: 3, extrasWhere: '긴 식탁 서쪽 남쪽 끝' }, 'ko'), '민수, 긴 식탁 동쪽의 북쪽 끝 쪽에 앉아 서쪽을 향해 있다. 그 밖에 보조 출연자 3명이 긴 식탁 서쪽 남쪽 끝에 있고, 배경으로만 보인다.', '한국어: 보조 출연자 몇 명, 어디');
  eq(stagingBlocking({ places: [a], extras: 0 }, 'xx'), stagingBlocking({ places: [a], extras: 0 }, 'ko'), '모르는 언어는 한국어로');
  eq(sceneLabel({ ep: 1, scene: 2 }), '1화 2씬', '씬 표기 기본값: 1화 2씬');
  eq(sceneLabel({ ep: 1, scene: 2 }, 'ko'), '1화 2씬', 'zh 씬 표기는 그대로');
  eq(sceneLabel({ ep: 1, scene: 2 }, 'en'), 'E1 scene 2', 'en 씬 표기는 그대로');
}
{

  eq(blockingLines(FIXTURE, 'en')[0].blocking, '심지유 stands on the earth bank at the shore, facing north; 주 노인 sits on the moored ferry, facing south; every other seat is empty and nobody else is there.', 'en 블로킹 문장 그대로');
  const ko = blockingLines(FIXTURE, 'ko');
  eq(ko[0].label, '1화 1씬', 'ko 씬 표기');
  eq(ko[0].blocking, '심지유, 강가 비탈 위에 서서 북쪽을 향해 있다. 주 노인, 정박된 페리 위에 앉아 남쪽을 향해 있다. 나머지 자리는 비어 있고 다른 사람은 없다.', 'zh 문서를 ko로: 물건 이름은 원래 이름(alt 영어로 바꾸지 않음)');
  const noLang = clone();
  delete noLang.lang;
  eq(blockingLines(noLang)[0].label, '1화 1씬', 'lang이 없으면 기본 한국어');
  eq(seedFromScript(SCRIPT).lang, 'ko', 'seed: 대본에 lang이 없으면 ko');
}
{
  // 검증 메시지와 품질 게이트 라벨
  const d = clone();
  delete d.lang;
  d.scenes[0].places[0].item = '병풍';
  const problems = validateStaging(d);
  ok(problems.length === 1 && problems[0].startsWith('1화 1씬: 심지유: ') && problems[0].includes('「병풍」'), 'ko 검증: 씬·인물이 앞에 붙음');
  ok(validateStaging(d, { lang: 'ko' })[0].startsWith('1화 1씬: 심지유'), '--lang zh 검증 메시지는 중국어 그대로');
  const live = sceneProblems(d.scenes[0], d.locations[0]);
  ok(live[0].text.includes('판독한 물건 목록에 없는'), '페이지 실시간 검사의 기본값은 한국어');
  const gates = gateReport(noLangDoc());
  ok(gates.length === 8 && gates[3].label === '모든 씬의 출연 인물이 정확히 한 줄씩' && gates[3].detail.startsWith('script.json 없음'), 'ko 게이트 라벨 8개, script.json 없음을 밝힘');
  ok(gateReport(FIXTURE, { lang: 'en' })[3].detail.startsWith('No script.json'), 'en 게이트 설명');
}
{
  // 한국어 보고서
  const html = renderHtml(noLangDoc());
  ok(/<html lang="ko">/.test(html), 'ko 보고서: <html lang="ko">');
  ok(html.includes('"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"') && html.includes('"AppleMyungjo","Noto Serif KR"'), 'ko 보고서: 한국어 글꼴');
  ok(['오프닝 배치', 'JSON 내보내기', '파일 버전으로 되돌리기', '✓ 품질 게이트 8/8', '씬별 오프닝 배치', '장소와 판독한 물건', '1화 1씬'].every((x) => html.includes(x)), 'ko 보고서: 화면 라벨');
  ok(html.includes('"pickHint":"평면 위의 인물을') && html.includes('"facingNames":{"north":"북쪽"'), 'ko 보고서: 페이지 스크립트(끌기 UI) 문구도 한국어');
  ok(html.includes('const WORK = "ko"'), 'lang 없는 문서의 작업 언어는 ko');
  ok(renderHtml(noLangDoc(), 'en').includes('Export JSON'), 'ko 문서도 --lang en이면 영어 화면');
  ok(renderMarkdown(noLangDoc()).startsWith('# 나루터 · 오프닝 배치'), 'ko markdown 제목');
  // 페이지에 넣은 알고리즘 사본도 한국어 문장을 같게 만든다
  const rebuilt = new Function(`${stagingCore.toString()}\nreturn stagingCore();`)();
  eq(rebuilt.stagingBlocking(FIXTURE.scenes[3], 'ko'), stagingBlocking(FIXTURE.scenes[3], 'ko'), '페이지의 한국어 블로킹 문장 = 명령줄');
  eq(rebuilt.sceneProblems(FIXTURE.scenes[0], undefined, 'ko'), sceneProblems(FIXTURE.scenes[0], undefined, 'ko'), '페이지의 한국어 실시간 검사 = 명령줄');
}

/* ---------------- CLI 기본 전달 형식 ----------------*/
{
  const cli = join(here, 'novel-staging.mjs');
  const fixture = join(here, '..', 'examples', '나루터-staging.json');
  const render = (...args) => spawnSync(process.execPath, [cli, 'render', fixture, ...args], { encoding: 'utf8' });
  const primary = render();
  ok(primary.status === 0 && /^<!doctype html>/i.test(primary.stdout), "지정된 형식 없음: 기본 출력 HTML 도구 보고서");
  const legacy = render('--html');
  ok(legacy.status === 0 && /^<!doctype html>/i.test(legacy.stdout), "명시적 --html 계속해서 HTML 출력");
  const text = render('--md');
  ok(text.status === 0 && text.stdout.startsWith('# 나루터 · 오프닝 배치'), "Markdown을 출력하려면 명시적 --md가 필요합니다.");
  const english = render('--lang', 'en');
  ok(english.status === 0 && /<html lang="en">/.test(english.stdout), "기본 HTML은 영어 인터페이스를 지원합니다.");
  const conflict = render('--html', '--md');
  ok(conflict.status !== 0 && conflict.stdout === '', "형식 충돌 시 혼합된 제품을 출력하지 않음");
  ok(primary.stdout.includes('<html lang="ko">'), 'lang 없이 render: staging.json의 lang(zh)을 따름');
  const korean = render('--lang', 'ko');
  ok(korean.status === 0 && /<html lang="ko">/.test(korean.stdout) && korean.stdout.includes('JSON 내보내기'), '--lang ko HTML 보고서');
  const blocking = (...args) => spawnSync(process.execPath, [cli, 'blocking', fixture, ...args], { encoding: 'utf8' });
  const kb = blocking('--lang', 'ko');
  ok(kb.status === 0 && kb.stdout.startsWith('1화 1씬\t심지유, 강가 비탈 위에 서서 북쪽을 향해 있다.'), 'CLI blocking --lang ko');
}

console.log(`✓ 자체 테스트 ${passed}개 모두 통과`);
