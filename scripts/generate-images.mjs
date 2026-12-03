import { randomInt } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { slug } from '../skills/novel-art/scripts/novel-art.mjs';
import { ANCHOR, current } from '../skills/character-refs/scripts/core.mjs';
import { generate, loadConfig, modelKind } from '../skills/character-refs/scripts/models.mjs';
import { isPng, pngInfo } from '../skills/character-refs/scripts/png.mjs';

const usage = '사용법: node scripts/generate-images.mjs <작업 폴더> [--plan | --reuse-only | --model <codex|openai|qwen|custom:이름>]';
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));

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
  validatePng(readFileSync(source), source);
  return source;
}

function imagePlan(project, only) {
  const cast = readJson(join(project, 'cast.json'));
  const art = readJson(join(project, 'art.json'));
  const reusePath = join(project, 'character-reuse.json');
  const reuse = existsSync(reusePath) ? readJson(reusePath) : {};
  if (!reuse || typeof reuse !== 'object' || Array.isArray(reuse)) {
    throw new Error('character-reuse.json에는 배역 이름과 캐릭터 폴더를 적어야 합니다.');
  }
  const unusedRoles = new Set(Object.keys(reuse));
  const entries = [
    ['인물', cast.characters, 'prompt', '2:3'],
    ['장소', art.scenes, 'sheet', '16:9'],
    ['소품', art.props, 'sheet', '1:1'],
  ];
  const files = new Map();
  const plan = [];
  for (const [kind, items, field, ratio] of entries) {
    if (!Array.isArray(items)) throw new Error(`${kind} 목록은 배열이어야 합니다.`);
    for (const item of items) {
      const name = item?.name?.trim?.();
      if (only && !only.has(name)) { unusedRoles.delete(name); continue; }
      const source = kind === '인물' && unusedRoles.delete(name) ? reusableCharacter(project, name, reuse[name]) : null;
      const text = item?.image?.[field]?.trim?.() ?? '';
      if (!name || (!source && !text)) throw new Error(`${kind} 항목에 이름과 image.${field}가 필요합니다: ${name ?? '이름 없음'}`);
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
  if (only) for (const name of only) if (!plan.some(item => item.name === name)) throw new Error(`설정에 없는 참조 이미지입니다: ${name}`);
  if (!only && !plan.length) throw new Error('생성할 인물·장소·소품이 없습니다.');
  return plan;
}

function validatePng(buffer, file) {
  if (!isPng(buffer)) throw new Error(`PNG 이미지가 아닙니다: ${file}`);
  const { width, height } = pngInfo(buffer);
  if (!width || !height) throw new Error(`PNG 크기를 읽을 수 없습니다: ${file}`);
}

function existingImage({ file, source, name }) {
  if (!existsSync(file)) return false;
  const image = readFileSync(file);
  validatePng(image, file);
  if (source && !image.equals(readFileSync(source))) {
    throw new Error(`${name} 배역의 이미지가 이미 있습니다. 기존 파일을 옮긴 뒤 캐릭터를 불러오세요: ${file}`);
  }
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  const index = args.indexOf('--only');
  const labels = index < 0 ? null : JSON.parse(args.splice(index, 2)[1]);
  if (index >= 0 && (!Array.isArray(labels) || labels.some(label => typeof label !== 'string'))) throw new Error('--only에 필요한 이미지 이름 목록을 적으세요.');
  const [folder, option, selected, ...extra] = args;
  if (folder === '--help' && !option) return console.log(usage);
  if (!folder || extra.length || (option === '--model' ? !selected : selected || (option && !['--plan', '--reuse-only'].includes(option)))) {
    throw new Error(usage);
  }
  const project = resolve(folder);
  const plan = imagePlan(project, labels && new Set(labels));
  const pending = plan.filter((item) => !existingImage(item));
  if (option === '--plan') {
    console.log(JSON.stringify(plan.map((item) => ({ ...item, ready: existsSync(item.file) })), null, 2));
    return;
  }
  const reuseOnly = option === '--reuse-only';
  const jobs = reuseOnly ? pending.filter((item) => item.source) : pending;
  if (!jobs.length) {
    return console.log(reuseOnly ? '새로 가져올 캐릭터 이미지가 없습니다.' : `기존 이미지 ${plan.length}장 사용: ${join(project, 'images')}`);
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
      if (existingImage(job)) continue;
      const { kind, name, file, text, negative, ratio, source } = job;
      let image;
      if (source) {
        image = readFileSync(source);
      } else {
        if (!model) throw new Error(`이미지 모델을 지정하거나 character-refs 설정을 완료하세요.\n${usage}`);
        modelKind(model);
        console.log(`${kind} ${name} 생성 중`);
        image = await generate(model, { text, negative, ratio, refs: [], seed: randomInt(2 ** 31) }, config);
      }
      validatePng(image, file);
      writeFileSync(tempFile, image);
      linkSync(tempFile, file);
      rmSync(tempFile);
      console.log(`${source ? '캐릭터 불러오기' : '저장'}: ${file}`);
    }
  } finally {
    rmSync(tempFile, { force: true });
    rmdirSync(lock);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
