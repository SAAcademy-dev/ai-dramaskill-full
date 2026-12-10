import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileSha256, readJson, readText, requestField, sha256 } from './project-files.mjs';

export function sourceCrew(project) {
  const request = join(project, '제작요청.md');
  const type = existsSync(request) ? requestField(readText(request), '원문 유형') : undefined;
  const inputs = ['source.txt'];
  if (existsSync(join(project, 'reference.json'))) inputs.push('reference.json');
  const revision = sha256(JSON.stringify([type, ...inputs.map(file => readText(join(project, file)))])).slice(0, 16);
  return nextCrewTask(project, `작가실/원문-${revision}`, inputs);
}

export function crewTask(role, inputs, outputs, questions = {}) {
  const instructions = `skills/korean-writers-room/roles/${role}.md`;
  const document = readText(new URL('../' + instructions, import.meta.url));
  const section = document.split(/^## 인계 전 검토사항\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  const reviewChecklist = [...section.matchAll(/^- (.+)$/gm)].map(match => match[1].trim()).filter(Boolean);
  if (!reviewChecklist.length) throw new Error(`${instructions}의 인계 전 검토사항 목록을 확인하세요.`);
  return {
    role, fork_turns: 'none', model: 'gpt-6.2-sol', reasoning_effort: 'low', claudeAgent: `ai-drama-kit:drama-${role}`,
    instructions, reviewChecklist,
    inputs, outputs, questions,
    ...(role === 'builder' && { optionalOutputs: ['배역음성.json'] }),
  };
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
  const revision = values => sha256(JSON.stringify(values)).slice(0, 16);
  const story = `${folder}/소설.md`;
  const storyText = content(story);
  if (!storyText.trim()) {
    return { state: '작가 집필', next: '작가에게 승인된 이야기를 소설로 완성하도록 맡기세요.',
      task: crewTask('writer', writer, [story]) };
  }
  const conditions = '작가실/연출조건.md';
  const constraints = content(conditions);
  const designFolder = `${folder}/감독-${revision([storyText, constraints])}`;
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
  const buildFolder = `${designFolder}/구현-${revision(designText)}`;
  const directorQuestion = `${buildFolder}/감독에게.md`;
  if (content(directorQuestion).trim()) {
    return { state: '감독 재검토', next: '감독에게 해당 샷과 충돌한 지시를 전달해 연출설계를 갱신하세요.',
      task: { ...crewTask('director', [...director, design, directorQuestion], [design], { writer: writerQuestion }),
        dispatch: 'followup_task' } };
  }
  const upload = `${buildFolder}/업로드대본.txt`;
  const clips = `${buildFolder}/클립표.md`;
  const uploadText = content(upload);
  const dialogue = text => text.split(/\r?\n/).filter(line => /^[^:\r\n]+: /.test(line));
  const lines = dialogue(storyText);
  const task = crewTask('builder', [...director, design], [upload, clips], { director: directorQuestion });
  if (!uploadText.trim() || !content(clips).trim()) {
    return { state: '구현 자료 작성', next: '구현 담당에게 업로드 대본과 클립표를 맡기세요.', task };
  }
  if (JSON.stringify(lines) !== JSON.stringify(dialogue(uploadText))) {
    return { state: '대사 대조 필요', next: '구현 담당이 소설의 화자와 대사를 원문 순서대로 복원해야 합니다.',
      task: { ...task, dispatch: 'followup_task' } };
  }
  return { state: '제작 전 검수', next: '첫 프레임, 정보 순서, 출연자, 카메라와 소리를 클립표와 대조하세요.',
    files: { story, design, upload, clips } };
}
