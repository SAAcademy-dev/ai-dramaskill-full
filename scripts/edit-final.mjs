import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { probe } from './join-clips.mjs';

// 자막 필터에는 고정된 상대 경로를 전달해 한글·공백·콜론이 있는 파일명도 처리한다.
function edit([input, output, ...args]) {
  if (!input || !output || !args.length || !output.toLowerCase().endsWith('.mp4')) {
    throw new Error('사용법: node scripts/edit-final.mjs 원본.mp4 새파일.mp4 [--overlay-png 이미지 시작초 종료초] [--fade 경계초 길이초] [--subtitles 자막파일] [--keep-ass-position] [--sfx 음원 시작초 음량dB] [--music 음원 음량dB]');
  }
  if (existsSync(output)) throw new Error('출력 파일이 이미 있습니다. 새 파일명을 지정하세요.');
  const { duration, video, audio } = probe(input);
  const filters = [];
  const overlays = [];
  const tracks = [];
  let subtitles;
  let keepAssPosition = false;
  while (args.length) {
    const option = args.shift();
    if (option === '--subtitles' && args[0] && !subtitles) subtitles = resolve(args.shift());
    else if (option === '--keep-ass-position' && !keepAssPosition) keepAssPosition = true;
    else if (option === '--overlay-png') {
      const file = args.shift();
      const start = Number(args.shift());
      const end = Number(args.shift());
      if (!file || extname(file).toLowerCase() !== '.png' || !existsSync(file) || !statSync(file).isFile() ||
          !(start >= 0 && start < end && end <= duration)) {
        throw new Error('PNG 파일과 영상 범위 안의 시작 초·종료 초를 확인하세요.');
      }
      overlays.push({ file: resolve(file), start, end });
    }
    else if (option === '--sfx' || option === '--music') {
      const file = args.shift();
      const loop = option === '--music';
      const start = loop ? 0 : Number(args.shift());
      const volume = Number(args.shift());
      if (!file || !existsSync(file) || !statSync(file).isFile() || !(start >= 0 && start < duration) || !Number.isFinite(volume)) {
        throw new Error('음원 파일, 영상 안의 시작 초, 음량(dB)을 확인하세요: ' + option);
      }
      tracks.push({ file: resolve(file), loop, start, volume });
    }
    else if (option === '--fade') {
      const boundary = Number(args.shift());
      const length = Number(args.shift());
      if (!Number.isFinite(boundary) || !(length > 0 && boundary >= length && boundary + length <= duration)) {
        throw new Error('페이드 길이와 경계는 원본 영상 범위 안에 있어야 합니다.');
      }
      filters.push(`fade=t=out:st=${boundary - length}:d=${length}:enable='lt(t,${boundary})'`, `fade=t=in:st=${boundary}:d=${length}:enable='gte(t,${boundary})'`);
    } else throw new Error('편집 옵션 또는 값이 잘못되었습니다: ' + option);
  }
  const extension = extname(subtitles ?? '').toLowerCase();
  const styled = extension === '.ass' || extension === '.ssa';
  if (keepAssPosition && !styled) throw new Error('--keep-ass-position에는 ASS 또는 SSA 자막 파일이 필요합니다.');
  const dir = mkdtempSync(join(dirname(resolve(output)), '.edit-'));
  try {
    if (subtitles) {
      const name = styled ? 'captions' + extension : 'captions.srt';
      copyFileSync(subtitles, join(dir, name));
      // libass의 force_style에는 SSA 정렬 번호 10이 화면 중앙이다.
      const alignment = styled ? 'Default.Alignment=10,Dialogue.Alignment=10,대사.Alignment=10' : 'Alignment=10';
      filters.push(`subtitles=${name}` + (keepAssPosition ? '' : `:force_style='${alignment}'`));
    }
    const temp = join(dir, 'edited.mp4');
    const graph = [];
    let videoMap = `0:${video.index}`;
    const trackInputs = tracks.flatMap(({ file, loop }) => [...(loop ? ['-stream_loop', '-1'] : []), '-i', file]);
    const overlayInputs = overlays.flatMap(({ file }) => ['-f', 'image2', '-pattern_type', 'none', '-i', file]);
    if (overlays.length) {
      overlays.forEach(({ start, end }, i) => {
        const layer = tracks.length + i + 1;
        const next = `[overlay${i}]`;
        const base = i === 0 ? `[${videoMap}]` : videoMap;
        graph.push(`${base}[${layer}:v:0]overlay=enable='gte(t,${start})*lt(t,${end})'${next}`);
        videoMap = next;
      });
      if (filters.length) {
        graph.push(videoMap + filters.join(',') + '[picture]');
        videoMap = '[picture]';
      }
    }
    if (tracks.length) graph.push(audioMix(tracks, duration, video, audio));
    const graphOptions = graph.length ? ['-filter_complex', graph.join(';')] : [];
    const videoOptions = [
      ...(!overlays.length && filters.length ? ['-vf', filters.join(',')] : []),
      '-c:v', overlays.length || filters.length ? 'libx264' : 'copy',
    ];
    const audioOptions = tracks.length ? ['-map', '[mix]', '-c:a', 'aac', '-b:a', '192k']
      : ['-map', '0:a?', '-c:a', 'copy'];
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-nostdin', '-i', resolve(input), ...trackInputs, ...overlayInputs,
      ...(overlays.length ? ['-filter_complex_threads', '1'] : []), ...graphOptions, '-map', videoMap,
      ...videoOptions, ...audioOptions, '-movflags', '+faststart', temp], { cwd: dir });
    probe(temp);
    linkSync(temp, resolve(output));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

function audioMix(tracks, duration, video, audio) {
  const normalize = 'aresample=48000,aformat=channel_layouts=stereo,asetpts=PTS-STARTPTS';
  const filters = [];
  const labels = [];
  if (audio) {
    const offset = Number(audio.start_time ?? 0) - Number(video.start_time ?? 0);
    filters.push(`[0:${audio.index}]${normalize},atrim=start=${Math.max(0, -offset)},asetpts=PTS-STARTPTS,adelay=${Math.round(Math.max(0, offset) * 1000)}:all=1[original]`);
    labels.push('[original]');
  }
  tracks.forEach(({ start, volume }, i) => {
    const label = `[sound${i}]`;
    filters.push(`[${i + 1}:a:0]${normalize},atrim=duration=${duration - start},volume=${volume}dB,adelay=${Math.round(start * 1000)}:all=1${label}`);
    labels.push(label);
  });
  // 영상 길이에 맞춰 자르며, 원래 대사 음량을 트랙 수에 따라 낮추지 않는다.
  filters.push(labels.join('') + `amix=inputs=${labels.length}:normalize=0,alimiter=limit=0.98:level=false:latency=true,apad,atrim=duration=${duration}[mix]`);
  return filters.join(';');
}

try { edit(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
