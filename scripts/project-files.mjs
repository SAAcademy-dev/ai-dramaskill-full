import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
export function isFileAccessDenied(error) {
  return Boolean(error.path) && !error.syscall?.startsWith('spawn') && ['EACCES', 'EPERM', 'EROFS'].includes(error.code);
}
export function fileSha256(file) {
  const hash = createHash('sha256');
  const bytes = Buffer.alloc(1024 * 1024);
  const fd = openSync(file, 'r');
  try {
    let n;
    while ((n = readSync(fd, bytes)) > 0) hash.update(bytes.subarray(0, n));
  } finally { closeSync(fd); }
  return hash.digest('hex');
}
export function decodeText(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
    : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}
export const readText = file => decodeText(readFileSync(file));
export const readJson = file => JSON.parse(readText(file));
export function saveState(file, value) {
  const tmp = file + '.' + process.pid + '.tmp';
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

// 같은 내용은 재사용하고 수강생이 고친 읽기 자료는 그대로 둔다.
export function readingFile(project, title, content) {
  const stem = '읽기자료/' + title + '-' + sha256(content).slice(0, 10);
  mkdirSync(dirname(join(project, stem)), { recursive: true });
  for (let n = 1; ; n++) {
    const name = stem + (n === 1 ? '' : '-' + n) + '.md';
    const file = join(project, name);
    if (existsSync(file) && readFileSync(file).equals(Buffer.from(content))) return name;
    try {
      writeFileSync(file, content, { flag: 'wx' });
      return name;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
    }
  }
}

export function requestField(text, label) {
  const pattern = new RegExp(`^[\\t >*-]*${label}\\**[\\t ]*[:：]\\**[\\t ]*([^\\r\\n]*)`, 'm');
  return String(text ?? '').match(pattern)?.[1].trim().replace(/^\*\*(.*)\*\*$/, '$1').trim();
}

// Higgsfield MCP 컷 생성의 기본 영상 모델. 제작요청.md의 "영상 모델:"이 있으면 그 값을 쓴다.
export const DEFAULT_VIDEO_MODEL = 'seedance_2_5_flash';
export const DEFAULT_VIDEO_MODEL_NAME = 'Seedance 2.5 Flash';
export const DEFAULT_VIDEO_RESOLUTION = '480p';
// Seedance 2.5 Flash는 4~30초의 정수 길이만 받는다.
export const clipDuration = seconds => Math.min(30, Math.max(4, Math.ceil(seconds)));

export function videoModel(request) {
  const value = requestField(request, '영상\\s*모델');
  // "Seedance 2.5 Flash(seedance_2_5_flash)"처럼 이름 뒤 괄호에 모델 ID를 적으면 ID를 쓴다.
  return value?.match(/\(([a-z0-9_.-]+)\)\s*$/i)?.[1] ||
    requestField(request, '영상\\s*모델\\s*ID') ||
    (/^Seedance\s+2\.5\s+Flash$/i.test(value ?? '') ? DEFAULT_VIDEO_MODEL : value) || DEFAULT_VIDEO_MODEL;
}

export function videoResolution(request) {
  const value = requestField(request, '(?:영상\\s*)?(?:해상도|화질)') || DEFAULT_VIDEO_RESOLUTION;
  // 값 뒤 괄호는 적용 범위 메모다. 화질 선택지가 여럿이면 원문을 유지해 확인한다.
  const match = /^(\d{3,4}p?|\d+k)(?:\s*\(([^()]*)\))?$/i.exec(value);
  if (!match || /\d{3,4}p?|\d+k/i.test(match[2] || '')) return value;
  return /^\d+k$/i.test(match[1]) ? match[1].toUpperCase() : parseInt(match[1], 10) + 'p';
}
