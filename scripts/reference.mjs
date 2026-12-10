/**
 * 레퍼런스 영상으로 만들기.
 *
 *   node scripts/reference.mjs <작품 폴더>            분석 → 양식 → 검증 → source.txt 순서로 진행
 *   node scripts/reference.mjs <작품 폴더> --threshold 0.25   컷 감지 민감도(기본 0.3, 낮을수록 컷이 많아짐)
 *
 * 작품 폴더에 레퍼런스 영상(reference.mp4/.mov/.webm/.m4v)을 두면
 *   1) FFmpeg로 컷 경계를 찾고 컷마다 가운데 프레임(reference/frames/NN.jpg)과 한눈에 보는 contact.jpg를 만든다.
 *   2) reference.json 양식을 만든다(컷 시간·프레임은 채워져 있고, 내용 칸은 비어 있음).
 *   3) 에이전트가 프레임과 영상을 보고 내용을 채우면 검증한다.
 *   4) 검증을 통과하면 교안 2쪽 형식의 source.txt를 만든다. 이후는 대본으로 제작할 때와 같은 흐름이다.
 * 영상 파일 없이 링크만 있으면, 링크 분석 결과로 reference.json을 직접 채운다(컷 시간은 추정값).
 *
 * 원칙: 레퍼런스의 장면과 연출은 살리고, 인물의 얼굴은 원본과 다르게 새로 정한다(roles[].look).
 * 「얼굴만 교체」는 이 흐름으로 다시 만들지 않는다 — 외부 편집 도구에 넘길 지시서만 만든다.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fileSha256, readJson, readingFile, readText, requestField } from './project-files.mjs';

export const VIDEO_EXT = /\.(mp4|mov|webm|m4v)$/i;
// 명시적으로 지정한 파일은 이름에 관계없이 받는다. 자동 탐색에서는 회차 합본과 제작 카드를 제외한다.
export function isReferenceCandidate(name) {
  return VIDEO_EXT.test(name) && !/^(?:final(?: \(\d+\))?|E\d+-\d+)\.mp4$/i.test(name);
}
export const MODES = ['참고해서 제작', '얼굴만 교체'];
export const MIN_CUT = 0.6;
const r2 = (n) => Math.round(n * 100) / 100;
const pad2 = (n) => String(n).padStart(2, '0');
const clean = (s) => String(s ?? '').trim();
const sentence = (s) => {
  const t = clean(s);
  return !t ? '' : /[.!?。…"”」)]$/.test(t) ? t : `${t}.`;
};

/** 작품 폴더의 레퍼런스 영상 경로(없으면 null). */
export function findReferenceVideo(project) {
  if (!existsSync(project)) return null;
  const names = readdirSync(project, { withFileTypes: true }).filter(f => f.isFile()).map(f => f.name);
  const inputs = names.filter(isReferenceCandidate);
  const hasProject = names.some(f => /^(?:source\.txt|script\.json|storyboard\.json|final\.mp4|reference\.json)$/i.test(f));
  const name = inputs.find(f => /^reference\./i.test(f)) || (inputs.length === 1
    && !hasProject && inputs[0]);
  return name ? join(project, name) : null;
}

export function duration(video) {
  const probe = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=index:format=duration', '-of', 'json', video], { encoding: 'utf8' });
  if (probe.error) throw probe.error;
  const media = probe.status === 0 ? JSON.parse(probe.stdout) : null;
  const d = Number(media?.format?.duration);
  if (!media?.streams?.length || !Number.isFinite(d) || d <= 0) throw Object.assign(new Error('참고 영상의 화면이나 재생 시간을 읽을 수 없습니다.'), {
    stage: '참고 영상 다시 받기', file: video, detail: '재생되는 참고 영상 파일을 이 채팅에 다시 첨부해 주세요.',
  });
  return d;
}

/** FFmpeg 장면 전환 감지 → 컷 시작 시각 목록. */
export function detectCutTimes(video, threshold = 0.3) {
  // showinfo는 stderr에 쓴다.
  const run = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', video, '-filter:v', `select='gt(scene,${threshold})',showinfo`, '-an', '-f', 'null', '-'], {
    encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
  });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`컷 감지에 실패했습니다: ${(run.stderr || '').trim().split('\n').at(-1)}`);
  return [...run.stderr.matchAll(/pts_time:([\d.]+)/g)].map((m) => Number(m[1])).filter((t) => t > 0);
}

/** 컷 시작 시각 → [{start,end,seconds}]. MIN_CUT보다 짧은 조각은 앞 컷에 붙인다. */
export function cutsFromTimes(times, total, minCut = MIN_CUT) {
  const bounds = [0, ...[...new Set(times)].sort((a, b) => a - b).filter((t) => t > 0 && t < total), total];
  const cuts = [];
  for (let i = 0; i < bounds.length - 1; i += 1) {
    const start = bounds[i];
    const end = bounds[i + 1];
    if (cuts.length && end - start < minCut) cuts.at(-1).end = end;
    else if (!cuts.length || start - cuts.at(-1).end < 1e-6) cuts.push({ start, end });
  }
  // 첫 컷이 너무 짧으면 다음 컷과 합친다.
  if (cuts.length > 1 && cuts[0].end - cuts[0].start < minCut) {
    cuts[1].start = cuts[0].start;
    cuts.shift();
  }
  return cuts.map((c, i) => ({ number: i + 1, start: r2(c.start), end: r2(c.end), seconds: r2(c.end - c.start) }));
}

/** 컷마다 가운데 프레임과 contact.jpg를 만든다. */
export function extractFrames(video, cuts, outDir) {
  const frames = join(outDir, 'frames');
  mkdirSync(outDir, { recursive: true });
  mkdirSync(frames);
  for (const c of cuts) {
    const at = (c.start + c.end) / 2;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(at), '-i', video, '-frames:v', '1', '-vf', 'scale=480:-2', join(frames, `${pad2(c.number)}.jpg`)]);
  }
  const cols = Math.min(4, cuts.length);
  const rows = Math.ceil(cuts.length / cols);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '1', '-i', join(frames, '%02d.jpg'),
    '-vf', `scale=240:-2,tile=${cols}x${rows}:padding=6:color=white`, '-frames:v', '1', join(outDir, 'contact.jpg')]);
}

/** 비어 있는 reference.json 양식. */
export function template({ source = '', file = null, link = '', total = null, cuts = [] } = {}) {
  return {
    source,
    reference: { file, link, duration: total },
    mode: '참고해서 제작',
    // 상황 변경 단계에서 사용자에게 보여 줄 원본 줄거리 한 단락과 변경안 3개(장소·관계·직업·반전을 바꾼 한 줄 기승전결).
    synopsis: '',
    variants: [],
    // 채널 규칙 01(docs/channel-rules/01-scope.md): 빌릴 기능 하나와 복사하지 않을 요소. 선택 항목.
    borrow: '',
    exclude: [],
    roles: [{ id: 'R1', inReference: '', name: '', look: '' }],
    cuts: cuts.map((c) => ({
      number: c.number, start: c.start, end: c.end, seconds: c.seconds,
      frame: c.frame ?? null,
      title: '', where: '', action: '', camera: '', people: [], lines: [], speechStatus: '미확인', sound: '',
    })),
  };
}

function speechConfirmed(cut) {
  const lines = cut?.lines ?? [];
  if (!Array.isArray(lines)) return false;
  if (lines.length) return (cut.speechStatus ?? '발화 확인') === '발화 확인';
  return cut?.speechStatus === '무언 확인';
}

/** 채운 내용 검사. 빈 칸과 잘못된 참조를 사람이 읽을 문장으로 돌려준다. */
export function checkReference(ref) {
  const p = [];
  if (!clean(ref?.source)) p.push('source(작품명)가 비어 있습니다');
  if (!MODES.includes(ref?.mode)) p.push(`mode는 「${MODES.join('」 또는 「')}」 중 하나여야 합니다`);
  const roles = Array.isArray(ref?.roles) ? ref.roles : [];
  if (!roles.length) p.push('roles에 인물이 한 명 이상 있어야 합니다');
  const ids = new Set();
  const names = new Set();
  for (const r of roles) {
    const label = r?.id || '(id 없음)';
    if (!clean(r?.id)) p.push('roles의 id가 비어 있습니다');
    else if (ids.has(r.id)) p.push(`roles id ${r.id}가 겹칩니다`);
    ids.add(r?.id);
    if (!clean(r?.inReference)) p.push(`${label}: 레퍼런스 속 누구인지(inReference)가 비어 있습니다`);
    if (!clean(r?.name)) p.push(`${label}: 새 배역 이름(name)이 비어 있습니다`);
    else if (names.has(r.name)) p.push(`${label}: 배역 이름 ${r.name}이 겹칩니다`);
    names.add(clean(r?.name));
    if (!clean(r?.look)) p.push(`${label}: 새 얼굴·머리·옷(look)이 비어 있습니다 — 원본과 다른 얼굴로 정하세요`);
  }
  const cuts = Array.isArray(ref?.cuts) ? ref.cuts : [];
  if (!cuts.length) p.push('cuts가 비어 있습니다');
  cuts.forEach((c, i) => {
    const n = pad2(c?.number ?? i + 1);
    if ((c?.number ?? 0) !== i + 1) p.push(`${n}: 컷 번호가 1부터 차례대로가 아닙니다`);
    if (!(c?.seconds > 0)) p.push(`${n}: seconds가 0보다 커야 합니다`);
    for (const k of ['title', 'where', 'action']) if (!clean(c?.[k])) p.push(`${n}: ${k}가 비어 있습니다`);
    for (const id of c?.people ?? []) if (!ids.has(id)) p.push(`${n}: people의 ${id}가 roles에 없습니다`);
    if (ref.mode !== '얼굴만 교체' && !speechConfirmed(c)) {
      p.push(`${n}: ${c?.start}~${c?.end}초를 재생해 들은 대사와 화자를 적고 발화 확인 또는 무언 확인으로 표시하세요.`);
    }
    for (const l of Array.isArray(c?.lines) ? c.lines : []) {
      if (!ids.has(l?.role)) p.push(`${n}: 대사의 role ${l?.role ?? '(없음)'}가 roles에 없습니다`);
      if (!clean(l?.text)) p.push(`${n}: 대사 text가 비어 있습니다`);
    }
  });
  return p;
}

/** 교안 2쪽 형식의 source.txt(대본으로 제작할 때와 같은 입력). */
export function sourceText(ref) {
  const role = new Map((ref.roles ?? []).map((r) => [r.id, r]));
  const t = [`${clean(ref.source)} — 레퍼런스 영상으로 만들기`, ''];
  const from = [clean(ref.reference?.link), clean(ref.reference?.file)].filter(Boolean).join(' · ');
  if (from) t.push(`레퍼런스: ${from}`);
  if (clean(ref.borrow)) t.push(`빌릴 기능: ${clean(ref.borrow)}`);
  const exclude = (Array.isArray(ref.exclude) ? ref.exclude : [ref.exclude]).map(clean).filter(Boolean);
  if (exclude.length) t.push(`복사하지 않을 것: ${exclude.join(', ')}`);
  if (from || clean(ref.borrow) || exclude.length) t.push('');
  for (const c of ref.cuts) {
    t.push(`${pad2(c.number)} ${clean(c.title)} (레퍼런스 ${c.seconds}초)`);
    const desc = [sentence(c.where), sentence(c.action), c.camera ? sentence(`카메라: ${clean(c.camera)}`) : ''].filter(Boolean).join(' ');
    if (!speechConfirmed(c)) throw new Error(`${pad2(c.number)}번 컷의 발화를 확인하세요.`);
    t.push(c.lines?.length ? desc : `${desc} 대사 없음.`);
    for (const l of c.lines ?? []) t.push(`${role.get(l.role)?.name ?? l.role} “${clean(l.text)}”`);
    if (clean(c.sound)) t.push(`소리: ${sentence(c.sound)}`);
    t.push('');
  }
  t.push('등장인물 — 얼굴은 레퍼런스와 다르게');
  for (const r of ref.roles) t.push(`${r.name}: ${sentence(r.look)} (레퍼런스의 ${clean(r.inReference)} 역할)`);
  return t.join('\n').trim() + '\n';
}

/** 「얼굴만 교체」 지시서: 외부 편집 도구에 넘긴다. */
export function faceSwapBrief(ref) {
  const t = [`# ${clean(ref.source)} · 얼굴 교체 지시서`, ''];
  t.push('레퍼런스 영상에서 **얼굴만** 바꿉니다. 아래는 원본 그대로 유지합니다: 몸동작, 표정과 입 모양, 대사와 소리, 구도와 카메라 움직임, 편집과 타이밍.', '');
  t.push('## 바꿀 얼굴', '');
  for (const r of ref.roles) t.push(`- 레퍼런스의 **${clean(r.inReference)}** → **${clean(r.name)}**: ${sentence(r.look)}`);
  t.push('', '## 컷별 확인', '');
  for (const c of ref.cuts) {
    const who = (c.people ?? []).map((id) => ref.roles.find((r) => r.id === id)?.name ?? id).join(', ');
    t.push(`- [ ] ${pad2(c.number)} ${clean(c.title)} (${c.start}–${c.end}초)${who ? ` — ${who}` : ''}: 얼굴만 바뀌고 입 모양과 동작이 원본과 맞는지`);
  }
  return t.join('\n') + '\n';
}

/**
 * 원본 이야기를 유지한 콘티가 레퍼런스 컷 순서를 따르는지: 레퍼런스 컷 제목이 콘티 컷 제목에 같은 순서로 나와야 한다.
 * 레퍼런스 컷이 길면 콘티에서 여러 컷으로 나눌 수 있으므로, 같은 제목이 이어져도 된다.
 * 상황을 바꾼 각색(adapted)은 원본의 사건 구조와 감정선만 빌리므로 컷 번호·수·순서를 대조하지 않는다.
 */
export function compareToReference(board, ref) {
  if (ref?.adapted) return [];
  const cuts = (board?.episodes ?? []).flatMap(e => (e.segments ?? []).flatMap(s => s.cuts ?? []));
  const originals = ref?.cuts ?? [];
  // 기존 콘티는 고유한 제목만 번호로 복원할 수 있습니다.
  const ids = cuts.map(c => {
    if (c.referenceCut !== undefined) return c.referenceCut;
    const matches = originals.filter(r => clean(r.title) === clean(c.title));
    return matches.length === 1 ? matches[0].number : null;
  });
  const sequence = ids.filter((n, i) => i === 0 || ids[i - 1] !== n);
  const missing = [];
  let at = 0;
  for (const c of originals) {
    const found = sequence.indexOf(c.number, at);
    if (found < 0) missing.push(`${pad2(c.number)} ${clean(c.title)}`);
    else at = found + 1;
  }
  if (!missing.length && sequence.length !== originals.length) missing.push('콘티에 잘못 연결된 원본 컷 번호가 있습니다.');
  return missing;
}

/** faster_whisper가 설치돼 있으면 받아쓰기 명령을, 없으면 null을 돌려준다. AI_DRAMA_TRANSCRIBE=off이면 확인하지 않는다. */
export function transcriber() {
  if (process.env.AI_DRAMA_TRANSCRIBE === 'off') return null;
  for (const python of ['python', 'python3', 'py']) {
    const probe = spawnSync(python, ['-c', 'import faster_whisper'], { encoding: 'utf8', timeout: 20000 });
    if (!probe.error && probe.status === 0) return python;
  }
  return null;
}

const keepWords = /^(?:유지|그대로|원본 유지|원본 그대로|없음|바꾸지 않음)$/;
/** 제작요청.md의 이야기 결정: 원본 유지(keep), 바꿀 점(change), 미정(undefined). */
export function storyDecision(request) {
  const keep = requestField(request, '원본 이야기');
  const change = requestField(request, '상황 변경');
  if (keep && keepWords.test(keep) || change && keepWords.test(change)) return { keep: true };
  if (change) return { change };
  return {};
}

function referenceAnalysis(ref) {
  const role = new Map((ref.roles ?? []).map((r) => [r.id, r]));
  const lines = (ref.cuts ?? []).flatMap((c) => (c.lines ?? []).map((l) => `- ${pad2(c.number)} (${c.start}–${c.end}초) ${clean(role.get(l.role)?.inReference) || l.role}: ${clean(l.text)}`));
  const variants = (ref.variants ?? []).map((v, i) => `${i + 1}. ${clean(typeof v === 'string' ? v : v?.summary ?? JSON.stringify(v))}`);
  return ['### 참고 영상 분석', `길이 ${ref.reference?.duration}초 · 컷 ${ref.cuts?.length ?? 0}개 · 대표 프레임 모음 ${ref.reference?.contact ?? 'reference/contact.jpg'}`,
    '### 받아쓴 대사', lines.length ? lines.join('\n') : '- 들리는 대사 없음',
    '### 원본 줄거리', clean(ref.synopsis),
    '### 바꿀 상황 제안', variants.join('\n')].join('\n\n');
}

/** 작품 폴더에서 레퍼런스 단계를 한 걸음 진행한다. produce.mjs와 CLI가 함께 쓴다. */
export function advanceReference(project, { threshold = 0.3, video = findReferenceVideo(project), link = '', prepareOnly = false } = {}) {
  const refPath = join(project, 'reference.json');
  const rel = (p) => relative(project, p);
  if (!existsSync(refPath)) {
    if (!video) return { stage: '레퍼런스 받기', next: '참고할 영상 파일을 채팅에 첨부해 주세요.' };
    const total = duration(video);
    const cuts = cutsFromTimes(detectCutTimes(video, threshold), total);
    const baseDir = join(project, 'reference');
    const out = existsSync(join(baseDir, 'frames')) || existsSync(join(baseDir, 'contact.jpg')) ? mkdtempSync(join(baseDir, '분석-')) : baseDir;
    extractFrames(video, cuts, out);
    const relativeDir = rel(out).replaceAll('\\', '/');
    for (const c of cuts) c.frame = `${relativeDir}/frames/${pad2(c.number)}.jpg`;
    const blank = template({ file: rel(video), link, total: r2(total), cuts });
    blank.reference.sha256 = fileSha256(video);
    blank.reference.contact = `${relativeDir}/contact.jpg`;
    const python = transcriber();
    const transcript = `${relativeDir}/transcript.json`;
    blank.transcription = python ? { tool: 'faster_whisper', file: transcript } : { tool: '없음' };
    writeFileSync(refPath, JSON.stringify(blank, null, 2) + '\n', { flag: 'wx' });
    return {
      stage: '레퍼런스 분석',
      announcement: `참고 영상 ${blank.reference.duration}초에서 ${cuts.length}개 컷의 시간과 대표 프레임을 저장했습니다.`,
      resultFile: blank.reference.contact,
      next: (python
        ? `node "${join(import.meta.dirname, 'transcribe.mjs')}" "${video}" "${join(project, transcript)}"로 받아쓴 뒤 컷 시간에 맞춰 대사를 옮기세요. `
        : '받아쓰기 도구(faster_whisper)가 없습니다. 대사를 지어내지 말고 대사가 들리는 컷은 speechStatus를 미확인으로 두세요. ')
        + '컷 프레임 모음으로 reference.json의 장면·행동·배역을 채우고, 각 컷의 speechStatus를 발화 확인(원문 대사와 화자 포함) 또는 무언 확인으로 기록합니다. synopsis에 원본 줄거리 한 단락을, variants에 바꿀 상황 제안 3개를 적으세요.',
      file: 'reference.json', cuts: cuts.length, duration: blank.reference.duration,
    };
  }
  let ref;
  try { ref = readJson(refPath); }
  catch (error) { throw new Error(`reference.json의 JSON 형식을 확인하세요. ${error.message}`); }
  const original = video || (ref.reference?.file && resolve(project, ref.reference.file));
  if (original && existsSync(original) && ref.reference?.sha256 && fileSha256(original) !== ref.reference.sha256) {
    return { stage: '참고 영상 변경 확인', file: rel(original), next: '바뀐 참고 영상을 사용할지 확인한 뒤 이전 분석과 원문을 보존하고 새 버전에서 컷을 다시 확인하세요.' };
  }
  if (prepareOnly) {
    const contact = ref.reference?.contact || 'reference/contact.jpg';
    const cuts = Array.isArray(ref.cuts) ? ref.cuts.length : 0;
    const seconds = ref.reference?.duration;
    const measurement = Number.isFinite(seconds) && cuts ? ` (${seconds}초, ${cuts}개 컷)` : '';
    return { stage: '레퍼런스 분석', file: 'reference.json', cuts, duration: seconds,
      announcement: `이전에 저장한 참고 영상 분석 기록${measurement}을 확인했습니다.`,
      resultFile: existsSync(join(project, contact)) ? contact : undefined };
  }
  const problems = checkReference(ref);
  const speechOnly = problems.length && problems.every((p) => p.includes('들은 대사와 화자'));
  if (speechOnly && ref.transcription?.tool === '없음') {
    const missing = (ref.cuts ?? []).filter((c) => !speechConfirmed(c)).map((c) => `${pad2(c.number)}번 컷(${c.start}~${c.end}초)`);
    return { stage: '대사 받기', actor: 'user', file: 'reference.json', problems,
      announcement: '받아쓰기 도구가 없어 대사를 확인하지 못한 컷이 있습니다.',
      next: `${missing.join(', ')}에서 들리는 대사와 말하는 사람을 이 채팅에 적어 보내 주세요. 대사가 없는 컷이면 “대사 없음”이라고 알려 주세요.` };
  }
  if (problems.length) return { stage: '레퍼런스 분석', next: problems[0], file: 'reference.json', problems,
    resultFile: ref.reference?.contact || (existsSync(join(project, 'reference/contact.jpg')) ? 'reference/contact.jpg' : undefined),
    announcement: '분석할 참고 영상을 확인했습니다. 컷별로 행동과 실제 발화를 대조합니다.' };
  if (ref.mode === '얼굴만 교체') {
    const content = faceSwapBrief(ref);
    let file = '얼굴교체-지시서.md';
    if (!existsSync(join(project, file))) writeFileSync(join(project, file), content, { flag: 'wx' });
    else if (readText(join(project, file)) !== content) file = readingFile(project, '새-얼굴교체-지시서', content);
    return { stage: '외부 편집', next: '얼굴 교체 지시서와 참고 영상, 새 얼굴 사진을 외부 편집 도구에 전달하세요.', file };
  }
  const src = join(project, 'source.txt');
  const generated = sourceText(ref);
  const base = join(project, 'reference-source.base.txt');
  // 참고 영상은 상황을 바꿔 새 작품으로 만드는 것이 기본이다. 사용자가 원본 재현을 명시한 경우에만 원본 이야기를 유지한다.
  const requestPath = join(project, '제작요청.md');
  const decision = storyDecision(existsSync(requestPath) ? readText(requestPath) : '');
  // 이 단계가 생기기 전에 만든 작품(원본 기록이나 대본이 이미 있음)은 지금 대본으로 이어 간다.
  const legacy = !decision.keep && !decision.change && ['reference-source.base.txt', 'source.txt', 'script.json', 'storyboard.json'].some((f) => existsSync(join(project, f)));
  if (!decision.keep && !decision.change && !legacy) {
    const variants = Array.isArray(ref.variants) ? ref.variants.filter((v) => clean(typeof v === 'string' ? v : v?.summary)) : [];
    if (!clean(ref.synopsis) || variants.length < 3) return { stage: '레퍼런스 분석', actor: 'agent', file: 'reference.json',
      announcement: '참고 영상의 컷과 대사를 정리했습니다. 바꿀 상황 제안을 준비합니다.',
      next: 'reference.json의 synopsis에 원본 줄거리 한 단락을, variants에 바꿀 상황 제안 3개를 적으세요. 각 안은 장소·관계나 직업·반전을 바꾼 한 줄 기승전결입니다. 원본에서는 사건 구조와 감정선, 핵심 관계와 결말의 감정적 보상만 가져오고 이름·대사·배경은 새로 정합니다.' };
    return { stage: '상황 변경', actor: 'user', file: 'reference.json', resultFile: ref.reference?.contact,
      analysis: referenceAnalysis(ref),
      announcement: `참고 영상 ${ref.reference?.duration}초, ${ref.cuts.length}개 컷을 분석했습니다. 이야기를 어떻게 바꿀지 정해 주세요.`,
      confirm: '사용자가 제안 번호나 바꿀 점을 보내면 제작요청.md에 `상황 변경: <고른 안이나 바꿀 점 전체>`를 적고, 원본 그대로 만들라고 하면 `원본 이야기: 유지`를 적은 뒤 같은 제작 명령을 다시 실행하세요.',
      next: '위 제안 중 번호 하나를 고르거나 바꿀 점(장소·관계·직업·반전·화풍)을 알려 주세요. 원본 이야기 그대로 만들려면 “그대로 다시 만들어”라고 보내 주세요.' };
  }
  if (!!decision.change !== !!ref.adapted) {
    if (decision.change) ref.adapted = true; else delete ref.adapted;
    writeFileSync(refPath, JSON.stringify(ref, null, 2) + '\n');
  }
  if (decision.change) {
    const original = join(project, '참고영상-원본.txt');
    if (!existsSync(original) || readText(original) !== generated) writeFileSync(original, generated);
    const current = existsSync(src) ? readText(src) : '';
    if (!current.trim() || current === generated || current === (existsSync(base) ? readText(base) : null)) {
      return { stage: '각색', actor: 'agent', file: 'source.txt', compare: '참고영상-원본.txt',
        announcement: '바꿀 상황을 받았습니다. 참고 영상의 흐름으로 새 대본을 씁니다.',
        next: `“${decision.change}”대로 새 대본을 source.txt에 쓰세요. 참고영상-원본.txt에서는 사건 구조와 감정선만 가져오고 원본 컷 번호·수·순서·길이는 따르지 않습니다. 핵심 관계와 결말의 감정적 보상은 살리고 이름·대사·배경은 새로 정합니다. 바뀐 요구나 소품은 새 배경에서 이유가 통해야 하며, 논리가 깨지면 반전을 억지로 바꾸지 않습니다. 대사는 「이름 “대사”」 형식으로 적습니다. 저장한 뒤 같은 제작 명령을 다시 실행하세요.` };
    }
    return { stage: '레퍼런스 완료', next: '상황을 바꾼 source.txt가 준비됐습니다. 대본으로 제작할 때와 같은 순서로 진행하세요.', file: 'source.txt', ref };
  }
  const previous = existsSync(base) ? readText(base) : null;
  const current = existsSync(src) ? readText(src) : null;
  if (current === null || current === previous || current === generated) {
    if (current !== generated) {
      if (current !== null) readingFile(project, '이전-참고영상-원문', readFileSync(src));
      writeFileSync(src, generated);
    }
    if (previous !== generated) writeFileSync(base, generated);
  } else if (previous !== generated) {
    const candidate = join(project, 'reference-source.new.txt');
    if (existsSync(candidate) && readText(candidate) !== generated) readingFile(project, '이전-비교-원문', readFileSync(candidate));
    writeFileSync(candidate, generated);
    return { stage: '대본 변경 확인', file: 'source.txt', compare: 'reference-source.new.txt',
      next: 'source.txt와 reference-source.new.txt의 대사 차이를 보여 주고 반영할 내용을 확인하세요. 선택한 대본을 source.txt에 저장하고 새 비교본을 reference-source.base.txt로 복사한 뒤 다시 실행하세요.' };
  }
  return { stage: '레퍼런스 완료', next: 'source.txt가 준비됐습니다. 대본으로 제작할 때와 같은 순서로 진행하세요. 콘티의 referenceCut에 원본 컷 번호를 적으세요.', file: 'source.txt', ref };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [folder, ...rest] = process.argv.slice(2);
  if (!folder) {
    console.error('사용법: node scripts/reference.mjs <작품 폴더> [--threshold 0.3]');
    process.exit(1);
  }
  const i = rest.indexOf('--threshold');
  const threshold = i >= 0 ? Number(rest[i + 1]) : 0.3;
  try {
    const { ref, ...result } = advanceReference(resolve(folder), { threshold });
    console.log(JSON.stringify(result, null, 2));
    if (result.problems?.length) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
