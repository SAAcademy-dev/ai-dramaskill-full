import { readFileSync } from 'node:fs';
import { decodeText } from './project-files.mjs';

// 화면에서 확인한 프로젝트만 재개한다. 서비스 첫 화면이나 로그인 주소는 접수 근거가 아니다.
export function serviceProjectUrl(value, service) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    const host = url.hostname;
    const supported = service === 'flow'
      ? ['flow.google.com', 'labs.google', 'labs.google.com'].includes(host)
      : service === 'higgsfield' && (host === 'higgsfield.ai' || host.endsWith('.higgsfield.ai'));
    if (!supported || url.protocol !== 'https:' || url.username || url.password || url.port) return null;
    if (!url.pathname.split('/').filter(Boolean).length || /\/(?:login|sign-?in|flow|short-drama|projects?)\/?$/i.test(url.pathname)) return null;
    return url.href.replace(/\/$/, '');
  } catch { return null; }
}

/** 기존 텍스트와 빈/불완전한 기록도 결제 이력이 있을 수 있으므로 그대로 보존한다. */
export function readReceipt(file, { service, unit, version, projectUrl, projectId, historyUrl }) {
  let raw;
  try { raw = readFileSync(file); }
  catch (error) { if (error.code === 'ENOENT') return { state: 'new' }; throw error; }
  let record;
  try { record = JSON.parse(decodeText(raw)); } catch { return { state: 'unverified' }; }
  if (!record || typeof record !== 'object' || Array.isArray(record)) return { state: 'unverified' };
  const actualProject = serviceProjectUrl(record.projectUrl, service);
  const text = value => typeof value === 'string' && value.trim();
  if (!text(record.service) || !text(record.unit) || !text(record.version)) return { state: 'unverified' };
  if (record.service !== service || record.unit !== unit || record.version !== version ||
      (actualProject && projectUrl && actualProject !== serviceProjectUrl(projectUrl, service))) {
    return { state: 'stale', record };
  }
  if (actualProject && projectId) {
    if (text(record.projectId) && record.projectId !== projectId) return { state: 'stale', record };
    const url = new URL(actualProject);
    if (record.projectId !== projectId && ![...url.pathname.split('/'), ...url.searchParams.values()].includes(projectId)) {
      return { state: 'unverified', record };
    }
  }
  const resultUrl = serviceProjectUrl(record.resultUrl, service);
  const requestId = text(record.requestId);
  const hasId = requestId && !/^(?:unknown|unverified|pending|n\/a|none|미확인|확인 중|대기|없음)$/i.test(requestId);
  const checkedHistory = historyUrl && actualProject === historyUrl && record.lastStage === 'planned' && record.historyChecked === true;
  if (!actualProject || !(hasId || (resultUrl && resultUrl !== actualProject) || checkedHistory)) {
    return { state: 'unverified', record };
  }
  return { state: 'valid', record };
}
