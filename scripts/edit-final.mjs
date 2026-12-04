import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, linkSync, mkdtempSync, rmSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { probe } from './join-clips.mjs';

// 자막 필터에는 고정된 상대 경로를 전달해 한글·공백·콜론이 있는 파일명도 처리한다.
function edit([input, output, ...args]) {
  if (!input || !output || !args.length || !output.toLowerCase().endsWith('.mp4')) {
    throw new Error('사용법: node scripts/edit-final.mjs 원본.mp4 새파일.mp4 [--fade 경계초 길이초] [--subtitles 자막.srt 또는 자막.ass] [--keep-ass-position]');
  }
  if (existsSync(output)) throw new Error('출력 파일이 이미 있습니다. 새 파일명을 지정하세요.');
  const { duration, video } = probe(input);
  const filters = [];
  let subtitles;
  let keepAssPosition = false;
  while (args.length) {
    const option = args.shift();
    if (option === '--subtitles' && args[0] && !subtitles) subtitles = resolve(args.shift());
    else if (option === '--keep-ass-position' && !keepAssPosition) keepAssPosition = true;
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
    execFileSync('ffmpeg', ['-v', 'error', '-nostdin', '-i', resolve(input), '-map', `0:${video.index}`,
      '-map', '0:a?', '-vf', filters.join(','), '-c:v', 'libx264', '-c:a', 'copy', '-movflags', '+faststart', temp], { cwd: dir });
    probe(temp);
    linkSync(temp, resolve(output));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

try { edit(process.argv.slice(2)); }
catch (error) { console.error(error.message); process.exitCode = 1; }
