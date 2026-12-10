import { existsSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cutActions, flattenCuts, flowCardId } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { fileSha256, readText } from './project-files.mjs';

export { flowCardId };

export function projectJson(project, file) {
  const path = join(project, file);
  if (!existsSync(path)) return undefined;
  let text;
  try {
    text = readText(path);
    return JSON.parse(text);
  } catch (error) {
    const position = error.message.match(/at position (\d+)/)?.[1];
    const token = error.message.match(/^Unexpected token '(.)'/s)?.[1];
    let offset = position === undefined ? -1 : Number(position);
    if (offset < 0 && token && text?.indexOf(token) === text?.lastIndexOf(token)) offset = text.indexOf(token);
    if (offset < 0 && /end of JSON input/i.test(error.message)) offset = text?.length ?? -1;
    const lines = offset >= 0 ? text.slice(0, offset).split(/\r\n|\r|\n/) : [];
    const where = lines.length ? ` (${lines.length}행 ${lines.at(-1).length + 1}열)` : '';
    throw new Error(`${file}을 읽을 수 없습니다. 기존 파일에서 오류 위치${where}를 확인하세요. ${error.message}`);
  }
}

export function cutPlan(project, board, script, episode) {
  const episodes = board?.episodes;
  if (!Array.isArray(episodes)) return [];
  const selected = episodes.map((ep, i) => ({ ...ep, ep: ep?.ep ?? i + 1 })).filter(ep => episode == null || ep.ep === episode);
  if (!selected.length || selected.some(ep => !Array.isArray(ep?.segments) || !ep.segments.length ||
    ep.segments.some(seg => !Array.isArray(seg?.cuts) || !seg.cuts.length || seg.cuts.some(c => !c || !(c.seconds > 0) || !Number.isFinite(c.seconds))))) return [];
  const numbered = episodeDocument(Array.isArray(script?.episodes)
    ? { ...script, episodes: script.episodes.map((ep, i) => ({ ...ep, ep: ep?.ep ?? i + 1 })) } : script, episode);
  if (script !== undefined && (!Array.isArray(numbered?.episodes) || !numbered.episodes.length || numbered.episodes.some(ep => !Array.isArray(ep?.scenes) ||
    ep.scenes.some(scene => !Array.isArray(scene?.flow))))) throw new Error('script.json에서 회차별 장면의 행동과 대사 목록을 확인하세요.');
  const cast = projectJson(project, 'cast.json');
  const art = projectJson(project, 'art.json');
  const names = new Map([...(projectJson(project, 'outline.json')?.characters ?? []), ...(cast?.characters ?? [])].map(c => [c.id, c.name]));
  const artNames = new Map([...(art?.scenes ?? []), ...(art?.props ?? [])].map(a => [a.id, a.name]));
  const shots = flattenCuts({ episodes: selected }, numbered, { char: id => names.get(id) ?? id, scene: id => id });
  return shots.map((shot, i) => ({ episode: shot.ep ?? 1, cut: shot.number, number: i + 1, segment: shot.segment,
    title: shot.title, referenceCut: shot.cut.referenceCut, seconds: shot.cut.seconds,
    action: cutActions(shot.cut).join(' ') || shot.cut.frame || shot.title, lines: shot.lines, editCue: shot.cut.editCue,
    references: [...shot.people, shot.cut.locationView ?? artNames.get(shot.sceneId) ?? shot.sceneId,
      ...shot.props.map(id => artNames.get(id) ?? id)].filter(Boolean) }));
}

export function fileHash(file) {
  try { return fileSha256(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function episodeDocument(doc, episode) {
  if (episode == null || !Array.isArray(doc?.episodes)) return doc;
  return { ...doc, episodes: doc.episodes.filter((ep, i) => (ep?.ep ?? i + 1) === episode) };
}

// 받은 컷을 콘티 순서대로 붙인 final.mp4를 그대로 전달한다. 재생 검수 단계는 두지 않는다.
// 합본기록.json에는 다음 재개에서 경로와 이전 합본을 알아볼 최소 정보만 남긴다.
export function deliverFinal(project, route, { episode, freshlyJoined } = {}) {
  const file = 'final.mp4';
  const video = fileHash(join(project, file));
  if (!video) throw new Error('final.mp4를 찾을 수 없습니다. 이번 회차의 합본을 확인하세요.');
  const record = { route, episode: episode ?? null, video };
  const path = join(project, '합본기록.json');
  const text = JSON.stringify(record, null, 2) + '\n';
  if (!existsSync(path) || readText(path) !== text) {
    const tmp = join(project, `.합본기록-${process.pid}.tmp`);
    writeFileSync(tmp, text);
    renameSync(tmp, path);
  }
  return { route, file, ...(episode != null && { episode }), stage: '완성',
    ...(freshlyJoined && { announcement: '받은 컷을 콘티 순서대로 합쳐 final.mp4를 만들었습니다.' }),
    next: 'final.mp4를 열어 완성된 회차를 확인하세요.' };
}
