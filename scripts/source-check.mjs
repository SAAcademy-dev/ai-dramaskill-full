import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileSha256, readJson, readText, requestField, saveState } from './project-files.mjs';
import { gateReport } from '../skills/novel-storyboard/scripts/novel-storyboard.mjs';
import { episodeDocument } from './review-inputs.mjs';

// 따옴표 안의 ‘이름:’이나 주소의 ‘://’는 화자 표기가 아니다.
const sourceToken = /“[^”]*”|「[^」]*」|"(?:\\.|[^"\\])*"|[:：](?!\/\/)/gu;
const directionLabel = /^(?:콜드 오픈|레퍼런스|카메라|소리|빌릴 기능|복사하지 않을 것|제목|장소|시간|장면|행동|지문|등장인물|S#)/u;
const situationLabel = /^(?:#{1,6}\s*)?(?:(?:전체\s*상황|첫\s*장면)(?=\s*[:：]|$)|상황\s*\.?\s*\d+(?=[\s:：.]|$))/u;
// 각색 원문 첫머리의 ‘상황: …’, ‘메모: …’ 같은 설명 줄은 화자 대사가 아니다. 이름이 이 낱말로 시작하는 배역(예: 상황실장)은 그대로 둔다.
const noteLabel = /^(?:상황|메모|배경|설정|줄거리|시놉시스|로그라인|요약|참고|노트)(?:\s*\d+)?$/u;

function precedingRole(prefix, roles, allowUnknown) {
  const text = prefix.trimEnd().replace(/\s*[（(\[][^)）\]]*[)）\]]$/u, '').trimEnd().replace(/\*\*$/u, '');
  const known = roles.find(role => {
    const start = text.length - role.length;
    return text.endsWith(role) && (start === 0 || !/[\p{L}\d_-]/u.test(text[start - 1]));
  });
  if (!known && !allowUnknown) return;
  const speaker = known ?? text.split(/[.!?。！？…”」"]/u).at(-1).trim().replace(/^\*\*/u, '');
  if (!known && (!/^[\p{L}?][\p{L}\d_? -]{0,59}$/u.test(speaker) || directionLabel.test(speaker) || situationLabel.test(speaker) || noteLabel.test(speaker))) return;
  let start = text.length - speaker.length;
  if (text.slice(0, start).endsWith('**')) start -= 2;
  return { speaker, start };
}

function sourceCues(line, roles, stageActions) {
  const cues = [];
  let speaker, start = 0;
  function flush(end) {
    let text = line.slice(start, end).trim();
    if (!text) return;
    if (!speaker) {
      cues.push({ action: text });
      return;
    }
    // 따옴표 없는 발화 뒤에는 촬영 대본과 일치하는 지문만 따로 떼어 낸다.
    const trailing = [];
    let action;
    while ((action = stageActions.find(a => text.endsWith(' ' + a)))) {
      text = text.slice(0, -action.length).trimEnd();
      trailing.unshift({ action });
    }
    cues.push({ speaker, line: text }, ...trailing);
  }
  for (const token of line.matchAll(sourceToken)) {
    const startToken = token.index;
    const end = startToken + token[0].length;
    const quoted = token[0].length > 1;
    const prefix = line.slice(start, startToken);
    if (!quoted && /\b\d{1,2}$/u.test(prefix) && /^\d/u.test(line.slice(end, end + 1))) continue;
    const afterLabel = quoted && speaker && !prefix.trim();
    if (afterLabel && /[\p{L}\d]/u.test(line[end] || '') && !roles.some(role => line.startsWith(role, end))) continue;
    if (!afterLabel) {
      const role = precedingRole(prefix, roles, !quoted || (!cues.length && end === line.length));
      if (!role) continue;
      flush(start + role.start);
      speaker = role.speaker;
      start = end;
    }
    if (quoted) {
      cues.push({ speaker, line: token[0].slice(1, -1) });
      speaker = undefined;
      start = end;
    }
  }
  flush(line.length);
  return cues;
}

function firstDifference(text, script, outline, type) {
  if (['소재', '소설', '줄거리'].includes(type)) return;
  const names = new Map((outline?.characters ?? []).map(c => [c.id, c.name]));
  names.set('VO', '내레이션');
  const beats = (script.episodes ?? []).flatMap(ep => (ep.scenes ?? []).flatMap((s, i) =>
    (s.flow ?? []).map((b, j) => ({ ...b, name: names.get(b.speaker) ?? b.speaker, where: ep.ep + '화 ' + (i + 1) + '장면 ' + (j + 1) + '번째 행동·대사' }))));
  const source = text.split(/^등장인물 — 얼굴은 레퍼런스와 다르게/m)[0].split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  // 배역 소개에도 ‘배역명: 설명’이 쓰인다. 장면이나 상황의 시작이 명시된 소개 구간만 제외한다.
  const castStart = source.findIndex(line => /^(?:#{1,6}\s*)?(?:등장인물|캐릭터)(?:\s*[:：])?$/.test(line));
  if (castStart >= 0) {
    const firstScene = source.findIndex((line, i) => i > castStart &&
      (situationLabel.test(line) || /^(?:#{1,6}\s*)?(?:장면\s*|씬\s*|S#\s*)\d+/i.test(line)));
    if (firstScene > castStart) source.splice(castStart, firstScene - castStart);
  }
  const roles = [...new Set(['?', ...names.keys(), ...names.values(), ...beats.map(b => b.speaker)])]
    .filter(Boolean).sort((a, b) => b.length - a.length);
  const stageActions = [...new Set(beats.filter(b => b.action).map(b => b.action.trim()))].filter(Boolean);
  const cues = source.flatMap(line => sourceCues(line, roles, stageActions));
  const dialogue = cues.filter(c => c.speaker).map(c => ({ name: names.get(c.speaker) ?? c.speaker, line: c.line }));
  const actions = cues.filter(c => c.action).map(c => c.action);
  const lines = beats.filter(b => typeof b.line === 'string');
  if (dialogue.length) {
    let j = 0;
    for (let i = 0; i < dialogue.length || j < lines.length; i++) {
      const a = dialogue[i], b = lines[j];
      let remaining = a?.line;
      while (remaining && lines[j] && (lines[j].name === a.name || a.name === '?' && lines[j].speaker === 'VO')
        && remaining.startsWith(lines[j].line.trim()) && lines[j].line.trim()) {
        remaining = remaining.slice(lines[j].line.trim().length).trimStart();
        j++;
      }
      if (!a || !b || remaining) return {
        where: b?.where ?? '대본 끝', expected: a ? a.name + ' “' + a.line + '”' : '(원문에 없는 대사)',
        actual: b ? b.name + ' “' + b.line + '”' : '(대본에서 누락)',
      };
    }
  }
  // 행동과 대사를 한 줄씩 준 원문에서는 화자 표기 없는 발화나 바뀐 행동도 해당 비트에 대조한다.
  if (source.length === beats.length && beats.some((b, i) => b.action?.trim() === source[i])) {
    for (const [i, b] of beats.entries()) {
      if ((b.action || !dialogue.length) && source[i] !== (b.action ?? b.line)?.trim()) {
        return { where: b.where, expected: source[i], actual: b.action ?? b.line };
      }
    }
  } else if (!script.sourceSha256 && dialogue.length && actions.length) {
    const expected = beats.filter(b => b.action).map(b => b.action.trim());
    if ((type === '확정 대본' || actions.some(text => expected.includes(text))) && JSON.stringify(expected) !== JSON.stringify(actions)) return { manual: true };
  }
  if (!dialogue.length && !script.sourceSha256 &&
    (type === '확정 대본' || source.some(line => situationLabel.test(line)) || source.length > 1 && source.length !== beats.length)) return { manual: true };
}

export function checkSource(project, request, scope, episode, route) {
  const path = name => join(project, name);
  if (!existsSync(path('source.txt'))) return;
  const type = requestField(request, '원문 유형');
  const adapted = ['소재', '줄거리', '소설'].includes(type) && existsSync(path('회차원문.txt'));
  const file = adapted ? '회차원문.txt' : 'source.txt';
  const source = readText(path(file));
  if (!source.trim()) throw new Error('원문이 비어 있습니다. 대본 본문을 첨부해 주세요.');
  const digest = fileSha256(path(file));
  const stateFile = path('source-lineage.json');
  const previous = existsSync(stateFile) ? readJson(stateFile) : {};
  const origin = fileSha256(path('source.txt'));
  const state = { ...previous, originSha256: origin, sourceSha256: digest };
  const script = existsSync(path('script.json')) && readJson(path('script.json'));
  const board = scope !== '대본만' && existsSync(path('storyboard.json')) && readJson(path('storyboard.json'));
  if (adapted && previous.originSha256 && previous.originSha256 !== origin && previous.sourceSha256 === digest) return {
    stage: '회차 원문 대조', actor: 'agent', file, resultFile: 'source.txt', originSha256: origin,
    announcement: '바뀐 소재를 회차 원문과 대조합니다.',
    next: '바뀐 소재를 회차 원문에 반영하세요. 기존 회차 원문에 영향이 없으면 대조한 뒤 source-lineage.json의 originSha256만 갱신하세요.',
  };
  const changed = previous.sourceSha256 && previous.sourceSha256 !== digest;
  const diff = script?.episodes?.length && firstDifference(source, script, existsSync(path('outline.json')) && readJson(path('outline.json')), adapted ? '확정 대본' : type);
  if (changed) {
    state.checkScript = Boolean(script);
    state.checkBoard = existsSync(path('storyboard.json'));
  }
  const final = path('final.mp4');
  // 구작의 외부 합본도 이미 있는 콘티가 어떤 대본 비트를 인용하는지 먼저 대조한다.
  let boardIssue;
  if ((!scope || scope === '영상까지') && existsSync(final) && script?.episodes?.length && board?.episodes?.length && !diff) {
    const selectedBoard = episodeDocument(board, episode);
    const segments = selectedBoard.episodes.flatMap(ep => ep.segments ?? []);
    if (segments.some(s => s.cuts?.some(c => Array.isArray(c.beats)))) {
      const compare = new Set(['coverage']);
      if (segments.some(s => s.h3Prompt)) compare.add('h3-dialogue');
      const protocol = route === 'higgsfield' ? route : undefined;
      boardIssue = gateReport(selectedBoard, { script: episodeDocument(script, episode), protocol }).find(g => compare.has(g.id) && !g.ok);
    }
  }
  if ((changed || diff && !diff.manual || boardIssue) && existsSync(final)) state.previousFinal = fileSha256(final);
  if (state.checkScript && script?.sourceSha256 === digest) delete state.checkScript;
  if (state.checkBoard && board?.sourceSha256 === digest) delete state.checkBoard;
  if (JSON.stringify(state) !== JSON.stringify(previous)) saveState(stateFile, state);
  const step = (target, reason, next) => ({ stage: '원문 대조', actor: 'agent', file: target, resultFile: file, sourceSha256: digest,
    ...(diff && !diff.manual ? { difference: diff } : {}),
    announcement: reason, next });
  if (diff && !diff.manual) return step('script.json', diff.where + '에서 원문과 촬영 대본이 다릅니다.',
    diff.where + '의 원문 ' + diff.expected + '과 현재 대본 ' + diff.actual + '을 대조하세요. 원문의 화자·대사·행동 순서로 해당 구간을 보완한 뒤 같은 작품을 다시 확인하세요.');
  const needsScript = board && !script?.episodes?.length && existsSync(final)
    && (type === '확정 대본' || /.+[“「"].+[”」"]/.test(source) || previous.checkScript);
  if (diff?.manual || needsScript || (script?.sourceSha256 && script.sourceSha256 !== digest) || state.checkScript || (changed && !script && board)) {
    return step('script.json', '원문이 촬영 대본에 반영됐는지 확인합니다.',
      '원문과 촬영 대본의 화자·대사·행동·순서를 대조해 바뀐 구간만 보완하세요. 확인한 script.json의 최상위 sourceSha256에 이번 원문 값을 기록하세요.');
  }
  if (scope !== '대본만' && (state.checkBoard || board?.sourceSha256 && board.sourceSha256 !== digest)) return step('storyboard.json',
    '수정한 원문과 콘티의 해당 컷을 대조합니다.',
    '바뀐 행동·대사가 배정된 컷과 프롬프트를 대조하고 해당 부분만 고치세요. 대조한 storyboard.json의 최상위 sourceSha256에 이번 원문 값을 기록하세요.');
  if (boardIssue) return step('storyboard.json', '기존 콘티와 현재 대본의 행동·대사가 다릅니다.', boardIssue.detail + ' 해당 컷을 원문에 맞춰 보완하세요.');
  if ((!scope || scope === '영상까지') && state.previousFinal && existsSync(path('final.mp4')) && fileSha256(path('final.mp4')) === state.previousFinal) {
    return step('final.mp4', '기존 합본에는 변경 전 원문이 연결돼 있습니다.', '기존 작품·접수·합본을 보관하고 새 버전 폴더에서 수정한 컷부터 제작하세요.');
  }
}
