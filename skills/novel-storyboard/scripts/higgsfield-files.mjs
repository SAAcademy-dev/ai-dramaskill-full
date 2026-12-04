import { createHash, randomUUID } from 'node:crypto';
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, parse } from 'node:path';
import { higgsfieldGuide } from './handoff.mjs';

const digest = data => createHash('sha256').update(data).digest('hex');

export function uploadName(name) {
  if (typeof name !== 'string' || !/\.txt$/iu.test(name) || /[<>:"/\\|?*\x00-\x1f]/u.test(name)
      || /^\.|^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(name)) {
    throw new Error('작품의 Higgsfield 폴더에 있는 대본 TXT 파일명을 확인하세요.');
  }
  return name;
}

function content(file) {
  if (!existsSync(file)) return null;
  if (!lstatSync(file).isFile()) throw new Error(`일반 파일인지 확인하세요: ${file}`);
  return readFileSync(file);
}

// 완전히 쓴 임시 파일만 공개한다. 사용자가 먼저 저장한 파일은 교체하지 않는다.
function save(file, data, createOnly = false) {
  const tmp = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(tmp, data, { flag: 'wx' });
    if (createOnly) linkSync(tmp, file);
    else renameSync(tmp, file);
  } finally { rmSync(tmp, { force: true }); }
}

function candidate(dir, name, data) {
  const { name: stem, ext } = parse(name);
  const id = digest(data).slice(0, 12);
  for (let n = 0; ; n++) {
    const file = n === 0 ? name : `${stem}-${id}${n > 1 ? '-' + n : ''}${ext}`;
    const path = join(dir, file);
    const existing = content(path);
    if (existing?.equals(data)) return file;
    if (existing) continue;
    try { save(path, data, true); return file; }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}

function publishSheet(dir, name, text, previous) {
  const data = Buffer.from(text);
  const hash = digest(data);
  const path = join(dir, name);
  const primary = content(path);
  if (!primary) {
    save(path, data, true);
    return { file: name, hash };
  }
  if (primary.equals(data)) return { file: name, hash };
  const knownName = new RegExp(`^${parse(name).name}(?:\\.generated(?:-[a-f0-9]{12}(?:-\\d+)?)?)?\\.md$`);
  if (previous?.hash === hash && knownName.test(previous.file)) {
    if (content(join(dir, previous.file))) return previous; // 같은 판본에 남긴 체크와 메모
  }
  if (previous?.file === name && digest(primary) === previous.hash) {
    save(path, data);
    return { file: name, hash };
  }
  return { file: candidate(dir, name.replace('.md', '.generated.md'), data), hash };
}

export function publishHiggsfield(dir, pack, { choice, confirmation } = {}) {
  mkdirSync(dir, { recursive: true });
  if (choice) uploadName(choice);
  const stateFile = join(dir, 'handoff.json');
  const previous = content(stateFile);
  let prior;
  if (previous) {
    try { prior = JSON.parse(previous); }
    catch { throw new Error(`Higgsfield 자료 목록을 읽을 수 없습니다. ${stateFile}을 보관한 뒤 다시 내보내세요.`); }
  }
  const script = Buffer.from(pack.script);
  const primary = content(join(dir, 'script.txt'));
  const current = candidate(dir, !primary || primary.equals(script) ? 'script.txt' : 'script.generated.txt', script);
  const selected = choice || (current === 'script.txt' ? current : null);
  const selectedBytes = selected && content(join(dir, selected));
  const differs = selectedBytes?.length > 0 && !selectedBytes.equals(script);
  // 대본 선택은 영상 해상도와 별개다. 기존 작품에서 확인한 TXT 판본을 그대로 이어 간다.
  const { heading, ratio, style } = pack.settings;
  const choiceBasis = differs ? digest(JSON.stringify([selected, digest(selectedBytes), digest(script), { heading, ratio, style }])) : null;
  const choiceKey = differs ? (prior?.choiceBasis === choiceBasis && prior.selectionId || randomUUID()) : null;
  const upload = selectedBytes?.length && (!differs || confirmation === choiceKey) ? selected : null;
  const castWorld = publishSheet(dir, 'cast-world.md', pack.castWorld, prior?.castWorld);
  const checklist = publishSheet(dir, 'checklist.md', pack.checklist, prior?.checklist);
  const guide = higgsfieldGuide(pack.settings, { upload, current, other: choice || 'script.txt', castWorld: castWorld.file, checklist: checklist.file });
  const state = { title: pack.settings.heading, settings: pack.settings, episodes: pack.episodes, shots: pack.shots, images: pack.images,
    current, upload, choiceBasis, selectionId: choiceKey, choiceKey: upload ? null : choiceKey, castWorld, checklist, guideHash: digest(guide) };
  const readme = join(dir, 'README.md');
  const original = content(readme);
  if (original?.toString() !== guide) {
    if (original && digest(original) !== prior?.guideHash) candidate(dir, 'README.previous.md', original);
    save(readme, guide);
  }
  const json = JSON.stringify(state, null, 2) + '\n';
  if (previous?.toString() !== json) save(stateFile, json);
  return state;
}
