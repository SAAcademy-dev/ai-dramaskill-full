/**
 * 참고 영상 받아쓰기. faster_whisper가 설치된 경우에만 동작한다.
 *
 *   node scripts/transcribe.mjs <영상> <결과.json> [--model small]
 *
 * 결과: { tool: 'faster_whisper', language, segments: [{ start, end, text }] }
 * 설치돼 있지 않으면 종료 코드 2로 끝난다. 이때는 대사를 지어내지 말고 사용자에게 받는다.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { transcriber } from './reference.mjs';

const [video, out, ...rest] = process.argv.slice(2);
if (!video || !out) {
  console.error('사용법: node scripts/transcribe.mjs <영상> <결과.json> [--model small]');
  process.exit(1);
}
const model = rest[rest.indexOf('--model') + 1] && rest.includes('--model') ? rest[rest.indexOf('--model') + 1] : 'small';
const python = transcriber();
if (!python) {
  console.error('faster_whisper가 없습니다. 대사가 들리는 컷은 미확인으로 두고 사용자에게 대사를 받으세요.');
  process.exit(2);
}
const code = `
import json, sys
from faster_whisper import WhisperModel
m = WhisperModel(sys.argv[2], device="auto", compute_type="int8")
segs, info = m.transcribe(sys.argv[1], language="ko", vad_filter=True)
print(json.dumps({"language": info.language, "segments": [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segs]}, ensure_ascii=False))
`;
const run = spawnSync(python, ['-c', code, video, model], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
if (run.status !== 0) {
  console.error(run.stderr || '받아쓰기에 실패했습니다.');
  process.exit(1);
}
const result = { tool: 'faster_whisper', ...JSON.parse(run.stdout) };
writeFileSync(out, JSON.stringify(result, null, 2) + '\n');
console.log(`${result.segments.length}개 구간을 받아 적었습니다: ${out}`);
