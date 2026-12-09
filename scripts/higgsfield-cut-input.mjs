import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileHash, projectFile } from './higgsfield-media.mjs';
import { readJson, sha256 } from './project-files.mjs';

function recurringVoices(project, shots, shot) {
  const speakers = new Set(shot.lines.map(line => line.speaker));
  const repeated = [...speakers].filter(name => shots.some(other => other.episode === shot.episode && other.cut !== shot.cut
    && other.lines.some(line => line.speaker === name)));
  if (!repeated.length) return [];
  const file = projectFile(project, '배역음성.json');
  const cast = existsSync(file) ? readJson(file) : null;
  return repeated.map(speaker => {
    const voice = cast && Object.hasOwn(cast, speaker) ? cast[speaker] : null;
    const source = typeof voice?.source === 'string' && voice.source.trim();
    if (!source || !['참조 음원', '고정 보이스', '후시녹음'].includes(voice.method)) {
      throw new Error(`구현 담당이 감독과 ${speaker}의 목소리를 정한 뒤 배역음성.json에 method와 source를 기록하세요. docs/production-feedback.md의 배역별 음성을 참고하세요.`);
    }
    const entry = { speaker, method: voice.method, source };
    if (voice.method === '참조 음원') {
      const audio = projectFile(project, source);
      if (!statSync(audio, { throwIfNoEntry: false })?.isFile()) throw new Error('참조 음원을 준비하세요: ' + source);
      const stream = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_type',
        '-of', 'csv=p=0', audio], { encoding: 'utf8', windowsHide: true });
      if (stream.trim() !== 'audio') throw new Error('참조 음원에 오디오 트랙이 없습니다: ' + source);
      entry.sha256 = fileHash(audio);
    }
    return entry;
  });
}

export function cutInput(project, episode, cut, video, seconds) {
  if (![episode, cut].every(n => Number.isSafeInteger(n) && n > 0)) throw new Error('회차와 컷 번호를 확인하세요.');
  const folder = projectFile(project, 'production/higgsfield');
  const plan = readJson(projectFile(folder, 'handoff.json'));
  const shot = plan.shots.find(s => s.episode === episode && s.cut === cut);
  if (!shot || !Object.hasOwn(shot, 'previousCut')) throw new Error('현재 콘티에서 컷별 인계본을 다시 내보내세요.');
  const sheet = readFileSync(projectFile(folder, plan.checklist.file), 'utf8').replaceAll('\r\n', '\n');
  const blocks = sheet.split(/^(?=- \[[ xX]\] \d+화 콘티 컷 \d+ ·)/m);
  const prefix = new RegExp(`^- \\[[ xX]\\] ${episode}화 콘티 컷 0*${cut} ·`);
  const matches = blocks.filter(s => prefix.test(s));
  const block = matches.length === 1 ? matches[0] : '';
  const prompt = block.match(/^  ```text\n([\s\S]*?)^  ```$/m)?.[1]?.replace(/^  /gm, '').trim();
  if (!prompt) throw new Error('선택한 확인표에 해당 컷의 생성 프롬프트가 하나 있어야 합니다.');
  if (sha256(prompt) !== shot.promptSha256) throw new Error('확정 콘티와 제출 본문이 다릅니다. 연결 지시와 대사를 대조하고 의도한 수정은 콘티에서 다시 내보내세요.');
  const refs = [...(block.match(/^  - 참조 이미지 · (.+)$/m)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map(m => m[1]);
  if (JSON.stringify(refs) !== JSON.stringify(shot.references)) throw new Error('인계본의 참조 목록과 제출할 목록이 다릅니다.');
  const roles = shot.referenceRoles;
  const promptLines = new Set(prompt.split('\n'));
  if (refs.length && (!Array.isArray(roles) || roles.length !== refs.length || !refs.every((_, i) =>
    typeof roles[i] === 'string' && roles[i].trim() && promptLines.has(`참조 이미지 ${i + 1} = ${roles[i]}`)))) {
    throw new Error('콘티에서 컷별 참조 사진과 배역·장소 시점·소품의 대응을 확인하고 인계본을 다시 내보내세요.');
  }
  for (const ref of refs) if (!statSync(projectFile(project, ref), { throwIfNoEntry: false })?.isFile()) throw new Error('참조 이미지를 준비하세요: ' + ref);
  const result = { episode, cut, prompt, references: refs, previousCut: shot.previousCut };
  if (refs.length) result.referenceRoles = roles;
  const voices = recurringVoices(project, plan.shots, shot);
  if (voices.length) result.voices = voices;
  if (shot.previousCut === null) {
    if (video !== undefined || seconds !== undefined) throw new Error('독립 컷에는 이전 프레임을 연결하지 않습니다.');
    return result;
  }
  if (!video || !existsSync(video) || !/^\d+(?:\.\d+)?$/.test(seconds ?? '')) {
    throw new Error(`${shot.previousCut}번 컷의 실제 영상과 편집에 사용할 마지막 프레임 시각(초)을 지정하세요.`);
  }
  const numbered = parse(video).name.match(/^(?:clip|cut|컷)?[-_ ]*(\d+)$/i);
  if (numbered && Number(numbered[1]) !== shot.previousCut) throw new Error('앞 영상의 컷 번호가 콘티와 다릅니다.');
  const frame = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(seconds), '-i', resolve(video), '-map', '0:v:0', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], { maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (!frame.length) throw new Error('지정한 시각에 영상 프레임이 없습니다.');
  const name = `match-E${episode}-${shot.previousCut}-${sha256(frame).slice(0, 16)}.png`;
  const path = projectFile(folder, name);
  if (!existsSync(path)) writeFileSync(path, frame, { flag: 'wx' });
  else if (!readFileSync(path).equals(frame)) throw new Error('기존 연결 프레임의 내용이 달라졌습니다.');
  return { ...result, previousFrame: { path, source: resolve(video), seconds: Number(seconds),
    ...(shot.previousFrameUse && { use: shot.previousFrameUse }) } };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [project, ep, cut, video, seconds, ...extra] = process.argv.slice(2);
    if (!project || extra.length) throw new Error('작품 폴더, 회차, 컷 번호와 필요 시 앞 영상·시각을 지정하세요.');
    console.log(JSON.stringify(cutInput(resolve(project), Number(ep), Number(cut), video, seconds), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
