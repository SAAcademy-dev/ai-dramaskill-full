import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { joinClips, probe } from './join-clips.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stages = [
  ['source.txt', '받은 대본 원문을 그대로 저장하세요.'],
  ['outline.json', '원문에서 회차와 장면 순서를 정리하세요.'],
  ['cast.json', '배역과 인물별 기준 이미지 프롬프트를 작성하세요.'],
  ['art.json', '장소와 소품별 기준 이미지 프롬프트를 작성하세요.'],
  ['script.json', '원래 대사와 순서를 유지해 대본을 구조화하세요.'],
  ['staging.json', '장면마다 인물 위치와 동선을 정리하세요.'],
  ['storyboard.json', '첫 장면부터 컷별 구도, 행동, 대사와 길이를 정하세요.'],
];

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
  for (const [file, instruction] of stages) {
    if (!existsSync(path(file))) return { stage: '자료 준비', next: instruction, file };
    if (!read(file).trim()) throw new Error(`${file} 파일이 비어 있습니다.`);
    if (file.endsWith('.json')) {
      try { JSON.parse(read(file)); }
      catch (error) { throw new Error(`${file}의 JSON 형식을 확인하세요. ${error.message}`); }
    }
    done.push(file);
  }
  const board = 'skills/novel-storyboard/scripts/novel-storyboard.mjs';
  const context = ['storyboard.json', '--script', 'script.json', '--cast', 'cast.json', '--art', 'art.json', '--outline', 'outline.json'];
  run(board, ['validate', ...context, '--no-log']);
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
  const manifest = JSON.parse(read('production/seedance-manifest.json'));
  if (!manifest.length) throw new Error('콘티에 영상으로 만들 구간이 없습니다.');
  done.push(...manifest.map(scene => scene.prompt), ...images.filter(i => i.ready).map(i => i.file));
  const missing = images.filter(i => !i.ready);
  if (missing.length) return {
    stage: '참조 이미지', next: '선택한 이미지 도구로 남은 기준 이미지를 생성하세요. 모델 선택이 필요하면 사용자에게 한 번 물으세요.',
    images: missing,
  };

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
  probe(final);
  done.push('final.mp4');
  return { stage: '완성', next: 'final.mp4를 열어 장면 순서와 대사를 확인하세요.', file: 'final.mp4' };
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
