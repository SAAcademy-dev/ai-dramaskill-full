import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileSha256 } from './project-files.mjs';
import { checkSource } from './source-check.mjs';

const cast = '캐릭터\n수리공: (장갑을 낌) 왼손에 흉터가 있다.\n관리인 : 검은 앞치마를 맨다.\n\n';

function fixture(t, source) {
  const project = mkdtempSync(join(tmpdir(), 'source-check-'));
  t.after(() => rmSync(project, { recursive: true, force: true }));
  const sourceFile = join(project, 'source.txt');
  writeFileSync(sourceFile, source);
  return (flow, reviewed = false) => {
    const script = { episodes: [{ ep: 1, scenes: [{ flow }] }] };
    if (reviewed) script.sourceSha256 = fileSha256(sourceFile);
    writeFileSync(join(project, 'script.json'), JSON.stringify(script));
    return checkSource(project, '', '대본만');
  };
}

test('배역 설명을 대사에서 제외하고 간접화법을 수동 대조한다', t => {
  const check = fixture(t, cast + '전체상황 : 전등이 꺼진다.\n첫장면： 수리공이 공구를 든다.\n상황1. 관리인이 수리가 끝났는지 묻는다.');
  const flow = [{ action: '전등이 꺼진다.' }, { action: '수리공이 공구를 든다.' }, { speaker: '관리인', line: '고치셨나요?' }];
  const pending = check(flow);
  assert.equal(pending.stage, '원문 대조');
  assert.equal(pending.difference, undefined);
  assert.equal(check(flow, true), undefined);
});

test('번호 앞에 점을 붙인 상황도 배역 소개를 끝낸다', t => {
  const check = fixture(t, cast + '상황.2 전등이 켜진다.\n관리인: 됐어요.');
  assert.equal(check([{ speaker: '관리인', line: '됐어요.' }], true), undefined);
});

test('상황 표기 안팎의 실제 화자 대사를 빠짐없이 대조한다', t => {
  const check = fixture(t, cast + '첫 장면: 공구함이 열린다. 수리공: “전등을 켜 주세요.”\n상황 1. 창문이 열린다.\n관리인： 켰어요.');
  const first = { speaker: '수리공', line: '전등을 켜 주세요.' };
  const second = { speaker: '관리인', line: '켰어요.' };
  assert.equal(check([first, second], true), undefined);
  assert.equal(check([second], true).difference.expected, '수리공 “전등을 켜 주세요.”');
  assert.deepEqual(check([first], true).difference, {
    where: '대본 끝', expected: '관리인 “켰어요.”', actual: '(대본에서 누락)',
  });
});

test('각색 원문 첫머리의 상황·메모 줄은 화자 대사로 읽지 않는다', t => {
  const line = { speaker: '관리인', line: '됐어요.' };
  for (const note of ['상황: 호텔 레스토랑 별실, 상견례 자리.', '상황 : 호텔 레스토랑 별실.', '**상황:** 호텔 레스토랑 별실.', '메모: 늦게 온 손님이 회장이다.',
    '[상황] 호텔 레스토랑 별실.', '(상황) 호텔 레스토랑 별실.', '[상황]: 호텔 레스토랑 별실.']) {
    const check = fixture(t, note + '\n관리인: 됐어요.');
    assert.equal(check([line], true), undefined, note);
    assert.equal(check([{ speaker: '수리공', line: '됐어요.' }], true).difference.expected, '관리인 “됐어요.”', note);
  }
  // 이름이 설명 낱말로 시작하는 배역의 대사는 그대로 대조한다.
  const check = fixture(t, '상황실장: 모두 모였습니다.');
  assert.equal(check([{ speaker: '관리인', line: '됐어요.' }], true).difference.expected, '상황실장 “모두 모였습니다.”');
});
