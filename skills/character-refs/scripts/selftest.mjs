#!/usr/bin/env node
// 자체 테스트: 결정적 로직 전체를 다룬다. 실제 모델을 부르지 않고 한도도 쓰지 않는다.
// 자체 테스트: 모든 결정론적 논리를 다룹니다. 실제 모델이 호출되지 않으며 크레딧이 사용되지 않습니다.
// Qwen과 GPT Image는 로컬 가짜 서버를 사용하여 요청 형태를 확인하고 전체 프로세스는 사용자 지정 명령 템플릿을 사용하여 흰색 배경을 만듭니다.
//   node scripts/selftest.mjs

import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chunks, crc32, decode, flattenAlpha, pngInfo, readText, solidPng, withText } from './png.mjs';
import { deflateSync } from 'node:zlib';
import {
  ANCHOR, DEFAULT_LOOK, allViews, anchorUsable, assetFromIntake, buildPrompt, confirmTable, current, defaultSkin, gates,
  intakeProblems, nounOf, resolveLayers, pronouns, recordVersion, resolveRefs, staleReasons, viewsOfTier,
} from './core.mjs';
import {
  QWEN_SIZES, codexStdin, configMissing, fillTemplate, loadConfig, maskConfig, modelKind, openaiGenerate, openaiRequest,
  parseEnv, quoteShellArg, qwenEndpoint, qwenGenerate, qwenWorkflow,
} from './models.mjs';
import { renderHtml, safeName } from './character-refs.mjs';
import { BUILTIN, UI, fmt, uiFor, uiMissing, uiTemplate } from './i18n.mjs';
import { LOOKS, findLook, lookName, lookProblems, lookSnapshot } from './looks.mjs';
import { lookHash } from './core.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const CLI = join(here, 'character-refs.mjs');
const INTAKE = JSON.parse(readFileSync(join(here, '..', 'examples', '아린-intake.json'), 'utf8'));
const clone = (x) => structuredClone(x);
const REAL = lookSnapshot(findLook('realistic'));
const A0 = () => assetFromIntake(INTAKE, REAL);
let passed = 0;
const ok = (c, label) => { assert.ok(c, label); passed++; };
const eq = (a, b, label) => { assert.equal(a, b, `${label} — 기대 ${b}, 실제 ${a}`); passed++; };
const TMP = mkdtempSync(join(tmpdir(), 'character-refs-selftest-'));

/* ---------------- PNG ---------------- */
{
  const png = solidPng(40, 60, [255, 255, 255]);
  const info = pngInfo(png);
  ok(info.width === 40 && info.height === 60 && info.depth === 8, "읽기 크기 및 비트 심도");
  const tagged = withText(png, { 'shuohao:id': '아린/default/front-full/v1', 'shuohao:model': 'qwen' });
  eq(readText(tagged)['shuohao:id'], '아린/default/front-full/v1', "iTXt 로고(중국어 포함)를 작성한 후 다시 읽어보세요.");
  eq(readText(tagged)['shuohao:model'], 'qwen', "여러 로고가 존재함");
  const again = withText(tagged, { 'shuohao:id': '아린/default/front-full/v2' });
  eq(readText(again)['shuohao:id'], '아린/default/front-full/v2', "동일한 이름의 ID는 반복되지 않고 대체됩니다.");
  eq(chunks(again).filter((c) => c.type === 'iTXt').length, 2, "식별 블록 수는 교체 후에도 변경되지 않습니다.");
  ok(chunks(again).every((c) => c.type === 'IEND' || again.readUInt32BE(c.end - 4) === crc32(again.subarray(c.start + 4, c.end - 4))), "각 블록의 CRC가 정확합니다.");
  eq(chunks(again).at(-1).type, 'IEND', "IEND는 아직 막바지");
  const px = decode(tagged);
  ok(px && px.px[0] === 255 && px.px.length === 40 * 60 * 3, "마킹 후 픽셀은 변경되지 않고 그대로 유지되며 해결 가능");
}

/* ---------------- 배경 투명 ----------------*/
// RGBA 조각을 손으로 문지릅니다. 주변이 투명하고(픽셀은 코덱스의 픽셀과 마찬가지로 투명한 검정색임) 가운데에는 불투명한 파란색이 있습니다.
function rgbaPng(w, h) {
  const raw = Buffer.alloc(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * (w * 4 + 1) + 1 + x * 4;
    const inside = x > w / 4 && x < (w * 3) / 4 && y > h / 4 && y < (h * 3) / 4;
    raw.set(inside ? [30, 60, 160, 255] : [0, 0, 0, 0], o);
  }
  const ck = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ck('IHDR', ihdr), ck('IDAT', deflateSync(raw)), ck('IEND', Buffer.alloc(0))]);
}
{
  const t = rgbaPng(400, 600);
  ok(Object.fromEntries(gates(t, '2:3', 'full').map((x) => [x.id, x])).white.ok, "배경이 투명한 가장자리는 흰색으로 간주되어 0%로 오인되지 않습니다.");
  const f = flattenAlpha(t);
  ok(f.changed && pngInfo(f.buf).colorType === 2, "투명 PNG는 흰색화되어 불투명 RGB로 저장됩니다.");
  const d = decode(f.buf);
  ok(d.px[0] === 255 && d.px[1] === 255 && d.px[2] === 255, "투명한 검정색이 순백색이 된다");
  const mid = (300 * 400 + 200) * 3;
  ok(d.px[mid] === 30 && d.px[mid + 2] === 160, "불투명한 부분의 색상은 변경되지 않습니다.");
  eq(flattenAlpha(solidPng(10, 10)).changed, false, "원본 불투명 이미지는 그대로 반환됩니다.");
  {
    const opaque = decode(rgbaPng(40, 60));
    for (let i = 3; i < opaque.px.length; i += 4) opaque.px[i] = 255;
    const raw = Buffer.alloc(60 * (40 * 4 + 1));
    for (let y = 0; y < 60; y++) opaque.px.copy(raw, y * 161 + 1, y * 160, (y + 1) * 160);
    const t = rgbaPng(40, 60);
    const idat = chunks(t).find((c) => c.type === 'IDAT');
    const ck = (d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from('IDAT'), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([l, td, c]); };
    const opq = Buffer.concat([t.subarray(0, idat.start), ck(deflateSync(raw)), t.subarray(idat.end)]);
    eq(flattenAlpha(opq).changed, false, "투명도 채널이 있지만 모두 불투명함(Qwen의 버전): 원본 유지, 주석 없음");
  }
}

/* ---------------- 문을 확인해 보세요 ----------------*/
const g = (buf, ratio, kind) => Object.fromEntries(gates(buf, ratio, kind).map((x) => [x.id, x]));
{
  const white = solidPng(400, 600);
  ok(Object.values(g(white, '2:3', 'full')).every((x) => x.ok), "흰색 배경 2:3 전신사진");
  const framed = solidPng(400, 600, null, (x, y) => (x < 20 ? [40, 40, 40] : [255, 255, 255]));
  ok(!g(framed, '2:3', 'full').white.ok, "왼쪽 어두운 선 : 전신사진 네 면이 충분히 하얗지 않아 멈춰있습니다.");
  const bust = solidPng(400, 500, null, (x, y) => (y > 300 ? [20, 20, 60] : [255, 255, 255]));
  ok(g(bust, '4:5', 'face').white.ok, "헤드샷에서는 몸이 아래로 밀려있습니다. 양쪽 윗부분과 윗부분만 확인하시고, 실수로 막지 마세요.");
  ok(!g(bust, '4:5', 'full').white.ok, "전신 사진 확인 시 동일한 사진은 정지됩니다. 얼굴 사진은 별도로 작성해야 합니다.");
  const det = g(solidPng(400, 400, [20, 20, 60]), '1:1', 'detail').white;
  ok(det.ok && det.detail.includes('건너뜀'), "디테일한 사진은 배경을 확인하지 않아 명확하게 생략되었습니다.");
  ok(!g(solidPng(400, 400), '2:3', 'full')['ratio-target'].ok, "비율이 안맞아서 멈췄어요");
  ok(!g(solidPng(200, 300), '2:3', 'full').size.ok, "한쪽이 300 미만이면 정지됩니다.");
  ok(!g(solidPng(100, 400), '2:3', 'full')['ratio-range'].ok, "가로세로 비율이 0.4~2.5를 초과하여 차단되었습니다.");
  ok(!g(Buffer.from('not a png'), '2:3', 'full').format.ok, "PNG가 아닙니다. 확인이 불가능하다고 하네요.");
}

/* ---------------- 일회성 입력 ----------------*/
eq(intakeProblems(INTAKE).length, 0, "샘플 입력 제로 질문");
const bad = (mut, word, label) => {
  const x = clone(INTAKE);
  mut(x);
  ok(intakeProblems(x).some((p) => p.includes(word)), label);
};
bad((x) => delete x.face, 'face', "질문이 중지되었습니다.");
bad((x) => { x.hair.en = "굵은 땋은 머리"; }, 'CJK', "중국어와 영어가 섞인 필드가 차단되었습니다.");
bad((x) => { x.face.en += ', anime style'; }, '화풍 단어', "캐릭터 설명에 스타일 작성이 차단되었습니다. 스타일 레이어에서 스타일이 통일되어 있습니다.");
bad((x) => { x.face.en += ' like 아린'; }, '캐릭터 이름', "캐릭터 이름이 영어로 나와 차단되었습니다");
bad((x) => { x.identity.source = 'default'; }, '기본값을 쓸 수 없', "기본값을 사용하여 ID가 차단됩니다. 밀어낼 수 없으면 문의하세요.");
bad((x) => { x.identity.age = "열여섯"; }, 'age', "나이가 정수가 아닌 경우 차단됨");
bad((x) => { x.identity.gender = 'girl'; }, 'gender', "성별은 여성/남성만 받습니다");
bad((x) => { x.outfit.details.push({ ...x.outfit.details[0] }); }, '중복', "동일한 세부 슬롯을 두 번 쓰는 것이 차단되었습니다.");
bad((x) => { x.outfit.details.push({ slot: 'custom', id: 'pen', part: 'body', en: 'a close-up of the fountain pen', text: "펜" }); }, '구도 단어', "사용자 정의 세부 사항이 작성되었으며 클로즈업이 차단되었습니다. 프레임이 스크립트에 의해 추가되었습니다.");
bad((x) => { x.outfit.details.push({ slot: 'custom', id: 'pen', part: 'chest', en: 'the fountain pen', text: "펜" }); }, 'part', "부품이 목록에 없고 차단되었습니다.");
bad((x) => { x.outfit.details.push({ slot: 'custom', id: 'glasses', part: 'face', en: 'his round glasses', text: "안경" }); }, '정면 얼굴 클로즈업', "얼굴의 세세한 부분은 가려졌고, 얼굴 사진은 또렷하게 보일 수 있다고 명시됐다.");
bad((x) => { x.outfit.details.push({ slot: 'custom', id: 'hair', part: 'hair', en: 'a hairpin', text: "머리핀" }); }, '같은 이름', "기본 슬롯과 이름이 같은 맞춤 ID는 차단됩니다.");
bad((x) => { for (let i = 0; i < 5; i++) x.outfit.details.push({ slot: 'custom', id: `c${i}`, part: 'body', en: 'a patch', text: "패치" }); }, '최대', "8개 이상의 세부정보가 차단되었습니다.");
bad((x) => { x.face.en += ' (inferred)'; }, '추론 표시', "추론 표시는 영어로 작성 시 차단되어 화면에 그려집니다.");
bad((x) => { x.outfit.top.source = 'guess'; }, 'source', "소스는 세 가지 유형만 허용합니다.");
{
  const x = clone(INTAKE);
  x.outfit.details.push({ slot: 'custom', id: 'collar-tag', part: 'neck', en: 'Zoom in to an extreme close-up of only the frayed edge of her collar.', text: "네크라인의 브러싱 처리된 가장자리" });
  x.outfit.details.push({ slot: 'custom', id: 'fingertips', part: 'hands', en: 'her fingertips stained green from picking tea', text: "차즙에 손끝이 녹색으로 물들어", source: 'stated' });
  eq(intakeProblems(x).length, 0, "맞춤형 상세 릴리즈: 부분만 쓰는 새로운 방식, 전체 문장을 쓰는 기존 방식");
  const a = assetFromIntake(x);
  const hp = buildPrompt(a, 'default', 'detail-fingertips');
  ok(hp.text.startsWith('Zoom in to an extreme close-up of only her hand: her fingertips stained green') && hp.text.includes('17-year-old'), "사용자 정의된 \"손\": 스크립트가 부품에 따라 프레이밍을 추가하고 연령을 나타냅니다.");
  ok(hp.negative.includes('full body') && hp.refs.join() === 'front-full', "손의 디테일에는 앵커포인트만 달고, 몸 전체에 반대말은 금지합니다.");
  const mp = buildPrompt(a, 'default', 'detail-collar-tag');
  ok(mp.text.startsWith('Zoom in to an extreme close-up of only the frayed edge of her collar.') && mp.refs.join() === 'front-full,face-front', "이전 입력의 문장 전체를 그대로 사용합니다. 네크라인 디테일 매달린 앵커 포인트 + 얼굴 사진");
  ok(confirmTable(x).includes('〔미검증〕') && !confirmTable(INTAKE).includes('〔미검증〕'), "확인 양식에는 사용자 정의 세부 사항이 \"미검증\"으로 표시되어 있지만 기본 슬롯은 표시되지 않습니다.");
  eq(allViews(a.outfits.default)['detail-fingertips'].tested, false, "측정되었는지 확인하고 기록하세요.");
}
bad((x) => { delete x.face.text; }, 'text', "설명 부족으로 설명이 차단되었습니다.");
bad((x) => { x.lang = 'Chinese'; }, '언어 코드', "lang은 언어 코드가 아니므로 차단되었습니다.");
bad((x) => { x.lang = 'fr'; }, 'ui-template fr', "UI가 없는 내장 언어가 아닌 언어는 차단되었으며 해결 방법을 알려주었습니다.");
{
  const x = clone(INTAKE);
  x.lang = 'fr';
  x.ui = { ...uiTemplate('fr'), fields: { ...UI.en.fields, identity: 'Identité' } };
  eq(intakeProblems(x).length, 0, "내장되지 않은 언어에 UI가 모두 있으면 출시됩니다.");
  ok(confirmTable(x).startsWith('아린 ·') && confirmTable(x).includes('Identité'), "확인 양식은 자체 번역된 사본을 사용합니다.");
}
{
  const x = clone(INTAKE);
  x.lang = 'en';
  delete x.skin;
  const t = confirmTable(x);
  ok(t.includes('Identity') && t.includes('(17 · female)') && t.includes('〔inferred〕') && t.includes('〔default〕'), "영문확인서 : 라벨, 식별라인, 출처가 모두 영문으로 되어있습니다.");
  ok(t.includes(UI.en.defaultSkin.young) && t.includes(UI.en.defaultBack), "영문 확인서 : 기본 스킨, 엉덩이 모습도 영문으로 되어있습니다.");
}
{
  const t = confirmTable(INTAKE);
  ok(t.includes('〔추론〕') && t.includes('〔기본값〕'), "확인 테이블은 추론과 기본값을 표시합니다.");
  ok(t.includes('뒷모습') && t.includes('〔기본값〕'), "뒷모습이 기재되지 않은 경우 : 헤어스타일, 의상에 따라 보완, 기본으로 표시");
  const x = clone(INTAKE);
  delete x.skin;
  ok(confirmTable(x).includes(defaultSkin(17).ko), "피부에 대한 언급 없음: 연령에 따른 메이크업");
}

/* ----------------인터페이스 카피라이팅----------------*/
for (const l of BUILTIN) eq(uiMissing(UI[l]).length, 0, `내장 언어 ${l} 완전한 카피라이팅`);
assert.throws(() => uiFor('fr'), /ui-template fr/); passed++;
ok(uiFor('fr', uiTemplate('fr')).htmlLang === 'fr', "자체 번역된 사본이 완성되었으며 사용할 준비가 되었습니다.");
eq(uiFor('en', { title: 'Cast refs' }).title, 'Cast refs', "내장 언어는 몇 가지 항목만 다룰 수 있습니다.");
eq(uiFor('en', { title: 'Cast refs' }).without, UI.en.without, "다루는 내용은 동일하게 유지됩니다.");
eq(fmt('{n}단계 {x}', { n: 2 }), '2단계 {x}', "자리 표시자는 다음과 같이 채워집니다.");
ok(uiTemplate('fr')._instructions.join('').includes('자리표시자'), "해골 벨트 번역 지침");

/* ---------------- 페인팅 스타일 사전 설정 ----------------*/
for (const [name, id] of [['실사', 'realistic-photo'], ['애니메이션', 'anime'], ['애니', 'anime'], ['만화', 'anime'], ['실사 사진', 'realistic-photo'], ['realistic', 'realistic-photo'], ['REALISTIC', 'realistic-photo'], ['애니메이션', 'anime'], ['anime', 'anime'], ["애니메이션", 'anime'], ['アニメ', 'anime']]) {
  eq(findLook(name)?.id, id, `그림 스타일 이름 "${name}」→ ${id}`);
}
eq(findLook('유화'), null, "사전 설정이 없으면 비어 있음을 반환합니다.");
eq(DEFAULT_LOOK.id, 'anime', "기본 애니메이션");
eq(findLook("만화")?.id, 'anime', "'카툰'도 애니메이션이다");
eq(assetFromIntake(INTAKE).outfits.default.look.id, 'anime', "지정된 페인팅 스타일 없음: 자산 구축에 애니메이션을 사용합니다.");
ok(LOOKS.every((l) => l.label.ko && l.label.en && l.label.ja && ['photo', 'drawn'].includes(l.medium) && lookProblems(l).length === 0), "프리셋은 한국어·영어·일본어 이름과 유효한 매체를 갖는다");
ok(!('names' in lookSnapshot(findLook('anime'))), "명령줄 별칭이 없는 스냅샷");
{
  const legacy = { id: 'realistic-photo', label: "실사 사진 (Plan 4)", style: REAL.style, clean: REAL.clean, neg: REAL.neg };
  eq(lookHash(legacy), lookHash(REAL), "기존 자산(매체 없음)의 실제 스냅샷 지문은 변경되지 않고 그대로 유지되며 헛되이 만료되지 않습니다.");
  eq(lookName(legacy, 'en'), "실사 사진 (Plan 4)", "기존 자산의 문자열 이름이 그대로 표시됩니다.");
}
eq(lookName(REAL, 'en'), 'Realistic photo', "기본 이름은 언어를 기반으로 합니다.");
eq(lookName({ label: { zh: "잉크" } }, 'fr'), "잉크", "이 언어가 없다면 다른 언어를 사용하게 될 것입니다.");
ok(lookProblems({ style: 's', clean: 'grey studio', neg: 'n' }).some((x) => x.includes('white')), "사용자 정의 페인팅 스타일은 흰색 배경이 없기 때문에 차단되었습니다.");
{
  const a = assetFromIntake(INTAKE, lookSnapshot(findLook('anime')));
  const anchor = buildPrompt(a, 'default', 'front-full', a.outfits.default.look).text;
  ok(anchor.includes('anime illustration') && !anchor.includes('faint pores') && !anchor.includes('A real photograph'), "애니메이션 : 피부층을 묘사하지 않고 애니메이션의 그림 스타일을 씁니다. (주근깨와 모공이 그림을 더욱 사실적으로 만들어줍니다.)");
  ok(!buildPrompt(a, 'default', 'detail-hair', a.outfits.default.look).text.includes('macro photo'), "애니메이션: 상세 사진은 사진을 쓰지 않습니다");
  ok(buildPrompt(A0(), 'default', 'front-full').text.includes('faint pores') && buildPrompt(A0(), 'default', 'detail-hair').text.includes('macro photo'), "현실감: 아직 스킨 레이어와 매크로 사진을 작성 중입니다.");
}

/* ----------------보기, 기어, 프롬프트 단어----------------*/
const A = assetFromIntake(INTAKE, REAL);
const O = 'default';
eq(viewsOfTier(A.outfits[O], 1).join(), 'front-full', "첫 번째 기어에는 앵커 포인트만 있습니다.");
eq(viewsOfTier(A.outfits[O], 2).join(), 'face-front,side-full,back-full', "레벨 2: 얼굴 사진, 90° 측면, 엉덩이 모습");
eq(viewsOfTier(A.outfits[O], 3).join(), 'detail-hair,detail-neck,detail-sleeve,detail-feet', "세 번째 기어: 네 가지 기본 세부 정보");
eq(viewsOfTier(A.outfits[O], 4).join(), 'face-45', "45° 얼굴 사진이 마지막 프레임에 있습니다.");
eq(A.outfits[O].look.style, REAL.style, "자산을 생성할 때 전체 스타일 레이어의 스냅샷을 모양으로 찍습니다.");
{
  const x = assetFromIntake({ ...clone(INTAKE), outfit: { ...clone(INTAKE.outfit), details: [] } });
  eq(viewsOfTier(x.outfits[O], 3).length, 0, "세부 사항을 기록하지 않으면 세 번째 장비가 없습니다.");
}
const P = (v) => buildPrompt(A, O, v, REAL);
ok(P('front-full').text.startsWith('Full-body front view: she stands straight and faces the camera squarely'), "앵커: 전면 정면, 성별에 따른 대명사");
ok(P('front-full').text.includes(REAL.style) && P('front-full').text.includes(REAL.clean), "스타일 레이어가 있는 기준점");
eq(P('front-full').refs.length, 0, "앵커 포인트는 참조가 없는 순수 텍스트 기반 그림입니다.");
ok(P('face-front').text.startsWith('Zoom in to an extreme close-up head-and-shoulders portrait, passport-photo framing'), "머그샷의 첫 번째 문장에서 확대하라는 메시지가 표시됩니다. 첫 번째 문장만 듣도록 모델을 변경하세요.");
ok(P('face-front').text.includes('chin sits at the vertical middle'), "얼굴 사진은 수량화 가능한 프레임을 설명합니다.");
ok(P('front-full').text.includes('both ears equally visible') && P('front-full').negative.includes('three-quarter view'), "앵커 포인트는 \"전면\"을 기하학으로 기록하고 3/4 측면을 금지합니다. 앵커 포인트가 측면인 경우 파생된 얼굴 사진도 측면이 됩니다.");
ok(P('face-front').text.includes('nose is on the vertical centre line') && P('face-front').text.endsWith('sleeves and cuffs are out of frame.') && P('face-front').negative.includes('head turned to the side'), "얼굴 얼굴을 지오메트리와 금지된 면도 작성합니다.");
ok(!P('face-front').text.includes('trousers') && !P('face-front').text.includes('sandals') && !P('face-45').text.includes('sandals'), "얼굴 사진에 옷과 신발을 적지 마세요. 적으신다면 축소하세요 카메라");
ok(P('face-front').text.includes('the same plain white cotton blouse') && P('face-front').text.includes('a chin-length straight black bob'), "얼굴 사진 유지 상단; 기사와 문장 시작 문자는 깔끔하게 대문자로 표시됩니다.");
ok(P('side-full').text.includes('the same plain black knee-length A-line skirt'), "전신보기 유지 하의");
for (const v of ['face-front', 'side-full', 'back-full']) ok(!P(v).text.includes('tea stains') && !P(v).text.includes('knot of her'), `${v} 자세한 설명을 반복하지 마세요. 앵커 포인트에 포함되어 있습니다.`);
ok(P('side-full').text.includes('face the right edge of the image') && P('side-full').text.includes('not at the camera'), "측면: 90°, 오른쪽을 향함, 카메라를 보지 않음");
ok(P('back-full').text.startsWith('Rotate the camera 180 degrees around her'), "뒷모습: 캐릭터를 중심으로 180° 회전");
ok(P('face-45').text.includes('toward the left side of the image'), "왼쪽을 향한 45°(90° 프로파일의 반대, 왼쪽과 오른쪽 모두)");
ok(P('detail-hair').text.startsWith('Zoom in to an extreme close-up macro photo of only the small tuft'), "세부사항의 첫 번째 문장에는 이 부분만 기재하세요.");
ok(!P('detail-neck').text.includes('straw sandals') && !P('detail-neck').text.includes('Keep her exactly'), "전체 복장의 세부 사항을 나열하지 마십시오. 세부 사항을 나열하는 경우 전체 사람을 그리십시오.");
ok(P('detail-neck').text.includes('skin of a 17-year-old'), "피부를 보여주는 세부 정보는 나이를 나타내므로 늙어 보이는 것을 방지할 수 있습니다.");
eq(P('detail-hair').refs.join(), 'front-full,face-front', "머리/목선 디테일 걸이용 앵커 + 얼굴 사진");
eq(P('detail-sleeve').refs.join(), 'front-full', "커프/신발 전용 앵커 포인트");
ok(P('detail-sleeve').negative.includes('full body'), "세부사항 역어 금지 전신");
for (const v of Object.keys(allViews(A.outfits[O]))) {
  ok(!/[㐀-鿿]/.test(P(v).text) && !P(v).text.includes('아린'), `${v} 프롬프트 단어는 캐릭터 이름을 제외하고 모두 영어로 표시됩니다.`);
}
eq(pronouns('male').p, 'his', "남성 대명사");
eq(nounOf(70, 'male'), 'old man', "일흔 살이 된 노인을 노인이라고 부른다.");
eq(nounOf(16, 'female'), 'young woman', "열여섯 살짜리 여자를 젊은 여자라고 부른다.");
{
  const m = assetFromIntake({ ...clone(INTAKE), name: '주 노인', identity: { age: 70, gender: 'male', en: 'An elderly ferryman', text: '노년의 뱃사공', source: 'stated' } });
  ok(buildPrompt(m, O, 'back-full').text.startsWith('Rotate the camera 180 degrees around him') && buildPrompt(m, O, 'face-front').text.includes('this same old man'), "나이든 남자로 변경: 이에 따라 대명사와 직함이 변경됩니다.");
}

/* ---------------- 버전, 확인, 만료 ----------------*/
{
  const a = assetFromIntake(INTAKE);
  const png = (w, h) => solidPng(w, h);
  const add = (view, confirmMode = 'wait') => {
    const pr = buildPrompt(a, O, view);
    const { refs } = view === ANCHOR ? { refs: [] } : resolveRefs(a, O, pr);
    const [w, h] = QWEN_SIZES[pr.ratio];
    return recordVersion(a, O, view, { buf: png(w / 8 * 3, h / 8 * 3), model: 'qwen', seed: 1, prompt: pr, refs, confirmMode }).version;
  };
  eq(anchorUsable(a, O).ok, false, "앵커 포인트 없이는 파생될 수 없습니다.");
  const v1 = add(ANCHOR);
  eq(v1.id, '아린/default/front-full/v1', "정체성 = 역할/모양/보기/버전");
  eq(v1.confirmed, false, "구성 요청이 확인되면 새로운 커넥터 연결 개체");
  ok(anchorUsable(a, O).why.includes('confirm'), "앵커포인트는 확정될 때까지 도출할 수 없으며, 이를 확인하는 방법에 대한 지침이 제공됩니다.");
  v1.confirmed = true;
  ok(anchorUsable(a, O).ok, "확인 후 파생 가능");
  ok(add(ANCHOR, 'auto').confirmed === 'auto', "확인되지 않은 것으로 구성됨: 자동으로 기록되지만 보고서에는 계속 표시됩니다.");
  {
    const b = assetFromIntake(INTAKE);
    const dark = recordVersion(b, O, ANCHOR, { buf: solidPng(396, 594, [20, 20, 20]), model: 'qwen', prompt: buildPrompt(b, O, ANCHOR), confirmMode: 'auto' }).version;
    eq(dark.confirmed, false, "확인하지 않도록 구성했지만 앵커 포인트가 문을 통과하지 않음: 자동으로 확인되지만 해제되지 않음");
    eq(anchorUsable(b, O).ok, false, "문을 통과하지 않는 앵커 포인트는 파생에 사용할 수 없습니다.");
  }
  current(a.outfits[O], ANCHOR).confirmed = true;
  const face = add('face-front');
  eq(face.refs[0].v, 2, "파생된 다이어그램은 참조의 앵커 버전을 기록합니다.");
  add('side-full'); add('back-full'); add('detail-hair'); add('detail-sleeve');
  eq(current(a.outfits[O], 'detail-hair').refs.map((r) => r.view).join(), 'front-full,face-front', "실제로 머리카락 세부 사항에 대한 참조 시트가 두 개 있습니다.");
  ok(['face-front', 'side-full', 'detail-hair', 'detail-sleeve'].every((v) => staleReasons(a, O, v).length === 0), "방금 출시되었으며 모두 유효합니다.");
  add('face-front');   // 머그샷의 재현
  ok(staleReasons(a, O, 'detail-hair').some((s) => s.includes('face-front')), "머그샷 재등장 → 상세 내용 만료");
  eq(staleReasons(a, O, 'detail-sleeve').length, 0, "얼굴 사진 다시 나타나기 → 앵커 포인트의 세부 사항만 영향을 받지 않음");
  eq(staleReasons(a, O, 'side-full').length, 0, "헤드샷 다시 나타나기 → 측면 프로필은 영향을 받지 않음");
  eq(a.outfits[O].views['face-front'].versions.length, 2, "이전 버전을 삭제하지 않고 다시 출시");
  add(ANCHOR);         // 앵커 포인트로 돌아가기
  ok(['face-front', 'side-full', 'back-full', 'detail-sleeve'].every((v) => staleReasons(a, O, v).length), "앵커 포인트를 다시 종료 → 나머지는 모두 만료됩니다.");
  eq(anchorUsable(a, O).ok, false, "다시 빠져나온 앵커 포인트를 재확인해야 합니다.");
  current(a.outfits[O], ANCHOR).confirmed = true;
  a.layers.hair.en += ', with a red ribbon';
  ok(staleReasons(a, O, ANCHOR).includes('텍스트 설명이 바뀜'), "텍스트 설명 변경 → 앵커 포인트도 만료됨");
  a.layers.hair.en = INTAKE.hair.en;
  eq(staleReasons(a, O, ANCHOR).join('/'), '', "다시 변경하면 만료되지 않습니다. (시간이 아닌 지문 비율 기준)");
  a.outfits[O].details.push({ slot: 'custom', id: 'fingertips', part: 'hands', en: 'her fingertips stained green', text: "녹색 손끝" });
  ok(['front-full', 'side-full', 'back-full', 'detail-sleeve'].every((v) => !staleReasons(a, O, v).includes('텍스트 설명이 바뀜')), "세부 사항 추가: 다른 사진은 만료되지 않습니다(세부 사항은 어떤 클로즈업를 찍을 것인지만 결정합니다)");
  a.outfits[O].details.pop();
  a.outfits[O].details.find((d) => d.slot === 'sleeve').en += ', frayed';
  ok(staleReasons(a, O, 'detail-sleeve').includes('텍스트 설명이 바뀜') && !staleReasons(a, O, ANCHOR).includes('텍스트 설명이 바뀜'), "특정 세부정보의 텍스트 변경: 해당 세부정보 사진만 만료됩니다.");
  a.outfits[O].details.find((d) => d.slot === 'sleeve').en = INTAKE.outfit.details.find((d) => d.slot === 'sleeve').en;
  delete a.outfits[O].views['face-front'];
  const r = resolveRefs(a, O, buildPrompt(a, O, 'detail-neck'));
  ok(r.refs.length === 1 && r.notes[0].includes('앵커만 참고'), "얼굴 사진이 없습니다. 앵커 포인트를 걸기 위해 돌아와서 막지 말고 메모를 남깁니다.");
  a.outfits[O].look.style += ' Extra.';
  ok(staleReasons(a, O, ANCHOR).includes('화풍 스냅숏이 바뀜'), "스타일 스냅샷이 변경됨 → 만료됨");
}

/* ---------------- 모델 적응(인터넷에 연결되지 않음) ----------------*/
{
  const q = loadConfig(join(TMP, 'none.json')).models.qwen;
  const t2i = qwenWorkflow({ text: 't', negative: 'n', ratio: '2:3', seed: 7 }, [], q);
  ok(t2i.pos.class_type === 'CLIPTextEncode' && !t2i.ref1, "앵커: 순수 텍스트 기반 그리기 작업 흐름");
  eq(`${t2i.lat.inputs.width}x${t2i.lat.inputs.height}`, '1056x1584', "2:3 크기");
  const ed = qwenWorkflow({ text: 't', negative: 'n', ratio: '1:1', seed: 7 }, ['a.png', 'b.png'], q);
  ok(ed.pos.class_type === 'TextEncodeQwenImageEditPlus' && ed.pos.inputs.image2[0] === 'ref2' && !ed.pos.inputs.image3, "파생형: 두 개의 참조 그림이 인코더에 연결됩니다.");
  for (const [r, [w, h]] of Object.entries(QWEN_SIZES)) ok(w % 16 === 0 && h % 16 === 0 && w * h >= 655360 && w * h <= 8294400, `${r} 크기는 gpt-image-2의 규칙도 충족합니다.`);
  eq(parseEnv('# x\nCOMFY_URL=http://h:1/\nCOMFY_PASS="p w"\n').COMFY_PASS, 'p w', ".env 읽기: 따옴표 제거 및 주석 건너뛰기");
  const envf = join(TMP, '.env');
  writeFileSync(envf, 'COMFY_URL=http://example:8188/\nCOMFY_USER=u\nCOMFY_PASS=secret\n');
  const ep = qwenEndpoint({ ...q, envFile: envf }, {});
  ok(ep.url === 'http://example:8188' && ep.auth === 'Basic ' + Buffer.from('u:secret').toString('base64'), ".env에서 주소 및 계정 가져오기");
  assert.throws(() => qwenEndpoint(q, {}), /COMFY_URL/); passed++;
  const o = loadConfig(join(TMP, 'none.json')).models.openai;
  const gen = openaiRequest({ text: 'T', negative: 'N', ratio: '2:3', refs: [] }, o);
  ok(gen.path === '/images/generations' && gen.json.size === '1056x1584' && gen.json.model === 'gpt-image-2' && gen.json.prompt.endsWith('Avoid: N.'), "GPT 이미지: 앵커 포인트는 세대이며, 반대 단어는 회피로 작성됩니다.");
  const f1 = join(TMP, 'r1.png'), f2 = join(TMP, 'r2.png');
  writeFileSync(f1, solidPng(10, 10)); writeFileSync(f2, solidPng(10, 10));
  const edit = openaiRequest({ text: 'T', negative: 'N', ratio: '4:5', refs: [f1, f2] }, o);
  ok(edit.path === '/images/edits' && edit.form.getAll('image[]').length === 2 && !edit.form.has('input_fidelity'), "GPT 이미지: 편집에서 파생됨, 참조 이미지 2개, gpt-image-2가 input_fidelity를 전달하지 않음");
  ok(openaiRequest({ text: 'T', negative: 'N', ratio: '4:5', refs: [f1] }, { ...o, model: 'gpt-image-1' }).form.get('input_fidelity') === 'high', "이전 모델 gpt-image-1은 input_fidelity=high를 전달합니다.");
  const s = codexStdin({ text: 'T', negative: 'N', ratio: '4:5', refs: ['a', 'b'] });
  ok(s.includes('4:5 aspect ratio') && s.includes('image 2 is a close-up of the face') && s.includes('./out.png'), "codex: 프롬프트 단어에 비율을 쓰고 두 개의 참조 그림을 설명합니다.");
  eq(fillTemplate("tool --p {prompt_file} --r {refs} --o {out} {missing}", { prompt_file: "/t/it's.txt", refs: ['/a b.png', '/c.png'], out: '/o.png' }, 'posix'),
    "tool --p '/t/it'\\''s.txt' --r '/a b.png' '/c.png' --o '/o.png' {missing}", "명령 템플릿: 모두 따옴표로 묶음, 유지와 같은 알 수 없는 자리 표시자");
  eq(fillTemplate('tool --p {prompt_file} --r {refs} --o {out}', { prompt_file: "/t/it's.txt", refs: ['/a b.png', '/c.png'], out: '/o.png' }, 'win32'),
    `tool --p ^"/t/it's.txt^" --r ^"/a^ b.png^" ^"/c.png^" --o ^"/o.png^"`,
    "Windows 명령 템플릿은 cmd.exe 규칙에 따라 경로와 공백을 인용합니다.");
  eq(quoteShellArg('%PATH%\r\n& calc "x"', 'win32'), '^"^%PATH^%^ ^&^ calc^ \\^"x\\^"^"',
    "Windows 매개변수는 환경 변수, 줄 바꿈, 명령 구분 기호 및 큰따옴표를 이스케이프합니다. 프롬프트 단어는 매개변수 경계를 벗어날 수 없습니다.");
  assert.throws(() => quoteShellArg('x\0y', 'win32'), /NUL/); passed++;
  assert.throws(() => modelKind('midjourney'), /알 수 없는 모델/); passed++;
  eq(modelKind('custom:mine'), 'custom', "맞춤 모델");
  const c = loadConfig(join(TMP, 'none.json'));
  eq(configMissing(c).length, 3, "첫 번째 실행: 모델, 파생 모델, 확인이 모두 필요합니다.");
  eq(maskConfig({ models: { qwen: { pass: 'x' } } }).models.qwen.pass, '(숨김)', "구성을 표시할 때 비밀번호 코딩");
}

/* ---------------- 가짜 서버: Qwen / GPT 이미지 ----------------*/
const serve = (handler) => new Promise((ok_) => {
  const srv = createServer(async (req, res) => {
    const body = await new Promise((r) => { const b = []; req.on('data', (d) => b.push(d)); req.on('end', () => r(Buffer.concat(b))); });
    handler(req, res, body);
  });
  srv.listen(0, '127.0.0.1', () => ok_(srv));
});
{
  const seen = { auth: null, wf: null, uploads: 0 };
  const img = solidPng(1056 / 8, 1584 / 8);
  const srv = await serve((req, res, body) => {
    seen.auth = req.headers.authorization;
    if (req.url === '/upload/image') { seen.uploads++; res.end(JSON.stringify({ name: `up${seen.uploads}.png`, subfolder: 'character-refs' })); }
    else if (req.url === '/prompt') { seen.wf = JSON.parse(body).prompt; res.end(JSON.stringify({ prompt_id: 'p1' })); }
    else if (req.url.startsWith('/history/')) res.end(JSON.stringify({ p1: { status: { status_str: 'success' }, outputs: { save: { images: [{ filename: 'o.png', subfolder: '', type: 'output' }] } } } }));
    else if (req.url.startsWith('/view')) res.end(img);
    else { res.statusCode = 404; res.end(); }
  });
  const cfg = loadConfig(join(TMP, 'none.json'));
  cfg.models.qwen.url = `http://127.0.0.1:${srv.address().port}`;
  const f = join(TMP, 'ref.png');
  writeFileSync(f, solidPng(10, 10));
  process.env.COMFY_USER = 'u'; process.env.COMFY_PASS = 'p';
  const out = await qwenGenerate({ text: 'T', negative: 'N', ratio: '2:3', refs: [f, f], seed: 3 }, cfg);
  delete process.env.COMFY_USER; delete process.env.COMFY_PASS;
  srv.close();
  ok(out.equals(img), "Qwen: 서버에 있는 사진을 다시 가져오세요");
  eq(seen.uploads, 2, "Qwen: 두 참조 사진을 먼저 업로드하세요.");
  ok(seen.wf.ref2.inputs.image === 'character-refs/up2.png' && seen.wf.ks.inputs.seed === 3, "Qwen: 워크플로는 업로드 후 시드가 포함된 파일 이름을 나타냅니다.");
  ok(seen.auth?.startsWith('Basic '), "Qwen: 계좌번호를 가져오세요");
}
{
  const seen = {};
  const img = solidPng(20, 25);
  const srv = await serve((req, res, body) => {
    seen.path = req.url; seen.auth = req.headers.authorization; seen.body = body.toString('latin1');
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ data: [{ b64_json: img.toString('base64') }] }));
  });
  const cfg = loadConfig(join(TMP, 'none.json'));
  cfg.models.openai.baseUrl = `http://127.0.0.1:${srv.address().port}/v1`;
  process.env.OPENAI_API_KEY = 'sk-test';
  const f = join(TMP, 'ref.png');
  const out = await openaiGenerate({ text: 'T', negative: 'N', ratio: '4:5', refs: [f, f] }, cfg);
  delete process.env.OPENAI_API_KEY;
  srv.close();
  ok(out.equals(img), "GPT 이미지: b64_json 압축 풀기");
  ok(seen.path === '/v1/images/edits' && seen.auth === 'Bearer sk-test', "GPT 이미지: 키를 사용하여 편집에서 파생됨");
  eq((seen.body.match(/name="image\[\]"/g) ?? []).length, 2, "GPT 이미지: 두 개의 참조 이미지가 이미지로 업로드됩니다[]");
  ok(seen.body.includes('1152x1440'), "GPT 이미지: 크기는 비례적으로 제공됩니다.");
}

/* ---------------- 전체 프로세스(흰색 배경 이미지를 생성하기 위한 사용자 정의 명령 템플릿) ----------------*/
{
  const mk = join(TMP, 'mk.mjs');
  writeFileSync(mk, `import { writeFileSync } from 'node:fs';\nimport { solidPng } from ${JSON.stringify(pathToFileURL(join(here, 'png.mjs')).href)};\n` +
    `const [w, h, out] = process.argv.slice(2); writeFileSync(out, solidPng(Math.round(w / 3), Math.round(h / 3)));\n`);
  const env = { ...process.env, CHARACTER_REFS_CONFIG: join(TMP, 'config.json') };
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env });
  const cfgRun = run('config', '--model', 'custom:white', '--confirm-anchor', 'yes', '--custom', `white=node ${mk} {width} {height} {out}`);
  ok(cfgRun.stdout.includes('설정 완료'), "config: 모델 설정 및 확인 방법을 완료하는 하나의 명령");
  const cfg = JSON.parse(readFileSync(join(TMP, 'config.json'), 'utf8'));
  ok(cfg.anchorModel === 'custom:white' && cfg.deriveModel === 'custom:white', "기본 이미지와 파생 이미지는 기본적으로 동일한 모델로 설정됩니다.");
  const newRun = run('new', join(here, '..', 'examples', '아린-intake.json'), '--out', TMP);
  const assetPath = join(TMP, safeName('아린'), 'asset.json');
  ok(newRun.status === 0 && existsSync(assetPath), "신규: Asset.json 생성");
  ok(run('gen', assetPath, '--tier', '2').stderr.includes('아직 앵커'), "앵커 포인트 없이 두 번째 기어에서 나갈 수 없습니다.");
  const g1 = run('gen', assetPath, '--tier', '1');
  ok(g1.status === 0 && g1.stdout.includes('앵커 확인 대기'), "앵커 포인트를 종료한 후 확인 메시지 표시");
  ok(run('gen', assetPath, '--tier', '2').stderr.includes('confirm'), "앵커 포인트가 확인되지 않아 두 번째 기어가 거부되었습니다.");
  ok(run('confirm', assetPath).status === 0, "합격 확인");
  ok(run('gen', assetPath, '--tier', '2', '--reason', "E01에는 클로즈업가 있습니다.").status === 0, "두 번째 기어가 나옵니다");
  ok(run('gen', assetPath, '--tier', '3').status === 0, "세 번째 기어가 나옵니다");
  const ck1 = run('check', assetPath);
  ok(ck1.status === 0, "모두 유효할 때 패스를 확인하세요." + ck1.stdout + ck1.stderr);
  ok(run('gen', assetPath, 'face-front', '--model', 'custom:white').status === 0, "1개를 별도로 재현(모델 지정 가능)");
  const ck2 = run('check', assetPath);
  ok(ck2.status === 1 && ck2.stdout.includes('만료됨') && ck2.stdout.includes('face-front'), "사진을 다시 촬영한 후 만료된 내용을 표시했는지 확인하세요.");
  const asset = JSON.parse(readFileSync(assetPath, 'utf8'));
  const cur = current(asset.outfits.default, 'face-front');
  eq(cur.id, '아린/default/face-front/v2', "재현은 v2");
  eq(readText(readFileSync(join(dirname(assetPath), cur.file)))['shuohao:id'], '아린/default/face-front/v2', 'PNG 파일에 식별자가 기록됨');
  ok(existsSync(join(dirname(assetPath), 'default/face-front.v1.png')), "이전 버전의 파일이 아직 남아 있습니다.");
  eq(asset.outfits.default.upgrades.at(-1).tier, 3, "업그레이드 기록 남음");
  const out = join(TMP, 'report.html');
  ok(run('render', assetPath, '--out', out).status === 0, "렌더는 보고서를 작성합니다");
  const html = readFileSync(out, 'utf8');
  ok(html.includes("setL(s||'without')") && html.includes('세부 컷 숨기기'), "보고서는 기본적으로 상세 이미지를 표시하지 않으며 전환할 수 있습니다.");
  ok(html.includes('src="아린/default/front-full.v1.png"'), '이미지 경로는 보고서 기준 상대 경로');
  ok(html.includes('class="img stale"'), "만료된 이미지는 보고서에 빨간색 상자로 표시됩니다.");
  ok(html.includes('<p class="legend">') && html.includes('빨간 테두리 = 만료됨'), "만료된 수치가 있는 경우 빨간색 상자가 무엇인지 설명하는 범례가 표시됩니다.");
  ok(/class="img stale"[^>]*title="만료됨：참고 이미지 face-front가 v2로 바뀜"/.test(html), "만료 이유를 보려면 빨간색 상자 위로 마우스를 이동하세요.");
  ok(html.includes('캐릭터 설명(확인표)') && html.includes('추론'), "확인서 및 출처를 포함한 신고");
  ok(!/<link\s|<script\s+src=/.test(html), "외부 종속성이 없음을 보고합니다.");
  {
    const a = assetFromIntake(INTAKE);
    const png = solidPng(10, 10);
    for (const v of [ANCHOR, 'face-front', 'face-45']) recordVersion(a, 'default', v, { buf: png, model: 'qwen', prompt: buildPrompt(a, 'default', v), refs: [] });
    const h = renderHtml([{ asset: a, assetDir: TMP }], TMP);
    ok(/<details class="views">(?:(?!<\/details>)[\s\S])*<div class="extra">/.test(h), "45° 헤드샷은 \"전체뷰\"에 포함되어 있으며, 확대 시 표시됩니다.");
  }
  ok(html.includes('<html lang="ko">') && !html.includes('Without details'), "중국 자산은 기본적으로 중국 보고서를 생성합니다.");
  const outEn = join(TMP, 'report-en.html');
  ok(run('render', assetPath, '--lang', 'en', '--out', outEn).status === 0, 'render --lang en');
  const en = readFileSync(outEn, 'utf8');
  ok(en.includes('<html lang="en">') && en.includes('Without details') && en.includes('Front headshot') && en.includes('All views'), "영문 리포트: 인터페이스 변경 완료");
  ok(en.includes('reference face-front is now v2') && en.includes('Stale'), "영문 보고서: 만료 사유도 번역됨");
  ok(en.includes('Character description (confirmation table)') && en.includes('inferred') && en.includes('Style: Anime'), "영문 보고서: 테이블 라벨, 소스, 스타일 이름 확인(기본 애니메이션)");
  ok(!/세부 컷 숨기기|전체 뷰|만료됨|미생성|앵커 확인됨/.test(en), "영어 보고서에는 잔여 중국어 인터페이스 사본이 없습니다.");
  ok(en.includes('1970년대 부산 자갈치 시장'), "데이터 내용은 원본 그대로 유지됩니다. (문자 설명은 중국어로 작성하면 여전히 중국어로 되어있습니다.)");
  const uiFile = join(TMP, 'ui-fr.json');
  writeFileSync(uiFile, JSON.stringify({ ...uiTemplate('fr'), title: 'Références de personnage' }));
  ok(run('render', assetPath, '--lang', 'fr', '--out', outEn).status !== 0, "내장되지 않은 언어는 ui:render에 오류를 보고하지 않으며 절반은 중국어, 절반은 영어로 된 보고서가 생성되지 않습니다.");
  ok(run('render', assetPath, '--lang', 'fr', '--ui', uiFile, '--out', outEn).status === 0 && readFileSync(outEn, 'utf8').includes('Références de personnage'), "render --ui는 자체 번역된 사본을 전송합니다.");
  ok(JSON.parse(run('ui-template', 'fr').stdout).htmlLang === 'fr', "UI 템플릿 인쇄 뼈대");
  {
    const d = join(TMP, 'def');
    run('new', join(here, '..', 'examples', '아린-intake.json'), '--out', d);
    const ap = join(d, safeName('아린'), 'asset.json');
    const g1 = run('gen', ap);
    ok(g1.status === 0 && g1.stdout.includes('front-full/v1') && !g1.stdout.includes('face-front') && g1.stdout.includes('확인한 뒤'), "기본 생성: 앵커 포인트를 확인해야 할 경우 앵커 포인트만 표시되고 다음에 수행할 작업을 묻는 메시지가 표시됩니다.");
    run('confirm', ap);
    const g2 = run('gen', ap);
    ok(['face-front', 'side-full', 'back-full'].every((v) => g2.stdout.includes(`${v}/v1`)) && !g2.stdout.includes('detail-'), "확인 후, gen: 세부 사진을 건드리지 않고 두 번째 레벨을 완료합니다.");
    ok(run('gen', ap).stdout.includes('이미 다 갖춰졌'), "2차 기어 완성 후 gen: 재출시 불가합니다. 어떻게 출시할지 자세한 사진 부탁드립니다.");
    const d2 = join(TMP, 'def2');
    run('new', join(here, '..', 'examples', '아린-intake.json'), '--out', d2);
    const g3 = run('gen', join(d2, safeName('아린'), 'asset.json'), '--no-confirm');
    ok(['front-full', 'face-front', 'side-full', 'back-full'].every((v) => g3.stdout.includes(`${v}/v1`)), "--no-confirm: 하나의 명령이 두 번째 레벨을 출력합니다.");
  }
  const lk = run('looks').stdout;
  ok(lk.includes('실사 사진') && lk.includes('Anime') && lk.includes('* 애니메이션') && lk.includes("만화") && lk.includes('애니'), "외모는 기본값(한국어 이름 먼저)을 나열하고 기본값(애니메이션)을 표시하며 중국어 별칭은 계속 나열됩니다.");
  const lookFile = join(TMP, 'my-look.json');
  const tpl = JSON.parse(run('look-template', '애니메이션').stdout);
  ok(tpl.medium === 'drawn' && tpl.id === 'custom', "Look-template은 기본값을 기반으로 변경 가능한 뼈대를 인쇄합니다.");
  writeFileSync(lookFile, JSON.stringify({ ...tpl, style: tpl.style + ' Muted colors.' }));
  const out2 = join(TMP, 'b');
  ok(run('new', join(here, '..', 'examples', '아린-intake.json'), '--out', out2, '--look', '애니메이션').status === 0, 'new --look 애니메이션');
  eq(JSON.parse(readFileSync(join(out2, safeName('아린'), 'asset.json'), 'utf8')).outfits.default.look.id, 'anime', "자산은 애니메이션의 스냅샷입니다.");
  ok(run('new', join(here, '..', 'examples', '아린-intake.json'), '--out', join(TMP, 'c'), '--look', lookFile).status === 0, "새로운 --look 사용자 정의 파일");
  ok(run('new', join(here, '..', 'examples', '아린-intake.json'), '--out', join(TMP, 'd'), '--look', '유화').stderr.includes('사용 가능한 프리셋'), "알 수 없는 스타일 이름: 오류를 보고하고 사용 가능한 사전 설정을 나열합니다.");
  const rs = run('restyle', assetPath, '--look', '실사 사진');
  ok(rs.status === 0 && rs.stdout.includes('애니메이션 → 실사 사진'), "restyle 그림 스타일을 바꾸다");
  const ck3 = run('check', assetPath);
  ok(ck3.status === 1 && ck3.stdout.includes('정면 전신(앵커)') && ck3.stdout.includes('화풍 스냅숏이 바뀜'), "페인팅 스타일을 변경하면 앵커 포인트도 함께 만료됩니다.");
  ok(run('render', assetPath, '--lang', 'en', '--out', outEn).status === 0 && readFileSync(outEn, 'utf8').includes('Style: Realistic photo'), "보고서의 스타일 이름은 언어에 따라 다릅니다.");
  const legacy = assetFromIntake(INTAKE);
  delete legacy.lang;
  ok(renderHtml([{ asset: legacy, assetDir: TMP }], TMP).includes('<html lang="ko">'), "이전 자산에 언어가 없습니다: 기본 언어(한국어)로 내보내기");
  const enAsset = assetFromIntake({ ...clone(INTAKE), lang: 'en' });
  eq(enAsset.lang, 'en', "자산 메모 언어");
  ok(renderHtml([{ asset: enAsset, assetDir: TMP }], TMP).includes('No anchor yet'), "자산 언어는 en입니다. 전달하지 마세요. --lang도 영어를 출력합니다.");
  const one = renderHtml([{ asset: assetFromIntake(INTAKE), assetDir: TMP }], TMP);
  ok(!one.includes('<p class="legend">'), "만료된 그림이 없으면 범례가 표시되지 않습니다.");
  ok(one.includes('아직 앵커가 없음') && one.includes('0단계'), "그림이 전혀 없는 경우에도 렌더링 가능");
}

/* ---------------- 한국어(기본 언어) ---------------- */
{
  const KO = JSON.parse(readFileSync(join(here, '..', 'examples', '아린-intake.json'), 'utf8'));
  eq(intakeProblems(KO).length, 0, '한국어 예시 입력 문제 없음');
  eq(uiFor().htmlLang, 'ko', 'uiFor 기본 언어는 ko');
  const noLang = clone(INTAKE); delete noLang.lang;
  eq(assetFromIntake(noLang).lang, 'ko', 'lang이 없는 새 입력은 ko로 기록');
  ok(confirmTable(noLang).includes('확인 대기') && confirmTable(noLang).includes('〔추론〕'), 'lang이 없는 입력의 확인표는 한국어');
  const t = confirmTable(KO);
  ok(t.startsWith('아린 · 평상복 · 가게 일 · 확인 대기') && t.includes('(17세 · 여)') && t.includes('〔기본값〕') && t.includes(UI.ko.defaultSkin.young), '한국어 확인표: 제목, 신원 줄, 출처, 기본 피부');
  ok(t.includes('세부 · 옷깃') && t.includes('뒷모습'), '한국어 확인표: 세부 슬롯과 뒷모습 라벨');
  const KA = assetFromIntake(KO);
  for (const v of Object.keys(allViews(KA.outfits.default))) {
    const pr = buildPrompt(KA, 'default', v);
    ok(!/[㐀-鿿가-힯]/.test(pr.text) && !pr.text.includes('아린'), `ko ${v} 프롬프트는 영어만, 캐릭터 이름 없음`);
  }
  ok(intakeProblems({ ...clone(KO), face: { ...KO.face, en: '가는 눈' } }).some((p) => p.includes('CJK')), '영어 필드에 한글이 섞이면 막힘');
  eq(findLook('실사 사진')?.id, 'realistic-photo', '「실사 사진」→ realistic-photo');
  eq(lookName(REAL), '실사 사진', 'lookName 기본 언어는 ko');
  ok(!/[一-鿿]/.test(intakeProblems({}).join('')), '검사 메시지는 한국어(한자 없음)');

  const mk = join(TMP, 'mk-ko.mjs');
  writeFileSync(mk, `import { writeFileSync } from 'node:fs';\nimport { solidPng } from ${JSON.stringify(pathToFileURL(join(here, 'png.mjs')).href)};\n` +
    `const [w, h, out] = process.argv.slice(2); writeFileSync(out, solidPng(Math.round(w / 3), Math.round(h / 3)));\n`);
  const env = { ...process.env, CHARACTER_REFS_CONFIG: join(TMP, 'config-ko.json') };
  const run = (...a) => spawnSync(process.execPath, [CLI, ...a], { encoding: 'utf8', env });
  run('config', '--model', 'custom:white', '--confirm-anchor', 'no', '--custom', `white=node ${mk} {width} {height} {out}`);
  const d = join(TMP, 'ko');
  const nr = run('new', join(here, '..', 'examples', '아린-intake.json'), '--out', d);
  ok(nr.status === 0 && nr.stdout.includes('화풍: 애니메이션') && nr.stdout.includes('다음 단계'), 'new: 한국어 안내, 기본 화풍 애니메이션');
  const ap = join(d, safeName('아린'), 'asset.json');
  const g = run('gen', ap);
  ok(g.status === 0 && ['front-full', 'face-front', 'side-full', 'back-full'].every((v) => g.stdout.includes(`아린/default/${v}/v1`)), 'confirm-anchor no: 한 번에 2단계까지, 식별자에 한글 이름');
  eq(readText(readFileSync(join(dirname(ap), 'default/front-full.v1.png')))['shuohao:id'], '아린/default/front-full/v1', 'PNG iTXt 식별자에 한글이 그대로 들어감');
  const ck = run('check', ap);
  ok(ck.status === 0 && ck.stdout.includes('정면 전신(앵커)') && ck.stdout.includes('자동 확인'), 'check: 한국어 뷰 이름과 확인 상태');
  const out = join(TMP, 'ko.html');
  ok(run('render', ap, '--out', out).status === 0, 'render: 한국어 에셋');
  const h = readFileSync(out, 'utf8');
  ok(h.includes('<html lang="ko">') && h.includes('<title>캐릭터 레퍼런스 이미지</title>'), '한국어 리포트: lang="ko", 제목');
  ok(['세부 컷 숨기기', '세부 컷 보기', '정면 얼굴 클로즈업', '측면 90°(오른쪽 향함)', '전체 뷰', '캐릭터 설명(확인표)', '화풍: 애니메이션', '2단계', '앵커를 사람이 확인하지 않음', '추론'].every((x) => h.includes(x)), '한국어 리포트: 화면 라벨과 출처 표시');
  ok(/font:14px\/1\.6 system-ui,-apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"/.test(h), '한국어 리포트: 한국어 글꼴이 맨 앞');
  ok(!/Without details|All views/.test(h), '한국어 리포트에 중국어·영어 화면 문구가 남지 않음');
  const he = (run('render', ap, '--lang', 'en', '--out', out), readFileSync(out, 'utf8'));
  ok(he.includes('<html lang="en">') && he.includes('Without details'), '--lang en 동작');
  const hj = (run('render', ap, '--lang', 'ja', '--out', out), readFileSync(out, 'utf8'));
  ok(hj.includes('<html lang="ja">') && hj.includes('ディテールなし'), '--lang ja 동작');
  const usage = run('--help').stdout;
  ok(usage.includes('캐릭터 레퍼런스 이미지') && usage.includes('뷰:'), 'CLI 도움말은 한국어');
  ok(run('intake-check').stderr.includes('사용법'), 'CLI 사용법 오류는 한국어');
}

rmSync(TMP, { recursive: true, force: true });
console.log(`✓ 자체 테스트 ${passed}개 모두 통과`);
