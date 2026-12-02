// 문자 참조 다이어그램의 결정론적 핵심: 보기 및 기어, 프롬프트 단어 조합, 입력 확인, 버전 및 만료, 체크 게이트.
// 모델은 호출되지 않습니다. 도면은 models.mjs에 있고 명령줄은 Character-refs.mjs에 있습니다.

import { createHash } from 'node:crypto';
import { decode, pngInfo, isPng, withText } from './png.mjs';
import { BUILTIN, LANG_RE, fmt, uiFor, uiMissing } from './i18n.mjs';
import { DEFAULT_LOOK } from './looks.mjs';

export { DEFAULT_LOOK };

/* ------------------------------------------------------------------ */
/* 뷰 및 기어*/
/* ------------------------------------------------------------------ */
/*
 * 사진 그룹에는 단 하나의 루트만 있습니다: 정면 전신(앵커), 순수 텍스트 기반 사진. 나머지 그림 각각은 기준점만 참조합니다.
 * (얼굴, 헤어, 넥라인의 자세한 사항은 정면 사진을 참고해주세요.) 서로를 지칭하지 않습니다——
 * 일관성은 "동일 모델"이 아닌 "동일 앵커 포인트"에서 나오므로 파생된 다이어그램이 모델을 변경할 수 있습니다.
 *
 * 재작업 없이 필요에 따라 기어를 늘릴 수 있습니다.
 *   1 정면 전신(앵커 포인트) 기본적으로 이 레벨만 사용 가능
 *   2 정면 헤드샷 + 90° 측면 + 후면 헤드샷이 가장 유용함(비디오 테스트에서 눈에 띄는 이점이 있는 유일한 헤드샷)
 *   3 4가지 세부사항 : 헤어/칼라/커프스/신발 등 실측을 통과한 모든 부분
 *   4 45° 헤드샷은 기본적으로 사용할 수 없습니다.
 */
export const VIEWS = {
  'front-full': { tier: 1, ratio: '2:3', kind: 'full', label: '정면 전신(앵커)', refs: [] },
  'face-front': { tier: 2, ratio: '4:5', kind: 'face', label: '정면 얼굴 클로즈업', refs: ['front-full'] },
  'side-full': { tier: 2, ratio: '2:3', kind: 'full', label: '측면 90°(오른쪽 향함)', refs: ['front-full'] },
  'back-full': { tier: 2, ratio: '2:3', kind: 'full', label: '뒷모습', refs: ['front-full'] },
  'face-45': { tier: 4, ratio: '4:5', kind: 'face', label: '45° 얼굴 클로즈업(왼쪽 향함)', refs: ['front-full'] },
};
export const ANCHOR = 'front-full';

export const DEFAULT_TIER = 2;
export const RATIOS = { '2:3': 2 / 3, '4:5': 4 / 5, '1:1': 1 };

/** 디테일 슬롯 : 기본 4개, 모두 2개의 테스트 캐릭터에 대한 실제 테스트를 통과한 파츠입니다.*/
export const DETAIL_SLOTS = {
  hair: { label: '머리 / 머리 장식', part: 'hair' },
  neck: { label: '옷깃', part: 'neck' },
  sleeve: { label: '소맷부리', part: 'body' },
  feet: { label: '신발', part: 'feet' },
};
/**
 * 커스텀 디테일이 있는 부품: 모델은 "무엇을 그릴지"만 작성하고 프레임은 스크립트에 의해 부품별로 추가됩니다(기본 슬롯과 동일).
 */
// 얼굴 없음: 정면 사진에서 얼굴의 특징(안경, 흉터, 점)이 선명하게 보입니다. Qwen은 실제로 3가지 쓰기 방법 × 2개의 씨앗을 측정하여 전체 사진에 모두 그려졌습니다.
export const DETAIL_PARTS = ['hair', 'neck', 'hands', 'waist', 'body', 'feet'];
export const MAX_DETAILS = 8;
/** 이러한 부분의 세부 사항은 참조용으로 얼굴 사진에 추가로 첨부됩니다(얼굴에 더 많은 픽셀이 있음). 나머지는 앵커 포인트일 뿐입니다.*/
const FACE_PARTS = new Set(['hair', 'face', 'neck']);

export function detailViews(outfit) {
  const out = {};
  for (const d of outfit?.details ?? []) {
    const part = d.slot === 'custom' ? d.part : DETAIL_SLOTS[d.slot]?.part;
    out[`detail-${d.slot === 'custom' ? d.id : d.slot}`] = {
      tier: 3, ratio: '1:1', kind: 'detail', part, detail: d, tested: d.slot !== 'custom',
      label: d.slot === 'custom' ? (human(d) || d.id) : DETAIL_SLOTS[d.slot].label,
      refs: FACE_PARTS.has(part) ? ['front-full', 'face-front'] : ['front-full'],
    };
  }
  return out;
}

export const allViews = (outfit) => ({ ...VIEWS, ...detailViews(outfit) });
export const viewsOfTier = (outfit, tier) => Object.entries(allViews(outfit)).filter(([, v]) => v.tier === tier).map(([k]) => k);

/* ------------------------------------------------------------------ */
/* 스타일 레이어(프로젝트에 의해 저장됨, 고정점이 해제되면 전체 스냅샷이 고정됨)*/
/* ------------------------------------------------------------------ */
// 기본 테이블은 Looks.mjs에 있습니다. 여기서는 기본값만 기본값으로 사용됩니다.
const BASE_NEG = 'text, watermark, border, multiple people, extra limbs, deformed hands, props, scenery, colored background, oversaturated colors';
const FACE_NEG = BASE_NEG + ', waist, torso, arms, hands, full body, legs, feet, wide shot, medium shot';

/* ------------------------------------------------------------------ */
/* 가젯*/
/* ------------------------------------------------------------------ */
export const CJK = /[㐀-鿿぀-ヿ가-힯]/;
export const sha256 = (x) => createHash('sha256').update(x).digest('hex');
const sentence = (s) => {
  const t = String(s ?? '').trim();
  return !t ? '' : /[.!?]$/.test(t) ? t : t + '.';
};
const clause = (s) => String(s ?? '').trim().replace(/[.。;；]+$/, '');
/** 문장 끝의 구두점과 시작 부분의 관사를 삭제하여 뒤에 같은/그녀가 올 수 있도록 합니다.*/
const bare = (s) => clause(s).replace(/^(a|an|the)\s+/i, '');
/** 문장 시작 부분에 대문자로 표시되는 일반 단어는 문장에 배치될 때 소문자여야 합니다(굵은 끈 하나 → 두꺼운 끈 하나). 고유명사(두 번째 글자도 대문자로 표기하는 약어 등)는 변경하면 안 됩니다.*/
const lowerFirst = (s) => { const t = clause(s); return /^(?:A\b|[A-Z][a-z])/.test(t) && !/^(I|Japanese|Korean)\b/.test(t) ? t[0].toLowerCase() + t.slice(1) : t; };
const en = (field) => clause(field?.en ?? field);

export const human = (field) => String(field?.text ?? '').trim();

export function pronouns(gender) {
  return gender === 'male' ? { s: 'he', o: 'him', p: 'his' } : { s: 'she', o: 'her', p: 'her' };
}
export function nounOf(age, gender) {
  const f = gender !== 'male';
  if (age >= 60) return f ? 'old woman' : 'old man';
  if (age < 30) return f ? 'young woman' : 'young man';
  return f ? 'woman' : 'man';
}

/** 기본적으로 피부는 나이를 기준으로 부여됩니다. 피부의 거칠기는 그림 스타일이 아니라 캐릭터의 속성입니다.*/
/** 기본 스킨은 연령에 따라 세 가지 레벨로 구분됩니다. 사람들이 읽을 수 있는 텍스트는 언어에 따라 복사 테이블(skinBand)에서 가져옵니다.*/
export const skinBand = (age) => (age < 25 ? 'young' : age < 50 ? 'adult' : 'old');
export function defaultSkin(age) {
  if (age < 25) return { en: 'Young skin with faint pores on the nose and cheeks and a slightly uneven natural tone, no makeup', ko: '젊은 피부, 콧방울과 볼에 옅은 모공, 자연스럽고 살짝 고르지 않은 피부톤, 민낯' };
  if (age < 50) return { en: 'Natural adult skin with visible pores and a slightly uneven tone', ko: '성인의 자연스러운 피부, 모공이 보이고 피부톤이 살짝 고르지 않음' };
  return { en: 'Aged, weathered skin with visible pores, age spots and wrinkles that follow the expression lines', ko: '나이 든 피부, 햇볕과 바람에 그을림, 검버섯, 표정 근육을 따라 난 주름' };
}

/** 뒷모습 기본 설명 : 뒷모습에서만 보이는 것 - 뒷머리, 옷 뒷굽, 힐.*/
export function defaultBackCue(c, outfit) {
  const { p } = pronouns(c.identity.gender);
  return {
    en: `the back of ${p} head with ${p} hair as seen from behind (${lowerFirst(en(c.hair))}), the back of ${p} ${bare(en(outfit.top))} and of ${p} ${bare(en(outfit.bottom))}, and ${p} heels`,
    ko: '뒤에서 본 머리 모양, 상의와 하의의 뒷면, 발뒤꿈치',
  };
}

/** 문자 + 모양 병합는 프롬프트 단어의 철자법에 실제로 관련된 레이어를 보여줍니다(재정의는 문자 레이어를 덮고 여기에 기본값이 추가됨).*/
export function resolveLayers(asset, outfitId = 'default') {
  const outfit = asset.outfits?.[outfitId];
  if (!outfit) throw new Error(`의상 ${outfitId}이(가) 없습니다`);
  const c = { ...asset.layers, ...(outfit.overrides ?? {}) };
  return {
    identity: c.identity, face: c.face, hair: c.hair, build: c.build ?? null,
    skin: c.skin ?? { ...defaultSkin(c.identity.age), source: 'default', auto: 'skin' },
    top: outfit.top, bottom: outfit.bottom, details: outfit.details ?? [],
    backCue: outfit.backCue ?? c.backCue ?? { ...defaultBackCue(c, outfit), source: 'default', auto: 'back' },
  };
}

/** 텍스트 레이어 지문: 도면에 참여하는 영문자만 계산됩니다. 바꿔도 같은 텍스트의 사진은 낡아지더라구요.*/
/**
 * 특정 사진의 텍스트 지문: 인물에 대한 설명(신원, 얼굴, 머리카락, 체형, 피부, 상하의 옷, 등) + 사진 자체의 세부 정보입니다.
 * 세부 사항은 "어떤 클로즈업를 촬영할지"만 결정하며 다른 보기에는 포함되지 않습니다. 세부 사항을 추가하면 사진이 하나만 더 생성되고 전체 세트가 만료되지 않습니다.
 * 특정 세부 사항의 텍스트를 변경하면 해당 세부 사진만 만료됩니다. 캐릭터 자체의 외형을 변경하려면 외형 및 의상 필드를 변경하세요.
 */
export function viewLayersHash(L, spec) {
  const base = [L.identity.age, L.identity.gender, en(L.identity), en(L.face), en(L.hair), en(L.build), en(L.skin),
    en(L.top), en(L.bottom), en(L.backCue)];
  const d = spec?.detail;
  return sha256(JSON.stringify(d ? [...base, [d.slot, d.id ?? null, d.part ?? null, en(d)]] : base)).slice(0, 16);
}

// 매체는 그릴 때만 계산되며 이전 자산의 지문(중간 필드가 없는 실제)은 변경되지 않고 유지됩니다.
export const lookHash = (look) => sha256(JSON.stringify([look.style, look.clean, look.neg, ...(look.medium === 'drawn' ? ['drawn'] : [])])).slice(0, 16);

/* ------------------------------------------------------------------ */
/* 프롬프트 단어*/
/* ------------------------------------------------------------------ */
/*
 * 실제 테스트를 그대로 통과한 작성 방법을 따르십시오(Qwen의 두 문자 × 여러 시드가 표준을 충족했으며 동일한 세트가 GPT에서도 실행되었습니다).
 *  - 첫 번째 문장에서 명확하게 요구하는 경우에만 모델의 구성을 변경하십시오. 얼굴 사진은 "머리와 어깨를 극단적으로 클로즈업한 확대"여야 합니다.
 *    인물 사진, 여권 사진 액자”를 입력하고 정량화 가능한 액자를 적습니다(머리 윗부분은 윗부분에 붙어 있고, 턱은 중앙에 있고 아랫 부분은 쇄골에 잘립니다).
 *  - 후면의 "카메라를 180도 회전합니다..." + 후면에서만 볼 수 있는 기능을 사용하세요.
 *  - 상세 사진의 첫 번째 문장은 "...의 극단적인 클로즈업으로 확대..."입니다. 일관성을 위해 한 문장만 작성하고 **의상 전체를 나열하지는 않습니다**——
 *    전체 세트가 나열된 후 모델은 사람 전체를 그렸습니다(1차 세부 도면 8/8이 실패한 이유).
 */
export function buildPrompt(asset, outfitId, viewId, lookArg = null) {
  const outfit = asset.outfits[outfitId];
  const look = lookArg ?? outfit.look ?? DEFAULT_LOOK;   // 공유하고 싶지 않다면 이 룩을 사용하여 자신의 그림 스타일을 스냅샷으로 찍어보세요.
  const L = resolveLayers(asset, outfitId);
  const v = allViews(outfit)[viewId];
  if (!v) throw new Error(`뷰 ${viewId}이(가) 없습니다(사용 가능: ${Object.keys(allViews(outfit)).join(' / ')})`);
  const { s, o, p } = pronouns(L.identity.gender);
  const who = `this same ${nounOf(L.identity.age, L.identity.gender)}`;
  const S = s[0].toUpperCase() + s.slice(1);
  const details = L.details.map((d) => en(d));
  // 그림 스타일(애니메이션 등)은 피부층을 설명하지 않습니다. 모공, 주근깨와 같은 사진 질감이 그림을 더욱 사실적으로 만들어줍니다.
  const drawn = look.medium === 'drawn';
  const look_ = [sentence(en(L.identity)), sentence(en(L.face)), sentence(en(L.hair)), L.build ? sentence(en(L.build)) : '',
    sentence(`${S} wears ${en(L.top)}; ${en(L.bottom)}`), ...details.map(sentence), drawn ? '' : sentence(en(L.skin))].filter(Boolean).join(' ');
  // 일관성 목록은 짧고 뷰(실제 측정)에 따라 계층화되어야 합니다. 얼굴 사진에서는 얼굴, 머리카락, 상의만 유지입니다. 하의와 신발을 작성한 후 모델을 축소하여 카메라를 그립니다.
  // 세부 사항은 앵커 포인트에 한 번만 기록됩니다. 파생된 다이어그램은 앵커 포인트에서 볼 수 있으며 반복되지 않습니다(열이 너무 많으면 카메라도 본문 전체에 전달됩니다).
  const same = (x) => `the same ${bare(en(x))}`;
  const keepList = (items) => `Keep ${o} exactly the same person as in the reference image: ${items.join(', ')}. ${look.style} ${look.clean}`;
  const keepFace = keepList(['same face, eyes and eyebrows', lowerFirst(en(L.hair)), same(L.top)]);
  const keep = keepList(['same face, eyes and eyebrows', lowerFirst(en(L.hair)), same(L.top), same(L.bottom)]);
  const tight = `Framing: the top of ${p} head is just below the top edge of the image, ${p} chin sits at the vertical middle of the image, ` +
    `and the bottom edge of the image cuts across ${p} collarbones.`;
  const reframe = `Framing reminder: the bottom edge of the image cuts across ${p} collarbones, so ${p} arms, sleeves and cuffs are out of frame.`;
  const neg = BASE_NEG + ', ' + look.neg;
  const faceNeg = FACE_NEG + ', ' + look.neg;

  let text, negative;
  switch (viewId) {
    case 'front-full':
      // 앞면은 기하학으로 작성해야 합니다. 카메라를 향하면 애니메이션 스타일은 "공식 캐릭터 그림" 규칙에 따라 약간 옆으로 그려집니다.
      // 파생된 다이어그램은 앵커 포인트에 따라 변경되며, 얼굴 사진도 옆으로 회전됩니다(실측).
      text = `Full-body front view: ${s} stands straight and faces the camera squarely, shoulders, hips and feet square to the camera, ` +
        `${p} face pointing straight at the camera with ${p} nose on the vertical centre line of ${p} face and both ears equally visible, ` +
        `arms relaxed at ${p} sides, the whole figure from head to feet visible and centered, with margin above the head and below the feet. ` +
        `${look_} ${look.style} ${look.clean}`;
      negative = neg + ', cropped feet, cropped head, three-quarter view, turned body, head turned to the side, contrapposto, dynamic pose';
      break;
    case 'face-front':
      // 프레이밍은 앞에 있고, 지오메트리는 뒤에 있으며, 프레이밍은 마지막에 반복됩니다. 앞면의 기하학적 설명을 너무 길게 쓰면 처음의 "확대"가 희석되고 카메라가 반신으로 후퇴합니다(실제 측정).
      text = `Zoom in to an extreme close-up head-and-shoulders portrait, passport-photo framing, of ${who} facing the camera squarely. ` +
        `${tight} ${S} faces straight at the camera: ${p} nose is on the vertical centre line of the image and both ears are equally visible. ` +
        `${keepFace} ${reframe}`;
      negative = faceNeg + ', three-quarter view, head turned to the side, profile, tilted head';
      break;
    case 'face-45':
      text = `Zoom in to an extreme close-up head-and-shoulders portrait, passport-photo framing, of ${who}, and turn ${p} head and ` +
        `shoulders about 45 degrees toward the left side of the image: a three-quarter view with ${p} nose pointing toward the left edge ` +
        `of the image, ${p} left ear visible and ${p} right ear hidden. ${tight} ${keepFace}`;
      negative = faceNeg + ', frontal face, looking at camera, symmetrical face';
      break;
    case 'side-full':
      text = `Full-body side profile of ${who}: ${p} whole body and ${p} head both face the right edge of the image, looking straight ` +
        `ahead to the right, not at the camera. Only the right side of ${p} face is visible. Head to feet in frame. ${keep}`;
      negative = neg + ', looking at camera, front view, three-quarter view, both eyes visible, cropped feet';
      break;
    case 'back-full':
      text = `Rotate the camera 180 degrees around ${o}: a full-body back view. ${S} stands with ${p} back to the camera and ${p} face is ` +
        `completely hidden. We see ${en(L.backCue)}. Head to feet in frame. ${keep}`;
      negative = neg + ', face, eyes, nose, front view, buttons, pockets, looking at camera';
      break;
    default: {
      const d = v.detail;
      const age = L.identity.age;
      const skin = `Any visible skin is the skin of a ${age}-year-old.`;
      const byKey = {
        hair: `Zoom in to an extreme close-up ${drawn ? 'view' : 'macro photo'} of only ${en(d)}. It fills the entire frame and ${p} face is not visible; individual hair strands and fine texture are sharp.`,
        neck: `Zoom in to an extreme close-up of only ${p} neckline: ${en(d)} fill the entire frame. The frame is cropped below ${p} chin, so ${p} face is not visible. ${skin}`,
        sleeve: `Zoom in to an extreme close-up of only one sleeve cuff at the wrist: ${en(d)}. The cuff fills the entire frame; no face and no full body. ${skin}`,
        feet: `Zoom in to an extreme close-up of only ${p} feet and ankles: ${en(d)}, on a plain white floor. Only the feet and ankles are visible; no face and no upper body. ${skin}`,
        // 다음은 커스텀 파트의 프레이밍입니다. (테스트되지 않은 작성 방법도 "첫 번째 문장에 이 부분만 쓰고, 화면 테두리를 선명하게 쓴다"도 적용됩니다.)
        hands: `Zoom in to an extreme close-up of only ${p} hand: ${en(d)}. The hand fills the entire frame; no face and no full body. ${skin}`,
        waist: `Zoom in to an extreme close-up of only ${p} waist: ${en(d)}. It fills the entire frame; no face, no head and no legs.`,
        body: `Zoom in to an extreme close-up of only ${en(d)}. It fills the entire frame; no face and no full body. ${skin}`,
      };
      // 기본 슬롯은 슬롯을 기반으로 합니다. 맞춤형 제품은 부품을 기반으로 합니다. 이전 입력에서는 전체 문장(확대부터 시작)을 작성하고 그대로 사용했습니다.
      const legacy = d.slot === 'custom' && /^Zoom in to /.test(String(d.en ?? ''));
      const frame = legacy ? sentence(en(d)) : byKey[d.slot === 'custom' ? d.part : d.slot];
      const two = v.refs.length > 1;
      text = `${frame} Same person, same clothing and materials as in the reference image${two ? 's' : ''}. ${look.style} ` +
        'Plain white background wherever any background shows. No text, no watermark.';
      negative = neg + (v.part === 'face' ? ', full body, wide shot, whole face' : ', face, head, portrait, full body, standing figure, wide shot, medium shot');
    }
  }
  return { view: viewId, text, negative, ratio: v.ratio, refs: v.refs };
}

/* ------------------------------------------------------------------ */
/* 일회성 입력 : 모델 분류 완료 → 여기에서 확인 → 확인 양식*/
/* ------------------------------------------------------------------ */
export const SOURCES = { stated: '원문', inferred: '추론', default: '기본값' };
const STYLE_WORDS = /\b(photo-?realistic|hyper-?realistic|anime|manga|cartoon|illustration|3d render|oil painting|watercolou?r|ghibli|cinematic|film still)\b/i;

export function intakeProblems(x) {
  const p = [];
  const need = (f, label) => {
    if (!f || typeof f !== 'object') { p.push(`${label}이(가) 없습니다`); return; }
    if (!String(f.en ?? '').trim()) p.push(`${label}에 영어(en)가 없습니다. 이미지 생성은 영어로 합니다`);
    if (!human(f)) p.push(`${label}에 사람이 읽는 설명(text, lang에 지정한 언어)이 없습니다. 확인표와 리포트에 씁니다`);
    if (f.source && !SOURCES[f.source]) p.push(`${label}의 source는 ${Object.keys(SOURCES).join(' / ')}만 가능합니다`);
    if (CJK.test(String(f.en ?? ''))) p.push(`${label}의 영어에 한중일(CJK) 문자가 섞여 있습니다`);
    if (STYLE_WORDS.test(String(f.en ?? ''))) p.push(`${label}에 화풍 단어(${String(f.en).match(STYLE_WORDS)[0]})가 있습니다. 화풍은 프로젝트 화풍 레이어가 일괄로 붙이므로 캐릭터 설명에는 쓰지 않습니다`);
    if (x?.name && String(f.en ?? '').includes(x.name)) p.push(`${label}의 영어에 캐릭터 이름이 들어 있습니다. 이미지 프롬프트에는 인물 이름을 쓰지 않습니다`);
    if (/\((inferred|추론|추정)\)/i.test(String(f.en ?? ''))) p.push(`${label}의 영어에 추론 표시가 있습니다. 표시는 확인표에만 넣습니다. 프롬프트에 쓰면 그림에 그려집니다`);
  };
  if (!String(x?.name ?? '').trim()) p.push('name(캐릭터 이름)이 없습니다');
  const lang = x?.lang ?? 'ko';
  if (!LANG_RE.test(String(lang))) p.push(`lang에는 언어 코드(ko / en / ja / fr …)를 써야 합니다. 현재 값: ${lang}`);
  else if (!BUILTIN.includes(lang)) {
    const miss = uiMissing(x?.ui);
    if (miss.length) p.push(`lang ${lang}은(는) 내장 언어(${BUILTIN.join(' / ')})가 아니므로 완전한 ui가 필요합니다(ui-template ${lang}을 실행해 번역한 뒤 ui 필드에 넣기). ${miss.length}개 항목이 빠짐, 예: ${miss.slice(0, 3).join(', ')}`);
  }
  const id = x?.identity;
  need(id, 'identity(신원)');
  if (id) {
    if (!Number.isInteger(id.age) || id.age < 1 || id.age > 110) p.push('identity.age는 정수(만 나이)여야 합니다');
    if (!['female', 'male'].includes(id.gender)) p.push('identity.gender는 female / male만 가능합니다');
    if (id.source === 'default') p.push('신원(나이, 성별, 시대)은 기본값을 쓸 수 없습니다. 추론이 안 되면 사용자에게 물어보세요. 이 셋이 틀리면 세트 전체가 틀립니다');
  }
  need(x?.face, 'face(얼굴)');
  need(x?.hair, 'hair(헤어스타일)');
  for (const k of ['build', 'skin', 'backCue']) if (x?.[k]) need(x[k], k);
  const o = x?.outfit;
  if (!o) p.push('outfit(의상)이 없습니다');
  else {
    need(o.top, 'outfit.top(상의)');
    need(o.bottom, 'outfit.bottom(하의)');
    const seen = new Set();
    if ((o.details ?? []).length > MAX_DETAILS) p.push(`세부는 최대 ${MAX_DETAILS}개입니다(현재 ${o.details.length}개). 이 캐릭터를 가장 잘 알아볼 수 있는 것만 고르세요`);
    for (const [i, d] of (o.details ?? []).entries()) {
      const label = `outfit.details[${i}]`;
      if (d.slot !== 'custom' && !DETAIL_SLOTS[d.slot]) p.push(`${label}의 slot은 ${Object.keys(DETAIL_SLOTS).join(' / ')} / custom만 가능합니다`);
      const key = d.slot === 'custom' ? `custom:${d.id}` : d.slot;
      if (seen.has(key)) p.push(`${label}의 슬롯 ${key}이(가) 중복됩니다`);
      seen.add(key);
      if (d.slot === 'custom') {
        if (!/^[a-z0-9-]+$/.test(String(d.id ?? ''))) p.push(`${label} 사용자 세부에는 id(영문 소문자, 숫자, 하이픈)가 있어야 합니다`);
        if (d.part === 'face') p.push(`${label} 얼굴의 특징(안경, 흉터, 점)은 세부 컷을 따로 뽑지 않습니다. 정면 얼굴 클로즈업에서 이미 잘 보이고, Qwen 실측에서도 얼굴 전체 클로즈업으로만 그려졌습니다. face 필드에 쓰면 충분합니다`);
        else if (!DETAIL_PARTS.includes(d.part)) p.push(`${label} 사용자 세부에는 part를 써야 합니다: ${DETAIL_PARTS.join(' / ')}`);
        if (DETAIL_SLOTS[d.id]) p.push(`${label}의 id는 기본 슬롯과 같은 이름일 수 없습니다(${d.id})`);
      }
      const e = String(d.en ?? '');
      if (!/^Zoom in to /.test(e) && /\b(close-?up|zoom|macro|extreme)\b/i.test(e)) p.push(`${label}에는 부위 자체만 쓰고 close-up / zoom 같은 구도 단어는 쓰지 않습니다. 구도는 스크립트가 부위에 맞춰 붙입니다`);
      need(d, label);
    }
  }
  return p;
}

/** 터미널 표시 너비: 중국어, 일본어, 한국어 및 전자 문자는 2칸으로 계산되고 나머지(° 포함)는 1칸으로 계산됩니다.*/
export const displayWidth = (s) => [...s].reduce((n, ch) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]/.test(ch) ? 2 : 1), 0);
export const padDisplay = (s, w) => s + ' '.repeat(Math.max(0, w - displayWidth(s)));

/** 확인 양식: 다른 사람에게 보여주고, lang을 눌러 종료하고, 각 항목의 출처를 표시하세요. 기본값도 "기본값"으로 표시되어 나열됩니다.*/
export function confirmTable(x) {
  const ui = uiFor(x.lang ?? 'ko', x.ui);
  const tag = (f) => (f?.source && f.source !== 'stated' ? `  〔${ui.sources[f.source]}〕` : '') + (f?.slot === 'custom' ? `  〔${ui.untested}〕` : '');
  const id = x.identity;
  const skin = x.skin ?? { text: ui.defaultSkin[skinBand(id.age)], source: 'default' };
  const back = x.backCue ?? { text: ui.defaultBack, source: 'default' };
  const F = ui.fields;
  const rows = [
    [F.identity, fmt(ui.identityLine, { text: human(id), age: id.age, gender: ui[id.gender] ?? id.gender }), id],
    [F.face, human(x.face), x.face], [F.hair, human(x.hair), x.hair],
    ...(x.build ? [[F.build, human(x.build), x.build]] : []),
    [F.top, human(x.outfit.top), x.outfit.top], [F.bottom, human(x.outfit.bottom), x.outfit.bottom],
    [F.skin, human(skin), skin], [F.backCue, human(back), back],
    ...(x.outfit.details ?? []).map((d) => [fmt(F.detail, { x: d.slot === 'custom' ? d.id : ui.slots[d.slot] }), human(d), d]),
  ];
  const w = Math.max(...rows.map(([k]) => displayWidth(k)));
  return [fmt(ui.confirmTitle, { name: x.name, outfit: x.outfit.label ?? ui.outfitDefault }),
    ...rows.map(([k, v, f]) => `  ${padDisplay(k, w)}  ${v}${tag(f)}`)].join('\n');
}

/** 검증된 입력을 통해 캐릭터 자산을 구축합니다.*/
export function assetFromIntake(intake, look = DEFAULT_LOOK) {
  const x = structuredClone(intake);   // 자산은 입력과 동일한 개체를 공유하지 않습니다. 자산을 변경해도 입력은 변경되지 않습니다.
  look = structuredClone(look);
  const id = x.outfit.id ?? 'default';
  const layers = { identity: x.identity, face: x.face, hair: x.hair };
  for (const k of ['build', 'skin', 'backCue']) if (x[k]) layers[k] = x[k];
  return {
    name: x.name,
    ...(x.source ? { source: x.source } : {}),
    lang: x.lang ?? 'ko',                   // 확인서 및 보고서의 언어 프롬프트 단어는 항상 영어로 되어 있습니다.
    ...(x.ui ? { ui: x.ui } : {}),          // 내장되지 않은 언어에 대한 자체 번역 사본
    layers,
    outfits: {
      [id]: {
        label: x.outfit.label ?? uiFor(x.lang ?? 'ko', x.ui).outfitDefault,
        top: x.outfit.top, bottom: x.outfit.bottom, details: x.outfit.details ?? [],
        overrides: x.outfit.overrides ?? {},
        look: { ...look },                  // 그림 스타일 스냅샷: 프로젝트에서 그림 스타일을 변경한 후에도 이 그림 세트는 영향을 받지 않습니다.
        views: {},
        upgrades: [],
      },
    },
  };
}

/* ------------------------------------------------------------------ */
/* 버전 및 만료*/
/* ------------------------------------------------------------------ */
/*
 * 만료 후에는 마크가 저장되지 않으며 매번 계산됩니다. 이 사진에 기록된 "텍스트 지문, 스타일 지문, 참조 이미지 버전 및 파일 지문"을 확인하세요.
 * 지금과 일치하는가? 그래서——
 *   Repop 앵커 → 다른 모든 앵커는 만료됩니다(해당 참조는 이전 앵커를 가리킴).
 *   머그샷 재발급 → 머그샷의 상세정보만 만료됩니다.
 *   텍스트 설명 변경 → 모두 만료됨(앵커도 포함)
 * 만료된 항목은 표시만 되며 삭제되지는 않습니다. 다시 업데이트할지 여부를 결정하는 것은 개인에게 달려 있습니다.
 */
export const current = (outfit, viewId) => {
  const v = outfit.views?.[viewId];
  return v ? v.versions.find((x) => x.v === v.current) ?? null : null;
};

/** 만료 이유(구조화, 언어별로 번역된 보고서): {코드: 레이어 | 봐 | 심판 누락 | 참조 변경됨, 보기?, v?}*/
export function staleCodes(asset, outfitId, viewId) {
  const outfit = asset.outfits[outfitId];
  const cur = current(outfit, viewId);
  if (!cur) return [];
  const why = [];
  const L = resolveLayers(asset, outfitId);
  if (cur.layersHash !== viewLayersHash(L, allViews(outfit)[viewId])) why.push({ code: 'layers' });
  if (cur.lookHash !== lookHash(outfit.look)) why.push({ code: 'look' });
  for (const r of cur.refs ?? []) {
    const now = current(outfit, r.view);
    if (!now) why.push({ code: 'ref-missing', view: r.view });
    else if (now.v !== r.v || now.sha256 !== r.sha256) why.push({ code: 'ref-changed', view: r.view, v: now.v });
  }
  return why;
}
const STALE_KEY = { layers: 'layers', look: 'look', 'ref-missing': 'refMissing', 'ref-changed': 'refChanged' };
export const staleText = (c, ui) => fmt(ui.stale[STALE_KEY[c.code]], c);


export const staleReasons = (asset, outfitId, viewId, ui = uiFor('ko')) => staleCodes(asset, outfitId, viewId).map((c) => staleText(c, ui));

/** 앵커를 파생하는 데 사용할 수 있는지 여부: 확인(true) 또는 자동으로 확인('auto')되고 만료되지 않도록 구성됩니다.*/
export function anchorUsable(asset, outfitId) {
  const a = current(asset.outfits[outfitId], ANCHOR);
  if (!a) return { ok: false, why: '아직 앵커(정면 전신)가 없습니다. 먼저 1단계를 뽑으세요' };
  if (!a.confirmed) return { ok: false, why: '앵커가 아직 확인되지 않았습니다. 이미지를 본 뒤 confirm을 실행하세요. 매번 확인하기 싫다면 설정에서 confirmAnchor를 끄세요' };
  const s = staleReasons(asset, outfitId, ANCHOR);
  if (s.length) return { ok: false, why: `앵커가 만료됨: ${s.join('; ')}. 먼저 앵커를 다시 뽑으세요` };
  return { ok: true };
}

/**
 * 사진에 어떤 참조 사진을 첨부해야 하는지 분석하세요. 모델에 상관없이 항상 "현재 유효한" 버전을 선택하세요.
 * 머그샷이 분실되거나 만료된 경우, 앵커 포인트로만 반환되며 차단되지 않습니다. 누락된 것은 기록에서 확인할 수 있습니다.
 */
export function resolveRefs(asset, outfitId, prompt) {
  const outfit = asset.outfits[outfitId];
  const refs = [];
  const notes = [];
  for (const rv of prompt.refs) {
    const cur = current(outfit, rv);
    if (!cur || staleReasons(asset, outfitId, rv).length) {
      if (rv === ANCHOR) throw new Error('앵커를 쓸 수 없습니다');
      notes.push(`${rv}이(가) 없거나 만료되어 이 이미지는 앵커만 참고함`);
      continue;
    }
    refs.push({ view: rv, v: cur.v, sha256: cur.sha256, file: cur.file });
  }
  return { refs, notes };
}

/* ------------------------------------------------------------------ */
/* 게이트 확인(모든 코드 판정)*/
/* ------------------------------------------------------------------ */
// 세 가지 비디오 모델(H3/Wan/Seedance)의 참조 이미지 요구 사항 교차점: 단면 300–5760, 화면비 0.4–2.5, ≤ 20MB
export const LIMITS = { minSide: 300, maxSide: 5760, minRatio: 0.4, maxRatio: 2.5, maxBytes: 20 * 2 ** 20, ratioTol: 0.02, white: 0.95 };

function borderWhite(img, upperOnly) {
  const { width: w, height: h, bpp, px } = img;
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  let white = 0, n = 0;
  for (let y = 0; y < (upperOnly ? h / 2 : h); y++) {
    for (let x = 0; x < w; x++) {
      if (x >= band && x < w - band && y >= band && y < h - band) continue;
      const i = (y * w + x) * bpp;
      n++;
      const g = bpp < 3;
      const transparent = (bpp === 2 || bpp === 4) && px[i + bpp - 1] < 128;   // 투명한 가장자리는 흰색으로 계산됩니다(주문하기 전에도 흰색임).
      if (transparent || (px[i] >= 235 && (g || (px[i + 1] >= 235 && px[i + 2] >= 235)))) white++;
    }
  }
  return white / n;
}

/**
 * @returns [{id, label, ok,detail}] - 건너뛴 문도 나열되고 이유가 명시되어 있으며 침묵하지 않습니다.
 */
export function gates(buf, ratio, kind) {
  const out = [];
  const add = (id, label, ok, detail = '') => out.push({ id, label, ok, detail });
  if (!isPng(buf)) {
    add('format', 'PNG 파일', false, 'PNG가 아니어서 크기와 배경을 검사할 수 없음');
    return out;
  }
  const { width: w, height: h } = pngInfo(buf);
  const r = w / h;
  add('size', `한 변 ${LIMITS.minSide}–${LIMITS.maxSide}픽셀`, Math.min(w, h) >= LIMITS.minSide && Math.max(w, h) <= LIMITS.maxSide, `${w}×${h}`);
  add('ratio-range', `가로세로비 ${LIMITS.minRatio}–${LIMITS.maxRatio}`, r >= LIMITS.minRatio && r <= LIMITS.maxRatio, r.toFixed(3));
  add('ratio-target', `비율 ${ratio}`, Math.abs(r - RATIOS[ratio]) <= LIMITS.ratioTol, r.toFixed(3));
  add('bytes', '파일 ≤ 20MB', buf.length <= LIMITS.maxBytes, `${(buf.length / 2 ** 20).toFixed(1)}MB`);
  if (kind === 'detail') {
    add('white', '배경이 충분히 흰색', true, '세부 컷은 화면 대부분이 옷이라 배경을 검사하지 않음(건너뜀)');
  } else {
    const img = decode(buf);
    if (!img) add('white', '배경이 충분히 흰색', true, '8비트 PNG가 아니어서 픽셀을 풀 수 없음(건너뜀)');
    else {
      const wr = borderWhite(img, kind === 'face');
      add('white', kind === 'face' ? '윗변과 양옆 위쪽 절반이 충분히 흰색' : '네 가장자리가 충분히 흰색', wr >= LIMITS.white, `${Math.round(wr * 100)}% 흰색에 가까움`);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Fall One 레이아웃(실제 도면 및 자체 테스트와 공유)*/
/* ------------------------------------------------------------------ */
/**
 * 새로 생성된 사진을 이 보기의 새 버전으로 표시합니다. iTXt 로고를 표시하고, 지문을 계산하고, 문을 실행하고, 참조 사진의 버전과 지문을 기록합니다.
 * 이전 버전은 삭제되지 않습니다. 다시 편집하면 버전이 하나 더 늘어날 뿐입니다. 되돌리려면 현재 상태를 되돌리면 됩니다.
 * @param verifyMode 앵커에만 해당: 'wait'(누군가 확인을 기다림) | 'auto'(확인하지 않도록 구성됨)
 * @returns {{version, buf}} buf는 표시되어 디스크에 기록되어야 하는 바이트입니다.
 */
export function recordVersion(asset, oid, view, { buf, model, seed = null, prompt, refs = [], notes = [], confirmMode = 'wait', now = new Date() }) {
  const outfit = asset.outfits[oid];
  const spec = allViews(outfit)[view];
  const slot = (outfit.views[view] ??= { current: 0, versions: [] });
  const v = Math.max(0, ...slot.versions.map((x) => x.v)) + 1;
  const id = `${asset.name}/${oid}/${view}/v${v}`;
  const out = isPng(buf) ? withText(buf, { 'shuohao:id': id, 'shuohao:model': model, 'shuohao:refs': refs.map((r) => `${r.view}/v${r.v}`).join(',') }) : buf;
  const g = gates(out, spec.ratio, spec.kind);
  const version = {
    v, id, file: `${oid}/${view}.v${v}.png`, sha256: sha256(out), model, seed,
    prompt: prompt.text, negative: prompt.negative,
    refs: refs.map(({ view: rv, v: rvv, sha256: rs }) => ({ view: rv, v: rvv, sha256: rs })), notes,
    layersHash: viewLayersHash(resolveLayers(asset, oid), spec), lookHash: lookHash(outfit.look),
    gates: g, createdAt: now.toISOString(),
    // 자동 확인을 구성하면 문을 통과한 앵커 포인트만 해제됩니다. 문을 통과하지 않은 앵커 포인트는 확인하거나 다시 나가기 전에 누군가가 확인해야 합니다.
    ...(view === ANCHOR ? { confirmed: confirmMode === 'auto' && g.every((x) => x.ok) ? 'auto' : false } : {}),
  };
  slot.versions.push(version);
  slot.current = v;
  return { version, buf: out };
}
