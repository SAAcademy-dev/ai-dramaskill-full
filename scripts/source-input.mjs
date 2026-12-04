import { execFileSync } from 'node:child_process';
import { createWriteStream, existsSync, linkSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { decodeText, isFileAccessDenied, readJson, readingFile, readText, requestField, saveState, sha256 } from './project-files.mjs';
import { isReferenceCandidate, VIDEO_EXT } from './reference.mjs';

const urlOnly = /^https?:\/\/\S+$/i;
const textInput = /\.(txt|docx)$/i;
const received = (stage, next, extra) => ({ stage, actor: 'user', next, announcement: next, ...extra });

function documentText(file) {
  // Windows와 macOS 기본 압축 도구로 문서 본문만 stdout에 푼다.
  const xml = process.platform === 'win32'
    ? execFileSync('tar', ['-xOf', file, 'word/document.xml'], { maxBuffer: 32 * 1024 * 1024 })
    : execFileSync('unzip', ['-p', file, 'word/document.xml'], { maxBuffer: 32 * 1024 * 1024 });
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
  const parts = [];
  for (const token of decodeText(xml).matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<\/w:p>|<w:(tab|br|cr)\b[^>]*\/>/g)) {
    if (token[1] == null) parts.push(token[2] === 'tab' ? '\t' : '\n');
    else parts.push(token[1].replace(/&(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);/gi, (_, entity) =>
      entities[entity] ?? String.fromCodePoint(entity[1] === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1)))));
  }
  return parts.join('');
}

function importText(project, origin, bytes, link, attachment) {
  const file = join(project, 'source.txt');
  const info = join(project, 'source-input.json');
  const previous = existsSync(info) ? readJson(info) : {};
  const text = decodeText(bytes);
  if (!text.trim() || text.includes('\0') || text.startsWith('PK\x03\x04')) throw new Error('읽을 수 있는 대본 본문이 필요합니다.');
  const current = existsSync(file) ? readFileSync(file) : null;
  const hash = sha256(bytes);
  if (current && !current.equals(bytes)) {
    if (previous.origin === origin && previous.sha256 === hash) return; // 원본 첨부 후 작품 안에서 고친 대사.
    if (!(link && decodeText(current).trim() === link) && sha256(current) !== previous.sha256) return received('대본 변경 확인', '두 원문 중 이번 작품에 쓸 대본을 골라 주세요.', {
      file: 'source.txt', compare: readingFile(project, '새로-받은-원문', text),
    });
    readingFile(project, link && decodeText(current).trim() === link ? '접수한-주소' : '이전-원문', current);
  }
  if (!current || !current.equals(bytes)) {
    const temp = file + '.' + process.pid + '.tmp';
    writeFileSync(temp, bytes);
    renameSync(temp, file);
  }
  if (previous.origin !== origin || previous.sha256 !== hash || previous.attachment !== attachment) saveState(info, { ...previous, origin, sha256: hash, attachment });
}

function localCandidates(project) {
  return readdirSync(project, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name)
    .filter(name => (textInput.test(name) || isReferenceCandidate(name) || /\.url$/i.test(name))
      && !/^(?:source\.txt|script\.txt|reference-source\..+|.*\.job\.txt)$/i.test(name));
}

async function receiveLink(project, link, asVideo, browser) {
  const dir = join(project, '원본첨부');
  const stem = join(dir, sha256(link));
  // 내려받은 원본을 같은 작품에서 다시 사용한다.
  for (const ext of ['.txt', '.mp4', '.docx']) {
    if (existsSync(stem + ext)) return { file: stem + ext };
  }
  let temp;
  let created = false;
  try {
    const response = await fetch(link, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error(String(response.status));
    const type = (response.headers.get('Content-Type') || '').split(';')[0].toLowerCase();
    const path = new URL(response.url).pathname;
    let ext;
    if (type.startsWith('video/') || (type === 'application/octet-stream' && (asVideo || VIDEO_EXT.test(path)))) ext = '.mp4';
    if (!asVideo && (type === 'text/plain' || type === 'text/markdown' || (type === 'application/octet-stream' && /\.txt$/i.test(path)))) ext = '.txt';
    if (!asVideo && (type.includes('wordprocessingml.document') || (type === 'application/octet-stream' && /\.docx$/i.test(path)))) ext = '.docx';
    if (!ext) {
      await response.body?.cancel();
      if (browser) return { step: { stage: '링크 확인', actor: 'agent', link,
        announcement: '링크를 받았습니다. 화면에서 원문을 확인합니다.',
        next: asVideo ? '영상을 재생해 실제 컷·대사·무언을 reference.json에 기록하세요. 재생할 수 없으면 영상 파일 한 개를 요청하세요.'
          : '화면에서 실제 본문을 확인해 작품에 원문 파일로 저장하고 제작요청의 원문 파일 항목에 그 파일을 연결하세요. 주소는 원문 링크에 보존합니다. 볼 수 없으면 본문을 채팅에 붙여 달라고 요청하세요.' } };
      throw new Error('화면 확인이 필요합니다.');
    }
    mkdirSync(dir, { recursive: true });
    temp = stem + '.' + process.pid + '.tmp';
    const output = createWriteStream(temp, { flags: 'wx' });
    output.once('open', () => { created = true; });
    await pipeline(response.body, output);
    try { linkSync(temp, stem + ext); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    return { file: stem + ext };
  } catch (error) {
    if (isFileAccessDenied(error)) throw error;
    return { step: received('원문 접수', asVideo ? '영상 파일을 첨부해 주세요.' : '대본 본문을 채팅에 붙여 주세요.', { link }) };
  } finally {
    if (created) rmSync(temp, { force: true });
  }
}

export async function receiveSource(project, request, browser) {
  const source = join(project, 'source.txt');
  const known = existsSync(source);
  let canonical = '';
  if (known) {
    try { canonical = readText(source).trim(); }
    catch { return { step: received('원문 접수', '기존 파일을 보존하고 읽을 수 있는 대본 본문을 채팅에 붙여 주세요.', { file: 'source.txt' }) }; }
  }
  const sourceUrl = urlOnly.test(canonical) ? canonical : '';
  const reference = ['참고 영상', '참조 링크', '참고 링크', '참조 영상', '영상 링크'].map(k => requestField(request, k)).find(Boolean);
  const explicit = reference || ['원문 파일', '대본 링크', '원문 링크'].map(k => requestField(request, k)).find(Boolean);
  const originFile = join(project, 'source-input.json');
  const provenance = existsSync(originFile) ? readJson(originFile) : {};
  const stored = provenance.origin;
  if (known && !sourceUrl && !explicit && !stored) return {};
  let input = explicit || sourceUrl || stored;
  if (!input) {
    const established = ['script.json', 'storyboard.json', 'final.mp4', 'reference.json'].some(f => existsSync(join(project, f)));
    const candidates = localCandidates(project).filter(f => !established || /^(?:원문|대본)\.(?:txt|docx)$/i.test(f));
    if (candidates.length > 1) return { step: received('원문 접수', '이번 작품에 사용할 원문 파일 하나를 골라 주세요.', { candidates }) };
    input = candidates[0];
  }
  if (!input) return {};
  input = input.replace(/^\x60(.*)\x60$/, '$1');
  let file = resolve(project, input);
  let link = '';
  if (urlOnly.test(input)) link = input;
  else if (/\.url$/i.test(input) && existsSync(file)) link = readText(file).match(/^\s*(?:URL=)?(https?:\/\/\S+)\s*$/im)?.[1];
  if (link) {
    let url;
    try { url = new URL(link); } catch { return { step: received('원문 접수', '열 수 있는 원문 파일을 첨부해 주세요.') }; }
    const asVideo = Boolean(reference) || VIDEO_EXT.test(url.pathname) || /(?:reference|video|영상|참고|참조).*\.url$/i.test(basename(input));
    if (asVideo && existsSync(join(project, 'reference.json'))) {
      const ref = readJson(join(project, 'reference.json')).reference;
      if (ref?.link === link) return { link };
      return { step: received('참고 영상 변경 확인', '새 링크로 만들 작품과 이전 참고 영상 중 사용할 영상을 골라 주세요.', { link }) };
    }
    const supplied = localCandidates(project).filter(name => asVideo ? VIDEO_EXT.test(name) : textInput.test(name));
    const status = join(project, 'progress.json');
    let requested;
    try { requested = existsSync(status) && readJson(status); } catch { /* 접수한 원문만 신뢰한다. */ }
    const awaiting = requested?.link === link && ['원문 접수', '링크 확인'].includes(requested.stage);
    const sourceAtRequest = canonical && !sourceUrl ? sha256(canonical) : null;
    if (stored === link && provenance.attachment && existsSync(resolve(project, provenance.attachment))) file = resolve(project, provenance.attachment);
    else if (awaiting && !asVideo && sourceAtRequest && requested.sourceAtRequest !== undefined && requested.sourceAtRequest !== sourceAtRequest) {
      return { step: importText(project, link, readFileSync(source), link, 'source.txt') };
    } else if (awaiting && supplied.length === 1) file = join(project, supplied[0]);
    else {
      const result = await receiveLink(project, link, asVideo, browser);
      if (result.step) return { step: { ...result.step, sourceAtRequest } };
      file = result.file;
    }
  }
  if (!existsSync(file)) {
    if (known && stored === input && !explicit) return {};
    return { step: received('원문 접수', reference || VIDEO_EXT.test(input) ? '영상 파일을 첨부해 주세요.' : '대본 파일을 첨부해 주세요.') };
  }
  if (VIDEO_EXT.test(file)) return { video: file, link };
  if (file === source) return {};
  if (!textInput.test(file)) return { step: received('원문 접수', '대본 본문을 채팅에 붙여 주세요.') };
  let bytes;
  try {
    bytes = extname(file).toLowerCase() === '.docx' ? Buffer.from(documentText(file)) : readFileSync(file);
    if (urlOnly.test(decodeText(bytes).trim())) {
      if (link) return { step: received('원문 접수', '대본 본문을 채팅에 붙여 주세요.', { link }) };
      return receiveSource(project, '원문 링크: ' + decodeText(bytes).trim(), browser);
    }
  } catch {
    return { step: received('원문 접수', basename(file) + '의 대본 본문을 채팅에 붙여 주세요.') };
  }
  const step = importText(project, link || relative(project, file), bytes, link, link ? relative(project, file) : undefined);
  return { step };
}
