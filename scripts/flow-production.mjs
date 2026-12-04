import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { decode } from '../skills/character-refs/scripts/png.mjs';
import { flowCardId, flowCardLabel, flowCardMarkdown, flowDestination, INPUT_GUIDE } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { readReceipt, serviceProjectUrl } from './service-receipt.mjs';
import { readJson, readText } from './project-files.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
export const registrationFile = 'image-registration-flow.json';

export function flowOptions(board, field, inputOnly, request = '') {
  const requested = field('제작 회차') ?? field('회차');
  const episode = requested ? Number(requested.match(/^(?:E|제\s*)?(\d+)\s*(?:화|회)?$/i)?.[1]) :
    board.episodes?.length === 1 ? board.episodes[0].ep : 1;
  if (!board.episodes?.some(ep => ep.ep === episode)) throw new Error('이번에 제작할 회차를 확인하세요.');
  const args = ['--episode', String(episode)];
  const model = field('영상 모델') || field('모델') || request.match(/[.。]\s*모델\s*[:：]\s*([^\r\n]+)/u)?.[1].trim();
  if (model) args.push('--model', model);
  for (const [label, flag] of [['Flow 요금제', '--plan'], ['Flow 첨부', '--references']]) {
    const value = field(label);
    if (value) args.push(flag, value);
  }
  const selected = field('Flow 입력 모드') ?? field('입력 모드');
  if (selected) {
    const mode = /^(?:Ingredients(?:\/References)?(?: to Video)?|소재|참조)$/i.test(selected) ? 'Ingredients'
      : /^(?:Frames(?: to Video)?|프레임)$/i.test(selected) ? 'Frames'
      : /^(?:Text(?: to Video)?|텍스트)$/i.test(selected) ? 'Text' : selected;
    args.push('--mode', mode);
  }
  const target = inputOnly && field('대상');
  if (inputOnly) args.push('--input-only');
  if (target) {
    const number = /첫/.test(target) && !/\d/.test(target) ? 1 : Number(target.match(/\d+/)?.[0]);
    if (!number || !/컷|콘티|카드/.test(target)) throw new Error('입력할 콘티 컷 또는 생성 카드 번호를 확인하세요.');
    args.push(target.includes('카드') ? '--card' : '--cut', String(number));
  }
  return { args, episode, target, dir: inputOnly ? 'production/입력만' : 'production' };
}

export function flowRegistration(project) {
  const path = join(project, registrationFile);
  if (!existsSync(path)) return null;
  const data = readJson(path);
  if (data?.route !== 'flow' || typeof data.project !== 'string' || !data.project.trim() || !Array.isArray(data.images)) {
    throw new Error(`기존 Flow 프로젝트와 사진 등록 기록을 확인하세요. ${registrationFile}`);
  }
  return data;
}

export function inspectFlowCards(project, manifest, { account, registration, projectUrl, inputOnly, imagesInService }) {
  const projectRef = registration?.project;
  if (projectUrl && !serviceProjectUrl(projectUrl, 'flow')) throw new Error('제작요청.md의 Flow 프로젝트 주소에 실제 프로젝트 URL을 기록하세요.');
  if (projectRef?.includes('://') && !serviceProjectUrl(projectRef, 'flow')) throw new Error('사진을 등록한 Google Flow 프로젝트 주소를 확인하세요.');
  if (projectUrl && projectRef?.includes('://') && serviceProjectUrl(projectUrl, 'flow') !== serviceProjectUrl(projectRef, 'flow')) {
    throw new Error('사진을 등록한 프로젝트와 요청한 프로젝트가 다릅니다. 지정한 프로젝트의 사진을 확인하세요.');
  }
  const url = projectUrl || serviceProjectUrl(projectRef, 'flow');
  const hashes = new Map();
  const clipDir = 'clips/flow';
  mkdirSync(join(project, clipDir), { recursive: true });
  return manifest.map(card => {
    const unit = flowCardId(card);
    const clip = `${clipDir}/${unit}.mp4`;
    const job = `${clipDir}/${unit}.job.txt`;
    const ingredients = card.ingredients.map(photo => {
      const path = join(project, photo.file);
      if (!hashes.has(path) && existsSync(path)) {
        const rel = relative(realpathSync(project), realpathSync(path));
        if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) throw new Error(`작품에 보관한 참조 사진을 지정하세요: ${photo.file}`);
        const bytes = readFileSync(path);
        if (photo.kind === '프레임') {
          try {
            if (!decode(bytes)) execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', path, '-frames:v', '1', '-f', 'null', '-'], { windowsHide: true, stdio: 'pipe' });
          } catch (error) {
            if (error.code === 'ENOENT') throw error;
            throw new Error(`${photo.label} 이미지를 열 수 없습니다: ${photo.file}`);
          }
        }
        hashes.set(path, hash(bytes));
      }
      const sha256 = hashes.get(path);
      const asset = registration?.images.find(asset => asset.name === photo.label && asset.file === photo.file);
      if (asset && (!/^[a-f\d]{64}$/i.test(asset.sha256) || typeof asset.remote !== 'string' || !asset.remote.trim() || sha256 && asset.sha256 !== sha256)) {
        throw new Error(`${photo.label} 사진과 Flow 등록 기록이 다릅니다. 같은 프로젝트의 미리보기를 대조해 해당 사진을 다시 등록하세요.`);
      }
      return { ...photo, present: Boolean(sha256), sha256: sha256 || asset?.sha256 || null, ...(asset ? { assetRef: asset.remote } : {}) };
    });
    const inputs = [unit, card.sourceCuts, card.prompt, card.model, card.mode, card.aspectRatio, card.length,
      card.seconds, account ?? '', projectRef ?? '', ingredients.map(p => [p.kind, p.label, p.file, p.sha256, p.assetRef ?? ''])];
    // 해상도를 지정하지 않고 접수한 구작은 기존 작업에서 결과를 받는다.
    if (card.resolution && card.resolution !== '720p') inputs.push(card.resolution);
    const version = hash(JSON.stringify(inputs));
    const expected = { service: 'flow', unit, version, ...(url ? { projectUrl: url } : {}),
      ...(projectRef && !projectRef.includes('://') ? { projectId: projectRef } : {}) };
    const receipt = readReceipt(join(project, job), expected);
    const handoff = receipt.record?.handoff;
    let manualReturn = false;
    if (receipt.state === 'unverified' && handoff) {
      const digest = receipt.record.handoffHash;
      const expectedFile = typeof digest === 'string' && /^[a-f\d]{64}$/.test(digest)
        && `production/flow/${unit}-${digest.slice(0, 16)}.md`;
      manualReturn = handoff === expectedFile && existsSync(join(project, handoff)) && hash(readFileSync(join(project, handoff))) === digest;
    }
    const canSubmit = !inputOnly && !card.issue && receipt.state === 'new' && !existsSync(join(project, clip)) &&
      ingredients.every(p => p.assetRef || p.present && (!imagesInService || p.kind === '프레임'));
    return { ...card, ingredients, clip, job, expected, receipt, canSubmit, ...(handoff ? { manualReturn } : {}), submitted: receipt.state === 'valid', ...(inputOnly ? { inputOnly: true } : {}) };
  });
}

/** 영수증 없이 직접 돌려받은 클립·Scenebuilder 합본에도 그때의 회차와 카드 버전을 연결한다. */
export function rememberFlowPlan(project, cards, { hasFinal, multiple, returnedEpisode, save }) {
  const path = join(project, 'clips/flow/카드버전.json');
  const previous = existsSync(path) ? readJson(path) : null;
  const episode = cards[0].ep;
  const versions = Object.fromEntries(cards.map(card => [card.expected.unit, card.expected.version]));
  const earlier = previous?.episodes?.[episode];
  const olderFinal = hasFinal && (previous ? previous.episode !== episode || JSON.stringify(earlier) !== JSON.stringify(versions) :
    multiple && returnedEpisode !== episode);
  if (olderFinal) return { stage: '합본 회차·버전 확인', file: 'final.mp4',
    next: `기존 합본과 ${episode}화의 카드가 같은 작업인지 확인하세요. 이전 합본은 보관하고 이번 회차 결과를 받으세요.` };
  for (const [id, version] of Object.entries(earlier ?? {})) {
    if (version === versions[id]) continue;
    const clip = `clips/flow/${id}.mp4`;
    const job = `clips/flow/${id}.job.txt`;
    if (existsSync(join(project, clip)) || existsSync(join(project, job))) {
      return { stage: '옛 버전 확인', unit: id, clip, job,
        next: `${id}의 기존 작업과 바뀐 콘티·사진을 대조하세요. 이전 결과를 보관하고 변경한 카드는 새 버전 폴더에서 이어가세요.` };
    }
  }
  const snapshot = { episode, episodes: { ...previous?.episodes, [episode]: versions } };
  if (save && JSON.stringify(previous) !== JSON.stringify(snapshot)) {
    const tmp = path + '.' + process.pid + '.tmp';
    writeFileSync(tmp, JSON.stringify(snapshot, null, 2) + '\n');
    renameSync(tmp, path);
  }
  return null;
}

function currentGuide(project, prefix, text) {
  const file = `production/flow/${prefix}-${hash(text).slice(0, 16)}.md`;
  const path = join(project, file);
  mkdirSync(join(project, 'production/flow'), { recursive: true });
  if (!existsSync(path)) writeFileSync(path, text, { flag: 'wx' });
  else if (readText(path) !== text) throw new Error(`직접 수정한 수동 안내를 보관하고 현재 콘티와 대조하세요: ${file}`);
  return file;
}

export function flowStep(project, browser, cards, { inputOnly, browserStatus, projectRef, totalCards }) {
  const problem = !inputOnly && cards.find(c => ['unverified', 'stale'].includes(c.receipt.state) || c.damaged);
  const card = problem || cards.find(c => !c.submitted) || cards[0];
  const url = card.expected.projectUrl || serviceProjectUrl(projectRef, 'flow') || serviceProjectUrl(card.receipt.record?.projectUrl, 'flow') || 'https://flow.google.com/';
  const label = flowCardLabel(card);
  const waiting = cards.filter(c => c.submitted).map(c => c.expected.unit);
  const base = { ...browser, destination: flowDestination(card, url), currentCard: card, cards, waiting,
    ...(projectRef || card.expected.projectUrl ? { serviceProject: projectRef || card.expected.projectUrl } : {}) };
  const manual = ['수동', '첨부 불가', '제어 불가'].includes(browserStatus);
  let stage, next;
  if (browserStatus === '로그인 필요') return { ...base, stage: '로그인', actor: 'user',
    destination: `[Google Flow 열기](${url})`, next: '열려 있는 같은 Flow 탭에서 지정한 계정으로 로그인하세요.' };
  if (!inputOnly && card.receipt.state === 'stale') {
    stage = '옛 버전 확인'; next = `${label}의 이전 접수와 현재 카드의 문장·사진·생성 해상도를 대조하세요.`;
  } else if (!inputOnly && card.receipt.state === 'unverified') {
    stage = '기존 작업 확인'; next = card.manualReturn === false
      ? `${label}의 수동 안내가 바뀌었거나 없습니다. 보관한 입력 자료와 Flow 이력을 대조하세요.`
      : `같은 Flow 프로젝트의 이력에서 ${label}의 접수 여부를 확인하세요.`;
  } else if (!inputOnly && (card.damaged || card.submitted)) {
    stage = card.damaged ? '클립 다시 받기' : '영상 수신';
    next = `같은 프로젝트의 기존 접수에서 ${label} 결과 MP4를 다시 확인해 ${manual ? '이 채팅에 첨부하세요.' : card.clip + '에 저장하세요.'}`;
  } else if (card.issue) {
    stage = 'Flow 설정 확인'; next = `${label} · ${card.issue}`;
  } else {
    stage = inputOnly ? '화면 입력' : '영상 생성';
    next = inputOnly ? `${label}의 문장과 사진을 입력한 뒤 미리보기를 확인하면 마칩니다.` :
      `같은 프로젝트의 접수 이력을 대조하세요. 해상도 ${card.resolution ?? '720p'}와 표시 비용을 확인한 뒤 ${label}을 생성하고 접수 결과를 기록하세요. 이 해상도를 지원하는지 확인할 수 없으면 생성 전에 선택 가능한 해상도를 알려 주세요.`;
  }
  const result = { ...base, stage, next };
  if (!['영상 생성', '화면 입력'].includes(stage)) result.destination = `[Google Flow 열기](${url}) → 같은 프로젝트 → ${stage === 'Flow 설정 확인' ? 'Video 설정' : '생성 이력'} → ${label}`;
  if (manual) {
    const rows = [`# ${label} · ${stage}`, '', result.destination, ''];
    if (projectRef && !serviceProjectUrl(projectRef, 'flow')) rows.push(`같은 프로젝트 · ${projectRef}`, '');
    if (['영상 생성', '화면 입력'].includes(stage)) {
      rows.push('같은 프로젝트에서 이 카드의 기존 결과가 있는지 먼저 확인하세요.', '',
        flowCardMarkdown(card, { project, directory: join(project, 'production/flow'), inputOnly, projectUrl: url }));
      if (!inputOnly && totalCards > 1) rows.push('', `Scenebuilder에서 ${card.ep}화 전체를 받았다면 그 합본 MP4를 이 채팅에 첨부하세요. 에이전트가 작품 폴더의 \`final.mp4\`로 저장합니다.`);
    } else rows.push(next);
    const file = currentGuide(project, flowCardId(card), rows.join('\n') + '\n');
    result.actor = 'user';
    result.file = file;
    result.handoff = [file];
    result.next = ['영상 생성', '화면 입력'].includes(stage) ? `[${label} 안내](<${file}>)에서 현재 카드에 넣을 사진과 문장을 확인하세요.` : next;
    if (stage === '영상 생성') {
      // 사용자가 웹에서 바로 접수할 수 있다. 다음 세션에서 다시 생성하기 전에 같은 기록을 조회한다.
      writeFileSync(join(project, card.job), JSON.stringify({ ...card.expected, handoff: file, handoffHash: hash(readFileSync(join(project, file))) }) + '\n', { flag: 'wx' });
      card.canSubmit = false;
      card.receipt = readReceipt(join(project, card.job), card.expected);
    }
  }
  return result;
}

export function serviceImageStep(project, browser, card, photo, image, { projectRef, browserStatus }) {
  if (browserStatus === '로그인 필요') return { ...browser, stage: '로그인', actor: 'user', destination: INPUT_GUIDE.flowPhoto,
    next: '열려 있는 같은 Flow 탭에서 지정한 계정으로 로그인하세요.' };
  const existing = photo.present;
  const url = serviceProjectUrl(projectRef, 'flow') || 'https://flow.google.com/';
  const destination = `[Google Flow 열기](${url}) → 같은 프로젝트 → ${existing ? '미디어 추가' : 'Image → 이미지 프롬프트 입력란'}`;
  const manual = ['수동', '첨부 불가', '제어 불가'].includes(browserStatus);
  const step = { ...browser, stage: 'Flow 사진 준비', actor: manual ? 'user' : 'agent', destination,
    ...(projectRef ? { serviceProject: projectRef } : {}), photo, prompt: image?.text, registrationFile,
    next: existing ? `${photo.label} 사진을 같은 Flow 프로젝트에 등록하고 미리보기를 확인하세요.`
      : `같은 Flow 프로젝트의 Image에 ${photo.label} 사진의 영어 프롬프트를 넣어 기준 사진을 준비하세요.` };
  if (manual) {
    const rows = [`# ${flowCardLabel(card)} · ${photo.label} 사진`, '', destination, ''];
    if (existing) rows.push(`[${photo.label} 사진](<../../${photo.file.split('/').map(encodeURIComponent).join('/')}>)을 추가한 뒤 프로젝트 주소와 화면의 사진 이름을 이 채팅에 보내세요.`);
    else rows.push('Image 입력 문장', '', '```text', image.text, '```', '',
      `사진이 준비되면 ${photo.label} PNG와 프로젝트 주소를 이 채팅에 보내세요.`);
    step.file = currentGuide(project, flowCardId(card) + '-사진', rows.join('\n') + '\n');
    step.handoff = [step.file];
  }
  return step;
}
