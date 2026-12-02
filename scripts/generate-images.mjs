import { randomInt } from 'node:crypto';
import { existsSync, linkSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { slug } from '../skills/novel-art/scripts/novel-art.mjs';
import { generate, loadConfig, modelKind } from '../skills/character-refs/scripts/models.mjs';
import { isPng, pngInfo } from '../skills/character-refs/scripts/png.mjs';

const usage = '사용법: node scripts/generate-images.mjs <작업 폴더> [--plan | --model <codex|openai|qwen|custom:이름>]';
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));

function imagePlan(project) {
  const cast = readJson(join(project, 'cast.json'));
  const art = readJson(join(project, 'art.json'));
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
      const text = item?.image?.[field]?.trim?.();
      if (!name || !text) throw new Error(`${kind} 항목에 이름과 image.${field}가 필요합니다: ${name ?? '이름 없음'}`);
      const file = `${slug(name)}-sheet.png`;
      const key = file.normalize('NFC').toLowerCase();
      if (files.has(key)) {
        throw new Error(`파일 이름이 겹칩니다: ${files.get(key)} / ${kind} ${name} → ${file}`);
      }
      files.set(key, `${kind} ${name}`);
      plan.push({
        kind, name, file: join(project, 'images', file), text, ratio,
        negative: String(item.image.negativePrompt ?? '').trim(),
      });
    }
  }
  if (!plan.length) throw new Error('생성할 인물·장소·소품이 없습니다.');
  return plan;
}

function validatePng(buffer, file) {
  if (!isPng(buffer)) throw new Error(`PNG 이미지가 아닙니다: ${file}`);
  const { width, height } = pngInfo(buffer);
  if (!width || !height) throw new Error(`PNG 크기를 읽을 수 없습니다: ${file}`);
}

async function main() {
  const [folder, option, selected, ...extra] = process.argv.slice(2);
  if (folder === '--help' && !option) return console.log(usage);
  if (!folder || extra.length || (option === '--model' ? !selected : selected || (option && option !== '--plan'))) {
    throw new Error(usage);
  }
  const project = resolve(folder);
  const plan = imagePlan(project);
  const pending = plan.filter(({ file }) => {
    if (!existsSync(file)) return true;
    validatePng(readFileSync(file), file);
    return false;
  });
  if (option === '--plan') {
    console.log(JSON.stringify(plan.map((item) => ({ ...item, ready: existsSync(item.file) })), null, 2));
    return;
  }
  if (pending.length === 0) return console.log(`기존 이미지 ${plan.length}장 사용: ${join(project, 'images')}`);
  const config = loadConfig();
  const model = selected ?? config.anchorModel;
  if (!model) throw new Error(`이미지 모델을 지정하거나 character-refs 설정을 완료하세요.\n${usage}`);
  modelKind(model);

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
    for (const { kind, name, file, text, negative, ratio } of pending) {
      if (existsSync(file)) {
        validatePng(readFileSync(file), file);
        continue;
      }
      console.log(`${kind} ${name} 생성 중`);
      const image = await generate(model, { text, negative, ratio, refs: [], seed: randomInt(2 ** 31) }, config);
      validatePng(image, file);
      writeFileSync(tempFile, image);
      linkSync(tempFile, file);
      rmSync(tempFile);
      console.log(`저장: ${file}`);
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
