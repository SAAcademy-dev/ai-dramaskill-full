// Higgsfield MCP에서 한 번 받은 값(모델 정보, 업로드한 media id)을 작품 폴더에 보관해 반복 호출을 줄인다.
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fileHash, projectFile } from './higgsfield-media.mjs';
import { readJson } from './project-files.mjs';

export const cacheFile = 'production/higgsfield/mcp-cache.json';

export function readCache(project) {
  const path = projectFile(project, cacheFile);
  if (!existsSync(path)) return { models: {}, media: {} };
  const data = readJson(path);
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error(cacheFile + '의 형식을 확인하세요.');
  return { models: data.models ?? {}, media: data.media ?? {} };
}

function save(project, data) {
  const path = projectFile(project, cacheFile);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n');
}

// 같은 바이트의 파일은 업로드한 media id를 다시 쓴다. 파일이 바뀌면 해시가 달라져 새로 올린다.
export function uploadPlan(project, files) {
  const { media } = readCache(project);
  return files.map(file => {
    const sha256 = fileHash(projectFile(project, file));
    return { file, sha256, mediaId: media[sha256]?.mediaId ?? null };
  });
}

export function recordMedia(project, file, mediaId) {
  if (typeof mediaId !== 'string' || !mediaId.trim()) throw new Error('media_confirm에서 받은 media id를 지정하세요.');
  const sha256 = fileHash(projectFile(project, file));
  if (!sha256) throw new Error('업로드한 파일을 찾을 수 없습니다: ' + file);
  const data = readCache(project);
  data.media[sha256] = { mediaId: mediaId.trim(), file, savedAt: new Date().toISOString() };
  save(project, data);
  return { file, sha256, mediaId: mediaId.trim() };
}

export function recordModel(project, modelId, info) {
  if (typeof modelId !== 'string' || !modelId.trim()) throw new Error('모델 ID를 지정하세요.');
  if (!info || typeof info !== 'object' || Array.isArray(info)) throw new Error('모델 정보는 JSON 객체로 지정하세요.');
  const data = readCache(project);
  data.models[modelId.trim()] = { ...info, savedAt: new Date().toISOString() };
  save(project, data);
  return data.models[modelId.trim()];
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [project, command, ...rest] = process.argv.slice(2);
    const folder = project && resolve(project);
    const result = command === 'show' && !rest.length ? readCache(folder)
      : command === 'media' && rest.length === 2 ? recordMedia(folder, rest[0], rest[1])
      : command === 'model' && rest.length === 2 ? recordModel(folder, rest[0], JSON.parse(rest[1]))
      : null;
    if (!folder || !result) throw new Error('사용법: node scripts/higgsfield-mcp-cache.mjs "<작품 폴더>" show | media <작품 안 파일> <media_id> | model <모델 ID> \'<JSON>\'');
    console.log(JSON.stringify(result, null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
