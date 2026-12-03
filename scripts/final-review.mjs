import { createHash } from 'node:crypto';
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { join } from 'node:path';
import { probe } from './join-clips.mjs';

function fingerprint(project) {
  const hash = createHash('sha256');
  const buffer = Buffer.alloc(1024 * 1024);
  for (const name of ['final.mp4', '제작요청.md', 'source.txt', 'script.json', 'storyboard.json']) {
    hash.update('\0' + name + '\0');
    const file = join(project, name);
    if (!existsSync(file)) continue;
    const fd = openSync(file, 'r');
    try {
      let n;
      while ((n = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, n));
    } finally { closeSync(fd); }
  }
  return hash.digest('hex');
}

export function reviewFinal(project, request, route) {
  const file = 'final.mp4';
  const path = name => join(project, name);
  const { playbackDuration: duration, video, audio } = probe(path(file));
  const result = { route, file, duration };
  const target = request.match(/^\s*(?:[-*]\s+)?(?:최종 분량|목표 길이)\s*[:：]\s*([^\r\n]*)/mu);
  if (target) {
    const time = target[1].trim().match(/^(?:(\d+)\s*분\s*)?(?:(\d+(?:\.\d+)?)\s*초)?$/u);
    const seconds = time && (Number(time[1] || 0) * 60 + Number(time[2] || 0));
    if (!(seconds > 0)) return { ...result, stage: '수정 필요', next: '제작요청.md의 최종 분량을 1분 8초 또는 68초 형식으로 기록하세요.' };
    const [num, den] = video.avg_frame_rate.split('/').map(Number);
    const tolerance = den > 0 && num > 0 ? den / num : 0.04;
    if (Math.abs(seconds - duration) > tolerance + 0.001) {
      return { ...result, stage: '수정 필요', next: `목표 ${seconds}초, 실측 ${duration}초입니다. 요청한 길이에 맞춰 합본을 편집하세요.` };
    }
  }
  const script = existsSync(path('script.json')) && JSON.parse(readFileSync(path('script.json'), 'utf8').replace(/^\uFEFF/, ''));
  const dialogue = script && script.episodes?.some(ep => ep.scenes?.some(sc => sc.flow?.some(b => b.line?.trim())));
  const needsSpeech = dialogue || /실제\s*(?:대사|발화)[^\n]*자막/.test(request);
  if (needsSpeech && !audio) return { ...result, stage: '수정 필요', next: '대사 확인이 필요하지만 영상에 오디오 트랙이 없습니다. 대사 음성을 복원하세요.' };
  const id = fingerprint(project);
  const checks = {
    scenes: '콘티 순서대로 모든 장면과 지정한 교체 샷이 있는지',
    picture: '기준 인물·얼굴, 화자의 입 모양, 지정 전환과 장면 연결이 맞는지',
    sound: '실제 대사·배경음·자막이 이번 작품의 요청과 맞는지',
    pacing: '도입에서 갈등이 읽히는 시점, 같은 정보를 반복하는 화면, 마지막 대사 뒤 여백을 가편집과 비교해 무엇을 줄이거나 의도적으로 남겼는지',
  };
  const decisions = [...request.matchAll(/^[ \t]*(?:[-*][ \t]+)?편집 기준[ \t]*[:：][ \t]*(\S[^\r\n]*)$/gmu)].map(m => m[1].trim());
  if (decisions.length) checks.benchmark = `작품의 편집 기준을 적용한 컷과 최종 재생 시각이 어디인지 — ${decisions.join(' / ')}`;
  const report = path('최종검수.json');
  const review = existsSync(report) && JSON.parse(readFileSync(report, 'utf8').replace(/^\uFEFF/, ''));
  for (const [key, label] of Object.entries(checks)) {
    const entry = review?.id === id && review[key];
    if (entry?.status === '수정 필요') return { ...result, stage: '수정 필요', id, checks,
      next: `${label} 수정 후 다시 검수하세요. ${entry.note || ''}`.trim() };
  }
  for (const [key, label] of Object.entries(checks)) {
    const entry = review?.id === id && review[key];
    if (entry?.status !== '확인' || typeof entry.note !== 'string' || !entry.note.trim()) return { ...result, stage: '검수 대기', id, checks,
      next: `final.mp4를 재생해 ${label} 확인하세요. 실제 확인한 구간과 결과를 최종검수.json에 기록하세요.` };
  }
  return { ...result, stage: '완성', next: '검수한 final.mp4를 열어 확인하세요.' };
}
