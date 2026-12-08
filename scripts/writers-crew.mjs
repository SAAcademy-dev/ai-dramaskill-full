import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readJson, readText, requestField, sha256 } from './project-files.mjs';

export function sourceCrew(project) {
  const request = join(project, '제작요청.md');
  const type = existsSync(request) ? requestField(readText(request), '원문 유형') : undefined;
  const inputs = ['source.txt'];
  if (existsSync(join(project, 'reference.json'))) inputs.push('reference.json');
  const revision = sha256(JSON.stringify([type, ...inputs.map(file => readText(join(project, file)))])).slice(0, 16);
  return nextCrewTask(project, `작가실/원문-${revision}`, inputs);
}

export function crewTask(role, inputs, outputs, questions = {}) {
  return {
    role, fork_turns: 'none', model: 'gpt-6.2-sol', reasoning_effort: 'low',
    instructions: `skills/korean-writers-room/roles/${role}.md`,
    inputs, outputs, questions,
  };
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
      task: crewTask('writer', [...writer, story, writerQuestion], [story]) };
  }
  if (!designText.trim()) {
    return { state: '감독 설계', next: '감독에게 장면별 감정과 샷, 화면·소리 규칙을 설계하도록 맡기세요.',
      task: crewTask('director', director, [design], { writer: writerQuestion }) };
  }
  const buildFolder = `${designFolder}/구현-${revision(designText)}`;
  const directorQuestion = `${buildFolder}/감독에게.md`;
  if (content(directorQuestion).trim()) {
    return { state: '감독 재검토', next: '감독에게 해당 샷과 충돌한 지시를 전달해 연출설계를 갱신하세요.',
      task: crewTask('director', [...director, design, directorQuestion], [design], { writer: writerQuestion }) };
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
    return { state: '대사 대조 필요', next: '구현 담당이 소설의 화자와 대사를 원문 순서대로 복원해야 합니다.', task };
  }
  return { state: '제작 전 검수', next: '첫 프레임, 정보 순서, 출연자, 카메라와 소리를 클립표와 대조하세요.',
    files: { story, design, upload, clips } };
}
