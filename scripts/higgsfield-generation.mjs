import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inbox, projectFile } from './higgsfield-media.mjs';
import { readJson, sha256 } from './project-files.mjs';
import { serviceProjectUrl } from './service-receipt.mjs';

const episodeSubmitted = new Set(['submitted', 'ready', 'exported']);

export function higgsfieldProjectUrl(value) {
  const address = serviceProjectUrl(value, 'higgsfield');
  if (!address) return null;
  const url = new URL(address);
  // 보기 탭과 추적 매개변수만 제거한다. 쿼리나 해시 경로에 실제 작품 ID가 있으면 보존한다.
  for (const key of [...url.searchParams.keys()]) {
    if (/^(?:view|tab|utm_.+|gclid|fbclid)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  if (!/^#(?:[!/]|.*(?:project|id)=)/i.test(url.hash)) url.hash = '';
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.href;
}

// 컷 접수·제출 시도는 같은 서비스 프로젝트와 회차에서 판본이 바뀌어도 보존한다.
function historyFolder(project, unit, projectUrl) {
  if (!/^E\d+$/.test(unit) || !projectUrl) throw new Error('생성할 작품 주소와 회차를 확인하세요.');
  return projectFile(project, inbox + '/generation/' + unit + '-' + sha256(projectUrl).slice(0, 24));
}

function readHistory(folder) {
  const revision = existsSync(folder) ? Math.max(0, ...readdirSync(folder).filter(n => /^\d+\.json$/.test(n)).map(n => Number.parseInt(n, 10))) : 0;
  const data = revision ? readJson(join(folder, revision + '.json')) : { submitted: {}, claims: {}, episodeSubmitted: false };
  return { revision, data };
}

// 완전히 쓴 파일 하나를 다음 번호에 게시한다. 두 프로세스가 같은 컷 또는 회차를 동시에 선택해도 한쪽만 성공한다.
function appendHistory(folder, revision, data) {
  mkdirSync(folder, { recursive: true });
  const tmp = join(folder, randomUUID() + '.tmp');
  writeFileSync(tmp, JSON.stringify(data) + '\n', { flag: 'wx', flush: true });
  try {
    linkSync(tmp, join(folder, (revision + 1) + '.json'));
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally { unlinkSync(tmp); }
}

function receiptCuts(receipt, cuts) {
  const rows = new Map();
  if (!Array.isArray(receipt.cuts)) return rows;
  for (const row of receipt.cuts) {
    // 번호 없는 접수는 어느 카드의 요청인지 알 수 없다.
    if (!row || !cuts.includes(row.cut)) return new Map();
    if (rows.has(row.cut) || ['unit', 'version'].some(k => row[k] !== undefined && row[k] !== receipt[k])
        || row.projectUrl !== undefined && higgsfieldProjectUrl(row.projectUrl) !== receipt.projectUrl
        || row.episode !== undefined && row.episode !== Number(receipt.unit.slice(1))) {
      rows.set(row.cut, null);
      continue;
    }
    rows.set(row.cut, row);
  }
  return rows;
}

function jobEvidence(row, projectUrl) {
  if (!row || !['studio', 'cli', 'kling'].includes(row.provider ?? 'studio')) return null;
  const text = typeof row.requestId === 'string' && row.requestId.trim();
  const requestId = text && !/^(?:unknown|unverified|pending|n\/a|none|미확인|확인 중|대기|없음)$/i.test(text) && text;
  const url = serviceProjectUrl(row.resultUrl, 'higgsfield');
  const resultUrl = url && higgsfieldProjectUrl(url) !== projectUrl && url;
  if (!requestId && !resultUrl) return null;
  return { provider: row.provider ?? 'studio', ...(requestId && { requestId }), ...(resultUrl && { resultUrl }) };
}

function observe(folder, receipt, rows, returned) {
  for (;;) {
    const { revision, data } = readHistory(folder);
    let changed = false;
    if (episodeSubmitted.has(receipt.lastStage) && !data.episodeSubmitted) {
      data.episodeSubmitted = true;
      changed = true;
    }
    for (const [cut, row] of rows) {
      const evidence = jobEvidence(row, receipt.projectUrl);
      if (evidence && !data.submitted[cut]) {
        data.submitted[cut] = evidence;
        changed = true;
      }
    }
    for (const cut of returned) {
      if (!data.submitted[cut]) {
        data.submitted[cut] = { received: true };
        changed = true;
      }
    }
    if (!changed) return { revision, data };
    if (appendHistory(folder, revision, data)) return { revision: revision + 1, data };
  }
}

export function higgsfieldGeneration(project, { receipt, cuts, resolution, confirmedCuts = [], localCuts = [] }) {
  const folder = historyFolder(project, receipt.unit, receipt.projectUrl);
  const rows = receiptCuts(receipt, cuts);
  const { revision, data } = observe(folder, receipt, rows, confirmedCuts);
  const eligibleCuts = [], submittedCuts = [], unknownCuts = [], claims = [];
  const readyJobs = {};
  for (const cut of cuts) {
    const row = rows.get(cut);
    const evidence = jobEvidence(row, receipt.projectUrl);
    if (evidence && ['ready', 'completed'].includes(row.status)) readyJobs[cut] = evidence.requestId || evidence.resultUrl;
    const claim = data.claims[cut];
    if (data.episodeSubmitted || data.submitted[cut]) {
      submittedCuts.push(cut);
      if (!data.episodeSubmitted && !evidence && !data.submitted[cut]?.received) unknownCuts.push(cut);
    } else if (localCuts.includes(cut)) {
      // 번호만 보이는 파일은 이번 확인에서만 보류한다. 빈 파일이나 다른 작품의 영상일 수 있다.
      unknownCuts.push(cut);
    } else if (row?.status === 'unsubmitted' && [undefined, 'studio'].includes(row.provider) && row.requestId === undefined && row.resultUrl === undefined
        && (!claim || row.clearedClaim === claim.id)) {
      eligibleCuts.push(cut);
    } else {
      unknownCuts.push(cut);
      if (claim) claims.push({ cut, id: claim.id });
    }
  }
  const all = cuts.length > 0 && eligibleCuts.length === cuts.length && receipt.lastStage === 'planned';
  const mode = all ? 'all' : eligibleCuts.length ? 'remaining' : unknownCuts.length ? 'verify' : 'wait';
  const next = {
    all: `Episodes → Plan episode에서 콘티 순서·배역·대사와 화면 비율, ${resolution}, 표시 크레딧을 확인하고 이 회차의 Generate all을 한 번 실행하세요.`,
    remaining: `기존 프로젝트에서 미접수로 확인한 ${eligibleCuts.join(', ')}번 컷만 ${resolution}로 생성하세요. 각 컷의 크레딧과 작업 ID를 확인하세요.`,
    verify: `기존 프로젝트의 Episodes와 사용한 Kling·CLI 작업 내역을 열어 ${unknownCuts.join(', ')}번 컷의 접수 여부를 대조하세요.`,
    wait: '기존 요청의 생성 상태를 확인하고 준비된 회차 영상이나 컷을 받으세요.',
  }[mode];
  return { mode, resolution, eligibleCuts, submittedCuts, unknownCuts, localCuts, claims, readyJobs, revision, projectUrl: receipt.projectUrl, next };
}

// CLI는 제작 진입점에서 원문·콘티·프로젝트·판본·이미 수신한 파일을 다시 대조한 다음 선점한다.
function claim(project, target, version, projectUrl) {
  const producer = fileURLToPath(new URL('./produce.mjs', import.meta.url));
  const step = JSON.parse(execFileSync(process.execPath, [producer, project, '--browser-input'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 }));
  const generation = step.generation;
  const unit = step.receiptExpected?.unit;
  if (!version || version !== step.receiptExpected?.version || !generation?.eligibleCuts.length
      || generation.projectUrl !== higgsfieldProjectUrl(projectUrl)) {
    throw new Error('현재 회차의 판본과 미접수 컷을 다시 확인하세요.');
  }
  const all = target === 'all';
  const cuts = all ? generation.eligibleCuts : [Number(target)];
  if (all ? generation.mode !== 'all' : !/^[1-9]\d*$/.test(target) || !generation.eligibleCuts.includes(cuts[0])) {
    throw new Error('선택한 범위에 확인된 미접수 컷만 포함해야 합니다.');
  }
  const folder = historyFolder(project, unit, generation.projectUrl);
  const { revision, data } = readHistory(folder);
  if (revision !== generation.revision) throw new Error('다른 제출 기록이 추가되었습니다. 현재 컷 상태를 다시 확인하세요.');
  const id = randomUUID();
  for (const cut of cuts) data.claims[cut] = { id, version };
  if (!appendHistory(folder, revision, data)) throw new Error('다른 제출이 먼저 기록되었습니다. 기존 접수 상태를 확인하세요.');
  return { id, unit, version, projectUrl: generation.projectUrl, resolution: generation.resolution, cuts };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [project, command, target, version, projectUrl] = process.argv.slice(2);
    if (!project || command !== 'claim' || !target || !version || !projectUrl) {
      throw new Error('사용법: node scripts/higgsfield-generation.mjs "<작품 폴더>" claim all|컷번호 판본ID "<프로젝트 URL>"');
    }
    console.log(JSON.stringify(claim(resolve(project), target, version, projectUrl)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
