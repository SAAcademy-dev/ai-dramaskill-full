import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { isAbsolute, join, relative, sep } from 'node:path';
import { decode } from '../skills/character-refs/scripts/png.mjs';
import { flowCardId } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { readReceipt, serviceProjectUrl } from './service-receipt.mjs';
import { readJson } from './project-files.mjs';

const hash = data => createHash('sha256').update(data).digest('hex');
// 구작에서 받은 클립과 접수 기록을 로컬 콘티에 대조한다.

export function flowEpisode(board, field) {
  const requested = field('제작 회차') ?? field('회차');
  const episode = requested ? Number(requested.match(/^(?:E|제\s*)?(\d+)\s*(?:화|회)?$/i)?.[1]) :
    board.episodes?.length === 1 ? board.episodes[0].ep : 1;
  if (!board.episodes?.some(ep => ep.ep === episode)) throw new Error('이번에 제작할 회차를 확인하세요.');
  return episode;
}

export function inspectFlowCards(project, manifest, { account, registration, projectUrl }) {
  const projectRef = registration?.project;
  if (projectUrl && !serviceProjectUrl(projectUrl, 'flow')) throw new Error('제작요청.md의 Flow 프로젝트 주소에 실제 프로젝트 URL을 기록하세요.');
  if (projectRef?.includes('://') && !serviceProjectUrl(projectRef, 'flow')) throw new Error('사진을 등록한 Google Flow 프로젝트 주소를 확인하세요.');
  if (projectUrl && projectRef?.includes('://') && serviceProjectUrl(projectUrl, 'flow') !== serviceProjectUrl(projectRef, 'flow')) {
    throw new Error('사진을 등록한 프로젝트와 요청한 프로젝트가 다릅니다. 지정한 프로젝트의 사진을 확인하세요.');
  }
  const url = projectUrl || serviceProjectUrl(projectRef, 'flow');
  const hashes = new Map();
  const clipDir = 'clips/flow';
  return manifest.map(card => {
    if (!Number.isInteger(card.ep) || card.ep < 1 || !Number.isInteger(card.number) || card.number < 1 || !Array.isArray(card.sourceCuts)) {
      throw new Error('보관한 flow-manifest.json에서 회차와 카드별 콘티 컷 번호를 확인하세요.');
    }
    const unit = flowCardId(card);
    const clip = `${clipDir}/${unit}.mp4`;
    const job = `${clipDir}/${unit}.job.txt`;
    const ingredients = (card.ingredients ?? []).map(photo => {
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
        throw new Error(`${photo.label} 사진과 Flow 등록 기록이 다릅니다. 이 영상에 사용한 원래 사진과 등록 기록을 확인하세요.`);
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
    return { ...card, clip, job, expected, receipt, manualReturn };
  });
}

/** 영수증 없이 직접 돌려받은 클립·Scenebuilder 합본에도 그때의 회차와 카드 버전을 연결한다. */
export function compareFlowPlan(project, cards, { hasFinal, multiple, returnedEpisode }) {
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
  return null;
}
