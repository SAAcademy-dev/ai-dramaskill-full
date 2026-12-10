import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { probe, speechIssue } from './join-clips.mjs';
import { readJson } from './project-files.mjs';

export const speechEvidenceFile = 'clips/higgsfield/발화확인.json';
const words = value => String(value ?? '').normalize('NFC').replace(/[\s\p{P}]/gu, '');

// The confirmation ID already binds the current episode, receipt and all media hashes.
export function studentSpeech(project, { confirmation, shots }) {
  if (confirmation?.kind !== 'clips' || !confirmation.files?.length || confirmation.files.length !== shots?.length) return null;
  const path = join(project, speechEvidenceFile);
  const record = existsSync(path) ? readJson(path) : null;
  const evidence = record?.id === confirmation.id && Array.isArray(record.cuts) ? record.cuts : [];
  const cuts = shots.flatMap((shot, index) => {
    if (!shot.lines?.length) return [];
    const file = confirmation.files[index];
    const matches = evidence.filter(entry => entry?.cut === shot.cut && entry.file === file);
    const entry = matches.length === 1 ? matches[0] : undefined;
    const listen = entry?.method === '직접 청취' || entry?.method === '자동 전사';
    const expected = shot.lines.map(line => line.text).join(' ');
    const info = probe(join(project, file));
    const status = speechIssue(info, 0, info.duration) || (listen && entry.status === '발화 없음') ? '발화 없음'
      : listen && entry.status === '미확인' ? '미확인'
      : listen && entry.status === '발화 확인' && words(entry.text) === words(expected) ? '발화 확인'
      : listen && entry.status === '발화 확인' && words(entry.text) ? '대사 불일치' : '확인 필요';
    return [{ cut: shot.cut, file, expected, status }];
  });
  const issue = cuts.find(row => row.status === '발화 없음' || row.status === '대사 불일치');
  const pending = cuts.filter(row => row.status !== '발화 확인');
  return { id: confirmation.id, file: speechEvidenceFile, cuts, complete: pending.length === 0,
    ...(issue ? { actor: 'user', next: `${issue.cut}번 컷에 ${issue.status === '발화 없음' ? '실제 발화가 없습니다' : '예정 대사와 다른 발화가 있습니다'}. 원래 대사를 후시녹음으로 보완할지 알려 주세요.` }
      : pending.some(row => row.status === '미확인') ? { actor: 'user', next: `${pending.map(row => row.cut).join(', ')}번 컷에서 실제 대사가 들리는지 확인해 알려 주세요.` }
      : pending.length ? { actor: 'agent', next: `${pending.map(row => row.cut).join(', ')}번 컷의 오디오를 직접 듣거나 자동 전사해 ${speechEvidenceFile}에 실제 발화 결과를 기록하세요.` } : {}) };
}
