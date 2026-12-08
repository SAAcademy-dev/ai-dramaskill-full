const text = value => typeof value === 'string' && value.trim().length > 0;
const cueTypes = ['music', 'foley', 'room_tail', 'protect_dialogue'];

export function validateSoundEdit(sheet, episode) {
  if (sheet?.version !== 'sound-edit/1' || sheet.episodeId !== episode.episodeId || sheet.durationSec !== episode.duration) {
    throw new Error('음향 큐시트의 버전·회차·길이를 현재 episode.json과 맞추세요.');
  }
  if (sheet.render !== false || sheet.defaultMode !== 'dry') {
    throw new Error('음향 큐시트는 원음 기준(dry)의 계획으로 저장하세요.');
  }
  const shots = new Map(episode.shots.map(shot => [shot.id, shot]));
  if (!Array.isArray(sheet.beats) || sheet.beats.length !== shots.size ||
      !episode.shots.every((shot, i) => sheet.beats[i]?.shot === shot.id && text(sheet.beats[i].question))) {
    throw new Error('음향 큐시트에 현재 컷 순서대로 관객의 질문을 적으세요.');
  }
  if (!Array.isArray(sheet.cues)) throw new Error('음향 큐시트에 cues 배열이 필요합니다.');
  for (const cue of sheet.cues) {
    const shot = shots.get(cue?.anchorShot);
    if (!shot || !Number.isFinite(cue.start) || !Number.isFinite(cue.end) || cue.start < shot.start ||
        cue.start >= shot.end || cue.end <= cue.start || cue.end > episode.duration) {
      throw new Error('음향 큐 시작·종료를 회차와 기준 컷 범위에서 확인하세요.');
    }
    if (!cueTypes.includes(cue.type) || ![cue.role, cue.sync, cue.mix, cue.source].every(text)) {
      throw new Error(`${shot.id} 음향 큐에 종류·역할·동기·믹스·소리 출처를 적으세요.`);
    }
    if (cue.type === 'music') {
      if (cue.mode !== 'music_B' || cue.source !== 'cleared_original_only') {
        throw new Error(`${shot.id} 음악은 사용권을 확인하는 B안에만 표시하세요.`);
      }
      continue;
    }
    if (cue.mode !== 'both' || !cue.source.startsWith('native:')) {
      throw new Error(`${shot.id} 현장음과 대사 보호에는 원음 출처를 지정하세요.`);
    }
    const source = cue.source.slice('native:'.length);
    const linked = cue.type === 'protect_dialogue'
      ? shot.dialogue.some(line => line.who === source && line.start >= cue.start && line.end <= cue.end)
      : shot.sounds.some(sound => sound.source === source && Math.abs(sound.at - cue.start) < 0.02);
    if (!linked) throw new Error(`${shot.id} 음향 큐를 실제 대사 또는 현장음 시점과 연결하세요.`);
  }
  const protectedCues = sheet.cues.filter(cue => cue.type === 'protect_dialogue' || ['proof', 'payoff'].includes(cue.role));
  for (const music of sheet.cues.filter(cue => cue.type === 'music')) {
    if (protectedCues.some(cue => cue !== music && music.start < cue.end && music.end > cue.start)) {
      throw new Error(`${music.anchorShot} 음악 구간이 대사나 핵심 소리의 보호 구간과 겹칩니다.`);
    }
  }
  return { beats: sheet.beats.length, cues: sheet.cues.length, defaultMode: sheet.defaultMode };
}
