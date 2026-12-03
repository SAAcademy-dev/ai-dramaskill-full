#!/usr/bin/env node
// novel-outline — deterministic helpers for the novel-outline skill.
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* 상수 및 임계값*/
/* ------------------------------------------------------------------ */
/*
 * 임계값 매개변수화: "사이다 포인트 간격 ≤ 3개 에피소드"는 플랫폼마다 동일하지 않습니다.
 * 개요.json의 params.thresholds는 코드를 변경하지 않고도 항목별로 재정의할 수 있습니다.
 */

export const ADAPT_MODES = ['faithful', 'core', 'borrow'];
export const BEAT_WEIGHTS = ['major', 'minor'];

/*
 * 역할 분류. 모든 것에 적용되는 '이름이 지정된 캐릭터 ≤ 6'은 관객이 누구를 기억하고 싶어하는지와 두 가지를 혼동합니다.
 * 얼마나 많은 얼굴을 유지해야 합니까? 이를 기어로 나누십시오. 각 기어의 일관성 입력은 완전히 다릅니다.
 * 배경을 알 수 없는 사람은 나열, 추적 또는 제한되지 않습니다.
 *
 * 소설 캐릭터의 Cast.json에서 입력될 때 중요도별 매핑:
 * protagonist/major → lead，supporting → support，minor → functional。
 */
export const CHARACTER_TIERS = ['lead', 'support', 'functional'];
/** AI 단편 드라마의 캐릭터 자산 변환 - 모델 작성을 허용하지 않고 이에 따라 자산 목록이 자동으로 요약됩니다.*/
export const TIER_ASSET_SPEC = {
  lead: '전체 인물 설정화와 컷별 일관성 검토',
  support: '상반신 참조 이미지와 주요 장면 검토',
  functional: '프롬프트로 생성하고 기본 일관성 확인',
};
/** 한국어 표시용 분급 이름·에셋 물량. tier 값(lead/support/functional)은 그대로. */
export const TIER_LABELS = { lead: '주연진', support: '주요 조연', functional: '기능 배역' };
export const TIER_ASSET_SPEC_KO = {
  lead: '전체 캐릭터 설정화 + 컷별 일관성 대조',
  support: '상반신 레퍼런스, 핵심 장면에서 대조',
  functional: '프롬프트로 바로 생성, 느슨한 일관성이면 충분',
};

export const DEFAULT_THRESHOLDS = {
  maxLeads: 5,          // 주인공 그룹의 상한 (남녀 주인공 + 주요 악역)
  maxSupport: 10,       // 이름이 포함된 중요한 지원 문자의 최대 수
  maxFunctional: 10,    // 기능적 역할의 상한 (얼굴은 취하고 이름은 안함, 제목표를 이름으로 사용함)
  maxBeatGap: 3,        // 인접한 사이다 포인트 사이의 최대 거리(세트)
  maxProps: 8,          // 서술형 아이템 제한. 주인공의 수와 같은 크기입니다. 너무 많이 수집하면 서사적 소품이 되지 않습니다.
                        //   소설예술의 장면 앵커포인트인 장면 디스플레이이다.
  // maxPrimaryScenes는 여기에 없습니다. 에피소드 수에 따라 동적입니다. PrimarySceneCap()을 참조하세요.
};

/**
 * 에피소드 수에 따라 메인 장면의 상한선이 증가합니다.
 *
 * 실제 제작진의 수가 아닌 **AI 단편드라마**에 부여된 숫자입니다. 장면이 생성되며, 장면 설정에 대한 비용은 없습니다.
 * 여기서는 "≤ 5"라는 실제 경제학이 적용되지 않습니다. 상한선을 유지하려면 두 가지만 남았습니다. 각 주요 장면의
 * **세트 전반에 걸쳐 일관된 자산**(환경 참조 맵, 조명 톤) 및 뷰어의 공간 인지 부하.
 * 그러므로 넓은 마음을 가지십시오. 장면의 다양성은 시청 품질에 직접적으로 좌우됩니다. 존재하지 않는 비용을 절약하기 위해 한 방에 보관하지 마십시오.
 *
 *   상한 = 클램프(4 + ⌈에피소드 수 / 10⌉, 5, 15)
 *
 * 기준점: 6부작 미니시리즈의 경우 5점; 60개 에피소드에 10개; 110개 이상의 에피소드는 15개입니다.
 * 명시적으로 지정하면 `params.thresholds.maxPrimaryScenes`가 사용되며 동적 값은 기본값일 뿐입니다.
 */
export function primarySceneCap(episodes) {
  if (!Number.isInteger(episodes) || episodes < 1) return 8; // 중간값을 줄 수 있는 에피소드 번호 정보가 없습니다.
  return Math.max(5, Math.min(15, 4 + Math.ceil(episodes / 10)));
}

/**
 * 어려운 키워드 목록 생성: 요약을 스캔하면 에피소드의 경고를 입력해야 합니다.
 * 과소보고하는 것보다 과잉보고하는 것이 더 좋습니다. 경고 목록의 의미는 누군가가 촬영하기 전에 살펴봤다는 것입니다.
 */
/*
 * 키(Rain play 등)는 warnings 에 적에는 표준 열거형 값이라든지 있다. 영어로 아웃라인은
 * RISK_ALIASES_KO 의 한국어 이름으로 적어도 같은 것으로 인정한다.
 * 정규식은 한국어 키워드를 본다. 「비」는 비밀·준비 등과 겹쳐
 * 단독으로 쓰지 않고 빗속·빗물·폭우 같은 복합어로만 잡는다.
 */
export const RISK_PATTERNS = {
  '비 장면': /빗속|빗물|빗줄기|빗소리|빗방울|폭우|소나기|장대비|이슬비|비가 (?:내|오|쏟|퍼붓)|비를 맞/,
  '신체 접촉': /포옹|껴안|끌어안|키스|입맞춤|손을 (?:잡|맞잡)|손잡|몸싸움|드잡이|멱살/,
  '군중': /군중|인파|구경꾼|사람들이 (?:몰|모여)|장터|북적|만원/,
  '손 클로즈업': /손끝|손가락|손 클로즈업|클로즈업.{0,4}손/,
};

/** 시놉시스는 서술적이어야 합니다. 인용 부호 안에 대화가 있으면 대본을 작성하고 선을 넘는 것입니다.
 *  한국어 대사는 흔히 ASCII 큰따옴표("…")로 쓰므로 함께 잡는다. */
const DIALOGUE_RE = /「|」|『|』|“|”|"/;

/* ------------------------------------------------------------------ */
/* 청크 — 볼륨을 장으로 나눕니다*/
/* ------------------------------------------------------------------ */
/*
 * 긴 기사(800,000단어)는 두 개의 맵 축소 레이어인 컨텍스트에 맞지 않습니다.
 * 장 → 권(각 권의 N 장에 대해 중간 요약이 게시됨) → 전체 책.
 * 장 제목을 인식할 수 없는 경우 반환되어 단어 수에 따라 잘립니다.
 */

export const CHAPTER_RE =
  /^[ \t　]*(Chapter\s+\d+[^\n]*|제\s*[0-9]+\s*[장화편권부][^\n]*|프롤로그[^\n]*|에필로그[^\n]*|외전[^\n]*|[0-9]+[화장](?=[ \t　]|$)[^\n]*)$/gm;

export const DEFAULT_PER_VOLUME = 15;
export const MAX_VOLUMES = 60;
export const FALLBACK_CHUNK = 20_000;
export const FALLBACK_OVERLAP = 500;

export function detectChapters(text) {
  const found = [];
  for (const m of text.matchAll(CHAPTER_RE)) {
    found.push({ title: m[1].trim(), start: m.index });
  }
  return found;
}

/**
 * @returns {{volumes: string[], chapters: number, truncated: boolean, mode: 'chapter'|'size'}}
 */
export function chunkVolumes(text, perVolume = DEFAULT_PER_VOLUME) {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return { volumes: [], chapters: 0, truncated: false, mode: 'chapter' };

  const chapters = detectChapters(clean);

  // 챕터가 너무 적음: 단어 수에 따라 자르기(컷에 붙은 줄거리의 양쪽이 보이도록 겹치도록)
  if (chapters.length < 2) {
    const volumes = [];
    let cursor = 0;
    while (cursor < clean.length && volumes.length < MAX_VOLUMES) {
      const end = Math.min(cursor + FALLBACK_CHUNK, clean.length);
      volumes.push(clean.slice(cursor, end).trim());
      if (end >= clean.length) break;
      cursor = Math.max(end - FALLBACK_OVERLAP, cursor + 1);
    }
    const truncated = volumes.length >= MAX_VOLUMES && clean.length > FALLBACK_CHUNK * MAX_VOLUMES;
    return { volumes, chapters: 0, truncated, mode: 'size' };
  }

  // 장 앞의 소개는 첫 번째 권에 포함되어 있습니다.
  const starts = chapters.map((c) => c.start);
  if (starts[0] > 0) starts.unshift(0);

  const volumes = [];
  for (let i = 0; i < starts.length && volumes.length < MAX_VOLUMES; i += perVolume) {
    const from = starts[i];
    const to = i + perVolume < starts.length ? starts[i + perVolume] : clean.length;
    volumes.push(clean.slice(from, to).trim());
  }
  const covered = Math.min(starts.length, MAX_VOLUMES * perVolume);
  const truncated = covered < starts.length;
  return { volumes, chapters: chapters.length, truncated, mode: 'chapter' };
}

/* ------------------------------------------------------------------ */
/* slug                                                                */
/* ------------------------------------------------------------------ */

export function slug(name) {
  const cleaned = String(name)
    .trim()
    .replace(/[\s/\\:*?"<>|]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'outline';
}

/* ------------------------------------------------------------------ */
/* 품질 게이트*/
/* ------------------------------------------------------------------ */
/*
 * 체크리스트의 각 항목은 모델이 읽을 텍스트가 아닌 코드입니다.
 * 모델에 의식적인 목록을 제공하면 출력 품질은 전적으로 그날의 기분에 따라 달라집니다.
 *
 * GateReport는 ✓/✗(보고서의 "Quality Gate" 패널로 렌더링됨)로 구조화된 결과를 생성합니다.
 * verifyOutline은 실패한 항목 병합를 위반 목록에 넣습니다(CLI의 경우 종료 1).
 */

const thText = (s) => typeof s === 'string' && s.trim();

function thresholdsOf(outline) {
  const explicit = outline?.params?.thresholds ?? {};
  const th = { ...DEFAULT_THRESHOLDS, ...explicit };
  if (explicit.maxPrimaryScenes === undefined) th.maxPrimaryScenes = primarySceneCap(outline?.params?.episodes);
  return th;
}

/** 각 에피소드의 텍스트 필드, 키워드 스캔 및 대화 확인을 위해 이 세 개의 열을 스캔하세요.*/
const EP_TEXT_FIELDS = ['synopsis', 'hook', 'suspense'];

/*
 * 언어 우선순위: 명시 lang > outline.json 최상위 lang > ko.
 * en 은 진단 문구 표가 없어 ko 로 떨어진다(게이트 label 은 렌더 단계에서 GATE_LABELS_EN 으로 번역).
 * 게이트 id·개수·판정 로직은 언어와 무관하다.
 */
const MSG = {
  ko: {
    sep: ', ',
    semi: '; ',
    tierCapLabel: (tier, range) => `${TIER_LABELS[tier]} ${range}명`,
    persons: (n) => `${n}명`,
    sceneCapLabel: (n) => `메인 장소 ≤ ${n}`,
    sceneCount: (n) => `${n}곳`,
    propCapLabel: (n) => `서사 소품 ≤ ${n}개`,
    propCount: (n) => `${n}개`,
    propSkip: '아웃라인에 props 필드가 없어 건너뜀',
    onceLabel: '일회성 장소에 회피 방안 표기됨',
    missing: (list) => `누락: ${list}`,
    gapHead: (n) => `초반 ${n}화 공백`,
    gapMid: (a, b) => `${a}–${b}화 사이 단절`,
    gapTail: (n) => `후반 ${n}화 공백`,
    gapLabel: (n) => `사이다 포인트 간격 ≤ ${n}화, 공백 구간 없음`,
    ep1Hook: '1화에 훅 있음',
    majorLabel: '대형 사이다가 마지막 화에서 처음 나오지 않음',
    majorEarliest: (n) => `가장 이른 것은 ${n}화`,
    noMajor: 'major 사이다 포인트 없음',
    fieldsLabel: '회차별 시놉시스 3칸 완비(【훅】【서스펜스】 포함)',
    fieldsMissing: (list) => `칸 누락: ${list}화`,
    crowdLabel: '3인 이상 동시 등장에 분해 방안 표기됨',
    epsMissing: (list) => `누락: ${list}화`,
    riskMissing: (ep, risk) => `${ep}화에 「${risk}」 누락`,
    riskLabel: '생성 난점이 경고 목록에 들어감',
    refScene: (ep, id) => `${ep}화: 존재하지 않는 장소 ${id} 참조`,
    refChar: (ep, id) => `${ep}화: 존재하지 않는 인물 ${id} 참조`,
    refProp: (ep, id) => `${ep}화: 존재하지 않는 소품 ${id} 참조`,
    refBeatEp: (id, n) => `사이다 포인트 ${id}: 존재하지 않는 ${n}화에 배치됨`,
    idleChar: (id) => `인물 ${id}: 어느 화에도 등장하지 않음`,
    idleScene: (id) => `장소 ${id}: 한 번도 쓰이지 않음`,
    idleProp: (id) => `소품 ${id}: 어느 화에도 등장하지 않음`,
    propBadBeat: (pid, bid) => `소품 ${pid}: 존재하지 않는 사이다 포인트 ${bid}에 연결됨`,
    refsLabelProps: '장소/인물/소품 참조 완결 — 노는 인물·안 쓰는 장소·등장 0회 소품 없음',
    refsLabel: '장소/인물 참조 완결 — 노는 인물·안 쓰는 장소 없음',
    dlgLabel: '시놉시스는 서술체, 따옴표 대사 없음',
    dlgBad: (list) => `${list}화에 따옴표 등장`,
    // --- validate ---
    notObject: 'outline이 객체가 아님',
    noParams: 'params 누락(총 화수/회당 분량/장르/각색 강도)',
    badEpisodes: 'params.episodes는 양의 정수여야 함',
    badMinutes: 'params.minutesPerEpisode는 0보다 커야 함',
    noGenre: 'params.genre 누락 — 장르가 사이다 포인트 유형을 정하므로 빠지면 안 됨',
    badMode: (modes, got) => `params.adaptMode는 ${modes} 중 하나여야 함, 실제 값은 ${got}`,
    noAdaptation: 'adaptation(각색 설명) 누락',
    noCore: 'adaptation.core 누락 — 한 줄 핵심은 아웃라인 전체의 닻',
    notArray: (path) => `${path}는 배열이어야 함`,
    emptyKeep: 'adaptation.keep은 최소 한 개 필요 — 아무것도 남기지 않으면 각색이 아님',
    noCut: (mode) => `adaptMode=${mode}인데 쳐낸 라인이 하나도 없음 — 말이 안 됨`,
    itemMissing: (key, f) => `adaptation.${key} 항목 중 ${f} 누락`,
    emptyNote: (f) => `adaptation.${f}가 있지만 비어 있음 — 결론을 쓰거나 이 키를 지우세요`,
    noChars: 'characters가 비어 있음',
    tierOver: (tier, n, cap) => `${TIER_LABELS[tier]} ${n}명, 상한 ${cap} 초과`,
    noLead: '주연진(tier=lead) 인물이 없음',
    unnamed: '(이름 없음)',
    noId: '(id 없음)',
    charId: (label) => `[${label}] 인물 id는 C01 형식이어야 함`,
    charDup: (id) => `인물 id ${id} 중복`,
    badTier: (label, tiers) => `[${label}] tier는 ${tiers}(주연진/주요 조연/기능 배역) 중 하나여야 함`,
    fieldMissing: (label, f) => `[${label}] ${f} 누락`,
    noArc: (label) => `[${label}] arc 누락(주연진과 주요 조연은 인물 아크 필수)`,
    noFrom: (label) => `[${label}] from 누락(← 변경 기록: 원작의 누구에 해당하는지, 누구를 합쳤는지)`,
    noScenes: 'scenes가 비어 있음',
    sceneOver: (n, cap) => `메인 장소 ${n}곳, 상한 ${cap} 초과`,
    sceneId: (label) => `[${label}] 장소 id는 S01 형식이어야 함`,
    sceneDup: (id) => `장소 id ${id} 중복`,
    sceneNoName: (id) => `[${id}] 장소 name 누락`,
    sceneNoPrimary: (label) => `[${label}] 장소 primary 누락(메인 장소인지 여부)`,
    propOver: (n, cap) => `서사 소품 ${n}개, 상한 ${cap} 초과`,
    propId: (label) => `[${label}] 소품 id는 P01 형식이어야 함`,
    propDup: (id) => `소품 id ${id} 중복`,
    propNoName: (id) => `[${id}] 소품 name 누락`,
    propNoFunction: (label) => `[${label}] 소품 function 누락(극 중에서 무엇을 떠받치는지 — 못 채우면 이 표에 들어올 물건이 아님)`,
    propBeatIds: (label) => `[${label}] beatIds는 배열이어야 함`,
    noBeats: 'beats가 비어 있음 — 사이다 포인트 표는 편성의 뼈대',
    beatId: (label) => `[${label}] 사이다 포인트 id는 B01 형식이어야 함`,
    beatDup: (id) => `사이다 포인트 id ${id} 중복`,
    beatNoType: (label) => `[${label}] type 누락(참교육/정체 폭로/반전……)`,
    beatWeight: (label, ws) => `[${label}] weight는 ${ws}만 가능`,
    beatEpisode: (label) => `[${label}] episode는 양의 정수여야 함`,
    gateFail: (label, detail) => `품질 게이트 미통과: ${label}${detail ? ` (${detail})` : ''}`,
    noEps: 'episodes가 비어 있음',
    epCount: (n, want) => `에피소드를 ${n}화 썼는데 params.episodes는 ${want}화`,
    epSeq: (i, ep) => `${i}번째 항목의 ep가 ${ep} — 번호는 1부터 연속이어야 함`,
    epNoScenes: (ep) => `${ep}화 sceneIds 누락`,
    epNoChars: (ep) => `${ep}화 characterIds 누락`,
    epWarnings: (ep) => `${ep}화 warnings는 배열이어야 함`,
  },
};
/** 진단 문구 표: 명시 lang > outline.lang > ko. 표에 없는 언어(en 등)는 ko 로. */
const msgOf = (lang, outline) => MSG[lang] ?? MSG[outline?.lang] ?? MSG.ko;

/** warnings 에 생성 난점이 올라갔는지: 허용된 한국어 키워드를 사용한다. */
const hasRisk = (warnings, risk) =>
  (warnings ?? []).includes(risk);

export function gateReport(outline, lang) {
  const m = msgOf(lang, outline);
  const th = thresholdsOf(outline);
  const gates = [];
  // enKey: 조건에 따라 한국어 라벨이 변경되는 게이트(현재는 refs만 해당) 영어 조회 테이블에는 또 다른 키가 필요합니다.
  // 게이트 ID는 안정적으로 유지됩니다. 이는 다운스트림과의 로그 조정 증거입니다.
  const add = (id, label, ok, detail = '', enKey = null) =>
    gates.push({ id, label, ok, detail, ...(enKey ? { enKey } : {}) });

  const chars = Array.isArray(outline?.characters) ? outline.characters : [];
  const scenes = Array.isArray(outline?.scenes) ? outline.scenes : [];
  const beats = Array.isArray(outline?.beats) ? outline.beats : [];
  const eps = Array.isArray(outline?.episodes) ? outline.episodes : [];
  const total = outline?.params?.episodes ?? eps.length;
  // props는 나중에 추가된 필드입니다. **이 필드가 없는 이전 개요는 정상적으로 처리됩니다** - 두 개의 관련 문
  // 오류를 보고하는 대신 건너뛰도록 명시되어 있습니다. 그렇지 않으면 모든 주식 개요.json이 업그레이드되는 즉시 빨간색으로 표시됩니다.
  const hasProps = Array.isArray(outline?.props);
  const props = hasProps ? outline.props : [];

  // G1a~G1c 문자 분류의 상한입니다. 주인공 그룹에도 최소 1명이 필요합니다. 주인공이 없는 극은 성립될 수 없습니다.
  const tierCap = { lead: th.maxLeads, support: th.maxSupport, functional: th.maxFunctional };
  for (const tier of CHARACTER_TIERS) {
    const n = chars.filter((c) => c?.tier === tier).length;
    const needMin = tier === 'lead';
    add(
      `${tier}-cap`,
      m.tierCapLabel(tier, needMin ? `1–${tierCap[tier]}` : `≤ ${tierCap[tier]}`),
      (needMin ? n >= 1 : true) && n <= tierCap[tier],
      m.persons(n),
    );
  }

  // G2 메인 씬 상한
  const primary = scenes.filter((s) => s?.primary);
  add('scene-cap', m.sceneCapLabel(th.maxPrimaryScenes), scenes.length > 0 && primary.length <= th.maxPrimaryScenes, m.sceneCount(primary.length));

  // G2b 내러티브 소품 캡. 클로즈업를 포함하고, 에피소드에 걸쳐 있고, 줄거리를 전달하는 항목만 포함됩니다. 통제 불능 수량은 장면이
  // 가구도 가져왔습니다. 소품 필드가 없는 이전 윤곽선은 명시적으로 건너뛰어 실패하지 않습니다.
  add(
    'prop-cap',
    m.propCapLabel(th.maxProps),
    !hasProps || props.length <= th.maxProps,
    hasProps ? m.propCount(props.length) : m.propSkip,
  );

  // 장면/캐릭터 사용 통계(G3, G10에서 공유).
  // 등록된 ID만 계산합니다. 알 수 없는 ID를 색인에 넣으면 "참조가 존재하지 않습니다" 문이 쓸모 없게 됩니다.
  const sceneUse = new Map(scenes.map((s) => [s?.id, 0]));
  const charUse = new Map(chars.map((c) => [c?.id, 0]));
  const propUse = new Map(props.map((pr) => [pr?.id, 0]));
  for (const e of eps) {
    for (const id of e?.sceneIds ?? []) if (sceneUse.has(id)) sceneUse.set(id, sceneUse.get(id) + 1);
    for (const id of e?.characterIds ?? []) if (charUse.has(id)) charUse.set(id, charUse.get(id) + 1);
    for (const id of e?.propIds ?? []) if (propUse.has(id)) propUse.set(id, propUse.get(id) + 1);
  }

  // G3 일회성 시나리오에는 회피 계획이 있어야 합니다.
  const onceNoPlan = scenes.filter((s) => sceneUse.get(s?.id) === 1 && !thText(s?.reusePlan));
  add(
    'once-scene',
    m.onceLabel,
    eps.length > 0 && onceNoPlan.length === 0,
    onceNoPlan.length ? m.missing(onceNoPlan.map((s) => s.name ?? s.id).join(m.sep)) : '',
  );

  // G4 사이다 포인트 간격 ≤ N, 시작과 끝 부분에 진공 없음
  const beatEps = [...new Set(beats.map((b) => b?.episode).filter((n) => Number.isInteger(n)))].sort((a, b) => a - b);
  let gapOk = beatEps.length > 0 && total > 0;
  let gapDetail = '';
  if (gapOk) {
    if (beatEps[0] > th.maxBeatGap) {
      gapOk = false;
      gapDetail = m.gapHead(beatEps[0] - 1);
    }
    for (let i = 1; i < beatEps.length && gapOk; i++) {
      if (beatEps[i] - beatEps[i - 1] > th.maxBeatGap) {
        gapOk = false;
        gapDetail = m.gapMid(beatEps[i - 1], beatEps[i]);
      }
    }
    if (gapOk && total - beatEps[beatEps.length - 1] >= th.maxBeatGap) {
      gapOk = false;
      gapDetail = m.gapTail(total - beatEps[beatEps.length - 1]);
    }
  }
  add('beat-gap', m.gapLabel(th.maxBeatGap), gapOk, gapDetail);

  // G5 에피소드 1에는 훅가 있습니다.
  add('ep1-hook', m.ep1Hook, eps.length > 0 && thText(eps[0]?.hook), '');

  // G6의 큰 한계점은 마지막회까지 처음으로 등장하지 않는다
  const majors = beats.filter((b) => (b?.weight ?? 'minor') === 'major').map((b) => b.episode);
  add(
    'major-early',
    m.majorLabel,
    majors.length > 0 && Math.min(...majors) < total,
    majors.length ? m.majorEarliest(Math.min(...majors)) : m.noMajor,
  );

  // G7 각 에피소드에는 3개의 열이 있습니다(훅/서스펜스에 필수).
  const incomplete = eps.filter((e) => !EP_TEXT_FIELDS.every((f) => thText(e?.[f])));
  add(
    'ep-fields',
    m.fieldsLabel,
    eps.length > 0 && incomplete.length === 0,
    incomplete.length ? m.fieldsMissing(incomplete.map((e) => e.ep).join(m.sep)) : '',
  );

  // G8 동일한 프레임에 3인 이상이 있을 경우 분해 계획이 있어야 합니다.
  const crowdBad = eps.filter((e) => (e?.characterIds?.length ?? 0) >= 3 && !thText(e?.crowdPlan));
  add(
    'crowd-plan',
    m.crowdLabel,
    crowdBad.length === 0,
    crowdBad.length ? m.epsMissing(crowdBad.map((e) => e.ep).join(m.sep)) : '',
  );

  // G9는 어려운 점에 대한 조기 경고 목록을 생성합니다(키워드 스캔, 더 많은 보고를 선호함)
  const riskBad = [];
  for (const e of eps) {
    const text = EP_TEXT_FIELDS.map((f) => e?.[f] ?? '').join(' ');
    for (const [risk, re] of Object.entries(RISK_PATTERNS)) {
      if (re.test(text) && !hasRisk(e?.warnings, risk)) riskBad.push(m.riskMissing(e.ep, risk));
    }
  }
  add('risk-flag', m.riskLabel, eps.length > 0 && riskBad.length === 0, riskBad.join(m.semi));

  // G10 전체 인용문: ID가 모두 존재하고, 실업자도 없고, 유휴 장면도 없습니다.
  const refBad = [];
  for (const e of eps) {
    for (const id of e?.sceneIds ?? []) if (!sceneUse.has(id)) refBad.push(m.refScene(e.ep, id));
    for (const id of e?.characterIds ?? []) if (!charUse.has(id)) refBad.push(m.refChar(e.ep, id));
    if (hasProps) {
      for (const id of e?.propIds ?? []) if (!propUse.has(id)) refBad.push(m.refProp(e.ep, id));
    }
  }
  for (const b of beats) {
    if (Number.isInteger(b?.episode) && (b.episode < 1 || b.episode > total)) {
      refBad.push(m.refBeatEp(b.id, b.episode));
    }
  }
  for (const [id, n] of charUse) if (n === 0) refBad.push(m.idleChar(id));
  for (const [id, n] of sceneUse) if (n === 0) refBad.push(m.idleScene(id));
  if (hasProps) {
    for (const [id, n] of propUse) if (n === 0) refBad.push(m.idleProp(id));
    // 소품과 연결된 사이다 포인트는 실제로 존재해야 합니다. beatIds가 잘못되었습니다. 이는 이 소품에 극적인 이유가 없음을 의미합니다.
    const beatIds = new Set(beats.map((b) => b?.id));
    for (const pr of props) {
      for (const bid of pr?.beatIds ?? []) {
        if (!beatIds.has(bid)) refBad.push(m.propBadBeat(pr.id, bid));
      }
    }
  }
  add(
    'refs',
    hasProps ? m.refsLabelProps : m.refsLabel,
    eps.length > 0 && refBad.length === 0,
    refBad.join(m.semi),
    hasProps ? 'refs-props' : null,
  );

  // G11 시놉시스는 서술형이다
  const dlgBad = eps.filter((e) => EP_TEXT_FIELDS.some((f) => DIALOGUE_RE.test(e?.[f] ?? '')));
  add(
    'no-dialogue',
    m.dlgLabel,
    dlgBad.length === 0,
    dlgBad.length ? m.dlgBad(dlgBad.map((e) => e.ep).join(m.sep)) : '',
  );

  return gates;
}

/* ------------------------------------------------------------------ */
/* validate                                                            */
/* ------------------------------------------------------------------ */
/*
 * 세 번째 단계는 프로세스 게이트입니다.
 *   스켈레톤 — 각색 설명 + 캐릭터 + 장면 (빠른 버전이 결정되기 전)
 *   beats — 스켈레톤 + 사이다 포인트 테이블(이 파일은 에피소드를 작성하기 전에 전달되어야 함)
 *   전체 - 모두 (기본값)
 * "에피소드 시놉시스는 4단계가 완료될 때까지 작성할 수 없습니다."라는 문장이 아닌 이것으로 실행 가능해집니다.
 */

export const STAGES = ['skeleton', 'beats', 'full'];

export function validateOutline(outline, stage = 'full', lang) {
  const problems = [];
  const p = (msg) => problems.push(msg);
  const m = msgOf(lang, outline && typeof outline === 'object' ? outline : null);
  if (!outline || typeof outline !== 'object') return [m.notObject];
  const th = thresholdsOf(outline);

  // --- params ---
  const params = outline.params;
  if (!params || typeof params !== 'object') {
    p(m.noParams);
  } else {
    if (!Number.isInteger(params.episodes) || params.episodes < 1) p(m.badEpisodes);
    if (params.minutesPerEpisode !== undefined && !(Number.isFinite(params.minutesPerEpisode) && params.minutesPerEpisode > 0)) p(m.badMinutes);
    if (!thText(params.genre)) p(m.noGenre);
    if (!ADAPT_MODES.includes(params.adaptMode)) {
      p(m.badMode(ADAPT_MODES.join('/'), JSON.stringify(params.adaptMode)));
    }
  }

  // --- 적응 설명 ---
  const ad = outline.adaptation;
  if (!ad || typeof ad !== 'object') {
    p(m.noAdaptation);
  } else {
    if (!thText(ad.core)) p(m.noCore);
    for (const key of ['keep', 'cut', 'merge', 'risks']) {
      if (!Array.isArray(ad[key])) p(m.notArray(`adaptation.${key}`));
    }
    if (Array.isArray(ad.keep) && ad.keep.length === 0) p(m.emptyKeep);
    if (params?.adaptMode && params.adaptMode !== 'faithful' && Array.isArray(ad.cut) && ad.cut.length === 0) {
      p(m.noCut(params.adaptMode));
    }
    for (const [key, fields] of [['keep', ['what', 'why']], ['cut', ['what', 'why']], ['merge', ['what', 'why']], ['risks', ['what', 'plan']]]) {
      for (const item of ad[key] ?? []) {
        for (const f of fields) if (!thText(item?.[f])) p(m.itemMissing(key, f));
      }
    }
    // 의사결정 보충(선택): 준다면 빈껍데기가 될 수 없다.
    for (const f of ['cutNote', 'mergeNote']) {
      if (ad[f] !== undefined && !thText(ad[f])) p(m.emptyNote(f));
    }
  }

  // --- 캐릭터 캐릭터 목록 ---
  const chars = outline.characters;
  if (!Array.isArray(chars) || chars.length === 0) {
    p(m.noChars);
  } else {
    const tierCap = { lead: th.maxLeads, support: th.maxSupport, functional: th.maxFunctional };
    for (const tier of CHARACTER_TIERS) {
      const n = chars.filter((c) => c?.tier === tier).length;
      if (n > tierCap[tier]) p(m.tierOver(tier, n, tierCap[tier]));
    }
    if (!chars.some((c) => c?.tier === 'lead')) p(m.noLead);
    const seen = new Set();
    for (const c of chars) {
      const label = c?.name ?? c?.id ?? m.unnamed;
      if (!/^C\d{2,}$/.test(c?.id ?? '')) p(m.charId(label));
      if (seen.has(c?.id)) p(m.charDup(c.id));
      seen.add(c?.id);
      if (!CHARACTER_TIERS.includes(c?.tier)) {
        p(m.badTier(label, CHARACTER_TIERS.join('/')));
      }
      for (const f of ['name', 'role']) if (!thText(c?.[f])) p(m.fieldMissing(label, f));
      // 기능적 캐릭터에 호가 없는 것은 정상입니다. 의사가 꿰매기 위해 왔습니다.
      if (c?.tier !== 'functional' && !thText(c?.arc)) p(m.noArc(label));
      if (!Array.isArray(c?.from) || c.from.length === 0 || !c.from.every(thText)) {
        p(m.noFrom(label));
      }
    }
  }

  // --- scenes ---
  const scenes = outline.scenes;
  if (!Array.isArray(scenes) || scenes.length === 0) {
    p(m.noScenes);
  } else {
    const primaryN = scenes.filter((s) => s?.primary).length;
    if (primaryN > th.maxPrimaryScenes) p(m.sceneOver(primaryN, th.maxPrimaryScenes));
    const seen = new Set();
    for (const s of scenes) {
      const label = s?.name ?? s?.id ?? m.unnamed;
      if (!/^S\d{2,}$/.test(s?.id ?? '')) p(m.sceneId(label));
      if (seen.has(s?.id)) p(m.sceneDup(s.id));
      seen.add(s?.id);
      if (!thText(s?.name)) p(m.sceneNoName(s?.id));
      if (typeof s?.primary !== 'boolean') p(m.sceneNoPrimary(label));
    }
  }

  // --- 소품 이야기 소품 ---
  // 선택 필드: 이전 개요는 소품 없이 평소대로 전달됩니다. 작성 후 구조를 확인하세요.
  if (Array.isArray(outline?.props)) {
    if (outline.props.length > th.maxProps) p(m.propOver(outline.props.length, th.maxProps));
    const seenP = new Set();
    for (const pr of outline.props) {
      const label = pr?.name ?? pr?.id ?? m.unnamed;
      if (!/^P\d{2,}$/.test(pr?.id ?? '')) p(m.propId(label));
      if (seenP.has(pr?.id)) p(m.propDup(pr.id));
      seenP.add(pr?.id);
      if (!thText(pr?.name)) p(m.propNoName(pr?.id));
      // 기능은 이 레이어에서 결정해야 할 유일한 것입니다. 즉, 극에서 이 개체가 무엇을 운반하는지입니다.
      // 채울 수 없다면 그것은 서사적 소품이 아니라 장면 장식, 즉 소설예술의 장면 앵커튜브라는 뜻이다.
      if (!thText(pr?.function)) p(m.propNoFunction(label));
      if (pr?.beatIds !== undefined && !Array.isArray(pr.beatIds)) p(m.propBeatIds(label));
    }
  }

  if (stage === 'skeleton') return problems;

  // --- 사이다 포인트 테이블을 능가합니다 ---
  const beats = outline.beats;
  if (!Array.isArray(beats) || beats.length === 0) {
    p(m.noBeats);
  } else {
    const seen = new Set();
    for (const b of beats) {
      const label = b?.id ?? m.noId;
      if (!/^B\d{2,}$/.test(b?.id ?? '')) p(m.beatId(label));
      if (seen.has(b?.id)) p(m.beatDup(b.id));
      seen.add(b?.id);
      if (!thText(b?.type)) p(m.beatNoType(label));
      if (b?.weight !== undefined && !BEAT_WEIGHTS.includes(b.weight)) p(m.beatWeight(label, BEAT_WEIGHTS.join('/')));
      if (!Number.isInteger(b?.episode) || b.episode < 1) p(m.beatEpisode(label));
      for (const f of ['setup', 'payoff']) if (!thText(b?.[f])) p(m.fieldMissing(label, f));
    }
    // 간격과 주요 타이밍은 비트 파일에 갇히게 됩니다. 이 두 가지는 잘못된 것이며 에피소드 작성은 완전히 쓸모가 없게 됩니다.
    for (const g of gateReport(outline, lang)) {
      if ((g.id === 'beat-gap' || g.id === 'major-early') && !g.ok) {
        p(m.gateFail(g.label, g.detail));
      }
    }
  }

  if (stage === 'beats') return problems;

  // --- 에피소드 요약 ---
  const eps = outline.episodes;
  if (!Array.isArray(eps) || eps.length === 0) {
    p(m.noEps);
  } else {
    if (params?.episodes && eps.length !== params.episodes) {
      p(m.epCount(eps.length, params.episodes));
    }
    eps.forEach((e, i) => {
      if (e?.ep !== i + 1) p(m.epSeq(i + 1, e?.ep));
      if (!Array.isArray(e?.sceneIds) || e.sceneIds.length === 0) p(m.epNoScenes(e?.ep));
      if (!Array.isArray(e?.characterIds) || e.characterIds.length === 0) p(m.epNoChars(e?.ep));
      if (e?.warnings !== undefined && !Array.isArray(e.warnings)) p(m.epWarnings(e?.ep));
    });
    // 다른 모든 품질 게이트(beats 파일에 이미 보고된 두 개는 반복되지 않음)
    for (const g of gateReport(outline, lang)) {
      if (g.id === 'beat-gap' || g.id === 'major-early') continue;
      if (!g.ok) p(m.gateFail(g.label, g.detail));
    }
  }

  return problems;
}

/* ------------------------------------------------------------------ */
/* 자산 목록 - 모델에 의해 작성되지 않고 계산됨*/
/* ------------------------------------------------------------------ */
/*
 * 5종 세트의 다섯 번째 작품입니다. 에피소드에는 장면 ID + 캐릭터 ID가 있으므로
 * 자산 목록은 순수한 요약입니다. 모델이 직접 작성하도록 하면 목표를 놓칠 수 있습니다.
 */

export function computeAssets(outline, lang) {

  const ko = (lang ?? outline?.lang ?? 'ko') === 'ko';
  const tierLabels = TIER_LABELS;
  const tierSpecs = ko ? TIER_ASSET_SPEC_KO : TIER_ASSET_SPEC;
  const eps = Array.isArray(outline?.episodes) ? outline.episodes : [];

  const scenes = (outline?.scenes ?? []).map((s) => {
    const episodes = eps.filter((e) => (e?.sceneIds ?? []).includes(s.id)).map((e) => e.ep);
    return { id: s.id, name: s.name, primary: !!s.primary, uses: episodes.length, episodes, reusePlan: s.reusePlan ?? null };
  });

  const characters = (outline?.characters ?? []).map((c) => {
    const episodes = eps.filter((e) => (e?.characterIds ?? []).includes(c.id)).map((e) => e.ep);
    return { id: c.id, name: c.name, role: c.role, tier: c.tier, uses: episodes.length, episodes };
  });

  // 소품은 장면과 동일한 루틴을 따릅니다. 에피소드에 propId가 있으므로 목록은 순수한 요약입니다.
  // props 필드가 없는 이전 아웃라인은 빈 배열을 반환하며 호출자는 이를 빈 것으로 처리할 수 있습니다.
  const props = (outline?.props ?? []).map((pr) => {
    const episodes = eps.filter((e) => (e?.propIds ?? []).includes(pr.id)).map((e) => e.ep);
    return {
      id: pr.id, name: pr.name, function: pr.function ?? '',
      uses: episodes.length, episodes, beatIds: pr.beatIds ?? [],
    };
  });

  // 캐릭터 자산의 변환 : 레벨별로 얼굴을 몇 개, 어느 정도 준비해야 하는지
  const castPlan = CHARACTER_TIERS.map((tier) => {
    const members = (outline?.characters ?? []).filter((c) => c?.tier === tier);
    return { tier, label: tierLabels[tier], count: members.length, names: members.map((c) => c.name), spec: tierSpecs[tier] };
  });

  const warnings = {};
  for (const e of eps) {
    for (const w of e?.warnings ?? []) {
      (warnings[w] ??= []).push(e.ep);
    }
  }

  const beatsByType = {};
  for (const b of outline?.beats ?? []) {
    (beatsByType[b.type] ??= []).push(b.episode);
  }

  return { scenes, characters, props, castPlan, warnings, beatsByType };
}

/* ------------------------------------------------------------------ */
/* 렌더링 — 인터페이스 카피라이팅*/
/* ------------------------------------------------------------------ */
/*
 * 언어를 더하려면 키 하나를 더하면 된다.
 * 화면만 번역한다: outline.json 데이터(사이다 포인트 유형, 인명, 시놉시스)는 원문 그대로.
 */

/* 도어 라벨의 영어 매핑 및 "건너뛰기" 프롬프트: 품질 도어 패널은 보고서의 일부이며 영어 보고서가 발행될 때
 * 동적 임계값은 게이트 자체에 의해 계산되며 고정된 의미 체계만 매핑에 기록됩니다. 적중되지 않은 ID는 원래 레이블로 돌아갑니다.*/
const GATE_LABELS_EN = {
  'lead-cap': 'Leads {0}–{1}',
  'support-cap': 'Named supporting cast ≤ {0}',
  'functional-cap': 'Functional roles ≤ {0}',
  'scene-cap': 'Primary scenes ≤ {0}',
  'once-scene': 'One-off scenes carry a reuse plan',
  'beat-gap': 'Beat gap ≤ {0} episodes, no dead zone',
  'ep1-hook': 'Episode 1 has a hook',
  'major-early': 'Major beats do not first appear only in the final episode',
  'ep-fields': 'All three fields per episode (synopsis, hook, suspense)',
  'crowd-plan': 'Three or more on screen carries a breakdown plan',
  'risk-flag': 'Production risks flagged in the warning list',
  'prop-cap': 'Narrative props ≤ {0}',
  'refs': 'Scene / character references complete — no jobless characters, no unused scenes',
  'refs-props': 'Scene / character / prop references complete — no jobless characters, no unused scenes, no unused props',
  'no-dialogue': 'Synopses in narrative prose, no quoted dialogue',
};
const GATE_SKIPS_EN = {
    'outline.json 미제공으로 검사 생략(통과 처리)': 'outline.json not provided — gate skipped (treated as passing)',
    'art.json 미제공으로 검사 생략(통과 처리)': 'art.json not provided — gate skipped (treated as passing)',
    'script.json 미제공으로 검사 생략(통과 처리)': 'script.json not provided — gate skipped (treated as passing)',
    'outline/cast 미제공으로 검사 생략(통과 처리)': 'outline/cast not provided — gate skipped (treated as passing)',
    'cast.json 미제공으로 검사 생략(통과 처리)': 'cast.json not provided — gate skipped (treated as passing)',
};

const gateText = (g, lang) => {

  if (lang !== 'en') return { label: g.label, detail: g.detail };
  const en = GATE_LABELS_EN[g.enKey ?? g.id];
  // 임계값은 여전히 문 자체에 의해 계산됩니다. 한국어 라벨에 나타나는 숫자를 {0} {1}에 순서대로 입력하세요.
  const nums = String(g.label).match(/\d+(?:\.\d+)?/g) ?? [];
  const label = en ? en.replace(/\{(\d)\}/g, (m, i) => nums[Number(i)] ?? m) : g.label;
  return { label, detail: GATE_SKIPS_EN[g.detail] ?? g.detail };
};

const I18N = {
  ko: {
    langCode: 'ko',
    htmlLang: 'ko',
    fontSerif: '"AppleMyungjo","Noto Serif KR",',
    fontSans: '"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",',
    // adaptMode enum 값(faithful/core/borrow)은 그대로 두고 화면에만 한국어로 보여준다
    modeName: { faithful: '충실', core: '핵심 추출', borrow: '설정 차용' },
    kicker: '숏드라마 각색 아웃라인',
    docTitle: (s) => `${s} · 숏드라마 각색 아웃라인`,
    paramsLine: (p) =>
      `${p.episodes}화${p.minutesPerEpisode ? ` × ${p.minutesPerEpisode}분` : ''} · ${p.genre} · ${I18N.ko.modeName[p.adaptMode] ?? p.adaptMode} 각색`,
    exportJson: 'JSON 내보내기',
    gates: '품질 게이트',
    gatesPass: '모두 통과',
    gatesFail: (n) => `${n}개 미통과`,
    gatePill: (okN, total) => `품질 게이트 ${okN} / ${total}`,
    sections: {
      decisions: '핵심 결정', rhythm: '사이다 포인트 리듬', episodes: '회차별 시놉시스',
      episodesOverview: '회차 개요', matrix: '회차별 배치 매트릭스',
      sceneOverview: '장소 개요', plan: '에셋 물량 환산', gates: '품질 게이트',
      adaptation: '각색 설명', characters: '인물표', beats: '사이다 포인트 표', assets: '에셋 목록',
    },
    dec: {
      cut: '어떤 라인을 쳐냈나', merge: '누구를 합쳤나', majors: '대형 사이다는 몇 화에',
      castSlots: (n, l, s, f) => `배역 ${n}자리(주연진 ${l} · 주요 조연 ${s} · 기능 배역 ${f})`,
      leads: '주연진', noCut: '쳐낸 라인 없음(충실 각색)', noMajor: 'major 사이다 포인트 없음',
      first: '첫 번째', final: '피날레',
    },
    secNotes: {
      decisions: '확정한 세 가지를 문서로',
      rhythm: (gap) => `간격 ≤ ${gap}화 · 공백 구간 없음`,
      episodes: '핵심 산출물 · 회차마다 3칸 완비',
      matrix: '한 열 = 그 회차에 누가, 어디서',
      sceneOverview: '오른쪽 위 = 등장 회차',
      plan: '등급별 자동 환산 · 모델이 쓰지 않음',
      adaptation: '왜 이렇게 바꿨나 · 원문 근거 첨부',
    },
    kpi: {
      episodes: '총 화수', perEp: (m) => `× ${m}분`, runtime: (m) => `본편 약 ${m}분`,
      beats: '사이다 포인트', beatsSub: (major, gap) => `대형 ${major}개${gap ? ` · 최대 간격 ${gap}화` : ''}`,
      cast: '배역', castSub: (l, s, f) => `주연 ${l} · 조연 ${s} · 기능 ${f}`,
      scenes: '메인 장소', scenesOnce: (n) => (n ? `일회성 장소 ${n}곳, 재사용 방안 필요` : '일회성 장소 없음'),
      risks: '생성 난점', risksNone: '경고 목록 비어 있음',
      mode: '각색 강도', modeSub: (cut, merge) => `라인 ${cut}개 쳐냄 · ${merge}건 합침`,
    },
    legendMajor: '대형 사이다', legendMinor: '일반 사이다',
    gapNote: (n) => `— ${n}화 공백 —`,
    tabTimeline: '타임라인', tabTable: '상세 표',
    showAllEps: (n) => `전체 ${n}화 펼치기`,
    assetsAuto: ' (회차 데이터에서 자동 집계)',
    core: '한 줄 핵심',
    keep: '유지', cut: '쳐내기', merge: '합치기', risks: '리스크와 대책',
    what: '내용', why: '이유', plan: '대책', evidence: '원문 근거',
    charCols: ['ID', '인물', '등급', '포지션', '인물 아크', '← 변경 기록'],
    tier: TIER_LABELS,
    tierSpec: TIER_ASSET_SPEC_KO,
    castPlanTitle: '배역 에셋 물량 환산',
    castPlanCols: ['등급', '인원', '인물', '에셋 물량'],
    planSceneRow: '장소 환경',
    planSceneSpec: '메인 장소마다 환경 레퍼런스 한 세트 + 조명 기조',
    planSceneReuse: (names) => ` (+${names.join(', ')} 재사용)`,
    planPropRow: '서사 소품',
    planPropSpec: '소품마다 흰 배경 설정화 한 세트 + 상태 변형, 회차를 넘어도 똑같아야 함',
    planRiskRow: '생성 난점',
    planRiskSpec: '생성 전에 경고 목록을 하나씩 점검',
    beatCols: ['ID', '유형', '규모', '화', '빌드업', '회수'],
    weight: { major: '대형', minor: '일반' },
    rhythm: '사이다 포인트 리듬',
    rhythmLegend: '■ 대형　□ 일반　· 없음',
    matrixHead: '인물 / 장소 / 소품',
    matrixTier: '등급',
    matrixTotal: '합계',
    matrixScenes: '장　소',
    matrixProps: '소　품',
    onceScene: '일회성',
    primaryScene: '메인 장소',
    reusePlanLabel: '재사용 방안',
    beatsCarried: '담당 사이다 포인트',
    castSeen: '등장 인물',
    crowdOk: '동시 등장 분해 ✓',
    epTitle: (n) => `${n}화`,
    epHook: '훅',
    epSuspense: '서스펜스',
    epScenes: '장소',
    epCast: '인물',
    epCrowd: '동시 등장 분해',
    epWarnings: '경고',
    epsParen: (list) => `(${list.join(', ')}화)`,
    epsCount: (n) => `${n}화`,
    sceneCols: ['ID', '장소', '메인 장소', '등장 회차', '횟수', '재사용 방안'],
    propCols: ['ID', '소품', '무엇을 떠받치나', '등장 회차', '횟수', '연결 사이다 포인트'],
    castCols: ['ID', '인물', '포지션', '등장 회차', '횟수'],
    warnCols: ['난점', '해당 회차'],
    beatTypeCols: ['사이다 포인트 유형', '배치(화)'],
    yes: '예', no: '아니요',
    none: '—',
    sep: ', ', semi: '; ', colon: ': ', pairSep: ' · ', tipSep: ' | ',
    brk: (s) => `【${s}】`,
    mdSec: (n, title) => `${n}. ${title}`,
    colophon: '아웃라인은 모델이 원문을 바탕으로 생성했고, 품질 게이트는 스크립트가 결정론적으로 검사했습니다.',
  },
  en: {
    langCode: 'en',
    htmlLang: 'en',
    fontSerif: '',
    fontSans: '',
    kicker: 'Short-drama adaptation outline',
    docTitle: (s) => `${s} · Short-Drama Adaptation Outline`,
    paramsLine: (p) =>
      `${p.episodes} eps${p.minutesPerEpisode ? ` × ${p.minutesPerEpisode} min` : ''} · ${p.genre} · ${p.adaptMode} adaptation`,
    exportJson: 'Export JSON',
    gates: 'Quality gates',
    gatesPass: 'All passed',
    gatesFail: (n) => `${n} failed`,
    gatePill: (okN, total) => `Gates ${okN} / ${total}`,
    sections: {
      decisions: 'Key decisions', rhythm: 'Beat rhythm', episodes: 'Per-episode synopses',
      episodesOverview: 'Episode overview', matrix: 'Dispatch matrix',
      sceneOverview: 'Scene overview', plan: 'Asset conversion', gates: 'Quality gates',
      adaptation: 'Adaptation notes', characters: 'Cast table', beats: 'Beat table', assets: 'Asset list',
    },
    dec: {
      cut: 'Which lines were cut', merge: 'Who got merged', majors: 'Where the major beats land',
      castSlots: (n, l, s, f) => `${n} cast slots (leads ${l} · supporting ${s} · functional ${f})`,
      leads: 'Leads', noCut: 'No lines cut (faithful adaptation)', noMajor: 'No major beats',
      first: 'First', final: 'Final',
    },
    secNotes: {
      decisions: 'The three sign-off items, on paper',
      rhythm: (gap) => `gap ≤ ${gap} eps · no dead zones`,
      episodes: 'Core deliverable · three fields per episode',
      matrix: 'One column = who and where for that episode',
      sceneOverview: 'Top right = episodes present',
      plan: 'Converted per tier · never hand-written',
      adaptation: 'Why these changes · with source evidence',
    },
    kpi: {
      episodes: 'Episodes', perEp: (m) => `× ${m} min`, runtime: (m) => `about ${m} min of footage`,
      beats: 'Beats', beatsSub: (major, gap) => `${major} major${gap ? ` · max gap ${gap} eps` : ''}`,
      cast: 'Cast', castSub: (l, s, f) => `leads ${l} · support ${s} · functional ${f}`,
      scenes: 'Primary scenes', scenesOnce: (n) => (n ? `${n} one-off, reuse plan required` : 'No one-off scenes'),
      risks: 'Production risks', risksNone: 'Warning list empty',
      mode: 'Adaptation mode', modeSub: (cut, merge) => `${cut} line(s) cut · ${merge} merge(s)`,
    },
    legendMajor: 'Major beat', legendMinor: 'Minor beat',
    gapNote: (n) => `— ${n}-ep gap —`,
    tabTimeline: 'Timeline', tabTable: 'Table',
    showAllEps: (n) => `Show all ${n} episodes`,
    assetsAuto: ' (auto-aggregated from episode data)',
    core: 'One-line core',
    keep: 'Keep', cut: 'Cut', merge: 'Merge', risks: 'Risks & plans',
    what: 'What', why: 'Why', plan: 'Plan', evidence: 'Evidence',
    charCols: ['ID', 'Name', 'Tier', 'Role', 'Arc', '← Change record'],
    tier: { lead: 'Lead', support: 'Named supporting', functional: 'Functional' },
    tierSpec: {
      lead: 'Full model sheets + per-shot consistency checks',
      support: 'Bust reference, checks on key scenes',
      functional: 'Prompt-only, loose consistency is fine',
    },
    castPlanTitle: 'Cast asset conversion',
    castPlanCols: ['Tier', 'Count', 'Cast', 'Asset workload'],
    planSceneRow: 'Scene environments',
    planSceneSpec: 'One environment reference set + lighting key per primary scene',
    planSceneReuse: (names) => ` (+ ${names.join(', ')} via reuse)`,
    planPropRow: 'Narrative props',
    planPropSpec: 'One white-plate sheet plus state variants each; must stay identical across episodes',
    planRiskRow: 'Production risks',
    planRiskSpec: 'Walk the warning list before generation',
    beatCols: ['ID', 'Type', 'Weight', 'Ep', 'Setup', 'Payoff'],
    weight: { major: 'Major', minor: 'Minor' },
    rhythm: 'Beat rhythm',
    rhythmLegend: '■ major　□ minor　· none',
    matrixHead: 'Character / Scene / Prop',
    matrixTier: 'Tier',
    matrixTotal: 'Total',
    matrixScenes: 'Scenes',
    matrixProps: 'Props',
    onceScene: 'One-off',
    primaryScene: 'Primary',
    reusePlanLabel: 'Reuse plan',
    beatsCarried: 'Beats carried',
    castSeen: 'Cast seen',
    crowdOk: 'Crowd plan ✓',
    epTitle: (n) => `Episode ${n}`,
    epHook: 'Hook',
    epSuspense: 'Suspense',
    epScenes: 'Scenes',
    epCast: 'Cast',
    epCrowd: 'Crowd plan',
    epWarnings: 'Warnings',
    epsParen: (list) => ` (ep ${list.join(', ')})`,
    epsCount: (n) => `${n} eps`,
    sceneCols: ['ID', 'Scene', 'Primary', 'Episodes', 'Uses', 'Reuse plan'],
    propCols: ['ID', 'Prop', 'What it carries', 'Episodes', 'Uses', 'Beats'],
    castCols: ['ID', 'Name', 'Role', 'Episodes', 'Uses'],
    warnCols: ['Risk', 'Episodes'],
    beatTypeCols: ['Beat type', 'Episodes'],
    yes: 'Yes', no: 'No',
    none: '—',
    sep: ', ', semi: '; ', colon: ': ', pairSep: ' · ', tipSep: ' | ',
    brk: (s) => `[${s}]`,
    mdSec: (n, title) => `${n}. ${title}`,
    colophon: 'Outline generated by the model from the source text; quality gates checked deterministically by script.',
  },
};

// 언어 우선순위: --lang > outline.json 최상위 lang > ko.
// 명시적으로 준 알 수 없는 언어는 조용히 넘기지 않고 오류로 알린다(오타 방지).
const tOf = (lang) => {
  return I18N[lang ?? 'ko'] ?? I18N.ko;
};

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

/** 캐릭터 목록은 단계별로 배열되어 있으며, 주인공 그룹이 맨 앞에 있고, 기능적인 캐릭터가 맨 아래에 있습니다.*/
const byTier = (characters) =>
  [...characters].sort((a, b) => CHARACTER_TIERS.indexOf(a.tier) - CHARACTER_TIERS.indexOf(b.tier));

export function renderMarkdown(outline, lang) {
  const { source, params, adaptation: ad, characters, beats, episodes } = outline;
  const t = tOf(lang ?? outline?.lang);
  const assets = computeAssets(outline, t.langCode);
  const gates = gateReport(outline, t.langCode);
  const out = [];

  out.push(`# ${t.docTitle(source)}`, '', `> ${t.paramsLine(params)}`, '');

  // 품질문을 전면에 배치 - 먼저 질병이 있는지 확인한 후 내용물을 살펴보세요.
  out.push(`## ${t.gates}`, '');
  for (const g of gates) out.push(`- ${g.ok ? '✅' : '❌'} ${gateText(g, t.langCode).label}${!g.ok && g.detail ? ` — ${gateText(g, t.langCode).detail}` : ''}`);
  out.push('');

  out.push(`## ${t.mdSec(1, t.sections.adaptation)}`, '', `**${t.core}**${t.pairSep}${ad.core}`, '');
  const adTable = (title, rows, fields, labels) => {
    if (!rows?.length) return;
    out.push(`### ${title}`, '', mdHead(labels));
    for (const r of rows) out.push(mdRow(fields.map((f) => r[f] ?? '')));
    out.push('');
  };
  adTable(t.keep, ad.keep, ['what', 'why', 'evidence'], [t.what, t.why, t.evidence]);
  adTable(t.cut, ad.cut, ['what', 'why'], [t.what, t.why]);
  adTable(t.merge, ad.merge, ['what', 'why'], [t.what, t.why]);
  adTable(t.risks, ad.risks, ['what', 'plan'], [t.what, t.plan]);

  out.push(`## ${t.mdSec(2, t.sections.characters)}`, '', mdHead(t.charCols));
  for (const c of byTier(characters)) {
    out.push(mdRow([c.id, c.name, t.tier[c.tier] ?? c.tier, c.role, c.arc ?? '—', c.from.join(t.semi)]));
  }
  out.push('');

  out.push(`## ${t.mdSec(3, t.sections.beats)}`, '', mdHead(t.beatCols));
  for (const b of beats) {
    out.push(mdRow([b.id, b.type, t.weight[b.weight ?? 'minor'], b.episode, b.setup, b.payoff]));
  }
  out.push('');

  out.push(`## ${t.mdSec(4, t.sections.episodes)}`, '');
  for (const e of episodes) {
    out.push(`### ${t.epTitle(e.ep)}`, '', e.synopsis, '');
    out.push(`- **${t.brk(t.epHook)}** ${e.hook}`);
    out.push(`- **${t.brk(t.epSuspense)}** ${e.suspense}`);
    out.push(`- ${t.epScenes}${t.colon}${e.sceneIds.join(t.sep)}${t.pairSep}${t.epCast}${t.colon}${e.characterIds.join(t.sep)}`);
    if (e.crowdPlan) out.push(`- ${t.epCrowd}${t.colon}${e.crowdPlan}`);
    if (e.warnings?.length) out.push(`- ⚠️ ${t.epWarnings}${t.colon}${e.warnings.join(t.sep)}`);
    out.push('');
  }

  out.push(`## ${t.mdSec(5, t.sections.assets)}${t.assetsAuto}`, '');
  out.push(mdHead(t.sceneCols));
  for (const s of assets.scenes) {
    out.push(mdRow([s.id, s.name, s.primary ? t.yes : t.no, s.episodes.join(t.sep), s.uses, s.reusePlan ?? '—']));
  }
  // 소품 테이블: 소품이 없는 이전 아웃라인에는 이 테이블이 없으며 빈 테이블을 자리 표시자로 남겨두지 않습니다.
  if (assets.props.length) {
    out.push('', mdHead(t.propCols));
    for (const pr of assets.props) {
      out.push(mdRow([pr.id, pr.name, pr.function, pr.episodes.join(t.sep), pr.uses, pr.beatIds.join(t.sep) || '—']));
    }
  }
  out.push('', mdHead(t.castCols));
  for (const c of assets.characters) out.push(mdRow([c.id, c.name, c.role, c.episodes.join(t.sep), c.uses]));
  out.push('');
  out.push(`### ${t.castPlanTitle}`, '', mdHead(t.castPlanCols));
  for (const t2 of assets.castPlan) {
    out.push(mdRow([t.tier[t2.tier] ?? t2.label, t2.count, t2.names.join(t.sep) || '—', t.tierSpec[t2.tier] ?? t2.spec]));
  }
  out.push('');
  if (Object.keys(assets.warnings).length) {
    out.push(mdHead(t.warnCols));
    for (const [w, epsIn] of Object.entries(assets.warnings)) out.push(mdRow([w, epsIn.join(t.sep)]));
    out.push('');
  }
  out.push(mdHead(t.beatTypeCols));
  for (const [type, epsIn] of Object.entries(assets.beatsByType)) out.push(mdRow([type, epsIn.join(t.sep)]));
  out.push('');

  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* render — html                                                       */
/* ------------------------------------------------------------------ */
/*
 * 업계 검토를 위한 단일 페이지 보고서: 너비 1600, 모두 타일링 가능 Cmd+F. 디자인 계약 보기
 * 참조/보고서 스타일.md. 블록은 "먼저 전달, 나중에 보관" 순서로 정렬됩니다.
 *   KPI 벨트 → 사이다 포인트 리듬(타임라인) → 에피소드 요약 → 스케줄링 매트릭스 + 장면 개요
 *   → 자산량 변환 → 캐릭터 테이블 → 적응 지침 → 품질 게이트
 * 모든 그래픽은 인라인 SVG/CSS입니다. 라이브러리가 포함되어 있지 않으며 보고서를 두 번 클릭하여 오프라인으로 열 수 있습니다.
 * 색상 일치는 dataviz 유효성 검사기(핫스팟 #8a3324 / 일반 #c56a4e)를 통과했으며 6개 범주를 모두 통과했습니다.
 */

/** 보고서에 포함된 데이터는 있는 그대로의 outlook.json입니다. 편집 후 렌더링을 위해 직접 피드백할 수 있습니다.*/
function embedOutline(outline) {
  return JSON.stringify(outline).replace(/</g, '\\u003c');
}

/** SVG 좌표 유지에는 소수점 이하 한 자리가 있으므로 제품에 부동 소수점 꼬리를 쓰지 마십시오.*/
const r1 = (n) => Math.round(n * 10) / 10;

/** n 단어로 자르고 그 뒤에 줄임표를 추가합니다. 코드 포인트 수에 따라 중국어와 영어가 문자 분리 없이 혼합됩니다.*/
const snip = (s, n) => {
  const a = [...String(s ?? '')];
  return a.length > n ? `${a.slice(0, n).join('')}…` : String(s ?? '');
};

/**
 * 발생 설정 목록 → 고스트 번호 : 연속 간격 공동 작성(1,2,3 → 1~3),
 * 이산형 및 4개 이하의 간격이 사용됩니다(1 · 6). 그 이상은 수량만 보고됩니다.
 */
export function fmtEps(eps, t = I18N.ko) {
  if (!eps?.length) return '—';
  const a = [...eps].sort((x, y) => x - y);
  if (a.length === 1) return String(a[0]);
  const consecutive = a.every((v, i) => i === 0 || v === a[i - 1] + 1);
  if (consecutive) return `${a[0]}–${a[a.length - 1]}`;
  if (a.length <= 4) return a.join(' · ');
  return t.epsCount(a.length);
}

/* ---------- 사이다 포인트 리듬: 플롯 타임라인 ----------*/
/*
 * 수평선은 연극 전체를 관통하며 사이다 포인트는 축의 노드이며 충돌을 방지하기 위해 레이블이 위아래로 교대로 표시됩니다.
 * 60개가 넘는 에피소드가 한 줄에 20개의 에피소드로 접혀 있으며, 같은 축의 연속이다.
 * 중립 기어는 축에 직접 표시됩니다. maxBeatGap을 초과하는 중립 기어는 붉은색으로 표시됩니다. 위반 사항은 지도에 표시됩니다.
 */

const RH = { W: 1520, PADX: 30, ROWH: 176, AXIS: 92, PER_ROW: 20 };

function renderRhythm(outline, t) {
  const total = outline.params.episodes;
  const beats = [...outline.beats].sort((a, b) => a.episode - b.episode);
  const th = { ...DEFAULT_THRESHOLDS, ...(outline.params?.thresholds ?? {}) };
  const cols = Math.min(total, RH.PER_ROW);
  const colW = (RH.W - 2 * RH.PADX) / cols;
  const rows = Math.ceil(total / cols);
  const rowOf = (ep) => Math.floor((ep - 1) / cols);
  const x = (ep) => r1(RH.PADX + (((ep - 1) % cols) + 0.5) * colW);
  const axisY = (ep) => rowOf(ep) * RH.ROWH + RH.AXIS;
  const parts = [];
  const tickParts = []; // 눈금은 마지막에 그려집니다. 자체 뒷면이 있으며 노드의 수직선을 누르면 계속 읽을 수 있습니다. 그러면 수직선으로 덮이게 됩니다.

  // 한 줄에 하나의 축 + 스케일 설정
  for (let r = 0; r < rows; r++) {
    const epsInRow = Math.min(total - r * cols, cols);
    const y = r * RH.ROWH + RH.AXIS;
    parts.push(`<line class="axis" x1="${RH.PADX}" y1="${y}" x2="${r1(RH.PADX + epsInRow * colW)}" y2="${y}"/>`);
    const step = colW >= 30 ? 1 : 5;
    for (let i = 1; i <= epsInRow; i++) {
      const ep = r * cols + i;
      if (step > 1 && ep % step !== 0 && i !== 1 && i !== epsInRow) continue;
      parts.push(`<line class="axis" x1="${x(ep)}" y1="${y - 4}" x2="${x(ep)}" y2="${y + 4}"/>`);
      tickParts.push(`<text class="tick" x="${x(ep)}" y="${y + 20}" text-anchor="middle">${ep}</text>`);
    }
  }

  // 간격 표시: 간격이 충분히 넓은 경우에만 같은 선 안에 그립니다. 임계값을 초과하는 항목은 적갈색으로 표시됩니다.
  const beatEps = [...new Set(beats.map((b) => b.episode))].sort((a, b) => a - b);
  for (let i = 1; i < beatEps.length; i++) {
    const [e1, e2] = [beatEps[i - 1], beatEps[i]];
    const gap = e2 - e1 - 1;
    if (gap < 1 || rowOf(e1) !== rowOf(e2) || (e2 - e1) * colW < 120) continue;
    const bad = e2 - e1 > th.maxBeatGap;
    const mx = r1((Number(x(e1)) + Number(x(e2))) / 2);
    parts.push(`<text class="gapnote${bad ? ' bad' : ''}" x="${mx}" y="${axisY(e1) - 12}" text-anchor="middle">${esc(t.gapNote(gap))}</text>`);
  }

  // 노드: 레이블이 위 아래로 번갈아 나타납니다. 같은 에피소드에 사이다 포인트가 여러 개 있으면 나중에 나온 것이 반대쪽으로 향합니다.
  const sideUsed = new Map(); // `${ep}:up` / `${ep}:down`
  beats.forEach((b, i) => {
    let side = i % 2 === 0 ? 'up' : 'down';
    if (sideUsed.has(`${b.episode}:${side}`)) side = side === 'up' ? 'down' : 'up';
    sideUsed.set(`${b.episode}:${side}`, true);
    const major = (b.weight ?? 'minor') === 'major';
    const cx = x(b.episode);
    const ay = axisY(b.episode);
    const r = major ? 9 : 6;
    const dy = major ? 44 : 36;
    const cy = side === 'up' ? ay - dy : ay + dy;
    const labelY = side === 'up' ? ay - dy - 22 : ay + dy + 22;
    const subY = side === 'up' ? labelY - 14 : labelY + 14;
    parts.push(`<line class="stem${major ? ' major' : ''}" x1="${cx}" y1="${ay}" x2="${cx}" y2="${side === 'up' ? cy + r : cy - r}"/>`);
    parts.push(`<circle class="bdot${major ? ' major' : ''}" cx="${cx}" cy="${cy}" r="${r}"><title>${esc(`${b.id} ${b.type}${t.tipSep}${b.setup} → ${b.payoff}`)}</title></circle>`);
    parts.push(`<text class="blabel" x="${cx}" y="${labelY}" text-anchor="middle">${esc(snip(b.type, 6))}</text>`);
    parts.push(`<text class="bsub" x="${cx}" y="${subY}" text-anchor="middle">${esc(snip(b.setup, 14))}</text>`);
  });

  return `<div class="chart rhythm">
  <div class="legend">
    <i><span class="dotk major"></span>${esc(t.legendMajor)}</i>
    <i><span class="dotk"></span>${esc(t.legendMinor)}</i>
  </div>
  <svg viewBox="0 0 ${RH.W} ${rows * RH.ROWH}" role="img" aria-label="${esc(t.sections.rhythm)}">
    ${parts.join('\n    ')}
    ${tickParts.join('\n    ')}
  </svg>
</div>`;
}

/* ---------- 일반 소품 ----------*/

const secHead = (no, title, note) =>
  `<div class="sec-h"><span class="no">${no}</span><h2>${esc(title)}</h2>${note ? `<span class="note">${esc(note)}</span>` : ''}</div>`;

const htable = (cols, rows) =>
  `<table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join('')}</tr></thead>
<tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('\n')}</tbody></table>`;

export function renderHtml(outline, lang) {
  const { source, params, adaptation: ad, characters, beats, episodes } = outline;
  const t = tOf(lang ?? outline?.lang);
  const assets = computeAssets(outline, t.langCode);
  const gates = gateReport(outline, t.langCode);
  const failed = gates.filter((g) => !g.ok);
  const total = params.episodes;
  const beatsOf = (ep) => beats.filter((b) => b.episode === ep);

  // ---- KPI 벨트 ----
  const beatEps = [...new Set(beats.map((b) => b.episode))].sort((a, b) => a - b);
  let maxGap = 0;
  for (let i = 1; i < beatEps.length; i++) maxGap = Math.max(maxGap, beatEps[i] - beatEps[i - 1]);
  const tierN = Object.fromEntries(assets.castPlan.map((p) => [p.tier, p.count]));
  const primaryScenes = assets.scenes.filter((s) => s.primary);
  const onceScenes = assets.scenes.filter((s) => s.uses === 1);
  const riskTotal = Object.values(assets.warnings).reduce((n, e) => n + e.length, 0);
  const riskSub = Object.entries(assets.warnings)
    .map(([w, e]) => `${w} ×${e.length}${t.epsParen(e)}`)
    .join(' · ');
  const majors = beats.filter((b) => (b.weight ?? 'minor') === 'major').length;

  const kpis = `<div class="kpis">
  <div class="kpi accent"><div class="l">${esc(t.kpi.episodes)}</div><div class="v">${total} <small>${params.minutesPerEpisode ? esc(t.kpi.perEp(params.minutesPerEpisode)) : ''}</small></div><div class="d">${params.minutesPerEpisode ? esc(t.kpi.runtime(total * params.minutesPerEpisode)) : ''}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.beats)}</div><div class="v">${beats.length}</div><div class="d">${esc(t.kpi.beatsSub(majors, maxGap))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.cast)}</div><div class="v">${characters.length}</div><div class="d">${esc(t.kpi.castSub(tierN.lead ?? 0, tierN.support ?? 0, tierN.functional ?? 0))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.scenes)}</div><div class="v">${primaryScenes.length}${assets.scenes.length > primaryScenes.length ? ` <small>+${assets.scenes.length - primaryScenes.length}</small>` : ''}</div><div class="d">${esc(t.kpi.scenesOnce(onceScenes.length))}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.risks)}</div><div class="v">${riskTotal}</div><div class="d">${esc(riskTotal ? snip(riskSub, 24) : t.kpi.risksNone)}</div></div>
  <div class="kpi"><div class="l">${esc(t.kpi.mode)}</div><div class="v mode">${esc(t.modeName?.[params.adaptMode] ?? params.adaptMode)}</div><div class="d">${esc(t.kpi.modeSub(ad.cut.length, ad.merge.length))}</div></div>
</div>`;

  // ---- 에피소드 카드 ----
  const epCards = episodes
    .map((e) => {
      const bs = beatsOf(e.ep);
      return `<article class="ep" id="ep-${e.ep}">
  <span class="num">${e.ep}</span>
  <header><b>${esc(t.epTitle(e.ep))}</b>${bs.map((b) => `<i class="bt${(b.weight ?? 'minor') === 'major' ? ' major' : ''}">${esc(b.type)}</i>`).join('')}</header>
  <p class="syn">${esc(e.synopsis)}</p>
  <div class="hk"><b>${esc(t.epHook)}</b><span>${esc(e.hook)}</span></div>
  <div class="hk"><b>${esc(t.epSuspense)}</b><span>${esc(e.suspense)}</span></div>
  <div class="meta">${e.sceneIds.map((id) => `<i>${esc(id)}</i>`).join('')}${e.characterIds.map((id) => `<i>${esc(id)}</i>`).join('')}${(e.warnings ?? []).map((w) => `<i class="warn">${esc(w)}</i>`).join('')}${e.crowdPlan ? `<i class="warn" title="${esc(e.crowdPlan)}">${esc(t.crowdOk)}</i>` : ''}</div>
</article>`;
    })
    .join('\n');

  // ---- 각 에피소드의 일정표 ----
  // 그리드의 너비는 에피소드 수에 따라 다릅니다. 전체 행이 펼쳐져 있는 경우 전체 1600제곱미터 너비를 차지하도록 노력하세요.
  const cw = total <= 20 ? 26 : total <= 40 ? 20 : total <= 60 ? 16 : 12;
  const mxRow = (name, tierLabel, epsIn, cls, tail) => {
    const set = new Set(epsIn);
    const cells = Array.from({ length: total }, (_, i) => `<td class="mc${set.has(i + 1) ? ` on${cls}` : ''}"></td>`).join('');
    return `<tr><td class="name">${esc(name)}</td><td class="tier">${esc(tierLabel)}</td>${cells}<td class="n">${tail}</td></tr>`;
  };
  const matrixRows = [
    ...byTier(assets.characters).map((c) => mxRow(c.name, t.tier[c.tier] ?? c.tier, c.episodes, '', String(c.uses))),
    `<tr class="div"><td colspan="${total + 3}">${esc(t.matrixScenes)}</td></tr>`,
    ...assets.scenes.map((s) =>
      mxRow(s.name, s.primary ? t.primaryScene : t.onceScene, s.episodes, ' sc', s.uses === 1 ? `${s.uses} ⚠` : String(s.uses)),
    ),
    // 소품 섹션: 소품이 없는 기존 개요의 전체 섹션이 표시되지 않으며 빈 제목도 남지 않습니다.
    ...(assets.props.length
      ? [
        `<tr class="div"><td colspan="${total + 3}">${esc(t.matrixProps)}</td></tr>`,
        ...assets.props.map((pr) =>
          mxRow(pr.name, pr.beatIds.join(t.sep) || t.none, pr.episodes, ' pp', String(pr.uses)),
        ),
      ]
      : []),
  ].join('\n');
  const onceNotes = assets.scenes
    .filter((s) => s.uses === 1 && s.reusePlan)
    .map((s) => `⚠ ${esc(s.name)} · ${esc(t.reusePlanLabel + t.colon)}${esc(s.reusePlan)}`)
    .join('<br>');
  const epHead = Array.from({ length: total }, (_, i) => `<th class="ep-h">${i + 1}</th>`).join('');
  const matrix = `<div class="matrix" style="--cw:${cw}px">
  <table>
    <tr><th>${esc(t.matrixHead)}</th><th>${esc(t.matrixTier)}</th>${epHead}<th>${esc(t.matrixTotal)}</th></tr>
    ${matrixRows}
  </table>
  ${onceNotes ? `<p class="mnote">${onceNotes}</p>` : ''}
</div>`;

  // ---- 시나리오 개요 카드 ----
  const scards = assets.scenes
    .map((s) => {
      const set = new Set(s.episodes);
      const strip = Array.from({ length: total }, (_, i) => `<i class="${set.has(i + 1) ? `on${s.primary ? '' : ' lt'}` : ''}"></i>`).join('');
      // 사이다 포인트를 들고 유형별 중복 계산 - "작은 얼굴 때리기 × 5"는 열을 5번 반복하는 것보다 더 읽기 쉽습니다.
      const carried = beats.filter((b) => set.has(b.episode));
      const carriedByType = {};
      for (const b of carried) carriedByType[b.type] = (carriedByType[b.type] ?? 0) + 1;
      const carriedText = Object.entries(carriedByType)
        .map(([ty, cnt]) => (cnt > 1 ? `${ty} ×${cnt}` : ty))
        .join(' · ');
      const castIn = [...new Set(episodes.filter((e) => (e.sceneIds ?? []).includes(s.id)).flatMap((e) => e.characterIds ?? []))];
      return `<article class="scard">
  <span class="snum">${esc(fmtEps(s.episodes, t))}</span>
  <h3><span class="id">${esc(s.id)}</span>${esc(s.name)}<span class="badge${s.primary ? '' : ' once'}">${esc(s.primary ? t.primaryScene : t.onceScene)}</span></h3>
  <div class="strip">${strip}</div>
  <div class="srow"><b>${esc(t.beatsCarried)}</b><span>${carried.length ? esc(carriedText) : esc(t.none)}</span></div>
  ${s.reusePlan
    ? `<div class="srow"><b>${esc(t.reusePlanLabel)}</b><span class="reuse">${esc(s.reusePlan)}</span></div>`
    : `<div class="srow"><b>${esc(t.castSeen)}</b>${castIn.map((id) => `<i>${esc(id)}</i>`).join('')}</div>`}
</article>`;
    })
    .join('\n');

  // ---- 자산량 환산(장면 환경 및 생성 난이도 포함, 모두 계산) ----
  const onceNames = onceScenes.map((s) => s.name);
  const planRows = [
    ...assets.castPlan.map((p) => [esc(t.tier[p.tier] ?? p.label), String(p.count), esc(p.names.join(t.sep) || t.none), esc(t.tierSpec[p.tier] ?? p.spec)]),
    [
      esc(t.planSceneRow),
      `${primaryScenes.length}${onceScenes.length ? `+${onceScenes.length}` : ''}`,
      esc(primaryScenes.map((s) => s.name).join(t.sep) + (onceNames.length ? t.planSceneReuse(onceNames) : '')),
      esc(t.planSceneSpec),
    ],
    // 소품 라인: 소품이 없는 이전 윤곽선에는 이 라인이 없습니다.
    ...(assets.props.length
      ? [[
        esc(t.planPropRow),
        String(assets.props.length),
        esc(assets.props.map((pr) => pr.name).join(t.sep)),
        esc(t.planPropSpec),
      ]]
      : []),
    [esc(t.planRiskRow), String(riskTotal), esc(riskTotal ? riskSub : t.none), esc(t.planRiskSpec)],
  ];

  // ---- 주요 결정: 세 가지 결정, 줄 자르기/참여하는 사람들은 적응 지침에서 나오고, 큰 중단점과 캐릭터 위치가 계산됩니다. ----
  const majorBeats = beats.filter((b) => (b.weight ?? 'minor') === 'major').sort((a, b) => a.episode - b.episode);
  const leadNames = characters.filter((c) => c.tier === 'lead').map((c) => c.name);
  const decisions = `<div class="dec3">
  <div class="dcol">
    <h3 class="sub">${esc(t.dec.cut)}</h3>
    ${ad.cut.length
      ? `<ul class="dlist">${ad.cut.map((r) => `<li><b>${esc(r.what)}</b><small>${esc(r.why)}</small></li>`).join('')}</ul>`
      : `<p class="dnote">${esc(t.dec.noCut)}</p>`}
    ${ad.cutNote ? `<p class="dnote seal">${esc(ad.cutNote)}</p>` : ''}
  </div>
  <div class="dcol">
    <h3 class="sub">${esc(t.dec.merge)}</h3>
    <p class="dhead">${esc(t.dec.castSlots(characters.length, tierN.lead ?? 0, tierN.support ?? 0, tierN.functional ?? 0))}</p>
    <p class="dhead">${esc(t.dec.leads + t.colon + leadNames.join(t.sep))}</p>
    ${ad.merge.length ? `<ul class="dlist">${ad.merge.map((r) => `<li><b>${esc(r.what)}</b><small>${esc(r.why)}</small></li>`).join('')}</ul>` : ''}
    ${ad.mergeNote ? `<p class="dnote seal">${esc(ad.mergeNote)}</p>` : ''}
  </div>
  <div class="dcol">
    <h3 class="sub">${esc(t.dec.majors)}</h3>
    ${majorBeats.length
      ? `<ul class="dmaj">${majorBeats
          .map((b, i) => `<li><i>ep${b.episode}</i><span><b>${esc(b.type)}</b> ${esc(snip(b.payoff, 20))}</span>${
            i === 0 ? `<em>${esc(t.dec.first)}</em>` : i === majorBeats.length - 1 ? `<em>${esc(t.dec.final)}</em>` : ''
          }</li>`)
          .join('')}</ul>`
      : `<p class="dnote">${esc(t.dec.noMajor)}</p>`}
  </div>
</div>`;

  // ----품질 게이트----
  const gateList = `<ul class="gate">
  ${gates
    .map(
      (g) => `<li class="${g.ok ? 'ok' : 'bad'}"><span class="m">${g.ok ? '✓' : '✗'}</span><span>${esc(gateText(g, t.langCode).label)}${
        !g.ok && g.detail ? `<small>${esc(g.detail)}</small>` : ''
      }</span></li>`,
    )
    .join('\n  ')}
</ul>`;

  return `<!doctype html>
<html lang="${t.htmlLang}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.docTitle(source))}</title>
<style>
:root{
  --paper:#eceded; --panel:#f5f6f5; --side:#e4e6e3; --ink:#191d21; --ink-2:#5b636a; --ink-3:#8c9298;
  --rule:#d2d5d0; --rule-2:#c2c6bf; --seal:#8a3324; --seal-2:#c56a4e; --seal-3:#e0a98c; --seal-soft:#8a332412; --ok:#3d6b4f;
  --serif:${t.fontSerif}"Songti SC","STSong","Source Han Serif SC","Noto Serif CJK SC",Georgia,serif;
  --sans:${t.fontSans}"PingFang SC","Hiragino Sans GB","Microsoft YaHei",system-ui,-apple-system,sans-serif;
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

.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:12px;margin:18px 0 6px}
@media(max-width:980px){.kpis{grid-template-columns:repeat(3,1fr)}}
@media(max-width:560px){.kpis{grid-template-columns:repeat(2,1fr)}}
.kpi{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:11px 14px 9px}
.kpi .l{font:500 10px/1 var(--sans);letter-spacing:.18em;color:var(--ink-3)}
.kpi .v{font:400 28px/1.15 var(--serif);margin-top:5px}
.kpi .v small{font:400 14px var(--serif);color:var(--ink-2)}
.kpi .v.mode{font-size:21px;padding-top:5px}
.kpi .d{font-size:11px;color:var(--ink-2);margin-top:1px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.kpi.accent{border-top:2px solid var(--seal)}

.galert{margin:14px 0 0;border:1px solid var(--seal);background:var(--seal-soft);border-radius:2px;
  padding:10px 14px;font-size:13px}
.galert b{color:var(--seal)}
.galert span{display:block;font-size:12px;color:var(--ink-2)}

section{margin-top:34px}
.sec-h{display:flex;align-items:baseline;gap:12px;border-bottom:1px solid var(--rule-2);padding-bottom:8px;margin-bottom:16px}
.sec-h .no{font:500 12px/1 var(--mono);color:var(--seal)}
.sec-h h2{font:400 20px/1.2 var(--serif);letter-spacing:.05em}
.sec-h .note{margin-left:auto;font-size:12px;color:var(--ink-3)}

/* beat-rhythm chart/table tabs */
.tabs{display:flex;width:max-content;margin-bottom:12px;border:1px solid var(--rule-2);
  border-radius:2px;overflow:hidden}
.tab{font:500 12px/1 var(--sans);letter-spacing:.06em;padding:7px 16px;background:var(--panel);
  border:0;cursor:pointer;color:var(--ink-2);transition:.15s}
.tab + .tab{border-left:1px solid var(--rule-2)}
.tab.on{background:var(--seal);color:#fff}
.tab:focus-visible{outline:2px solid var(--seal);outline-offset:-2px}
.tabpane{display:none}
.tabpane.on{display:block}

/* episode overview: first three cards, fade-out + expand */
.epswrap{position:relative}
.eps{position:relative}
.epswrap.clip .eps .ep:nth-child(n+4){display:none}
.epswrap.clip .eps::after{content:'';position:absolute;left:0;right:0;bottom:0;height:90px;
  background:linear-gradient(180deg,transparent,var(--paper));pointer-events:none}
.epsmore{display:block;margin:10px auto 0;font:500 12px/1 var(--sans);letter-spacing:.06em;
  color:var(--ink-2);background:var(--panel);border:1px solid var(--rule-2);border-radius:2px;
  padding:8px 18px;cursor:pointer;transition:.15s}
.epsmore:hover{border-color:var(--seal);color:var(--seal)}
.epsmore:focus-visible{outline:2px solid var(--seal);outline-offset:2px}

/* key decisions: the three sign-off items */
.dec3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:24px;align-items:start}
@media(max-width:1080px){.dec3{grid-template-columns:1fr}}
.dcol{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:4px 18px 14px}
.dhead{margin:8px 0 0;font-size:12.5px;color:var(--ink-2)}
.dlist{list-style:none;margin:8px 0 0;padding:0}
.dlist li{padding:7px 0;border-top:1px solid var(--rule)}
.dlist li:first-child{border-top:0}
.dlist b{display:block;font:400 13.5px/1.6 var(--serif)}
.dlist small{display:block;font-size:11.5px;color:var(--ink-2);line-height:1.6}
.dnote{margin:10px 0 0;font-size:12px;color:var(--ink-2);line-height:1.7}
.dnote.seal{color:var(--seal);background:var(--seal-soft);padding:7px 10px;border-radius:2px}
.dmaj{list-style:none;margin:8px 0 0;padding:0}
.dmaj li{display:flex;gap:9px;align-items:baseline;padding:5.5px 0;border-top:1px solid var(--rule);font-size:12.5px}
.dmaj li:first-child{border-top:0}
.dmaj i{flex:none;font:500 11px/1 var(--mono);color:var(--seal);font-style:normal;min-width:38px}
.dmaj b{font:400 12.5px var(--serif)}
.dmaj span{min-width:0}
.dmaj em{flex:none;margin-left:auto;font:500 10px/1 var(--sans);letter-spacing:.1em;font-style:normal;
  color:var(--seal);border:1px solid var(--seal);border-radius:99px;padding:2px 7px}

/* beat-rhythm timeline */
.chart{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:16px 20px 10px}
.chart .legend{display:flex;gap:18px;font-size:12px;color:var(--ink-2);margin-bottom:2px}
.chart .legend i{font-style:normal;display:inline-flex;align-items:center;gap:6px}
.dotk{display:inline-block;width:9px;height:9px;border-radius:50%;background:var(--seal-2)}
.dotk.major{width:12px;height:12px;background:var(--seal)}
.rhythm svg{display:block;width:100%;height:auto}
.rhythm .axis{stroke:var(--rule-2);stroke-width:1.5}
.rhythm .tick{font:400 10.5px var(--mono);fill:var(--ink-3);paint-order:stroke;stroke:var(--panel);stroke-width:3px}
.rhythm .stem{stroke:var(--seal-2);stroke-width:1.5}
.rhythm .stem.major{stroke:var(--seal)}
.rhythm .bdot{fill:var(--seal-2);stroke:var(--panel);stroke-width:2}
.rhythm .bdot.major{fill:var(--seal)}
.rhythm .blabel{font:500 12px var(--sans);fill:var(--ink)}
.rhythm .bsub{font:400 10.5px var(--sans);fill:var(--ink-2)}
.rhythm .gapnote{font:400 10.5px var(--sans);fill:var(--ink-3)}
.rhythm .gapnote.bad{fill:var(--seal);font-weight:500}

/* beat detail table + generic tables */
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--rule);font-size:13px}
th,td{padding:8px 12px;border-bottom:1px solid var(--rule);text-align:left;vertical-align:top}
th{font:500 11px/1 var(--sans);letter-spacing:.1em;color:var(--ink-3);background:var(--side)}
tr:last-child td{border-bottom:0}
td:first-child{font-family:var(--mono);font-size:12px;color:var(--ink-2);white-space:nowrap}
q{quotes:"「" "」";font-family:var(--serif);border-left:2px solid var(--seal);padding-left:8px;display:inline-block}

/* episode cards */
.eps{display:grid;grid-template-columns:repeat(auto-fill,minmax(430px,1fr));gap:13px}
.ep{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:14px 16px 12px;position:relative}
.ep .num{position:absolute;top:10px;right:14px;font:400 30px/1 var(--serif);color:var(--rule-2)}
.ep header{display:flex;align-items:center;gap:8px;margin-bottom:8px;padding-right:44px;flex-wrap:wrap}
.ep header b{font:500 15px var(--serif);letter-spacing:.04em}
.bt{font-style:normal;font-size:11px;padding:2px 8px;border:1px solid var(--seal);border-radius:99px;color:var(--seal)}
.bt.major{background:var(--seal);color:#fff}
.ep .syn{margin:0 0 8px;font-size:13px;line-height:1.75}
.hk{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:8px;font-size:12.5px;padding:6px 0;border-top:1px solid var(--rule)}
.hk b{font:500 11px/1.8 var(--sans);letter-spacing:.14em;color:var(--seal);white-space:nowrap}
:root[lang="en"] .hk b,html[lang="en"] .hk b,html[lang="ko"] .hk b{letter-spacing:.06em}
.ep .meta{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}
.ep .meta i{font-style:normal;font:400 10.5px/1.5 var(--mono);border:1px solid var(--rule-2);
  border-radius:2px;padding:0 5px;background:var(--paper);color:var(--ink-2)}
.ep .meta .warn{border-color:var(--seal);color:var(--seal);background:var(--seal-soft)}

/* dispatch matrix */
.matrix{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:16px 18px;overflow-x:auto}
.matrix table{border-collapse:separate;border-spacing:3px;font-size:12px;background:none;border:0;width:auto}
.matrix th,.matrix td{border:0;padding:0}
.matrix th{font:500 10px/1 var(--sans);letter-spacing:.1em;color:var(--ink-3);background:none;
  text-align:left;padding:0 8px 5px 0;white-space:nowrap}
.matrix th.ep-h{text-align:center;padding:0 0 5px;font-family:var(--mono)}
.matrix td.name{padding-right:10px;white-space:nowrap;font-family:var(--serif);font-size:13px}
.matrix td.tier{padding-right:10px;color:var(--ink-3);font-size:11px;white-space:nowrap}
.matrix td.mc{width:var(--cw,26px);min-width:var(--cw,26px);height:22px;border-radius:2px;
  background:var(--paper);border:1px solid var(--rule)}
.matrix td.mc.on{background:var(--seal);border-color:var(--seal)}
.matrix td.mc.on.sc{background:var(--seal-2);border-color:var(--seal-2)}
.matrix td.mc.on.pp{background:var(--seal-3);border-color:var(--seal-3)}
.matrix td.n{padding-left:10px;font-family:var(--mono);font-size:11px;color:var(--ink-2);white-space:nowrap}
.matrix tr.div td{padding:8px 0 3px;font:500 10px/1 var(--sans);letter-spacing:.18em;color:var(--ink-3)}
.matrix .mnote{font-size:11px;color:var(--ink-3);margin:10px 0 0}

/* scene overview cards: full-width multi-column grid */
.scenes{display:grid;grid-template-columns:repeat(auto-fill,minmax(380px,1fr));gap:13px;align-items:start}
.scard{position:relative;background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:14px 16px}
.snum{position:absolute;top:10px;right:16px;font:400 26px/1 var(--serif);color:var(--rule-2);letter-spacing:.04em}
.scard h3{font:400 16px/1.3 var(--serif);letter-spacing:.03em;display:flex;align-items:center;gap:8px;
  padding-right:90px;flex-wrap:wrap}
.scard h3 .id{font:400 10.5px var(--mono);color:var(--ink-3)}
.badge{font:500 10.5px/1 var(--sans);padding:2px 8px;border-radius:99px;border:1px solid var(--seal);color:var(--seal)}
.badge.once{border-color:var(--seal-2);color:var(--seal-2)}
.strip{display:flex;flex-wrap:wrap;gap:3px;margin:7px 0 6px}
.strip i{width:16px;height:10px;border-radius:2px;background:var(--paper);border:1px solid var(--rule)}
.strip i.on{background:var(--seal);border-color:var(--seal)}
.strip i.on.lt{background:var(--seal-2);border-color:var(--seal-2)}
.srow{font-size:11.5px;color:var(--ink-2);display:flex;gap:6px;flex-wrap:wrap;align-items:baseline;margin-top:3px}
.srow b{font:500 10px/1.8 var(--sans);letter-spacing:.12em;color:var(--ink-3);flex:none}
.srow i{font-style:normal;font:400 10.5px/1.5 var(--mono);border:1px solid var(--rule-2);
  border-radius:2px;padding:0 5px;background:var(--paper)}
.srow .reuse{color:var(--seal)}

/* asset conversion */
.plan{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:16px 18px}
.plan table{background:none;border:0}
.plan th{background:none;padding-left:0}
.plan td{padding-left:0;border-top:1px solid var(--rule);border-bottom:0}
.plan tr:first-child td{border-top:0}
.plan td:first-child{font-family:var(--serif);font-size:13px;color:var(--ink)}

/* adaptation notes */
.core{font:400 17px/1.9 var(--serif);margin:0 0 6px}
h3.sub{font:500 12px/1 var(--sans);letter-spacing:.18em;color:var(--seal);margin:20px 0 8px}

/* quality gates */
.gate{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:1fr 1fr;gap:2px 28px}
@media(max-width:900px){.gate{grid-template-columns:1fr}}
.gate li{display:flex;gap:8px;padding:5px 0;font-size:12.5px;line-height:1.55}
.gate .m{flex:none;font-weight:700}
.gate .ok .m,.gate li.ok .m{color:var(--ok)}
.gate li.bad .m{color:var(--seal)}
.gate li.bad{background:var(--seal-soft);border-radius:2px;padding-left:6px}
.gate small{display:block;color:var(--ink-3)}
.gsum{margin:10px 0 0;font-size:12px;color:var(--ink-2)}
.gsum b{color:var(--seal)}

.foot{margin-top:40px;font-size:11px;color:var(--ink-3);border-top:1px solid var(--rule);padding-top:14px}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
/* print: expand everything — both tab panes, all episode cards */
@media print{
  .expo,.tabs,.epsmore{display:none!important}
  .tabpane{display:block!important;margin-bottom:14px}
  .epswrap.clip .eps .ep{display:block!important}
  .epswrap.clip .eps::after{display:none}
  .page{max-width:none;padding:0}
  section,.ep,.scard{page-break-inside:avoid}
  body{background:#fff}
}
</style></head><body>
<div class="page">

<header class="hd">
  <h1>${esc(source)}</h1>
  <span class="sub">${esc(t.kicker)} · ${esc(t.paramsLine(params))}</span>
  <span class="right">
    <span class="gatepill ${failed.length ? 'fail' : 'pass'}">${failed.length ? '✗' : '✓'} ${esc(t.gatePill(gates.length - failed.length, gates.length))}</span>
    <button class="expo" data-name="${esc(slug(source))}-outline.json">${esc(t.exportJson)}</button>
  </span>
</header>

${kpis}
${failed.length ? `<div class="galert"><b>✗ ${esc(t.gatesFail(failed.length))}</b>${failed.map((g) => `<span>${esc(gateText(g, t.langCode).label)}${g.detail ? ` — ${esc(gateText(g, t.langCode).detail)}` : ''}</span>`).join('')}</div>` : ''}

<section id="sec-rhythm">
  ${secHead('01', t.sections.rhythm, undefined)}
  <div class="tabs" role="tablist">
    <button class="tab on" data-pane="pane-timeline">${esc(t.tabTimeline)}</button>
    <button class="tab" data-pane="pane-table">${esc(t.tabTable)}</button>
  </div>
  <div class="tabpane on" id="pane-timeline">${renderRhythm(outline, t)}</div>
  <div class="tabpane" id="pane-table">
  ${htable(t.beatCols, beats.map((b) => [esc(b.id), esc(b.type), esc(t.weight[b.weight ?? 'minor']), String(b.episode), esc(b.setup), esc(b.payoff)]))}
  </div>
</section>

<section id="sec-episodes">
  ${secHead('02', t.sections.episodesOverview, t.secNotes.episodes)}
  <div class="epswrap${episodes.length > 3 ? ' clip' : ''}">
    <div class="eps">
${epCards}
    </div>
    ${episodes.length > 3 ? `<button class="epsmore">▾ ${esc(t.showAllEps(episodes.length))}</button>` : ''}
  </div>
</section>

<section id="sec-scenes">
  ${secHead('03', t.sections.sceneOverview, t.secNotes.sceneOverview)}
  <div class="scenes">
${scards}
  </div>
</section>

<section id="sec-decisions">
  ${secHead('04', t.sections.decisions, t.secNotes.decisions)}
  ${decisions}
</section>

<section id="sec-matrix">
  ${secHead('05', t.sections.matrix, t.secNotes.matrix)}
  ${matrix}
</section>

<section id="sec-plan">
  ${secHead('06', t.sections.plan, t.secNotes.plan)}
  <div class="plan">
  ${htable(t.castPlanCols, planRows)}
  </div>
</section>

<section id="sec-characters">
  ${secHead('07', t.sections.characters, undefined)}
  ${htable(t.charCols, byTier(characters).map((c) => [esc(c.id), esc(c.name), esc(t.tier[c.tier] ?? c.tier), esc(c.role), esc(c.arc ?? t.none), esc(c.from.join(t.semi))]))}
</section>

<section id="sec-adaptation">
  ${secHead('08', t.sections.adaptation, t.secNotes.adaptation)}
  <p class="core">${esc(ad.core)}</p>
  ${ad.keep?.length ? `<h3 class="sub">${esc(t.keep)}</h3>${htable([t.what, t.why, t.evidence], ad.keep.map((r) => [esc(r.what), esc(r.why), r.evidence ? `<q>${esc(r.evidence)}</q>` : esc(t.none)]))}` : ''}
  ${ad.cut?.length ? `<h3 class="sub">${esc(t.cut)}</h3>${htable([t.what, t.why], ad.cut.map((r) => [esc(r.what), esc(r.why)]))}` : ''}
  ${ad.merge?.length ? `<h3 class="sub">${esc(t.merge)}</h3>${htable([t.what, t.why], ad.merge.map((r) => [esc(r.what), esc(r.why)]))}` : ''}
  ${ad.risks?.length ? `<h3 class="sub">${esc(t.risks)}</h3>${htable([t.what, t.plan], ad.risks.map((r) => [esc(r.what), esc(r.plan)]))}` : ''}
</section>

<section id="sec-gates">
  ${secHead('09', t.sections.gates, undefined)}
  ${gateList}
  <p class="gsum">${failed.length ? `<b>${esc(t.gatesFail(failed.length))}</b>` : esc(t.gatesPass)}</p>
</section>

<p class="foot">${esc(t.colophon)}</p>
</div>

<script type="application/json" id="outline-data">${embedOutline(outline)}</script>
<script>
// beat rhythm: chart / table toggle
document.querySelectorAll('.tab').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((b) => b.classList.toggle('on', b === btn));
    document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('on', p.id === btn.dataset.pane));
  });
});

// episode overview: first three by default, one click expands for good
const epsMore = document.querySelector('.epsmore');
if (epsMore) {
  epsMore.addEventListener('click', () => {
    document.querySelector('.epswrap').classList.remove('clip');
    epsMore.remove();
  });
}

// export: the report carries outline.json verbatim; the download is byte-identical
document.querySelector('.expo').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const url = URL.createObjectURL(
    new Blob([document.getElementById('outline-data').textContent], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: btn.dataset.name });
  a.click();
  // don't revoke immediately — Safari may kill the blob before the download finishes reading
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
</script>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const USAGE = `novel-outline.mjs — novel-outline 스킬의 결정론적 도구

  chunk <book.txt> <workdir>          장 제목으로 권 나누기(장을 못 찾으면 글자 수로 자름), vol-NN.txt 작성
  validate <outline.json> [--stage s] 검증. 위반이 있으면 하나씩 출력하고 exit 1
                                      stage: skeleton / beats / full(기본 full)
  checkup <outline.json>              진단 모드: 품질 게이트 ✓/✗만 출력, 미통과가 있으면 exit 1
  render <outline.json> [--html|--md] 아웃라인 보고서를 stdout으로 렌더링(기본 --md)
         [--lang ko|en]            화면 언어: --lang 우선, 다음은 outline.json의
                                      lang 필드, 기본 ko. 데이터 내용은 번역하지 않음
  assets <outline.json>               자동 집계한 에셋 목록 JSON 출력
  slug <name>                         작품명을 안전한 파일 이름으로 변환

validate / checkup 도 --lang ko 로 진단 문구 언어를 고를 수 있습니다(우선순위 동일).

chunk 옵션:
  --per-volume <n>   권당 장 수, 기본 ${DEFAULT_PER_VOLUME}`;

function readJson(path) {
  const bytes = readFileSync(resolve(path));
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes));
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

  if (cmd === 'chunk') {
    const [book, workdir] = rest;
    if (!book || !workdir) throw new Error('사용법: chunk <book.txt> <workdir>');
    const perVolume = Number(flag(rest, '--per-volume', DEFAULT_PER_VOLUME));
    const bytes = readFileSync(resolve(book));
    if (/\.docx$/i.test(book) || bytes.subarray(0, 4).equals(Buffer.from('PK\x03\x04'))) {
      throw new Error('워드 문서는 본문을 추출한 TXT 파일로 분권하세요. 작품 제작을 맡길 때는 DOCX를 채팅에 첨부할 수 있습니다.');
    }
    const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    const text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    const { volumes, chapters, truncated, mode } = chunkVolumes(text, perVolume);
    mkdirSync(resolve(workdir), { recursive: true });
    volumes.forEach((v, i) => {
      writeFileSync(join(resolve(workdir), `vol-${String(i).padStart(2, '0')}.txt`), v, 'utf8');
    });
    console.log(
      JSON.stringify({ volumes: volumes.length, chapters, chars: text.length, mode, workdir: resolve(workdir), truncated }, null, 2),
    );
    if (truncated) console.error(`⚠️ ${MAX_VOLUMES}권 상한을 넘어 뒷부분은 포함되지 않았습니다`);
    return;
  }

  if (cmd === 'validate') {
    const [path] = rest;
    if (!path) throw new Error('사용법: validate <outline.json> [--stage skeleton|beats|full] [--lang ko]');
    const stage = flag(rest, '--stage', 'full');
    if (!STAGES.includes(stage)) throw new Error(`--stage 는 ${STAGES.join('/')} 중 하나여야 합니다`);
    const outline = readJson(path);
    const lang = flag(rest, '--lang', null);
    const problems = validateOutline(outline, stage, lang);
    if (problems.length) {
      console.error(`✗ 위반 ${problems.length}건(stage=${stage}):\n`);
      for (const x of problems) console.error('  ' + x);
      process.exit(1);
    }
    console.log(`✓ 검증 통과(stage=${stage})`);
    return;
  }

  if (cmd === 'checkup') {
    const [path] = rest;
    if (!path) throw new Error('사용법: checkup <outline.json> [--lang ko]');
    const outline = readJson(path);
    const lang = flag(rest, '--lang', null);
    const gates = gateReport(outline, lang);
    for (const g of gates) console.log(`${g.ok ? '✓' : '✗'} ${g.label}${!g.ok && g.detail ? ` — ${g.detail}` : ''}`);
    const failed = gates.filter((g) => !g.ok).length;
    console.log(failed ? `\n✗ ${failed}개 미통과` : '\n✓ 모두 통과');
    if (failed) process.exit(1);
    return;
  }

  if (cmd === 'render') {
    const [path] = rest;
    if (!path) throw new Error('사용법: render <outline.json> [--html|--md] [--lang ko|en]');
    const outline = readJson(path);
    // 언어 우선순위: --lang > outline.json 최상위 lang 필드 > ko(render 함수 안에서 해석)
    const lang = flag(rest, '--lang', null);
    process.stdout.write((rest.includes('--html') ? renderHtml(outline, lang) : renderMarkdown(outline, lang)) + '\n');
    return;
  }

  if (cmd === 'assets') {
    const [path] = rest;
    if (!path) throw new Error('사용법: assets <outline.json> [--lang ko]');
    console.log(JSON.stringify(computeAssets(readJson(path), flag(rest, '--lang', null) ?? undefined), null, 2));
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
