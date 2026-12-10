import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { approved, confirmed, fitsFrames, frameSeconds, probe, speechIssue } from './join-clips.mjs';
import { captureFrameSheets, captureTransitions, isEntirelyBlack } from './transition-frames.mjs';
import { bindFinal, cutPlan, projectJson, reviewVersion } from './review-inputs.mjs';
import { detectCutTimes } from './reference.mjs';
import { paramsOf } from '../skills/novel-storyboard/scripts/novel-storyboard.mjs';

const secondsText = n => +n.toFixed(3);
const reviewed = entry => entry?.status === '확인' && confirmed(entry.note);
const observed = entry => confirmed(entry?.reviewer) && confirmed(entry?.note);
function frameObservation(note) {
  return confirmed(note)
    && !/^(?:(?:전체|모든|프레임|시트|화면|구간|모두|을|를|의|\s)+)?(?:확인|검수|검사|점검|완료|정상|(?:이상|문제)\s*없(?:음|습니다|다))(?:\s*(?:완료|했음|했습니다|함|입니다))?[.!]?$/u.test(note.trim())
    && !/(?:샘플(?:링)?|자동\s*(?:검출|분석)|(?:두|2)\s*장|(?:전후|대표|일부)\s*프레임)(?:으로|로)?만\s*(?:확인|검수|검사|대조|검토)(?:함|했|$)/u.test(note);
}
const absentSpeech = note => typeof note === 'string' && /(?:전체(?:가|는)?\s*무음|(?:대사|발화|음성|목소리)(?:가|는|이)?\s*(?:없(?:다|음|습니다)|안\s*들|들리지\s*않|누락(?:됨|됐)|빠졌)|무음\s*트랙만)/u.test(note);

const listeningObservation = note => confirmed(note) && !absentSpeech(note) &&
  !/^(?:(?:직접|전체|모두|대사|발화|음성|목소리|말끝|청취|재생|검수|확인|완료|정상|을|를|의|[\s.])+(?:했(?:음|습니다)|함|입니다)?[.!]?|(?:ASR|자동\s*전사|파일\s*검사)(?:\s*(?:결과|일치|확인|완료|정상|[.]))*)$/iu.test(note.trim()) &&
  !/(?:\bASR\b|자동\s*(?:전사|분석)|파일\s*검사|파형)(?:\s*결과)?\s*(?:으?로\s*)?만/iu.test(note);

function voiceContinuity(cuts) {
  const previous = new Map();
  const pairs = [];
  for (const cut of cuts) {
    for (const speaker of new Set(cut.lines.map(line => line.speaker))) {
      const from = previous.get(speaker);
      if (from) pairs.push({ speaker, fromCut: from.number, toCut: cut.number,
        ranges: [from, cut].map(({ start, end }) => ({ start: secondsText(start), end: secondsText(end) })) });
      previous.set(speaker, cut);
    }
  }
  return pairs;
}

function shotMapping(review, count, shots) {
  const map = review.shotMap;
  if (count === shots && map === undefined) return Array.from({ length: shots }, (_, i) => [i + 1]);
  if (!Array.isArray(map) || map.length !== shots || !map.every(group => Array.isArray(group) && group.length &&
    group.every((n, i) => Number.isInteger(n) && (i === 0 || n === group[i - 1] + 1)))) return null;
  const ordered = map.flat().filter((n, i, all) => i === 0 || n !== all[i - 1]);
  if (ordered.length !== count || !ordered.every((n, i) => n === i + 1)) return null;
  return approved({ approvedBy: review.transitionApprovedBy, reason: review.transitionDifferenceReason }) ? map : null;
}

function transitionRecord(project, id, videoIndex, duration, review, cutCount) {
  const marks = review.transitions;
  if (!Array.isArray(marks)) {
    return { next: 'final.mp4를 재생해 화면이 바뀌는 시각을 확인하세요.' };
  }
  const difference = typeof review.transitionDifferenceReason === 'string' ? review.transitionDifferenceReason.trim() : '';
  if (difference && !confirmed(difference)) return { next: '콘티와 달라진 전환의 승인 근거를 확인하세요.' };
  if (marks.length && typeof review.noTransitionReason === 'string' && review.noTransitionReason.trim()) {
    return { next: '전환 목록과 원테이크 기록이 함께 있습니다. 실제 전환을 다시 확인하세요.' };
  }
  const map = shotMapping(review, cutCount, marks.length + 1);
  const missing = map ? undefined : `콘티 ${cutCount}컷과 실제 전환 ${marks.length}개를 대조하세요. 합치거나 나눈 구간에는 해당 컷과 승인 근거가 필요합니다.`;
  if (!marks.length) {
    if (missing) return { next: missing };
    if (!confirmed(review.noTransitionReason)) {
      return { next: 'final.mp4에서 첫 화면부터 끝까지 한 컷으로 이어지는지 확인하세요.' };
    }
    return { evidence: [], map, noTransitionReason: review.noTransitionReason, difference };
  }
  for (const mark of marks) {
    if (!mark || typeof mark.label !== 'string' || !mark.label.trim() || !Number.isFinite(mark.at) || mark.at <= 0 || mark.at >= duration) {
      return { next: '전환마다 컷 이름(label)과 영상 안의 실제 경계 초(at)를 입력하세요. 예: {"label":"02→03 질문에서 거절","at":6}' };
    }
  }
  const evidence = captureTransitions(project, id, videoIndex, marks);
  if (Array.isArray(review.continuousMoments) && evidence.some(pair => review.continuousMoments.some(entry =>
    Number.isFinite(entry?.at) && entry.at > pair.before.seconds && entry.at <= pair.after.seconds))) {
    return { next: '같은 시각을 전환과 연속 장면으로 함께 기록했습니다. 해당 경계를 재생해 확인하세요.' };
  }
  if (evidence.some((pair, i) => i > 0 && pair.after.frame <= evidence[i - 1].after.frame)) {
    return { next: '전환을 재생 순서대로 기록하세요. 같은 프레임 쌍을 가리키는 시각은 하나로 합치세요.' };
  }
  const setId = createHash('sha256').update(id).update(JSON.stringify([evidence, map, difference, review.transitionApprovedBy])).digest('hex');
  const dir = `검수프레임/${id.slice(0, 16)}`;
  const report = `${dir}/전환-${setId.slice(0, 16)}.md`;
  const rows = ['# 전환 검수', '', `대상 영상 · [final.mp4](../../final.mp4) · 검수 ID \`${id}\``, `전환 목록 · \`${setId}\``, '',
    '타임코드는 재생 시작 기준이며 프레임 번호는 0부터 셉니다.', '',
    '연속 대화는 아래 두 화면에서 인물 사이의 거리와 시선축, 화자의 눈·입이 가려지는지를 대조하세요. 위치가 달라지면 경계 앞뒤를 재생해 어느 동작에서 이동했는지 확인하세요. 그림자로 등장을 예고하면 그림자가 움직이는 순간부터 인물이 보일 때까지 재생해 광원·그림자·등장 위치를 대조하세요.', ''];
  const plain = value => value.replace(/[\r\n]+/g, ' ').replace(/[&<>\[\]`*_\\]/g, c => `&#${c.codePointAt(0)};`);
  if (missing) rows.push(missing, '');
  if (difference) rows.push(`콘티와 달라진 전환 · ${plain(difference)}`, '');
  for (const { label, at, before, after, identicalFrames } of evidence) {
    rows.push(`## ${plain(label)} · 경계 ${at}초`, '', '| 전환 직전 | 전환 직후 |', '| --- | --- |',
      `| ${before.timecode} · 프레임 ${before.frame} | ${after.timecode} · 프레임 ${after.frame} |`,
      `| ![직전](${posix.relative(dir, before.image)}) | ![직후](${posix.relative(dir, after.image)}) |`, '');
    if (identicalFrames) rows.push('두 프레임의 영상이 같습니다. 해당 구간에서 실제 전환이 있었는지 재생해 확인하세요.', '');
  }
  mkdirSync(join(project, dir), { recursive: true });
  const tmp = join(project, report + '.' + process.pid + '.tmp');
  writeFileSync(tmp, rows.join('\n'));
  renameSync(tmp, join(project, report));
  return { evidence, report, setId, difference, map, next: missing };
}

function measureCuts(cuts, edges, map, rows) {
  const starts = [edges[0]];
  for (let i = 1; i < cuts.length; i++) {
    const shot = map.findIndex(group => group.includes(i + 1));
    if (!map[shot].includes(i)) starts.push(edges[shot]);
    else {
      const at = rows.find(row => row?.cut === i + 1)?.start;
      if (!Number.isFinite(at) || at <= Math.max(starts.at(-1), edges[shot]) || at >= edges[shot + 1]) {
        return { next: `final.mp4의 ${secondsText(edges[shot])}–${secondsText(edges[shot + 1])}초에서 ${i + 1}번 컷의 행동이나 대사가 시작되는 시각을 확인하세요.` };
      }
      starts.push(at);
    }
  }
  starts.push(edges.at(-1));
  return { cuts: cuts.map((cut, i) => ({ ...cut, start: starts[i], end: starts[i + 1] })) };
}

// 재생기의 밀리초 표기와 프레임 시각을 대조한다.
function sameRange(row, cut) {
  return Number.isFinite(row?.start) && Number.isFinite(row?.end) && row.start < row.end &&
    Math.abs(row.start - cut.start) <= 0.001 && Math.abs(row.end - cut.end) <= 0.001;
}

export function reviewFinal(project, request, route, options = {}) {
  const file = 'final.mp4';
  const path = name => join(project, name);
  const info = probe(path(file));
  const { playbackDuration: duration, videoStart, video } = info;
  const result = { route, file, duration };
  const target = request.match(/^\s*(?:[-*]\s+)?(?:최종 분량|목표 길이)\s*[:：]\s*([^\r\n]*)/mu);
  const script = projectJson(project, 'script.json');
  const board = projectJson(project, 'storyboard.json');
  if (options.episode == null && board?.episodes?.length === 1) options = { ...options, episode: board.episodes[0]?.ep ?? 1 };
  if (options.episode != null) result.episode = options.episode;
  const cuts = cutPlan(project, board, script, options.episode);
  if (!cuts.length) return { ...result, stage: '콘티 대조 준비', file: 'storyboard.json',
    next: '원문 또는 승인된 편집본에서 이번 회차의 컷과 사용할 길이를 확인하세요.' };
  const version = reviewVersion(project, request, route, options, board, script, cuts);
  const { id } = version;
  const record = projectJson(project, '최종검수.json');
  if (record !== undefined && (!record || typeof record !== 'object' || Array.isArray(record))) {
    throw new Error('최종검수.json에서 이번 영상의 재생 기록을 복원하세요.');
  }
  const review = record?.id === id ? record : {};
  const binding = bindFinal(project, version, review, options.freshlyJoined);
  if (binding) return { ...result, ...binding, id, stage: '검수 대상 확인' };
  const frame = frameSeconds(video);
  if (target) {
    const time = target[1].trim().match(/^(?:(\d+)\s*분\s*)?(?:(\d+(?:\.\d+)?)\s*초)?$/u);
    const seconds = time && (Number(time[1] || 0) * 60 + Number(time[2] || 0));
    if (!(seconds > 0)) return { ...result, stage: '수정 필요', next: '제작요청.md의 최종 분량을 1분 8초 또는 68초 형식으로 기록하세요.' };
    if (Math.abs(seconds - duration) > frame + 0.001) return { ...result, stage: '수정 필요', id,
      next: `목표 ${seconds}초, 실측 ${duration}초입니다. 요청한 길이에 맞춰 합본을 편집하세요.` };
  }
  let clock = videoStart;
  const planned = cuts.map(cut => {
    const start = clock;
    clock += cut.seconds;
    return { ...cut, start, end: clock };
  });
  result.plannedDuration = secondsText(clock - videoStart);
  result.cutPlan = planned;
  const selectedEpisodes = new Set(cuts.map(cut => cut.episode));
  const scriptLines = (script?.episodes ?? []).filter((ep, i) => selectedEpisodes.has(ep.ep ?? i + 1))
    .flatMap(ep => ep.scenes ?? []).flatMap(scene => scene.flow ?? []).filter(b => b.line?.trim()).map(b => b.line.trim());
  const reference = projectJson(project, 'reference.json');
  const sourceLines = (!script || reference?.mode === '얼굴만 교체')
    ? (reference?.cuts ?? []).flatMap(c => c.lines ?? []).map(line => line.text) : [];
  const needsSpeech = cuts.some(cut => cut.lines.length) || scriptLines.length > 0 || sourceLines.length > 0 || /실제\s*(?:대사|발화)[^\n]*자막/.test(request);
  const pacingCues = cuts.filter(cut => typeof cut.editCue === 'string' && cut.editCue.trim())
    .map(({ episode, cut, editCue }) => ({ episode, cut, editCue }));
  if (pacingCues.length) result.pacingCues = pacingCues;
  const checks = {
    scenes: '콘티 순서대로 모든 장면과 지정한 교체 샷이 있는지',
    picture: '화면의 인물·장소·행동이 해당 컷의 콘티와 일치하는지, 기준 얼굴과 화자의 입 모양, 연속 대화의 경계 전후에 인물 간 거리·시선축이 이어지고 전경 인물이 의도 없이 화자의 눈이나 입을 가리지 않는지, 대본의 시간·장소·상황 변화마다 지정 효과와 다음 첫 화면으로 새 장면을 구별할 수 있는지',
    sound: '같은 배역의 앞 컷과 이어 들었을 때 목소리가 유지되는지, 대사 컷마다 실제 음성을 대본과 대조해 발음과 말끝을 확인했는지, 음악을 요청하지 않은 구간을 직접 들어 배경음악이 없는지 확인했는지, 효과음·배경음악·자막 타이밍이 작품 지시와 맞고 대사가 또렷한지, 첫 대사와 밝고 어두운 대사 컷에서 자막이 화면 중앙에 한두 줄로 읽히는지(지정 위치·서체·무자막 지시 우선)',
    pacing: '도입 행동에서 첫 갈등으로 넘어간 시각, 중복 표정이나 설명용 이동을 덜거나 남긴 구간, 결말의 말끝·행동과 반응이 끝난 시각을 가편집과 비교했는지'
      + (cuts.length ? '. 실제 전환을 빠짐없이 기록했는지' + (paramsOf(board).maxCutSeconds == null ? '' : `, 각 컷이 작품에서 지정한 상한 ${paramsOf(board).maxCutSeconds}초 안에 드는지`) : '')
      + (pacingCues.length ? '. pacingCues의 콘티 지시와 같은 컷을 재생해 실제 시각과 편집 판단을 기록했는지' : ''),
    frames: '최종 출력의 전체 프레임을 빠짐없이 확인했는지 — 전체 프레임 수·확인 범위·방법·증거 경로, 짧은 이질 화면·검은 프레임·정지·보간 왜곡과 수정 후 전체 재검수 결과를 기록했는지(샘플링·전환 두 장·자동 검출만으로 대체하지 않음)',
  };
  const decisions = [...request.matchAll(/^[ \t]*(?:[-*][ \t]+)?편집 기준[ \t]*[:：][ \t]*(\S[^\r\n]*)$/gmu)].map(m => m[1].trim());
  if (decisions.length) checks.benchmark = `작품의 편집 기준을 적용한 컷과 최종 재생 시각이 어디인지 — ${decisions.join(' / ')}`;
  if (decisions.length) result.benchmarkCriteria = decisions;
  const status = (stage, next, fields = {}) => ({ ...result, stage, next, id, checks, ...fields });
  const fix = next => status('수정 필요', next);
  const wait = (next, fields) => status('검수 대기', next, fields);
  const listen = (next, fields) => wait(next, { announcement: '청취 검수 대기', reviewStatus: '청취 검수 대기', preview: file, ...fields });
  const rows = Array.isArray(review.cutReviews) ? review.cutReviews : [];
  const rowOf = cut => rows.find(row => row?.cut === cut.number);
  const transitions = transitionRecord(project, id, video.index, duration, review, cuts.length);
  if (transitions.evidence) result.transitionEvidence = transitions.evidence;
  if (transitions.noTransitionReason) result.noTransitionReason = transitions.noTransitionReason;
  if (transitions.difference) result.transitionDifferenceReason = transitions.difference;
  if (transitions.report) {
    result.transitionReport = transitions.report;
    result.transitionSetId = transitions.setId;
  }
  const limit = paramsOf(board).maxCutSeconds;
  let measured;
  if (transitions.map) {
    const edges = [videoStart, ...transitions.evidence.map(pair => pair.after.seconds), videoStart + info.duration];
    result.shotTiming = transitions.map.map((cuts, i) => ({
      shot: i + 1, cuts, start: secondsText(edges[i]), end: secondsText(edges[i + 1]),
    }));
    const measurement = measureCuts(cuts, edges, transitions.map, rows);
    if (measurement.next) return wait(measurement.next);
    measured = measurement.cuts;
    result.cutTiming = measured.map(c => ({ cut: c.number, start: c.start, end: c.end, planned: c.seconds,
      actual: secondsText(c.end - c.start), rounding: Math.abs(c.end - c.start - c.seconds) > 0.00001 && fitsFrames(c.end - c.start, c.seconds, frame) }));
    const rounded = result.cutTiming.find(cut => cut.rounding);
    if (rounded) result.timingNote = `${rounded.cut}번 컷은 계획 ${rounded.planned}초, 실측 ${rounded.actual}초로 프레임 반올림 범위입니다.`;
    for (const [i, group] of transitions.map.entries()) {
      const length = edges[i + 1] - edges[i];
      const cut = measured[group[0] - 1];
      if (limit != null && length > limit && !fitsFrames(length, limit, frame) && group.length === 1 &&
          !(approved(rowOf(cut)) && sameRange(rowOf(cut), cut))) {
        return fix(`${i + 1}번 컷(${secondsText(edges[i])}–${secondsText(edges[i + 1])}초)이 ${secondsText(length)}초로 작품에서 지정한 상한 ${limit}초를 넘습니다. 이 구간의 실제 전환을 확인하세요.`);
      }
    }
  }
  const differences = measured?.filter(c => !fitsFrames(c.end - c.start, c.seconds, frame));
  // 컷별 출력 때 발생하는 프레임 반올림과 컨테이너 끝의 오디오 한 프레임을 구분한다.
  const min = cuts.reduce((sum, cut) => sum + Math.floor(cut.seconds / frame + 1e-6) * frame, 0);
  const max = cuts.reduce((sum, cut) => sum + Math.ceil(cut.seconds / frame - 1e-6) * frame, 0);
  const offPlan = info.duration < min - 0.00001 || info.duration > max + 0.00001;
  if (offPlan && !differences?.length) {
    const short = info.duration < min - 0.00001;
    return fix(`콘티의 컷 합계는 ${result.plannedDuration}초이고 합본은 ${secondsText(duration)}초입니다. ` + (short
      ? `계획상 ${secondsText(videoStart + info.duration)}–${secondsText(clock)}초까지의 장면이 들어갔는지 확인하세요.`
      : `final.mp4에서 ${secondsText(clock)}초 뒤에 남은 구간을 확인하세요.`));
  }
  const tail = { start: videoStart + info.duration, end: duration };
  if (tail.end - tail.start > frame + 0.001 && !(approved(review.audioTail) && sameRange(review.audioTail, tail))) {
    return fix(`final.mp4의 ${secondsText(tail.start)}–${secondsText(tail.end)}초에 영상 없이 소리만 이어집니다. 의도한 마무리인지 확인하세요.`);
  }
  for (const cut of differences ?? []) {
    if (!approved(rowOf(cut)) || !sameRange(rowOf(cut), cut)) return fix(`${cut.cut}번 컷은 계획 ${cut.seconds}초, 실제 ${secondsText(cut.end - cut.start)}초(${secondsText(cut.start)}–${secondsText(cut.end)}초)입니다. 해당 컷의 편집 변경을 유지할지 확인하세요.`);
  }
  if (needsSpeech) {
    const dialogueCuts = measured?.filter(c => c.lines.length);
    const windows = dialogueCuts?.length ? dialogueCuts : [{ start: videoStart, end: videoStart + info.duration }];
    for (const cut of windows) {
      const issue = speechIssue(info, cut.start - videoStart, cut.end - videoStart);
      if (issue) return fix(`final.mp4의 ${cut.cut ? cut.cut + '번 대사 컷 ' : ''}${secondsText(cut.start)}–${secondsText(cut.end)}초에 ${issue}. 대사 음성을 복원하세요.`);
    }
  }
  for (const [key, label] of Object.entries(checks)) {
    const entry = review[key];
    if (entry?.status === '수정 필요') return fix(`${file}의 ${key === 'sound' ? '소리' : '화면'}를 수정하세요. ${entry.note || label}`);
  }
  const timeline = measured ?? planned;
  const play = (cut, entry, sound = false) => {
    const lines = cut.lines.map(line => `${line.speaker}의 “${line.text}”`).join(', ');
    const end = Math.min(cut.end, videoStart + info.duration);
    const dialogue = `${lines} 대사가 말끝까지 정확히 발음되는지, 같은 배역의 앞 컷과 목소리가 이어지는지`;
    const action = `‘${cut.action || '콘티에 적힌 행동'}’ 장면이 보이는지`;
    const expected = sound ? (lines ? dialogue : '계획한 대로 대사 없이 이어지는지')
      : (lines ? `${action}, ${dialogue}` : action);
    const pending = needsSpeech && (sound || cut.lines.length) ? listen : wait;
    return pending(`final.mp4의 ${cut.cut}번 컷(${secondsText(cut.start)}–${secondsText(end)}초)을 재생해 ${expected} 확인하세요.`,
      { actor: entry ? 'user' : 'agent', playback: { file, cut: cut.cut, start: cut.start, end, action: cut.action, lines: cut.lines } });
  };
  const badRow = rows.find(row => row?.status === '수정 필요');
  if (badRow) return fix(`final.mp4의 ${badRow.cut}번 컷을 수정하세요. ${badRow.note || ''}`);
  // 들을 수 없다고 남긴 기록은 다른 항목이 비어 있어도 해당 구간으로 먼저 안내한다.
  for (const key of Object.keys(checks)) {
    if (key === 'frames') continue;
    const entry = review[key];
    const cut = timeline.find(c => c.number === entry?.cut) ?? (key === 'sound' ? timeline.find(c => c.lines.length) : null);
    if (entry && (!reviewed(entry) || (key === 'sound' && cut?.lines.length && absentSpeech(entry.note)))) {
      return play(cut ?? timeline[0], entry, key === 'sound');
    }
  }
  const unresolved = rows.find(row => row?.status && !reviewed(row));
  if (unresolved) {
    const cut = timeline.find(c => c.number === unresolved.cut);
    if (cut) return play(cut, unresolved, cut.lines.length > 0);
  }
  const sameImage = transitions.evidence?.find((pair, i) => pair.identicalFrames && !observed(review.transitions[i]));
  if (sameImage) return wait(`전환 직전과 직후 화면이 같습니다. final.mp4의 ${sameImage.after.timecode} 경계를 재생해 확인하세요.`,
    { playback: { file, start: sameImage.before.seconds, end: sameImage.after.seconds }, actor: 'user' });
  if (transitions.next && review.transitions !== undefined) return wait(transitions.next);
  const intendedLines = cuts.flatMap(c => c.lines.map(line => line.text));
  if ((scriptLines.length && JSON.stringify(intendedLines) !== JSON.stringify(scriptLines)) ||
      (sourceLines.length && JSON.stringify(intendedLines) !== JSON.stringify(sourceLines))) {
    return status('콘티 대조 준비', '대본의 발화가 나오는 컷을 콘티에 순서대로 연결하세요.', { file: 'storyboard.json' });
  }
  const unknown = cuts.find(c => !c.action && !c.lines.length);
  if (unknown) return wait(`원문 또는 승인된 편집본에서 ${unknown.cut}번 컷에 보여 줄 행동을 확인하세요.`, { comparisonFile: 'storyboard.json' });
  for (const key of Object.keys(checks)) {
    if (key !== 'frames' && !review[key]) {
      const cut = key === 'sound' ? timeline.find(c => c.lines.length) ?? timeline[0] : timeline[0];
      return play(cut, null, key === 'sound');
    }
  }
  function checkFrames() {
    const evidence = captureFrameSheets(project, id, video.index);
    result.frameEvidence = evidence;
    const frames = review.frames;
    const sheets = Array.isArray(frames?.sheets) ? frames.sheets : [];
    for (const [i, sheet] of evidence.sheets.entries()) {
      const row = sheets[i];
      const matches = row?.first === sheet.first && row.last === sheet.last && row.image === sheet.image;
      if (matches && row.status === '수정 필요') return fix(`final.mp4의 ${sheet.first}–${sheet.last}번 프레임을 수정하세요. ${row.note || ''}`);
      if (!matches || row.status !== '확인' || !frameObservation(row.note)) {
        return wait(`${evidence.report}에서 전체 프레임 중 ${sheet.first}–${sheet.last}번을 차례로 보고 화면에서 확인한 결과를 기록하세요.`,
          { actor: row?.status === '미확인' || frames?.status === '미확인' ? 'user' : 'agent' });
      }
    }
    if (sheets.length !== evidence.sheets.length || frames.count !== evidence.count || frames.method !== '연속 프레임 시트' ||
        frames.status !== '확인' || !confirmed(frames.reviewer) || !frameObservation(frames.note)) {
      return wait(`${evidence.report}의 전체 프레임 ${evidence.count}장과 대조해 이번 검수의 범위·방법·검수자와 결과를 기록하세요.`);
    }
  }
  if (transitions.next) return checkFrames() ?? wait(transitions.next);
  if (rows.some(row => !Number.isInteger(row?.cut) || row.cut < 1 || row.cut > cuts.length) ||
      new Set(rows.map(r => r.cut)).size !== rows.length) return wait('같은 컷의 기록이 겹쳤거나 다른 컷의 기록이 섞였습니다. 해당 컷의 재생 결과를 확인하세요.');
  const words = text => typeof text === 'string' ? text.normalize('NFC').replace(/[\s\p{P}]/gu, '') : '';
  for (const cut of measured) {
    const row = rowOf(cut);
    if (!sameRange(row, cut) || !reviewed(row) || !observed(row)) return play(cut, row);
    if ((cut.lines.length && absentSpeech(row.note)) || !Array.isArray(row.heard) || row.heard.length !== cut.lines.length ||
      cut.lines.some((line, i) => line.speaker !== row.heard[i]?.speaker || words(line.text) !== words(row.heard[i]?.text))) {
      return play(cut, row, true);
    }
    if (cut.editCue && (!Number.isFinite(row.cueAt) || row.cueAt < cut.start - 0.001 || row.cueAt > cut.end + 0.001)) {
      return wait(`${cut.cut}번 컷에서 ‘${cut.editCue}’ 지시가 적용된 실제 시각을 확인하세요.`);
    }
  }
  if (needsSpeech) {
    const pairs = voiceContinuity(measured);
    result.voiceContinuity = pairs;
    const sound = review.sound;
    if (sound.method !== '직접 청취' || !confirmed(sound.reviewer) || !listeningObservation(sound.note)) {
      const cut = measured.find(c => c.lines.length) ?? measured[0];
      return listen(`시사본 final.mp4의 ${cut.number}번 컷(${secondsText(cut.start)}–${secondsText(cut.end)}초)부터 소리를 듣고, 최종검수.json의 sound에 직접 청취 방법·검수자·확인 결과를 기록하세요.`,
        { actor: 'user', playback: { file, cut: cut.number, start: cut.start, end: cut.end, lines: cut.lines } });
    }
    const comparisons = Array.isArray(sound.continuity) ? sound.continuity : [];
    for (const { speaker, fromCut, toCut, ranges } of pairs) {
      const matches = comparisons.filter(entry => entry?.speaker === speaker && entry.fromCut === fromCut && entry.toCut === toCut);
      const failed = matches.find(entry => entry.status === '수정 필요');
      const label = `${speaker}의 ${fromCut}번 컷(${ranges[0].start}–${ranges[0].end}초)과 ${toCut}번 컷(${ranges[1].start}–${ranges[1].end}초)`;
      if (failed) return fix(`final.mp4에서 ${label} 사이의 목소리를 수정하세요. ${failed.note || ''}`);
      if (matches.length !== 1 || matches[0].status !== '확인' || !listeningObservation(matches[0].note)) {
        return listen(`시사본 final.mp4에서 ${label}을 이어 들어 목소리를 대조하고, 해당 결과를 sound.continuity에 기록하세요.`,
          { actor: 'user', playback: { file, speaker, fromCut, toCut, ranges } });
      }
    }
  }
  if (decisions.length) {
    const items = review.benchmark?.items;
    for (const criterion of decisions) {
      const item = Array.isArray(items) && items.find(entry => entry?.criterion === criterion);
      const cut = measured.find(c => c.number === item?.cut);
      if (!cut || !Number.isFinite(item.at) || item.at < cut.start - 0.001 || item.at > cut.end + 0.001 || !observed(item)) {
        return wait(`final.mp4에서 편집 기준 ‘${criterion}’에 해당하는 컷과 실제 시각을 확인하세요.`);
      }
    }
  }
  // 장면 감지는 후보만 제시한다. 조명 변화나 플래시는 재생 관찰을 남기면 유지할 수 있다.
  const candidates = detectCutTimes(path(file)).filter(at => at > videoStart && at < videoStart + info.duration);
  const missingCuts = candidates.filter(at => !transitions.evidence.some(pair => Math.abs(pair.after.seconds - at) < frame / 2)
    && !(Array.isArray(review.continuousMoments) && review.continuousMoments.some(entry =>
      Number.isFinite(entry?.at) && Math.abs(entry.at - at) < frame / 2 && observed(entry))));
  if (missingCuts.length) return wait(`final.mp4의 ${secondsText(missingCuts[0])}초에서 화면이 크게 바뀝니다. 컷 전환인지 같은 컷 안의 변화인지 확인하세요.`,
    { sceneChangeCandidates: missingCuts, actor: Array.isArray(review.continuousMoments) &&
      review.continuousMoments.some(entry => entry?.at === missingCuts[0]) ? 'user' : 'agent' });
  if (transitions.report && review.확인한전환ID !== transitions.setId) {
    return wait(`${transitions.report}에서 ${transitions.evidence[0].after.timecode} 전후 화면을 확인하세요.`);
  }
  const pendingFrames = checkFrames();
  if (pendingFrames) return pendingFrames;
  if (isEntirelyBlack(path(file), video.index)) {
    return fix('final.mp4의 처음부터 끝까지 검은 화면만 보입니다. 원본 클립과 편집 구간을 확인해 화면을 복원하세요.');
  }
  const shots = Array.isArray(review.shotReviews) ? review.shotReviews : [];
  if (shots.some(row => !Number.isInteger(row?.shot) || row.shot < 1 || row.shot > result.shotTiming.length) ||
      new Set(shots.map(row => row.shot)).size !== shots.length) {
    return wait('최종검수.json의 shotReviews에서 겹치거나 다른 영상의 실제 숏 기록을 확인하세요.');
  }
  for (const shot of result.shotTiming) {
    const row = shots.find(entry => entry.shot === shot.shot);
    const name = `final.mp4의 실제 ${shot.shot}번 숏(${shot.start}–${shot.end}초)`;
    if (sameRange(row, shot) && row.status === '수정 필요') return fix(`${name}을 수정하세요. ${row.note || row.framing || row.cast || ''}`);
    if (!sameRange(row, shot) || row.status !== '확인' || row.method !== '직접 재생' ||
        !confirmed(row.reviewer) || ![row.cast, row.framing, row.note].every(frameObservation)) {
      return wait(`${name} 전체를 직접 재생해 배역별 인원과 의상(cast), 공간 기준물과 배경 방향(framing), 소품·동작·화자 가시성(note)을 확인하고 shotReviews에 기록하세요.`,
        { actor: row?.status === '미확인' ? 'user' : 'agent', playback: { file, ...shot } });
    }
  }
  const currentBoard = projectJson(project, 'storyboard.json');
  const currentScript = projectJson(project, 'script.json');
  const current = reviewVersion(project, request, route, options, currentBoard, currentScript,
    cutPlan(project, currentBoard, currentScript, options.episode));
  if (current.id !== id) return { route, file, stage: '검수 대기', next: '재생 검수 중 원본이나 영상이 바뀌었습니다. 현재 판본으로 검수를 다시 시작하세요.' };
  return { ...result, stage: '완성', id, next: '검수한 final.mp4를 열어 확인하세요.' };
}
