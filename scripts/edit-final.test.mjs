import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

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
