import { existsSync, writeFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { fileSha256, readJson, readingFile } from './project-files.mjs';
import { higgsfieldVideoDestination } from '../skills/novel-storyboard/scripts/handoff.mjs';
import { exaggeratedFeature } from './prompt-rules.mjs';

export const photoDestination = {
  higgsfield: higgsfieldVideoDestination,
};

export function pendingImages(project, images, route, { sessionImages, browser, imagesInService }) {
  const missing = images.filter(i => !i.ready);
  const first = missing[0];
  if (!first) return;
  if (!first.text) return { stage: '이미지 프롬프트 보완', actor: 'agent', route, file: first.kind === '인물' ? 'cast.json' : 'art.json',
    announcement: first.name + '의 기준 사진을 준비합니다.', next: first.name + '의 지정 사진을 연결하거나 이미지 프롬프트를 작성하세요.' };
  // 인물 외형 특징(점·흉터 등)을 크게·뚜렷하게 강조한 사진 프롬프트는 과장된 얼룩으로 나온다. 만들기 전에 고친다.
  const exaggerated = missing.map(i => ({ image: i, sentence: i.kind === '인물' && exaggeratedFeature(i.text) })).find(found => found.sentence);
  if (exaggerated) return { stage: '이미지 프롬프트 보완', actor: 'agent', route, file: 'cast.json',
    announcement: exaggerated.image.name + '의 기준 사진 프롬프트를 다듬습니다.',
    next: `${exaggerated.image.name}의 사진 프롬프트에서 외형 특징을 크기나 강조 없이 한 번만 적으세요(예: a small mole below the left eye). “${exaggerated.sentence}” 문장을 cast.json에서 고친 뒤 같은 명령을 다시 실행하세요.` };
  const ready = images.filter(i => i.ready);
  const actor = (imagesInService ? browser : sessionImages) ? 'agent' : 'user';
  const destination = route === 'higgsfield' && imagesInService
    ? '[Higgsfield Image 열기](https://higgsfield.ai/ai-image) → Image의 프롬프트 입력란' : undefined;
  const prompt = readingFile(project, first.name.replace(/[\\/:*?"<>|]/g, '-') + '-이미지', '# ' + first.name + '\n\n' + first.ratio + '\n\n' + first.text + '\n' + (first.negative ? '\n제외할 모습\n\n' + first.negative + '\n' : ''));
  const label = first.kind + ' ‘' + first.name + '’';
  const userNext = destination ? label + '의 프롬프트로 사진을 만들어 이 채팅에 첨부해 주세요.' : label + '의 기준 사진 한 장을 이 채팅에 첨부해 주세요.';
  const announcement = ready.length ? '기준 사진 ' + ready.length + '장을 준비했습니다.' : '인물·장소·소품의 이미지 프롬프트를 준비했습니다.';
  return {
    stage: '참조 이미지', actor, route, destination, images: missing, actors: missing.filter(i => i.kind === '인물'),
    resultFile: ready[0]?.file || prompt, promptFile: prompt,
    manual: { destination, prompt: first.text, negative: first.negative, ratio: first.ratio, saveAs: first.file, resume: '이 작품 이어서 만들어줘' },
    announcement,
    ...(actor === 'agent' && imagesInService ? { skill: 'drama-browser-input' } : {}),
    next: actor === 'agent'
      ? (imagesInService ? '선택한 서비스의 Image에서' : '현재 세션에 연결된 이미지 생성 도구로') + ' 빠진 PNG를 해당 file에 저장하고 같은 작품에서 다시 실행하세요.'
      : userNext,
  };
}

export const registrationFile = route => 'image-registration-' + route + '.json';

export function readRegistration(project, route) {
  const file = join(project, registrationFile(route));
  if (!existsSync(file)) return;
  const record = readJson(file);
  if (record?.route !== route || !Array.isArray(record.images)) throw new Error(registrationFile(route) + '의 경로와 이미지 등록 기록을 확인하세요.');
  return record;
}

function projectId(value) {
  if (typeof value !== 'string' || !value.trim() || /^(?:미확인|확인|대기|없음|pending|unknown)$/i.test(value.trim())) return false;
  if (!/^https?:/i.test(value)) return /^[\w.-]+$/.test(value);
  try {
    const url = new URL(value);
    return (/^(?:[\w-]+\.)*higgsfield\.ai$/).test(url.hostname)
      && (!['', '/', '/short-drama', '/short-drama/'].includes(url.pathname) || ['id', 'project', 'projectId'].some(key => url.searchParams.get(key)));
  } catch { return false; }
}

export function registrationProject(project, route) {
  const value = readRegistration(project, route)?.project;
  return projectId(value) ? value : undefined;
}

export function registerImages(project, images, route, browser, inputOnly, manuscript = 'source.txt') {
  if (route !== 'higgsfield') throw new Error('신규 작품의 서비스 사진 등록은 Higgsfield에서 진행하세요.');
  const recordFile = registrationFile(route);
  const path = join(project, recordFile);
  if (!existsSync(path)) {
    try { writeFileSync(path, JSON.stringify({ route, project: '', images: [] }, null, 2) + '\n', { flag: 'wx' }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const record = readRegistration(project, route);
  const expected = images.map(i => ({ kind: i.kind, name: i.name, file: relative(project, i.file).split(sep).join('/'), sha256: fileSha256(i.file) }));
  const sameProject = projectId(record.project);
  const pending = expected.filter(image => !sameProject || !record.images.some(r =>
    r?.name === image.name && r.file === image.file && r.sha256 === image.sha256 && typeof r.remote === 'string' && r.remote.trim()
    && !/^(?:미확인|미등록|대기|없음|unknown|pending)$/i.test(r.remote.trim())));
  const sourceSha256 = fileSha256(join(project, manuscript));
  const upload = sourceSha256 && !(sameProject && ((record.scriptFirst === false && !record.sourceSha256) || record.sourceSha256 === sourceSha256)) ? manuscript : undefined;
  const first = expected[0];
  if (!pending.length && sameProject && !upload) {
    if (!inputOnly) return;
    return { stage: '화면 입력 완료', actor: 'user', route, file: first.file, resultFile: first.file, serviceProject: record.project,
      announcement: '같은 작품에서 기준 사진 등록을 확인했습니다.', next: first.name + '의 등록 사진을 열어 확인하세요.' };
  }
  const next = upload ? 'Upload your script에서 확정 원문을 첨부하세요.'
    : '같은 작품의 Cast & World에서 ' + (pending[0]?.name ?? first.name) + ' 사진의 등록 미리보기를 확인하세요.';
  return { stage: '기준 사진 등록', actor: browser ? 'agent' : 'user', route, skill: 'drama-browser-input', registrationFile: recordFile,
    ...(sameProject ? { serviceProject: record.project } : {}), upload, sourceSha256, images: pending, destination: '[Higgsfield Short Drama 열기](https://higgsfield.ai/short-drama) → Cast & World',
    resultFile: first.file, file: upload || pending[0]?.file || first.file,
    announcement: '기준 사진 ' + images.length + '장을 준비했습니다.',
    next: browser ? next + ' 화면에서 확인한 사진별 표시명 또는 소재 ID를 remote로 기록하세요. 영상 생성 전에 제작 명령으로 돌아오세요.'
      : next + ' 등록이 보이는 작품 주소와 화면을 채팅에 보내 주세요.',
  };
}
