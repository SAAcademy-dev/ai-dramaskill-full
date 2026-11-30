#!/usr/bin/env node
// novel-storyboard — deterministic helpers for the novel-storyboard skill (分镜).
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* 常量                                                                */
/* ------------------------------------------------------------------ */
/*
 * AI 短剧的前提刻在骨子里，三层结构也由此而来：
 *
 *   段（segment）＝ 一次视频生成调用，上限就是模型单段时长（默认 15 秒）
 *   分镜（cut）  ＝ 段内的一次剪切，2–5 秒——短剧观众的注意力节奏
 *   分镜图       ＝ 每个分镜一张关键帧：第 1 个分镜的是主分镜图（钉在
 *                  0.00 秒），其余是子分镜图（各钉在自己的切点时刻）
 *
 * 一段的画面由这串分镜图 + 一条 H3 提示词共同控制：多图对齐指令
 * 把每张图钉在对应秒数上，[Shot k] 的切点时刻和分镜秒数逐一对账。
 * 多切一刀的成本几乎为零，所以不心疼分镜数量，只守节奏。
 */

export const DEFAULT_PARAMS = {
  maxSegmentSeconds: 15, // 视频模型单段生成上限（秒）
  minCutSeconds: 2,      // 单个分镜下限
  maxCutSeconds: 5,      // 单个分镜上限——3 秒左右是短剧的呼吸
  maxOnScreen: 3,        // 单个分镜同框人数上限，超了必须带拆解说明
  tolerance: 0.15,       // 每集总时长对剧本目标的容差
};

export function paramsOf(doc) {
  return { ...DEFAULT_PARAMS, ...(doc?.params ?? {}) };
}

/**
 * 숏 사이즈 enum: 보드의 내용 언어(contentLangOf)에 맞는 단어가 그 컷의 콘티 이미지 프롬프트에
 * 들어 있어야 한다(ko → `ko` 단어, zh → `zh` 단어). 겹치는 단어는 원본과 같은 방식으로 다룬다:
 * 特写 가 大特写 안에 들어 있듯 클로즈업은 익스트림 클로즈업 안에 들어 있어서, close 컷에
 * 익스트림 클로즈업이라고 써도 통과한다(원본도 그렇게 느슨했다). 한국어는 띄어쓰기 차이
 * (와이드 샷 / 와이드샷)를 무시하고 비교한다.
 */
export const SHOT_SIZES = {
  'extreme-wide': { zh: '大远景', ko: '익스트림 와이드샷', phrase: 'extreme wide shot' },
  wide: { zh: '全景', ko: '와이드샷', phrase: 'wide shot' },
  medium: { zh: '中景', ko: '미디엄샷', phrase: 'medium shot' },
  close: { zh: '特写', ko: '클로즈업', phrase: 'close-up' },
  'extreme-close': { zh: '大特写', ko: '익스트림 클로즈업', phrase: 'extreme close-up' },
};

/** 콘티 이미지 프롬프트에 숏 사이즈 단어가 있는지: ko 는 공백을 무시하고, zh 는 원본 그대로 includes. */
export function frameHasSize(frame, size, lang = 'ko') {
  const word = SHOT_SIZES[size]?.[lang === 'zh' ? 'zh' : 'ko'];
  if (!word) return false;
  if (lang === 'zh') return String(frame ?? '').includes(word);
  const squash = (x) => String(x ?? '').replace(/\s+/g, '');
  return squash(frame).includes(squash(word));
}

/** 运镜枚举：直接用 H3 官方词表，原样写进该分镜的 [Shot k] 段落。 */
export const CAMERA_MOVES = {
  'Static Shot': '固定',
  'Push In': '推',
  'Pull Out': '拉',
  'Zoom In': '变焦推',
  'Zoom Out': '变焦拉',
  'Pan Left': '左摇',
  'Pan Right': '右摇',
  'Truck Left': '左移',
  'Truck Right': '右移',
  'Tilt Up': '仰摇',
  'Tilt Down': '俯摇',
  'Pedestal Up': '升',
  'Pedestal Down': '降',
  'Arc Shot': '环绕',
  'Tracking Shot': '跟拍',
  'Shake Slightly': '轻微晃动',
  'Shake Strongly': '强烈晃动',
  'POV': '主观视角',
  'Roll Clockwise': '顺旋',
  'Roll Counterclockwise': '逆旋',
};

/**
 * 카메라 무빙의 한국어 표기(한국 촬영 현장 용어). CAMERA_MOVES(중국어)와 키가 같다.
 * promptLang=ko 인 H3 프롬프트는 각 [숏 k] 줄에 이 단어가 들어 있어야 한다.
 */
export const CAMERA_MOVES_KO = {
  'Static Shot': '고정',
  'Push In': '푸시 인',
  'Pull Out': '풀 아웃',
  'Zoom In': '줌 인',
  'Zoom Out': '줌 아웃',
  'Pan Left': '왼쪽 패닝',
  'Pan Right': '오른쪽 패닝',
  'Truck Left': '왼쪽 트럭',
  'Truck Right': '오른쪽 트럭',
  'Tilt Up': '틸트 업',
  'Tilt Down': '틸트 다운',
  'Pedestal Up': '페데스탈 업',
  'Pedestal Down': '페데스탈 다운',
  'Arc Shot': '아크 숏',
  'Tracking Shot': '트래킹',
  'Shake Slightly': '약한 흔들림',
  'Shake Strongly': '강한 흔들림',
  'POV': '시점 숏',
  'Roll Clockwise': '시계 방향 롤',
  'Roll Counterclockwise': '반시계 방향 롤',
};

/** 언어별 카메라 무빙 단어(zh → CAMERA_MOVES, ko → CAMERA_MOVES_KO). */
export const cameraTerm = (camera, lang = 'ko') => (lang === 'zh' ? CAMERA_MOVES : CAMERA_MOVES_KO)[camera];

/** 稳定性枚举：跟运镜是两件事——固定机位也可以微晃。 */
export const STABILITY = { stable: '稳定', 'slight-shake': '微晃', handheld: '手持' };
export const STABILITY_KO = { stable: '안정', 'slight-shake': '약간 흔들림', handheld: '핸드헬드' };

/**
 * 构图量化字段（每镜必填）。纯参考图出片时没有分镜图替正文说清
 * 「多近、谁在哪、眼睛看哪」，这些信息要么写成字，要么就地消失。
 */
export const COMPOSITION_FIELDS = ['lens', 'cameraPosition', 'composition', 'eyeline', 'focus', 'stability'];

const CJK = /[㐀-鿿぀-ヿ가-힯]/;
const HANGUL = /[가-힯]/;
const HANGUL_G = /[가-힯ᄀ-ᇿ㄰-㆏]/g;
const HAN_G = /[㐀-䶿一-鿿]/g;
const r1 = (n) => Math.round(n * 10) / 10;

/*
 * 보드의 내용 언어(한국어판 추가) — 콘티 이미지 프롬프트(frame)와 숏 본문(shot)을 어떤 언어로
 * 쓰는지. 숏 사이즈 단어 검사, Seedance 프롬프트 뼈대 언어, 오류 문구의 「한국어/중국어」가
 * 이것을 따른다. 결정 순서(novel-script 의 대사 언어와 같은 규칙):
 *   JSON 최상위 lang(ko/zh) > frame·shot 문자 자동 감지(한글 수 vs 한자 수) > ko
 * lang 이 en(화면 언어만 영어)이거나 없으면 감지로 넘어간다. 그래서 lang 필드가 없는
 * 중국어 샘플 渡口 는 zh 로 감지되어 그대로 통과하고, 새 보드는 ko 가 기본이다.
 */
export const CONTENT_LANGS = ['ko', 'zh'];

export function contentLangOf(board) {
  if (CONTENT_LANGS.includes(board?.lang)) return board.lang;
  let hangul = 0;
  let han = 0;
  for (const ep of board?.episodes ?? []) {
    for (const seg of ep?.segments ?? []) {
      for (const c of seg?.cuts ?? []) {
        const text = `${c?.frame ?? ''}${c?.shot ?? ''}`;
        hangul += (text.match(HANGUL_G) ?? []).length;
        han += (text.match(HAN_G) ?? []).length;
      }
    }
  }
  return han > hangul ? 'zh' : 'ko';
}

/** 대사 한 줄의 <d> 언어 태그: 한글이 있으면 Korean, 그 밖의 CJK 는 Chinese(원본 관례). */
export const dialogueTag = (text) => (HANGUL.test(String(text ?? '')) ? 'Korean' : 'Chinese');

/* ------------------------------------------------------------------ */
/* H3 提示词的确定性骨架                                                 */
/* ------------------------------------------------------------------ */
/*
 * 结构由 H3 官方规范（h3-prompt-writing skill）定死，而且对齐指令和
 * 切点时刻都能从分镜结构推导出来——所以逐字设门，一个字符都不许漂。
 */

export const H3_I2VA_LINE =
  'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.';
export const H3_FIELDS = ['integrated_multimodal_description:', 'overall_soundscape:', 'non_diegetic_music:'];

/**
 * 骨架 token 按语言取：默认英文（官方规范口径）；'zh' 整条中文、'ko' 整条韩文
 * （只保留 <d>[언어] 和 (S1) 两个模型级 token）。
 */
export const H3_TOKENS = {
  zh: {
    i2va: '目标视频在 0.00 秒处完全参照图 1（来自镜头 1）。',
    alignHead: '参考图与目标视频的对齐——',
    alignItem: (k, t) => `图 ${k}（来自镜头 ${k}）对齐目标视频 ${t} 秒处`,
    alignSep: '；',
    alignTail: '。',
    fields: ['整体视听描述：', '整体音景：', '非叙事配乐：'],
    shot: (k) => `[镜头 ${k}]`,
    cutMark: (k, time) => `[镜头 ${k}] 于 ${time}，`,
    noMusic: '无',
  },
  ko: {
    i2va: '타깃 영상의 0.00초 지점에서 그림 1(숏 1)을 완전히 참조한다.',
    alignHead: '참조 그림과 타깃 영상의 정렬 — ',
    alignItem: (k, t) => `그림 ${k}(숏 ${k})는 타깃 영상의 ${t}초 지점에 정렬`,
    alignSep: '; ',
    alignTail: '.',
    fields: ['통합 시청각 묘사:', '전체 사운드스케이프:', '비디제틱 음악:'],
    shot: (k) => `[숏 ${k}]`,
    cutMark: (k, time) => `[숏 ${k}] ${time}에,`,
    noMusic: '없음',
  },
  en: {
    i2va: H3_I2VA_LINE,
    alignHead: 'How the reference pictures align with the target video — ',
    alignItem: (k, t) => `Picture ${k} (from Shot ${k}) aligns with the ${t}-second mark of the target video`,
    alignSep: '; ',
    alignTail: '.',
    fields: H3_FIELDS,
    shot: (k) => `[Shot ${k}]`,
    cutMark: (k, time) => `[Shot ${k}] At ${time},`,
    noMusic: 'N/A',
  },
};

/** 段内切点时刻表：[0, c1, c1+c2, …]（不含结尾）。 */
export function cutStarts(cuts) {
  const starts = [];
  let t = 0;
  for (const c of cuts ?? []) {
    starts.push(r1(t));
    t += c?.seconds ?? 0;
  }
  return starts;
}

/** [Shot k] 的切点时刻格式：00:03.000（分:秒.毫秒）。 */
export function h3CutTime(t) {
  const m = Math.floor(t / 60);
  const s = Math.floor(t % 60);
  const ms = Math.round((t - Math.floor(t)) * 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/**
 * 首行对齐指令：单分镜的段用 I2VA 固定句式；多分镜的段把每张分镜图
 * 钉在自己的切点秒数上。整行由分镜结构推导，validate 逐字对账。
 */
export function h3AlignmentLine(cuts, lang = 'en') {
  const tk = H3_TOKENS[lang] ?? H3_TOKENS.zh;
  if (!cuts || cuts.length <= 1) return tk.i2va;
  const starts = cutStarts(cuts);
  const parts = cuts.map((c, i) => tk.alignItem(i + 1, starts[i].toFixed(2)));
  return `${tk.alignHead}${parts.join(tk.alignSep)}${tk.alignTail}`;
}

/** 台词/画面文字之外的部分——H3 要求它全英文，人名也只许出现在 <d> 里。 */
export function h3Remainder(prompt) {
  return String(prompt ?? '')
    .replace(/<d>[\s\S]*?<\/d>/g, ' ')
    .replace(/"[^"\n]*"/g, ' ');
}

/** 把 h3Prompt 的描述正文按 [镜头 k] / [Shot k] 切成每个分镜自己的段落。 */
export function h3CutSlices(prompt, cutCount, lang = 'en') {
  const tk = H3_TOKENS[lang] ?? H3_TOKENS.zh;
  const h3 = String(prompt ?? '');
  const bodyStart = h3.indexOf(tk.fields[0]);
  const bodyEnd = h3.indexOf(tk.fields[1]);
  if (bodyStart < 0) return [];
  const body = h3.slice(bodyStart, bodyEnd < 0 ? undefined : bodyEnd);
  const slices = [];
  for (let k = 1; k <= cutCount; k++) {
    const a = body.indexOf(tk.shot(k));
    if (a < 0) {
      slices.push(null);
      continue;
    }
    const b = body.indexOf(tk.shot(k + 1));
    slices.push(body.slice(a, b < 0 ? undefined : b));
  }
  return slices;
}

/* ------------------------------------------------------------------ */
/* Seedance 提示词：程序按官方结构拼                                       */
/* ------------------------------------------------------------------ */
/*
 * 写法见 references/seedance-prompt.md。模型只写每一切的镜头正文（cut.shot），
 * 其余全由这里拼：参考图声明、段级走位、逐镜量化字段、台词 {}、音效 <>、
 * 配乐（）、编号约束。时间层用镜头顺序表达，不写秒数——官方说精确时间不稳定。
 * 画风层（视觉风格）不在这里：它由调用方在提交时附加。
 */

// 运镜行用完整的中文说法；词表里本来就完整的原样用（ko 도 같은 방식）
const SEEDANCE_CAMERA = { 'Static Shot': '固定镜头', 'Push In': '推镜', 'Pull Out': '拉镜' };
const SEEDANCE_CAMERA_KO = { 'Static Shot': '고정 숏', 'Tracking Shot': '트래킹 숏' };
export const seedanceCamera = (camera, lang = 'zh') =>
  lang === 'ko'
    ? SEEDANCE_CAMERA_KO[camera] ?? CAMERA_MOVES_KO[camera] ?? ''
    : SEEDANCE_CAMERA[camera] ?? CAMERA_MOVES[camera] ?? '';

/**
 * 镜头正文里不许出现的东西：这些由程序按真实结构加，正文写了就会重复或错位。
 * 한국어판: 초 / 숏·샷 번호 / @이미지 도 같은 이유로 막는다(중국어 패턴은 그대로).
 * 각 항목의 셋째 값은 메시지 언어별 이름표.
 */
export const SEEDANCE_FORBIDDEN = [
  [/\d+(?:\.\d+)?\s*(?:[–\-~至到]\s*\d+(?:\.\d+)?\s*)?(?:秒|초)|\d{1,2}:\d{2}/, '时间', '시간'],
  [/【镜头|镜头\s*\d|【숏|(?:숏|샷)\s*\d/, '镜头编号', '숏 번호'],
  [/@\s*\[?(?:图片|이미지)|<Picture|\[(?:Shot|숏|镜头)|<\/?d>/i, '图片引用或 H3 标记', '이미지 참조 또는 H3 표기'],
  [/[{}<>（）]/, '协议符号（台词 {} 从剧本取，音效 <> 与配乐（）由程序套）', '프로토콜 기호(대사 {} 는 대본에서 가져오고, 효과음 <> 와 음악（）는 프로그램이 씌운다)'],
];

export const SEEDANCE_NO_SUBTITLES = '保持无字幕，避免生成任何文字或字幕';
export const SEEDANCE_NO_TWINS = '视频全程禁止出现外形、着装、配饰完全一致的人物';

/**
 * Seedance 프롬프트 뼈대의 언어별 문구. 공식 지침은 「대사 언어를 통일하고 중·영 혼용을 피하라」고
 * 하므로, 한국어 보드(contentLangOf = ko)는 뼈대까지 한국어로 짠다. 기호({} <> （）)는 공식 규정 그대로.
 */
export const SEEDANCE_TEXT = {
  zh: {
    ref: (i) => `@[图片${i}]`,
    refInline: (i) => `@图片${i}`,
    frameLabel: (k) => `分镜图 #${k}`,
    blocking: '【人物关系与构图逻辑】',
    shotHead: (k) => `【镜头${k}】`,
    kv: (k, v) => `${k}：${v}`,
    keys: { lens: '焦距', cameraPosition: '机位', composition: '构图', camera: '运镜', size: '景别', shot: '画面', lighting: '光影', line: '台词', eyeline: '视线落点', focus: '焦点', stability: '稳定性', sfx: '音效' },
    frameRef: (n) => `（构图参考 @图片${n}）`,
    vo: '以画外音说',
    constraints: '【约束】',
    noSubtitles: SEEDANCE_NO_SUBTITLES,
    noTwins: SEEDANCE_NO_TWINS,
    stability: STABILITY,
  },
  ko: {
    // 이미지 참조 토큰은 Seedance(即梦) 플랫폼이 인식하는 원래 형식 그대로 둔다 — 뼈대 문구만 한국어
    ref: (i) => `@[图片${i}]`,
    refInline: (i) => `@图片${i}`,
    frameLabel: (k) => `콘티 이미지 #${k}`,
    blocking: '【인물 관계와 구도 논리】',
    shotHead: (k) => `【숏${k}】`,
    kv: (k, v) => `${k}: ${v}`,
    keys: { lens: '렌즈', cameraPosition: '카메라 위치', composition: '구도', camera: '카메라 무빙', size: '숏 사이즈', shot: '화면', lighting: '조명', line: '대사', eyeline: '시선', focus: '초점', stability: '안정성', sfx: '효과음' },
    frameRef: (n) => `（구도 참조 @图片${n}）`,
    vo: '보이스오버로 말한다',
    constraints: '【제약】',
    noSubtitles: '자막 없이 유지하고, 어떤 글자나 자막도 생성하지 않는다',
    noTwins: '영상 전체에서 외형·복장·장신구가 완전히 같은 인물이 나오지 않게 한다',
    stability: STABILITY_KO,
  },
};
export const SEEDANCE_NO_SUBTITLES_KO = SEEDANCE_TEXT.ko.noSubtitles;
export const SEEDANCE_NO_TWINS_KO = SEEDANCE_TEXT.ko.noTwins;

/**
 * 附件两条路：这一段每切都有分镜图 → 分镜路径，只挂分镜图；否则 → 参考图路径，
 * 挂场景、人物、道具的设定图，已有的分镜图接在后面并在对应镜头注明构图参考。
 * 越需要精准参考的越靠前：场景 → 人物 → 道具 → 分镜图。
 *
 * @param scene  expandScript 展开后的那一场（取台词原文）；没有剧本时台词行写 {}
 * @param names  { scene(id), char(id), prop(id) } → 显示名
 * @param image  (kind, rel) → src|null，与报告同一个定位函数，判断分镜图在不在
 * @param constraints 调用方的全局约束，逐条拼进【约束】
 * @param lang   뼈대 언어 'ko' | 'zh'. 생략하면 이 세그먼트의 frame/shot 문자로 감지(contentLangOf)
 * @returns {{ prompt: string, refs: {kind, label, file}[] }}
 */
export function seedancePrompt(seg, { scene = null, names = {}, image = null, constraints = [], lang = null } = {}) {
  const L = SEEDANCE_TEXT[lang ?? contentLangOf({ episodes: [{ segments: [seg] }] })] ?? SEEDANCE_TEXT.ko;
  const K = L.keys;
  const nm = {
    scene: names.scene ?? ((id) => id),
    char: names.char ?? ((id) => id),
    prop: names.prop ?? ((id) => id),
  };
  const cuts = seg?.cuts ?? [];
  const frames = cuts.map((_, ci) => (image ? image('frame', `${seg.id}/f${ci + 1}.png`) : null));
  const refs = [];
  if (!cuts.length || !frames.every(Boolean)) {
    const sheet = (label) => ({ kind: 'sheet', label, file: `${slug(label)}-sheet.png` });
    if (scene?.sceneId) refs.push(sheet(nm.scene(scene.sceneId)));
    for (const id of new Set(cuts.flatMap((c) => c?.characters ?? []))) if (id !== 'VO') refs.push(sheet(nm.char(id)));
    for (const id of new Set(cuts.flatMap((c) => c?.props ?? []))) refs.push(sheet(nm.prop(id)));
  }
  const frameRef = new Map();
  frames.forEach((src, ci) => {
    if (!src) return;
    refs.push({ kind: 'frame', label: L.frameLabel(ci + 1), file: `${seg.id}/f${ci + 1}.png` });
    frameRef.set(ci, refs.length);
  });

  const out = refs.map((r, i) => `${L.ref(i + 1)} = ${r.label}`);
  if (out.length) out.push('');
  const blocking = String(seg?.blocking ?? '').trim();
  if (blocking) out.push(L.blocking, blocking, '');

  cuts.forEach((cut, ci) => {
    // 每一行只在有内容时出现；台词行例外——没有台词也写 {}，告诉模型这一镜不说话
    const line = (k, v) => {
      const text = String(v ?? '').trim();
      if (text) out.push(L.kv(k, text));
    };
    out.push(L.shotHead(ci + 1));
    line(K.lens, cut?.lens);
    line(K.cameraPosition, cut?.cameraPosition);
    line(K.composition, cut?.composition);
    line(K.camera, seedanceCamera(cut?.camera, L === SEEDANCE_TEXT.ko ? 'ko' : 'zh'));
    line(K.size, SHOT_SIZES[cut?.size]?.[L === SEEDANCE_TEXT.ko ? 'ko' : 'zh']);
    const ref = frameRef.get(ci);
    const shot = String(cut?.shot ?? '').trim();
    if (shot) out.push(L.kv(K.shot, `${shot}${ref ? L.frameRef(ref) : ''}`));
    line(K.lighting, cut?.lighting);
    const [from, to] = cut?.beats ?? [];
    const spoken = scene && Number.isInteger(from) && Number.isInteger(to)
      ? scene.beats.slice(from - 1, to).filter((b) => b.kind === 'line')
      : [];
    // 台词逐字进 {}；身份与语气由镜头正文交代，画外音按官方写法标在 {} 外面
    out.push(L.kv(K.line, spoken.length ? spoken.map((b) => `${b.speaker === 'VO' ? L.vo : ''}{${b.text}}`).join(' ') : '{}'));
    line(K.eyeline, cut?.eyeline);
    line(K.focus, cut?.focus);
    line(K.stability, L.stability[cut?.stability] ?? cut?.stability);
    line(K.sfx, cut?.sfx);
    out.push('');
  });

  const soundscape = String(seg?.soundscape ?? '').trim();
  const music = String(seg?.music ?? '').trim();
  if (soundscape) out.push(`<${soundscape}>`);
  if (music) out.push(`（${music}）`);
  if (soundscape || music) out.push('');

  // 本管线不要字幕；同段多人同框时禁双胞胎——官方已知坑，放进约束末尾
  const rules = [...constraints.map((c) => String(c).trim()).filter(Boolean)];
  if (!rules.includes(L.noSubtitles)) rules.push(L.noSubtitles);
  const crowded = cuts.some((c) => (c?.characters ?? []).filter((id) => id !== 'VO').length >= 2);
  if (crowded && !rules.includes(L.noTwins)) rules.push(L.noTwins);
  out.push(L.constraints, ...rules.map((r, i) => `${i + 1}. ${r}`));
  return { prompt: out.join('\n'), refs };
}

/* ------------------------------------------------------------------ */
/* 剧本节拍展开                                                          */
/* ------------------------------------------------------------------ */
/*
 * 与 novel-script 相同的计秒规则，这里刻意重新实现而不是跨目录
 * import——每个 skill 必须自包含、可以单独拷走。参数从 script.json
 * 的 params 里读，两边天然一致。
 */

const SCRIPT_DEFAULTS = { charsPerSecond: 6.5, actionSeconds: 2.5 };
/** 대사 낭독 속도 기본값(novel-script 와 같은 값): 한국어 6.5음절/초, 중국어 4.5字/초. params 가 있으면 그쪽이 우선. */
export const SPEECH_DEFAULTS = { ko: { charsPerSecond: 6.5 }, zh: { charsPerSecond: 4.5 } };
const lineChars = (line) => String(line ?? '').replace(/\s+/g, '').length;

/** 대본의 대사 언어: JSON 최상위 lang(ko/zh) > 대사 문자 감지(한글 수 vs 한자 수) > ko — novel-script 와 같은 규칙. */
export function speechLangOf(script) {
  if (SPEECH_DEFAULTS[script?.lang]) return script.lang;
  let hangul = 0;
  let han = 0;
  for (const ep of script?.episodes ?? []) {
    for (const sc of ep?.scenes ?? []) {
      for (const b of sc?.flow ?? []) {
        if (typeof b?.line !== 'string') continue;
        hangul += (b.line.match(HANGUL_G) ?? []).length;
        han += (b.line.match(HAN_G) ?? []).length;
      }
    }
  }
  return han > hangul ? 'zh' : 'ko';
}

/** 把 script.json 展开成分镜要认领的节拍清单：ep → scenes → beats。 */
export function expandScript(script) {
  const p = { ...SCRIPT_DEFAULTS, ...SPEECH_DEFAULTS[speechLangOf(script)], ...(script?.params ?? {}) };
  const eps = new Map();
  for (const ep of script?.episodes ?? []) {
    const scenes = (ep?.scenes ?? []).map((sc, i) => ({
      sceneIndex: i + 1,
      sceneId: sc.sceneId,
      lighting: sc.lighting ?? '',
      characters: sc.characters ?? [],
      props: sc.props ?? [],
      beats: (sc.flow ?? []).map((b, j) => {
        const isLine = typeof b?.line === 'string';
        return {
          n: j + 1,
          kind: isLine ? 'line' : 'action',
          seconds: r1(isLine ? lineChars(b.line) / p.charsPerSecond : p.actionSeconds),
          speaker: isLine ? b.speaker : undefined,
          delivery: isLine ? (b.delivery ?? '') : undefined,
          text: isLine ? b.line : b.action,
        };
      }),
    }));
    eps.set(ep.ep, { ep: ep.ep, targetSeconds: ep.targetSeconds, scenes });
  }
  return eps;
}

export const segSeconds = (segment) => r1((segment?.cuts ?? []).reduce((n, c) => n + (c?.seconds ?? 0), 0));

/* ------------------------------------------------------------------ */
/* 镜头配方卡库（可选挂载）                                               */
/* ------------------------------------------------------------------ */
/*
 * shot-recipes 是可选挂载的卡库：给了 --shots <卡片目录> 才有 shot-recipe
 * 这道门。两个 skill 必须各自独立、谁没有谁都能跑，所以这里刻意不
 * import shot-recipes.mjs，自己写一份受限 frontmatter 解析——与
 * expandScript 同一个先例（跨目录 import 会让 skill 拷不走）。
 *
 * 只取门要用的机器字段，正文一概不读；语法受限到只认 `key: 标量` 与
 * `key: [a, b, c]` 行内数组——受限就没有歧义，25 行足够。卡片格式的合法性
 * 由 shot-recipes 自己的 lint 负责，这边只管读得懂的部分。
 */

const RECIPE_FIELDS = new Set(['id', 'name', 'name_en', 'cuts', 'must_phrases', 'sizes', 'cameras']);
const unquote = (s) => String(s).replace(/^['"](.*)['"]$/, '$1').trim();

/** 受限 frontmatter 解析：只回机器字段，没有 id 就当不是卡片。 */
export function parseCardFields(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text ?? ''));
  if (!m) return null;
  const card = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!kv || !RECIPE_FIELDS.has(kv[1])) continue;
    const v = kv[2].trim();
    if (v.startsWith('[')) {
      const inner = v.replace(/^\[/, '').replace(/\]$/, '').trim();
      card[kv[1]] = inner
        ? inner.split(',').map(unquote).filter((x) => x !== '').map((x) => (/^-?\d+$/.test(x) ? Number(x) : x))
        : [];
    } else {
      card[kv[1]] = unquote(v);
    }
  }
  return card.id ? card : null;
}

/** 读卡片目录 → Map<id, 机器字段>。只吃顶层 .md（en/ 是正文翻译，机器字段只有一份）。 */
export function loadRecipes(dir) {
  const root = resolve(dir);
  const cards = new Map();
  if (!existsSync(root)) return cards;
  for (const f of readdirSync(root).filter((x) => x.endsWith('.md')).sort()) {
    const card = parseCardFields(readFileSync(join(root, f), 'utf8'));
    if (card) cards.set(card.id, card);
  }
  return cards;
}

/*
 * 建议景别 / 运镜**刻意不设门**，只在报告里提示偏离，理由三条：
 *   1. 配方是语汇不是法条——同一张卡在竖屏与横屏、两人与三人、有台词
 *      与无台词的情况下，景别会合理偏移（卡库那边把它们存成集合而不是
 *      序列，就是从结构上杜绝升级成硬门）
 *   2. 可选挂载的东西一旦变严就没人挂——挂了反而被拦，下次就不挂了
 *   3. 仓库已有明文判例：误拦的门比没有门更糟，门的信用比数量重要
 */
export function recipeDrift(cut, card) {
  const sizes = Array.isArray(card?.sizes) ? card.sizes : [];
  const cameras = Array.isArray(card?.cameras) ? card.cameras : [];
  return {
    sizes: sizes.length && !sizes.includes(cut?.size) ? sizes : [],
    cameras: cameras.length && !cameras.includes(cut?.camera) ? cameras : [],
  };
}

/* ------------------------------------------------------------------ */
/* 门失败累积                                                           */
/* ------------------------------------------------------------------ */
/*
 * 每次 validate / checkup 的结果本来跑完就没了，于是「模型最常违反哪条规则」
 * 只能靠印象。这里把每次运行与每条失败追加到工作目录的 .gates.jsonl，
 * stats 子命令再读回来，回答三个问题：
 *   哪道门最常响   → 那条规则模型最常无视，措辞该改
 *   哪道门从没响过 → 可能是死门，或者规则已经被模型内化了
 *   失败详情长什么样 → 反复出现却没有门的那类问题，只能靠人看这些自由文本
 *
 * 刻意做成纯函数 + CLI 负责 IO：自测不落盘也能验。
 * 写不进去就静默跳过——日志是附加价值，不能让它挡住主流程。
 */

export const GATE_LOG = '.gates.jsonl';

/** 一次运行产生的日志行（对象数组，CLI 负责序列化落盘）。 */
export function gateLogEntries(gates, { doc = '', at = '' } = {}) {
  const list = Array.isArray(gates) ? gates : [];
  if (!list.length) return [];
  const failed = list.filter((g) => !g.ok);
  const rows = [{ kind: 'run', at, doc, gates: list.length, failed: failed.length }];
  for (const g of failed) {
    rows.push({ kind: 'fail', at, doc, gate: g.id, label: g.label, detail: g.detail ?? '' });
  }
  return rows;
}

/** 汇总日志行。allGates 给全量门 id，用来找出「从没响过」的那些。 */
export function summarizeGateLog(entries, allGates = []) {
  const rows = (Array.isArray(entries) ? entries : []).filter((e) => e && typeof e === 'object');
  const runs = rows.filter((e) => e.kind === 'run');
  const fails = rows.filter((e) => e.kind === 'fail');
  const byGate = new Map();
  for (const f of fails) {
    if (!byGate.has(f.gate)) byGate.set(f.gate, { gate: f.gate, label: f.label ?? f.gate, count: 0, samples: [] });
    const rec = byGate.get(f.gate);
    rec.count += 1;
    if (rec.samples.length < 3 && f.detail) rec.samples.push(f.detail);
  }
  const ranked = [...byGate.values()].sort((a, b) => b.count - a.count || a.gate.localeCompare(b.gate));
  const silent = allGates.filter((id) => !byGate.has(id));
  return {
    runs: runs.length,
    cleanRuns: runs.filter((r) => !r.failed).length,
    fails: fails.length,
    ranked,
    silent,
  };
}

/* ------------------------------------------------------------------ */
/* stats                                                               */
/* ------------------------------------------------------------------ */

/** 报告与质量门共用的确定性统计。script 是硬前提——分镜离开剧本没有意义。 */
export function computeStats(board, script) {
  const params = paramsOf(board);
  const expanded = expandScript(script);
  const episodes = [];
  const batches = new Map(); // sceneId|lighting → 生成批次
  const dialogue = [];       // 配音对齐单：段 × 分镜 × 说话人 × 台词

  for (const ep of board?.episodes ?? []) {
    const sEp = expanded.get(ep.ep);
    let total = 0;
    let cutCount = 0;
    let withLines = 0;
    for (const seg of ep?.segments ?? []) {
      const scene = sEp?.scenes?.[seg.sceneIndex - 1];
      const secs = segSeconds(seg);
      total += secs;
      let segHasLine = false;
      (seg?.cuts ?? []).forEach((cut, ci) => {
        cutCount++;
        if (!scene) return;
        const [from, to] = cut.beats ?? [];
        for (const b of scene.beats.slice((from ?? 1) - 1, to ?? 0)) {
          if (b.kind !== 'line') continue;
          segHasLine = true;
          dialogue.push({ segment: seg.id, cut: ci + 1, ep: ep.ep, speaker: b.speaker, line: b.text, seconds: b.seconds });
        }
      });
      if (segHasLine) withLines++;
      if (scene) {
        const key = `${scene.sceneId}|${scene.lighting}`;
        if (!batches.has(key)) {
          batches.set(key, { sceneId: scene.sceneId, lighting: scene.lighting, segments: [], characters: new Set(), props: new Set() });
        }
        const batch = batches.get(key);
        batch.segments.push(seg.id);
        for (const cut of seg?.cuts ?? []) {
          for (const c of cut.characters ?? []) batch.characters.add(c);
          for (const pr of cut.props ?? []) batch.props.add(pr);
        }
      }
    }
    episodes.push({
      ep: ep.ep,
      target: sEp?.targetSeconds ?? 0,
      segments: (ep?.segments ?? []).length,
      cuts: cutCount,
      totalSeconds: r1(total),
      avgCutSeconds: cutCount ? r1(total / cutCount) : 0,
      withLines,
    });
  }

  const totals = {
    segments: episodes.reduce((n, e) => n + e.segments, 0),
    cuts: episodes.reduce((n, e) => n + e.cuts, 0),
    seconds: r1(episodes.reduce((n, e) => n + e.totalSeconds, 0)),
    targetSeconds: episodes.reduce((n, e) => n + e.target, 0),
    withLines: episodes.reduce((n, e) => n + e.withLines, 0),
    avgCutSeconds: 0,
  };
  totals.avgCutSeconds = totals.cuts ? r1(totals.seconds / totals.cuts) : 0;

  return {
    params,
    episodes,
    totals,
    dialogue,
    batches: [...batches.values()].map((b) => ({
      sceneId: b.sceneId, lighting: b.lighting, segments: b.segments,
      characters: [...b.characters], props: [...b.props],
    })),
  };
}

/* ------------------------------------------------------------------ */
/* 质量门                                                               */
/* ------------------------------------------------------------------ */

/*
 * 검증 메시지 표(한국어판 추가). 게이트의 판정 로직은 하나이고 문구만 언어별로 고른다.
 * 메시지 언어: ctx.lang(--lang) > JSON 최상위 lang > ko. 표에 없는 언어(en 등)는 ko 로 떨어진다 —
 * 영어 보고서는 렌더 단계에서 라벨과 「건너뜀」 문구만 따로 옮긴다(GATE_LABELS_EN).
 * zh 항목은 원본 중국어 문구를 한 글자도 바꾸지 않았다.
 */
const LANG_NAME = {
  zh: { zh: '中文', ko: '韩文', en: '英文' },
  ko: { zh: '중국어', ko: '한국어', en: '영어' },
};
export const GATE_MSG = {
  zh: {
    sep: '；',
    epMissing: (l) => `${l} 在剧本里不存在`,
    idWrong: (i, want, got) => `第 ${i} 段应为 ${want}，实际「${got}」`,
    segTotal: (sid, t) => `${sid} 共 ${t} 秒`,
    alignMismatch: (sid, pl) => `${sid} 首行对齐指令和分镜结构对不上（promptLang=${pl}）`,
    fieldsBad: (sid) => `${sid} 三个核心字段缺失或顺序不对`,
    noShot1: (sid, tok) => `${sid} 描述正文缺 ${tok}`,
    cutMarkMissing: (sid, mark) => `${sid} 缺「${mark}」——切点时刻必须等于前面分镜秒数的累计`,
    enMixed: (sid) => `${sid} 的 h3Prompt 设定英文却在 <d> 台词之外混入了中文`,
    notLang: (sid, pl) => `${sid} 设定${LANG_NAME.zh[pl] ?? pl}提示词（promptLang=${pl}），正文却写成了英文`,
    nameInH3: (sid, name) => `${sid} 的 h3Prompt 在台词之外出现角色名「${name}」`,
    noBlocking: (sid) => `${sid} 缺 blocking（人物关系与构图逻辑）`,
    soundscapeSym: (sid) => `${sid} 的 soundscape 自带了 <>——程序会套`,
    musicSym: (sid) => `${sid} 的 music 自带了括号——程序会套（）`,
    sceneMissing: (sid, si, ep) => `${sid} 的 sceneIndex ${si} 在剧本第 ${ep} 集里不存在`,
    sceneBack: (sid) => `${sid} 场次顺序倒退`,
    cutLen: (cid, s) => `${cid} ${s} 秒`,
    crowd: (cid, n) => `${cid} 同框 ${n} 人且没有拆解说明`,
    sizeEnum: (cid, s) => `${cid} 景别「${s}」不在枚举里`,
    sizeMissing: (cid, w) => `${cid} 分镜图提示词缺景别词「${w}」`,
    cameraEnum: (cid, c) => `${cid} 运镜「${c}」不在 H3 词表里`,
    noSlice: (cid, tok) => `${cid} 在 h3Prompt 里找不到对应的 ${tok} 段落`,
    cameraMissing: (cid, tok, term) => `${cid} 的 ${tok} 段落缺运镜词「${term}」`,
    frameEmpty: (cid) => `${cid} 的分镜图提示词为空`,
    frameNotLang: (cid, cl) => `${cid} 的分镜图提示词不是${LANG_NAME.zh[cl]}`,
    compMissing: (cid, list) => `${cid} 缺 ${list}`,
    stabEnum: (cid, v, keys) => `${cid} 的 stability「${v}」不在枚举里（${keys}）`,
    shotEmpty: (cid) => `${cid} 缺 shot（Seedance 镜头正文）`,
    shotNotLang: (cid, cl) => `${cid} 的 shot 不是${LANG_NAME.zh[cl]}`,
    shotForbidden: (cid, what) => `${cid} 的 shot 写了${what}`,
    nameInShot: (cid, name) => `${cid} 的 Seedance 镜头正文出现角色名「${name}」`,
    recipeMissing: (cid, id) => `${cid} 引用的配方「${id}」不在配方库里`,
    recipePhrase: (cid, name, ph) => `${cid} 的分镜图提示词缺配方「${name}」的必备短语「${ph}」`,
    charNotInScene: (cid, c) => `${cid} 的 ${c} 不在剧本该场人物里`,
    propNotInScene: (cid, p) => `${cid} 的 ${p} 不在剧本该场道具里`,
    dlgMissing: (sid, text) => `${sid} 的 h3Prompt 缺台词「${text}…」的 <d> 块`,
    dlgTag: (sid, text, tag) => `${sid} 的 h3Prompt 台词「${text}…」的 <d> 语言标签应为 [${tag}]`,
    fit: (cid, d, s) => `${cid} 台词 ${d} 秒装不进 ${s} 秒`,
    recipeRun: (at, name, min, run) => `${at} 的配方「${name}」要 ${min} 格连排，这里只有 ${run} 格——多格配方靠连续同 recipe 的分镜表达`,
    beatRange: (cid, from, to, n) => `${cid} 的节拍区间 [${from}, ${to}] 不合法（该场共 ${n} 拍）`,
    unclaimed: (l, s, b) => `${l} 第 ${s} 场第 ${b} 拍没人认领`,
    dupClaim: (l, s, b, id) => `${l} 第 ${s} 场第 ${b} 拍被 ${id} 重复认领`,
    tailUnclaimed: (l, s, a, b) => `${l} 第 ${s} 场第 ${a}–${b} 拍没人认领`,
    sceneEmpty: (l, s) => `${l} 第 ${s} 场整场没有分镜`,
    under: (l, d, t, target) => `${l} 欠 ${d} 秒（${t}s / 目标 ${target}s）`,
    over: (l, d, t, target) => `${l} 超 ${d} 秒（${t}s / 目标 ${target}s）`,
    skipScript: '未提供 script.json，本门跳过（视为通过）',
    skipNames: '未提供 outline/cast，本门跳过（视为通过）',
    skipShots: '未挂载配方卡库（--shots <卡片目录>），本门跳过（视为通过）',
    noRecipe: '本批分镜没有引用配方',
    labels: {
      coverage: '剧本节拍被恰好一次、按顺序、连续认领（分镜级）',
      segmentCap: (max) => `每段 0 < 总秒数 ≤ ${max}（一次生成的上限）`,
      cutLength: (min, max) => `每个分镜 ${min}–${max} 秒——短剧的注意力节奏`,
      dialogueFit: '认领节拍的台词装得进分镜秒数',
      epDuration: (pct) => `每集总时长在剧本目标 ±${pct}% 内`,
      crowd: (max) => `单个分镜同框 ≤ ${max} 人，超了必须带拆解说明`,
      segmentId: '段号 E01-01 格式、按顺序连号',
      sizePhrase: (cl) => `景别${LANG_NAME.zh[cl]}词写进分镜图提示词`,
      cameraPhrase: '运镜用 H3 官方词表，且出现在自己的 [Shot k] 段落里',
      h3Structure: 'H3 首行对齐指令由分镜结构推导逐字对账，切点时刻逐个对',
      h3Dialogue: '认领节拍的台词逐字进 H3 提示词的 <d> 块',
      h3Lang: (pl) => `H3 提示词语言与设定一致（promptLang=${pl}，正文${pl === 'en' ? '全英文' : LANG_NAME.zh[pl] ?? pl}、骨架 token 官方英文格式）`,
      framePrompt: (cl) => `分镜图提示词${LANG_NAME.zh[cl]}且非空`,
      noNames: '视频提示词不含角色名（H3 正文与 Seedance 镜头正文；分镜图提示词直呼其名放行）',
      composition: '构图量化字段齐全（每段 blocking；每镜焦距／机位／构图／视线落点／焦点／稳定性）',
      seedanceShot: (cl) => `Seedance 镜头正文${LANG_NAME.zh[cl]}非空，不写时间、镜头编号、图片引用和协议符号`,
      refs: '场次／人物／道具对账剧本',
      shotRecipe: '引用的配方存在、必备短语进了分镜图提示词、多格配方连排够格数',
    },
    v: {
      notObject: 'storyboard.json 不是对象',
      noSource: '缺少 source（剧名）',
      aspect: (a) => `aspectRatio 只能是 16:9 或 9:16，实际是「${a}」`,
      noEpisodes: 'episodes 为空',
      epLabel: (n) => `第 ${n} 集`,
      epInt: (l) => `${l}的 ep 必须是正整数`,
      epDup: (n) => `集号 ${n} 重复`,
      noSegments: (l) => `${l}没有段`,
      noSegId: (l) => `${l}有段缺 id`,
      noSceneIndex: (sid) => `${sid} 缺 sceneIndex（剧本里第几场）`,
      noH3: (sid) => `${sid} 缺 h3Prompt（H3 视频提示词，写法见 references/h3-prompt.md）`,
      noCuts: (sid) => `${sid} 没有分镜`,
      beats: (cid) => `${cid} 的 beats 必须是 [起, 止] 两个数`,
      noSeconds: (cid) => `${cid} 缺 seconds`,
      noChars: (cid) => `${cid} 缺 characters（空镜给空数组）`,
      noFrame: (cid) => `${cid} 缺 frame（分镜图提示词，中文）`,
      gateFail: (label, detail) => `质量门未过：${label}${detail ? `（${detail}）` : ''}`,
    },
  },
  ko: {
    sep: '; ',
    epMissing: (l) => `${l} 이(가) 대본에 없음`,
    idWrong: (i, want, got) => `${i}번째 세그먼트는 ${want} 이어야 하는데 실제는 「${got}」`,
    segTotal: (sid, t) => `${sid} 합계 ${t}초`,
    alignMismatch: (sid, pl) => `${sid} 첫 줄 정렬 지시문이 컷 구조와 맞지 않음(promptLang=${pl})`,
    fieldsBad: (sid) => `${sid} 핵심 필드 3개가 빠졌거나 순서가 틀림`,
    noShot1: (sid, tok) => `${sid} 묘사 본문에 ${tok} 이(가) 없음`,
    cutMarkMissing: (sid, mark) => `${sid} 에 「${mark}」 이(가) 없음 — 컷 시점은 앞 컷 초 수의 누적과 같아야 함`,
    enMixed: (sid) => `${sid} 의 h3Prompt 는 영어로 설정했는데 <d> 대사 밖에 CJK(한국어·중국어 등)가 섞임`,
    notLang: (sid, pl) => `${sid} 는 ${LANG_NAME.ko[pl] ?? pl} 프롬프트(promptLang=${pl})로 설정했는데 본문이 영어로 쓰임`,
    nameInH3: (sid, name) => `${sid} 의 h3Prompt 대사 밖에 캐릭터 이름 「${name}」 이(가) 나옴`,
    noBlocking: (sid) => `${sid} 에 blocking(인물 관계와 구도 논리)이 없음`,
    soundscapeSym: (sid) => `${sid} 의 soundscape 에 <> 가 들어 있음 — 프로그램이 씌움`,
    musicSym: (sid) => `${sid} 의 music 에 괄호가 들어 있음 — 프로그램이 （）를 씌움`,
    sceneMissing: (sid, si, ep) => `${sid} 의 sceneIndex ${si} 이(가) 대본 ${ep}화에 없음`,
    sceneBack: (sid) => `${sid} 씬 순서가 거꾸로 감`,
    cutLen: (cid, s) => `${cid} ${s}초`,
    crowd: (cid, n) => `${cid} 한 화면에 ${n}명인데 분해 설명(note)이 없음`,
    sizeEnum: (cid, s) => `${cid} 숏 사이즈 「${s}」 이(가) enum 에 없음`,
    sizeMissing: (cid, w) => `${cid} 콘티 이미지 프롬프트에 숏 사이즈 단어 「${w}」 이(가) 없음`,
    cameraEnum: (cid, c) => `${cid} 카메라 무빙 「${c}」 이(가) H3 어휘표에 없음`,
    noSlice: (cid, tok) => `${cid} 에 대응하는 ${tok} 단락을 h3Prompt 에서 찾을 수 없음`,
    cameraMissing: (cid, tok, term) => `${cid} 의 ${tok} 단락에 카메라 무빙 단어 「${term}」 이(가) 없음`,
    frameEmpty: (cid) => `${cid} 의 콘티 이미지 프롬프트가 비어 있음`,
    frameNotLang: (cid, cl) => `${cid} 의 콘티 이미지 프롬프트가 ${LANG_NAME.ko[cl]}(또는 CJK)가 아님`,
    compMissing: (cid, list) => `${cid} 에 ${list} 이(가) 없음`,
    stabEnum: (cid, v, keys) => `${cid} 의 stability 「${v}」 이(가) enum 에 없음(${keys})`,
    shotEmpty: (cid) => `${cid} 에 shot(Seedance 숏 본문)이 없음`,
    shotNotLang: (cid, cl) => `${cid} 의 shot 이 ${LANG_NAME.ko[cl]}(또는 CJK)가 아님`,
    shotForbidden: (cid, what) => `${cid} 의 shot 에 ${what}을(를) 씀`,
    nameInShot: (cid, name) => `${cid} 의 Seedance 숏 본문에 캐릭터 이름 「${name}」 이(가) 나옴`,
    recipeMissing: (cid, id) => `${cid} 가 참조한 레시피 「${id}」 이(가) 레시피 라이브러리에 없음`,
    recipePhrase: (cid, name, ph) => `${cid} 의 콘티 이미지 프롬프트에 레시피 「${name}」 의 필수 문구 「${ph}」 이(가) 없음`,
    charNotInScene: (cid, c) => `${cid} 의 ${c} 이(가) 대본의 해당 씬 인물에 없음`,
    propNotInScene: (cid, p) => `${cid} 의 ${p} 이(가) 대본의 해당 씬 소품에 없음`,
    dlgMissing: (sid, text) => `${sid} 의 h3Prompt 에 대사 「${text}…」 의 <d> 블록이 없음`,
    dlgTag: (sid, text, tag) => `${sid} 의 h3Prompt 대사 「${text}…」 의 <d> 언어 태그는 [${tag}] 이어야 함`,
    fit: (cid, d, s) => `${cid} 대사 ${d}초가 ${s}초 안에 들어가지 않음`,
    recipeRun: (at, name, min, run) => `${at} 의 레시피 「${name}」 은(는) ${min}컷 연속이어야 하는데 여기는 ${run}컷뿐 — 여러 컷 레시피는 같은 recipe 를 단 컷을 연달아 놓아 표현함`,
    beatRange: (cid, from, to, n) => `${cid} 의 비트 구간 [${from}, ${to}] 이(가) 잘못됨(해당 씬은 모두 ${n}비트)`,
    unclaimed: (l, s, b) => `${l} ${s}씬 ${b}번째 비트를 맡은 컷이 없음`,
    dupClaim: (l, s, b, id) => `${l} ${s}씬 ${b}번째 비트를 ${id} 가 중복으로 맡음`,
    tailUnclaimed: (l, s, a, b) => `${l} ${s}씬 ${a}–${b}번째 비트를 맡은 컷이 없음`,
    sceneEmpty: (l, s) => `${l} ${s}씬 전체에 컷이 없음`,
    under: (l, d, t, target) => `${l} ${d}초 부족(${t}s / 목표 ${target}s)`,
    over: (l, d, t, target) => `${l} ${d}초 초과(${t}s / 목표 ${target}s)`,
    skipScript: 'script.json 이 없어 이 게이트는 건너뜀(통과로 간주)',
    skipNames: 'outline/cast 가 없어 이 게이트는 건너뜀(통과로 간주)',
    skipShots: '레시피 카드 라이브러리를 붙이지 않아(--shots <카드 디렉터리>) 이 게이트는 건너뜀(통과로 간주)',
    noRecipe: '이번 배치의 컷은 레시피를 참조하지 않음',
    labels: {
      coverage: '대본 비트를 컷이 정확히 한 번, 순서대로, 연속으로 맡음(컷 단위)',
      segmentCap: (max) => `세그먼트마다 0 < 총 초 ≤ ${max}(한 번 생성의 상한)`,
      cutLength: (min, max) => `컷마다 ${min}–${max}초 — 숏드라마의 주의 리듬`,
      dialogueFit: '맡은 비트의 대사가 컷 초 수 안에 들어감',
      epDuration: (pct) => `회차 총 길이가 대본 목표 ±${pct}% 안`,
      crowd: (max) => `한 컷에 한 화면 ≤ ${max}명, 넘으면 분해 설명 필수`,
      segmentId: '세그먼트 ID 는 E01-01 형식, 순서대로 연번',
      sizePhrase: (cl) => `${LANG_NAME.ko[cl]} 숏 사이즈 단어가 콘티 이미지 프롬프트에 들어 있음`,
      cameraPhrase: '카메라 무빙은 H3 공식 어휘표에서 고르고, 자기 [Shot k] 단락 안에 씀',
      h3Structure: 'H3 첫 줄 정렬 지시문은 컷 구조에서 유도해 글자 단위로 대조, 컷 시점도 하나씩 대조',
      h3Dialogue: '맡은 비트의 대사가 글자 그대로 H3 프롬프트의 <d> 블록에 들어감',
      h3Lang: (pl) => `H3 프롬프트 언어가 설정과 일치(promptLang=${pl}, 본문 ${pl === 'en' ? '전부 영어' : LANG_NAME.ko[pl] ?? pl}, 뼈대 token 은 공식 형식)`,
      framePrompt: (cl) => `콘티 이미지 프롬프트가 ${LANG_NAME.ko[cl]}이고 비어 있지 않음`,
      noNames: '영상 프롬프트에 캐릭터 이름 없음(H3 본문과 Seedance 숏 본문; 콘티 이미지 프롬프트는 이름을 직접 불러도 통과)',
      composition: '구도 정량 필드 완비(세그먼트마다 blocking; 컷마다 렌즈／카메라 위치／구도／시선／초점／안정성)',
      seedanceShot: (cl) => `Seedance 숏 본문이 ${LANG_NAME.ko[cl]}이고 비어 있지 않으며, 시간·숏 번호·이미지 참조·프로토콜 기호를 쓰지 않음`,
      refs: '씬／인물／소품을 대본과 대조',
      shotRecipe: '참조한 레시피가 존재하고, 필수 문구가 콘티 이미지 프롬프트에 있으며, 여러 컷 레시피는 컷 수만큼 연속',
    },
    v: {
      notObject: 'storyboard.json 이 객체가 아님',
      noSource: 'source(작품명)가 없음',
      aspect: (a) => `aspectRatio 는 16:9 또는 9:16 만 가능, 실제 값은 「${a}」`,
      noEpisodes: 'episodes 가 비어 있음',
      epLabel: (n) => `${n}화`,
      epInt: (l) => `${l}의 ep 는 양의 정수여야 함`,
      epDup: (n) => `회차 번호 ${n} 중복`,
      noSegments: (l) => `${l}에 세그먼트가 없음`,
      noSegId: (l) => `${l}에 id 없는 세그먼트가 있음`,
      noSceneIndex: (sid) => `${sid} 에 sceneIndex(대본의 몇 번째 씬)가 없음`,
      noH3: (sid) => `${sid} 에 h3Prompt(H3 영상 프롬프트, 작성법은 references/h3-prompt.md)가 없음`,
      noCuts: (sid) => `${sid} 에 컷이 없음`,
      beats: (cid) => `${cid} 의 beats 는 [시작, 끝] 두 숫자여야 함`,
      noSeconds: (cid) => `${cid} 에 seconds 가 없음`,
      noChars: (cid) => `${cid} 에 characters 가 없음(빈 화면이면 빈 배열)`,
      noFrame: (cid) => `${cid} 에 frame(콘티 이미지 프롬프트)이 없음`,
      gateFail: (label, detail) => `품질 게이트 미통과: ${label}${detail ? `(${detail})` : ''}`,
    },
  },
};
/** 메시지 언어: ctx.lang > board.lang > ko, 표에 없으면 ko. */
const msgOf = (board, ctx = {}) => GATE_MSG[ctx.lang ?? board?.lang ?? 'ko'] ?? GATE_MSG.ko;

export function gateReport(board, ctx = {}) {
  const M = msgOf(board, ctx);
  const ML = M.labels;
  const gates = [];
  const add = (id, label, ok, detail = '') => gates.push({ id, label, ok, detail });
  const params = paramsOf(board);
  const script = ctx.script ?? null;
  const expanded = script ? expandScript(script) : null;
  const eps = Array.isArray(board?.episodes) ? board.episodes : [];
  const bad = {
    coverage: [], segCap: [], cutLen: [], fit: [], duration: [], crowd: [],
    id: [], size: [], camera: [], frame: [], names: [], refs: [],
    h3s: [], h3d: [], h3e: [], recipe: [], comp: [], sd: [],
  };
  // 配方卡库是可选挂载：ctx.recipes 为空就整门跳过（不是「没有 cut 带 recipe」就跳过）
  const recipes = ctx.recipes ?? null;
  let recipeRefs = 0;
  // 提示词语言：默认英文——官方规范的口径（台词仍在 <d> 里保留原文）；'zh' 可切整条中文
  const promptLang = board?.promptLang ?? 'en';
  // 보드의 내용 언어(frame / shot 을 쓰는 언어): lang(ko/zh) > 자동 감지 > ko
  const cl = contentLangOf(board);

  // 视频提示词禁人名：outline 的名字 + cast 的名字与别名。这是 H3 与 Seedance 官方规范的要求，
  // 不跟着语言变；分镜图提示词反过来直呼其名——名字指向挂上去的那张设定图
  const banned = [];
  for (const c of ctx.outline?.characters ?? []) if (c?.name) banned.push(c.name);
  for (const c of ctx.cast?.characters ?? []) {
    if (c?.name) banned.push(c.name);
    for (const a of c?.aliases ?? []) banned.push(a);
  }

  for (const ep of eps) {
    const label = `E${String(ep?.ep).padStart(2, '0')}`;
    const sEp = expanded?.get(ep?.ep);
    if (expanded && !sEp) bad.refs.push(M.epMissing(label));

    // 段号纪律：格式、集号一致、连号
    (ep?.segments ?? []).forEach((seg, i) => {
      const want = `${label}-${String(i + 1).padStart(2, '0')}`;
      if (seg?.id !== want) bad.id.push(M.idWrong(i + 1, want, seg?.id));
    });

    let prevSceneIndex = 0;
    for (const seg of ep?.segments ?? []) {
      const sid = seg?.id ?? '?';
      const cuts = seg?.cuts ?? [];
      const total = segSeconds(seg);

      if (!(total > 0) || total > params.maxSegmentSeconds) {
        bad.segCap.push(M.segTotal(sid, total));
      }

      const h3 = String(seg?.h3Prompt ?? '');
      // H3 结构：首行对齐指令逐字对账（由分镜结构按 promptLang 推导），三字段按序，切点时刻逐个对
      const tk = H3_TOKENS[promptLang] ?? H3_TOKENS.zh;
      const wantLine = h3AlignmentLine(cuts, promptLang);
      if (!h3.trimStart().startsWith(wantLine)) {
        bad.h3s.push(M.alignMismatch(sid, promptLang));
      } else {
        const idx = tk.fields.map((f) => h3.indexOf(f));
        if (idx.some((i) => i < 0) || !(idx[0] < idx[1] && idx[1] < idx[2])) {
          bad.h3s.push(M.fieldsBad(sid));
        } else {
          const starts = cutStarts(cuts);
          if (h3.indexOf(tk.shot(1), idx[0]) < 0) bad.h3s.push(M.noShot1(sid, tk.shot(1)));
          for (let k = 2; k <= cuts.length; k++) {
            const mark = tk.cutMark(k, h3CutTime(starts[k - 1]));
            if (h3.indexOf(mark, idx[0]) < 0) bad.h3s.push(M.cutMarkMissing(sid, mark));
          }
        }
      }
      const rest = h3Remainder(h3);
      // en: <d> 밖에 CJK(한글 포함) 금지 — 한국어 대사는 <d>[Korean] 안에 있으니 영향 없음.
      // ko: 본문에 한글이 있어야 함. zh(그 밖): 원본대로 CJK 가 있어야 함
      if (promptLang === 'en') {
        if (CJK.test(rest)) bad.h3e.push(M.enMixed(sid));
      } else if (!(promptLang === 'ko' ? HANGUL : CJK).test(rest)) {
        bad.h3e.push(M.notLang(sid, promptLang));
      }
      for (const name of banned) {
        if (rest.includes(name)) bad.names.push(M.nameInH3(sid, name));
      }

      // 段级：走位是整段的空间地基；Seedance 的音效与配乐由程序套符号，字段里不许自带
      if (!String(seg?.blocking ?? '').trim()) bad.comp.push(M.noBlocking(sid));
      if (/[<>]/.test(String(seg?.soundscape ?? ''))) bad.sd.push(M.soundscapeSym(sid));
      if (/[（）()]/.test(String(seg?.music ?? ''))) bad.sd.push(M.musicSym(sid));

      const slices = h3CutSlices(h3, cuts.length, promptLang);
      const scene = sEp ? sEp.scenes[seg?.sceneIndex - 1] : null;
      if (sEp && !scene) bad.refs.push(M.sceneMissing(sid, seg?.sceneIndex, ep.ep));
      if (scene) {
        if (seg.sceneIndex < prevSceneIndex) bad.coverage.push(M.sceneBack(sid));
        prevSceneIndex = Math.max(prevSceneIndex, seg.sceneIndex);
      }

      cuts.forEach((cut, ci) => {
        const cid = `${sid}#${ci + 1}`;

        if (!(cut?.seconds >= params.minCutSeconds) || cut.seconds > params.maxCutSeconds) {
          bad.cutLen.push(M.cutLen(cid, cut?.seconds ?? '?'));
        }
        if ((cut?.characters ?? []).length > params.maxOnScreen && !String(cut?.note ?? seg?.note ?? '').trim()) {
          bad.crowd.push(M.crowd(cid, cut.characters.length));
        }
        if (!SHOT_SIZES[cut?.size]) {
          bad.size.push(M.sizeEnum(cid, cut?.size));
        } else if (!frameHasSize(cut?.frame, cut.size, cl)) {
          bad.size.push(M.sizeMissing(cid, SHOT_SIZES[cut.size][cl]));
        }
        if (!CAMERA_MOVES[cut?.camera]) {
          bad.camera.push(M.cameraEnum(cid, cut?.camera));
        } else {
          const slice = slices[ci];
          // en: 공식 영어 단어(소문자 비교), zh: CAMERA_MOVES 중국어 단어, ko: CAMERA_MOVES_KO 한국어 단어
          const term = promptLang === 'en' ? String(cut.camera).toLowerCase()
            : promptLang === 'ko' ? CAMERA_MOVES_KO[cut.camera] : CAMERA_MOVES[cut.camera];
          if (slice == null) {
            bad.camera.push(M.noSlice(cid, tk.shot(ci + 1)));
          } else if (!(promptLang === 'en' ? slice.toLowerCase() : slice).includes(term)) {
            bad.camera.push(M.cameraMissing(cid, tk.shot(ci + 1), term));
          }
        }
        const frame = String(cut?.frame ?? '');
        if (!frame.trim()) bad.frame.push(M.frameEmpty(cid));
        else if (!CJK.test(frame)) bad.frame.push(M.frameNotLang(cid, cl));

        // 构图量化字段：每镜六项齐全，稳定性在枚举里
        const missing = COMPOSITION_FIELDS.filter((f) => !String(cut?.[f] ?? '').trim());
        if (missing.length) bad.comp.push(M.compMissing(cid, missing.join(' / ')));
        else if (!STABILITY[cut.stability]) bad.comp.push(M.stabEnum(cid, cut.stability, Object.keys(STABILITY).join(' / ')));

        // Seedance 镜头正文：中文、非空、通用身份，不写程序会加的东西
        const shot = String(cut?.shot ?? '');
        if (!shot.trim()) bad.sd.push(M.shotEmpty(cid));
        else {
          if (!CJK.test(shot)) bad.sd.push(M.shotNotLang(cid, cl));
          for (const [re, whatZh, whatKo] of SEEDANCE_FORBIDDEN) {
            if (re.test(shot)) bad.sd.push(M.shotForbidden(cid, M === GATE_MSG.zh ? whatZh : whatKo));
          }
          for (const name of banned) {
            if (shot.includes(name)) bad.names.push(M.nameInShot(cid, name));
          }
        }

        // 镜头配方：id 在卡库里 + 每条必备短语进了本切的 frame
        // 判定与 shot-recipes 的 checkRecipes 完全一致：两边小写化后 includes，逐条全中才算过
        if (recipes && typeof cut?.recipe === 'string' && cut.recipe) {
          recipeRefs += 1;
          const card = recipes.get(cut.recipe);
          if (!card) {
            bad.recipe.push(M.recipeMissing(cid, cut.recipe));
          } else {
            const lower = frame.toLowerCase();
            for (const ph of card.must_phrases ?? []) {
              if (!lower.includes(String(ph).toLowerCase())) {
                bad.recipe.push(M.recipePhrase(cid, card.name, ph));
              }
            }
          }
        }

        // 引用对账 + 台词装得下 + 台词逐字进 <d>
        if (scene) {
          const cast = new Set(scene.characters);
          for (const c of cut?.characters ?? []) {
            if (!cast.has(c)) bad.refs.push(M.charNotInScene(cid, c));
          }
          const propSet = new Set(scene.props);
          for (const pr of cut?.props ?? []) {
            if (!propSet.has(pr)) bad.refs.push(M.propNotInScene(cid, pr));
          }
          const [from, to] = cut?.beats ?? [];
          if (Number.isInteger(from) && Number.isInteger(to) && from >= 1 && to <= scene.beats.length && from <= to) {
            let dlg = 0;
            for (const b of scene.beats.slice(from - 1, to)) {
              if (b.kind !== 'line') continue;
              dlg += b.seconds;
              const quoted = b.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const re = new RegExp(`<d>\\[([^\\]]+)\\]\\s*${quoted}\\s*</d>`);
              const hit = re.exec(h3);
              if (!hit) bad.h3d.push(M.dlgMissing(sid, b.text.slice(0, 12)));
              // 한국어 대사는 반드시 <d>[Korean]. 그 밖의 대사는 원본대로 태그를 묻지 않는다
              else if (dialogueTag(b.text) === 'Korean' && hit[1].trim() !== 'Korean') {
                bad.h3d.push(M.dlgTag(sid, b.text.slice(0, 12), 'Korean'));
              }
            }
            if (dlg > cut.seconds) bad.fit.push(M.fit(cid, r1(dlg), cut.seconds));
          }
        }
      });

      // 多格配方靠「连续同 id 的 run」表达（不引入新结构）：卡片 cuts 下限 ≥ 2 时，
      // 连续段的长度不得小于该下限——单独挂一格的两格配方是没兑现的配方
      if (recipes) {
        for (let i = 0; i < cuts.length; ) {
          const rid = cuts[i]?.recipe;
          if (typeof rid !== 'string' || !rid) {
            i += 1;
            continue;
          }
          let j = i;
          while (j + 1 < cuts.length && cuts[j + 1]?.recipe === rid) j += 1;
          const card = recipes.get(rid);
          const min = Array.isArray(card?.cuts) ? card.cuts[0] : 0;
          const run = j - i + 1;
          if (min >= 2 && run < min) {
            bad.recipe.push(M.recipeRun(`${sid}#${i + 1}`, card.name, min, run));
          }
          i = j + 1;
        }
      }
    }

    // 节拍全覆盖：每场的节拍被恰好一次、按顺序、连续认领（分镜级）
    if (sEp) {
      for (const scene of sEp.scenes) {
        const claims = [];
        for (const seg of ep?.segments ?? []) {
          if (seg?.sceneIndex !== scene.sceneIndex) continue;
          (seg?.cuts ?? []).forEach((cut, ci) => {
            const [from, to] = cut?.beats ?? [];
            if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to > scene.beats.length || from > to) {
              bad.coverage.push(M.beatRange(`${seg.id}#${ci + 1}`, from, to, scene.beats.length));
              return;
            }
            claims.push([from, to, `${seg.id}#${ci + 1}`]);
          });
        }
        let cursor = 1;
        for (const [from, to, id] of claims) {
          if (from !== cursor) {
            bad.coverage.push(from > cursor ? M.unclaimed(label, scene.sceneIndex, cursor) : M.dupClaim(label, scene.sceneIndex, cursor, id));
          }
          cursor = Math.max(cursor, to + 1);
        }
        if (claims.length && cursor <= scene.beats.length) {
          bad.coverage.push(M.tailUnclaimed(label, scene.sceneIndex, cursor, scene.beats.length));
        }
        if (!claims.length && scene.beats.length) {
          bad.coverage.push(M.sceneEmpty(label, scene.sceneIndex));
        }
      }

      // 每集总时长对齐剧本目标
      if (sEp.targetSeconds > 0) {
        const total = (ep?.segments ?? []).reduce((n, s) => n + segSeconds(s), 0);
        const lo = sEp.targetSeconds * (1 - params.tolerance);
        const hi = sEp.targetSeconds * (1 + params.tolerance);
        if (total < lo) bad.duration.push(M.under(label, r1(lo - total), r1(total), sEp.targetSeconds));
        if (total > hi) bad.duration.push(M.over(label, r1(total - hi), r1(total), sEp.targetSeconds));
      }
    }
  }

  const SKIP_SCRIPT = M.skipScript;
  const SKIP_NAMES = M.skipNames;
  const SKIP_SHOTS = M.skipShots;
  const NO_RECIPE = M.noRecipe;
  const J = (list) => list.join(M.sep);

  add('coverage', ML.coverage, bad.coverage.length === 0, script ? J(bad.coverage) : SKIP_SCRIPT);
  add('segment-cap', ML.segmentCap(params.maxSegmentSeconds), eps.length > 0 && bad.segCap.length === 0, J(bad.segCap));
  add('cut-length', ML.cutLength(params.minCutSeconds, params.maxCutSeconds), eps.length > 0 && bad.cutLen.length === 0, J(bad.cutLen));
  add('dialogue-fit', ML.dialogueFit, bad.fit.length === 0, script ? J(bad.fit) : SKIP_SCRIPT);
  add('ep-duration', ML.epDuration(Math.round(params.tolerance * 100)), bad.duration.length === 0, script ? J(bad.duration) : SKIP_SCRIPT);
  add('crowd', ML.crowd(params.maxOnScreen), bad.crowd.length === 0, J(bad.crowd));
  add('segment-id', ML.segmentId, bad.id.length === 0, J(bad.id));
  add('size-phrase', ML.sizePhrase(cl), bad.size.length === 0, J(bad.size));
  add('camera-phrase', ML.cameraPhrase, bad.camera.length === 0, J(bad.camera));
  add('h3-structure', ML.h3Structure, eps.length > 0 && bad.h3s.length === 0, J(bad.h3s));
  add('h3-dialogue', ML.h3Dialogue, bad.h3d.length === 0, script ? J(bad.h3d) : SKIP_SCRIPT);
  add('h3-lang', ML.h3Lang(promptLang), bad.h3e.length === 0, J(bad.h3e));
  add('frame-prompt', ML.framePrompt(cl), bad.frame.length === 0, J(bad.frame));
  add('prompt-no-names', ML.noNames, bad.names.length === 0, banned.length ? J(bad.names) : SKIP_NAMES);
  add('composition', ML.composition, eps.length > 0 && bad.comp.length === 0, J(bad.comp));
  add('seedance-shot', ML.seedanceShot(cl), eps.length > 0 && bad.sd.length === 0, J(bad.sd));
  add('refs', ML.refs, bad.refs.length === 0, script ? J(bad.refs) : SKIP_SCRIPT);
  // 可选挂载的门放最后：没给 --shots 就跳过；给了但全篇没引用配方也算通过，但要明说，不静默
  add(
    'shot-recipe',
    ML.shotRecipe,
    bad.recipe.length === 0,
    recipes ? (bad.recipe.length ? J(bad.recipe) : recipeRefs ? '' : NO_RECIPE) : SKIP_SHOTS,
  );

  return gates;
}

/* ------------------------------------------------------------------ */
/* validate                                                            */
/* ------------------------------------------------------------------ */

export function validateStoryboard(board, ctx = {}) {
  const V = msgOf(board, ctx).v;
  const problems = [];
  const p = (msg) => problems.push(msg);
  if (!board || typeof board !== 'object') return [V.notObject];

  if (!String(board.source ?? '').trim()) p(V.noSource);
  if (board.aspectRatio != null && !ASPECT_RATIOS.has(board.aspectRatio)) {
    p(V.aspect(board.aspectRatio));
  }
  const eps = board.episodes;
  if (!Array.isArray(eps) || eps.length === 0) {
    p(V.noEpisodes);
    return problems;
  }
  const seen = new Set();
  for (const ep of eps) {
    const label = V.epLabel(ep?.ep ?? '?');
    if (!Number.isInteger(ep?.ep) || ep.ep < 1) p(V.epInt(label));
    if (seen.has(ep?.ep)) p(V.epDup(ep.ep));
    seen.add(ep?.ep);
    if (!Array.isArray(ep?.segments) || ep.segments.length === 0) {
      p(V.noSegments(label));
      continue;
    }
    for (const seg of ep.segments) {
      const sid = seg?.id ?? '?';
      if (typeof seg?.id !== 'string') p(V.noSegId(label));
      if (!Number.isInteger(seg?.sceneIndex) || seg.sceneIndex < 1) p(V.noSceneIndex(sid));
      if (typeof seg?.h3Prompt !== 'string') p(V.noH3(sid));
      if (!Array.isArray(seg?.cuts) || seg.cuts.length === 0) {
        p(V.noCuts(sid));
        continue;
      }
      seg.cuts.forEach((cut, ci) => {
        const cid = `${sid}#${ci + 1}`;
        if (!Array.isArray(cut?.beats) || cut.beats.length !== 2) p(V.beats(cid));
        if (typeof cut?.seconds !== 'number') p(V.noSeconds(cid));
        if (!Array.isArray(cut?.characters)) p(V.noChars(cid));
        if (typeof cut?.frame !== 'string') p(V.noFrame(cid));
      });
    }
  }

  for (const g of gateReport(board, ctx)) {
    if (!g.ok) p(V.gateFail(g.label, g.detail));
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/* seed — 从 script.json 确定性预填                                      */
/* ------------------------------------------------------------------ */

export function seedFromScript(script, epRange = null, aspectRatio = '16:9') {
  if (!ASPECT_RATIOS.has(aspectRatio)) {
    throw new Error(`aspectRatio 는 16:9 또는 9:16 만 가능, 실제 값은 「${aspectRatio}」`);
  }
  const expanded = expandScript(script);
  const inRange = (n) => !epRange || (n >= epRange[0] && n <= epRange[1]);
  const episodes = [];
  for (const [epNo, sEp] of expanded) {
    if (!inRange(epNo)) continue;
    episodes.push({
      ep: epNo,
      segments: [],
      seedScenes: sEp.scenes.map((sc) => ({
        sceneIndex: sc.sceneIndex,
        sceneId: sc.sceneId,
        lighting: sc.lighting,
        characters: sc.characters,
        props: sc.props,
        beats: sc.beats.map((b) => ({
          n: b.n,
          kind: b.kind,
          seconds: b.seconds,
          ...(b.speaker ? { speaker: b.speaker } : {}),
          text: b.text,
        })),
      })),
    });
  }
  return { source: script?.source ?? '', aspectRatio, episodes };
}

/* ------------------------------------------------------------------ */
/* export — 投产包（H3 / Seedance 二选一）                                */
/* ------------------------------------------------------------------ */
/*
 * 固定投产结构：每段一个文件夹，提示词就躺在图旁边，整个文件夹就是一次生成。
 *
 * - H3：E01-01/f1.png … fN.png + prompt.md（h3Prompt 原样），根部 manifest.json
 *   按 Picture 序列出该段要挂的分镜图、秒数、缺图标注
 * - Seedance：E01-01/seedance.md（程序拼的提示词）+ 附件，根部 seedance-manifest.json
 *   按 @图片 编号列出每个附件——分镜图就是包里的 f<k>.png，设定图拷成 ref-<n>.png
 *
 * 纯函数返回文件清单与要拷的设定图，落盘在 CLI 层——可测性。
 *
 * @param opts.protocol     'h3'（默认）| 'seedance'
 * @param opts.imageExists  包内相对路径 → 是否已有（分镜图）
 * @param opts.sheetExists  设定图文件名 → 是否找得到（Seedance 参考图路径用）
 * @param opts.names        { scene, char, prop } → 显示名；opts.constraints 全局约束
 * @param opts.lang         prompt.md / seedance.md 머리말 언어(ko 기본 | zh). 프롬프트 본문은 그대로,
 *                          Seedance 뼈대는 보드의 내용 언어(contentLangOf)를 따른다
 */
const EXPORT_TEXT = {
  zh: {
    missing: '（缺）',
    noAttach: '- （无附件）',
    sdTitle: (id) => `# ${id} · Seedance 提示词`,
    sdIntro: '附件按 @图片 编号依次上传：',
    sdNote: '视觉风格（画风层）在提交时附加，本文不含。总时长由接口参数控制，正文不写秒数。',
    first: '（**首帧**，钉 0.00 秒）',
    pin: (t) => `（钉 ${t} 秒）`,
    h3Title: (id) => `# ${id} · H3 提示词`,
    h3Intro: '首帧 = **f1.png**。图片按 Picture 序号挂载：',
  },
  ko: {
    missing: '(없음)',
    noAttach: '- (첨부 없음)',
    sdTitle: (id) => `# ${id} · Seedance 프롬프트`,
    sdIntro: '첨부는 @图片 번호 순서대로 올립니다:',
    sdNote: '시각 스타일(화풍 레이어)은 제출할 때 덧붙이며 이 문서에는 없습니다. 총 길이는 API 파라미터로 정하고, 본문에는 초를 쓰지 않습니다.',
    first: '(**첫 프레임**, 0.00초 고정)',
    pin: (t) => `(${t}초 고정)`,
    h3Title: (id) => `# ${id} · H3 프롬프트`,
    h3Intro: '첫 프레임 = **f1.png**. 이미지는 Picture 번호 순서대로 붙입니다:',
  },
};

export function exportPack(
  board,
  script,
  { imageExists = () => false, sheetExists = () => false, dir = '.', protocol = 'h3', names = {}, constraints = [], lang = null } = {},
) {
  const X = EXPORT_TEXT[lang ?? board?.lang ?? 'ko'] ?? EXPORT_TEXT.ko;
  const cl = contentLangOf(board);
  const prefix = dir === '.' ? '' : `${dir}/`;
  const expanded = expandScript(script);
  const files = [];
  const manifest = [];
  const copies = [];
  let missingTotal = 0;
  for (const ep of board?.episodes ?? []) {
    for (const seg of ep?.segments ?? []) {
      if (protocol === 'seedance') {
        const scene = expanded.get(ep.ep)?.scenes?.[seg.sceneIndex - 1] ?? null;
        const image = (kind, rel) => (kind === 'frame' && imageExists(`${prefix}${rel}`) ? rel : null);
        const { prompt, refs } = seedancePrompt(seg, { scene, names, image, constraints, lang: cl });
        const attachments = refs.map((r, i) => {
          const path = r.kind === 'frame' ? `${prefix}${r.file}` : `${prefix}${seg.id}/ref-${i + 1}.png`;
          const present = r.kind === 'frame' ? imageExists(path) : sheetExists(r.file);
          if (r.kind === 'sheet' && present) copies.push({ file: r.file, to: path });
          return { ref: SEEDANCE_TEXT[cl].refInline(i + 1), label: r.label, kind: r.kind, path, source: r.file, present };
        });
        const missing = attachments.filter((a) => !a.present).map((a) => a.path);
        missingTotal += missing.length;
        const head = attachments.length
          ? attachments.map((a) => `- ${a.ref} = ${a.label} → ${a.path.slice(prefix.length + seg.id.length + 1)}${a.present ? '' : X.missing}`).join('\n')
          : X.noAttach;
        const md = `${X.sdTitle(seg.id)}\n\n${X.sdIntro}\n\n${head}\n\n${X.sdNote}\n\n---\n\n${prompt}\n`;
        files.push({ path: `${prefix}${seg.id}/seedance.md`, content: md });
        manifest.push({ segment: seg.id, seconds: segSeconds(seg), cuts: (seg.cuts ?? []).length, prompt: `${prefix}${seg.id}/seedance.md`, attachments, missing });
        continue;
      }
      // prompt.md 头部先说清哪个文件是首帧、每张图钉在第几秒——
      // 分隔线以下是 h3Prompt 原样，整段复制就能用
      const starts = cutStarts(seg.cuts);
      const mapping = (seg.cuts ?? [])
        .map((_, i) => `- Picture ${i + 1} = f${i + 1}.png${i === 0 ? X.first : X.pin(starts[i].toFixed(2))}`)
        .join('\n');
      const promptMd = `${X.h3Title(seg.id)}\n\n${X.h3Intro}\n\n${mapping}\n\n---\n\n${seg.h3Prompt ?? ''}\n`;
      files.push({ path: `${prefix}${seg.id}/prompt.md`, content: promptMd });
      const pictures = (seg.cuts ?? []).map((_, i) => `${prefix}${seg.id}/f${i + 1}.png`);
      const missing = pictures.filter((rel) => !imageExists(rel));
      missingTotal += missing.length;
      manifest.push({
        segment: seg.id,
        seconds: segSeconds(seg),
        cuts: (seg.cuts ?? []).length,
        cutStarts: cutStarts(seg.cuts),
        prompt: `${prefix}${seg.id}/prompt.md`,
        pictures,
        missing,
      });
    }
  }
  const manifestName = protocol === 'seedance' ? 'seedance-manifest.json' : 'manifest.json';
  files.push({ path: `${prefix}${manifestName}`, content: JSON.stringify(manifest, null, 2) + '\n' });
  return { files, manifest, missingTotal, copies };
}

/* ------------------------------------------------------------------ */
/* slug                                                                */
/* ------------------------------------------------------------------ */

export function slug(name) {
  const cleaned = String(name)
    .trim()
    .replace(/[\s/\\:*?"<>|·]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'storyboard';
}

/* ------------------------------------------------------------------ */
/* render — 界面文案                                                    */
/* ------------------------------------------------------------------ */

/*
 * 界面文案表：内置 ko / zh / en 三套（ko 는 한국어판 추가, 기본값）。语言优先级 --lang > JSON 顶层 lang 字段 > 'ko'，
 * 经 ctx.lang 传给渲染器。只管报告界面标签——与 promptLang（H3 提示词语言）
 * 互相独立：界面切英文不改提示词，提示词切中文不改界面。
 * 数据（H3 提示词、画面摘要、台词、质量门 detail）不在此表，原样透传。
 */
/* 门标签与「跳过」提示的英文映射：质量门面板是报告的一部分，出英文报告时
 * 这里做展示层翻译——gateReport 的逻辑与中文诊断文案一行不动（CLI 仍是中文）。
 * 动态阈值由门自己算，映射里只写固定语义；未命中的 id 回落到原标签。 */
const GATE_LABELS_EN = {
  'coverage': 'Every script beat claimed exactly once, in order, contiguous (cut level)',
  'segment-cap': 'Each segment 0 < total ≤ {1}s (the single-generation cap)',
  'cut-length': 'Every cut {0}–{1}s — the short-drama attention rhythm',
  'dialogue-fit': 'Dialogue of the claimed beats fits within the cut duration',
  'ep-duration': 'Episode total within ±{0}% of the script\'s target',
  'crowd': 'At most {0} characters on screen per cut; more requires a breakdown note',
  'segment-id': 'Segment IDs in E01-01 format, sequential',
  'size-phrase': 'Shot-size word (in the board\'s content language) present in the frame prompt',
  'camera-phrase': 'Camera move from the official H3 vocabulary, inside its own [Shot k] passage',
  'h3-structure': 'H3 alignment line derived from the cut structure, audited verbatim; cut times match',
  'h3-dialogue': 'Claimed dialogue appears verbatim inside the H3 <d> blocks',
  'h3-lang': 'Prompt language matches the promptLang setting',
  'frame-prompt': 'Frame prompts are non-empty and in the board\'s content language (CJK)',
  'prompt-no-names': 'Video prompts carry no character names (H3 body and Seedance shot text; frame prompts name characters on purpose)',
  'composition': 'Composition fields complete (blocking per segment; lens / camera position / composition / eyeline / focus / stability per cut)',
  'seedance-shot': 'Seedance shot text is non-empty and in the board\'s content language, with no timings, shot numbers, image references or protocol symbols',
  'refs': 'Scenes / characters / props audited against the script',
  'shot-recipe': 'Referenced recipes exist, their must-phrases are in the frame prompt, multi-cut recipes run long enough',
};
const GATE_SKIPS_EN = {
    '未提供 outline.json，本门跳过（视为通过）': 'outline.json not provided — gate skipped (treated as passing)',
    '未提供 art.json，本门跳过（视为通过）': 'art.json not provided — gate skipped (treated as passing)',
    '未提供 script.json，本门跳过（视为通过）': 'script.json not provided — gate skipped (treated as passing)',
    '未提供 outline/cast，本门跳过（视为通过）': 'outline/cast not provided — gate skipped (treated as passing)',
    '未提供 cast.json，本门跳过（视为通过）': 'cast.json not provided — gate skipped (treated as passing)',
    '未挂载配方卡库（--shots <卡片目录>），本门跳过（视为通过）': 'no recipe card library mounted (--shots <cards dir>) — gate skipped (treated as passing)',
    '本批分镜没有引用配方': 'no cut in this batch references a recipe',
    [GATE_MSG.ko.skipScript]: 'script.json not provided — gate skipped (treated as passing)',
    [GATE_MSG.ko.skipNames]: 'outline/cast not provided — gate skipped (treated as passing)',
    [GATE_MSG.ko.skipShots]: 'no recipe card library mounted (--shots <cards dir>) — gate skipped (treated as passing)',
    [GATE_MSG.ko.noRecipe]: 'no cut in this batch references a recipe',
};
/** 报告里的门文案：英文界面取映射，未命中或中文界面回落原文。 */
const gateText = (g, lang) => {
  if (lang !== 'en') return { label: g.label, detail: g.detail };
  const en = GATE_LABELS_EN[g.id];
  // 阈值仍由门自己算：把中文/한국어 标签里出现的数字按序填进 {0} {1}
  const nums = String(g.label).match(/\d+(?:\.\d+)?/g) ?? [];
  const label = en ? en.replace(/\{(\d)\}/g, (m, i) => nums[Number(i)] ?? m) : g.label;
  return { label, detail: GATE_SKIPS_EN[g.detail] ?? g.detail };
};

const I18N = {
  zh: {
    langCode: 'zh',
    kicker: '分镜',
    docTitle: (s, a, b) => `${s} · 分镜${a === b ? `（第 ${a} 集）` : `（第 ${a}–${b} 集）`}`,
    epRange: (a, b) => (a === b ? `第 ${a} 集` : `第 ${a}–${b} 集`),
    exportJson: '导出 JSON',
    gatesPass: '全部通过',
    gatesFail: (n) => `${n} 项未过`,
    gatePill: (okN, total) => `质量门 ${okN} / ${total}`,
    kpi: {
      segments: '生成段', segmentsSub: (cap) => `一段一次调用，上限 ${cap} 秒`,
      cuts: '分镜', cutsSub: (avg) => `平均 ${avg} 秒一切`,
      time: '预估总时长', timeSub: (t) => `目标 ${t}`,
      batches: '生成批次', batchesSub: '同场景同光照共用环境参考图',
      lines: '台词段', linesSub: '其余是纯画面段',
    },
    secRhythm: '分镜节奏带',
    secSegments: '分集分镜表',
    secBatches: '生成批次单',
    secDialogue: '配音对齐单',
    secGates: '质量门',
    rhythmNote: '粗分隔 = 生成段边界 · 段宽 = 分镜时长占比 · 颜色越深景别越近',
    segmentsNote: '一段 = 一次生成：主分镜图钉 0.00 秒，子分镜图钉各自切点',
    batchesNote: '自动汇总 · 同批段共用同一张环境参考图',
    dialogueNote: '自动汇总 · TTS 音频对到哪一段的第几切',
    epHead: (nSeg, nCut, total, target) => `${nSeg} 段 ${nCut} 切 · 共 ${total} 秒 / 目标 ${target} 秒`,
    segHead: (total, n) => `${total} 秒 · ${n} 个分镜`,
    secBadge: (secs, n) => `${secs}s · ${n} 切`,
    rhythmVal: (nSeg, nCut, secs) => `${nSeg} 段 ${nCut} 切 · ${secs}s`,
    beatsLabel: (s, from, to) => `第 ${s} 场 ${from === to ? `第 ${from} 拍` : `第 ${from}–${to} 拍`}`,
    masterLabel: '主分镜图',
    subLabel: (i) => `子分镜 ${i}`,
    frameMissing: (i) => `#${i} 未生成`,
    framePrompt: '分镜图提示词',
    h3Prompt: 'H3 提示词',
    h3Section: 'H3 视频提示词',
    seedancePrompt: 'Seedance 提示词',
    seedanceSection: 'Seedance 视频提示词',
    blockingLabel: '走位',
    compLine: (c) => [c.lens, c.cameraPosition, c.composition, c.eyeline && `视线 ${c.eyeline}`, c.focus && `焦点 ${c.focus}`, STABILITY[c.stability] ?? c.stability].filter(Boolean).join(' · '),
    showSegs: '▾ 展开全部段',
    hideSegs: '▴ 收起',
    copy: '复制', copied: '已复制', copyFailed: '复制失败',
    dialogueCols: ['段 · 切', '说话人', '台词', '台词秒数'],
    cutCols: ['切', '起点', '秒', '景别', '运镜', '配方', '画面', '人物'],
    batchCols: ['场景', '光照', '段', '需要的角色', '道具'],
    atSec: (t) => `${t.toFixed(2)}s 起`,
    batchLabel: (num) => `批次 ${num}`,
    batchNeed: (chars, props) => `需要：${chars.length ? chars.join('、') + ' 的角色设定图' : '无角色（空镜）'}${props.length ? ' · ' + props.join('、') : ''}`,
    voiceOver: '画外音',
    listSep: '、',
    sizeName: (size) => SHOT_SIZES[size]?.zh ?? size,
    cameraLabel: (camera) => `${camera}（${CAMERA_MOVES[camera] ?? '?'}）`,
    recipeNone: '—',
    recipeName: (card, id) => card?.name ?? id,
    recipeDrift: (sizes, cameras) =>
      `配方建议${[sizes.length ? `景别 ${sizes.join(' / ')}` : '', cameras.length ? `运镜 ${cameras.join(' / ')}` : ''].filter(Boolean).join(' · ')}——只提示不设门`,
    recipeHint: (n) => `ℹ️ ${n} 处分镜的景别／运镜偏离了配方建议——配方是语汇不是法条，只提示不设门（报告的「配方」列有 ≠ 标记）`,
    speakerLine: (name, text) => `${name}：「${text}」`,
    withLighting: (name, lighting) => (lighting ? `${name}（${lighting}）` : name),
    fmtMin: (sec) => `${Math.floor(sec / 60)} 分 ${Math.round(sec % 60)} 秒`,
    unitSeg: '段',
    unitCut: '切',
    colophon: '分镜由模型依据剧本切分：段 = 一次生成（≤15 秒），分镜 = 段内 2–5 秒的剪切，每个分镜一张关键帧图。对齐指令、切点时刻、台词、提示词纪律全部由脚本确定性对账。分镜图出图走 codex，环境与角色设定图当参考图。',
  },
  ko: {
    langCode: 'ko',
    kicker: '콘티',
    docTitle: (s, a, b) => `${s} · 콘티${a === b ? `(${a}화)` : `(${a}–${b}화)`}`,
    epRange: (a, b) => (a === b ? `${a}화` : `${a}–${b}화`),
    exportJson: 'JSON 내보내기',
    gatesPass: '모두 통과',
    gatesFail: (n) => `${n}개 미통과`,
    gatePill: (okN, total) => `품질 게이트 ${okN} / ${total}`,
    kpi: {
      segments: '생성 세그먼트', segmentsSub: (cap) => `세그먼트 하나 = 호출 한 번, 상한 ${cap}초`,
      cuts: '컷', cutsSub: (avg) => `평균 ${avg}초에 한 컷`,
      time: '예상 총 길이', timeSub: (t) => `목표 ${t}`,
      batches: '생성 배치', batchesSub: '같은 장소·같은 조명은 환경 참조 이미지를 함께 씀',
      lines: '대사 세그먼트', linesSub: '나머지는 화면만 있는 세그먼트',
    },
    secRhythm: '컷 리듬 띠',
    secSegments: '회차별 콘티표',
    secBatches: '생성 배치표',
    secDialogue: '더빙 정렬표',
    secGates: '품질 게이트',
    rhythmNote: '굵은 구분선 = 생성 세그먼트 경계 · 폭 = 컷 길이 비율 · 색이 진할수록 가까운 숏',
    segmentsNote: '세그먼트 하나 = 생성 한 번: 메인 콘티 이미지는 0.00초, 서브 콘티 이미지는 각자의 컷 시점에 고정',
    batchesNote: '자동 집계 · 같은 배치의 세그먼트는 같은 환경 참조 이미지를 씀',
    dialogueNote: '자동 집계 · TTS 오디오가 어느 세그먼트의 몇 번째 컷에 붙는지',
    epHead: (nSeg, nCut, total, target) => `${nSeg}세그먼트 ${nCut}컷 · 총 ${total}초 / 목표 ${target}초`,
    segHead: (total, n) => `${total}초 · 컷 ${n}개`,
    secBadge: (secs, n) => `${secs}s · ${n}컷`,
    rhythmVal: (nSeg, nCut, secs) => `${nSeg}세그먼트 ${nCut}컷 · ${secs}s`,
    beatsLabel: (s, from, to) => `${s}씬 ${from === to ? `${from}번째 비트` : `${from}–${to}번째 비트`}`,
    masterLabel: '메인 콘티 이미지',
    subLabel: (i) => `서브 콘티 ${i}`,
    frameMissing: (i) => `#${i} 미생성`,
    framePrompt: '콘티 이미지 프롬프트',
    h3Prompt: 'H3 프롬프트',
    h3Section: 'H3 영상 프롬프트',
    seedancePrompt: 'Seedance 프롬프트',
    seedanceSection: 'Seedance 영상 프롬프트',
    blockingLabel: '블로킹',
    compLine: (c) => [c.lens, c.cameraPosition, c.composition, c.eyeline && `시선 ${c.eyeline}`, c.focus && `초점 ${c.focus}`, STABILITY_KO[c.stability] ?? c.stability].filter(Boolean).join(' · '),
    showSegs: '▾ 세그먼트 모두 펼치기',
    hideSegs: '▴ 접기',
    copy: '복사', copied: '복사됨', copyFailed: '복사 실패',
    dialogueCols: ['세그먼트 · 컷', '화자', '대사', '대사 초'],
    cutCols: ['컷', '시작', '초', '숏 사이즈', '카메라 무빙', '레시피', '화면', '인물'],
    batchCols: ['장소', '조명', '세그먼트', '필요한 캐릭터', '소품'],
    atSec: (t) => `${t.toFixed(2)}s부터`,
    batchLabel: (num) => `배치 ${num}`,
    batchNeed: (chars, props) => `필요: ${chars.length ? chars.join(', ') + ' 의 캐릭터 설정화' : '캐릭터 없음(빈 화면)'}${props.length ? ' · ' + props.join(', ') : ''}`,
    voiceOver: '보이스오버',
    listSep: ', ',
    sizeName: (size) => SHOT_SIZES[size]?.ko ?? size,
    cameraLabel: (camera) => `${camera}(${CAMERA_MOVES_KO[camera] ?? '?'})`,
    recipeNone: '—',
    recipeName: (card, id) => card?.name ?? id,
    recipeDrift: (sizes, cameras) =>
      `레시피 권장 ${[sizes.length ? `숏 사이즈 ${sizes.join(' / ')}` : '', cameras.length ? `카메라 무빙 ${cameras.join(' / ')}` : ''].filter(Boolean).join(' · ')} — 안내만 하고 게이트는 없음`,
    recipeHint: (n) => `ℹ️ ${n}개 컷의 숏 사이즈／카메라 무빙이 레시피 권장과 다름 — 레시피는 어휘이지 법조문이 아니므로 안내만 함(보고서 「레시피」 열에 ≠ 표시)`,
    speakerLine: (name, text) => `${name}: 「${text}」`,
    withLighting: (name, lighting) => (lighting ? `${name}(${lighting})` : name),
    fmtMin: (sec) => `${Math.floor(sec / 60)}분 ${Math.round(sec % 60)}초`,
    unitSeg: '세그먼트',
    unitCut: '컷',
    colophon: '콘티는 모델이 대본을 근거로 나눴습니다: 세그먼트 = 생성 한 번(≤15초), 컷 = 세그먼트 안의 2–5초 컷, 컷마다 키프레임 이미지 한 장. 정렬 지시문, 컷 시점, 대사, 프롬프트 규율은 모두 스크립트가 결정적으로 대조합니다. 콘티 이미지는 codex 로 생성하며 장소·캐릭터 설정화를 참조 이미지로 씁니다.',
  },
  en: {
    langCode: 'en',
    kicker: 'Storyboard',
    docTitle: (s, a, b) => `${s} · Storyboard (${a === b ? `Episode ${a}` : `Episodes ${a}–${b}`})`,
    epRange: (a, b) => (a === b ? `Episode ${a}` : `Episodes ${a}–${b}`),
    exportJson: 'Export JSON',
    gatesPass: 'All passed',
    gatesFail: (n) => `${n} failed`,
    gatePill: (okN, total) => `Quality gates ${okN} / ${total}`,
    kpi: {
      segments: 'Segments', segmentsSub: (cap) => `one generation call each, capped at ${cap}s`,
      cuts: 'Cuts', cutsSub: (avg) => `${avg}s per cut on average`,
      time: 'Estimated total', timeSub: (t) => `target ${t}`,
      batches: 'Generation batches', batchesSub: 'same scene + lighting share one environment reference',
      lines: 'Dialogue segments', linesSub: 'the rest are picture-only',
    },
    secRhythm: 'Cut rhythm strip',
    secSegments: 'Segment cards',
    secBatches: 'Generation batches',
    secDialogue: 'Audio alignment',
    secGates: 'Quality gates',
    rhythmNote: 'thick separators = segment boundaries · slice width = cut duration share · darker = closer shot size',
    segmentsNote: 'one segment = one generation: the master frame pins 0.00s, sub-frames pin their own cut marks',
    batchesNote: 'auto-computed · segments in a batch share one environment reference image',
    dialogueNote: 'auto-computed · which segment and cut each TTS clip lands on',
    epHead: (nSeg, nCut, total, target) => `${nSeg} segments ${nCut} cuts · ${total}s total / ${target}s target`,
    segHead: (total, n) => `${total}s · ${n} cuts`,
    secBadge: (secs, n) => `${secs}s · ${n} cuts`,
    rhythmVal: (nSeg, nCut, secs) => `${nSeg} seg ${nCut} cuts · ${secs}s`,
    beatsLabel: (s, from, to) => `Scene ${s} · ${from === to ? `beat ${from}` : `beats ${from}–${to}`}`,
    masterLabel: 'master frame',
    subLabel: (i) => `sub-frame ${i}`,
    frameMissing: (i) => `#${i} not generated`,
    framePrompt: 'Frame prompt',
    h3Prompt: 'H3 prompt',
    h3Section: 'H3 video prompt',
    seedancePrompt: 'Seedance prompt',
    seedanceSection: 'Seedance video prompt',
    blockingLabel: 'Blocking',
    compLine: (c) => [c.lens, c.cameraPosition, c.composition, c.eyeline && `eyeline ${c.eyeline}`, c.focus && `focus ${c.focus}`, ({ stable: 'stable', 'slight-shake': 'slight shake', handheld: 'handheld' })[c.stability] ?? c.stability].filter(Boolean).join(' · '),
    showSegs: '▾ Show all segments',
    hideSegs: '▴ Collapse',
    copy: 'Copy', copied: 'Copied', copyFailed: 'Copy failed',
    dialogueCols: ['Segment · cut', 'Speaker', 'Line', 'Seconds'],
    cutCols: ['Cut', 'Start', 'Sec', 'Size', 'Camera', 'Recipe', 'Picture', 'Characters'],
    batchCols: ['Scene', 'Lighting', 'Segments', 'Characters needed', 'Props'],
    atSec: (t) => `from ${t.toFixed(2)}s`,
    batchLabel: (num) => `Batch ${num}`,
    batchNeed: (chars, props) => `Needs: ${chars.length ? `character sheets for ${chars.join(', ')}` : 'no characters (empty shot)'}${props.length ? ' · ' + props.join(', ') : ''}`,
    voiceOver: 'Voice-over',
    listSep: ', ',
    sizeName: (size) => SHOT_SIZES[size]?.phrase ?? size,
    cameraLabel: (camera) => camera,
    recipeNone: '—',
    recipeName: (card, id) => card?.name_en ?? card?.name ?? id,
    recipeDrift: (sizes, cameras) =>
      `Recipe suggests ${[sizes.length ? `size ${sizes.join(' / ')}` : '', cameras.length ? `camera ${cameras.join(' / ')}` : ''].filter(Boolean).join(' · ')} — advisory, not gated`,
    recipeHint: (n) => `ℹ️ ${n} cut(s) deviate from their recipe's suggested size / camera — a recipe is vocabulary, not law: advisory only (see the ≠ marks in the Recipe column)`,
    speakerLine: (name, text) => `${name}: “${text}”`,
    withLighting: (name, lighting) => (lighting ? `${name} (${lighting})` : name),
    fmtMin: (sec) => `${Math.floor(sec / 60)} min ${Math.round(sec % 60)} s`,
    unitSeg: 'seg',
    unitCut: 'cuts',
    colophon: 'Cut by the model from the script: a segment = one generation call (≤15s), a cut = a 2–5s edit inside it, one keyframe per cut. Alignment lines, cut marks, dialogue and prompt discipline are all audited deterministically by the script. Frames are generated through codex with the scene and character sheets as references.',
  },
};

/** 화면 언어: 표에 없는 언어는 ko 로 떨어진다(한국어판 규칙 — 원본은 오류를 던졌다). */
const tOf = (lang) => I18N[lang ?? 'ko'] ?? I18N.ko;

/* ------------------------------------------------------------------ */
/* render 公共                                                          */
/* ------------------------------------------------------------------ */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function namer(ctx = {}, t = I18N.ko) {
  const charName = new Map((ctx.outline?.characters ?? []).map((c) => [c.id, c.name]));
  const sceneName = new Map((ctx.art?.scenes ?? []).map((s) => [s.id, s.name]));
  const propName = new Map((ctx.art?.props ?? []).map((p) => [p.id, p.name]));
  return {
    char: (id) => (id === 'VO' ? t.voiceOver : charName.get(id) ?? id),
    scene: (id) => sceneName.get(id) ?? id,
    prop: (id) => propName.get(id) ?? id,
  };
}

/**
 * cut 的「配方」列：卡名 + 偏离建议景别／运镜时的 ≠ 标记。
 * 偏离只提示不设门——配方是语汇不是法条（理由见 recipeDrift 上方注释）。
 */
function cutRecipe(cut, recipes, t) {
  const id = typeof cut?.recipe === 'string' ? cut.recipe : '';
  if (!id) return null;
  const card = recipes?.get(id) ?? null;
  const off = recipeDrift(cut, card);
  return {
    name: t.recipeName(card, id),
    drift: off.sizes.length || off.cameras.length ? t.recipeDrift(off.sizes, off.cameras) : '',
  };
}

/** 分镜认领的节拍 → 画面摘要（动作原文 + 台词行），模型不重写。 */
function cutBeats(cut, scene) {
  if (!scene) return [];
  const [from, to] = cut.beats ?? [];
  return scene.beats.slice((from ?? 1) - 1, to ?? 0);
}

/* ------------------------------------------------------------------ */
/* render — markdown                                                   */
/* ------------------------------------------------------------------ */

const mdRow = (cells) => `| ${cells.map((c) => String(c ?? '').replace(/\|/g, '\\|')).join(' | ')} |`;
const mdHead = (cols) => [mdRow(cols), mdRow(cols.map(() => '---'))].join('\n');

export function renderMarkdown(board, ctx = {}) {
  const t = tOf(ctx.lang ?? board?.lang);
  const n = namer(ctx, t);
  const expanded = expandScript(ctx.script);
  const stats = computeStats(board, ctx.script);
  const eps = board.episodes;
  const out = [`# ${t.docTitle(board.source, eps[0]?.ep, eps[eps.length - 1]?.ep)}`, ''];

  for (const [i, ep] of eps.entries()) {
    const st = stats.episodes[i];
    const sEp = expanded.get(ep.ep);
    out.push(`## E${String(ep.ep).padStart(2, '0')}`, '', `> ${t.epHead(st.segments, st.cuts, st.totalSeconds, st.target)}`, '');
    for (const seg of ep.segments) {
      const scene = sEp?.scenes?.[seg.sceneIndex - 1];
      out.push(`### ${seg.id} · ${scene ? t.withLighting(n.scene(scene.sceneId), scene.lighting) : '?'} · ${t.segHead(segSeconds(seg), seg.cuts.length)}`, '');
      if (seg.blocking) out.push(`> ${t.blockingLabel}：${seg.blocking}`, '');
      out.push(mdHead(t.cutCols));
      const starts = cutStarts(seg.cuts);
      seg.cuts.forEach((cut, ci) => {
        const summary = cutBeats(cut, scene)
          .map((b) => (b.kind === 'line' ? t.speakerLine(n.char(b.speaker), b.text) : b.text))
          .join(' ');
        // md 没有 title 属性，偏离的建议值直接写在格子里
        const rc = cutRecipe(cut, ctx.recipes, t);
        out.push(mdRow([
          `#${ci + 1}`, `${starts[ci].toFixed(2)}s`, cut.seconds,
          t.sizeName(cut.size), t.cameraLabel(cut.camera),
          rc ? `${rc.name}${rc.drift ? ` ≠（${rc.drift}）` : ''}` : t.recipeNone,
          summary, (cut.characters ?? []).map(n.char).join(t.listSep),
        ]));
      });
      const sd = seedancePrompt(seg, { scene, names: n, image: ctx.image ?? null, constraints: ctx.constraints ?? [], lang: contentLangOf(board) });
      out.push('', `**${t.h3Section}**`, '', '```text', seg.h3Prompt ?? '', '```', '');
      out.push(`**${t.seedanceSection}**`, '', '```text', sd.prompt, '```', '');
    }
  }

  out.push(`## ${t.secBatches}`, '', mdHead(t.batchCols));
  for (const b of stats.batches) {
    out.push(mdRow([`${b.sceneId} ${n.scene(b.sceneId)}`, b.lighting, b.segments.join(t.listSep), b.characters.map(n.char).join(t.listSep), b.props.map(n.prop).join(t.listSep)]));
  }
  out.push('', `## ${t.secDialogue}`, '', mdHead(t.dialogueCols));
  for (const d of stats.dialogue) out.push(mdRow([`${d.segment}#${d.cut}`, n.char(d.speaker), d.line, d.seconds]));
  out.push('');
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* render — html                                                       */
/* ------------------------------------------------------------------ */
/*
 * 与另外四份报告同一套视觉语言。设计约定见 references/report-style.md。
 * 图片是用户在下游出好的素材，位置由 CLI 注入的 ctx.image(kind, rel) 决定：
 * kind 是 'frame'（<段号>/f<切序>.png）或 'sheet'（<场景 slug>-sheet.png），
 * 返回 src 或 null。有就内嵌显示 + 点击放大，没有就显示占位——不猜、不骗。
 */

function embedDoc(doc) {
  return JSON.stringify(doc).replace(/</g, '\\u003c');
}

/*
 * 分镜图位的画幅。正式合同是 storyboard.json 顶层的 aspectRatio（9:16 / 16:9，见
 * references/schema.md 与 references/frame.md）；图位要是写死 16:9，竖图就被 object-fit:cover
 * 裁成一条横带——看报告的人会以为构图出了问题。认的顺序：
 *   1. 顶层 `aspectRatio`——skill 自己的正式字段，最权威；
 *   2. 顶层 `_meta.orientation`——旧版下游应用写入的数据，只作兼容；
 *   3. 每切 frame 末尾的画幅标签，数多的那个——没有元数据的旧分镜仍然可以识别；
 *   4. 都认不出就是 16:9。
 * 只管分镜图：批次卡里的场景设定图（`.bimg`）一律按 16:9 出，不跟剧的画幅走。
 */
const ASPECT_RATIOS = new Set(['16:9', '9:16']);

const ORIENTATION_TAG = {
  portrait: '9:16', vertical: '9:16', v: '9:16', 竖: '9:16', 竖屏: '9:16', '9:16': '9:16',
  landscape: '16:9', horizontal: '16:9', h: '16:9', 横: '16:9', 横屏: '16:9', '16:9': '16:9',
};

function boardAspect(board) {
  if (ASPECT_RATIOS.has(board?.aspectRatio)) return board.aspectRatio;
  const declared = ORIENTATION_TAG[String(board?._meta?.orientation ?? '').trim().toLowerCase()];
  if (declared) return declared;
  let portrait = 0;
  let landscape = 0;
  for (const ep of board?.episodes ?? []) {
    for (const seg of ep.segments ?? []) {
      for (const cut of seg.cuts ?? []) {
        const f = String(cut.frame ?? '');
        if (/(^|[\s,])9:16\s*$/.test(f)) portrait++;
        else if (/(^|[\s,])16:9\s*$/.test(f)) landscape++;
      }
    }
  }
  return portrait > landscape ? '9:16' : '16:9';
}

// 竖屏才追加；横屏一个字节都不多，报告与改动前逐字节一致。主图收窄居中——
// 整卡宽的 9:16 一张就有一屏多高，子分镜条四格竖缩略图照旧铺满
const PORTRAIT_FRAME_CSS = `
/* 竖屏 9:16：分镜图位跟着画幅改竖（场景设定图 .bimg 仍是 16:9） */
.frame,.subf{aspect-ratio:9/16}
img.frame{width:min(100%,300px);margin:0 auto}`;

export function renderHtml(board, ctx = {}) {
  const t = tOf(ctx.lang ?? board?.lang);
  const lang = t.langCode;
  const n = namer(ctx, t);
  const expanded = expandScript(ctx.script);
  const stats = computeStats(board, ctx.script);
  // 게이트 문구는 화면 언어를 따른다(en 은 gateText 가 라벨을 옮김, 상세는 ko)
  const gates = gateReport(board, { ...ctx, lang });
  const failed = gates.filter((g) => !g.ok);
  const eps = board.episodes;
  const params = stats.params;
  const fmtMin = t.fmtMin;
  // 分镜图位跟着这部剧的画幅走（见 boardAspect）；横屏不插任何东西
  const frameAspectCss = boardAspect(board) === '9:16' ? PORTRAIT_FRAME_CSS : '';

  const SIZE_ALPHA = { 'extreme-wide': 0.25, wide: 0.4, medium: 0.58, close: 0.78, 'extreme-close': 1 };

  // ---- 01 分镜节奏带：段是粗分隔的组，组内每个分镜一段色块 ----
  const rhythmRows = eps
    .map((ep, i) => {
      const st = stats.episodes[i];
      const groups = ep.segments
        .map((seg) => {
          const segs = seg.cuts
            .map((cut, ci) => {
              const w = st.totalSeconds ? (cut.seconds / st.totalSeconds) * 100 : 0;
              const alpha = SIZE_ALPHA[cut.size] ?? 0.5;
              return `<a class="seg" href="#seg-${esc(seg.id)}" style="width:${r1(w)}%;background:rgba(138,51,36,${alpha})" title="${esc(`${seg.id}#${ci + 1} · ${cut.seconds}s · ${t.sizeName(cut.size)} · ${cut.camera}`)}"></a>`;
            })
            .join('');
          const gw = st.totalSeconds ? (segSeconds(seg) / st.totalSeconds) * 100 : 0;
          return `<span class="rseg" style="width:${r1(gw)}%">${segs}</span>`;
        })
        .join('');
      return `<div class="rrow"><span class="rep">E${String(ep.ep).padStart(2, '0')}</span><div class="rtrack">${groups}</div><span class="rval">${esc(t.rhythmVal(st.segments, st.cuts, st.totalSeconds))}</span></div>`;
    })
    .join('\n');
  const rhythmLegend = Object.keys(SHOT_SIZES)
    .map((k) => `<i><span class="sw" style="background:rgba(138,51,36,${SIZE_ALPHA[k]})"></span>${esc(t.sizeName(k))}</i>`)
    .join('');

  // ---- 02 分集分镜表：段卡（主分镜图 + 子分镜条 + 分镜行） ----
  const epBlocks = eps
    .map((ep, i) => {
      const st = stats.episodes[i];
      const sEp = expanded.get(ep.ep);
      const cards = ep.segments
        .map((seg) => {
          const scene = sEp?.scenes?.[seg.sceneIndex - 1];
          const starts = cutStarts(seg.cuts);
          const frame = (ci) => (ctx.image ? ctx.image('frame', `${seg.id}/f${ci + 1}.png`) : null);
          const has = (ci) => frame(ci) != null;

          // 主分镜图区：图出全的段保留原 master+subs 层级；有缺图的段每切一格——
          // 有图的格显示原图，无图的格显示整宽提示词卡 + 复制按钮（混合情况按格判断）
          const hasAll = seg.cuts.every((_, ci) => has(ci));
          let master, subs;
          if (hasAll) {
            master = `<img class="frame" src="${esc(frame(0))}" alt="${esc(`${seg.id}#1`)}" loading="lazy">`;
            subs = seg.cuts.length > 1
              ? `<div class="subs">${seg.cuts
                  .slice(1)
                  .map((cut, ci) => `<img class="subf" src="${esc(frame(ci + 1))}" alt="${esc(`${seg.id}#${ci + 2}`)}" loading="lazy">`)
                  .join('')}</div>`
              : '';
          } else {
            master = `<div class="fquad">${seg.cuts
              .map((cut, ci) => {
                const label = ci === 0 ? t.masterLabel : t.subLabel(ci + 1);
                const body = has(ci)
                  ? `<img class="frame" src="${esc(frame(ci))}" alt="${esc(`${seg.id}#${ci + 1}`)}" loading="lazy">`
                  : `<div class="frame ph fcell"><div class="fcell-h"><b>${esc(`${label} · ${t.frameMissing(ci + 1)}`)}</b><button class="copy mini" data-copy="${esc(cut.frame ?? '')}">${esc(t.copy)}</button></div><span class="fprompt">${esc(cut.frame ?? '')}</span></div>`;
                return body;
              })
              .join('\n')}</div>`;
            subs = '';
          }

          const cutRows = seg.cuts
            .map((cut, ci) => {
              const beats = cutBeats(cut, scene);
              const summary = beats
                .map((b) =>
                  b.kind === 'line'
                    ? `<p class="sline"><b>${esc(n.char(b.speaker))}</b>${esc(b.text)}</p>`
                    : `<p class="sact">${esc(b.text)}</p>`,
                )
                .join('');
              // 「配方」列：偏离建议景别／运镜的加 ≠ 上标，建议值写进 title——提示而已，不是门
              const rc = cutRecipe(cut, ctx.recipes, t);
              return `<li class="cut">
  <div class="cut-h">
    <b>#${ci + 1}</b>
    <span class="cut-t">${esc(t.atSec(starts[ci]))} · ${cut.seconds}s</span>
    <span class="cut-sc">${esc(t.sizeName(cut.size))} · ${esc(cut.camera)}</span>
    ${rc ? `<span class="cut-rc">${esc(rc.name)}${rc.drift ? `<sup title="${esc(rc.drift)}">≠</sup>` : ''}</span>` : ''}
    ${(cut.characters ?? []).map((id) => `<span class="chip">${esc(n.char(id))}</span>`).join('')}
    ${(cut.props ?? []).map((id) => `<span class="chip prop">${esc(n.prop(id))}</span>`).join('')}
    <button class="copy mini" data-copy="${esc(cut.frame ?? '')}">${esc(t.framePrompt)}</button>
  </div>
  ${t.compLine(cut) ? `<p class="scomp">${esc(t.compLine(cut))}</p>` : ''}
  ${summary}
</li>`;
            })
            .join('\n');

          return `<article class="segcard" id="seg-${esc(seg.id)}">
  <header class="seg-h">
    <b>${esc(seg.id)}</b>
    <span class="sec-badge">${esc(t.secBadge(segSeconds(seg), seg.cuts.length))}</span>
    <span class="chip">${esc(scene ? `${scene.sceneId} ${n.scene(scene.sceneId)}` : '?')}</span>
    ${scene?.lighting ? `<span class="chip lite">${esc(scene.lighting)}</span>` : ''}
    <span class="beatsref">${esc(t.beatsLabel(seg.sceneIndex, seg.cuts[0]?.beats?.[0], seg.cuts[seg.cuts.length - 1]?.beats?.[1]))}</span>
  </header>
  ${master}
  ${subs}
  ${seg.blocking ? `<p class="seg-block"><b>${esc(t.blockingLabel)}</b>${esc(seg.blocking)}</p>` : ''}
  <div class="duo">
    <ol class="cuts">
${cutRows}
    </ol>
    <div class="ppanel">
      <div class="pp-h">
        <span class="ptabs"><button class="ptab on" data-i="0">${esc(t.h3Prompt)}</button><button class="ptab" data-i="1">${esc(t.seedancePrompt)}</button></span>
        <button class="copy" data-copy="${esc(seg.h3Prompt ?? '')}">${esc(t.copy)}</button>
      </div>
      <pre class="pp on">${esc(seg.h3Prompt ?? '')}</pre>
      <pre class="pp">${esc(seedancePrompt(seg, { scene, names: n, image: ctx.image ?? null, constraints: ctx.constraints ?? [], lang: contentLangOf(board) }).prompt)}</pre>
    </div>
  </div>
  ${seg.note ? `<p class="seg-note">${esc(seg.note)}</p>` : ''}
</article>`;
        })
        .join('\n');
      return `<section class="ep" id="ep-${ep.ep}">
  <header class="ep-h">
    <span class="ep-n">E${String(ep.ep).padStart(2, '0')}</span>
    <span class="ep-est">${esc(t.epHead(st.segments, st.cuts, st.totalSeconds, st.target))}</span>
  </header>
  <div class="shots clip">
    <div class="seggrid">
${cards}
    </div>
  </div>
  <button class="shmore">${esc(t.showSegs)}</button>
</section>`;
    })
    .join('\n');

  // ---- 03 生成批次单 ----
  const batchCards = stats.batches
    .map((b, i) => {
      const sheet = ctx.image ? ctx.image('sheet', `${slug(n.scene(b.sceneId))}-sheet.png`) : null;
      const hasSheet = sheet != null;
      return `<article class="batch">
  ${hasSheet ? `<img class="bimg" src="${esc(sheet)}" alt="${esc(n.scene(b.sceneId))}" loading="lazy">` : ''}
  <header class="batch-h"><b>${esc(t.batchLabel(String(i + 1).padStart(2, '0')))}</b><span class="chip">${esc(`${b.sceneId} ${n.scene(b.sceneId)}`)}</span>${b.lighting ? `<span class="chip lite">${esc(b.lighting)}</span>` : ''}</header>
  <div class="batch-shots">${b.segments.map((s) => `<a class="chip mono" href="#seg-${esc(s)}">${esc(s)}</a>`).join('')}</div>
  <p class="batch-need">${esc(t.batchNeed(b.characters.map(n.char), b.props.map(n.prop)))}</p>
</article>`;
    })
    .join('\n');

  // ---- 04 配音对齐单 ----
  const dlgRows = stats.dialogue
    .map((d) => `<tr><td><a href="#seg-${esc(d.segment)}">${esc(d.segment)}</a> #${d.cut}</td><td>${esc(n.char(d.speaker))}</td><td class="serif">${esc(d.line)}</td><td>${d.seconds}</td></tr>`)
    .join('\n');

  const gateList = `<ul class="gate">
  ${gates
    .map(
      // 通过的门只有跳过说明与「没有引用配方」这类备注带 detail——都要显示出来，不静默
      (g) => `<li class="${g.ok ? 'ok' : 'bad'}"><span class="m">${g.ok ? '✓' : '✗'}</span><span>${esc(gateText(g, t.langCode).label)}${
        g.detail ? `<small>${esc(gateText(g, t.langCode).detail)}</small>` : ''
      }</span></li>`,
    )
    .join('\n  ')}
</ul>`;

  return `<!doctype html>
<html lang="${esc(lang)}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.docTitle(board.source, eps[0]?.ep, eps[eps.length - 1]?.ep))}</title>
<style>
:root{
  --paper:#eceded; --panel:#f5f6f5; --side:#e4e6e3; --ink:#191d21; --ink-2:#5b636a; --ink-3:#8c9298;
  --rule:#d2d5d0; --rule-2:#c2c6bf; --seal:#8a3324; --seal-2:#c56a4e; --seal-soft:#8a332412; --ok:#3d6b4f;
  --serif:"AppleMyungjo","Noto Serif KR","Songti SC","STSong","Source Han Serif SC","Noto Serif CJK SC",Georgia,serif;
  --sans:"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic","PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,-apple-system,sans-serif;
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

/* 01 cut rhythm strip */
.rhythm{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:16px 20px 10px}
.rrow{display:grid;grid-template-columns:44px minmax(0,1fr) 150px;gap:12px;align-items:center;padding:5px 0}
.rep{font:500 12px/1 var(--mono);color:var(--ink-2)}
.rtrack{display:flex;height:22px;border:1px solid var(--rule);border-radius:2px;overflow:hidden;background:var(--paper)}
.rseg{display:flex;border-right:2px solid var(--ink-2)}
.rseg:last-child{border-right:0}
.seg{display:block;border-right:1px solid var(--panel)}
.rseg .seg:last-child{border-right:0}
.seg:hover{outline:2px solid var(--ink);outline-offset:-2px}
.rval{font:500 12px/1.5 var(--sans);color:var(--ink-2)}
.legend{display:flex;gap:16px;font-size:12px;color:var(--ink-2);margin:8px 0 2px;flex-wrap:wrap}
.legend i{font-style:normal;display:inline-flex;align-items:center;gap:6px}
.sw{display:inline-block;width:10px;height:10px;border-radius:2px}

/* 02 segment cards */
.ep{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:18px 22px;margin-bottom:16px}
.ep-h{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;border-bottom:1px solid var(--rule-2);padding-bottom:10px;margin-bottom:14px}
.ep-n{font:400 22px/1 var(--serif);letter-spacing:.04em;color:var(--seal)}
.ep-est{font-size:12.5px;color:var(--ink-2)}
.shots{position:relative}
.shots.clip{max-height:760px;overflow:hidden}
.shots.clip::after{content:'';position:absolute;left:0;right:0;bottom:0;height:80px;
  background:linear-gradient(180deg,transparent,var(--panel));pointer-events:none}
.shmore{display:block;width:100%;margin-top:8px;font:500 11.5px/1 var(--sans);letter-spacing:.06em;
  color:var(--ink-2);background:var(--paper);border:1px solid var(--rule-2);border-radius:2px;
  padding:7px 0;cursor:pointer;transition:.15s}
.shmore:hover{border-color:var(--seal);color:var(--seal)}
.shmore:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.seggrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
@media(max-width:1100px){.seggrid{grid-template-columns:minmax(0,1fr)}}
.segcard{background:var(--paper);border:1px solid var(--rule);border-radius:2px;padding:12px 14px;display:flex;flex-direction:column;gap:8px}
.seg-h{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.seg-h b{font:500 14px/1 var(--mono);color:var(--seal)}
.sec-badge{font:500 11px/1 var(--mono);border:1px solid var(--seal);color:var(--seal);border-radius:99px;padding:2px 8px}
.beatsref{margin-left:auto;font-size:10.5px;color:var(--ink-3)}
.frame{width:100%;aspect-ratio:16/9;object-fit:cover;border:1px solid var(--rule-2);border-radius:2px;
  cursor:zoom-in;display:block;background:var(--side)}
.frame.ph{display:flex;flex-direction:column;gap:6px;padding:10px 12px;cursor:default;overflow:hidden}
.frame.ph b{font:500 10px/1 var(--sans);letter-spacing:.14em;color:var(--ink-3)}
.frame.ph span{font:400 10.5px/1.55 var(--mono);color:var(--ink-2);overflow:hidden;display:-webkit-box;
  -webkit-line-clamp:5;-webkit-box-orient:vertical}
.subs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px}
.fquad{display:grid;grid-template-columns:1fr;gap:10px;margin:10px 0}
.fquad .frame.ph{aspect-ratio:auto}
.fquad .fcell{margin:0;min-height:0}
.fcell-h{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px}
.fcell-h .copy.mini{margin:0;flex:none}
.frame.ph .fprompt{font:400 10.5px/1.4 var(--mono);color:var(--ink-2);white-space:pre-wrap;word-break:break-word;display:block;
  -webkit-line-clamp:none;-webkit-box-orient:vertical;overflow:visible}
.subf{width:100%;aspect-ratio:16/9;object-fit:cover;border:1px solid var(--rule-2);border-radius:2px;
  cursor:zoom-in;display:block;background:var(--side)}
.subf.ph{display:flex;align-items:center;justify-content:center;cursor:default;
  font:500 10px/1 var(--sans);color:var(--ink-3);letter-spacing:.08em}
.duo{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;align-items:start;border-top:1px solid var(--rule);padding-top:4px}
@media(max-width:900px){.duo{grid-template-columns:minmax(0,1fr)}}
.ppanel{border:1px solid var(--rule);border-radius:2px;background:var(--panel);margin-top:7px}
.pp-h{display:flex;align-items:center;gap:6px;padding:7px 10px;border-bottom:1px solid var(--rule)}
.pp{display:none;margin:0;padding:9px 12px;font:400 12px/1.8 var(--sans);color:var(--ink);
  white-space:pre-wrap;word-break:break-word;max-height:400px;overflow-y:auto;
  scrollbar-width:thin;scrollbar-color:var(--rule-2) transparent}
.pp.on{display:block}
.pp::-webkit-scrollbar{width:6px}
.pp::-webkit-scrollbar-thumb{background:var(--rule-2);border-radius:3px}
.cuts{margin:0;padding:0;list-style:none}
.cut{padding:7px 0;border-bottom:1px solid var(--rule)}
.cut:first-child{padding-top:11px}
.cut:last-child{border-bottom:0}
.cut-h{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.cut-h b{font:500 12px/1 var(--mono);color:var(--seal)}
.cut-t{font:500 10.5px/1.6 var(--mono);color:var(--ink-3)}
.cut-sc{font-size:11.5px;color:var(--ink-2)}
.cut-rc{font:400 10.5px/1.6 var(--mono);border:1px dashed var(--rule-2);border-radius:2px;padding:0 6px;color:var(--ink-2)}
.cut-rc sup{color:var(--seal-2);font-weight:700;cursor:help;margin-left:2px}
.cut-h .copy{margin-left:auto;opacity:0;transition:.15s}
.cut:hover .copy{opacity:1}
.cut p{margin:3px 0 0;font-size:12px;line-height:1.6}
.sact{color:var(--ink-2)}
.sline{font-family:var(--serif)}
.sline b{font-weight:500;margin-right:6px;color:var(--seal)}
.chip{font:400 10.5px/1.6 var(--mono);border:1px solid var(--rule-2);border-radius:2px;
  padding:0 6px;background:var(--panel);color:var(--ink-2);text-decoration:none}
.chip.lite{border-color:var(--seal-2);color:var(--seal-2)}
.chip.prop{border-color:var(--seal);color:var(--seal)}
.chip.mono{font-family:var(--mono)}
a.chip:hover{border-color:var(--seal);color:var(--seal)}
.prompts{display:flex;gap:6px}
.seg-note{margin:0;font-size:11px;color:var(--ink-3)}
.seg-block{margin:0;font-size:11.5px;line-height:1.7;color:var(--ink-2)}
.seg-block b{font:500 10.5px/1 var(--sans);letter-spacing:.08em;color:var(--seal);margin-right:8px}
.cut p.scomp{font:400 10.5px/1.6 var(--sans);color:var(--ink-3)}
.ptabs{display:flex;gap:2px;margin-right:auto}
.ptab{font:500 11px/1 var(--sans);letter-spacing:.08em;color:var(--ink-3);background:none;border:0;
  border-bottom:1.5px solid transparent;padding:4px 6px;cursor:pointer}
.ptab.on{color:var(--ink);border-bottom-color:var(--seal)}
.ptab:focus-visible{outline:2px solid var(--seal);outline-offset:2px}${frameAspectCss}

/* 03 generation batches */
.batches{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px;align-items:start}
@media(max-width:1100px){.batches{grid-template-columns:minmax(0,1fr)}}
.batch{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:14px 18px}
.bimg{width:100%;aspect-ratio:16/9;object-fit:cover;border:1px solid var(--rule-2);border-radius:2px;
  cursor:zoom-in;display:block;margin-bottom:10px}
.batch-h{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
.batch-h b{font:500 13px var(--serif);letter-spacing:.06em}
.batch-shots{display:flex;flex-wrap:wrap;gap:5px;margin-top:8px}
.batch-need{margin:8px 0 0;font-size:12px;color:var(--ink-2)}

/* 04 audio alignment */
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--rule);font-size:13px}
th,td{padding:8px 12px;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
th{font:500 11px/1 var(--sans);letter-spacing:.1em;color:var(--ink-3);background:var(--side)}
tr:last-child td{border-bottom:0}
td:first-child{font-family:var(--mono);font-size:12px;white-space:nowrap}
td a{color:var(--seal);text-decoration:none}
td.serif{font-family:var(--serif)}

.copy{flex:none;font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--panel);
  border:1px solid var(--rule-2);border-radius:2px;padding:5px 10px;cursor:pointer;transition:.15s}
.copy:hover{border-color:var(--seal);color:var(--seal)}
.copy:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.copy[data-done]{border-color:var(--seal);color:var(--seal)}
.copy.mini{padding:3px 7px;font-size:10px}
.copy.h3{border-color:var(--seal-2);color:var(--seal-2);width:100%}
.copy.h3:hover,.copy.h3[data-done]{border-color:var(--seal);color:var(--seal)}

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

.lightbox{position:fixed;inset:0;background:rgba(20,22,24,.88);display:none;align-items:center;
  justify-content:center;z-index:9;cursor:zoom-out;padding:32px}
.lightbox.on{display:flex}
.lightbox img{max-width:96%;max-height:96%;border:1px solid #555;border-radius:2px}

.foot{margin-top:40px;font-size:11px;color:var(--ink-3);border-top:1px solid var(--rule);padding-top:14px}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
@media print{
  .expo,.copy,.shmore{display:none!important}
  .pp{max-height:none;overflow:visible}
  .duo{grid-template-columns:minmax(0,1fr)}
  .shots.clip{max-height:none}
  .shots.clip::after{display:none}
  .seggrid,.batches{grid-template-columns:minmax(0,1fr)}
  .page{max-width:none;padding:0}
  section.top-sec,.segcard,.batch{page-break-inside:avoid}
  body{background:#fff}
}
</style></head><body>
<div class="page">

<header class="hd">
  <h1>${esc(board.source)}</h1>
  <span class="sub">${esc(t.kicker)} · ${esc(t.epRange(eps[0]?.ep, eps[eps.length - 1]?.ep))}</span>
  <span class="right">
    <span class="gatepill ${failed.length ? 'fail' : 'pass'}">${failed.length ? '✗' : '✓'} ${esc(t.gatePill(gates.length - failed.length, gates.length))}</span>
    <button class="expo" data-name="${esc(slug(board.source))}-storyboard.json">${esc(t.exportJson)}</button>
  </span>
</header>

<div class="kpis">
  <div class="kpi accent"><div class="l">${esc(t.kpi.segments)}</div><div class="v">${stats.totals.segments} <small>${esc(t.unitSeg)}</small></div><div class="d">${esc(t.kpi.segmentsSub(params.maxSegmentSeconds))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.cuts)}</div><div class="v">${stats.totals.cuts} <small>${esc(t.unitCut)}</small></div><div class="d">${esc(t.kpi.cutsSub(stats.totals.avgCutSeconds))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.time)}</div><div class="v">${esc(fmtMin(stats.totals.seconds))}</div><div class="d">${esc(t.kpi.timeSub(fmtMin(stats.totals.targetSeconds)))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.batches)}</div><div class="v">${stats.batches.length}</div><div class="d">${esc(t.kpi.batchesSub)}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.lines)}</div><div class="v">${stats.totals.withLines} <small>${esc(t.unitSeg)}</small></div><div class="d">${esc(t.kpi.linesSub)}</div></div>
</div>
${failed.length ? `<div class="galert"><b>✗ ${esc(t.gatesFail(failed.length))}</b>${failed.map((g) => `<span>${esc(gateText(g, t.langCode).label)}${g.detail ? ` — ${esc(gateText(g, t.langCode).detail)}` : ''}</span>`).join('')}</div>` : ''}

<section class="top-sec" id="sec-rhythm">
  <div class="sec-h"><span class="no">01</span><h2>${esc(t.secRhythm)}</h2><span class="note">${esc(t.rhythmNote)}</span></div>
  <div class="rhythm">
    <div class="legend">${rhythmLegend}</div>
${rhythmRows}
  </div>
</section>

<section class="top-sec" id="sec-segments">
  <div class="sec-h"><span class="no">02</span><h2>${esc(t.secSegments)}</h2><span class="note">${esc(t.segmentsNote)}</span></div>
${epBlocks}
</section>

<section class="top-sec" id="sec-batches">
  <div class="sec-h"><span class="no">03</span><h2>${esc(t.secBatches)}</h2><span class="note">${esc(t.batchesNote)}</span></div>
  <div class="batches">
${batchCards}
  </div>
</section>

<section class="top-sec" id="sec-dialogue">
  <div class="sec-h"><span class="no">04</span><h2>${esc(t.secDialogue)}</h2><span class="note">${esc(t.dialogueNote)}</span></div>
  <table><thead><tr>${t.dialogueCols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
  <tbody>
${dlgRows}
  </tbody></table>
</section>

<section class="top-sec" id="sec-gates">
  <div class="sec-h"><span class="no">05</span><h2>${esc(t.secGates)}</h2></div>
  ${gateList}
  <p class="gsum">${failed.length ? `<b>${esc(t.gatesFail(failed.length))}</b>` : esc(t.gatesPass)}</p>
</section>

<p class="foot">${esc(t.colophon)}</p>
</div>

<div class="lightbox" id="lightbox"><img alt=""></div>

<script type="application/json" id="storyboard-data">${embedDoc(board)}</script>
<script>
const L = ${JSON.stringify({ copied: t.copied, failed: t.copyFailed, show: t.showSegs, hide: t.hideSegs })};

// 分集分镜表：段卡区默认最多 760px。不超高的集直接放开；超高的集点开/收起
document.querySelectorAll('.shmore').forEach((btn) => {
  const zone = btn.previousElementSibling;
  if (zone.scrollHeight <= 780) {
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

// 点图放大（主分镜图 / 子分镜图 / 批次场景图）
const lb = document.getElementById('lightbox');
document.addEventListener('click', (e) => {
  const img = e.target.closest('img.frame, img.subf, img.bimg');
  if (img) {
    lb.querySelector('img').src = img.src;
    lb.classList.add('on');
    return;
  }
  if (e.target.closest('#lightbox')) lb.classList.remove('on');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') lb.classList.remove('on');
});

// 提示词面板：H3 / Seedance 页签，复制键复制当前激活的那一份
document.addEventListener('click', (e) => {
  const tab = e.target.closest('.ptab');
  if (!tab) return;
  const panel = tab.closest('.ppanel');
  const i = Number(tab.dataset.i);
  panel.querySelectorAll('.ptab').forEach((b, k) => b.classList.toggle('on', k === i));
  panel.querySelectorAll('.pp').forEach((pre, k) => pre.classList.toggle('on', k === i));
  panel.querySelector('.pp-h .copy').dataset.copy = panel.querySelectorAll('.pp')[i].textContent;
});

// 复制提示词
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

// 导出：报告自己带着完整的 storyboard.json，下载的是它原样
document.querySelector('.expo').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const url = URL.createObjectURL(
    new Blob([document.getElementById('storyboard-data').textContent], { type: 'application/json' }),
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

const USAGE = `novel-storyboard.mjs — novel-storyboard 스킬의 결정적 도구(콘티)

  seed <script.json> [--eps 1-3]              대본에서 비트 작업 초안을 미리 채움(stdout 출력)
         [--aspect 16:9|9:16]                 정식 화면비 필드(기본 16:9)
  validate <sb.json> --script <script.json>   검증. 위반이 있으면 하나씩 출력하고 exit 1
           [--outline] [--cast] [--art]       outline/cast 는 프롬프트 이름 검사, art 는 표시 이름만
           [--shots <카드 디렉터리>]           숏 레시피 카드 라이브러리를 붙여 shot-recipe 게이트를 켬(없으면 건너뜀)
           [--lang ko|zh|en]                  메시지 언어(기본 ko; 없으면 JSON 최상위 lang)
  checkup <sb.json> --script <script.json>    품질 게이트 ✓/✗ 만 출력, 미통과가 있으면 exit 1
          [--shots <카드 디렉터리>] [--lang]
  render <sb.json> --script <script.json>     보고서를 stdout 으로 렌더(기본 --md)
         [--html|--md] [--outline] [--art]
         [--frames <dir>]                     콘티 이미지 디렉터리, <dir>/<세그먼트 ID>/f<컷 순번>.png 를 찾음(기본 현재 디렉터리)
         [--images <dir>]                     장소 설정화 디렉터리, <dir>/<장소 slug>-sheet.png 를 찾음(기본 ./images)
                                              두 디렉터리 모두 아무 경로나 가능. 보고서의 이미지 경로는 「보고서를 현재 디렉터리에 쓴다」 기준
         [--lang ko|zh|en]                    보고서 화면 언어(기본 ko; 없으면 JSON 최상위 lang 필드)
         [--shots <카드 디렉터리>]             보고서 「레시피」 열에 카드 이름과 권장 숏 사이즈／카메라 무빙과의 차이를 표시
         [--constraints <file>]               Seedance 전역 제약, 한 줄에 하나(자막 없음·다인원 쌍둥이 금지는 프로그램이 추가)
  export <sb.json> --script <script.json>     제작 패키지 내보내기, 세그먼트마다 폴더 하나
         [--protocol h3|seedance]             h3(기본): <세그먼트 ID>/prompt.md + f1..fN.png, 루트에 manifest.json
                                              seedance: <세그먼트 ID>/seedance.md + 첨부, 루트에 seedance-manifest.json
         [--out .]                            출력 디렉터리
         [--frames <dir>]                     여기서 <세그먼트 ID>/f<컷 순번>.png 를 패키지로 복사. 없으면 패키지 안에 이미 있는 이미지만 인정
         [--images <dir>]                     Seedance 참조 이미지 경로용 설정화 디렉터리(기본 ./images), 찾으면 패키지로 복사
         [--outline] [--art] [--constraints]  이름과 전역 제약, render 와 같음
         [--lang ko|zh]                       prompt.md / seedance.md 머리말 언어(기본 ko)
  stats                                       현재 디렉터리의 .gates.jsonl 을 읽어 가장 자주 울린 게이트와
                                              한 번도 안 울린 게이트를 집계(validate/checkup 이 자동으로 쌓음)
  slug <name>                                 작품명을 안전한 파일 이름으로

validate 와 checkup 은 실행할 때마다 게이트 결과를 현재 디렉터리의 .gates.jsonl 에 덧붙입니다.
수십 번 쌓인 뒤 stats 를 돌리면 모델이 가장 자주 어기는 규칙이 보입니다 — 그 규칙의 문구를 고칠 때입니다.
기록하지 않으려면 --no-log. 쓸 수 없으면 조용히 건너뛰며 검증 자체에는 영향이 없습니다.`;

function readJson(path) {
  return JSON.parse(readFileSync(resolve(path), 'utf8'));
}

function flag(rest, name, fallback = null) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
}

/*
 * --shots 只接受卡片目录，不接受导出的 shots.json：中间产物必然会漂，
 * 卡片 .md 才是唯一来源。目录里读不到卡片就直接报错——挂了却没生效
 * 比没挂更坏。
 */
function loadShots(dir) {
  if (/\.json$/i.test(dir)) {
    throw new Error('--shots 는 카드 디렉터리(shot-recipes/references/cards)만 받습니다. 내보낸 shots.json 은 받지 않습니다 — 중간 산출물은 반드시 어긋납니다');
  }
  const cards = loadRecipes(dir);
  if (!cards.size) throw new Error(`--shots ${dir} 에서 카드(.md)를 읽지 못했습니다 — shot-recipes/references/cards 를 가리키세요`);
  return cards;
}

function loadCtx(rest) {
  const get = (name) => {
    const path = flag(rest, name);
    return path ? readJson(path) : null;
  };
  const shots = flag(rest, '--shots');
  // Seedance 的全局约束：一行一条，行首编号可有可无（程序会重新编号）
  const cons = flag(rest, '--constraints');
  const constraints = cons
    ? readFileSync(resolve(cons), 'utf8').split('\n').map((l) => l.trim().replace(/^\d+\s*[.、)）]\s*/, '')).filter(Boolean)
    : [];
  return {
    script: get('--script'), outline: get('--outline'), cast: get('--cast'), art: get('--art'),
    recipes: shots ? loadShots(shots) : null,
    constraints,
  };
}

function main(argv) {
  const [cmd, ...rest] = argv;

  if (!cmd || cmd === '-h' || cmd === '--help') {
    console.log(USAGE);
    process.exit(cmd ? 0 : 1);
  }

  if (cmd === 'seed') {
    const [path] = rest;
    if (!path) throw new Error('사용법: seed <script.json> [--eps 1-3] [--aspect 16:9|9:16]');
    const range = flag(rest, '--eps');
    const aspectRatio = flag(rest, '--aspect', '16:9');
    let epRange = null;
    if (range) {
      const m = String(range).match(/^(\d+)-(\d+)$/) ?? String(range).match(/^(\d+)$/);
      if (!m) throw new Error('--eps 는 3 또는 1-6 형식');
      epRange = m[2] ? [Number(m[1]), Number(m[2])] : [Number(m[1]), Number(m[1])];
    }
    console.log(JSON.stringify(seedFromScript(readJson(path), epRange, aspectRatio), null, 2));
    return;
  }

  if (cmd === 'validate' || cmd === 'checkup') {
    const [path] = rest;
    if (!path) throw new Error(`사용법: ${cmd} <storyboard.json> --script <script.json> [--outline] [--cast] [--lang ko|zh|en]`);
    const board = readJson(path);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('대본 없는 콘티는 의미가 없습니다 — --script <script.json> 이 필요합니다');
    // 메시지 언어: --lang > JSON 최상위 lang > ko (게이트 판정에는 영향 없음)
    const langFlag = flag(rest, '--lang');
    if (langFlag) ctx.lang = langFlag;
    const T = tOf(ctx.lang ?? board?.lang);
    const zhCli = T.langCode === 'zh';
    if (!ctx.outline && !ctx.cast) console.error(zhCli ? '⚠️ 没给 --outline / --cast，跳过提示词人名检查' : '⚠️ --outline / --cast 가 없어 프롬프트 이름 검사를 건너뜁니다');

    // 门的结果追加到 .gates.jsonl——validate 与 checkup 都记，
    // 这样「跑过多少次」这个分母才是全的
    const logGates = (gates) => {
      if (rest.includes('--no-log')) return;
      try {
        const rows = gateLogEntries(gates, { doc: basename(path), at: new Date().toISOString() });
        if (rows.length) appendFileSync(GATE_LOG, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      } catch { /* 写不进去就算了，日志不能挡住主流程 */ }
    };

    if (cmd === 'checkup') {
      const gates = gateReport(board, ctx);
      logGates(gates);
      for (const g of gates) console.log(`${g.ok ? '✓' : '✗'} ${g.label}${g.detail ? ` — ${g.detail}` : ''}`);
      const failedN = gates.filter((g) => !g.ok).length;
      console.log(`\n${failedN ? `✗ ${T.gatesFail(failedN)}` : `✓ ${T.gatesPass}`}`);
      // 建议景别／运镜的偏离只在这里提示，不进门——配方是语汇不是法条，
      // 而且可选挂载的东西一旦变严就没人挂了
      if (ctx.recipes) {
        const drifted = [];
        for (const ep of board?.episodes ?? []) {
          for (const seg of ep?.segments ?? []) {
            (seg?.cuts ?? []).forEach((cut, ci) => {
              const card = typeof cut?.recipe === 'string' ? ctx.recipes.get(cut.recipe) : null;
              if (!card) return;
              const d = recipeDrift(cut, card);
              if (d.sizes.length || d.cameras.length) {
                drifted.push(`  ${seg.id}#${ci + 1}「${card.name}」${T.recipeDrift(d.sizes, d.cameras)}`);
              }
            });
          }
        }
        if (drifted.length) console.error(`\n${T.recipeHint(drifted.length)}\n${drifted.join('\n')}`);
      }
      if (failedN) process.exit(1);
      return;
    }

    logGates(gateReport(board, ctx));
    const problems = validateStoryboard(board, ctx);
    if (problems.length) {
      console.error(zhCli ? `✗ ${problems.length} 处违规：\n` : `✗ 위반 ${problems.length}건:\n`);
      for (const x of problems) console.error('  ' + x);
      process.exit(1);
    }
    const st = computeStats(board, ctx.script);
    console.log(zhCli
      ? `✓ ${st.episodes.length} 集 / ${st.totals.segments} 段 / ${st.totals.cuts} 个分镜全部通过校验（共 ${st.totals.seconds}s / 目标 ${st.totals.targetSeconds}s / ${st.batches.length} 个生成批次）`
      : `✓ ${st.episodes.length}화 / ${st.totals.segments}세그먼트 / ${st.totals.cuts}컷 모두 검증 통과(총 ${st.totals.seconds}s / 목표 ${st.totals.targetSeconds}s / 생성 배치 ${st.batches.length}개)`);
    return;
  }

  if (cmd === 'render') {
    const [path] = rest;
    if (!path) throw new Error('사용법: render <storyboard.json> --script <script.json> [--html|--md] [--lang ko|zh|en] [--outline] [--art]');
    const board = readJson(path);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('대본 없는 콘티는 의미가 없습니다 — --script <script.json> 이 필요합니다');
    // 화면 언어: --lang > JSON 최상위 lang 필드 > 'ko'(뒤 두 단계는 렌더러가 처리)
    const langFlag = flag(rest, '--lang');
    if (langFlag) ctx.lang = langFlag;
    // 图放哪由用户定；src 写成相对当前目录的路径（报告默认就写在这里）
    const framesDir = resolve(flag(rest, '--frames', '.'));
    const sheetsDir = resolve(flag(rest, '--images', 'images'));
    ctx.image = (kind, rel) => {
      const abs = join(kind === 'sheet' ? sheetsDir : framesDir, rel);
      return existsSync(abs) ? relative(process.cwd(), abs).split(sep).join('/') : null;
    };
    process.stdout.write((rest.includes('--html') ? renderHtml(board, ctx) : renderMarkdown(board, ctx)) + '\n');
    return;
  }

  if (cmd === 'export') {
    const [path] = rest;
    if (!path) throw new Error('사용법: export <storyboard.json> --script <script.json> [--protocol h3|seedance] [--out h3] [--frames <dir>] [--images <dir>] [--lang ko|zh]');
    const board = readJson(path);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('대본 없는 콘티는 의미가 없습니다 — --script <script.json> 이 필요합니다');
    const dir = flag(rest, '--out', '.');
    const exportLang = flag(rest, '--lang');
    const protocol = flag(rest, '--protocol', 'h3');
    if (!['h3', 'seedance'].includes(protocol)) throw new Error(`--protocol 은 h3 또는 seedance 만 가능, 실제 값은 ${protocol}`);
    // 分镜图在哪由用户指定：给了 --frames 就把找得到的拷进包里，不要求用户先手动放进去
    const framesFlag = flag(rest, '--frames');
    let copied = 0;
    if (framesFlag) {
      const from = resolve(framesFlag);
      for (const ep of board?.episodes ?? []) {
        for (const seg of ep?.segments ?? []) {
          (seg.cuts ?? []).forEach((_, i) => {
            const src = join(from, seg.id, `f${i + 1}.png`);
            const dst = resolve(dir, seg.id, `f${i + 1}.png`);
            if (!existsSync(src) || src === dst) return;
            mkdirSync(resolve(dst, '..'), { recursive: true });
            copyFileSync(src, dst);
            copied += 1;
          });
        }
      }
    }
    // Seedance 参考图路径要挂设定图：从 --images 指定的目录找，找到就拷进包里
    const sheetsDir = resolve(flag(rest, '--images', 'images'));
    const pack = exportPack(board, ctx.script, {
      imageExists: (rel) => existsSync(resolve(rel)),
      sheetExists: (file) => existsSync(join(sheetsDir, file)),
      dir,
      protocol,
      names: namer(ctx),
      constraints: ctx.constraints,
      lang: exportLang,
    });
    for (const f of pack.files) {
      mkdirSync(resolve(f.path, '..'), { recursive: true });
      writeFileSync(resolve(f.path), f.content, 'utf8');
    }
    for (const c of pack.copies) copyFileSync(join(sheetsDir, c.file), resolve(c.to));
    const segN = pack.manifest.length;
    if (protocol === 'seedance') {
      console.log(`✓ ${segN}세그먼트 Seedance 제작 패키지 → ${resolve(dir)}/(세그먼트마다 폴더 하나: seedance.md + 첨부, 루트에 seedance-manifest.json)`);
      if (pack.copies.length) console.log(`  ${sheetsDir} 에서 설정화 ${pack.copies.length}장 복사`);
      if (framesFlag) console.log(`  ${resolve(framesFlag)} 에서 콘티 이미지 ${copied}장 복사`);
      if (pack.missingTotal) console.log(`⚠️ 첨부 ${pack.missingTotal}개가 없어 seedance-manifest.json 의 missing 에 표시했습니다 — 제출 전에 채우세요`);
      console.log('  시각 스타일(화풍 레이어)은 패키지에 없습니다. 제출할 때 덧붙이세요');
      return;
    }
    console.log(`✓ ${segN}세그먼트 제작 패키지 → ${resolve(dir)}/(세그먼트마다 폴더 하나: 콘티 이미지 + prompt.md, 루트에 manifest.json)`);
    if (framesFlag) console.log(`  ${resolve(framesFlag)} 에서 콘티 이미지 ${copied}장 복사`);
    if (pack.missingTotal) console.log(`⚠️ 콘티 이미지 ${pack.missingTotal}장이 없어 manifest 의 missing 에 표시했습니다 — H3 에 넣기 전에 채우세요`);
    return;
  }

  if (cmd === 'stats') {
    let entries = [];
    try {
      entries = readFileSync(GATE_LOG, 'utf8').split('\n').filter(Boolean).map((l) => {
        try { return JSON.parse(l); } catch { return null; }
      }).filter(Boolean);
    } catch {
      console.log(`아직 ${GATE_LOG} 이(가) 없습니다 — 이 디렉터리에서 validate 나 checkup 을 몇 번 돌리면 게이트 실패가 여기 쌓입니다.`);
      return;
    }
    const allGates = gateReport({ episodes: [] }, {}).map((g) => g.id);
    const s = summarizeGateLog(entries, allGates);
    console.log(`${s.runs}회 실행, 그중 ${s.cleanRuns}회 모두 통과 · 누적 실패 ${s.fails}건\n`);
    if (s.ranked.length) {
      console.log('가장 자주 울린 게이트(모델이 가장 자주 무시하는 규칙 — 문구를 고칠 때):');
      for (const r of s.ranked) {
        console.log(`  ${String(r.count).padStart(3)}회  ${r.gate.padEnd(16)} ${r.label}`);
        for (const x of r.samples) console.log(`         ${x.length > 90 ? x.slice(0, 90) + '…' : x}`);
      }
      console.log();
    }
    if (s.silent.length) {
      console.log(`한 번도 안 울린 게이트(${s.silent.length} / ${allGates.length}) — 죽은 게이트일 수도, 모델이 규칙을 이미 익혔을 수도 있습니다:`);
      console.log('  ' + s.silent.join(' / '));
    }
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
