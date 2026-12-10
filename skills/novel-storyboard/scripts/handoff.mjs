/** 콘티에서 공통 편집표와 Higgsfield에 올릴 회차 자료를 만든다. */

import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { CAMERA_MOVES_KO, SHOT_SIZES, dialogueDirection, expandScript, lineSpeech, shotTimes, slug } from './novel-storyboard.mjs';

/** Flow 영상 길이 선택지(초). */
export const HIGGSFIELD_VIDEO = 'https://higgsfield.ai/ai/video';
export const higgsfieldVideoDestination = `[Higgsfield Create Video 열기](${HIGGSFIELD_VIDEO}) → Prompt와 참조 이미지 입력란`;

export const INPUT_GUIDE = {
  flow: '[Google Flow 열기](https://flow.google.com/) → 프로젝트 → Video. 컷별 영상 문장과 참조 사진을 넣을 위치입니다.',
  flowPhoto: '[Google Flow 열기](https://flow.google.com/) → 같은 프로젝트 → Image → 이미지 프롬프트 입력란',
  higgsfield: '[Higgsfield Short Drama 열기](https://higgsfield.ai/short-drama) → Upload your script',
};

export const FLOW_LENGTHS = [4, 6, 8];

const pad2 = (n) => String(n).padStart(2, '0');
const clean = (s) => String(s ?? '').trim();
/** 문장 끝 마침표를 하나로 맞춘다. */
const sentence = (s) => {
  const t = clean(s);
  return !t ? '' : /[.!?。…"”」)]$/.test(t) ? t : `${t}.`;
};
const firstSentence = (s) => clean(s).split(/(?<=[.!?。])\s/)[0].replace(/[.。]$/, '');

/** 받침 유무로 조사를 고른다(한글이 아니면 받침 없는 쪽). josa('한팀장', '은', '는') → '한팀장은' */
export const josa = (word, withFinal, without) => {
  const w = String(word ?? '');
  const ch = w.charCodeAt(w.length - 1);
  const has = ch >= 0xac00 && ch <= 0xd7a3 && (ch - 0xac00) % 28 !== 0;
  return `${w}${has ? withFinal : without}`;
};

/** Google Flow의 모델·입력 모드별 생성 길이. 콘티의 편집 길이는 변경하지 않는다. */
export function flowLength(seconds, model = 'Veo 3.1 Lite', mode = 'Text', plan = '') {
  if (!(seconds > 0) || !['Text', 'Frames', 'Ingredients'].includes(mode)) return null;
  let lengths;
  switch (model.trim().toLowerCase().replace(/^gemini\s+/, '')) {
    case 'veo 3.1 quality':
      if (mode === 'Ingredients') return null;
      // falls through
    case 'veo 3.1 lite':
    case 'veo 3.1 fast':
      lengths = mode === 'Ingredients' ? [8] : FLOW_LENGTHS;
      break;
    case 'omni flash 1.1':
      lengths = [4, 6, 8, 10];
      break;
    case 'omni flash 1.2': {
      const max = /^(?:Google AI )?(?:Plus|Pro|Ultra)$/i.test(plan.trim()) ? 15 : 10;
      return seconds <= max ? Math.max(3, Math.ceil(seconds)) : null;
    }
    default: return null;
  }
  return lengths.find(length => seconds <= length + 1e-9) ?? null;
}

export const flowCardId = card => `E${pad2(card.ep)}-${pad2(card.number)}`;
export const flowCardLabel = card => `${card.ep}화 ${pad2(card.number)}번 카드 · 콘티 컷 ${card.sourceCuts.map(pad2).join(', ')}`;
export const flowDestination = (card, projectUrl = 'https://flow.google.com/') =>
  `[Google Flow 열기](${projectUrl}) → 프로젝트 → Video → ${card.mode} → ${flowCardLabel(card)}`;

/** 「낮」 + 「사무실」 → 「낮의 사무실」 */
export const whenWhere = (lighting, place) => {
  const l = clean(lighting);
  const p = clean(place);
  return l && p ? `${l}의 ${p}` : l || p;
};

/** 컷 카메라를 교안 말투로: 「눈높이 고정 숏」, 「미디엄샷, 카메라 푸시 인」 */
export function framingOf(cut) {
  // 스키마의 cameraPosition은 「주체 + 위치」 형식이다. Flow 문장에는 위치만 쓴다.
  const pos = clean(clean(cut?.cameraPosition).split('+').at(-1));
  const size = SHOT_SIZES[cut?.size]?.ko ?? '';
  const move = CAMERA_MOVES_KO[cut?.camera];
  const where = [pos, size].filter(Boolean).join(' ');
  if (move === '고정' || !move) return size ? `${where}, 고정 숏` : `${where ? `${where} ` : ''}고정 숏`;
  return `${where}${where ? ', ' : ''}카메라 ${move}`;
}

/** 콘티의 컷을 회차 순서대로 펼친다: 번호, 제목, 장면, 대사. */
export function flattenCuts(board, script, names) {
  const expanded = expandScript(script);
  const out = [];
  for (const ep of board?.episodes ?? []) {
    let n = 0;
    for (const seg of ep?.segments ?? []) {
      const scene = expanded.get(ep.ep)?.scenes?.[seg.sceneIndex - 1] ?? null;
      for (const cut of seg?.cuts ?? []) {
        n += 1;
        const [from, to] = cut?.beats ?? [];
        const lines = scene && Number.isInteger(from) && Number.isInteger(to)
          ? scene.beats.slice(from - 1, to).filter((b) => b.kind === 'line')
          : [];
        out.push({
          ep: ep.ep,
          number: n,
          segment: seg.id,
          sceneIndex: seg.sceneIndex,
          blocking: clean(seg.blocking),
          sceneId: scene?.sceneId ?? null,
          title: clean(cut?.title) || firstSentence(cut?.action || cut?.shot),
          // 사람이 읽는 한 문장(이름 포함). 없으면 숏 본문.
          action: clean(cut?.action) || clean(cut?.shot),
          where: whenWhere(scene?.lighting, scene?.sceneId ? names.scene(scene.sceneId) : ''),
          cut,
          soundscape: clean(seg?.soundscape),
          music: clean(seg?.music),
          people: [...new Set(cut?.characters ?? [])].filter((id) => id !== 'VO').map((id) => names.char(id)),
          props: [...new Set(cut?.props ?? [])],
          lines: lines.map((b) => ({
            speaker: b.speaker === 'VO' ? '내레이션' : names.char(b.speaker),
            text: clean(b.text),
            delivery: clean(b.delivery),
            language: b.language,
          })),
        });
      }
    }
  }
  return out;
}

/** 원문 대사까지 화면 묘사에 들어가면 해당 컷에서 고친다. 말하면서 하는 동작은 그대로 둔다. */
export function repeatsLine(action, lines) {
  const normalize = s => clean(s).replace(/[\s.,!?…~"'“”‘’「」『』()·-]/g, '');
  return lines.some(({ text }) => {
    const line = normalize(text);
    return (text.length > 1 && /[.!?…]$/.test(text) && action.includes(text)) || (line.length >= 4 && normalize(action).includes(line)) ||
      ['“' + text + '”', '"' + text + '"', '「' + text + '」'].some(quote => action.includes(quote));
  });
}

const addSeconds = (a, b) => Number((a + b).toFixed(6));

function shotTimeline(shots) {
  let start = 0;
  return shots.map(shot => {
    const end = addSeconds(start, shot.cut.seconds);
    const label = `콘티 컷 ${pad2(shot.number)} · ${start}~${end}초`;
    start = end;
    return { shot, label };
  });
}

/**
 * 콘티 컷을 Flow 생성 한 번에 맞게 묶는다. 카드 안에서는 콘티의 컷 번호와 경계를 유지한다.
 * - 같은 세그먼트 안에서만, 합쳐서 8초 이하(Flow 최대 길이)
 * - 말하는 사람은 한 명까지(같은 화자의 대사가 길어 두 컷으로 나뉜 경우는 다시 붙인다)
 * - 대사 없는 컷은 앞 묶음 뒤에 반응·이어지는 동작으로 붙는다. 다음 대사 컷 앞으로는 붙지 않는다(첫 장면 같은 무언 컷은 따로 남는다).
 * - 대사 없는 컷에 그 카드에 없던 인물이 나오면 따로 카드로 둔다.
 */
export function groupCourseCuts(shots, maxSeconds = FLOW_LENGTHS.at(-1)) {
  const units = [];
  for (const s of shots) {
    const g = units.at(-1);
    const speakers = (x) => [...new Set(x.lines.map((l) => l.speaker))];
    const seconds = (s.cut?.seconds ?? 0);
    const fits = g && g.ep === s.ep && g.segment === s.segment && g.seconds + seconds <= maxSeconds + 1e-9 &&
      !s.cut?.flowFrames?.length && !g.shots[0].cut?.flowFrames?.length;
    // 대사 없는 컷은 이미 그 카드에 나온 인물만 보일 때 붙인다(새 인물이 나오면 소재 사진이 바뀌므로 따로 카드).
    const joinable = fits && (s.lines.length
      ? g.lines.length > 0 && new Set([...speakers(g), ...speakers(s)]).size === 1
      : s.people.every((p) => g.people.includes(p)));
    if (joinable) {
      g.shots.push(s);
      g.seconds = addSeconds(g.seconds, seconds);
      g.lines.push(...s.lines);
      for (const p of s.people) if (!g.people.includes(p)) g.people.push(p);
      for (const p of s.props) if (!g.props.includes(p)) g.props.push(p);
    } else {
      units.push({ ...s, shots: [s], seconds, lines: [...s.lines], people: [...s.people], props: [...s.props] });
    }
  }
  return units.map((u, i, all) => {
    const main = u.shots.find((x) => x.lines.length) ?? u.shots[0];
    const number = all.slice(0, i + 1).filter((x) => x.ep === u.ep).length;
    return { ...u, number, title: main.title, cut: main.cut, action: main.action };
  });
}

/** 콘티 → 교안 컷(묶은 단위). */
export function courseCuts(board, script, names) {
  return groupCourseCuts(flattenCuts(board, script, names));
}

function castEntry(ctx, name) {
  return (ctx?.cast?.characters ?? []).find((c) => c.name === name || (c.aliases ?? []).includes(name)) ?? null;
}

/** 유지할 모습: cast.json 외모에서 추정 표시를 뺀다. */
export function lookOf(ctx, name) {
  const c = castEntry(ctx, name);
  return clean(c?.persona?.appearance).replace(/\s*\(추정\)\s*/g, ' ').replace(/\s+/g, ' ').trim();
}

const speakersAndPeople = (cuts) =>
  [...new Set(cuts.flatMap((c) => [...c.people, ...c.lines.map((l) => l.speaker)]))].filter((n) => n !== '내레이션');

function segmentAudio(shot) {
  return [shot.soundscape && `현장음: ${sentence(shot.soundscape)}`, shot.music ? `음악: ${sentence(shot.music)}` : '배경음악 없이 생성한다.'].filter(Boolean);
}

function shotView({ cut }) {
  return [
    clean(cut.frame) && `첫 화면: ${sentence(cut.frame)}`,
    clean(cut.eyeline) && `시선: ${sentence(cut.eyeline)}`,
  ].filter(Boolean);
}

function shotDirections(shot, includeEdit = true) {
  const { sfx, editCue } = shot.cut;
  return [clean(sfx) && `효과음: ${sentence(sfx)}`, includeEdit && clean(editCue) && `편집: ${sentence(editCue)}`].filter(Boolean);
}

export function cutActions(cut) {
  return [...new Set([clean(cut.action), clean(cut.shot)].filter(Boolean))];
}

function shotActions(shot) {
  const actions = cutActions(shot.cut);
  if (actions.some(action => repeatsLine(action, shot.lines))) {
    throw new Error(`${shot.ep}화 콘티 컷 ${pad2(shot.number)}의 shot/action에 대사가 겹칩니다. 손동작과 연기를 살리고 인용한 대사만 대본에 한 번 남기세요.`);
  }
  return actions;
}

/** 대본과 콘티를 컷 순서대로 정리한 공통 편집표. */
export function commonSheet(board, cuts, { names, ctx = {} } = {}) {
  const title = clean(board?.source) || '작품';
  const shots = cuts.flatMap(c => c.shots ?? [c]);
  const t = [];
  for (const ep of [...new Set(shots.map((c) => c.ep))]) {
    t.push(`${title} ${ep}화 — 대본과 콘티`, '');
    for (const { shot, label } of shotTimeline(shots.filter(c => c.ep === ep))) {
      const action = [sentence(shot.where), sentence(shot.action)].filter(Boolean).join(' ');
      const speech = shot.lines.map(l => `${l.speaker} “${l.text}”`).join(' / ') || '대사 없음.';
      t.push([`${label} (${shot.cut.seconds}초) · ${shot.title}`, action, speech, ...shotDirections(shot)].filter(Boolean).join(' | '));
    }
    t.push('');
  }
  t.push(...continuityNotes(shots, names, ctx));
  return t.join('\n').trim() + '\n';
}

function continuityNotes(cuts, names, ctx) {
  const t = [];
  const looks = speakersAndPeople(cuts).map((n) => [n, lookOf(ctx, n)]).filter(([, l]) => l);
  const props = [...new Set(cuts.flatMap((c) => c.props))].map((id) => names?.prop?.(id) ?? id);
  if (looks.length || props.length) {
    t.push('컷이 바뀌어도 유지할 모습');
    for (const [n, l] of looks) t.push(`${josa(n, '은', '는')} ${l.replace(/[.。]$/, '')}.`);
    if (props.length) t.push(`주요 소품은 ${props.join(', ')}입니다.`);
  }
  return t;
}

function flowPhotos(shot, options) {
  const { names, imagesDir, sheetExists, references } = options;
  const requested = shot.cut.flowReferences ?? [];
  if (!Array.isArray(requested)) throw new Error(`${shot.ep}화 콘티 컷 ${shot.number}의 flowReferences에 첨부할 장소·소품 ID를 배열로 적으세요.`);
  const art = [
    ...(shot.sceneId ? [[shot.sceneId, names.scene(shot.sceneId), '장소']] : []),
    ...shot.props.map(id => [id, names.prop(id), '소품']),
  ];
  for (const id of requested) {
    if (!art.some(([key, name]) => id === key || id === name)) throw new Error(`${shot.ep}화 콘티 컷 ${shot.number}에서 사용하지 않는 참조 사진입니다: ${id}`);
  }
  const wanted = [...requested, ...references];
  const labels = [...shot.people.map(name => [name, '인물']),
    ...art.filter(([id, name]) => wanted.includes(id) || wanted.includes(name)).map(([, name, kind]) => [name, kind])];
  return labels.map(([label, kind]) => {
    const name = `${slug(label)}-sheet.png`;
    return { kind, label, file: `${imagesDir}/${name}`, present: sheetExists(name) };
  });
}

function flowFrames(shots, fileExists) {
  if (shots.some(s => s.cut.flowFrames != null && !Array.isArray(s.cut.flowFrames))) throw new Error('flowFrames에는 시작·끝 사진 경로를 배열로 적으세요.');
  const files = shots.flatMap(s => s.cut.flowFrames ?? []);
  if (files.length > 2 || files.some(file => typeof file !== 'string' || !/\.png$/i.test(file) || file.includes(':') || isAbsolute(file) || file.split(/[\\/]/).includes('..'))) {
    throw new Error('flowFrames에 작품 폴더 안의 승인된 시작 사진과 선택한 끝 사진을 순서대로 적으세요.');
  }
  return files.map((file, i) => ({ kind: '프레임', label: i ? '끝 프레임' : '시작 프레임', file, present: fileExists(file) }));
}

function flowPrompt(c, ingredients) {
  const text = [sentence(c.where), ...segmentAudio(c)].filter(Boolean);
  if (ingredients.some(p => p.kind === '인물')) text.push('첨부한 배우별 얼굴과 옷을 유지한다.');
  for (const p of ingredients.filter(p => p.kind === '장소' || p.kind === '소품')) text.push(`${p.label} ${p.kind} 사진의 모습을 유지한다.`);
  if (c.shots.length > 1) text.push('표시된 시간에 맞춰 컷을 전환한다.');
  for (const { shot, label } of shotTimeline(c.shots)) {
    text.push(`[${label}]`);
    text.push(...shotActions(shot).map(sentence));
    text.push(sentence(framingOf(shot.cut)));
    if (!shot.lines.length) text.push('대사 없음.');
    for (const line of shot.lines) {
      const speech = lineSpeech({ ...line, line: line.text });
      text.push(`${josa(line.speaker, '이', '가')} ${speech.label}로 말한다${speech.delivery ? '(' + speech.delivery + ')' : ''}: “${line.text}”`);
    }
    text.push(...shotDirections(shot));
  }
  return text.join(' ');
}

function imageLink(photo, directory, project = '.') {
  const link = relative(directory, resolve(project, photo.file)).split(sep).map(encodeURIComponent).join('/');
  return photo.present ? `[${photo.label} 사진](<${link}>)` : `${photo.label} 사진 (준비할 자료)`;
}

/** 학생이 실제로 입력하는 한 카드. 수동 인계와 전체 자료에서 같은 문장·사진·반납 위치를 사용한다. */
export function flowCardMarkdown(card, { directory, inputOnly = false, projectUrl, project } = {}) {
  const photos = card.ingredients.map(p => [p.present || !p.assetRef ? imageLink(p, directory ?? '.', project) : p.label,
    p.assetRef && `같은 프로젝트의 ${p.assetRef}`].filter(Boolean).join(' · '));
  const label = flowCardLabel(card);
  const rows = [`### ${label} · ${card.title}`, '', flowDestination(card, projectUrl), '',
    `${card.model} · ${card.aspectRatio} · ${card.resolution ?? '720p'} · ${card.length ? '생성 길이 ' + card.length + '초' : '생성 길이 확인 필요'} · 편집에 쓸 길이 ${card.seconds}초`, ''];
  if (photos.length) rows.push(`${card.mode}에 넣을 사진 · ${photos.join(' / ')}`, '');
  if (card.issue) rows.push(`**입력 전 확인** · ${card.issue}`, '');
  rows.push(`${label} 입력 문장`, '', '```text', card.prompt, '```', '');
  if (inputOnly) rows.push('사진 미리보기와 입력 문장을 확인하면 마칩니다.');
  else if (!card.issue) rows.push(`접수 이력에 없는 카드이면 생성 해상도 ${card.resolution ?? '720p'}와 비용을 확인한 뒤 Generate를 누르세요. 이 해상도를 확인할 수 없으면 생성 전에 화면에 보이는 해상도를 이 채팅에 알려 주세요.`, '', `결과를 받으면 ${card.ep}화 ${pad2(card.number)}번 카드 MP4를 이 채팅에 첨부하세요. 에이전트가 \`clips/flow/${flowCardId(card)}.mp4\`에 보관합니다.`);
  return rows.join('\n');
}

/** 기존 Flow 작품의 컷 카드를 재현할 때 사용한다. */
export function flowHandoff(board, script, options = {}) {
  const { names, ctx = {}, sheetExists = () => false, fileExists = () => false, imagesDir = 'images',
    references = [], registration, target, model, plan = '', mode, resolution = '720p', dir = '.', inputOnly = false } = options;
  if (ctx.art && references.length) {
    const assets = [...(ctx.art.scenes ?? []), ...(ctx.art.props ?? [])];
    const unknown = references.filter(key => !assets.some(asset => key === asset.id || key === asset.name));
    if (unknown.length) throw new Error(`Flow 첨부에 적은 장소·소품을 미술 설정에서 찾을 수 없습니다: ${unknown.join(', ')}`);
  }
  let cuts = courseCuts(board, script, names);
  if (target) {
    if (target.type === 'card') cuts = cuts.filter(c => c.number === target.number);
    else cuts = cuts.flatMap(c => {
      const shot = c.shots.find(s => s.number === target.number);
      return shot ? [{ ...groupCourseCuts([shot])[0], number: c.number }] : [];
    });
    if (cuts.length !== 1) throw new Error('이번 회차에서 요청한 콘티 컷 또는 생성 카드 번호를 찾을 수 없습니다.');
  }
  const aspectRatio = board?.aspectRatio ?? '9:16';
  const cards = cuts.map(c => {
    let ingredients = c.shots.flatMap(s => flowPhotos(s, { names, imagesDir, sheetExists, references }));
    ingredients = [...new Map(ingredients.map(p => [p.file, p])).values()];
    for (const photo of ingredients) {
      const registered = registration?.images?.find(p => p.name === photo.label && p.file === photo.file);
      if (registered?.remote) photo.assetRef = registered.remote;
    }
    const missingRole = ctx.cast && ingredients.find(p => p.kind === '인물' && !castEntry(ctx, p.label));
    if (missingRole) throw new Error(`${c.ep}화 ${c.number}번 카드의 ${missingRole.label} 배역을 인물 설정에서 확인하세요.`);
    const frames = flowFrames(c.shots, fileExists);
    const inputMode = mode || (frames.length ? 'Frames' : ingredients.length ? 'Ingredients' : 'Text');
    const selectedModel = model || (c.seconds <= 8 ? 'Veo 3.1 Lite' : 'Omni Flash 1.2');
    const length = flowLength(c.seconds, selectedModel, inputMode, plan);
    let issue;
    if (!length) issue = `${selectedModel}의 ${inputMode}에서 이 컷(${c.seconds}초)과 첨부를 지원하는지 Flow 설정에서 확인하세요.`;
    if (/^Veo 3\.1 Quality$/i.test(selectedModel) && inputMode === 'Ingredients') {
      issue = 'Veo 3.1 Quality는 Ingredients 사진 입력을 지원하지 않습니다. 지정 사진을 유지하려면 Veo 3.1 Lite나 Omni Flash 1.2를 선택하세요.';
    } else if (!length && /Omni Flash 1\.2$/i.test(selectedModel) && c.seconds > 10 && c.seconds <= 15) {
      issue = `이 ${c.seconds}초 카드는 해당 계정에서 Google AI Plus·Pro·Ultra 길이 옵션을 확인해야 합니다.`;
    }
    if (inputMode === 'Ingredients' && !ingredients.length) issue = 'Ingredients에 넣을 사진을 확인하세요.';
    if ((inputMode === 'Text' && ingredients.length) || (inputMode !== 'Frames' && frames.length)) issue = '선택한 입력 모드로 지정한 사진을 사용할 수 없습니다. 참조 사진을 지원하는 모드를 확인하세요.';
    if (inputMode === 'Frames') {
      if (!frames.length || ingredients.some(p => p.kind !== '인물' && !frames.some(f => f.file === p.file))) issue = 'Frames에는 승인된 시작 사진이 필요합니다. 별도 장소·소품 사진을 함께 첨부하려면 Ingredients를 선택하세요.';
      ingredients = frames;
    }
    const prompt = flowPrompt(c, ingredients);
    const hasKorean = c.lines.some(line => lineSpeech({ ...line, line: line.text }).tag === 'Korean');
    return {
      ep: c.ep, number: c.number, title: c.title, segment: c.segment, shots: c.shots.length,
      sourceCuts: c.shots.map(s => s.number), seconds: c.seconds, length, model: selectedModel, mode: inputMode, aspectRatio, resolution,
      speakers: [...new Set(c.lines.map(line => line.speaker))], ingredients,
      prompt: (hasKorean ? '한국어 대사 연기 · ' + dialogueDirection(script?.params?.charsPerSecond) + ' ' : '') + prompt,
      ...(issue ? { issue } : {}),
    };
  });
  const directory = resolve(dir, 'flow');
  const title = clean(board?.source) || '작품';
  const eps = [...new Set(cards.map(c => c.ep))].map(ep => ep + '화').join(', ');
  const md = [`# ${title} · ${eps} · Google Flow`, '', '[대본과 콘티](../대본과-콘티.txt)', ''];
  const actors = [...new Map(cards.flatMap(c => c.ingredients.filter(p => p.kind === '인물')).map(p => [p.label, p])).values()];
  for (const a of actors) {
    const cast = castEntry(ctx, a.label);
    md.push(`## ${a.label} 사진`, '', a.assetRef ? `같은 프로젝트의 ${a.assetRef}` : imageLink(a, directory), '');
    const look = lookOf(ctx, a.label);
    if (look) md.push(`확인할 모습 · ${look}`, '');
    if (cast?.image?.prompt) md.push(INPUT_GUIDE.flowPhoto, '', '```text', cast.image.prompt.trim(), '```', '');
    if (cast?.image?.negativePrompt) md.push(`피해야 할 모습 · ${cast.image.negativePrompt}`, '');
  }
  for (const card of cards) md.push(flowCardMarkdown(card, { directory, inputOnly }), '');
  if (!inputOnly && cards.length > 1) md.push('Scenebuilder에서 장면 전체를 받은 경우에는 이번 회차 합본 MP4를 이 채팅에 첨부하세요. 에이전트가 작품 폴더의 `final.mp4`로 저장해 검수합니다.', '');
  return { cards, common: commonSheet(board, cuts, { names, ctx }), markdown: md.join('\n') };
}


/** Higgsfield 컷별 영상용 프롬프트와 참조 자료. */
export function higgsfieldHandoff(board, script, { names, ctx = {}, sheetExists = () => false, imagesDir = 'images', episode, style, resolution = '720p' } = {}) {
  const allCuts = flattenCuts(board, script, names);
  const cuts = episode === undefined ? allCuts : allCuts.filter(c => c.ep === episode);
  const episodes = [...new Set(cuts.map(c => c.ep))];
  if (episode !== undefined && !episodes.length) throw new Error(`콘티에 ${episode}화 컷이 없습니다.`);
  const title = clean(board?.source) || '작품';
  const sheet = (label) => ({ file: `${imagesDir}/${slug(label)}-sheet.png`, present: sheetExists(`${slug(label)}-sheet.png`) });

  const people = speakersAndPeople(cuts);
  const locationOf = c => c.cut.locationView ?? (c.sceneId && names.scene(c.sceneId));
  const viewNames = [...new Set(cuts.map(locationOf).filter(Boolean))];
  const props = [...new Set(cuts.flatMap((c) => c.props))];
  const artScenes = new Map((ctx?.art?.scenes ?? []).map((s) => [s.name, s]));
  const artProps = new Map((ctx?.art?.props ?? []).map((p) => [p.id, p]));

  const heading = `${title} ${episodes.map(n => n + '화').join('·')}`;
  const cw = [`# ${heading} · 참조 이미지 목록`, ''];
  cw.push('Codex에서 확정한 배우·장소·소품 설정입니다. 각 컷에 지정된 파일을 영상 모델의 참조 이미지 입력란에 첨부하세요.', '');
  cw.push('## Characters', '');
  for (const name of people) {
    const c = castEntry(ctx, name);
    const s = sheet(name);
    const look = lookOf(ctx, name);
    cw.push(`### ${name}`, '');
    if (look) cw.push(`- 유지할 모습: ${look}`);
    cw.push(`- 사진: \`${s.file}\`${s.present ? '' : ' (아래 프롬프트로 Codex에서 준비)'}`);
    if (clean(c?.image?.prompt)) cw.push('', '```text', clean(c.image.prompt), '```');
    cw.push('');
  }
  const block = (heading, ids, map, label) => {
    if (!ids.length) return;
    cw.push(`## ${heading}`, '');
    for (const id of ids) {
      const a = map.get(id);
      cw.push(`- **${label(id)}**${a?.summary ? ` — ${clean(a.summary)}` : ''}`);
      const image = sheet(label(id));
      cw.push(`  - 참조 이미지: \`${image.file}\`${image.present ? '' : ' (준비 필요)'}`);
      for (const an of a?.anchors ?? []) cw.push(`  - ${clean(an.name)}: ${clean(an.desc)}`);
    }
    cw.push('');
  };
  block('Locations', viewNames, artScenes, name => name);
  block('Props', props, artProps, names.prop);

  const ck = [`# ${heading} · 초안 확인표`, '', CLIP_REVIEW, ''];
  ck.push('아래 프롬프트·참조 이미지를 컷 번호에 맞춰 사용하세요.', '',
    higgsfieldGeneration(board?.aspectRatio || '16:9', resolution), '');
  const inputs = [];
  const promptV2 = board?.higgsfieldPromptVersion === 2;
  const previousCut = (c, prev) => prev?.ep === c.ep && c.cut.continuesFromPrevious !== false
    && ((promptV2 && c.cut.continuesFromPrevious === true) || Number.isInteger(c.sceneIndex) && prev.sceneIndex === c.sceneIndex) ? prev : null;
  for (const [i, c] of cuts.entries()) {
    const prev = previousCut(c, cuts[i - 1]);
    const cast = c.people.length ? ` · 등장 ${c.people.join(', ')}` : '';
    ck.push(`- [ ] ${c.ep}화 콘티 컷 ${pad2(c.number)} · ${c.cut.seconds}초 · ${c.title}${cast} — ${c.lines.length ? '아래 화자의 대사가 끝까지 들리나요?' : '대사 없이 행동만 나오나요?'}`);
    const view = locationOf(c);
    const viewChanged = Boolean(prev && locationOf(prev) !== view);
    if (c.cut.locationView !== undefined && (typeof c.cut.locationView !== 'string' || !view.trim() || !artScenes.has(view))) {
      throw new Error(`${c.ep}화 ${c.number}번 컷의 locationView를 art.json에 준비한 시점별 장소 사진 이름과 맞추세요.`);
    }
    const labels = [...c.people.map(n => ['인물', n]), ...(view ? [['장소', view]] : []), ...c.props.map(names.prop).map(n => ['소품', n])];
    const references = labels.map(([, name]) => sheet(name).file);
    if (new Set(references).size !== references.length) throw new Error(`${c.ep}화 ${c.number}번 컷에서 다른 배역·장소·소품에 같은 참조 파일이 지정됐습니다. 사진 이름을 구분하세요.`);
    const referenceRoles = labels.map(([kind, name]) => kind + ' ' + name);
    if (references.length) ck.push(`  - 참조 이미지 · ${references.map(file => '`' + file + '`').join(', ')}`);
    const lines = c.lines.map(l => `${l.speaker}${l.delivery ? ` (${l.delivery})` : ''}: “${l.text}”`);
    const prompt = [
      `${c.ep}화 ${pad2(c.number)}번 컷 · 사용할 길이 ${c.cut.seconds}초. ` + (shotTimes(c.cut.shot).length > 1
        ? '아래 숏을 적힌 시간 구간 순서대로 바꿔 가며 한 클립으로 생성한다. 대사는 적힌 순서대로, 각 숏에 적힌 화자가 말한다.'
        : '아래 행동과 대사로 이어지는 한 컷만 생성한다.'),
      ...referenceRoles.map((role, i) => `참조 이미지 ${i + 1} = ${role}`),
      viewChanged && '카메라 시점이 바뀐다. 새 장소 사진을 이번 숏의 배경 기준으로 사용한다.',
      c.where, c.blocking && `동선: ${sentence(c.blocking)}`, c.people.length && `등장 배우: ${c.people.join(', ')}. 등록한 참조 이미지의 얼굴과 의상을 유지한다.`,
      !promptV2 && prev && clean(prev.cut.editCue) && `앞 컷에서 이어받을 상태 (편집 메모): ${sentence(prev.cut.editCue)}`,
      ...shotView(c),
      ...[c.cut.lens, c.cut.composition, c.cut.focus].map(clean).filter(Boolean),
      c.props.length && `소품: ${c.props.map(names.prop).join(', ')}.`, ...shotActions(c), framingOf(c.cut),
      ...segmentAudio(c), ...shotDirections(c, !promptV2),
      !promptV2 && (clean(c.cut.editCue) || prev && clean(prev.cut.editCue)) && '편집 메모는 동작과 소리의 연결 기준이다. 다음 컷의 대사나 화면, 후반 전환 효과를 이 원본에 미리 생성하지 않는다.',
      ...(lines.length ? ['대화 중에는 지정한 거리와 시선축을 유지한다. 앞에 어깨만 보이도록 지정한 인물의 얼굴은 화면 밖에 둔다.', dialogueDirection(script?.params?.charsPerSecond), ...lines] : ['대사 없음.'])]
      .filter(Boolean).join('\n').trim();
    // 앞 컷 결과를 기다리는 연결은 콘티가 continuesFromPrevious: true로 명시한 컷에만 둔다. 나머지 컷은 기준 사진만으로 함께 생성한다.
    const waitFor = c.cut.continuesFromPrevious === true && cuts[i - 1]?.ep === c.ep ? cuts[i - 1] : null;
    inputs.push({ references, referenceRoles, ...(waitFor && locationOf(waitFor) !== view && { previousFrameUse: '연결 대조 전용' }),
      promptSha256: createHash('sha256').update(prompt).digest('hex'), previousCut: waitFor?.number ?? null });
    ck.push('', '  ```text', ...prompt.split('\n').map(s => '  ' + s), '  ```', '');
    const next = cuts[i + 1];
    if (next?.ep === c.ep) ck.push(`  - [ ] ${pad2(c.number)}→${pad2(next.number)} 전환 — ${clean(c.cut.editCue) || '콘티에 전환 신호·효과와 길이·앞뒤 화면·소리 연결을 먼저 지정하세요.'} 앞 컷 끝 화면과 다음 컷 첫 화면을 나란히 보고, 연속 대화라면 거리·시선축·화자의 얼굴 가림을 대조하세요. 그림자로 등장을 예고했다면 그림자가 움직인 방향과 다음 컷의 등장 위치를 광원 기준으로 대조하세요. 컷을 이어 재생해 대사 말끝과 화면·소리 연결을 확인하고 합본 편집에서 전환을 적용하세요.`);
  }
  ck.push('', '**개별 MP4 저장** · 같은 회차의 클립을 01.mp4, 02.mp4 순으로 받으세요. Export → Download ZIP으로 받았으면 Episode clips 폴더를 확인하세요. 받은 컷을 채팅에 넣으면 에이전트가 콘티 순으로 합쳐 final.mp4를 만듭니다.');

  const upload = [];
  for (const episode of expandScript(script).values()) {
    if (!episodes.includes(episode.ep)) continue;
    upload.push(`${title} ${episode.ep}화`, '');
    if (episode.scenes.some(scene => scene.beats.some(beat => beat.kind === 'line'))) {
      upload.push(`대사 연기 지시 — ${dialogueDirection(script?.params?.charsPerSecond)}`, '');
    }
    for (const scene of episode.scenes) {
      upload.push(`장면 ${scene.sceneIndex}. ${whenWhere(scene.lighting, names.scene(scene.sceneId))}`);
      for (const beat of scene.beats) {
        const speaker = beat.speaker === 'VO' ? '내레이션' : beat.speaker && names.char(beat.speaker);
        if (beat.kind === 'line' && beat.delivery) upload.push(`(연기 지시 · ${speaker} · ${beat.delivery})`);
        upload.push(beat.kind === 'line' ? `${speaker}: ${beat.text}` : beat.text);
      }
      upload.push('');
    }
    upload.push('컷별 연출', '시간은 회차 시작 기준이다. 각 컷의 시작 시점에 화면을 전환하고 대사는 앞의 대본 순서대로 말한다.',
      '장면 전환 지시 — 각 경계의 편집 지시에 적힌 전환 신호·효과와 길이·다음 화면·소리 연결을 따른다. 페이드아웃·페이드인이나 크로스 디졸브는 지정한 구간에서만 적용한다. 같은 시공간의 직접 컷은 시선·동작·소품 위치를 맞추고 현장음을 이어 준다. 대사의 마지막 음절과 필수 반응을 보존하며, 원본 편집 보존과 작품별 전환 지시를 우선한다.');
    let previousSegment;
    for (const { shot, label } of shotTimeline(cuts.filter(s => s.ep === episode.ep))) {
      upload.push(`[${label}] ${shot.title}`, shot.lines.length ? `화자 순서 · ${shot.lines.map(l => l.speaker).join(' → ')}` : '대사 없음.');
      if (shot.cut.locationView) upload.push('이 숏의 장소 시점 · ' + shot.cut.locationView);
      if (shot.segment !== previousSegment) upload.push(...segmentAudio(shot));
      previousSegment = shot.segment;
      upload.push(...shotView(shot), [...shotActions(shot), framingOf(shot.cut)].filter(Boolean).join(' '), ...shotDirections(shot), '');
    }
  }

  const settings = { heading, ratio: board?.aspectRatio || '16:9', style: clean(style || board?.style || board?.visualStyle), resolution };
  return {
    settings, episodes,
    shots: cuts.map((c, i) => ({ episode: c.ep, cut: c.number, ...inputs[i], title: c.title, seconds: c.cut.seconds,
      referenceCut: c.cut.referenceCut, cast: c.people, action: shotActions(c).join(' '), lines: c.lines })),
    images: [...people, ...viewNames, ...props.map(names.prop)].map(label => sheet(label).file),
    script: [...upload, ...continuityNotes(cuts, names, ctx)].join('\n').trimEnd() + '\n',
    common: commonSheet(board, cuts, { names, ctx }),
    guide: higgsfieldGuide(settings),
    castWorld: cw.join('\n').trim() + '\n',
    checklist: ck.join('\n') + '\n',
    used: { characters: people, locations: viewNames, props: props.map(names.prop) },
    cuts: cuts.length,
  };
}

export function higgsfieldDestination(upload) {
  return upload ? `${INPUT_GUIDE.higgsfield}에 ${upload} 파일을 첨부하세요.` : INPUT_GUIDE.higgsfield;
}

function higgsfieldGeneration(ratio, resolution) {
  return [
    `미접수로 확인한 번호 순서대로 한 컷씩 생성하세요. 컷별 프롬프트를 [Create Video](${HIGGSFIELD_VIDEO})의 Prompt에 붙여넣고 지정된 사진을 참조 이미지 입력란에 첨부하세요. 매번 화면 비율 ${ratio}, 생성 해상도 ${resolution}와 표시 크레딧을 확인하고 작업 ID나 결과 링크를 보관하세요. ${resolution}를 선택할 수 없으면 표시된 옵션을 채팅에 알려 주세요.`,
    '개별 Kling 화면에 “Approval is for this request only”가 표시되면 승인은 그 요청 한 건에 적용됩니다.',
    '이어서 만들 때는 같은 계정의 Assets에서 이 회차의 컷을 찾으세요. Kling에서 제출한 컷은 Kling 생성 이력에서, CLI로 제출한 컷은 CLI 작업 ID로 조회하세요. Studio에 컷이 없어도 이미 접수됐을 수 있으므로 원래 작업의 ID나 결과 링크로 연결 여부를 확인하세요.',
    '진행 중이거나 완료된 컷은 기존 작업에서 결과를 받으세요. 접수 여부가 불분명한 컷은 기존 이력을 먼저 확인하세요.',
  ].join('\n\n');
}

const CLIP_REVIEW = '각 클립을 소리 켜고 끝까지 재생하세요. 내부 전환으로 생긴 모든 숏에서 인물·장소·행동을 콘티와 대조하세요. 배역별 인원과 의상, 카메라에 가까운 기준물과 배우 뒤 배경, 소품이 누구 손에 남는지 기록하세요. 같은 인물이 나오는 앞 컷과 이어 들어 목소리와 실제 대사를 확인하세요. 오류는 숏 번호와 실제 시각을 남기고 수정 후 다시 재생하세요.';

export function higgsfieldGuide({ heading, ratio, style, resolution = '720p' }, { castWorld = 'cast-world.md', checklist = 'checklist.md' } = {}) {
  const link = name => `[${name.replace(/[\\\[\]]/g, '\\$&')}](<${encodeURIComponent(name)}>)`;
  const guide = [`# ${heading} · Higgsfield 컷별 영상 생성`, '', higgsfieldVideoDestination, ''];
  guide.push(`1. **Codex에서 준비** · 촬영 대본, 콘티, ${link(castWorld)}의 기준 이미지를 확정합니다. 화면 비율은 ${ratio}, 스타일은 ${style || '작품에서 정한 스타일'}입니다.`);
  guide.push(`2. **컷별 생성** · ${link(checklist)}에서 해당 컷의 프롬프트와 사진을 확인하세요.\n\n${higgsfieldGeneration(ratio, resolution)}\n`);
  guide.push(`3. **초안 재생과 내보내기** · ${CLIP_REVIEW} 이미 생성한 컷을 고쳐 달라는 요청이 있으면 History에서 그 컷의 결과와 재생성 비용을 확인하세요. 컷을 번호대로 내려받으세요. Studio에서 ZIP으로 받았으면 Episode clips의 개별 MP4를 채팅에 넣으세요. 에이전트가 사용 구간을 확인한 뒤 콘티 순으로 합쳐 final.mp4를 만듭니다.`);
  guide.push('', '중단했으면 같은 계정의 Assets에서 작업 ID로 이전 컷을 찾으세요. 직접 수정한 대본과 확인표는 같은 폴더에 보존됩니다.');
  if (castWorld !== 'cast-world.md') guide.push(`기존 배역 메모 · ${link('cast-world.md')}`);
  if (checklist !== 'checklist.md') guide.push(`기존 컷별 확인 기록 · ${link('checklist.md')}`);
  return guide.join('\n') + '\n';
}

export function handoffFiles(board, script, opts = {}) {
  if (opts.protocol === 'flow') throw new Error('Google Flow 신규 제작은 수업에서 제외했습니다. Higgsfield 회차 자료는 --protocol higgsfield로 내보내세요.');
  const dir = opts.dir && opts.dir !== '.' ? `${opts.dir}/` : '';
  if (opts.protocol === 'common') {
    const cuts = flattenCuts(board, script, opts.names);
    return { flow: null, higgsfield: null, files: [
      { path: `${dir}대본과-콘티.txt`, content: commonSheet(board, cuts, opts) },
    ] };
  }
  const hf = higgsfieldHandoff(board, script, opts);
  return {
    flow: null,
    higgsfield: hf,
    files: [
      { path: `${dir}대본과-콘티.txt`, content: hf.common },
      { path: `${dir}higgsfield/README.md`, content: hf.guide },
      { path: `${dir}higgsfield/script.txt`, content: hf.script },
      { path: `${dir}higgsfield/cast-world.md`, content: hf.castWorld },
      { path: `${dir}higgsfield/checklist.md`, content: hf.checklist },
    ],
  };
}
