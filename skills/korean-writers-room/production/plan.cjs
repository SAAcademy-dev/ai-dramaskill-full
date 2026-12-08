'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { validate } = require('./validate.cjs');

function buildPlan(brief, episode) {
  const errors = validate(brief, episode);
  if (errors.length) throw new Error(errors.join('\n'));
  const refs = new Map(episode.refs.map(ref => [ref.id, ref]));
  const cast = new Map(episode.cast.map(actor => [actor.id, actor]));
  const props = new Map(episode.initial.map(({ ref, state }) => [ref, state]));
  const requests = episode.shots.map(shot => {
    const entry = Object.fromEntries(props);
    for (const change of shot.changes) props.set(change.ref, change.to);
    const actors = shot.cast.map(id => cast.get(id));
    const local = time => Number((time - shot.start).toFixed(3));
    return {
      key: [brief.seriesId, episode.episodeId, shot.id].join('/'),
      seconds: local(shot.end),
      offset: shot.start,
      ratio: brief.format,
      locale: brief.language,
      audio: episode.audio,
      actors,
      references: [shot.place, ...actors.map(actor => actor.ref), ...shot.props].map(id => refs.get(id)),
      stage: { frame: shot.frame, blocking: shot.blocking, action: shot.action, cut: shot.cut },
      entry,
      exit: Object.fromEntries(props),
      lines: shot.dialogue.map(line => ({ ...line, start: local(line.start), end: local(line.end) })),
      cues: shot.sounds.map(cue => ({ ...cue, at: local(cue.at) })),
    };
  });
  return { contract: 'shot-packet/1', dryRun: true, provider: null, externalSpend: 0, requests };
}

module.exports = { buildPlan };
if (require.main === module) {
  const load = (file, fallback) => JSON.parse(fs.readFileSync(file || path.join(__dirname, fallback), 'utf8').replace(/^\uFEFF/, ''));
  try {
    const plan = buildPlan(load(process.argv[2], 'brief.example.json'), load(process.argv[3], 'episode.example.json'));
    console.log(JSON.stringify(plan, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
