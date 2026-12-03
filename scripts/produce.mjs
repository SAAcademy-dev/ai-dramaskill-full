import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipDialogueIssue, editRangeIssue, joinClips, probe } from './join-clips.mjs';
import { reviewFinal } from './final-review.mjs';
import { cutPlan, fileHash, flowCardId, projectJson } from './review-inputs.mjs';
import { advanceReference, compareToReference, findReferenceVideo } from './reference.mjs';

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

function requestField(text, label) {
  const pattern = new RegExp(`^[\\t >*-]*${label}\\**[\\t ]*[:：]\\**[\\t ]*([^\\r\\n]*)`, 'm');
  return String(text ?? '').match(pattern)?.[1].trim().replace(/^\*\*(.*)\*\*$/, '$1').trim();
}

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

function advance(project, done, imageModel) {
  const path = name => join(project, name);
  const read = name => readFileSync(path(name), 'utf8').replace(/^\uFEFF/, '');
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
  // 레퍼런스 영상으로 만들기: 레퍼런스가 있으면 source.txt를 레퍼런스에서 만든다.
  const fromReference = existsSync(path('reference.json')) || findReferenceVideo(project);
  let externalEdit;
  if (fromReference) {
    const step = advanceReference(project);
    if (step.stage === '외부 편집') externalEdit = step;
    if (step.stage !== '레퍼런스 완료' && !(step.stage === '외부 편집' && fullVideo && existsSync(final))) {
      const { ref, ...rest } = step;
      return { actor: step.stage === '레퍼런스 분석' ? 'agent' : 'user', ...rest };
    }
    done.push('reference.json');
  }
  if (fullVideo && existsSync(final)) {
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
      if (externalEdit) return { route, actor: 'user', ...externalEdit };
    } else {
      const board = projectJson(project, 'storyboard.json');
      if (fromReference && board?.episodes?.length) {
        const missing = compareToReference(board, projectJson(project, 'reference.json'));
        if (missing.length) return { stage: '콘티 대조 준비', route, file: 'storyboard.json',
          next: `원본의 ${missing[0]} 컷과 대응하는 콘티 구간을 확인하세요.` };
      }
      done.push('final.mp4');
      return reviewFinal(project, request, route);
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
  const handoffLog = run(board, ['export', ...context, '--protocol', 'handoff', '--out', 'production', '--images', 'images']);
  // 대사가 있는 컷의 action에 말하는 행위가 적혀 있으면 넘김 자료가 대사를 되풀이하거나 동작을 잃는다. 고칠 때까지 멈춘다.
  const speech = handoffLog.split('\n').find(line => line.includes('action이 말하는 행위를 적고 있습니다'));
  if (speech) throw new Error(`storyboard.json을 고치세요. ${speech.replace(/^⚠️\s*/, '')}`);
  const manifest = JSON.parse(read('production/seedance-manifest.json'));
  if (!manifest.length) throw new Error('콘티에 영상으로 만들 구간이 없습니다.');
  done.push('production/대본과-콘티.txt', 'production/flow/flow.md', 'production/higgsfield/README.md', 'production/higgsfield/script.txt', 'production/higgsfield/cast-world.md', 'production/higgsfield/checklist.md');
  done.push(...manifest.map(scene => scene.prompt), ...images.filter(i => i.ready).map(i => i.file));
  const missing = images.filter(i => !i.ready);
  const actors = missing.filter(i => i.kind === '인물');
  const handoff = ROUTE_HANDOFF[route] ?? manifest.map(scene => scene.prompt);
  const destination = INPUT_GUIDE[route];
  if (['콘티만', '프롬프트만', '자료만'].includes(scope)) return {
    stage: '넘김 자료', actor: 'user', route, file: 'storyboard.json', handoff, destination, actors, next: '완성한 콘티와 제작 자료를 열어 확인하세요.',
  };
  const browser = { route, handoff, destination, skill: 'drama-browser-input' };
  const inputOnly = scope === '입력만' && Boolean(destination);
  if (!fullVideo && !inputOnly && scope !== '참조 이미지까지') return {
    stage: '범위 확인', route, next: '원래 요청에서 마칠 단계를 확인하고 제작요청.md의 제작 범위를 정리하세요.',
  };
  if (!inputOnly && missing.length && (!imagesInService || !fullVideo)) return {
    stage: '참조 이미지', actor: 'agent', route, handoff: ROUTE_HANDOFF[route] ?? [], actors, images: missing,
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

  const flow = route === 'flow';
  const clipDir = flow ? 'clips/flow' : 'clips';
  mkdirSync(path(clipDir), { recursive: true });
  const units = flow ? JSON.parse(read(flowManifest)) : manifest;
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
  const plan = cutPlan(project, projectJson(project, 'storyboard.json'), projectJson(project, 'script.json'));
  const episodeCuts = new Map();
  for (const [index, scene] of units.entries()) {
    const name = flow ? flowCardId(scene) : scene.segment;
    const clip = `${clipDir}/${name}.mp4`;
    const job = `${clipDir}/${name}.job.txt`;
    if (flow && !episodeCuts.has(scene.ep)) episodeCuts.set(scene.ep, plan.filter(c => c.episode === scene.ep));
    const clipCuts = flow ? episodeCuts.get(scene.ep).splice(0, scene.shots) : plan.filter(c => c.segment === scene.segment);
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
    const timing = editRangeIssue(info, range, scene.seconds);
    const sound = (!timing || !info.audio) && clipDialogueIssue(info, range, clipCuts);
    if (timing || sound) edits.push({ card: name, clip, plannedSeconds: scene.seconds, sourceSeconds: info.duration,
      reason: [timing, sound].filter(Boolean).join(' '), ...(sound && { audioIssue: sound }) });
    ranges.push(range);
    clips.push(path(clip));
    done.push(clip);
  }
  if (cards.length) return {
    stage: cards.every(card => card.submitted) ? '영상 수신' : '영상 생성',
    ...browser, cards,
    next: 'Flow에서 기존 작업과 대조해 미접수 카드만 제출하고 각 job에 접수 정보를 기록하세요. 렌더링을 기다려 각 clip 경로로 내려받고 다시 실행하면 번호순으로 합칩니다.',
  };
  if (edits.length) return {
    stage: '클립 편집', actor: 'agent', route, edits, file: rangesFile,
    next: `${edits[0].card} · ${edits[0].audioIssue || edits[0].reason}`,
  };
  joinClips(final, clips, ranges);
  done.push('final.mp4');
  const review = reviewFinal(project, request, route, { freshlyJoined: true });
  return { ...review, announcement: '클립을 회차 영상으로 합쳤습니다. ' + review.next };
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
