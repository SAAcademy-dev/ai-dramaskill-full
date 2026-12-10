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

test('장면 목록: 설정 줄과 메모 칸은 대사로 세지 않는다', () => {
  const raw = sceneList('캐릭터\n젊은여자: (이쁘고) 얼굴에 점\n부장님 : 40대 남성\n\n첫장면 : 가방을 닦는다\n\n상황1. 연차\n\n상황.2 야근\n');
  assert.deepEqual(raw.map(s => s.lines.length), [0, 0, 0]);
  assert.match(raw[1].title, /^상황1/);
  const tidy = sceneList('## 장면 1 · 사무실\n(가방을 닦는다)\n## 장면 2 · 사무실\n팀장: 제 권리거든요\n\n## 메모\n젊은여자: (설정)\n');
  assert.deepEqual(tidy.map(s => s.lines), [[], ['팀장: 제 권리거든요']]);
});

test('장면 목록: 각색 원문 첫머리의 상황·메모 줄은 대사로 세지 않는다', () => {
  const scenes = sceneList('상황: 호텔 레스토랑 별실, 상견례 자리.\n메모: 늦게 온 손님이 회장이다.\n\n01 늦는 사돈 타박\n정숙: 바깥양반은 아직이신가 봐요.\n');
  assert.deepEqual(scenes, [{ title: '01 늦는 사돈 타박', lines: ['정숙: 바깥양반은 아직이신가 봐요.'] }]);
  assert.deepEqual(sceneList('상황: 호텔 레스토랑 별실.\n정숙: 아직이신가 봐요.\n'), [{ title: '장면 1', lines: ['정숙: 아직이신가 봐요.'] }]);
});
