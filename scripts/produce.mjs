import { execFileSync } from 'node:child_process';
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { editRangeIssue, joinClips, probe } from './join-clips.mjs';
import { reviewFinal } from './final-review.mjs';
import { advanceReference, compareToReference, findReferenceVideo, VIDEO_EXT } from './reference.mjs';
import { pendingImages, photoDestination, readRegistration, recordFlowPhotos, registerImages, registrationFile, registrationProject } from './image-step.mjs';
import { prepareImages } from './generate-images.mjs';
import { readJson, readingFile, readText, requestField } from './project-files.mjs';
import { receiveSource } from './source-input.mjs';
import { checkSource } from './source-check.mjs';
import { loadConfig } from '../skills/character-refs/scripts/models.mjs';
import { slug } from '../skills/novel-art/scripts/novel-art.mjs';
import { renderMarkdown, validateScript } from '../skills/novel-script/scripts/novel-script.mjs';

import { flowOptions, flowStep, inspectFlowCards, rememberFlowPlan, serviceImageStep } from './flow-production.mjs';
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


function checkFinalClips(final, clips) {
  const finalTime = statSync(final).mtimeMs;
  if (clips.some(clip => existsSync(clip) && statSync(clip).mtimeMs > finalTime)) {
    throw new Error('합본 이후 클립 또는 편집 구간이 바뀌었습니다. 기존 final.mp4를 다른 이름으로 보관하고 다시 실행하세요.');
  }
}

function briefStage(project, file, title) {
  if (file === 'source.txt') return file;
  const doc = readJson(join(project, file));
  let rows;
  switch (file) {
    case 'outline.json': rows = [doc.summary || doc.adaptation?.core, ...(doc.episodes ?? []).map(e => e.synopsis || e.summary || e.title)]; break;
    case 'cast.json': rows = (doc.characters ?? []).map(c => [c.name, c.oneLiner].filter(Boolean).join(' · ')); break;
    case 'art.json': rows = [...(doc.scenes ?? []), ...(doc.props ?? [])].map(i => [i.name, i.summary].filter(Boolean).join(' · ')); break;
    case 'script.json': {
      const ctx = { outline: readJson(join(project, 'outline.json')), art: readJson(join(project, 'art.json')) };
      return readingFile(project, '촬영-대본', renderMarkdown(doc, ctx));
    }
    case 'staging.json': rows = (doc.locations ?? []).map(l => l.name + ' · ' + (l.items ?? []).map(i => i.name).join(', ')); break;
    default: return;
  }
  return readingFile(project, title, ['# ' + (doc.source || '') + ' ' + title, '', ...rows.filter(Boolean)].join('\n\n') + '\n');
}

async function advance(project, done, options) {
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
  let request = existsSync(path('제작요청.md')) ? read('제작요청.md') : '';
  const field = label => requestField(request, label);
  const route = routeOf(request);
  const flow = route === 'flow';
  const scope = field('제작 범위');
  const fullVideo = !scope || scope === '영상까지';
  const destinationBeforeVideo = flow ? photoDestination.flow + ' 등록한 사진은 이 프로젝트의 Video에서 해당 컷에 사용합니다.' : photoDestination[route];
  const browserStatus = field('브라우저 상태');
  const browserAvailable = options.browser && !['수동', '첨부 불가', '제어 불가', '로그인 필요'].includes(browserStatus);
  if (!fullVideo && !['대본만', '콘티만', '프롬프트만', '자료만', '참조 이미지까지', '입력만'].includes(scope)) {
    return { stage: '범위 확인', actor: 'agent', route, announcement: '맡긴 작업의 끝점을 확인합니다.',
      next: '사용자의 요청에서 마지막 작업을 찾아 제작요청.md의 제작 범위에 기록하세요. 불분명할 때만 한 번 물으세요.' };
  }
  const refLink = field('참고 영상') || field('레퍼런스 링크');
  const intake = refLink ? '참고 영상: ' + refLink.replace(/^(["'])(.*)\1$/, '$2') + '\n' + request : request;
  const input = await receiveSource(project, intake, browserAvailable && field('참고 영상 상태') !== '열리지 않음');
  if (input.step) return { route, destination: destinationBeforeVideo, ...input.step };
  if (!route && (fullVideo || scope === '입력만')) return {
    stage: '경로 선택', actor: 'user',
    announcement: '컷별로 만들려면 Google Flow, 대본을 올려 회차로 만들려면 Higgsfield를 선택하세요.',
    resultFile: existsSync(path('source.txt')) ? 'source.txt' : input.video,
    next: 'Google Flow로 만들까요, Higgsfield로 만들까요?',
    file: '제작요청.md',
  };
  if (flow && input.video && refLink && VIDEO_EXT.test(refLink.replace(/["']$/, '')) && !input.link && !existsSync(path('reference.json'))) {
    const copy = path('reference' + extname(input.video).toLowerCase());
    if (!existsSync(copy)) copyFileSync(input.video, copy, constants.COPYFILE_EXCL);
  }
  const fromReference = existsSync(path('reference.json')) || input.video || findReferenceVideo(project);
  if (fromReference) {
    const step = advanceReference(project, input);
    if (step.stage !== '레퍼런스 완료') {
      const { ref, ...rest } = step;
      return { route, destination: destinationBeforeVideo, actor: step.stage === '레퍼런스 분석' ? 'agent' : 'user', ...rest };
    }
    done.push('reference.json');
  }
  const sourceIssue = scope !== '참조 이미지까지' && checkSource(project, request, scope);
  if (sourceIssue) return { route, destination: destinationBeforeVideo, ...sourceIssue };
  const final = path('final.mp4');
  const hasFinal = fullVideo && existsSync(final);
  if (hasFinal && ROUTE_HANDOFF[route] && (!flow || stages.some(([name]) => !existsSync(path(name))))) {
    if (!existsSync(path('storyboard.json')) && ['source.txt', '대본.txt', 'script.json'].some(name => existsSync(path(name)))) {
      return { stage: '콘티 대조 준비', actor: 'agent', route, file: 'storyboard.json',
        next: '원문·생성 지시·승인된 편집 기준에서 의도한 컷과 길이를 찾아 storyboard.json에 옮기세요. 편집 계획이 남아 있지 않으면 원문을 바탕으로 비교용 콘티를 작성해 그 사실을 표시하세요. 받은 영상을 보존한 채 제작 명령을 다시 실행하세요.' };
    }
    if (flow && existsSync(path('clips/flow')) && readdirSync(path('clips/flow')).some(name =>
      name === '카드버전.json' || /^E\d+-\d+\.(?:job\.txt|mp4)$/i.test(name))) return { stage: '합본 자료 확인', actor: 'agent', route,
      next: '기존 합본과 연결된 제작 자료를 복원하고 같은 작품의 회차·카드를 대조하세요.' };
    done.push('final.mp4');
    const episode = flow && existsSync(path('storyboard.json')) ? flowOptions(JSON.parse(read('storyboard.json')), field, false).episode : undefined;
    return reviewFinal(project, request, route, { episode });
  }
  if (scope === '대본만' && existsSync(path('script.json'))) {
    const script = readJson(path('script.json'));
    const ctx = {};
    for (const key of ['outline', 'art', 'cast']) if (existsSync(path(key + '.json'))) ctx[key] = readJson(path(key + '.json'));
    const problems = validateScript(script, ctx);
    if (problems.length) return { stage: '대본 보완', actor: 'agent', route, file: 'script.json', problems,
      resultFile: existsSync(path('source.txt')) ? 'source.txt' : undefined,
      announcement: '촬영 대본에서 보완할 부분을 찾았습니다.', next: problems.join('\n') };
    const file = readingFile(project, '촬영-대본', renderMarkdown(script, ctx));
    done.push('script.json', file);
    return { stage: '대본 완료', actor: 'user', route, file, resultFile: file,
      announcement: '대본의 행동과 대사를 검증하고 읽기용 대본을 저장했습니다.', next: '촬영 대본을 열어 첫 장면의 대사를 읽어 보세요.' };
  }
  const imagesInService = ROUTE_HANDOFF[route] && field('참조 이미지') === '서비스에서 준비';
  const serviceProject = photoDestination[route] && (fullVideo || scope === '입력만') ? registrationProject(project, route) : undefined;
  const existingOnly = /기존 (?:사진|이미지)만|장소[·와과 ]+소품 (?:이미지 )?생성 없이/.test(request);
  const imageOptions = { browser: browserAvailable, sessionImages: options.sessionImages && scope !== '입력만' && !existingOnly, imagesInService };
  const adaptForHiggs = route === 'higgsfield' && ['소재', '소설', '줄거리'].includes(field('원문 유형'));
  const getImages = async (only, generate = true) => {
    const mayGenerate = generate && !hasFinal && (fullVideo || scope === '참조 이미지까지') && !imagesInService && !existingOnly;
    const selected = mayGenerate && (options.imageModel || (!options.sessionImages && loadConfig().anchorModel));
    try { return await prepareImages(project, { selected, only, reuseOnly: !selected }); }
    catch (error) {
      if (!error.modelFailure) throw error;
      imageOptions.sessionImages = false;
      return prepareImages(project, { only, reuseOnly: true });
    }
  };
  let images;
  let resultFile;
  let completed;
  const materialOnly = ['콘티만', '프롬프트만', '자료만'].includes(scope);
  const cardInput = flow && scope === '입력만' && field('대상');
  if (cardInput && !existsSync(path('storyboard.json'))) return { stage: '콘티 받기', actor: 'user', route, destination: INPUT_GUIDE.flow,
    announcement: `${cardInput} 입력을 준비합니다.`, next: '입력할 컷이 들어 있는 기존 콘티를 이 채팅에 첨부해 주세요.' };
  const reuseScript = (materialOnly || cardInput) && existsSync(path('script.json')) && !existsSync(path('source.txt'));
  const neededStages = reuseScript ? stages.slice(1) : stages;
  for (const [index, [file, label, instruction]] of neededStages.entries()) {
    if (!existsSync(path(file))) {
      const task = typeof instruction === 'string' ? instruction
        : readFileSync(join(root, 'skills', instruction.skill, 'references', 'generation-prompt.md'), 'utf8').trim();
      return {
        stage: '자료 준비', actor: file === 'source.txt' ? 'user' : 'agent', route, file, resultFile, serviceProject,
        destination: destinationBeforeVideo,
        announcement: completed ? `완료한 작업 · ${completed} / 다음 작업 · ${label}` : `먼저 ${label}부터 진행합니다.`,
        next: file === 'source.txt' ? '대본이나 참고 영상을 이 채팅에 첨부해 주세요.'
          : `${task}\n\n${file}을 저장한 뒤 같은 작품 폴더에 produce.mjs를 다시 실행해 다음 단계를 진행하세요.`,
      };
    }
    if (!read(file).trim()) throw new Error(`${file} 파일이 비어 있습니다.`);
    if (file.endsWith('.json')) {
      try { JSON.parse(read(file)); }
      catch (error) { throw new Error(`${file}의 JSON 형식을 확인하세요. ${error.message}`); }
    }
    done.push(file);
    completed = label;
    if (file === 'source.txt' && adaptForHiggs && (fullVideo || scope === '입력만') && !existsSync(path('회차원문.txt'))
        && (!existsSync(path('storyboard.json')) || existsSync(path(registrationFile(route))))) {
      if (scope === '입력만' && !existsSync(path('script.json'))) return { stage: '원문 접수', actor: 'user', route, file: 'source.txt',
        announcement: '소재를 받았습니다.', next: 'Upload your script에 올릴 확정 대본 한 개를 첨부해 주세요.' };
      return { stage: '자료 준비', actor: 'agent', route, destination: photoDestination[route], file: '회차원문.txt', resultFile: 'source.txt',
        announcement: '소재를 받았습니다. 등록에 쓸 회차 원문을 작성합니다.',
        next: '기존 촬영 대본이 있으면 확정한 화자·대사·행동을 그대로 회차원문.txt에 옮기세요. 소재부터 시작하면 원래 소재 파일을 보존하고 지정한 사건·결말·대사로 회차 원문을 작성하세요. 사용자가 승인 대상으로 정한 경우 확정 후 등록하세요.' };
    }
    const nextFile = neededStages[index + 1]?.[0];
    if (nextFile && !existsSync(path(nextFile))) resultFile = briefStage(project, file, label);
    const earlyRegistration = photoDestination[route] && (fullVideo || scope === '입력만')
      && (!existsSync(path('storyboard.json')) || !flow && existsSync(path(registrationFile(route))));
    if (file === 'art.json' && (earlyRegistration || scope === '참조 이미지까지')) {
      images = await getImages();
      if (flow) recordFlowPhotos(project, images);
      if (existingOnly && !images.some(i => i.ready)) return { stage: '기준 사진 받기', actor: 'user', route,
        next: '이번 작품에 쓸 기존 기준 사진 한 장을 첨부해 주세요.' };
      const needed = existingOnly ? images.filter(i => i.ready) : images;
      const pending = pendingImages(project, needed, route, imageOptions);
      const login = { stage: '로그인', actor: 'user', route, destination: photoDestination[route],
        next: '열려 있는 같은 서비스 탭에서 지정한 계정으로 로그인하세요.' };
      if (pending?.stage === '참조 이미지' && imagesInService && browserStatus === '로그인 필요') return { ...login, resultFile: pending.resultFile };
      if (pending) return pending;
      resultFile = needed[0].file;
      if (scope === '참조 이미지까지') return { stage: '넘김 자료', actor: 'user', route, destination: photoDestination[route], file: resultFile, resultFile, images: needed,
        announcement: `기준 사진 ${needed.length}장을 준비했습니다.`, next: `${needed[0].name} 사진을 열어 확인하세요.` };
      const registration = registerImages(project, needed, route, browserAvailable, scope === '입력만' && !existsSync(path('storyboard.json')),
        adaptForHiggs && existsSync(path('회차원문.txt')) ? '회차원문.txt' : 'source.txt');
      if (registration?.stage === '기준 사진 등록' && browserStatus === '로그인 필요') return { ...login, resultFile };
      if (registration) return registration;
      completed = '서비스에서 기준 사진 등록 확인';
    }
  }
  const board = 'skills/novel-storyboard/scripts/novel-storyboard.mjs';
  const context = ['storyboard.json', '--script', 'script.json', '--cast', 'cast.json', '--art', 'art.json', '--outline', 'outline.json'];
  const inputOnly = scope === '입력만' && Boolean(INPUT_GUIDE[route]);
  const storyboard = JSON.parse(read('storyboard.json'));
  if (flow && field('Flow 첨부') === undefined) {
    const art = readJson(path('art.json'));
    const supplied = (field('기준 이미지') || '').split(/[,;\n]/).map(s => s.trim().replace(/^[`"]|[`"]$/g, ''));
    const stems = new Set(supplied.map(file => basename(file, extname(file))));
    const names = [...(art.scenes ?? []), ...(art.props ?? [])]
      .filter(item => item.image?.file || stems.has(item.name) || stems.has(slug(item.name) + '-sheet')).map(item => item.name);
    if (names.length) {
      recordFlowPhotos(project, await prepareImages(project, { only: names, planOnly: true }));
      request = read('제작요청.md');
    }
  }
  const flowConfig = flow && flowOptions(storyboard, field, inputOnly, request);
  const registration = flow && serviceProject ? readRegistration(project, route) : undefined;
  const service = ROUTE_HANDOFF[route] ? route : null;
  run(board, ['validate', ...context, ...(service ? ['--protocol', service] : []), ...(flow ? ['--episode', String(flowConfig.episode)] : []), '--no-log']);
  if (fromReference) {
    const referenceBoard = flow ? { ...storyboard, episodes: storyboard.episodes.filter(ep => ep.ep === flowConfig.episode) } : storyboard;
    const missing = compareToReference(referenceBoard, JSON.parse(read('reference.json')));
    if (missing.length) throw new Error(`콘티가 레퍼런스 컷 순서를 따르지 않습니다. 콘티 컷의 referenceCut에 원본 컷 번호를 순서대로 지정하세요: ${missing.join(', ')}`);
  }
  const outputDir = flow ? flowConfig.dir : 'production';
  const flowManifest = `${outputDir}/flow/flow-manifest.json`;
  const exportHandoff = () => run(board, ['export', ...context, '--protocol', service ?? 'handoff', '--out', outputDir, '--images', 'images',
    ...(flow ? flowConfig.args : []), ...(registration ? ['--registration', registrationFile(route)] : [])]);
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
  const ingredientNames = cards => [...new Set(cards.flatMap(c => c.ingredients.filter(p => p.kind !== '프레임').map(p => p.label)))];
  images = materialOnly ? [] : flow ? await getImages(ingredientNames(flowUnits), false) : images ?? await getImages();
  if (registration) {
    const unknown = flowUnits.flatMap(c => c.ingredients).find(p => /^(?:미확인|미등록|대기|없음|unknown|pending)$/i.test(String(p.assetRef).trim()));
    if (unknown) return { stage: '기준 사진 등록', actor: browserAvailable ? 'agent' : 'user', route, serviceProject,
      skill: 'drama-browser-input', registrationFile: registrationFile(route), file: unknown.file, destination: photoDestination.flow,
      announcement: `${unknown.label} 사진의 등록 이름을 확인해야 합니다.`,
      next: browserAvailable ? '같은 Flow 프로젝트의 미리보기를 대조해 실제 소재 이름이나 ID를 기록하세요.'
        : `같은 Flow 프로젝트에서 ${unknown.label}의 등록 이름이 보이는 화면을 이 채팅에 보내 주세요.` };
  }
  const report = 'production-report.html';
  const inputs = [...neededStages.map(([file]) => file), ...images.filter(i => i.ready).map(i => i.file)];
  if (existsSync(path('제작요청.md'))) inputs.push('제작요청.md');
  if (!existsSync(path(report)) || inputs.some(file => statSync(resolve(project, file)).mtimeMs > statSync(path(report)).mtimeMs)) {
    run('scripts/report.mjs', ['--outline', 'outline.json', '--script', 'script.json', '--cast', 'cast.json',
      '--art', 'art.json', '--storyboard', 'storyboard.json', '--out', report, ...(service ? ['--protocol', service] : []),
      ...(flow ? ['--episode', String(flowConfig.episode)] : [])]);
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
  const speech = handoffLog.split('\n').find(line => line.includes('action이 말하는 행위를 적고 있습니다'));
  if (speech) throw new Error(`storyboard.json을 고치세요. ${speech.replace(/^⚠️\s*/, '')}`);
  const handoff = flow ? ROUTE_HANDOFF.flow.map(file => file.replace(/^production/, outputDir)) :
    ROUTE_HANDOFF[route] ?? manifest.map(scene => scene.prompt);
  done.push(...(service ? handoff : [...ROUTE_HANDOFF.flow, ...ROUTE_HANDOFF.higgsfield, ...handoff]), ...images.filter(i => i.ready).map(i => i.file));
  const missing = images.filter(i => !i.ready);
  const actors = missing.filter(i => i.kind === '인물');
  const destination = INPUT_GUIDE[route];
  if (materialOnly) {
    const file = scope === '프롬프트만' ? (service ? handoff[1] : handoff[0]) : `${outputDir}/대본과-콘티.txt`;
    return { stage: '넘김 자료', actor: 'user', route, file, handoff, destination, actors,
      next: scope === '프롬프트만' ? '첫 장면의 생성 문장을 열어 확인하세요.' : '완성한 콘티를 열어 첫 컷을 확인하세요.' };
  }
  const browser = { route, handoff, destination, serviceProject, skill: 'drama-browser-input' };
  if (!flow && !inputOnly && !hasFinal && missing.length && !existingOnly) {
    return { handoff, ...pendingImages(project, images, route, imageOptions) };
  }

  const inputStep = { ...browser, stage: '화면 입력', next: '요청한 자료를 화면에 입력하고 첨부 상태를 확인하면 마칩니다.' };

  if (route === 'higgsfield') {
    mkdirSync(path('clips/higgsfield'), { recursive: true });
    const job = 'clips/higgsfield/episode.job.txt';
    const submitted = !inputOnly && existsSync(path(job));
    const uploadChoice = requestField(request, '업로드 대본');
    if (uploadChoice && !['script.txt', 'script.generated.txt'].includes(uploadChoice)) {
      throw new Error('업로드 대본에는 script.txt 또는 script.generated.txt를 지정하세요.');
    }
    if (!submitted && handoffLog.includes('script.generated.txt') && !uploadChoice) return {
      stage: '대본 선택', actor: 'user', route, handoff, destination,
      next: 'production/higgsfield/script.txt와 script.generated.txt의 차이를 확인하고 선택한 파일명을 제작요청.md의 「업로드 대본:」 줄에 기록하세요.',
    };
    const upload = 'production/higgsfield/' + (uploadChoice ?? 'script.txt');
    if (!submitted && !existsSync(path(upload))) throw new Error(`업로드할 대본 파일을 확인하세요: ${upload}`);
    if (inputOnly) return { ...inputStep, upload };
    return {
      ...browser, stage: submitted ? '영상 수신' : '영상 생성',
      upload, job, file: 'final.mp4',
      next: submitted
        ? 'job에 기록한 작품을 열어 진행 상태를 확인하고 남은 단계부터 계속하세요. 회차 완성본을 final.mp4로 저장한 뒤 다시 실행하세요.'
        : '기존 작품의 접수 여부를 확인한 뒤 upload 대본과 Cast & World 자료로 회차를 제작하세요. 프로젝트 주소나 요청 ID를 즉시 job에 기록하고 완성본 수신까지 이어가세요.',
    };
  }

  const clipDir = flow ? 'clips/flow' : 'clips';
  mkdirSync(path(clipDir), { recursive: true });
  const units = flow ? inspectFlowCards(project, flowUnits, { registration, account: field('계정'), projectUrl: field('Flow 프로젝트'), inputOnly, imagesInService }) : manifest;
  const flowStepOptions = { inputOnly, browserStatus: browserStatus || (browserAvailable ? undefined : '수동'), projectRef: serviceProject, totalCards: units.length };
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
      checkFinalClips(final, [...units.map(c => path(c.clip)), path('clips/flow/편집구간.json')]);
      done.push('final.mp4');
      return reviewFinal(project, request, route, { episode: flowConfig.episode });
    }
    const current = inputOnly && !flowConfig.target ? units.find(c => !existsSync(path(c.clip)) && c.receipt.state === 'new') ?? units[0] : units[0];
    const pending = inputOnly ? [current] : units.filter(c => !existsSync(path(c.clip)) && !c.submitted);
    const unsupported = pending[0]?.issue && pending[0];
    if (unsupported) return flowStep(project, browser, [unsupported], flowStepOptions);
    const needed = pending[0]?.ingredients ?? [];
    const frame = needed.find(p => p.kind === '프레임' && !p.present);
    if (frame) return { ...browser, stage: '프레임 준비', actor: 'user', file: frame.file, next: `승인된 ${frame.label} 사진을 첨부하세요.` };
    if (!imagesInService && existsSync(path(registrationFile(route)))) {
      const local = images.filter(i => i.ready && needed.some(p => p.kind !== '프레임' && p.label === i.name));
      if (local.length) {
        const step = registerImages(project, local, route, browserAvailable, false);
        if (step) return { ...browser, ...step };
      }
    }
    const photo = needed.find(p => p.kind !== '프레임' && !p.assetRef && (imagesInService || !p.present));
    if (photo) {
      const image = images.find(i => i.name === photo.label);
      if (imagesInService) return serviceImageStep(project, browser, pending[0], photo, image, flowStepOptions);
      if (existingOnly) return { ...browser, stage: '기준 사진 받기', actor: 'user', currentCard: pending[0],
        next: `이 컷에 지정한 ${photo.label}의 기존 기준 사진을 첨부해 주세요.` };
      if (fullVideo && !options.flowImagesPrepared && (options.imageModel || !options.sessionImages && loadConfig().anchorModel)) {
        // 접수·수신한 카드는 건너뛴다. 준비한 사진은 새 카드 버전에 반영한 뒤 진행한다.
        const toGenerate = pending.filter(c => !c.issue).map(c => ({ ingredients: c.ingredients.filter(p => !p.assetRef) }));
        const prepared = await getImages(ingredientNames(toGenerate));
        if (prepared.find(i => i.name === photo.label)?.ready) {
          done.length = 0;
          return advance(project, done, { ...options, flowImagesPrepared: true });
        }
      }
      const step = pendingImages(project, [image, ...images.filter(i => i !== image)], route, imageOptions);
      return { ...browser, ...step, currentCard: pending[0], cards: [pending[0]], cardDestination: flowDestination(pending[0]) };
    }
    if (inputOnly) return flowStep(project, browser, [current], flowStepOptions);
    checkPlan(true);
  }
  const rangesFile = `${clipDir}/편집구간.json`;
  const selections = existsSync(path(rangesFile)) ? JSON.parse(read(rangesFile)) : {};
  if (!selections || typeof selections !== 'object' || Array.isArray(selections)) {
    throw new Error(`${rangesFile}에 카드별 sourceIn과 sourceOut을 JSON 객체로 저장하세요.`);
  }
  const ranges = [];
  const edits = [];
  const clips = [];
  const cards = [];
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
    const range = selections[name];
    const reason = editRangeIssue(info, range, scene.seconds);
    if (reason) edits.push({ card: name, clip, plannedSeconds: scene.seconds, sourceSeconds: info.duration, reason });
    ranges.push(range);
    clips.push(path(clip));
    done.push(clip);
  }
  if (cards.length) return flowStep(project, browser, cards, flowStepOptions);
  if (existsSync(final)) checkFinalClips(final, [...clips, path(rangesFile)]);
  else {
    if (edits.length) return {
      stage: '클립 편집', actor: 'agent', route, edits, file: rangesFile,
      next: `${edits[0].card}부터 원본을 재생해 대사와 필수 행동을 살릴 시작·끝을 찾으세요. `
        + `${rangesFile}에 카드 ID별로 {"sourceIn": 시작 초, "sourceOut": 끝 초}를 기록한 뒤 다시 실행하세요. `
        + '카드 중간도 잘라야 하면 원본을 보관하고 별도로 편집한 파일을 클립 경로에 저장하세요. '
        + '필수 대사나 동작이 더 길면 해당 컷의 콘티 시간을 실제 연기에 맞추세요.',
    };
    joinClips(final, clips, ranges);
  }
  done.push('final.mp4');
  return reviewFinal(project, request, route, { episode: flowConfig?.episode });
}

const cli = (() => {
  try { return parseArgs({ allowPositionals: true, options: {
    'image-model': { type: 'string' }, 'session-images': { type: 'boolean' }, 'browser-input': { type: 'boolean' },
  } }); } catch { return null; }
})();
if (cli?.positionals.length !== 1) {
  console.error('사용법: node scripts/produce.mjs <작품 폴더> [--image-model 모델] [--session-images] [--browser-input]');
  process.exitCode = 1;
} else {
  const project = resolve(cli.positionals[0]);
  mkdirSync(project, { recursive: true });
  const done = [];
  let result;
  try {
    result = await advance(project, done, { imageModel: cli.values['image-model'], sessionImages: cli.values['session-images'], browser: cli.values['browser-input'] });
  } catch (error) {
    const next = ['ffmpeg', 'ffprobe'].includes(error.path) && error.code === 'ENOENT'
      ? '[FFmpeg 다운로드](https://ffmpeg.org/download.html)에서 운영체제용 FFmpeg와 ffprobe를 설치한 뒤 같은 작품에서 이어가세요.' : error.message;
    result = { stage: error.stage || '수정 필요', next: error.detail || next, announcement: next, file: error.file, compare: error.compare,
      actor: ['사진 다시 받기', '기준 사진 선택'].includes(error.stage) || next.startsWith('[FFmpeg') ? 'user' : 'agent' };
    process.exitCode = 1;
  }
  if (!result.route && existsSync(join(project, '제작요청.md'))) {
    try { result.route = routeOf(readText(join(project, '제작요청.md'))); } catch { /* 원래 읽기 오류를 전달한다. */ }
  }
  result.destination ??= photoDestination[result.route];
  if (result.stage === '자료 준비' && result.file === 'source.txt') result.announcement = result.next;
  const actor = result.actor ?? (result.stage === '완성' ? 'user' : 'agent');
  const routeGuide = result.route === 'flow' ? result.handoff?.find(name => name.endsWith('/flow.md')) : undefined;
  const file = [result.resultFile, result.file, result.upload, routeGuide, result.handoff?.[0]]
    .find(name => name && !name.endsWith('.json') && name !== '제작요청.md' && existsSync(resolve(project, name)));
  result.announcement ??= result.stage === '넘김 자료' ? '읽을 수 있는 제작 자료를 저장했습니다.' : result.stage;
  const card = result.currentCard && `${result.currentCard.ep}화 ${String(result.currentCard.number).padStart(2, '0')}번 카드`;
  const agentActions = { '원문 대조': '바뀐 구간을 원문과 대조합니다.', '대본 보완': '해당 장면의 대본을 보완합니다.',
    '레퍼런스 분석': '참고 영상을 재생해 각 컷의 행동과 발화를 확인합니다.', '참조 이미지': '다음 기준 사진을 준비합니다.',
    '기준 사진 등록': '같은 서비스 작품에서 기준 사진의 등록 상태를 확인합니다.', '링크 확인': '링크의 원문을 확인합니다.',
    'Flow 사진 준비': '같은 Flow 프로젝트에서 해당 사진의 미리보기를 확인합니다.', '화면 입력': '요청한 컷의 문장과 사진을 입력해 미리보기를 확인합니다.',
    '영상 생성': card ? `같은 프로젝트에서 ${card}의 접수 이력을 확인하고 생성을 진행합니다.` : '선택한 서비스에서 이번 작품의 다음 장면을 확인합니다.',
    '영상 수신': card ? `같은 프로젝트에서 ${card}의 생성 결과를 확인합니다.` : '같은 프로젝트에서 생성 결과를 확인합니다.',
    '기존 작업 확인': '같은 프로젝트에서 현재 카드의 기존 접수를 확인합니다.', '옛 버전 확인': '해당 카드의 이전 접수와 지금의 문장·사진을 대조합니다.',
    'Flow 설정 확인': '현재 카드에 지정한 사진과 입력 모드를 확인합니다.', '클립 다시 받기': '같은 접수에서 해당 카드의 영상을 다시 받습니다.',
    '입력 자료 확인': '직접 고친 메모와 새 입력 문장을 대조합니다.', '기준 사진 연결': '제공한 사진을 해당 배역이나 장소·소품에 연결합니다.',
    '검수 대기': '합본을 재생해 콘티와 대조합니다.' };
  const parts = result.announcement.split(' / 다음 작업 · ');
  const needsRepair = result.stage === '수정 필요' && actor === 'agent';
  const selection = { '대본 변경 확인': '두 원문 중 이번 작품에 쓸 내용을 골라 주세요.', '대본 선택': '이번에 올릴 대본을 골라 주세요.' };
  result.student = { announcement: needsRepair ? '제작 자료에서 보완할 부분을 찾았습니다.' : parts[0].replace(/^완료한 작업 · /, ''), file, actor,
    next: needsRepair ? '해당 자료를 보완합니다.' : actor === 'user' ? (selection[result.stage] || result.next) : (parts[1] || agentActions[result.stage] || result.announcement),
    ...(result.compare ? { compare: result.compare } : {}),
    ...(actor === 'user' && result.manual ? { promptFile: result.promptFile, ...result.manual } : {}),
    ...(result.destination ? { destination: result.destination } : {}) };
  const status = JSON.stringify({ project, done, actor: result.stage === '완성' ? 'user' : 'agent', ...result }, null, 2);
  const temporary = join(project, `.progress-${process.pid}.tmp`);
  writeFileSync(temporary, status + '\n');
  renameSync(temporary, join(project, 'progress.json'));
  console.log(status);
}
