import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileHash, projectFile } from './higgsfield-media.mjs';
import { readJson, sha256 } from './project-files.mjs';
import { uploadPlan } from './higgsfield-mcp-cache.mjs';
import { previewImage, videoReference } from './reference-image.mjs';

// 컷 프롬프트의 연출 본문 상한(한국어 약 400자, 영어는 비슷한 분량인 약 800자).
// 머리줄, 참조 이미지 대응, 대사 줄, 모든 컷에 들어가는 고정 안내 문장은 세지 않는다.
export const PROMPT_LIMIT = 400;
const fixedLines = [/^\d+화 \d+번 컷 · /, /^참조 이미지 \d+ = /, /^[^\n:：]{1,40}(?: \([^)]*\))?: “[\s\S]*”$/,
  /^카메라 시점이 바뀐다\./, /^등장 배우: /, /^편집 메모는 동작과 소리의/, /^대화 중에는 지정한 거리와/,
  /^속도가 따로 지정되지 않은 대사만/, /^배경음악 없이 생성한다\.$/, /^대사 없음\.$/];
const feature = /흉터|주근깨|모반|반점|문신|(?:^|[\s(,])점(?=[이을은과도,.\s]|$)|\b(?:moles?|scars?|freckles?|birthmarks?|tattoos?)\b/i;
const emphasis = /크게|큰|커다란|뚜렷|선명|강조|눈에 띄|도드라|두드러|진하게|짙게|확대|\b(?:large|big|prominent|visible|noticeable|clearly|emphasi[sz]ed?|bold)\b/i;

export function promptBody(prompt) {
  return prompt.split('\n').map(line => line.trim()).filter(line => line && !fixedLines.some(re => re.test(line))).join('\n');
}

// 연출 본문이 길면 경고와 축약 지침을 돌려준다. 생성 모델은 긴 본문에서 일부 문장을 과장해 그리기 쉽다.
export function promptWarnings(prompt) {
  const body = promptBody(prompt);
  const hangul = (body.match(/[가-힣]/g) ?? []).length;
  const limit = hangul * 2 >= body.replace(/\s/g, '').length ? PROMPT_LIMIT : PROMPT_LIMIT * 2;
  if (body.length <= limit) return [];
  return [`컷 프롬프트의 연출 본문이 ${body.length}자로 권장 상한 ${limit}자를 넘습니다. 제출 전에 감독이 콘티에서 이 컷의 행동 하나·카메라·첫 화면만 남기고, 앞 컷과 같은 동선·현장음, 외형 묘사, 분위기 수식어를 덜어 다시 내보내세요. 대사는 줄이지 않습니다.`];
}

// 인물 외형 특징(점·흉터 등)은 기준 사진에 맡긴다. 글로 크기나 강조를 덧붙인 문장은 제출하지 않는다.
export function promptIssues(prompt) {
  const exaggerated = promptBody(prompt).split(/(?<=[.!?。])\s+|\n/).find(sentence => feature.test(sentence) && emphasis.test(sentence));
  return exaggerated ? [`인물 외형 특징(점·흉터 등)은 기준 사진에 맡기고 글로 크기나 강조를 덧붙이지 마세요: “${exaggerated.trim()}” 문장을 콘티에서 빼고 다시 내보내세요.`] : [];
}

function panelSettings(project, roles = []) {
  const read = name => { const path = projectFile(project, name); return existsSync(path) ? readJson(path) : {}; };
  const cast = read('cast.json'), art = read('art.json');
  const pools = { 인물: cast.characters, 장소: art.scenes, 소품: art.props };
  return roles.map(role => {
    const [kind, ...rest] = String(role).split(' ');
    const name = rest.join(' ');
    const item = (Array.isArray(pools[kind]) ? pools[kind] : []).find(entry => entry?.name === name || entry?.id === name);
    return item?.image?.panel;
  });
}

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
  const issues = promptIssues(prompt);
  if (issues.length) throw new Error(issues.join('\n'));
  const refs = [...(block.match(/^  - 참조 이미지 · (.+)$/m)?.[1] ?? '').matchAll(/`([^`]+)`/g)].map(m => m[1]);
  if (JSON.stringify(refs) !== JSON.stringify(shot.references)) throw new Error('인계본의 참조 목록과 제출할 목록이 다릅니다.');
  const roles = shot.referenceRoles;
  const promptLines = new Set(prompt.split('\n'));
  if (refs.length && (!Array.isArray(roles) || roles.length !== refs.length || !refs.every((_, i) =>
    typeof roles[i] === 'string' && roles[i].trim() && promptLines.has(`참조 이미지 ${i + 1} = ${roles[i]}`)))) {
    throw new Error('콘티에서 컷별 참조 사진과 배역·장소 시점·소품의 대응을 확인하고 인계본을 다시 내보내세요.');
  }
  for (const ref of refs) if (!statSync(projectFile(project, ref), { throwIfNoEntry: false })?.isFile()) throw new Error('참조 이미지를 준비하세요: ' + ref);
  // 여러 칸 설정 시트는 대표 큰 칸만 잘라 영상 참조로 올린다. 원본 시트와 인계본 경로는 그대로 둔다.
  const panels = panelSettings(project, refs.length ? roles : []);
  const prepared = refs.map((ref, i) => videoReference(project, ref, panels[i]));
  const uploads = prepared.map(item => item.file);
  const result = { episode, cut, prompt, references: uploads, previousCut: shot.previousCut };
  const warnings = promptWarnings(prompt);
  if (warnings.length) result.promptWarnings = warnings;
  if (refs.length) {
    result.referenceRoles = roles;
    const cropped = prepared.filter(item => item.source);
    if (cropped.length) result.sheetPanels = cropped;
    result.uploads = uploadPlan(project, uploads);
    result.preview = previewImage(project, uploads).file;
  }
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
