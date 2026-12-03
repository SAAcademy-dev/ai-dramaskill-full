import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { joinClips, probe } from './join-clips.mjs';
import { reviewFinal } from './final-review.mjs';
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

/** 제작요청.md의 「경로: …」 줄 → 'flow' | 'higgsfield' | 'other' | null */
export function routeOf(text) {
  const m = String(text ?? '').match(/^[\s>*-]*\**경로\**[^\S\r\n]*[:：][^\S\r\n]*(.*)$/m);
  if (!m) return null;
  const v = m[1].toLowerCase();
  if (/^직접 생성/.test(v.trim())) return 'other';
  if (/flow|플로우/.test(v) && !/higgs|힉스/.test(v)) return 'flow';
  if (/higgs|힉스/.test(v) && !/flow|플로우/.test(v)) return 'higgsfield';
  return null;
}

export const ROUTE_HANDOFF = {
  flow: ['production/대본과-콘티.txt', 'production/flow/flow.md'],
  higgsfield: ['production/higgsfield/README.md', 'production/higgsfield/script.txt', 'production/higgsfield/cast-world.md', 'production/higgsfield/checklist.md'],
};

function advance(project, done) {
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
  if (!route) return {
    stage: '경로 선택',
    next: '작업을 시작하기 전에 사용자에게 한 번 물으세요: 「Google Flow로 만들까요, Higgsfield로 만들까요?」 '
      + '답을 제작요청.md에 「경로: Google Flow」 또는 「경로: Higgsfield」로 적고 다시 실행하세요. '
      + 'Seedance 등 다른 도구로 직접 생성하면 「경로: 직접 생성(도구 이름)」으로 적습니다.',
    file: '제작요청.md',
  };
  if (ROUTE_HANDOFF[route] && existsSync(path('final.mp4'))) {
    done.push('final.mp4');
    return reviewFinal(project, request, route);
  }
  // 레퍼런스 영상으로 만들기: 레퍼런스가 있으면 source.txt를 레퍼런스에서 만든다.
  const fromReference = existsSync(path('reference.json')) || findReferenceVideo(project);
  if (fromReference) {
    const step = advanceReference(project);
    if (step.stage !== '레퍼런스 완료') {
      const { ref, ...rest } = step;
      return rest;
    }
    done.push('reference.json');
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
    completed = label;
  }
  const board = 'skills/novel-storyboard/scripts/novel-storyboard.mjs';
  const context = ['storyboard.json', '--script', 'script.json', '--cast', 'cast.json', '--art', 'art.json', '--outline', 'outline.json'];
  run(board, ['validate', ...context, '--no-log']);
  if (fromReference) {
    const missing = compareToReference(JSON.parse(read('storyboard.json')), JSON.parse(read('reference.json')));
    if (missing.length) throw new Error(`콘티가 레퍼런스 컷 순서를 따르지 않습니다. 콘티 컷의 referenceCut에 원본 컷 번호를 순서대로 지정하세요: ${missing.join(', ')}`);
  }
  run('scripts/generate-images.mjs', ['.', '--reuse-only']);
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
  const required = route === 'flow' ? actors : route === 'other' ? missing : [];
  if (required.length) return {
    stage: '참조 이미지', route, handoff: ROUTE_HANDOFF[route] ?? [], actors, images: required,
    next: route === 'flow' ? INPUT_GUIDE.flowPhoto
      : '선택한 이미지 도구로 남은 기준 이미지를 생성하세요.',
  };
  // 교안 경로는 사용자가 서비스 화면에서 생성하고 완성본을 내려받는다(Flow: Scenebuilder 다운로드, Higgsfield: Export ZIP).
  if (route === 'flow' || route === 'higgsfield') {
    return {
      stage: '넘김 자료',
      route,
      handoff: ROUTE_HANDOFF[route],
      actors,
      next: route === 'flow'
        ? INPUT_GUIDE.flow
        : handoffLog.includes('script.generated.txt')
          ? 'production/higgsfield/script.txt(기존 대본)와 script.generated.txt(이번 자동 생성본)를 비교해 올릴 파일을 선택하세요. [Higgsfield Short Drama 열기](https://higgsfield.ai/short-drama) → Upload your script.'
          : INPUT_GUIDE.higgsfield,
    };
  }

  mkdirSync(path('clips'), { recursive: true });
  const clips = [];
  for (const [index, scene] of manifest.entries()) {
    const clip = `clips/${scene.segment}.mp4`;
    const job = `clips/${scene.segment}.job.txt`;
    if (!existsSync(path(clip))) {
      const attachments = scene.attachments.map(a => a.path);
      const common = { number: index + 1, total: manifest.length, prompt: scene.prompt, attachments, clip, job };
      if (existsSync(path(job))) return { ...common, stage: '영상 수신', next: '기록한 요청 ID로 생성 결과를 조회하고 클립을 저장하세요.' };
      if (scene.missing.length) return { ...common, stage: '첨부 준비', next: '이 구간에 필요한 첨부 이미지를 준비하고 다시 실행하세요.', missing: scene.missing };
      return { ...common, stage: '영상 생성', next: `${index + 1}번 구간의 프롬프트와 첨부 이미지로 영상을 만들어 ${clip}에 저장하세요.` };
    }
    probe(path(clip));
    clips.push(path(clip));
    done.push(clip);
  }
  const final = path('final.mp4');
  if (!existsSync(final)) joinClips(final, clips);
  else if (clips.some(clip => statSync(clip).mtimeMs > statSync(final).mtimeMs)) {
    throw new Error('합본 이후 클립이 바뀌었습니다. 기존 final.mp4를 다른 이름으로 보관하고 다시 실행하세요.');
  }
  done.push('final.mp4');
  return reviewFinal(project, request, route);
}

const [folder, ...extra] = process.argv.slice(2);
if (!folder || extra.length) {
  console.error('사용법: node scripts/produce.mjs <작품 폴더>');
  process.exitCode = 1;
} else {
  const project = resolve(folder);
  mkdirSync(project, { recursive: true });
  const done = [];
  let result;
  try {
    result = advance(project, done);
  } catch (error) {
    const next = ['ffmpeg', 'ffprobe'].includes(error.path) && error.code === 'ENOENT'
      ? 'FFmpeg와 ffprobe를 설치하고 다시 실행하세요.' : error.message;
    result = { stage: '수정 필요', next };
    process.exitCode = 1;
  }
  const status = JSON.stringify({ project, done, ...result }, null, 2);
  const temporary = join(project, `.progress-${process.pid}.tmp`);
  writeFileSync(temporary, status + '\n');
  renameSync(temporary, join(project, 'progress.json'));
  console.log(status);
}
