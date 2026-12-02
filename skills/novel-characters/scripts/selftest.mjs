#!/usr/bin/env node
// 자체 테스트: novel-characters.mjs 의 결정적 로직 전체를 다룬다.
// 모델을 호출하지 않고 크레딧도 쓰지 않는다. 한 번 도는 데 1초 미만.
//   node scripts/selftest.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CHUNK_SIZE,
  MAX_CHUNKS,
  SUPPORTED_UI_LANGS,
  applyMerges,
  assembleCast,
  buildGraph,
  chunkText,
  mergeCandidates,
  mergeRoster,
  renderHtml,
  renderMarkdown,
  seedFromOutline,
  TIER_TO_IMPORTANCE,
  needsUiTranslation,
  slug,
  strings,
  uiTemplate,
  validateCast,
} from './novel-characters.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const examples = join(here, '..', 'examples');
// ChunkText는 내부적으로 \r\n을 \n으로 정규화한 다음 이를 청크로 잘라냅니다. 여기를 읽고 먼저 표준화하세요. 그렇지 않으면 Windows에서
// (Git에서는 .txt를 CRLF로 확인하기 위해 기본적으로 core.autocrlf를 사용합니다.) 원본 텍스트를 비교 벤치마크로 사용합니다.
// "블록 내용은 원본 텍스트에서 나옵니다." 및 "전체 텍스트 표시"는 거짓으로 실패합니다 - 문제 #8.
const SOURCE = readFileSync(join(examples, '나루터.txt'), 'utf8').replace(/\r\n/g, '\n');
const CAST = JSON.parse(readFileSync(join(examples, '나루터-cast.json'), 'utf8')).characters;

let passed = 0;
function ok(condition, label) {
  assert.ok(condition, label);
  passed += 1;
}
function eq(actual, expected, label) {
  assert.equal(actual, expected, `${label} — 기대값 ${expected}, 실제값 ${actual}`);
  passed += 1;
}
function throws(fn, re, label) {
  assert.throws(fn, re, label);
  passed += 1;
}

/* ---------------- chunkText ---------------- */

eq(chunkText('').length, 0, "빈 텍스트는 블록을 생성하지 않습니다.");
eq(chunkText('   \n  ').length, 0, "순수한 공백은 블록을 생성하지 않습니다.");
eq(chunkText(SOURCE).length, 1, "단편소설은 하나뿐이다");

const long = SOURCE.repeat(150);
const chunks = chunkText(long);
ok(chunks.length > 1, "긴 텍스트가 여러 조각으로 잘립니다.");
ok(chunks.every((c) => c.length <= CHUNK_SIZE), `청크가 CHUNK_SIZE(${CHUNK_SIZE})`);
ok(long.includes(chunks[0].slice(0, 200)), "블록 콘텐츠는 원본 텍스트에서 나옵니다.");
// 인접한 블록은 겹쳐야 합니다. 그렇지 않으면 컷아웃에 갇힌 캐릭터가 양쪽 모두를 놓치게 됩니다.
ok(chunks[1].includes(chunks[0].slice(-100).slice(0, 40)), "인접한 블록이 겹칩니다.");
// 적용 범위: 모든 블록을 함께 배치하면(겹침을 제거한 후) 원본 텍스트의 대부분을 덮어야 합니다.
const covered = chunks.reduce((sum, c) => sum + c.length, 0);
ok(covered >= long.length, "함께 추가된 모든 블록은 전체 텍스트를 포함합니다(겹침 포함).");

const huge = SOURCE.repeat(1500);
ok(chunkText(huge).length <= MAX_CHUNKS, `매우 긴 텍스트는 MAX_CHUNKS(${MAX_CHUNKS}) 무한히 자르기보다는 자르기`);

/* ---------------- mergeRoster ---------------- */

// 블록마다 다른 이름을 가진 동일인이 발견되어 하나로 수렴해야 함
const merged = mergeRoster([
  [{ name: '육행원', aliases: ['육'], note: "얇고 높은 광대뼈.", quotes: ["얼굴이 얇고 광대뼈가 높아요"] }],
  [{ name: '육', aliases: [], note: "눈썹뼈에 흉터가 있습니다.", quotes: ["오른쪽 눈썹 뼈에 2인치 길이의 오래된 흉터가 있습니다.", "얼굴이 얇고 광대뼈가 높아요"] }],
  [{ name: '심지유', aliases: ["소녀"], note: "두 개의 머리띠.", quotes: [] }],
]);
eq(merged.length, 2, "블록 전체에서 별칭 병합");
const lu = merged.find((c) => c.name === '육행원');
ok(lu, "유지가장 많이 나타나는 정식 이름");
eq(lu.notes.length, 2, "메모가 쌓이다");
ok(lu.aliases.includes('육'), "별칭이 기록됩니다.");
eq(lu.quotes.length, 2, "병합를 중복 없이 인용합니다.");

// 먼저 별칭을 확인한 다음 실명을 확인하고 병합를 볼 수 있어야 합니다.
const reverse = mergeRoster([
  [{ name: "소녀", aliases: [], note: 'a', quotes: [] }],
  [{ name: '심지유', aliases: ["소녀"], note: 'b', quotes: [] }],
]);
eq(reverse.length, 1, "별칭이 먼저 나타나면 병합할 수 있습니다.");
eq(reverse[0].notes.length, 2, "병합 후에는 두 개의 메모가 모두 존재합니다.");

eq(
  mergeRoster([[{ name: 'Ishmael', aliases: [], note: 'a', quotes: [] }], [{ name: 'ishmael', aliases: [], note: 'b', quotes: [] }]]).length,
  1,
  "라틴어 이름은 대소문자를 구분하지 않습니다.",
);

// 더 많은 블록이 나타날수록 순위가 높아집니다. 이것이 플레이의 무게를 결정하는 유일한 기초입니다.
const ranked = mergeRoster([
  [{ name: "에이", aliases: [], note: '1', quotes: [] }, { name: "비", aliases: [], note: '1', quotes: [] }],
  [{ name: "비", aliases: [], note: '2', quotes: [] }],
  [{ name: "비", aliases: [], note: '3', quotes: [] }],
]);
eq(ranked[0].name, "비", "발생 횟수에 따라 내림차순으로 정렬");

// 더러운 데이터는 전체 프로세스를 중단시킬 수 없습니다
eq(mergeRoster([[]]).length, 0, "빈 배치에 대해서는 오류가 보고되지 않습니다.");
eq(mergeRoster([[{ name: "에이" }]]).length, 1, "누락된 별칭/메모/인용 필드도 처리 가능");
eq(mergeRoster([[{ note: "이름 없음" }]]).length, 0, "이름이 없는 항목은 삭제됩니다.");

/* ---------------- mergeCandidates / applyMerges ---------------- */

// 완전 매칭의 맹점: 두 블록은 이름이 다르고, 공통 키가 없으며, 기계적으로 두 사람으로 병합됩니다.
const twoLu = mergeRoster([
  [{ name: '육행원', aliases: [], note: "얇고 높은 광대뼈.", quotes: ['q1'] }],
  [{ name: '육', aliases: [], note: "눈썹뼈에 흉터가 있습니다.", quotes: ['q2'] }],
  [{ name: '심지유', aliases: [], note: "두 개의 머리띠.", quotes: [] }],
]);
eq(twoLu.length, 3, "공통 키 없이는 합병이 없습니다. 이것이 후보 메커니즘이 통과해야 하는 구멍입니다.");
const cands = mergeCandidates(twoLu);
eq(cands.length, 1, "이름 포함 관계는 후보로 표시됩니다.");
ok(cands[0].reason.includes('⊂'), "이유있는 후보자");
ok(
  [cands[0].a, cands[0].b].includes('육행원') && [cands[0].a, cands[0].b].includes('육'),
  "후보자는 올바른 두 사람을 지적합니다.",
);

// 별칭도 후보입니다
eq(
  mergeCandidates([
    { name: '주 노인', aliases: ["뱃사공"], notes: [], quotes: [] },
    { name: "나루터의 뱃사공", aliases: [], notes: [], quotes: [] },
  ]).length,
  1,
  "별칭의 포함 관계도 후보로 간주됩니다.",
);

// 라틴 문자의 짧은 쪽은 3자 이상이어야 합니다. 그렇지 않으면 노이즈가 너무 많아집니다. CJK 단일 문자에는 많은 정보가 있습니다.
eq(
  mergeCandidates([
    { name: 'Al', aliases: [], notes: [], quotes: [] },
    { name: 'Alexander', aliases: [], notes: [], quotes: [] },
  ]).length,
  0,
  "라틴 문자는 후보로 간주되지 않습니다.",
);
eq(
  mergeCandidates([
    { name: 'Ish', aliases: [], notes: [], quotes: [] },
    { name: 'ishmael', aliases: [], notes: [], quotes: [] },
  ]).length,
  1,
  "후보자는 세 개의 라틴 문자로 시작하며 대소문자를 구분합니다.",
);
eq(mergeCandidates([twoLu[0]]).length, 0, "1인은 후보자를 생성하지 않습니다.");

// 검토 결과 구현
const applied = applyMerges(twoLu, [{ keep: '육행원', absorb: ['육'] }]);
eq(applied.length, 2, "병합 이후 한 명 감소");
const luMerged = applied.find((c) => c.name === '육행원');
ok(luMerged.aliases.includes('육'), "흡수된 이름은 별칭이 된다");
eq(luMerged.notes.length, 2, "흡수된 메모가 병합되었습니다.");
eq(luMerged.quotes.length, 2, "흡수된 따옴표가 병합됨");
eq(mergeCandidates(applied).length, 0, "병합 이후에 후보자가 삭제됨");

// Keep은 별칭을 사용하여 위치를 지정할 수도 있습니다.
const viaAlias = applyMerges(
  [
    { name: '주 노인', aliases: ["노인"], notes: ['a'], quotes: [] },
    { name: "뱃사공", aliases: [], notes: ['b'], quotes: [] },
  ],
  [{ keep: "노인", absorb: ["뱃사공"] }],
);
eq(viaAlias.length, 1, "별칭을 사용하여 위치 유지");
eq(viaAlias[0].name, '주 노인', "정식 이름은 변경되지 않습니다.");
eq(viaAlias[0].notes.length, 2, "메모는 양면에 있습니다.");

// 이를 찾지 못한 사람은 오류를 보고해야 합니다. 조용히 건너뛰면 호출자가 병합가 성공했다고 생각하게 됩니다.
throws(() => applyMerges(twoLu, [{ keep: "존재하지 않는다", absorb: ['육'] }]), /찾을 수 없/, "keep을 찾을 수 없으면 오류를 보고합니다.");
throws(() => applyMerges(twoLu, [{ keep: '육행원', absorb: ["존재하지 않는다"] }]), /찾을 수 없/, "Absorb를 찾을 수 없으며 오류가 보고됩니다.");
// 실수하기 전에 입력을 오염시키지 마십시오. 부분적으로 성공했지만 나중에 찾을 수 없다는 것을 알게 된 사람들은 입력을 그대로 유지해야 합니다.
const pristine = JSON.stringify(twoLu);
throws(
  () => applyMerges(twoLu, [{ keep: '육행원', absorb: ['육'] }, { keep: "존재하지 않는다", absorb: ['심지유'] }]),
  /찾을 수 없/,
  "부분적인 성공 및 실패 후에도 오류가 보고됩니다.",
);
eq(JSON.stringify(twoLu), pristine, "오류가 발생한 후에는 입력 매개변수가 변경되지 않습니다.");
eq(JSON.stringify(mergeRoster([[{ name: "에이", aliases: [], note: 'a', quotes: [] }]])),
  JSON.stringify(applyMerges(mergeRoster([[{ name: "에이", aliases: [], note: 'a', quotes: [] }]]), [])),
  "빈 병합은 작동하지 않습니다.");
// 흡수가 유지를 가리키는 것은 잘못된 것이 아닙니다. 두 키는 오랫동안 같은 사람이었습니다.
eq(
  applyMerges([{ name: "에이", aliases: ["샤오지아"], notes: [], quotes: [] }], [{ keep: "에이", absorb: ["샤오지아"] }]).length,
  1,
  "Absorb는 이미 동일인일 경우 오류를 보고하지 않습니다.",
);

/* ---------------- seedFromOutline (윤곽선은 캐릭터의 업스트림입니다) ----------------*/

{
  // 실제 아웃라인 샘플을 고정 장치로 사용하십시오. 이 기능의 계약은 "novel-outline의 출력을 먹는다"는 것입니다.
  // 가짜 윤곽선을 핀치하여 실제 필드 모양을 감지할 수 없습니다. 참신한 예술과 소설 대본에 대한 자체 테스트
  // 동일한 파일을 읽고 동일한 창고에서 업스트림 샘플을 공유하는 것이 확립된 관행입니다.
  const outlinePath = join(here, '..', 'references', 'test-fixtures', 'upstream', '나루터-outline.json');
  const outline = JSON.parse(readFileSync(outlinePath, 'utf8'));
  const seeded = seedFromOutline(outline);

  ok(seeded.characters.length === outline.characters.length, "시드에 의해 생성된 문자 수는 개요와 일치합니다.");
  ok(seeded.source === outline.source, "소스는 개요에서 상속됩니다.");
  ok(seeded.summary === '', "요약은 비워두세요. 원본 텍스트를 읽은 후에만 쓸 수 있습니다.");

  // 배치 매핑: 개요 결정의 중요성, 이 레이어는 재정의되지 않습니다.
  ok(TIER_TO_IMPORTANCE.lead === 'protagonist', 'lead → protagonist');
  ok(TIER_TO_IMPORTANCE.support === 'supporting', 'support → supporting');
  ok(TIER_TO_IMPORTANCE.functional === 'minor', 'functional → minor');
  for (const c of seeded.characters) {
    const src = outline.characters.find((x) => x.id === c.id);
    ok(c.importance === TIER_TO_IMPORTANCE[src.tier], `${c.name} 비닝 사진의 개요 매핑`);
  }

  // 사실을 옮겨라
  const first = seeded.characters[0];
  ok(first.id === outline.characters[0].id, "문자 코드가 개요에서 이동되었습니다.");
  ok(first.name === outline.characters[0].name, "이름이 개요에서 이동되었습니다.");
  ok(first.persona.arc === outline.characters[0].arc, "특수캐릭터의 개요가 작성되었으니 그냥 사용하세요");
  ok(first.seedNote.includes(outline.characters[0].role), "SeedNote는 모델이 주인공 그룹을 세분화할 수 있도록 윤곽선 위치 지정 기능을 제공합니다.");
  ok(first.seedNote.includes('C01'), "SeedNote는 역할 코드를 제공합니다");

  // 스테이 디자인
  ok(first.aliases.length === 0, "별칭을 비워 두세요. 개요에는 없으므로 알아내려면 원본 텍스트를 읽어야 합니다.");
  ok(first.oneLiner === '', "한 문장을 비워두세요");
  ok(first.image.prompt === '' && first.voice.prompt === '', "이미지와 음색 프롬프트를 비워두세요");
  ok(first.persona.appearance === '' && first.persona.evidence.length === 0, "모양 및 인용은 비워 두세요.");

  // 스켈레톤은 완성된 제품이 아닙니다. 직접 확인하면 필연적으로 누락된 필드가 보고됩니다. 이는 예상된 동작이며 아트/스크립트의 시드와 일치합니다.
  const problems = validateCast(seeded.characters, null);
  ok(problems.length > 0, "씨앗의 결과물은 완제품이 아닌 뼈대입니다. 직접 확인하면 누락된 필드가 보고됩니다.");

  // 빈 윤곽선은 폭발하지 않습니다.
  ok(seedFromOutline({}).characters.length === 0, "빈 윤곽선은 빈 등장인물표를 반환하고 예외를 발생시키지 않습니다.");
  ok(seedFromOutline(null).source === '', "null 역시 터지지 않아");
  // 계층이 없거나 알 수 없는 경우 충돌 대신 안전한 중간 수준을 제공합니다.
  ok(seedFromOutline({ characters: [{ name: "장산" }] }).characters[0].importance === 'supporting',
    "계층이 누락되면 예외를 발생시키거나 가장 높은 계층을 제공하지 않고 지원으로 돌아갑니다.");
}

/* ---------------- assembleCast ---------------- */

const asm = assembleCast(
  [
    { name: 'A', importance: 'supporting' },
    { name: 'B', importance: 'protagonist' },
    { name: 'C', importance: 'major' },
    { name: 'D', importance: 'major' },
  ],
  { source: "책", lang: 'ko', summary: "요약" },
);
eq(asm.source, "책", "책 제목으로 모으기");
eq(asm.lang, 'ko', "언어로 조립하다");
eq(asm.summary, "요약", "요약으로 정리하다");
eq(asm.characters.map((c) => c.name).join(''), 'BCDA', "중요도에 따라 정렬하고 동일한 파일에 들어오는 순서를 유지합니다.");
ok(!('ui' in asm), "UI가 없으면 이 키가 기록되지 않습니다.");

// 재생 순서대로 동일한 파일이 있어야 합니다. CLI는 슬러그 사전 순서에 따라 파일 이름별로 카드를 읽고 순서를 사용하여 이를 수정합니다.
const byFilename = [
  { name: '주 노인', importance: 'major' },      // 파일 이름 먼저
  { name: '심지유', importance: 'protagonist' },
  { name: '육행원', importance: 'major' },     // 하지만 주노인보다 역할이 무거워요
];
const ordered = assembleCast(byFilename, { source: 'x', order: ['심지유', '육행원', '주 노인'] });
eq(ordered.characters.map((c) => c.name).join('→'), '심지유→육행원→주 노인', "같은 단계에서는 역할의 순서가 정해져 있습니다.");
eq(
  assembleCast(byFilename, { source: 'x' }).characters.map((c) => c.name).join('→'),
  '심지유→주 노인→육행원',
  "들어오는 순서는 순서가 지정되지 않은 경우에만 반환됩니다. 이는 정확히 수정될 파일 이름 순서입니다.",
);
// 순서에 없는 이름은 동일한 파일의 끝에 배치되며 오류가 보고되지 않습니다.
eq(
  assembleCast(byFilename, { source: 'x', order: ['심지유', '육행원'] }).characters.map((c) => c.name).join('→'),
  '심지유→육행원→주 노인',
  "order는 누락된 이름을 동일한 파일의 끝에 배치합니다.",
);
ok('ui' in assembleCast([{ name: 'A' }], { source: 'x', ui: { copy: 'Copier' } }), "UI 번역이 있으면 가져오세요.");
eq(
  assembleCast([{ name: 'X', importance: 'sidekick' }, { name: 'B', importance: 'protagonist' }], { source: 'x' })
    .characters[0].name,
  'B',
  "중요: 범위를 벗어난 항목은 충돌하는 대신 마지막 순위가 됩니다.",
);

/* ---------------- slug ---------------- */

eq(slug('호 영감'), '호-영감', "원래 중국 이름은 유지입니다.");
eq(slug('a/b:c*d'), 'a-b-c-d', "경로 위험한 문자가 대체됩니다.");
eq(slug('  x  '), 'x', "양쪽 끝의 공백이 제거됩니다.");
eq(slug(''), 'character', "공허한 이름 뒤에는 비밀이 있다");

/* ---------------- validateCast ---------------- */

eq(validateCast(CAST, SOURCE).length, 0, "자체 포함된 샘플이 모든 검증을 통과했습니다.");
ok(validateCast([], SOURCE).length > 0, "빈 캐스트 오류");

const clone = () => JSON.parse(JSON.stringify(CAST));
const hits = (cast, keyword) => validateCast(cast, SOURCE).filter((p) => p.includes(keyword)).length;

// 이 네 가지 범주는 모델이 실제로 저지른 실수이며, 각 범주를 파악해야 합니다.
let bad = clone();
bad[0].persona.evidence[0] = 'She was nineteen years old.';
ok(hits(bad, '원문 그대로의 구절') > 0, "의역된 인용문을 잡아보세요");

bad = clone();
bad[0].image.prompt = `${bad[0].name}, ${bad[0].image.prompt}`;
ok(hits(bad, '인물 이름') > 0, "그림 프롬프트 단어에 있는 사람의 이름을 파악하세요.");

bad = clone();
bad[0].image.promptLocal = `${bad[0].aliases[0]}설정 다이어그램`;
ok(hits(bad, '인물 이름') > 0, "현지 언어 그림 프롬프트 단어에서 별칭을 포착하세요.");

bad = clone();
bad[0].image.sheet = `${bad[0].name}, a model sheet`;
ok(hits(bad, '인물 이름') > 0, "설정 그림의 프롬프트 단어에 있는 사람의 이름을 파악하세요.");

bad = clone();
bad[0].voice.timbre = 'warm husky alto';
ok(validateCast(bad, SOURCE, 'ko').some((p) => p.includes('한국어여야')), "중국어로 적혀있지만 영어로 되어있는 필드를 캡쳐하세요");
// 기본 언어(ko)에서도 영어로 쓴 사람용 필드는 걸린다
ok(hits(bad, '한국어여야') > 0, 'ko 기본: 한국어여야 할 필드를 영어로 쓰면 걸린다');

bad = clone();
bad[0].image.sheet = "인물 설정화 설명";
ok(hits(bad, '반드시 영어') > 0, "영어로 되어 있지만 한자가 포함된 필드를 캡처합니다.");

bad = clone();
bad[0].importance = 'sidekick';
ok(hits(bad, 'importance') > 0, "범위를 벗어난 중요도 열거형 잡기");

bad = clone();
delete bad[0].image.sheet;
ok(hits(bad, 'image.sheet') > 0, "누락된 설정 지도 프롬프트 단어를 잡아보세요");

bad = clone();
delete bad[0].persona;
ok(hits(bad, 'persona') > 0, "사라진 인물을 잡아라");

// 원문이 없는 경우에는 아예 실패하는 것이 아니라 축어검증을 건너뛰는 것이 좋습니다.
eq(validateCast(CAST, null).length, 0, "원문이 제공되지 않은 경우 인용 확인 건너뛰기");

/* ---------------- render ---------------- */

const md = renderMarkdown(CAST, '나루터');
ok(md.includes('# 나루터 — 등장인물표'), "Markdown에는 제목이 있습니다. (기본 ko)");
for (const c of CAST) ok(md.includes(`## ${c.name}`), `마크다운에는 다음이 포함됩니다. ${c.name}`);
ok(md.includes('캐릭터 설정화 프롬프트'), "Markdown에는 설정 다이어그램 프롬프트 단어가 포함되어 있습니다(ko).");
ok(md.includes(`등장인물 ${CAST.length}명: ${CAST.map((c) => c.name).join(', ')}`), 'ko Markdown 인물 목록은 반각 쉼표·콜론');
{
  const withAka = CAST.find((c) => c.aliases.length);
  ok(md.includes(`## ${withAka.name} (${withAka.aliases.join(', ')})`), 'ko Markdown 별명 괄호는 반각');
}
ok(md.includes('- **성별**: '), 'ko Markdown 항목은 반각 콜론');
const mdKorean = renderMarkdown(CAST, '나루터', '', 'ko');
ok(mdKorean.includes('# 나루터 — 등장인물표'), "--lang ko 마크다운 제목이 여전히 중국어로 되어 있습니다.");
ok(mdKorean.includes('설정화'), "--lang ko Markdown에는 설정 다이어그램 프롬프트 단어가 포함되어 있습니다.");
ok(mdKorean.includes('- **성별**:'), "한국어 Markdown은 여전히 전각 콜론을 사용합니다.");
ok(renderMarkdown(CAST, 'Ferry', '', 'en').includes('# Ferry — Cast'), "마크다운은 언어 매개변수를 따릅니다.");

const html = renderHtml(CAST, '나루터');
ok(html.startsWith('<!doctype html>'), "HTML은 완전한 문서이다");
// 3열 작업대: 상단 열 + 왼쪽 열 문자 목록 + 메인 영역 한 번에 한 문자
eq((html.match(/class="char[ "]/g) || []).length, CAST.length, `주요 지역은 ${CAST.length} 역할`);
eq((html.match(/class="rost[ "]/g) || []).length, CAST.length, `왼쪽 열에 나열됨 ${CAST.length} 역할`);
eq((html.match(/class="char on"/g) || []).length, 1, "기본적으로 첫 번째 역할만 확장됩니다.");
eq((html.match(/class="rost on"/g) || []).length, 1, "왼쪽 열의 첫 번째 항목이 기본적으로 선택됩니다.");
// 음색 프롬프트 단어는 산문이 아닌 간결해야 합니다. 음성 디자인 엔진은 매개변수 밀도를 사용합니다.
// 산문은 매개변수를 희석합니다(생산 시 실제 측정은 500단어 산문과 230단어 매개변수 문자열을 비교한 것으로, 후자가 분명히 더 좋습니다).
{
  ok(CAST.every((c) => c.voice.prompt.length <= 400), "샘플 음색 프롬프트는 모두 400자 이내입니다.");
  const wordy = clone();
  wordy[0].voice.prompt = 'A young female voice, nineteen years old. '.repeat(12);
  ok(
    validateCast(wordy, SOURCE).some((x) => x.includes('400자를 초과')),
    "산문으로 작성된 톤 프롬프트 단어가 차단되었습니다.",
  );
  const edge = clone();
  edge[0].voice.prompt = 'x'.repeat(400);
  ok(
    !validateCast(edge, SOURCE).some((x) => x.includes('400자를 초과')),
    "정확히 400자는 차단되지 않습니다. 상한은 다음과 같습니다.",
  );
}

// 음을 찾아내십시오.
// 라인이 입력되면 일부 TTS 엔진은 이를 읽을 콘텐츠로 처리합니다(이는 프로덕션에서 수행되었습니다).
{
  for (const q of ["\"규칙은 규칙이다\"", "\"규칙은 규칙이다\"", '"rules are rules"', '“rules are rules”']) {
    const bad = clone();
    bad[0].voice.prompt += ` menace hidden inside ${q}`;
    ok(
      validateCast(bad, SOURCE).some((x) => x.includes('따옴표로 묶인 대사')),
      `음색 프롬프트 단어의 따옴표가 차단되었습니다(${q.slice(0, 2)}）`,
    );
  }
  const ok1 = clone();
  ok1[0].voice.prompt += ' Consonants land softly, vowels stay open.';
  eq(validateCast(ok1, SOURCE).length, 0, "일반 음색 설명이 정확함");
  const ok2 = clone();
  ok2[0].voice.prompt += ' A dry "k" sound.';
  eq(validateCast(ok2, SOURCE).length, 0, "따옴표 안의 한두 글자만 한 줄로 계산되지 않습니다.");
}


// 다른 중국어 산문이 제공되면 사용자는 이를 잘못 복사하게 됩니다. 이것이 이 수정의 근본 원인입니다.
{
  const html = renderHtml(CAST, { source: '나루터' }, '', 'ko');
  ok(!html.includes("톤 프롬프트 단어(중국어"), "보고서에는 더 이상 중국어 음색 프롬프트 단어가 없습니다.");
  ok(html.includes('음색 프롬프트 · TTS 엔진에는 이것을'), "음색 프롬프트 단어의 라벨은 그 목적을 나타냅니다.");
  ok(html.includes('이미지 프롬프트 · 이미지 모델에는 이것을'), "그림 프롬프트 단어의 라벨은 목적을 나타냅니다.");
  const iEn = html.indexOf('이미지 프롬프트 · 이미지 모델에는 이것을');
  const iLocal = html.indexOf('이미지 프롬프트(한국어 대조)');
  // 기본 언어(ko) 에서도 같은 규칙
  const koHtml = renderHtml(CAST, '나루터');
  ok(!koHtml.includes('음색 프롬프트(한국어'), 'ko 보고서에도 로컬 음색 프롬프트는 없다');
  ok(koHtml.includes('음색 프롬프트 · TTS 엔진에는 이것을'), 'ko 음색 프롬프트 라벨에 용도 표시');
  const kEn = koHtml.indexOf('이미지 프롬프트 · 이미지 모델에는 이것을');
  const kLocal = koHtml.indexOf('이미지 프롬프트(한국어 대조)');
  ok(kEn >= 0 && kLocal >= 0 && kEn < kLocal, 'ko: 기계용 이미지 프롬프트가 한국어 대조보다 앞');
  ok(CAST.every((c) => !('promptLocal' in (c.voice ?? {}))), "샘플 음성에는 PromptLocal이 없습니다.");
}

// 1인당 복사 버튼 6개: 사진 내보내기 EN/설정 사진/역전/중국어 비교 + 톤(엔진에 공급하는 사람만) + JSON 전체

// 중국어 산문을 하나 더 넣으면 사람들이 그것을 잘못 복사하게 될 뿐입니다. 이것은 제작상의 실제 실수입니다(사용자가 중국어 비교 내용을 TTS에 입력했습니다).
// 일치하려면 class="copy 접두사를 사용하세요. 전체 JSON은 class="copy wide"입니다.
eq((html.match(/class="copy[ "]/g) || []).length, CAST.length * 6, "각 프롬프트 단어에는 복사 버튼이 있습니다.");
eq((html.match(/class="copy wide"/g) || []).length, CAST.length, "각 역할에 대한 전체 JSON 버튼");
ok(html.includes('id="q"'), "상단바에 검색창이 있어요");
// 검색은 이름, 별칭, ID 및 특성을 포함해야 하는 data-hay를 기반으로 합니다. 이는 레이블에 나와 있는 내용입니다.
for (const c of CAST) {
  const m = html.match(new RegExp(`data-hay="([^"]*)"[^>]*>[\\s\\S]{0,400}?${c.name}`));
  ok(html.includes(`data-hay=`), "검색 색인이 포함된 명단");
}
const hay = [...html.matchAll(/data-hay="([^"]*)"/g)].map((m) => m[1]).join(' ');
for (const c of CAST) {
  ok(hay.includes(c.name), `검색 색인에는 다음이 포함됩니다. ${c.name}`);
  if (c.persona.identity) ok(hay.includes(c.persona.identity.slice(0, 6)), `검색 색인에는 다음이 포함됩니다. ${c.name} 정체성`);
  for (const tr of c.persona.personality) ok(hay.includes(tr), `검색 색인에는 "${tr}」`);
}
ok(html.includes('<blockquote>'), "원문범위를 사용하여 블록 인용");
// 반각/전각 × 추론/추론의 네 가지 쓰기 방법을 모두 인식해야 합니다.
for (const marker of ['（추정）', '(inferred)', '（inferred）', '(추정)', '(추정)', '（추정）']) {
  const t = clone();
  t[0].persona.appearance = "얇은 몸" + marker + '。';
  ok(renderHtml(t, 'x').includes('class="inf"'), `추론된 태그 ${marker} 강조 표시됨`);
}
ok(html.includes('prefers-reduced-motion'), "존중 감소 애니메이션");
ok(html.includes('@media print'), "인쇄 가능");
// 독립형: 외부 요청을 가질 수 없습니다.
ok(!/<script\s+src=/.test(html), "HTML은 외부 스크립트를 참조하지 않습니다.");
ok(!/<link\s/.test(html), "HTML은 외부 스타일을 참조하지 않습니다.");
// 역검증: 위의 두 가지 정규 규칙 자체는 실제로 무언가를 포착해야 합니다. 그렇지 않으면 항상 참인 잘못된 테스트가 됩니다.
ok(/<script\s+src=/.test('<script src="x.js">'), "외부 스크립트 감지 규칙성이 유효합니다.");
ok(/<link\s/.test('<link rel="stylesheet">'), "외부 스타일 감지 정규 표현식이 유효합니다.");
ok(!/@import|url\(https?:/.test(html), "CSS는 외부 리소스를 가져오지 않습니다.");

// 세 개의 뷰가 없는 경우 공백 대신 자리 표시자가 있어야 합니다.
ok(renderHtml(CAST, 'x').includes('plate-empty'), "사진이 누락된 경우 자리 표시자 표시");
const withShot = clone();
withShot[0].sheetImage = 'images/x.png';
const shotHtml = renderHtml(withShot, 'x');
ok(shotHtml.includes('<img src="images/x.png"'), "주요 영역 내장 설정 다이어그램");
ok(shotHtml.includes("background-image:url('images/x.png')"), "왼쪽 열의 축소판은 동일한 그림의 조각을 사용합니다.");

// XSS: 역할 데이터는 모델에 의해 생성되며 HTML에 직접 철자를 입력할 수 없습니다.
const evil = clone();
evil[0].name = '<img src=x onerror=alert(1)>';
const evilHtml = renderHtml(evil, 'x');
ok(!evilHtml.includes('<img src=x onerror'), "역할 필드의 HTML이 이스케이프되었습니다.");

// 줄거리 요약
const DOC = JSON.parse(readFileSync(join(examples, '나루터-cast.json'), 'utf8'));
ok(DOC.summary && DOC.summary.trim(), "샘플 테이프 요약");
ok(renderHtml(CAST, '나루터', DOC.summary).includes('class="synopsis'), "HTML 상단 렌더링 요약");
ok(!renderHtml(CAST, '나루터', '').includes('class="synopsis'), "요약이 없을 때 빈 쉘을 남겨두지 마십시오");
ok(renderMarkdown(CAST, '나루터', DOC.summary).includes('## 줄거리 요약'), "Markdown에는 요약도 함께 제공됩니다(ko)");
ok(renderMarkdown(CAST, '나루터', DOC.summary, 'ko').includes('## 줄거리 요약'), "한국어 Markdown에는 초록도 있습니다");
ok(renderHtml(CAST, '나루터', '<b>x</b>').includes('&lt;b&gt;'), "스니펫의 HTML이 이스케이프되었습니다.");
// 초록의 기본값은 세 줄 + 페이드입니다. 클릭하여 펼치세요.
const synHtml = renderHtml(CAST, '나루터', DOC.summary);
ok(synHtml.includes('class="synopsis syn-clamp"'), "초록은 기본적으로 축소되어 있습니다.");
ok(/\.syn-clamp p\{[^}]*-webkit-line-clamp:3/.test(synHtml), "초록은 최대 3줄까지 가능합니다");
ok(/\.syn-clamp p\{[^}]*mask-image:linear-gradient/.test(synHtml), "접힌 요약의 하단이 희미해짐");
ok(synHtml.includes('class="syn-more"'), "확장 입구가 있습니다");
ok(/syn\.classList\.remove\('syn-clamp'\)/.test(synHtml), "모두 펼치려면 클릭하세요.");
ok(/scrollHeight <= body\.clientHeight/.test(synHtml), "초록이 너무 짧아서 접을 수 없는 경우 확장 항목이 표시되지 않습니다.");

/* ---------------- JSON 내보내기 ---------------- */

// 내보낸 모양은 Cast.json입니다. 편집 후에는 직접 피드백하여 렌더링해야 합니다.
const expHtml = renderHtml(CAST, '나루터', DOC.summary, 'ko', null);
ok(expHtml.includes('class="expo"'), "상단바에 내보내기 버튼이 있습니다");
ok(expHtml.includes('<script type="application/json" id="cast-data">'), "데이터가 보고서에 포함되어 있습니다.");
ok(expHtml.includes('data-name="나루터-cast.json"'), "다운로드 파일 이름은 책 제목 뒤에 표시됩니다.");

const embedded = expHtml.match(/<script type="application\/json" id="cast-data">([\s\S]*?)<\/script>/)[1];
const round = JSON.parse(embedded.replace(/\\u003c/g, '<'));
eq(round.source, '나루터', "책 제목으로 내보내기");
eq(round.lang, 'ko', "언어로 내보내기");
eq(round.summary, DOC.summary, "간략하게 요약해서 수출하다");
eq(round.characters.length, CAST.length, "모든 역할로 내보내기");
eq(JSON.stringify(round.characters), JSON.stringify(CAST), "캐릭터 카드는 그대로 내보내지며, 필드가 손실되지 않습니다.");
eq(validateCast(round.characters, SOURCE, 'ko').length, 0, "내보낸 데이터는 검증 및 통과를 위해 직접 피드백될 수 있습니다.");

// ⚠️ 텍스트의 단일 </script로 인해 데이터 블록이 미리 잘릴 수 있습니다.
const xss = clone();
xss[0].persona.appearance = "그는 말했다</script><script>alert(1)</script>";
const xssHtml = renderHtml(xss, 'x', '');
const xssData = xssHtml.match(/<script type="application\/json" id="cast-data">([\s\S]*?)<\/script>/)[1];
ok(!xssData.includes('</script'), "데이터 블록의 </script는 이스케이프 처리되어 잘릴 수 없습니다.");
ok(JSON.parse(xssData.replace(/\\u003c/g, '<')).characters[0].persona.appearance.includes('</script>'), "이스케이프되었지만 콘텐츠는 손실되지 않았습니다.");

// UI가 없으면 내보내기에 빈 필드가 추가되지 않도록 이 키를 쓰지 마세요.
ok(!('ui' in JSON.parse(renderHtml(CAST, 'x', '').match(/id="cast-data">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<'))), "UI 번역 없이 이 키를 쓰지 마세요");
ok('ui' in JSON.parse(renderHtml(CAST, 'x', '', 'fr', { copy: 'Copier' }).match(/id="cast-data">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<')), "UI 번역이 있으면 가져오세요.");

/* ---------------- 관계도 ---------------- */

// 별칭이 연결되어 있어야 합니다(주 떠는 것을 "늙은이"라고 합니다). 같은 쌍의 사람들은 한쪽만 연결됩니다. 초상화 없이 사람을 가리키는 것은 매달린 것으로 간주됩니다.
const G = buildGraph([
  { name: 'A', aliases: [], persona: { relationships: [{ name: "B의 별명", relation: 'r1' }] } },
  { name: 'B', aliases: ["B의 별명"], persona: { relationships: [{ name: 'A', relation: 'r2' }] } },
  { name: 'C', aliases: [], persona: { relationships: [{ name: "그런 사람은 없어요", relation: 'r3' }] } },
]);
eq(G.edges.length, 1, "같은 쌍의 사람이 한쪽에만 연결되어 있음");
eq(G.edges[0].notes.length, 2, "양방향이 유지됩니다.");
eq(G.dangling, 1, "초상화가 없는 캐릭터를 가리키는 것은 매달린 것으로 간주됩니다.");
eq(
  buildGraph([{ name: 'A', aliases: [], persona: { relationships: [{ name: 'A', relation: 'x' }] } }]).edges.length,
  0,
  "직접 연결하지 마세요",
);
ok(buildGraph([{ name: 'A', aliases: [], persona: {} }]).edges.length === 0, "관계 없음, 폭발 없음");

const graphHtml = renderHtml(CAST, '나루터');
ok(graphHtml.includes('class="graph'), "상호작용의 견해가 있다");
ok(graphHtml.includes('class="gtoggle"'), "왼쪽 열에 지도 입구가 있습니다");
// 상단 표시줄의 검색 아이콘도 svg이므로 .graph-canvas 내부 아이콘에 고정되어야 합니다. 그렇지 않으면 테스트가 외로워질 것입니다.
const canvas = graphHtml.match(/<div class="graph-canvas">\s*<svg viewBox="0 0 (\d+) (\d+)"/);
ok(canvas, "지도는 인라인 SVG이며 라이브러리를 참조하지 않습니다.");
eq(canvas[1], canvas[2], "캔버스는 정사각형이다");
ok(Number(canvas[1]) >= 480, "이름에 걸맞게 캔버스가 크다");
eq((graphHtml.match(/class="gnode[ "]/g) || []).length, CAST.length, `지도에는 ${CAST.length} 노드`);
const CAST_EDGES = buildGraph(CAST).edges;
ok(CAST_EDGES.length > 0, "예제에서 관계를 찾을 수 있습니다.");
eq((graphHtml.match(/class="gedge"/g) || []).length, CAST_EDGES.length, "끈의 수는 변의 수와 같습니다.");
eq((graphHtml.match(/class="grow"/g) || []).length, CAST_EDGES.length, "관계 테이블은 간선 수와 일치합니다.");
ok(CAST_EDGES.every((e) => e.a <= e.b), "에지 엔드포인트가 정렬되어 있으며 방향은 중복 제거에 영향을 주지 않습니다.");
// 노드를 클릭할 때 해당 캐릭터로 이동할 수 있으려면 .rost와 동일한 데이터 대상 세트를 사용합니다.
for (const c of CAST) ok(graphHtml.includes(`data-node="${c.name}" data-target="p-${slug(c.name)}"`), `${c.name} 노드가 점프할 수 있음`);
ok(graphHtml.includes('.main.gmode .char{display:none}'), "지도와 캐릭터 세부정보는 상호 배타적입니다.");

eq((graphHtml.match(/class="glabel"/g) || []).length, CAST_EDGES.length, "각 문자열에는 관계 라벨이 있습니다.");
ok(graphHtml.includes('class="glabtoggle'), "관계라벨에는 메인 스위치가 있습니다");
ok(/class="graph labels"/.test(graphHtml), `${CAST_EDGES.length} 기본적으로 관계 라벨이 표시되어 있습니다.`);
ok(/<text class="glabel"[^>]*>[^<]+<title>/.test(graphHtml), "짧은 레이블은 문자열에 있고, 전체 텍스트는 제목에 있습니다.");
ok(graphHtml.includes('.glabel{display:none'), "관계 라벨을 끄면 그려지지 않습니다.");
ok(graphHtml.includes('.glabel.hot{display:block'), "꺼져 있으면 마우스를 올려도 표시됩니다.");
ok(/\.glabel\{[^}]*pointer-events:none/.test(graphHtml), "관계 라벨 노드의 마우스를 차단하지 마세요.");
ok(/\.glabel\{[^}]*paint-order:stroke/.test(graphHtml), "관계 라벨에는 뒷면이 있어서 문자열 위에 배치해도 명확하게 읽을 수 있습니다.");
// 긴 관계는 끊어야 합니다. 그렇지 않으면 하나의 문자열에서 전체 문장이 흐려집니다.
const longRel = clone();
longRel[0].persona.relationships = [{ name: longRel[1].name, relation: "서로를돕지만의심은거두지않는관계" }];
// 상대도 클리어됩니다. 그렇지 않으면 이쪽에 두 개의 진술이 있을 것이며 레이블은 더 짧습니다.
longRel[1].persona.relationships = [];
const longHtml = renderHtml(longRel, 'x');
ok(longHtml.includes("서로를돕지만…"), "6자를 초과하면 잘립니다.");
ok(longHtml.includes(" · 서로를돕지만의심은거두지않는관계</title>"), "잘렸지만 전체 텍스트는 여전히 제목에 있습니다.");
// 가장자리가 너무 많으면 기본적으로 닫힙니다.
const many = Array.from({ length: 8 }, (_, i) => {
  const c = clone()[0];
  c.name = `역할${i}`;
  c.aliases = [];
  c.persona = { ...c.persona, relationships: Array.from({ length: 8 }, (_, j) => ({ name: `역할${j}`, relation: 'r' })) };
  return c;
});
ok(!/class="graph labels"/.test(renderHtml(many, 'x')), "면이 너무 많으면 기본적으로 관계 라벨이 표시되지 않습니다.");
ok(/@media print\{[\s\S]*\.graph\{display:block!important/.test(graphHtml), "인쇄할 때도 지도가 나타납니다.");
// 주인공 노드가 표시되어야 합니다.
eq((graphHtml.match(/class="gnode lead"/g) || []).length, CAST.filter((c) => c.importance === 'protagonist').length, "주인공 노드는 별도로 표시됩니다.");

// 레이아웃 뼈대
const css = renderHtml(CAST, 'x');
ok(/\.shell\{[^}]*grid-template-columns:var\(--side-w\)/.test(css), "왼쪽 열 + 메인 영역 2열 뼈대");
ok(/\.upper\{[^}]*grid-template-columns:minmax\(0,1fr\) 500px/.test(css), "주요 영역은 콘텐츠 + 정보 카드의 두 열로 구분됩니다.");
ok(/\.prompts\{[^}]*grid-template-columns:1fr 1fr/.test(css), "프롬프트 단어는 왼쪽과 오른쪽의 두 그룹으로 나뉩니다.");
ok(css.includes('.char{display:none}'), "기본적으로 선택한 문자만 표시됩니다.");
ok(/\.main\{[^}]*max-width:1500px/.test(css), "주요 영역의 최대 너비 1500px");
// 스프라이트를 사용하여 축소판을 자르고 그림의 왼쪽 열을 설정합니다. 그림을 왼쪽 열의 약 34%인 16:9로 설정하고 1/0.34�294%로 확대하고 왼쪽 상단을 정렬합니다.
ok(/\.rost-thumb\{[^}]*background-size:294% auto/.test(css), "썸네일은 왼쪽 열을 294% 자릅니다.");
ok(/\.rost-thumb\{[^}]*no-repeat left top/.test(css), "썸네일이 왼쪽 상단에 정렬됨");
ok(!/\.rost-thumb img/.test(css), "img를 사용하면 썸네일이 더 이상 늘어나지 않습니다.");
// 화면에서 한 번에 한 문자씩 인쇄할 때 완전히 확장되어야 합니다. 그렇지 않으면 인쇄할 때 문자가 하나만 있게 됩니다.
ok(/@media print\{[\s\S]*\.char\{display:block!important/.test(css), "인쇄 시 모든 문자 확장");
ok(/@media print\{[\s\S]*\.pr p\{display:block!important/.test(css), "인쇄 시 모든 프롬프트 단어 확장");

/* ----------------다국어----------------*/

const en = renderHtml(CAST, 'Ferry', 'A misty river crossing.', 'en');

ok(en.includes('lang="en"'), "en 보고된 HTML 언어가 정확함");
ok(en.includes('Synopsis') && !en.includes('줄거리 요약'), "en 인터페이스는 영어로되어 있습니다");
ok(en.includes('>Voice<'), "ko 사운드 카드 제목 번역됨");
ok(en.includes('Search characters'), "en에 대한 검색창 자리 표시자가 번역되었습니다.");
ok(en.includes('Cast · by prominence'), "en의 캐릭터 목록 제목이 번역되었습니다.");
ok(/Appearance|Temperament/.test(en), "en의 초상화 섹션 제목이 번역되었습니다.");
ok(en.includes('>Lead<'), "en 의 중요도 태그가 번역되었습니다.");
ok(en.includes('>Copy<'), "en의 복사 버튼이 번역되었습니다.");

const fr = renderHtml(CAST, 'Bac', '', 'fr');
ok(fr.includes('lang="fr"'), "알 수 없는 언어 코드가 여전히 html lang에 기록되어 있습니다.");
ok(fr.includes('Synopsis') || !fr.includes('줄거리 요약'), "알 수 없는 언어 코드에 대한 영어 인터페이스 뼈대");
eq(strings('ko').synopsis, '줄거리 요약', 'strings(ko)');
eq(strings('nope').synopsis, strings('en').synopsis, "문자열 알 수 없는 코드 반환 en");
for (const l of ['ko', 'ko', 'en', 'ja']) ok(SUPPORTED_UI_LANGS.includes(l), `내장 ${l} 인터페이스`);

// 한국어 내장 + 기본값
eq(strings().synopsis, '줄거리 요약', 'strings() 기본값은 ko');
eq(strings('ko').importance.protagonist, '주인공', 'strings(ko) importance');
ok(!needsUiTranslation('ko'), 'ko 는 내장이라 ui 번역 불필요');
const ko = renderHtml(CAST, '나루터', DOC.summary);
ok(ko.includes('<html lang="ko">'), '기본 렌더는 <html lang="ko">');
ok(ko.includes('줄거리 요약') && !ko.includes('>Synopsis<'), 'ko 화면은 한국어');
ok(ko.includes('등장인물 · 비중순'), 'ko 인물 목록 제목');
ok(ko.includes('인물, 특징, 신분 검색'), 'ko 검색창 placeholder');
ok(ko.includes('>관계도<') || ko.includes('<span>관계도</span>'), 'ko 관계도 라벨');
ok(ko.includes('>복사<'), 'ko 복사 버튼');
ok(ko.includes('>목소리<'), 'ko 목소리 카드 제목');
ok(/--sans:"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"/.test(ko), 'ko 본문 글꼴이 한글 글꼴부터');
ok(/--serif:"AppleMyungjo","Noto Serif KR"/.test(ko), 'ko 명조 글꼴이 한글 글꼴부터');
eq(JSON.parse(ko.match(/id="cast-data">([\s\S]*?)<\/script>/)[1].replace(/\\u003c/g, '<')).lang, 'ko', 'ko 내보내기 lang');

ok(en.includes('<html lang="en">') && en.includes('Cast · by prominence') && !en.includes('줄거리 요약'), '--lang en 여전히 영어 화면');

// 일본어 내장
const ja = renderHtml(CAST, '渡し場', 'あらすじの本文', 'ja');
ok(ja.includes('lang="ja"'), "ja가 보고한 html lang이 정확합니다.");
ok(ja.includes('あらすじ') && ja.includes(">主役<"), "ja 인터페이스는 일본어입니다.");
ok(ja.includes("登場人物 · 出番順"), "ja의 캐릭터 목록 제목이 번역되었습니다.");
ok(ja.includes('検索'), "ja의 검색창 자리표시자가 번역되었습니다.");

// 모든 언어: UI 오버레이 메커니즘
ok(needsUiTranslation('fr'), "fr에는 UI 번역이 필요합니다");
ok(!needsUiTranslation('ja'), "ja가 내장되어 있어 UI 번역이 필요하지 않습니다.");
const frUi = { synopsis: 'Résumé', groups: { voice: 'Voix' }, copy: 'Copier' };
const frHtml = renderHtml(CAST, 'Bac', 'Un matin de brume.', 'fr', frUi);
ok(frHtml.includes('Résumé'), "UI 재정의가 적용됩니다.");
ok(frHtml.includes('Voix'), "UI 중첩 키 재정의가 적용됩니다.");
ok(frHtml.includes('>Copier<'), "UI 오버레이 버튼 복사");
eq(strings('fr', frUi).groups.persona, 'Profile', "발견된 키는 영어로 반환됩니다.");
eq(strings('fr', frUi).persona.gender, 'Gender', "발견되지 않은 중첩 키도 포함됩니다.");
// 더티 UI는 렌더링을 중단할 수 없습니다.
for (const junk of [null, 'x', 42, [], { groups: 'not-an-object' }, { docTitle: 'nope' }]) {
  ok(renderHtml(CAST, 'x', '', 'fr', junk).startsWith('<!doctype html>'), `더러운 UI ${JSON.stringify(junk)} 접히지 않음`);
}
// 템플릿은 번역 가능한 모든 키를 포함해야 합니다.
const tpl = uiTemplate();
for (const k of ['kicker', 'synopsis', 'groups', 'persona', 'image', 'voice', 'importance', 'copy']) {
  ok(k in tpl, `UI 템플릿에는 다음이 포함됩니다. ${k}`);
}
ok(!('docTitle' in tpl), "ui-template에 함수 템플릿이 포함되어 있지 않습니다.");

// 확인을 위한 언어 규칙은 lang을 따릅니다.
const enCast = clone();
for (const c of enCast) {
  c.voice.timbre = 'warm husky alto';
  c.voice.pitch = 'low';
  c.voice.pace = 'slow and deliberate';
  c.voice.accent = 'neutral';
  c.voice.emotion = 'weary';
  c.voice.referenceHint = 'like a night-shift radio host';
}
ok(
  validateCast(enCast, SOURCE, 'en').filter((p) => p.includes('여야 합니다')).length === 0,
  "lang=en인 경우 영어 음성 필드가 유효합니다.",
);
ok(
  validateCast(enCast, SOURCE, 'ko').filter((p) => p.includes('한국어여야')).length > 0,
  "lang=ko인 경우 영어 음성 필드 위반",
);
ok(
  validateCast(CAST, SOURCE, 'en').filter((p) => p.includes('영어여야')).length > 0,
  "lang=en일 때 중국어 음성 필드 위반",
);
// ko: 영어 사람용 필드는 위반(기본값·명시 둘 다), 한국어 사람용 필드는 통과
ok(
  validateCast(enCast, SOURCE, 'ko').filter((p) => p.includes('한국어여야')).length > 0,
  'lang=ko 일 때 영어 voice 필드는 위반',
);
ok(
  validateCast(enCast, SOURCE).filter((p) => p.includes('한국어여야')).length > 0,
  '기본 lang(ko) 에서도 영어 voice 필드는 위반',
);
const koCast = clone();
for (const c of koCast) {
  c.oneLiner = '나루터에서 사십 년 동안 배를 몬 늙은 뱃사공.';
  c.voice.timbre = '쉰 듯 낮게 깔리는 남성 중저음';
  c.voice.pitch = '낮음';
  c.voice.pace = '느리고, 말끝을 길게 끈다';
  c.voice.accent = '남부 강변 마을 억양';
  c.voice.emotion = '지쳤지만 담담함';
  c.voice.referenceHint = '같은 나루터에서 사십 년 동안 "배 떠나요"를 외친 사람';
}
eq(validateCast(koCast, SOURCE, 'ko').length, 0, 'lang=ko 일 때 한국어 voice 필드는 통과');
eq(validateCast(koCast, SOURCE).length, 0, '기본 lang 에서 한국어 voice 필드는 통과');
ok(
  validateCast(koCast, SOURCE, 'en').filter((p) => p.includes('영어여야')).length > 0,
  'lang=en 일 때 한국어 voice 필드는 위반',
);
{
  const kana = clone();
  kana[0].voice.timbre = 'しわがれた低い声';
  ok(validateCast(kana, SOURCE, 'ko').some((p) => p.includes('일본어 가나')), 'lang=ko 일 때 가나가 섞이면 위반');
}
// 기계 필드는 lang의 영향을 받지 않으며 항상 영어여야 합니다.
const cjkMachine = clone();
cjkMachine[0].image.prompt = "그림을 위한 한국어 설명";
for (const l of ['ko', 'ko', 'en', 'fr']) {
  ok(
    validateCast(cjkMachine, SOURCE, l).filter((p) => p.includes('반드시 영어')).length > 0,
    `lang=${l} image.prompt가 여전히 영어여야 하는 경우`,
  );
}

/* ----------------캐릭터 설정 사진(왼쪽 흉상+오른쪽 3뷰, 원피스)----------------*/

ok(CAST.every((c) => c.image.sheet && c.image.sheet.trim()), "예: 각 문자에는 설정 다이어그램 프롬프트 단어가 있습니다.");
// 왼쪽 및 오른쪽 열과 비율은 프롬프트 단어에 단단히 작성되어야 합니다. 그렇지 않으면 모델이 자유롭게 플레이할 수 있습니다.
ok(CAST.every((c) => /LEFT ZONE/.test(c.image.sheet)), "프롬프트 단어는 왼쪽 열에 밑줄을 긋습니다.");

ok(CAST.every((c) => /about 34% of the canvas width/.test(c.image.sheet)), "왼쪽 열의 비율은 34%로 고정됩니다.");
// 16:9 및 3영역 레이아웃
ok(CAST.every((c) => /16:9/.test(c.image.sheet)), "캔버스에 그림 16:9");
ok(CAST.every((c) => /RIGHT-TOP ZONE/.test(c.image.sheet)), "오른쪽 상단은 3개 뷰 영역입니다.");
ok(CAST.every((c) => /RIGHT-BOTTOM ZONE/.test(c.image.sheet)), "오른쪽 하단이 디테일 영역입니다.");
ok(CAST.every((c) => /thin hairline rules/.test(c.image.sheet)), "세 영역을 구분하는 얇은 선이 있습니다.");
// 비율은 이 레이아웃에서 가장 취약한 측면입니다. 문자는 세부 사항을 압축하기 위해 평면화됩니다.
ok(CAST.every((c) => /PROPORTIONS ARE CRITICAL/.test(c.image.sheet)), "비율 강조");
ok(
  CAST.every((c) => /no stretching, squashing or foreshortening/.test(c.image.sheet)),
  "문자를 늘리거나 뭉개는 행위는 허용되지 않습니다.",
);
ok(
  CAST.every((c) => /the detail studies give way, not the figures/.test(c.image.sheet)),
  "공간이 충분하지 않으면 세부적인 부분은 뒤로 밀고 캐릭터만 남겨두세요.",
);
ok(
  CAST.every((c) => /continue them in a narrow vertical column down the right-hand edge/.test(c.image.sheet)),
  "세부 사항에 들어갈 수 없으면 오른쪽으로 확장할 수 있습니다.",
);

// 동일한 캐릭터 배치에 대한 프롬프트 단어는 동일할 수 없습니다. 모델이 동일한 템플릿을 사용하는 경우 연령과 성별이 비슷한 두 캐릭터가 동일한 사람으로 표시됩니다(문제 #9).
eq(validateCast(CAST, SOURCE, 'ko').length, 0, "예시에 나오는 네 글자의 프롬프트 단어는 실수로 막히지 않을 만큼 서로 다릅니다.");
{
  const dup = clone();
  dup[1].image.prompt = dup[0].image.prompt;
  ok(
    validateCast(dup, SOURCE, 'ko').some((x) => x.includes('이미지 프롬프트 중복도')),
    "두 캐릭터의 그리기 프롬프트 단어가 완전히 동일하면 오류가 보고됩니다.",
  );
}
{
  // 옷의 연령과 색상만 변경하세요. 이것이 바로 실제 상황입니다. 개별 설명이 너무 짧고 나머지는 샘플일 뿐입니다.
  const near = clone();
  near[1].image.prompt = near[0].image.prompt
    .replace(/nineteen-year-old/g, 'twenty-two-year-old')
    .replace(/navy-blue/g, 'dark green');
  ok(
    validateCast(near, SOURCE, 'ko').some((x) => x.includes('이미지 프롬프트 중복도')),
    "사진 메시지에서 단어 몇 개만 변경해도 여전히 차단됩니다.",
  );
}
{
  const dupVoice = clone();
  dupVoice[1].voice.prompt = dupVoice[0].voice.prompt;
  ok(
    validateCast(dupVoice, SOURCE, 'ko').some((x) => x.includes('음색 프롬프트 중복도')),
    "두 문자의 음색 프롬프트 단어가 동일하면 오류가 보고됩니다.",
  );
}
{
  // image.sheet 의도적으로 확인하지 않음: 3부분 레이아웃 사양은 큰 고정 텍스트이며 실제 문자 간에 63% 중복이 있습니다.
  const dupSheet = clone();
  dupSheet[1].image.sheet = dupSheet[0].image.sheet;
  ok(
    !validateCast(dupSheet, SOURCE, 'ko').some((x) => x.includes('중복도')),
    "image.sheet는 또한 오류를 보고하지 않습니다. 고정 레이아웃 텍스트의 비율이 너무 높으며 게이트를 설정하면 실수로 인해 필연적으로 차단됩니다.",
  );
}
{
  // 매우 짧은 프롬프트 단어는 결정에 참여하지 않습니다. 그렇지 않으면 빈 필드가 서로 잘못 연결됩니다.
  const tiny = clone();
  tiny[0].image.prompt = 'a man';
  tiny[1].image.prompt = 'a man';
  ok(
    !validateCast(tiny, SOURCE, 'ko').some((x) => x.includes('이미지 프롬프트 중복도')),
    "단어 수가 너무 적은 프롬프트 단어는 유사성 결정에 포함되지 않습니다.",
  );
}

/* ---------------- 사실주의 ----------------*/


ok(
  CAST.every((c) => !/photorealistic|3d render|\banime\b/i.test(c.image.negativePrompt)),
  "negativePrompt는 스타일 단어를 그릴 수밖에 없습니다. 사진을 게시할 때 선택한 것일 수도 있습니다.",
);
ok(
  CAST.every((c) => /plastic or waxy skin|poreless doll face/i.test(c.image.negativePrompt)),
  "부정적인 프롬프트가 \"true\" 대신 \"false\"를 금지하도록 변경됩니다.",
);
// 그림의 스타일은 그림이 만들어지는 순간 결정된다. 프롬프트 단어를 쓰면 그 때 선택한 스타일과 충돌하게 됩니다.
for (const k of [
  /flat vector cartoon/i,
  /semi-?realistic/i,
  /painterly/i,
  /\bphotoreal/i,
  /\banime style/i,
]) {
  ok(
    CAST.every((c) => !k.test(`${c.image.sheet} ${c.image.prompt} ${c.image.tags.join(' ')}`)),
    `팁: 단어에 그림 스타일을 쓰지 마세요.${k.source}`,
  );
}
// 설정 맵은 극 전체에 대한 공통 참조이며 특정 상황에 고정되면 극의 일부만 포함합니다. 문장의 시작 부분에 형식을 배치했으며,
// 행사 태그는 화면 정보를 추가하지 않고 "이번에만 착용하세요"라는 약속만 추가합니다.
for (const k of [/평상복/, /관복/, /casual wear/i, /court dress/i]) {
  ok(
    CAST.every((c) => !k.test(`${c.image.sheet} ${c.image.prompt} ${c.image.promptLocal ?? ''}`)),
    `프롬프트 단어에는 행사 태그가 포함되지 않습니다.${k.source}`,
  );
}
// "상상력"은 이 설정과 실제 역사 사이의 관계를 말하며, 그림에는 대응되는 부분이 없습니다.
// `(inferred)`와 마찬가지로 설정 자체가 아니라 설정에 관한 것입니다.
for (const k of [/가상의 왕조/, /어느 왕조/, /\bfictional\b/i, /alternate history/i]) {
  ok(
    CAST.every((c) => !k.test(`${c.image.sheet} ${c.image.prompt} ${c.image.promptLocal ?? ''}`)),
    `프롬프트 단어에 설정된 메타 정보를 쓰지 마십시오:${k.source}`,
  );
}
// 프롬프트 단어는 이 사람에게 고유한 내용으로 작성되었습니다. 이는 모든 그림 스타일에 유효합니다.
for (const [k, label] of [
  [/asymmetric/i, "비대칭"],
  [/flyaway hair strands/i, "부서진 머리카락과 부서진 윤곽"],
]) {
  ok(CAST.every((c) => k.test(c.image.sheet)), `설정 다이어그램 프롬프트 단어에 다음이 포함됩니다.${label}`);
}
// 분할 조명: 왼쪽 열에는 볼륨이 필요하고 오른쪽에는 평면 조명이 필요합니다. 병합는 문장이 되고 전역 조명은 쓸모가 없습니다.
ok(
  CAST.every((c) => /LIGHTING IN THE LEFT ZONE ONLY/.test(c.image.sheet)),
  "왼쪽 열에 방향성 조명만 사용",
);
ok(
  CAST.every((c) => /LIGHTING IN THE RIGHT ZONES: flat even orthographic/.test(c.image.sheet)),
  "오른쪽을 편평하고 직각으로 유지하세요.",
);
ok(
  CAST.every((c) => /ambient occlusion/i.test(c.image.sheet)),
  "왼쪽 열에는 주변 폐색이 있습니다.",
);
ok(CAST.every((c) => /bust portrait/i.test(c.image.sheet)), "왼쪽 기둥은 흉상입니다.");
// 기본적으로 모델은 어깨를 잘라내고 아래쪽 가장자리를 둥글게 만들고 페이드하게 만듭니다. 이는 명시적으로 비활성화해야 합니다.
ok(
  CAST.every((c) => /BOTH SHOULDERS ARE FULLY VISIBLE/.test(c.image.sheet)),
  "왼쪽 기둥은 어깨가 온전해야 합니다.",
);
ok(
  CAST.every((c) => /do not fade, vignette or round off the bottom edge/.test(c.image.sheet)),
  "왼쪽 열에서 아래쪽 둥근 모서리가 페이드되는 것을 비활성화합니다.",
);
ok(CAST.every((c) => /three FULL-BODY views/i.test(c.image.sheet)), "오른쪽 상단은 입체적인 모습입니다");
// 두 열의 얼굴은 동일 인물로 그려야 합니다. 그렇지 않으면 한 사진에 두 가지 표정이 나타납니다.
ok(
  CAST.every((c) => /must match the bust portrait/i.test(c.image.sheet)),
  "3면 얼굴 요구 사항은 흉상과 일치합니다.",
);
// "빈칸 남겨두기"는 이전 버전에서 사용되었던 방법으로 폐기되었습니다. 프롬프트 단어에 더 이상 표시되지 않습니다.
ok(
  CAST.every((c) => !/left completely blank|NO eyes|NO facial features/i.test(c.image.sheet)),
  "프롬프트 단어에 공백이 남아 있지 않아야 합니다.",
);

const withSheet = clone();
withSheet[0].sheetImage = 'images/x-sheet.png';
const sheetHtml = renderHtml(withSheet, 'x');
ok(sheetHtml.includes('images/x-sheet.png'), "설정 맵이 내장되어 있습니다.");
eq((sheetHtml.match(/class="plate zoom"/g) || []).length, 1, "캐릭터 당 하나의 인쇄 시트만 있습니다.");

ok(sheetHtml.includes('class="lightbox"'), '이미지 확대 창');
ok(/data-src="images\/x-sheet\.png"/.test(sheetHtml), '확대 창에서 이미지 경로를 사용함');
ok(/class="copy-img" data-img="images\/x-sheet\.png"/.test(sheetHtml), "사진에 복사버튼이 있어요");
ok(sheetHtml.includes('ClipboardItem'), '이미지를 클립보드에 복사함');
ok(/blob\.type !== 'image\/png'/.test(sheetHtml), "PNG가 아닌 파일을 먼저 변환 - Safari는 이미지/png만 인식합니다.");

console.log(`✓ 자체 테스트 ${passed}개 모두 통과`);
