import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';

function timecode(seconds) {
  const ms = Math.round(seconds * 1000);
  const pad = value => String(value).padStart(2, '0');
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor(ms / 60000) % 60)}:${pad(Math.floor(ms / 1000) % 60)}.${String(ms % 1000).padStart(3, '0')}`;
}

// ffprobe의 표시 순서와 ffmpeg select의 n은 모두 0부터 시작한다.
export function captureTransitions(project, id, videoIndex, marks) {
  if (!marks.length) return [];
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error('최종 영상의 검수 ID를 확인하세요.');
  const video = resolve(project, 'final.mp4');
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-select_streams', String(videoIndex),
    '-show_entries', 'frame=best_effort_timestamp_time:format=start_time', '-of', 'json', video],
  { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true }));
  const start = Math.round(Number(info.format?.start_time ?? 0) * 1e6);
  const times = info.frames.map(frame => Math.round(Number(frame.best_effort_timestamp_time) * 1e6) - start);
  if (times.some((t, i) => !Number.isFinite(t) || (i > 0 && t < times[i - 1]))) {
    throw new Error('최종 영상의 프레임 표시 시각을 확인할 수 없습니다.');
  }

  const folder = `검수프레임/${id.slice(0, 16)}`;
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
