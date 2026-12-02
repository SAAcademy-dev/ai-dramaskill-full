#!/usr/bin/env node
// 자체 테스트: Report.mjs의 모든 결정론적 논리를 다룹니다.
// 모델이 호출되지 않고 브라우저가 사용되지 않으며 각 기술의 렌더링이 실행되지 않습니다. 순수 문자열이 입력되고 종료됩니다.
//   node scripts/report-selftest.mjs

import assert from 'node:assert/strict';
import {
  PANES,
  makePane,
  rebaseAssets,
  renderShell,
  scopeCss,
  scopeHtml,
  scopeJs,
  splitDoc,
} from './report.mjs';

let passed = 0;
function ok(cond, msg) { assert.ok(cond, msg); passed += 1; }
function eq(a, b, msg) { assert.strictEqual(a, b, `${msg} — 기대 ${b}, 실제 ${a}`); passed += 1; }

/* ---------------- 패널 정의 ----------------*/

eq(PANES.length, 5, "파이프라인의 5개 섹션 각각에는 하나의 패널이 있습니다.");
eq(PANES[0].id, 'outline', "개요가 먼저 옵니다. 순서도에 따른 순서입니다.");
eq(PANES.at(-1).id, 'storyboard', "스토리보드가 마지막 순위");
ok(new Set(PANES.map((p) => p.id)).size === PANES.length, "패널 ID가 반복되지 않습니다.");
ok(new Set(PANES.map((p) => p.flag)).size === PANES.length, "매개변수 이름은 반복되지 않습니다.");
ok(PANES.find((p) => p.id === 'storyboard').needs.includes('--script'), "스토리보드는 스크립트에 대한 강한 의존성을 선언합니다.");
ok(PANES.find((p) => p.id === 'outline').needs.length === 0, "윤곽선이 출발점, 상류로 가지 마세요");
for (const p of PANES) {
  ok(p.labelKo && p.labelEn && p.hintKo && p.hintEn, `${p.id} 완전한 중국어 및 영어 버전`);
  ok(p.labelKo && p.hintKo, `${p.id} 한국어 문구가 있다`);
  ok(p.needs.every((n) => PANES.some((x) => x.flag === n)), `${p.id} 정의된 매개변수에 따라 다름`);
}

/* ---------------- splitDoc ---------------- */

const DOC = `<!doctype html><html lang="zh"><head><meta charset="utf-8">
<title>나루터 · 인물 설정집</title>
<style>:root{--a:1}.card{color:red}</style></head>
<본문>
<header class="hd">제목</header>
<script type="application/json" id="cast-data">{"source":"나루터","n":1}<\/script>
<script>document.querySelector('.expo').addEventListener('click',()=>{});<\/script>
</body></html>`;

{
  const d = splitDoc(DOC);
  eq(d.title, '나루터 · 인물 설정집', "제목 가져오기");
  ok(d.style.includes('.card{color:red}'), "스타일을 얻으세요");
  eq(d.scripts.length, 1, "실제 JavaScript를 가져가세요.");
  ok(d.scripts[0].includes('addEventListener'), "얻은 것은 스크립트 텍스트입니다");

  // 이 문서는 실제 버그로 인해 강제로 작성되었습니다. 각 보고서에는 <script type="application/json">이 포함되어 있습니다.
  // 내보내기 버튼으로 자신의 소스 JSON을 읽습니다. 스크립트로 잘라서 실행하면 브라우저가 직접 덤프합니다.
  // `Unexpected token ':'`이며 5개의 패널이 모두 함께 폐기됩니다.
  ok(d.body.includes('id="cast-data"'), "데이터 블록은 텍스트에 남아 있으며 스크립트에 의해 처리되지 않습니다.");
  ok(!d.scripts.some((s) => s.includes('"source"')), "데이터 블록은 스크립트로 추출되지 않습니다.");
  ok(!d.body.includes('addEventListener'), "실제 스크립트가 텍스트에서 제거되었습니다.");
}

{
  // src가 포함된 외부 링크 스크립트는 허용되지 않습니다. (이 창고에서는 생산하지 않지만 여기서 조용히 삼키지 마십시오.)
  const d = splitDoc('<body><script src="x.js"><\/script><script>var a=1;<\/script></body>');
  eq(d.scripts.length, 1, "외부 링크 스크립트는 인라인 스크립트로 간주되지 않습니다.");
  ok(d.body.includes('src="x.js"'), "외부 링크 스크립트 태그는 텍스트에 남아 있습니다.");
}

/* ---------------- scopeCss ---------------- */

{
  const css = scopeCss('.card{color:red}.a,.b{margin:0}', '#p');
  ok(css.includes('#p .card{'), "일반 클래스와 접두사");
  ok(css.includes('#p .a,#p .b{'), "쉼표로 구분된 각 문자열 앞에는 접두사가 붙습니다.");
}

{
  // :root / html / body는 범위 자체로 대체됩니다. 사용자 정의 속성은 패널에 걸려 있고 평소와 같이 패널 내부에 상속됩니다.
  const css = scopeCss(':root{--seal:#8a3324}body{font:14px sans-serif}html{margin:0}', '#p');
  ok(css.includes('#p{--seal:#8a3324}'), ":루트가 범위로 대체됨");
  ok(css.includes('#p{font:14px sans-serif}'), "본문을 범위로 교체");
  ok(!/(^|[^-\w])(:root|html|body)\s*\{/.test(css), "페이지 수준 선택기가 누출되지 않습니다.");
}

{
  // @media가 재귀적으로 들어가고, @줄 자체는 움직이지 않습니다.
  const css = scopeCss('@media (max-width:900px){.card{display:none}}', '#p');
  ok(css.includes('@media (max-width:900px){'), "@media 조건은 유지 그대로입니다.");
  ok(css.includes('#p .card{display:none}'), "@media 내부 선택자에도 접두사가 붙습니다.");
}

{
  // @keyframes 전체 블록은 그대로입니다. 0% / from / to inside는 선택기가 아니며 접두사를 추가하면 애니메이션이 직접 파괴됩니다.
  const css = scopeCss('@keyframes fade{from{opacity:0}to{opacity:1}}', '#p');
  ok(css.includes('@keyframes fade{'), "@키프레임 유지");
  ok(!css.includes('#p from'), "from은 선택자로 처리되지 않습니다.");
  ok(!css.includes('#p to'), "to는 선택자로 처리되지 않습니다.");
}

{
  // 주석: 규칙 사이의 주석은 다음 선택자의 일부로 처리되며 주석의 쉼표는 선택자가 됩니다.
  // 잘라. 실제 테스트에 따르면 18개의 규칙이 이런 식으로 범위를 벗어났기 때문에 특별히 한 가지 규칙을 못 박았습니다.
  const css = scopeCss('/* episode overview: first three cards, then clip */\n.eps{gap:8px}', '#p');
  ok(css.includes('#p .eps{'), "주석 다음의 규칙에는 평소와 같이 접두사가 붙습니다.");
  ok(!css.includes('episode overview'), "주석이 제거되었습니다.");
  ok(!css.includes('#p /*'), "댓글이 선택기에 고정되지 않습니다.");
}

{
  // 선언 블록의 주석은 구문 분석에 영향을 주지 않습니다.
  const css = scopeCss(".a{color:red/* 설명 */}", '#p');
  ok(css.includes('#p .a{'), "선언 블록의 주석은 영향을 미치지 않습니다.");
}

/* ---------------- scopeHtml ---------------- */

{
  const h = scopeHtml("<section id=\"sec-gates\"><a href=\"#sec-gates\">이동</a><b data-pane=\"tp-1\"></b></section>", 'outline--');
  ok(h.includes('id="outline--sec-gates"'), "ID와 접두사");
  ok(h.includes('href="#outline--sec-gates"'), "페이지 내의 앵커 포인트가 그에 따라 변경됩니다.");
  ok(h.includes('data-pane="outline--tp-1"'), "데이터 창은 이에 따라 수정됩니다. 개요의 차트 전환은 ID와의 비교에 따라 달라집니다.");
  // 보고서 전체에 실제로 9개의 중복 ID가 있었습니다(#ep-1…#ep-6, #sec-gates, #sec-scenes, #sec-rhythm).
  // 페이지 내의 기준점이 접두어로 지정되지 않은 경우 다른 패널로 이동합니다.
  eq(scopeHtml('<i id="ep-1"></i>', 'script--'), '<i id="script--ep-1"></i>', "서로 다른 패널에 있는 동일한 이름의 ID는 분리될 수 있습니다.");
}

{
  const h = scopeHtml("<a href=\"https://x.com/#frag\">외부 링크</a>", 'p--');
  ok(h.includes('href="https://x.com/#frag"'), "외부링크는 이동하지 않습니다");
}

/* ---------------- rebaseAssets ---------------- */

{
  const b = rebaseAssets('<img src="images/a.png">', '/demo/characters', '/demo');
  ok(b.includes('src="characters/images/a.png"'), '보고서 위치에 맞춰 상대 이미지 경로를 조정함');
}
{
  const b = rebaseAssets('<b style="background-image:url(\'images/a.png\')"></b>', '/demo/characters', '/demo');
  // 이는 실제 테스트 결과이기도 합니다. 캐릭터 보고서의 썸네일이 배경 이미지와 인라인으로 표시됩니다.
  // src 속성만 체크하면 누락이 되고, 큰 이미지의 일반적인 썸네일로는 성능이 404가 되어 문제 해결이 어렵습니다.
  ok(b.includes("url('characters/images/a.png')"), "CSS의 url()도 다시 계산됩니다.");
}
{
  const b = rebaseAssets('<img src="data:image/png;base64,AA"><img src="https://x/a.png"><img src="/abs.png">', '/demo/x', '/demo');
  ok(b.includes('src="data:image/png;base64,AA"'), "데이터: 움직이지 않음");
  ok(b.includes('src="https://x/a.png"'), "절대 주소는 변경되지 않습니다.");
  ok(b.includes('src="/abs.png"'), "루트 경로는 변경되지 않습니다.");
}
{
  const b = rebaseAssets('<img data-src="E01-01/f1.png" data-img="E01-01/f1.png">', '/demo/storyboard', '/demo');
  eq((b.match(/storyboard\/E01-01\/f1\.png/g) ?? []).length, 2, "data-src와 data-img는 모두 다시 계산됩니다.");
}

/* ---------------- scopeJs ---------------- */

{
  const js = scopeJs("document.querySelector('.expo').click();", 'pane-outline', 'outline--');
  ok(js.startsWith('(function(){'), "IIFE로 래핑됨 - 5개의 스크립트에 동일한 이름의 최상위 const가 있습니다.");
  ok(js.includes('__root'), "자신만의 패널 루트를 얻으세요");
  ok(js.includes('new Proxy'), "프록시를 사용하여 문서 인수");
  ok(js.includes("document.querySelector('.expo')"), "원래 스크립트 텍스트는 문자열을 다시 쓰지 않고 유지입니다.");
  // 구문을 설정해야 합니다. 그렇지 않으면 전체 스크립트가 브라우저에서 오류를 직접 보고합니다.
  assert.doesNotThrow(() => new Function(js), "래핑 후에도 여전히 유효한 JavaScript");
  passed += 1;
}

{
  // 패널이 존재하지 않으면 예외를 발생시키는 대신 조용히 종료합니다. 특정 섹션이 렌더링되지 않으면 다른 패널이 평소대로 작동해야 합니다.
  const js = scopeJs('boom();', 'pane-x', 'x--');
  ok(js.includes('if(!__root)return;'), "패널을 더 이상 사용할 수 없는 경우 직접 반환하세요.");
  ok(js.includes('catch'), "스크립트는 다른 패널에 영향을 주지 않고 저절로 폭발합니다.");
}

/* ---------------- makePane ---------------- */

{
  const pane = makePane(DOC, { id: 'characters', fromDir: '/demo/characters', outDir: '/demo' });
  eq(pane.id, 'characters', "패널 ID");
  eq(pane.paneId, 'pane-characters', "패널 컨테이너 ID");
  eq(pane.title, '나루터 · 인물 설정집', "원본 보고서의 제목을 가져오세요.");
  ok(pane.css.includes('#pane-characters .card{'), "스타일의 범위가 지정되었습니다.");
  ok(pane.css.includes('#pane-characters{--a:1}'), ":뿌리가 패널에 떨어짐");
  ok(pane.html.includes('id="characters--cast-data"'), "텍스트 ID가 앞에 붙음");
  ok(pane.js.includes('__root'), "스크립트의 범위가 지정되었습니다.");
  ok(!pane.html.includes('<script>'), "텍스트에 기본 스크립트가 남지 않습니다.");
}

/* ---------------- renderShell ---------------- */

{
  const mk = (id) => {
    const p = makePane(DOC.replace('나루터 · 인물 설정집', `나루터 · ${id}`), { id });
    p.meta = PANES.find((x) => x.id === id);
    return p;
  };
  const html = renderShell([mk('outline'), mk('characters')], { title: '나루터', lang: 'ko' });

  ok(html.startsWith('<!doctype html>'), "출력은 완전한 문서입니다.");
  eq((html.match(/<section class="rp-pane/g) ?? []).length, 2, "몇 개의 단락을 제공하면 몇 개의 패널이 나타납니다.");
  ok(html.includes('id="pane-outline"') && html.includes('id="pane-characters"'), "두 패널이 모두 켜져 있습니다.");
  ok(html.includes('class="rp-pane rp-on" id="pane-outline"'), "첫 번째 패널은 기본적으로 표시됩니다.");

  // 쉘 자체의 클래스 이름에는 모두 rp-라는 접두사가 붙습니다. 동일한 이름을 가진 클래스가 보고서 텍스트(.pane .on .main this)에 나타납니다.
  // 매우 일반적임) 쉘의 표시/숨김이 혼란스러워질 수 있습니다. 실제 테스트에서 한 번 발생했습니다.
  for (const c of ['app', 'rail', 'nv', 'main', 'pane', 'allbtn']) {
    ok(html.includes(`.rp-${c}`) || html.includes(`class="rp-${c}`), `껍질.${c} rp- 접두사 포함`);
  }
  const shellJs = html.slice(html.lastIndexOf('<main'), html.indexOf('__root'));
  ok(!/querySelectorAll\('\.(pane|nv|rail|main)[ '"]/.test(shellJs), "쉘 스크립트는 접두사가 붙은 클래스 이름도 확인합니다.");

  // 각 패널의 스크립트는 분리되어 있으며 서로 간섭하지 않습니다.
  eq((html.match(/__root=window\.document\.getElementById/g) ?? []).length, 2, "패널당 하나의 범위 스크립트");
  ok(html.includes('rp-allbtn'), "타일링 스위치가 있습니다. 열로 분할한 후 Cmd+F는 현재 패널만 검색하고 탈출구는 남습니다.");

  // 깊은 사슬
  ok(html.includes("location.hash"), "#pane-xxx 딥 링크 지원");
  // 숫자 키
  ok(html.includes('keydown'), "디지털 키 커팅 패널 지원");
}

{
  const p = makePane(DOC, { id: 'script' });
  p.meta = PANES.find((x) => x.id === 'script');
  const en = renderShell([p], { title: 'Ferry', lang: 'en' });
  ok(en.includes('<html lang="en">'), "영어 인터페이스를 위한 html lang");
  ok(en.includes('Screenplay'), "네비게이션용 영어 라벨");
  ok(en.includes('Show all'), "타일 버튼도 영어로 되어있습니다.");
  ok(!en.includes('전체 펼치기'), "영어 인터페이스는 중국어 쉘 카피라이팅을 유지하지 않습니다.");
}

{
  const p = makePane(DOC, { id: 'script' });
  p.meta = PANES.find((x) => x.id === 'script');
  const ko = renderShell([p], { title: '나루터' });
  ok(ko.includes('<html lang="ko">'), '기본값은 한국어 화면');
  ok(ko.includes('대본') && ko.includes('전체 펼치기'), '내비게이션과 펼치기 버튼이 한국어');
}

{
  // 단일 패널 패널도 구축해야 합니다. 캐릭터 섹션만 운영하는 사람들도 이 페이지를 얻을 수 있습니다.
  const p = makePane(DOC, { id: 'characters' });
  p.meta = PANES.find((x) => x.id === 'characters');
  const one = renderShell([p], { title: '나루터' });
  eq((one.match(/<section class="rp-pane/g) ?? []).length, 1, "패널은 페이지를 생성할 수도 있습니다.");
  ok(one.includes('rp-on'), "기본적으로 유일한 패널이 표시됩니다.");
}

{
  // XSS: 제목은 사용자가 제공하며 이스케이프해야 합니다.
  const p = makePane(DOC, { id: 'art' });
  p.meta = PANES.find((x) => x.id === 'art');
  const html = renderShell([p], { title: '<img src=x onerror=alert(1)>' });
  ok(!html.includes('<img src=x onerror'), "제목의 태그가 이스케이프되었습니다.");
  ok(html.includes('&lt;img'), "엔터티로 이스케이프됨");
}

{
  // 외부 종속성 없음: 외부 링크 리소스가 허용되지 않습니다.
  const p = makePane(DOC, { id: 'outline' });
  p.meta = PANES.find((x) => x.id === 'outline');
  const html = renderShell([p], { title: '나루터' });
  ok(!/<link\b/i.test(html), "외부 링크 스타일 시트 없음");
  ok(!/<script[^>]+\bsrc=/i.test(html), "외부 링크 스크립트 없음");
  ok(!/https?:\/\/(?!x\.com)/.test(html.replace(/https:\/\/json-schema\.org[^"']*/g, '')), "외부 요청 없음");
}

console.log(`✓ 자체 테스트 ${passed}개 모두 통과`);
