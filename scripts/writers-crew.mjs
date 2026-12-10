import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileSha256, readJson, readText, requestField, sha256 } from './project-files.mjs';

const adaptationTypes = ['소재', '소설', '줄거리'];
// 대사가 아닌 설정·메모 줄이다. 화자 표기처럼 보여도 대사 대조와 판본 계산에서 뺀다.
const memoLabel = /^(?:상황|전체 ?상황|설정|줄거리|시놉시스|요약|메모|참고|비고|노트|설명|작가 메모|구현 메모|이름|나이|직업|성격|외모|의상|인물|등장인물|배경|장소|시간|장면|소품|지문|행동|제목|로그라인|주제|분량|톤|카메라|소리|S#\s*\d*)$/u;
const speakerLine = /^\s*(?:[-*]\s*)?\**([^:：\r\n]{1,30}?)\**\s*[:：](?!\/\/)\s*(\S.*?)\s*$/u;
const quotedLine = /^\s*([\p{L}\d ]{1,20}?)\s*[“"「].+[”"」]\s*$/u;

export const normalizeText = text => String(text ?? '').normalize('NFC').replace(/\r\n?/g, '\n')
  .split('\n').map(line => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

// 화자 줄은 `화자: 대사`로 맞추고 메모 줄은 따로 돌려준다.
export function dialogueLines(text) {
  const lines = [];
  const memos = [];
  for (const raw of normalizeText(text).split('\n')) {
    const match = raw.match(speakerLine);
    if (!match) continue;
    const speaker = match[1].trim();
    if (memoLabel.test(speaker)) memos.push(raw.trim());
    else lines.push(`${speaker}: ${match[2]}`);
  }
  return { lines, memos };
}

// 원문을 장면 제목으로 나누고 장면마다 대사를 모은다. 제목이 없으면 원문 전체를 한 장면으로 본다.
const sceneHeading = /^\s*(?:#{1,6}\s*)?(?:S\s*#?\s*\d+\b|씬\s*\d+|장면\s*\d+|상황\s*\.?\s*\d+|첫\s*장면\s*[:：.]|제?\s*\d+\s*(?:장|씬|장면)\b|\d{1,2}[.)]?\s+\S)/u;
export function sceneList(text) {
  const scenes = [];
  let current;
  let memo = false;
  for (const raw of normalizeText(text).split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    // 정리한 대본의 `## 메모` 아래(인물 설정 등)는 대사로 보지 않는다.
    if (/^#{1,6}\s*(?:메모|설정|캐릭터|등장인물)\s*$/.test(line)) { memo = true; continue; }
    if (sceneHeading.test(line)) {
      memo = false;
      current = { title: line.replace(/^#{1,6}\s*/, ''), lines: [] };
      scenes.push(current);
      continue;
    }
    if (memo) continue;
    const spoken = line.match(speakerLine);
    const quoted = !spoken && line.match(quotedLine);
    if (spoken && memoLabel.test(spoken[1].trim())) continue;
    if (!spoken && !quoted) continue;
    if (!current) scenes.push(current = { title: '장면 1', lines: [], preamble: true });
    current.lines.push(spoken ? `${spoken[1].trim()}: ${spoken[2]}` : line);
  }
  // 장면 제목이 따로 있으면 첫 제목 앞의 줄(인물 설정·전체 상황)은 장면으로 세지 않는다.
  const titled = scenes.filter(scene => !scene.preamble);
  return (titled.length ? titled : scenes).map(({ title, lines }) => ({ title, lines }));
}

// 내용과 무관한 줄바꿈·공백·화자 표기·메모 줄 차이는 같은 판본으로 본다.
export function normalizeStory(text) {
  return normalizeText(normalizeText(text).split('\n').flatMap(raw => {
    const match = raw.match(speakerLine);
    if (!match) return [raw];
    const speaker = match[1].trim();
    return memoLabel.test(speaker) ? [] : [`${speaker}: ${match[2]}`];
  }).join('\n'));
}

export const sourceType = request => requestField(request, '원문 유형') ?? requestField(request, '원문 상태');

const crewOff = /^(?:사용 ?안 ?함|안 ?함|없음|생략|아니오|아니요|no|off)$/i;
// `역할 분담: 사용 안 함`이면 하위 세션 없이 상위 세션이 바로 만든다.
export function crewDisabled(request) {
  const value = requestField(request, '역할 분담');
  return Boolean(value) && crewOff.test(value);
}

// `역할 분담: 사용`처럼 직접 적으면 확정 대본도 업로드 대본·클립표까지 만드는 전체 역할 분담을 쓴다.
export function crewRequested(request) {
  const value = requestField(request, '역할 분담');
  return Boolean(value) && !crewOff.test(value);
}

// 확정 대본: 대사가 이미 정해진 원문. 기본은 가벼운 역할 분담(confirmedCrew)으로 처리한다.
export function confirmedScript(project, request = '') {
  if (crewRequested(request)) return false;
  const type = sourceType(request);
  if (type) return !adaptationTypes.includes(type) && /대본/.test(type);
  const source = join(project, 'source.txt');
  if (!existsSync(source)) return false;
  const text = readText(source);
  const quoted = normalizeText(text).split('\n').filter(line => quotedLine.test(line)).length;
  return dialogueLines(text).lines.length + quoted >= 2;
}

// 새 판본 경로가 아직 없고 예전 계산의 경로에 작업이 있으면 그 경로를 계속 쓴다.
function stableFolder(project, prefix, values, legacyValues) {
  const id = values => sha256(JSON.stringify(values)).slice(0, 16);
  const folder = `${prefix}${id(values)}`;
  if (!legacyValues || existsSync(join(project, folder))) return folder;
  const legacy = `${prefix}${id(legacyValues)}`;
  return legacy !== folder && existsSync(join(project, legacy)) ? legacy : folder;
}

export function sourceCrew(project) {
  const request = join(project, '제작요청.md');
  const type = existsSync(request) ? requestField(readText(request), '원문 유형') : undefined;
  const inputs = ['source.txt'];
  if (existsSync(join(project, 'reference.json'))) inputs.push('reference.json');
  const texts = inputs.map(file => readText(join(project, file)));
  // 원문 유형은 각색 여부만 판본에 넣는다. 제작요청 기록만 바뀌면 같은 경로에서 이어간다.
  const folder = stableFolder(project, '작가실/원문-', [adaptationTypes.includes(type), ...texts.map(normalizeText)], [type, ...texts]);
  return nextCrewTask(project, folder, inputs);
}

export function crewTask(role, inputs, outputs, questions = {}, light = false) {
  const instructions = `skills/korean-writers-room/roles/${light ? 'confirmed/' : ''}${role}.md`;
  const document = readText(new URL('../' + instructions, import.meta.url));
  const section = document.split(/^## 인계 전 검토사항\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  const reviewChecklist = [...section.matchAll(/^- (.+)$/gm)].map(match => match[1].trim()).filter(Boolean);
  if (!reviewChecklist.length) throw new Error(`${instructions}의 인계 전 검토사항 목록을 확인하세요.`);
  return {
    role, fork_turns: 'none', model: 'gpt-6.2-sol', reasoning_effort: 'low', claudeAgent: `ai-drama-kit:drama-${role}`,
    instructions, reviewChecklist, ...(light && { mode: '확정 대본' }),
    inputs, outputs, questions,
    ...(role === 'builder' && { optionalOutputs: ['배역음성.json'] }),
  };
}

export const lightFolder = '작가실/확정대본';
const setupFiles = ['outline.json', 'cast.json', 'art.json'];

/**
 * 확정 대본의 가벼운 역할 분담. 작가(형식 정리) → 감독(장면·배역·장소·소품 요점) → 구현(outline·cast·art와 장면 요약)을
 * 각각 한 번만 맡긴다. 경로는 고정이고 판본 해시를 쓰지 않으므로 원문 표기·제작요청 기록이 바뀌어도 다시 맡기지 않는다.
 * 형식 문제와 검토 의견은 warnings로만 남기고 다른 역할로 되돌려 보내지 않는다.
 */
export function confirmedCrew(project) {
  const text = file => existsSync(join(project, file)) ? readText(join(project, file)) : '';
  const file = name => `${lightFolder}/${name}`;
  const script = file('대본.md'), notes = file('연출요점.md'), summary = file('장면요약.md'), opinion = file('작가의견.md');
  const warnings = [];
  const withWarnings = step => warnings.length ? { ...step, warnings } : step;
  if (!text(script).trim()) {
    return { state: '작가 정리', next: '작가에게 확정 대본의 형식만 정리하도록 맡기세요.',
      task: { ...crewTask('writer', ['source.txt'], [script], {}, true), optionalOutputs: [opinion] } };
  }
  const opinions = text(opinion).split('\n').map(line => line.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
  warnings.push(...opinions.slice(0, 5).map(line => `작가 의견 · ${line}`));
  const { lines, memos } = dialogueLines(text('source.txt'));
  if (JSON.stringify(lines) !== JSON.stringify(dialogueLines(text(script)).lines)) {
    warnings.push(`${script}의 대사가 source.txt와 다릅니다. 장면 목록과 컷은 source.txt의 대사를 기준으로 합니다.`);
  }
  if (memos.length) warnings.push(`source.txt의 메모 줄 ${memos.length}개는 대사 대조에서 제외했습니다.`);
  if (!text(notes).trim()) {
    return withWarnings({ state: '감독 요점', next: '감독에게 장면 목록·배역·장소·소품과 연출 요점을 정리하도록 맡기세요.',
      task: crewTask('director', [script], [notes], {}, true) });
  }
  if (!text(summary).trim() && !setupFiles.every(name => text(name).trim())) {
    return withWarnings({ state: '구현 자료 작성', next: '구현 담당에게 outline·cast·art와 장면 요약을 맡기세요.',
      task: crewTask('builder', [script, notes], [...setupFiles, summary], {}, true) });
  }
  return withWarnings({ state: '역할 분담 완료', next: '구현 담당이 만든 자료로 남은 단계를 이어 가세요.', files: { script, notes, summary } });
}

const followupRoles = new Map([['작가', 'writer'], ['감독', 'director'], ['구현', 'builder']]);
const roleLabels = { writer: '작가', director: '감독', builder: '구현 담당' };

function followupFiles(project, request) {
  const value = requestField(request, '재검토 파일');
  if (!value) return [];
  const root = realpathSync(project);
  return [...new Set(value.split(/[,，]/).map(entry => {
    const file = entry.trim();
    const path = join(root, file);
    if (!file || isAbsolute(file) || !existsSync(path) || !statSync(path).isFile()) {
      throw new Error(`재검토 파일에 작품 폴더 안의 실제 파일 상대 경로를 적으세요. ${file}`);
    }
    const target = relative(root, realpathSync(path));
    if (isAbsolute(target) || target === '..' || target.startsWith('..' + sep)) {
      throw new Error(`재검토 파일은 작품 폴더 안에 있어야 합니다. ${file}`);
    }
    return target.split(sep).join('/');
  }))];
}

export function productionFollowup(project, request, approvedFiles) {
  const requested = requestField(request, '담당 재검토');
  if (requested === undefined) return;
  const roles = requested.split(/[,，]/).map(name => followupRoles.get(name.trim()));
  if (roles.some(role => !role) || new Set(roles).size !== roles.length) {
    throw new Error('제작요청.md의 담당 재검토에 작가, 감독, 구현 중 필요한 역할을 중복 없이 쉼표로 적으세요.');
  }
  const scope = requestField(request, '재검토 범위');
  if (!scope) throw new Error('제작요청.md의 재검토 범위에 대상 회차·컷과 확인할 내용을 적으세요.');

  // 확정 원문과 명시적으로 선택한 대조 파일만 판본에 넣는다.
  const source = join(project, 'source.txt');
  const sourceHash = existsSync(source) ? fileSha256(source) : null;
  const selected = followupFiles(project, request);
  const media = selected.map(file => [file, fileSha256(join(project, file))]);
  const id = sha256(JSON.stringify([roles, scope, sourceHash, media])).slice(0, 16);
  const folder = `작가실/후속-${id}`;
  const files = [];
  const digests = [];
  const followup = { id, roles, scope, files };
  for (const role of roles) {
    const suffix = digests.length ? '-' + sha256(JSON.stringify(digests)).slice(0, 16) : '';
    const output = `${folder}/${role}${suffix}.md`;
    const report = existsSync(join(project, output)) ? readText(join(project, output)) : '';
    if (report.trim()) {
      const [heading, ...body] = report.split(/\r?\n/);
      const verdict = heading.match(/^판정:\s*(확인|수정 필요|미확인)\s*$/)?.[1] ?? '판정 형식 확인';
      const waiting = verdict === '확인' && !body.join('\n').trim() ? '검토 근거 확인' : verdict;
      if (waiting !== '확인') {
        const next = `${roleLabels[role]}의 검토 기록 ${output}을 확인하고, 필요한 수정이나 확인 뒤 같은 담당자에게 다시 맡기세요.`;
        return { state: '담당 재검토 대기', next, followup: { ...followup, waiting: { role, file: output, verdict: waiting } } };
      }
      files.push(output);
      digests.push(sha256(report));
      continue;
    }
    const approved = approvedFiles() ?? {};
    const material = ['제작요청.md', 'source.txt', 'script.json', '촬영대본.md', approved.story];
    if (role !== 'writer') {
      material.push('staging.json', 'storyboard.json', '촬영콘티.md', approved.design, 'final.mp4', '배역음성.json');
    }
    if (role === 'builder') {
      material.push(approved.upload, approved.clips, 'production/higgsfield/handoff.json');
    }
    const inputs = [...new Set([...material, ...selected, ...files])].filter(file => file && existsSync(join(project, file)));
    const next = `${roleLabels[role]}에게 재검토 범위를 맡기고 검토 기록을 확인하세요.`;
    return { state: '담당 재검토', next, followup,
      task: { ...crewTask(role, inputs, [output]), dispatch: 'followup_task', scope } };
  }
  return { followup };
}

// 화면 관찰은 담당자가 한다. 파일이 달라지면 이전 대조 기록을 재사용하지 않는다.
export function reviewStudio(project, files) {
  const version = sha256(JSON.stringify(Object.values(files).map(file => readText(join(project, file)))));
  const file = `${dirname(files.upload)}/Studio대조.json`;
  const record = join(project, file);
  const pending = { state: 'Studio 대조 대기', next: '현재 클립표와 Studio 화면을 대조해 기록하세요.', version, file, files };
  if (!existsSync(record)) return pending;
  const data = readJson(record);
  if (data?.version !== version) return pending;
  const issues = [];
  for (const key of ['faces', 'wardrobe', 'locations', 'props']) {
    if (data.assets?.[key] !== true) issues.push(`Cast & World · ${key} 확인 필요`);
  }
  const fields = ['shots', 'cast', 'moves', 'sounds'];
  for (const key of ['expected', 'actual']) {
    const rows = data[key];
    if (!Array.isArray(rows) || !rows.length) throw new Error(`Studio대조.json의 ${key}에 클립을 기록하세요.`);
    const seen = new Set();
    for (const [i, row] of rows.entries()) {
      for (const field of fields) {
        if (!Array.isArray(row?.[field]) || row[field].some(x => typeof x !== 'string' || !x.trim())) {
          throw new Error(`${key} ${i + 1}번 클립의 ${field}에 문자열 목록을 적으세요.`);
        }
      }
      if (!row.shots.length) throw new Error(`${key} ${i + 1}번 클립에 샷 번호를 적으세요.`);
      for (const id of row.shots) {
        if (seen.has(id)) issues.push(`${key} · ${id} 샷 중복`);
        seen.add(id);
      }
    }
  }
  if (data.expected.length !== data.actual.length) issues.push('계획과 실제 클립 수가 다릅니다.');
  for (const [i, expected] of data.expected.entries()) {
    const actual = data.actual[i];
    if (!actual) continue;
    if (actual.firstFrameMatches !== true) issues.push(`${i + 1}번 클립 · 첫 화면 불일치 또는 미확인`);
    for (const field of fields) {
      const values = row => field === 'cast' ? [...row.cast].sort() : row[field];
      if (JSON.stringify(values(expected)) !== JSON.stringify(values(actual))) {
        issues.push(`${i + 1}번 클립 · ${field} 불일치`);
      }
    }
  }
  if (issues.length) return { ...pending, state: 'Studio 수정 필요', issues, next: '불일치 항목을 수정하고 실제 화면을 다시 대조하세요.' };
  return { ...pending, state: 'Studio 계획 대조 완료', next: '대상 클립의 접수 이력과 승인된 생성 범위를 확인하세요.' };
}

// 상위 세션이 한 번에 한 역할만 호출한다. 앞 단계가 바뀌면 새 경로에서 이어간다.
export function nextCrewTask(project, folder, writer = ['작가실/선택.json', '작가실/이야깃줄.md']) {
  const content = file => existsSync(join(project, file)) ? readText(join(project, file)) : '';
  const story = `${folder}/소설.md`;
  const storyText = content(story);
  if (!storyText.trim()) {
    return { state: '작가 집필', next: '작가에게 승인된 이야기를 소설로 완성하도록 맡기세요.',
      task: crewTask('writer', writer, [story]) };
  }
  const conditions = '작가실/연출조건.md';
  const constraints = content(conditions);
  const designFolder = stableFolder(project, `${folder}/감독-`, [normalizeStory(storyText), normalizeText(constraints)], [storyText, constraints]);
  const design = `${designFolder}/연출설계.md`;
  const designText = content(design);
  const director = constraints.trim() ? [story, conditions] : [story];
  const writerQuestion = `${designFolder}/작가에게.md`;
  if (content(writerQuestion).trim()) {
    return { state: '작가 재검토', next: '작가에게 질문을 돌려보내고 확정된 사건과 대사를 대조하세요.',
      task: { ...crewTask('writer', [...writer, story, writerQuestion], [story]), dispatch: 'followup_task' } };
  }
  if (!designText.trim()) {
    return { state: '감독 설계', next: '감독에게 장면별 감정과 샷, 화면·소리 규칙을 설계하도록 맡기세요.',
      task: crewTask('director', director, [design], { writer: writerQuestion }) };
  }
  const buildFolder = stableFolder(project, `${designFolder}/구현-`, [normalizeText(designText)], designText);
  const directorQuestion = `${buildFolder}/감독에게.md`;
  if (content(directorQuestion).trim()) {
    return { state: '감독 재검토', next: '감독에게 해당 샷과 충돌한 지시를 전달해 연출설계를 갱신하세요.',
      task: { ...crewTask('director', [...director, design, directorQuestion], [design], { writer: writerQuestion }),
        dispatch: 'followup_task' } };
  }
  const upload = `${buildFolder}/업로드대본.txt`;
  const clips = `${buildFolder}/클립표.md`;
  const uploadText = content(upload);
  const { lines, memos } = dialogueLines(storyText);
  // 메모 줄은 작가에게 되돌리지 않고 경고로 남긴다.
  const warnings = memos.length ? [`${story}의 메모 줄 ${memos.length}개(${memos.slice(0, 3).join(' / ')})는 대사 대조에서 제외했습니다.`] : [];
  const withWarnings = step => warnings.length ? { ...step, warnings } : step;
  const task = crewTask('builder', [...director, design], [upload, clips], { director: directorQuestion });
  if (!uploadText.trim() || !content(clips).trim()) {
    return withWarnings({ state: '구현 자료 작성', next: '구현 담당에게 업로드 대본과 클립표를 맡기세요.', task });
  }
  if (JSON.stringify(lines) !== JSON.stringify(dialogueLines(uploadText).lines)) {
    return withWarnings({ state: '대사 대조 필요', next: '구현 담당이 소설의 화자와 대사를 원문 순서대로 복원해야 합니다.',
      task: { ...task, dispatch: 'followup_task' } });
  }
  return withWarnings({ state: '제작 전 검수', next: '첫 프레임, 정보 순서, 출연자, 카메라와 소리를 클립표와 대조하세요.',
    files: { story, design, upload, clips } });
}
