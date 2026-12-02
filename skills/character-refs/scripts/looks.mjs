// 그림 스타일 사전 설정 테이블입니다. 스타일 레이어는 "누가 그릴지"가 아니라 "어떻게 그리는지"(매체, 선, 조명, 배경)에만 관심이 있습니다. 외모와 의상은 캐릭터 레이어에 있습니다.
// 캐릭터 생성 시 전체 스냅샷이 의상(outfit.look)에 입력되며, 이후의 변경 사항은 기존 캐릭터에 영향을 주지 않습니다. 변경하고 싶다면 스타일을 다시 지정하면 전체 세트가 만료됩니다.
//
// 각 사전 설정:
//   id 자산에 기록된 안정적인 영어 ID
//   names    명령줄이 알아듣는 이름(한국어·영어·일본어 모두 가능, 대소문자 무시)
//   label    사람이 읽는 이름 { ko, en, ja }
//   중간 '사진'(사진: 캐릭터의 피부 레이어에 프롬프트 단어가 입력됨) | '그린'(그린: 모공 및 입자와 같은 사진 텍스처가 없음)
//   style / clean / neg 프롬프트 단어에 영어 철자 세 문단을 입력하세요.
//
// 새 프리셋 추가: 아래 형식에 따라 하나의 항목을 추가한 후 실제 모델로 네 번째 기어를 실행하고 사진을 본 다음 병합 - 테스트되지 않은 프리셋은 넣지 마십시오.

// 사실성(옵션 4): 사용자가 확인한 기준선(2026-09-26)입니다. 카메라, 조명, 매체에 대해 적어보세요. 피부가 얼마나 거친지는 캐릭터 특성이므로 여기에는 쓰지 않겠습니다──
// "홍조와 작은 잡티"를 균일하게 쓰면 19세 캐릭터가 아픈 것처럼 보입니다(실제 테스트). 사실적이라고 쓰지 마십시오. 사진을 CG 렌더링으로 가져갑니다.
const REALISTIC = {
  id: 'realistic-photo',
  names: ['realistic-photo', 'realistic', 'photo', '실사', '실사 사진', '사진', '実写'],
  label: { ko: '실사 사진', en: 'Realistic photo', ja: '写実写真' },
  medium: 'photo',
  style: 'A real photograph, not a render: shot on a full-frame digital camera with an 85mm portrait lens at f/5.6, natural true-to-life ' +
    "colors and white balance. Natural skin texture with the pores and fine lines the person's age calls for, a no-makeup look, " +
    'no retouching, no beauty filter. Real fabric with natural creases. Subtle film grain.',
  clean: 'White seamless paper backdrop lit to pure white. A soft directional key light from the front-left with a weaker fill, so the face ' +
    'and clothes have gentle natural shadows and volume. Exactly one person, empty hands, no props, no text, no watermark.',
  neg: 'CGI, 3D render, digital painting, illustration, anime, airbrushed skin, smooth plastic skin, waxy skin, doll face, ' +
    'beauty filter, overly symmetrical face, oversharpened, HDR, glossy, over-saturated, flat lighting, porcelain skin, big anime eyes',
};

// 애니메이션: 일본 TV 애니메이션의 캐릭터 디자인 질감. 모델 시트/턴어라운드를 작성하지 않으면 - 모델을 작성하면 한 그림에 여러 뷰가 그려지게 됩니다.
const ANIME = {
  id: 'anime',
  names: ['anime', 'cartoon', '애니', '애니메이션', '만화', '카툰', '二次元', 'アニメ'],
  label: { ko: '애니메이션', en: 'Anime', ja: 'アニメ' },
  medium: 'drawn',
  style: 'A clean 2D Japanese anime illustration, like official character art for a TV anime: crisp confident line art of even weight, ' +
    'cel shading with one soft shadow tone and a few sharp highlights, flat clean colors, anime-style eyes with clear highlights, ' +
    'a small simplified nose and mouth, hair drawn in smooth clumps with glossy highlight bands. Fabric folds drawn as simple lines.',
  clean: 'Plain pure white background, evenly lit, with at most a faint soft shadow under the feet. Exactly one character, empty hands, ' +
    'no props, no text, no watermark.',
  neg: 'photograph, photorealistic, realistic skin texture, pores, film grain, 3D render, CGI, semi-realistic, painterly, watercolor, ' +
    'sketch, rough lines, messy lines, heavy shading, gradient background, character sheet, multiple views, chibi, super deformed',
};

export const LOOKS = [REALISTIC, ANIME];
// 기본은 애니메이션(사용자 결정 2026-09-26). 실사는 --look 실사
export const DEFAULT_LOOK_ID = 'anime';

const norm = (s) => String(s ?? '').trim().toLowerCase();

/** 이름으로 프리셋 찾기(한국어·영어·일본어 모두 인식). 없으면 null. */
export function findLook(name) {
  const n = norm(name);
  return LOOKS.find((l) => l.id === n || l.names.some((x) => norm(x) === n)) ?? null;
}

/** 자산의 스냅샷을 작성합니다. 명령줄에서 사용된 이름을 제거하고 나머지는 그대로 둡니다.*/
export function lookSnapshot(preset) {
  const { names, ...rest } = preset;
  return structuredClone(rest);
}

export const DEFAULT_LOOK = lookSnapshot(findLook(DEFAULT_LOOK_ID));

/** 화풍 이름: 프리셋은 언어별로, 사용자 화풍은 자체 label(문자열 또는 {ko,en,…}). */
export function lookName(look, lang = 'ko') {
  const l = look?.label;
  if (!l) return look?.id ?? '';
  if (typeof l === 'string') return l;
  return l[lang] ?? l.en ?? l.ko ?? Object.values(l)[0] ?? look.id;
}

/** 사용자 화풍 파일의 문제 목록. */
export function lookProblems(look) {
  const p = [];
  for (const k of ['style', 'clean', 'neg']) if (!String(look?.[k] ?? '').trim()) p.push(`화풍 레이어에 ${k}가 없습니다`);
  if (look?.medium && !['photo', 'drawn'].includes(look.medium)) p.push('medium은 photo / drawn만 가능합니다');
  if (!/white/i.test(String(look?.clean ?? ''))) p.push('clean에 흰 배경(white background)을 써야 합니다. 검사 게이트가 배경 흰색 정도를 보고, 영상 모델도 깨끗한 참고 이미지가 필요합니다');
  return p;
}
