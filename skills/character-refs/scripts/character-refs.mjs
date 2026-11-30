#!/usr/bin/env node
// character-refs — 캐릭터 레퍼런스 이미지: 확인을 마친 정면 전신 한 장을 뿌리로, 단계별로 이미지를 더해 간다.
// 의존성 없음, node >= 18에서 바로 실행. 이미지 생성은 models.mjs 어댑터, 나머지는 모두 결정적.

import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ANCHOR, DEFAULT_LOOK, DEFAULT_TIER, DETAIL_SLOTS, SOURCES, VIEWS, allViews, anchorUsable, assetFromIntake, buildPrompt, confirmTable, current,
  human, intakeProblems, padDisplay, recordVersion, resolveLayers, resolveRefs, skinBand, staleCodes, staleReasons, staleText, viewsOfTier,
} from './core.mjs';
import { BUILTIN, fmt, uiFor, uiTemplate } from './i18n.mjs';
import { DEFAULT_LOOK_ID, LOOKS, findLook, lookName, lookProblems, lookSnapshot } from './looks.mjs';
import { flattenAlpha } from './png.mjs';
import { CONFIG_PATH, configMissing, generate, loadConfig, maskConfig, modelKind, saveConfig } from './models.mjs';

const readJson = (p) => JSON.parse(readFileSync(resolve(p), 'utf8'));

/** --look 的值：先当预设名（写实 / realistic / 动漫 / anime …），不是预设再当 JSON 文件路径。 */
export function resolveLookArg(arg) {
  if (arg == null) return lookSnapshot(findLook(DEFAULT_LOOK_ID));
  const preset = findLook(arg);
  if (preset) return lookSnapshot(preset);
  if (!existsSync(resolve(arg))) throw new Error(`「${arg}」라는 화풍 프리셋도, 그런 파일도 없습니다. 사용 가능한 프리셋: ${LOOKS.map((l) => `${l.label.ko} / ${l.id}`).join(', ')}`);
  const look = readJson(arg);
  const probs = lookProblems(look);
  if (probs.length) throw new Error(`화풍 파일 ${arg}에 문제가 있습니다:\n${probs.join('\n')}`);
  return { id: look.id ?? 'custom', ...look };
}
const writeJson = (p, x) => writeFileSync(resolve(p), JSON.stringify(x, null, 2) + '\n', 'utf8');
function flag(rest, name, fallback = null) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] && !rest[i + 1].startsWith('--') ? rest[i + 1] : fallback;
}
const posArgs = (rest) => rest.filter((a, i) => !a.startsWith('--') && !(i > 0 && rest[i - 1].startsWith('--') && !['--no-confirm'].includes(rest[i - 1])));
export const safeName = (s) => String(s).trim().replace(/[\s/\\:*?"<>|·]+/g, '-').replace(/^-+|-+$/g, '') || 'character';

/* ------------------------------------------------------------------ */
/* 一次性输入的模板                                                       */
/* ------------------------------------------------------------------ */
export const INTAKE_TEMPLATE = {
  _说明: [
    '사용자가 캐릭터를 한 번에 설명하면, 당신(모델)이 아래 각 필드로 나눠 넣습니다. 빠진 것은 알아서 채우고 source를 사실대로 표시합니다: stated 원문 / inferred 추론 / default 기본값.',
    'lang은 확인표와 리포트의 언어입니다. 사용자가 쓰는 언어로 채웁니다(ko / zh / en / ja 내장. 그 밖의 언어는 먼저 ui-template <lang>을 실행해 번역한 뒤 ui 필드에 넣기).',
    'en은 이미지 프롬프트에 들어가며 항상 영어입니다. 캐릭터 이름, 화풍 단어, (inferred) 같은 표시는 쓰지 않습니다. text는 사람이 읽는 설명으로, lang에 지정한 언어로 씁니다.',
    '나이, 성별, 시대를 추론할 수 없으면 사용자에게 물어보세요. 이 세 가지만은 지어내면 안 됩니다.',
    'build / skin / backCue는 생략할 수 있습니다. 피부는 나이에 맞춰 기본값을 주고, 뒷모습은 헤어스타일과 의상으로 조합합니다.',
    '세부 컷(최대 8개) 고르는 법: 사용자가 지목한 것이 우선(source: stated). 지목이 없으면 이 캐릭터를 가장 잘 알아볼 수 있는 곳(액세서리, 허리에 찬 물건, 특이한 신발……)을 고릅니다.',
    '정말 특별한 것이 없으면 기본 슬롯 hair / neck / sleeve / feet로 채웁니다. 이 넷은 실측으로 안정적인 부위입니다.',
    '기본 슬롯 밖은 slot: custom을 쓰고 id(영문 소문자)와 part(hair / neck / hands / waist / body / feet)를 따로 적습니다. 사용자 세부에는 「미검증」 표시가 붙습니다.',
    '얼굴의 특징(안경, 흉터, 점)은 세부 컷을 뽑지 않습니다. face에 쓰면 정면 얼굴 클로즈업에서 잘 보입니다. 사용자가 얼굴 클로즈업을 콕 집어 요청하면 이 설명을 전하세요.',
    '세부에는 그 부위 자체만 씁니다(예: the tip of one of her long black braids, tied with faded red string). close-up, 클로즈업 같은 구도 단어는 쓰지 않습니다. 구도는 스크립트가 부위에 맞춰 붙입니다.',
    '세부에 나오는 것은 반드시 외모나 의상에 이미 적혀 있어야 합니다. 세부는 어떤 클로즈업을 찍을지만 정하고, 캐릭터에 새 물건을 더하지 않습니다.',
    '다 쓰면 intake-check를 실행하고, 출력된 확인표를 사용자에게 보여 준 뒤 확인을 받고 new를 실행합니다.',
  ],
  name: '캐릭터 이름(파일 이름과 리포트에만 쓰고 프롬프트에는 넣지 않음)',
  lang: 'ko',
  source: '출처, 생략 가능',
  identity: { age: 19, gender: 'female', en: 'A slender nineteen-year-old Korean young woman, a student in 1930s Gyeongseong (colonial-era Seoul)', text: '19세 여학생, 1930년대 경성', source: 'stated' },
  face: { en: 'Oval face with soft rounded cheeks, large dark wary eyes, straight fine eyebrows, thin lips', text: '갸름한 달걀형 얼굴……', source: 'stated' },
  hair: { en: 'Centre-parted black hair in one long braid down her back', text: '가르마를 탄 검은 머리, 길게 땋아 내린 한 갈래 머리', source: 'stated' },
  outfit: {
    id: 'default', label: '평상복',
    top: { en: 'a white cotton jeogori-style blouse with a plain white collar, slightly faded at the cuffs', text: '흰 무명 저고리풍 블라우스, 흰 깃', source: 'inferred' },
    bottom: { en: 'a black mid-calf pleated skirt, white socks and black leather Mary Jane shoes', text: '검정 종아리 길이 주름치마, 흰 양말, 검정 구두', source: 'inferred' },
    details: [
      { slot: 'hair', en: 'the tip of her long black braid, tied with a faded red daenggi ribbon', text: '땋은 머리 끝의 빛바랜 붉은 댕기', source: 'stated' },
      { slot: 'neck', en: 'the plain white collar and the single top button of her white cotton blouse', text: '흰 깃과 맨 위 단추 하나', source: 'inferred' },
      { slot: 'sleeve', en: 'the white cotton cuff, faded and slightly frayed at the edge', text: '빨아서 낡은 소맷부리', source: 'inferred' },
      { slot: 'feet', en: 'black leather Mary Jane shoes with a single strap and white cotton socks', text: '끈 하나짜리 검정 구두, 흰 면양말', source: 'inferred' },
    ],
  },
};

/* ------------------------------------------------------------------ */
/* 出图                                                                  */
/* ------------------------------------------------------------------ */
async function genViews(assetPath, viewIds, opts) {
  const cfg = loadConfig();
  const miss = configMissing(cfg);
  if (miss.length) throw new Error(`초기 설정이 끝나지 않았습니다. 빠진 항목: ${miss.join(', ')}. 먼저 config를 실행하세요(SKILL.md Step 0 참고)`);
  const dir = dirname(resolve(assetPath));
  const asset = readJson(assetPath);
  const oid = opts.outfit;
  const outfit = asset.outfits[oid];
  if (!outfit) throw new Error(`의상 ${oid}이(가) 없습니다`);
  let failed = 0;
  for (const view of viewIds) {
    const isAnchor = view === ANCHOR;
    const model = opts.model ?? (isAnchor ? cfg.anchorModel : cfg.deriveModel);
    modelKind(model);
    if (!isAnchor) {
      const u = anchorUsable(asset, oid);
      if (!u.ok) throw new Error(u.why);
    }
    const pr = buildPrompt(asset, oid, view, outfit.look);
    const { refs, notes } = isAnchor ? { refs: [], notes: [] } : resolveRefs(asset, oid, pr);
    const seed = modelKind(model) === 'codex' ? null : (opts.seed ?? Math.floor(Math.random() * 2 ** 31));
    const t0 = Date.now();
    let buf;
    try {
      buf = await generate(model, { text: pr.text, negative: pr.negative, ratio: pr.ratio, refs: refs.map((r) => join(dir, r.file)), seed }, cfg);
    } catch (e) {
      failed++;
      console.error(`✗ ${view}: ${e.message}`);
      continue;
    }
    const flat = flattenAlpha(buf);
    if (flat.changed) { buf = flat.buf; notes.push('모델이 투명 배경으로 줘서 흰 배경으로 채움'); }
    const { version, buf: out } = recordVersion(asset, oid, view, {
      buf, model, seed, prompt: pr, refs, notes, confirmMode: cfg.confirmAnchor && !opts.noConfirm ? 'wait' : 'auto',
    });
    mkdirSync(join(dir, oid), { recursive: true });
    writeFileSync(join(dir, version.file), out);
    const ident = version.id;
    const g = version.gates;
    writeJson(assetPath, asset);   // 每出一张就落盘：中途断了也不丢
    const bad = g.filter((x) => !x.ok);
    console.log(`${bad.length ? '△' : '✓'} ${ident}  ${model}  ${Math.round((Date.now() - t0) / 1000)}s${bad.length ? `  게이트 불통과: ${bad.map((x) => `${x.label}(${x.detail})`).join('; ')}` : ''}${notes.length ? `  메모: ${notes.join('; ')}` : ''}`);
    if (isAnchor && version.confirmed === false && !(cfg.confirmAnchor && !opts.noConfirm)) console.log(`  앵커가 게이트를 통과하지 못해 자동 확인이 막혔습니다. 이미지를 본 뒤 confirm ${assetPath}를 실행하거나 앵커를 다시 뽑으세요`);
    if (isAnchor && cfg.confirmAnchor && !opts.noConfirm) console.log(`  앵커 확인 대기: 이미지를 본 뒤 confirm ${assetPath}${oid !== 'default' ? ` --outfit ${oid}` : ''}를 실행하세요`);
  }
  return failed;
}

/* ------------------------------------------------------------------ */
/* 检查                                                                  */
/* ------------------------------------------------------------------ */
export function checkReport(asset, oid) {
  const outfit = asset.outfits[oid];
  const lines = [];
  let problems = 0;
  const models = new Set();
  for (const [view, spec] of Object.entries(allViews(outfit))) {
    const cur = current(outfit, view);
    if (!cur) continue;
    models.add(cur.model);
    const bad = (cur.gates ?? []).filter((g) => !g.ok);
    const stale = staleReasons(asset, oid, view);
    problems += bad.length + (stale.length ? 1 : 0);
    const conf = view === ANCHOR ? (cur.confirmed === true ? ' · 확인됨' : cur.confirmed === 'auto' ? ' · 자동 확인' : ' · 확인 대기') : '';
    lines.push(`${bad.length || stale.length ? '✗' : '✓'} ${padDisplay(spec.label, 22)} v${cur.v} · ${cur.model}${conf}` +
      (bad.length ? `\n    게이트 불통과: ${bad.map((g) => `${g.label}(${g.detail})`).join('; ')}` : '') +
      (stale.length ? `\n    만료됨: ${stale.join('; ')}` : ''));
  }
  if (models.size > 1) lines.push(`메모: 이 세트는 ${[...models].join(' / ')}를 섞어 썼습니다. 일관성은 같은 앵커에서 나오므로 섞어 써도 되지만, 질감이 이어지는지 한 번 더 보세요`);
  return { text: lines.join('\n') || '(이 의상에는 아직 이미지가 없음)', problems };
}

/* ------------------------------------------------------------------ */
/* 报告                                                                  */
/* ------------------------------------------------------------------ */
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rel = (from, abs) => relative(from, abs).split(sep).join('/');

function outfitSection(asset, oid, assetDir, outDir, ui) {
  const outfit = asset.outfits[oid];
  const V = allViews(outfit);
  const label = (view) => (VIEWS[view] ? ui.views[view] : V[view]?.detail?.slot === 'custom' ? V[view].label : ui.slots[V[view]?.detail?.slot] ?? view);
  const src = (view) => {
    const cur = current(outfit, view);
    return cur ? rel(outDir, join(assetDir, cur.file)) : null;
  };
  const img = (view, cls = 'img') => {
    const s = src(view);
    const why = s ? staleCodes(asset, oid, view).map((c) => staleText(c, ui)) : [];
    return s ? `<img class="${cls}${why.length ? ' stale' : ''}" src="${esc(s)}" alt="${esc(label(view))}"${why.length ? ` title="${esc(`${ui.stStale}：${why.join('; ')}`)}"` : ''} loading="lazy">`
      : `<div class="${cls} miss">${esc(fmt(ui.notGenerated, { n: V[view]?.tier ?? '?' }))}</div>`;
  };
  const anchor = current(outfit, ANCHOR);
  const conf = !anchor ? ui.noAnchor : anchor.confirmed === true ? ui.anchorConfirmed : anchor.confirmed === 'auto' ? ui.anchorAuto : ui.anchorPending;
  const has = (t) => viewsOfTier(outfit, t).some((v) => current(outfit, v));
  const tierNow = [4, 3, 2, 1].find(has) ?? 0;
  const L = resolveLayers(asset, oid);
  const F = ui.fields;
  const tag = (f) => (f?.source && f.source !== 'stated' ? `<span class="src">${esc(ui.sources[f.source])}</span>` : '') +
    (f?.slot === 'custom' ? `<span class="src">${esc(ui.untested)}</span>` : '');
  const text = (f) => (f?.auto === 'skin' ? ui.defaultSkin[skinBand(L.identity.age)] : f?.auto === 'back' ? ui.defaultBack : human(f));
  const idLine = fmt(ui.identityLine, { text: human(L.identity), age: L.identity.age, gender: ui[L.identity.gender] ?? L.identity.gender });
  const rows = [[F.identity, L.identity, idLine], [F.face, L.face], [F.hair, L.hair], ...(L.build ? [[F.build, L.build]] : []), [F.top, L.top], [F.bottom, L.bottom],
    [F.skin, L.skin], [F.backCue, L.backCue], ...L.details.map((d) => [fmt(F.detail, { x: d.slot === 'custom' ? d.id : ui.slots[d.slot] }), d])];
  const desc = `<details class="desc"><summary>${esc(ui.descSummary)}</summary><dl>${rows.map(([k, f, t]) => `<dt>${esc(k)}</dt><dd>${esc(t ?? text(f))}${tag(f)}</dd>`).join('')}</dl></details>`;
  const gateLabel = (g, spec) => (g.id === 'white' ? (spec.kind === 'face' ? ui.gates.whiteFace : spec.kind === 'full' ? ui.gates.whiteFull : ui.gates.white)
    : fmt(ui.gates[g.id] ?? g.label, { x: spec.ratio }));
  const table = Object.entries(V).map(([view, spec]) => {
    const cur = current(outfit, view);
    const stale = cur ? staleCodes(asset, oid, view) : [];
    const bad = (cur?.gates ?? []).filter((g) => !g.ok);
    const state = !cur ? `<span class="dim">${esc(ui.stNone)}</span>` : stale.length ? `<span class="bad">${esc(ui.stStale)}</span> ${esc(stale.map((c) => staleText(c, ui)).join('; '))}`
      : bad.length ? `<span class="bad">${esc(ui.stGate)}</span> ${esc(bad.map((g) => gateLabel(g, spec)).join('; '))}` : '<span class="ok">✓</span>';
    return `<tr><td>${esc(label(view))}${spec.tested === false ? ` <span class="src">${esc(ui.untested)}</span>` : ''}</td><td>${spec.tier}</td><td>${cur ? `v${cur.v}` : ''}</td><td>${esc(cur?.model ?? '')}</td><td>${esc(cur?.seed ?? '')}</td><td class="mono">${esc(cur?.id ?? '')}</td><td>${state}</td></tr>`;
  }).join('');
  const models = new Set(Object.keys(V).map((v) => current(outfit, v)?.model).filter(Boolean));
  const notes = [
    anchor && anchor.confirmed !== true ? `<p class="warn">${esc(conf)}</p>` : '',
    models.size > 1 ? `<p class="note">${esc(fmt(ui.mixed, { x: [...models].join(' / ') }))}</p>` : '',
  ].join('');
  const details = viewsOfTier(outfit, 3);
  const look = ui.looks[outfit.look?.id] ?? lookName(outfit.look, ui.htmlLang.split('-')[0]);
  const sheet = tierNow <= 1
    ? `<div class="card1">${img(ANCHOR)}<div class="card1-info"><b>${esc(ui.tier1Only)}</b><p>${esc(conf)}</p>${desc}</div></div>`
    : `<div class="sheet"><div class="bust">${img('face-front')}</div><div class="right">
  <div class="turn">${['front-full', 'side-full', 'back-full'].map((v) => `<div class="full">${img(v)}<em>${esc(label(v))}</em></div>`).join('')}</div>
  <div class="details" style="--n:${Math.max(1, details.length)}">${details.map((v) => `<div class="cell">${img(v)}<em>${esc(label(v))}</em></div>`).join('')}</div>
</div></div>${desc}`;
  const extra = current(outfit, 'face-45') ? `<div class="extra">${img('face-45')}<span>${esc(ui.face45Extra)}</span></div>` : '';
  const T = ui.th;
  return `<section class="set"><h2>${esc(asset.name)} · ${esc(outfit.label)}<span>${esc(fmt(ui.tierN, { n: tierNow }))} · ${esc(conf)} · ${esc(fmt(ui.look, { x: look }))}</span></h2>
${notes}${sheet}
<details class="views"><summary>${esc(ui.allViews)}</summary><div class="vbody"><div class="tbl"><table><thead><tr><th>${esc(T.view)}</th><th>${esc(T.tier)}</th><th>${esc(T.version)}</th><th>${esc(T.model)}</th><th>${esc(T.seed)}</th><th>${esc(T.id)}</th><th>${esc(T.state)}</th></tr></thead><tbody>${table}</tbody></table></div>${extra}</div></details></section>`;
}

/**
 * 리포트 언어: --lang 우선, 없으면 첫 캐릭터의 lang, 둘 다 없으면 한국어.
 * 내장 언어가 아니면 완전한 ui가 필요: --ui로 넘긴 파일, 또는 에셋에 들어 있는 것.
 */
export function reportUi(items, { lang = null, ui = null } = {}) {
  const l = lang ?? items[0]?.asset.lang ?? 'ko';
  const custom = ui ?? items.find((it) => (it.asset.lang ?? 'ko') === l && it.asset.ui)?.asset.ui ?? null;
  return uiFor(l, custom);
}

/**
 * 글꼴 스택: 한국어 리포트는 한국어 글꼴을 맨 앞에, 그 밖의 언어는 원래 순서(중국어 글꼴 우선)에 한국어 글꼴을 뒤에 붙인다.
 * 한국어 글꼴을 중국어·일본어 리포트 앞에 두면 한자가 한국식 자형으로 그려지기 때문이다.
 */
const KO_FONTS = '"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"';
const CJK_FONTS = '"PingFang SC","Hiragino Sans","Hiragino Sans GB","Microsoft YaHei","Noto Sans CJK SC"';
export const fontStack = (htmlLang) => (/^ko\b/i.test(String(htmlLang))
  ? `system-ui,-apple-system,${KO_FONTS},${CJK_FONTS},sans-serif`
  : `system-ui,-apple-system,${CJK_FONTS},${KO_FONTS},sans-serif`);

export function renderHtml(items, outDir, opts = {}) {
  const ui = reportUi(items, opts);
  const font = fontStack(ui.htmlLang);
  // 有过期的图才显示图例：红框就是「过期」的标记
  const anyStale = items.some(({ asset }) => Object.entries(asset.outfits).some(([oid, o]) => Object.keys(allViews(o)).some((v) => staleCodes(asset, oid, v).length)));
  const body = items.map(({ asset, assetDir }) => Object.keys(asset.outfits).map((oid) => outfitSection(asset, oid, assetDir, outDir, ui)).join('\n')).join('\n');
  return `<!doctype html><html lang="${esc(ui.htmlLang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(ui.title)}</title><style>
:root{--bg:#f2f2ef;--ink:#1c1f22;--ink2:#5f666c;--rule:#d4d6d1;--card:#fff;--ok:#2f6b47;--bad:#a3342a;--warn:#9a6a12}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){--bg:#16181a;--ink:#e7e8e6;--ink2:#9ba2a8;--rule:#34383c;--card:#1f2225;--ok:#6fbf8f;--bad:#e7867c;--warn:#e0b25a}}
:root[data-theme=dark]{--bg:#16181a;--ink:#e7e8e6;--ink2:#9ba2a8;--rule:#34383c;--card:#1f2225;--ok:#6fbf8f;--bad:#e7867c;--warn:#e0b25a}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 ${font}}
main{max-width:1400px;margin:0 auto;padding:24px 16px 56px}
h1{font-size:20px;margin:0 0 4px}.lead{color:var(--ink2);margin:0 0 16px}
.seg{display:inline-flex;border:1px solid var(--rule);border-radius:4px;overflow:hidden;margin:0 0 24px}
.seg button{font:inherit;font-size:13px;padding:6px 14px;border:0;background:var(--card);color:var(--ink2);cursor:pointer}
.seg button.on{background:var(--ink);color:var(--bg)}.seg button:focus-visible{outline:2px solid var(--ok);outline-offset:-2px}
.set{margin:0 0 44px}.set h2{font-size:16px;margin:0 0 10px;display:flex;gap:12px;align-items:baseline;flex-wrap:wrap}.set h2 span{font-size:12px;font-weight:400;color:var(--ink2)}
.warn{color:var(--warn);font-size:12px;margin:-4px 0 8px}.note{color:var(--ink2);font-size:12px;margin:-4px 0 8px}
.sheet{aspect-ratio:16/9;display:grid;grid-template-columns:34% 1fr;background:#fff;border:1px solid #cfd1cc}
body:not(.with) .sheet{aspect-ratio:16/5.94}body:not(.with) .right{grid-template-rows:100%}body:not(.with) .turn{border-bottom:0}body:not(.with) .details{display:none}
.bust{border-right:1px solid #cfd1cc;overflow:hidden}.bust .img{width:100%;height:100%;object-fit:cover;object-position:top center;display:block}
.right{display:grid;grid-template-rows:66% 34%;min-height:0}
.turn{display:grid;grid-template-columns:repeat(3,1fr);border-bottom:1px solid #cfd1cc;min-height:0;padding:2% 2% 0}
.full,.cell{position:relative;min-height:0;display:flex;align-items:flex-end;justify-content:center;overflow:hidden}
.full .img{max-width:100%;max-height:100%;object-fit:contain;display:block}
.details{display:grid;grid-template-columns:repeat(var(--n),1fr);gap:1.2%;padding:1.2%;min-height:0}
.cell .img{width:100%;height:100%;object-fit:cover;display:block;border-radius:2px}
.full em,.cell em{position:absolute;top:3px;left:6px;font:500 11px/1 ${font};font-style:normal;color:#6f767b;background:#fffd;padding:2px 4px;border-radius:2px}
.miss{display:flex;align-items:center;justify-content:center;color:#8f969a;font-size:12px;width:100%;height:100%;min-height:80px;background:#f6f6f4;border:1px dashed #d9dbd6;border-radius:2px}
.stale{outline:3px solid var(--bad);outline-offset:-3px}
.legend{display:flex;gap:8px;align-items:center;color:var(--bad);font-size:12px;margin:-6px 0 16px}.legend i{flex:none;width:22px;height:14px;background:#fff;outline:3px solid var(--bad);outline-offset:-3px}
.card1{display:grid;grid-template-columns:minmax(0,320px) 1fr;gap:20px;background:var(--card);border:1px solid var(--rule);border-radius:4px;padding:14px}
@media(max-width:700px){.card1{grid-template-columns:1fr}}
.card1 .img{width:100%;display:block;background:#fff;border-radius:2px}.card1-info b{font-size:14px}.card1-info p{color:var(--ink2);margin:4px 0 10px}
.desc,.views{margin-top:10px;background:var(--card);border:1px solid var(--rule);border-radius:4px;padding:8px 12px}
.desc summary,.views summary{cursor:pointer;font-size:13px;color:var(--ink2)}
dl{display:grid;grid-template-columns:max-content 1fr;gap:4px 14px;margin:10px 0 4px}dt{color:var(--ink2)}dd{margin:0}
.src{margin-left:8px;font-size:11px;padding:0 5px;border:1px solid var(--warn);color:var(--warn);border-radius:2px}
table{border-collapse:collapse;width:100%;font-size:12px;margin-top:8px}th,td{text-align:left;padding:4px 8px;border-bottom:1px solid var(--rule);vertical-align:top}
.mono{font-family:ui-monospace,Menlo,monospace}.ok{color:var(--ok)}.bad{color:var(--bad)}.dim{color:var(--ink2)}
.vbody{display:flex;gap:16px;align-items:flex-start}.tbl{flex:1;min-width:0;overflow-x:auto}
.extra{flex:none;margin-top:8px;display:flex;flex-direction:column;gap:4px;align-items:center;max-width:230px;font-size:12px;color:var(--ink2);text-align:center}
.extra .img{height:180px;max-width:100%;object-fit:contain;border:1px solid var(--rule);border-radius:2px;background:#fff}
@media(max-width:700px){.vbody{flex-direction:column}.extra{align-self:center}}
img.img{cursor:zoom-in}.lb{position:fixed;inset:0;background:#000c;display:none;align-items:center;justify-content:center}.lb.on{display:flex}.lb img{max-width:94vw;max-height:94vh}
</style></head><body><main>
<h1>${esc(ui.title)}</h1>
<p class="lead">${esc(ui.lead)}</p>
${anyStale ? `<p class="legend"><i></i>${esc(ui.staleLegend)}</p>` : ''}
<div class="seg" role="group" aria-label="${esc(ui.layout)}"><button data-l="without" class="on">${esc(ui.without)}</button><button data-l="with">${esc(ui.with)}</button></div>
${body}
</main><div class="lb" id="lb"><img alt=""></div>
<script>
const K='characterRefsLayout';
function setL(l){document.body.classList.toggle('with',l==='with');document.querySelectorAll('.seg button').forEach(b=>b.classList.toggle('on',b.dataset.l===l));try{localStorage.setItem(K,l)}catch(e){}}
let s=null;try{s=localStorage.getItem(K)}catch(e){}setL(s||'without');
document.querySelectorAll('.seg button').forEach(b=>b.addEventListener('click',()=>setL(b.dataset.l)));
const lb=document.getElementById('lb');document.addEventListener('click',e=>{const i=e.target.closest('img.img');if(i){lb.querySelector('img').src=i.src;lb.classList.add('on')}else if(e.target.closest('#lb'))lb.classList.remove('on')});
document.addEventListener('keydown',e=>{if(e.key==='Escape')lb.classList.remove('on')});
</script></body></html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                   */
/* ------------------------------------------------------------------ */
const USAGE = `character-refs.mjs — 캐릭터 레퍼런스 이미지

  config [--show]                          초기 설정 / 설정 보기(설정은 skill 폴더의 config.local.json에 저장)
         [--model m]                       앵커와 파생 이미지 모두 m 사용(qwen / codex / openai / custom:<이름>)
         [--anchor-model m] [--derive-model m]   따로 설정
         [--confirm-anchor yes|no]         앵커를 뽑은 뒤 멈춰서 사람 확인을 기다릴지
         [--qwen-env-file 경로] [--qwen-url 주소] [--codex-bin 경로]
         [--openai-env-file 경로] [--openai-base-url 주소] [--openai-model 이름]
         [--custom 이름=명령템플릿]
  intake-template                          한 번에 받는 입력의 템플릿 출력(모델이 채움)
  intake-check <intake.json>               검사하고 확인표 출력. 문제가 있으면 exit 1
  new <intake.json> --out <폴더> [--look 화풍]   캐릭터 에셋 <폴더>/<캐릭터이름>/asset.json 생성
                                           화풍: 프리셋 이름(애니메이션 / anime / 실사 / realistic) 또는 사용자 look.json. 기본값 애니메이션
  looks                                    화풍 프리셋 목록
  look-template [프리셋]                   프리셋의 화풍 레이어 출력. 고친 뒤 파일로 저장해 --look으로 전달
  restyle <asset.json> --look 화풍 [--outfit id]   기존 캐릭터의 화풍 교체. 기존 이미지는 모두 만료 처리
  prompt <asset.json> <뷰> [--outfit id]   이 이미지의 프롬프트, 네거티브, 비율, 참고 이미지 출력
  gen <asset.json> [<뷰>... | --tier N]    이미지 생성. 뷰와 단계를 안 주면 기본 2단계(앵커, 얼굴 클로즈업, 측면, 뒷모습)를 채움
                                           이미 있는 뷰를 다시 뽑으면 새 버전(재생성)
      [--outfit id] [--model m] [--seed n] [--reason 텍스트] [--no-confirm]
  confirm <asset.json> [--outfit id]       앵커 확인
  check <asset.json> [--outfit id]         게이트와 만료 검사. 문제가 있으면 exit 1
  render <asset.json>... [--out report.html] [--lang 코드] [--ui ui.json]
                                           리포트 출력(기본은 세부 컷 숨김, 페이지에서 전환). 언어 기본값은 에셋의 lang
  ui-template <언어코드>                   내장 언어(ko / zh / en / ja) 밖의 화면 문구 뼈대. 번역해 intake의 ui에 넣음

뷰: front-full(앵커, 1단계) face-front side-full back-full(2단계)
    detail-hair detail-neck detail-sleeve detail-feet(3단계) face-45(4단계)`;

async function main(argv) {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === '-h' || cmd === '--help') { console.log(USAGE); return; }
  const oid = flag(rest, '--outfit', 'default');

  if (cmd === 'config') {
    const cfg = loadConfig();
    const set = (k, v) => { if (v !== null) cfg[k] = v; };
    const m = flag(rest, '--model');
    if (m) { modelKind(m); cfg.anchorModel = m; cfg.deriveModel = m; }
    for (const [f, k] of [['--anchor-model', 'anchorModel'], ['--derive-model', 'deriveModel']]) {
      const v = flag(rest, f);
      if (v) { modelKind(v); set(k, v); }
    }
    if (cfg.anchorModel && !cfg.deriveModel) cfg.deriveModel = cfg.anchorModel;   // 默认派生与主图同一个
    const ca = flag(rest, '--confirm-anchor');
    if (ca) {
      if (!['yes', 'no'].includes(ca)) throw new Error('--confirm-anchor는 yes / no만 가능합니다');
      cfg.confirmAnchor = ca === 'yes';
    }
    const qe = flag(rest, '--qwen-env-file'); if (qe) cfg.models.qwen.envFile = resolve(qe);
    const qu = flag(rest, '--qwen-url'); if (qu) cfg.models.qwen.url = qu;
    const cb = flag(rest, '--codex-bin'); if (cb) cfg.models.codex.bin = resolve(cb);
    const oe = flag(rest, '--openai-env-file'); if (oe) cfg.models.openai.envFile = resolve(oe);
    const ob = flag(rest, '--openai-base-url'); if (ob) cfg.models.openai.baseUrl = ob;
    const om = flag(rest, '--openai-model'); if (om) cfg.models.openai.model = om;
    const cu = flag(rest, '--custom');
    if (cu) {
      const i = cu.indexOf('=');
      if (i < 1) throw new Error('--custom은 이름=명령템플릿 형식으로 쓰세요');
      cfg.models.custom[cu.slice(0, i)] = { cmd: cu.slice(i + 1) };
    }
    if (rest.some((a) => a.startsWith('--') && a !== '--show')) saveConfig(cfg);
    console.log(JSON.stringify(maskConfig(cfg), null, 2));
    const miss = configMissing(cfg);
    console.log(miss.length ? `\n아직 빠진 항목: ${miss.join(', ')}` : `\n✓ 설정 완료(${CONFIG_PATH})`);
    return;
  }

  if (cmd === 'intake-template') { console.log(JSON.stringify(INTAKE_TEMPLATE, null, 2)); return; }
  if (cmd === 'ui-template') {
    const [lang] = posArgs(rest);
    if (!lang) throw new Error(`사용법: ui-template <언어코드>(내장 언어 ${BUILTIN.join(' / ')}는 번역할 필요 없음)`);
    console.log(JSON.stringify(uiTemplate(lang), null, 2));
    return;
  }
  if (cmd === 'looks') {
    for (const l of LOOKS) console.log(`${l.id === DEFAULT_LOOK_ID ? '*' : ' '} ${padDisplay(l.label.ko, 12)} ${padDisplay(l.label.en, 18)} --look ${l.names.join(' | ')}`);
    console.log('\n* 는 기본값. 사용자 화풍: look-template <프리셋> > my.json, 고친 뒤 --look my.json');
    return;
  }
  if (cmd === 'look-template') {
    const [name] = posArgs(rest);
    const preset = findLook(name ?? DEFAULT_LOOK_ID);
    if (!preset) throw new Error(`「${name}」라는 화풍 프리셋이 없습니다(looks로 전체 보기)`);
    console.log(JSON.stringify({ ...lookSnapshot(preset), id: 'custom', label: { ko: '나만의 화풍', zh: '我的画风', en: 'My style' } }, null, 2));
    return;
  }
  if (cmd === 'restyle') {
    const [p] = posArgs(rest);
    const lookArg = flag(rest, '--look');
    if (!p || !lookArg) throw new Error('사용법: restyle <asset.json> --look <프리셋 이름 또는 look.json> [--outfit id]');
    const asset = readJson(p);
    const oid = flag(rest, '--outfit', 'default');
    const outfit = asset.outfits[oid];
    if (!outfit) throw new Error(`의상 ${oid}이(가) 없습니다`);
    const before = lookName(outfit.look);
    outfit.look = resolveLookArg(lookArg);
    writeJson(p, asset);
    const n = Object.keys(outfit.views ?? {}).length;
    console.log(`✓ ${asset.name} · ${oid}: 화풍 ${before} → ${lookName(outfit.look)}` +
      (n ? `\n  기존 뷰 ${n}개를 모두 만료 처리했습니다(옛 이미지는 보존). 앵커부터 다시 뽑으세요: gen ${p} front-full` : ''));
    return;
  }

  if (cmd === 'intake-check') {
    const [p] = posArgs(rest);
    if (!p) throw new Error('사용법: intake-check <intake.json>');
    const x = readJson(p);
    const probs = intakeProblems(x);
    if (probs.length) {
      console.error(`✗ 문제 ${probs.length}건:\n${probs.map((s) => '  ' + s).join('\n')}`);
      process.exit(1);
    }
    console.log(confirmTable(x));
    const src = uiFor(x.lang ?? 'ko', x.ui).sources;   // 확인표와 같은 언어의 표시로 안내
    console.log(`\n〔${src.inferred}〕〔${src.default}〕 항목은 자동으로 채운 것입니다. 사용자에게 하나씩 확인받고, 문제가 없으면 new를 실행하세요.`);
    return;
  }

  if (cmd === 'new') {
    const [p] = posArgs(rest);
    const out = flag(rest, '--out');
    if (!p || !out) throw new Error('사용법: new <intake.json> --out <폴더> [--look 프리셋 이름 또는 look.json]');
    const x = readJson(p);
    const probs = intakeProblems(x);
    if (probs.length) throw new Error(`입력이 검사를 통과하지 못했습니다. 먼저 intake-check를 실행하세요:\n${probs.join('\n')}`);
    const look = resolveLookArg(flag(rest, '--look'));
    const dir = join(resolve(out), safeName(x.name));
    const path = join(dir, 'asset.json');
    if (existsSync(path)) throw new Error(`${path}이(가) 이미 있습니다. 설명을 고치려면 이 파일을 직접 편집하거나(옛 설명으로 뽑은 이미지는 자동으로 만료 처리됨) 다른 폴더를 쓰세요`);
    mkdirSync(dir, { recursive: true });
    writeJson(path, assetFromIntake(x, look));
    console.log(`✓ ${path}(화풍: ${lookName(look)})\n  다음 단계: gen ${path}(먼저 앵커, 그다음 얼굴 클로즈업, 측면, 뒷모습)`);
    return;
  }

  if (cmd === 'prompt') {
    const [p, view] = posArgs(rest);
    if (!p || !view) throw new Error('사용법: prompt <asset.json> <뷰> [--outfit id]');
    const asset = readJson(p);
    console.log(JSON.stringify(buildPrompt(asset, oid, view, asset.outfits[oid]?.look ?? DEFAULT_LOOK), null, 2));
    return;
  }

  if (cmd === 'gen') {
    const [p, ...views] = posArgs(rest);
    const tier = flag(rest, '--tier');
    if (!p) throw new Error('사용법: gen <asset.json> [<뷰>... | --tier N]');
    const asset = readJson(p);
    const outfit = asset.outfits[oid];
    if (!outfit) throw new Error(`의상 ${oid}이(가) 없습니다`);
    const all = allViews(outfit);
    let list = tier ? viewsOfTier(outfit, Number(tier)) : views;
    if (!tier && !views.length) {
      // 默认：把第一、二档里还没出的、已过期的补齐。锚点要人确认时，出完锚点先停，确认后再跑同一条命令接着出
      const todo = Object.keys(all).filter((v) => all[v].tier <= DEFAULT_TIER && (!current(outfit, v) || staleReasons(asset, oid, v).length));
      if (!todo.length) { console.log(`✓ 기본 ${DEFAULT_TIER}단계가 이미 다 갖춰졌습니다. 세부 컷이 필요하면: gen ${p} --tier 3`); return; }
      const cfg = loadConfig();
      list = todo.includes(ANCHOR) && cfg.confirmAnchor && !rest.includes('--no-confirm') ? [ANCHOR] : todo;
    }
    for (const v of list) if (!all[v]) throw new Error(`뷰 ${v}이(가) 없습니다(사용 가능: ${Object.keys(all).join(' / ')})`);
    if (!list.length) throw new Error(`${tier}단계에 뽑을 뷰가 없습니다${Number(tier) === 3 ? '(의상에 세부가 없음)' : ''}`);
    if (tier && Number(tier) > 1) {
      outfit.upgrades = [...(outfit.upgrades ?? []), { tier: Number(tier), reason: flag(rest, '--reason', '수동 단계 올림'), at: new Date().toISOString() }];
      writeJson(p, asset);
    }
    const seed = flag(rest, '--seed');
    const failed = await genViews(p, list, { outfit: oid, model: flag(rest, '--model'), seed: seed === null ? null : Number(seed), noConfirm: rest.includes('--no-confirm') });
    if (failed) process.exit(1);
    if (!tier && !views.length && list.length === 1 && list[0] === ANCHOR) console.log(`  확인한 뒤 gen ${p}를 다시 실행하면 이어서 얼굴 클로즈업, 측면, 뒷모습을 뽑습니다`);
    return;
  }

  if (cmd === 'confirm') {
    const [p] = posArgs(rest);
    if (!p) throw new Error('사용법: confirm <asset.json> [--outfit id]');
    const asset = readJson(p);
    const a = current(asset.outfits[oid] ?? {}, ANCHOR);
    if (!a) throw new Error('확인할 앵커가 아직 없습니다');
    if (staleReasons(asset, oid, ANCHOR).length) throw new Error(`앵커가 만료되었습니다(${staleReasons(asset, oid, ANCHOR).join('; ')}). 먼저 다시 뽑으세요`);
    a.confirmed = true;
    a.confirmedAt = new Date().toISOString();
    writeJson(p, asset);
    console.log(`✓ ${a.id} 확인됨\n  다음 단계: gen ${p}(기본 2단계를 채움: 얼굴 클로즈업, 측면, 뒷모습)`);
    return;
  }

  if (cmd === 'check') {
    const [p] = posArgs(rest);
    if (!p) throw new Error('사용법: check <asset.json> [--outfit id]');
    const asset = readJson(p);
    const outfits = rest.includes('--outfit') ? [oid] : Object.keys(asset.outfits);
    let problems = 0;
    for (const o of outfits) {
      const r = checkReport(asset, o);
      console.log(`== ${asset.name} · ${asset.outfits[o].label}\n${r.text}`);
      problems += r.problems;
    }
    if (problems) process.exit(1);
    return;
  }

  if (cmd === 'render') {
    const paths = posArgs(rest);
    if (!paths.length) throw new Error('사용법: render <asset.json>... [--out report.html]');
    const out = flag(rest, '--out');
    const outDir = out ? dirname(resolve(out)) : process.cwd();
    const uiPath = flag(rest, '--ui');
    const html = renderHtml(paths.map((p) => ({ asset: readJson(p), assetDir: dirname(resolve(p)) })), outDir,
      { lang: flag(rest, '--lang'), ui: uiPath ? readJson(uiPath) : null });
    if (out) { writeFileSync(resolve(out), html, 'utf8'); console.log(`✓ ${resolve(out)}`); } else process.stdout.write(html);
    return;
  }

  throw new Error(`알 수 없는 명령 ${cmd}\n\n${USAGE}`);
}

function isMainModule() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (isMainModule()) {
  process.stdout.on('error', (e) => { if (e.code === 'EPIPE') process.exit(0); throw e; });
  main(process.argv.slice(2)).catch((e) => { console.error(`✗ ${e.message}`); process.exit(1); });
}
export { main };
