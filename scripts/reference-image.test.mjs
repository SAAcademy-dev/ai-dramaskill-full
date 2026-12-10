import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pngInfo, solidPng } from '../skills/character-refs/scripts/png.mjs';
import { promptIssues, promptWarnings } from './higgsfield-cut-input.mjs';
import { readCache, recordMedia, recordModel, uploadPlan } from './higgsfield-mcp-cache.mjs';
import { clipTile, mainPanel, previewImage, readPixels, videoReference } from './reference-image.mjs';

function folder(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ref-image-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'images'));
  return dir;
}

// 설정 시트 규격(메인 뷰 + 오른쪽 열·아래 줄의 L자 디테일 칸)을 흉내 낸 작은 합성 이미지.
function lSheet(width = 120, height = 80, vx = 86, hy = 56) {
  return solidPng(width, height, undefined, (x, y) => {
    const line = x === vx || x === vx + 1 || (y === hy || y === hy + 1) && x < vx
      || x > vx + 1 && y === 30 || y > hy + 1 && (x === 30 || x === 58);
    if (line) return [255, 255, 255];
    const v = ((x * 7 + y * 13) % 50) * 4;
    return x < vx && y < hy ? [v, 40, 90] : [30, v, 60];
  });
}

test('여러 칸 설정 시트에서 대표 큰 칸만 잘라 영상 참조로 고르고 원본 시트는 보존한다', t => {
  const dir = folder(t);
  const sheet = lSheet();
  writeFileSync(join(dir, 'images/나루터-sheet.png'), sheet);
  assert.deepEqual(mainPanel(readPixels(sheet)), { x: 0, y: 0, width: 86, height: 56 });
  const chosen = videoReference(dir, 'images/나루터-sheet.png');
  assert.match(chosen.file, /^images\/영상참조\/나루터-sheet-[0-9a-f]{12}\.png$/);
  assert.equal(chosen.source, 'images/나루터-sheet.png');
  const info = pngInfo(readFileSync(join(dir, chosen.file)));
  assert.deepEqual([info.width, info.height], [86, 56]);
  assert.ok(readFileSync(join(dir, 'images/나루터-sheet.png')).equals(sheet));
  assert.deepEqual(videoReference(dir, 'images/나루터-sheet.png'), chosen);
});

test('한 장짜리 사진은 그대로 쓰고 고정 레이아웃 지정이 있으면 그 칸을 쓴다', t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'images/단색.png'), solidPng(64, 48, [200, 180, 160]));
  assert.deepEqual(videoReference(dir, 'images/단색.png'), { file: 'images/단색.png' });
  writeFileSync(join(dir, 'images/시트.png'), lSheet());
  assert.deepEqual(videoReference(dir, 'images/시트.png', false), { file: 'images/시트.png' });
  const fixed = videoReference(dir, 'images/시트.png', { x: 0, y: 0, width: 0.5, height: 0.5 });
  assert.deepEqual(fixed.panel, { x: 0, y: 0, width: 60, height: 40 });
  assert.throws(() => videoReference(dir, 'images/시트.png', { width: 2, height: 1 }), /0~1 비율/);
});

test('확인용 사본과 모음은 긴 변 768px 이하로 만든다', t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'images/큰.png'), solidPng(2000, 1000, undefined, (x, y) => [x % 256, y % 256, 0]));
  writeFileSync(join(dir, 'images/세로.png'), solidPng(300, 900, [10, 20, 30]));
  const one = previewImage(dir, ['images/큰.png']);
  assert.deepEqual([one.width, one.height], [768, 384]);
  const many = previewImage(dir, ['images/큰.png', 'images/세로.png', 'images/큰.png']);
  assert.match(many.file, /^images\/확인용\/모음-3장-/);
  const info = pngInfo(readFileSync(join(dir, many.file)));
  assert.ok(Math.max(info.width, info.height) <= 768);
});

test('컷 검수는 클립 프레임을 타일 한 장으로 묶는다', t => {
  const dir = folder(t);
  mkdirSync(join(dir, 'clips'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=1080x1920:rate=24:duration=2', '-pix_fmt', 'yuv420p', join(dir, 'clips/01.mp4')]);
  const tile = clipTile(dir, 'clips/01.mp4', 6);
  const size = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', join(dir, tile.file)], { encoding: 'utf8' })
    .trim().split(',').map(Number);
  assert.ok(Math.max(...size) <= 768, size.join('x'));
  assert.equal(tile.frames, 6);
});

test('업로드한 media id와 모델 정보를 작품 폴더에 저장해 다시 쓴다', t => {
  const dir = folder(t);
  writeFileSync(join(dir, 'images/a.png'), solidPng(4, 4));
  assert.deepEqual(uploadPlan(dir, ['images/a.png']).map(row => row.mediaId), [null]);
  recordMedia(dir, 'images/a.png', 'media-123');
  assert.equal(uploadPlan(dir, ['images/a.png'])[0].mediaId, 'media-123');
  writeFileSync(join(dir, 'images/a.png'), solidPng(4, 4, [0, 0, 0]));
  assert.equal(uploadPlan(dir, ['images/a.png'])[0].mediaId, null);
  recordModel(dir, 'kling_4_0_flash', { role: 'image_references', resolution: 'resolution' });
  assert.equal(readCache(dir).models.kling_4_0_flash.role, 'image_references');
});

test('긴 컷 프롬프트는 경고하고 외형 특징을 글로 과장한 문장은 막는다', () => {
  const header = '1화 01번 컷 · 사용할 길이 5초. 아래 행동과 대사로 이어지는 한 컷만 생성한다.\n참조 이미지 1 = 인물 윤서';
  const dialogue = '윤서: “' + '제 권리거든요. '.repeat(40) + '”';
  assert.deepEqual(promptWarnings(`${header}\n윤서가 문을 연다.\n${dialogue}`), []);
  const long = `${header}\n${'윤서가 천천히 복도를 걸어 사무실 문 앞에 멈춘다. '.repeat(16)}\n${dialogue}`;
  assert.match(promptWarnings(long)[0], /권장 상한 400자/);
  const english = `${header}\n${'Yunseo walks slowly down the hallway and stops at the office door. '.repeat(10)}`;
  assert.deepEqual(promptWarnings(english), []);
  assert.match(promptWarnings(`${header}\n${english.repeat(2)}`)[0], /권장 상한 800자/);
  assert.match(promptIssues(`${header}\n윤서의 왼쪽 볼에 있는 점이 크게 보이도록 강조한다.`)[0], /기준 사진에 맡기고/);
  assert.match(promptIssues(`${header}\nA large mole is clearly visible on her cheek.`)[0], /기준 사진/);
  assert.deepEqual(promptIssues(`${header}\n점점 큰 소리로 외친다. 짙은 안개 속 지점에 선다.`), []);
});
