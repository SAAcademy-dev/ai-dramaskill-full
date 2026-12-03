import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('일반 자막은 화면 중앙에 표시하고 ASS 자막은 작품별 스타일을 유지한다', t => {
  const project = mkdtempSync(join(tmpdir(), 'drama-caption-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const path = name => join(project, name);
  const ffmpeg = (...args) => execFileSync('ffmpeg', ['-v','error', ...args]);
  ffmpeg('-f','lavfi','-i','color=black:s=180x320:r=12:d=1','-c:v','libx264',path('video.mp4'));
  writeFileSync(path('대사.srt'), '1\n00:00:00,000 --> 00:00:01,000\n대사 검수\n');
  writeFileSync(path('대사.ass'), [
    '[Script Info]', 'ScriptType: v4.00+', 'PlayResX: 180', 'PlayResY: 320',
    '[V4+ Styles]', 'Format: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding',
    'Style: Dialogue,Malgun Gothic,18,&H0000FF00,&H0,&H0,&H0,-1,0,0,0,100,100,0,0,1,1,0,2,8,8,12,1',
    '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text', 'Dialogue: 0,0:00:00.00,0:00:01.00,Dialogue,,0,0,0,,대사 검수',
  ].join('\n'));
  for (const extension of ['srt', 'ass']) {
    const output = path(extension + '.mp4');
    execFileSync(process.execPath, [fileURLToPath(new URL('./edit-final.mjs', import.meta.url)), path('video.mp4'), output, '--subtitles', path('대사.' + extension)]);
    const rgb = ffmpeg('-i',output,'-frames:v','1','-pix_fmt','rgb24','-f','rawvideo','pipe:1');
    const xs = [], ys = [];
    for (let i = 0; i < rgb.length; i += 3) {
      const [red, green, blue] = rgb.subarray(i, i + 3);
      const visible = extension === 'srt' ? Math.min(red, green, blue) > 120 : green > 110 && green > Math.max(red, blue) + 60;
      if (visible) {
        xs.push((i / 3) % 180);
        ys.push(Math.floor(i / 3 / 180));
      }
    }
    assert.ok(xs.length > 0, extension + ' 지정 색상 글자 표시');
    assert.ok(Math.abs((Math.max(...xs) + Math.min(...xs)) / 2 - 90) < 6, '가로 중앙');
    if (extension === 'srt') assert.ok(Math.abs((Math.max(...ys) + Math.min(...ys)) / 2 - 160) < 6, '세로 중앙');
    else assert.ok(Math.min(...ys) > 255, 'ASS에 지정한 하단 정렬');
  }
});
