import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { HIGGSFIELD_VIDEO, higgsfieldDestination, higgsfieldVideoDestination } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { expandScript } from '../skills/novel-storyboard/scripts/novel-storyboard.mjs';
import { uploadName } from '../skills/novel-storyboard/scripts/higgsfield-files.mjs';
import { confirmationFile, digest, fileHash, hasReceivedMedia, higgsfieldRangeHash, inbox, projectFile, rangesFile, readRecord, receiveHiggsfield } from './higgsfield-media.mjs';
import { readJson, readText, requestField, saveState, videoModel, videoResolution } from './project-files.mjs';
import { higgsfieldGeneration, higgsfieldProjectUrl as projectUrl } from './higgsfield-generation.mjs';
import { cutPlan, episodeDocument, projectJson } from './review-inputs.mjs';
import { readReceipt } from './service-receipt.mjs';

const dir = 'production/higgsfield/';
const job = inbox + '/episode.job.txt';
const lastJob = inbox + '/접수확인.json';
const delivery = inbox + '/수신.json';
const registration = 'image-registration-higgsfield.json';
const projects = '[Higgsfield Short Drama 열기](https://higgsfield.ai/short-drama) → My projects';
const route = 'higgsfield';
const skill = 'drama-browser-input';
const read = (project, file) => readText(projectFile(project, file));
const hash = (project, file) => fileHash(projectFile(project, file));
const readPlan = project => readRecord(project, dir + 'handoff.json');

export function announceHiggsfield(step) {
  const result = {
    '영상 생성': '회차 대본과 배역 자료를 준비했습니다.',
    '영상 수신': step.missingCuts?.length ? '받은 파일을 콘티와 대조했습니다.' : '기존 회차의 접수 기록을 찾았습니다.',
    '접수 확인': '기존 작품을 식별할 접수 정보가 더 필요합니다.',
    '제출 판본 대조': '등록 기록과 현재 제작 자료에 차이가 있습니다.',
    '대본 선택': '기존 대본과 현재 콘티에서 만든 대본을 보존했습니다.',
    '대본 대조': '원문·제작 대본·첨부 자료를 대조했습니다.',
    '회차 준비': '기존 프로젝트의 마지막 단계를 찾았습니다.',
    '회차 대조': '받은 자료에서 회차 영상을 찾았습니다.',
    '클립 대조': '받은 클립을 콘티 컷과 연결할 준비가 됐습니다.',
    '클립 편집': '원본 클립과 콘티의 길이를 대조했습니다.',
    '합본 판본 대조': '기존 합본과 이번 제작 자료를 보존했습니다.',
    '준비 상태 확인': '받은 파일의 회차와 순서를 확인했습니다.',
    '수신 파일 선택': '작품에서 내보낸 자료 후보를 찾았습니다.',
    '기존 합본 보관': '새로 받은 회차와 이전 합본을 확인했습니다.',
  }[step.stage];
  return result ? { ...step, announcement: `완료한 작업 · ${result} / 다음 작업 · ${step.next}` } : step;
}

function save(project, file, value) {
  mkdirSync(projectFile(project, inbox), { recursive: true });
  const path = projectFile(project, file);
  const text = JSON.stringify(value, null, 2) + '\n';
  if (!existsSync(path) || readText(path) !== text) saveState(path, value);
}

export function higgsfieldEpisode(project, request) {
  const specified = requestField(request, '제작 회차') ?? requestField(request, '회차');
  const episodes = readRecord(project, 'storyboard.json')?.episodes ?? [];
  if (specified) {
    const match = specified.match(/^(\d+)\s*화?$/u);
    if (!match || !episodes.some(e => e.ep === Number(match[1]))) throw new Error('작품에서 맡긴 회차와 그 회차의 콘티를 확인하세요.');
    return Number(match[1]);
  }
  if (episodes.length > 1) return null;
  return episodes[0]?.ep ?? 1;
}

function uploadText(project, upload) {
  const file = projectFile(project, upload);
  if (/\.txt$/i.test(upload) && existsSync(file) && statSync(file).isFile()) {
    try {
      const body = readText(file);
      if (body.trim() && !body.includes('\0')) return body;
    } catch (error) { if (error.code !== 'ERR_ENCODING_INVALID_ENCODED_DATA') throw error; }
  }
  return null;
}

export function higgsfieldInputOnly(project, request) {
  const choice = requestField(request, '업로드 대본')?.replaceAll('\\', '/');
  // 이미 두 판본을 비교 중인 작품은 제작판 선택을 유지한다.
  if (!choice && existsSync(projectFile(project, dir + 'script.txt'))) return null;
  if (/^script\.generated(?:[.-]|$)/i.test(choice || '') && existsSync(projectFile(project, dir + 'handoff.json'))) return null;
  let upload = choice || 'source.txt';
  if (choice && !choice.includes('/') && (!existsSync(projectFile(project, choice)) || /^script(?:[.-]|$)/i.test(choice))
      && existsSync(projectFile(project, dir + uploadName(choice)))) upload = dir + choice;
  if (uploadText(project, upload) === null) {
    return { stage: '대본 받기', actor: 'user', route, next: '첨부할 대본 TXT 파일 하나를 이 채팅에 넣으세요.' };
  }
  return { stage: '화면 입력', actor: 'agent', route, skill, upload, handoff: [upload],
    destination: higgsfieldDestination(basename(upload)), announcement: '완료한 작업 · 첨부할 대본을 준비했습니다. / 다음 작업 · 화면에 표시된 파일명을 확인합니다.',
    next: 'Upload your script에 지정한 파일을 첨부하고 파일명이 보이면 마칩니다.' };
}

export function higgsfieldHandoffState(project) {
  const plan = readPlan(project);
  const handoff = [dir + 'README.md', ...(plan.upload ? [dir + plan.upload] : []),
    dir + plan.castWorld.file, dir + plan.checklist.file];
  return { plan, handoff, destination: higgsfieldVideoDestination };
}

function identity(project, request, plan, episode) {
  const choice = requestField(request, '업로드 대본') || plan?.upload || 'script.txt';
  const upload = dir + uploadName(choice);
  const unit = 'E' + String(episode).padStart(2, '0');
  const files = ['source.txt', 'script.json', 'storyboard.json', 'cast.json', 'art.json', 'reference.json',
    registration, ...new Set(plan?.images ?? [])];
  const inputs = Object.fromEntries(files.map(file => [file, hash(project, file)]));
  const uploadSha256 = hash(project, upload);
  const settings = request.split(/\r?\n/).filter(line => !/^\s*[-*> ]*(?:업로드 대본(?: 확인)?|받은 영상|합본 출처 확인|원문 대조|제작 범위|제작 모드|자동 생성 한도|생성 한도|사진 사용 크레딧|장면 목록 확인|Higgsfield MCP|프로젝트 주소)\**\s*[:：]/u.test(line)).join('\n').trim();
  const fingerprint = materials => digest(JSON.stringify([route, unit, materials, upload, uploadSha256, settings]));
  let version = fingerprint(inputs);
  const board = readRecord(project, 'storyboard.json');
  const script = projectJson(project, 'script.json');
  const title = board?.source || basename(project);
  const registered = readRecord(project, registration);
  if (registered && !Array.isArray(registered.images)) throw new Error(`${registration}의 등록 사진 목록을 확인하세요.`);
  if (board?.episodes?.length > 1 || script?.episodes?.length > 1) {
    // 이전 접수는 당시의 전체 파일 해시가 지금도 맞을 때만 그대로 이어간다.
    const old = readReceipt(projectFile(project, job), { service: route, unit, version });
    if (old.state !== 'valid' && readRecord(project, delivery)?.version !== version) {
      const selected = { ...inputs };
      for (const [file, doc] of [['storyboard.json', board], ['script.json', script]]) {
        if (doc) selected[file] = digest(JSON.stringify(episodeDocument(doc, episode)));
      }
      if (registered && plan?.images) selected[registration] = digest(JSON.stringify({ ...registered,
        images: registered.images.filter(image => plan.images.includes(image.file)) }));
      version = fingerprint(selected);
    }
  }
  return { service: route, unit, version, title, upload, uploadSha256, serviceProject: registered?.project,
    registeredSourceSha256: registered?.sourceSha256 };
}

// 공용 접수 계약의 네 상태. Higgsfield는 화면에서 확인한 회차 대본과 마지막 단계도 대조한다.
export function readHiggsfieldReceipt(project, expected, expectedProject) {
  const registered = projectUrl(expected.serviceProject);
  const { state, record: data } = readReceipt(projectFile(project, job), { ...expected,
    projectId: registered ? undefined : expected.serviceProject, historyUrl: HIGGSFIELD_VIDEO });
  const url = projectUrl(data?.projectUrl);
  if (url && (expectedProject && url !== projectUrl(expectedProject) || registered && url !== registered)) {
    return { status: 'stale', projectUrl: url };
  }
  if (state !== 'valid') return { status: state, projectUrl: url };
  if (!['attached', 'analyzed', 'cast', 'planned', 'submitted', 'ready', 'exported'].includes(data.lastStage)
      || !['title', 'upload', 'uploadSha256'].every(k => typeof data[k] === 'string' && data[k].trim())) {
    return { status: 'unverified', projectUrl: url };
  }
  const stale = ['title', 'upload', 'uploadSha256'].some(k => data[k] !== expected[k]);
  return { status: stale ? 'stale' : 'valid', projectUrl: url, data };
}

function sourceIssue(project, plan, episode, request) {
  const source = read(project, 'source.txt');
  const ref = readRecord(project, 'reference.json');
  const shots = plan.shots;
  const commonCheck = readRecord(project, 'source-lineage.json')?.sourceSha256 === hash(project, 'source.txt');
  const revise = (message, cut) => ({ stage: '대본 대조', file: 'script.json', cut,
    next: `${message} 승인한 원문을 해당 대사와 콘티에 반영하세요.` });
  if (ref && !ref.adapted) {
    for (const c of ref.cuts ?? []) {
      const lines = (c.lines ?? []).map(l => l.text.trim());
      const actual = shots.filter(s => (s.referenceCut ?? ref.cuts.find(r => r.title === s.title)?.number) === c.number).flatMap(s => s.lines.map(l => l.text));
      if (lines.every(l => source.includes(l)) && JSON.stringify(lines) !== JSON.stringify(actual)) {
        return revise(`참고 영상 ${c.number}번 컷과 제작 대본의 대사가 다릅니다.`, c.number);
      }
    }
  } else if (!commonCheck && !['소재', '소설', '줄거리'].includes(requestField(request, '원문 유형'))) {
    const beats = expandScript(readRecord(project, 'script.json')).get(episode)?.scenes.flatMap(s => s.beats.map(b => b.text.trim())) ?? [];
    const rows = source.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (rows.length === beats.length && rows.some((s, i) => s === beats[i])) {
      const i = rows.findIndex((s, i) => s !== beats[i]);
      if (i >= 0) return revise(`원문 ${i + 1}번째 줄 “${rows[i]}”을 대조하세요.`);
    }
  }
  if (plan.upload) {
    const body = uploadText(project, dir + plan.upload);
    if (body === null) return { stage: '대본 대조', file: dir + plan.upload, next: `${plan.upload}에서 본문을 읽을 수 없습니다. 원본을 보존하고 읽을 수 있는 대본을 선택하세요.` };
    const title = readRecord(project, 'storyboard.json').source;
    const headers = body.split(/\r?\n/).filter(line => line.startsWith(title + ' '))
      .map(line => line.slice(title.length).trim().match(/^(\d+)화$/u)).filter(Boolean);
    if (headers.some(m => Number(m[1]) !== episode)) return { stage: '대본 대조', file: dir + plan.upload,
      next: `올리려는 파일에 다른 회차가 있습니다. ${episode}화만 담은 대본을 선택하세요.` };
  }
  const required = shots.flatMap(s => s.lines.map(l => ({ cut: s.cut, line: l.text })));
  for (const file of [plan.upload && dir + plan.upload, dir + plan.checklist.file].filter(Boolean)) {
    const text = read(project, file);
    let offset = 0;
    for (const { cut, line } of required) {
      const index = text.indexOf(line, offset);
      if (index < 0) return { stage: '대본 대조', file, cut, next: `${cut}번 컷의 대사 “${line}”을 선택 대본과 확인표에서 대조하세요.` };
      offset = index + line.length;
    }
  }
  if (commonCheck) return null;
  const file = inbox + '/원문대조.json';
  const previous = readRecord(project, file);
  const current = { source: digest(source), script: hash(project, 'script.json'), board: hash(project, 'storyboard.json') };
  const key = digest(JSON.stringify(current));
  if (previous && previous.source !== current.source && previous.script === current.script && previous.board === current.board
      && requestField(request, '원문 대조') !== key) {
    return { stage: '대본 대조', file: 'source.txt', comparisonId: key, next: '변경된 원문의 대사와 행동을 이번 회차 제작 대본·콘티와 대조하세요.' };
  }
  save(project, file, current);
  return null;
}

function recoverReceipt(expected, receipt, previous) {
  const url = projectUrl(expected.serviceProject) || receipt.projectUrl || projectUrl(previous?.projectUrl);
  return { stage: receipt.status === 'stale' ? '제출 판본 대조' : '접수 확인', receiptStatus: receipt.status,
    destination: url ? `[기존 Higgsfield 작품 열기](${url})` : projects,
    next: receipt.status === 'stale' ? '기존 작품에서 마지막으로 올린 회차 대본을 현재 선택한 대본과 대조하세요.'
      : '같은 계정의 My projects에서 기존 작품을 찾아 마지막으로 확인한 단계를 확인하세요.' };
}

function previousReceipt(project) {
  const last = readRecord(project, lastJob);
  if (last) return last;
  const previous = readRecord(project, 'progress.json');
  return previous?.job === job && ['영상 수신', '접수 확인'].includes(previous.stage) ? {} : null;
}

function provenance(project, expected, files, source) {
  const selection = readRecord(project, confirmationFile);
  const inputs = Object.fromEntries(files.map(f => [f, hash(project, f)]));
  if (selection?.kind === 'clips') inputs[rangesFile] = higgsfieldRangeHash(project, readPlan(project)?.shots, selection);
  inputs[confirmationFile] = hash(project, confirmationFile);
  return { episode: expected.unit, version: expected.version, upload: expected.upload, uploadSha256: expected.uploadSha256,
    receipt: hash(project, job), source, files, inputs };
}

export function higgsfieldFinalStep(project, request, episode) {
  const plan = readPlan(project);
  const expected = identity(project, request, plan, episode);
  const prior = readRecord(project, delivery);
  const source = requestField(request, '받은 영상')?.replaceAll('\\', '/');
  if (source && prior?.source !== source) return { restart: true };
  const newRun = /(?:별개로[^\r\n]*|^\s*(?:제작 방식|제작 지시)\s*[:：]\s*)새로\s*(?:제작|생성)/mu.test(request);
  if (newRun && prior?.version !== expected.version) return { restart: true };
  const previous = previousReceipt(project);
  const submitted = readHiggsfieldReceipt(project, expected, requestField(request, '프로젝트 주소') || previous?.projectUrl);
  if (submitted.status !== 'valid' && (submitted.status !== 'new' || previous)) return { route, skill, job, ...recoverReceipt(expected, submitted, previous) };
  if (!prior && submitted.status === 'new' && !requestField(request, '업로드 대본')) return null;
  const current = provenance(project, expected, prior?.files ?? [], prior?.source);
  const priorInputs = { ...prior?.inputs };
  if (!Object.hasOwn(current.inputs, rangesFile)) delete priorInputs[rangesFile];
  else if (Object.hasOwn(priorInputs, rangesFile) && priorInputs[rangesFile] === hash(project, rangesFile)) priorInputs[rangesFile] = current.inputs[rangesFile];
  const changed = prior && JSON.stringify(current) !== JSON.stringify({ ...prior, inputs: priorInputs });
  if (changed || !prior && (submitted.status === 'valid' || requestField(request, '업로드 대본'))) {
    const comparisonId = digest(JSON.stringify([current, hash(project, 'final.mp4')]));
    if (requestField(request, '합본 출처 확인') !== comparisonId) return { stage: '합본 판본 대조', route, file: 'final.mp4',
      upload: expected.upload, comparisonId, next: '이전 합본을 보존했습니다. 바뀐 자료로 만든 회차인지 원래 프로젝트의 내보내기 기록과 대조하세요.' };
  }
  if (!prior || changed) save(project, delivery, current);
  return null;
}

// 제작요청.md에 Higgsfield MCP 줄이 없어도 MCP로 접수한 컷이 있으면 그 작품은 MCP 경로다.
export function higgsfieldUsesMcp(project) {
  let record;
  try { record = readRecord(project, job); } catch { return false; }
  if (Array.isArray(record?.cuts) && record.cuts.some(row => row?.provider === 'mcp')) return true;
  const history = projectFile(project, inbox + '/generation');
  if (!existsSync(history)) return false;
  return readdirSync(history).some(name => {
    const folder = join(history, name);
    const revisions = statSync(folder).isDirectory() ? readdirSync(folder).filter(n => /^\d+\.json$/.test(n)).map(n => Number.parseInt(n, 10)) : [];
    if (!revisions.length) return false;
    try {
      const data = readJson(join(folder, Math.max(...revisions) + '.json'));
      return Object.values(data?.submitted ?? {}).some(entry => entry?.provider === 'mcp') || Object.keys(data?.failed ?? {}).length > 0;
    } catch { return false; }
  });
}

export function advanceHiggsfield(project, request, browser, plan, episode, inputOnly, studio, mcp = false) {
  const common = { ...browser, episode };
  const issue = sourceIssue(project, plan, episode, request);
  if (issue) return { ...common, ...issue };
  if (!plan.upload) return { ...common, stage: '대본 선택', actor: 'user',
    choices: [...new Set(['script.txt', plan.current, requestField(request, '업로드 대본')].filter(Boolean))].map(name => dir + name),
    comparisonId: plan.choiceKey,
    next: `기존 ${requestField(request, '업로드 대본') || 'script.txt'}와 현재 콘티에서 만든 ${plan.current}를 비교해 이번 제작에 쓸 대본을 알려 주세요.` };
  const upload = dir + plan.upload;
  if (inputOnly) return { ...common, stage: '화면 입력', upload, destination: higgsfieldDestination(plan.upload), next: '선택한 대본을 첨부하고 화면에서 파일명을 확인하면 마칩니다.' };
  const expected = identity(project, request, plan, episode);
  const previous = previousReceipt(project);
  const expectedProject = requestField(request, '프로젝트 주소') || previous?.projectUrl;
  let receipt = readHiggsfieldReceipt(project, expected, expectedProject);
  mkdirSync(projectFile(project, inbox), { recursive: true });
  const resolution = videoResolution(request);
  const direct = receipt.projectUrl ? receipt.projectUrl === HIGGSFIELD_VIDEO
    : !studio && (!previous || previous.projectUrl === HIGGSFIELD_VIDEO);
  const checklist = dir + plan.checklist.file;
  const historyCheck = { projectUrl: HIGGSFIELD_VIDEO, lastStage: 'planned', historyChecked: true };
  // MCP 회차는 생성 이력을 전부 훑지 않는다. 처음 만드는 회차는 모든 컷을 미접수로, 콘티 판본이 바뀐 회차는
  // 작업 ID가 있는 행만 이어받아 시작한다. 작업 ID 없이 선점만 남은 컷(응답이 끊긴 컷)만 higgsfieldGeneration이 이력 확인으로 돌린다.
  const old = receipt.status === 'stale' && readRecord(project, job);
  const restart = old && old.projectUrl === HIGGSFIELD_VIDEO && Array.isArray(old.cuts) && old.cuts.every(row => row?.provider === 'mcp');
  const fresh = receipt.status === 'new' && !previous && !requestField(request, '받은 영상') && !hasReceivedMedia(project, episode);
  if (mcp && !studio && (fresh || restart)) {
    const planned = cutPlan(project, projectJson(project, 'storyboard.json'), projectJson(project, 'script.json'), episode);
    const kept = new Map((restart ? old.cuts : []).filter(row => typeof row.requestId === 'string' && row.requestId.trim()).map(row => [row.cut, row]));
    if (planned.length) {
      save(project, job, { ...expected, ...historyCheck,
        cuts: planned.map(shot => kept.get(shot.cut) ?? { cut: shot.cut, status: 'unsubmitted', provider: 'mcp' }) });
      receipt = readHiggsfieldReceipt(project, expected, expectedProject);
    }
  }
  const state = { ...common, ...(direct ? { destination: higgsfieldVideoDestination } : { upload, destination: higgsfieldDestination(plan.upload) }),
    job, file: 'final.mp4', resolution, videoModel: videoModel(request), receiptExpected: expected, serviceProject: expected.serviceProject };
  if (direct && receipt.status !== 'valid') return { ...state, stage: '영상 생성', receiptStatus: receipt.status,
    resultFile: checklist, historyCheck,
    next: '같은 계정의 Assets에서 이 회차의 기존 접수를 컷 번호별로 확인하세요.' };
  if (receipt.status === 'new' && (requestField(request, '받은 영상') || hasReceivedMedia(project, episode))) {
    return { ...state, ...recoverReceipt(expected, receipt, previous) };
  }
  if (receipt.status === 'new' && !previous && expected.serviceProject && expected.registeredSourceSha256 !== expected.uploadSha256) {
    return { ...state, stage: '제출 판본 대조', receiptStatus: 'new', destination: projectUrl(expected.serviceProject) || projects,
      next: '처음 배우를 등록한 프로젝트에서 당시 원문과 지금의 회차 대본·콘티를 대조하세요.' };
  }
  if (receipt.status === 'new' && !previous) return { ...state, stage: '영상 생성', receiptStatus: 'new',
    next: expected.serviceProject ? '배우를 등록한 기존 프로젝트에서 현재 업로드 대본과 회차 계획을 대조하세요.'
      : '같은 계정의 My projects에서 이 작품의 기존 프로젝트를 먼저 확인하세요.' };
  if (receipt.status !== 'valid') return { ...state, ...recoverReceipt(expected, receipt, previous) };
  save(project, lastJob, { projectUrl: receipt.projectUrl, unit: expected.unit, version: expected.version });
  const destination = direct ? higgsfieldVideoDestination : `[기존 Higgsfield 작품 열기](${receipt.projectUrl})`;
  const resume = { ...state, destination, receiptStatus: 'valid', lastStage: receipt.data.lastStage };
  if (['attached', 'analyzed', 'cast'].includes(receipt.data.lastStage)) return { ...resume, stage: '회차 준비',
    next: `기존 작품에서 ${{ attached: '첨부한 대본과 분석 비용', analyzed: '분석된 배역과 배우 사진', cast: 'Episodes → Plan episode의 회차 계획과 표시 크레딧' }[receipt.data.lastStage]}을 확인하세요.` };
  const shots = cutPlan(project, projectJson(project, 'storyboard.json'), projectJson(project, 'script.json'), episode);
  if (!shots.length) return { ...resume, stage: '콘티 대조 준비', file: 'storyboard.json', next: '이번 회차에서 쓸 콘티 컷과 길이를 확인하세요.' };
  const cuts = shots.map(shot => shot.cut);
  // MCP 경로는 처음에 한 번 승인받은 작품 전체 생성 한도(사진과 영상 합계) 안에서만 유료 컷을 제출한다.
  // 선점 명령도 이 계산 결과(generation.budget)만 쓰므로 두 경로의 한도가 항상 같다.
  const creditLimit = mcp ? requestField(request, '생성 한도') ?? requestField(request, '자동 생성 한도') ?? null
    : requestField(request, '제작 모드') === '자동' ? requestField(request, '생성 한도') ?? requestField(request, '자동 생성 한도') ?? null : undefined;
  const generationInput = { receipt: { ...receipt.data, projectUrl: receipt.projectUrl }, cuts, resolution, creditLimit,
    spentCredits: requestField(request, '사진 사용 크레딧') };
  let generation = higgsfieldGeneration(project, generationInput);
  const intake = receiveHiggsfield(project, { source: requestField(request, '받은 영상')?.replaceAll('\\', '/'), episode, shots,
    version: expected.version, receipt: [receipt.projectUrl, receipt.data.requestId || receipt.data.resultUrl], destination,
    ready: ['ready', 'exported'].includes(receipt.data.lastStage), readyJobs: generation.readyJobs, generationPending: receipt.data.lastStage === 'planned' });
  const localCuts = [...new Set(intake?.media?.filter(file => file.kind === 'clip' && cuts.includes(file.cut)).map(file => file.cut))];
  if (localCuts.length || intake?.confirmedCuts?.length) generation = higgsfieldGeneration(project, { ...generationInput, localCuts, confirmedCuts: intake.confirmedCuts });
  if (intake?.received) {
    save(project, delivery, provenance(project, expected, intake.files, intake.source));
    return intake;
  }
  // 같은 판본의 원격 접수와 이번 회차의 실제 클립을 함께 보아야 미접수 컷을 판별할 수 있다.
  const partial = intake?.missingCuts?.length && intake.media?.filter(file => file.kind !== 'episode').every(file => file.kind === 'clip' && cuts.includes(file.cut));
  if ((!intake || partial) && receipt.data.lastStage === 'planned') {
    return { ...resume, ...intake, stage: '회차 준비', generation,
      ...(generation.eligibleCuts.length && { resultFile: checklist }),
      // MCP 제출에는 컷 길이(duration)와 앞 컷 연결(--previous)이 필요하다.
      ...(mcp && { cutShots: shots.map(shot => ({ cut: shot.cut, seconds: shot.seconds,
        previousCut: plan.shots?.find(s => s.episode === (shot.episode ?? episode) && s.cut === shot.cut)?.previousCut ?? null })) }),
      ...(generation.mode === 'budget' && { actor: 'user' }), next: generation.next };
  }
  return { ...resume, stage: '영상 수신', next: '기존 프로젝트에서 아직 Ready가 아닌 컷을 확인하세요.', ...intake };
}
