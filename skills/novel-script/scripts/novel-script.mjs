#!/usr/bin/env node
// 소설 대본 — 소설 대본 기술(대본)을 위한 결정론적 도우미.
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* 기간 엔진*/
/* ------------------------------------------------------------------ */
/*
 * 발화 시간과 따로 보여 줄 행동의 시간을 합산한다. 목표 분량은 작품에서 지정한다.
 */

/*
 * 한국어 대사 시간은 기준 낭독 속도의 1.1배로 추정한다.
 *   ko  7.15자/초(공백 제외 글자 수), 한 줄 ≤ 50자
 */
export const SPEECH_DEFAULTS = {
  ko: { charsPerSecond: 7.15, maxLineChars: 50 },
};

export const DEFAULT_PARAMS = {
  ...SPEECH_DEFAULTS.ko,
  actionSeconds: 1,    // 길이를 적지 않은 독립 행동의 임시 추정값
  tolerance: 0.15,     // 러닝타임 허용 오차 ±15%
  hookWindow: 3,       // 도입을 확인할 비트 수
  minSceneSeconds: 10, // 회차의 씬 평균 길이 하한(초). 1분 회차는 장면 6개까지 — 장소마다 클립이 따로 필요하므로 긴 클립 규칙(1분 최대 6클립)과 맞춘다.
};



export const speechLangOf = () => 'ko';

export function paramsOf(doc) {
  return { ...DEFAULT_PARAMS, ...SPEECH_DEFAULTS[speechLangOf(doc)], ...(doc?.params ?? {}) };
}

/** 줄에서 초를 계산하는 데 사용되는 문자 수: 공백은 제거되고 구두점은 시간을 계산하는 데 사용됩니다(일시 중지도 시간임).*/
export const lineChars = (line) => String(line ?? '').replace(/\s+/g, '').length;

const r1 = (n) => Math.round(n * 10) / 10;
const r3 = (n) => Math.round(n * 1000) / 1000;

/** 대사와 동시에 하는 동작(delivery)은 같은 발화 시간에 담는다. */
export function sceneSeconds(scene, params = DEFAULT_PARAMS) {
  let dlg = 0;
  let act = 0;
  for (const b of scene?.flow ?? []) {
    if (typeof b?.line === 'string') dlg += lineChars(b.line) / params.charsPerSecond;
    else if (typeof b?.action === 'string') act += b.seconds ?? params.actionSeconds;
  }
  return { dialogue: r1(dlg), action: r3(act), total: r1(dlg + act) };
}

/* ------------------------------------------------------------------ */
/* stats — 품질 게이트와 공유되는 결정론적 통계를 보고합니다.*/
/* ------------------------------------------------------------------ */

export function computeStats(doc) {
  const params = paramsOf(doc);
  const episodes = [];
  const sceneTable = [];
  const byCharacter = new Map(); // C01 → { lines: [...], chars }

  for (const ep of doc?.episodes ?? []) {
    let dlg = 0;
    let act = 0;
    let lines = 0;
    (ep?.scenes ?? []).forEach((sc, idx) => {
      const sec = sceneSeconds(sc, params);
      dlg += sec.dialogue;
      act += sec.action;
      let lineCount = 0;
      for (const b of sc?.flow ?? []) {
        if (typeof b?.line !== 'string') continue;
        lineCount++;
        lines++;
        const key = b.speaker ?? '?';
        if (!byCharacter.has(key)) byCharacter.set(key, { lines: [], chars: 0 });
        const entry = byCharacter.get(key);
        entry.lines.push({ ep: ep.ep, sceneIndex: idx + 1, sceneId: sc.sceneId, line: b.line, delivery: b.delivery ?? '' });
        entry.chars += lineChars(b.line);
      }
      sceneTable.push({
        ep: ep.ep, index: idx + 1, sceneId: sc.sceneId, lighting: sc.lighting ?? '',
        characters: sc.characters ?? [], props: sc.props ?? [],
        lineCount, estSeconds: sec.total,
      });
    });
    episodes.push({
      ep: ep.ep,
      target: ep.targetSeconds,
      est: r1(dlg + act),
      dialogueSeconds: r1(dlg),
      actionSeconds: r1(act),
      lines,
      sceneCount: (ep?.scenes ?? []).length,
    });
  }

  const totals = {
    episodes: episodes.length,
    scenes: sceneTable.length,
    lines: episodes.reduce((n, e) => n + e.lines, 0),
    estSeconds: r1(episodes.reduce((n, e) => n + e.est, 0)),
    targetSeconds: episodes.reduce((n, e) => n + (e.target ?? 0), 0),
    dialogueSeconds: r1(episodes.reduce((n, e) => n + e.dialogueSeconds, 0)),
  };

  const castLines = [...byCharacter.entries()]
    .map(([id, v]) => ({ id, count: v.lines.length, chars: v.chars, lines: v.lines }))
    .sort((a, b) => b.count - a.count);

  return { params, episodes, sceneTable, castLines, totals };
}

/* ------------------------------------------------------------------ */
/* 품질 게이트*/
/* ------------------------------------------------------------------ */
/*
 * 창고의 다른 기술과 동일한 제안: 체크리스트는 모델이 읽을 텍스트가 아니라 코드입니다.
 * 업스트림 파일이 제공되지 않을 때 업스트림 조정(캐릭터/풍경 및 조명/사이다 포인트 청구)이 필요한 문
 * 명시적으로 건너뛰십시오. 조용히 지나가는 것과 거짓말하는 것 사이에는 단 한 단계만 있습니다.
 */

const thText = (s) => typeof s === 'string' && s.trim();
/** 작업 설명은 서술형이어야 합니다. 대사는 대화 필드에만 입력할 수 있으며 작업이 혼합된 경우 초를 계산할 수 없습니다.*/
const QUOTE_RE = /「|」|『|』|“|”/;

/*
 * en 화면은 아래 GATE_LABELS_EN으로 게이트 라벨만 표시층에서 번역하고, 세부 진단은 ko로 둔다.
 */
const DIAG = {
  ko: {
    ep: (n) => `${n}화`,
    under: (l, d, est, tgt) => `${l}: ${d}초 부족 (추정 ${est}s${tgt ? ` / 목표 ${tgt}s` : ''})`,
    over: (l, d, est, tgt) => `${l}: ${d}초 초과 (추정 ${est}s${tgt ? ` / 목표 ${tgt}s` : ''})`,
    noHookBeat: (l) => `${l}: hookBeat 없음 ([씬, 비트] — 훅의 구체적 이미지가 나오는 위치 지정)`,
    badHookBeat: (l, a, b) => `${l}의 hookBeat [${a}, ${b}]가 존재하지 않는 비트를 가리킴`,
    lateHook: (l, pos, w) => `${l}의 훅이 회차 전체 ${pos}번째 비트에 있어 앞 ${w}비트를 벗어남 — 콜드 오픈에서 훅의 구체적 이미지부터 보여 줄 것`,
    longLine: (l, head, n) => `${l} “${head}…” ${n}자`,
    badSpeaker: (l, sid, spk) => `${l} ${sid}의 “${spk}”가 이 씬 인물에 없음`,
    sceneRef: (l, sid) => `${l} ${sid}`,
    badChar: (ep, sid, id) => `${ep}화 ${sid}의 ${id}`,
    missingBeat: (ep, t) => `${ep}화에 “${t}” 지정 없음`,
    noScene: (ep, sid) => `${ep}화가 존재하지 않는 장면 ${sid}를 참조`,
    badLighting: (ep, sid, l) => `${ep}화 ${sid}의 조명 “${l}”이(가) 미술 설정에 등록되지 않음`,
    noProp: (ep, pid) => `${ep}화가 존재하지 않는 소품 ${pid}를 참조`,
    skipOutline: 'outline.json 미제공 — 이 게이트는 건너뜀(통과로 간주)',
    skipArt: 'art.json 미제공 — 이 게이트는 건너뜀(통과로 간주)',
    sep: '; ',
    gDuration: (tol) => `회차별 러닝타임이 목표 ±${tol}% 이내`,
    gDensity: (min) => `회차의 씬 평균 길이 ≥ ${min}초(사건을 줄여 장면마다 연기할 시간 확보)`,
    dense: (l, n, est, avg, max) => `${l}: 씬 ${n}개 / 추정 ${est}s → 씬당 평균 ${avg}초. 사건을 ${max}개 이하로 줄이거나 목표 길이를 늘릴 것`,
    gLineLength: (max) => `대사 한 줄 ≤ ${max}자`,
    gSpeaker: '화자가 이 씬 인물에 있거나 보이스오버 VO로 명시됨',
    gHookCliff: '회차마다 도입과 결말에서 전달할 내용이 적혀 있음',
    gHookOpen: (w) => `훅의 구체적 이미지가 회차 전체 앞 ${w}비트 안에 나옴(hookBeat 지정)`,
    gHasAction: '씬마다 행동이나 대사와 함께할 연기 지시가 있음',
    gActionProse: '액션은 서술체, 대사는 대사 항목에만',
    gBeatsClaimed: '개요의 사이다 포인트를 회차별로 지정',
    gRefsCharacters: '인물 참조를 개요와 대조',
    gRefsScenes: '장면/조명/소품을 미술 설정과 대조',
    notObject: 'script.json이 객체가 아님',
    noSource: 'source(작품명/원작명) 없음',
    noEpisodes: 'episodes가 비어 있음',
    badEp: (l) => `${l}의 ep는 양의 정수여야 함`,
    dupEp: (n) => `회차 번호 ${n} 중복`,
    noTarget: (l) => `${l}: targetSeconds는 양수여야 함`,
    noBeatsClaimed: (l) => `${l}: beatsClaimed 없음 (지정한 사이다 포인트, 빈 배열 가능)`,
    noScenes: (l) => `${l}: 씬이 없음`,
    sceneLabel: (l, i) => `${l} ${i}씬`,
    badSceneId: (s) => `${s}: sceneId는 S01 같은 형식이어야 함`,
    noChars: (s) => `${s}: characters 없음 (이 씬 인물 — 인물 없는 컷이면 빈 배열)`,
    emptyFlow: (s) => `${s}: 비트 흐름이 비어 있음`,
    neither: (s) => `${s}: 액션도 대사도 아닌 비트가 있음 (action과 line 중 하나만)`,
    emptyAction: (s) => `${s}: 빈 액션 비트가 있음`,
    badActionSeconds: (s) => `${s}: 행동 비트의 seconds는 0보다 큰 숫자여야 함`,
    emptyLine: (s) => `${s}: 빈 대사가 있음`,
    noSpeaker: (s) => `${s}: speaker 없는 대사가 있음`,
    gateFail: (label, detail) => `품질 게이트 미통과: ${label}${detail ? ` (${detail})` : ''}`,
    warnNoOutline: '⚠️ --outline 없음 — 인물 참조와 사이다 포인트 지정 검사를 건너뜁니다',
    warnNoArt: '⚠️ --art 없음 — 장면/조명/소품 대조를 건너뜁니다',
    failedN: (n) => `✗ ${n}개 미통과`,
    allPass: '✓ 모두 통과',
    nProblems: (n) => `✗ 위반 ${n}건:`,
    okSummary: (e, s, l, est, tgt) => `✓ ${e}화 / ${s}씬 / 대사 ${l}줄 모두 검증 통과 (추정 ${est}s${tgt ? ` / 목표 ${tgt}s` : ''})`,
    seedNote: (syn, sc, ch) => `개요 시놉시스: ${syn}  후보 장면: ${sc}  인물: ${ch}`,
    seedSep: ', ',
  },
};


const diagOf = (doc, ctx) => DIAG[ctx?.lang ?? doc?.lang] ?? DIAG.ko;

export function gateReport(doc, ctx = {}) {
  const D = diagOf(doc, ctx);
  const gates = [];
  const add = (id, label, ok, detail = '', skipped = false) => gates.push({ id, label, ok, detail, skipped });
  const eps = Array.isArray(doc?.episodes) ? doc.episodes : [];
  const params = paramsOf(doc);
  const stats = computeStats(doc);
  const bad = { density: [], duration: [], lineLen: [], speaker: [], hook: [], hookOpen: [], noAction: [], prose: [], beats: [], chars: [], scenes: [] };

  for (const [i, ep] of eps.entries()) {
    const st = stats.episodes[i];
    const label = D.ep(ep?.ep);

    // 시간 예산: 덮어쓰기와 인수가 모두 이 수준에서 차단됩니다. 세대 단계까지 알아보지 마십시오.
    if (ep?.targetSeconds > 0) {
      const lo = ep.targetSeconds * (1 - params.tolerance);
      const hi = ep.targetSeconds * (1 + params.tolerance);
      if (st.est < lo) bad.duration.push(D.under(label, r1(lo - st.est), st.est, ep.targetSeconds));
      if (st.est > hi) bad.duration.push(D.over(label, r1(st.est - hi), st.est, ep.targetSeconds));
    }

    // 씬 밀도: 1분 회차에 씬 10개처럼 사건을 몰아넣으면 컷마다 2~3초라 연기와 공간이 이어지지 않는다.
    if (st.sceneCount > 1 && st.est / st.sceneCount < params.minSceneSeconds) {
      bad.density.push(D.dense(label, st.sceneCount, st.est, r1(st.est / st.sceneCount), Math.max(1, Math.floor(st.est / params.minSceneSeconds))));
    }

    // 시작 훅 및 끝 서스펜스: 설명은 종이에 작성되어야 합니다.
    if (!thText(ep?.hook) || !thText(ep?.cliff)) bad.hook.push(label);

    // 훅는 레이블이 아니라 첫 번째 비트입니다. HookBeat 클레임 개체가 속하는 비트는 전체 에피소드의 처음 몇 비트 내에 있어야 합니다.
    {
      const hb = ep?.hookBeat;
      if (!Array.isArray(hb) || hb.length !== 2 || !Number.isInteger(hb[0]) || !Number.isInteger(hb[1])) {
        bad.hookOpen.push(D.noHookBeat(label));
      } else {
        const scene = ep?.scenes?.[hb[0] - 1];
        if (!scene || hb[1] < 1 || hb[1] > (scene.flow ?? []).length) {
          bad.hookOpen.push(D.badHookBeat(label, hb[0], hb[1]));
        } else {
          let pos = hb[1];
          for (let i = 0; i < hb[0] - 1; i++) pos += (ep.scenes[i]?.flow ?? []).length;
          if (pos > params.hookWindow) bad.hookOpen.push(D.lateHook(label, pos, params.hookWindow));
        }
      }
    }

    for (const sc of ep?.scenes ?? []) {
      const cast = new Set(sc?.characters ?? []);
      let hasAction = false;
      for (const b of sc?.flow ?? []) {
        if (typeof b?.action === 'string') {
          hasAction = true;
          if (QUOTE_RE.test(b.action)) bad.prose.push(D.sceneRef(label, sc?.sceneId ?? '?'));
        }
        if (typeof b?.line === 'string') {
          if (thText(b.delivery)) hasAction = true;
          if (lineChars(b.line) > params.maxLineChars) {
            bad.lineLen.push(D.longLine(label, b.line.slice(0, 12), lineChars(b.line)));
          }
          if (b.speaker !== 'VO' && !cast.has(b.speaker)) {
            bad.speaker.push(D.badSpeaker(label, sc?.sceneId ?? '?', b.speaker));
          }
        }
      }
      if ((sc?.flow ?? []).length > 0 && !hasAction) bad.noAction.push(D.sceneRef(label, sc?.sceneId ?? '?'));
    }
  }

  // ---- 업스트림 조정이 필요한 문 ----
  const outline = ctx.outline ?? null;
  const art = ctx.art ?? null;

  if (outline) {
    const charIds = new Set((outline.characters ?? []).map((c) => c.id));
    for (const ep of eps) {
      for (const sc of ep?.scenes ?? []) {
        for (const id of sc?.characters ?? []) {
          if (!charIds.has(id)) bad.chars.push(D.badChar(ep.ep, sc.sceneId ?? '?', id));
        }
      }
      // 사이다 포인트 주장: 시놉시스에 따르면 이 에피소드에는 폭발적인 지점이 있으므로 대본을 주장해야 합니다.
      const due = [...new Set((outline.beats ?? []).filter((b) => b.episode === ep.ep).map((b) => b.type))];
      const claimed = new Set(ep?.beatsClaimed ?? []);
      for (const t of due) if (!claimed.has(t)) bad.beats.push(D.missingBeat(ep.ep, t));
    }
  }

  if (art) {
    const sceneMap = new Map((art.scenes ?? []).map((s) => [s.id, s]));
    const propIds = new Set((art.props ?? []).map((p) => p.id));
    for (const ep of eps) {
      for (const sc of ep?.scenes ?? []) {
        const ref = sceneMap.get(sc?.sceneId);
        if (!ref) {
          bad.scenes.push(D.noScene(ep.ep, sc?.sceneId));
        } else if (thText(sc?.lighting) && !(ref.lighting ?? []).some((l) => l.state === sc.lighting)) {
          bad.scenes.push(D.badLighting(ep.ep, sc.sceneId, sc.lighting));
        }
        for (const pid of sc?.props ?? []) {
          if (!propIds.has(pid)) bad.scenes.push(D.noProp(ep.ep, pid));
        }
      }
    }
  }

  const j = (xs) => xs.join(D.sep);
  add('scene-density', D.gDensity(params.minSceneSeconds), eps.length > 0 && bad.density.length === 0, j(bad.density));
  add('duration', D.gDuration(Math.round(params.tolerance * 100)), eps.length > 0 && bad.duration.length === 0, j(bad.duration));
  add('line-length', D.gLineLength(params.maxLineChars), bad.lineLen.length === 0, j(bad.lineLen));
  add('speaker', D.gSpeaker, bad.speaker.length === 0, j(bad.speaker));
  add('hook-cliff', D.gHookCliff, eps.length > 0 && bad.hook.length === 0, j(bad.hook));
  add('hook-open', D.gHookOpen(params.hookWindow), eps.length > 0 && bad.hookOpen.length === 0, j(bad.hookOpen));
  add('has-action', D.gHasAction, eps.length > 0 && bad.noAction.length === 0, j(bad.noAction));
  add('action-prose', D.gActionProse, bad.prose.length === 0, j(bad.prose));
  add('beats-claimed', D.gBeatsClaimed, bad.beats.length === 0, outline ? j(bad.beats) : D.skipOutline, !outline);
  add('refs-characters', D.gRefsCharacters, bad.chars.length === 0, outline ? j(bad.chars) : D.skipOutline, !outline);
  add('refs-scenes', D.gRefsScenes, bad.scenes.length === 0, art ? j(bad.scenes) : D.skipArt, !art);

  return gates;
}

/* ------------------------------------------------------------------ */
/* validate                                                            */
/* ------------------------------------------------------------------ */

export function validateScript(doc, ctx = {}) {
  const D = diagOf(doc, ctx);
  const problems = [];
  const p = (msg) => problems.push(msg);
  if (!doc || typeof doc !== 'object') return [D.notObject];

  if (!thText(doc.source)) p(D.noSource);
  const eps = doc.episodes;
  if (!Array.isArray(eps) || eps.length === 0) {
    p(D.noEpisodes);
    return problems;
  }

  const seen = new Set();
  for (const ep of eps) {
    const label = D.ep(ep?.ep ?? '?');
    if (!Number.isInteger(ep?.ep) || ep.ep < 1) p(D.badEp(label));
    if (seen.has(ep?.ep)) p(D.dupEp(ep.ep));
    seen.add(ep?.ep);
    if (ep?.targetSeconds !== undefined && !(Number.isFinite(ep.targetSeconds) && ep.targetSeconds > 0)) p(D.noTarget(label));
    if (!Array.isArray(ep?.beatsClaimed)) p(D.noBeatsClaimed(label));
    if (!Array.isArray(ep?.scenes) || ep.scenes.length === 0) {
      p(D.noScenes(label));
      continue;
    }
    ep.scenes.forEach((sc, i) => {
      const sLabel = D.sceneLabel(label, i + 1);
      if (!/^S\d{2,}$/.test(sc?.sceneId ?? '')) p(D.badSceneId(sLabel));
      if (!Array.isArray(sc?.characters)) p(D.noChars(sLabel));
      if (!Array.isArray(sc?.flow) || sc.flow.length === 0) p(D.emptyFlow(sLabel));
      for (const b of sc?.flow ?? []) {
        const isAction = typeof b?.action === 'string';
        const isLine = typeof b?.line === 'string';
        if (isAction === isLine) {
          p(D.neither(sLabel));
          continue;
        }
        if (isAction && !b.action.trim()) p(D.emptyAction(sLabel));
        if (isAction && b.seconds !== undefined && !(Number.isFinite(b.seconds) && b.seconds > 0)) p(D.badActionSeconds(sLabel));
        if (isLine) {
          if (!b.line.trim()) p(D.emptyLine(sLabel));
          if (!thText(b.speaker)) p(D.noSpeaker(sLabel));
        }
      }
    });
  }

  for (const g of gateReport(doc, ctx)) {
    if (!g.ok) p(D.gateFail(g.label, g.detail));
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/* Seed — 아웃라인.json에서 결정적으로 뼈대를 미리 채움*/
/* ------------------------------------------------------------------ */
/*
 * 목표 초, 훅, 서스펜스 및 에피소드 사이다 포인트는 모두 개요에서 미리 만들어져 있습니다. 이러한 사실은 허용되지 않습니다.
 * 모델을 다시 생각했습니다. 모델이 장면을 작성할 수 있도록 장면은 공백으로 남겨집니다.
 * 한국어판: 개요에 lang이 있으면 그대로 넘겨 대사 언어(낭독 속도)와 화면 언어를 잇는다.
 */

export function seedFromOutline(outline, epRange = null, lang = null) {
  const D = DIAG[lang ?? outline?.lang] ?? DIAG.ko;
  const minutes = outline?.params?.minutesPerEpisode;
  const inRange = (n) => !epRange || (n >= epRange[0] && n <= epRange[1]);
  const episodes = (outline?.episodes ?? [])
    .filter((e) => inRange(e.ep))
    .map((e) => ({
      ep: e.ep,
      ...(minutes === undefined ? {} : { targetSeconds: minutes * 60 }),
      hook: e.hook ?? '',
      cliff: e.suspense ?? '',
      beatsClaimed: [...new Set((outline.beats ?? []).filter((b) => b.episode === e.ep).map((b) => b.type))],
      scenes: [],
      // 개요에서 가져온 참고문헌은 작성 후 삭제할 수 있습니다.
      seedNote: D.seedNote(e.synopsis ?? '', (e.sceneIds ?? []).join(D.seedSep), (e.characterIds ?? []).join(D.seedSep)),
    }));
  const out = { source: outline?.source ?? '' };
  if (typeof outline?.lang === 'string' && outline.lang) out.lang = outline.lang;
  out.episodes = episodes;
  return out;
}

/* ------------------------------------------------------------------ */
/* slug                                                                */
/* ------------------------------------------------------------------ */

export function slug(name) {
  const cleaned = String(name)
    .trim()
    .replace(/[\s/\\:*?"<>|·]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'script';
}

/* ------------------------------------------------------------------ */
/* 렌더링 — 인터페이스 카피라이팅*/
/* ------------------------------------------------------------------ */
/*
 * ko/en 내장 세 세트가 있으며(ko가 기본값이고 알 수 없는 언어는 ko로 폴백) 모든 인터페이스 카피라이팅이 이 테이블에 수집됩니다.
 */

/* 도어 라벨의 영어 매핑 및 "건너뛰기" 프롬프트: 품질 도어 패널은 보고서의 일부이며 영어 보고서가 발행될 때
 * 동적 임계값은 게이트 자체에 의해 계산되며 고정된 의미 체계만 매핑에 기록됩니다. 적중되지 않은 ID는 원래 레이블로 돌아갑니다.*/
const GATE_LABELS_EN = {
  'duration': 'Episode duration within ±{0}% of target',
  'line-length': 'Every line ≤ {0} characters',
  'speaker': 'Speaker is in the scene cast, or explicitly marked V.O.',
  'hook-cliff': 'Opening and ending described for every episode',
  'hook-open': 'The hook\'s concrete image lands within the first {0} beats (claimed by hookBeat)',
  'has-action': 'Each scene includes an action or a performance direction alongside dialogue',
  'action-prose': 'Action in narrative prose; dialogue only in dialogue entries',
  'beats-claimed': 'Outline beats claimed per episode',
  'refs-characters': 'Character references audited against the outline',
  'refs-scenes': 'Scenes / lighting / props audited against the art bible',
};
const GATE_SKIPS_EN = {
    [DIAG.ko.skipOutline]: "outline.json not provided — gate skipped (treated as passing)",
    [DIAG.ko.skipArt]: "art.json not provided — gate skipped (treated as passing)",
    'outline.json 미제공으로 검사 생략(통과 처리)': 'outline.json not provided — gate skipped (treated as passing)',
    'art.json 미제공으로 검사 생략(통과 처리)': 'art.json not provided — gate skipped (treated as passing)',
    'script.json 미제공으로 검사 생략(통과 처리)': 'script.json not provided — gate skipped (treated as passing)',
    'outline/cast 미제공으로 검사 생략(통과 처리)': 'outline/cast not provided — gate skipped (treated as passing)',
    'cast.json 미제공으로 검사 생략(통과 처리)': 'cast.json not provided — gate skipped (treated as passing)',
};

const gateText = (g, lang) => {
  if (lang !== 'en') return { label: g.label, detail: g.detail };
  const en = GATE_LABELS_EN[g.id];
  // 임계값은 여전히 문 자체에 의해 계산됩니다. 진단 라벨에 나타나는 숫자를 순서대로 입력하세요. {0} {1}
  const nums = String(g.label).match(/\d+(?:\.\d+)?/g) ?? [];
  const label = en ? en.replace(/\{(\d)\}/g, (m, i) => nums[Number(i)] ?? m) : g.label;
  return { label, detail: GATE_SKIPS_EN[g.detail] ?? g.detail };
};

const I18N = {
  ko: {
    langCode: 'ko',
    kicker: '대본',
    docTitle: (s, a, b) => `${s} · 대본${a === b ? ` (${a}화)` : ` (${a}–${b}화)`}`,
    epHead: (n) => `${n}화`,
    epRange: (a, b) => (a === b ? `${a}화` : `${a}–${b}화`),
    exportJson: 'JSON 내보내기',
    gates: '품질 게이트',
    gatesPass: '모두 통과',
    gatesFail: (n) => `${n}개 미통과`,
    gatePill: (okN, total) => `품질 게이트 ${okN} / ${total}`,
    kpi: {
      eps: '회차 수', epsSub: (sc) => `${sc}씬`,
      time: '예상 총 러닝타임', timeSub: (t) => `목표 ${t}`,
      lines: '대사', linesSub: (sec) => `대사 약 ${sec}초`,
      dlgRatio: '대사 비중', dlgRatioSub: '나머지는 화면과 액션',
      avgScene: '씬당 평균', avgSceneSub: '장면 전환은 통계일 뿐 게이트가 아님 — AI 장면 전환은 공짜',
    },
    secTiming: '러닝타임 게이지',
    secScript: '회차별 대본',
    secSceneTable: '씬 총괄표',
    secCastLines: '대사집',
    secGates: '품질 게이트',
    timingNote: (tol) => `초록 띠 = 목표 ±${tol}%; 대사는 낭독 속도로, 액션은 비트 단위로 환산`,
    scriptNote: '한 줄에 두 회차 · 씬 영역이 길면 자동으로 잘림, 펼쳐서 전체 보기',
    sceneTableNote: '자동 집계 · 모델이 쓰지 않음',
    castLinesNote: '인물별 묶음 · 목록은 최대 6줄 보이고 스크롤 · TTS 일괄 생성에 바로 연결',
    hookLabel: '오프닝 훅',
    hookAt: (sc, b) => `${sc}씬 ${b}비트에서 제시`,
    voiceBtn: '보이스 프롬프트',
    cliffLabel: '회차 결말',
    beatsLabel: '지정한 사이다 포인트',
    estLabel: (est, target) => `예상 ${est}초${target ? ` / 목표 ${target}초` : ''}`,
    sceneHead: (i) => `${i}씬`,
    voLabel: '보이스오버',
    lightingLabel: '조명',
    showScenes: '▾ 씬 전체 펼치기',
    hideScenes: '▴ 씬 접기',
    sceneCols: ['회차', '씬', '장면', '조명', '인물', '대사 줄 수', '예상 초'],
    castCols: ['인물', '대사 줄 수', '글자 수', '환산 초'],
    copyAllLines: '대사 전체 복사',
    copy: '복사', copied: '복사됨', copyFailed: '복사 실패',
    lineRef: (ep, i) => `E${String(ep).padStart(2, '0')} ${i}씬`,
    dlgSec: (s) => `${s}초`,
    fmtMin: (m, s) => `${m}분 ${s}초`,
    overBy: (s) => `${s}초 초과`,
    underBy: (s) => `${s}초 부족`,
    legendDlg: '대사', legendAct: '액션', legendBand: '목표 구간',
    unitLines: '줄', unitSec: '초',
    castMeta: (count, chars, sec) => `${count}줄 · ${chars}자 · 약 ${sec}초`,
    castProps: (c, p) => (p ? `인물: ${c}  소품: ${p}` : `인물: ${c}`),
    sep: ', ',
    colon: ': ',
    paren: (s) => ` (${s})`,
    colophon: '대본은 모델이 개요와 미술 설정을 바탕으로 썼고, 러닝타임과 참조는 스크립트가 결정적으로 검사했습니다. 스토리보드와 첫 프레임 프롬프트는 다음 단계의 일이며 이 보고서에는 없습니다.',
  },
  en: {
    langCode: 'en',
    kicker: 'Script',
    docTitle: (s, a, b) => `${s} · Script${a === b ? ` (Episode ${a})` : ` (Episodes ${a}–${b})`}`,
    epHead: (n) => `Episode ${n}`,
    epRange: (a, b) => (a === b ? `Episode ${a}` : `Episodes ${a}–${b}`),
    exportJson: 'Export JSON',
    gates: 'Quality gates',
    gatesPass: 'All passed',
    gatesFail: (n) => `${n} failed`,
    gatePill: (okN, total) => `Quality gates ${okN} / ${total}`,
    kpi: {
      eps: 'Episodes', epsSub: (sc) => `${sc} scenes`,
      time: 'Estimated runtime', timeSub: (t) => `target ${t}`,
      lines: 'Lines', linesSub: (sec) => `~${sec}s of dialogue`,
      dlgRatio: 'Dialogue ratio', dlgRatioSub: 'the rest is picture and action',
      avgScene: 'Avg per scene', avgSceneSub: 'scene changes are a statistic, not a gate — AI scene changes are free',
    },
    secTiming: 'Duration gauge',
    secScript: 'Episode scripts',
    secSceneTable: 'Scene table',
    secCastLines: 'Line book',
    secGates: 'Quality gates',
    timingNote: (tol) => `green band = target ±${tol}%; dialogue at reading speed, action per beat`,
    scriptNote: 'two episodes per row · tall scene areas clip, expand to see all',
    sceneTableNote: 'computed, never hand-written',
    castLinesNote: 'grouped by character · lists show 6 rows and scroll · feeds straight into batch TTS',
    hookLabel: 'Cold open hook',
    hookAt: (sc, b) => `lands at scene ${sc}, beat ${b}`,
    voiceBtn: 'Voice prompt',
    cliffLabel: 'Episode ending',
    beatsLabel: 'Beats claimed',
    estLabel: (est, target) => `est. ${est}s${target ? ` / target ${target}s` : ''}`,
    sceneHead: (i) => `Scene ${i}`,
    voLabel: 'V.O.',
    lightingLabel: 'Lighting',
    showScenes: '▾ Show all scenes',
    hideScenes: '▴ Collapse scenes',
    sceneCols: ['Ep', 'Scene', 'Setting', 'Lighting', 'Cast', 'Lines', 'Est. sec'],
    castCols: ['Character', 'Lines', 'Chars', 'Est. seconds'],
    copyAllLines: 'Copy all lines',
    copy: 'Copy', copied: 'Copied', copyFailed: 'Copy failed',
    lineRef: (ep, i) => `E${String(ep).padStart(2, '0')} scene ${i}`,
    dlgSec: (s) => `${s}s`,
    fmtMin: (m, s) => `${m}m ${s}s`,
    overBy: (s) => `${s}s over`,
    underBy: (s) => `${s}s under`,
    legendDlg: 'Dialogue', legendAct: 'Action', legendBand: 'Target band',
    unitLines: 'lines', unitSec: 's',
    castMeta: (count, chars, sec) => `${count} lines · ${chars} chars · ~${sec}s`,
    castProps: (c, p) => (p ? `Cast: ${c} · Props: ${p}` : `Cast: ${c}`),
    sep: ', ',
    colon: ': ',
    paren: (s) => ` (${s})`,
    colophon: 'Script written by the model against the outline and art bible; durations and references checked deterministically by script. Storyboarding and first-frame prompts belong to the next layer, not this report.',
  },
};

/** 알 수 없는 언어 대체 ko(한국어판 규칙: I18N[lang] ?? I18N.ko).*/
export const tOf = (lang) => I18N[lang] ?? I18N.ko;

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

/** 표시 이름: 업스트림 매핑이 제공되면 이름을 사용하고, 그렇지 않으면 기본 ID를 사용합니다.*/
function namer(ctx = {}, t = tOf()) {
  const charName = new Map((ctx.outline?.characters ?? []).map((c) => [c.id, c.name]));
  const sceneName = new Map((ctx.art?.scenes ?? []).map((s) => [s.id, s.name]));
  const propName = new Map((ctx.art?.props ?? []).map((p) => [p.id, p.name]));
  const voiceByName = new Map((ctx.cast?.characters ?? []).map((c) => [c.name, c?.voice?.prompt ?? '']));
  return {
    char: (id) => (id === 'VO' ? t.voLabel : charName.get(id) ?? id),
    scene: (id) => sceneName.get(id) ?? id,
    prop: (id) => propName.get(id) ?? id,
    // 스크립트 북 도킹 TTS: --cast가 지정된 경우에만 음색 프롬프트 단어를 사용할 수 있습니다(개요 이름과 캐스트 쌍).
    voice: (id) => voiceByName.get(charName.get(id) ?? '') ?? '',
  };
}

/** 인터페이스 언어: --lang > script.json 최상위 lang 필드 > ko.*/
const langOf = (doc, ctx) => ctx?.lang ?? doc?.lang ?? 'ko';

export function renderMarkdown(doc, ctx = {}) {
  const t = tOf(langOf(doc, ctx));
  const n = namer(ctx, t);
  const stats = computeStats(doc);
  const eps = doc.episodes;
  const first = eps[0]?.ep;
  const last = eps[eps.length - 1]?.ep;
  const out = [`# ${t.docTitle(doc.source, first, last)}`, ''];

  for (const [i, ep] of eps.entries()) {
    const st = stats.episodes[i];
    out.push(`## ${t.epHead(ep.ep)}`, '');
    out.push(`> ${t.estLabel(st.est, ep.targetSeconds)} · ${t.hookLabel}${t.colon}${ep.hook}${Array.isArray(ep.hookBeat) ? t.paren(t.hookAt(ep.hookBeat[0], ep.hookBeat[1])) : ''} · ${t.cliffLabel}${t.colon}${ep.cliff}`);
    if (ep.beatsClaimed.length) out.push(`> ${t.beatsLabel}${t.colon}${ep.beatsClaimed.join(t.sep)}`);
    out.push('');
    ep.scenes.forEach((sc, idx) => {
      out.push(`### ${t.sceneHead(idx + 1)} · ${n.scene(sc.sceneId)}${sc.lighting ? t.paren(sc.lighting) : ''}`, '');
      if (sc.characters.length) out.push(t.castProps(sc.characters.map(n.char).join(t.sep), sc.props?.length ? sc.props.map(n.prop).join(t.sep) : ''), '');
      for (const b of sc.flow) {
        if (typeof b.action === 'string') out.push(b.action, '');
        else out.push(`**${n.char(b.speaker)}**${b.delivery ? t.paren(b.delivery) : ''}${t.colon}${b.line}`, '');
      }
    });
  }

  out.push('---', '', `## ${t.secSceneTable}`, '', mdHead(t.sceneCols));
  for (const row of stats.sceneTable) {
    out.push(mdRow([row.ep, row.index, n.scene(row.sceneId), row.lighting, row.characters.map(n.char).join(t.sep), row.lineCount, row.estSeconds]));
  }
  out.push('', `## ${t.secCastLines}`, '', mdHead(t.castCols));
  for (const c of stats.castLines) {
    out.push(mdRow([n.char(c.id), c.count, c.chars, r1(c.chars / stats.params.charsPerSecond)]));
  }
  out.push('');
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* render — html                                                       */
/* ------------------------------------------------------------------ */
/*
 * 다른 세 보고서와 동일한 시각적 언어: 차가운 회색 시트 + 녹슨 빨간색 임프린트, 1600 너비,
 * 외부 종속성이 없습니다. 디자인 규칙은 reference/report-style.md를 참조하세요.
 */

function embedDoc(doc) {
  return JSON.stringify(doc).replace(/</g, '\\u003c');
}

export function renderHtml(doc, ctx = {}) {
  const lang = langOf(doc, ctx);
  const t = tOf(lang);
  const n = namer(ctx, t);
  const stats = computeStats(doc);
  const gates = gateReport(doc, { ...ctx, lang });
  const failed = gates.filter((g) => !g.ok);
  const eps = doc.episodes;
  const first = eps[0]?.ep;
  const last = eps[eps.length - 1]?.ep;
  const tolPct = Math.round(stats.params.tolerance * 100);

  const fmtMin = (sec) => t.fmtMin(Math.floor(sec / 60), Math.round(sec % 60));
  const dlgRatio = stats.totals.estSeconds ? Math.round((stats.totals.dialogueSeconds / stats.totals.estSeconds) * 100) : 0;
  const avgScene = stats.totals.scenes ? r1(stats.totals.estSeconds / stats.totals.scenes) : 0;

  // ---- 지속 시간 측정기: 각 에피소드마다 한 줄씩, 대상 간격은 녹색 벨트로 그려지고, 줄/액션이 쌓입니다. ----
  const scaleMax = Math.max(...stats.episodes.map((e) => Math.max(e.est, (e.target ?? 0) * (1 + stats.params.tolerance)))) * 1.08;
  const timingRows = stats.episodes
    .map((e) => {
      const lo = e.target * (1 - stats.params.tolerance);
      const hi = e.target * (1 + stats.params.tolerance);
      const inBand = e.est >= lo && e.est <= hi;
      const pct = (v) => `${r1((v / scaleMax) * 100)}%`;
      const status = !e.target || inBand ? '' : ` <b class="over">${esc(e.est > hi ? t.overBy(r1(e.est - hi)) : t.underBy(r1(lo - e.est)))}</b>`;
      return `<div class="trow">
  <span class="tep">E${String(e.ep).padStart(2, '0')}</span>
  <div class="track">
    ${e.target ? `<span class="band" style="left:${pct(lo)};width:${pct(hi - lo)}"></span>` : ''}
    <span class="fill dlg" style="width:${pct(e.dialogueSeconds)}"></span>
    <span class="fill act" style="left:${pct(e.dialogueSeconds)};width:${pct(e.actionSeconds)}"></span>
  </div>
  <span class="tval${inBand ? ' okc' : ''}">${e.est}s${e.target ? ` / ${e.target}s` : ''}${status}</span>
</div>`;
    })
    .join('\n');

  // ---- 에피소드 대본 ----
  const epBlocks = eps
    .map((ep, i) => {
      const st = stats.episodes[i];
      const scenesHtml = ep.scenes
        .map((sc, idx) => {
          const flow = sc.flow
            .map((b, bi) => {
              const hooked = Array.isArray(ep.hookBeat) && ep.hookBeat[0] === idx + 1 && ep.hookBeat[1] === bi + 1;
              const hk = hooked ? ' hooked' : '';
              return typeof b.action === 'string'
                ? `<p class="act-line${hk}"${hooked ? ` title="${esc(t.hookLabel)}"` : ''}>${esc(b.action)}</p>`
                : `<div class="dlg-line${hk}"><span class="who">${esc(n.char(b.speaker))}${b.delivery ? `<i>${esc(b.delivery)}</i>` : ''}</span><span class="said">${esc(b.line)}</span><button class="copy mini" data-copy="${esc(b.line)}">${esc(t.copy)}</button></div>`;
            })
            .join('\n');
          return `<section class="scene-blk">
  <header class="scene-h">
    <b>${esc(t.sceneHead(idx + 1))}</b>
    <span class="chip">${esc(sc.sceneId)} ${esc(n.scene(sc.sceneId))}</span>
    ${sc.lighting ? `<span class="chip lite">${esc(t.lightingLabel)} · ${esc(sc.lighting)}</span>` : ''}
    ${sc.characters.map((id) => `<span class="chip">${esc(n.char(id))}</span>`).join('')}
    ${(sc.props ?? []).map((id) => `<span class="chip prop">${esc(n.prop(id))}</span>`).join('')}
  </header>
  ${flow}
</section>`;
        })
        .join('\n');
      return `<article class="ep" id="ep-${ep.ep}">
  <header class="ep-h">
    <span class="ep-n">E${String(ep.ep).padStart(2, '0')}</span>
    <span class="ep-est">${esc(t.estLabel(st.est, ep.targetSeconds))}</span>
    ${ep.beatsClaimed.map((b) => `<i class="bt">${esc(b)}</i>`).join('')}
  </header>
  <div class="hk"><b>${esc(t.hookLabel)}</b><span>${esc(ep.hook)}${Array.isArray(ep.hookBeat) ? ` <i class="hookat">${esc(t.hookAt(ep.hookBeat[0], ep.hookBeat[1]))}</i>` : ''}</span></div>
  <div class="scenes clip">
  ${scenesHtml}
  </div>
  <button class="scmore">${esc(t.showScenes)}</button>
  <div class="hk cliff"><b>${esc(t.cliffLabel)}</b><span>${esc(ep.cliff)}</span></div>
</article>`;
    })
    .join('\n');

  // ---- 목록 표시 / 스크립트 북 ----
  const table = (cols, rows) =>
    `<table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n')}</tbody></table>`;

  const sceneRows = stats.sceneTable.map((row) => [
    String(row.ep), String(row.index), esc(`${row.sceneId} ${n.scene(row.sceneId)}`), esc(row.lighting),
    esc(row.characters.map(n.char).join(t.sep)), String(row.lineCount), String(row.estSeconds),
  ]);

  const castBlocks = stats.castLines
    .map((c) => {
      const allText = c.lines.map((l) => l.line).join('\n');
      return `<section class="cast-blk">
  <header class="cast-h">
    <b>${esc(n.char(c.id))}</b>
    <span class="cast-meta">${esc(t.castMeta(c.count, c.chars, r1(c.chars / stats.params.charsPerSecond)))}</span>
    ${n.voice(c.id) ? `<button class="copy" data-copy="${esc(n.voice(c.id))}">${esc(t.voiceBtn)}</button>` : ''}
    <button class="copy" data-copy="${esc(allText)}">${esc(t.copyAllLines)}</button>
  </header>
  <ol class="cast-lines">${c.lines.map((l) => `<li><i>${esc(t.lineRef(l.ep, l.sceneIndex))}</i><span>${esc(l.line)}</span>${l.delivery ? `<em>${esc(l.delivery)}</em>` : ''}</li>`).join('')}</ol>
</section>`;
    })
    .join('\n');

  const gateList = `<ul class="gate">
  ${gates
    .map(
      (g) => `<li class="${g.ok ? 'ok' : 'bad'}"><span class="m">${g.ok ? '✓' : '✗'}</span><span>${esc(gateText(g, t.langCode).label)}${
        (!g.ok && g.detail) || (g.ok && g.skipped) ? `<small>${esc(gateText(g, t.langCode).detail)}</small>` : ''
      }</span></li>`,
    )
    .join('\n  ')}
</ul>`;

  return `<!doctype html>
<html lang="${t.langCode}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.docTitle(doc.source, first, last))}</title>
<style>
:root{
  --paper:#eceded; --panel:#f5f6f5; --side:#e4e6e3; --ink:#191d21; --ink-2:#5b636a; --ink-3:#8c9298;
  --rule:#d2d5d0; --rule-2:#c2c6bf; --seal:#8a3324; --seal-2:#c56a4e; --seal-soft:#8a332412; --ok:#3d6b4f;
  --band:#3d6b4f22;
  --serif:${t.langCode === 'ko' ? '"AppleMyungjo","Noto Serif KR",' : ''}"Songti SC","STSong","Source Han Serif SC","Noto Serif CJK SC",${t.langCode === 'ko' ? '' : '"AppleMyungjo","Noto Serif KR",'}Georgia,serif;
  --sans:${t.langCode === 'ko' ? '"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",' : ''}"PingFang SC","Hiragino Sans GB","Microsoft YaHei",${t.langCode === 'ko' ? '' : '"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",'}system-ui,-apple-system,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.7 var(--sans);-webkit-font-smoothing:antialiased}
.page{max-width:1600px;margin:0 auto;padding:24px 32px 90px}
h1,h2,h3{margin:0;font-weight:400}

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

.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin:18px 0 6px}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,1fr)}}
.kpi{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:11px 14px 9px}
.kpi .l{font:500 10px/1 var(--sans);letter-spacing:.18em;color:var(--ink-3)}
.kpi .v{font:400 28px/1.15 var(--serif);margin-top:5px}
.kpi .v small{font:400 14px var(--serif);color:var(--ink-2)}
.kpi .d{font-size:11px;color:var(--ink-2);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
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

/* duration gauge */
.timing{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:16px 20px 10px}
.trow{display:grid;grid-template-columns:44px minmax(0,1fr) 220px;gap:12px;align-items:center;padding:5px 0}
.tep{font:500 12px/1 var(--mono);color:var(--ink-2)}
.track{position:relative;height:18px;background:var(--paper);border:1px solid var(--rule);border-radius:2px;overflow:hidden}
.band{position:absolute;top:0;bottom:0;background:var(--band)}
.fill{position:absolute;top:2px;bottom:2px;border-radius:1px}
.fill.dlg{left:0;background:var(--seal)}
.fill.act{background:var(--seal-2)}
.tval{font:500 12px/1.5 var(--sans);color:var(--ink-2)}
.tval.okc{color:var(--ok)}
.tval .over{color:var(--seal);font-weight:600}
.legend{display:flex;gap:18px;font-size:12px;color:var(--ink-2);margin:8px 0 2px}
.legend i{font-style:normal;display:inline-flex;align-items:center;gap:6px}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px}

/* episode scripts: two per row; scene area clips at 300px with a fade, expandable */
.eps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;align-items:start}
.eps.solo{grid-template-columns:minmax(0,1fr)}
@media(max-width:1100px){.eps{grid-template-columns:minmax(0,1fr)}}
.ep{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:18px 22px}
.scenes{position:relative}
.scenes.clip{max-height:300px;overflow:hidden}
.scenes.clip::after{content:'';position:absolute;left:0;right:0;bottom:0;height:70px;
  background:linear-gradient(180deg,transparent,var(--panel));pointer-events:none}
.scmore{display:block;width:100%;margin-top:8px;font:500 11.5px/1 var(--sans);letter-spacing:.06em;
  color:var(--ink-2);background:var(--paper);border:1px solid var(--rule-2);border-radius:2px;
  padding:7px 0;cursor:pointer;transition:.15s}
.scmore:hover{border-color:var(--seal);color:var(--seal)}
.scmore:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.ep-h{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;border-bottom:1px solid var(--rule-2);padding-bottom:10px}
.ep-n{font:400 22px/1 var(--serif);letter-spacing:.04em;color:var(--seal)}
.ep-est{font-size:12.5px;color:var(--ink-2)}
.bt{font-style:normal;font-size:11px;padding:2px 8px;border:1px solid var(--seal);border-radius:99px;color:var(--seal)}
.hk{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:10px;font-size:13px;padding:10px 0;border-bottom:1px solid var(--rule)}
.hk.cliff{border-bottom:0;border-top:1px solid var(--rule)}
.hk b{font:500 11px/1.9 var(--sans);letter-spacing:.14em;color:var(--seal);white-space:nowrap}
.scene-blk{margin-top:14px}
.scene-h{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap;margin-bottom:8px}
.scene-h b{font:500 13px var(--serif);letter-spacing:.06em}
.chip{font:400 10.5px/1.6 var(--mono);border:1px solid var(--rule-2);border-radius:2px;
  padding:0 6px;background:var(--paper);color:var(--ink-2)}
.chip.lite{border-color:var(--seal-2);color:var(--seal-2)}
.chip.prop{border-color:var(--seal);color:var(--seal)}
.act-line{margin:8px 0;font:400 13.5px/1.9 var(--sans);color:var(--ink-2)}
.act-line.hooked,.dlg-line.hooked{border-left:2px solid var(--seal);padding-left:10px;background:var(--seal-soft)}
.hookat{font-style:normal;font-size:11px;padding:1px 8px;border:1px solid var(--seal);border-radius:99px;color:var(--seal);margin-left:8px;white-space:nowrap}
.dlg-line{display:grid;grid-template-columns:150px minmax(0,1fr) auto;gap:12px;align-items:baseline;
  padding:5px 0 5px 10px;border-left:2px solid var(--rule-2)}
.dlg-line:hover{border-left-color:var(--seal)}
.who{font:500 13px/1.6 var(--serif)}
.who i{display:block;font:400 11px var(--sans);color:var(--ink-3);font-style:normal}
.said{font:400 14.5px/1.8 var(--serif)}
.dlg-line .copy{opacity:0;transition:.15s}
.dlg-line:hover .copy{opacity:1}

/* tables */
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--rule);font-size:13px}
th,td{padding:8px 12px;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
th{font:500 11px/1 var(--sans);letter-spacing:.1em;color:var(--ink-3);background:var(--side)}
tr:last-child td{border-bottom:0}
td:first-child{font-family:var(--mono);font-size:12px;color:var(--ink-2);white-space:nowrap}

/* line book: two per row; lists capped at 6 rows, scroll vertically */
.casts{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
@media(max-width:1100px){.casts{grid-template-columns:minmax(0,1fr)}}
.cast-blk{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:14px 18px}
.cast-h{display:flex;align-items:baseline;gap:12px;border-bottom:1px solid var(--rule-2);padding-bottom:8px}
.cast-h b{font:400 17px/1.2 var(--serif);letter-spacing:.04em}
.cast-meta{font-size:12px;color:var(--ink-2)}
.cast-h .copy{margin-left:auto}
.cast-lines{margin:8px 0 0;padding:0 6px 0 0;list-style:none;max-height:186px;overflow-y:auto;
  scrollbar-width:thin;scrollbar-color:var(--rule-2) transparent}
.cast-lines::-webkit-scrollbar{width:6px}
.cast-lines::-webkit-scrollbar-thumb{background:var(--rule-2);border-radius:3px}
.cast-lines li{display:grid;grid-template-columns:110px minmax(0,1fr) auto;gap:12px;align-items:baseline;
  padding:4.5px 0;border-top:1px solid var(--rule);font-size:13px}
.cast-lines li:first-child{border-top:0}
.cast-lines i{font:400 11px/1.8 var(--mono);color:var(--ink-3);font-style:normal}
.cast-lines span{font-family:var(--serif)}
.cast-lines em{font-style:normal;font-size:11.5px;color:var(--ink-3)}

.copy{flex:none;font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--paper);
  border:1px solid var(--rule-2);border-radius:2px;padding:4px 10px;cursor:pointer;transition:.15s}
.copy:hover{border-color:var(--seal);color:var(--seal)}
.copy:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.copy[data-done]{border-color:var(--seal);color:var(--seal)}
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
  .expo,.copy,.scmore{display:none!important}
  .scenes.clip{max-height:none}
  .scenes.clip::after{display:none}
  .cast-lines{max-height:none;overflow:visible}
  .eps,.casts{grid-template-columns:minmax(0,1fr)}
  .page{max-width:none;padding:0}
  section.top-sec,.ep,.cast-blk{page-break-inside:avoid}
  body{background:#fff}
}
</style></head><body>
<div class="page">

<header class="hd">
  <h1>${esc(doc.source)}</h1>
  <span class="sub">${esc(t.kicker)} · ${esc(t.epRange(first, last))}</span>
  <span class="right">
    <span class="gatepill ${failed.length ? 'fail' : 'pass'}">${failed.length ? '✗' : '✓'} ${esc(t.gatePill(gates.length - failed.length, gates.length))}</span>
    <button class="expo" data-name="${esc(slug(doc.source))}-script.json">${esc(t.exportJson)}</button>
  </span>
</header>

<div class="kpis">
  <div class="kpi accent"><div class="l">${esc(t.kpi.eps)}</div><div class="v">${stats.totals.episodes}</div><div class="d">${esc(t.kpi.epsSub(stats.totals.scenes))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.time)}</div><div class="v">${esc(fmtMin(stats.totals.estSeconds))}</div><div class="d">${stats.totals.targetSeconds ? esc(t.kpi.timeSub(fmtMin(stats.totals.targetSeconds))) : ''}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.lines)}</div><div class="v">${stats.totals.lines} <small>${esc(t.unitLines)}</small></div><div class="d">${esc(t.kpi.linesSub(stats.totals.dialogueSeconds))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.dlgRatio)}</div><div class="v">${dlgRatio}<small>%</small></div><div class="d">${esc(t.kpi.dlgRatioSub)}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.avgScene)}</div><div class="v">${avgScene} <small>${esc(t.unitSec)}</small></div><div class="d">${esc(t.kpi.avgSceneSub)}</div></div>
</div>
${failed.length ? `<div class="galert"><b>✗ ${esc(t.gatesFail(failed.length))}</b>${failed.map((g) => `<span>${esc(gateText(g, t.langCode).label)}${g.detail ? ` — ${esc(gateText(g, t.langCode).detail)}` : ''}</span>`).join('')}</div>` : ''}

<section class="top-sec" id="sec-timing">
  <div class="sec-h"><span class="no">01</span><h2>${esc(t.secTiming)}</h2><span class="note">${esc(t.timingNote(tolPct))}</span></div>
  <div class="timing">
    <div class="legend">
      <i><span class="sw" style="background:var(--seal)"></span>${esc(t.legendDlg)}</i>
      <i><span class="sw" style="background:var(--seal-2)"></span>${esc(t.legendAct)}</i>
      <i><span class="sw" style="background:var(--band)"></span>${esc(t.legendBand)}</i>
    </div>
${timingRows}
  </div>
</section>

<section class="top-sec" id="sec-script">
  <div class="sec-h"><span class="no">02</span><h2>${esc(t.secScript)}</h2><span class="note">${eps.length > 1 ? esc(t.scriptNote) : ''}</span></div>
  <div class="eps${eps.length > 1 ? '' : ' solo'}">
${epBlocks}
  </div>
</section>

<section class="top-sec" id="sec-scenes">
  <div class="sec-h"><span class="no">03</span><h2>${esc(t.secSceneTable)}</h2><span class="note">${esc(t.sceneTableNote)}</span></div>
  ${table(t.sceneCols, sceneRows)}
</section>

<section class="top-sec" id="sec-cast">
  <div class="sec-h"><span class="no">04</span><h2>${esc(t.secCastLines)}</h2><span class="note">${esc(t.castLinesNote)}</span></div>
  <div class="casts">
${castBlocks}
  </div>
</section>

<section class="top-sec" id="sec-gates">
  <div class="sec-h"><span class="no">05</span><h2>${esc(t.secGates)}</h2></div>
  ${gateList}
  <p class="gsum">${failed.length ? `<b>${esc(t.gatesFail(failed.length))}</b>` : esc(t.gatesPass)}</p>
</section>

<p class="foot">${esc(t.colophon)}</p>
</div>

<script type="application/json" id="script-data">${embedDoc(doc)}</script>
<script>
const L = ${JSON.stringify({ copied: t.copied, failed: t.copyFailed, show: t.showScenes, hide: t.hideScenes })};

// episode scripts: scene areas clip at 300px; short ones unclip, tall ones toggle
document.querySelectorAll('.scmore').forEach((btn) => {
  const zone = btn.previousElementSibling;
  if (zone.scrollHeight <= 320) {
    zone.classList.remove('clip');
    btn.remove();
    return;
  }
  btn.addEventListener('click', () => {
    const clipped = zone.classList.toggle('clip');
    btn.textContent = clipped ? L.show : L.hide;
    if (clipped) zone.closest('.ep').scrollIntoView({ block: 'nearest' });
  });
});

// copy buttons (a single line / a character's whole line book)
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

// export: the report carries the full script.json; the download is it verbatim
document.querySelector('.expo').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const url = URL.createObjectURL(
    new Blob([document.getElementById('script-data').textContent], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: btn.dataset.name });
  a.click();
  // don't revoke right away — Safari kills the blob before the download finishes reading it
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
</script>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const USAGE = `novel-script.mjs — novel-script 스킬의 결정적 도구(대본)

  seed <outline.json> [--eps 1-6] [--out 새 파일]    개요로 회차별 뼈대를 미리 채움
       [--lang ko]                       seedNote 언어(기본: 개요의 lang, 없으면 ko)
  validate <script.json> [--outline o.json] 검증; 위반이 있으면 한 줄씩 출력하고 exit 1
           [--art a.json]                   상위 파일을 줘야 대조(인물 / 장면·조명·소품 / 사이다 포인트 지정)
           [--lang ko]                   진단 메시지 언어(기본 ko, 또는 script.json의 lang)
  checkup <script.json> [--outline] [--art] 품질 게이트 ✓/✗만 출력, 미통과가 있으면 exit 1
  render <script.json> [--html|--md]        보고서를 stdout으로 렌더링(기본 --md)
         [--lang ko|en]                  보고서 화면 언어(기본 한국어, 또는 script.json의 lang)
         [--outline o.json] [--art a.json]  상위 파일을 주면 ID를 이름으로 표시
         [--cast cast.json]                 대사집에 인물별 보이스 프롬프트 포함(TTS 연결)
  slug <name>                               작품명을 안전한 파일 이름으로

  한국어 대사 낭독 속도 기본값은 초당 7.15자(기준 속도의 1.1배)입니다.
  (script.json의 lang > 대사 문자 자동 감지 > ko; params.charsPerSecond로 덮어쓰기 가능).`;

function readJson(path) {
  const bytes = readFileSync(resolve(path));
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes));
}

function flag(rest, name, fallback = null) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
}

function loadCtx(rest) {
  const get = (name) => {
    const path = flag(rest, name);
    return path ? readJson(path) : null;
  };
  return { outline: get('--outline'), art: get('--art'), cast: get('--cast') };
}

function output(text, rest) {
  const file = flag(rest, '--out');
  if (file) writeFileSync(resolve(file), text + '\n', { flag: 'wx' });
  else process.stdout.write(text + '\n');
}

function main(argv) {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(USAGE);
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === 'seed') {
    const [path] = rest;
    if (!path) throw new Error('사용법: seed <outline.json> [--eps 1-6] [--lang ko]');
    const range = flag(rest, '--eps');
    let epRange = null;
    if (range) {
      const m = String(range).match(/^(\d+)-(\d+)$/) ?? String(range).match(/^(\d+)$/);
      if (!m) throw new Error('--eps는 3 또는 1-6 형식');
      epRange = m[2] ? [Number(m[1]), Number(m[2])] : [Number(m[1]), Number(m[1])];
    }
    output(JSON.stringify(seedFromOutline(readJson(path), epRange, flag(rest, '--lang')), null, 2), rest);
    return;
  }

  if (cmd === 'validate' || cmd === 'checkup') {
    const [path] = rest;
    if (!path) throw new Error(`사용법: ${cmd} <script.json> [--outline o.json] [--art a.json] [--lang ko]`);
    const doc = readJson(path);
    const ctx = loadCtx(rest);
    const lang = flag(rest, '--lang');
    if (lang) ctx.lang = lang;
    const D = diagOf(doc, ctx);
    if (!ctx.outline) console.error(D.warnNoOutline);
    if (!ctx.art) console.error(D.warnNoArt);

    if (cmd === 'checkup') {
      const gates = gateReport(doc, { ...ctx, lang });
      for (const g of gates) console.log(`${g.ok ? '✓' : '✗'} ${g.label}${!g.ok && g.detail ? ` — ${g.detail}` : ''}`);
      const failedN = gates.filter((g) => !g.ok).length;
      console.log(`\n${failedN ? D.failedN(failedN) : D.allPass}`);
      if (failedN) process.exit(1);
      return;
    }

    const problems = validateScript(doc, ctx);
    if (problems.length) {
      console.error(`${D.nProblems(problems.length)}\n`);
      for (const x of problems) console.error('  ' + x);
      process.exit(1);
    }
    const st = computeStats(doc);
    console.log(D.okSummary(st.totals.episodes, st.totals.scenes, st.totals.lines, st.totals.estSeconds, st.totals.targetSeconds));
    return;
  }

  if (cmd === 'render') {
    const [path] = rest;
    if (!path) throw new Error('사용법: render <script.json> [--html|--md] [--lang ko|en] [--outline o.json] [--art a.json]');
    const doc = readJson(path);
    const ctx = loadCtx(rest);
    const lang = flag(rest, '--lang');
    if (lang) ctx.lang = lang;
    output(rest.includes('--html') ? renderHtml(doc, ctx) : renderMarkdown(doc, ctx), rest);
    return;
  }

  if (cmd === 'slug') {
    if (!rest[0]) throw new Error('사용법: slug <name>');
    console.log(slug(rest[0]));
    return;
  }

  throw new Error(`알 수 없는 명령 ${cmd}\n\n${USAGE}`);
}

// 소프트 링크를 설치할 때 argv[1]이 링크 경로입니다. 양쪽에서 realpath를 취해야만 비교할 수 있습니다.
function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  // `render ... | head` 이런 종류의 파이프가 일찍 닫히면 조용히 종료하고 EPIPE 스택을 덤프하지 마십시오.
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
