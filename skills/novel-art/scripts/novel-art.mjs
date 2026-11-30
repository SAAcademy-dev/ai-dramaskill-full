#!/usr/bin/env node
// novel-art — deterministic helpers for the novel-art skill (场景 + 道具).
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* slug                                                                */
/* ------------------------------------------------------------------ */

export function slug(name) {
  const cleaned = String(name)
    .trim()
    .replace(/[\s/\\:*?"<>|·]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'scene';
}

/* ------------------------------------------------------------------ */
/* seed — 从 outline.json 确定性预填骨架                                 */
/* ------------------------------------------------------------------ */
/*
 * 场景清单、主场景标记、出现集、承载爽点、复用方案在 outline.json 里
 * 都是现成的——这些不该让模型重新想一遍。seed 把它们搬进骨架，
 * 模型只填设计字段（设计意图 / 锚点 / 光照 / 提示词）。
 */

export function seedFromOutline(outline) {
  const eps = Array.isArray(outline?.episodes) ? outline.episodes : [];
  const beats = Array.isArray(outline?.beats) ? outline.beats : [];

  const scenes = (outline?.scenes ?? []).map((s) => {
    const episodes = eps.filter((e) => (e?.sceneIds ?? []).includes(s.id)).map((e) => e.ep);
    const epSet = new Set(episodes);
    const carried = [...new Set(beats.filter((b) => epSet.has(b.episode)).map((b) => b.type))];
    return {
      id: s.id,
      name: s.name,
      primary: !!s.primary,
      // 模型要填的设计字段，先占位
      summary: '',
      anchors: [],
      lighting: [],
      image: { prompt: '', negativePrompt: '', sheet: '', tags: [] },
      // 从 outline 搬来的事实，不用再想
      ...(s.reusePlan ? { seedNote: `outline 재사용 계획: ${s.reusePlan} — 어떤 주 장면의 변형(variantOf + changes)으로 만드는 것을 검토하세요` } : {}),
      usage: { episodes, beats: carried },
    };
  });

  // 道具：大纲从 1.1.0 起带 props（id / name / function / beatIds），有就预填。
  // 搬过来的是改编阶段拍板的事实——哪几件物件承载剧情、各自承载什么、托起哪几个
  // 爽点、在哪几集出现。留空的是美术层的活：尺度、锚点、状态变体、白底提示词。
  // 大纲没有 props 字段就返回空数组，模型照 prop-pass.md 从原文提取，跟以前一样。
  const beatType = new Map((outline?.beats ?? []).map((b) => [b?.id, b?.type]));
  const props = (outline?.props ?? []).map((pr) => {
    const episodes = eps.filter((e) => (e?.propIds ?? []).includes(pr.id)).map((e) => e.ep);
    return {
      id: pr.id,
      name: pr.name,
      // 大纲的 function 就是这里的 summary：两边都指「它在戏里干什么」，不是材质描述
      summary: pr.function ?? '',
      // 模型要填的设计字段，先占位
      scale: '',
      anchors: [],
      states: [],
      relatedScenes: [],
      carriedBy: [],
      image: { prompt: '', negativePrompt: '', sheet: '', tags: [] },
      // 从 outline 搬来的事实，不用再想
      usage: { episodes, beats: (pr.beatIds ?? []).map((id) => beatType.get(id)).filter(Boolean) },
    };
  });

  return { source: outline?.source ?? '', scenes, props };
}

/* ------------------------------------------------------------------ */
/* 품질 게이트 / 质量门                                                  */
/* ------------------------------------------------------------------ */
/*
 * 다른 두 스킬과 같은 원칙: 체크리스트는 모델이 읽는 문장이 아니라 코드다.
 * AI 숏드라마 환경 자산의 하드 규칙이 모두 여기 있다 — 무인(빈 장면), 앵커,
 * 조명 상태, 프롬프트 언어, 스타일과 네거티브의 정합, 변형 참조의 완전성.
 */

const thText = (s) => typeof s === 'string' && s.trim();
/** 한중일 표의문자·가나·한글 — 이미지 프롬프트에 나오면 언어가 섞였다는 뜻. */
const CJK = /[㐀-鿿぀-ヿ가-힯]/;
/** 환경 참조 이미지는 빈 장면이어야 한다: 네거티브 프롬프트에서 「사람」을 반드시 금지. */
const PEOPLE_BAN = /people|human|figure|character|crowd/i;

export const ANCHOR_RANGE = [3, 5];

/*
 * 소품 크기 기준: AI는 손에 드는 소품을 가구 크기로 그리곤 한다 — 실사 촬영에는 없는 함정.
 * scale은 열거값(원본 중국어 값 유지)이고, 이미지 프롬프트에 대응 영어 구절이 반드시
 * 들어가야 한다. validate가 대조해서 검사한다.
 */
export const PROP_SCALES = {
  手持级: 'handheld scale',
  桌面级: 'tabletop scale',
  家具级: 'furniture scale',
};
/*
 * 한국어 별칭: 한국어로 art.json을 쓰는 경우를 위해 받아 준다(추가일 뿐, 원래 값은 그대로).
 * 휴대급 = 手持级, 탁상급 = 桌面级, 가구급 = 家具级.
 */
export const PROP_SCALE_ALIASES = {
  휴대급: '手持级',
  탁상급: '桌面级',
  가구급: '家具级',
};
const scalePhrase = (scale) => PROP_SCALES[PROP_SCALE_ALIASES[scale] ?? scale];
/** 소품 참조 이미지에 손 금지 — 소품을 든 손이 가장 흔한 오염. */
const HANDS_BAN = /hand|finger/i;

/*
 * 게이트 문구(라벨·상세). ko가 기준(CLI·validate 출력), zh/en은 보고서 화면에서 쓴다.
 * 게이트 개수·id·판정 로직은 언어와 무관하다 — 문구만 바뀐다.
 */
const GATE_TEXT = {
  ko: {
    unnamed: '(이름 없음)',
    sep: '; ',
    anchorsN: (l, n) => `${l} (${n}개)`,
    nameHit: (l, n) => `${l}에 「${n}」 포함`,
    noChanges: (l) => `${l}: changes 누락`,
    scaleEnum: (l, keys) => `${l} (scale은 ${keys} 중 하나여야 함)`,
    scaleMissing: (l, en) => `${l} (프롬프트에 「${en}」 누락)`,
    skipCast: 'cast.json 미제공 — 이 게이트는 건너뜀(통과로 간주)',
    labels: {
      'anchors': (a, b) => `일관성 앵커 ${a}–${b}개`,
      'lighting': '조명 상태 최소 1개, 프롬프트로 작성',
      'no-people': '참조 이미지 무인: 네거티브 프롬프트에서 사람 금지(장면·소품 모두)',
      'english': '이미지 프롬프트 전부 영어',
      'no-names': '프롬프트에 캐릭터 이름 없음',
      'variants': '변형 참조 완전(variantOf 존재 + changes 포함)',
      'prop-states': '소품 상태 최소 1개, 프롬프트로 작성',
      'prop-scale': '소품 크기 기준을 프롬프트에 명시',
      'prop-hands': '소품 참조 이미지 손 없음: 네거티브 프롬프트에서 손 금지',
      'prop-white': '소품 설정화 순백 배경(누끼 가능)',
    },
  },
  zh: {
    unnamed: '(无名)',
    sep: '；',
    anchorsN: (l, n) => `${l}（${n} 个）`,
    nameHit: (l, n) => `${l} 出现「${n}」`,
    noChanges: (l) => `${l} 缺 changes`,
    scaleEnum: (l, keys) => `${l}（scale 必须是 ${keys}）`,
    scaleMissing: (l, en) => `${l}（提示词缺「${en}」）`,
    skipCast: '未提供 cast.json，本门跳过（视为通过）',
    labels: {
      'anchors': (a, b) => `一致性锚点 ${a}–${b} 个`,
      'lighting': '光照状态至少 1 个且落成提示词',
      'no-people': '参考图无人：反向提示词禁人（场景与道具都查）',
      'english': '出图提示词全部英文',
      'no-names': '提示词不含角色名',
      'variants': '变体引用完整（variantOf 存在且带 changes）',
      'prop-states': '道具状态至少 1 个且落成提示词',
      'prop-scale': '道具尺度参照写进提示词',
      'prop-hands': '道具参考图无手：反向提示词禁手',
      'prop-white': '道具设定图纯白背景可抠',
    },
  },
  en: {
    unnamed: '(unnamed)',
    sep: '; ',
    anchorsN: (l, n) => `${l} (${n})`,
    nameHit: (l, n) => `${l} contains "${n}"`,
    noChanges: (l) => `${l} is missing changes`,
    scaleEnum: (l, keys) => `${l} (scale must be one of ${keys})`,
    scaleMissing: (l, en) => `${l} (prompt is missing "${en}")`,
    skipCast: 'cast.json not provided — gate skipped (treated as passing)',
    labels: {
      'anchors': (a, b) => `Consistency anchors, ${a}–${b} per asset`,
      'lighting': 'At least one lighting state, written out as a prompt',
      'no-people': 'No people in plates: negatives ban people (scenes and props)',
      'english': 'All image prompts in English',
      'no-names': 'Prompts carry no character names',
      'variants': 'Variant references complete (variantOf exists and carries changes)',
      'prop-states': 'At least one prop state, written out as a prompt',
      'prop-scale': 'Prop scale reference written into the prompt',
      'prop-hands': 'No hands in prop plates: negatives ban hands',
      'prop-white': 'Prop sheets on pure white background, cut-out ready',
    },
  },
};

export function gateReport(doc, castNames = null, lang = 'ko') {
  const G = GATE_TEXT[lang] ?? GATE_TEXT.ko;
  const gates = [];
  const add = (id, ok, detail = '') => {
    const l = G.labels[id];
    gates.push({ id, label: typeof l === 'function' ? l(...ANCHOR_RANGE) : l, ok, detail });
  };
  const scenes = Array.isArray(doc?.scenes) ? doc.scenes : [];
  const props = Array.isArray(doc?.props) ? doc.props : [];
  const bad = {
    anchors: [], lighting: [], people: [], english: [], names: [], variant: [],
    states: [], scale: [], hands: [], whitebg: [],
  };
  const ids = new Set(scenes.map((s) => s?.id));

  // 장면·소품 공용 게이트: 앵커 / 무인 / 영어 / 캐릭터 이름
  for (const s of [...scenes, ...props]) {
    const label = s?.name ?? s?.id ?? G.unnamed;

    // 앵커 3–5: 적으면 장면을 못 알아보고, 많으면 QC가 대조를 못 한다
    const anchorN = Array.isArray(s?.anchors) ? s.anchors.length : 0;
    if (anchorN < ANCHOR_RANGE[0] || anchorN > ANCHOR_RANGE[1]) bad.anchors.push(G.anchorsN(label, anchorN));

    // 조명 상태 ≥1(장면만): AI에서 시간대 변경은 재생성이지 조명을 다시 치는 게 아니다
    if (scenes.includes(s) && (!Array.isArray(s?.lighting) || s.lighting.length === 0)) bad.lighting.push(label);

    // 무인: 네거티브 프롬프트에서 사람을 금지해야 한다
    const neg = s?.image?.negativePrompt ?? '';
    if (!PEOPLE_BAN.test(neg)) bad.people.push(label);

    // 기계용 필드는 항상 영어(장면 조명 + 소품 상태를 함께 검사)
    const machine = [
      s?.image?.prompt, s?.image?.negativePrompt, s?.image?.sheet,
      ...(s?.lighting ?? []).map((l) => l?.prompt),
      ...(s?.states ?? []).map((st) => st?.prompt),
      ...(s?.image?.tags ?? []),
    ];
    if (machine.some((v) => typeof v === 'string' && CJK.test(v))) bad.english.push(label);

    // 프롬프트에 캐릭터 이름 금지(cast를 줬을 때만 검사)
    if (castNames?.length) {
      const texts = [
        s?.image?.prompt, s?.image?.sheet,
        ...(s?.lighting ?? []).map((l) => l?.prompt),
        ...(s?.states ?? []).map((st) => st?.prompt),
      ];
      for (const n of castNames) {
        if (texts.some((v) => typeof v === 'string' && v.includes(n))) {
          bad.names.push(G.nameHit(label, n));
          break;
        }
      }
    }

    // 변형 참조 완전성
    if (s?.variantOf !== undefined) {
      if (!ids.has(s.variantOf) || s.variantOf === s.id) bad.variant.push(`${label} → ${s.variantOf}`);
      else if (!thText(s?.changes)) bad.variant.push(G.noChanges(label));
    }

  }

  // 소품 전용 게이트
  for (const pr of props) {
    const label = pr?.name ?? pr?.id ?? G.unnamed;

    // 상태 ≥1: 닫힘/열림, 숨김/펼침 — 상태마다 따로 생성할 참조 이미지
    if (!Array.isArray(pr?.states) || pr.states.length === 0) bad.states.push(label);

    // 크기 기준: scale 열거값 + 프롬프트에 대응 영어 구절이 반드시 있어야 함
    const scaleEn = scalePhrase(pr?.scale);
    if (!scaleEn) {
      bad.scale.push(G.scaleEnum(label, [...Object.keys(PROP_SCALES), ...Object.keys(PROP_SCALE_ALIASES)].join('/')));
    } else if (![pr?.image?.prompt, pr?.image?.sheet].every((v) => typeof v === 'string' && v.includes(scaleEn))) {
      bad.scale.push(G.scaleMissing(label, scaleEn));
    }

    // 손 없음: 소품을 든 손이 가장 흔한 오염, 네거티브에서 반드시 금지
    if (!HANDS_BAN.test(pr?.image?.negativePrompt ?? '')) bad.hands.push(label);

    // 흰 배경: 소품 참조 이미지는 여러 숏에 합성되므로 순백 배경으로 누끼가 가능해야 함
    if (!/white background/i.test(pr?.image?.sheet ?? '')) bad.whitebg.push(label);
  }

  const j = (arr) => arr.join(G.sep);
  add('anchors', scenes.length + props.length > 0 && bad.anchors.length === 0, j(bad.anchors));
  add('lighting', scenes.length > 0 && bad.lighting.length === 0, j(bad.lighting));
  add('no-people', scenes.length + props.length > 0 && bad.people.length === 0, j(bad.people));
  add('english', scenes.length + props.length > 0 && bad.english.length === 0, j(bad.english));
  add('no-names', bad.names.length === 0, castNames?.length ? j(bad.names) : G.skipCast);
  add('variants', bad.variant.length === 0, j(bad.variant));
  add('prop-states', props.length === 0 || bad.states.length === 0, j(bad.states));
  add('prop-scale', props.length === 0 || bad.scale.length === 0, j(bad.scale));
  add('prop-hands', props.length === 0 || bad.hands.length === 0, j(bad.hands));
  add('prop-white', props.length === 0 || bad.whitebg.length === 0, j(bad.whitebg));

  return gates;
}

/* ------------------------------------------------------------------ */
/* validate                                                            */
/* ------------------------------------------------------------------ */
/* 구조 검사 메시지는 한국어(CLI 기본 언어). */

export function validateArt(doc, castNames = null) {
  const problems = [];
  const p = (msg) => problems.push(msg);
  if (!doc || typeof doc !== 'object') return ['art.json이 객체가 아닙니다'];

  if (!thText(doc.source)) p('source(작품명/책 제목)가 없습니다');

  const scenes = doc.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) {
    p('scenes가 비어 있습니다');
    return problems;
  }

  // 소품(선택 블록): 있으면 하나씩 구조 검사
  for (const pr of doc.props ?? []) {
    const label = pr?.name ?? pr?.id ?? '(이름 없음)';
    if (!/^P\d{2,}$/.test(pr?.id ?? '')) p(`[${label}] 소품 id는 P01 형식이어야 합니다`);
    if (!thText(pr?.name)) p(`[${pr?.id}] 소품에 name이 없습니다`);
    if (!thText(pr?.summary)) p(`[${label}] summary가 없습니다(극적 기능: 이 소품이 어떤 이야기를 싣는가)`);
    for (const a of pr?.anchors ?? []) {
      if (!thText(a?.name) || !thText(a?.desc)) p(`[${label}] 앵커에 name 또는 desc가 없습니다`);
    }
    for (const st of pr?.states ?? []) {
      if (!thText(st?.state)) p(`[${label}] 상태에 state가 없습니다(닫힘/열림……)`);
      if (!thText(st?.prompt)) p(`[${label}] 상태 「${st?.state ?? '?'}」에 prompt(영어)가 없습니다`);
    }
    const img = pr?.image;
    if (!img || typeof img !== 'object') {
      p(`[${label}] image가 없습니다`);
    } else {
      for (const f of ['prompt', 'negativePrompt', 'sheet']) {
        if (!thText(img[f])) p(`[${label}] image.${f}가 없거나 비어 있습니다`);
      }
      if (!Array.isArray(img.tags)) p(`[${label}] image.tags는 배열이어야 합니다`);
    }
    for (const sid of pr?.relatedScenes ?? []) {
      if (!scenes.some((sc) => sc?.id === sid)) p(`[${label}] relatedScenes의 ${sid}가 존재하지 않습니다`);
    }
    if (pr?.usage !== undefined) {
      if (!Array.isArray(pr.usage?.episodes)) p(`[${label}] usage.episodes는 배열이어야 합니다`);
      if (!Array.isArray(pr.usage?.beats)) p(`[${label}] usage.beats는 배열이어야 합니다`);
    }
  }
  {
    const seenP = new Set();
    for (const pr of doc.props ?? []) {
      if (seenP.has(pr?.id)) p(`소품 id ${pr.id} 중복`);
      seenP.add(pr?.id);
    }
  }

  const seen = new Set();
  for (const s of scenes) {
    const label = s?.name ?? s?.id ?? '(이름 없음)';
    if (!/^S\d{2,}$/.test(s?.id ?? '')) p(`[${label}] 장면 id는 S01 형식이어야 합니다`);
    if (seen.has(s?.id)) p(`장면 id ${s.id} 중복`);
    seen.add(s?.id);
    if (!thText(s?.name)) p(`[${s?.id}] name이 없습니다`);
    if (typeof s?.primary !== 'boolean') p(`[${label}] primary(주 장면 여부)가 없습니다`);
    if (!thText(s?.summary)) p(`[${label}] summary가 없습니다(설계 의도: 이 공간이 어떤 이야기를 하는가)`);

    for (const a of s?.anchors ?? []) {
      if (!thText(a?.name) || !thText(a?.desc)) p(`[${label}] 앵커에 name 또는 desc가 없습니다`);
    }
    for (const l of s?.lighting ?? []) {
      if (!thText(l?.state)) p(`[${label}] 조명 상태에 state가 없습니다(새벽 안개/밤 장면/황혼……)`);
      if (!thText(l?.prompt)) p(`[${label}] 조명 「${l?.state ?? '?'}」에 prompt(영어)가 없습니다`);
    }

    const img = s?.image;
    if (!img || typeof img !== 'object') {
      p(`[${label}] image가 없습니다`);
    } else {
      for (const f of ['prompt', 'negativePrompt', 'sheet']) {
        if (!thText(img[f])) p(`[${label}] image.${f}가 없거나 비어 있습니다`);
      }
      if (!Array.isArray(img.tags)) p(`[${label}] image.tags는 배열이어야 합니다`);
    }

    if (s?.usage !== undefined) {
      if (!Array.isArray(s.usage?.episodes)) p(`[${label}] usage.episodes는 배열이어야 합니다`);
      if (!Array.isArray(s.usage?.beats)) p(`[${label}] usage.beats는 배열이어야 합니다`);
    }
  }

  // 품질 게이트 실패를 위반 목록에 합친다
  for (const g of gateReport(doc, castNames, 'ko')) {
    if (!g.ok) p(`품질 게이트 미통과: ${g.label}${g.detail ? ` (${g.detail})` : ''}`);
  }

  return problems;
}


/** 从 cast.json 提取名字 + 别名，给「提示词不含角色名」那道门用。 */
export function castNamesOf(cast) {
  const chars = Array.isArray(cast) ? cast : (cast?.characters ?? []);
  const names = [];
  for (const c of chars) {
    if (thText(c?.name)) names.push(c.name.trim());
    for (const a of c?.aliases ?? []) if (thText(a)) names.push(a.trim());
  }
  return [...new Set(names)];
}

/* ------------------------------------------------------------------ */
/* render — 화면 문구                                                    */
/* ------------------------------------------------------------------ */
/*
 * ko / zh / en 세 벌을 모두 이 표에 둔다. ko가 기본, zh는 원본 기준,
 * en 용어는 README.en.md와 맞춘다. 품질 게이트 문구는 GATE_TEXT에 있고,
 * art.json 안의 데이터는 번역하지 않는다.
 * 알 수 없는 언어 코드는 ko로 떨어진다.
 */

const SERIF_BASE = '"Songti SC","STSong","Source Han Serif SC","Noto Serif CJK SC",Georgia,serif';
const SANS_BASE = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,-apple-system,sans-serif';

const I18N = {
  ko: {
    langCode: 'ko',
    serif: `"AppleMyungjo","Noto Serif KR",${SERIF_BASE}`,
    sans: `"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",${SANS_BASE}`,
    kicker: '미술 설정집',
    docTitle: (s) => `${s} · 미술 설정집`,
    exportJson: 'JSON 내보내기',
    gates: '품질 게이트',
    gatesPass: '모두 통과',
    gatesFail: (n) => `${n}개 미통과`,
    gatePill: (okN, total) => `품질 게이트 ${okN} / ${total}`,
    kpi: {
      scenes: '장면', scenesSub: (p2, v) => `주 장면 ${p2}${v ? ` · 변형 ${v}` : ''}`,
      propsK: '서사 소품', propsSub: (st) => `상태 변형 ${st}개`,
      anchors: '일관성 앵커', anchorsSub: '생성 숏 대조표(장면 + 소품)',
      lighting: '조명 상태', lightingSub: '시간대 변경 = 재생성',
    },
    secList: '장면 목록',
    secCards: '장면 설정 카드',
    secPropList: '소품 목록',
    secPropCards: '소품 설정 카드',
    secGates: '품질 게이트',
    propListCols: ['ID', '소품', '크기', '상태', '관련 장면', '등장 회차', '앵커'],
    statesTitle: '상태 변형',
    scaleLabel: '크기',
    relatedScenesLabel: '관련 장면',
    carriedByLabel: '관련 인물',
    propSheetCaption: '메인 뷰 + 하단·우측 디테일 띠 · 순백 배경',
    listCols: ['ID', '장면', '유형', '등장 회차', '앵커', '조명', '변형'],
    primaryScene: '주 장면', onceScene: '일회성', variantScene: '변형',
    anchorsTitle: '일관성 앵커',
    anchorsHint: '생성할 때마다 반드시 나와야 하는 특징 — 관객은 이걸로 장소를 알아보고, QC도 이걸로 대조합니다',
    lightingTitle: '조명과 시간대',
    usageTitle: '등장 회차',
    beatsTitle: '사이다 포인트',
    variantTitle: '변형 원본',
    variantChanges: '변경',
    promptsTitle: '이미지 프롬프트 팩',
    promptMaster: '메인 뷰 EN',
    promptNegative: '네거티브 프롬프트',
    promptSheet: '설정화 EN',
    copy: '복사', copied: '복사됨', copyFailed: '복사 실패', copyJson: '전체 JSON 복사',
    noImage: '아직 이미지 없음',
    noImageHint: '아래 프롬프트로 생성하세요',
    zoomImage: '크게 보기',
    closeImage: '닫기',
    sheetCaption: '메인 뷰 + 하단·우측 디테일 띠',
    none: '—',
    listSep: ', ',
    pairSep: ' · ',
    colon: ': ',
    colophon: '설정과 프롬프트는 모델이 개요/원문을 바탕으로 생성했고, 품질 게이트는 스크립트가 결정적으로 검사했습니다. 참조 이미지에는 사람을 넣지 않습니다 — 인물은 별도의 자산 층입니다. 소품 참조 이미지는 여기에 더해 손 없음, 순백 배경입니다.',
  },
  zh: {
    langCode: 'zh',
    serif: SERIF_BASE,
    sans: SANS_BASE,
    kicker: '美术设定集',
    docTitle: (s) => `${s} · 美术设定集`,
    exportJson: '导出 JSON',
    gates: '质量门',
    gatesPass: '全部通过',
    gatesFail: (n) => `${n} 项未过`,
    gatePill: (okN, total) => `质量门 ${okN} / ${total}`,
    kpi: {
      scenes: '场景', scenesSub: (p2, v) => `主场景 ${p2}${v ? ` · 变体 ${v}` : ''}`,
      propsK: '叙事道具', propsSub: (st) => `${st} 个状态变体`,
      anchors: '一致性锚点', anchorsSub: '生成镜头的核对表（场景 + 道具）',
      lighting: '光照状态', lightingSub: '换时段 = 重新生成',
    },
    secList: '场景清单',
    secCards: '场景设定卡',
    secPropList: '道具清单',
    secPropCards: '道具设定卡',
    secGates: '质量门',
    propListCols: ['ID', '道具', '尺度', '状态', '关联场景', '出现集', '锚点'],
    statesTitle: '状态变体',
    scaleLabel: '尺度',
    relatedScenesLabel: '关联场景',
    carriedByLabel: '关联角色',
    propSheetCaption: '主视角＋底部与右侧细节条 · 纯白背景',
    listCols: ['ID', '场景', '类型', '出现集', '锚点', '光照', '变体'],
    primaryScene: '主场景', onceScene: '一次性', variantScene: '变体',
    anchorsTitle: '一致性锚点',
    anchorsHint: '每次生成都必须出现的特征——认场景靠它，QC 也靠它',
    lightingTitle: '光照与时段',
    usageTitle: '出现集',
    beatsTitle: '承载爽点',
    variantTitle: '变体来源',
    variantChanges: '改动',
    promptsTitle: '出图提示词包',
    promptMaster: '主视角 EN',
    promptNegative: '反向提示词',
    promptSheet: '设定图 EN',
    copy: '复制', copied: '已复制', copyFailed: '复制失败', copyJson: '复制整个场景 JSON',
    noImage: '尚未出图',
    noImageHint: '用下方提示词生成',
    zoomImage: '放大查看',
    closeImage: '关闭',
    sheetCaption: '主视角＋底部与右侧细节条',
    none: '—',
    listSep: '、',
    pairSep: '　',
    colon: '：',
    colophon: '设定与提示词由模型依据大纲/原文生成，质量门由脚本确定性检查。参考图一律无人——人是另一层资产；道具参考图另加无手、纯白背景。',
  },
  en: {
    langCode: 'en',
    serif: SERIF_BASE,
    sans: SANS_BASE,
    kicker: 'Art Bible',
    docTitle: (s) => `${s} · Art Bible`,
    exportJson: 'Export JSON',
    gates: 'Quality gates',
    gatesPass: 'All passed',
    gatesFail: (n) => `${n} gate${n === 1 ? '' : 's'} failed`,
    gatePill: (okN, total) => `Quality gates ${okN} / ${total}`,
    kpi: {
      scenes: 'Scenes', scenesSub: (p2, v) => `${p2} primary${v ? ` · ${v} variant${v === 1 ? '' : 's'}` : ''}`,
      propsK: 'Narrative props', propsSub: (st) => `${st} state variant${st === 1 ? '' : 's'}`,
      anchors: 'Consistency anchors', anchorsSub: 'The checklist for generated shots (scenes + props)',
      lighting: 'Lighting states', lightingSub: 'A time-of-day change is a regeneration',
    },
    secList: 'Scene list',
    secCards: 'Scene sheets',
    secPropList: 'Prop list',
    secPropCards: 'Prop sheets',
    secGates: 'Quality gates',
    propListCols: ['ID', 'Prop', 'Scale', 'States', 'Related scenes', 'Episodes', 'Anchors'],
    statesTitle: 'Prop states',
    scaleLabel: 'Scale',
    relatedScenesLabel: 'Related scenes',
    carriedByLabel: 'Carried by',
    propSheetCaption: 'Master view + bottom & right detail strips · pure white background',
    listCols: ['ID', 'Scene', 'Type', 'Episodes', 'Anchors', 'Lighting', 'Variant'],
    primaryScene: 'Primary', onceScene: 'One-off', variantScene: 'Variant',
    anchorsTitle: 'Consistency anchors',
    anchorsHint: 'Features that must appear in every generation — viewers recognize the place by them, and QC checks against them',
    lightingTitle: 'Lighting states',
    usageTitle: 'Episodes',
    beatsTitle: 'Beats',
    variantTitle: 'Variant of',
    variantChanges: 'Changes',
    promptsTitle: 'Prompt pack',
    promptMaster: 'Master view (EN)',
    promptNegative: 'Negative prompt',
    promptSheet: 'Sheet (EN)',
    copy: 'Copy', copied: 'Copied', copyFailed: 'Copy failed', copyJson: 'Copy full JSON',
    noImage: 'no image yet',
    noImageHint: 'generate with the prompts below',
    zoomImage: 'Click to zoom',
    closeImage: 'Close',
    sheetCaption: 'Master view + bottom & right detail strips',
    none: '—',
    listSep: ', ',
    pairSep: ' · ',
    colon: ': ',
    colophon: 'Designs and prompts are model-generated from the outline/source text; quality gates are checked deterministically by the script. Reference images never contain people — characters are a separate asset layer; prop plates additionally ban hands and sit on a pure white background.',
  },
};

export const LANGS = Object.keys(I18N);
/** 우선순위: 인자(--lang) > art.json 최상위 lang > ko. 모르는 코드는 ko로. */
const tOf = (lang) => I18N[lang] ?? I18N.ko;

/* ------------------------------------------------------------------ */
/* render — markdown                                                   */
/* ------------------------------------------------------------------ */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const mdRow = (cells) => `| ${cells.map((c) => String(c ?? '').replace(/\|/g, '\\|')).join(' | ')} |`;
const mdHead = (cols) => [mdRow(cols), mdRow(cols.map(() => '---'))].join('\n');

export function renderMarkdown(doc, lang = null) {
  const t = tOf(lang ?? doc?.lang);
  const props = doc.props ?? [];
  const out = [`# ${t.docTitle(doc.source)}`, ''];

  out.push(`## ${t.secList}`, '', mdHead(t.listCols));
  for (const s of doc.scenes) {
    const type = s.variantOf ? `${t.variantScene} ← ${s.variantOf}` : s.primary ? t.primaryScene : t.onceScene;
    out.push(mdRow([
      s.id, s.name, type, s.usage?.episodes?.join(t.listSep) ?? t.none,
      s.anchors.length, s.lighting.map((l) => l.state).join(t.listSep),
      s.changes ?? t.none,
    ]));
  }
  out.push('');

  for (const s of doc.scenes) {
    out.push('---', '', `## ${s.id} ${s.name}`, '', s.summary, '');
    if (s.sheetImage) out.push(`![${s.name} ${t.sheetCaption}](${s.sheetImage})`, '');
    out.push(`### ${t.anchorsTitle}`, '');
    s.anchors.forEach((a, i) => out.push(`${i + 1}. **${a.name}** — ${a.desc}`));
    out.push('', `### ${t.lightingTitle}`, '');
    for (const l of s.lighting) out.push(`- **${l.state}**${t.colon}\`${l.prompt}\``);
    out.push('');
    if (s.variantOf) out.push(`> ${t.variantTitle}${t.colon}${s.variantOf}${t.pairSep}${t.variantChanges}${t.colon}${s.changes}`, '');
    out.push(`### ${t.promptsTitle}`, '');
    out.push(`**${t.promptMaster}**`, '', '```text', s.image.prompt, '```', '');
    out.push(`**${t.promptNegative}**`, '', '```text', s.image.negativePrompt, '```', '');
    out.push(`**${t.promptSheet}**`, '', '```text', s.image.sheet, '```', '');
    if (s.image.tags.length) out.push(`\`${s.image.tags.join('`, `')}\``, '');
  }

  if (props.length) {
    out.push('---', '', `## ${t.secPropList}`, '', mdHead(t.propListCols));
    for (const pr of props) {
      out.push(mdRow([
        pr.id, pr.name, pr.scale, pr.states.map((st) => st.state).join(t.listSep),
        (pr.relatedScenes ?? []).join(t.listSep) || t.none,
        pr.usage?.episodes?.join(t.listSep) ?? t.none, pr.anchors.length,
      ]));
    }
    out.push('');
    for (const pr of props) {
      out.push('---', '', `## ${pr.id} ${pr.name}`, '', pr.summary, '');
      if (pr.sheetImage) out.push(`![${pr.name} ${t.propSheetCaption}](${pr.sheetImage})`, '');
      out.push(`### ${t.anchorsTitle}`, '');
      pr.anchors.forEach((a, i) => out.push(`${i + 1}. **${a.name}** — ${a.desc}`));
      out.push('', `### ${t.statesTitle}`, '');
      for (const st of pr.states) out.push(`- **${st.state}**${t.colon}\`${st.prompt}\``);
      out.push('');
      out.push(`### ${t.promptsTitle}`, '');
      out.push(`**${t.promptMaster}**`, '', '```text', pr.image.prompt, '```', '');
      out.push(`**${t.promptNegative}**`, '', '```text', pr.image.negativePrompt, '```', '');
      out.push(`**${t.promptSheet}**`, '', '```text', pr.image.sheet, '```', '');
    }
  }

  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* render — html                                                       */
/* ------------------------------------------------------------------ */
/*
 * 与另外两份报告同一套视觉语言：冷灰印张 + 铁锈红印记，1600 宽，
 * 全部平铺可 Cmd+F，零外部依赖。设计约定见 references/report-style.md。
 */

function embedDoc(doc) {
  return JSON.stringify(doc).replace(/</g, '\\u003c');
}

export function renderHtml(doc, lang = null) {
  const t = tOf(lang ?? doc?.lang);
  const code = t.langCode;
  const gates = gateReport(doc, null, code);
  const failed = gates.filter((g) => !g.ok);
  const scenes = doc.scenes;
  const props = doc.props ?? [];
  const primaryN = scenes.filter((s) => s.primary).length;
  const variantN = scenes.filter((s) => s.variantOf).length;
  const anchorN = [...scenes, ...props].reduce((n, s) => n + s.anchors.length, 0);
  const lightN = scenes.reduce((n, s) => n + s.lighting.length, 0);
  const stateN = props.reduce((n, pr) => n + pr.states.length, 0);

  const table = (cols, rows) =>
    `<table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n')}</tbody></table>`;

  const promptRow = (label, value) =>
    !value
      ? ''
      : `<details class="pr">
  <summary><span>${esc(label)}</span><button class="copy" data-copy="${esc(value)}">${esc(t.copy)}</button></summary>
  <p>${esc(value)}</p>
</details>`;

  const listRows = scenes.map((s) => [
    esc(s.id), esc(s.name),
    esc(s.variantOf ? `${t.variantScene} ← ${s.variantOf}` : s.primary ? t.primaryScene : t.onceScene),
    esc(s.usage?.episodes?.join(t.listSep) ?? t.none),
    String(s.anchors.length),
    esc(s.lighting.map((l) => l.state).join(t.listSep)),
    esc(s.changes ?? t.none),
  ]);

  const propListRows = props.map((pr) => [
    esc(pr.id), esc(pr.name), esc(pr.scale), esc(pr.states.map((st) => st.state).join(t.listSep)),
    esc((pr.relatedScenes ?? []).join(t.listSep) || t.none),
    esc(pr.usage?.episodes?.join(t.listSep) ?? t.none), String(pr.anchors.length),
  ]);

  const propCards = props
    .map((pr) => {
      const plate = pr.sheetImage
        ? `<figure class="plate">
  <button class="zoom" data-src="${esc(pr.sheetImage)}" aria-label="${esc(t.zoomImage)}">
    <img src="${esc(pr.sheetImage)}" alt="${esc(pr.name)} ${esc(t.propSheetCaption)}" loading="lazy">
  </button>
  <figcaption>${esc(t.propSheetCaption)}</figcaption>
</figure>`
        : `<div class="plate plate-empty"><span>${esc(pr.name)} · ${esc(t.noImage)}<br><em>${esc(t.noImageHint)}</em></span></div>`;
      return `<article class="scene" id="pr-${slug(pr.id)}">
  <header class="sc-h">
    <span class="sc-id">${esc(pr.id)}</span>
    <h3>${esc(pr.name)}</h3>
    <span class="badge">${esc(pr.scale)}</span>
    ${pr.usage?.episodes?.length ? `<span class="sc-use">${esc(t.usageTitle)} ${esc(pr.usage.episodes.join(t.listSep))}${pr.usage.beats?.length ? `${esc(t.pairSep)}${esc(t.beatsTitle)} ${esc(pr.usage.beats.join(' · '))}` : ''}</span>` : ''}
  </header>
  <p class="sc-sum">${esc(pr.summary)}</p>
  ${plate}
  ${(pr.relatedScenes ?? []).length || pr.carriedBy ? `<p class="variant">${(pr.relatedScenes ?? []).length ? `${esc(t.relatedScenesLabel)}${esc(t.colon)}<b>${esc(pr.relatedScenes.join(t.listSep))}</b>` : ''}${pr.carriedBy ? `${esc(t.pairSep)}${esc(t.carriedByLabel)}${esc(t.colon)}${esc([].concat(pr.carriedBy).join(t.listSep))}` : ''}</p>` : ''}
  <section class="blk">
    <h4>${esc(t.anchorsTitle)}<small>${esc(t.anchorsHint)}</small></h4>
    <ol class="anchors">${pr.anchors.map((a) => `<li><b>${esc(a.name)}</b><span>${esc(a.desc)}</span></li>`).join('')}</ol>
  </section>
  <section class="blk">
    <h4>${esc(t.statesTitle)}</h4>
    <div class="lights">${pr.states.map((st) => `<div class="light"><i>${esc(st.state)}</i><span class="mono">${esc(st.prompt)}</span><button class="copy mini" data-copy="${esc(st.prompt)}">${esc(t.copy)}</button></div>`).join('')}</div>
  </section>
  <div class="pgroup">
    ${promptRow(t.promptMaster, pr.image.prompt)}
    ${promptRow(t.promptSheet, pr.image.sheet)}
    ${promptRow(t.promptNegative, pr.image.negativePrompt)}
    <div class="pgroup-f"><button class="copy wide" data-copy="${esc(JSON.stringify(pr, null, 2))}">${esc(t.copyJson)}</button></div>
  </div>
</article>`;
    })
    .join('\n');

  const cards = scenes
    .map((s) => {
      const plate = s.sheetImage
        ? `<figure class="plate">
  <button class="zoom" data-src="${esc(s.sheetImage)}" aria-label="${esc(t.zoomImage)}">
    <img src="${esc(s.sheetImage)}" alt="${esc(s.name)} ${esc(t.sheetCaption)}" loading="lazy">
  </button>
  <figcaption>${esc(t.sheetCaption)}</figcaption>
</figure>`
        : `<div class="plate plate-empty"><span>${esc(s.name)} · ${esc(t.noImage)}<br><em>${esc(t.noImageHint)}</em></span></div>`;
      return `<article class="scene" id="sc-${slug(s.id)}">
  <header class="sc-h">
    <span class="sc-id">${esc(s.id)}</span>
    <h3>${esc(s.name)}</h3>
    <span class="badge${s.primary ? '' : ' once'}">${esc(s.variantOf ? t.variantScene : s.primary ? t.primaryScene : t.onceScene)}</span>
    ${s.usage?.episodes?.length ? `<span class="sc-use">${esc(t.usageTitle)} ${esc(s.usage.episodes.join(t.listSep))}${s.usage.beats?.length ? `${esc(t.pairSep)}${esc(t.beatsTitle)} ${esc(s.usage.beats.join(' · '))}` : ''}</span>` : ''}
  </header>
  <p class="sc-sum">${esc(s.summary)}</p>
  ${plate}
  ${s.variantOf ? `<p class="variant">${esc(t.variantTitle)}${esc(t.colon)}<b>${esc(s.variantOf)}</b>${esc(t.pairSep)}${esc(t.variantChanges)}${esc(t.colon)}${esc(s.changes)}</p>` : ''}
  <section class="blk">
    <h4>${esc(t.anchorsTitle)}<small>${esc(t.anchorsHint)}</small></h4>
    <ol class="anchors">${s.anchors.map((a) => `<li><b>${esc(a.name)}</b><span>${esc(a.desc)}</span></li>`).join('')}</ol>
  </section>
  <section class="blk">
    <h4>${esc(t.lightingTitle)}</h4>
    <div class="lights">${s.lighting.map((l) => `<div class="light"><i>${esc(l.state)}</i><span class="mono">${esc(l.prompt)}</span><button class="copy mini" data-copy="${esc(l.prompt)}">${esc(t.copy)}</button></div>`).join('')}</div>
  </section>
  <div class="pgroup">
    ${promptRow(t.promptMaster, s.image.prompt)}
    ${promptRow(t.promptSheet, s.image.sheet)}
    ${promptRow(t.promptNegative, s.image.negativePrompt)}
    <div class="pgroup-f"><button class="copy wide" data-copy="${esc(JSON.stringify(s, null, 2))}">${esc(t.copyJson)}</button></div>
  </div>
</article>`;
    })
    .join('\n');

  const gateList = `<ul class="gate">
  ${gates
    .map(
      (g) => `<li class="${g.ok ? 'ok' : 'bad'}"><span class="m">${g.ok ? '✓' : '✗'}</span><span>${esc(g.label)}${
        !g.ok && g.detail ? `<small>${esc(g.detail)}</small>` : g.id === 'no-names' && g.detail ? `<small>${esc(g.detail)}</small>` : ''
      }</span></li>`,
    )
    .join('\n  ')}
</ul>`;

  return `<!doctype html>
<html lang="${code}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.docTitle(doc.source))}</title>
<style>
:root{
  --paper:#eceded; --panel:#f5f6f5; --side:#e4e6e3; --ink:#191d21; --ink-2:#5b636a; --ink-3:#8c9298;
  --rule:#d2d5d0; --rule-2:#c2c6bf; --seal:#8a3324; --seal-2:#c56a4e; --seal-soft:#8a332412; --ok:#3d6b4f;
  --serif:${t.serif};
  --sans:${t.sans};
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.7 var(--sans);-webkit-font-smoothing:antialiased}
.page{max-width:1600px;margin:0 auto;padding:24px 32px 90px}
h1,h2,h3,h4{margin:0;font-weight:400}

.hd{display:flex;align-items:baseline;gap:14px;flex-wrap:wrap;border-bottom:2px solid var(--ink);padding-bottom:12px}
.hd h1{font:400 28px/1.1 var(--serif);letter-spacing:.06em}
.hd .sub{font-size:13px;color:var(--ink-2)}
.hd .right{margin-left:auto;display:flex;align-items:center;gap:10px}
.gatepill{display:inline-flex;align-items:center;gap:6px;font:500 12px/1 var(--sans);border-radius:99px;padding:6px 12px}
.gatepill.pass{color:var(--ok);border:1px solid var(--ok)}
.gatepill.fail{color:var(--seal);border:1px solid var(--seal);background:var(--seal-soft)}
.expo{font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--panel);
  border:1px solid var(--rule-2);border-radius:2px;padding:7px 11px;cursor:pointer;transition:.15s}
.expo:hover{border-color:var(--seal);color:var(--seal)}
.expo:focus-visible{outline:2px solid var(--seal);outline-offset:2px}

.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0 6px}
@media(max-width:900px){.kpis{grid-template-columns:repeat(2,1fr)}}
.kpi{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:11px 14px 9px}
.kpi .l{font:500 10px/1 var(--sans);letter-spacing:.18em;color:var(--ink-3)}
.kpi .v{font:400 28px/1.15 var(--serif);margin-top:5px}
.kpi .d{font-size:11px;color:var(--ink-2);margin-top:1px}
.kpi.accent{border-top:2px solid var(--seal)}
.galert{margin:14px 0 0;border:1px solid var(--seal);background:var(--seal-soft);border-radius:2px;
  padding:10px 14px;font-size:13px}
.galert b{color:var(--seal)}
.galert span{display:block;font-size:12px;color:var(--ink-2)}

section.top-sec{margin-top:34px}
.sec-h{display:flex;align-items:baseline;gap:12px;border-bottom:1px solid var(--rule-2);padding-bottom:8px;margin-bottom:16px}
.sec-h .no{font:500 12px/1 var(--mono);color:var(--seal)}
.sec-h h2{font:400 20px/1.2 var(--serif);letter-spacing:.05em}
.sec-h .note{margin-left:auto;font-size:12px;color:var(--ink-3)}

table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--rule);font-size:13px}
th,td{padding:8px 12px;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
th{font:500 11px/1 var(--sans);letter-spacing:.1em;color:var(--ink-3);background:var(--side)}
tr:last-child td{border-bottom:0}
td:first-child{font-family:var(--mono);font-size:12px;color:var(--ink-2);white-space:nowrap}
.mono{font:400 11.5px/1.7 var(--mono);color:var(--ink-2);word-break:break-word}

/* 场景设定卡：一排两张（方便截图宣传），卡内纵排、设定图占满卡宽 */
.cards{display:grid;grid-template-columns:1fr 1fr;gap:18px;align-items:start}
@media(max-width:1100px){.cards{grid-template-columns:1fr}}
.scene{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:18px 20px}
.sc-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;border-bottom:1px solid var(--rule-2);padding-bottom:10px}
.sc-id{font:500 12px/1 var(--mono);color:var(--seal)}
.sc-h h3{font:400 20px/1.2 var(--serif);letter-spacing:.04em}
.badge{font:500 10.5px/1 var(--sans);padding:2px 8px;border-radius:99px;border:1px solid var(--seal);color:var(--seal)}
.badge.once{border-color:var(--seal-2);color:var(--seal-2)}
.sc-use{margin-left:auto;font-size:12px;color:var(--ink-2)}
.sc-sum{margin:10px 0 12px;font:400 14.5px/1.9 var(--serif)}
.scene .blk{margin-top:16px}
.scene .pgroup{margin-top:16px}

.plate{margin:0;background:#fff;border:1px solid var(--rule-2);border-radius:2px;overflow:hidden}
.plate .zoom{display:block;width:100%;padding:0;border:0;background:none;cursor:zoom-in}
.plate .zoom:focus-visible{outline:2px solid var(--seal);outline-offset:-2px}
.plate img{display:block;width:100%;height:auto}
/* 图片弹层 */
.lightbox{position:fixed;inset:0;z-index:50;display:none;place-items:center;
  background:#191d21e6;padding:32px;cursor:zoom-out}
.lightbox.on{display:grid}
.lightbox img{max-width:100%;max-height:100%;background:#fff;border-radius:2px;
  box-shadow:0 8px 40px #0006}
.lightbox-x{position:absolute;top:18px;right:22px;font:500 13px/1 var(--sans);color:#fff;
  background:none;border:1px solid #fff6;border-radius:3px;padding:8px 12px;cursor:pointer}
.lightbox-x:hover{border-color:#fff}
.plate figcaption{font-size:11px;letter-spacing:.08em;color:var(--ink-3);padding:6px 10px;border-top:1px solid var(--rule)}
.plate-empty{display:grid;place-items:center;min-height:180px;text-align:center;
  border:1px dashed var(--rule-2);background:var(--paper);color:var(--ink-3);font-size:13px}
.plate-empty em{font-style:normal;font-size:12px;opacity:.8}
.variant{margin:10px 0 0;font-size:12.5px;color:var(--seal);background:var(--seal-soft);padding:7px 10px;border-radius:2px}
.variant b{font-family:var(--mono);font-weight:500}

.blk{margin-bottom:16px}
.blk h4{font:500 11px/1.6 var(--sans);letter-spacing:.18em;color:var(--seal);margin-bottom:8px}
.blk h4 small{display:block;letter-spacing:0;font-weight:400;color:var(--ink-3);font-size:11px}
.anchors{margin:0;padding:0 0 0 2px;list-style:none;counter-reset:an}
/* ::before 序号也是网格项，desc 必须显式钉在第二列，否则会掉进 22px 窄列一字一行 */
.anchors li{counter-increment:an;display:grid;grid-template-columns:22px minmax(0,1fr);column-gap:8px;
  padding:6px 0;border-top:1px solid var(--rule);font-size:13px}
.anchors li:first-child{border-top:0}
.anchors li::before{content:counter(an,decimal-leading-zero);grid-column:1;grid-row:1;
  font:500 11px/1.9 var(--mono);color:var(--seal)}
.anchors b{grid-column:2;font-weight:500}
.anchors span{grid-column:2;display:block;font-size:12px;color:var(--ink-2)}
.lights{display:flex;flex-direction:column;gap:6px}
.light{display:flex;align-items:baseline;gap:10px;background:var(--paper);border:1px solid var(--rule);
  border-radius:2px;padding:7px 10px}
.light i{flex:none;font-style:normal;font:500 12px/1.6 var(--sans);color:var(--ink)}
.light .mono{flex:1;min-width:0}

.pgroup{border:1px solid var(--rule);border-radius:2px;background:var(--paper);padding:4px 12px 8px;margin-top:12px}
.pr{border-bottom:1px solid var(--rule)}
.pgroup .pr:last-of-type{border-bottom:0}
.pr summary{display:flex;align-items:center;gap:10px;padding:10px 0;cursor:pointer;list-style:none;
  font:500 12px/1 var(--sans);letter-spacing:.04em}
.pr summary::-webkit-details-marker{display:none}
.pr summary::before{content:"▸";color:var(--seal);font-size:11px;transition:transform .15s}
.pr[open] summary::before{transform:rotate(90deg)}
.pr summary span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr p{margin:0 0 10px;padding:10px 12px;background:var(--panel);border:1px solid var(--rule);
  border-radius:2px;font:400 12px/1.75 var(--mono);white-space:pre-wrap;word-break:break-word}
.pgroup-f{padding:10px 0 4px}
.copy{flex:none;font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--panel);
  border:1px solid var(--rule-2);border-radius:2px;padding:4px 10px;cursor:pointer;transition:.15s}
.copy:hover{border-color:var(--seal);color:var(--seal)}
.copy:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.copy[data-done]{border-color:var(--seal);color:var(--seal)}
.copy.wide{width:100%;padding:9px}
.copy.mini{padding:2px 7px;font-size:10.5px}

.gate{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:2px 28px}
@media(max-width:900px){.gate{grid-template-columns:1fr}}
.gate li{display:flex;gap:8px;padding:5px 0;font-size:12.5px;line-height:1.55}
.gate .m{flex:none;font-weight:700}
.gate li.ok .m{color:var(--ok)}
.gate li.bad .m{color:var(--seal)}
.gate li.bad{background:var(--seal-soft);border-radius:2px;padding-left:6px}
.gate small{display:block;color:var(--ink-3)}
.gsum{margin:10px 0 0;font-size:12px;color:var(--ink-2)}
.gsum b{color:var(--seal)}

.foot{margin-top:40px;font-size:11px;color:var(--ink-3);border-top:1px solid var(--rule);padding-top:14px}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media print{
  .expo,.copy{display:none!important}
  .pr p{display:block!important}
  .pr summary::before{content:""}
  .page{max-width:none;padding:0}
  section.top-sec,.scene{page-break-inside:avoid}
  body{background:#fff}
}
</style></head><body>
<div class="page">

<header class="hd">
  <h1>${esc(doc.source)}</h1>
  <span class="sub">${esc(t.kicker)}</span>
  <span class="right">
    <span class="gatepill ${failed.length ? 'fail' : 'pass'}">${failed.length ? '✗' : '✓'} ${esc(t.gatePill(gates.length - failed.length, gates.length))}</span>
    <button class="expo" data-name="${esc(slug(doc.source))}-art.json">${esc(t.exportJson)}</button>
  </span>
</header>

<div class="kpis">
  <div class="kpi accent"><div class="l">${esc(t.kpi.scenes)}</div><div class="v">${scenes.length}</div><div class="d">${esc(t.kpi.scenesSub(primaryN, variantN))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.propsK)}</div><div class="v">${props.length}</div><div class="d">${esc(t.kpi.propsSub(stateN))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.anchors)}</div><div class="v">${anchorN}</div><div class="d">${esc(t.kpi.anchorsSub)}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.lighting)}</div><div class="v">${lightN}</div><div class="d">${esc(t.kpi.lightingSub)}</div></div>
</div>
${failed.length ? `<div class="galert"><b>✗ ${esc(t.gatesFail(failed.length))}</b>${failed.map((g) => `<span>${esc(g.label)}${g.detail ? ` — ${esc(g.detail)}` : ''}</span>`).join('')}</div>` : ''}

<section class="top-sec" id="sec-list">
  <div class="sec-h"><span class="no">01</span><h2>${esc(t.secList)}</h2></div>
  ${table(t.listCols, listRows)}
</section>

<section class="top-sec" id="sec-cards">
  <div class="sec-h"><span class="no">02</span><h2>${esc(t.secCards)}</h2></div>
  <div class="cards">
${cards}
  </div>
</section>

${props.length ? `<section class="top-sec" id="sec-prop-list">
  <div class="sec-h"><span class="no">03</span><h2>${esc(t.secPropList)}</h2></div>
  ${table(t.propListCols, propListRows)}
</section>

<section class="top-sec" id="sec-prop-cards">
  <div class="sec-h"><span class="no">04</span><h2>${esc(t.secPropCards)}</h2></div>
  <div class="cards">
${propCards}
  </div>
</section>` : ''}

<section class="top-sec" id="sec-gates">
  <div class="sec-h"><span class="no">${props.length ? '05' : '03'}</span><h2>${esc(t.secGates)}</h2></div>
  ${gateList}
  <p class="gsum">${failed.length ? `<b>${esc(t.gatesFail(failed.length))}</b>` : esc(t.gatesPass)}</p>
</section>

<p class="foot">${esc(t.colophon)}</p>
</div>

<div class="lightbox" role="dialog" aria-modal="true">
  <button class="lightbox-x" aria-label="${esc(t.closeImage)}">${esc(t.closeImage)}</button>
  <img alt="">
</div>

<script type="application/json" id="art-data">${embedDoc(doc)}</script>
<script>
const L = ${JSON.stringify({ copied: t.copied, failed: t.copyFailed })};

// 图片弹层：点图放大，点背景或 Esc 关闭
const lb = document.querySelector('.lightbox');
const lbImg = lb.querySelector('img');
function closeLb() { lb.classList.remove('on'); lbImg.removeAttribute('src'); }
document.addEventListener('click', (e) => {
  const z = e.target.closest('.zoom');
  if (z) { lbImg.src = z.dataset.src; lb.classList.add('on'); return; }
  if (e.target.closest('.lightbox')) closeLb();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLb(); });

// 复制按钮
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.copy');
  if (!btn) return;
  e.preventDefault();
  const label = btn.textContent;
  try {
    await navigator.clipboard.writeText(btn.dataset.copy);
    btn.textContent = L.copied;
    btn.dataset.done = '1';
  } catch {
    btn.textContent = L.failed;
  }
  setTimeout(() => { btn.textContent = label; delete btn.dataset.done; }, 1600);
});

// 导出：报告自己带着完整的 art.json，下载的是它原样
document.querySelector('.expo').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const url = URL.createObjectURL(
    new Blob([document.getElementById('art-data').textContent], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: btn.dataset.name });
  a.click();
  // 别立刻回收——Safari 会抢在下载读完之前撤掉 blob
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
</script>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const USAGE = `novel-art.mjs — novel-art 스킬의 결정적 도구(장면 + 소품)

  seed <outline.json>                    개요에서 art.json 골격을 미리 채움(stdout 출력, 소품은 추출 대기로 비워 둠)
  validate <art.json> [--cast c.json]    검증; 위반이 있으면 하나씩 출력하고 exit 1
                                         cast.json을 줬을 때만 「프롬프트에 캐릭터 이름 없음」 검사
  checkup <art.json> [--cast c.json]     품질 게이트 ✓/✗만 출력, 미통과가 있으면 exit 1
  render <art.json> [--html|--md]        보고서를 stdout으로 렌더링(기본 --md)
        [--lang ko|zh|en]                화면 언어 우선순위: --lang > art.json 최상위 lang 필드 > 한국어
        [--images <dir>]                 설정화 이미지 폴더, 아무 경로나 가능(현재 폴더 기준으로 해석);
                                         기본은 art.json 옆의 images/. <dir>/<slug>-sheet.png를 찾아
                                         있으면 보고서에 넣음; 이미지 경로는 「보고서가 art.json 옆에 저장된다」는 기준으로 계산
  slug <name>                            장면 이름을 안전한 파일 이름으로 변환`;

function readJson(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
}

function flag(rest, name, fallback = null) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
}

function main(argv) {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(USAGE);
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === 'seed') {
    const [path] = rest;
    if (!path) throw new Error('사용법: seed <outline.json>');
    console.log(JSON.stringify(seedFromOutline(readJson(path)), null, 2));
    return;
  }

  if (cmd === 'validate' || cmd === 'checkup') {
    const [path] = rest;
    if (!path) throw new Error(`사용법: ${cmd} <art.json> [--cast cast.json]`);
    const doc = readJson(path);
    const castPath = flag(rest, '--cast');
    const names = castPath ? castNamesOf(readJson(castPath)) : null;
    if (!castPath) console.error('⚠️ --cast가 없어 「프롬프트에 캐릭터 이름 없음」 검사를 건너뜁니다');

    if (cmd === 'checkup') {
      const gates = gateReport(doc, names);
      for (const g of gates) console.log(`${g.ok ? '✓' : '✗'} ${g.label}${!g.ok && g.detail ? ` — ${g.detail}` : ''}`);
      const failedN = gates.filter((g) => !g.ok).length;
      console.log(failedN ? `\n✗ ${failedN}개 미통과` : '\n✓ 모두 통과');
      if (failedN) process.exit(1);
      return;
    }

    const problems = validateArt(doc, names);
    if (problems.length) {
      console.error(`✗ 위반 ${problems.length}건:\n`);
      for (const x of problems) console.error('  ' + x);
      process.exit(1);
    }
    console.log(`✓ 장면 ${doc.scenes.length}개${(doc.props ?? []).length ? ` + 소품 ${doc.props.length}개` : ''} 모두 검증 통과`);
    return;
  }

  if (cmd === 'render') {
    const [path] = rest;
    if (!path) throw new Error('사용법: render <art.json> [--html|--md] [--lang ko|zh|en] [--images <dir>]');
    const doc = readJson(path);
    const lang = flag(rest, '--lang');
    for (const [src, v] of [['--lang', lang], ['art.json lang', doc?.lang]]) {
      if (v && !LANGS.includes(v)) console.error(`⚠️ ${src}=${v}는 내장 언어(${LANGS.join(' / ')})가 아니어서 한국어로 렌더링합니다`);
    }
    // 图是用户在下游出好的素材，放哪由用户定：--images 按普通命令行路径解析，
    // 不给才退回 art.json 同级的 images/。报告默认写在 art.json 旁边，
    // src 写成相对那里的路径，整个目录一起挪也不断。图不存在就渲染成占位。
    const outDir = resolve(path, '..');
    const imagesFlag = flag(rest, '--images');
    const imagesDir = imagesFlag ? resolve(imagesFlag) : join(outDir, 'images');
    for (const item of [...doc.scenes, ...(doc.props ?? [])]) {
      const abs = join(imagesDir, `${slug(item.name)}-sheet.png`);
      if (existsSync(abs)) item.sheetImage = relative(outDir, abs).split(sep).join('/');
    }
    process.stdout.write((rest.includes('--html') ? renderHtml(doc, lang) : renderMarkdown(doc, lang)) + '\n');
    return;
  }

  if (cmd === 'slug') {
    if (!rest[0]) throw new Error('사용법: slug <name>');
    console.log(slug(rest[0]));
    return;
  }

  throw new Error(`알 수 없는 명령 ${cmd}\n\n${USAGE}`);
}

// 软链安装时 argv[1] 是链接路径，两边都取 realpath 才能比得上
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  // `render ... | head` 这类管道提前关闭时安静退出，别甩 EPIPE 堆栈
  process.stdout.on('error', (e) => {
    if (e.code === 'EPIPE') process.exit(0);
    throw e;
  });
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
