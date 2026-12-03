import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipDialogueIssue, editRangeIssue, joinClips, probe } from './join-clips.mjs';
import { reviewFinal } from './final-review.mjs';
import { cutPlan, fileHash, flowReviewFiles, projectJson } from './review-inputs.mjs';
import { advanceReference, compareToReference, findReferenceVideo, VIDEO_EXT } from './reference.mjs';
import { advanceHiggsfield, announceHiggsfield, higgsfieldEpisode, higgsfieldFinalStep, higgsfieldHandoffState, higgsfieldInputOnly, higgsfieldReviewFiles } from './higgsfield.mjs';
import { readText, requestField } from './project-files.mjs';

import { flowOptions, flowRegistration, flowStep, inspectFlowCards, rememberFlowPlan, registrationFile, serviceImageStep } from './flow-production.mjs';
import { flowDestination, INPUT_GUIDE } from '../skills/novel-storyboard/scripts/handoff.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stages = [
  ['source.txt', '대본 원문 저장', '받은 대본 원문을 그대로 저장하세요.'],
  ['outline.json', '작품 개요 정리', '원문의 사건 순서와 결말을 보존하세요. 인물의 처지를 드러낼 첫 행동과 바로 이어질 갈등을 짚고, 사용자가 지정했을 때만 목표 분량을 기록하세요.'],
  ['cast.json', '인물 설정', '배역과 인물별 기준 이미지 프롬프트를 작성하세요.'],
  ['art.json', '장소와 소품 설정', '장소와 소품별 기준 이미지 프롬프트를 작성하세요.'],
  ['script.json', '대본 정리', { skill: 'novel-script' }],
  ['staging.json', '장면별 인물 배치와 동선 정리', '장면마다 인물 위치와 동선을 정리하세요.'],
  ['storyboard.json', '컷별 콘티 작성', { skill: 'novel-storyboard' }],
];

/** 제작요청.md의 「경로: …」 줄 → 'flow' | 'higgsfield' | 'other' | null */
export function routeOf(text) {
  const v = requestField(text, '경로')?.toLowerCase();
  if (!v) return null;
  if (/^직접 생성/.test(v.trim())) return 'other';
  if (/flow|플로우/.test(v) && !/higgs|힉스/.test(v)) return 'flow';
  if (/higgs|힉스/.test(v) && !/flow|플로우/.test(v)) return 'higgsfield';
  return null;
}

export const ROUTE_HANDOFF = {
  flow: ['production/대본과-콘티.txt', 'production/flow/flow.md'],
  higgsfield: ['production/higgsfield/README.md', 'production/higgsfield/script.txt', 'production/higgsfield/cast-world.md', 'production/higgsfield/checklist.md'],
};

function advance(project, done, imageModel) {
  const path = name => join(project, name);
  const read = name => readText(path(name));
  const run = (script, args) => {
    try {
      return execFileSync(process.execPath, [join(root, script), ...args], {
        cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      throw new Error(error.stderr?.trim() || error.message);
    }
  };
  // 작업 전에 경로부터: 수업 교안의 두 경로(Google Flow / Higgsfield) 중 무엇으로 만들지 사용자에게 한 번 묻는다.
  const request = existsSync(path('제작요청.md')) ? read('제작요청.md') : '';
  const route = routeOf(request);
  const scope = requestField(request, '제작 범위');
  if (!route) return {
    stage: '경로 선택', actor: 'user',
    next: '작업을 시작하기 전에 사용자에게 한 번 물으세요: 「Google Flow로 만들까요, Higgsfield로 만들까요?」 '
      + '답을 제작요청.md에 「경로: Google Flow」 또는 「경로: Higgsfield」로 적고 다시 실행하세요. '
      + 'Seedance 등 다른 도구로 직접 생성하면 「경로: 직접 생성(도구 이름)」으로 적습니다.',
    file: '제작요청.md',
  };
  const fullVideo = !scope || scope === '영상까지';
  const final = path('final.mp4');
  const flow = route === 'flow';
  const higgsfield = route === 'higgsfield';
  let hasFinal = fullVideo && existsSync(final);
  const field = label => requestField(request, label);
  if (higgsfield && scope === '입력만') {
    const step = higgsfieldInputOnly(project, request);
    if (step) return step;
  }
  // 레퍼런스 영상으로 만들기: 레퍼런스가 있으면 source.txt를 레퍼런스에서 만든다.
  let fromReference = existsSync(path('reference.json')) || findReferenceVideo(project);
  const refLink = field('참고 영상') || field('레퍼런스 링크');
  if (flow && !fromReference && refLink && !/^https?:\/\//i.test(refLink)) {
    const source = resolve(project, refLink.replace(/^(["'])(.*)\1$/, '$2'));
    if (!VIDEO_EXT.test(source) || !existsSync(source) || !statSync(source).isFile()) return {
      stage: '참고 영상 받기', actor: 'user', route, destination: INPUT_GUIDE.flow, next: '참고할 동영상 파일을 이 채팅에 첨부하세요.' };
    const copy = path('reference' + extname(source).toLowerCase());
    copyFileSync(source, copy, constants.COPYFILE_EXCL);
    fromReference = copy;
  }
  if (flow && !fromReference && /^https?:\/\//i.test(refLink ?? '')) {
    const unavailable = field('참고 영상 상태') === '열리지 않음';
    return { stage: unavailable ? '참고 영상 받기' : '레퍼런스 열기', actor: unavailable ? 'user' : 'agent', route,
      destination: INPUT_GUIDE.flow, referenceUrl: refLink,
      next: unavailable ? '참고할 동영상 파일을 이 채팅에 첨부하세요.' : '참고 링크를 열어 보이는 컷과 실제로 들은 대사를 확인하세요. 열리지 않으면 참고 영상 상태를 기록하고 파일 한 개를 요청하세요.' };
  }
  let externalEdit;
  if (fromReference) {
    const step = advanceReference(project);
    if (step.stage === '외부 편집') externalEdit = step;
    if (step.stage !== '레퍼런스 완료' && !(step.stage === '외부 편집' && fullVideo && existsSync(final))) {
      const { ref, ...rest } = step;
      return { actor: step.stage === '레퍼런스 분석' ? 'agent' : 'user', route, destination: INPUT_GUIDE[route], ...rest };
    }
    done.push('reference.json');
  }
  const episode = higgsfield && existsSync(path('storyboard.json')) ? higgsfieldEpisode(project, request) : undefined;
  if (episode === null) return { stage: '회차 선택', actor: 'user', route, next: '이번에 만들 회차 하나를 알려 주세요.' };
  function finish(selected, freshlyJoined = false) {
    const reviewFiles = flow ? flowReviewFiles(project, selected) : higgsfield ? higgsfieldReviewFiles(project, request) : undefined;
    done.push('final.mp4');
    const review = reviewFinal(project, request, route, { episode: selected, reviewFiles, freshlyJoined });
    return freshlyJoined ? { ...review, announcement: '클립을 회차 영상으로 합쳤습니다. ' + review.next } : review;
  }
  if (hasFinal) {
    const previous = projectJson(project, '합본기록.json');
    const priorRoute = previous?.inputs?.route ?? projectJson(project, 'progress.json')?.route;
    const newProduction = /(?:새로|다시)\s*(?:제작|생성)(?:한다|합니다|하세요|해\s*줘요?|해\s*주세요)?[.!。]?[\t ]*$/mu.test(request);
    if (priorRoute && priorRoute !== route && newProduction
        && (!previous || previous.video === fileHash(final))) {
      const folder = path('이전합본');
      mkdirSync(folder, { recursive: true });
      const archive = mkdtempSync(join(folder, '편집-'));
      for (const file of ['최종검수.json', '합본기록.json']) if (existsSync(path(file))) copyFileSync(path(file), join(archive, file));
      renameSync(final, join(archive, 'final.mp4'));
      hasFinal = false;
      if (externalEdit) return { route, actor: 'user', ...externalEdit };
    } else {
      const board = projectJson(project, 'storyboard.json');
      if (!board?.episodes?.length) return finish(episode);
      const selected = flow ? flowOptions(board, field, false, request).episode : episode;
      if (fromReference) {
        const referenceBoard = selected == null ? board : { ...board, episodes: board.episodes.filter(ep => ep.ep === selected) };
        const missing = compareToReference(referenceBoard, projectJson(project, 'reference.json'));
        if (missing.length) return { stage: '콘티 대조 준비', route, file: 'storyboard.json',
          next: `원본의 ${missing[0]} 컷과 대응하는 콘티 구간을 확인하세요.` };
      }
      if (higgsfield) {
        const step = higgsfieldFinalStep(project, request, episode);
        if (!step) return finish(episode);
        if (!step.restart) return announceHiggsfield(step);
        hasFinal = false;
      } else if (!flow || stages.some(([name]) => !existsSync(path(name)))) {
        if (flow && existsSync(path('clips/flow/카드버전.json'))) return { stage: '합본 자료 확인', actor: 'agent', route,
          next: '기존 합본과 연결된 제작 자료를 복원하고 같은 작품의 회차·카드를 대조하세요.' };
        return finish(selected);
      }
    }
  }
  let completed;
  for (const [file, label, instruction] of stages) {
    if (!existsSync(path(file))) {
      const task = typeof instruction === 'string' ? instruction
        : readFileSync(join(root, 'skills', instruction.skill, 'references', 'generation-prompt.md'), 'utf8').trim();
      return {
        stage: '자료 준비', actor: 'agent', route, file, destination: INPUT_GUIDE[route],
        announcement: completed ? `완료한 작업 · ${completed} / 다음 작업 · ${label}` : `먼저 ${label}부터 진행합니다.`,
        next: `${task}\n\n${file}을 저장한 뒤 같은 작품 폴더에 produce.mjs를 다시 실행해 다음 단계를 진행하세요.`,
      };
    }
    if (!read(file).trim()) throw new Error(`${file} 파일이 비어 있습니다.`);
    if (file.endsWith('.json')) {
      try { JSON.parse(read(file)); }
      catch (error) { throw new Error(`${file}의 JSON 형식을 확인하세요. ${error.message}`); }
    }
    done.push(file);
    if (scope === '대본만' && file === 'script.json') return {
      stage: '대본 완료', actor: 'user', route, file, next: '완성한 대본을 열어 확인하세요.',
    };
    completed = label;
  }
  const board = 'skills/novel-storyboard/scripts/novel-storyboard.mjs';
  const context = ['storyboard.json', '--script', 'script.json', '--cast', 'cast.json', '--art', 'art.json', '--outline', 'outline.json'];
  const inputOnly = scope === '입력만' && Boolean(INPUT_GUIDE[route]);
  const storyboard = JSON.parse(read('storyboard.json'));
  const flowConfig = flow && flowOptions(storyboard, field, inputOnly, request);
  const registration = flow && flowRegistration(project);
  const browserStatus = flow && field('브라우저 상태');
  const service = ROUTE_HANDOFF[route] ? route : null;
  const selectedEpisode = flow ? flowConfig.episode : episode;
  const serviceArgs = service ? ['--protocol', service, '--episode', String(selectedEpisode)] : [];
  run(board, ['validate', ...context, ...serviceArgs, '--no-log']);
  if (fromReference) {
    const referenceBoard = service ? { ...storyboard, episodes: storyboard.episodes.filter(ep => ep.ep === selectedEpisode) } : storyboard;
    const missing = compareToReference(referenceBoard, JSON.parse(read('reference.json')));
    if (missing.length) throw new Error(`콘티가 레퍼런스 컷 순서를 따르지 않습니다. 콘티 컷의 referenceCut에 원본 컷 번호를 순서대로 지정하세요: ${missing.join(', ')}`);
  }
  const imagesInService = ROUTE_HANDOFF[route] && requestField(request, '참조 이미지') === '서비스에서 준비';
  const outputDir = flow ? flowConfig.dir : 'production';
  const flowManifest = `${outputDir}/flow/flow-manifest.json`;
  const settings = flow ? flowConfig.args : [];
  if (higgsfield) {
    settings.push('--episode', String(episode));
    for (const [label, option] of [['(?:영상 스타일|스타일)', '--style'], ['업로드 대본', '--upload'], ['업로드 대본 확인', '--confirm-upload']]) {
      const value = field(label);
      if (value) settings.push(option, value);
    }
  }
  const exportHandoff = () => run(board, ['export', ...context, '--protocol', service ?? 'handoff', '--out', outputDir, '--images', 'images',
    ...settings, ...(registration ? ['--registration', registrationFile] : [])]);
  const flowConflict = log => {
    const candidate = log.match(/^FLOW_GUIDE_CONFLICT (.+)$/m)?.[1].trim();
    if (!candidate) return null;
    return { stage: '입력 자료 확인', actor: 'agent', route, file: `${outputDir}/flow/flow.md`, compare: candidate, destination: INPUT_GUIDE.flow,
      next: '보존한 기존 입력 자료와 새 비교본을 대조하세요. 연출 수정은 해당 콘티에 옮기고 손으로 쓴 메모를 보관한 뒤 입력 자료를 갱신하세요.' };
  };
  let handoffLog = flow ? exportHandoff() : '';
  const conflict = flow && flowConflict(handoffLog);
  if (conflict) return conflict;
  let flowUnits = flow ? JSON.parse(read(flowManifest)) : [];
  const wanted = [...new Set(flowUnits.flatMap(c => c.ingredients.filter(p => p.kind !== '프레임').map(p => p.label)))];
  const only = flow && scope !== '참조 이미지까지' ? ['--only', JSON.stringify(wanted)] : [];
  const makeImages = imageModel && (fullVideo || scope === '참조 이미지까지') && !imagesInService && !hasFinal;
  run('scripts/generate-images.mjs', ['.', ...(makeImages ? ['--model', imageModel] : ['--reuse-only']), ...only]);
  const images = JSON.parse(run('scripts/generate-images.mjs', ['.', '--plan', ...only]));
  const report = 'production-report.html';
  const inputs = ['제작요청.md', ...stages.map(([file]) => file), ...images.filter(i => i.ready).map(i => i.file)];
  if (!existsSync(path(report)) || inputs.some(file => statSync(resolve(project, file)).mtimeMs > statSync(path(report)).mtimeMs)) {
    run('scripts/report.mjs', ['--outline', 'outline.json', '--script', 'script.json', '--cast', 'cast.json',
      '--art', 'art.json', '--storyboard', 'storyboard.json', '--out', report, ...serviceArgs]);
  }
  done.push(report);
  let manifest = [];
  if (!service) {
    run(board, ['export', ...context, '--protocol', 'seedance', '--out', 'production', '--images', 'images']);
    manifest = JSON.parse(read('production/seedance-manifest.json'));
    if (!manifest.length) throw new Error('콘티에 영상으로 만들 구간이 없습니다.');
  }
  if (!flow || flowUnits.some(c => c.ingredients.some(p => p.present !== existsSync(path(p.file))))) {
    handoffLog = exportHandoff();
    const updatedConflict = flow && flowConflict(handoffLog);
    if (updatedConflict) return updatedConflict;
    if (flow) flowUnits = JSON.parse(read(flowManifest));
  }
  const hf = !flow && higgsfieldHandoffState(project);
  const handoff = flow ? ROUTE_HANDOFF.flow.map(file => file.replace(/^production/, outputDir)) :
    higgsfield ? hf.handoff : manifest.map(scene => scene.prompt);
  done.push(...(service ? handoff : [...ROUTE_HANDOFF.flow, ...hf.handoff, ...handoff]), ...images.filter(i => i.ready).map(i => i.file));
  const missing = images.filter(i => !i.ready);
  const actors = missing.filter(i => i.kind === '인물');
  const destination = higgsfield ? hf.destination : INPUT_GUIDE[route];
  if (['콘티만', '프롬프트만', '자료만'].includes(scope)) return {
    stage: '넘김 자료', actor: 'user', route, file: 'storyboard.json', handoff, destination, actors, next: '완성한 콘티와 제작 자료를 열어 확인하세요.',
  };
  const browser = { route, handoff, destination, skill: 'drama-browser-input' };
  if (!fullVideo && !inputOnly && scope !== '참조 이미지까지') return {
    stage: '범위 확인', route, next: '원래 요청에서 마칠 단계를 확인하고 제작요청.md의 제작 범위를 정리하세요.',
  };
  if ((!flow || scope === '참조 이미지까지') && !inputOnly && !hasFinal && missing.length && (!imagesInService || !fullVideo)) return {
    stage: '참조 이미지', actor: 'agent', route, destination, handoff: service ? handoff : [], actors, images: missing,
    announcement: '완료한 작업 · 컷별 콘티 / 다음 작업 · 필요한 참조 이미지 생성',
    next: 'images의 프롬프트와 비율로 각 PNG를 file 경로에 저장하고 같은 명령을 다시 실행하세요. '
      + (imagesInService ? '선택한 영상 서비스의 이미지 도구를 사용하세요.'
        : 'Codex에서는 별도 지정이 없으면 세션의 Codex 이미지 생성 도구를 호출하세요. 로그인된 Codex CLI로 파일을 만들 때는 node scripts/produce.mjs "<작품 폴더>" --image-model codex를 실행하세요.'),
  };
  if (scope === '참조 이미지까지') return {
    stage: '넘김 자료', actor: 'user', route, handoff, next: '준비한 참조 이미지와 제작 자료를 열어 확인하세요.',
  };

  if (higgsfield) {
    const step = advanceHiggsfield(project, request, browser, hf.plan, episode, inputOnly);
    if (!step.received) return announceHiggsfield(step);
    return finish(episode, step.freshlyJoined);
  }

  const clipDir = flow ? 'clips/flow' : 'clips';
  mkdirSync(path(clipDir), { recursive: true });
  const units = flow ? inspectFlowCards(project, flowUnits, { registration, account: field('계정'), projectUrl: field('Flow 프로젝트'), inputOnly, imagesInService }) : manifest;
  const flowStepOptions = { inputOnly, browserStatus, projectRef: registration?.project, totalCards: units.length };
  if (flow) {
    if (!units.length) throw new Error('이번 회차에 영상으로 만들 카드가 없습니다.');
    const projectUrls = new Set(units.filter(card => card.submitted).map(card => card.receipt.record.projectUrl.replace(/\/$/, '')));
    flowStepOptions.projectRef ??= [...projectUrls][0];
    if (projectUrls.size > 1) return { ...browser, stage: '기존 작업 확인', next: '접수 기록의 Flow 프로젝트가 서로 다릅니다. 같은 회차의 프로젝트를 확인하세요.' };
    const checkPlan = save => rememberFlowPlan(project, units, { hasFinal, save, multiple: storyboard.episodes.length > 1,
      returnedEpisode: Number(field('반납 회차')?.match(/\d+/)?.[0]) });
    if (!inputOnly) {
      const prior = checkPlan(false);
      if (prior) {
        const currentCard = units.find(c => c.expected.unit === prior.unit);
        return { ...browser, ...prior, ...(currentCard ? { currentCard: { ...currentCard, canSubmit: false } } : {}) };
      }
      const ambiguous = units.filter(c => ['stale', 'unverified'].includes(c.receipt.state) &&
        !(c.manualReturn && (hasFinal || existsSync(path(c.clip)))));
      if (ambiguous.length) return flowStep(project, browser, ambiguous, flowStepOptions);
    }
    if (hasFinal) {
      checkPlan(true);
      return finish(selectedEpisode);
    }
    const current = inputOnly && !flowConfig.target ? units.find(c => !existsSync(path(c.clip)) && c.receipt.state === 'new') ?? units[0] : units[0];
    const pending = inputOnly ? [current] : units.filter(c => !existsSync(path(c.clip)) && !c.submitted);
    const unsupported = pending[0]?.issue && pending[0];
    if (unsupported) return flowStep(project, browser, [unsupported], flowStepOptions);
    const needed = pending[0]?.ingredients ?? [];
    const frame = needed.find(p => p.kind === '프레임' && !p.present);
    if (frame) return { ...browser, stage: '프레임 준비', file: frame.file, next: `승인된 ${frame.label} 사진을 첨부하세요.` };
    const photo = needed.find(p => p.kind !== '프레임' && !p.assetRef && (imagesInService || !p.present));
    if (photo) {
      if (!imagesInService) return { ...browser, stage: '참조 이미지', currentCard: pending[0], cards: [pending[0]], actors,
        images: missing, destination: flowDestination(pending[0]),
        announcement: `콘티를 준비했습니다. 다음은 ${photo.label} 사진을 준비하는 작업입니다.`,
        next: `${photo.label} 사진을 준비해 ${pending[0].ep}화 ${pending[0].number}번 카드 입력을 이어가세요.` };
      return serviceImageStep(project, browser, pending[0], photo, images.find(i => i.name === photo.label), flowStepOptions);
    }
    if (inputOnly) return flowStep(project, browser, [current], flowStepOptions);
    checkPlan(true);
  }
  const rangesFile = `${clipDir}/편집구간.json`;
  const savedRanges = projectJson(project, rangesFile);
  const selections = savedRanges === undefined ? {} : savedRanges;
  if (!selections || typeof selections !== 'object' || Array.isArray(selections)) {
    throw new Error(`${rangesFile}에 카드별 sourceIn과 sourceOut을 JSON 객체로 저장하세요.`);
  }
  const ranges = [];
  const edits = [];
  const clips = [];
  const cards = [];
  const plan = cutPlan(project, storyboard, projectJson(project, 'script.json'), selectedEpisode);
  const byCut = new Map(plan.map(cut => [cut.cut, cut]));
  const cutPlans = [];
  for (const [index, scene] of units.entries()) {
    const name = flow ? scene.expected.unit : scene.segment;
    const clip = `${clipDir}/${name}.mp4`;
    const job = `${clipDir}/${name}.job.txt`;
    if (!existsSync(path(clip))) {
      if (flow) {
        cards.push(scene);
        continue;
      }
      const attachments = scene.attachments.map(a => a.path);
      const common = { route, number: index + 1, total: manifest.length, prompt: scene.prompt, attachments, clip, job };
      if (existsSync(path(job))) return { ...common, stage: '영상 수신', next: '기록한 요청 ID로 생성 결과를 조회하고 클립을 저장하세요.' };
      if (scene.missing.length) return { ...common, stage: '첨부 준비', next: '이 구간에 필요한 첨부 이미지를 준비하고 다시 실행하세요.', missing: scene.missing };
      return { ...common, stage: '영상 생성', next: `${index + 1}번 구간의 프롬프트와 첨부 이미지로 영상을 만들어 ${clip}에 저장하세요.` };
    }
    let info;
    try { info = probe(path(clip)); }
    catch (error) {
      if (!flow || error.code === 'ENOENT') throw error;
      cards.push({ ...scene, damaged: true });
      continue;
    }
    const clipCuts = flow ? scene.sourceCuts.map(number => byCut.get(number)) : plan.filter(c => c.segment === scene.segment);
    if (!clipCuts.length || clipCuts.some(cut => !cut)) throw new Error(`${name}에 대응하는 회차와 콘티 컷을 확인하세요.`);
    const range = selections[name];
    const timing = editRangeIssue(info, range, scene.seconds);
    const sound = (!timing || !info.audio) && clipDialogueIssue(info, range, clipCuts);
    if (timing || sound) edits.push({ card: name, clip, plannedSeconds: scene.seconds, sourceSeconds: info.duration,
      reason: [timing, sound].filter(Boolean).join(' '), ...(sound && { audioIssue: sound }) });
    ranges.push(range);
    clips.push(path(clip));
    cutPlans.push(clipCuts);
    done.push(clip);
  }
  if (cards.length) return flowStep(project, browser, cards, flowStepOptions);
  if (edits.length) return {
    stage: '클립 편집', actor: 'agent', route, edits, file: rangesFile,
    next: `${edits[0].card} · ${edits[0].audioIssue || edits[0].reason}`,
  };
  joinClips(final, clips, ranges, cutPlans);
  return finish(selectedEpisode, true);
}

const [folder, option, imageModel, ...extra] = process.argv.slice(2);
if (!folder || folder.startsWith('--') || extra.length || (option && (option !== '--image-model' || !imageModel))) {
  console.error('사용법: node scripts/produce.mjs <작품 폴더> [--image-model 모델]');
  process.exitCode = 1;
} else {
  const project = resolve(folder);
  mkdirSync(project, { recursive: true });
  const done = [];
  let result;
  try {
    result = advance(project, done, imageModel);
  } catch (error) {
    const next = ['ffmpeg', 'ffprobe'].includes(error.path) && error.code === 'ENOENT'
      ? `${error.path}를 찾을 수 없습니다. 설치한 뒤 ${error.path} -version으로 확인하세요.` : error.message;
    result = { stage: '수정 필요', next };
    process.exitCode = 1;
  }
  const status = JSON.stringify({ project, done, actor: result.stage === '완성' ? 'user' : 'agent', ...result }, null, 2);
  const temporary = join(project, `.progress-${process.pid}.tmp`);
  writeFileSync(temporary, status + '\n');
  renameSync(temporary, join(project, 'progress.json'));
  console.log(status);
}
