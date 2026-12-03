#!/usr/bin/env node
// novel-characters — deterministic helpers for the novel-characters skill.
// Zero dependencies on purpose: the skill must work in any directory
// without an npm install. Node 18+ (stdlib only).

import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/* ------------------------------------------------------------------ */
/* chunk                                                               */
/* ------------------------------------------------------------------ */

// 블록 크기의 장단점: 블록이 클수록 단일 블록을 읽는 것이 더 무거워집니다. 블록이 작을수록 블록 수가 늘어나고 블록 간 병합이 늘어납니다.
// (전체 파이프라인 의미론에서 가장 어려운 단계) 이음새가 더 많아집니다. 현재 모델은 아무런 부담 없이 40,000자를 읽을 수 있습니다.
// 그러니 크게 하세요 - 이음새가 3배 더 적고, 병합을 놓칠 확률이 3배 더 적습니다.
// 상한은 24개 블록이며, 겹치는 23개의 단락을 제외하고, 순 커버리지는 약 930,000자입니다.
export const CHUNK_SIZE = 40_000;
export const CHUNK_OVERLAP = 1_200;
export const MAX_CHUNKS = 24;

/**
 * Split source text on paragraph boundaries into overlapping chunks.
 * Overlap keeps a character introduced at a chunk seam visible to both sides.
 */
export function chunkText(text) {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= CHUNK_SIZE) return [clean];

  const chunks = [];
  let cursor = 0;

  while (cursor < clean.length && chunks.length < MAX_CHUNKS) {
    let end = Math.min(cursor + CHUNK_SIZE, clean.length);

    if (end < clean.length) {
      // Prefer a paragraph break, then a sentence end, inside the last 20%.
      const windowStart = cursor + Math.floor(CHUNK_SIZE * 0.8);
      const window = clean.slice(windowStart, end);
      const para = window.lastIndexOf('\n\n');
      const sentence = Math.max(
        window.lastIndexOf('。'),
        window.lastIndexOf('！'),
        window.lastIndexOf('？'),
        window.lastIndexOf('. '),
      );
      const offset = para >= 0 ? para : sentence;
      if (offset >= 0) end = windowStart + offset + 1;
    }

    chunks.push(clean.slice(cursor, end).trim());
    if (end >= clean.length) break;
    cursor = Math.max(end - CHUNK_OVERLAP, cursor + 1);
  }

  return chunks;
}

/* ------------------------------------------------------------------ */
/* merge                                                               */
/* ------------------------------------------------------------------ */

/**
 * Merge per-chunk rosters into one cast, keyed by name AND alias so that
 * chunk saw which form first.
 */
export function mergeRoster(batches) {
  const byKey = new Map();
  const keyOf = (s) => String(s).trim().toLowerCase();

  for (const batch of batches) {
    for (const entry of batch ?? []) {
      if (!entry?.name) continue;
      const aliases = Array.isArray(entry.aliases) ? entry.aliases : [];
      const candidates = [entry.name, ...aliases].map(keyOf).filter(Boolean);
      const existingKey = candidates.find((c) => byKey.has(c));
      const target = existingKey
        ? byKey.get(existingKey)
        : { name: String(entry.name).trim(), aliases: [], notes: [], quotes: [] };

      for (const alias of [entry.name, ...aliases]) {
        const trimmed = String(alias).trim();
        if (trimmed && trimmed !== target.name && !target.aliases.includes(trimmed)) {
          target.aliases.push(trimmed);
        }
      }
      if (entry.note && String(entry.note).trim()) target.notes.push(String(entry.note).trim());
      for (const quote of entry.quotes ?? []) {
        const trimmed = String(quote).trim();
        if (trimmed && !target.quotes.includes(trimmed)) target.quotes.push(trimmed);
      }

      for (const c of candidates) byKey.set(c, target);
    }
  }

  // Collapse the alias-keyed index back to one entry per character.
  const unique = new Map();
  for (const value of byKey.values()) unique.set(keyOf(value.name), value);
  // More chunks mentioning a character == more screen time.
  return [...unique.values()].sort((a, b) => b.notes.length - a.notes.length);
}

/**
 * 의심되는 팬 후보. 블록 간 ID 확인은 의미론의 문제이며 결정론적 코드는 값싼 절반만 수행할 수 있습니다.
 * "육행원"의 별칭으로 "Lu"를 기재하는 일이 발생하지 않는 한. "Mr. Lu"와 "Xingyuan"은 동일합니까?
 * 동일인을 검출조차 할 수 없어 후보자는 단지 용의자 명단일 뿐 판단은 모델에게 맡긴다.
 * 검토 결과를 merges.json에 작성한 다음 --apply를 사용하여 결정적으로 구현합니다.
 */
export function mergeCandidates(cast) {
  const keysOf = (c) => [c.name, ...(c.aliases ?? [])].map((s) => String(s).trim()).filter(Boolean);
  const candidates = [];
  for (let i = 0; i < cast.length; i++) {
    for (let j = i + 1; j < cast.length; j++) {
      let reason = null;
      for (const a of keysOf(cast[i])) {
        for (const b of keysOf(cast[j])) {
          const [short, long] = a.length <= b.length ? [a, b] : [b, a];
          if (short.toLowerCase() === long.toLowerCase()) continue; // 등호 mergeRoster가 수렴되었습니다.
          // 라틴 문자의 짧은 쪽은 3자 이상이어야 합니다. 그렇지 않으면 "Al" ⊂ "Alex"가 너무 시끄러워집니다. CJK 단일 문자에는 많은 정보가 있습니다.
          const min = CJK.test(short) ? 1 : 3;
          if (short.length >= min && long.toLowerCase().includes(short.toLowerCase())) {
            reason = `「${short}」⊂「${long}」`;
            break;
          }
        }
        if (reason) break;
      }
      if (reason) candidates.push({ a: cast[i].name, b: cast[j].name, reason });
    }
  }
  return candidates;
}

/**
 * 모델을 검토한 후 병합를 구현하기로 결정했습니다. 병합: [{ 유지, 흡수: [...] }],
 * 유지/흡수는 이름이나 별칭을 사용하여 위치를 지정할 수 있습니다. 찾을 수 없으면 전반적인 오류를 보고합니다.
 * 조용히 건너뛰면 호출자는 병합가 성공했다고 생각하게 됩니다.
 * 들어오는 캐스트는 수정되지 않습니다. 전체 프로세스는 복사본에서 작동되며 오류가 발생한 후에도 참조를 항상 사용할 수 있습니다.
 */
export function applyMerges(cast, merges) {
  cast = cast.map((c) => ({ ...c, aliases: [...c.aliases], notes: [...c.notes], quotes: [...c.quotes] }));
  const keyOf = (s) => String(s).trim().toLowerCase();
  const index = new Map();
  for (const c of cast) for (const k of [c.name, ...c.aliases]) index.set(keyOf(k), c);

  const removed = new Set();
  const problems = [];
  for (const m of merges ?? []) {
    const target = index.get(keyOf(m?.keep ?? ''));
    if (!target) {
      problems.push(`keep「${m?.keep}」을(를) 병합 결과에서 찾을 수 없습니다`);
      continue;
    }
    for (const name of m?.absorb ?? []) {
      const victim = index.get(keyOf(name));
      if (!victim) {
        problems.push(`absorb「${name}」을(를) 병합 결과에서 찾을 수 없습니다`);
        continue;
      }
      if (victim === target) continue; // 동일 인물이라는 것은 잘못된 것이 아닙니다.
      for (const alias of [victim.name, ...victim.aliases]) {
        if (alias !== target.name && !target.aliases.includes(alias)) target.aliases.push(alias);
      }
      target.notes.push(...victim.notes);
      for (const q of victim.quotes) if (!target.quotes.includes(q)) target.quotes.push(q);
      for (const k of [victim.name, ...victim.aliases]) index.set(keyOf(k), target);
      removed.add(victim);
    }
  }
  if (problems.length) throw new Error(problems.join('\n'));
  return cast.filter((c) => !removed.has(c)).sort((a, b) => b.notes.length - a.notes.length);
}

/* ------------------------------------------------------------------ */
/* slug                                                                */
/* ------------------------------------------------------------------ */

/** Filesystem-safe stem for a character name, CJK preserved. */
export function slug(name) {
  const cleaned = String(name)
    .trim()
    .replace(/[\s/\\:*?"<>|]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'character';
}

/* ------------------------------------------------------------------ */
/* i18n                                                                */
/* ------------------------------------------------------------------ */
/*
 * 보고서 언어. 기본값 ko.
 * 내장 화면 문구는 ko / en / ja. 그 밖의 언어 코드는 en 화면 골격을 쓰고
 * (cast.json 의 `ui` 번역을 그 위에 합침), 인물 내용은 그 언어로 생성한다.
 * 알 수 없는 코드를 ko 가 아니라 en 으로 떨어뜨리는 것은 의도적이다:
 * ui-template 이 영어 골격을 내보내므로, 번역되지 않은 키도 영어로 남아야 일관된다.
 */

export const DEFAULT_LANG = 'ko';

const STRINGS = {
  ko: {
    kicker: '캐릭터 설정집',
    titleTail: ' · 등장인물',
    docTitle: (s) => `${s} · 캐릭터 설정집`,
    counts: (n, shots) => `등장인물 ${n}명${shots ? ` · 설정화 ${shots}장` : ''} · 비중순`,
    synopsis: '줄거리 요약',
    indexLabel: '등장인물 목록',
    aka: '다른 이름',
    groups: { persona: '인물상', image: '비주얼', voice: '목소리' },
    persona: {
      gender: '성별', ageRange: '나이', identity: '신분',
      appearance: '외모', temperament: '성품', motivation: '동기',
      arc: '캐릭터 아크', relationships: '관계', evidence: '원문 근거',
    },
    image: {
      prompt: '이미지 프롬프트 · 이미지 모델에는 이것을', promptLocal: '이미지 프롬프트(한국어 대조)',
      negative: '네거티브 프롬프트', sheet: '캐릭터 설정화 프롬프트 EN',
    },
    voice: {
      timbre: '음색', pitch: '음높이', pace: '말 속도', accent: '억양',
      emotion: '감정', referenceHint: '비유하자면',
      prompt: '음색 프롬프트 · TTS 엔진에는 이것을',
    },
    importance: { protagonist: '주인공', major: '주요 인물', supporting: '조연', minor: '단역' },
    graphTitle: '관계도',
    graphHint: '마우스를 올리면 관계, 클릭하면 인물 상세',
    graphCounts: (n, e) => `등장인물 ${n}명 · 관계 ${e}쌍`,
    exportJson: 'JSON 내보내기',
    graphLabels: '관계 라벨',
    graphEmpty: '이 등장인물들 사이에는 서로를 가리키는 관계가 없습니다',
    graphDangling: (n) => `설정을 만들지 않은 인물을 가리키는 관계 ${n}개는 그림에 표시하지 않습니다`,
    relationsAll: '전체 관계',
    copy: '복사', copied: '복사됨', copyFailed: '복사 실패', copyJson: '캐릭터 JSON 전체 복사',
    sheetCaption: '왼쪽: 흉상　오른쪽: 전신 삼면도',
    noImage: '아직 이미지 없음',
    noImageHint: '아래 프롬프트로 생성하세요',
    colophonA: '인물상과 프롬프트는 모델이 원문을 바탕으로 생성했습니다. ',
    colophonB: '표시된 부분은 원문에 명시되지 않아 실사용을 위해 보완한 내용입니다.',
    mdTitle: (s) => `# ${s} — 등장인물표`,
    mdCast: (n, names) => `등장인물 ${n}명: ${names}`,
    mdSynopsis: '## 줄거리 요약',
    searchPlaceholder: '인물, 특징, 신분 검색',
    rosterTitle: '등장인물 · 비중순',
    footnote: '(추정)으로 표시된 항목은 원문에 명시되지 않아 본문에서 추론한 내용입니다.',
    noMatch: '일치하는 인물이 없습니다',
    voiceTag: 'VOICE',
    expandAll: '모두 펼치기',
    zoomImage: '크게 보기',
    copyImage: '이미지 복사',
    closeImage: '닫기',
  },
  en: {
    kicker: 'CHARACTER BIBLE',
    titleTail: ' · Cast',
    docTitle: (s) => `${s} · Character Bible`,
    counts: (n, shots) =>
      `${n} character${n === 1 ? '' : 's'}${shots ? ` · ${shots} sheet${shots === 1 ? '' : 's'}` : ''} · ordered by prominence`,
    synopsis: 'Synopsis',
    indexLabel: 'Cast index',
    aka: 'a.k.a.',
    groups: { persona: 'Profile', image: 'Design', voice: 'Voice' },
    persona: {
      gender: 'Gender', ageRange: 'Age', identity: 'Standing',
      appearance: 'Appearance', temperament: 'Temperament', motivation: 'Motivation',
      arc: 'Arc', relationships: 'Relationships', evidence: 'From the text',
    },
    image: {
      prompt: 'Image prompt · feed this to the image model', promptLocal: 'Image prompt (local translation)',
      negative: 'Negative prompt', sheet: 'Model sheet prompt',
    },
    voice: {
      timbre: 'Timbre', pitch: 'Pitch', pace: 'Pace', accent: 'Accent',
      emotion: 'Emotion', referenceHint: 'Sounds like',
      prompt: 'Voice prompt · feed this to the TTS engine',
    },
    importance: { protagonist: 'Lead', major: 'Major', supporting: 'Supporting', minor: 'Minor' },
    graphTitle: 'Relationship map',
    graphHint: 'Hover to trace, click to open',
    graphCounts: (n, e) => `${n} character${n === 1 ? '' : 's'} · ${e} link${e === 1 ? '' : 's'}`,
    exportJson: 'Export JSON',
    graphLabels: 'Link labels',
    graphEmpty: 'No one in this cast names anyone else',
    graphDangling: (n) => `${n} more link${n === 1 ? '' : 's'} point to characters without a profile and are not drawn`,
    relationsAll: 'All links',
    copy: 'Copy', copied: 'Copied', copyFailed: 'Failed', copyJson: 'Copy full JSON',
    sheetCaption: 'Left: bust　Right: full-body turnaround',
    noImage: 'Not generated yet',
    noImageHint: 'use the prompts below',
    colophonA: 'Profiles and prompts are model-generated from the source text; ',
    colophonB: 'marks what the text does not state and was filled in for usability.',
    mdTitle: (s) => `# ${s} — Cast`,
    mdCast: (n, names) => `${n} characters: ${names}`,
    mdSynopsis: '## Synopsis',
    searchPlaceholder: 'Search characters, traits, roles',
    rosterTitle: 'Cast · by prominence',
    footnote: 'Anything marked (inferred) is not stated in the text and was reasoned from it.',
    noMatch: 'No matching character',
    voiceTag: 'VOICE',
    expandAll: 'Expand all',
    zoomImage: 'View larger',
    copyImage: 'Copy image',
    closeImage: 'Close',
  },
  ja: {
    kicker: 'キャラクター設定集',
    titleTail: ' · 登場人物',
    docTitle: (s) => `${s} · キャラクター設定集`,
    counts: (n, shots) => `${n}人${shots ? ` · 設定画 ${shots}枚` : ''} · 出番順`,
    synopsis: 'あらすじ',
    indexLabel: '登場人物一覧',
    aka: '別名',
    groups: { persona: '人物像', image: 'ビジュアル', voice: '声' },
    persona: {
      gender: '性別', ageRange: '年齢', identity: '立場',
      appearance: '外見', temperament: '性格', motivation: '動機',
      arc: '人物の変化', relationships: '関係', evidence: '原文の根拠',
    },
    image: {
      prompt: '画像プロンプト · 画像モデルにはこれを', promptLocal: '画像プロンプト（対訳）',
      negative: 'ネガティブプロンプト', sheet: 'キャラ設定画プロンプト EN',
    },
    voice: {
      timbre: '声質', pitch: '音域', pace: '話速', accent: '訛り',
      emotion: '感情', referenceHint: 'たとえるなら',
      prompt: '音声プロンプト · TTS にはこれを',
    },
    importance: { protagonist: '主役', major: '主要人物', supporting: '脇役', minor: '端役' },
    graphTitle: '相関図',
    graphHint: 'ホバーで関係、クリックで詳細',
    graphCounts: (n, e) => `${n}人 · ${e}組の関係`,
    exportJson: 'JSON を書き出す',
    graphLabels: '関係ラベル',
    graphEmpty: 'この登場人物どうしを結ぶ関係はありません',
    graphDangling: (n) => `他に${n}件、設定を作っていない人物への関係があります（図には出ません）`,
    relationsAll: '関係一覧',
    copy: 'コピー', copied: 'コピー済み', copyFailed: '失敗', copyJson: 'JSON をコピー',
    sheetCaption: '左：バストアップ　右：三面図',
    noImage: '未生成',
    noImageHint: '下のプロンプトで生成',
    colophonA: '人物像とプロンプトは原文をもとにモデルが生成したものです。',
    colophonB: 'の箇所は原文に明記がなく、実用のために補ったものです。',
    mdTitle: (s) => `# ${s} — 登場人物`,
    mdCast: (n, names) => `全${n}人：${names}`,
    mdSynopsis: '## あらすじ',
    searchPlaceholder: 'キャラクター・特徴・立場を検索',
    rosterTitle: '登場人物 · 出番順',
    footnote: '（推定）の箇所は原文に明記がなく、本文から推し量ったものです。',
    noMatch: '該当するキャラクターがいません',
    voiceTag: 'VOICE',
    expandAll: 'すべて展開',
    zoomImage: '拡大表示',
    copyImage: '画像をコピー',
    closeImage: '閉じる',
  },
};

/**
 * 인터페이스 사본을 얻으십시오.
 *
 * 두 개의 레이어: 내장된 테이블은 일반적으로 사용되는 언어를 다룹니다. 다른 언어는 생성 시 기술에 따라 번역됩니다.
 * Cast.json의 `ui`, 여기에는 병합가 들어갑니다. 이런 방식으로 지원되는 언어는 내장 테이블에 의해 제한되지 않습니다.
 *
 * @param lang 언어 코드
 * @param은 키의 일부만 재정의할 수 있는 Cast.json의 `ui`를 재정의합니다.
 */
export function strings(lang = DEFAULT_LANG, overrides = null) {
  const base = STRINGS[lang] ?? STRINGS.en;
  if (!overrides || typeof overrides !== 'object') return base;

  // 두 수준만 결합됩니다. STRINGS의 중첩은 깊이가 두 수준이므로 충분하며 더티 데이터로 인해 편향되지 않습니다.
  const merged = { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    if (typeof base[k] === 'function') continue; // 함수 템플릿은 재정의를 허용하지 않습니다.
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      merged[k] = { ...base[k], ...v };
    } else if (typeof v === 'string') {
      merged[k] = v;
    }
  }
  return merged;
}

export const SUPPORTED_UI_LANGS = Object.keys(STRINGS);

/** `ui` 번역을 위한 언어를 추가하려면 기술이 필요합니다(내장 표에 없음).*/
export const needsUiTranslation = (lang) => !SUPPORTED_UI_LANGS.includes(lang);

/** `ui`의 재정의 가능한 키 - ui-template 하위 명령에서 뼈대를 생성하는 데 사용됩니다.*/
export function uiTemplate() {
  const en = STRINGS.en;
  const out = {};
  for (const [k, v] of Object.entries(en)) {
    if (typeof v === 'function') continue;
    out[k] = v && typeof v === 'object' ? { ...v } : v;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* 시드 — 윤곽선에서 문자 시트 뼈대를 미리 채웁니다.*/
/* ------------------------------------------------------------------ */

/**
 * 개요의 계층은 캐스트의 중요성을 나타냅니다.
 *
 * 양쪽의 세분성이 다릅니다. 개요의 `lead`는 남성과 여성 주인공과 주요 악당이 모두 포함되는 "주인공 그룹"입니다.
 * 주인공과 메이저의 2단계에 대응합니다. 이건 언제나 주인공을 위한 것, 모델이 촬영한 것
 * 시드노트의 역할(여주인공/남주인공/악당)을 주인공을 제외한 메이저로 변경——**배치 자체
 * 전복되지 않고, 단지 주인공 그룹 내에서 세분화**될 뿐입니다.
 */
export const TIER_TO_IMPORTANCE = { lead: 'protagonist', support: 'supporting', functional: 'minor' };

/**
 * 개요.json에서 Cast.json 뼈대를 미리 채웁니다.
 *
 * 개요는 캐릭터 설정의 상류로, 누가 들어갈지, 누가 들어갈지, 누가 주인공이 될지는 적응 단계에서 결정된다. 이 레이어
 * 다시는 판단하지 마세요. 여기서 옮긴 것은 윤곽선(문자코드, 이름, 레벨, 캐릭터라인,
 * 원작의 병합)에서 공백으로 남는 것은 이 레벨에서 해야 할 디자인(별명, 인물사진, 이미지 프롬프트 단어,
 * 음색 힌트 단어) - 별칭은 원본 텍스트를 읽어야만 알 수 있으며 개요에는 없습니다.
 *
 * 소설 예술/소설 대본의 SeedFromOutline과 동일한 모양: 사실을 이동하고 디자인을 유지하며,
 * 컨텍스트가 포함된 SeedNote가 첨부되어 있습니다. 결과물은 완제품이 아닌 뼈대입니다. 유효성 검사를 직접 실행하면 많은 보고서를 받게 됩니다.
 * 필드가 누락되었습니다. 예상되는 현상입니다.
 */
export function seedFromOutline(outline) {
  const characters = (outline?.characters ?? []).map((c) => {
    const note = [
      c?.id ? `인물 코드 ${c.id}` : null,
      c?.role ? `아웃라인 포지션: ${c.role}` : null,
      c?.tier ? `아웃라인 등급: ${c.tier}` : null,
      (c?.from ?? []).length ? `통합 출처: ${(c.from ?? []).join(', ')}` : null,
    ].filter(Boolean).join(' · ');
    return {
      // 개요에서 가져온 사실에 대해 생각할 필요가 없습니다.
      ...(c?.id ? { id: c.id } : {}),
      name: c?.name ?? '',
      importance: TIER_TO_IMPORTANCE[c?.tier] ?? 'supporting',
      // 이 수준에서 이루어져야 할 디자인이 먼저 점유되어야 합니다.
      aliases: [],
      oneLiner: '',
      persona: {
        gender: '', ageRange: '', identity: '', appearance: '',
        personality: [], temperament: '', motivation: '',
        // 캐릭터 호의 윤곽선이 적혀 있으니 직접 활용해보세요. 뭔가 잘못되었다고 생각되면 돌아가서 개요를 변경하세요. 여기에서 다른 것으로 변경하지 마세요.
        arc: c?.arc ?? '',
        relationships: [], evidence: [],
      },
      image: { prompt: '', promptLocal: '', negativePrompt: '', tags: [], sheet: '' },
      voice: { timbre: '', pitch: '', pace: '', accent: '', emotion: '', prompt: '', referenceHint: '' },
      ...(note ? { seedNote: note } : {}),
    };
  });
  return {
    source: outline?.source ?? '',
    lang: outline?.lang ?? DEFAULT_LANG,
    summary: '',
    characters,
  };
}

/* ------------------------------------------------------------------ */
/* validate                                                            */
/* ------------------------------------------------------------------ */

const IMPORTANCE = ['protagonist', 'major', 'supporting', 'minor'];
/** 중국어, 일본어, 한국어 표의 문자, 가나, 속담 - 이미지/TTS 프롬프트 단어가 나타나 언어 문자열을 나타냅니다.*/
const CJK = /[㐀-鿿぀-ヿ가-힯]/;
/** 가나만: 일본어와 중국어를 구별하는 데 사용됩니다.*/
const KANA = /[぀-ヿ]/;

const PERSONA_STRINGS = ['gender', 'ageRange', 'identity', 'appearance', 'temperament', 'motivation', 'arc'];
/** 기계 입력은 항상 영어입니다. 이미지와 TTS 엔진은 보고 언어에 관계없이 영어로 가장 안정적입니다.*/
const MACHINE_FIELDS = { image: ['prompt', 'negativePrompt', 'sheet'], voice: ['prompt'] };
/** 사람들이 읽을 수 있도록 보고 언어를 따르십시오.*/
const HUMAN_VOICE_FIELDS = ['timbre', 'pitch', 'pace', 'accent', 'emotion', 'referenceHint'];

const normalise = (s) => String(s).replace(/\s+/g, '');

/**
 * @param 캐릭터 캐릭터 카드 배열
 * @param sourceText 원본 텍스트; null은 축어적 인용 확인을 건너뜁니다.
 * @param lang 보고 언어는 사람이 읽을 수 있는 필드에 어떤 언어를 사용해야 하는지 결정합니다.
 */
export function validateCast(characters, sourceText, lang = DEFAULT_LANG, hasPhoto = () => false) {
  const problems = [];
  const flatSource = sourceText === null ? null : normalise(sourceText);
  const at = (name, msg) => problems.push(`[${name}] ${msg}`);

  if (!Array.isArray(characters) || characters.length === 0) {
    return ['cast가 비어 있거나 배열이 아닙니다'];
  }

  // --- 동일한 문자 배치에 대한 프롬프트 단어는 동일할 수 없습니다 ---
  /*
   * profile-pass.md는 오랫동안 "동일한 캐릭터는 구별이 가능해야 하며 외모와 목소리를 동일하게 만들어서는 안 된다"고 말했습니다.
   * 그런데 문이 없어요. 두 번째 모델이 출시되면 동일한 템플릿을 사용하기 쉽습니다. 개별 설명은 짧고 나머지는 현실적인 샘플로 가득 차 있습니다.
   * 고정된 구성과 조명 꼬리를 사용하면 나이와 성별이 비슷한 두 캐릭터가 같은 사람으로 보입니다(문제 #9).
   *
   * 결정: 단어 집합을 기반으로 Jaccard 유사성을 계산하고 임계값을 초과하는 경우 쌍의 이름을 지정합니다.
   * 임계값은 0.75이며 이는 측정된 것이지 사용되지 않은 것입니다. 자체 포함된 샘플의 4개 문자는 쌍으로 최대 39%를 갖습니다.
   * "연령과 옷 색상만 변경"하는 동일한 사용 사례는 98%로 큰 마진을 가지고 있습니다.
   *
   * image.sheet 의도적으로 확인하지 않음: 3부분 레이아웃 사양은 큰 고정 텍스트이며 실제 문자 사이에 63%가 있습니다.
   * 문이 겹치는 경우 문을 설치하면 필연적으로 실수로 문이 막히게 됩니다. 실수로 막는 문은 문이 아예 없는 것보다 더 나쁩니다.
   */
  const promptSim = (a, b) => {
    const words = (s) => new Set(String(s ?? '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 2));
    const A = words(a); const B = words(b);
    if (A.size < 8 || B.size < 8) return 0;
    const inter = [...A].filter((w) => B.has(w)).length;
    return inter / new Set([...A, ...B]).size;
  };
  const SIM_MAX = 0.75;
  for (const [field, label] of [['prompt', '이미지 프롬프트'], ['voice', '음색 프롬프트']]) {
    const get = (c) => (field === 'prompt' ? c?.image?.prompt : c?.voice?.prompt);
    for (let i = 0; i < characters.length; i += 1) {
      for (let j = i + 1; j < characters.length; j += 1) {
        const sim = promptSim(get(characters[i]), get(characters[j]));
        if (sim >= SIM_MAX) {
          const pct = Math.round(sim * 100);
          problems.push(
            `${characters[i]?.name ?? '(이름 없음)'} 와(과) ${characters[j]?.name ?? '(이름 없음)'} 의 ${label} 중복도 ${pct}%`
            + ` (상한 ${Math.round(SIM_MAX * 100)}%) — 같은 배치의 인물은 서로 구별돼야 합니다. 같은 템플릿을 돌려 쓰지 마세요`,
          );
        }
      }
    }
  }

  for (const c of characters) {
    const name = c?.name ?? '(이름 없음)';

    // --- 구조 ---
    if (typeof c?.name !== 'string' || !c.name.trim()) at(name, 'name이 없습니다');
    if (!Array.isArray(c?.aliases)) at(name, 'aliases는 배열이어야 합니다');
    if (!IMPORTANCE.includes(c?.importance)) {
      at(name, `importance는 ${IMPORTANCE.join('/')} 중 하나여야 합니다. 실제 값: ${JSON.stringify(c?.importance)}`);
    }
    if (typeof c?.oneLiner !== 'string' || !c.oneLiner.trim()) at(name, 'oneLiner가 없습니다');

    const persona = c?.persona;
    if (!persona || typeof persona !== 'object') {
      at(name, 'persona가 없습니다');
    } else {
      for (const f of PERSONA_STRINGS) {
        if (typeof persona[f] !== 'string' || !persona[f].trim()) at(name, `persona.${f}가 없거나 비어 있습니다`);
      }
      if (!Array.isArray(persona.personality)) at(name, 'persona.personality는 배열이어야 합니다');
      if (!Array.isArray(persona.relationships)) at(name, 'persona.relationships는 배열이어야 합니다');
      if (!Array.isArray(persona.evidence)) at(name, 'persona.evidence는 배열이어야 합니다');
    }

    const image = c?.image;
    if (!image || typeof image !== 'object') {
      at(name, 'image가 없습니다');
    } else if (!hasPhoto(c)) {
      for (const f of ['prompt', 'negativePrompt']) {
        if (typeof image[f] !== 'string' || !image[f].trim()) at(name, `image.${f}가 없거나 비어 있습니다`);
      }
      if (typeof image.sheet !== 'string' || !image.sheet.trim()) {
        at(name, 'image.sheet가 없거나 비어 있습니다(캐릭터 설정화 프롬프트)');
      }
      if (!Array.isArray(image.tags)) at(name, 'image.tags는 배열이어야 합니다');
    }

    const voice = c?.voice;
    if (!voice || typeof voice !== 'object') {
      at(name, 'voice가 없습니다');
    } else {
      for (const f of [...HUMAN_VOICE_FIELDS, 'prompt']) {
        if (typeof voice[f] !== 'string' || !voice[f].trim()) at(name, `voice.${f}가 없거나 비어 있습니다`);
      }
      /*
       * 따옴표로 묶인 행은 팀버 프롬프트에서 허용되지 않습니다.
       * profile-pass.md의 항목 7에는 "특정 라인의 해석이 아닌 악기 자체를 설명합니다"라고 되어 있는데,
       * 하지만 모델은 "규칙은 규칙이다" 같은 예의바른 말 속에 살인 의도가 숨겨져 있다' 같은 문장을 써주게 된다.
       * 행이 입력되면 일부 TTS 엔진은 이를 읽을 콘텐츠로 처리합니다(이는 프로덕션에서 수행되었습니다).
       * 따옴표 쌍만 확인하면 판단이 명확합니다. 일반적인 음색 설명에는 인용이 필요하지 않습니다.
       */
      /*
       * 음색 프롬프트 단어는 산문이 아닌 간결해야 합니다.
       * 음성 디자인 엔진(Qwen3-TTS Voice Design/ElevenLabs/MiniMax)이 먹습니다.
       * 매개변수 밀도: 연령 및 성별, 음색, 보컬 범위, 공명, 역동성, 볼륨, 말하기 속도, 억양, 악센트, 기본 감정.
       * 유창한 영어 산문을 작성하면 이러한 매개변수가 희석됩니다. 실제 프로덕션 테스트에서는 컴팩트 버전이 훨씬 더 나은 것으로 나타났습니다.
       *
       * 최대 400자 제한이 측정되었습니다. 샘플에 포함된 4자는 218~245자로 실제 테스트에서는 너무 중복된 것으로 판단됩니다.
       * 산문 버전은 490–514이며 그 사이에 큰 여백이 있습니다. 금지하는 것은 '세세하게 쓰기'가 아니라 '짧게 쓰기'이다.
       */
      if (typeof voice.prompt === 'string' && voice.prompt.length > 400) {
        at(name, `voice.prompt가 ${voice.prompt.length}자로 400자를 초과했습니다 — 음색 프롬프트는 산문이 아니라 촘촘한 파라미터 나열이어야 합니다. 파라미터는 빠짐없이, 수식은 빼고 쓰세요`);
      }
      if (typeof voice.prompt === 'string') {
        const quoted = voice.prompt.match(/[「『"“][^」』"”]{2,}[」』"”]/);
        if (quoted) {
          at(name, `voice.prompt에 따옴표로 묶인 대사「${quoted[0].slice(0, 24)}」가 들어 있습니다 — 음색 프롬프트는 목소리 자체를 묘사하는 것이지 특정 대사의 연기가 아닙니다`);
        }
      }
    }

    // --- 인용문은 그대로 작성해야 합니다 ---
    if (flatSource && Array.isArray(persona?.evidence)) {
      for (const quote of persona.evidence) {
        if (typeof quote !== 'string') {
          at(name, 'persona.evidence에 문자열이 아닌 항목이 있습니다');
        } else if (!flatSource.includes(normalise(quote))) {
          at(name, `인용이 원문 그대로의 구절이 아닙니다: ${quote}`);
        }
      }
    }

    // --- 그림 프롬프트에는 이름이 허용되지 않습니다 ---
    if (image) {
      const names = [c?.name, ...(Array.isArray(c?.aliases) ? c.aliases : [])].filter(
        (n) => typeof n === 'string' && n.trim(),
      );
      for (const field of ['prompt', 'promptLocal', 'sheet']) {
        const value = image[field];
        if (typeof value !== 'string') continue;
        for (const n of names) {
          if (value.includes(n)) at(name, `image.${field}에 인물 이름「${n}」이(가) 들어 있습니다`);
        }
      }
    }

    // --- 언어 구분 ---
    // 기계 필드는 항상 영어입니다. 인간 필드는 보고 언어를 따릅니다.
    // ko / en / ja 만 안정적으로 자동 판별할 수 있고, 다른 언어는 추측하지 않고 건너뛴다.
    for (const [group, fields] of Object.entries(MACHINE_FIELDS)) {
      const obj = c?.[group];
      if (!obj) continue;
      for (const f of fields) {
        if (typeof obj[f] === 'string' && CJK.test(obj[f])) {
          at(name, `${group}.${f}는 모델 입력용이라 반드시 영어로 써야 하는데 한중일 문자가 들어 있습니다`);
        }
      }
    }
    if (Array.isArray(image?.tags)) {
      for (const t of image.tags) {
        if (typeof t === 'string' && CJK.test(t)) at(name, `image.tags는 반드시 영어로 써야 하는데「${t}」에 한중일 문자가 들어 있습니다`);
      }
    }
    // 위 네 언어만 안정적으로 판별된다. 나머지는 건너뛴다 — 오탐이 누락보다 더 성가시다.
    if (voice) {
      for (const f of HUMAN_VOICE_FIELDS) {
        const v = voice[f];
        if (typeof v !== 'string' || !v.trim()) continue;
        if (lang === 'en' && CJK.test(v)) at(name, `voice.${f}는 영어여야 합니다. 한중일 문자가 들어 있습니다`);


        if (lang === 'ja' && !KANA.test(v) && !CJK.test(v)) {
          at(name, `voice.${f}는 일본어여야 합니다. 실제 값:「${v}」`);
        }
        // ko: CJK 정규식에 한글이 이미 들어 있으므로 「CJK 가 하나도 없음」= 영어 등으로 잘못 씀.
        // 한국어 음색 설명에는 한글이 있어야 한다.
        if (lang === 'ko' && !/[가-힯]/.test(v)) at(name, `voice.${f}는 한국어여야 합니다. 실제 값:「${v}」`);
        if (lang === 'ko' && KANA.test(v)) at(name, `voice.${f}는 한국어여야 합니다. 일본어 가나가 들어 있습니다`);
      }
    }
  }

  return problems;
}

/* ------------------------------------------------------------------ */
/* assemble                                                            */
/* ------------------------------------------------------------------ */

/**
 * 두 번째 패스의 캐릭터 카드를 Cast.json의 최상위 구조로 합성합니다. 순수한 기계 작업 - 이전에는 모델에 맡겨졌습니다.
 * 손으로 철자를 입력하면 필드가 손실되고 잘못된 최상위 키가 작성됩니다.
 *
 * 정렬 : 중요도를 파일로 나누고, 같은 파일은 순서(병합 출력의 이름순, 즉 역할)로 나눈다.
 * 주문). 명령을 내리지 않고 들어오는 순서를 유지합니다. CLI는 파일 이름, 즉 슬러그로 카드를 읽습니다.
 * 사전 순서는 플레이 순서가 아니므로 보고서를 "플레이별로 정렬"하려면 순서를 지정해야 합니다.
 */
export function assembleCast(cards, { source, lang = DEFAULT_LANG, summary = '', ui = null, order = null } = {}) {
  const rank = (c) => {
    const i = IMPORTANCE.indexOf(c?.importance);
    return i < 0 ? IMPORTANCE.length : i; // 경계를 넘은 자는 최하위로 기록되며, 보고서의 유효성을 확인하면 여기서는 붕괴가 발생하지 않습니다.
  };
  const orderIndex = new Map((order ?? []).map((name, i) => [String(name).trim().toLowerCase(), i]));
  // 순서가 맞지 않은 파일은 동일한 파일의 끝에 배치되며(들어오는 순서 유지) 오류가 보고되지 않습니다. 카드는 병합 결과에서 생성되며 정상적으로 일치합니다.
  const byOrder = (c) => orderIndex.get(String(c?.name ?? '').trim().toLowerCase()) ?? orderIndex.size;
  const characters = cards
    .map((card, i) => [card, i])
    .sort((a, b) => rank(a[0]) - rank(b[0]) || byOrder(a[0]) - byOrder(b[0]) || a[1] - b[1])
    .map(([card]) => card);
  const cast = { source, lang };
  if (ui) cast.ui = ui;
  cast.summary = summary;
  cast.characters = characters;
  return cast;
}

/* ------------------------------------------------------------------ */
/* render — markdown                                                   */
/* ------------------------------------------------------------------ */

export function renderMarkdown(characters, source, summary = '', lang = DEFAULT_LANG, ui = null) {
  const t = strings(lang, ui);

  const P = lang === 'ko'
    ? { sep: ', ', colon: ': ', open: ' (', close: ')', gap: ' ' }
    : { sep: '、', colon: '：', open: '（', close: '）', gap: '　' };
  const out = [t.mdTitle(source), '', t.mdCast(characters.length, characters.map((c) => c.name).join(P.sep)), ''];
  if (summary) out.push(t.mdSynopsis, '', summary, '');

  for (const c of characters) {
    const { persona, image, voice } = c;
    out.push('---', '');
    out.push(`## ${c.name}${c.aliases.length ? `${P.open}${c.aliases.join(P.sep)}${P.close}` : ''}`, '');
    out.push(`> ${t.importance[c.importance] ?? c.importance} · ${c.oneLiner}`, '');

    if (c.sheetImage) out.push(`![${c.name} ${t.sheetCaption}](${c.sheetImage})`, '');

    out.push(`### ${t.groups.persona}`, '');
    out.push(`- **${t.persona.gender}**${P.colon}${persona.gender}`);
    out.push(`- **${t.persona.ageRange}**${P.colon}${persona.ageRange}`);
    out.push(`- **${t.persona.identity}**${P.colon}${persona.identity}`);
    if (persona.personality.length) out.push(`- ${persona.personality.join(' / ')}`);
    out.push('');
    out.push(`**${t.persona.appearance}**${P.gap}${persona.appearance}`, '');
    out.push(`**${t.persona.temperament}**${P.gap}${persona.temperament}`, '');
    out.push(`**${t.persona.motivation}**${P.gap}${persona.motivation}`, '');
    out.push(`**${t.persona.arc}**${P.gap}${persona.arc}`, '');

    if (persona.relationships.length) {
      out.push(`**${t.persona.relationships}**`, '');
      for (const r of persona.relationships) out.push(`- ${r.name} — ${r.relation}`);
      out.push('');
    }
    if (persona.evidence.length) {
      out.push(`**${t.persona.evidence}**`, '');
      for (const q of persona.evidence) out.push(`> ${q}`, '');
    }

    out.push(`### ${t.groups.image}`, '');
    if (image.tags?.length) out.push(`\`${image.tags.join('`, `')}\``, '');
    out.push(`**${t.image.prompt}**`, '', '```text', image.prompt, '```', '');
    if (image.promptLocal) out.push(`${image.promptLocal}`, '');
    out.push(`**${t.image.negative}**`, '', '```text', image.negativePrompt, '```', '');
    out.push(`**${t.image.sheet}**`, '', '```text', image.sheet, '```', '');

    out.push(`### ${t.groups.voice}`, '');
    for (const f of HUMAN_VOICE_FIELDS) out.push(`- **${t.voice[f]}**${P.colon}${voice[f]}`);
    out.push('');
    out.push(`**${t.voice.prompt}**`, '', '```text', voice.prompt, '```', '');
  }

  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* render — html                                                       */
/* ------------------------------------------------------------------ */
/*
 * 3열 작업대. 디자인 규칙은 reference/report-style.md를 참조하세요. 깨뜨릴 수 없는 것:
 *   1. 이중 단어 필드: serif = 설명 및 원본 텍스트, sans serif = 분석, monospaced = 기계에 입력되는 프롬프트 단어
 *   3. 한 번에 한 캐릭터만 보려면 왼쪽 열로 전환 + 위쪽 열에서 해당 인물을 검색하세요.
 *   4. 인쇄할 때 모두 확장하세요. 화면에서는 한 번에 하나씩, 종이에서는 전체 복사본을 볼 수 있습니다.
 */

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** 표시: 반각/전각 × inferred/inferred/추정을 모두 인식합니다. 모델은 제외하고.*/
const INFERRED = /（\s*(?:inferred|추정)[^）]*）|\(\s*(?:inferred|추정)[^)]*\)/gi;
const marked = (s) => esc(s).replace(INFERRED, (m) => `<span class="inf">${m}</span>`);

const IMPORTANCE_ORDER = ['protagonist', 'major', 'supporting', 'minor'];

/** 왼쪽 열의 문자입니다. 썸네일은 설정 이미지의 왼쪽 절반에서 가져옵니다. 바로 흉상이 있는 부분입니다.*/
function renderRosterItem(c, index, t) {
  const meta = [c.persona?.gender, c.persona?.ageRange].filter(Boolean).join(' · ');
  const hay = [
    c.name,
    ...(c.aliases ?? []),
    c.persona?.identity,
    c.persona?.gender,
    c.persona?.ageRange,
    ...(c.persona?.personality ?? []),
    c.oneLiner,
  ]
    .filter(Boolean)
    .join(' ');

  return `<button class="rost${index === 0 ? ' on' : ''}" data-target="p-${slug(c.name)}" data-hay="${esc(hay)}">
  <span class="rost-thumb"${
    c.sheetImage ? ` style="background-image:url('${esc(c.sheetImage)}')"` : ''
  }></span>
  <span class="rost-body">
    <span class="rost-top">
      <em class="rost-n">${String(index + 1).padStart(2, '0')}</em>
      <b class="rost-name">${esc(c.name)}</b>
      <span class="badge">${esc(t.importance[c.importance] ?? c.importance)}</span>
      ${meta ? `<span class="rost-meta">${esc(meta)}</span>` : ''}
    </span>
    <span class="rost-one">${esc(c.oneLiner)}</span>
    ${
      c.persona?.personality?.length
        ? `<span class="rost-chips">${c.persona.personality.map((x) => `<i>${esc(x)}</i>`).join('')}</span>`
        : ''
    }
  </span>
</button>`;
}

function renderCharacter(c, index, t) {
  const { persona, image, voice } = c;

  const promptRow = (label, value) =>
    !value
      ? ''
      : `<details class="pr">
  <summary><span>${esc(label)}</span><button class="copy" data-copy="${esc(value)}">${esc(t.copy)}</button></summary>
  <p>${esc(value)}</p>
</details>`;

  const kv = (label, value) =>
    !value ? '' : `<div class="kv"><dt>${esc(label)}</dt><dd>${marked(value)}</dd></div>`;

  const block = (label, body) =>
    !body ? '' : `<section class="blk"><h3>${esc(label)}</h3><p>${marked(body)}</p></section>`;

  const plate = c.sheetImage
    ? `<figure class="plate-wrap">
         <button class="plate zoom" data-src="${esc(c.sheetImage)}" aria-label="${esc(t.zoomImage)}">
           <img src="${esc(c.sheetImage)}" alt="${esc(c.name)} ${esc(t.sheetCaption)}" loading="lazy">
         </button>
         <button class="copy-img" data-img="${esc(c.sheetImage)}" title="${esc(t.copyImage)}">${esc(t.copyImage)}</button>
       </figure>
       <p class="plate-c">${esc(t.sheetCaption)}</p>`
    : `<div class="plate plate-empty">
         <span>${esc(c.name)} · ${esc(t.noImage)}<br><em>${esc(t.noImageHint)}</em></span>
       </div>`;

  return `<article class="char${index === 0 ? ' on' : ''}" id="p-${slug(c.name)}">
  <header class="char-h">
    <span class="char-n">${String(index + 1).padStart(2, '0')}</span>
    <h2>${esc(c.name)}</h2>
    <span class="badge">${esc(t.importance[c.importance] ?? c.importance)}</span>
    ${c.aliases.length ? `<span class="aka">${esc(t.aka)}　${esc(c.aliases.join(' · '))}</span>` : ''}
    <span class="char-one">${marked(c.oneLiner)}</span>
  </header>

  <div class="upper">
    <div class="stage">
      ${plate}

      <div class="grid2">
        ${block(t.persona.appearance, persona.appearance)}
        ${block(t.persona.temperament, persona.temperament)}
        ${block(t.persona.motivation, persona.motivation)}
        ${block(t.persona.arc, persona.arc)}
      </div>

      ${
        persona.evidence.length
          ? `<section class="blk source"><h3>${esc(t.persona.evidence)}</h3>
               <div class="quotes">${persona.evidence.map((q) => `<blockquote>${esc(q)}</blockquote>`).join('')}</div>
             </section>`
          : ''
      }
    </div>

    <aside class="side-cards">
      <div class="card">
        <dl>${kv(t.persona.gender, persona.gender)}${kv(t.persona.ageRange, persona.ageRange)}${kv(t.persona.identity, persona.identity)}</dl>
      </div>

      ${
        persona.relationships.length
          ? `<div class="card"><h4>${esc(t.persona.relationships)}</h4>
               <dl>${persona.relationships.map((r) => `<div class="kv"><dt class="rel-n">${esc(r.name)}</dt><dd>${marked(r.relation)}</dd></div>`).join('')}</dl>
             </div>`
          : ''
      }

      <div class="card">
        <h4>${esc(t.groups.voice)}<i class="tag-en">${esc(t.voiceTag)}</i></h4>
        <dl>${HUMAN_VOICE_FIELDS.map((f) => kv(t.voice[f], voice[f])).join('')}</dl>
      </div>

      ${
        image.tags?.length
          ? `<div class="card"><h4>${esc(t.groups.image)}</h4>
               <ul class="tags">${image.tags.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
             </div>`
          : ''
      }
    </aside>
  </div>

  <div class="prompts">
    <div class="pgroup">
      ${promptRow(t.image.prompt, image.prompt)}
      ${promptRow(t.image.sheet, image.sheet)}
      ${promptRow(t.image.negative, image.negativePrompt)}
      ${promptRow(t.image.promptLocal, image.promptLocal)}
    </div>
    <div class="pgroup">
      ${promptRow(t.voice.prompt, voice.prompt)}
      <div class="pgroup-f">
        <button class="copy wide" data-copy="${esc(JSON.stringify(c, null, 2))}">${esc(t.copyJson)}</button>
      </div>
    </div>
  </div>
</article>`;
}

/* ------------------------------------------------------------------ */
/* 렌더링 — 관계 그래프*/
/* ------------------------------------------------------------------ */
/*
 * 토러스 레이아웃 + 구심성 베지어. 위치는 Node에서 계산되고 인라인 SVG에 직접 기록됩니다.
 * 브라우저는 강조 표시하고 점프하기만 하면 됩니다. 보고서는 오프라인에서 두 번 클릭하여 열 수 있어야 하며 라이브러리는 허용되지 않습니다.
 */

/** 노드 크기가 역할별로 나누어져 있어 누가 주인공인지 한눈에 알 수 있다.*/
const NODE_R = { protagonist: 11, major: 9, supporting: 7, minor: 5.5 };
const r1 = (n) => Math.round(n * 10) / 10;

/**
 * persona.relationships를 방향이 지정되지 않은 가장자리로 구문 분석합니다.
 *
 * **이름 + 별칭**을 기반으로 인덱스를 생성합니다. 주 떠 관계에서 "Old man"도 동일한 노드에 연결되어야 합니다.
 * 이름만으로 일치하면 가장자리의 절반이 누락됩니다. 동일한 쌍의 사람들에 대한 두 개의 단방향 설명 병합가 가장자리를 형성합니다.
 * 양방향은 모두 열려 있습니다. 그림을 그리지 않은 사람을 가리키는 것은 그림을 그리는 것이 아니라 숫자를 세는 것입니다.
 */
export function buildGraph(characters) {
  const key = (s) => String(s).trim().toLowerCase();
  const index = new Map();
  for (const c of characters) {
    index.set(key(c.name), c.name);
    for (const a of c.aliases ?? []) index.set(key(a), c.name);
  }

  const edges = new Map();
  let dangling = 0;
  for (const c of characters) {
    for (const r of c.persona?.relationships ?? []) {
      if (!r || typeof r.name !== 'string') continue;
      const target = index.get(key(r.name));
      if (!target || target === c.name) {
        dangling++;
        continue;
      }
      const [a, b] = [c.name, target].sort();
      const k = `${a} ${b}`;
      if (!edges.has(k)) edges.set(k, { a, b, notes: [] });
      edges.get(k).notes.push({ from: c.name, text: String(r.relation ?? '') });
    }
  }
  return { edges: [...edges.values()], dangling };
}

function renderGraph(ordered, t) {
  const { edges, dangling } = buildGraph(ordered);
  const n = ordered.length;
  // 반경은 인원수에 따라 다릅니다. 네 사람이 전체 캔버스를 채울 필요는 없습니다. 이름은 양쪽에 110을 남겨주세요.
  const R = Math.max(130, Math.min(260, 40 + n * 14));
  const side = Math.round((R + 110) * 2);
  const c0 = side / 2;

  const pos = new Map();
  ordered.forEach((c, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(n, 1);
    pos.set(c.name, { x: c0 + R * Math.cos(a), y: c0 + R * Math.sin(a), cos: Math.cos(a), sin: Math.sin(a) });
  });

  // 제어점은 원의 중심쪽으로 당겨지고 끈은 곡선이 됩니다. 사람이 많을 때 직선이 네트워크가 됩니다.
  const arcs = edges.map((e, i) => {
    const p = pos.get(e.a);
    const q = pos.get(e.b);
    const cxq = c0 + ((p.x + q.x) / 2 - c0) * 0.35;
    const cyq = c0 + ((p.y + q.y) / 2 - c0) * 0.35;
    // 레이블은 문자열을 따라 잘못 정렬됩니다. 정반대에 있는 두 문자열의 중간점이 원의 중심에 있으며, 모두 t=0.5에 배치되면 더미로 쌓이게 됩니다.
    const t = 0.5 + ((i % 3) - 1) * 0.14;
    const u = 1 - t;
    return {
      e,
      d: `M${r1(p.x)} ${r1(p.y)} Q${r1(cxq)} ${r1(cyq)} ${r1(q.x)} ${r1(q.y)}`,
      lx: u * u * p.x + 2 * u * t * cxq + t * t * q.x,
      ly: u * u * p.y + 2 * u * t * cyq + t * t * q.y,
    };
  });

  const paths = arcs
    .map((a) => `<path class="gedge" data-a="${esc(a.e.a)}" data-b="${esc(a.e.b)}" d="${a.d}"></path>`)
    .join('');

  // 문자열의 관련 텍스트: 가장 짧은 문장을 잘라내고 기본 툴팁으로 <title>에 전체 텍스트를 입력합니다.
  const labels = arcs
    .map((a) => {
      const notes = a.e.notes.filter((x) => x.text.trim());
      if (!notes.length) return '';
      const pick = notes.reduce((s, x) => ([...x.text].length < [...s.text].length ? x : s), notes[0]);
      // 여섯 단어. 길어지면 옆집 문자열에 부딪히게 됩니다 - 전문은 제목에 있고 오른쪽 관계표에 있습니다
      const chars = [...pick.text.trim()];
      const text = chars.length > 6 ? `${chars.slice(0, 6).join('')}…` : chars.join('');
      const full = notes.map((x) => `${x.from} · ${x.text}`).join('\n');
      return `<text class="glabel" data-a="${esc(a.e.a)}" data-b="${esc(a.e.b)}" x="${r1(a.lx)}" y="${r1(a.ly)}" text-anchor="middle" dominant-baseline="middle">${esc(text)}<title>${esc(full)}</title></text>`;
    })
    .join('');

  const dots = ordered
    .map((c) => {
      const p = pos.get(c.name);
      // 돔의 이름과 둥근 바닥의 이름이 중앙에 배치되고 양쪽의 이름은 노드가 누르지 않도록 바깥쪽으로 던져집니다.
      const flat = Math.abs(p.cos) < 0.25;
      const anchor = flat ? 'middle' : p.cos < 0 ? 'end' : 'start';
      const lx = c0 + (R + 15) * p.cos;
      const ly = c0 + (R + 15) * p.sin + (flat ? (p.sin < 0 ? -6 : 14) : 4.5);
      return `<g class="gnode${c.importance === 'protagonist' ? ' lead' : ''}" data-node="${esc(c.name)}" data-target="p-${slug(c.name)}" tabindex="0" role="button" aria-label="${esc(c.name)}">
  <circle class="ghit" cx="${r1(p.x)}" cy="${r1(p.y)}" r="24"></circle>
  <circle class="gdot" cx="${r1(p.x)}" cy="${r1(p.y)}" r="${NODE_R[c.importance] ?? 7}"></circle>
  <text x="${r1(lx)}" y="${r1(ly)}" text-anchor="${anchor}">${esc(c.name)}</text>
</g>`;
    })
    .join('');

  const rows = edges
    .map(
      (e) => `<button class="grow" data-a="${esc(e.a)}" data-b="${esc(e.b)}" data-target="p-${slug(e.a)}">
  <b>${esc(e.a)}</b><i>—</i><b>${esc(e.b)}</b>
  ${e.notes.map((x) => `<span><em>${esc(x.from)}</em> ${marked(x.text)}</span>`).join('')}
</button>`,
    )
    .join('');

  // 가장자리 수가 적으면 관련 텍스트를 직접 표시하면 됩니다. 가장자리가 너무 많으면 기본적으로 공으로 뭉쳐서 저장되며 스위치는 사용자에게 맡겨집니다.
  const labelsOn = edges.length <= 14;

  return `<section class="graph${labelsOn ? ' labels' : ''}" id="graph">
  <header class="graph-h">
    <h2>${esc(t.graphTitle)}</h2>
    <span class="badge">${esc(t.graphCounts(n, edges.length))}</span>
    <button class="glabtoggle${labelsOn ? ' on' : ''}" aria-pressed="${labelsOn}">${esc(t.graphLabels)}</button>
    <span class="hint">${esc(t.graphHint)}</span>
  </header>
  <div class="graph-body">
    <div class="graph-canvas">
      <svg viewBox="0 0 ${side} ${side}" role="img" aria-label="${esc(t.graphTitle)}">
        <g class="gedges">${paths}</g>
        <g class="gnodes">${dots}</g>
        <g class="glabels">${labels}</g>
      </svg>
      ${edges.length ? '' : `<p class="graph-empty">${esc(t.graphEmpty)}</p>`}
    </div>
    <aside class="grel">
      <h4>${esc(t.relationsAll)}</h4>
      <div class="grel-list">${rows}</div>
      ${dangling ? `<p class="grel-foot">${esc(t.graphDangling(dangling))}</p>` : ''}
    </aside>
  </div>
</section>`;
}

/*
 * 보고서에 포함된 데이터는 Cast.json 형식이므로 편집 후 바로 피드백할 수 있습니다.
 * `render` 새 내보내기 형식을 생성하지 않고 보고서를 다시 발행하십시오.
 *
 * `<`는 JSON에서 <: `<`로 변환되어 문자열 값으로만 나타날 수 있으며 전체 대체가 안전합니다.
 * 변환되지 않은 경우 텍스트의 `</script`는 데이터 블록을 미리 자릅니다.
 */
function embedCast(characters, source, summary, lang, ui) {
  const data = { source, lang, summary, ...(ui ? { ui } : {}), characters };
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function renderHtml(
  characters,
  source,
  summary = '',
  lang = DEFAULT_LANG,
  ui = null,
) {
  const t = strings(lang, ui);
  // 한국어 보고서는 한글 글꼴을 맨 앞에, 그 밖의 언어는 기존 CJK 글꼴 뒤에 둔다(한글이 섞여도 깨지지 않게).
  const KO_SERIF = '"AppleMyungjo","Noto Serif KR"';
  const KO_SANS = '"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"';
  const ZH_SERIF = '"Songti SC","STSong","Source Han Serif SC","Noto Serif CJK SC"';
  const ZH_SANS = '"PingFang SC","Hiragino Sans GB","Microsoft YaHei"';
  const serifStack = lang === 'ko' ? `${KO_SERIF},${ZH_SERIF}` : `${ZH_SERIF},${KO_SERIF}`;
  const sansStack = lang === 'ko' ? `${KO_SANS},${ZH_SANS}` : `${ZH_SANS},${KO_SANS}`;
  const shots = characters.filter((c) => c.sheetImage).length;
  const ordered = [...characters].sort(
    (a, b) => IMPORTANCE_ORDER.indexOf(a.importance) - IMPORTANCE_ORDER.indexOf(b.importance),
  );

  return `<!doctype html>
<html lang="${esc(lang)}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(t.docTitle(source))}</title>
<style>
/* 차가운 회색 인쇄지 + 녹슨 적색 인장. 빨강은 원문과 관련된 곳과 현재 선택 상태에만 쓴다. */
:root{
  --paper:#eceded; --panel:#f5f6f5; --side:#e4e6e3; --ink:#191d21; --ink-2:#5b636a; --ink-3:#8c9298;
  --rule:#d2d5d0; --rule-2:#c2c6bf; --seal:#8a3324; --seal-soft:#8a332412;
  --serif:${serifStack},Georgia,"Iowan Old Style",serif;
  --sans:${sansStack},system-ui,-apple-system,sans-serif;
  --mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;
  --top:60px; --side-w:400px;
}
*{box-sizing:border-box}
html,body{height:100%}
body{margin:0;background:var(--paper);color:var(--ink);font:14px/1.7 var(--sans);
  -webkit-font-smoothing:antialiased}
h1,h2,h3,h4{margin:0;font-weight:400}
button{font-family:inherit}

/* ---------- 상단 바 ---------- */
.top{position:sticky;top:0;z-index:20;height:var(--top);display:flex;align-items:center;gap:24px;
  padding:0 20px;background:var(--panel);border-bottom:1px solid var(--rule-2)}
.brand{display:flex;align-items:baseline;gap:10px;flex:none}
.brand h1{font:400 22px/1 var(--serif);letter-spacing:.04em}
.brand em{font:italic 12px/1 var(--serif);color:var(--ink-3)}
.search{flex:1;max-width:720px;position:relative}
.search input{width:100%;height:34px;padding:0 12px 0 32px;border:1px solid var(--rule-2);
  border-radius:3px;background:var(--paper);color:var(--ink);font:14px/1 var(--sans);outline:none}
.search input:focus{border-color:var(--seal)}
.search svg{position:absolute;left:10px;top:9px;width:14px;height:14px;stroke:var(--ink-3);fill:none}
.topmeta{margin-left:auto;font-size:12px;color:var(--ink-3);display:flex;align-items:center;
  gap:10px;flex:none}
.topmeta i{font-style:normal;color:var(--rule-2)}
/* 내보내기: 내려받는 것은 내장된 cast.json 그대로다. 수정 후 render 에 바로 다시 넣을 수 있다 */
.expo{margin-left:4px;font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--paper);
  border:1px solid var(--rule-2);border-radius:2px;padding:6px 10px;cursor:pointer;transition:.15s}
.expo:hover{border-color:var(--seal);color:var(--seal)}
.expo:focus-visible{outline:2px solid var(--seal);outline-offset:2px}

/* ---------- 골격 ---------- */
.shell{display:grid;grid-template-columns:var(--side-w) minmax(0,1fr);align-items:start}
@media(max-width:1080px){:root{--side-w:100%}.shell{grid-template-columns:1fr}}

/* ---------- 왼쪽 패널 ---------- */
.side{position:sticky;top:var(--top);height:calc(100vh - var(--top));overflow-y:auto;
  background:var(--side);border-right:1px solid var(--rule-2)}
@media(max-width:1080px){.side{position:static;height:auto}}
.synopsis{padding:18px 20px;border-bottom:1px solid var(--rule)}
.lbl{font:500 10px/1 var(--sans);letter-spacing:.24em;text-transform:uppercase;color:var(--ink-3)}
.synopsis p{margin:10px 0 0;font:400 14px/1.95 var(--serif)}
/* 요약은 기본 3줄, 아래쪽 페이드 — 왼쪽 패널 첫 화면은 인물 목록 몫이다. 한 번 누르면 펼치고 다시 접지 않는다 */
.syn-clamp{cursor:pointer}
.syn-clamp p{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden;
  -webkit-mask-image:linear-gradient(180deg,#000 58%,transparent);
  mask-image:linear-gradient(180deg,#000 58%,transparent)}
.syn-more{display:none;margin-top:7px;padding:0;background:none;border:0;cursor:pointer;
  font:500 11px/1 var(--sans);letter-spacing:.06em;color:var(--seal)}
.syn-clamp .syn-more{display:block}
.syn-more:hover{text-decoration:underline}
.syn-more:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.roster-h{padding:14px 20px 8px}
.roster{display:block}
.rost{display:grid;grid-template-columns:76px minmax(0,1fr);gap:12px;width:100%;text-align:left;
  padding:12px 20px;background:none;border:0;border-bottom:1px solid var(--rule);
  border-left:2px solid transparent;cursor:pointer;color:inherit}
.rost:hover{background:#00000006}
.rost.on{background:var(--panel);border-left-color:var(--seal)}
.rost:focus-visible{outline:2px solid var(--seal);outline-offset:-2px}
/* 썸네일 = 설정화 왼쪽 칸 잘라내기. 설정화는 16:9 고정, 왼쪽 칸이 약 34% 이므로
   전체 이미지를 1/0.34 ≈ 294% 로 키워 왼쪽 위에 맞추면 정확히 흉상이 잘려 나온다.
   <img> + object-position 보다 다루기 쉽다: 브라우저의 cover 방식에 기대지 않는다. */
.rost-thumb{display:block;width:76px;height:76px;border:1px solid var(--rule-2);border-radius:6px;
  background:#fff no-repeat left top;background-size:294% auto}
.rost-body{min-width:0}
.rost-top{display:flex;align-items:baseline;gap:7px;flex-wrap:wrap}
.rost-n{font:500 10px/1 var(--mono);color:var(--ink-3);font-style:normal}
.rost-name{font:400 17px/1.2 var(--serif);letter-spacing:.03em}
.rost-meta{font-size:11px;color:var(--ink-3)}
.rost-one{display:block;margin-top:5px;font-size:12.5px;line-height:1.65;color:var(--ink-2)}
.rost-chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:7px}
.rost-chips i{font-style:normal;font-size:11px;padding:1px 6px;border:1px solid var(--rule-2);
  border-radius:2px;color:var(--ink-2);background:var(--paper)}
.side-foot{padding:14px 20px 28px;font-size:11px;line-height:1.7;color:var(--ink-3)}
.badge{font-size:11px;padding:1px 7px;border:1px solid var(--rule-2);border-radius:2px;color:var(--ink-2)}
.rost.on .badge,.char-h .badge{border-color:var(--seal);color:var(--seal)}

/* ---------- 메인 영역 ---------- */
.main{padding:26px 28px 72px;min-width:0;max-width:1500px}
.char{display:none}
.char.on{display:block}
.char-h{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;
  padding-bottom:14px;border-bottom:1px solid var(--rule-2)}
.char-n{font:500 13px/1 var(--mono);color:var(--seal)}
.char-h h2{font:400 clamp(24px,2.4vw,30px)/1.1 var(--serif);letter-spacing:.05em}
.aka{font-size:12px;color:var(--ink-3)}
.char-one{margin-left:auto;font:400 14px/1.7 var(--serif);color:var(--ink-2);text-align:right;max-width:44ch}
@media(max-width:900px){.char-one{margin-left:0;text-align:left}}

.upper{display:grid;grid-template-columns:minmax(0,1fr) 500px;gap:26px;align-items:start;margin-top:20px}
@media(max-width:1240px){.upper{grid-template-columns:1fr}}

/* 설정화는 흰 바탕 인쇄지 */
.plate-wrap{position:relative;margin:0}
.plate{display:block;width:100%;padding:0;background:#fff;border:1px solid var(--rule-2);
  border-radius:2px;overflow:hidden;cursor:zoom-in}
.plate img{display:block;width:100%;height:auto}
.plate:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
/* 오른쪽 아래에 이미지 위로 띄우고, hover 때만 또렷하게 — 화면을 가리지 않게 */
.copy-img{position:absolute;right:10px;bottom:10px;font:500 11px/1 var(--sans);color:var(--ink-2);
  background:var(--paper);border:1px solid var(--rule-2);border-radius:3px;padding:6px 10px;
  cursor:pointer;opacity:.55;transition:.15s}
.plate-wrap:hover .copy-img{opacity:1}
.copy-img:hover{border-color:var(--seal);color:var(--seal)}
.copy-img:focus-visible{opacity:1;outline:2px solid var(--seal);outline-offset:2px}
.copy-img[data-done]{border-color:var(--seal);color:var(--seal);opacity:1}

/* 라이트박스 */
.lightbox{position:fixed;inset:0;z-index:50;display:none;place-items:center;
  background:#191d21e6;padding:32px;cursor:zoom-out}
.lightbox.on{display:grid}
.lightbox img{max-width:100%;max-height:100%;background:#fff;border-radius:2px;
  box-shadow:0 8px 40px #0006}
.lightbox-x{position:absolute;top:18px;right:22px;font:500 13px/1 var(--sans);color:#fff;
  background:none;border:1px solid #fff6;border-radius:3px;padding:8px 12px;cursor:pointer}
.lightbox-x:hover{border-color:#fff}
.plate-empty{display:grid;place-items:center;min-height:220px;text-align:center;
  border:1px dashed var(--rule-2);background:var(--panel);color:var(--ink-3);font-size:13px}
.plate-empty em{font-style:normal;font-size:12px;opacity:.8}
.plate-c{margin:7px 0 0;font-size:11px;letter-spacing:.1em;color:var(--ink-3)}

.grid2{display:grid;grid-template-columns:1fr 1fr;gap:0 30px;margin-top:24px}
@media(max-width:700px){.grid2{grid-template-columns:1fr}}
.blk{margin-bottom:20px}
.blk h3{font:500 11px/1 var(--sans);letter-spacing:.2em;color:var(--seal);margin-bottom:7px}
.blk p{margin:0;font-size:13.5px;line-height:1.85}

/* 원문: 명조체, 녹슨 적색 세로줄. 여기서는 책이 직접 말한다 */
.source .quotes{display:grid;grid-template-columns:1fr 1fr;gap:10px 30px}
@media(max-width:700px){.source .quotes{grid-template-columns:1fr}}
.source blockquote{margin:0;padding-left:13px;border-left:2px solid var(--seal);
  font:400 13.5px/1.85 var(--serif)}

/* ---------- 오른쪽 정보 카드 ---------- */
.side-cards{display:flex;flex-direction:column;gap:14px}
.card{border:1px solid var(--rule);border-radius:2px;background:var(--panel);padding:14px 16px}
.card h4{font:500 11px/1 var(--sans);letter-spacing:.2em;color:var(--ink-3);margin-bottom:10px;
  display:flex;align-items:center;gap:8px}
.tag-en{font:500 9px/1 var(--mono);letter-spacing:.22em;color:var(--rule-2);font-style:normal}
.card dl{margin:0}
.kv{display:flex;gap:12px;padding:2.5px 0;font-size:13px}
.kv dt{color:var(--ink-3);flex:none;width:46px}
.kv dd{margin:0;min-width:0}
.rel-n{color:var(--ink)!important;width:auto!important;min-width:46px}
.tags{display:flex;flex-wrap:wrap;gap:5px;margin:10px 0 0;padding:0;list-style:none}
.tags li{font:400 11px/1.5 var(--mono);color:var(--ink-2);border:1px solid var(--rule-2);
  background:var(--paper);border-radius:2px;padding:1px 6px}

/* ---------- 프롬프트 ---------- */
.prompts{display:grid;grid-template-columns:1fr 1fr;gap:20px;margin-top:28px}
@media(max-width:900px){.prompts{grid-template-columns:1fr}}
.pgroup{border:1px solid var(--rule);border-radius:2px;background:var(--panel);padding:6px 14px 10px}
.pr{border-bottom:1px solid var(--rule)}
.pgroup .pr:last-of-type{border-bottom:0}
.pr summary{display:flex;align-items:center;gap:10px;padding:11px 0;cursor:pointer;list-style:none;
  font:500 12px/1 var(--sans);letter-spacing:.04em}
.pr summary::-webkit-details-marker{display:none}
.pr summary::before{content:"▸";color:var(--seal);font-size:11px;transition:transform .15s}
.pr[open] summary::before{transform:rotate(90deg)}
.pr summary span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pr p{margin:0 0 12px;padding:11px 12px;background:var(--paper);border:1px solid var(--rule);
  border-radius:2px;font:400 12px/1.75 var(--mono);white-space:pre-wrap;word-break:break-word}
.pgroup-f{padding:12px 0 4px}

.copy{flex:none;font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--paper);
  border:1px solid var(--rule-2);border-radius:2px;padding:4px 10px;cursor:pointer;transition:.15s}
.copy:hover{border-color:var(--seal);color:var(--seal)}
.copy:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.copy[data-done]{border-color:var(--seal);color:var(--seal)}
.copy.wide{width:100%;padding:9px}

/* ---------- 관계도 ---------- */
/* 배치는 Node 에서 계산해 SVG 에 써 넣고, 여기서는 강조만 담당한다. 빨강은 여전히 선택 상태에만 */
.gtoggle{display:flex;align-items:center;gap:9px;width:100%;padding:13px 20px;text-align:left;
  background:none;border:0;border-bottom:1px solid var(--rule);border-left:2px solid transparent;
  cursor:pointer;color:var(--ink-2);font:500 12px/1 var(--sans);letter-spacing:.1em}
.gtoggle:hover{background:#00000006}
.gtoggle.on{background:var(--panel);border-left-color:var(--seal);color:var(--seal)}
.gtoggle:focus-visible{outline:2px solid var(--seal);outline-offset:-2px}
.gtoggle svg{width:15px;height:15px;flex:none;stroke:currentColor;fill:none;stroke-width:1.3}
.graph{display:none}
.graph.on{display:block}
.main.gmode .char{display:none}
.graph-h{display:flex;align-items:baseline;gap:12px;flex-wrap:wrap;
  padding-bottom:14px;border-bottom:1px solid var(--rule-2)}
.graph-h h2{font:400 clamp(22px,2.2vw,28px)/1.1 var(--serif);letter-spacing:.05em}
.graph-h .hint{margin-left:auto;font-size:12px;color:var(--ink-3)}
.graph-body{display:grid;grid-template-columns:minmax(0,1fr) 360px;gap:26px;
  align-items:start;margin-top:20px}
@media(max-width:1100px){.graph-body{grid-template-columns:1fr}}
.graph-canvas{background:var(--panel);border:1px solid var(--rule);border-radius:2px;padding:10px}
.graph-canvas svg{display:block;width:100%;height:auto}
.graph-empty{margin:0 0 8px;text-align:center;font-size:12.5px;color:var(--ink-3)}
.gedge{fill:none;stroke:var(--rule-2);stroke-width:1.1;transition:.15s}
.gedge.hot{stroke:var(--seal);stroke-width:2}
.gedge.dim{opacity:.15}
.gnode{cursor:pointer;transition:.15s}
.gnode .gdot{fill:var(--paper);stroke:var(--ink-2);stroke-width:1.5}
/* 보이지 않는 클릭 영역: 노드 자체는 십여 픽셀뿐이라 커서로 맞추기 어렵다.
   별도 클래스로 둔다. 아래 .lead / .hot 규칙에 함께 물들지 않도록 */
.gnode .ghit{fill:none;stroke:none;pointer-events:all}
.gnode text{font:400 13px var(--serif);fill:var(--ink)}
.gnode.lead .gdot{fill:var(--seal);stroke:var(--seal)}
.gnode.hot .gdot{stroke:var(--seal);stroke-width:2.5}
.gnode.hot text{fill:var(--seal)}
.gnode.dim{opacity:.22}
.gnode:focus-visible{outline:2px solid var(--seal)}
/* 현 위의 관계 라벨. 기본 표시 여부는 간선 수로 정하고, 마우스를 올린 것은 항상 보인다.
   paint-order + 같은 색 외곽선 = 글자에 바탕 테두리를 둘러 현 위에서도 읽히게 한다 */
.glabel{display:none;font:400 9px var(--sans);fill:var(--ink-3);pointer-events:none;
  paint-order:stroke;stroke:var(--panel);stroke-width:3px;stroke-linejoin:round}
.graph.labels .glabel{display:block}
.glabel.dim{opacity:.15}
.glabel.hot{display:block;fill:var(--seal);font-weight:500}
.glabtoggle{font:500 11px/1 var(--sans);color:var(--ink-2);background:var(--paper);
  border:1px solid var(--rule-2);border-radius:2px;padding:4px 10px;cursor:pointer;transition:.15s}
.glabtoggle:hover{border-color:var(--seal);color:var(--seal)}
.glabtoggle.on{border-color:var(--seal);color:var(--seal);background:var(--seal-soft)}
.glabtoggle:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.grel{border:1px solid var(--rule);border-radius:2px;background:var(--panel)}
.grel h4{font:500 11px/1 var(--sans);letter-spacing:.2em;color:var(--ink-3);padding:14px 16px 11px}
.grel-list{max-height:56vh;overflow-y:auto;border-top:1px solid var(--rule)}
.grow{display:block;width:100%;text-align:left;padding:11px 16px;background:none;border:0;
  border-bottom:1px solid var(--rule);cursor:pointer;color:inherit;transition:.15s}
.grow:last-child{border-bottom:0}
.grow:hover,.grow.hot{background:var(--seal-soft)}
.grow.dim{opacity:.3}
.grow:focus-visible{outline:2px solid var(--seal);outline-offset:-2px}
.grow b{font:400 14px/1.4 var(--serif);letter-spacing:.03em}
.grow i{font-style:normal;color:var(--ink-3);padding:0 6px}
.grow span{display:block;margin-top:4px;font-size:12.5px;line-height:1.65;color:var(--ink-2)}
.grow em{font-style:normal;color:var(--ink-3)}
.grel-foot{margin:0;padding:11px 16px;border-top:1px solid var(--rule);
  font-size:11px;line-height:1.6;color:var(--ink-3)}

/* 시그니처: 추론 표시 */
.inf{color:var(--ink-3);font-size:.88em;background:var(--seal-soft);padding:0 3px;border-radius:2px}

.nomatch{display:none;padding:20px;font-size:13px;color:var(--ink-3)}
.nomatch.on{display:block}

@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}

/* 화면에서는 한 번에 한 인물, 종이에서는 전체가 다 나와야 한다 */
@media print{
  .top,.side,.copy{display:none!important}
  .shell{display:block}
  .main{padding:0}
  .graph{display:block!important;page-break-after:always}
  .char{display:block!important;page-break-after:always}
  .pr p{display:block!important}
  .pr summary::before{content:""}
  body{background:#fff}
}
</style></head><body>

<header class="top">
  <div class="brand"><h1>${esc(source)}</h1></div>
  <div class="search">
    <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="5" stroke-width="1.5"/><path d="M11 11l4 4" stroke-width="1.5"/></svg>
    <input id="q" type="search" placeholder="${esc(t.searchPlaceholder)}" aria-label="${esc(t.searchPlaceholder)}" autocomplete="off">
  </div>
  <div class="topmeta">
    <span>${esc(t.kicker)}</span><i>·</i>
    <span>${esc(t.counts(characters.length, shots))}</span>
    <button class="expo" data-name="${esc(slug(source))}-cast.json">${esc(t.exportJson)}</button>
  </div>
</header>

<div class="shell">
  <aside class="side">
    ${summary ? `<section class="synopsis syn-clamp"><div class="lbl">${esc(t.synopsis)}</div><p>${marked(summary)}</p><button class="syn-more">${esc(t.expandAll)}</button></section>` : ''}
    <button class="gtoggle" aria-controls="graph">
      <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="3.2" cy="4" r="1.9"/><circle cx="12.8" cy="6.2" r="1.9"/><circle cx="7.2" cy="13" r="1.9"/><path d="M5 4.6l6 1.2M4 5.9l2.5 5.4M11.7 7.9l-3.3 3.7"/></svg>
      <span>${esc(t.graphTitle)}</span>
    </button>
    <div class="roster-h lbl">${esc(t.rosterTitle)}</div>
    <nav class="roster" aria-label="${esc(t.indexLabel)}">
      ${ordered.map((c, i) => renderRosterItem(c, i, t)).join('\n')}
    </nav>
    <p class="nomatch">${esc(t.noMatch)}</p>
    <p class="side-foot">${esc(t.footnote)}</p>
  </aside>

  <main class="main">
    ${renderGraph(ordered, t)}
    ${ordered.map((c, i) => renderCharacter(c, i, t)).join('\n')}
  </main>
</div>

<div class="lightbox" role="dialog" aria-modal="true">
  <button class="lightbox-x" aria-label="${esc(t.closeImage)}">${esc(t.closeImage)}</button>
  <img alt="">
</div>

<script type="application/json" id="cast-data">${embedCast(characters, source, summary, lang, ui)}</script>

<script>
const L = ${JSON.stringify({ copied: t.copied, failed: t.copyFailed })};

// 내보내기: 보고서 자체가 완전한 cast.json 을 품고 있고, 그것을 그대로 내려받는다
document.querySelector('.expo').addEventListener('click', (e) => {
  const btn = e.currentTarget;
  const url = URL.createObjectURL(
    new Blob([document.getElementById('cast-data').textContent], { type: 'application/json' }),
  );
  const a = Object.assign(document.createElement('a'), { href: url, download: btn.dataset.name });
  a.click();
  // click 직후 바로 회수하지 말 것 — Safari 는 다운로드가 다 읽기 전에 blob 을 회수해 빈 파일이 저장된다
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});

// 왼쪽 패널 전환: 한 번에 한 인물만 표시
document.querySelector('.roster').addEventListener('click', (e) => {
  const btn = e.target.closest('.rost');
  if (!btn) return;
  document.querySelectorAll('.rost').forEach((b) => b.classList.toggle('on', b === btn));
  document.querySelectorAll('.char').forEach((a) => a.classList.toggle('on', a.id === btn.dataset.target));
  showGraph(false);
  document.querySelector('.main').scrollIntoView({ block: 'start', behavior: 'smooth' });
});

// 관계도: 인물 상세와 배타적인 전체 보기
const gv = document.querySelector('.graph');
const gbtn = document.querySelector('.gtoggle');
function showGraph(on) {
  gv.classList.toggle('on', on);
  gbtn.classList.toggle('on', on);
  document.querySelector('.main').classList.toggle('gmode', on);
}
gbtn.addEventListener('click', () => {
  showGraph(true);
  document.querySelector('.main').scrollIntoView({ block: 'start', behavior: 'smooth' });
});
{
  // 현과 현 위의 라벨은 data-a/data-b 를 공유하고 강조 로직도 같으므로 한 배열에 담는다
  const edges = [...gv.querySelectorAll('.gedge, .glabel')];
  const nodes = [...gv.querySelectorAll('.gnode')];
  const rows = [...gv.querySelectorAll('.grow')];
  const clear = () => [...edges, ...nodes, ...rows].forEach((el) => el.classList.remove('hot', 'dim'));

  // 인물 위에 마우스: 그의 관계선이 밝아지고, 관계없는 것은 배경으로 눌린다
  const byNode = (name) => {
    const near = new Set([name]);
    for (const e of edges) {
      if (e.dataset.a === name) near.add(e.dataset.b);
      if (e.dataset.b === name) near.add(e.dataset.a);
    }
    for (const e of edges) {
      const hot = e.dataset.a === name || e.dataset.b === name;
      e.classList.toggle('hot', hot);
      e.classList.toggle('dim', !hot);
    }
    for (const nd of nodes) {
      nd.classList.toggle('hot', nd.dataset.node === name);
      nd.classList.toggle('dim', !near.has(nd.dataset.node));
    }
    for (const r of rows) {
      const hot = r.dataset.a === name || r.dataset.b === name;
      r.classList.toggle('hot', hot);
      r.classList.toggle('dim', !hot);
    }
  };

  // 관계 표의 한 줄 위에 마우스: 그 현 하나만 밝힌다
  const byEdge = (a, b) => {
    for (const e of edges) {
      const hot = e.dataset.a === a && e.dataset.b === b;
      e.classList.toggle('hot', hot);
      e.classList.toggle('dim', !hot);
    }
    for (const nd of nodes) {
      const hot = nd.dataset.node === a || nd.dataset.node === b;
      nd.classList.toggle('hot', hot);
      nd.classList.toggle('dim', !hot);
    }
    for (const r of rows) {
      const hot = r.dataset.a === a && r.dataset.b === b;
      r.classList.toggle('hot', hot);
      r.classList.toggle('dim', !hot);
    }
  };

  const jump = (el) => {
    const item = document.querySelector('.rost[data-target="' + el.dataset.target + '"]');
    if (item) item.click();
  };

  // 관계 라벨 총 스위치: 인물이 많으면 라벨이 그림을 덮으므로 한 번에 접는다
  const glab = gv.querySelector('.glabtoggle');
  glab.addEventListener('click', () => {
    const on = !gv.classList.contains('labels');
    gv.classList.toggle('labels', on);
    glab.classList.toggle('on', on);
    glab.setAttribute('aria-pressed', String(on));
  });

  gv.addEventListener('mouseover', (e) => {
    const nd = e.target.closest('.gnode');
    const row = e.target.closest('.grow');
    if (nd) byNode(nd.dataset.node);
    else if (row) byEdge(row.dataset.a, row.dataset.b);
    else clear();
  });
  gv.addEventListener('mouseleave', clear);
  gv.addEventListener('focusin', (e) => {
    const nd = e.target.closest('.gnode');
    if (nd) byNode(nd.dataset.node);
  });
  gv.addEventListener('click', (e) => {
    const hit = e.target.closest('.gnode, .grow');
    if (hit) jump(hit);
  });
  // SVG 의 <g> 는 기본 버튼이 아니므로 Enter/Space 를 직접 연결한다
  gv.addEventListener('keydown', (e) => {
    const nd = e.target.closest('.gnode');
    if (!nd || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault();
    jump(nd);
  });
}

// 검색: 왼쪽 패널을 거르고, 결과가 하나만 남으면 바로 그 인물로 전환
document.getElementById('q').addEventListener('input', (e) => {
  const q = e.target.value.trim().toLowerCase();
  let hits = [];
  document.querySelectorAll('.rost').forEach((b) => {
    const hit = !q || b.dataset.hay.toLowerCase().includes(q);
    b.style.display = hit ? '' : 'none';
    if (hit) hits.push(b);
  });
  document.querySelector('.nomatch').classList.toggle('on', hits.length === 0);
  if (q && hits.length === 1) hits[0].click();
});

// 요약은 기본 3줄, 누르면 전체 펼침. 접을 필요가 없을 만큼 짧으면 접힘 상태를 아예 뺀다
const syn = document.querySelector('.synopsis');
if (syn) {
  const body = syn.querySelector('p');
  if (body.scrollHeight <= body.clientHeight + 1) syn.classList.remove('syn-clamp');
  syn.addEventListener('click', () => syn.classList.remove('syn-clamp'));
}

// 이미지 라이트박스
const lb = document.querySelector('.lightbox');
const lbImg = lb.querySelector('img');
function closeLb() { lb.classList.remove('on'); lbImg.removeAttribute('src'); }
document.addEventListener('click', (e) => {
  const z = e.target.closest('.zoom');
  if (z) { lbImg.src = z.dataset.src; lb.classList.add('on'); return; }
  if (e.target.closest('.lightbox')) closeLb();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLb(); });

// 이미지 자체를 클립보드에 복사(경로가 아니라)
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('.copy-img');
  if (!btn) return;
  e.preventDefault();
  e.stopPropagation();
  const label = btn.textContent;
  try {
    const blob = await (await fetch(btn.dataset.img)).blob();
    // Safari 는 image/png 만 받으므로 다른 형식은 canvas 를 한 번 거친다
    let png = blob;
    if (blob.type !== 'image/png') {
      const bmp = await createImageBitmap(blob);
      const cv = Object.assign(document.createElement('canvas'), { width: bmp.width, height: bmp.height });
      cv.getContext('2d').drawImage(bmp, 0, 0);
      png = await new Promise((r) => cv.toBlob(r, 'image/png'));
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
    btn.textContent = L.copied;
    btn.dataset.done = '1';
  } catch {
    btn.textContent = L.failed;
  }
  setTimeout(() => { btn.textContent = label; delete btn.dataset.done; }, 1600);
});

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
</script>
</body></html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const USAGE = `novel-characters.mjs — novel-characters 스킬의 결정적(deterministic) 도구

  seed <outline.json>              아웃라인에서 등장인물표 골격을 미리 채움(stdout 출력, 인물상·프롬프트는 빈칸)
  chunk <book.txt> <workdir>       문단 단위로 겹치게 분할, chunk-NN.txt 작성, 청크 수 출력
  merge <workdir>                  roster-*.json 병합, {characters, mergeCandidates} 출력
        [--apply merges.json]      검토를 마친 병합 결정 반영: {"merges":[{"keep":…,"absorb":[…]}]}
  assemble <workdir> --source <작품명>
        [--lang] [--out]           card-*.json + 줄거리 요약(+ 화면 문구 번역)을 cast.json 으로 합성
        [--summary <file>]         줄거리 요약 파일(기본 <workdir>/summary.txt)
        [--ui <file>]              화면 문구 번역(기본 <workdir>/ui.json, 내장 언어는 불필요)
        [--order merged.json]      같은 등급 인물의 비중 순서(기본은 <workdir>/merged.json 자동 탐색)
  validate <cast.json> <book.txt>  검증. 위반이 있으면 한 줄씩 출력하고 exit 1
  render <cast.json> [--html|--md] 보고서를 stdout 으로 렌더링(기본 --md)
  slug <name>                      인물 이름을 안전한 파일 이름으로 변환
  ui-template [lang]               화면 문구 골격 출력(내장 표에 없는 언어로 번역할 때)

공통 옵션:
  --lang <code>     보고서 언어. 기본은 cast.json 의 lang, 그다음 ${DEFAULT_LANG}
                    내장 화면 문구: ${SUPPORTED_UI_LANGS.join(' / ')}. 그 밖의 언어 코드는 영어 화면 골격 사용

render 옵션:
  --source <name>   보고서 제목에 쓸 작품명(기본은 cast.json 의 source 또는 파일 이름)
  --images <dir>    설정화가 있는 디렉터리, 임의 경로(현재 디렉터리 기준). 기본은 cast.json 옆의 images/
                    <dir>/<slug>-sheet.png 를 찾음. 보고서 안의 이미지 경로는 「보고서가 cast.json 옆에 있다」고 보고 계산`;

function readJson(path) {
  const bytes = readFileSync(resolve(path));
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes));
}

/** --flag 값을 취하고, 그렇지 않은 경우 fallback을 반환합니다.*/
function flag(rest, name, fallback = null) {
  const i = rest.indexOf(name);
  return i >= 0 && rest[i + 1] ? rest[i + 1] : fallback;
}

/** Cast.json은 {source, lang, summary,characters} 또는 기본 배열(이전 형식)일 수 있습니다.*/
function loadCast(path) {
  const raw = readJson(path);
  const characters = Array.isArray(raw) ? raw : raw.characters;
  if (!Array.isArray(characters)) throw new Error(`${path}에 characters 배열이 없습니다`);
  return {
    characters,
    source: Array.isArray(raw) ? null : raw.source,
    summary: Array.isArray(raw) ? '' : (raw.summary ?? ''),
    lang: Array.isArray(raw) ? DEFAULT_LANG : (raw.lang ?? DEFAULT_LANG),
    ui: Array.isArray(raw) ? null : (raw.ui ?? null),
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
    if (!path) throw new Error('사용법: seed <outline.json>');
    console.log(JSON.stringify(seedFromOutline(readJson(path)), null, 2));
    return;
  }

  if (cmd === 'chunk') {
    const [book, workdir] = rest;
    if (!book || !workdir) throw new Error('사용법: chunk <book.txt> <workdir>');
    const text = readFileSync(resolve(book), 'utf8');
    const chunks = chunkText(text);
    mkdirSync(resolve(workdir), { recursive: true });
    chunks.forEach((c, i) => {
      writeFileSync(join(resolve(workdir), `chunk-${String(i).padStart(2, '0')}.txt`), c, 'utf8');
    });
    const truncated = chunks.length >= MAX_CHUNKS && text.length > CHUNK_SIZE * MAX_CHUNKS;
    console.log(
      JSON.stringify(
        { chunks: chunks.length, chars: text.length, workdir: resolve(workdir), truncated },
        null,
        2,
      ),
    );
    if (truncated) console.error(`⚠️ 텍스트가 ${MAX_CHUNKS}개 청크 상한을 넘어 뒷부분은 스캔하지 못했습니다`);
    return;
  }

  if (cmd === 'merge') {
    const [workdir] = rest;
    if (!workdir || workdir.startsWith('--')) throw new Error('사용법: merge <workdir> [--apply merges.json]');
    const dir = resolve(workdir);
    const files = readdirSync(dir).filter((f) => /^roster-.*\.json$/.test(f)).sort();
    if (!files.length) throw new Error(`${dir}에 roster-*.json 이 없습니다`);
    const batches = files.map((f) => {
      const raw = readJson(join(dir, f));
      return Array.isArray(raw) ? raw : (raw.characters ?? []);
    });
    let cast = mergeRoster(batches);
    const applyPath = flag(rest, '--apply');
    if (applyPath) {
      const raw = readJson(applyPath);
      cast = applyMerges(cast, Array.isArray(raw) ? raw : (raw.merges ?? []));
    }
    // mergeCandidates는 평결이 아닌 용의자 목록입니다. 호출자는 merges.json을 검토하고 작성한 다음 --apply를 작성합니다.
    console.log(JSON.stringify({ characters: cast, mergeCandidates: mergeCandidates(cast) }, null, 2));
    return;
  }

  if (cmd === 'assemble') {
    const [workdir] = rest;
    if (!workdir || workdir.startsWith('--')) {
      throw new Error('사용법: assemble <workdir> --source <작품명> [--lang ko] [--out cast.json]');
    }
    const dir = resolve(workdir);
    const sourceName = flag(rest, '--source');
    if (!sourceName) throw new Error('assemble 에는 --source <작품명> 이 필요합니다');
    const lang = flag(rest, '--lang', DEFAULT_LANG);

    const files = readdirSync(dir).filter((f) => /^card-.*\.json$/.test(f)).sort();
    if (!files.length) throw new Error(`${dir}에 card-*.json 이 없습니다`);

    // 관용적 분석: 불량 카드 하나가 전체 배치를 낭비하지 않습니다. 카드에 하나씩 이름을 지정하고 불량 캐릭터를 다시 실행하면 됩니다.
    const problems = [];
    const cards = [];
    const seen = new Map();
    for (const f of files) {
      let card;
      try {
        card = readJson(join(dir, f));
      } catch (error) {
        problems.push(`${f}는 올바른 JSON이 아닙니다(${error.message}) — 이 인물만 다시 돌리면 됩니다`);
        continue;
      }
      if (!card || typeof card !== 'object' || Array.isArray(card) || !card.name) {
        problems.push(`${f}는 단일 캐릭터 카드가 아닙니다(name 없음) — 이 인물만 다시 돌리면 됩니다`);
        continue;
      }
      if (seen.has(card.name)) {
        problems.push(`「${card.name}」의 카드가 두 장입니다(${seen.get(card.name)}, ${f}). 남는 한 장을 지우세요`);
        continue;
      }
      seen.set(card.name, f);
      cards.push(card);
    }

    // 세 개의 동반 파일 경로는 개별적으로 지정할 수 있습니다. 그렇지 않은 경우 작업 디렉터리로 이동하여 해당 스킬이 직접 작성한 디렉터리를 찾으세요.
    const summaryPath = resolve(flag(rest, '--summary', join(dir, 'summary.txt')));
    const summary = existsSync(summaryPath) ? readFileSync(summaryPath, 'utf8').trim() : '';
    if (!summary) problems.push(`${summaryPath}(줄거리 요약)가 없습니다 — 보고서 언어로 3~5문장을 써 넣거나 --summary 로 지정하세요`);

    const uiPath = resolve(flag(rest, '--ui', join(dir, 'ui.json')));
    const ui = existsSync(uiPath) ? readJson(uiPath) : null;
    if (needsUiTranslation(lang) && !ui) {
      problems.push(`lang=${lang} 은(는) 내장 화면 언어가 아닌데 ${uiPath} 가 없습니다 — ui-template 으로 골격을 만들어 번역해 넣거나 --ui 로 지정하세요`);
    }

    // 동일한 캐릭터의 플레이 순서는 병합 출력에서 나옵니다. 카드는 파일 이름별로 슬러그 사전 순서로 읽혀집니다.
    // 순서가 없으면 "역할별 정렬"은 이름만 존재하게 됩니다.
    const orderPath = flag(rest, '--order', existsSync(join(dir, 'merged.json')) ? join(dir, 'merged.json') : null);
    let order = null;
    if (orderPath) {
      const raw = readJson(orderPath);
      const list = Array.isArray(raw) ? raw : (raw.characters ?? []);
      order = list.map((e) => (typeof e === 'string' ? e : e?.name)).filter(Boolean);
    } else {
      console.error(`⚠️ --order 도 ${join(dir, 'merged.json')} 도 없어서, 같은 등급 인물은 비중순이 아니라 파일 이름순으로 정렬됩니다`);
    }

    if (problems.length) {
      console.error(`✗ 문제 ${problems.length}건:\n`);
      for (const p of problems) console.error('  ' + p);
      process.exit(1);
    }

    const cast = assembleCast(cards, { source: sourceName, lang, summary, ui, order });
    const json = JSON.stringify(cast, null, 2) + '\n';
    const out = flag(rest, '--out');
    if (out) {
      writeFileSync(resolve(out), json, 'utf8');
      console.log(`✓ 인물 ${cast.characters.length}명 → ${resolve(out)}`);
    } else {
      process.stdout.write(json);
    }
    return;
  }

  if (cmd === 'validate') {
    const [castPath, bookPath] = rest;
    if (!castPath) throw new Error('사용법: validate <cast.json> <book.txt>');
    const { characters, summary, lang: castLang, ui } = loadCast(castPath);
    const lang = flag(rest, '--lang', castLang);
    const source = bookPath ? readFileSync(resolve(bookPath), 'utf8') : null;
    if (!bookPath) console.error('⚠️ 원문이 없어 인용 원문 일치 검사를 건너뜁니다');
    const hasPhoto = c => statSync(resolve(castPath, '..', c.image?.file || join('images', slug(c.name) + '-sheet.png')), { throwIfNoEntry: false })?.isFile();
    const problems = validateCast(characters, source, lang, hasPhoto);

    if (typeof summary !== 'string' || !summary.trim()) {
      problems.unshift('최상위에 summary(줄거리 요약)가 없습니다. 보고서 상단이 비게 됩니다');
    }
    // 내장 테이블에는 이 언어가 없으며 UI는 번역되지 않습니다. 보고서 인터페이스에는 영어가 표시됩니다.
    if (needsUiTranslation(lang) && !ui) {
      problems.unshift(
        `lang=${lang} 은(는) 내장 화면 언어(${SUPPORTED_UI_LANGS.join('/')})가 아니므로 ` +
          '최상위에 ui 번역이 필요합니다. 없으면 화면 문구가 영어로 나옵니다. ' +
          '`ui-template` 으로 골격을 만든 뒤 번역해 넣으세요.',
      );
    }
    if (problems.length) {
      console.error(`✗ 위반 ${problems.length}건:\n`);
      for (const p of problems) console.error('  ' + p);
      process.exit(1);
    }
    console.log(`✓ 인물 ${characters.length}명 모두 검증 통과 (lang=${lang})`);
    return;
  }

  if (cmd === 'render') {
    const [castPath] = rest;
    if (!castPath) throw new Error('사용법: render <cast.json> [--html|--md]');
    const html = rest.includes('--html');
    const imagesFlag = flag(rest, '--images');
    const sourceFlag = flag(rest, '--source');

    const { characters, source, summary, lang: castLang, ui } = loadCast(castPath);
    const lang = flag(rest, '--lang', castLang);
    const title = sourceFlag ?? source ?? basename(castPath).replace(/\.[^.]+$/, '');

    // 사진은 하류의 사용자가 생산하는 좋은 자료입니다. 어디에 넣을지 결정하는 것은 사용자의 몫입니다. --images는 일반 명령줄 경로에 따라 구문 분석됩니다.
    // 그렇지 않은 경우, Cast.json과 동일한 수준의 Images/가 반환됩니다. 보고서는 기본적으로 Cast.json 옆에 작성됩니다.
    // src는 해당 경로를 기준으로 작성되며 전체 디렉토리는 지속적으로 함께 이동됩니다. 이미지가 존재하지 않으면 자리 표시자로 렌더링됩니다.
    const outDir = resolve(castPath, '..');
    const imagesDir = imagesFlag ? resolve(imagesFlag) : join(outDir, 'images');
    for (const c of characters) {
      const abs = join(imagesDir, `${slug(c.name)}-sheet.png`);
      if (existsSync(abs)) c.sheetImage = relative(outDir, abs).split(sep).join('/');
    }

    process.stdout.write(
      (html
        ? renderHtml(characters, title, summary, lang, ui)
        : renderMarkdown(characters, title, summary, lang, ui)) + '\n',
    );
    return;
  }

  if (cmd === 'ui-template') {
    const lang = rest[0] ?? '<lang>';
    console.log(
      JSON.stringify(
        { note: `아래 값을 모두 ${lang}(으)로 번역해 통째로 cast.json 최상위 "ui" 에 넣으세요`, ui: uiTemplate() },
        null,
        2,
      ),
    );
    return;
  }

  if (cmd === 'slug') {
    if (!rest[0]) throw new Error('사용법: slug <name>');
    console.log(slug(rest[0]));
    return;
  }

  throw new Error(`알 수 없는 명령 ${cmd}\n\n${USAGE}`);
}

// CLI를 직접 실행하기만 하세요. selftest.mjs는 이러한 기능을 가져와야 합니다.
// 양쪽에서 realpath를 사용합니다. 소프트 링크를 설치할 때 argv[1]이 링크 경로이고 import.meta.url입니다.
// Node에 의해 실제 경로로 구문 분석되었으며 정규화 없이는 결코 동일하지 않습니다.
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
