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
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const VIDEO_EXT = /\.(mp4|mov|webm|m4v)$/i;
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
  const name = readdirSync(project).find((f) => /^reference\./i.test(f) && VIDEO_EXT.test(f));
  return name ? join(project, name) : null;
}

export function duration(video) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', video], { encoding: 'utf8' });
  const d = Number(out.trim());
  if (!Number.isFinite(d) || d <= 0) throw new Error(`영상 길이를 읽을 수 없습니다: ${video}`);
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
  rmSync(frames, { recursive: true, force: true });
  mkdirSync(frames, { recursive: true });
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
    // 채널 규칙 01(docs/channel-rules/01-scope.md): 빌릴 기능 하나와 복사하지 않을 요소. 선택 항목.
    borrow: '',
    exclude: [],
    roles: [{ id: 'R1', inReference: '', name: '', look: '' }],
    cuts: cuts.map((c) => ({
      number: c.number, start: c.start, end: c.end, seconds: c.seconds,
      frame: c.frame ?? null,
      title: '', where: '', action: '', camera: '', people: [], lines: [], sound: '',
    })),
  };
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
    for (const l of c?.lines ?? []) {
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
 * 콘티가 레퍼런스 컷 순서를 따르는지: 레퍼런스 컷 제목이 콘티 컷 제목에 같은 순서로 나와야 한다.
 * 레퍼런스 컷이 길면 콘티에서 여러 컷으로 나눌 수 있으므로, 같은 제목이 이어져도 된다.
 */
export function compareToReference(board, ref) {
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

/** 작품 폴더에서 레퍼런스 단계를 한 걸음 진행한다. produce.mjs와 CLI가 함께 쓴다. */
export function advanceReference(project, { threshold = 0.3 } = {}) {
  const refPath = join(project, 'reference.json');
  const video = findReferenceVideo(project);
  const rel = (p) => relative(project, p);
  if (!existsSync(refPath)) {
    if (!video) return { stage: '레퍼런스 받기', next: '레퍼런스 영상을 작품 폴더에 reference.mp4로 저장하세요. 링크만 있으면 링크 분석 결과로 reference.json을 직접 작성하세요.' };
    const total = duration(video);
    const cuts = cutsFromTimes(detectCutTimes(video, threshold), total);
    const out = join(project, 'reference');
    extractFrames(video, cuts, out);
    for (const c of cuts) c.frame = `reference/frames/${pad2(c.number)}.jpg`;
    writeFileSync(refPath, JSON.stringify(template({ source: '', file: rel(video), total: r2(total), cuts }), null, 2) + '\n');
    return {
      stage: '레퍼런스 분석',
      next: `reference/contact.jpg와 컷별 프레임을 보고 reference.json의 빈 칸(작품명, 배역과 새 얼굴, 컷별 제목·장소·행동·카메라·대사)을 채우세요. 컷 ${cuts.length}개를 찾았습니다. 컷 경계가 맞지 않으면 reference.json을 지우고 --threshold를 바꿔 다시 실행하세요.`,
      file: 'reference.json', cuts: cuts.length,
    };
  }
  let ref;
  try { ref = JSON.parse(readFileSync(refPath, 'utf8').replace(/^﻿/, '')); }
  catch (error) { throw new Error(`reference.json의 JSON 형식을 확인하세요. ${error.message}`); }
  const problems = checkReference(ref);
  if (problems.length) return { stage: '레퍼런스 분석', next: 'reference.json의 빈 칸을 채우세요.', file: 'reference.json', problems };
  if (ref.mode === '얼굴만 교체') {
    writeFileSync(join(project, '얼굴교체-지시서.md'), faceSwapBrief(ref));
    return { stage: '외부 편집', next: '얼굴 교체는 외부 편집 도구에서 합니다. 얼굴교체-지시서.md와 레퍼런스 영상, 새 얼굴 사진을 함께 넘기세요.', file: '얼굴교체-지시서.md' };
  }
  const src = join(project, 'source.txt');
  const generated = sourceText(ref);
  const base = join(project, 'reference-source.base.txt');
  const previous = existsSync(base) ? readFileSync(base, 'utf8') : null;
  const current = existsSync(src) ? readFileSync(src, 'utf8') : null;
  if (current === null || current === previous || current === generated) {
    if (current !== generated) writeFileSync(src, generated);
    if (previous !== generated) writeFileSync(base, generated);
  } else if (previous !== generated) {
    writeFileSync(join(project, 'reference-source.new.txt'), generated);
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
