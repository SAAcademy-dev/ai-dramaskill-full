import { spawnSync } from 'node:child_process';
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { basename, dirname, extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function probe(path) {
  const run = spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', path],
    { encoding: 'utf8', windowsHide: true });
  if (run.error) throw run.error;
  const recover = `${basename(path)}의 영상을 읽을 수 없습니다. 이 파일만 원래 내보낸 곳에서 다시 받으세요.`;
  if (run.status !== 0) throw new Error(recover);
  const info = JSON.parse(run.stdout);
  if (!Array.isArray(info.streams)) throw new Error(recover);
  const video = info.streams.find((stream) => stream.codec_type === 'video' && !stream.disposition?.attached_pic);
  const audio = info.streams.find((stream) => stream.codec_type === 'audio');
  if (!video?.width || !video.height) throw new Error(recover);
  let duration = Number(video.duration);
  if (!(duration > 0)) {
    // 스트림 길이를 생략한 내보내기에서 긴 오디오를 영상 길이로 잘못 사용하지 않는다.
    const packets = spawnSync('ffprobe', ['-v', 'error', '-select_streams', String(video.index), '-show_entries',
      'packet=pts_time,duration_time', '-of', 'csv=p=0', path], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, windowsHide: true });
    if (packets.error) throw packets.error;
    if (packets.status !== 0) throw new Error(recover);
    let first = Infinity, last = -Infinity;
    for (const line of packets.stdout.trim().split(/\r?\n/)) {
      const [at, length] = line.split(',').map(parseFloat);
      if (!Number.isFinite(at)) continue;
      first = Math.min(first, at);
      last = Math.max(last, at + (length > 0 ? length : frameSeconds(video)));
    }
    duration = last - first;
  }
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(recover);
  const videoStart = Number(video.start_time ?? 0) - Number(info.format?.start_time ?? 0);
  return { path, video, audio, duration, videoStart, playbackDuration: Number(info.format?.duration) || duration };
}

export function frameSeconds(video) {
  const [num, den] = String(video.avg_frame_rate).split('/').map(Number);
  return num > 0 && den > 0 ? den / num : 1 / 24;
}

// 시작점과 끝점을 각각 표시 프레임에 맞추면 길이는 floor 또는 ceil 프레임이다.
export function fitsFrames(seconds, planned, frame) {
  const frames = planned / frame;
  return seconds >= Math.floor(frames + 1e-6) * frame - 0.00001
    && seconds <= Math.ceil(frames - 1e-6) * frame + 0.00001;
}

export function confirmed(text) {
  if (typeof text !== 'string' || !text.trim() || /^(?:[\s.?!…-]+|없음|미입력|모름|확인|승인|정상|완료|ok|yes|n\/a|tbd|none)[.!]?$/iu.test(text.trim())) return false;
  const note = text.replace(/(?:미확인|불일치|누락)(?:된)?\s*(?:항목|구간|대사)?\s*(?:이|은|가)?\s*없(?:음|습니다|다)/gu, '');
  return !/(미\s*(확인|검수|승인|청취|시청|실행)|미정|불일치|확인\s*(필요|불가|대기|중|전|예정|안\s*(됨|함)|못)|(?:확인하|확인되|듣|보|재생하|청취하)지\s*(못|않)|(?:대사|장면|말끝)\s*(?:누락됨|누락됐|빠졌|잘렸)|수정\s*필요|(?:볼|들을|확인할)\s*수\s*없|(?:안|못)\s*들[었린리]|\b(?:unconfirmed|unchecked|unverified|pending|unknown|todo)\b|not\s+(?:checked|reviewed|heard|verified))/iu.test(note);
}

export function approved(entry) {
  return confirmed(entry?.approvedBy) && confirmed(entry?.reason);
}

export function editRangeIssue(info, range, plannedSeconds) {
  const { sourceIn, sourceOut } = range === undefined ? { sourceIn: 0, sourceOut: info.duration } : range ?? {};
  if (!Number.isFinite(sourceIn) || !Number.isFinite(sourceOut)
      || sourceIn < 0 || sourceOut <= sourceIn || sourceIn >= info.duration || sourceOut > info.duration + 0.001) {
    return 'sourceIn과 sourceOut에 원본 안의 시작 초와 끝 초를 순서대로 적으세요.';
  }
  const used = Math.min(sourceOut, info.duration) - sourceIn;
  if (Number.isFinite(plannedSeconds) && !fitsFrames(used, plannedSeconds, frameSeconds(info.video)) && !approved(range)) {
    return `콘티 ${plannedSeconds}초, 사용 구간 ${sourceIn}–${sourceOut}초(${+used.toFixed(3)}초)입니다. `
      + (used < plannedSeconds ? '원본에서 빠진 대사나 행동을 확인하세요.' : '원본에서 사용할 구간을 확인하세요.');
  }
  return null;
}

// 시작·끝은 영상 첫 프레임 기준이다. 0이 아닌 신호의 존재만 검사한다.
export function speechIssue(info, start, end) {
  if (!info.audio) return '오디오 트랙이 없습니다';
  const offset = Number(info.video.start_time ?? 0) - Number(info.audio.start_time ?? 0);
  if (end + offset <= 0) return '사용 구간에 소리가 없습니다';
  const trim = `asetpts=PTS-STARTPTS,atrim=start=${Math.max(0, start + offset)}:end=${end + offset}`;
  const run = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-nostdin', '-xerror', '-i', info.path,
    '-map', `0:${info.audio.index}`, '-af', trim + ',astats=measure_perchannel=none:measure_overall=Peak_level', '-f', 'null', '-'],
  { encoding: 'utf8', windowsHide: true });
  if (run.error) throw run.error;
  if (run.status !== 0) throw new Error(`${basename(info.path)}의 오디오를 읽을 수 없습니다. 이 파일만 다시 받으세요.`);
  return Number.isFinite(parseFloat(run.stderr.match(/Peak level dB:\s*(\S+)/)?.[1])) ? null : '사용 구간 전체가 무음입니다';
}

export function clipDialogueIssue(info, range, cuts) {
  if (!cuts?.some(cut => cut.lines.length)) return null;
  if (!info.audio) return `${cuts.find(c => c.lines.length).cut}번 대사 컷에 오디오 트랙이 없습니다. 대사가 든 원본을 다시 받으세요.`;
  const start = range?.sourceIn ?? 0;
  const end = range?.sourceOut ?? info.duration;
  const planned = cuts.reduce((total, cut) => total + cut.seconds, 0);
  let at = 0;
  let offsets = cuts.slice(0, -1).map(cut => (at += cut.seconds));
  if (offsets.length && !fitsFrames(end - start, planned, frameSeconds(info.video))) {
    offsets = range?.cutEnds;
    if (!Array.isArray(offsets) || offsets.length !== cuts.length - 1 || offsets.some((at, i) =>
      !Number.isFinite(at) || at <= (offsets[i - 1] ?? 0) || at >= end - start)) {
      return '길이를 바꾼 카드입니다. 선택한 구간에서 실제로 화면이 바뀌는 시각을 확인하세요.';
    }
  }
  const times = [start, ...offsets.map(at => start + at), end];
  for (const [i, cut] of cuts.entries()) {
    if (!cut.lines.length) continue;
    const issue = speechIssue(info, times[i], times[i + 1]);
    if (issue) return `${cut.cut}번 대사 컷(${+times[i].toFixed(3)}–${+times[i + 1].toFixed(3)}초)에 ${issue}. 대사가 든 원본을 다시 받으세요.`;
  }
  return null;
}

export function joinClips(output, inputs, ranges = [], cutPlans = []) {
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
    const range = ranges[index];
    const plan = cutPlans[index];
    const planned = plan?.reduce((sum, cut) => sum + cut.seconds, 0);
    const issue = editRangeIssue(clips[index], range, planned) || clipDialogueIssue(clips[index], range, plan);
    if (issue) throw new Error(`${inputs[index]} · ${issue}`);
    const start = range?.sourceIn ?? 0;
    const end = Math.min(range?.sourceOut ?? duration, duration);
    const length = end - start;
    const trim = range ? `trim=start=${start}:end=${end},setpts=PTS-STARTPTS,` : '';
    filters.push(
      `[${index}:${video.index}]setpts=PTS-STARTPTS,${trim}fps=24,`
      + `scale=${width}:${height}:force_original_aspect_ratio=decrease:force_divisible_by=2,`
      + `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v${index}]`,
    );
    const offset = (Number(audio?.start_time) || 0) - (Number(video.start_time) || 0);
    const inputAudio = audio
      ? `[${index}:${audio.index}]asetpts=PTS-STARTPTS+(${offset})/TB,aresample=48000:first_pts=0,`
        + `aformat=channel_layouts=stereo,apad,atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS`
      : 'anullsrc=r=48000:cl=stereo';
    filters.push(`${inputAudio},atrim=duration=${length}[a${index}]`);
    streams.push(`[v${index}][a${index}]`);
  }
  filters.push(`${streams.join('')}concat=n=${clips.length}:v=1:a=1[v][a]`);
  mkdirSync(dirname(output), { recursive: true });
  const tempDir = mkdtempSync(join(dirname(output), '.join-'));
  try {
    const tempFile = join(tempDir, 'episode.mp4');
    const run = spawnSync('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-xerror',
      ...clips.flatMap(({ path }) => ['-i', path]),
      '-filter_complex', filters.join(';'), '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-c:a', 'aac', '-movflags', '+faststart', tempFile,
    ], { encoding: 'utf8', windowsHide: true });
    if (run.error) throw run.error;
    if (run.status !== 0) {
      for (const file of inputs) {
        const decode = spawnSync('ffmpeg', ['-v', 'error', '-nostdin', '-xerror', '-i', file, '-f', 'null', '-'], { windowsHide: true });
        if (decode.error) throw decode.error;
        if (decode.status !== 0) throw new Error(`${basename(file)}을 끝까지 재생할 수 없습니다. 이 클립만 다시 받으세요.`);
      }
      throw new Error(`${basename(output)} 합본을 저장할 수 없습니다. 저장 위치와 FFmpeg 인코더를 확인하세요. ${run.stderr.trim().split(/\r?\n/).at(-1)}`);
    }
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
    ? `${error.path}를 찾을 수 없습니다. 설치한 뒤 ${error.path} -version으로 확인하세요.`
    : error.message;
  console.error(message);
  process.exitCode = 1;
}
