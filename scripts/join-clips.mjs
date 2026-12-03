import { execFileSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function probe(path) {
  const info = JSON.parse(execFileSync('ffprobe', [
    '-v', 'error', '-show_streams', '-show_format', '-of', 'json', path,
  ], { encoding: 'utf8', windowsHide: true }));
  const video = info.streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audio = info.streams.find((stream) => stream.codec_type === 'audio');
  const duration = Number(video?.duration) || Number(info.format?.duration);
  if (!video?.width || !video.height || !Number.isFinite(duration) || duration <= 0) {
    throw new Error(`영상의 크기 또는 길이를 확인할 수 없습니다: ${path}`);
  }
  const videoStart = Number(video.start_time ?? 0) - Number(info.format?.start_time ?? 0);
  return { path, video, audio, duration, videoStart, playbackDuration: Number(info.format?.duration) || duration };
}

export function joinClips(output, inputs) {
  if (!output || extname(output).toLowerCase() !== '.mp4' || !inputs.length) {
    throw new Error('사용법: node scripts/join-clips.mjs <결과.mp4> <01.mp4> [02.mp4 ...]');
  }
  if (existsSync(output)) throw new Error(`이미 결과 파일이 있습니다: ${output}`);
  const clips = inputs.map(probe);
  const first = clips[0].video;
  const rotation = first.side_data_list?.find((data) => Number.isFinite(data.rotation))?.rotation ?? 0;
  const [displayWidth, displayHeight] = Math.abs(rotation) % 180 === 90
    ? [first.height, first.width] : [first.width, first.height];
  const width = Math.ceil(displayWidth / 2) * 2;
  const height = Math.ceil(displayHeight / 2) * 2;
  const filters = [];
  const streams = [];
  for (const [index, { video, audio, duration }] of clips.entries()) {
    filters.push(
      `[${index}:${video.index}]setpts=PTS-STARTPTS,fps=24,`
      + `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,`
      + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v${index}]`,
    );
    const inputAudio = audio
      ? `[${index}:${audio.index}]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,apad`
      : 'anullsrc=r=48000:cl=stereo';
    filters.push(`${inputAudio},atrim=duration=${duration}[a${index}]`);
    streams.push(`[v${index}][a${index}]`);
  }
  filters.push(`${streams.join('')}concat=n=${clips.length}:v=1:a=1[v][a]`);
  mkdirSync(dirname(output), { recursive: true });
  const tempDir = mkdtempSync(join(dirname(output), '.join-'));
  try {
    const tempFile = join(tempDir, 'episode.mp4');
    execFileSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-nostdin',
      ...clips.flatMap(({ path }) => ['-i', path]),
      '-filter_complex', filters.join(';'), '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', tempFile,
    ], { stdio: 'inherit', windowsHide: true });
    probe(tempFile);
    // 같은 이름의 파일이 실행 중 생겨도 덮어쓰지 않습니다.
    linkSync(tempFile, output);
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) try {
  const [output, ...inputs] = process.argv.slice(2);
  joinClips(output && resolve(output), inputs.map((path) => resolve(path)));
  console.log(`합본 저장: ${resolve(output)}`);
} catch (error) {
  const message = error.code === 'ENOENT' && ['ffmpeg', 'ffprobe'].includes(error.path)
    ? 'FFmpeg와 ffprobe를 설치하고 PATH에 추가하세요.'
    : error.message;
  console.error(message);
  process.exitCode = 1;
}
