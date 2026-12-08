import { randomInt } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { slug } from '../skills/novel-art/scripts/novel-art.mjs';
import { ANCHOR, current } from '../skills/character-refs/scripts/core.mjs';
import { generate, loadConfig, modelKind } from '../skills/character-refs/scripts/models.mjs';
import { chunks, crc32, decode, isPng } from '../skills/character-refs/scripts/png.mjs';
import { readJson, readText, requestField } from './project-files.mjs';

const usage = '사용법: node scripts/generate-images.mjs <작업 폴더> [--plan | --reuse-only | --model <codex|openai|qwen|custom:이름>] [--only <이미지 이름 JSON 배열>]';

function reusableCharacter(project, role, entry) {
  const { folder, outfit = 'default' } = typeof entry === 'string' ? { folder: entry } : (entry ?? {});
  if (typeof folder !== 'string' || !folder.trim() || typeof outfit !== 'string' || !outfit.trim()) {
    throw new Error(`캐릭터 재사용 항목에 폴더와 의상 ID를 확인하세요: ${role}`);
  }
  const root = realpathSync(resolve(project, folder));
  const asset = readJson(join(root, 'asset.json'));
  const anchor = current(asset.outfits?.[outfit] ?? {}, ANCHOR);
  if (typeof anchor?.file !== 'string' || !anchor.file || isAbsolute(anchor.file)) {
    throw new Error(`캐릭터 폴더에 ${outfit} 의상의 정면 기준 이미지가 없습니다: ${role}`);
  }
  const path = resolve(root, anchor.file);
  const fromRoot = relative(root, path);
  if (fromRoot === '..' || fromRoot.startsWith(`..${sep}`) || isAbsolute(fromRoot)) {
    throw new Error(`캐릭터 폴더 밖의 기준 이미지는 사용할 수 없습니다: ${role}`);
  }
  const source = realpathSync(path);
  const linked = relative(root, source);
  if (linked === '..' || linked.startsWith(`..${sep}`) || isAbsolute(linked)) {
    throw new Error(`캐릭터 폴더 밖의 기준 이미지는 사용할 수 없습니다: ${role}`);
  }
  return source;
}

function imagePlan(project, only) {
  const cast = readJson(join(project, 'cast.json'));
  const art = readJson(join(project, 'art.json'));
  const reusePath = join(project, 'character-reuse.json');
  const request = join(project, '제작요청.md');
  const settings = existsSync(request) ? readText(request) : '';
  const fresh = requestField(settings, '이미지 준비') === '모두 새로 생성';
  if (fresh && (existsSync(reusePath) || requestField(settings, '기준 이미지'))) {
    throw new Error('새 이미지 제작에는 재사용 목록이나 기존 기준 이미지를 연결할 수 없습니다.');
  }
  const reuse = existsSync(reusePath) ? readJson(reusePath) : {};
  if (!reuse || typeof reuse !== 'object' || Array.isArray(reuse)) {
    throw new Error('character-reuse.json에는 배역 이름과 캐릭터 폴더를 적어야 합니다.');
  }
  const unusedRoles = new Set(Object.keys(reuse));
  const listed = requestField(settings, '기준 이미지');
  const supplied = (listed || '').split(/[,;\n]/).map(s => s.trim().replace(/^[`"]|[`"]$/g, ''))
    .filter(s => /\.(png|jpe?g)$/i.test(s)).map(s => resolve(project, s));
  const mapped = new Set();
  const entries = [
    ['인물', cast.characters, 'prompt', '2:3'],
    ['장소', art.scenes, 'sheet', '16:9'],
    ['소품', art.props ?? [], 'sheet', '1:1'],
  ];
  const files = new Map();
  const plan = [];
  for (const [kind, items, field, ratio] of entries) {
    if (!Array.isArray(items)) throw new Error(`${kind} 목록은 배열이어야 합니다.`);
    for (const item of items) {
      const name = item?.name?.trim?.();
      if (!name) throw new Error(`${kind} 항목의 이름이 필요합니다.`);
      const needed = !only || only.has(name);
      const reuseRole = kind === '인물' && unusedRoles.delete(name);
      const character = needed && reuseRole ? reusableCharacter(project, name, reuse[name]) : null;
      const photo = item.image?.file || supplied.find(f => [name, slug(name) + '-sheet'].includes(basename(f, extname(f))));
      const source = photo ? resolve(project, photo) : character;
      if (photo && character && source !== character) throw new Error(`${name}의 첨부 사진과 재사용 캐릭터 중 사용할 기준을 확인하세요.`);
      if (source) mapped.add(source);
      mapped.add(join(project, 'images', slug(name) + '-sheet.png'));
      if (!needed) continue;
      const text = item?.image?.[field]?.trim?.() ?? '';
      const file = `${slug(name)}-sheet.png`;
      const key = file.normalize('NFC').toLowerCase();
      if (files.has(key)) {
        throw new Error(`파일 이름이 겹칩니다: ${files.get(key)} / ${kind} ${name} → ${file}`);
      }
      files.set(key, `${kind} ${name}`);
      plan.push({
        kind, name, file: join(project, 'images', file), text, ratio,
        negative: String(item.image?.negativePrompt ?? '').trim(),
        ...(source ? { source } : {}),
      });
    }
  }
  if (unusedRoles.size) throw new Error(`cast.json에 없는 배역입니다: ${[...unusedRoles].join(', ')}`);
  const unassigned = supplied.find(f => !mapped.has(f));
  if (unassigned) throw Object.assign(new Error(`${basename(unassigned)}를 어느 배역·장소·소품에 쓸지 확인하세요.`), {
    stage: '기준 사진 연결', file: unassigned,
    detail: '받은 지시에서 역할을 확인해 해당 cast/art 항목의 image.file에 원본 경로를 연결하세요. 역할이 모호하면 이 사진 한 장의 용도를 물으세요.',
  });
  if (only) for (const name of only) if (!plan.some(item => item.name === name)) throw new Error(`설정에 없는 참조 이미지입니다: ${name}`);
  if (!only && !plan.length) throw new Error('생성할 인물·장소·소품이 없습니다.');
  if (fresh) {
    const root = realpathSync(project);
    for (const { file, source } of plan) {
      for (const path of [source, file]) {
        if (!path) continue;
        const target = existsSync(path) ? realpathSync(path)
          : existsSync(dirname(path)) ? join(realpathSync(dirname(path)), basename(path)) : resolve(path);
        const rel = relative(root, target);
        if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep)) {
          throw new Error('새 이미지 제작에는 이번 작품 폴더 안에 생성한 사진만 연결하세요.');
        }
      }
    }
  }
  return plan;
}

function validatePng(buffer, file) {
  try {
    const blocks = chunks(buffer);
    if (blocks[0]?.type !== 'IHDR' || blocks[0].data.length !== 13 || blocks.at(-1)?.type !== 'IEND'
        || blocks.at(-1).data.length || !blocks.some(c => c.type === 'IDAT')) throw new Error('필수 PNG 블록 누락');
    const header = blocks[0].data;
    if (!header.readUInt32BE(0) || !header.readUInt32BE(4) || header[10] || header[11]) throw new Error('잘못된 PNG 헤더');
    for (const c of blocks) {
      if (crc32(buffer.subarray(c.start + 4, c.end - 4)) !== buffer.readUInt32BE(c.end - 4)) throw new Error('PNG 검사값 불일치');
    }
    if (!decode(buffer)) execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', 'pipe:0', '-frames:v', '1', '-f', 'null', '-'], { input: buffer, stdio: ['pipe', 'ignore', 'pipe'] });
  } catch (cause) {
    if (cause.code === 'ENOENT') throw cause;
    throw Object.assign(new Error(`${basename(file)} 그림을 열 수 없습니다. 정상 사진을 첨부해 주세요.`), { stage: '사진 다시 받기', file });
  }
}

function photoBytes(source) {
  if (!existsSync(source)) throw Object.assign(new Error(`${basename(source)} 사진을 첨부해 주세요.`), { stage: '사진 다시 받기', file: source });
  const bytes = readFileSync(source);
  if (isPng(bytes)) return bytes;
  if (/\.jpe?g$/i.test(source)) {
    try {
      return execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', 'pipe:0', '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', 'pipe:1'], {
        input: bytes, maxBuffer: 128 * 1024 * 1024, stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (cause) { if (cause.code === 'ENOENT') throw cause; }
  }
  throw Object.assign(new Error(`${basename(source)} 사진을 열 수 없습니다. 정상 사진을 첨부해 주세요.`), { stage: '사진 다시 받기', file: source });
}

function existingImage({ file, source, name }) {
  if (!existsSync(file)) return false;
  const image = readFileSync(file);
  validatePng(image, file);
  if (source && source !== file && !image.equals(photoBytes(source))) {
    throw Object.assign(new Error(`${name}에 서로 다른 기준 사진이 있습니다. 이번에 쓸 사진을 골라 주세요.`), { stage: '기준 사진 선택', file, compare: source });
  }
  return true;
}

export async function prepareImages(project, { planOnly, reuseOnly, selected, only, log = () => {} } = {}) {
  if (only != null && (!Array.isArray(only) || only.some(name => typeof name !== 'string'))) {
    throw new Error('--only에 필요한 이미지 이름 목록을 적으세요.');
  }
  const plan = imagePlan(project, only == null ? null : new Set(only));
  for (const item of plan) item.ready = existingImage(item);
  const pending = plan.filter(item => !item.ready);
  const noPrompt = pending.find(i => !i.source && !i.text);
  if (noPrompt && !reuseOnly && !planOnly) throw Object.assign(new Error(`${noPrompt.kind} ‘${noPrompt.name}’의 기준 사진이나 이미지 프롬프트를 연결하세요.`), {
    stage: '이미지 프롬프트 보완', file: noPrompt.kind === '인물' ? 'cast.json' : 'art.json',
  });
  if (planOnly) return plan;
  const jobs = reuseOnly ? pending.filter((item) => item.source) : pending;
  if (!jobs.length) {
    log(reuseOnly ? '추가로 가져올 기준 사진이 없습니다.' : `기존 이미지 ${plan.length}장 사용`);
    return plan;
  }

  const images = join(project, 'images');
  mkdirSync(images, { recursive: true });
  const lock = join(images, '.image-generation');
  const tempFile = join(lock, 'image.png');
  try {
    mkdirSync(lock);
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`이미지 생성 작업이 진행 중입니다: ${lock}`);
    throw error;
  }
  try {
    const generated = jobs.filter((job) => !job.source);
    const config = generated.length ? loadConfig() : null;
    const model = selected ?? config?.anchorModel;
    for (const job of jobs.filter((item) => item.source).concat(generated)) {
      if (existingImage(job)) { job.ready = true; continue; }
      const { kind, name, file, text, negative, ratio, source } = job;
      let image;
      if (source) {
        image = photoBytes(source);
      } else {
        if (!text) throw new Error(`${kind} ${name}의 기준 사진 또는 이미지 프롬프트가 필요합니다.`);
        if (!model) throw new Error(`이미지 모델을 지정하거나 character-refs 설정을 완료하세요.\n${usage}`);
        modelKind(model);
        log(`${kind} ${name} 생성 중`);
        try { image = await generate(model, { text, negative, ratio, refs: [], seed: randomInt(2 ** 31) }, config); }
        catch (cause) { throw Object.assign(new Error(`${name}의 이미지 모델을 사용할 수 없습니다.`, { cause }), { modelFailure: true }); }
      }
      validatePng(image, source || file);
      writeFileSync(tempFile, image);
      linkSync(tempFile, file);
      rmSync(tempFile);
      job.ready = true;
      log(`${source ? '기준 사진 불러오기' : '저장'}: ${file}`);
    }
  } finally {
    rmSync(tempFile, { force: true });
    rmdirSync(lock);
  }
  return plan;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const args = process.argv.slice(2);
    const index = args.indexOf('--only');
    const only = index < 0 ? undefined : JSON.parse(args.splice(index, 2)[1]);
    if (index >= 0 && !Array.isArray(only)) throw new Error('--only에 필요한 이미지 이름 목록을 적으세요.');
    const [folder, option, selected, ...extra] = args;
    if (folder === '--help' && !option) console.log(usage);
    else {
      if (!folder || extra.length || (option === '--model' ? !selected : selected || (option && !['--plan', '--reuse-only'].includes(option)))) throw new Error(usage);
      const plan = await prepareImages(resolve(folder), { planOnly: option === '--plan', reuseOnly: option === '--reuse-only', selected, only, log: console.log });
      if (option === '--plan') console.log(JSON.stringify(plan, null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
