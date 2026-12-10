import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cutInput } from './higgsfield-cut-input.mjs';
import { inbox, projectFile } from './higgsfield-media.mjs';
import { readJson, sha256 } from './project-files.mjs';
import { serviceProjectUrl } from './service-receipt.mjs';

const episodeSubmitted = new Set(['submitted', 'ready', 'exported']);
// MCP 작업이 실패·차단으로 끝나면 접수 증거가 아니다. 같은 컷을 새 견적으로 다시 선점할 수 있다.
const failedStatuses = new Set(['failed', 'nsfw', 'ip_detected']);
const isFailedMcp = row => row?.provider === 'mcp' && failedStatuses.has(row.status);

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

function validRequestId(row) {
  const text = typeof row?.requestId === 'string' && row.requestId.trim();
  return text && !/^(?:unknown|unverified|pending|n\/a|none|미확인|확인 중|대기|없음)$/i.test(text) && text;
}

function jobEvidence(row, projectUrl) {
  if (!row || !['studio', 'video', 'cli', 'kling', 'mcp'].includes(row.provider ?? 'studio') || isFailedMcp(row)) return null;
  const requestId = validRequestId(row);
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
      const failedId = isFailedMcp(row) && validRequestId(row);
      if (failedId) {
        // 실패한 작업 ID만 접수 기록에서 내린다. 다른 작업 ID가 접수돼 있으면 그대로 둔다.
        data.failed ??= {};
        const list = data.failed[cut] ??= [];
        if (!list.some(entry => entry.requestId === failedId)) {
          list.push({ requestId: failedId, claim: data.claims[cut]?.id ?? null });
          changed = true;
        }
        if (data.submitted[cut]?.requestId === failedId) {
          delete data.submitted[cut];
          changed = true;
        }
        continue;
      }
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

// "40", "40크레딧", "1,200 credits"처럼 단위나 자릿수 구분이 붙은 값도 숫자만 읽는다.
function creditUnits(value) {
  const text = typeof value === 'string' && value.replace(/[,\s]/g, '').replace(/(?:크레딧|credits?|cr)$/i, '');
  const match = text && text.match(/^(\d+)(?:\.(\d{1,3}))?$/);
  if (!match) return null;
  const units = Number(match[1]) * 1000 + Number((match[2] ?? '').padEnd(3, '0'));
  return Number.isSafeInteger(units) ? units : null;
}

export function higgsfieldGeneration(project, { receipt, cuts, resolution, creditLimit, spentCredits, confirmedCuts = [], localCuts = [] }) {
  const folder = historyFolder(project, receipt.unit, receipt.projectUrl);
  const rows = receiptCuts(receipt, cuts);
  const { revision, data } = observe(folder, receipt, rows, confirmedCuts);
  const eligibleCuts = [], submittedCuts = [], unknownCuts = [], claims = [], failedCuts = [];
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
    } else if (row?.status === 'unsubmitted' && [undefined, 'studio', 'mcp'].includes(row.provider) && row.requestId === undefined && row.resultUrl === undefined
        && (!claim || row.clearedClaim === claim.id)) {
      eligibleCuts.push(cut);
    } else if (isFailedMcp(row) && data.failed?.[cut]?.some(entry => entry.requestId === validRequestId(row) && entry.claim === (claim?.id ?? null))) {
      // 실패를 기록한 뒤 새 선점이 없을 때만 다시 제출 대상이다. 새로 선점했으면 그 접수부터 확인한다.
      eligibleCuts.push(cut);
      failedCuts.push(cut);
    } else {
      unknownCuts.push(cut);
      if (claim) claims.push({ cut, id: claim.id });
    }
  }
  const limit = creditUnits(creditLimit);
  // 사진에 쓴 크레딧과 선점한 컷 견적을 합쳐 승인한 전체 한도를 넘지 않게 한다.
  const spent = creditUnits(spentCredits) ?? 0;
  const reserved = (data.reservedCreditUnits ?? 0) + spent;
  const budget = creditLimit === undefined ? undefined : {
    limit: limit === null ? null : limit / 1000,
    reserved: reserved / 1000,
    remaining: limit === null ? null : Math.max(0, limit - reserved) / 1000,
  };
  const mode = eligibleCuts.length ? (budget?.limit === null ? 'budget' : 'remaining') : unknownCuts.length ? 'verify' : 'wait';
  const next = {
    budget: '사진과 영상을 모두 만드는 데 쓸 전체 생성 한도를 채팅에 알려 주세요.',
    remaining: budget
      ? `미접수 ${eligibleCuts[0]}번 컷의 ${resolution} 설정과 표시 크레딧을 확인하세요. 남은 한도는 ${budget.remaining}크레딧입니다.`
      : `미접수로 확인한 ${eligibleCuts.join(', ')}번 컷을 콘티 번호순으로 한 컷씩 생성하세요. 각 컷의 화면 비율, ${resolution}, 크레딧을 확인하고 작업 ID를 기록하세요.`,
    verify: `같은 계정의 생성 내역과 사용한 CLI 작업 내역을 열어 ${unknownCuts.join(', ')}번 컷의 접수 여부를 대조하세요.`,
    wait: '기존 요청의 생성 상태를 확인하고 준비된 컷의 MP4를 받으세요.',
  }[mode];
  return { mode, resolution, eligibleCuts, submittedCuts, unknownCuts, localCuts, claims, readyJobs, revision, projectUrl: receipt.projectUrl, budget, next,
    ...(failedCuts.length && { failedCuts }) };
}

// CLI는 제작 진입점에서 원문·콘티·프로젝트·판본·이미 수신한 파일을 다시 대조한 다음 선점한다.
// "1,2,3"처럼 여러 컷을 한 번에 선점할 수 있다. 견적 합계가 남은 한도를 넘으면 한 컷도 선점하지 않는다.
function claim(project, target, version, projectUrl, credits, video, seconds, mcp = false) {
  if (!/^[1-9]\d*(?:,[1-9]\d*)*$/.test(target)) throw new Error('지금 제출할 미접수 컷 번호를 1,2,3처럼 지정하세요.');
  const cuts = target.split(',').map(Number);
  if (new Set(cuts).size !== cuts.length) throw new Error('같은 컷 번호를 두 번 지정했습니다.');
  if (cuts.length > 1 && video !== undefined) throw new Error('앞 컷에 잇는 컷은 한 컷씩 선점하세요.');
  const producer = fileURLToPath(new URL('./produce.mjs', import.meta.url));
  const step = JSON.parse(execFileSync(process.execPath, [producer, project, mcp ? '--higgsfield-mcp' : '--browser-input'],
    { encoding: 'utf8', windowsHide: true, maxBuffer: 16 * 1024 * 1024 }));
  // 제작요청.md의 Higgsfield MCP 줄이나 MCP 접수 기록이 있으면 --mcp를 빠뜨려도 MCP 작품의 한도 규칙을 적용한다.
  // 한도는 제작 명령이 계산한 generation.budget만 쓰므로 선점과 제작 명령의 계산이 항상 같다.
  mcp ||= step.mcp === true;
  const generation = step.generation;
  const unit = step.receiptExpected?.unit;
  if (!version || version !== step.receiptExpected?.version || !generation?.eligibleCuts.length
      || generation.projectUrl !== higgsfieldProjectUrl(projectUrl)) {
    throw new Error('현재 회차의 판본과 미접수 컷을 다시 확인하세요.');
  }
  const missing = cuts.find(cut => !generation.eligibleCuts.includes(cut));
  if (missing) throw new Error(`${missing}번 컷은 미접수로 확인된 컷이 아닙니다. 미접수 컷 번호를 지정하세요.`);
  const folder = historyFolder(project, unit, generation.projectUrl);
  const { revision, data } = readHistory(folder);
  if (revision !== generation.revision) throw new Error('다른 제출 기록이 추가되었습니다. 현재 컷 상태를 다시 확인하세요.');
  const quotes = credits === undefined ? [] : cuts.length > 1 ? credits.split(',') : [credits];
  if (credits !== undefined && quotes.length !== cuts.length) throw new Error('컷 순서대로 견적 크레딧을 쉼표로 하나씩 지정하세요.');
  const units = quotes.map(creditUnits);
  if (generation.budget) {
    if (generation.budget.limit === null) throw new Error('승인받은 전체 생성 한도를 먼저 제작요청.md의 생성 한도에 기록하세요.');
    if (!units.length || units.some(value => value === null)) throw new Error('컷마다 견적 크레딧을 숫자로 지정하세요.');
    const total = units.reduce((sum, value) => sum + value, 0);
    if (total > Math.round(generation.budget.remaining * 1000)) {
      throw new Error(`${target}번 컷의 견적 합계 ${total / 1000}크레딧이 남은 한도 ${generation.budget.remaining}크레딧을 넘습니다.`
        + (mcp ? ' 제출하지 말고 사용자에게 남은 컷의 견적과 남은 한도를 알려 한도를 늘릴지 물으세요. 늘리면 제작요청.md의 생성 한도를 고친 뒤 다시 선점하세요.' : ''));
    }
    // 접수 여부가 불확실한 시도도 합계에 남겨 재개 중 중복 차감을 방지한다.
    data.reservedCreditUnits = (data.reservedCreditUnits ?? 0) + total;
  } else if (credits !== undefined) {
    throw new Error(mcp ? '제작요청.md에 승인받은 생성 한도를 먼저 기록하세요.' : '크레딧 한도로 생성하려면 작품의 제작 모드를 자동으로 기록하세요.');
  }
  const claims = cuts.map((cut, i) => {
    const input = cutInput(project, Number(unit.slice(1)), cut, video, seconds);
    const id = randomUUID();
    const credit = generation.budget ? { credits: units[i] / 1000 } : {};
    data.claims[cut] = { id, version, ...credit };
    return { cut, id, input, ...credit };
  });
  if (!appendHistory(folder, revision, data)) throw new Error('다른 제출이 먼저 기록되었습니다. 기존 접수 상태를 확인하세요.');
  const common = { unit, version, projectUrl: generation.projectUrl, resolution: generation.resolution, cuts };
  if (claims.length === 1) {
    const [{ cut, ...only }] = claims;
    return { ...only, ...common };
  }
  return { ...common, claims };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    const mcpFlag = args.indexOf('--mcp');
    if (mcpFlag !== -1) args.splice(mcpFlag, 1);
    const flag = args.indexOf('--previous');
    const previous = flag === -1 ? [] : args.splice(flag);
    if (previous.length && previous.length !== 3) throw new Error('--previous 뒤에 앞 영상과 시각(초)을 지정하세요.');
    const [project, command, target, version, projectUrl, credits, ...extra] = args;
    if (!project || command !== 'claim' || !target || !version || !projectUrl || extra.length) {
      throw new Error('사용법: node scripts/higgsfield-generation.mjs "<작품 폴더>" claim 컷번호[,컷번호...] 판본ID "<프로젝트 URL>" [견적 크레딧[,견적...]] [--mcp] [--previous 앞영상 시각]');
    }
    console.log(JSON.stringify(claim(resolve(project), target, version, projectUrl, credits, previous[1], previous[2], mcpFlag !== -1)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
