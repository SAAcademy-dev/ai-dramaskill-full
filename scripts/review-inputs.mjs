import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { cutActions, flattenCuts, flowCardId } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { slug } from '../skills/novel-storyboard/scripts/novel-storyboard.mjs';
import { confirmed } from './join-clips.mjs';
import { higgsfieldRangeHash, projectFile, rangesFile as higgsfieldRanges } from './higgsfield-media.mjs';
import { findReferenceVideo } from './reference.mjs';
import { fileSha256, readText } from './project-files.mjs';
import { readReceipt } from './service-receipt.mjs';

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

const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function fileHash(file) {
  try { return fileSha256(file); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function episodeDocument(doc, episode) {
  if (episode == null || !Array.isArray(doc?.episodes)) return doc;
  return { ...doc, episodes: doc.episodes.filter((ep, i) => (ep?.ep ?? i + 1) === episode) };
}

export function flowReviewFiles(project, episode, cards = projectJson(project, 'production/flow/flow-manifest.json') ?? []) {
  const files = new Set();
  for (const card of cards.filter(card => episode == null || card.ep === episode)) {
    const unit = flowCardId(card);
    if (!/^E\d+-\d+$/.test(unit)) throw new Error('flow-manifest.json에서 회차와 카드 번호를 확인하세요.');
    const job = `clips/flow/${unit}.job.txt`;
    files.add(`clips/flow/${unit}.mp4`);
    files.add(job);
    for (const photo of card.ingredients ?? []) files.add(photo.file);
    const { record } = readReceipt(projectFile(project, job), { service: 'flow', unit, version: card.expected?.version });
    if (/^[a-f0-9]{64}$/.test(record?.handoffHash) && record.handoff === `production/flow/${unit}-${record.handoffHash.slice(0, 16)}.md`) files.add(record.handoff);
  }
  return [...files];
}

export function reviewVersion(project, request, route, { episode, reviewFiles }, board, script, cuts) {
  const files = new Set(reviewFiles);
  const inputs = { route, episode: episode ?? null };
  const reference = findReferenceVideo(project);
  if (reference) files.add(basename(reference));
  files.add('reference.json');
  const external = projectJson(project, 'reference.json')?.reference?.file;
  if (external) files.add(external);
  const flow = route === 'flow';
  if (flow || route === 'other') {
    const dir = flow ? 'clips/flow' : 'clips';
    const list = flow ? 'production/flow/flow-manifest.json' : 'production/seedance-manifest.json';
    const all = projectJson(project, list) ?? [];
    const units = all.filter(u => episode == null || (u.ep ?? Number(/^E(\d+)/.exec(u.segment)?.[1])) === episode);
    inputs[list] = digest(units);
    const editsFile = dir + '/편집구간.json';
    const edits = projectJson(project, editsFile);
    const usedEdits = {};
    if (flow && !reviewFiles) for (const file of flowReviewFiles(project, episode, units)) files.add(file);
    for (const unit of units) {
      const name = flow ? flowCardId(unit) : unit.segment;
      if (edits?.[name]) usedEdits[name] = edits[name];
      if (!flow) {
        files.add(`${dir}/${name}.mp4`);
        files.add(`${dir}/${name}.job.txt`);
        files.add(unit.prompt);
        for (const image of unit.attachments ?? []) files.add(image.path);
      }
    }
    inputs[editsFile] = digest(usedEdits);
  } else if (route === 'higgsfield') {
    if (!reviewFiles) {
      const choice = request.match(/^[\t >*-]*업로드 대본\**[\t ]*[:：]\**[\t ]*(script(?:\.generated)?\.txt)\b/m)?.[1];
      files.add('production/higgsfield/' + (choice ?? 'script.txt'));
      files.add('clips/higgsfield/episode.job.txt');
      files.add('clips/higgsfield/편집구간.json');
      const world = 'production/higgsfield/cast-world.md';
      const body = existsSync(join(project, world)) ? readText(join(project, world)) : '';
      if ((board?.episodes?.length ?? 0) <= 1 || episode == null) {
        for (const [, image] of body.matchAll(/`(images\/[^\r\n`]+\.png)`/gi)) files.add(image);
      }
    }
    if (files.delete(higgsfieldRanges)) inputs[higgsfieldRanges] = higgsfieldRangeHash(project, cuts);
  }
  const usedNames = new Set(cuts.flatMap(cut => cut.references));
  if (!reviewFiles && (route === 'higgsfield' || (flow && !existsSync(join(project, 'production/flow/flow-manifest.json'))))) {
    for (const name of usedNames) files.add(`images/${slug(name)}-sheet.png`);
  }
  const registration = `image-registration-${route}.json`;
  files.delete(registration);
  if (existsSync(join(project, registration))) {
    const doc = projectJson(project, registration);
    const images = (doc?.images ?? []).filter(image => files.has(image.file) || (route === 'higgsfield' && usedNames.has(image.name)));
    images.forEach(image => files.add(image.file));
    if (images.length) inputs[registration] = digest([doc.route, doc.project, images]);
  }
  const downloads = readdirSync(project).filter(f => /^final(?:\s*\(\d+\)|[ _.-]\d+)\.(mp4|mov|m4v|webm)$/i.test(f)).sort();
  downloads.forEach(file => files.add(file));
  for (const file of [...files].sort()) {
    const path = resolve(project, file);
    const rel = relative(realpathSync(project), existsSync(path) ? realpathSync(path) : path);
    if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw new Error(`작품 폴더 안의 검수 자료를 지정하세요. ${file}`);
    inputs[rel.split(sep).join('/')] = fileHash(path);
  }
  const video = fileHash(join(project, 'final.mp4'));
  if (!video) throw new Error('검수 중 final.mp4가 이동했습니다. 이번 회차의 합본을 확인하세요.');
  const materials = { '제작요청.md': digest(request), 'storyboard.json': digest(episodeDocument(board, episode) ?? null),
    'script.json': digest(episodeDocument(script, episode) ?? null), cutPlan: digest(cuts) };
  if (episode == null || (script?.episodes?.length ?? 0) <= 1) {
    materials['source.txt'] = fileHash(join(project, 'source.txt'));
    materials['대본.txt'] = fileHash(join(project, '대본.txt'));
  }
  return { inputs, materials, downloads, video, id: digest([inputs, materials, video]) };
}

// 미확정 후보를 새 원본으로 기록하면 다음 실행에서 저절로 승인되므로 확정된 관계만 저장한다.
export function bindFinal(project, version, review, freshlyJoined) {
  const file = '합본기록.json';
  const previous = projectJson(project, file);
  if (previous !== undefined && (!previous?.video || !previous?.inputs)) throw new Error(`${file}에서 합본과 원본의 기록을 복원하세요.`);
  const same = previous?.video === version.video;
  const changed = same ? [...new Set([...Object.keys(previous.inputs), ...Object.keys(version.inputs)])]
    .filter(key => previous.inputs[key] !== version.inputs[key]) : [];
  const confirmation = review.sourceConfirmation;
  if (!freshlyJoined && (changed.length || (version.downloads.length && !same)) &&
    !(confirmation?.id === version.id && confirmation.file === 'final.mp4' && confirmed(confirmation.reviewer) && confirmed(confirmation.note))) {
    return { changed, candidates: ['final.mp4', ...version.downloads],
      next: version.downloads.length ? `final.mp4와 ${version.downloads.join(', ')} 중 이번 회차의 영상을 확인하세요.`
        : `${changed[0]} 변경 전의 합본입니다. 이번 편집에 사용할 원본을 확인하세요.` };
  }
  if (previous?.id !== version.id) {
    if (previous) {
      const history = join(project, '검수기록');
      mkdirSync(history, { recursive: true });
      const archived = join(history, digest(previous).slice(0, 16) + '.json');
      try { writeFileSync(archived, JSON.stringify(previous, null, 2) + '\n', { flag: 'wx' }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const tmp = join(project, `.합본기록-${process.pid}.tmp`);
    const { video, inputs, materials, id } = version;
    writeFileSync(tmp, JSON.stringify({ id, video, inputs, materials, ...(confirmation && { confirmation }) }, null, 2) + '\n');
    renameSync(tmp, join(project, file));
  }
}
