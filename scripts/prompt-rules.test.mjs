import assert from 'node:assert/strict';
import test from 'node:test';
import { exaggeratedFeature } from './prompt-rules.mjs';
import { sceneList } from './writers-crew.mjs';

test('점·흉터를 크게 강조한 인물 사진 문장을 찾는다', () => {
  assert.equal(exaggeratedFeature('Korean woman, 30s. A large visible mole below the left eye. Ivory knit.'), 'A large visible mole below the left eye.');
  assert.equal(exaggeratedFeature('왼쪽 눈 아래 뚜렷한 흉터, 아이보리 니트'), '왼쪽 눈 아래 뚜렷한 흉터');
  assert.equal(exaggeratedFeature('Korean woman, 30s, a small mole below the left eye, ivory knit.'), undefined);
  assert.equal(exaggeratedFeature('Large windows, soft light. 점심 무렵.'), undefined);
});

test('장면 목록: 장면 제목마다 화자와 대사를 모은다', () => {
  const scenes = sceneList('01 상견례 자리\n하린이 냅킨을 접는다.\n정숙 “변호사 집안이에요.”\n\nS#2 복도\n하린: 괜찮아요.\n');
  assert.deepEqual(scenes.map(s => s.title), ['01 상견례 자리', 'S#2 복도']);
  assert.ok(scenes[0].lines.some(l => l.includes('변호사 집안이에요')));
  assert.deepEqual(scenes[1].lines, ['하린: 괜찮아요.']);
});
