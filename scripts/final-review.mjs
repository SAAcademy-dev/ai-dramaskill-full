import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { frameSeconds, probe } from './join-clips.mjs';
import { captureTransitions } from './transition-frames.mjs';
import { paramsOf } from '../skills/novel-storyboard/scripts/novel-storyboard.mjs';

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

function transitionRecord(project, id, videoIndex, duration, review, cutCount) {
  const marks = review.transitions;
  if (!Array.isArray(marks)) {
    return { next: 'final.mp4에서 전환 시각을 확인해 최종검수.json의 transitions에 컷 이름(label)과 경계 초(at)를 기록하세요.' };
  }
  const difference = typeof review.transitionDifferenceReason === 'string' ? review.transitionDifferenceReason.trim() : '';
  const missing = cutCount - 1 > marks.length && !difference
    ? `여러 컷 콘티입니다. 콘티 ${cutCount}컷에 전환 ${marks.length}개를 기록했습니다. 실제 합본의 누락된 경계를 채우거나 승인된 편집으로 합친 컷과 이유를 transitionDifferenceReason에 기록하세요.`
    : undefined;
  if (!marks.length) {
    if (missing) return { next: missing };
    if (typeof review.noTransitionReason !== 'string' || !review.noTransitionReason.trim()) {
      return { next: '원테이크 영상이라면 재생 확인 후 noTransitionReason에 전환이 없는 이유를 기록하세요.' };
    }
    return { evidence: [], noTransitionReason: review.noTransitionReason, difference };
  }
  for (const mark of marks) {
    if (!mark || typeof mark.label !== 'string' || !mark.label.trim() || !Number.isFinite(mark.at) || mark.at <= 0 || mark.at >= duration) {
      return { next: '전환마다 컷 이름(label)과 영상 안의 실제 경계 초(at)를 입력하세요. 예: {"label":"02→03 질문에서 거절","at":6}' };
    }
  }
  const evidence = captureTransitions(project, id, videoIndex, marks);
  if (evidence.some((pair, i) => i > 0 && pair.after.frame <= evidence[i - 1].after.frame)) {
    return { next: '전환을 재생 순서대로 기록하세요. 같은 프레임 쌍을 가리키는 시각은 하나로 합치세요.' };
  }
  const setId = createHash('sha256').update(id).update(JSON.stringify(evidence)).update(difference).digest('hex');
  const dir = `검수프레임/${id}/${setId}`;
  const report = dir + '/전환검수.md';
  const rows = ['# 전환 검수', '', `대상 영상 · [final.mp4](../../../final.mp4) · 검수 ID \`${id}\``, '',
    '타임코드는 재생 시작 기준이며 프레임 번호는 0부터 셉니다.', ''];
  const plain = value => value.replace(/[\r\n]+/g, ' ').replace(/[&<>\[\]`*_\\]/g, c => `&#${c.codePointAt(0)};`);
  if (missing) rows.push(missing, '');
  if (difference) rows.push(`콘티와 달라진 전환 · ${plain(difference)}`, '');
  for (const { label, at, before, after } of evidence) {
    rows.push(`## ${plain(label)} · 경계 ${at}초`, '', '| 전환 직전 | 전환 직후 |', '| --- | --- |',
      `| ${before.timecode} · 프레임 ${before.frame} | ${after.timecode} · 프레임 ${after.frame} |`,
      `| ![직전](${posix.relative(dir, before.image)}) | ![직후](${posix.relative(dir, after.image)}) |`, '');
  }
  mkdirSync(join(project, dir), { recursive: true });
  const tmp = join(project, report + '.' + process.pid + '.tmp');
  writeFileSync(tmp, rows.join('\n'));
  renameSync(tmp, join(project, report));
  return { evidence, report, setId, difference, next: missing };
}

export function reviewFinal(project, request, route, { episode } = {}) {
  const file = 'final.mp4';
  const path = name => join(project, name);
  const { playbackDuration: duration, videoStart, video, audio } = probe(path(file));
  const result = { route, file, duration };
  const target = request.match(/^\s*(?:[-*]\s+)?(?:최종 분량|목표 길이)\s*[:：]\s*([^\r\n]*)/mu);
  if (target) {
    const time = target[1].trim().match(/^(?:(\d+)\s*분\s*)?(?:(\d+(?:\.\d+)?)\s*초)?$/u);
    const seconds = time && (Number(time[1] || 0) * 60 + Number(time[2] || 0));
    if (!(seconds > 0)) return { ...result, stage: '수정 필요', next: '제작요청.md의 최종 분량을 1분 8초 또는 68초 형식으로 기록하세요.' };
    const tolerance = frameSeconds(video);
    if (Math.abs(seconds - duration) > tolerance + 0.001) {
      return { ...result, stage: '수정 필요', next: `목표 ${seconds}초, 실측 ${duration}초입니다. 요청한 길이에 맞춰 합본을 편집하세요.` };
    }
  }
  const script = existsSync(path('script.json')) && JSON.parse(readFileSync(path('script.json'), 'utf8').replace(/^\uFEFF/, ''));
  const dialogue = script && script.episodes?.some(ep => (episode == null || ep.ep === episode) && ep.scenes?.some(sc => sc.flow?.some(b => b.line?.trim())));
  const needsSpeech = dialogue || /실제\s*(?:대사|발화)[^\n]*자막/.test(request);
  if (needsSpeech && !audio) return { ...result, stage: '수정 필요', next: '대사 확인이 필요하지만 영상에 오디오 트랙이 없습니다. 대사 음성을 복원하세요.' };
  const board = existsSync(path('storyboard.json')) && JSON.parse(readFileSync(path('storyboard.json'), 'utf8').replace(/^\uFEFF/, ''));
  const cuts = (board?.episodes ?? []).filter(ep => episode == null || ep.ep === episode).flatMap((ep, index) => (ep.segments ?? []).flatMap(seg => seg.cuts ?? [])
    .map((cut, i) => ({ episode: ep.ep ?? index + 1, cut: i + 1, seconds: cut?.seconds, editCue: cut?.editCue })));
  if (cuts.length && cuts.every(cut => Number.isFinite(cut.seconds) && cut.seconds > 0)) {
    const frame = frameSeconds(video);
    const planned = cuts.reduce((sum, cut) => sum + cut.seconds, 0);
    result.plannedDuration = Number(planned.toFixed(3));
    // 컷을 각각 출력 프레임에 올림한 오차와 마지막 오디오 패킷 한 프레임을 허용합니다.
    const latest = cuts.reduce((sum, cut) => sum + Math.ceil(cut.seconds / frame - 1e-6) * frame, frame);
    if (!target && duration > latest + 0.001) return { ...result, stage: '수정 필요',
      next: `콘티의 컷 합계는 ${result.plannedDuration}초이고 합본은 ${duration}초입니다. 각 컷을 재생해 대사 전후 여백과 중복 반응을 다듬으세요. 의도한 편집 변경은 콘티의 해당 컷 길이에 기록한 뒤 다시 검수하세요.` };
  }
  const id = fingerprint(project);
  const pacingCues = cuts.filter(cut => typeof cut.editCue === 'string' && cut.editCue.trim())
    .map(({ episode, cut, editCue }) => ({ episode, cut, editCue }));
  if (pacingCues.length) result.pacingCues = pacingCues;
  const checks = {
    scenes: '콘티 순서대로 모든 장면과 지정한 교체 샷이 있는지',
    picture: '기준 인물·얼굴, 화자의 입 모양, 지정 전환과 장면 연결이 맞는지',
    sound: '실제 대사·배경음·자막 타이밍이 작품 지시와 맞는지, 대화 자막은 화면 중앙에서 한두 줄로 읽히는지(지정 위치·서체·무자막 지시 우선)',
    pacing: '도입 행동에서 첫 갈등으로 넘어간 시각, 중복 표정이나 설명용 이동을 덜거나 남긴 구간, 결말의 말끝·행동과 반응이 끝난 시각을 가편집과 비교했는지'
      + (cuts.length ? `. 실제 전환을 빠짐없이 기록하고 각 컷이 콘티 상한 ${paramsOf(board).maxCutSeconds}초 안에 드는지` : '')
      + (pacingCues.length ? '. pacingCues의 콘티 지시와 같은 컷을 재생해 실제 시각과 편집 판단을 기록했는지' : ''),
    frames: '최종 출력의 전체 프레임을 빠짐없이 확인했는지 — 전체 프레임 수·확인 범위·방법·증거 경로, 짧은 이질 화면·검은 프레임·정지·보간 왜곡과 수정 후 전체 재검수 결과를 기록했는지(샘플링·전환 두 장·자동 검출만으로 대체하지 않음)',
  };
  const decisions = [...request.matchAll(/^[ \t]*(?:[-*][ \t]+)?편집 기준[ \t]*[:：][ \t]*(\S[^\r\n]*)$/gmu)].map(m => m[1].trim());
  if (decisions.length) checks.benchmark = `작품의 편집 기준을 적용한 컷과 최종 재생 시각이 어디인지 — ${decisions.join(' / ')}`;
  const report = path('최종검수.json');
  const review = existsSync(report) && JSON.parse(readFileSync(report, 'utf8').replace(/^\uFEFF/, ''));
  const transitions = transitionRecord(project, id, video.index, duration, review?.id === id ? review : {}, cuts.length);
  if (transitions.evidence) result.transitionEvidence = transitions.evidence;
  if (transitions.noTransitionReason) result.noTransitionReason = transitions.noTransitionReason;
  if (transitions.difference) result.transitionDifferenceReason = transitions.difference;
  if (transitions.report) {
    result.transitionReport = transitions.report;
    result.transitionSetId = transitions.setId;
  }
  if (cuts.length && transitions.evidence && !transitions.next && Number(video.duration) > 0) {
    const limit = paramsOf(board).maxCutSeconds;
    const boundaries = [videoStart, ...transitions.evidence.map(pair => pair.after.seconds), videoStart + Number(video.duration)];
    for (let i = 1; i < boundaries.length; i++) {
      const seconds = Math.round((boundaries[i] - boundaries[i - 1]) * 1e6) / 1e6;
      if (seconds > limit) return { ...result, stage: '수정 필요', id, checks,
        next: `기록한 전환 기준 ${i}번 컷(${boundaries[i - 1].toFixed(3)}–${boundaries[i].toFixed(3)}초)이 ${seconds}초로 콘티 상한 ${limit}초를 넘습니다. 실제 전환이 빠졌으면 기록을 보완하고, 화면이 계속 이어진다면 해당 구간을 다시 편집하세요.` };
    }
  }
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
  if (transitions.next) return { ...result, stage: '검수 대기', id, checks, next: transitions.next };
  if (transitions.report && review.확인한전환ID !== transitions.setId) {
    return { ...result, stage: '검수 대기', id, checks,
      next: `${transitions.report}에서 전후 프레임을 대조하세요. 실제 재생 결과를 기록하고 확인한전환ID에 이번 transitionSetId를 저장하세요.` };
  }
  return { ...result, stage: '완성', id, next: '검수한 final.mp4를 열어 확인하세요.' };
}
