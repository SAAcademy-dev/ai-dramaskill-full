#!/usr/bin/env node
// novel-script — deterministic helpers for the novel-script skill (剧本).
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { readFileSync, realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* 时长引擎                                                             */
/* ------------------------------------------------------------------ */
/*
 * 剧本层不分镜头（分镜是下一个 skill 的活），但时长预算必须在这层守住：
 * AI 短剧一集就是三分钟上下，台词写超了后面全盘返工。
 *
 * 估算模型：台词秒数 = 非空白字符数 ÷ 语速；动作节拍按固定秒数计。
 * 是估算不是秒表，所以容差给到 ±15%（可配）——但估算也比不算强得多，
 * 一集写到五分钟的剧本在这里就会被拦下，不会流到生成环节才发现。
 */

/*
 * 대사 언어별 기본값(한국어판 추가). 한 호흡 ≈ 7.8초라는 같은 기준에서 나온 값:
 *   ko  6.5음절/초(공백 제외 글자 수), 한 줄 ≤ 50자
 *   zh  4.5字/초, 한 줄 ≤ 35字(원본 값)
 * 대사 언어 결정: params 명시값 > JSON 최상위 lang(ko/zh) > 대사 문자 자동 감지(한글 vs 한자) > ko.
 * 보고서 화면 언어(--lang)는 낭독 속도에 영향을 주지 않는다 — 중국어 대본을 한국어 화면으로 봐도 4.5.
 */
export const SPEECH_DEFAULTS = {
  ko: { charsPerSecond: 6.5, maxLineChars: 50 },
  zh: { charsPerSecond: 4.5, maxLineChars: 35 },
};

export const DEFAULT_PARAMS = {
  charsPerSecond: 6.5, // 한국어 기본 낭독 속도(음절/초) — 중국어는 SPEECH_DEFAULTS.zh
  actionSeconds: 2.5,  // 액션 비트 하나의 추정 시간
  tolerance: 0.15,     // 러닝타임 허용 오차 ±15%
  maxLineChars: 50,    // 대사 한 줄 상한 — 한 호흡에 못 하는 대사는 생성도 안 된다(중국어 35)
  hookWindow: 3,       // 오프닝 훅은 회차 전체 앞 몇 비트 안에 — 숏드라마는 첫 3초가 승부
};

const HANGUL_RE = /[가-힯ᄀ-ᇿ㄰-㆏]/g;
const HAN_RE = /[㐀-䶿一-鿿]/g;

/** 대사 언어: JSON 최상위 lang(ko/zh) > 대사 문자 감지(한글 수 vs 한자 수) > ko. */
export function speechLangOf(doc) {
  if (SPEECH_DEFAULTS[doc?.lang]) return doc.lang;
  let hangul = 0;
  let han = 0;
  for (const ep of doc?.episodes ?? []) {
    for (const sc of ep?.scenes ?? []) {
      for (const b of sc?.flow ?? []) {
        if (typeof b?.line !== 'string') continue;
        hangul += (b.line.match(HANGUL_RE) ?? []).length;
        han += (b.line.match(HAN_RE) ?? []).length;
      }
    }
  }
  return han > hangul ? 'zh' : 'ko';
}

export function paramsOf(doc) {
  return { ...DEFAULT_PARAMS, ...SPEECH_DEFAULTS[speechLangOf(doc)], ...(doc?.params ?? {}) };
}

/** 台词计秒用的字符数：去空白，标点算时间（停顿也是时间）。 */
export const lineChars = (line) => String(line ?? '').replace(/\s+/g, '').length;

const r1 = (n) => Math.round(n * 10) / 10;

/** 一场戏的估秒。flow 里台词按语速折算，动作节拍按固定秒数。 */
export function sceneSeconds(scene, params = DEFAULT_PARAMS) {
  let dlg = 0;
  let act = 0;
  for (const b of scene?.flow ?? []) {
    if (typeof b?.line === 'string') dlg += lineChars(b.line) / params.charsPerSecond;
    else if (typeof b?.action === 'string') act += params.actionSeconds;
  }
  return { dialogue: r1(dlg), action: r1(act), total: r1(dlg + act) };
}

/* ------------------------------------------------------------------ */
/* stats — 报告与质量门共用的确定性统计                                   */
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
/* 质量门                                                               */
/* ------------------------------------------------------------------ */
/*
 * 与仓库里其他 skill 同一主张：checklist 是代码，不是给模型读的文字。
 * 需要上游对账的门（角色 / 场景与光照 / 爽点认领）在没给上游文件时
 * 明说跳过——静默通过和撒谎只差一步。
 */

const thText = (s) => typeof s === 'string' && s.trim();
/** 动作描述必须是叙述体——台词只能进 dialogue 字段，混进 action 就没法计秒。 */
const QUOTE_RE = /「|」|『|』|“|”/;

/*
 * 진단 문구(검증기·품질 게이트·CLI). 기본은 ko, zh는 원본 문구 그대로.
 * en 화면은 아래 GATE_LABELS_EN으로 게이트 라벨만 표시층에서 번역하고, 세부 진단은 ko로 둔다.
 */
const DIAG = {
  ko: {
    ep: (n) => `${n}화`,
    under: (l, d, est, tgt) => `${l}: ${d}초 부족 (추정 ${est}s / 목표 ${tgt}s)`,
    over: (l, d, est, tgt) => `${l}: ${d}초 초과 (추정 ${est}s / 목표 ${tgt}s)`,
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
    gLineLength: (max) => `대사 한 줄 ≤ ${max}자`,
    gSpeaker: '화자가 이 씬 인물에 있거나 보이스오버 VO로 명시됨',
    gHookCliff: '회차마다 오프닝 훅과 엔딩 클리프행어가 문서에 적혀 있음',
    gHookOpen: (w) => `훅의 구체적 이미지가 회차 전체 앞 ${w}비트 안에 나옴(hookBeat 지정)`,
    gHasAction: '씬마다 액션 비트 최소 1개 — 대사만 있는 씬은 라디오 드라마',
    gActionProse: '액션은 서술체, 대사는 대사 항목에만',
    gBeatsClaimed: '개요의 사이다 포인트를 회차별로 지정',
    gRefsCharacters: '인물 참조를 개요와 대조',
    gRefsScenes: '장면/조명/소품을 미술 설정과 대조',
    notObject: 'script.json이 객체가 아님',
    noSource: 'source(작품명/원작명) 없음',
    noEpisodes: 'episodes가 비어 있음',
    badEp: (l) => `${l}의 ep는 양의 정수여야 함`,
    dupEp: (n) => `회차 번호 ${n} 중복`,
    noTarget: (l) => `${l}: targetSeconds 없음 (목표 초 — 개요의 회당 분량에서 계산)`,
    noBeatsClaimed: (l) => `${l}: beatsClaimed 없음 (지정한 사이다 포인트, 빈 배열 가능)`,
    noScenes: (l) => `${l}: 씬이 없음`,
    sceneLabel: (l, i) => `${l} ${i}씬`,
    badSceneId: (s) => `${s}: sceneId는 S01 같은 형식이어야 함`,
    noChars: (s) => `${s}: characters 없음 (이 씬 인물 — 인물 없는 컷이면 빈 배열)`,
    emptyFlow: (s) => `${s}: 비트 흐름이 비어 있음`,
    neither: (s) => `${s}: 액션도 대사도 아닌 비트가 있음 (action과 line 중 하나만)`,
    emptyAction: (s) => `${s}: 빈 액션 비트가 있음`,
    emptyLine: (s) => `${s}: 빈 대사가 있음`,
    noSpeaker: (s) => `${s}: speaker 없는 대사가 있음`,
    gateFail: (label, detail) => `품질 게이트 미통과: ${label}${detail ? ` (${detail})` : ''}`,
    warnNoOutline: '⚠️ --outline 없음 — 인물 참조와 사이다 포인트 지정 검사를 건너뜁니다',
    warnNoArt: '⚠️ --art 없음 — 장면/조명/소품 대조를 건너뜁니다',
    failedN: (n) => `✗ ${n}개 미통과`,
    allPass: '✓ 모두 통과',
    nProblems: (n) => `✗ 위반 ${n}건:`,
    okSummary: (e, s, l, est, tgt) => `✓ ${e}화 / ${s}씬 / 대사 ${l}줄 모두 검증 통과 (추정 ${est}s / 목표 ${tgt}s)`,
    seedNote: (syn, sc, ch) => `개요 시놉시스: ${syn}  후보 장면: ${sc}  인물: ${ch}`,
    seedSep: ', ',
  },
  zh: {
    ep: (n) => `第 ${n} 集`,
    under: (l, d, est, tgt) => `${l}欠 ${d} 秒（估 ${est}s / 目标 ${tgt}s）`,
    over: (l, d, est, tgt) => `${l}超 ${d} 秒（估 ${est}s / 目标 ${tgt}s）`,
    noHookBeat: (l) => `${l}缺 hookBeat（[场, 拍]，认领钩子具象的位置）`,
    badHookBeat: (l, a, b) => `${l}的 hookBeat [${a}, ${b}] 指向不存在的节拍`,
    lateHook: (l, pos, w) => `${l}的钩子落在全集第 ${pos} 拍，超出前 ${w} 拍——冷开场先给钩子的具象`,
    longLine: (l, head, n) => `${l}「${head}…」${n} 字`,
    badSpeaker: (l, sid, spk) => `${l} ${sid} 的「${spk}」不在本场人物里`,
    sceneRef: (l, sid) => `${l} ${sid}`,
    badChar: (ep, sid, id) => `第 ${ep} 集 ${sid} 的 ${id}`,
    missingBeat: (ep, t) => `第 ${ep} 集缺「${t}」`,
    noScene: (ep, sid) => `第 ${ep} 集引用了不存在的场景 ${sid}`,
    badLighting: (ep, sid, l) => `第 ${ep} 集 ${sid} 的光照「${l}」没在美术设定里登记`,
    noProp: (ep, pid) => `第 ${ep} 集引用了不存在的道具 ${pid}`,
    skipOutline: '未提供 outline.json，本门跳过（视为通过）',
    skipArt: '未提供 art.json，本门跳过（视为通过）',
    sep: '；',
    gDuration: (tol) => `每集时长在目标 ±${tol}% 内`,
    gLineLength: (max) => `单句台词 ≤ ${max} 字`,
    gSpeaker: '说话人在本场人物里，或明确标画外音 VO',
    gHookCliff: '每集开场钩子与结尾悬念都落在纸面',
    gHookOpen: (w) => `钩子的具象在全集前 ${w} 拍内兑现（hookBeat 认领）`,
    gHasAction: '每场至少一个动作节拍——纯对白的场是广播剧',
    gActionProse: '动作描述叙述体，台词只进 dialogue 字段',
    gBeatsClaimed: '大纲爽点逐集认领',
    gRefsCharacters: '角色引用对账大纲',
    gRefsScenes: '场景／光照／道具对账美术设定',
    notObject: 'script.json 不是对象',
    noSource: '缺少 source（剧名/书名）',
    noEpisodes: 'episodes 为空',
    badEp: (l) => `${l}的 ep 必须是正整数`,
    dupEp: (n) => `集号 ${n} 重复`,
    noTarget: (l) => `${l}缺 targetSeconds（目标秒数，来自大纲的单集时长）`,
    noBeatsClaimed: (l) => `${l}缺 beatsClaimed（认领的爽点，可为空数组）`,
    noScenes: (l) => `${l}没有场次`,
    sceneLabel: (l, i) => `${l}第 ${i} 场`,
    badSceneId: (s) => `${s} sceneId 必须是 S01 这种格式`,
    noChars: (s) => `${s}缺 characters（本场人物，空镜给空数组）`,
    emptyFlow: (s) => `${s}的节拍流为空`,
    neither: (s) => `${s}有节拍既不是动作也不是台词（action 与 line 二选一）`,
    emptyAction: (s) => `${s}有空动作节拍`,
    emptyLine: (s) => `${s}有空台词`,
    noSpeaker: (s) => `${s}有台词缺 speaker`,
    gateFail: (label, detail) => `质量门未过：${label}${detail ? `（${detail}）` : ''}`,
    warnNoOutline: '⚠️ 没给 --outline，跳过角色引用与爽点认领检查',
    warnNoArt: '⚠️ 没给 --art，跳过场景／光照／道具对账',
    failedN: (n) => `✗ ${n} 项未过`,
    allPass: '✓ 全部通过',
    nProblems: (n) => `✗ ${n} 处违规：`,
    okSummary: (e, s, l, est, tgt) => `✓ ${e} 集 / ${s} 场 / ${l} 句台词全部通过校验（预估 ${est}s / 目标 ${tgt}s）`,
    seedNote: (syn, sc, ch) => `大纲梗概：${syn}　候选场景：${sc}　人物：${ch}`,
    seedSep: '、',
  },
};

/** 진단 언어: ctx.lang(--lang) > JSON lang > ko. zh 외에는 ko(en 화면도 진단은 ko). */
const diagOf = (doc, ctx) => DIAG[ctx?.lang ?? doc?.lang] ?? DIAG.ko;

export function gateReport(doc, ctx = {}) {
  const D = diagOf(doc, ctx);
  const gates = [];
  const add = (id, label, ok, detail = '', skipped = false) => gates.push({ id, label, ok, detail, skipped });
  const eps = Array.isArray(doc?.episodes) ? doc.episodes : [];
  const params = paramsOf(doc);
  const stats = computeStats(doc);
  const bad = { duration: [], lineLen: [], speaker: [], hook: [], hookOpen: [], noAction: [], prose: [], beats: [], chars: [], scenes: [] };

  for (const [i, ep] of eps.entries()) {
    const st = stats.episodes[i];
    const label = D.ep(ep?.ep);

    // 时长预算：写超写欠都在这层拦，别流到生成环节才发现
    if (ep?.targetSeconds > 0) {
      const lo = ep.targetSeconds * (1 - params.tolerance);
      const hi = ep.targetSeconds * (1 + params.tolerance);
      if (st.est < lo) bad.duration.push(D.under(label, r1(lo - st.est), st.est, ep.targetSeconds));
      if (st.est > hi) bad.duration.push(D.over(label, r1(st.est - hi), st.est, ep.targetSeconds));
    }

    // 开场钩子与结尾悬念：说明必须落在纸面
    if (!thText(ep?.hook) || !thText(ep?.cliff)) bad.hook.push(label);

    // 钩子不是标签是第一拍：hookBeat 认领具象落在哪一拍，必须在全集前几拍内。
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
          if (lineChars(b.line) > params.maxLineChars) {
            bad.lineLen.push(D.longLine(label, b.line.slice(0, 12), lineChars(b.line)));
          }
          if (b.speaker !== 'VO' && !cast.has(b.speaker)) {
            bad.speaker.push(D.badSpeaker(label, sc?.sceneId ?? '?', b.speaker));
          }
        }
      }
      // 纯对白无动作的场 = 广播剧，生成时没有画面可写
      if ((sc?.flow ?? []).length > 0 && !hasAction) bad.noAction.push(D.sceneRef(label, sc?.sceneId ?? '?'));
    }
  }

  // ---- 需要上游对账的门 ----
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
      // 爽点认领：大纲说这一集有的爆点，剧本必须认领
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
    if (!(ep?.targetSeconds > 0)) p(D.noTarget(label));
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
/* seed — 从 outline.json 确定性预填骨架                                 */
/* ------------------------------------------------------------------ */
/*
 * 目标秒数、钩子、悬念、该集爽点在大纲里都是现成的——这些事实不让
 * 模型重新想。scenes 留空给模型写戏。
 * 한국어판: 개요에 lang이 있으면 그대로 넘겨 대사 언어(낭독 속도)와 화면 언어를 잇는다.
 */

export function seedFromOutline(outline, epRange = null, lang = null) {
  const D = DIAG[lang ?? outline?.lang] ?? DIAG.ko;
  const perEp = (outline?.params?.minutesPerEpisode ?? 3) * 60;
  const inRange = (n) => !epRange || (n >= epRange[0] && n <= epRange[1]);
  const episodes = (outline?.episodes ?? [])
    .filter((e) => inRange(e.ep))
    .map((e) => ({
      ep: e.ep,
      targetSeconds: perEp,
      hook: e.hook ?? '',
      cliff: e.suspense ?? '',
      beatsClaimed: [...new Set((outline.beats ?? []).filter((b) => b.episode === e.ep).map((b) => b.type))],
      scenes: [],
      // 从大纲搬来的参考，写完删掉也行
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
/* render — 界面文案                                                    */
/* ------------------------------------------------------------------ */
/*
 * 内置 ko / zh / en 三套（ko 为默认，未知语言回落 ko），全部界面文案收在这张表里。
 * 质量门的 label/detail 是 validate/checkup 的诊断文案，见上方 DIAG（ko / zh）。
 */

/* 门标签与「跳过」提示的英文映射：质量门面板是报告的一部分，出英文报告时
 * 这里做展示层翻译——gateReport 的逻辑与中文诊断文案一行不动（CLI 仍是中文）。
 * 动态阈值由门自己算，映射里只写固定语义；未命中的 id 回落到原标签。 */
const GATE_LABELS_EN = {
  'duration': 'Episode duration within ±{0}% of target',
  'line-length': 'Every line ≤ {0} characters',
  'speaker': 'Speaker is in the scene cast, or explicitly marked V.O.',
  'hook-cliff': 'Hook and cliffhanger on paper for every episode',
  'hook-open': 'The hook\'s concrete image lands within the first {0} beats (claimed by hookBeat)',
  'has-action': 'At least one action beat per scene — a dialogue-only scene is radio drama',
  'action-prose': 'Action in narrative prose; dialogue only in dialogue entries',
  'beats-claimed': 'Outline beats claimed per episode',
  'refs-characters': 'Character references audited against the outline',
  'refs-scenes': 'Scenes / lighting / props audited against the art bible',
};
const GATE_SKIPS_EN = {
    [DIAG.ko.skipOutline]: "outline.json not provided — gate skipped (treated as passing)",
    [DIAG.ko.skipArt]: "art.json not provided — gate skipped (treated as passing)",
    '未提供 outline.json，本门跳过（视为通过）': 'outline.json not provided — gate skipped (treated as passing)',
    '未提供 art.json，本门跳过（视为通过）': 'art.json not provided — gate skipped (treated as passing)',
    '未提供 script.json，本门跳过（视为通过）': 'script.json not provided — gate skipped (treated as passing)',
    '未提供 outline/cast，本门跳过（视为通过）': 'outline/cast not provided — gate skipped (treated as passing)',
    '未提供 cast.json，本门跳过（视为通过）': 'cast.json not provided — gate skipped (treated as passing)',
};
/** 报告里的门文案：英文界面取映射，未命中或中文界面回落原文。 */
const gateText = (g, lang) => {
  if (lang !== 'en') return { label: g.label, detail: g.detail };
  const en = GATE_LABELS_EN[g.id];
  // 阈值仍由门自己算：把诊断标签里出现的数字按序填进 {0} {1}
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
    cliffLabel: '엔딩 클리프행어',
    beatsLabel: '지정한 사이다 포인트',
    estLabel: (est, target) => `예상 ${est}초 / 목표 ${target}초`,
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
  zh: {
    langCode: 'zh',
    kicker: '剧本',
    docTitle: (s, a, b) => `${s} · 剧本${a === b ? `（第 ${a} 集）` : `（第 ${a}–${b} 集）`}`,
    epHead: (n) => `第 ${n} 集`,
    epRange: (a, b) => (a === b ? `第 ${a} 集` : `第 ${a}–${b} 集`),
    exportJson: '导出 JSON',
    gates: '质量门',
    gatesPass: '全部通过',
    gatesFail: (n) => `${n} 项未过`,
    gatePill: (okN, total) => `质量门 ${okN} / ${total}`,
    kpi: {
      eps: '集数', epsSub: (sc) => `${sc} 场戏`,
      time: '预估总时长', timeSub: (t) => `目标 ${t}`,
      lines: '台词', linesSub: (sec) => `约 ${sec} 秒对白`,
      dlgRatio: '台词占比', dlgRatioSub: '其余是画面与动作',
      avgScene: '平均每场', avgSceneSub: '换景是统计不是门——AI 换景不要钱',
    },
    secTiming: '时长仪表',
    secScript: '分集剧本',
    secSceneTable: '场次总表',
    secCastLines: '台词本',
    secGates: '质量门',
    timingNote: (tol) => `绿带 = 目标 ±${tol}%；台词按语速折算，动作按节拍估时`,
    scriptNote: '一排两集 · 场次信息超高自动截断，点开看全部',
    sceneTableNote: '自动汇总 · 模型不写',
    castLinesNote: '按角色聚合 · 列表最多显示 6 行可滚动 · 直接对接 TTS 批量生成',
    hookLabel: '开场钩子',
    hookAt: (sc, b) => `第 ${sc} 场第 ${b} 拍兑现`,
    voiceBtn: '音色提示词',
    cliffLabel: '结尾悬念',
    beatsLabel: '认领爽点',
    estLabel: (est, target) => `预估 ${est} 秒 / 目标 ${target} 秒`,
    sceneHead: (i) => `第 ${i} 场`,
    voLabel: '画外音',
    lightingLabel: '光照',
    showScenes: '▾ 展开全部场次',
    hideScenes: '▴ 收起场次',
    sceneCols: ['集', '场', '场景', '光照', '人物', '台词句数', '估秒'],
    castCols: ['角色', '台词句数', '字数', '约合秒数'],
    copyAllLines: '复制全部台词',
    copy: '复制', copied: '已复制', copyFailed: '复制失败',
    lineRef: (ep, i) => `E${String(ep).padStart(2, '0')} 第 ${i} 场`,
    dlgSec: (s) => `${s} 秒`,
    fmtMin: (m, s) => `${m} 分 ${s} 秒`,
    overBy: (s) => `超 ${s} 秒`,
    underBy: (s) => `欠 ${s} 秒`,
    legendDlg: '台词', legendAct: '动作', legendBand: '目标区间',
    unitLines: '句', unitSec: '秒',
    castMeta: (count, chars, sec) => `${count} 句 · ${chars} 字 · 约 ${sec} 秒`,
    castProps: (c, p) => (p ? `人物：${c}　道具：${p}` : `人物：${c}`),
    sep: '、',
    colon: '：',
    paren: (s) => `（${s}）`,
    colophon: '剧本由模型依据大纲与美术设定生成，时长与引用由脚本确定性检查。分镜与首帧提示词是下一层的事，不在本报告里。',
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
    cliffLabel: 'Cliffhanger',
    beatsLabel: 'Beats claimed',
    estLabel: (est, target) => `est. ${est}s / target ${target}s`,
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

/** 未知语言回落 ko（한국어판 규칙: I18N[lang] ?? I18N.ko）。 */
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

/** 显示名：给了上游映射就用名字，否则裸 ID。 */
function namer(ctx = {}, t = tOf()) {
  const charName = new Map((ctx.outline?.characters ?? []).map((c) => [c.id, c.name]));
  const sceneName = new Map((ctx.art?.scenes ?? []).map((s) => [s.id, s.name]));
  const propName = new Map((ctx.art?.props ?? []).map((p) => [p.id, p.name]));
  const voiceByName = new Map((ctx.cast?.characters ?? []).map((c) => [c.name, c?.voice?.prompt ?? '']));
  return {
    char: (id) => (id === 'VO' ? t.voLabel : charName.get(id) ?? id),
    scene: (id) => sceneName.get(id) ?? id,
    prop: (id) => propName.get(id) ?? id,
    // 台词本对接 TTS：给了 --cast 才有音色提示词（按 outline 名字对上 cast）
    voice: (id) => voiceByName.get(charName.get(id) ?? '') ?? '',
  };
}

/** 界面语言：--lang > script.json 顶层 lang 字段 > ko。 */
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
 * 与另外三份报告同一套视觉语言：冷灰印张 + 铁锈红印记，1600 宽，
 * 零外部依赖。设计约定见 references/report-style.md。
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

  // ---- 时长仪表：每集一行，目标区间画成绿带，台词/动作堆叠 ----
  const scaleMax = Math.max(...stats.episodes.map((e) => Math.max(e.est, (e.target ?? 0) * (1 + stats.params.tolerance)))) * 1.08;
  const timingRows = stats.episodes
    .map((e) => {
      const lo = e.target * (1 - stats.params.tolerance);
      const hi = e.target * (1 + stats.params.tolerance);
      const inBand = e.est >= lo && e.est <= hi;
      const pct = (v) => `${r1((v / scaleMax) * 100)}%`;
      const status = inBand ? '' : ` <b class="over">${esc(e.est > hi ? t.overBy(r1(e.est - hi)) : t.underBy(r1(lo - e.est)))}</b>`;
      return `<div class="trow">
  <span class="tep">E${String(e.ep).padStart(2, '0')}</span>
  <div class="track">
    <span class="band" style="left:${pct(lo)};width:${pct(hi - lo)}"></span>
    <span class="fill dlg" style="width:${pct(e.dialogueSeconds)}"></span>
    <span class="fill act" style="left:${pct(e.dialogueSeconds)};width:${pct(e.actionSeconds)}"></span>
  </div>
  <span class="tval${inBand ? ' okc' : ''}">${e.est}s / ${e.target}s${status}</span>
</div>`;
    })
    .join('\n');

  // ---- 分集剧本 ----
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

  // ---- 场次总表 / 台词本 ----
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
  <div class="kpi"><div class="l">${esc(t.kpi.time)}</div><div class="v">${esc(fmtMin(stats.totals.estSeconds))}</div><div class="d">${esc(t.kpi.timeSub(fmtMin(stats.totals.targetSeconds)))}</div></div>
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

  seed <outline.json> [--eps 1-6]           개요로 회차별 뼈대를 미리 채움(stdout 출력)
       [--lang ko|zh]                       seedNote 언어(기본: 개요의 lang, 없으면 ko)
  validate <script.json> [--outline o.json] 검증; 위반이 있으면 한 줄씩 출력하고 exit 1
           [--art a.json]                   상위 파일을 줘야 대조(인물 / 장면·조명·소품 / 사이다 포인트 지정)
           [--lang ko|zh]                   진단 메시지 언어(기본 ko, 또는 script.json의 lang)
  checkup <script.json> [--outline] [--art] 품질 게이트 ✓/✗만 출력, 미통과가 있으면 exit 1
  render <script.json> [--html|--md]        보고서를 stdout으로 렌더링(기본 --md)
         [--lang ko|zh|en]                  보고서 화면 언어(기본 한국어, 또는 script.json의 lang)
         [--outline o.json] [--art a.json]  상위 파일을 주면 ID를 이름으로 표시
         [--cast cast.json]                 대사집에 인물별 보이스 프롬프트 포함(TTS 연결)
  slug <name>                               작품명을 안전한 파일 이름으로

  대사 낭독 속도 기본값은 대사 언어를 따릅니다: ko 6.5음절/초, zh 4.5자/초
  (script.json의 lang > 대사 문자 자동 감지 > ko; params.charsPerSecond로 덮어쓰기 가능).`;

function readJson(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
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

function main(argv) {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(USAGE);
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === 'seed') {
    const [path] = rest;
    if (!path) throw new Error('사용법: seed <outline.json> [--eps 1-6] [--lang ko|zh]');
    const range = flag(rest, '--eps');
    let epRange = null;
    if (range) {
      const m = String(range).match(/^(\d+)-(\d+)$/) ?? String(range).match(/^(\d+)$/);
      if (!m) throw new Error('--eps는 3 또는 1-6 형식');
      epRange = m[2] ? [Number(m[1]), Number(m[2])] : [Number(m[1]), Number(m[1])];
    }
    console.log(JSON.stringify(seedFromOutline(readJson(path), epRange, flag(rest, '--lang')), null, 2));
    return;
  }

  if (cmd === 'validate' || cmd === 'checkup') {
    const [path] = rest;
    if (!path) throw new Error(`사용법: ${cmd} <script.json> [--outline o.json] [--art a.json] [--lang ko|zh]`);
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
    if (!path) throw new Error('사용법: render <script.json> [--html|--md] [--lang ko|zh|en] [--outline o.json] [--art a.json]');
    const doc = readJson(path);
    const ctx = loadCtx(rest);
    const lang = flag(rest, '--lang');
    if (lang) ctx.lang = lang;
    process.stdout.write((rest.includes('--html') ? renderHtml(doc, ctx) : renderMarkdown(doc, ctx)) + '\n');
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
