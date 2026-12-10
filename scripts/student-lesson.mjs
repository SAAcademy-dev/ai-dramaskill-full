import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipDuration, readJson, readText, requestField, DEFAULT_VIDEO_MODEL, DEFAULT_VIDEO_MODEL_NAME, videoModel, videoResolution } from './project-files.mjs';
import { sceneList } from './writers-crew.mjs';

const guide = fileURLToPath(new URL('../docs/student-commands.md', import.meta.url));
const approvalFields = ['[회차]', '[모델]', '[금액]'];

function commandBlock(text) {
  return text.match(/^\x60{3}text[ \t]*\r?\n([\s\S]*?)\r?\n^\x60{3}[ \t]*$/m)?.[1].replace(/\r\n/g, '\n');
}

function lessonSection(number) {
  return readText(guide).split(new RegExp(`^## ${number} ·[^\n]*\\n`, 'm'))[1]?.split(/^## /m)[0];
}

// 수강생이 보내는 한 줄 명령. 단계 제목 아래 첫 text 블록이다.
export function lessonCommand(number) {
  const section = lessonSection(number);
  return section && commandBlock(section.split(/^<details>/m)[0]);
}

// 한 줄 명령이 들어왔을 때 에이전트가 따를 전체 지시. 단계의 <details> 안 text 블록이다.
export function lessonDetail(number) {
  const details = lessonSection(number)?.split(/^<details>/m)[1];
  return details && commandBlock(details);
}

const amountPattern = /(?:(\d+)\s*화\s+)?(?:([^\n,]*?)\s+)?(\d+(?:\.\d{1,3})?)\s*크레딧\s*(?:까지\s*|으로\s*|로\s*)?승인/;

// 한 줄 수업 요청을 단계 번호로 바꾼다. 1단계는 새 작품, 2단계(전체 한도 승인)는 진행 중인 작품에만 쓴다.
export function lessonRequest(prompt) {
  const text = String(prompt ?? '').trim();
  const numbered = text.match(/^([12])\s*단계(?:\s|[:：.,]|$)/)?.[1];
  const number = Number(numbered) || (
    /(?:대본|원고|영상|링크|참고).{0,200}(?:숏\s*드라마|영상).{0,20}(?:만들|제작).{0,60}(?:사진|견적).{0,15}전에\s*멈춰/s.test(text) ? 1
    : amountPattern.test(text) ? 2
    : 0);
  if (!number) return null;
  let detail = lessonDetail(number);
  if (number === 2 && detail) {
    // 「1번 컷만 7.5크레딧 승인」처럼 시연용으로 한 컷만 맡기는 요청
    const only = text.match(/(\d+)\s*번\s*컷만\s*/);
    const [, episode, model, credits] = text.replace(only?.[0] ?? '', '').match(amountPattern) ?? [];
    const values = { 회차: episode ? `${episode}화` : '현재 회차', 모델: model?.trim() || '작품에 지정한 영상 모델', 금액: credits };
    detail = credits ? detail.replace(/\[(회차|모델|금액)\]/g, (_, key) => values[key])
      : '승인 금액이 없습니다. 사진이나 영상을 만들지 말고 전체 견적과 2단계 승인 문장을 보여 준 뒤 기다려 주세요.';
    if (credits && only) detail += `\n이번 요청은 ${only[1]}번 컷만 제출해 줘. 이 컷을 받은 뒤 다른 컷은 제출하지 말고 멈춰 줘.`;
  }
  return detail ? { number, detail } : null;
}

export function nextLesson(project) {
  const path = join(project, '수업메모.md');
  if (!existsSync(path)) return null;
  const memo = readText(path);
  const marked = requestField(memo, '다음 수업 단계');
  // 수업은 두 단계다. 1단계를 마치면 다음 단계 2(전체 한도 승인)를 기다리고, 2단계를 받으면 끝까지 만든다.
  if (Number(marked) !== 2) return null;
  return { number: 2 };
}

export function lessonModel(project) {
  const file = join(project, '제작요청.md');
  const request = existsSync(file) ? readText(file) : '';
  const id = videoModel(request);
  const label = requestField(request, '영상\\s*모델');
  const readable = label?.replace(/\s*\([a-z0-9_.-]+\)\s*$/i, '');
  return { id, name: readable && readable !== id ? readable : id === DEFAULT_VIDEO_MODEL ? DEFAULT_VIDEO_MODEL_NAME : id };
}

export function approvalCommand(episode, model, credits) {
  const template = lessonCommand(2);
  if (!template || !approvalFields.every(field => template.split(field).length === 2 && lessonDetail(2)?.includes(field))) {
    throw new Error('수업 2단계 승인 문장 양식을 확인하세요.');
  }
  if (!Number.isSafeInteger(episode) || episode < 1 || !model?.trim() || /[\r\n]/.test(model) ||
      typeof credits !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(credits) ||
      !Number.isFinite(Number(credits))) throw new Error('회차, 영상 모델과 실제 견적 합계를 확인하세요.');
  return template.replace(/\[(회차|모델|금액)\]/g, (_, key) => ({ 회차: `${episode}화`, 모델: model, 금액: credits })[key]);
}

// 장면 목록 확인 때 한 번 보여 줄 전체 견적의 재료. 사진 장수와 예상 클립 수에 클립당 기본 길이를 곱해 견적한다.
// 새 콘티는 여러 숏을 담은 15초 안팎의 클립으로 만들므로(1분 약 4클립) 장면마다 한 클립·15초로 어림한다.
// 레퍼런스 영상의 컷을 그대로 따르는 경로만 원본 컷 수와 컷당 5초를 쓴다.
export function budgetPlan(project, { sessionImages = false } = {}) {
  const read = file => existsSync(join(project, file)) ? readJson(join(project, file)) : {};
  const cast = read('cast.json'), art = read('art.json'), reference = read('reference.json');
  const images = sessionImages ? 0 : (cast.characters?.length ?? 0) + (art.scenes?.length ?? 0) + (art.props?.length ?? 0);
  const summary = join(project, '작가실/확정대본/장면요약.md');
  const estimate = existsSync(summary) && Number(readText(summary).match(/예상 컷 수\s*[:：]\s*(\d+)/)?.[1]);
  const tidy = join(project, '작가실/확정대본/대본.md');
  const source = existsSync(tidy) ? readText(tidy) : existsSync(join(project, 'source.txt')) ? readText(join(project, 'source.txt')) : '';
  const cuts = Array.isArray(reference.cuts) ? reference.cuts.length : estimate || Math.max(1, sceneList(source).length);
  const request = existsSync(join(project, '제작요청.md')) ? readText(join(project, '제작요청.md')) : '';
  const model = videoModel(request), resolution = videoResolution(request), cutSeconds = clipDuration(Array.isArray(reference.cuts) ? 5 : 15);
  return { images, cuts, cutSeconds, model, resolution,
    next: `Higgsfield MCP의 balance로 잔액을 확인하고, ${images ? `estimate_image_cost로 기준 사진 1장 견적을 받아 ${images}장으로 곱하고, ` : ''}`
      + `estimate_video_cost(model "${model}", ${resolution}, 9:16, duration ${cutSeconds})로 컷 1개 견적을 받아 예상 ${cuts}컷으로 곱한 뒤 재생성 여유 20%를 더해 `
      + `사진·영상 전체 견적과 잔액을 한 번에 보여 주세요. 그다음 student.approvalTool에 회차·전체 견적을 넣어 나온 승인 문장을 text 코드 블록에 실으세요.` };
}

export function preparationSummary(project) {
  const read = file => readJson(join(project, file));
  const outline = read('outline.json');
  const cast = read('cast.json');
  const art = read('art.json');
  const line = value => String(value ?? '').trim().replace(/\s+/g, ' ');
  const entries = (items, detail) => items.map(item => `- ${line(item.name)} · ${line(detail(item))}`);
  const people = cast.characters ?? [];
  const scenes = art.scenes ?? [];
  const props = art.props ?? [];
  const prompts = [['배역', people.find(item => item.image?.prompt), 'prompt'],
    ['장소', scenes.find(item => item.image?.sheet || item.image?.prompt), 'sheet'],
    ['소품', props.find(item => item.image?.sheet || item.image?.prompt), 'sheet']].flatMap(([kind, item, key]) => {
    const prompt = line(item?.image?.[key] || item?.image?.prompt);
    return prompt ? [`- ${kind} · ${line(item.name)}\n\x60\x60\x60text\n${prompt}\n\x60\x60\x60`] : [];
  });
  // 작가가 형식을 정리한 확정 대본이 있으면 그 장면 구분을 쓴다.
  const tidy = join(project, '작가실/확정대본/대본.md');
  const source = existsSync(tidy) ? readText(tidy) : existsSync(join(project, 'source.txt')) ? readText(join(project, 'source.txt')) : '';
  const sceneItems = sceneList(source);
  const reference = existsSync(join(project, 'reference.json')) ? read('reference.json') : undefined;
  const sceneRows = sceneItems.length ? sceneItems.flatMap((scene, i) => [`${i + 1}. ${line(scene.title)}`,
    ...(scene.lines.length ? scene.lines.map(text => `   - ${line(text)}`) : ['   - 대사 없음'])]) : ['- 원문에서 장면 제목과 대사를 찾지 못했습니다. source.txt를 열어 장면을 확인하세요.'];
  const crewSummary = join(project, '작가실/확정대본/장면요약.md');
  const estimate = existsSync(crewSummary) && readText(crewSummary).match(/예상 컷 수\s*[:：]\s*(\d+)/)?.[1];
  const cutCount = Array.isArray(reference?.cuts) ? `참고 영상 컷 수: ${reference.cuts.length}개. 콘티 컷 수는 이 흐름을 따라 정합니다.`
    : estimate ? `예상 컷 수: ${estimate}개. 콘티에서 장면 내용에 맞게 확정합니다.`
    : '컷 수는 장면 목록을 확인한 뒤 콘티에서 장면 내용에 맞게 정합니다.';
  return ['### 개요', line(outline.adaptation?.core || outline.summary || outline.episodes?.[0]?.synopsis),
    '### 장면 목록과 대사', `장면 ${sceneItems.length}개. ${cutCount}`, sceneRows.join('\n'),
    '### 배역', ...entries(people, item => item.oneLiner || item.persona?.appearance),
    '### 장소', ...entries(scenes, item => item.summary),
    '### 소품', ...(props.length ? entries(props, item => item.summary) : ['- 별도 서사 소품 없음']),
    '### 기준 사진 프롬프트', ...prompts].join('\n\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [project, episode, credits, extra] = process.argv.slice(2);
    if (!project || extra) throw new Error('사용법: node scripts/student-lesson.mjs <작품 폴더> <회차> <실제 견적 합계>');
    const model = lessonModel(resolve(project));
    const board = join(project, 'storyboard.json');
    const request = join(project, '제작요청.md');
    const aspectRatio = existsSync(board) && readJson(board).aspectRatio;
    const settings = aspectRatio && `(${videoResolution(existsSync(request) ? readText(request) : '')}·${aspectRatio})`;
    console.log(approvalCommand(Number(episode), model.name + (settings || ''), credits));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
