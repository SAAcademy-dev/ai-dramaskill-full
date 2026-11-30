#!/usr/bin/env node
// 自测：覆盖 novel-outline.mjs 里所有确定性逻辑。
// 不调用任何模型，不花额度，跑一次 < 1 秒。
//   node scripts/selftest.mjs

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ADAPT_MODES,
  DEFAULT_PER_VOLUME,
  DEFAULT_THRESHOLDS,
  MAX_VOLUMES,
  RISK_PATTERNS,
  STAGES,
  chunkVolumes,
  computeAssets,
  detectChapters,
  fmtEps,
  gateReport,
  primarySceneCap,
  renderHtml,
  renderMarkdown,
  slug,
  validateOutline,
} from './novel-outline.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FIXTURE = JSON.parse(readFileSync(join(here, '..', 'examples', '渡口-outline.json'), 'utf8'));
// 샘플은 중국어 데이터(lang: "zh")다. 기본 언어(ko) 경로를 시험하려고 lang 필드만 뺀 사본을 쓴다.
// 데이터 내용은 그대로 — 게이트 판정은 언어와 무관하다.
const KO = (() => { const o = JSON.parse(JSON.stringify(FIXTURE)); delete o.lang; return o; })();

let passed = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  passed++;
}
function eq(actual, expected, msg) {
  assert.strictEqual(actual, expected, `${msg} — 期望 ${expected}，实际 ${actual}`);
  passed++;
}
const clone = () => JSON.parse(JSON.stringify(KO));
const gate = (o, id) => gateReport(o).find((g) => g.id === id);

/* ---------------- chunk ---------------- */

const book = Array.from({ length: 30 }, (_, i) => `第${i + 1}章 标题\n\n正文${'内容'.repeat(50)}`).join('\n\n');
eq(detectChapters(book).length, 30, '识别出 30 个章节标题');
ok(detectChapters('楔子 雾\n\n正文\n\n第一章 渡口\n\n正文').length === 2, '楔子也算章节标题');
ok(detectChapters('Chapter 12 The Ferry\n\ntext').length === 1, '英文 Chapter 也认');
eq(detectChapters('프롤로그\n\n본문\n\n제1장 나루터\n\n본문\n\n제 2 화 안개\n\n본문\n\n3화 새벽\n\n본문\n\n에필로그\n\n끝').length, 5, '한국어 장 제목(제N장/제 N 화/N화/프롤로그/에필로그)도 인식');
eq(detectChapters('3화에서 그는 떠났다.\n\n1장짜리 편지').length, 0, '문장 속 「3화에서」 같은 줄은 장 제목이 아님');

const byChapter = chunkVolumes(book, 10);
eq(byChapter.mode, 'chapter', '有章节就按章分卷');
eq(byChapter.volumes.length, 3, '30 章 ÷ 每卷 10 章 = 3 卷');
eq(byChapter.chapters, 30, '章数报对');
eq(byChapter.truncated, false, '没超限不报截断');
ok(byChapter.volumes[0].includes('第1章') && byChapter.volumes[0].includes('第10章'), '第一卷装前 10 章');
ok(byChapter.volumes[2].includes('第30章'), '最后一卷装到尾');

const intro = '开篇引子没有章节号\n\n第一章 渡口\n\n正文\n\n第二章 雾\n\n正文';
ok(chunkVolumes(intro, 10).volumes[0].startsWith('开篇引子'), '章前引子归进第一卷');

const plain = 'X'.repeat(45_000);
const bySize = chunkVolumes(plain, 10);
eq(bySize.mode, 'size', '识别不出章节就按字数切');
ok(bySize.volumes.length >= 2, '长文本切成多块');
eq(chunkVolumes('', 10).volumes.length, 0, '空文本零卷');

const huge = Array.from({ length: MAX_VOLUMES + 5 }, (_, i) => `第${i + 1}章 x\n\n正文`).join('\n\n');
const capped = chunkVolumes(huge, 1);
eq(capped.volumes.length, MAX_VOLUMES, `超限截到 ${MAX_VOLUMES} 卷`);
eq(capped.truncated, true, '超限必须明确报 truncated');

/* ---------------- slug ---------------- */

eq(slug('渡口'), '渡口', '中文书名保留');
eq(slug('a/b:c'), 'a-b-c', '危险字符替换');

/* ---------------- 夹具本身 ---------------- */

eq(validateOutline(FIXTURE).length, 0, '自带样例通过 full 校验');
eq(validateOutline(FIXTURE, 'skeleton').length, 0, '样例通过 skeleton 校验');
eq(validateOutline(FIXTURE, 'beats').length, 0, '样例通过 beats 校验');
ok(gateReport(FIXTURE).every((g) => g.ok), '样例全部质量门通过');
eq(gateReport(FIXTURE).length, 14, '质量门共 14 项');

/* ---------------- props 叙事道具 ---------------- */

{
  const clone = () => JSON.parse(JSON.stringify(KO));

  // 自带样例带 props，两道相关的门都该过
  ok(Array.isArray(FIXTURE.props) && FIXTURE.props.length > 0, '自带样例带上了叙事道具');
  ok(gate(FIXTURE, 'prop-cap').ok, '样例的道具数在上限内');
  ok(gate(FIXTURE, 'refs').ok, '样例的道具引用完整');
  ok(gate(KO, 'refs').label.includes('소품'), '有 props 时 refs 门的措辞点出道具（ko）');
  ok(gate(FIXTURE, 'refs').label.includes('道具'), 'outline.lang=zh 时门文案仍是中文');

  // --- 向后兼容：没有 props 字段的旧大纲必须照常通过，不是报错 ---
  // 这条是这次改动最要紧的一条断言。存量 outline.json 一份都没有 props，
  // 如果这两道门判失败，等于所有旧大纲一升级就全红。
  const old = clone(); delete old.props;
  for (const e of old.episodes) delete e.propIds;
  eq(validateOutline(old).length, 0, '旧大纲没有 props 照常通过 validate');
  ok(gate(old, 'prop-cap').ok, '旧大纲的道具上限门跳过而不是失败');
  ok(gate(old, 'prop-cap').detail.includes('건너뜀'), '跳过要明说，不静默');
  ok(gate(old, 'refs').ok, '旧大纲的引用门照常通过');
  ok(!gate(old, 'refs').label.includes('소품'), '没有 props 时 refs 门的措辞不提道具');
  eq(gateReport(old).length, 14, '旧大纲的门数一样是 14，跳过不等于少一道门');

  // --- 击穿：propIds 指向不存在的道具 ---
  const a = clone(); a.episodes[0].propIds = ['P09'];
  ok(!gate(a, 'refs').ok, 'propIds 指向不存在的道具被拦下');
  ok(gate(a, 'refs').detail.includes('P09'), '点名是哪个 id');

  // --- 击穿：登记了但从没在任何一集出现 ---
  const b = clone(); b.props.push({ id: 'P03', name: '油纸伞', function: '没人用它' });
  ok(!gate(b, 'refs').ok, '零集使用的道具被拦下——跟失业角色同一个判据');
  ok(gate(b, 'refs').detail.includes('P03'), '点名是哪件道具');

  // --- 击穿：beatIds 指向不存在的爽点 ---
  const c = clone(); c.props[0].beatIds = ['B99'];
  ok(!gate(c, 'refs').ok, 'beatIds 指错被拦下——指错等于这件道具没有戏剧理由');

  // --- 击穿：超过上限 ---
  const d = clone();
  for (let i = 3; i <= 10; i += 1) {
    const id = `P${String(i).padStart(2, '0')}`;
    d.props.push({ id, name: `道具${i}`, function: '凑数' });
    d.episodes[0].propIds.push(id);
  }
  ok(!gate(d, 'prop-cap').ok, '道具超过 8 件被拦下');
  ok(gate(d, 'prop-cap').detail.includes('10'), '报出实际件数');

  // --- 击穿：结构层 ---
  const e1 = clone(); delete e1.props[0].function;
  ok(validateOutline(e1).some((x) => x.includes('function')), '缺 function 被拦——填不出来的不是道具是背景');
  const e2 = clone(); e2.props[0].id = 'X01';
  ok(validateOutline(e2).some((x) => x.includes('P01 형식')), '道具 id 格式被拦');
  const e3 = clone(); e3.props[1].id = 'P01';
  ok(validateOutline(e3).some((x) => x.includes('중복')), '道具 id 重复被拦');
  const e4 = clone(); e4.props[0].beatIds = 'B01';
  ok(validateOutline(e4).some((x) => x.includes('beatIds')), 'beatIds 不是数组被拦');

  // --- 资产清单是算出来的，不是模型写的 ---
  const assets = computeAssets(KO);
  eq(assets.props.length, FIXTURE.props.length, '资产清单汇总了全部道具');
  const p01 = assets.props.find((x) => x.id === 'P01');
  const epsWithP01 = FIXTURE.episodes.filter((x) => (x.propIds ?? []).includes('P01')).map((x) => x.ep);
  assert.deepEqual(p01.episodes, epsWithP01, '出现集是从 episodes[].propIds 反查出来的');
  eq(p01.uses, epsWithP01.length, '次数跟出现集对得上');
  eq(computeAssets(old).props.length, 0, '旧大纲的道具清单是空数组，不是 undefined');
}

eq(STAGES.join(','), 'skeleton,beats,full', '三档 stage');
ok(ADAPT_MODES.includes('抽核'), '改编幅度枚举');

/* ---------------- 质量门逐项击穿 ---------------- */
// 每一道门都要证明它真的会拦——不然就是永远为真的假测试

// G1a–G1c 角色分档上限
{
  const o = clone();
  for (let i = 6; i <= 9; i++) {
    o.characters.push({ id: `C0${i}`, name: `主角${i}`, tier: 'lead', role: '主', arc: '有弧', from: ['原创'] });
    o.episodes[0].characterIds.push(`C0${i}`);
  }
  ok(!gate(o, 'lead-cap').ok, '6 个主角被拦（上限 5）');
  ok(gate(o, 'support-cap').ok, '配角档不受主角档超限影响');
  ok(validateOutline(o).some((x) => x.includes('주연진') && x.includes('상한')), 'validate 报主角组超限');
  ok(validateOutline(o, 'full', 'zh').some((x) => x.includes('主角组') && x.includes('超过上限')), 'validate 的 zh 文案仍可用');
}
{
  const o = clone();
  for (let i = 6; i <= 16; i++) {
    o.characters.push({ id: `C${String(i).padStart(2, '0')}`, name: `伙计${i}`, tier: 'functional', role: '功能', from: ['原创'] });
    o.episodes[0].characterIds.push(`C${String(i).padStart(2, '0')}`);
  }
  ok(!gate(o, 'functional-cap').ok, '11 个功能性角色被拦（上限 10）');
}
{
  const o = clone();
  o.characters.forEach((c) => { if (c.tier === 'lead') c.tier = 'support'; });
  ok(!gate(o, 'lead-cap').ok, '一个主角都没有也被拦——没有主角的剧不成立');
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('주연진(tier=lead) 인물이 없음')), 'skeleton 档就报缺主角');
}

// 阈值可覆盖
{
  const o = clone();
  o.params.thresholds = { maxLeads: 1 };
  ok(!gate(o, 'lead-cap').ok, '阈值收紧到 1，2 个主角就超');
  eq(DEFAULT_THRESHOLDS.maxLeads, 5, '主角组默认上限 5');
  eq(DEFAULT_THRESHOLDS.maxSupport, 10, '重要配角默认上限 10');
  eq(DEFAULT_THRESHOLDS.maxFunctional, 10, '功能性角色默认上限 10');
}

// 分档的结构规则
{
  const o = clone();
  o.characters[0].tier = 'boss';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('tier')), '未知 tier 被拦');
}
{
  const o = clone();
  delete o.characters[0].arc; // 沈知微是 lead
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('arc')), '主角缺人物弧被拦');
}
{
  const o = clone();
  delete o.characters[4].arc; // 更夫是 functional，本来就没有 arc 字段
  eq(validateOutline(o, 'skeleton').length, 0, '功能性角色不要求人物弧——医生就是来缝针的');
}

// G2 主场景上限——随集数动态：clamp(4 + ⌈集数/10⌉, 5, 15)
// 这是 AI 短剧的数：场景是生成的没有搭景钱，上限守的是一致性资产和空间认知
eq(primarySceneCap(6), 5, '6 集微型剧给 5 个主场景');
eq(primarySceneCap(20), 6, '20 集给 6');
eq(primarySceneCap(30), 7, '30 集给 7');
eq(primarySceneCap(60), 10, '60 集给 10');
eq(primarySceneCap(100), 14, '100 集给 14');
eq(primarySceneCap(200), 15, '再长也封顶 15');
eq(primarySceneCap(undefined), 8, '没有集数信息给居中值 8');
{
  const o = clone(); // 夹具 6 集 → 上限 5
  for (let i = 4; i <= 9; i++) o.scenes.push({ id: `S0${i}`, name: `景${i}`, primary: true });
  o.episodes[0].sceneIds.push('S04', 'S05', 'S06', 'S07', 'S08', 'S09');
  ok(!gate(o, 'scene-cap').ok, '6 集的剧开 8 个主场景被拦');
  ok(gate(o, 'scene-cap').label.includes('≤ 5'), '门的标签显示动态算出的上限');
  o.params.episodes = 60; // 只为验证上限跟着集数走——集数变了其他门会另行报错
  ok(gate(o, 'scene-cap').ok, '同样 8 个主场景，60 集就放行');
  o.params.episodes = 6;
  o.params.thresholds = { maxPrimaryScenes: 9 };
  ok(gate(o, 'scene-cap').ok, '显式覆盖优先于动态值——放宽');
  o.params.thresholds = { maxPrimaryScenes: 3 };
  o.params.episodes = 60;
  ok(!gate(o, 'scene-cap').ok, '显式覆盖优先于动态值——收紧也一样');
}

// G3 一次性场景没有规避方案
{
  const o = clone();
  delete o.scenes[2].reusePlan; // S03 只用了一次
  ok(!gate(o, 'once-scene').ok, '一次性场景缺规避方案被拦');
  ok(gate(o, 'once-scene').detail.includes('芦苇'), '报错点名是哪个场景');
}

// G4 爽点间隔
{
  const o = clone();
  o.beats = o.beats.filter((b) => b.id !== 'B02'); // 1 → 5 之间断档
  ok(!gate(o, 'beat-gap').ok, '第 1–5 集断档被拦');
  ok(gate(o, 'beat-gap').detail.includes('단절'), '报的是断档');
  ok(gateReport(o, 'zh').find((g) => g.id === 'beat-gap').detail.includes('断档'), 'zh 门文案报断档');
}
{
  const o = clone();
  o.beats.forEach((b) => (b.episode = Math.min(b.episode + 3, 6)));
  o.beats[0].episode = 4; // 开头真空
  ok(!gate(o, 'beat-gap').ok, '开头 3 集真空被拦');
}
{
  const o = clone();
  o.beats = o.beats.filter((b) => b.episode <= 3);
  ok(!gate(o, 'beat-gap').ok, '结尾真空被拦');
  // beats 档就要拦住间隔问题，不能等写完分集才发现
  ok(validateOutline(o, 'beats').some((x) => x.includes('사이다 포인트 간격')), 'beats 档就报间隔');
}

// G5 第 1 集钩子
{
  const o = clone();
  o.episodes[0].hook = ' ';
  ok(!gate(o, 'ep1-hook').ok, '第 1 集没钩子被拦');
}

// G6 大爆点时机
{
  const o = clone();
  o.beats.forEach((b) => (b.weight = 'minor'));
  o.beats[3].weight = 'major'; // 唯一 major 在第 6 集（最后一集）
  ok(!gate(o, 'major-early').ok, 'major 只在最后一集被拦');
  ok(validateOutline(o, 'beats').some((x) => x.includes('대형 사이다')), 'beats 档就报大爆点');
}
{
  const o = clone();
  o.beats.forEach((b) => (b.weight = 'minor'));
  ok(!gate(o, 'major-early').ok, '一个 major 都没有也被拦');
}

// G7 三栏齐全
{
  const o = clone();
  o.episodes[3].suspense = '';
  ok(!gate(o, 'ep-fields').ok, '缺悬念栏被拦');
  ok(gate(o, 'ep-fields').detail.includes('4'), '报错点名第 4 集');
}

// G8 同框拆解
{
  const o = clone();
  delete o.episodes[0].crowdPlan; // 第 1 集 4 人同框
  ok(!gate(o, 'crowd-plan').ok, '三人以上没有拆解方案被拦');
}
{
  const o = clone();
  o.episodes[1].characterIds = ['C01', 'C04']; // 两个人不需要
  delete o.episodes[1].crowdPlan;
  ok(gate(o, 'crowd-plan').ok, '两人同框不强制拆解方案');
}

// G9 生成难点预警
{
  const o = clone();
  o.episodes[2].synopsis += '雨点砸在船篷上。';
  ok(!gate(o, 'risk-flag').ok, '梗概出现雨戏没进预警被拦');
  o.episodes[2].warnings = ['雨戏'];
  ok(gate(o, 'risk-flag').ok, '标了预警就放行');
}
{
  // 한국어 시놉시스: 한국어 키워드도 잡고, 한국어 별칭으로 표기해도 통과
  const o = clone();
  o.episodes[2].synopsis += ' 빗속에서 두 사람이 서로를 껴안는다.';
  ok(!gate(o, 'risk-flag').ok, '한국어 「빗속」「껴안」도 생성 난점으로 잡힘');
  ok(gate(o, 'risk-flag').detail.includes('雨戏') && gate(o, 'risk-flag').detail.includes('肢体接触'), '누락된 두 난점을 모두 짚음');
  o.episodes[2].warnings = ['비 장면', '신체 접촉'];
  ok(gate(o, 'risk-flag').ok, '한국어 별칭(비 장면/신체 접촉)으로 표기해도 통과');
}
ok(!RISK_PATTERNS['雨戏'].test('비밀을 준비한다'), '「비밀」「준비」는 비 장면이 아님');
ok(RISK_PATTERNS['人群'].test('구경꾼이 몰려든다'), '구경꾼 → 군중');
ok(RISK_PATTERNS['手部特写'].test('떨리는 손끝'), '손끝 → 손 클로즈업');
ok(Object.keys(RISK_PATTERNS).length === 4, '四类生成难点');
ok(RISK_PATTERNS['肢体接触'].test('两人拥抱'), '拥抱触发肢体接触');
ok(RISK_PATTERNS['人群'].test('集市上'), '集市触发人群');

// G10 引用完整
{
  const o = clone();
  o.episodes[0].sceneIds.push('S99');
  ok(!gate(o, 'refs').ok, '引用不存在的场景被拦');
}
{
  const o = clone();
  o.episodes.forEach((e) => (e.characterIds = e.characterIds.filter((id) => id !== 'C04')));
  o.episodes[0].characterIds = ['C01', 'C02', 'C03'];
  ok(!gate(o, 'refs').ok, '失业角色被拦');
  ok(gate(o, 'refs').detail.includes('C04'), '报错点名失业的是谁');
}
{
  const o = clone();
  o.episodes.forEach((e) => (e.sceneIds = e.sceneIds.filter((id) => id !== 'S03')));
  ok(!gate(o, 'refs').ok, '空转场景被拦');
}
{
  const o = clone();
  o.beats[0].episode = 99;
  ok(!gate(o, 'refs').ok, '爽点落在不存在的集被拦');
}

// G11 叙述体
{
  const o = clone();
  o.episodes[1].synopsis = '胡二爷说：「你这箱子里是金条吧。」';
  ok(!gate(o, 'no-dialogue').ok, '梗概里写对白被拦');
}
{
  const o = clone();
  o.episodes[1].hook = '他说“跟我走”算不算威胁';
  ok(!gate(o, 'no-dialogue').ok, '弯引号也被拦');
}
{
  const o = clone();
  o.episodes[1].synopsis = '그가 "같이 가자"라고 말한다.';
  ok(!gate(o, 'no-dialogue').ok, '한국어 대사에 흔한 ASCII 큰따옴표도 막음');
}

/* ---------------- validate 结构检查 ---------------- */

ok(validateOutline(null).length === 1, 'null 直接报');
eq(validateOutline(null)[0], 'outline이 객체가 아님', '기본 진단 문구는 한국어');
eq(validateOutline(null, 'full', 'zh')[0], 'outline 不是对象', '--lang zh 진단 문구');
{
  const o = clone();
  o.params.adaptMode = '魔改';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('adaptMode')), '未知改编幅度被拦');
}
{
  const o = clone();
  o.params.genre = '';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('genre')), '题材缺失被拦——它决定爽点类型');
}
{
  const o = clone();
  o.adaptation.cut = [];
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('쳐낸 라인이 하나도')), '抽核却一条没砍被拦');
  ok(validateOutline(o, 'skeleton', 'zh').some((x) => x.includes('没砍')), 'zh 문구: 没砍');
  o.params.adaptMode = '忠实';
  ok(!validateOutline(o, 'skeleton').some((x) => x.includes('쳐낸 라인이 하나도')), '忠实改编允许不砍');
}
{
  const o = clone();
  o.characters[0].id = 'X1';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('C01 형식')), '角色 id 格式被拦');
}
{
  const o = clone();
  o.characters[1].id = 'C01';
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('중복')), '角色 id 重复被拦');
}
{
  const o = clone();
  o.characters[0].from = [];
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('변경 기록')), '缺 ← 改动记录被拦');
  ok(validateOutline(o, 'skeleton', 'zh').some((x) => x.includes('改动记录')), 'zh 문구: 改动记录');
}
{
  const o = clone();
  delete o.scenes[0].primary;
  ok(validateOutline(o, 'skeleton').some((x) => x.includes('primary')), '场景缺 primary 被拦');
}
{
  const o = clone();
  o.beats[0].weight = 'huge';
  ok(validateOutline(o, 'beats').some((x) => x.includes('weight')), '未知 weight 被拦');
}
{
  const o = clone();
  o.beats[0].setup = '';
  ok(validateOutline(o, 'beats').some((x) => x.includes('setup')), '爽点缺铺垫被拦');
}
{
  const o = clone();
  o.episodes.pop();
  ok(validateOutline(o).some((x) => x.includes('params.episodes는 6화')), '集数对不上被拦');
}
{
  const o = clone();
  o.episodes[2].ep = 9;
  ok(validateOutline(o).some((x) => x.includes('1부터 연속')), '集号断裂被拦');
}

// stage 分档：skeleton 不看 beats/episodes
{
  const o = clone();
  delete o.beats;
  delete o.episodes;
  eq(validateOutline(o, 'skeleton').length, 0, 'skeleton 档不要求 beats/episodes');
  ok(validateOutline(o, 'beats').some((x) => x.includes('beats가 비어')), 'beats 档要求爽点表');
  ok(validateOutline(o, 'full').length > 0, 'full 档要求全部');
}

/* ---------------- 资产清单 ---------------- */

const assets = computeAssets(KO);
eq(assets.scenes.length, 3, '资产清单收全部场景');
{
  const s01 = assets.scenes.find((s) => s.id === 'S01');
  eq(s01.uses, 6, 'S01 每集都用');
  eq(s01.episodes.join(','), '1,2,3,4,5,6', 'S01 出现集列表');
  const s03 = assets.scenes.find((s) => s.id === 'S03');
  eq(s03.uses, 1, 'S03 只用一次');
  ok(s03.reusePlan, '一次性场景带着复用方案');
}
{
  const c04 = assets.characters.find((c) => c.id === 'C04');
  eq(c04.uses, 6, '胡二爷每集都在');
  const c02 = assets.characters.find((c) => c.id === 'C02');
  eq(c02.episodes.join(','), '1,2,3,4,6', '陆行远第 5 集缺席');
}
// 角色资产量折算：按档算出来的，不让模型写
{
  const plan = Object.fromEntries(assets.castPlan.map((t) => [t.tier, t]));
  eq(plan.lead.count, 2, '主角组 2 人');
  eq(plan.support.count, 2, '重要配角 2 人');
  eq(plan.functional.count, 1, '功能性角色 1 人');
  ok(plan.lead.spec.includes('설정화'), '主角组折算成全套设定图');
  ok(plan.functional.spec.includes('프롬프트'), '功能性角色折算成提示词直出');
  eq(plan.lead.label, '주연진', '기본 등급 이름은 한국어');
  const zhPlan = Object.fromEntries(computeAssets(FIXTURE).castPlan.map((t) => [t.tier, t]));
  ok(zhPlan.lead.spec.includes('设定图') && zhPlan.lead.label === '主角组', 'outline.lang=zh 면 중국어 원문');
  ok(plan.functional.names.includes('岸上挑灯的更夫'), '折算表带名单');
}
eq(assets.warnings['人群'].join(','), '2', '预警清单按类型汇总');
eq(assets.beatsByType['身份揭破'].join(','), '3', '爽点按类型汇总落点');

/* ---------------- render markdown ---------------- */

const md = renderMarkdown(KO);
ok(md.startsWith('# 渡口 · 숏드라마 각색 아웃라인'), 'MD 标题');
ok(md.includes('6화 × 2분'), 'MD 带参数行');
ok(md.includes('핵심 추출 각색'), 'adaptMode enum 은 화면에서만 한국어로');
for (const sec of ['1. 각색 설명', '2. 인물표', '3. 사이다 포인트 표', '4. 회차별 시놉시스', '5. 에셋 목록']) {
  ok(md.includes(sec), `MD 有${sec}`);
}
ok(md.includes('(회차 데이터에서 자동 집계)'), 'MD 标明资产清单是算出来的');
ok(md.includes('**【훅】**'), 'MD 钩子栏');
ok(md.includes('**【서스펜스】**'), 'MD 悬念栏');
ok(md.includes('✅'), 'MD 带质量门结果');
ok(md.includes('合并：岸边问路的路人甲乙'), 'MD 人物表带 ← 改动记录');
ok(md.includes('주연진'), 'MD 人物表带层级');
ok(md.includes('배역 에셋 물량 환산'), 'MD 资产清单带按档折算');
// 人物表按档排序：主角组在前
ok(md.indexOf('| C01 |') < md.indexOf('| C05 |'), '主角排在功能性角色前面');

/* ---------------- render html ---------------- */

const html = renderHtml(KO);
ok(html.startsWith('<!doctype html>'), 'HTML 完整文档');
ok(!/<script\s+src=/.test(html), '不引外部脚本');
ok(!/<link\s/.test(html), '不引外部样式');
ok(!/@import|url\(https?:/.test(html), 'CSS 不拉外部资源');
// 反向验证：检测正则本身要抓得到东西
ok(/<script\s+src=/.test('<script src="x.js">'), '外部脚本检测正则有效');

eq((html.match(/class="ep" /g) || []).length, 6, '6 张分集卡');

// KPI 带：六张统计卡
eq((html.match(/class="kpi[ "]/g) || []).length, 6, 'KPI 带 6 张卡');
ok(html.includes('총 화수') && html.includes('생성 난점'), 'KPI 卡有标签');
ok(html.includes('주연 2 · 조연 2 · 기능 1'), '角色卡按档报数');

// 关键决策：拍板三件事落进纸面
ok(html.includes('핵심 결정'), '有关键决策区块');
ok(html.includes('어떤 라인을 쳐냈나') && html.includes('누구를 합쳤나') && html.includes('대형 사이다는 몇 화에'), '决策三栏齐全');
ok(html.includes('배역 5자리(주연진 2 · 주요 조연 2 · 기능 배역 1)'), '角色位统计是算出来的');
ok(html.includes('주연진: 沈知微, 陆行远'), '主角组名单是算出来的');
ok(html.includes('这意味着：全剧困在渡口一夜之内'), 'cutNote 结论句渲染出来');
ok(/<i>ep3<\/i>/.test(html) && /<i>ep5<\/i>/.test(html), '大爆点列表带集号');
ok(html.includes('첫 번째') && html.includes('피날레'), '首末大爆点有标记');

// 爽点节奏：时间轴（不是格子条也不是柱状图）
eq((html.match(/class="bdot/g) || []).length, 4, '时间轴 4 个爽点节点');
eq((html.match(/class="bdot major"/g) || []).length, 2, '2 个大爆点实心节点');
eq((html.match(/class="tick"/g) || []).length, 6, '6 个集刻度');
ok(html.includes('class="gapnote"'), '空档标在轴上');
ok(html.includes('1화 공백'), '空档标注带集数');
// 空档超阈值要变铁锈红
{
  const o = clone();
  o.params.episodes = 9;
  o.beats.find((b) => b.id === 'B04').episode = 9;
  o.episodes.push(
    { ep: 7, synopsis: '过渡。', hook: 'x', suspense: 'y', sceneIds: ['S01'], characterIds: ['C01'] },
    { ep: 8, synopsis: '过渡。', hook: 'x', suspense: 'y', sceneIds: ['S01'], characterIds: ['C01'] },
    { ep: 9, synopsis: '收束。', hook: 'x', suspense: 'y', sceneIds: ['S01'], characterIds: ['C01'] },
  );
  o.episodes[5].synopsis = '雾还没散。';
  ok(renderHtml(o).includes('class="gapnote bad"'), '超阈值空档标成铁锈红');
}
// 长剧折行：60 集两行以上的轴
{
  const o = clone();
  o.params.episodes = 40;
  ok(/viewBox="0 0 1520 352"/.test(renderHtml(o)), '40 集折成两行轴（每行 20 集）');
}

// 爽点节奏：图 / 表 tab，默认时间轴
eq((html.match(/class="tab[ "]/g) || []).length, 2, '两个 tab');
ok(html.includes('class="tab on" data-pane="pane-timeline"'), '默认选中时间轴');
ok(html.includes('class="tabpane on" id="pane-timeline"'), '时间轴面板默认显示');
ok(html.includes('class="tabpane" id="pane-table"'), '明细表面板默认隐藏');
ok(html.includes("p.id === btn.dataset.pane"), 'tab 切换脚本在');
ok(/@media print\{[\s\S]*\.tabpane\{display:block!important/.test(html), '打印时两个面板都出');

// 分集概览：默认前三集 + 渐隐 + 展开
ok(html.includes('>회차 개요<'), '区块改名分集概览');
ok(html.includes('class="epswrap clip"'), '超过 3 集默认收起');
ok(html.includes('.epswrap.clip .eps .ep:nth-child(n+4){display:none}'), '收起态只显示前三张卡');
ok(html.includes('class="epsmore"'), '有展开按钮');
ok(html.includes('▾ 전체 6화 펼치기'), '按钮标明总集数');
ok(/linear-gradient\(180deg,transparent,var\(--paper\)\)/.test(html), '收起态底部渐隐');
ok(/epsMore\.remove\(\)/.test(html), '点一下展开且按钮消失');
ok(/@media print\{[\s\S]*\.epswrap\.clip \.eps \.ep\{display:block!important/.test(html), '打印时分集全展开');
{
  const o = clone();
  o.params.episodes = 3;
  o.episodes = o.episodes.slice(0, 3);
  o.beats = o.beats.filter((b) => b.episode <= 3);
  const short = renderHtml(o);
  ok(!short.includes('class="epswrap clip"'), '3 集以内不收起');
  ok(!short.includes('class="epsmore"'), '3 集以内没有展开按钮');
}

// 每集调度矩阵：角色 + 场景 + 道具同一张网格
ok(html.includes('회차별 배치 매트릭스'), '有调度矩阵');
eq((html.match(/class="mc[ "]/g) || []).length, (5 + 3 + 2) * 6, '矩阵格数 =（角色+场景+道具）× 集数');
ok(html.includes('장　소'), '矩阵里有场景分带');
ok(html.includes('소　품'), '矩阵里有道具分带');
eq((html.match(/class="mc on pp"/g) || []).length, 7, '道具亮格数 = 各道具出现集之和');
ok(html.includes('1 ⚠'), '一次性场景在合计列带警示');
{
  // 旧大纲（无 props）整段不出，不留一个空标题
  const oldDoc = JSON.parse(JSON.stringify(KO));
  delete oldDoc.props;
  for (const e of oldDoc.episodes) delete e.propIds;
  const oldHtml = renderHtml(oldDoc);
  ok(!oldHtml.includes('소　품'), '旧大纲的矩阵不出道具分带');
  ok(!oldHtml.includes('서사 소품</td>'), '旧大纲的资产量折算不出道具行');
  ok(html.includes('서사 소품</td>'), '有 props 时资产量折算出道具行（反向验证）');
  eq((oldHtml.match(/class="mc[ "]/g) || []).length, (5 + 3) * 6, '旧大纲的矩阵格数不含道具');
}

// 场景概览卡
eq((html.match(/class="scard"/g) || []).length, 3, '每个场景一张卡');
ok(html.includes('>1–6<'), '连续出现集合写成区间');
ok(html.includes('>1 · 6<'), '离散出现集用间隔点');
ok(html.includes('담당 사이다 포인트'), '场景卡带承载爽点');
ok(html.includes('등장 인물'), '主场景卡带出场角色');
eq(fmtEps([1, 2, 3]), '1–3', 'fmtEps 连续区间');
eq(fmtEps([1, 6]), '1 · 6', 'fmtEps 离散间隔点');
eq(fmtEps([5]), '5', 'fmtEps 单集');
eq(fmtEps([]), '—', 'fmtEps 空');
eq(fmtEps([1, 3, 5, 7, 9]), '5화', 'fmtEps 太散只报数量');

// 资产量折算：场景环境和生成难点也折进去
ok(html.includes('장소 환경'), '折算表带场景环境行');
ok(html.includes('人群 ×1(2화)'), '折算表带生成难点明细');

// 区块顺序：节奏 → 分集概览 → 场景概览 → 决策 → 调度矩阵 → 折算 → 人物 → 改编说明 → 质量门
{
  const order = ['>사이다 포인트 리듬<', '>회차 개요<', '>장소 개요<', '>핵심 결정<', '>회차별 배치 매트릭스<', '>에셋 물량 환산<', '>인물표<', '>각색 설명<', '>품질 게이트<'];
  const idx = order.map((s) => html.indexOf(s));
  ok(idx.every((v) => v >= 0) && idx.every((v, i) => i === 0 || v > idx[i - 1]), '区块顺序正确');
}

ok((html.match(/class="gate"/g) || []).length === 1, '质量门清单');
eq((html.match(/<li class="ok">/g) || []).length, 14, '14 项质量门全 ✓');
ok(html.includes('모두 통과'), '通过时有总结行');
ok(html.includes('gatepill pass'), '页眉徽章是通过态');

// 质量门失败也要渲染出来——体检模式靠这个给诊断
{
  const o = clone();
  o.episodes[0].hook = '';
  const bad = renderHtml(o);
  ok(bad.includes('<li class="bad">'), '未过的门标 ✗');
  // 抹掉第 1 集钩子会连坐两道门：ep1-hook + 三栏齐全
  ok(bad.includes('2개 미통과'), '总结行报未过数');
  ok(bad.includes('gatepill fail'), '页眉徽章变失败态');
  ok(bad.includes('class="galert"'), 'KPI 带下面弹出病灶横幅');
}

// 导出：内嵌的就是 outline.json 原样
ok(html.includes('<script type="application/json" id="outline-data">'), '数据内嵌');
ok(html.includes('data-name="渡口-outline.json"'), '下载文件名跟书名');
{
  const embedded = html.match(/<script type="application\/json" id="outline-data">([\s\S]*?)<\/script>/)[1];
  const round = JSON.parse(embedded.replace(/\\u003c/g, '<'));
  eq(JSON.stringify(round), JSON.stringify(KO), '导出数据与 outline.json 逐字节一致');
  eq(validateOutline(round).length, 0, '导出数据能直接喂回 validate');
}
ok(html.includes('revokeObjectURL(url), 10000'), 'blob 延后回收——Safari 抢跑会存出空文件');

// XSS：大纲是模型生成的，一律转义
{
  const o = clone();
  o.episodes[0].synopsis = '<img src=x onerror=alert(1)>';
  o.characters[0].name = '<b>沈</b>';
  const evil = renderHtml(o);
  ok(!evil.includes('<img src=x'), '梗概里的 HTML 被转义');
  ok(!evil.includes('<b>沈</b>'), '人名里的 HTML 被转义');
}
// </script 会截断内嵌数据块
{
  const o = clone();
  o.adaptation.core = '他说</script><script>alert(1)</script>了吗';
  const x = renderHtml(o).match(/id="outline-data">([\s\S]*?)<\/script>/)[1];
  ok(!x.includes('</script'), '数据块里的 </script 被转义');
  eq(JSON.parse(x.replace(/\\u003c/g, '<')).adaptation.core, o.adaptation.core, '转义了但内容没丢');
}

ok(html.includes('@media print'), '可打印');
ok(html.includes('prefers-reduced-motion'), '尊重减少动效');
ok(html.includes('원문 근거'), '改编说明的证据列渲染出来');
ok(html.includes('雾一厚，连自己的手都看不清。'), '逐字证据进了报告');

/* ---------------- render 英文界面 ---------------- */
// 只翻译界面：数据（爽点类型、改编幅度、书名）和质量门 label 原样出

ok(html.includes('<html lang="ko">'), '默认韩文界面，lang="ko"');
ok(html.includes('"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic"'), 'ko 界面本文字体栈带韩文字体');
ok(html.includes('"AppleMyungjo","Noto Serif KR"'), 'ko 界面明朝字体栈带韩文字体');
ok(html.includes('JSON 내보내기') && html.includes('품질 게이트 14 / 14'), 'ko 页眉按钮与徽章');
ok(html.includes('>1화<') && html.includes('>훅<') && html.includes('>서스펜스<'), 'ko 分集卡标签');
ok(!html.includes('导出 JSON') && !html.includes('关键决策') && !html.includes('每集调度矩阵'), 'ko 报告不含中文界面标签');
ok(html.includes('주연진 1–5명'), 'ko 质量门标签');
ok(html.includes('悬念钩'), 'ko 报告里爽点类型是数据，保持原样');

// --lang zh / outline.lang=zh 仍然出完整中文界面
const zhHtml = renderHtml(KO, 'zh');
ok(zhHtml.includes('<html lang="zh">'), '--lang zh → lang="zh"');
ok(zhHtml.includes('导出 JSON') && zhHtml.includes('关键决策') && zhHtml.includes('每集调度矩阵'), 'zh 界面标签');
ok(zhHtml.includes('主角组 1–5 人') && zhHtml.includes('全部通过'), 'zh 质量门文案');
ok(zhHtml.includes('主角 2 · 配角 2 · 功能 1') && zhHtml.includes('人群 ×1（第 2 集）'), 'zh KPI/折算文案');
ok(!zhHtml.includes('Noto Sans KR') && !zhHtml.includes('품질 게이트'), 'zh 界面不带韩文字体与韩文标签');
ok(renderHtml(FIXTURE).includes('<html lang="zh">'), '样例 outline.lang=zh → 默认中文界面');
{
  const zhMd = renderMarkdown(FIXTURE);
  ok(zhMd.startsWith('# 渡口 · 短剧改编大纲') && zhMd.includes('6 集 × 2 分钟'), 'zh MD 标题与参数行');
  for (const sec of ['一、改编说明', '二、人物表', '三、爽点表', '四、分集梗概', '五、资产清单']) ok(zhMd.includes(sec), `zh MD 有${sec}`);
  ok(zhMd.includes('【钩子】') && zhMd.includes('（由分集数据自动汇总）'), 'zh MD 栏目标签');
  eq(fmtEps([1, 3, 5, 7, 9], undefined), '5화', 'fmtEps 默认 ko');
}
// 导出：zh 报告内嵌的也是原样
{
  const embedded = renderHtml(FIXTURE).match(/<script type="application\/json" id="outline-data">([\s\S]*?)<\/script>/)[1];
  eq(JSON.stringify(JSON.parse(embedded.replace(/\\u003c/g, '<'))), JSON.stringify(FIXTURE), 'zh 报告导出数据与样例逐字节一致');
}

const enHtml = renderHtml(KO, 'en');
ok(enHtml.includes('<html lang="en">'), '英文界面 lang="en"');
ok(enHtml.includes('Export JSON'), 'EN 报告有 Export JSON 按钮');
ok(enHtml.includes('Key decisions'), 'EN 报告有 Key decisions 区块');
ok(enHtml.includes('Dispatch matrix'), 'EN 报告有 Dispatch matrix 区块');
ok(enHtml.includes('Beat rhythm') && enHtml.includes('Scene overview'), 'EN 报告有 Beat rhythm 和 Scene overview');
ok(enHtml.includes('Asset conversion') && enHtml.includes('Quality gates'), 'EN 报告有 Asset conversion 和 Quality gates');
ok(!enHtml.includes('导出 JSON'), 'EN 报告不含中文导出按钮');
ok(!enHtml.includes('关键决策'), 'EN 报告不含中文关键决策标题');
ok(!enHtml.includes('每集调度矩阵') && !enHtml.includes('资产量折算'), 'EN 报告不含中文区块标题');
ok(enHtml.includes('悬念钩'), 'EN 报告里爽点类型是数据，保持原样');
ok(enHtml.includes('Leads 1–5'), 'EN 报告的质量门标签翻译且阈值原样保留');
ok(!enHtml.includes('主角组 1–5 人'), 'EN 报告不再出现中文门标签');
ok(enHtml.includes('Episode 1'), 'EN 分集卡标题');

// outline.json 顶层 lang 字段生效，显式 --lang 优先
{
  const o = clone();
  o.lang = 'en';
  ok(renderHtml(o).includes('<html lang="en">'), 'outline.lang=en 时默认出英文界面');
  ok(renderHtml(o, 'zh').includes('<html lang="zh">'), '显式 lang 参数优先于 outline.lang');
  ok(renderHtml(o, 'ko').includes('<html lang="ko">'), '显式 --lang ko 优先于 outline.lang');
}

const enMd = renderMarkdown(KO, 'en');
ok(enMd.startsWith('# 渡口 · Short-Drama Adaptation Outline'), 'EN MD 标题');
ok(enMd.includes('1. Adaptation notes') && enMd.includes('5. Asset list'), 'EN MD 章节标题');
// 质量门 label（含【钩子】字样）是数据不翻译，只查界面上的栏目标签
ok(enMd.includes('**[Hook]**') && !enMd.includes('**【钩子】**'), 'EN MD 钩子栏用英文方括号');

// 非法语言直接抛错，不静默回退
{
  let threw = '';
  try {
    renderHtml(FIXTURE, 'fr');
  } catch (e) {
    threw = e.message;
  }
  ok(threw.includes('ko / zh / en'), '非法语言抛错——界面只内置 ko / zh / en');
}

eq(DEFAULT_PER_VOLUME, 15, '默认每卷 15 章');

console.log(`✓ 자체 테스트 ${passed}개 모두 통과`);
