/**
 * 생성 서비스에 넘길 자료(넘김 패키지). 수업 교안의 두 경로와 같은 순서·형식으로 만든다.
 *
 * - 공통 자료(교안 2쪽): 컷 번호, 컷 제목, 행동 또는 「화자 “대사”」, 컷이 바뀌어도 유지할 모습.
 * - 경로 A, Google Flow(교안 3쪽): 클립 한 번에 담을 콘티 컷을 카드로 묶는다. 소재(Ingredients)에는 그 카드에 나오는 배우 사진만,
 *   입력창에는 「때와 장소. 행동. 카메라. 첨부한 얼굴과 옷을 유지한다. 대사 또는 소리」 문장.
 * - 경로 B, Higgsfield Short Drama Studio(교안 4쪽): 대본 파일, Cast & World 입력표, 초안 확인표.
 *
 * 결정적 변환만 한다(모델 호출 없음). 문장은 콘티의 shot 본문과 대본 대사를 그대로 옮긴다.
 */

import { CAMERA_MOVES_KO, SHOT_SIZES, dialogueDirection, expandScript, slug } from './novel-storyboard.mjs';

/** Flow 영상 길이 선택지(초). */
export const INPUT_GUIDE = {
  flow: '[Google Flow 열기](https://flow.google.com/) → 프로젝트 → Video. 소재(Ingredients)에 카드에 적힌 배우 사진을 첨부하고, 영상 프롬프트 입력란에 flow.md의 01번 카드 문장을 붙여 넣으세요.',
  flowPhoto: '[Google Flow 열기](https://flow.google.com/) → 프로젝트 → Image. 이미지 프롬프트 입력란에 flow.md의 해당 배우 영어 프롬프트를 붙여 넣으세요.',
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

/** 컷 길이를 담는 가장 짧은 Flow 길이. 8초를 넘으면 null. */
export function flowLength(seconds) {
  return FLOW_LENGTHS.find((l) => seconds <= l + 1e-9) ?? null;
}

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
          })),
        });
      }
    }
  }
  return out;
}

/** 말하는 행위를 적은 행동 문장(대사가 있는 컷에서는 대사와 겹친다). */
export const SPEECH = /(말한다|말하고|말하며|말하자|묻는다|묻고|물으며|부탁한다|부탁하고|부탁하며|발표한다|발표하고|외친다|외치며|소리친다|소리치며|소리를 지른다|대답한다|답한다|따진다|요구한다)/;

/** 같은 대사가 행동 문장에 되풀이되는지: 「…제 권리라고 말한다」처럼 대사를 풀어 쓴 행동은 Flow 문장에서 뺀다. */
const norm = (s) => clean(s).replace(/[\s.,!?…~"'“”‘’「」『』()·-]/g, '');
export function repeatsLine(action, lines) {
  const a = norm(action);
  if (!a || !lines.length) return false;
  if (SPEECH.test(action)) return true;
  return lines.some((l) => {
    const t = norm(l.text);
    if (t.length < 6) return false;
    // 대사의 앞 절반이 행동에 그대로 들어 있으면 되풀이로 본다.
    return a.includes(t) || a.includes(t.slice(0, Math.ceil(t.length / 2)));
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
    const fits = g && g.ep === s.ep && g.segment === s.segment && g.seconds + seconds <= maxSeconds + 1e-9;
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
  return [shot.soundscape && `현장음: ${sentence(shot.soundscape)}`, shot.music && `음악: ${sentence(shot.music)}`].filter(Boolean);
}

function shotDirections(shot) {
  const { sfx, editCue } = shot.cut;
  return [clean(sfx) && `효과음: ${sentence(sfx)}`, clean(editCue) && `편집: ${sentence(editCue)}`].filter(Boolean);
}

/** 교안 2쪽 「공통 자료 / 대본과 콘티」 텍스트. */
export function commonSheet(board, cuts, { names, ctx = {} } = {}) {
  const title = clean(board?.source) || '작품';
  const shots = cuts.flatMap(c => c.shots ?? [c]);
  const t = [];
  for (const ep of [...new Set(shots.map((c) => c.ep))]) {
    t.push(`${title} ${ep}화 — 대본과 콘티`, '');
    for (const { shot, label } of shotTimeline(shots.filter(c => c.ep === ep))) {
      const action = [sentence(shot.where), sentence(shot.action)].filter(Boolean).join(' ');
      const speech = shot.lines.map(l => `${l.speaker} “${l.text}”`).join(' / ') || '대사 없음.';
      t.push([`${label} (${shot.cut.seconds}초) · ${shot.title}`, action, speech].filter(Boolean).join(' | '));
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

/** 경로 A — Google Flow 카드(카드 하나에 클립 하나). */
export function flowHandoff(board, script, { names, ctx = {}, sheetExists = () => false, imagesDir = 'images' } = {}) {
  const cuts = courseCuts(board, script, names);
  const photo = (label) => ({ label, file: `${imagesDir}/${slug(label)}-sheet.png`, present: sheetExists(`${slug(label)}-sheet.png`) });
  const cards = cuts.map((c) => {
    // 묶인 컷마다 행동 한 문장. 「밤의 사무실. 밤, …」처럼 때가 겹치면 앞의 때를 빼고, 대사를 풀어 쓴 행동은 뺀다.
    const actionOf = (x) => {
      const lead = x.action.match(/^([^,，]{1,6})[,，]\s*/);
      const a = lead && c.where.includes(lead[1]) ? x.action.slice(lead[0].length) : x.action;
      return repeatsLine(a, x.lines) ? '' : a;
    };
    const text = [sentence(c.where), ...segmentAudio(c)].filter(Boolean);
    if (c.lines.length) text.push(dialogueDirection(script?.params?.charsPerSecond));
    if (c.people.length) text.push('첨부한 얼굴과 옷을 유지한다.');
    if (c.shots.length > 1) text.push('표시된 시간에 맞춰 컷을 전환한다.');
    for (const { shot, label } of shotTimeline(c.shots)) {
      text.push(`[${label}]`);
      text.push(...[sentence(actionOf(shot)), sentence(framingOf(shot.cut))].filter(Boolean));
      if (!shot.lines.length) text.push('대사 없음.');
      for (const l of shot.lines) text.push(`${josa(l.speaker, '이', '가')} 한국어로 말한다${l.delivery ? `(${l.delivery})` : ''}: “${l.text}”`);
      text.push(...shotDirections(shot));
    }
    const seconds = c.seconds;
    return {
      ep: c.ep,
      number: c.number,
      title: c.title,
      segment: c.segment,
      shots: c.shots.length,
      seconds,
      length: flowLength(seconds),
      speakers: [...new Set(c.lines.map((l) => l.speaker))],
      ingredients: c.people.map(photo),
      prompt: text.join(' '),
    };
  });

  const title = clean(board?.source) || '작품';
  const ratio = board?.aspectRatio ?? '9:16';
  const [w, h] = String(ratio).split(':').map(Number);
  const orient = w && h ? (w < h ? '세로 ' : w > h ? '가로 ' : '') : '';
  const actors = [...new Map(cards.flatMap((c) => c.ingredients).map((p) => [p.label, p])).values()];
  const md = [];
  md.push(`# ${title} · 경로 A / Google Flow`, '', '컷별로 만든 뒤 한 장면으로 잇기. 준비물은 [대본과 콘티](../대본과-콘티.txt)와 배우별 기준 사진입니다.', '');
  md.push('## 1 배우 사진 준비', '');
  md.push(INPUT_GUIDE.flowPhoto, '', INPUT_GUIDE.flow, '');
  md.push('준비한 배우 사진을 한 명씩 추가하고 같은 배역에 재사용하세요. Codex 제작에서는 빠진 사진을 기본 이미지 도구로 만듭니다. Flow에서 사진을 만들기로 했다면 Image 모드에 배우별 **영어 프롬프트 블록을 그대로** 붙여 넣으세요.', '');
  md.push('한국어 설명은 확인용입니다. 한국어 설명만 넣으면 국적·나이·체형이 빠져 서양인 얼굴이나 다른 옷차림이 나오기 쉽습니다.', '');
  for (const a of actors) {
    const look = lookOf(ctx, a.label);
    const prompt = clean(castEntry(ctx, a.label)?.image?.prompt);
    const negative = clean(castEntry(ctx, a.label)?.image?.negativePrompt);
    md.push(`### ${a.label} 사진${a.present ? '' : ' (아직 없음)'}`, '');
    md.push(`저장할 파일: \`${a.file}\``, '');
    if (look) md.push(`확인용 설명: ${look}`, '');
    if (prompt) {
      md.push('이미지 모드에 붙여 넣기', '', '```text', prompt, '```', '');
      if (negative) md.push(`피해야 할 것(네거티브 칸이 있으면): ${negative}`, '');
    } else {
      md.push('영어 프롬프트가 없습니다. cast.json의 image.prompt를 먼저 채우세요(국적·나이·체형·의상·얼굴 특징을 영어로).', '');
    }
  }
  md.push('', '## 2 첫 컷 생성', '');
  md.push(`입력창에서 모델 이름 → **Video**를 선택하고 ${orient}${ratio}으로 설정하세요. 소재(Ingredients)에 카드에 적힌 배우 사진을 추가하고 문장을 붙여 넣으세요. 생성 비용을 확인하고 실행하세요.`, '');
  md.push('## 3 다음 컷으로', '');
  md.push('다음 카드의 배우 사진으로 바꾸고 문장을 붙여 넣으세요. 한국어로 말할 화자는 문장에 적혀 있습니다. 대사가 끝까지 들리는 클립을 고르세요.', '');
  for (const c of cards) {
    md.push(`### ${pad2(c.number)} ${c.title}`, '');
    md.push(`소재: ${c.ingredients.length ? c.ingredients.map((p) => `${p.label} 사진${p.present ? '' : '(준비 필요)'}`).join(', ') : '없음'} · 생성 길이 ${c.length ? `${c.length}초` : `${c.seconds}초(8초 초과, 컷을 나누세요)`}${c.length && c.seconds < c.length ? ` · 편집에 쓸 길이 ${c.seconds}초` : ''}${c.speakers.length ? ` · 말하는 사람 ${c.speakers.join(', ')}` : ''}`, '');
    md.push(`${pad2(c.number)}번 카드 입력 문장`, '', '```text', c.prompt, '```', '');
  }
  md.push('## 4 완성본 저장', '');
  md.push('각 클립에서 더보기 → **Add to Scene**을 누르세요. Scenebuilder에서 카드 번호순으로 놓고, 카드에 적힌 마지막 컷이 끝나는 시점까지 사용하세요. 카드 안의 컷도 표시한 시점에 바뀌는지 재생해 확인하고 장면 전체를 다운로드하세요.');
  // 대사가 있는 컷인데 행동 문장이 말하는 행위를 적은 경우: Flow 문장에서는 뺐으니 action을 보이는 동작으로 고쳐야 한다.
  const speechActions = flattenCuts(board, script, names).filter((x) => x.lines.length && clean(board && x.cut?.action) && SPEECH.test(x.cut.action)).map((x) => x.number);
  return { cards, speechActions, markdown: md.join('\n') + '\n' };
}

/** 경로 B — Higgsfield Short Drama Studio: 올릴 대본, Cast & World 입력표, 초안 확인표. */
export function higgsfieldHandoff(board, script, { names, ctx = {}, sheetExists = () => false, imagesDir = 'images', episode, style } = {}) {
  const allCuts = flattenCuts(board, script, names);
  const cuts = episode === undefined ? allCuts : allCuts.filter(c => c.ep === episode);
  const episodes = [...new Set(cuts.map(c => c.ep))];
  if (episode !== undefined && !episodes.length) throw new Error(`콘티에 ${episode}화 컷이 없습니다.`);
  const title = clean(board?.source) || '작품';
  const sheet = (label) => ({ file: `${imagesDir}/${slug(label)}-sheet.png`, present: sheetExists(`${slug(label)}-sheet.png`) });

  const people = speakersAndPeople(cuts);
  const places = [...new Set(cuts.map((c) => c.sceneId).filter(Boolean))];
  const props = [...new Set(cuts.flatMap((c) => c.props))];
  const artScenes = new Map((ctx?.art?.scenes ?? []).map((s) => [s.id, s]));
  const artProps = new Map((ctx?.art?.props ?? []).map((p) => [p.id, p]));

  const heading = `${title} ${episodes.map(n => n + '화').join('·')}`;
  const cw = [`# ${heading} · Cast & World 입력표`, ''];
  cw.push('**Cast & World | 배우와 장소 정하기** — Characters에 준비한 배우 사진을 올리고 Locations와 Props에서 아래 설정과 참조 이미지를 확인하세요. 서비스에서 얼굴을 정하기로 했다면 얼굴 후보를 선택하세요.', '');
  cw.push('## Characters', '');
  for (const name of people) {
    const c = castEntry(ctx, name);
    const s = sheet(name);
    const look = lookOf(ctx, name);
    cw.push(`### ${name}`, '');
    if (look) cw.push(`- 유지할 모습: ${look}`);
    cw.push(`- 사진: \`${s.file}\`${s.present ? '' : ' (아직 없음 — 아래 프롬프트로 기준 사진 생성)'}`);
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
  block('Locations', places, artScenes, names.scene);
  block('Props', props, artProps, names.prop);

  const ck = [`# ${heading} · 초안 확인표`, ''];
  ck.push('**Episodes | 장면 계획 확인 후 생성** — Plan episode의 표시 비용을 확인하세요. 계획의 화자와 행동을 아래 컷 순서와 대조한 뒤 초안 생성 버튼의 비용을 확인하세요.', '');
  for (const c of cuts) {
    const say = c.lines.map((l) => `${l.speaker} “${l.text}”`).join(' / ');
    ck.push(`- [ ] ${c.ep}화 콘티 컷 ${pad2(c.number)} · ${c.cut.seconds}초 · ${c.title} — ${say ? `${say}, 이 목소리로 끝까지 들리나요?` : '대사 없이 행동만 나오나요?'}`);
  }
  ck.push('', '**Export | 회차 영상 저장** — 모든 클립이 Ready이면 Export → Download ZIP을 선택하세요. 받은 ZIP이나 풀어 둔 폴더 하나를 채팅에 넣으세요. 회차 합본이 없으면 준비된 컷을 콘티와 대조해 잇습니다.');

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
    upload.push('컷별 연출', '시간은 회차 시작 기준이다. 각 컷의 시작 시점에 화면을 전환하고 대사는 앞의 대본 순서대로 말한다.');
    let previousSegment;
    for (const { shot, label } of shotTimeline(cuts.filter(s => s.ep === episode.ep))) {
      upload.push(`[${label}] ${shot.title}`, shot.lines.length ? `화자 순서 · ${shot.lines.map(l => l.speaker).join(' → ')}` : '대사 없음.');
      if (shot.segment !== previousSegment) upload.push(...segmentAudio(shot));
      previousSegment = shot.segment;
      upload.push([shot.action, framingOf(shot.cut)].filter(Boolean).join(' '), ...shotDirections(shot), '');
    }
  }

  const settings = { heading, ratio: board?.aspectRatio || '16:9', style: clean(style || board?.style || board?.visualStyle) };
  return {
    settings, episodes,
    shots: cuts.map(c => ({ episode: c.ep, cut: c.number, title: c.title, seconds: c.cut.seconds,
      referenceCut: c.cut.referenceCut, action: c.action, lines: c.lines })),
    images: [...people, ...places.map(names.scene), ...props.map(names.prop)].map(label => sheet(label).file),
    script: [...upload, ...continuityNotes(cuts, names, ctx)].join('\n').trimEnd() + '\n',
    common: commonSheet(board, allCuts, { names, ctx }),
    guide: higgsfieldGuide(settings),
    castWorld: cw.join('\n').trim() + '\n',
    checklist: ck.join('\n') + '\n',
    used: { characters: people, locations: places.map(names.scene), props: props.map(names.prop) },
    cuts: cuts.length,
  };
}

export function higgsfieldDestination(upload) {
  return upload ? `${INPUT_GUIDE.higgsfield}에 ${upload} 파일을 첨부하세요.` : INPUT_GUIDE.higgsfield;
}

export function higgsfieldGuide({ heading, ratio, style }, { upload = 'script.txt', current = 'script.txt', other = 'script.txt',
  castWorld = 'cast-world.md', checklist = 'checklist.md' } = {}) {
  const link = name => `[${name.replace(/[\\\[\]]/g, '\\$&')}](<${encodeURIComponent(name)}>)`;
  const guide = [`# ${heading} · Higgsfield 회차 제작`, '', higgsfieldDestination(upload), ''];
  guide.push(upload ? `1. **대본 첨부** · ${link(upload)}의 파일명이 화면에 보이는지 확인하세요. 입력만 요청했으면 여기서 마칩니다.`
    : `1. **대본 선택** · 기존 ${link(other)}와 현재 콘티에서 만든 ${link(current)}를 비교해 사용할 대본을 알려 주세요.`);
  guide.push(`2. **대본 분석** · 화면 비율은 ${ratio}, 스타일은 ${style || '작품에서 정한 스타일'}입니다. Analyze script의 표시 비용을 확인한 뒤 분석하세요.`);
  guide.push(`3. **배역과 장소** · ${link(castWorld)}와 Cast & World를 대조하세요. 참조 시트를 준비할 때 표시 비용을 확인하고 준비가 끝나면 Continue to episodes를 누르세요.`);
  guide.push(`4. **회차 계획과 생성** · Plan episode의 비용을 먼저 확인하세요. 계획을 ${link(checklist)}와 대조한 다음 초안의 화질과 생성 비용을 확인하세요. 고칠 컷은 History에서 기존 결과와 재생성 비용을 확인하세요.`);
  guide.push('5. **내보내기** · 모든 클립이 Ready이면 Export → Download ZIP을 선택하고 받은 ZIP이나 풀어 둔 폴더 하나를 채팅에 넣으세요.');
  guide.push('', '중단했으면 같은 계정의 My projects에서 기존 작품과 마지막 확인 단계를 찾으세요. 직접 수정한 대본과 확인표는 같은 폴더에 보존됩니다.');
  if (castWorld !== 'cast-world.md') guide.push(`기존 배역 메모 · ${link('cast-world.md')}`);
  if (checklist !== 'checklist.md') guide.push(`기존 컷별 확인 기록 · ${link('checklist.md')}`);
  return guide.join('\n') + '\n';
}

/** 두 경로의 파일 목록(경로는 dir 기준). */
export function handoffFiles(board, script, opts = {}) {
  const dir = opts.dir && opts.dir !== '.' ? `${opts.dir}/` : '';
  const flow = flowHandoff(board, script, opts);
  const hf = higgsfieldHandoff(board, script, opts);
  return {
    flow,
    higgsfield: hf,
    files: [
      { path: `${dir}대본과-콘티.txt`, content: hf.common },
      { path: `${dir}flow/flow.md`, content: flow.markdown },
      { path: `${dir}flow/flow-manifest.json`, content: JSON.stringify(flow.cards, null, 2) + '\n' },
      { path: `${dir}higgsfield/README.md`, content: hf.guide },
      { path: `${dir}higgsfield/script.txt`, content: hf.script },
      { path: `${dir}higgsfield/cast-world.md`, content: hf.castWorld },
      { path: `${dir}higgsfield/checklist.md`, content: hf.checklist },
    ],
  };
}
