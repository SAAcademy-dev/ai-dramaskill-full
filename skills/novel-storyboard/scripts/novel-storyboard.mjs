#!/usr/bin/env node
// 소설 스토리보드 - 소설 스토리보드 기술(스토리보드)을 위한 결정론적 도우미입니다.
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { createHash } from 'node:crypto';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* 상수*/
/* ------------------------------------------------------------------ */
/*
 * AI 스킷의 전제는 내 뼈에 새겨져 있으며, 3층 구조는 다음과 같습니다.
 *
 *   세그먼트 = 비디오 생성 호출, 상한은 모델의 단일 세그먼트 길이입니다(기본값 30초, Seedance 2.5 Flash).
 *   컷 = 세그먼트 안에서 한 구도로 보여 주는 단위
 *   스토리보드 = 각 스토리보드에 대해 하나의 키프레임: 첫 번째 스토리보드는 기본 스토리보드입니다(다음에 고정됨).
 *                  0.00초), 나머지는 하위 스토리보드입니다(각각 자체 컷오프 순간이 정해져 있음).
 *
 * 그림의 한 섹션은 이 일련의 스토리보드 + H3 프롬프트 단어: 다중 그림 정렬 명령에 의해 공동으로 제어됩니다.
 * 각 사진을 해당 초 수에 고정하고 [Shot k]의 컷오프 순간과 촬영 초 수를 하나씩 조정합니다.
 * 추가 컷을 만드는 데 드는 비용이 거의 0에 가깝기 때문에 콘티 수는 걱정하지 않고 리듬에 충실합니다.
 */

export const DEFAULT_PARAMS = {
  maxSegmentSeconds: 30, // 비디오 모델 단일 세그먼트 생성 상한(초). Seedance 2.5 Flash는 한 번에 4–30초를 만든다.
  clipSecondsPerClip: 10, // 여러 숏 클립 콘티(multiShotClips)에서 클립 평균 길이의 하한. 1분 회차는 최대 6클립(보통 15초에 한 클립).
  maxShotsPerClip: 4,   // 여러 숏 클립 하나에 담는 숏 수 상한
  minCutSeconds: 0,      // 작품에서 지정할 때만 편집 컷에 하한을 둔다.
  maxCutSeconds: null,   // 기본 상한은 없다. 컷 길이는 장면 내용에 맞춰 콘티에서 정하고, 작품에서 지정할 때만 상한을 둔다.
  maxOnScreen: 3,        // 단일 스토리보드에는 동일한 프레임에 참여할 수 있는 최대 인원이 있습니다. 한계를 초과하는 경우 분해 지침을 제공해야 합니다.
  tolerance: 0.15,       // 스크립트 목표에 대한 총 에피소드 길이의 허용 범위
};

export function paramsOf(doc) {
  return { ...DEFAULT_PARAMS, ...(doc?.params ?? {}) };
}

/**
 * 숏 사이즈 enum: 보드의 내용 언어(contentLangOf)에 맞는 단어가 그 컷의 콘티 이미지 프롬프트에
 * 클로즈업 가 익스트림 클로즈업 내부에 있을 것 같은 느낌은 내부에 들어오고 닫습니다.
 * 익스트림 클로즈업이라고 써도 통과한다(원본도 그렇게 느슨했다). 한국어는 띄어쓰기 차이
 * (와이드 샷 / 와이드샷)를 무시하고 비교한다.
 */
export const SHOT_SIZES = {
  'extreme-wide': { ko: '익스트림 와이드샷', phrase: 'extreme wide shot' },
  wide: { ko: '와이드샷', phrase: 'wide shot' },
  medium: { ko: '미디엄샷', phrase: 'medium shot' },
  close: { ko: '클로즈업', phrase: 'close-up' },
  'extreme-close': { ko: '익스트림 클로즈업', phrase: 'extreme close-up' },
};


export function frameHasSize(frame, size, lang = 'ko') {
  const word = SHOT_SIZES[size]?.ko;
  if (!word) return false;

  const squash = (x) => String(x ?? '').replace(/\s+/g, '');
  return squash(frame).includes(squash(word));
}

/** Shot 열거: H3 공식 어휘를 직접 활용하여 스토리보드의 [Shot k] 문단을 그대로 작성합니다.*/
/**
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


export const cameraTerm = (camera) => CAMERA_MOVES_KO[camera];

/** 안정성 열거: 카메라를 움직이는 것과는 두 가지가 다릅니다. 고정된 카메라 위치도 약간 흔들릴 수 있습니다.*/
export const STABILITY = { stable: '안정', 'slight-shake': '약간 흔들림', handheld: '핸드헬드' };

/**
 * 구성 수량화 필드(각 샷에 필요) 본문의 내용을 명확히 하기 위해 스토리보드 없이 순수 참고 사진을 제작하였습니다.
 * "얼마나 가까이 있는지, 누가 어디에 있는지, 시선이 어디로 향하고 있는지" 이런 정보들은 글로 쓰이기도 하고 그 자리에서 사라지기도 한다.
 */
export const COMPOSITION_FIELDS = ['lens', 'cameraPosition', 'composition', 'eyeline', 'focus', 'stability'];

const CJK = /[㐀-鿿぀-ヿ가-힯]/;
const HANGUL = /[가-힯]/;
const r1 = (n) => Math.round(n * 10) / 10;
const roundToMillisecond = (seconds) => Math.round(seconds * 1000) / 1000;
// H3의 기존 0.00 표기를 유지하면서 필요한 경우 밀리초까지 표시한다.
const formatCutSeconds = (seconds) => seconds.toFixed(3).replace(/0$/, '');

/*
 * 보드의 내용 언어(한국어판 추가) — 콘티 이미지 프롬프트(frame)와 숏 본문(shot)을 어떤 언어로
 * 이것을 따른다. 결정 순서(novel-script 의 대사 언어와 같은 규칙):
 * lang 이 en(화면 언어만 영어)이거나 없으면 감지로 넘어간다. 그래서 lang 필드가 없는
 */
export const CONTENT_LANGS = ['ko'];

export const contentLangOf = () => 'ko';

const languageCodes = { 한국어: 'ko', 영어: 'en', 일본어: 'ja', 중국어: 'zh', 프랑스어: 'fr', 독일어: 'de', 스페인어: 'es', 러시아어: 'ru' };
const languageName = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' });
const languageNameKo = new Intl.DisplayNames(['ko'], { type: 'language', fallback: 'none' });

/** 글자로 언어를 추측하지 않고 대사별 language 또는 명시한 연기 지시를 따른다. */
export function lineSpeech(beat) {
  const delivery = String(beat.delivery ?? '').trim();
  const directive = delivery.match(/^(\S+?어)로(?:\s+|[,.，.]\s*|$)/u);
  const explicit = beat.language || directive?.[1] || 'ko';
  const code = languageCodes[explicit] || explicit;
  let tag, label;
  try { tag = languageName.of(code); label = languageNameKo.of(code); } catch { /* 아래에 대사별 수정 위치를 표시한다. */ }
  if (!tag || !label) throw new Error(`대사 “${beat.line}”의 발화 언어를 language에 언어 코드로 적으세요(예: en).`);
  if (beat.language && directive && label !== directive[1]) throw new Error(`대사 “${beat.line}”의 language와 연기 지시 언어를 대조하세요.`);
  return { tag, label, delivery: directive ? delivery.slice(directive[0].length).trim() : delivery };
}
export const dialogueTag = (line, delivery, language) => lineSpeech({ line, delivery, language }).tag;

/* ------------------------------------------------------------------ */
/* 프롬프트 단어의 H3 결정론적 골격*/
/* ------------------------------------------------------------------ */
/*
 * 구조는 H3 공식 사양(h3-prompt-writing Skill)에 의해 결정되며, 정렬 지침과
 * 컷오프 순간은 모두 스토리보드 구조에서 추론할 수 있습니다. 따라서 게이트는 단어 하나하나가 설정되고 캐릭터가 표류하는 것은 허용되지 않습니다.
 */

export const H3_I2VA_LINE =
  'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.';
export const H3_FIELDS = ['integrated_multimodal_description:', 'overall_soundscape:', 'non_diegetic_music:'];

/**
 * (유지 <d>[언어] 및 (S1) 두 가지 모델 수준 토큰만 해당)
 */
export const H3_TOKENS = {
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

/** 세그먼트 내 접선 지점의 타임테이블: [0, c1, c1+c2, …](끝 제외).*/
export function cutStarts(cuts) {
  const starts = [];
  let t = 0;
  for (const c of cuts ?? []) {
    starts.push(roundToMillisecond(t));
    t += c?.seconds ?? 0;
  }
  return starts;
}

/** [Shot k] 컷 포인트 시간 형식: 00:03.000(분: 초. 밀리초).*/
export function h3CutTime(t) {
  const totalMs = Math.round(t * 1000);
  const m = Math.floor(totalMs / 60000);
  const s = Math.floor(totalMs / 1000) % 60;
  const ms = totalMs % 1000;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/**
 * 정렬 지침의 첫 번째 줄: 단일 미러 세그먼트는 I2VA를 사용하여 문장 패턴을 수정합니다. 다중 미러 세그먼트는 각 스토리보드를 사용합니다.
 * 자신의 컷오프 초에 못 박혔습니다. 전체 라인은 스토리보드 구조에서 파생되었으며 그대로 검증되었습니다.
 */
export function h3AlignmentLine(cuts, lang = 'en') {
  const tk = H3_TOKENS[lang] ?? H3_TOKENS.en;
  if (!cuts || cuts.length <= 1) return tk.i2va;
  const starts = cutStarts(cuts);
  const parts = cuts.map((c, i) => tk.alignItem(i + 1, formatCutSeconds(starts[i])));
  return `${tk.alignHead}${parts.join(tk.alignSep)}${tk.alignTail}`;
}

/** 대사/화면 텍스트 이외의 부분 - H3에서는 반드시 영어로 작성해야 하며, 이름은 <d>로만 나타날 수 있습니다.*/
export function h3Remainder(prompt) {
  return String(prompt ?? '')
    .replace(/<d>[\s\S]*?<\/d>/g, ' ')
    .replace(/"[^"\n]*"/g, ' ');
}

/** [카메라 k] / [Shot k]에 따라 h3Prompt의 설명 텍스트를 각 스토리보드에 대한 자체 단락으로 자릅니다.*/
export function h3CutSlices(prompt, cutCount, lang = 'en') {
  const tk = H3_TOKENS[lang] ?? H3_TOKENS.en;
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
/* Seedance 프롬프트 단어: 프로그램은 공식 구조에 따라 철자됩니다.*/
/* ------------------------------------------------------------------ */
/*
 * 작성 방법은 reference/seedance-prompt.md를 참조하세요. 모델은 모든 것의 카메라 텍스트(cut.shot)만 작성하고,
 * 참조 그림 선언, 세그먼트 수준 위치 지정, 샷별 양자화 필드, 라인 {}, 사운드 효과 <> 등 나머지 사항은 모두 여기에 설명되어 있습니다.
 * soundtrack(), 숫자 제약. 시간 레이어는 초를 쓰지 않고 카메라 시퀀스로 표현되는데, 관계자들은 정확한 시간이 불안정하다고 말합니다.
 * 스타일 레이어(비주얼 스타일)는 여기에 없습니다. 제출 시 호출자가 첨부합니다.
 */


const SEEDANCE_CAMERA_KO = { 'Static Shot': '고정 숏', 'Tracking Shot': '트래킹 숏' };
export const seedanceCamera = (camera) => SEEDANCE_CAMERA_KO[camera] ?? CAMERA_MOVES_KO[camera] ?? '';

/**
 * 카메라 텍스트에 표시할 수 없는 사항: 이는 실제 구조에 따라 프로그램에 의해 추가되며 텍스트가 작성되면 반복되거나 위치가 잘못됩니다.
 * 각 항목의 셋째 값은 메시지 언어별 이름표.
 */
export const SEEDANCE_FORBIDDEN = [
  [/\d+(?:\.\d+)?\s*(?:[–\-~]\s*\d+(?:\.\d+)?\s*)?초|\d{1,2}:\d{2}/, '시간'],
  [/【숏|(?:숏|샷)\s*\d/, '숏 번호'],
  [/@\s*\[?(?:\u56fe\u7247|이미지)|<Picture|\[(?:Shot|숏)|<\/?d>/i, '이미지 참조 또는 H3 표기'],
  [/[{}<>（）]/, '프로토콜 기호(대사 {} 는 대본에서 가져오고, 효과음 <> 와 음악（）는 프로그램이 씌운다)'],
];


/**
 * Seedance 프롬프트 뼈대의 언어별 문구. 공식 지침은 「대사 언어를 통일하고 중·영 혼용을 피하라」고
 * 하므로, 한국어 보드(contentLangOf = ko)는 뼈대까지 한국어로 짠다. 기호({} <> （）)는 공식 규정 그대로.
 */
export const SEEDANCE_TEXT = {
  ko: {
    // 이미지를 참조하는 것은 Seedance (i.e. dream) 플랫폼이 인식하는 원래 형식 그대로 유지다 — 뼈대 문구만 한국어
    refInline: (i) => `@이미지${i}`,
    frameLabel: (k) => `콘티 이미지 #${k}`,
    blocking: '【인물 관계와 구도 논리】',
    shotHead: (k) => `【숏${k}】`,
    kv: (k, v) => `${k}: ${v}`,
    keys: { lens: '렌즈', cameraPosition: '카메라 위치', composition: '구도', camera: '카메라 무빙', size: '숏 사이즈', shot: '화면', lighting: '조명', line: '대사', eyeline: '시선', focus: '초점', stability: '안정성', sfx: '효과음' },
    frameRef: (n) => `（구도 참조 @이미지${n}）`,
    vo: '보이스오버로 말한다',
    constraints: '【제약】',
    noSubtitles: '자막 없이 유지하고, 어떤 글자나 자막도 생성하지 않는다',
    noTwins: '영상 전체에서 외형·복장·장신구가 완전히 같은 인물이 나오지 않게 한다',
    stability: STABILITY,
  },
};
export const SEEDANCE_NO_SUBTITLES = SEEDANCE_TEXT.ko.noSubtitles;
export const SEEDANCE_NO_TWINS = SEEDANCE_TEXT.ko.noTwins;

export function dialogueDirection(charsPerSecond, lang = 'ko') {
  const specified = Number.isFinite(charsPerSecond) && charsPerSecond > 0;
  if (lang === 'en') {
    const pace = specified ? `${charsPerSecond} Korean syllables per second` : '1.1× normal speaking pace';
    return `Deliver dialogue at ${pace} unless a line specifies its own pace. Preserve every word, directed pauses, and the timing of actions and camera movement.`;
  }
  const pace = specified ? `초당 ${charsPerSecond}음절` : '평소 말속도의 1.1배';
  return `속도가 따로 지정되지 않은 대사만 ${pace}로 말한다. 대사는 적힌 그대로 한 번씩 말하고 지정된 호흡과 연기를 살린다. 동작과 카메라는 원래 속도를 유지한다.`;
}

function h3ForGeneration(seg, board, script) {
  const prompt = seg.h3Prompt ?? '';
  const direction = dialogueDirection(script?.params?.charsPerSecond, board.promptLang ?? 'en');
  if (prompt.includes(direction)) return prompt;
  return prompt.replace(/^.*<d>\[Korean\].*?<\/d>.*$/m, shot => `${shot} ${direction}`);
}

/**
 * 첨부 파일을 첨부하는 방법은 두 가지가 있습니다. 이 섹션의 각 부분에는 스토리보드 → 스토리보드 경로가 있으며 스토리보드만 걸려 있습니다. 그렇지 않으면 → 참조 사진 경로,
 * 장면, 캐릭터, 소품의 설정그림을 걸어보세요. 뒷면에 기존 스토리보드를 연결하고 해당 카메라에 구성 참조를 표시합니다.
 * 정확한 참조가 필요할수록 장면 → 캐릭터 → 소품 → 스토리보드 순으로 높아집니다.
 *
 * @param scene ExpandScript 확장 후 장면(줄의 원본 텍스트 가져오기); 스크립트가 없으면 다음 줄을 작성하세요. {}
 * @param names { scene(id), char(id), prop(id) } → 표시 이름
 * @param image (kind, rel) → src|null, 스토리보드 존재 여부를 확인하기 위한 보고서와 동일한 위치 지정 기능
 * @param 제약 호출자의 전역 제약 조건, [제약 조건]을 하나씩 입력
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

  const out = [];
  const blocking = String(seg?.blocking ?? '').trim();
  if (blocking) out.push(L.blocking, blocking, '');

  let hasDialogue = false;
  cuts.forEach((cut, ci) => {
    // 각 줄은 내용이 있을 때만 나타납니다. 예외는 라인 line입니다. 라인이 없더라도 {}를 작성하여 이 장면이 말하지 않는다는 것을 모델에 알립니다.
    const line = (k, v) => {
      const text = String(v ?? '').trim();
      if (text) out.push(L.kv(k, text));
    };
    out.push(L.shotHead(ci + 1));
    line(K.lens, cut?.lens);
    line(K.cameraPosition, cut?.cameraPosition);
    line(K.composition, cut?.composition);
    line(K.camera, seedanceCamera(cut?.camera));
    line(K.size, SHOT_SIZES[cut?.size]?.ko);
    const ref = frameRef.get(ci);
    const shot = String(cut?.shot ?? '').trim();
    if (shot) out.push(L.kv(K.shot, `${shot}${ref ? L.frameRef(ref) : ''}`));
    line(K.lighting, cut?.lighting);
    const [from, to] = cut?.beats ?? [];
    const spoken = scene && Number.isInteger(from) && Number.isInteger(to)
      ? scene.beats.slice(from - 1, to).filter((b) => b.kind === 'line')
      : [];
    // 해당 줄은 {}에 그대로 입력됩니다. 카메라 본문에 아이덴티티와 어조가 설명되어 있고, 공식 작문 방식에 따라 성우가 {} 밖에 표시되어 있습니다.
    out.push(L.kv(K.line, spoken.length ? spoken.map((b) => `${b.speaker === 'VO' ? L.vo : ''}{${b.text}}`).join(' ') : '{}'));
    if (spoken.length) hasDialogue = true;
    spoken.forEach((beat, i) => line(spoken.length > 1 ? `대사 ${i + 1} 연기` : '대사 연기', beat.delivery));
    line(K.eyeline, cut?.eyeline);
    line(K.focus, cut?.focus);
    line(K.stability, L.stability[cut?.stability] ?? cut?.stability);
    line(K.sfx, cut?.sfx);
    line('편집', cut?.editCue);
    out.push('');
  });

  if (hasDialogue) out.push(dialogueDirection(scene.charsPerSecond), '');
  const soundscape = String(seg?.soundscape ?? '').trim();
  const music = String(seg?.music ?? '').trim();
  if (soundscape) out.push(`<${soundscape}>`);
  out.push(music ? `（${music}）` : '배경음악 없이 생성한다.', '');

  // 이 파이프라인에는 자막이 필요하지 않습니다. 같은 단락에서 여러 사람이 같은 프레임에 있을 때 쌍둥이는 금지됩니다. 공식적으로 알려진 함정이므로 제한 끝에 넣으세요.
  const rules = [...constraints.map((c) => String(c).trim()).filter(Boolean)];
  if (!rules.includes(L.noSubtitles)) rules.push(L.noSubtitles);
  const crowded = cuts.some((c) => (c?.characters ?? []).filter((id) => id !== 'VO').length >= 2);
  if (crowded && !rules.includes(L.noTwins)) rules.push(L.noTwins);
  out.push(L.constraints, ...rules.map((r, i) => `${i + 1}. ${r}`));
  return { prompt: out.join('\n'), refs };
}

/* ------------------------------------------------------------------ */
/* 대본의 비트가 펼쳐진다*/
/* ------------------------------------------------------------------ */
/*
 * 소설 대본과 동일한 초 규칙이 디렉토리 전체가 아닌 여기에서 의도적으로 다시 구현되었습니다.
 * 가져오기 - 각 스킬은 독립적이어야 하며 별도로 복사할 수 있습니다. script.json의 매개변수
 * 매개변수를 읽으면 양쪽이 자연스럽게 일치합니다.
 */

const SCRIPT_DEFAULTS = { actionSeconds: 1 };
/** params가 있으면 그 쪽이 우선입니다.*/
export const SPEECH_DEFAULTS = { ko: { charsPerSecond: 7.15 }};
const lineChars = (line) => String(line ?? '').replace(/\s+/g, '').length;


export const speechLangOf = () => 'ko';

/** script.json을 구성 요소가 요구할 비트 목록(ep → scene → beats)으로 확장합니다.*/
export function expandScript(script) {
  const p = { ...SCRIPT_DEFAULTS, ...SPEECH_DEFAULTS[speechLangOf(script)], ...(script?.params ?? {}) };
  const eps = new Map();
  for (const ep of script?.episodes ?? []) {
    const scenes = (ep?.scenes ?? []).map((sc, i) => ({
      sceneIndex: i + 1,
      sceneId: sc.sceneId,
      lighting: sc.lighting ?? '',
      charsPerSecond: script?.params?.charsPerSecond,
      characters: sc.characters ?? [],
      props: sc.props ?? [],
      beats: (sc.flow ?? []).map((b, j) => {
        const isLine = typeof b?.line === 'string';
        return {
          n: j + 1,
          kind: isLine ? 'line' : 'action',
          seconds: isLine ? r1(lineChars(b.line) / p.charsPerSecond) : (b.seconds ?? p.actionSeconds),
          speaker: isLine ? b.speaker : undefined,
          delivery: isLine ? (b.delivery ?? '') : undefined,
          ...(isLine && b.language ? { language: b.language } : {}),
          text: isLine ? b.line : b.action,
        };
      }),
    }));
    eps.set(ep.ep, { ep: ep.ep, targetSeconds: ep.targetSeconds, scenes });
  }
  return eps;
}

/**
 * 여러 숏 클립의 shot 본문에서 「Shot 1 (0–4s): …」(또는 「숏 1 (0–4초)」) 구간을 읽는다.
 * 클립 하나 = 유료 생성 한 번이고, 그 안에서 2–4개 숏이 시간 구간대로 바뀐다.
 */
const SHOT_TIME = /(?:Shot|숏)\s*(\d+)\s*\(\s*(\d+(?:\.\d+)?)\s*(?:s|초)?\s*[–\-~]\s*(\d+(?:\.\d+)?)\s*(?:s|초)?\s*\)/gi;
export const shotTimes = (text) => [...String(text ?? '').matchAll(SHOT_TIME)].map((m) => ({ n: Number(m[1]), from: Number(m[2]), to: Number(m[3]) }));

/** 숏 구간이 0초에서 시작해 빈틈없이 이어지고 클립 길이에서 끝나는지 본다. 문제가 없으면 빈 문자열. */
export function shotTimesIssue(text, seconds, { required = false, maxShots = DEFAULT_PARAMS.maxShotsPerClip } = {}) {
  const shots = shotTimes(text);
  if (!shots.length) return required ? '10초 이상 클립은 숏 2–4개로 나눠 「Shot 1 (0–4s): …」처럼 구간을 적어야 함' : '';
  if (shots.length > maxShots) return `숏 ${shots.length}개 — 클립 하나에 ${maxShots}개까지`;
  const eps = 0.051;
  for (const [i, s] of shots.entries()) {
    if (s.n !== i + 1) return `숏 번호가 ${i + 1}이어야 하는데 ${s.n}`;
    const start = i ? shots[i - 1].to : 0;
    if (Math.abs(s.from - start) > eps) return `숏 ${s.n}은 ${start}초에서 시작해야 함`;
    if (!(s.to > s.from)) return `숏 ${s.n}의 끝이 시작보다 늦어야 함`;
  }
  const end = shots.at(-1).to;
  if (Number.isFinite(seconds) && Math.abs(end - seconds) > 0.5) return `마지막 숏이 ${end}초에 끝나지만 클립은 ${seconds}초`;
  return '';
}

export const segSeconds = (segment) => roundToMillisecond((segment?.cuts ?? []).reduce((n, c) => n + (c?.seconds ?? 0), 0));

/* ------------------------------------------------------------------ */
/* 카메라 레시피 카드 라이브러리(옵션 장착)*/
/* ------------------------------------------------------------------ */
/*
 * Shot-recipes는 선택적으로 마운트된 카드 라이브러리입니다. Shot-recipe는 --shots <카드 디렉터리>가 지정된 경우에만 사용할 수 있습니다.
 * 이 문. 두 기술은 서로 독립적이어야 하며, 둘 중 어느 것도 없이는 실행될 수 없습니다.
 * Shot-recipes.mjs를 가져와서 스스로 구문 분석하는 제한된 머리말을 작성하세요.
 * ExpandScript와 동일한 선례입니다(디렉터리 간 가져오기로 인해 스킬을 복사할 수 없게 됩니다).
 *
 * `key: [a, b, c]` 인라인 배열 - 제한된 경우 모호함이 없으며 25개 행이면 충분합니다. 카드 형식 합법성
 * Shot-recipes 자체 Lint가 이에 대한 책임이 있으며, 여기서는 이해할 수 있는 부분만 다룹니다.
 */

const RECIPE_FIELDS = new Set(['id', 'name', 'name_en', 'cuts', 'must_phrases', 'sizes', 'cameras']);
const unquote = (s) => String(s).replace(/^['"](.*)['"]$/, '$1').trim();

/** 제한된 머리말 구문 분석: 기계 필드만 반환됩니다. 신분증이 없을 경우 카드가 아닌 것으로 처리됩니다.*/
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

/** 카드 디렉토리 읽기 → Map<id, machine field>. 최상위 .md만 먹습니다(en/은 텍스트 번역이고 기계 필드의 복사본은 하나만 있습니다).*/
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
 * 장면 분류/카메라 이동에 대한 게이트가 없는 것이 권장되며 다음 세 가지 이유로 보고서에는 편차만 기록됩니다.
 *   1. 공식은 법적 규칙이 아닌 어휘입니다. 동일한 카드가 수직 및 수평 화면에서 2인과 3인 사이에 선으로 나타납니다.
 *      선이 없으면 장면이 적절하게 오프셋됩니다(Kaku는 이를 대신 세트로 저장합니다).
 *      순서는 하드 도어로의 업그레이드를 구조적으로 방지하는 것을 의미합니다)
 *   2. 옵션 마운트가 더 엄격해지면 아무도 마운트하지 않습니다. - 마운트하면 차단되며 다음에는 마운트할 수 없습니다.
 *   3. 창고에는 명확한 법적 판례가 있습니다. 실수로 문을 막는 것은 문이 전혀 없는 것보다 나쁘고, 문의 신뢰성이 수량보다 더 중요합니다.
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
/* 게이트 실패 누적*/
/* ------------------------------------------------------------------ */
/*
 * 각 검증/점검 결과는 실행 후 사라지므로 "모델이 가장 자주 위반하는 규칙은 무엇입니까?"
 * 노출에만 의존할 수 있습니다. 여기에서 각 실행과 각 실패는 작업 디렉터리의 .gates.jsonl에 추가됩니다.
 * stats 하위 명령은 다시 읽고 세 가지 질문에 답합니다.
 *   어느 문이 가장 많이 울리는지 → 모델이 가장 많이 무시하고 다르게 표현해야 하는 규칙은 무엇입니까?
 *   두드리지 않는 문 → 죽음의 문일 수도 있고, 모델이 규칙을 내면화한 것일 수도 있습니다.
 *   실패의 세부 사항은 무엇입니까? → 반복적으로 나타나지만 해결 방법이 없는 문제의 종류는 사람들에게만 의존하여 이러한 무료 텍스트를 읽을 수 있습니다.
 *
 * 의도적으로 순수한 기능으로 만들어 + CLI가 IO를 담당합니다. 디스크에 넣지 않고도 셀프 테스트를 할 수 있습니다.
 * 기록할 수 없는 경우 조용히 건너뛰십시오. 로그는 추가된 값이므로 기본 프로세스를 차단하도록 허용할 수 없습니다.
 */

export const GATE_LOG = '.gates.jsonl';

/** 실행으로 생성된 로그 라인(객체 배열, CLI는 직렬화 및 배치를 담당함)*/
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

/** 로그 줄을 요약합니다. allGates는 "벨이 울리지 않는" 게이트를 찾기 위해 모든 게이트 ID를 제공합니다.*/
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

/** 품질 게이트와 공유되는 결정론적 통계를 보고합니다. 대본은 어려운 전제입니다. 대본을 제외하고 스토리보드를 만드는 데에는 아무런 의미가 없습니다.*/
export function computeStats(board, script) {
  const params = paramsOf(board);
  const expanded = expandScript(script);
  const episodes = [];
  const batches = new Map(); // sceneId|조명 → 배치 생성
  const dialogue = [];       // 더빙 정렬 시트: 세그먼트 × 스토리보드 × 스피커 × 라인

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
      totalSeconds: roundToMillisecond(total),
      avgCutSeconds: cutCount ? r1(total / cutCount) : 0,
      withLines,
    });
  }

  const totals = {
    segments: episodes.reduce((n, e) => n + e.segments, 0),
    cuts: episodes.reduce((n, e) => n + e.cuts, 0),
    seconds: roundToMillisecond(episodes.reduce((n, e) => n + e.totalSeconds, 0)),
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
/* 품질 게이트*/
/* ------------------------------------------------------------------ */

/*
 * 검증 메시지 표(한국어판 추가). 게이트의 판정 로직은 하나이고 문구만 언어별로 고른다.
 * 메시지 언어: ctx.lang(--lang) > JSON 최상위 lang > ko. 표에 없는 언어(en 등)는 ko 로 떨어진다 —
 * 영어 보고서는 렌더 단계에서 라벨과 「건너뜀」 문구만 따로 옮긴다(GATE_LABELS_EN).
 */
const LANG_NAME = {
  ko: { ko: '한국어', en: '영어' },
};
export const GATE_MSG = {
  ko: {
    sep: '; ',
    epMissing: (l) => `${l} 이(가) 대본에 없음`,
    idWrong: (i, want, got) => `${i}번째 세그먼트는 ${want} 이어야 하는데 실제는 「${got}」`,
    segTotal: (sid, t) => `${sid} 합계 ${t}초`,
    alignMismatch: (sid, pl) => `${sid} 첫 줄 정렬 지시문이 컷 구조와 맞지 않음(promptLang=${pl})`,
    fieldsBad: (sid) => `${sid} 핵심 필드 3개가 빠졌거나 순서가 틀림`,
    noShot1: (sid, tok) => `${sid} 묘사 본문에 ${tok} 이(가) 없음`,
    cutMarkMissing: (sid, mark) => `${sid} 에 「${mark}」 이(가) 없음 — 컷 시점은 앞 컷 초 수의 누적과 같아야 함`,
    enMixed: (sid) => `${sid} 의 h3Prompt 는 영어로 설정했는데 <d> 대사 밖에 동아시아 문자가 섞임`,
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
    clipCount: (l, n, max, total) => `${l} 클립 ${n}개 — 총 ${total}초에는 최대 ${max}개(15초에 한 클립 정도, 클립 하나 10–20초). 같은 장소의 이어지는 컷을 한 클립의 여러 숏으로 합치세요`,
    shotTimes: (cid, why) => `${cid} 의 shot 숏 구간이 맞지 않음 — ${why}`,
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
      cutLength: (min, max) => max == null ? (min > 0 ? `컷마다 ${min}초 이상` : '컷마다 0초보다 긴 숫자') : min > 0 ? `컷마다 ${min}–${max}초` : `컷마다 최대 ${max}초`,
      dialogueFit: '맡은 비트의 대사가 컷 초 수 안에 들어감',
      clipCount: (per) => `회차 클립 수 ≤ 총 초 ÷ ${per}(긴 여러 숏 클립 위주)`,
      shotTimes: (max) => `여러 숏 클립의 shot 에 「Shot 1 (0–4s): …」 숏 구간이 0초부터 클립 끝까지 순서대로 이어짐(숏 ${max}개 이하)`,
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
    coverage: [], segCap: [], cutLen: [], fit: [], duration: [], crowd: [], clips: [], shotTimes: [],
    id: [], size: [], camera: [], frame: [], names: [], refs: [],
    h3s: [], h3d: [], h3e: [], recipe: [], comp: [], sd: [],
  };
  // 레시피 카드 라이브러리는 마운트 시 선택 사항입니다. ctx.recipes가 비어 있으면 전체 문을 건너뜁니다("레시피로 잘라내지 않고" 건너뛰지 않음).
  const recipes = ctx.recipes ?? null;
  let recipeRefs = 0;

  const promptLang = board?.promptLang ?? 'en';
  const serviceHandoff = ['flow', 'higgsfield'].includes(ctx.protocol);
  // 새 콘티는 짧은 컷 여러 개 대신 15초 안팎의 여러 숏 클립 몇 개로 만든다(seedFromScript가 표시).
  const multiShot = board?.multiShotClips === true;

  const cl = contentLangOf(board);

  // 동영상에는 차단된 사람의 이름(개요 이름 + 출연자 이름 및 가명)이 표시됩니다. 이는 H3 및 Seedance의 공식 사양 요구 사항입니다.
  // 언어에 따라 변경되지 않습니다. 스토리보드 메시지는 사람의 이름을 나타냅니다. 이름은 걸려 있는 설정 그림을 가리킵니다.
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

    // 섹션 번호 규정: 형식, 일관된 세트 번호, 연속 번호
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
      // H3 구조: 정렬 명령의 첫 번째 줄의 축어적 조정(promptLang에 따른 스토리보드 구조에서 파생됨), 순서대로 세 개의 필드, 컷오프 지점에서 하나씩 조정.
      const tk = H3_TOKENS[promptLang] ?? H3_TOKENS.en;
      if (!serviceHandoff) {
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

        if (promptLang === 'en') {
          if (CJK.test(rest)) bad.h3e.push(M.enMixed(sid));
        } else if (!HANGUL.test(rest)) {
          bad.h3e.push(M.notLang(sid, promptLang));
        }
        for (const name of banned) {
          if (rest.includes(name)) bad.names.push(M.nameInH3(sid, name));
        }
      }

      // 세그먼트 수준: 움직임은 전체 세그먼트의 공간적 기초입니다. Seedance의 음향 효과와 사운드 트랙은 프로그램에 의해 설정되며 현장에 직접 가져오는 것은 허용되지 않습니다.
      if (!String(seg?.blocking ?? '').trim()) bad.comp.push(M.noBlocking(sid));
      if (!serviceHandoff && /[<>]/.test(String(seg?.soundscape ?? ''))) bad.sd.push(M.soundscapeSym(sid));
      if (!serviceHandoff && /[（）()]/.test(String(seg?.music ?? ''))) bad.sd.push(M.musicSym(sid));

      const slices = serviceHandoff ? [] : h3CutSlices(h3, cuts.length, promptLang);
      const scene = sEp ? sEp.scenes[seg?.sceneIndex - 1] : null;
      if (sEp && !scene) bad.refs.push(M.sceneMissing(sid, seg?.sceneIndex, ep.ep));
      if (scene) {
        if (seg.sceneIndex < prevSceneIndex) bad.coverage.push(M.sceneBack(sid));
        prevSceneIndex = Math.max(prevSceneIndex, seg.sceneIndex);
      }

      cuts.forEach((cut, ci) => {
        const cid = `${sid}#${ci + 1}`;

        if (!(Number.isFinite(cut?.seconds) && cut.seconds > 0 && cut.seconds >= params.minCutSeconds && (params.maxCutSeconds == null || cut.seconds <= params.maxCutSeconds))) {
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
        if (!CAMERA_MOVES_KO[cut?.camera]) {
          bad.camera.push(M.cameraEnum(cid, cut?.camera));
        } else if (!serviceHandoff) {
          const slice = slices[ci];

          const term = promptLang === 'en' ? String(cut.camera).toLowerCase()
            : CAMERA_MOVES_KO[cut.camera];
          if (slice == null) {
            bad.camera.push(M.noSlice(cid, tk.shot(ci + 1)));
          } else if (!(promptLang === 'en' ? slice.toLowerCase() : slice).includes(term)) {
            bad.camera.push(M.cameraMissing(cid, tk.shot(ci + 1), term));
          }
        }
        const frame = String(cut?.frame ?? '');
        if (!frame.trim()) bad.frame.push(M.frameEmpty(cid));
        else if (!HANGUL.test(frame)) bad.frame.push(M.frameNotLang(cid, cl));

        // 조성 정량화 필드: 각 렌즈마다 6개 항목이 완성되어 있으며, 안정성은 열거에 있습니다.
        const missing = COMPOSITION_FIELDS.filter((f) => !String(cut?.[f] ?? '').trim());
        if (missing.length) bad.comp.push(M.compMissing(cid, missing.join(' / ')));
        else if (!STABILITY[cut.stability]) bad.comp.push(M.stabEnum(cid, cut.stability, Object.keys(STABILITY).join(' / ')));


        const shot = String(cut?.shot ?? '');
        if (!shot.trim()) bad.sd.push(M.shotEmpty(cid));
        else {
          if (!HANGUL.test(shot)) bad.sd.push(M.shotNotLang(cid, cl));
          for (const [re, whatKo] of serviceHandoff ? [] : SEEDANCE_FORBIDDEN) {
            if (re.test(shot)) bad.sd.push(M.shotForbidden(cid, whatKo));
          }
          for (const name of banned) {
            if (shot.includes(name)) bad.names.push(M.nameInShot(cid, name));
          }
          if (multiShot || serviceHandoff) {
            const why = shotTimesIssue(shot, cut?.seconds, { required: multiShot && cut?.seconds >= 10, maxShots: params.maxShotsPerClip });
            if (why) bad.shotTimes.push(M.shotTimes(cid, why));
          }
        }

        // 카메라 레시피: ID는 카드 라이브러리에 있고 각 필수 문구는 이 컷의 프레임에 있습니다.
        // 판정은 Shot-Recipes의 checkRecipes와 동일합니다. 양쪽 모두 소문자로 include가 포함되어 모든 항목이 합격으로 간주됩니다.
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

        // 인용 조정 + 줄은 가장할 수 있음 + 줄은 단어 <d> 단위로 입력됩니다.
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
              // Higgsfield에는 H3 태그가 필요 없지만, 이미 태그를 쓴 구작은 바뀐 대사를 대조한다.
              if (serviceHandoff && !(ctx.protocol === 'higgsfield' && h3.includes('<d>'))) continue;
              const quoted = b.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const re = new RegExp(`<d>\\[([^\\]]+)\\]\\s*${quoted}\\s*</d>`);
              const hit = re.exec(h3);
              if (!hit) bad.h3d.push(M.dlgMissing(sid, b.text.slice(0, 12)));
              else if (hit[1].trim() !== dialogueTag(b.text, b.delivery, b.language)) {
                bad.h3d.push(M.dlgTag(sid, b.text.slice(0, 12), dialogueTag(b.text, b.delivery, b.language)));
              }
            }
            if (dlg > cut.seconds) bad.fit.push(M.fit(cid, r1(dlg), cut.seconds));
          }
        }
      });

      // 다중 프레임 레시피는 "동일한 ID로 연속 실행"(새로운 구조가 도입되지 않음)으로 표현됩니다. 카드 컷의 하한이 ≥ 2인 경우,
      // 연속 세그먼트의 길이는 이 하한보다 작아서는 안 됩니다. 한 프레임에만 걸려 있는 2프레임 레시피는 실현되지 않은 레시피입니다.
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

    if (multiShot) {
      const clips = (ep?.segments ?? []).reduce((n, s) => n + (s?.cuts ?? []).length, 0);
      const total = roundToMillisecond((ep?.segments ?? []).reduce((n, s) => n + segSeconds(s), 0));
      const max = Math.max(1, Math.ceil(total / params.clipSecondsPerClip));
      if (clips > max) bad.clips.push(M.clipCount(label, clips, max, r1(total)));
    }

    // 전체 비트 적용: 각 장면의 비트는 정확히 한 번, 순서대로, 지속적으로 적용됩니다(스토리보드 수준).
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

      // 각 에피소드의 총 길이는 스크립트 목표에 맞춰 조정됩니다.
      if (sEp.targetSeconds > 0) {
        const total = roundToMillisecond((ep?.segments ?? []).reduce((n, s) => n + segSeconds(s), 0));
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
  if (multiShot) add('clip-count', ML.clipCount(params.clipSecondsPerClip), bad.clips.length === 0, J(bad.clips));
  if (multiShot || bad.shotTimes.length) add('shot-times', ML.shotTimes(params.maxShotsPerClip), bad.shotTimes.length === 0, J(bad.shotTimes));
  add('crowd', ML.crowd(params.maxOnScreen), bad.crowd.length === 0, J(bad.crowd));
  add('segment-id', ML.segmentId, bad.id.length === 0, J(bad.id));
  add('size-phrase', ML.sizePhrase(cl), bad.size.length === 0, J(bad.size));
  if (serviceHandoff) add('camera-move', '각 컷의 카메라 무빙 지정', bad.camera.length === 0, J(bad.camera));
  else add('camera-phrase', ML.cameraPhrase, bad.camera.length === 0, J(bad.camera));
  add('h3-structure', ML.h3Structure, eps.length > 0 && bad.h3s.length === 0, J(bad.h3s));
  add('h3-dialogue', ML.h3Dialogue, bad.h3d.length === 0, script ? J(bad.h3d) : SKIP_SCRIPT);
  add('h3-lang', ML.h3Lang(promptLang), bad.h3e.length === 0, J(bad.h3e));
  add('frame-prompt', ML.framePrompt(cl), bad.frame.length === 0, J(bad.frame));
  add('prompt-no-names', ML.noNames, bad.names.length === 0, banned.length ? J(bad.names) : SKIP_NAMES);
  add('composition', ML.composition, eps.length > 0 && bad.comp.length === 0, J(bad.comp));
  if (serviceHandoff) add('shot-text', '각 컷의 한국어 화면 지시', eps.length > 0 && bad.sd.length === 0, J(bad.sd));
  else add('seedance-shot', ML.seedanceShot(cl), eps.length > 0 && bad.sd.length === 0, J(bad.sd));
  add('refs', ML.refs, bad.refs.length === 0, script ? J(bad.refs) : SKIP_SCRIPT);
  // 선택적 장착을 위한 문은 끝에 배치됩니다. --shot을 제공하지 않으면 건너뜁니다. --shots를 제공하지만 전체 기사에서 레시피를 인용하지 않는 경우에도 통과로 간주되지만, 명확하게 언급되어야 하며 조용히 언급되어서는 안 됩니다.
  add(
    'shot-recipe',
    ML.shotRecipe,
    bad.recipe.length === 0,
    recipes ? (bad.recipe.length ? J(bad.recipe) : recipeRefs ? '' : NO_RECIPE) : SKIP_SHOTS,
  );

  if (!serviceHandoff) return gates;
  return gates.filter(gate => gate.id === 'h3-dialogue' ? !gate.ok
    : !gate.id.startsWith('h3-') && gate.id !== 'prompt-no-names');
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
      if (!['flow', 'higgsfield'].includes(ctx.protocol) && typeof seg?.h3Prompt !== 'string') p(V.noH3(sid));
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
        if (cut?.editCue != null && typeof cut.editCue !== 'string') p(`${cid}의 editCue에 실제 컷의 편집 지시를 문장으로 적으세요.`);
      });
    }
  }

  for (const g of gateReport(board, ctx)) {
    if (!g.ok) p(V.gateFail(g.label, g.detail));
  }
  return problems;
}

/* ------------------------------------------------------------------ */
/* 시드 — script.json에서 결정적으로 미리 채우기*/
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
          ...(b.delivery ? { delivery: b.delivery } : {}),
          text: b.text,
        })),
      })),
    });
  }
  const { minCutSeconds, maxCutSeconds } = paramsOf(script);
  return { source: script?.source ?? '', aspectRatio, higgsfieldPromptVersion: 2, multiShotClips: true, params: { minCutSeconds, ...(maxCutSeconds == null ? {} : { maxCutSeconds }) }, episodes };
}

/* ------------------------------------------------------------------ */
/* 수출 — 생산 패키지 (H3 / Seedance 중 하나 선택)*/
/* ------------------------------------------------------------------ */
/*
 * 고정된 제작 구조: 각 단락에는 폴더가 있고 프롬프트 단어는 그림 옆에 배치되며 전체 폴더가 한 번에 생성됩니다.
 *
 * - H3: E01-01/f1.png … fN.png + Prompt.md (h3Prompt 그대로), 루트 매니페스트.json
 *   이 세그먼트에 대한 스토리보드, 초 및 누락된 그림 주석을 나열하려면 그림 순서를 누릅니다.
 * - Seedance: E01-01/seedance.md (프로그램 철자를 위한 프롬프트 단어) + 첨부 파일, 루트 seedance-manifest.json
 *   첨부 파일은 이미지 번호순으로 나열합니다. 콘티 이미지는 f<k>.png를 사용하고 설정화는 ref-<n>.png로 복사합니다.
 *
 * 순수 함수는 복사할 파일 목록과 구성 맵을 반환하며 이는 CLI 계층(테스트 가능성)에 배치됩니다.
 *
 * @param opts.protocol 'h3'(기본값) | '씨앗'
 * @param opts.imageExists 패키지 내 상대 경로 → 이미 존재하는지 여부(스토리보드)
 * @param opts.sheetExists 이미지 파일 이름 설정 → 찾을 수 있는지 여부 (Seedance에서 이미지 경로를 참조하는 데 사용됨)
 * @param opts.names { scene, char, prop } → 표시 이름; opts.constraints 전역 제약조건
 *                          Seedance 뼈대는 보드의 내용 언어(contentLangOf)를 따른다
 */
const EXPORT_TEXT = {
  ko: {
    missing: '(없음)',
    noAttach: '- (첨부 없음)',
    sdTitle: (id) => `# ${id} · Seedance 프롬프트`,
    sdIntro: '첨부는 @이미지 번호 순서대로 올립니다:',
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
  { imageExists = () => false, sheetExists = () => false, dir = '.', protocol = 'h3', names = {}, constraints = [], lang = null, resolution = '720p' } = {},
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
        const settings = `생성 해상도는 ${resolution}입니다. 선택한 모델이 이 해상도를 지원하는지 확인하세요. 지원하지 않으면 제출 전에 선택 가능한 해상도를 이 채팅에 알려 주세요.`;
        const md = `${X.sdTitle(seg.id)}\n\n${X.sdIntro}\n\n${head}\n\n${settings}\n\n${X.sdNote}\n\n---\n\n${prompt}\n`;
        files.push({ path: `${prefix}${seg.id}/seedance.md`, content: md });
        manifest.push({ segment: seg.id, seconds: segSeconds(seg), cuts: (seg.cuts ?? []).length, resolution, prompt: `${prefix}${seg.id}/seedance.md`, attachments, missing });
        continue;
      }
      // Prompt.md의 헤더는 먼저 어떤 파일이 첫 번째 프레임이고 각 핀의 두 번째 프레임인지를 나타냅니다.
      // 구분선 아래에는 h3Prompt가 그대로 있는데, 전체 구간을 복사해서 사용하시면 됩니다.
      const starts = cutStarts(seg.cuts);
      const mapping = (seg.cuts ?? [])
        .map((_, i) => `- Picture ${i + 1} = f${i + 1}.png${i === 0 ? X.first : X.pin(formatCutSeconds(starts[i]))}`)
        .join('\n');
      const promptMd = `${X.h3Title(seg.id)}\n\n${X.h3Intro}\n\n${mapping}\n\n---\n\n${h3ForGeneration(seg, board, script)}\n`;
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
/* 렌더링 — 인터페이스 카피라이팅*/
/* ------------------------------------------------------------------ */

/*
 * 인터페이스 복사 테이블: ko/en 3세트 내장(ko는 한국어판 추가, 있어요). 언어 우선순위 --lang > JSON 최상위 lang 필드 > 'ko',
 * ctx.lang을 통해 렌더러에 전달됩니다. 프롬프트Lang(H3 프롬프트 단어 언어)을 사용하여 인터페이스 라벨만 보고하면 됩니다.
 * 서로 독립적: 인터페이스가 영어로 전환될 때 프롬프트 단어가 변경되지 않으며 프롬프트를 한국어로 전환할 때 인터페이스가 변경되지 않습니다.
 * 데이터(H3 프롬프트 단어, 화면 요약, 라인, 품질 게이트 세부 정보)는 이 테이블에 없으며 그대로 전송됩니다.
 */
/* 도어 라벨의 영어 매핑 및 "건너뛰기" 프롬프트: 품질 도어 패널은 보고서의 일부이며 영어 보고서가 발행될 때
 * 동적 임계값은 게이트 자체에 의해 계산되며 고정된 의미 체계만 매핑에 기록됩니다. 적중되지 않은 ID는 원래 레이블로 돌아갑니다.*/
const GATE_LABELS_EN = {
  'coverage': 'Every script beat claimed exactly once, in order, contiguous (cut level)',
  'segment-cap': 'Each segment 0 < total ≤ {1}s (the single-generation cap)',
  'cut-length': 'Every cut {0}–{1}s — the short-drama attention rhythm',
  'dialogue-fit': 'Dialogue of the claimed beats fits within the cut duration',
  'clip-count': 'Clips per episode ≤ total seconds ÷ {0} (a few long multi-shot clips)',
  'shot-times': 'Multi-shot clip text lists "Shot 1 (0–4s): …" ranges from 0s to the clip end in order (at most {0} shots)',
  'ep-duration': 'Episode total within ±{0}% of the script\'s target',
  'crowd': 'At most {0} characters on screen per cut; more requires a breakdown note',
  'camera-move': 'Every cut specifies its camera movement',
  'shot-text': 'Every cut describes its on-screen action in Korean',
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
    'outline.json 미제공으로 검사 생략(통과 처리)': 'outline.json not provided — gate skipped (treated as passing)',
    'art.json 미제공으로 검사 생략(통과 처리)': 'art.json not provided — gate skipped (treated as passing)',
    'script.json 미제공으로 검사 생략(통과 처리)': 'script.json not provided — gate skipped (treated as passing)',
    'outline/cast 미제공으로 검사 생략(통과 처리)': 'outline/cast not provided — gate skipped (treated as passing)',
    'cast.json 미제공으로 검사 생략(통과 처리)': 'cast.json not provided — gate skipped (treated as passing)',
    '숏 레시피 카드 미지정으로 검사 생략(통과 처리)': 'no recipe card library mounted (--shots <cards dir>) — gate skipped (treated as passing)',
    '콘티에서 참조한 숏 레시피가 없음': 'no cut in this batch references a recipe',
    [GATE_MSG.ko.skipScript]: 'script.json not provided — gate skipped (treated as passing)',
    [GATE_MSG.ko.skipNames]: 'outline/cast not provided — gate skipped (treated as passing)',
    [GATE_MSG.ko.skipShots]: 'no recipe card library mounted (--shots <cards dir>) — gate skipped (treated as passing)',
    [GATE_MSG.ko.noRecipe]: 'no cut in this batch references a recipe',
};

const gateText = (g, lang) => {
  if (lang !== 'en') return { label: g.label, detail: g.detail };
  // 문지방은 여전히 문 자체에서 계산됩니다. 한국어 태그에 나타나는 숫자를 순서대로 입력하세요. {0} {1}
  const nums = String(g.label).match(/\d+(?:\.\d+)?/g) ?? [];
  const en = g.id === 'cut-length' && nums.length < 2
    ? (nums.length === 0 ? 'Every cut longer than 0s' : String(g.label).includes('이상') ? 'Every cut at least {0}s' : 'Every cut at most {0}s')
    : GATE_LABELS_EN[g.id];
  const label = en ? en.replace(/\{(\d)\}/g, (m, i) => nums[Number(i)] ?? m) : g.label;
  return { label, detail: GATE_SKIPS_EN[g.detail] ?? g.detail };
};

const I18N = {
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
    epHead: (nSeg, nCut, total, target) => `${nSeg}세그먼트 ${nCut}컷 · 총 ${total}초${target ? ` / 목표 ${target}초` : ''}`,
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
    compLine: (c) => [c.lens, c.cameraPosition, c.composition, c.eyeline && `시선 ${c.eyeline}`, c.focus && `초점 ${c.focus}`, STABILITY[c.stability] ?? c.stability].filter(Boolean).join(' · '),
    showSegs: '▾ 세그먼트 모두 펼치기',
    hideSegs: '▴ 접기',
    copy: '복사', copied: '복사됨', copyFailed: '복사 실패',
    dialogueCols: ['세그먼트 · 컷', '화자', '대사', '대사 초'],
    cutCols: ['컷', '시작', '초', '숏 사이즈', '카메라 무빙', '레시피', '화면', '인물'],
    batchCols: ['장소', '조명', '세그먼트', '필요한 캐릭터', '소품'],
    atSec: (t) => `${formatCutSeconds(t)}s부터`,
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
    colophon: (p) => `한 번에 생성하는 영상은 최대 ${p.maxSegmentSeconds}초이며 편집 컷 하나의 길이는 ${p.maxCutSeconds == null ? '장면 내용에 맞춰 콘티에서 정합니다' : (p.minCutSeconds > 0 ? p.minCutSeconds + '–' : '최대 ') + p.maxCutSeconds + '초입니다'}. 컷마다 키프레임 한 장을 준비합니다. 스크립트는 이미지 순서와 컷 시점, 대사, 프롬프트 형식을 확인합니다. Codex는 장소·캐릭터 설정화를 참고해 콘티 이미지를 생성합니다.`,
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
    epHead: (nSeg, nCut, total, target) => `${nSeg} segments ${nCut} cuts · ${total}s total${target ? ` / ${target}s target` : ''}`,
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
    atSec: (t) => `from ${formatCutSeconds(t)}s`,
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
    colophon: (p) => `Each generation segment can last up to ${p.maxSegmentSeconds}s. Each edit inside it ${p.maxCutSeconds == null ? 'lasts as long as the scene needs' : 'lasts ' + (p.minCutSeconds > 0 ? p.minCutSeconds + '–' : 'up to ') + p.maxCutSeconds + 's'} and has one keyframe. The script checks image alignment, cut marks, dialogue and prompt format. Codex uses scene and character sheets as references for the frames.`,
  },
};

/** 화면 언어: 표에 없는 언어는 ko 로 떨어진다(한국어판 규칙 — 원본은 오류를 던졌다). */
const tOf = (lang) => I18N[lang ?? 'ko'] ?? I18N.ko;

/* ------------------------------------------------------------------ */
/* 공개하다*/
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
 * 컷의 '레시피' 열: 추천 장면/동작에서 벗어날 경우 카드명 + ≠ 표시.
 * 편차는 단지 프롬프트를 표시할 뿐 게이트를 설정하지는 않습니다. 레시피는 법적 규칙이 아니라 어휘입니다(이유는 recipeDrift 위의 설명 참조).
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

/** 스토리보드 주장 → 화면 요약(원작 액션 텍스트 + 줄의 줄)의 비트, 모델은 다시 작성되지 않습니다.*/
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
        // md에는 title 속성이 없으며, 권장 편차 값이 그리드에 직접 기록됩니다.
        const rc = cutRecipe(cut, ctx.recipes, t);
        out.push(mdRow([
          `#${ci + 1}`, `${formatCutSeconds(starts[ci])}s`, cut.seconds,
          t.sizeName(cut.size), t.cameraLabel(cut.camera),
          rc ? `${rc.name}${rc.drift ? ` ≠（${rc.drift}）` : ''}` : t.recipeNone,
          summary, (cut.characters ?? []).map(n.char).join(t.listSep),
        ]));
      });
      const sd = seedancePrompt(seg, { scene, names: n, image: ctx.image ?? null, constraints: ctx.constraints ?? [], lang: contentLangOf(board) });
      out.push('', `**${t.h3Section}**`, '', '```text', h3ForGeneration(seg, board, ctx.script), '```', '');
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
 * 다른 4개의 보고서와 동일한 시각적 언어입니다. 디자인 규칙은 reference/report-style.md를 참조하세요.
 * 사용자가 생성한 이미지의 위치는 CLI가 전달한 ctx.image(kind, rel)로 찾습니다.
 * 종류는 '프레임'(<세그먼트 번호>/f<시퀀스>.png) 또는 '시트'(<장면 슬러그>-sheet.png)이며,
 * src 또는 null을 반환합니다. 그렇다면 인라인으로 표시되며 클릭하면 확대됩니다. 그렇지 않은 경우 자리 표시자로 표시됩니다. 추측이나 부정 행위는 허용되지 않습니다.
 */

function embedDoc(doc) {
  return JSON.stringify(doc).replace(/</g, '\\u003c');
}

/*
 * 스토리보드의 프레임입니다. 공식적인 계약은 storyboard.json의 최상위 수준에 있는 측면 비율입니다(9:16 / 16:9, 참조).
 * 참조/schema.md 및 참조/frame.md); 이미지 비트가 16:9로 하드 코딩된 경우 수직 이미지는 object-fit:cover가 됩니다.
 * 가로로 자르십시오. 보고서를 읽는 사람들은 구성에 문제가 있다고 생각할 것입니다. 인식 순서:
 *   1. 최상위 `aspectRatio`——기술 자체의 공식 분야, 가장 권위 있는 분야;
 *   2. 최상위 `_meta.orientation` - 호환성을 위해서만 이전 버전의 다운스트림 애플리케이션에서 작성된 데이터입니다.
 *   3. 각 프레임 끝에 있는 프레임 레이블(가장 큰 숫자를 갖는 레이블) - 메타데이터가 없는 오래된 스토리보드도 여전히 식별할 수 있습니다.
 *   4. 16:9로 인식도 안되네요.
 * 스토리보드만: 배치 카드의 장면 설정 사진(`.bimg`)은 모두 16:9로 제작되었으며 쇼 형식을 따르지 않습니다.
 */
const ASPECT_RATIOS = new Set(['16:9', '9:16']);

const ORIENTATION_TAG = {
  portrait: '9:16', vertical: '9:16', v: '9:16', 세로: '9:16', 세로형: '9:16', '9:16': '9:16',
  landscape: '16:9', horizontal: '16:9', h: '16:9', 가로: '16:9', 가로형: '16:9', '16:9': '16:9',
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

// 수직 화면에만 추가됩니다. 가로 화면에는 단일 바이트가 추가되지 않으며 보고서는 변경 전과 바이트 단위로 동일합니다. 메인 이미지가 좁아지고 중앙에 배치됩니다.
// 전체 카드의 너비는 9:16으로 화면만큼 높으며, 하위 스토리보드의 4프레임 세로 썸네일이 여전히 가려져 있습니다.
const PORTRAIT_FRAME_CSS = `
/* 세로 콘티에도 장소 설정화는 16:9로 표시한다. */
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
  // 스토리보드 위치는 드라마의 프레임을 따릅니다(boardAspect 참조). 가로 화면에는 아무것도 삽입되지 않습니다
  const frameAspectCss = boardAspect(board) === '9:16' ? PORTRAIT_FRAME_CSS : '';

  const SIZE_ALPHA = { 'extreme-wide': 0.25, wide: 0.4, medium: 0.58, close: 0.78, 'extreme-close': 1 };

  // ---- 01 스토리보드 리듬 테이프: 세그먼트는 대략적으로 구분된 그룹이며, 그룹의 각 스토리보드에는 색상 세그먼트가 있습니다. ----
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

  // ---- 02 에피소드 스토리보드: 세그먼트 카드(메인 스토리보드 + 서브 스토리보드 + 스토리보드 행) ----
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

          // 메인 스토리보드 영역: 전체 세그먼트 유지의 원래 마스터+서브 레벨; 누락된 이미지가 있는 각 세그먼트를 하나의 프레임으로 잘라냅니다.
          // 그림이 있는 격자는 원본 그림을 표시하고 그림이 없는 격자는 전각 프롬프트 단어 카드 + 복사 버튼을 표시합니다 (혼합 상황은 격자에 따라 판단됩니다)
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
              // "레시피" 열: 권장 장면/카메라 움직임과의 편차에 대해 ≠ 위 첨자를 추가하고 제목에 권장 값을 적습니다. 이는 단지 힌트일 뿐 문이 아닙니다.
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

          const h3 = h3ForGeneration(seg, board, ctx.script);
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
        <button class="copy" data-copy="${esc(h3)}">${esc(t.copy)}</button>
      </div>
      <pre class="pp on">${esc(h3)}</pre>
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

  // ---- 03 일괄 주문 생성 ----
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

  // ---- 04 더빙 정렬 시트 ----
  const dlgRows = stats.dialogue
    .map((d) => `<tr><td><a href="#seg-${esc(d.segment)}">${esc(d.segment)}</a> #${d.cut}</td><td>${esc(n.char(d.speaker))}</td><td class="serif">${esc(d.line)}</td><td>${d.seconds}</td></tr>`)
    .join('\n');

  const gateList = `<ul class="gate">
  ${gates
    .map(
      // 당신이 통과하는 문에는 건너뛰기 지침과 자세한 내용이 포함된 "참조 레시피 없음"만 있습니다. 모든 문은 표시되고 조용하지 않습니다.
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
  <div class="kpi"><div class="l">${esc(t.kpi.time)}</div><div class="v">${esc(fmtMin(stats.totals.seconds))}</div><div class="d">${stats.totals.targetSeconds ? esc(t.kpi.timeSub(fmtMin(stats.totals.targetSeconds))) : ''}</div></div>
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

<p class="foot">${esc(t.colophon(params))}</p>
</div>

<div class="lightbox" id="lightbox"><img alt=""></div>

<script type="application/json" id="storyboard-data">${embedDoc(board)}</script>
<script>
const L = ${JSON.stringify({ copied: t.copied, failed: t.copyFailed, show: t.showSegs, hide: t.hideSegs })};

// 회차의 세그먼트 카드가 760px을 넘으면 접어서 표시한다.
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

// 콘티 이미지와 배치의 장소 이미지를 클릭하면 확대한다.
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

// 복사 버튼은 열린 탭의 프롬프트를 복사한다.
document.addEventListener('click', (e) => {
  const tab = e.target.closest('.ptab');
  if (!tab) return;
  const panel = tab.closest('.ppanel');
  const i = Number(tab.dataset.i);
  panel.querySelectorAll('.ptab').forEach((b, k) => b.classList.toggle('on', k === i));
  panel.querySelectorAll('.pp').forEach((pre, k) => pre.classList.toggle('on', k === i));
  panel.querySelector('.pp-h .copy').dataset.copy = panel.querySelectorAll('.pp')[i].textContent;
});

// 프롬프트 복사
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

// 보고서에 들어 있는 storyboard.json을 원본 그대로 내보낸다.
document.querySelector('.expo').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const url = URL.createObjectURL(
    new Blob([document.getElementById('storyboard-data').textContent], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: btn.dataset.name });
  a.click();
  // Safari의 다운로드가 끝나기 전에 Blob URL을 해제하지 않는다.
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
           [--lang ko|en]                  메시지 언어(기본 ko; 없으면 JSON 최상위 lang)
  checkup <sb.json> --script <script.json>    품질 게이트 ✓/✗ 만 출력, 미통과가 있으면 exit 1
          [--shots <카드 디렉터리>] [--lang]
  render <sb.json> --script <script.json>     보고서를 stdout 으로 렌더(기본 --md)
         [--html|--md] [--outline] [--art]
         [--frames <dir>]                     콘티 이미지 디렉터리, <dir>/<세그먼트 ID>/f<컷 순번>.png 를 찾음(기본 현재 디렉터리)
         [--images <dir>]                     장소 설정화 디렉터리, <dir>/<장소 slug>-sheet.png 를 찾음(기본 ./images)
                                              두 디렉터리 모두 아무 경로나 가능. 보고서의 이미지 경로는 「보고서를 현재 디렉터리에 쓴다」 기준
         [--lang ko|en]                    보고서 화면 언어(기본 ko; 없으면 JSON 최상위 lang 필드)
         [--shots <카드 디렉터리>]             보고서 「레시피」 열에 카드 이름과 권장 숏 사이즈／카메라 무빙과의 차이를 표시
         [--constraints <file>]               Seedance 전역 제약, 한 줄에 하나(자막 없음·다인원 쌍둥이 금지는 프로그램이 추가)
  export <sb.json> --script <script.json>     제작 패키지 내보내기, 세그먼트마다 폴더 하나
         [--protocol h3|seedance|higgsfield|handoff|common]
         [--episode 회차]                     내보낼 콘티의 회차
         [--resolution 해상도]                Higgsfield·Seedance 생성 해상도. 기본 720p
                                              h3(기본): <세그먼트 ID>/prompt.md + f1..fN.png, 루트에 manifest.json
                                              seedance: <세그먼트 ID>/seedance.md + 첨부, 루트에 seedance-manifest.json
                                              higgsfield 또는 handoff: 회차 대본·배역표·컷별 확인표, common: 대본과 콘티만 저장
         [--out .]                            출력 디렉터리
         [--frames <dir>]                     여기서 <세그먼트 ID>/f<컷 순번>.png 를 패키지로 복사. 없으면 패키지 안에 이미 있는 이미지만 인정
         [--images <dir>]                     Seedance 참조 이미지 경로용 설정화 디렉터리(기본 ./images), 찾으면 패키지로 복사
         [--outline] [--art] [--constraints]  이름과 전역 제약, render 와 같음
         [--lang ko]                       prompt.md / seedance.md 머리말 언어(기본 ko)
  stats                                       현재 디렉터리의 .gates.jsonl 을 읽어 가장 자주 울린 게이트와
                                              한 번도 안 울린 게이트를 집계(validate/checkup 이 자동으로 쌓음)
  slug <name>                                 작품명을 안전한 파일 이름으로

validate 와 checkup 은 실행할 때마다 게이트 결과를 현재 디렉터리의 .gates.jsonl 에 덧붙입니다.
수십 번 쌓인 뒤 stats 를 돌리면 모델이 가장 자주 어기는 규칙이 보입니다 — 그 규칙의 문구를 고칠 때입니다.
기록하지 않으려면 --no-log. 쓸 수 없으면 조용히 건너뛰며 검증 자체에는 영향이 없습니다.`;

function readJson(path) {
  const bytes = readFileSync(resolve(path));
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes));
}

function flag(rest, name, fallback = null) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
}

/*
 * --shots는 카드 카탈로그만 허용하고 내보낸 Shots.json은 허용하지 않습니다. 중간 제품은 필연적으로 드리프트됩니다.
 * 카드 .md가 유일한 소스입니다. 디렉토리에서 카드를 읽을 수 없으면 오류가 직접 보고됩니다. 오류는 발생하지만 적용되지 않습니다.
 * 아무것도 아닌 것보다 더 나쁩니다.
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
  // Seedance의 전역 제약: 한 줄에 한 줄, 줄 시작 부분에 번호를 매기는 것은 선택 사항입니다(프로그램에서 번호를 다시 매깁니다).
  const cons = flag(rest, '--constraints');
  const constraints = cons
    ? readFileSync(resolve(cons), 'utf8').split('\n').map((l) => l.trim().replace(/^\d+\s*[.、)）]\s*/, '')).filter(Boolean)
    : [];
  return {
    script: get('--script'), outline: get('--outline'), cast: get('--cast'), art: get('--art'),
    protocol: flag(rest, '--protocol'),
    recipes: shots ? loadShots(shots) : null,
    constraints,
  };
}

function episodeBoard(board, rest) {
  const requested = flag(rest, '--episode');
  if (!requested) return board;
  const episodes = board.episodes?.filter(ep => ep.ep === Number(requested));
  if (episodes?.length !== 1) throw new Error(`콘티에 ${requested}화가 없습니다. 제작할 회차를 확인하세요.`);
  return { ...board, episodes };
}

function keepPrevious(file, bytes) {
  const { dir, name, ext } = parse(resolve(file));
  const id = createHash('sha256').update(bytes).digest('hex').slice(0, 16);
  const previous = join(dir, `${name}.previous-${id}${ext}`);
  try { writeFileSync(previous, bytes, { flag: 'wx' }); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    if (!readFileSync(previous).equals(bytes)) throw new Error(`직접 편집한 이전 자료를 보관한 뒤 다시 실행하세요: ${previous}`);
  }
}

async function main(argv) {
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
    if (!path) throw new Error(`사용법: ${cmd} <storyboard.json> --script <script.json> [--outline] [--cast] [--lang ko|en]`);
    const board = episodeBoard(readJson(path), rest);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('대본 없는 콘티는 의미가 없습니다 — --script <script.json> 이 필요합니다');
    // 메시지 언어: --lang > JSON 최상위 lang > ko (게이트 판정에는 영향 없음)
    const langFlag = flag(rest, '--lang');
    if (langFlag) ctx.lang = langFlag;
    if (!ctx.outline && !ctx.cast) console.error('⚠️ --outline / --cast 가 없어 프롬프트 이름 검사를 건너뜁니다');

    // 게이트 결과는 .gates.jsonl에 추가됩니다. 유효성 검사와 점검이 모두 기억됩니다.
    // 이렇게 하면 '몇 번이나 달렸는지'의 분모가 완성됩니다.
    const logGates = (gates) => {
      if (rest.includes('--no-log')) return;
      try {
        const rows = gateLogEntries(gates, { doc: basename(path), at: new Date().toISOString() });
        if (rows.length) appendFileSync(GATE_LOG, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
      } catch { /* 쓸 수 없다면 잊어버리세요. 로그는 기본 프로세스를 차단할 수 없습니다.*/ }
    };

    if (cmd === 'checkup') {
      // 요약 줄과 레시피 안내의 화면 문구: --lang > JSON 최상위 lang > ko
      const T = tOf(ctx.lang ?? board?.lang);
      const gates = gateReport(board, ctx);
      logGates(gates);
      for (const g of gates) console.log(`${g.ok ? '✓' : '✗'} ${g.label}${g.detail ? ` — ${g.detail}` : ''}`);
      const failedN = gates.filter((g) => !g.ok).length;
      console.log(`\n${failedN ? `✗ ${T.gatesFail(failedN)}` : `✓ ${T.gatesPass}`}`);
      // 풍경/거울 움직임의 제안된 편차는 여기서만 언급되며 문에 들어가지 마십시오. 공식은 법적 규칙이 아니라 어휘입니다.
      // 그리고 옵션 마운트가 엄격해지면 아무도 이를 중단하지 않을 것입니다.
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
      console.error(`✗ 위반 ${problems.length}건:\n`);
      for (const x of problems) console.error('  ' + x);
      process.exit(1);
    }
    const st = computeStats(board, ctx.script);
    console.log(`✓ ${st.episodes.length}화 / ${st.totals.segments}세그먼트 / ${st.totals.cuts}컷 모두 검증 통과(총 ${st.totals.seconds}s${st.totals.targetSeconds ? ` / 목표 ${st.totals.targetSeconds}s` : ''} / 생성 배치 ${st.batches.length}개)`);
    return;
  }

  if (cmd === 'render') {
    const [path] = rest;
    if (!path) throw new Error('사용법: render <storyboard.json> --script <script.json> [--html|--md] [--lang ko|en] [--outline] [--art]');
    const board = episodeBoard(readJson(path), rest);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('대본 없는 콘티는 의미가 없습니다 — --script <script.json> 이 필요합니다');
    // 화면 언어: --lang > JSON 최상위 lang 필드 > 'ko'(뒤 두 단계는 렌더러가 처리)
    const langFlag = flag(rest, '--lang');
    if (langFlag) ctx.lang = langFlag;
    // 이미지를 어디에 넣을지 결정하는 것은 사용자의 몫입니다. src는 현재 디렉터리에 대한 상대 경로로 기록됩니다(보고서는 기본적으로 여기에 기록됩니다).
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
    if (!path) throw new Error('사용법: export <storyboard.json> --script <script.json> [--protocol h3|seedance|higgsfield|handoff|common] [--out h3] [--frames <dir>] [--images <dir>] [--lang ko]');
    const board = episodeBoard(readJson(path), rest);
    const ctx = loadCtx(rest);
    if (!ctx.script) throw new Error('대본 없는 콘티는 의미가 없습니다 — --script <script.json> 이 필요합니다');
    const dir = flag(rest, '--out', '.');
    const exportLang = flag(rest, '--lang');
    const protocol = flag(rest, '--protocol', 'h3');
    if (!['h3', 'seedance', 'higgsfield', 'handoff', 'common', 'flow'].includes(protocol)) throw new Error(`알 수 없는 내보내기 형식: ${protocol}`);
    if (['higgsfield', 'handoff', 'common', 'flow'].includes(protocol)) {
      const { handoffFiles } = await import('./handoff.mjs');
      const imagesDir = flag(rest, '--images', 'images');
      const pack = handoffFiles(board, ctx.script, {
        names: namer(ctx), ctx, dir, protocol, imagesDir,
        style: flag(rest, '--style'), resolution: flag(rest, '--resolution', '720p'),
        sheetExists: file => existsSync(resolve(imagesDir, file)),
      });
      if (pack.higgsfield) {
        const { publishHiggsfield } = await import('./higgsfield-files.mjs');
        const state = publishHiggsfield(resolve(dir, 'higgsfield'), pack.higgsfield, {
          choice: flag(rest, '--upload'), confirmation: flag(rest, '--confirm-upload'),
        });
        if (!state.upload) console.log(`기존 대본을 보존했습니다. 현재 콘티의 대본: ${state.current}`);
      }
      const sheet = pack.files[0];
      const previous = existsSync(sheet.path) ? readFileSync(sheet.path) : null;
      if (!previous || !previous.equals(Buffer.from(sheet.content))) {
        mkdirSync(resolve(sheet.path, '..'), { recursive: true });
        if (previous) keepPrevious(sheet.path, previous);
        writeFileSync(sheet.path, sheet.content);
      }
      console.log(`✓ 대본과 콘티 → ${resolve(sheet.path)}`);
      if (pack.higgsfield) console.log(`✓ Higgsfield에 올릴 대본·입력표·확인표 → ${resolve(dir, 'higgsfield')}/`);
      return;
    }
    // 스토리보드의 위치는 사용자가 지정합니다. --frames가 주어지면 발견된 스토리보드가 패키지에 복사되며 사용자는 이를 수동으로 먼저 넣을 필요가 없습니다.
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
    // 설정 이미지를 첨부할 Seedance 참조 이미지 경로: --images로 지정된 디렉터리에서 검색하여 발견되면 패키지에 복사합니다.
    const sheetsDir = resolve(flag(rest, '--images', 'images'));
    const pack = exportPack(board, ctx.script, {
      imageExists: (rel) => existsSync(resolve(rel)),
      sheetExists: (file) => existsSync(join(sheetsDir, file)),
      dir,
      protocol,
      names: namer(ctx),
      constraints: ctx.constraints,
      lang: exportLang,
      resolution: flag(rest, '--resolution', '720p'),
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
  main(process.argv.slice(2)).catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
