import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { editRangeIssue, joinClips, probe } from './join-clips.mjs';
import { reviewFinal } from './final-review.mjs';
import { advanceReference, compareToReference, findReferenceVideo } from './reference.mjs';
import { advanceHiggsfield, announceHiggsfield, higgsfieldEpisode, higgsfieldFinalStep, higgsfieldHandoffState, higgsfieldInputOnly, higgsfieldReviewFiles } from './higgsfield.mjs';
import { readText, requestField } from './project-files.mjs';

import { INPUT_GUIDE } from '../skills/novel-storyboard/scripts/handoff.mjs';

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

const flowManifest = 'production/flow/flow-manifest.json';
const flowCardId = card => `E${String(card.ep).padStart(2, '0')}-${String(card.number).padStart(2, '0')}`;

function checkFinalClips(final, clips) {
  const finalTime = statSync(final).mtimeMs;
  if (clips.some(clip => existsSync(clip) && statSync(clip).mtimeMs > finalTime)) {
    throw new Error('합본 이후 클립 또는 편집 구간이 바뀌었습니다. 기존 final.mp4를 다른 이름으로 보관하고 다시 실행하세요.');
  }
}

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
  if (route === 'higgsfield' && scope === '입력만') {
    const step = higgsfieldInputOnly(project, request);
    if (step) return step;
  }
  // 참고 대사를 고친 작품은 이미 합본이 있어도 승인된 원문부터 대조한다.
  const fromReference = existsSync(path('reference.json')) || findReferenceVideo(project);
  if (fromReference) {
    const step = advanceReference(project);
    if (step.stage !== '레퍼런스 완료') {
      const { ref, ...rest } = step;
      return { actor: step.stage === '레퍼런스 분석' ? 'agent' : 'user', ...rest };
    }
    done.push('reference.json');
  }
  const episode = route === 'higgsfield' && existsSync(path('storyboard.json')) ? higgsfieldEpisode(project, request) : undefined;
  if (episode === null) return { stage: '회차 선택', actor: 'user', route, next: '이번에 만들 회차 하나를 알려 주세요.' };
  if (fullVideo && ROUTE_HANDOFF[route] && existsSync(final)) {
    if (!existsSync(path('storyboard.json')) && ['source.txt', '대본.txt', 'script.json'].some(name => existsSync(path(name)))) {
      return { stage: '콘티 대조 준비', actor: 'agent', route, file: 'storyboard.json',
        next: '원문·생성 지시·승인된 편집 기준에서 의도한 컷과 길이를 찾아 storyboard.json에 옮기세요. 편집 계획이 남아 있지 않으면 원문을 바탕으로 비교용 콘티를 작성해 그 사실을 표시하세요. 받은 영상을 보존한 채 제작 명령을 다시 실행하세요.' };
    }
    if (route === 'flow' && existsSync(path('clips/flow')) && existsSync(path(flowManifest))) {
      const cards = JSON.parse(read(flowManifest));
      checkFinalClips(final, [...cards.map(card => path(`clips/flow/${flowCardId(card)}.mp4`)), path('clips/flow/편집구간.json')]);
    }
    const step = route === 'higgsfield' && higgsfieldFinalStep(project, request, episode);
    if (!step?.restart) {
      if (step) return announceHiggsfield(step);
      done.push('final.mp4');
      return reviewFinal(project, request, route, route === 'higgsfield' ? { episode, reviewFiles: higgsfieldReviewFiles(project, request) } : {});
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
  run(board, ['validate', ...context, '--no-log']);
  if (fromReference) {
    const missing = compareToReference(JSON.parse(read('storyboard.json')), JSON.parse(read('reference.json')));
    if (missing.length) throw new Error(`콘티가 레퍼런스 컷 순서를 따르지 않습니다. 콘티 컷의 referenceCut에 원본 컷 번호를 순서대로 지정하세요: ${missing.join(', ')}`);
  }
  const imagesInService = ROUTE_HANDOFF[route] && requestField(request, '참조 이미지') === '서비스에서 준비';
  const makeImages = imageModel && (fullVideo || scope === '참조 이미지까지') && !imagesInService;
  run('scripts/generate-images.mjs', makeImages ? ['.', '--model', imageModel] : ['.', '--reuse-only']);
  const images = JSON.parse(run('scripts/generate-images.mjs', ['.', '--plan']));
  const report = 'production-report.html';
  const inputs = [...stages.map(([file]) => file), ...images.filter(i => i.ready).map(i => i.file)];
  if (!existsSync(path(report)) || inputs.some(file => statSync(resolve(project, file)).mtimeMs > statSync(path(report)).mtimeMs)) {
    run('scripts/report.mjs', ['--outline', 'outline.json', '--script', 'script.json', '--cast', 'cast.json',
      '--art', 'art.json', '--storyboard', 'storyboard.json', '--out', report]);
  }
  done.push(report);
  run(board, ['export', ...context, '--protocol', 'seedance', '--out', 'production', '--images', 'images']);
  // 사용자가 Google Flow나 Higgsfield에서 직접 만들 때 붙여넣을 넘김 자료
  const settings = [];
  if (route === 'higgsfield') {
    settings.push('--episode', String(episode));
    for (const [field, option] of [['(?:영상 스타일|스타일)', '--style'], ['업로드 대본', '--upload'], ['업로드 대본 확인', '--confirm-upload']]) {
      const value = requestField(request, field);
      if (value) settings.push(option, value);
    }
  }
  const handoffLog = run(board, ['export', ...context, '--protocol', 'handoff', '--out', 'production', '--images', 'images', ...settings]);
  // 대사가 있는 컷의 action에 말하는 행위가 적혀 있으면 넘김 자료가 대사를 되풀이하거나 동작을 잃는다. 고칠 때까지 멈춘다.
  const speech = handoffLog.split('\n').find(line => line.includes('action이 말하는 행위를 적고 있습니다'));
  if (speech) throw new Error(`storyboard.json을 고치세요. ${speech.replace(/^⚠️\s*/, '')}`);
  const manifest = JSON.parse(read('production/seedance-manifest.json'));
  if (!manifest.length) throw new Error('콘티에 영상으로 만들 구간이 없습니다.');
  const hf = higgsfieldHandoffState(project);
  done.push(...ROUTE_HANDOFF.flow, ...hf.handoff);
  done.push(...manifest.map(scene => scene.prompt), ...images.filter(i => i.ready).map(i => i.file));
  const missing = images.filter(i => !i.ready);
  const actors = missing.filter(i => i.kind === '인물');
  const handoff = route === 'higgsfield' ? hf.handoff : ROUTE_HANDOFF[route] ?? manifest.map(scene => scene.prompt);
  const destination = route === 'higgsfield' ? hf.destination : INPUT_GUIDE[route];
  if (['콘티만', '프롬프트만', '자료만'].includes(scope)) return {
    stage: '넘김 자료', actor: 'user', route, file: 'storyboard.json', handoff, destination, actors, next: '완성한 콘티와 제작 자료를 열어 확인하세요.',
  };
  const browser = { route, handoff, destination, skill: 'drama-browser-input' };
  const inputOnly = scope === '입력만' && Boolean(destination);
  if (!fullVideo && !inputOnly && scope !== '참조 이미지까지') return {
    stage: '범위 확인', route, next: '원래 요청에서 마칠 단계를 확인하고 제작요청.md의 제작 범위를 정리하세요.',
  };
  if (!inputOnly && missing.length && (!imagesInService || !fullVideo)) return {
    stage: '참조 이미지', actor: 'agent', route, handoff: route === 'higgsfield' ? hf.handoff : ROUTE_HANDOFF[route] ?? [], actors, images: missing,
    announcement: '완료한 작업 · 컷별 콘티 / 다음 작업 · 필요한 참조 이미지 생성',
    next: 'images의 프롬프트와 비율로 각 PNG를 file 경로에 저장하고 같은 명령을 다시 실행하세요. '
      + (imagesInService ? '선택한 영상 서비스의 이미지 도구를 사용하세요.'
        : 'Codex에서는 별도 지정이 없으면 세션의 Codex 이미지 생성 도구를 호출하세요. 로그인된 Codex CLI로 파일을 만들 때는 node scripts/produce.mjs "<작품 폴더>" --image-model codex를 실행하세요.'),
  };
  if (scope === '참조 이미지까지') return {
    stage: '넘김 자료', actor: 'user', route, handoff, next: '준비한 참조 이미지와 제작 자료를 열어 확인하세요.',
  };

  const inputStep = { ...browser, stage: '화면 입력', next: '요청한 자료를 화면에 입력하고 첨부 상태를 확인하면 마칩니다.' };
  if (inputOnly && route === 'flow') return inputStep;

  if (route === 'higgsfield') {
    const step = advanceHiggsfield(project, request, browser, hf.plan, episode, inputOnly);
    if (!step.received) return announceHiggsfield(step);
    done.push('final.mp4');
    return reviewFinal(project, request, route, { episode, reviewFiles: higgsfieldReviewFiles(project, request), freshlyJoined: true });
  }

  const flow = route === 'flow';
  const clipDir = flow ? 'clips/flow' : 'clips';
  mkdirSync(path(clipDir), { recursive: true });
  const units = flow ? JSON.parse(read(flowManifest)) : manifest;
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
    const name = flow ? flowCardId(scene) : scene.segment;
    const clip = `${clipDir}/${name}.mp4`;
    const job = `${clipDir}/${name}.job.txt`;
    if (!existsSync(path(clip))) {
      if (flow) {
        cards.push({ ...scene, clip, job, submitted: existsSync(path(job)) });
        continue;
      }
      const attachments = scene.attachments.map(a => a.path);
      const common = { route, number: index + 1, total: manifest.length, prompt: scene.prompt, attachments, clip, job };
      if (existsSync(path(job))) return { ...common, stage: '영상 수신', next: '기록한 요청 ID로 생성 결과를 조회하고 클립을 저장하세요.' };
      if (scene.missing.length) return { ...common, stage: '첨부 준비', next: '이 구간에 필요한 첨부 이미지를 준비하고 다시 실행하세요.', missing: scene.missing };
      return { ...common, stage: '영상 생성', next: `${index + 1}번 구간의 프롬프트와 첨부 이미지로 영상을 만들어 ${clip}에 저장하세요.` };
    }
    const info = probe(path(clip));
    const range = selections[name];
    const reason = editRangeIssue(info, range, scene.seconds);
    if (reason) edits.push({ card: name, clip, plannedSeconds: scene.seconds, sourceSeconds: info.duration, reason });
    ranges.push(range);
    clips.push(path(clip));
    done.push(clip);
  }
  if (cards.length) return {
    stage: cards.every(card => card.submitted) ? '영상 수신' : '영상 생성',
    ...browser, cards,
    next: 'Flow에서 기존 작업과 대조해 미접수 카드만 제출하고 각 job에 접수 정보를 기록하세요. 렌더링을 기다려 각 clip 경로로 내려받고 다시 실행하면 번호순으로 합칩니다.',
  };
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
  return reviewFinal(project, request, route);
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
      ? 'FFmpeg와 ffprobe를 설치하고 다시 실행하세요.' : error.message;
    result = { stage: '수정 필요', next };
    process.exitCode = 1;
  }
  const status = JSON.stringify({ project, done, actor: result.stage === '완성' ? 'user' : 'agent', ...result }, null, 2);
  const temporary = join(project, `.progress-${process.pid}.tmp`);
  writeFileSync(temporary, status + '\n');
  renameSync(temporary, join(project, 'progress.json'));
  console.log(status);
}
