import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readJson, readText, requestField, DEFAULT_VIDEO_MODEL, videoModel, videoResolution } from './project-files.mjs';

const guide = fileURLToPath(new URL('../docs/student-commands.md', import.meta.url));
const approvalFields = ['[회차]', '[모델]', '[금액]'];

function commandBlock(text) {
  return text.match(/^\x60{3}text[ \t]*\r?\n([\s\S]*?)\r?\n^\x60{3}[ \t]*$/m)?.[1].replace(/\r\n/g, '\n');
}

export function lessonCommand(number) {
  const section = readText(guide).split(new RegExp(`^## ${number} ·[^\n]*\\n`, 'm'))[1]?.split(/^## /m)[0];
  return section && commandBlock(section);
}

export function nextLesson(project) {
  const path = join(project, '수업메모.md');
  if (!existsSync(path)) return null;
  const memo = readText(path);
  const marked = requestField(memo, '다음 수업 단계');
  // 예전 수업 메모에 번호가 든 제목만 있는 경우 그 번호를 이어서 쓴다.
  const legacy = memo.match(/^#{2,6}[ \t]+[^\n]*?\b([2-6])\s*단계\s*문장/m);
  const number = Number(marked || legacy?.[1]);
  if (!Number.isInteger(number) || number < 2 || number > 6) return null;
  const command = number === 4 ? undefined : lessonCommand(number);
  return { number, command };
}

export function lessonModel(project) {
  const file = join(project, '제작요청.md');
  const request = existsSync(file) ? readText(file) : '';
  const id = videoModel(request);
  const label = requestField(request, '영상\\s*모델');
  const readable = label?.replace(/\s*\([a-z0-9_.-]+\)\s*$/i, '');
  return { id, name: readable && readable !== id ? readable : id === DEFAULT_VIDEO_MODEL ? 'Kling 4.0 Flash' : id };
}

export function approvalCommand(episode, model, credits) {
  const template = lessonCommand(4);
  if (!template || !approvalFields.every(field => template.split(field).length === 2)) {
    throw new Error('수업 4단계 승인 문장 양식을 확인하세요.');
  }
  if (!Number.isSafeInteger(episode) || episode < 1 || !model?.trim() || /[\r\n]/.test(model) ||
      typeof credits !== 'string' || !/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(credits) ||
      !Number.isFinite(Number(credits))) throw new Error('회차, 영상 모델과 실제 견적 합계를 확인하세요.');
  return template.replace(/\[(회차|모델|금액)\]/g, (_, key) => ({ 회차: `${episode}화`, 모델: model, 금액: credits })[key]);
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
  return ['### 개요', line(outline.adaptation?.core || outline.summary || outline.episodes?.[0]?.synopsis),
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
