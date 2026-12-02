
// 모델이 ui-template을 보고 그 자리에서 번역해 intake의 ui 필드에 넣는다(또는 render --ui로 파일 전달).
// 명령줄 안내 메시지는 agent용이라 여기 없다.
//
// 템플릿의 {n} {v} {name} 같은 자리표시자는 fmt()가 채운다.

export const UI = {
  ko: {
    htmlLang: 'ko',
    title: '캐릭터 레퍼런스 이미지',
    lead: '확인을 마친 정면 전신 이미지 한 장(앵커)이 뿌리이고, 나머지 이미지는 모두 이 한 장만 참고합니다.',
    staleLegend: '빨간 테두리 = 만료됨: 앵커, 참고 이미지 또는 텍스트 설명이 바뀌어 이 이미지를 다시 뽑아야 합니다. 이미지에 마우스를 올리면 이유가 보입니다.',
    layout: '레이아웃', without: '세부 컷 숨기기', with: '세부 컷 보기',
    views: {
      'front-full': '정면 전신(앵커)', 'face-front': '정면 얼굴 클로즈업', 'side-full': '측면 90°(오른쪽 향함)',
      'back-full': '뒷모습', 'face-45': '45° 얼굴 클로즈업(왼쪽 향함)',
    },
    slots: { hair: '머리 / 머리 장식', neck: '옷깃', sleeve: '소맷부리', feet: '신발' },
    fields: {
      identity: '신원', face: '얼굴', hair: '헤어스타일', build: '체형', top: '상의', bottom: '하의',
      skin: '피부', backCue: '뒷모습', detail: '세부 · {x}',
    },
    sources: { stated: '원문', inferred: '추론', default: '기본값' }, untested: '미검증',
    identityLine: '{text} ({age}세 · {gender})', female: '여', male: '남',
    outfitDefault: '평상복',
    confirmTitle: '{name} · {outfit} · 확인 대기',
    descSummary: '캐릭터 설명(확인표)',
    notGenerated: '미생성 · {n}단계',
    noAnchor: '아직 앵커가 없음', anchorConfirmed: '앵커 확인됨', anchorAuto: '앵커를 사람이 확인하지 않음(자동 확인 설정)', anchorPending: '앵커 확인 대기',
    tier1Only: '1단계 · 앵커만', tierN: '{n}단계', look: '화풍: {x}',
    looks: { 'realistic-photo': '실사 사진', anime: '애니메이션' },
    face45Extra: '45° 얼굴 클로즈업(4단계, 시트에는 넣지 않음)',
    mixed: '이 세트는 {x}를 섞어 썼습니다. 일관성은 같은 앵커에서 나오므로 섞어 써도 되지만, 질감이 자연스럽게 이어지는지 한 번 더 봐 주세요.',
    allViews: '전체 뷰',
    th: { view: '뷰', tier: '단계', version: '버전', model: '모델', seed: '시드', id: '식별자', state: '상태' },
    stNone: '미생성', stStale: '만료됨', stGate: '검사 불통과',
    stale: { layers: '텍스트 설명이 바뀜', look: '화풍 스냅숏이 바뀜', refMissing: '참고 이미지 {view}가 없음', refChanged: '참고 이미지 {view}가 v{v}로 바뀜' },
    gates: {
      format: 'PNG 파일', size: '한 변 300–5760픽셀', 'ratio-range': '가로세로비 0.4–2.5', 'ratio-target': '비율 {x}',
      bytes: '파일 ≤ 20MB', whiteFull: '네 가장자리가 충분히 흰색', whiteFace: '윗변과 양옆 위쪽 절반이 충분히 흰색', white: '배경이 충분히 흰색',
    },
    defaultSkin: {
      young: '젊은 피부, 콧방울과 볼에 옅은 모공, 자연스럽고 살짝 고르지 않은 피부톤, 민낯',
      adult: '성인의 자연스러운 피부, 모공이 보이고 피부톤이 살짝 고르지 않음',
      old: '나이 든 피부, 햇볕과 바람에 그을림, 검버섯, 표정 근육을 따라 난 주름',
    },
    defaultBack: '뒤에서 본 머리 모양, 상의와 하의의 뒷면, 발뒤꿈치',
  },
  en: {
    htmlLang: 'en',
    title: 'Character references',
    lead: 'One confirmed front full-body image (the anchor) is the root; every other image references only it.',
    staleLegend: 'Red outline = stale: the anchor, a reference image or the text description changed, so this image needs regenerating. Hover over it to see why.',
    layout: 'Layout', without: 'Without details', with: 'With details',
    views: {
      'front-full': 'Front full body (anchor)', 'face-front': 'Front headshot', 'side-full': '90° profile (facing right)',
      'back-full': 'Back', 'face-45': '45° headshot (facing left)',
    },
    slots: { hair: 'Hair / accessory', neck: 'Neckline', sleeve: 'Cuff', feet: 'Shoes' },
    fields: {
      identity: 'Identity', face: 'Face', hair: 'Hair', build: 'Build', top: 'Top', bottom: 'Bottom',
      skin: 'Skin', backCue: 'Back', detail: 'Detail · {x}',
    },
    sources: { stated: 'stated', inferred: 'inferred', default: 'default' }, untested: 'untested',
    identityLine: '{text} ({age} · {gender})', female: 'female', male: 'male',
    outfitDefault: 'Everyday',
    confirmTitle: '{name} · {outfit} · to confirm',
    descSummary: 'Character description (confirmation table)',
    notGenerated: 'Not generated · tier {n}',
    noAnchor: 'No anchor yet', anchorConfirmed: 'Anchor confirmed', anchorAuto: 'Anchor not reviewed by a person (auto-confirm)', anchorPending: 'Anchor awaiting confirmation',
    tier1Only: 'Tier 1 · anchor only', tierN: 'Tier {n}', look: 'Style: {x}',
    looks: { 'realistic-photo': 'Realistic photo', anime: 'Anime' },
    face45Extra: '45° headshot (tier 4, outside the sheet)',
    mixed: 'This set mixes {x}. Consistency comes from sharing one anchor, so mixing is fine — just check the images still match in texture.',
    allViews: 'All views',
    th: { view: 'View', tier: 'Tier', version: 'Version', model: 'Model', seed: 'Seed', id: 'Label', state: 'Status' },
    stNone: 'Not generated', stStale: 'Stale', stGate: 'Failed checks',
    stale: { layers: 'text description changed', look: 'style snapshot changed', refMissing: 'reference {view} is missing', refChanged: 'reference {view} is now v{v}' },
    gates: {
      format: 'File is a PNG', size: 'Each side 300–5760 px', 'ratio-range': 'Aspect ratio 0.4–2.5', 'ratio-target': 'Ratio is {x}',
      bytes: 'File ≤ 20 MB', whiteFull: 'All four edges white', whiteFace: 'Top and upper sides white', white: 'Background white',
    },
    defaultSkin: {
      young: 'Young skin with faint pores on the nose and cheeks and a slightly uneven natural tone, no makeup',
      adult: 'Natural adult skin with visible pores and a slightly uneven tone',
      old: 'Aged, weathered skin with visible pores, age spots and wrinkles that follow the expression lines',
    },
    defaultBack: 'The hair seen from behind, the back of the top and bottom, and the heels',
  },
  ja: {
    htmlLang: 'ja',
    title: 'キャラクター参照画像',
    lead: '確認済みの正面全身画像（アンカー）を起点に、他の画像はすべてそれだけを参照します。',
    staleLegend: '赤枠 = 期限切れ：アンカー・参照画像・テキスト記述が変更されたため、作り直しが必要です。画像にカーソルを合わせると理由が表示されます。',
    layout: 'レイアウト', without: 'ディテールなし', with: 'ディテールあり',
    views: {
      'front-full': '正面全身（アンカー）', 'face-front': '正面バストアップ', 'side-full': '真横 90°（右向き）',
      'back-full': '背面', 'face-45': '45° バストアップ（左向き）',
    },
    slots: { hair: '髪 / 髪飾り', neck: '襟元', sleeve: '袖口', feet: '靴' },
    fields: {
      identity: '人物', face: '顔立ち', hair: '髪型', build: '体格', top: 'トップス', bottom: 'ボトムス',
      skin: '肌', backCue: '背面', detail: 'ディテール · {x}',
    },
    sources: { stated: '原文', inferred: '推定', default: '既定' }, untested: '未検証',
    identityLine: '{text}（{age} 歳 · {gender}）', female: '女性', male: '男性',
    outfitDefault: '普段着',
    confirmTitle: '{name} · {outfit} · 確認待ち',
    descSummary: 'キャラクター記述（確認表）',
    notGenerated: '未生成 · 第 {n} 段階',
    noAnchor: 'アンカー未生成', anchorConfirmed: 'アンカー確認済み', anchorAuto: 'アンカーは人の確認なし（自動確認の設定）', anchorPending: 'アンカー確認待ち',
    tier1Only: '第 1 段階 · アンカーのみ', tierN: '第 {n} 段階', look: '画風：{x}',
    looks: { 'realistic-photo': '写実写真', anime: 'アニメ' },
    face45Extra: '45° バストアップ（第 4 段階、シート外）',
    mixed: 'このセットは {x} を混用しています。一貫性は同じアンカーから来るので混用は可能ですが、質感がつながっているか確認してください。',
    allViews: '全ビュー',
    th: { view: 'ビュー', tier: '段階', version: '版', model: 'モデル', seed: 'シード', id: '識別子', state: '状態' },
    stNone: '未生成', stStale: '期限切れ', stGate: 'チェック不合格',
    stale: { layers: 'テキスト記述が変更された', look: '画風スナップショットが変わった', refMissing: '参照画像 {view} がない', refChanged: '参照画像 {view} が v{v} に更新された' },
    gates: {
      format: 'PNG ファイル', size: '各辺 300–5760 px', 'ratio-range': 'アスペクト比 0.4–2.5', 'ratio-target': '比率 {x}',
      bytes: 'ファイル ≤ 20MB', whiteFull: '四辺が白い', whiteFace: '上辺と両側上半分が白い', white: '背景が白い',
    },
    defaultSkin: {
      young: '若い肌、小鼻と頬にかすかな毛穴、自然でわずかにむらのある肌色、すっぴん',
      adult: '大人の自然な肌、毛穴が見え、肌色にわずかなむら',
      old: '年を重ねた日焼けした肌、毛穴、シミ、表情に沿ったしわ',
    },
    defaultBack: '後ろから見た髪型、トップスとボトムスの背面、かかと',
  },
};

export const BUILTIN = Object.keys(UI);
export const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]+)*$/;

/** 자체 번역된 UI가 완전한지 확인하기 위해 기본(a.b.c)의 각 리프 키를 나열합니다.*/
function leaves(o, pre = '') {
  return Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? leaves(v, `${pre}${k}.`) : [`${pre}${k}`]));
}
const get = (o, path) => path.split('.').reduce((x, k) => (x == null ? x : x[k]), o);

function merge(base, over) {
  const out = structuredClone(base);
  for (const [k, v] of Object.entries(over ?? {})) {
    if (k.startsWith('_')) continue;
    out[k] = v && typeof v === 'object' && !Array.isArray(v) && typeof out[k] === 'object' ? merge(out[k], v) : v;
  }
  return out;
}

/** 자체 번역된 UI에서 누락된 키는 무엇입니까(내장되지 않은 언어가 완전해야 합니다. 그렇지 않으면 보고서는 중국어 절반, 영어 절반이 됩니다).*/
export function uiMissing(ui) {
  return leaves(UI.en).filter((p) => typeof get(ui ?? {}, p) !== 'string' || !get(ui, p).trim());
}

/**
 * 특정 언어로 카피라이팅을 받으세요. 내장 언어는 그 일부만 다룰 수 있습니다. 다른 언어는 완전한 UI를 제공해야 하며, 그렇지 않으면 오류가 발생합니다.
 * @param lang 언어 코드, 기본값 ko
 * @param 사용자 정의 흡입/자산의 ui 또는 render --ui로 읽습니다.
 */
export function uiFor(lang = 'ko', custom = null) {
  if (UI[lang]) return custom ? merge(UI[lang], custom) : UI[lang];
  const miss = uiMissing(custom);
  if (miss.length) throw new Error(`언어 ${lang}은(는) 내장 언어(${BUILTIN.join(' / ')})가 아닙니다. 완전한 ui를 주세요(ui-template ${lang}). ${miss.length}개 항목이 빠짐, 예: ${miss.slice(0, 4).join(', ')}`);
  return merge(UI.en, custom);
}

/** 자리표시자 {x}를 입력하세요.*/
export const fmt = (s, vars = {}) => String(s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

/** 모델 번역을 위한 뼈대: 영어 원본 텍스트 + 설명.*/
export function uiTemplate(lang) {
  return {
    _instructions: [
      `값을 하나씩 ${lang}(으)로 번역하세요. {n} {x} {name} 같은 자리표시자는 그대로 두고, 키 이름은 바꾸지 마세요.`,
      '번역이 끝나면 블록 전체를 intake.json 최상위 ui 필드에 넣거나(동시에 "lang": "' + lang + '"도 적기), 파일로 저장해 render --ui로 넘기세요.',
    ],
    ...structuredClone(UI.en),
    htmlLang: lang,
  };
}
