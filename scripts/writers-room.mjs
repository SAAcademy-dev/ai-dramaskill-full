import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chunks, pngInfo } from '../skills/character-refs/scripts/png.mjs';
import plan from '../skills/korean-writers-room/production/plan.cjs';
import { readJson, readText, saveState, sha256 } from './project-files.mjs';
import { validateSoundEdit } from './sound-edit.mjs';
import { nextCrewTask, crewTask, reviewStudio, sourceCrew } from './writers-crew.mjs';

export const writerStages = ['outline', 'script', 'shots', 'review', 'crew', 'studio'];
const choices = [['relationship', '인물 조합'], ['conflict', '갈등 상황'], ['presentation', '보여주는 방식']];
const isText = value => typeof value === 'string' && value.trim().length > 0;

export function writersRoom(project, stage, approval) {
  const folder = '작가실';
  const path = name => join(project, folder, name);
  if (stage === 'studio' && !existsSync(path('선택.json')) && existsSync(join(project, 'source.txt'))) {
    const crew = sourceCrew(project);
    const { next, ...step } = crew.files ? reviewStudio(project, crew.files) : crew;
    return { mode: 'writers-room', requestedStage: stage, externalSpend: 0, student: { next }, ...step };
  }
  const selection = existsSync(path('선택.json')) ? readJson(path('선택.json')) : {};
  if (!selection || typeof selection !== 'object' || Array.isArray(selection)) {
    throw new Error('작가실/선택.json은 선택 항목을 담은 JSON 객체여야 합니다.');
  }
  const selected = Object.fromEntries(choices.filter(([id]) => isText(selection[id])).map(([id]) => [id, selection[id].trim()]));
  if (selection.performance !== undefined) {
    const { moment, visible } = selection.performance ?? {};
    if (!isText(moment) || !isText(visible)) throw new Error('핵심 연기에는 장면(moment)과 눈에 보이는 표정·동작(visible)을 적으세요.');
    selected.performance = { moment: moment.trim(), visible: visible.trim() };
  }
  const result = (state, next, extra) => ({ mode: 'writers-room', requestedStage: stage, state, externalSpend: 0,
    selected, student: { next }, ...extra });
  const missing = choices.find(([id]) => !selected[id]);
  if (missing) return result('선택 대기', `${missing[1]}을 정해 주세요.`, { choice: missing[0] });

  const outline = '이야깃줄.md';
  const draft = existsSync(path(outline)) ? readText(path(outline)) : '';
  if (!isText(draft)) {
    const file = `${folder}/${outline}`;
    const task = ['crew', 'studio'].includes(stage) ? crewTask('writer', ['작가실/선택.json'], [file]) : undefined;
    return result('이야깃줄 작성', '사건, 갈등을 키운 선택, 전환점, 화면에서 확인되는 결과를 기·승·전·결 한 줄씩 작성하세요.', { file, task });
  }
  const outlineId = sha256(JSON.stringify([selected, draft]));
  if (approval !== undefined && approval !== outlineId) throw new Error('현재 이야기판의 승인 ID와 일치하지 않습니다.');
  const receipt = path('이야깃줄-승인.json');
  if (approval !== undefined) saveState(receipt, { outlineId });
  const approved = existsSync(receipt) && readJson(receipt)?.outlineId === outlineId;
  const draftFolder = `${folder}/${outlineId.slice(0, 16)}`;
  if (stage === 'outline' || !approved) {
    return result(approved ? '이야깃줄 승인' : '이야깃줄 승인 대기',
      approved ? '촬영대본과 회차 장부가 필요하면 그 단계를 요청하세요.' : '이야깃줄을 읽고 승인 여부를 알려 주세요.',
      { outlineId, draftFolder, file: `${folder}/${outline}` });
  }

  if (stage === 'crew' || stage === 'studio') {
    const crew = nextCrewTask(project, draftFolder);
    const { state, next, ...handoff } = stage === 'studio' && crew.files ? reviewStudio(project, crew.files) : crew;
    return result(state, next, { outlineId, draftFolder, ...handoff });
  }
  const draftPath = name => join(project, draftFolder, name);
  const script = '촬영대본.md';
  const ledger = '회차장부.md';
  const packet = '컷패킷.md';
  for (const file of [script, ledger]) {
    if (!existsSync(draftPath(file)) || !isText(readText(draftPath(file)))) {
      return result('촬영대본과 장부 작성', `${file}을 작성하세요.`, { file: `${draftFolder}/${file}` });
    }
  }
  if (stage === 'script') return result('촬영대본과 장부 준비', '촬영대본과 회차 장부를 대조해 주세요.', { files: [script, ledger].map(name => `${draftFolder}/${name}`) });
  if (!existsSync(draftPath(packet)) || !isText(readText(draftPath(packet)))) {
    return result('컷패킷 작성', '새 감독 세션에서 승인된 촬영대본과 제작 조건을 읽고 시간순 컷과 인물·화자·소품 상태를 기록하세요.', { file: `${draftFolder}/${packet}` });
  }

  const brief = draftPath('brief.json');
  const episode = draftPath('episode.json');
  const soundEdit = draftPath('episode.sound-edit.json');
  const extra = { file: `${draftFolder}/${packet}` };
  if (existsSync(soundEdit) && !(existsSync(brief) && existsSync(episode))) {
    throw new Error('음향 큐시트와 같은 판본 폴더에 brief.json과 episode.json을 두세요.');
  }
  if (existsSync(brief) || existsSync(episode)) {
    if (!(existsSync(brief) && existsSync(episode))) throw new Error('구조 검증에는 같은 판본 폴더의 brief.json과 episode.json이 모두 필요합니다.');
    const episodeData = readJson(episode);
    extra.plan = plan.buildPlan(readJson(brief), episodeData);
    if (existsSync(soundEdit)) extra.soundEdit = validateSoundEdit(readJson(soundEdit), episodeData);
    const assets = new Map();
    for (const request of extra.plan.requests) {
      for (const ref of request.references) {
        if (!assets.has(ref.id)) {
          const file = `images/${ref.id}.png`;
          const image = join(project, file);
          let registered = false;
          if (existsSync(image) && lstatSync(image).isFile()) {
            const bytes = readFileSync(image);
            try {
              const { width, height } = pngInfo(bytes);
              const blocks = chunks(bytes);
              registered = width > 0 && height > 0 && blocks.some(block => block.type === 'IDAT') && blocks.at(-1)?.type === 'IEND';
            } catch { /* 손상된 파일은 참조로 쓰지 않는다. */ }
          }
          assets.set(ref.id, registered ? { status: '참조 이미지 있음', file } : { status: '참조 이미지 필요' });
        }
        Object.assign(ref, assets.get(ref.id));
      }
    }
  }
  const review = selected.performance
    ? `${selected.performance.moment}에서 핵심 연기를 확인하고 인물·동선·발화·독창성과 실물 참조를 대조하세요.`
    : '인물·동선·발화·독창성과 실물 참조를 직접 확인하세요.';
  return result(stage === 'review' ? '사람 검수 대기' : '컷패킷 준비',
    stage === 'review' ? review : '컷패킷을 읽고 검수할 구간을 확인해 주세요.', extra);
}
