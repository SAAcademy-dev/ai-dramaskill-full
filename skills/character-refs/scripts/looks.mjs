// 画风预设表。画风层只管「怎么画」（介质、线条、光、背景），不管「画谁」——长相、服装在角色层。
// 建角色时整份快照进造型（outfit.look），之后改这里不影响已有角色；要换就 restyle，换完全组标过期。
//
// 每个预设：
//   id       稳定的英文 id，写进资产
//   names    명령줄이 알아듣는 이름(한중영일 모두 가능, 대소문자 무시)
//   label    사람이 읽는 이름 { ko, zh, en, ja }
//   medium   'photo'（照片：角色的皮肤层进提示词）| 'drawn'（画出来的：不写毛孔、颗粒这类照片质感）
//   style / clean / neg   拼进提示词的三段英文
//
// 加新预设：照下面的格式加一项，再用真模型把四档跑一遍、看过图再合并——没实测过的预设不要放进来。

// 写实（方案四）：用户确认过的基线（2026-09-26）。只写相机、光、介质；皮肤粗糙到什么程度是角色属性，不写在这里——
// 统一写「泛红、小瑕疵」会把 19 岁的角色画成病容（实测）。不写 photorealistic：它会把画面往 CG 渲染带。
const REALISTIC = {
  id: 'realistic-photo',
  names: ['realistic-photo', 'realistic', 'photo', '실사', '실사 사진', '사진', '写实', '写实照片', '真人', '実写'],
  label: { ko: '실사 사진', zh: '写实照片', en: 'Realistic photo', ja: '写実写真' },
  medium: 'photo',
  style: 'A real photograph, not a render: shot on a full-frame digital camera with an 85mm portrait lens at f/5.6, natural true-to-life ' +
    "colors and white balance. Natural skin texture with the pores and fine lines the person's age calls for, a no-makeup look, " +
    'no retouching, no beauty filter. Real fabric with natural creases. Subtle film grain.',
  clean: 'White seamless paper backdrop lit to pure white. A soft directional key light from the front-left with a weaker fill, so the face ' +
    'and clothes have gentle natural shadows and volume. Exactly one person, empty hands, no props, no text, no watermark.',
  neg: 'CGI, 3D render, digital painting, illustration, anime, airbrushed skin, smooth plastic skin, waxy skin, doll face, ' +
    'beauty filter, overly symmetrical face, oversharpened, HDR, glossy, over-saturated, flat lighting, porcelain skin, big anime eyes',
};

// 动漫：日式电视动画的角色设定稿质感。不写 model sheet / turnaround——写了模型会在一张图里画多个视图。
const ANIME = {
  id: 'anime',
  names: ['anime', 'cartoon', '애니', '애니메이션', '만화', '카툰', '动漫', '卡通', '動漫', '二次元', 'アニメ'],
  label: { ko: '애니메이션', zh: '动漫', en: 'Anime', ja: 'アニメ' },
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

/** 이름으로 프리셋 찾기(한중영일 모두 인식). 없으면 null. */
export function findLook(name) {
  const n = norm(name);
  return LOOKS.find((l) => l.id === n || l.names.some((x) => norm(x) === n)) ?? null;
}

/** 写进资产的快照：去掉命令行才用的 names，其余原样。 */
export function lookSnapshot(preset) {
  const { names, ...rest } = preset;
  return structuredClone(rest);
}

export const DEFAULT_LOOK = lookSnapshot(findLook(DEFAULT_LOOK_ID));

/** 화풍 이름: 프리셋은 언어별로, 사용자 화풍은 자체 label(문자열 또는 {ko,zh,en,…}). */
export function lookName(look, lang = 'ko') {
  const l = look?.label;
  if (!l) return look?.id ?? '';
  if (typeof l === 'string') return l;
  return l[lang] ?? l.en ?? l.ko ?? l.zh ?? Object.values(l)[0] ?? look.id;
}

/** 사용자 화풍 파일의 문제 목록. */
export function lookProblems(look) {
  const p = [];
  for (const k of ['style', 'clean', 'neg']) if (!String(look?.[k] ?? '').trim()) p.push(`화풍 레이어에 ${k}가 없습니다`);
  if (look?.medium && !['photo', 'drawn'].includes(look.medium)) p.push('medium은 photo / drawn만 가능합니다');
  if (!/white/i.test(String(look?.clean ?? ''))) p.push('clean에 흰 배경(white background)을 써야 합니다. 검사 게이트가 배경 흰색 정도를 보고, 영상 모델도 깨끗한 참고 이미지가 필요합니다');
  return p;
}
