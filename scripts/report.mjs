#!/usr/bin/env node
/**
 * report.mjs - 왼쪽 탐색 전환을 통해 소설 시리즈의 각 기술에 대한 보고서를 단일 페이지로 결합합니다.
 *
 * 포지셔닝: **6번째 스킬이 아닌 어셈블러**. 스킬 코드를 가져오지는 않지만 각각의 스킬 코드를 조정합니다.
 * `render --html` 제품을 꺼내서 조립해보세요. 세 가지 이점:
 *
 *   1. 6가지 스킬 중 한 줄도 바꾸지 마세요. 6가지 기술 각각은 여전히 ​​독립적으로 실행될 수 있으며 별도로 복사될 수 있습니다.
 *   2. 각 스킬(이미지가 존재할 때만 그리기, ctx 어셈블리, 언어 우선 순위)에 대한 로딩 로직의 복사본은 하나만 있으며 여기에 다시 작성되지 않습니다.
 *   3. 특정 스킬의 렌더링이 변경되면 자동으로 따라가며 드리프트되지 않습니다.
 *
 * 병합는 세 가지 문제를 해결해야 하며, 모든 작업은 기술을 침해하지 않고 이 파일에서 수행됩니다.
 *
 *   - **스타일 냄새**: 5개의 보고서는 57개의 클래스 이름을 공유하며, 그 중 13개는 이름은 동일하고 정의가 다릅니다(`.copy` `.kpis`
 *     `.badge` `.chip`…). 이는 각 스타일의 각 선택기에 범위 접두어를 추가하여 수행됩니다.
 *     측정됨: 5개의 보고서에는 CSS에 `#id` 선택기가 없으므로 클래스 및 요소 선택기만 처리됩니다.
 *   - **스크립트 냄새**: 각 보고서의 스크립트는 `document.querySelector('.expo')`와 같은 전역 쿼리입니다.
 *     페이지를 합성한 후에는 첫 번째 페이지만 적중됩니다. 5개의 내보내기 버튼이 모두 비활성화됩니다. 방법은 각 스크립트를 하나의 레이어로 덮는 것입니다.
 *     범위 프록시는 쿼리를 자체 창으로 제한합니다.
 *   - **이미지 경로**는 각 리포트의 JSON 파일을 기준으로 한다（`images/…`、`E01-01/f1.png`）。
 *     합성 후에는 출력 파일의 위치에 따라 다시 계산해야 합니다.
 *
 * 사용법은 USAGE를 참조하세요.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, writeFileSync } from 'node:fs';
import { readJson } from './project-files.mjs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const skillsDir = resolve(here, '..', 'skills');

/* ------------------------------------------------------------------ */
/* 패널 정의*/
/* ------------------------------------------------------------------ */

/**
 *
 * `needs`는 이 보고서를 렌더링할 때 공급되어야 하는 업스트림입니다. 병합 서버에는 모든 경로가 있습니다.
 * 이를 각각의 렌더에 쉽게 전달하므로 사용자는 긴 매개변수 목록을 직접 입력할 필요가 없습니다. 스토리보드 `--script`
 * 이는 엄격한 전제 조건(스크립트 없이 직접 오류를 보고함)이며 나머지는 선택적 개선 사항입니다.
 *
 * `dir`는 엔드투엔드 데모 작업 디렉터리 규칙의 해당 하위 디렉터리 이름이며 `--from`가 자동으로 검색될 때 사용됩니다.
 */
export const PANES = [
  {
    id: 'outline',
    skill: 'novel-outline',
    flag: '--outline',
    dir: 'outline',
    labelKo: '아웃라인',
    hintKo: '각색 구조와 회차',
    labelEn: 'Outline',
    hintEn: 'Adaptation & episodes',
    needs: [],
  },
  {
    id: 'characters',
    skill: 'novel-characters',
    flag: '--cast',
    dir: 'characters',
    labelKo: '인물',
    hintKo: '프로필과 설정화',
    labelEn: 'Characters',
    hintEn: 'Profiles & sheets',
    needs: [],
  },
  {
    id: 'art',
    skill: 'novel-art',
    flag: '--art',
    dir: 'art',
    labelKo: '미술',
    hintKo: '장소와 소품',
    labelEn: 'Art',
    hintEn: 'Scenes & props',
    needs: ['--cast'],
  },
  {
    id: 'script',
    skill: 'novel-script',
    flag: '--script',
    dir: 'script',
    labelKo: '대본',
    hintKo: '씬, 비트, 대사',
    labelEn: 'Screenplay',
    hintEn: 'Scenes, beats, lines',
    needs: ['--outline', '--art', '--cast'],
  },
  {
    id: 'storyboard',
    skill: 'novel-storyboard',
    flag: '--storyboard',
    dir: 'storyboard',
    labelKo: '스토리보드',
    hintKo: '세그먼트, 컷, 첫 프레임',
    labelEn: 'Storyboard',
    hintEn: 'Segments, cuts, frames',
    needs: ['--script', '--outline', '--art', '--cast'],
  },
];

/* ------------------------------------------------------------------ */
/* 문서 열기*/
/* ------------------------------------------------------------------ */

/**
 * 전체 HTML 문서를 { 스타일, 본문, 스크립트, 제목 }으로 분할합니다.
 *
 * 각 보고서는 `<!doctype html><html><head><style>…</style></head><body>…</body></html>`입니다.
 * 이는 고정된 모양을 가지므로 정규화가 충분합니다. DOM 파서가 도입되지 않으며 이 웨어하우스에는 종속성이 없습니다.
 */
export function splitDoc(html) {
  const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);

  // **실제 JavaScript만**. 모든 보고서에서는 `<script type="application/json" id="…-data">`를 사용합니다.
  // 내보내기 버튼이 읽을 수 있도록 자체 소스 JSON을 삽입하세요. 이는 스크립트가 아닌 데이터이며 텍스트에 그대로 남아 있어야 합니다.
  // 잘못 선택하면 코드로 실행되어 브라우저가 직접 `Unexpected token ':'`를 덤프하게 됩니다.
  const isJs = (attrs) => {
    if (/\bsrc=/.test(attrs)) return false;
    const type = (attrs.match(/\btype="([^"]*)"/) ?? [])[1];
    return !type || /^(text\/javascript|module|application\/javascript)$/i.test(type);
  };
  const SCRIPT_RE = /<script([^>]*)>([\s\S]*?)<\/script>/g;
  const scripts = [...html.matchAll(SCRIPT_RE)].filter((m) => isJs(m[1])).map((m) => m[2]);

  const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/);
  let body = bodyMatch ? bodyMatch[1] : html;
  // 본문에서 JS를 제거하고(별도로 범위를 지정해야 함) 데이터 블록은 그대로 둡니다.
  body = body.replace(SCRIPT_RE, (whole, attrs) => (isJs(attrs) ? '' : whole));
  const title = (html.match(/<title>([\s\S]*?)<\/title>/) ?? [])[1] ?? '';
  return { style: styles.join('\n'), body, scripts, title };
}

/* ------------------------------------------------------------------ */
/* 스타일 플러스 범위*/
/* ------------------------------------------------------------------ */

/**
 * 스타일 시트의 각 선택기에 범위 접두어를 추가합니다.
 *
 * 네 가지 유형에는 특별한 처리가 필요합니다.
 *   - `:root` / `html` / `body` → 범위 자체로 직접 대체됨(사용자 정의 속성이 창에 걸려 있음,
 *     창은 평소와 같이 상속됩니다)
 *   - `@keyframes` → **전체가 유지**이며, 내부의 `0%` `from` `to`는 셀렉터가 아닙니다.
 *   - `@media` / `@supports` → 내부에서 재귀 처리로, `@` 라인 자체는 움직이지 않습니다.
 *   - 쉼표로 구분된 선택자 그룹 → 각 항목의 접두사
 */
export function scopeCss(css, scope) {
  // 먼저 주석을 제거하십시오. 규칙 사이의 주석은 다음 선택기의 일부로 처리되며 주석의 쉼표는
  // 선택기 절단 – 측정 `/* episode overview: first three cards, … * /` 그게 다입니다
  // 선택자가 되십시오. 떼어내는 것이 가장 쉬운 해결책이며, 병합 제품에서는 이러한 설명이 필요하지 않습니다.
  const css2 = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  let i = 0;

  const readBlock = (from) => {
    // `{`에서 해당 `}`로 페어링을 시작하고 끝 위치로 돌아갑니다(`}` 이후를 가리킴)
    let depth = 0;
    for (let k = from; k < css2.length; k += 1) {
      if (css2[k] === '{') depth += 1;
      else if (css2[k] === '}') {
        depth -= 1;
        if (depth === 0) return k + 1;
      }
    }
    return css2.length;
  };

  while (i < css2.length) {
    const brace = css2.indexOf('{', i);
    if (brace < 0) { out.push(css2.slice(i)); break; }
    const head = css2.slice(i, brace).trim();
    const end = readBlock(brace);
    const inner = css2.slice(brace + 1, end - 1);

    if (/^@(keyframes|font-face|counter-style|property)/i.test(head)) {
      // 애니메이션 키프레임과 글꼴 선언은 그대로 이동되며, 내부에 선택기가 없습니다.
      out.push(`${head}{${inner}}`);
    } else if (/^@(media|supports|layer|container)/i.test(head)) {
      out.push(`${head}{${scopeCss(inner, scope)}}`);
    } else if (head.startsWith('@')) {
      out.push(`${head}{${inner}}`);
    } else {
      const scoped = head
        .split(',')
        .map((sel) => {
          const s = sel.trim();
          if (!s) return '';
          // 페이지 수준 선택기가 범위 자체로 대체되었습니다. 사용자 정의 속성과 기본 레이아웃이 창에 포함됩니다.
          if (/^(:root|html|body)$/.test(s)) return scope;
          if (/^(:root|html|body)\b/.test(s)) return s.replace(/^(:root|html|body)\b/, scope);
          // `*`는 창 자체가 아닌 다른 항목을 선택할 때 의미 체계 드리프트를 방지하기 위해 단일 창을 사용할 때 공백을 추가하지 않습니다.
          return `${scope} ${s}`;
        })
        .filter(Boolean)
        .join(',');
      out.push(`${scoped}{${inner}}`);
    }
    i = end;
  }
  return out.join('\n');
}

/* ------------------------------------------------------------------ */
/* 바디 플러스 스코프*/
/* ------------------------------------------------------------------ */

/**
 * 텍스트에 ID 접두사를 붙이고 이에 대한 참조를 동시에 변경합니다.
 *
 * 측정됨: 5개 보고서(`#ep-1`…`#ep-6`, `#sec-gates`,
 * `#sec-scenes`, `#sec-rhythm`). 변경하지 않으면 페이지의 기준점이 다른 패널로 이동합니다.
 *
 * 함께 변경되는 기준점: `href="#…"`, `data-pane="…"` (개요의 차트/테이블 전환은 이에 따라 다릅니다.
 * `p.id` 비교), `aria-controls`, `for`. **스크립트의 ID 문자열은 변경할 필요가 없습니다**——
 * 범위 프록시는 `getElementById`에 접두사를 자동으로 추가합니다.
 */
export function scopeHtml(body, prefix) {
  return body
    .replace(/\bid="([^"]+)"/g, (_, id) => `id="${prefix}${id}"`)
    .replace(/\bhref="#([^"]+)"/g, (_, id) => `href="#${prefix}${id}"`)
    .replace(/\bdata-pane="([^"]+)"/g, (_, id) => `data-pane="${prefix}${id}"`)
    .replace(/\baria-controls="([^"]+)"/g, (_, id) => `aria-controls="${prefix}${id}"`)
    .replace(/\bfor="([^"]+)"/g, (_, id) => `for="${prefix}${id}"`);
}

/**
 * 출력 파일을 기준으로 이미지의 상대 경로를 다시 계산한다.
 *
 * 각 보고서의 그림은 해당 json이 있는 디렉터리에 해당합니다(문자는 `images/…`, 스토리보드는 `E01-01/f1.png`).
 * 페이지를 병합한 후 브라우저는 병합 파일의 위치에 따라 페이지를 구문 분석합니다. 다시 계산하지 않으면 이미지가 깨집니다.
 * `data:` 및 절대 주소는 변경되지 않습니다.
 */
export function rebaseAssets(text, fromDir, outDir) {
  const fix = (p) => {
    if (!p || /^(data:|https?:|file:|\/|#)/i.test(p)) return p;
    const rel = relative(outDir, resolve(fromDir, p)).split('\\').join('/');
    return rel || p;
  };
  return text
    .replace(/\b(src|data-img|data-src|poster)="([^"]*)"/g, (m, attr, val) => `${attr}="${fix(val)}"`)
    // 스타일시트의 인라인 스타일 및 `url(...)`. 역할 보고서의 썸네일입니다.
    // (`style="background-image:url('images/…')"`), 속성만 확인하면 누락됩니다.
    // 썸네일의 성능은 404이지만 큰 이미지의 경우 정상입니다. 문제를 해결하기 어렵기 때문에 두 경로가 모두 포함됩니다.
    .replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, q, val) => `url(${q}${fix(val)}${q})`);
}

/* ------------------------------------------------------------------ */
/* 스크립트 플러스 범위*/
/* ------------------------------------------------------------------ */

/**
 * 보고서 스크립트의 범위를 지정합니다.
 *
 * 각 보고서의 스크립트는 전역 쿼리인 `document.querySelector('.expo')`로 작성되어 하나의 페이지로 결합됩니다.
 * 그 후에는 첫 번째 패널의 하나만 적중되고 나머지 4개의 내보내기 버튼은 직접 비활성화됩니다. 여기서 프록시를 사용하세요
 * `document`가 대체되었습니다. 쿼리 클래스 메서드는 자체 창으로 제한되며 `getElementById`는 쉽게 추가됩니다.
 * id 접두사(따라서 스크립트의 id 문자열을 변경할 필요가 없음), 나머지 속성과 메서드는 있는 그대로 투명하게 true로 전달됩니다.
 * 문서(`createElement`도 사용됨).
 *
 * 전체 단락은 IIFE로 패키지되어 있으며 각 보고서의 최상위 레벨도 격리되어 있습니다. `const` - 동일한 이름을 가진 5개의 스크립트가 있습니다.
 */
export function scopeJs(js, paneId, prefix) {
  return `(function(){
var __root=window.document.getElementById(${JSON.stringify(paneId)});
if(!__root)return;
var __doc=window.document;
var document=new Proxy(__doc,{get:function(t,k){
  if(k==='querySelector')return function(s){return __root.querySelector(s);};
  if(k==='querySelectorAll')return function(s){return __root.querySelectorAll(s);};
  if(k==='getElementById')return function(id){
    return __root.querySelector('#'+(window.CSS&&CSS.escape?CSS.escape(${JSON.stringify(prefix)}+id):${JSON.stringify(prefix)}+id));
  };
  var v=t[k];
  return typeof v==='function'?v.bind(t):v;
}});
try{
${js}
}catch(e){console.error(${JSON.stringify(paneId)},e);}
})();`;
}

/* ------------------------------------------------------------------ */
/* 패널을 조립하다*/
/* ------------------------------------------------------------------ */

/**
 * 전체 보고서 문서를 케이스에 넣을 수 있는 패널로 변환합니다.
 * 순수 기능은 파일 시스템을 건드리지 않습니다. 자체 테스트는 HTML 문자열을 직접 입력하여 확인할 수 있습니다.
 */
export function makePane(html, { id, fromDir = '.', outDir = '.' } = {}) {
  const { style, body, scripts, title } = splitDoc(html);
  const paneId = `pane-${id}`;
  const prefix = `${id}--`;
  const scoped = rebaseAssets(scopeHtml(body, prefix), fromDir, outDir);
  return {
    id,
    paneId,
    title,
    css: rebaseAssets(scopeCss(style, `#${paneId}`), fromDir, outDir),
    html: scoped,
    js: scripts.filter((s) => s.trim()).map((s) => scopeJs(s, paneId, prefix)).join('\n'),
  };
}

/* ------------------------------------------------------------------ */
/* 쉘*/
/* ------------------------------------------------------------------ */

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const SHELL_I18N = {
  ko: {
    kicker: '숏드라마 제작 리포트',
    nav: '파이프라인',
    expandAll: '전체 펼치기',
    expandHint: '전체를 펼치면 Cmd+F로 모든 패널을 검색할 수 있어요',
    collapse: '패널 보기로 돌아가기',
    empty: '어느 단계도 결과물이 없어요. json을 하나 이상 넘겨 주세요',
    htmlLang: 'ko',
  },
  en: {
    kicker: 'Short-drama production report',
    nav: 'Pipeline',
    expandAll: 'Show all',
    expandHint: 'Showing all panes makes Cmd+F reach every section',
    collapse: 'Back to panes',
    empty: 'No stage produced anything — pass at least one json',
    htmlLang: 'en',
  },
};

/**
 * 셸 레이아웃: 왼쪽의 고정 탐색 + 오른쪽의 콘텐츠 영역.
 *
 * 현재 패널만 표시되므로 Cmd+F는 기본적으로 현재 패널만 검색합니다. 이는 각 보고서의 "모두 타일링"과 동일합니다.
 * 그러나 Cmd+F의 디자인 아이디어는 상충됩니다. 따라서 "모두 타일링" 스위치는 그대로 유지됩니다. 이 스위치를 누르면 모든 패널이 타일링됩니다.
 * 표시, 검색 복원 글로벌. 기본적으로 열로 나누어져 있는데, 5개의 복사본을 합치면 거의 600,000자에 달하고 한꺼번에 렌더링하기에는 매우 무거워지기 때문입니다.
 */

export const paneLabel = (meta, lang) => (lang === 'en' ? meta.labelEn : meta.labelKo);
export const paneHint = (meta, lang) => (lang === 'en' ? meta.hintEn : meta.hintKo);

export function renderShell(panes, { title = '', lang = 'ko', subtitle = '' } = {}) {
  const t = SHELL_I18N[lang] ?? SHELL_I18N.ko;
  const nav = panes
    .map(
      (p, i) => `<button class="rp-nv${i === 0 ? ' rp-on' : ''}" data-pane="${esc(p.paneId)}" type="button">
  <span class="rp-nv-i">${String(i + 1)}</span>
  <span class="rp-nv-t"><b>${esc(paneLabel(p.meta, lang))}</b><small>${esc(paneHint(p.meta, lang))}</small></span>
</button>`,
    )
    .join('\n');

  const body = panes
    .map((p, i) => `<section class="rp-pane${i === 0 ? ' rp-on' : ''}" id="${esc(p.paneId)}">${p.html}</section>`)
    .join('\n');

  return `<!doctype html>
<html lang="${t.htmlLang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(t.kicker)}</title>
<style>
/* ---- 통합 보고서 화면 스타일 ---- */
:root{
  --paper:#f6f6f4; --panel:#fff; --ink:#1a1a18; --ink-2:#44443f; --ink-3:#77776f;
  --rule:#d2d5d0; --rule-2:#c2c6bf; --seal:#8a3324; --seal-soft:#8a332412;
  --rail:248px;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{
  background:var(--paper); color:var(--ink);
  font:14px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic","PingFang SC","Hiragino Sans GB","Microsoft YaHei",sans-serif;
  -webkit-font-smoothing:antialiased;
}
.rp-app{display:flex;align-items:flex-start;min-height:100vh}

/* ---- 왼쪽 탐색 메뉴 ---- */
.rp-rail{
  position:sticky;top:0;flex:0 0 var(--rail);width:var(--rail);height:100vh;
  background:var(--panel);border-right:1px solid var(--rule);
  display:flex;flex-direction:column;padding:22px 14px 16px;
}
.rp-brand{padding:0 8px 16px;border-bottom:1px solid var(--rule);margin-bottom:14px}
.rp-brand h1{margin:0;font-size:19px;font-weight:650;letter-spacing:.02em;line-height:1.3}
.rp-brand p{margin:5px 0 0;font-size:11.5px;color:var(--ink-3);letter-spacing:.06em}
.rp-brand .rp-sub{margin-top:8px;font-size:11.5px;color:var(--ink-2);line-height:1.5}
.rp-navlab{padding:0 8px 8px;font-size:10.5px;letter-spacing:.14em;color:var(--ink-3);text-transform:uppercase}
.rp-nv{
  display:flex;align-items:center;gap:10px;width:100%;padding:9px 8px;margin-bottom:2px;
  border:0;border-radius:7px;background:transparent;cursor:pointer;text-align:left;
  color:var(--ink-2);font:inherit;transition:background .12s,color .12s;
}
.rp-nv:hover{background:#0000000a}
.rp-nv .rp-nv-i{
  flex:0 0 22px;height:22px;border-radius:5px;border:1px solid var(--rule-2);
  display:grid;place-items:center;font-size:11px;color:var(--ink-3);background:var(--paper);
}
.rp-nv .rp-nv-t{display:flex;flex-direction:column;min-width:0}
.rp-nv .rp-nv-t b{font-weight:600;font-size:13.5px;color:var(--ink)}
.rp-nv .rp-nv-t small{font-size:11px;color:var(--ink-3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.rp-nv.rp-on{background:var(--seal-soft)}
.rp-nv.rp-on .rp-nv-i{background:var(--seal);border-color:var(--seal);color:#fff}
.rp-nv.rp-on .rp-nv-t b{color:var(--seal)}
.rp-railfoot{margin-top:auto;padding:12px 8px 0;border-top:1px solid var(--rule)}
.rp-allbtn{
  width:100%;padding:7px 10px;border:1px solid var(--rule-2);border-radius:7px;
  background:var(--panel);color:var(--ink-2);font:inherit;font-size:12px;cursor:pointer;
}
.rp-allbtn:hover{border-color:var(--seal);color:var(--seal)}
.rp-allbtn:focus-visible{outline:2px solid var(--seal);outline-offset:2px}
.rp-railfoot p{margin:8px 2px 0;font-size:10.5px;color:var(--ink-3);line-height:1.5}

/* ---- 본문 ---- */
.rp-main{flex:1 1 auto;min-width:0}
.rp-pane{display:none}
.rp-pane.rp-on{display:block}
.rp-app.rp-all .rp-pane{display:block;border-bottom:1px solid var(--rule)}
.rp-app.rp-all .rp-rail .rp-nv{opacity:.55}

/* 패널의 폭은 통합 화면의 본문 영역이 정한다. */
.rp-pane{max-width:100%;overflow-x:auto}

@media (max-width:900px){
  .rp-app{display:block}
  .rp-rail{position:static;width:auto;height:auto;flex:none;border-right:0;border-bottom:1px solid var(--rule)}
  .rp-railfoot{margin-top:12px}
}
@media print{
  .rp-rail{display:none}
  .rp-pane{display:block!important;break-after:page}
}

/* ---- 패널별 범위가 지정된 스타일 ---- */
${panes.map((p) => `/* ===== ${p.id} ===== */\n${p.css}`).join('\n')}
</style>
</head>
<body>
<div class="rp-app" id="rp-app">
  <nav class="rp-rail">
    <div class="rp-brand">
      <h1>${esc(title)}</h1>
      <p>${esc(t.kicker)}</p>
      ${subtitle ? `<div class="rp-sub">${esc(subtitle)}</div>` : ''}
    </div>
    <div class="rp-navlab">${esc(t.nav)}</div>
    ${nav}
    <div class="rp-railfoot">
      <button class="rp-allbtn" id="rp-allbtn" type="button">${esc(t.expandAll)}</button>
      <p>${esc(t.expandHint)}</p>
    </div>
  </nav>
  <main class="rp-main">
${body}
  </main>
</div>
<script>
(function(){
  var app=document.getElementById('rp-app');
  var navs=[].slice.call(document.querySelectorAll('.rp-rail .rp-nv'));
  var panes=[].slice.call(document.querySelectorAll('.rp-main .rp-pane'));
  function show(id){
    navs.forEach(function(n){n.classList.toggle('rp-on',n.dataset.pane===id);});
    panes.forEach(function(p){p.classList.toggle('rp-on',p.id===id);});
    if(history.replaceState)history.replaceState(null,'','#'+id);
    window.scrollTo(0,0);
  }
  navs.forEach(function(n){n.addEventListener('click',function(){app.classList.remove('rp-all');show(n.dataset.pane);});});
  // 숫자 키로 패널을 전환한다.
  document.addEventListener('keydown',function(e){
    if(e.metaKey||e.ctrlKey||e.altKey)return;
    var tag=(e.target&&e.target.tagName||'').toLowerCase();
    if(tag==='input'||tag==='textarea')return;
    var i=parseInt(e.key,10);
    if(i>=1&&i<=navs.length){app.classList.remove('rp-all');show(navs[i-1].dataset.pane);}
  });
  // 모든 패널을 펼치면 브라우저에서 전체를 검색할 수 있다.
  var all=document.getElementById('rp-allbtn');
  var LBL={on:${JSON.stringify(t.collapse)},off:${JSON.stringify(t.expandAll)}};
  all.addEventListener('click',function(){
    var on=app.classList.toggle('rp-all');
    all.textContent=on?LBL.on:LBL.off;
  });
  // 해시 링크로 해당 패널을 연다.
  var h=(location.hash||'').replace(/^#/,'');
  if(h&&document.getElementById(h))show(h);
})();
</script>
${panes.map((p) => (p.js ? `<script>\n${p.js}\n</script>` : '')).filter(Boolean).join('\n')}
</body>
</html>`;
}

/* ------------------------------------------------------------------ */
/* CLI                                                                 */
/* ------------------------------------------------------------------ */

const USAGE = `report.mjs —— novel 시리즈 각 스킬의 리포트를 한 페이지로 합칩니다

  node scripts/report.mjs --from <데모 폴더> [--out report.html] [--lang ko|en]
  node scripts/report.mjs --outline o.json --cast c.json … [--out report.html]

  --from <폴더>      작업 폴더 규칙에 따라 자동으로 찾습니다:
                     outline/ characters/ art/ script/ storyboard/ 에서 json을 하나씩
  --outline <f>      단계별 json을 직접 지정합니다. --from과 함께 쓸 수 있고 직접 지정한 쪽이 우선
  --cast <f>
  --art <f>
  --script <f>
  --storyboard <f>
  --out <f>          출력 경로, 기본값 report.html
  --lang ko|en    겉틀과 각 리포트의 화면 언어, 기본값 ko
  --title <s>        왼쪽 위 제목, 기본값은 첫 번째 json의 source

  **넘긴 단계만큼 패널이 생깁니다** —— 인물만 있으면 패널 하나, 다섯 단계가 다 있으면 다섯 개.
  각 스킬의 render는 그대로이고, 각자 따로 리포트를 낼 수도 있습니다.`;

function flag(argv, name, fallback = null) {
  const i = argv.indexOf(name);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
}

/** 이 섹션의 출력과 유사한 디렉터리에서 유일한 json을 찾습니다(보고서 및 인벤토리 파일 제외).*/
function findJson(dir, skill) {
  if (!existsSync(dir)) return null;
  const kind = skill.replace('novel-', '');
  const stem = kind === 'characters' ? 'cast' : kind;
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !/manifest|\.gates/i.test(f))
    .filter((f) => f.toLowerCase().includes(stem));
  return files.length ? join(dir, files[0]) : null;
}

function main(argv) {
  if (!argv.length || argv.includes('-h') || argv.includes('--help')) {
    console.log(USAGE);
    return;
  }
  const from = flag(argv, '--from');
  const outPath = resolve(flag(argv, '--out', 'report.html'));
  const outDir = dirname(outPath);
  const lang = flag(argv, '--lang', 'ko');

  // 경로 소스: 먼저 명시적 매개변수를 지정한 후 --from 디렉토리에서 자동 검색합니다.
  const paths = {};
  for (const p of PANES) {
    const explicit = flag(argv, p.flag);
    paths[p.flag] = explicit ? resolve(explicit) : from ? findJson(resolve(from, p.dir), p.skill) : null;
  }

  const chosen = PANES.filter((p) => paths[p.flag]);
  if (!chosen.length) throw new Error(`어느 단계의 결과물도 찾지 못했어요.\n\n${USAGE}`);

  const panes = [];
  for (const p of chosen) {
    const jsonPath = paths[p.flag];
    const cli = join(skillsDir, p.skill, 'scripts', `${p.skill}.mjs`);
    const args = ['render', jsonPath, '--html', '--lang', lang];
    if (p.id === 'storyboard') {
      for (const option of ['--protocol', '--episode']) if (flag(argv, option)) args.push(option, flag(argv, option));
    }
    for (const need of p.needs) {
      // 상류에 있는 것이 있으면 가져오십시오. 그렇지 않다면 가져오지 마세요. 각 스킬은 건너뛴 내용을 설명합니다.
      if (paths[need]) args.push(need, paths[need]);
    }
    let html;
    try {
      // cwd는 json이 위치한 디렉터리에 설정됩니다. 각 스킬의 그래프 존재 확인은 해당 디렉터리를 기준으로 수행됩니다.
      html = execFileSync(process.execPath, [cli, ...args], {
        cwd: dirname(jsonPath),
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, NODE_OPTIONS: '' },
      });
    } catch (e) {
      const why = (e.stderr || e.message || '').trim().split('\n')[0];
      console.error(`⚠️ ${p.skill} 단계를 렌더링하지 못해 건너뜁니다: ${why}`);
      continue;
    }
    const pane = makePane(html, { id: p.id, fromDir: dirname(jsonPath), outDir });
    pane.meta = p;
    panes.push(pane);
  }

  if (!panes.length) throw new Error('모든 단계의 렌더링이 실패해 합칠 내용이 없어요');

  const titleFlag = flag(argv, '--title');
  let title = titleFlag;
  if (!title) {
    const first = paths[chosen[0].flag];
    try {
      title = readJson(first).source ?? '';
    } catch { /* 읽을 수 없으면 파일 이름이 반환됩니다.*/ }
    if (!title) title = basename(first).replace(/[-_](cast|outline|art|script|storyboard)\.json$/i, '').replace(/\.json$/i, '');
  }

  const sub = panes.map((p) => paneLabel(p.meta, lang)).join(' · ');
  writeFileSync(outPath, renderShell(panes, { title, lang, subtitle: sub }));
  console.log(`✓ 패널 ${panes.length}개 → ${relative(process.cwd(), outPath) || outPath}`);
  for (const p of panes) console.log(`    ${paneLabel(p.meta, lang)}  ${p.title || ''}`);
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    return resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  process.stdout.on('error', (e) => {
    if (e.code === 'EPIPE') process.exit(0);
    throw e;
  });
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
