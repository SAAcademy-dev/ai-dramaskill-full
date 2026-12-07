import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { probe } from './join-clips.mjs';

test('대사는 중앙에 놓고 안내 문구와 사용자가 지정한 ASS 위치는 보존한다', t => {
  const project = mkdtempSync(join(tmpdir(), 'drama-caption-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = name => join(project, name);
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v','error', ...args]);
  ffmpeg('-f','lavfi','-i','color=black:s=180x320:r=12:d=1','-c:v','libx264',path('video.mp4'));
  writeFileSync(path('대사.srt'), '1\n00:00:00,000 --> 00:00:01,000\n대사 검수\n');
  for (const [extension, style, keep] of [
    ['srt'], ['ass', 'Default'], ['ass', 'Dialogue'], ['ass', '대사'], ['ass', 'Default', true],
  ]) {
    if (style) writeFileSync(path('대사.ass'), [
      '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 180', 'PlayResY: 320',
      '[V4+ Styles]', 'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
      `Style: ${style},Malgun Gothic,18,&H0000FF00,&H0,&H0,&H0,-1,0,0,0,100,100,0,0,1,1,0,2,8,8,12,1`,
      'Style: CTA,Malgun Gothic,18,&H00FF0000,&H0,&H0,&H0,-1,0,0,0,100,100,0,0,1,1,0,7,8,8,12,1',
      '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text',
      `Dialogue: 0,0:00:00.00,0:00:01.00,${style},,0,0,0,,대사 검수`,
      'Dialogue: 1,0:00:00.00,0:00:01.00,CTA,,0,0,0,,안내',
    ].join('\n'));
    const output = path([extension, style, keep].filter(Boolean).join('-') + '.mp4');
    const args = ['--subtitles', path('대사.' + extension)];
    if (keep) args.push('--keep-ass-position');
    execFileSync(process.execPath, [fileURLToPath(new URL('./edit-final.mjs', import.meta.url)), path('video.mp4'), output, ...args]);
    const rgb = ffmpeg('-i',output,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
    const xs = [], ys = [], noticeRows = [];
    for (let i = 0; i < rgb.length; i += 3) {
      const [red, green, blue] = rgb.subarray(i, i + 3);
      const visible = extension === 'srt' ? Math.min(red, green, blue) > 120 : green > 110 && green > Math.max(red, blue) + 60;
      if (blue > 110 && blue > Math.max(red, green) + 60) noticeRows.push(Math.floor(i / 3 / 180));
      if (visible) {
        xs.push((i / 3) % 180);
        ys.push(Math.floor(i / 3 / 180));
      }
    }
    assert.ok(xs.length > 0, extension + ' 지정 색상 글자 표시');
    assert.ok(Math.abs((Math.max(...xs) + Math.min(...xs)) / 2 - 90) < 6, '가로 중앙');
    if (keep) assert.ok(Math.min(...ys) > 255, '작품에 지정한 하단 정렬');
    else assert.ok(Math.abs((Math.max(...ys) + Math.min(...ys)) / 2 - 160) < 6, '세로 중앙');
    if (style) assert.ok(noticeRows.length && Math.max(...noticeRows) < 60, '안내 문구의 상단 위치');
  }
});

test('자막·효과음·배경음악을 합치고 원본 대사와 영상 길이를 보존한다', t => {
  const project = mkdtempSync(join(tmpdir(), 'drama-audio-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = name => join(project, name);
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  const edit = (input, output, ...args) => execFileSync(process.execPath,
    [fileURLToPath(new URL('./edit-final.mjs', import.meta.url)), path(input), path(output), ...args], { stdio: 'pipe' });
  ffmpeg('-f', 'lavfi', '-i', 'color=black:s=180x320:r=24:d=2',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:v', 'libx264', '-c:a', 'aac', path('원본.mp4'));
  ffmpeg('-i', path('원본.mp4'), '-map', '0:v', '-c', 'copy', path('무음.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=670:duration=0.5', path('배경 음악.wav'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=930:duration=0.3', path('효과음.wav'));
  writeFileSync(path('말자막.srt'), '1\n00:00:00,000 --> 00:00:01,000\nDialogue\n');
  const mix = ['--music', path('배경 음악.wav'), '-18', '--sfx', path('효과음.wav'), '1', '-6'];
  edit('원본.mp4', '완성.mp4', '--subtitles', path('말자막.srt'), ...mix);
  assert.ok(Math.abs(probe(path('완성.mp4')).duration - 2) < 0.001);

  const peak = (file, start, hz) => {
    const bytes = ffmpeg('-ss', String(start), '-i', path(file), '-t', '0.125', '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', 'pipe:1');
    let sine = 0, cosine = 0;
    for (let i = 0; i < bytes.length / 2; i++) {
      const sample = bytes.readInt16LE(i * 2) / 32768;
      const angle = 2 * Math.PI * i * hz / 8000;
      sine += sample * Math.sin(angle);
      cosine += sample * Math.cos(angle);
    }
    return 4 * Math.hypot(sine, cosine) / bytes.length;
  };
  assert.ok(peak('완성.mp4', 0.25, 440) > 0.04, '원본 대사 트랙 유지');
  assert.ok(peak('완성.mp4', 1.65, 670) > 0.008, '짧은 음악이 합본 뒤까지 이어짐');
  assert.ok(peak('완성.mp4', 1.05, 930) > 0.02, '효과음은 지정 시각에 들림');
  assert.ok(peak('완성.mp4', 0.5, 930) < 0.006 && peak('완성.mp4', 1.55, 930) < 0.006, '효과음은 지정 구간에만 들림');
  edit('무음.mp4', '무음 편집.mp4', '--sfx', path('효과음.wav'), '1.8', '-6');
  const videoHash = file => ffmpeg('-i', path(file), '-map', '0:v:0', '-c', 'copy', '-f', 'hash', 'pipe:1');
  assert.deepEqual(videoHash('무음 편집.mp4'), videoHash('무음.mp4'), '소리만 편집하면 영상 스트림 복사');
  assert.ok(peak('무음 편집.mp4', 1.825, 930) > 0.02);
  assert.ok(probe(path('무음 편집.mp4')).playbackDuration <= 2.001, '영상 밖의 효과음은 제거');
  assert.throws(() => edit('원본.mp4', '실패.mp4', '--sfx', path('효과음.wav'), '2', '-6'), /시작 초/);
  assert.equal(existsSync(path('실패.mp4')), false);
  assert.throws(() => edit('원본.mp4', '원본.mp4', ...mix), /이미 있습니다/);
});

test('투명 PNG를 지정 구간에서만 합성하며 음원과 함께 사용할 수 있다', t => {
  const dir = mkdtempSync(join(tmpdir(), 'drama-png-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = name => join(dir, name);
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v', 'error', ...args]);
  const edit = (output, ...args) => execFileSync(process.execPath,
    [fileURLToPath(new URL('./edit-final.mjs', import.meta.url)), path('원본.mp4'), path(output), ...args],
    { stdio: 'pipe' });
  ffmpeg('-f', 'lavfi', '-i', 'color=black:s=32x32:r=12:d=2', '-c:v', 'libx264', path('원본.mp4'));
  ffmpeg('-f', 'lavfi', '-i', 'sine=frequency=440:duration=0.5', path('효과음.wav'));
  const png = path('카톡 % 표기.png');
  ffmpeg('-f', 'lavfi', '-i', "nullsrc=s=32x32,format=rgba,geq=r=255:g=0:b=0:a='if(lt(X,16),255,0)'",
    '-frames:v', '1', '-update', '1', png);
  edit('완성.mp4', '--overlay-png', png, '0.5', '1', '--overlay-png', png, '1.5', '1.75',
    '--sfx', path('효과음.wav'), '0.5', '-6');
  const pixel = time => {
    const frame = ffmpeg('-ss', time, '-i', path('완성.mp4'), '-frames:v', '1', '-pix_fmt', 'rgb24',
      '-f', 'rawvideo', 'pipe:1');
    return [frame[3 * (8 + 8 * 32)], frame[3 * (24 + 8 * 32)]];
  };
  for (const time of ['0', '1', '1.75']) assert.ok(pixel(time).every(red => red < 30), time);
  for (const time of ['0.5', '1.5']) {
    const [solid, transparent] = pixel(time);
    assert.ok(solid > 170 && transparent < 30, time);
  }
  assert.equal(probe(path('완성.mp4')).duration, 2);
  assert.ok(probe(path('완성.mp4')).audio);
  assert.throws(() => edit('실패.mp4', '--overlay-png', png, '1', '3'), /시작 초/);
  assert.equal(existsSync(path('실패.mp4')), false);
});
