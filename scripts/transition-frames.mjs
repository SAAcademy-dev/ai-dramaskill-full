import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function isEntirelyBlack(video, videoIndex) {
  // RGB 세 채널 중 하나라도 8비트 값 3을 넘는 픽셀이 있으면 그 첫 프레임에서 검사를 끝낸다.
  const filter = 'format=gbrp,extractplanes=r+g+b[r][g][b];[r][g][b]vstack=inputs=3,'
    + 'bbox=min_val=3,metadata=mode=select:key=lavfi.bbox.w,crop=1:1';
  const pixel = execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', '-i', video,
    '-map', `0:${videoIndex}`, '-vf', filter, '-fps_mode', 'passthrough', '-frames:v', '1',
    '-pix_fmt', 'gray', '-f', 'rawvideo', 'pipe:1'], { windowsHide: true });
  return pixel.length === 0;
}

function timecode(seconds) {
  const ms = Math.round(seconds * 1000);
  const pad = value => String(value).padStart(2, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}

function frameTimes(video, videoIndex) {
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', String(videoIndex),
    '-show_entries', 'frame=best_effort_timestamp_time:format=start_time', '-of', 'json', video],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }));
  const start = Math.round(Number(info.format?.start_time ?? 0) * 1e6);
  const times = (info.frames ?? []).map(frame => Math.round(Number(frame.best_effort_timestamp_time) * 1e6) - start);
  if (!times.length || times.some((t, i) => !Number.isFinite(t) || (i > 0 && t < times[i - 1]))) {
    throw new Error('최종 영상의 프레임 표시 시각을 확인할 수 없습니다.');
  }
  return times;
}

function evidenceFolder(id) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('최종 영상의 검수 ID를 확인하세요.');
  return `검수프레임/${id.slice(0, 16)}`;
}

// ffprobe의 표시 순서와 ffmpeg select의 n은 모두 0부터 시작한다.
export function captureTransitions(project, id, videoIndex, marks) {
  if (!marks.length) return [];
  const folder = evidenceFolder(id);
  const video = resolve(project, 'final.mp4');
  const times = frameTimes(video, videoIndex);
  function frameRecord(frame) {
    const seconds = times[frame] / 1e6;
    return { frame, seconds, timecode: timecode(seconds), image: `${folder}/frame-${frame}.png` };
  }
  const records = marks.map(({ label, at }) => {
    const boundary = Math.round(at * 1e6);
    const after = times.findIndex(t => t >= boundary);
    if (after < 1) throw new Error(`‘${label}’ ${at}초의 앞뒤에 영상 프레임이 모두 있어야 합니다.`);
    return { label, at, before: frameRecord(after - 1), after: frameRecord(after) };
  });
  const indices = [...new Set(records.flatMap(r => [r.before.frame, r.after.frame]))].sort((a, b) => a - b);
  const dest = join(project, folder);
  mkdirSync(dest, { recursive: true });
  const temp = mkdtempSync(join(dest, '.capture-'));
  try {
    // 전환이 많은 작품도 FFmpeg 표현식과 Windows 명령줄의 길이 한도 안에서 처리한다.
    for (let offset = 0; offset < indices.length; offset += 64) {
      const batch = indices.slice(offset, offset + 64);
      const filter = "select='" + batch.map(i => `eq(n,${i})`).join('+') + "'";
      execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', video, '-map', `0:${videoIndex}`, '-vf', filter,
        '-fps_mode', 'passthrough', '-frames:v', String(batch.length), '-start_number', String(offset), '%d.png'], { cwd: temp, windowsHide: true });
    }
    if (!indices.every((_, i) => existsSync(join(temp, `${i}.png`)))) throw new Error('요청한 검수 프레임 중 일부를 추출하지 못했습니다.');
    indices.forEach((index, i) => renameSync(join(temp, `${i}.png`), join(dest, `frame-${index}.png`)));
  } finally { rmSync(temp, { recursive: true, force: true }); }
  return records.map(pair => ({ ...pair, identicalFrames:
    readFileSync(join(project, pair.before.image)).equals(readFileSync(join(project, pair.after.image))) }));
}

export function captureFrameSheets(project, id, videoIndex) {
  const folder = evidenceFolder(id);
  const video = resolve(project, 'final.mp4');
  const times = frameTimes(video, videoIndex);
  const dest = join(project, folder);
  mkdirSync(dest, { recursive: true });
  const temp = mkdtempSync(join(dest, '.all-'));
  const sheets = [];
  const report = `${folder}/전체.html`;
  try {
    // fps 필터를 쓰면 가변 프레임의 일부가 중복되거나 빠진다.
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-xerror', '-reinit_filter', '0', '-i', video, '-map', `0:${videoIndex}`,
      '-vf', "scale=w='min(iw,240)':h='min(ih,240)':force_original_aspect_ratio=decrease,format=rgb24,tile=5x4",
      '-fps_mode', 'passthrough', '-compression_level', '3', '-start_number', '0', 's-%d.png'], { cwd: temp, windowsHide: true });
    if (readdirSync(temp).length !== Math.ceil(times.length / 20)) throw new Error('final.mp4의 전체 프레임 시트를 만들지 못했습니다.');
    const header = readFileSync(join(temp, 's-0.png'));
    const width = header.readUInt32BE(16), height = header.readUInt32BE(20);
    const html = ['<!doctype html><html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>전체 프레임 검수</title><style>body{font:16px system-ui}code{overflow-wrap:anywhere}figure{margin:1em 0}.sheet{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:.25em 2px;text-align:center}.frame{outline:1px solid #999;aspect-ratio:var(--ratio);background-image:var(--image);background-size:500% 400%}</style>',
      `<h1>전체 프레임 검수</h1><p>${times.length}프레임 · 검수 ID <code>${id}</code></p><p>왼쪽에서 오른쪽으로 한 줄씩 확인하세요. 번호를 누르면 원본 영상의 해당 시각을 엽니다.</p>`];
    for (let first = 0; first < times.length; first += 20) {
      const last = Math.min(first + 19, times.length - 1);
      const name = `s-${sheets.length}.png`;
      renameSync(join(temp, name), join(dest, name));
      sheets.push({ first, last, image: `${folder}/${name}` });
      const cells = times.slice(first, last + 1).map((t, i) =>
        `<div><div class="frame" style="background-position:${i % 5 * 25}% ${Math.floor(i / 5) * 100 / 3}%"></div><a href="../../final.mp4#t=${t / 1e6}" title="${timecode(t / 1e6)}">${first + i}</a></div>`).join('');
      html.push(`<figure><figcaption>프레임 ${first}–${last}</figcaption><div class="sheet" style="max-width:${width + 8}px;--ratio:${width / 5}/${height / 4};--image:url(${name})">${cells}</div></figure>`);
    }
    writeFileSync(join(temp, '전체.html'), html.join('\n') + '</html>\n');
    renameSync(join(temp, '전체.html'), join(project, report));
  } catch (error) {
    if (Number.isInteger(error.status)) {
      const next = /No space left|disk full/i.test(String(error.stderr)) ? '작품 폴더의 저장 공간을 확보하세요.' : '원본 영상이 끝까지 재생되는지 확인하세요.';
      throw new Error(`final.mp4의 전체 프레임 시트를 만들 수 없습니다. ${next}`, { cause: error });
    }
    throw error;
  } finally { rmSync(temp, { recursive: true, force: true }); }
  return { count: times.length, report, sheets };
}
