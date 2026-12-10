import { spawnSync } from 'node:child_process';
import { closeSync, constants, copyFileSync, existsSync, linkSync, lstatSync, mkdirSync, mkdtempSync, openSync,
  readSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import { clipDialogueIssue, editRangeIssue, joinClips, probe } from './join-clips.mjs';
import { fileSha256, readJson, sha256 } from './project-files.mjs';

export const inbox = 'clips/higgsfield';
export const rangesFile = inbox + '/편집구간.json';
export const confirmationFile = inbox + '/수신확인.json';
export const digest = sha256;

// 아카이브 이름과 작품 상대 경로에 Windows와 macOS에서 같은 경계를 적용한다.
function portable(name) {
  return typeof name === 'string' && name.split('/').every(part => part && part !== '.' && part !== '..'
    && !/[<>:"\\|?*\x00-\x1f]/u.test(part) && !/[. ]$/u.test(part)
    && !/^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/iu.test(part));
}

export function projectFile(project, name) {
  if (!portable(name)) throw new Error(`작품 안의 상대 경로를 확인하세요: ${name}`);
  let path = project;
  for (const part of name.split('/')) {
    path = join(path, part);
    if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`바로가기 대신 작품 안의 실제 파일을 사용하세요: ${name}`);
  }
  return path;
}

export function fileHash(file) {
  if (!existsSync(file)) return null;
  if (!statSync(file).isFile()) throw new Error(`일반 파일인지 확인하세요: ${file}`);
  return fileSha256(file);
}

export function readRecord(project, name) {
  const path = projectFile(project, name);
  if (!existsSync(path)) return null;
  try { return readJson(path); }
  catch { throw new Error(`${name}을 읽을 수 없습니다. 해당 기록을 보존하고 형식을 확인하세요.`); }
}

function identify(name, episode) {
  const parts = name.split('/');
  const stem = parts.pop().replace(/\.mp4$/i, '');
  if (parts.some(p => /^(?:__MACOSX|Cast & World|references?|assets|images)$/i.test(p))) return null;
  const epNumber = /^(?:episode|ep|e|회차)[ _-]*(\d+)$/i;
  const dirEpisode = parts.map(p => p.match(epNumber)).find(Boolean);
  if (dirEpisode && Number(dirEpisode[1]) !== episode) return null;
  const isClips = parts.some(p => /^(?:episode[ _-]+)?clips?$/i.test(p));
  const isEpisodes = !isClips && parts.some(p => /^episodes$/i.test(p));
  const ep = stem.match(epNumber) || (isEpisodes && stem.match(/^(\d+)$/));
  if (ep && !isClips) return Number(ep[1]) === episode ? { kind: 'episode' } : null;
  const pair = stem.match(/^E(?:P)?(\d+)[ _-]+(?:cut|clip|shot)?[ _-]*(\d+)$/i);
  if (pair && Number(pair[1]) !== episode) return null;
  const cut = pair?.[2] || stem.match(/^(?:clip|cut|shot|컷)?[ _-]*(\d+)$/i)?.[1];
  if (isEpisodes) return { kind: 'episode', unidentified: true };
  if (cut) return { kind: 'clip', cut: Number(cut) };
  return { kind: 'unknown' };
}

function archiveCommand(archive, tool, args, options) {
  const run = spawnSync(tool, args, { windowsHide: true, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, ...options });
  if (run.error?.code === 'ENOENT') throw new Error(`ZIP을 읽을 ${tool}가 없습니다. ${basename(archive)}을 풀어 받은 폴더를 채팅에 넣으세요.`);
  if (run.error || run.status !== 0) throw new Error(`${basename(archive)}을 읽을 수 없습니다. 같은 프로젝트에서 ZIP을 다시 내려받으세요.`);
  return run.stdout;
}

// Windows tar의 목록은 활성 ANSI 코드 페이지에서 표현할 수 없는 파일명을 잃는다.
function windowsZip(archive, target = '', members = []) {
  const script = `
    $ErrorActionPreference = 'Stop'
    [Console]::InputEncoding = [Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    $zip = [IO.Compression.ZipFile]::OpenRead($env:DRAMA_ZIP_FILE)
    try {
      if (!$env:DRAMA_ZIP_OUTPUT) {
        [Console]::Write((ConvertTo-Json -Compress -InputObject @($zip.Entries | ForEach-Object { $_.FullName })))
      } else {
        $i = 0
        foreach ($name in (ConvertFrom-Json ([Console]::In.ReadToEnd()))) {
          $i++
          $entry = $zip.GetEntry($name)
          $inputStream = $entry.Open()
          try {
            $targetPath = [IO.Path]::Combine($env:DRAMA_ZIP_OUTPUT, "$i.mp4")
            $outputStream = [IO.File]::Open($targetPath, [IO.FileMode]::CreateNew)
            try {
              $inputStream.CopyTo($outputStream)
              if ($outputStream.Length -ne $entry.Length) { throw 'Incomplete ZIP entry' }
            } finally { $outputStream.Dispose() }
          } finally { $inputStream.Dispose() }
        }
      }
    } finally { $zip.Dispose() }`;
  return archiveCommand(archive, 'powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, DRAMA_ZIP_FILE: archive, DRAMA_ZIP_OUTPUT: target }, input: JSON.stringify(members),
  });
}

function zipMember(archive, member, output) {
  const nativeTar = process.platform === 'darwin';
  const pattern = member?.replaceAll('[', '[[]');
  const args = nativeTar ? (member ? ['-xOf', archive, '--', pattern] : ['-tf', archive])
    : (member ? ['-p', archive, pattern] : ['-Z1', archive]);
  return archiveCommand(archive, nativeTar ? 'tar' : 'unzip', args, { stdio: ['ignore', output ?? 'pipe', 'pipe'] });
}

function archiveMedia(project, source, episode) {
  const archive = projectFile(project, source);
  const head = Buffer.alloc(4);
  const fd = openSync(archive, 'r');
  try { readSync(fd, head); } finally { closeSync(fd); }
  if (!['504b0304', '504b0506'].includes(head.toString('hex'))) throw new Error(`${source}을 ZIP으로 열 수 없습니다. 다운로드를 확인하세요.`);
  const windows = process.platform === 'win32';
  const listing = windows ? JSON.parse(windowsZip(archive)) : zipMember(archive).split(/\r?\n/);
  const entries = [];
  const seen = new Set();
  for (const member of listing) {
    if (!member || member === './') continue;
    const name = member.replace(/^\.\//, '').replace(/\/$/, '');
    if (!portable(name)) throw new Error(`${source} 안에 지원하지 않는 경로가 있습니다. 서비스에서 받은 원본 ZIP을 확인하세요.`);
    if (!/\.mp4$/i.test(member)) continue;
    const key = name.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw new Error(`${source}에 같은 영상 이름이 겹칩니다. 원본 ZIP을 확인하세요.`);
    seen.add(key);
    const role = identify(name, episode);
    if (role) entries.push({ member, name, ...role });
  }
  const archiveHash = fileHash(archive);
  const cache = `${inbox}/받은-${archiveHash.slice(0, 16)}-E${episode}`;
  const dest = projectFile(project, cache);
  // ZIP 경로로 압축을 풀지 않는다. 선택한 멤버의 바이트만 새 일반 파일로 받는다.
  const media = entries.map((entry, i) => ({ ...entry, file: `${cache}/${i + 1}.mp4` }));
  if (!existsSync(dest) && media.length) {
    const tmp = mkdtempSync(join(dirname(dest), '.zip-'));
    try {
      if (windows) windowsZip(archive, tmp, media.map(e => e.member));
      else for (const [i, entry] of media.entries()) {
        const out = openSync(join(tmp, `${i + 1}.mp4`), 'wx');
        try { zipMember(archive, entry.member, out); } finally { closeSync(out); }
      }
      try { renameSync(tmp, dest); }
      catch (e) { if (!existsSync(dest) || !['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(e.code)) throw e; }
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  }
  return media;
}

function folderMedia(project, dir, episode, nested = true) {
  const media = [];
  function walk(relativeDir) {
    const base = relativeDir ? dir + '/' + relativeDir : dir;
    for (const entry of readdirSync(projectFile(project, base), { withFileTypes: true })) {
      const name = relativeDir ? relativeDir + '/' + entry.name : entry.name;
      if (entry.isDirectory() && nested && !/^(?:\.|__MACOSX|받은-|보충-|Cast & World$|references?$|assets$|images$)/i.test(entry.name)) walk(name);
      if (!entry.isFile() || !/\.mp4$/i.test(entry.name)) continue;
      const role = identify(name, episode);
      if (role) media.push({ ...role, name, file: base + '/' + entry.name });
    }
  }
  walk('');
  return media.sort((a, b) => a.file.localeCompare(b.file, 'en'));
}

function sources(project) {
  const paths = [];
  for (const [dir, prefix] of [[project, ''], [projectFile(project, inbox), inbox + '/']]) {
    for (const f of readdirSync(dir, { withFileTypes: true })) {
      if (f.isFile() && /\.zip$/i.test(f.name) && (prefix || /^(?:download|export|episode|higgsfield)(?:[ ._-]|$)/i.test(f.name))) paths.push(prefix + f.name);
      if (!prefix && f.isDirectory() && /^(?:download|export|higgsfield)$/i.test(f.name)) paths.push(f.name);
    }
  }
  return paths;
}

export function hasReceivedMedia(project, episode) {
  return sources(project).length > 0 || folderMedia(project, inbox, episode).some(m => m.kind !== 'unknown');
}

function mediaProbe(project, file) {
  try { return probe(projectFile(project, file)); }
  catch (e) {
    if (e.code === 'ENOENT' && e.path === 'ffprobe') throw e;
    throw new Error(`${file}을 재생할 수 없습니다. 같은 프로젝트에서 해당 영상만 다시 내려받으세요.`);
  }
}

function clipPlans(files, groups, media, shots) {
  const numbers = groups ?? shots.map(s => [s.cut]);
  if (!Array.isArray(numbers) || numbers.length !== files.length || !numbers.every(g => Array.isArray(g) && g.length)
      || JSON.stringify(numbers.flat()) !== JSON.stringify(shots.map(s => s.cut))) return null;
  const clips = files.map(file => media.find(m => m.file === file));
  if (clips.some(m => m.kind === 'episode')) return null;
  if (numbers.every(g => g.length === 1)) {
    if (clips.some((m, i) => m.cut !== undefined && m.cut !== numbers[i][0])) return null;
  } else {
    const numbered = clips.map(m => m.cut).filter(Number.isInteger);
    if (numbered.some((n, i) => i > 0 && n <= numbered[i - 1])) return null;
  }
  const byNumber = new Map(shots.map(s => [s.cut, s]));
  return numbers.map(group => group.map(n => byNumber.get(n)));
}

// 같은 작업 ID는 확인한 파일 하나의 컷 묶음 안에서만 공유할 수 있다.
function allClipJobsReady(plans, readyJobs) {
  if (!plans?.length || !readyJobs) return false;
  const used = new Set();
  for (const group of plans) {
    const id = readyJobs[group[0].cut];
    if (!id || used.has(id) || !group.every(({ cut }) => readyJobs[cut] === id)) return false;
    used.add(id);
  }
  return true;
}

export function higgsfieldRangeHash(project, shots, selection = readRecord(project, confirmationFile)) {
  if (selection?.kind !== 'clips' || !shots?.length) return fileHash(projectFile(project, rangesFile));
  const ranges = readRecord(project, rangesFile) ?? {};
  if (typeof ranges !== 'object' || Array.isArray(ranges)) throw new Error(`${rangesFile}의 컷별 편집 구간을 확인하세요.`);
  const groups = selection.cutGroups ?? shots.map(s => [s.cut]);
  if (!Array.isArray(groups) || groups.some(group => !Array.isArray(group) || !group.length)
      || JSON.stringify(groups.flat()) !== JSON.stringify(shots.map(s => s.cut))) {
    throw new Error(`${confirmationFile}에서 수신 파일 순서와 대응하는 콘티 컷을 확인하세요.`);
  }
  const used = {};
  for (const group of groups) {
    const key = String(group[0]).padStart(2, '0');
    if (Object.hasOwn(ranges, key)) used[key] = ranges[key];
  }
  return Object.keys(used).length ? digest(JSON.stringify(used)) : null;
}

// 원본 영상·ZIP은 읽기만 한다. 실제 파일과 회차를 대조한 기록이 맞아야 합본으로 진행한다.
export function receiveHiggsfield(project, { source, episode, shots, version, receipt, destination, ready, readyJobs,
  generationPending = false, stopBeforeJoin = false, requireReadyJobs = false }) {
  const paths = source ? [source] : sources(project);
  if (paths.length > 1) return { stage: '수신 파일 선택', candidates: paths,
    next: '이번 회차에서 받은 ZIP이나 풀어 둔 폴더 하나를 확인하세요.' };
  let media = [];
  const selected = paths[0];
  if (selected) {
    const path = projectFile(project, selected);
    if (!existsSync(path)) return { stage: '수신 파일 확인', file: selected, next: `이번에 받은 ${selected} 파일이나 폴더를 채팅에 넣으세요.` };
    if (statSync(path).isDirectory()) media = folderMedia(project, selected, episode);
    else if (extname(path).toLowerCase() === '.zip') media = archiveMedia(project, selected, episode);
    else if (/\.mp4$/i.test(path)) media = [{ kind: 'episode', name: basename(path), file: selected }];
    else throw new Error(`${selected} 대신 받은 ZIP, 폴더 또는 회차 MP4를 확인하세요.`);
  }
  if (!selected) media = folderMedia(project, inbox, episode).filter(m => generationPending || m.kind !== 'unknown');
  if (!media.length) return selected ? { stage: '수신 파일 확인', file: selected, next: `${selected}에서 ${episode}화 영상이 있는 폴더를 확인하세요.` } : null;
  const hashes = media.map(m => [m.file, fileHash(projectFile(project, m.file))]);
  let supplementDir = inbox;
  if (selected && selected !== inbox) {
    supplementDir += '/보충-' + digest(JSON.stringify([version, receipt, selected, hashes])).slice(0, 16);
    if (existsSync(projectFile(project, supplementDir))) {
      const extra = folderMedia(project, supplementDir, episode, false).filter(m => m.kind === 'clip' && shots.some(s => s.cut === m.cut)
        && !media.some(original => original.kind === 'clip' && original.cut === m.cut));
      media.push(...extra);
      hashes.push(...extra.map(m => [m.file, fileHash(projectFile(project, m.file))]));
    }
  }
  const groups = new Map(shots.map(s => [s.cut, media.filter(m => m.kind === 'clip' && m.cut === s.cut)]));
  const missing = [...groups].filter(([, files]) => !files.length).map(([cut]) => cut);
  const whole = media.filter(m => m.kind === 'episode');
  const unknown = media.filter(m => m.kind === 'unknown');
  const individual = media.filter(m => m.kind !== 'episode');
  const useClips = !whole.length || individual.length > 0;
  const partial = useClips && missing.length > unknown.length;
  const proposed = !useClips && whole.length === 1 ? [whole[0].file]
    : [...groups.values()].every(files => files.length === 1) ? [...groups.values()].map(files => files[0].file) : [];
  if (hashes.some(([, hash]) => !hash)) throw new Error('풀어 둔 수신 영상이 빠졌습니다. 받은 원본 ZIP을 새 폴더에 풀어 확인하세요.');
  const id = digest(JSON.stringify([version, receipt, selected, hashes]));
  const confirmation = { id, kind: useClips ? 'clips' : 'episode', files: proposed };
  const checked = readRecord(project, confirmationFile);
  const files = checked?.files;
  const known = checked?.id === id && Array.isArray(files) && new Set(files).size === files.length && files.every(f => media.some(m => m.file === f));
  const plans = known && checked.kind === 'clips' && clipPlans(files, checked.cutGroups, media, shots);
  const episodeChecked = known && checked.kind === 'episode' && files.length === 1 && !partial && media.some(m => m.file === files[0] && m.kind !== 'clip');
  if (stopBeforeJoin || !episodeChecked && !plans) {
    const details = { media, shots, confirmation, file: confirmationFile };
    if (partial) {
      if (generationPending && unknown.length) return { ...details, stage: '클립 대조', file: unknown[0].file, destination,
        next: `받은 ${unknown[0].name}을 열어 어느 회차의 몇 번 컷인지 확인하고 해당 번호로 연결하세요.` };
      const readyIds = shots.map(s => readyJobs?.[s.cut]);
      if (individual.every(m => m.kind === 'clip') && readyIds.every(Boolean) && new Set(readyIds).size === individual.length && individual.length < shots.length) {
        return { ...details, stage: '클립 대조', resultFile: individual[0].file, destination,
          next: `받은 클립 ${individual.length}개(${individual.map(m => m.name).join(', ')})를 열어 파일마다 이어지는 콘티 컷 묶음과 순서를 확인하세요.` };
      }
      mkdirSync(projectFile(project, supplementDir), { recursive: true });
      return { ...details, stage: '영상 수신', missingCuts: missing, supplementDir, destination,
        next: `받은 클립과 기존 프로젝트의 ${episode}화 ${missing[0]}번 컷을 대조해 빠진 컷만 받으세요.` };
    }
    if (requireReadyJobs && useClips && proposed.length && !allClipJobsReady(shots.map(shot => [shot]), readyJobs)) {
      return { ...details, stage: '준비 상태 확인', destination,
        next: `받은 ${episode}화 개별 MP4의 컷 번호를 현재 판본의 완료된 작업 ID와 대조하세요.` };
    }
    const preview = proposed.map(file => ({ file, sourceSeconds: mediaProbe(project, file).duration }));
    return { ...details, preview, stage: useClips ? '클립 대조' : '회차 대조',
      next: useClips ? `받은 클립을 재생해 ${episode}화 콘티의 컷 순서와 대조하세요.`
        : `받은 영상이 기존 프로젝트의 ${episode}화 완성본인지 재생해 확인하세요.` };
  }
  const inputs = files.map(f => projectFile(project, f));
  const final = projectFile(project, 'final.mp4');
  const infos = files.map(f => mediaProbe(project, f));
  const confirmedCuts = shots.map(shot => shot.cut);
  if (!ready && !allClipJobsReady(plans, readyJobs)) return { stage: '준비 상태 확인', confirmedCuts, destination,
    next: `기존 프로젝트에서 ${episode}화의 모든 클립이 Ready인지 확인하세요.` };
  if (existsSync(final)) return { stage: '기존 합본 보관', confirmedCuts, file: 'final.mp4', next: '확인한 새 회차를 저장할 수 있도록 기존 합본을 이전 판본으로 보관하세요.' };
  if (checked.kind === 'episode') {
    const tmp = mkdtempSync(join(project, '.episode-'));
    try {
      const copy = join(tmp, 'episode.mp4');
      copyFileSync(inputs[0], copy, constants.COPYFILE_EXCL);
      linkSync(copy, final);
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  } else {
    const selections = readRecord(project, rangesFile) ?? {};
    if (typeof selections !== 'object' || Array.isArray(selections)) throw new Error(`${rangesFile}의 컷별 편집 구간을 확인하세요.`);
    const ranges = plans.map(group => selections[String(group[0].cut).padStart(2, '0')]);
    const edits = [];
    for (const [i, group] of plans.entries()) {
      const card = String(group[0].cut).padStart(2, '0');
      const plannedSeconds = group.reduce((sum, s) => sum + s.seconds, 0);
      const reason = editRangeIssue(infos[i], ranges[i], plannedSeconds);
      if (reason) edits.push({ card, cuts: group.map(s => s.cut), clip: files[i], plannedSeconds, sourceSeconds: infos[i].duration, reason });
      const sound = (!reason || !infos[i].audio) && clipDialogueIssue(infos[i], ranges[i], group);
      if (sound) return { stage: '수정 필요', confirmedCuts, file: files[i], next: `${episode}화 ${sound}` };
    }
    if (edits.length) return { stage: '클립 편집', confirmedCuts, edits, file: rangesFile, next: `${edits[0].card}번 클립을 재생해 콘티에서 쓸 시작과 끝을 확인하세요.` };
    joinClips(final, inputs, ranges, plans);
  }
  return { received: true, confirmedCuts, freshlyJoined: checked.kind === 'clips', source: selected || inbox,
    files: [...new Set([...(selected && !statSync(projectFile(project, selected)).isDirectory() ? [selected] : []), ...files])] };
}
