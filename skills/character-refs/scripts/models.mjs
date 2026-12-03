// 이미지 출력 적응 레이어: Qwen(원격 ComfyUI), GPT(네이티브 코덱스에 내장된 $imagegen), OpenAI Images API(GPT 이미지 2), 사용자 정의 명령 템플릿.
// 각 어댑터는 한 가지 작업만 수행합니다. 즉, {text, negative, ratio, refs[파일 경로], 시드}가 주어지면 PNG 바이트를 반환합니다.
// 자격 증명은 구성에 지정된 환경 변수 또는 .env 파일에서만 읽을 수 있으며 인쇄되지 않습니다.

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const IS_WIN = process.platform === 'win32';

/** 기본 셸에서 사용자 구성 명령을 실행합니다. shell:true가 문자열 구문 분석의 또 다른 계층을 수행하는 것을 방지하려면 인터프리터를 명시적으로 지정하십시오.*/
export function runShell(cmd, opts = {}, platform = process.platform) {
  if (platform === 'win32') {
    const comspec = opts.env?.ComSpec || process.env.ComSpec || 'cmd.exe';
    return spawnSync(comspec, ['/d', '/s', '/c', `"${cmd}"`], { ...opts, windowsVerbatimArguments: true });
  }
  return spawnSync('sh', ['-c', cmd], opts);
}

export const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
/** 구성은 스킬 설치 디렉터리에 있습니다(install.sh는 소프트 링크이며 재설치로 인해 지워지지 않습니다). 파일 이름에는 .local이 포함되어 있으며 버전 제어가 적용되지 않습니다.*/
export const CONFIG_PATH = process.env.CHARACTER_REFS_CONFIG || join(SKILL_DIR, 'config.local.json');   // 환경 변수는 자체 테스트 목적으로만 사용됩니다.

export const DEFAULT_CONFIG = {
  anchorModel: null,          // 기본 이미지(앵커)에 사용할 모델: qwen/codex/openai/custom:<name>
  deriveModel: null,          // 파생된 그래프에 어떤 모델이 사용됩니까? 최초 설정 시의 AnchorModel과 동일하며, 별도로 변경할 수 있습니다.
  confirmAnchor: null,        // 앵커 포인트를 떠난 후 정지하고 확인을 기다릴지 여부; 이는 첫 번째 실행 중에 사용자가 결정합니다.
  models: {
    qwen: {
      envFile: null,          // 선택 사항: 이 .env에서 COMFY_URL/COMFY_USER/COMFY_PASS를 읽습니다.
      unet: 'qwen_image_2.1_int8_convrot.safetensors',
      clip: 'qwen3vl_8b_int8_convrot.safetensors',
      vae: 'qwen_image_2.1_vae_bf16.safetensors',
      steps: 20, cfg: 2.5, shift: 3.1,
    },
    codex: { bin: null },     // 제공되지 않으면 자동으로 가장 높은 로컬 버전의 코덱스를 찾습니다.
    openai: {                 // OpenAI 이미지 API(GPT 이미지 2); OpenAI 형식과 호환되는 릴레이를 가리킬 수도 있습니다.
      envFile: null,          // 선택 사항: 이 .env에서 OPENAI_API_KEY(OPENAI_BASE_URL 포함)를 읽습니다.
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-image-2',
      quality: 'high',        // 얼굴인식에 민감한 편집자의 공식 추천 : 높음
    },
    custom: {},               // { 이름: { cmd: "mytool --prompt-file {prompt_file} --ref {refs} --out {out} --size {너비}x{높이}" } }
  },
};

export function loadConfig(path = CONFIG_PATH) {
  const raw = existsSync(path) ? readJson(path) : {};
  return {
    ...DEFAULT_CONFIG, ...raw,
    models: {
      qwen: { ...DEFAULT_CONFIG.models.qwen, ...(raw.models?.qwen ?? {}) },
      codex: { ...DEFAULT_CONFIG.models.codex, ...(raw.models?.codex ?? {}) },
      openai: { ...DEFAULT_CONFIG.models.openai, ...(raw.models?.openai ?? {}) },
      custom: { ...(raw.models?.custom ?? {}) },
    },
  };
}
export function readJson(file) {
  const bytes = readFileSync(resolve(file));
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le' : bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
  return JSON.parse(new TextDecoder(encoding, { fatal: true }).decode(bytes));
}
export const saveConfig = (cfg, path = CONFIG_PATH) => writeFileSync(path, JSON.stringify(cfg, null, 2) + '\n', 'utf8');

/** 처음 실행 시 사용자에게 물어볼 사항은 3가지 입니다. 그 중 하나가 누락되면 사진이 나타나지 않습니다.*/
export function configMissing(cfg) {
  const m = [];
  if (!cfg.anchorModel) m.push('앵커(메인 이미지)에 쓸 모델');
  if (!cfg.deriveModel) m.push('파생 이미지에 쓸 모델(기본값은 앵커와 같음)');
  if (cfg.confirmAnchor === null || cfg.confirmAnchor === undefined) m.push('앵커를 뽑은 뒤 멈춰서 사람 확인을 기다릴지');
  return m;
}

export function modelKind(name) {
  if (name === 'qwen' || name === 'codex' || name === 'openai') return name;
  if (/^custom:[\w-]+$/.test(String(name))) return 'custom';
  throw new Error(`알 수 없는 모델 ${name}(사용 가능: qwen / codex / openai / custom:<이름>)`);
}

/* ------------------------------------------------------------------ */
/* Qwen · 원격 ComfyUI*/
/* ------------------------------------------------------------------ */
// 크기는 모두 16의 배수인 약 1.6~1.8메가픽셀(Qwen Image의 안전 영역)이며 비율은 2:3 / 4:5 / 1:1과 엄격하게 동일합니다.
export const QWEN_SIZES = { '2:3': [1056, 1584], '4:5': [1152, 1440], '1:1': [1328, 1328], '16:9': [1536, 864] };

export function parseEnv(text) {
  const env = {};
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (m && !line.trim().startsWith('#')) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

export function qwenEndpoint(qcfg, env = process.env) {
  const file = qcfg.envFile ? parseEnv(readFileSync(resolve(qcfg.envFile.replace(/^~/, homedir())), 'utf8')) : {};
  const pick = (k) => env[k] || file[k] || '';
  const url = (qcfg.url || pick('COMFY_URL')).replace(/\/+$/, '');
  if (!url) throw new Error('Qwen 주소가 설정되지 않았습니다. COMFY_URL 환경 변수를 설정하거나 설정 파일에 models.qwen.envFile / url을 주세요');
  const user = pick('COMFY_USER'), pass = pick('COMFY_PASS');
  return { url, auth: user ? 'Basic ' + Buffer.from(`${user}:${pass}`).toString('base64') : null };
}

/**
 * ComfyUI 워크플로우(API 형식). 앵커 포인트는 순수한 텍스트 이미지입니다. 나머지 참조 이미지는 TextEncodeQwenImageEditPlus에 연결됩니다.
 * (최대 3개 사진, img2img가 아닌 사진의 텍스트 인코더 조건을 참조하세요.) 실제 측정 중 작업 흐름과 일치합니다.
 */
export function qwenWorkflow({ text, negative, ratio, seed }, refNames, q) {
  const [w, h] = QWEN_SIZES[ratio];
  const g = {
    unet: { class_type: 'UNETLoader', inputs: { unet_name: q.unet, weight_dtype: 'default' } },
    clip: { class_type: 'CLIPLoader', inputs: { clip_name: q.clip, type: 'qwen_image', device: 'default' } },
    vae: { class_type: 'VAELoader', inputs: { vae_name: q.vae } },
    ms: { class_type: 'ModelSamplingAuraFlow', inputs: { model: ['unet', 0], shift: q.shift, sampling: 'flow' } },
    neg: { class_type: 'CLIPTextEncode', inputs: { clip: ['clip', 0], text: negative } },
    lat: { class_type: 'EmptySD3LatentImage', inputs: { width: w, height: h, batch_size: 1 } },
    ks: { class_type: 'KSampler', inputs: { model: ['ms', 0], positive: ['pos', 0], negative: ['neg', 0], latent_image: ['lat', 0],
      seed, steps: q.steps, cfg: q.cfg, sampler_name: 'euler', scheduler: 'simple', denoise: 1.0 } },
    dec: { class_type: 'VAEDecode', inputs: { samples: ['ks', 0], vae: ['vae', 0] } },
    save: { class_type: 'SaveImage', inputs: { images: ['dec', 0], filename_prefix: 'character-refs/out' } },
  };
  if (!refNames.length) {
    g.pos = { class_type: 'CLIPTextEncode', inputs: { clip: ['clip', 0], text } };
  } else {
    const enc = { clip: ['clip', 0], vae: ['vae', 0], prompt: text };
    refNames.forEach((r, i) => {
      g[`ref${i + 1}`] = { class_type: 'LoadImage', inputs: { image: r } };
      enc[`image${i + 1}`] = [`ref${i + 1}`, 0];
    });
    g.pos = { class_type: 'TextEncodeQwenImageEditPlus', inputs: enc };
  }
  return g;
}

async function http(ep, method, path, body, { timeoutMs = 120_000, raw = false } = {}) {
  let last;
  for (let i = 0; i < 4; i++) {  // 터널이 때때로 빈 응답을 반환합니다. 다시 시도하세요.
    try {
      const headers = { ...(ep.auth ? { Authorization: ep.auth } : {}), ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) };
      const r = await fetch(ep.url + path, { method, headers, body: body && !(body instanceof FormData) ? JSON.stringify(body) : body, signal: AbortSignal.timeout(timeoutMs) });
      if (!r.ok) throw new Error(`HTTP ${r.status} ${path.split('?')[0]}`);
      return raw ? Buffer.from(await r.arrayBuffer()) : await r.json();
    } catch (e) {
      last = e;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
  }
  throw last;
}

export async function qwenGenerate(job, cfg) {
  const q = cfg.models.qwen;
  const ep = qwenEndpoint(q);
  const names = [];
  for (const f of job.refs) {
    const form = new FormData();
    form.append('image', new Blob([readFileSync(f)], { type: 'image/png' }), basename(f).replace(/[^\w.-]/g, '_'));
    form.append('subfolder', 'character-refs');
    form.append('type', 'input');
    form.append('overwrite', 'true');
    const up = await http(ep, 'POST', '/upload/image', form);
    names.push(up.subfolder ? `${up.subfolder}/${up.name}` : up.name);
  }
  const { prompt_id: pid } = await http(ep, 'POST', '/prompt', { prompt: qwenWorkflow(job, names, q) });
  const t0 = Date.now();
  for (;;) {
    const h = await http(ep, 'GET', `/history/${pid}`);
    if (h[pid]) {
      const st = h[pid].status ?? {};
      if (st.status_str === 'error') {
        const m = (st.messages ?? []).find((x) => x[0] === 'execution_error');
        throw new Error(`ComfyUI 실행 오류: ${m?.[1]?.exception_message ?? '알 수 없는 오류'}`);
      }
      const img = h[pid].outputs?.save?.images?.[0];
      if (!img) throw new Error('ComfyUI가 이미지를 돌려주지 않았습니다');
      return http(ep, 'GET', `/view?${new URLSearchParams(img)}`, null, { raw: true, timeoutMs: 300_000 });
    }
    if (Date.now() - t0 > 15 * 60_000) throw new Error('ComfyUI를 15분 기다렸지만 이미지가 나오지 않았습니다');
    await new Promise((ok) => setTimeout(ok, 3000));
  }
}

/* ------------------------------------------------------------------ */
/* GPT · 네이티브 코덱 내장 $imagegen*/
/* ------------------------------------------------------------------ */
// API 키는 필요하지 않습니다. ChatGPT 구독 할당량을 사용하면 됩니다(정확히 말하면 약 20장의 사진으로 정점에 달했고 몇 시간 후에 복구되었습니다).
// 크기는 매개변수로 전달될 수 없으며 프롬프트 단어에만 기록될 수 있습니다. 따라서 비율 게이트가 필요합니다(실제 테스트에서는 프롬프트 단어에 따라 엄격한 2:3 / 4:5가 출력됩니다).

export function findCodex(explicit = null) {
  if (explicit) return explicit;
  const home = homedir();
  // Windows의 where.exe는 동시에 여러 .cmd / .exe 행을 반환할 수 있습니다. 고정된 쿼리를 셸에 전달하지 않고 직접 호출합니다.
  const discovered = IS_WIN
    ? (spawnSync('where.exe', ['codex'], { encoding: 'utf8' }).stdout ?? '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
    : [(spawnSync('sh', ['-c', 'command -v codex'], { encoding: 'utf8' }).stdout ?? '').trim()].filter(Boolean);
  const cands = [...discovered, `${home}/.npm-global/bin/codex`, `${home}/.local/bin/codex`, '/opt/homebrew/bin/codex', '/usr/local/bin/codex'];
  let best = null, bestN = -1;
  for (const c of new Set(cands.filter(Boolean))) {
    if (!existsSync(c)) continue;
    const v = runProgram(c, ['--version'], { encoding: 'utf8', env: { ...process.env, NODE_OPTIONS: '' } }).stdout?.match(/(\d+)\.(\d+)\.(\d+)/);
    if (!v) continue;
    const n = +v[1] * 1e6 + +v[2] * 1e3 + +v[3];
    if (n > bestN) { bestN = n; best = c; }  // 컴퓨터에 여러 개가 설치되어 있을 수 있으며 이전 버전은 "최신 버전이 필요합니다"라고 직접 보고합니다.
  }
  if (!best) throw new Error('codex를 찾을 수 없습니다. npm i -g @openai/codex로 설치하거나 설정에 models.codex.bin을 적으세요');
  return best;
}

export function codexStdin(job) {
  const ratioLine = `Use a ${job.ratio} aspect ratio.`;
  const note = job.refs.length > 1
    ? 'The attached images are references: image 1 is the full outfit, image 2 is a close-up of the face; they are the same person.'
    : job.refs.length ? 'The attached image is the reference image.' : '';
  return ['Use $imagegen to generate exactly one image with the built-in image_gen tool, then copy the final PNG to ./out.png in the current ' +
    'working directory. Reply with only the file path — no base64, no markdown image preview.', note,
  `${job.text} ${ratioLine} Avoid: ${job.negative}.`].filter(Boolean).join('\n\n');
}

export function codexGenerate(job, cfg) {
  const bin = findCodex(cfg.models.codex.bin);
  const dir = mkdtempSync(join(tmpdir(), 'character-refs-'));
  try {
    const args = ['exec', '--skip-git-repo-check', '--sandbox', 'workspace-write', ...job.refs.flatMap((f) => ['-i', resolve(f)]), '-'];
    // 상위 프로세스의 NODE_OPTIONS는 코덱스에 의해 상속되며, 삭제된 사전 로드 파일을 가리킬 때 시작 단계에서 충돌이 발생합니다.
    const r = runProgram(bin, args, { cwd: dir, input: codexStdin(job), encoding: 'utf8', timeout: 15 * 60_000, env: { ...process.env, NODE_OPTIONS: '' }, maxBuffer: 64 * 2 ** 20 });
    const out = join(dir, 'out.png');
    if (existsSync(out)) return readFileSync(out);
    const log = `${r.stdout ?? ''}\n${r.stderr ?? ''}`;
    if (/usage limit|usage_limit_reached/i.test(log)) throw new Error('codex 이미지 생성 한도(ChatGPT 구독 한도)를 다 썼습니다. 몇 시간 뒤 다시 하거나 모델을 바꾸세요');
    if (/401|Unauthorized/.test(log)) throw new Error('codex 로그인이 만료되었습니다. codex logout && codex login으로 다시 로그인하세요');
    throw new Error(`codex가 이미지를 만들지 않았습니다(종료 코드 ${r.status})`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ */
/* GPT Image · OpenAI Images API                                         */
/* ------------------------------------------------------------------ */
// 앵커 포인트는 /images/세대로 이동하고 파생된 이미지는 /images/edits로 이동합니다(참조 이미지는 image[]를 사용하여 하나씩 첨부되며, gpt-image에는 최대 16개의 이미지가 있습니다).
// 인터페이스에는 회피:로 작성되고 텍스트에 첨부되는 역방향 프롬프트 단어가 없습니다. gpt-image-2는 항상 입력 이미지에 대해 높은 충실도를 유지하고 input_fidelity를 전달하지 않습니다.
// 이전 gpt-image-1 / 1.5는 input_fidelity=high만 전달했습니다. 치수는 Qwen과 동일합니다. 즉, 16의 배수이고 비율이 엄격합니다.

export function openaiEndpoint(ocfg, env = process.env) {
  const file = ocfg.envFile ? parseEnv(readFileSync(resolve(ocfg.envFile.replace(/^~/, homedir())), 'utf8')) : {};
  const key = env.OPENAI_API_KEY || file.OPENAI_API_KEY || '';
  if (!key) throw new Error('GPT Image API key가 없습니다. OPENAI_API_KEY 환경 변수를 설정하거나 설정 파일에 models.openai.envFile을 주세요');
  const base = (env.OPENAI_BASE_URL || file.OPENAI_BASE_URL || ocfg.baseUrl).replace(/\/+$/, '');
  return { base, key };
}

export function openaiRequest(job, ocfg) {
  const [w, h] = QWEN_SIZES[job.ratio];
  const prompt = `${job.text} Avoid: ${job.negative}.`;
  const common = { model: ocfg.model, prompt, size: `${w}x${h}`, quality: ocfg.quality, n: 1 };
  if (!job.refs.length) return { path: '/images/generations', json: { ...common, output_format: 'png' } };
  const form = new FormData();
  for (const [k, v] of Object.entries(common)) form.append(k, String(v));
  if (ocfg.model !== 'gpt-image-2') form.append('input_fidelity', 'high');
  for (const f of job.refs) form.append('image[]', new Blob([readFileSync(f)], { type: 'image/png' }), basename(f).replace(/[^\w.-]/g, '_'));
  return { path: '/images/edits', form };
}

export async function openaiGenerate(job, cfg) {
  const ep = openaiEndpoint(cfg.models.openai);
  const req = openaiRequest(job, cfg.models.openai);
  const r = await fetch(ep.base + req.path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${ep.key}`, ...(req.json ? { 'Content-Type': 'application/json' } : {}) },
    body: req.json ? JSON.stringify(req.json) : req.form,
    signal: AbortSignal.timeout(10 * 60_000),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`GPT Image API가 ${r.status}을(를) 반환했습니다: ${body?.error?.message ?? '알 수 없는 오류'}`);
  const b64 = body?.data?.[0]?.b64_json;
  if (!b64) throw new Error('GPT Image API가 이미지를 돌려주지 않았습니다(data[0].b64_json)');
  return Buffer.from(b64, 'base64');
}

/* ------------------------------------------------------------------ */
/* 사용자 정의 명령 템플릿*/
/* ------------------------------------------------------------------ */

const CMD_META = /([()\][%!^"`<>&|;, *?])/g;

/** 기본 셸의 단일 매개변수에 값을 안전하게 입력하고 모델 프롬프트는 매개변수 경계를 벗어날 수 없습니다.*/
export function quoteShellArg(value, platform = process.platform) {
  const s = String(value);
  if (platform !== 'win32') return `'${s.replace(/'/g, `'\\''`)}'`;
  if (s.includes('\0')) throw new Error('Windows shell 인수에는 NUL 문자를 넣을 수 없습니다');

  // cmd.exe는 먼저 메타 문자를 구문 분석한 다음 큰따옴표로 묶인 매개 변수를 Windows 프로그램에 전달합니다. 백슬래시와 따옴표는 2단계 규칙에 따라 이스케이프되어야 합니다.
  // CR/LF는 /c 명령줄에서 안전하지 않습니다. 유지 줄 바꿈이 필요한 프롬프트는 {prompt_file}을 사용해야 합니다.
  let arg = s.replace(/\r\n?|\n/g, ' ').replace(/(?=(\\+?)?)\1"/g, '$1$1\\"').replace(/(?=(\\+?)?)\1$/, '$1$1');
  arg = `"${arg}"`;
  return arg.replace(CMD_META, '^$1');
}

/** .cmd / .bat는 직접 createProcess를 생성할 수 없습니다. 이 두 가지 유형의 항목에는 cmd.exe만 사용되며 다른 프로그램은 여전히 ​​매개변수 배열에 따라 실행됩니다.*/
function runProgram(command, args, opts = {}) {
  if (IS_WIN && /\.(?:cmd|bat)$/i.test(command)) {
    const escapedCommand = String(command).replace(CMD_META, '^$1');
    const line = [escapedCommand, ...args.map((arg) => quoteShellArg(arg, 'win32'))].join(' ');
    return runShell(line, opts, 'win32');
  }
  return spawnSync(command, args, opts);
}

/** 자리 표시자: {prompt_file} {negative_file} {prompt} {negative} {refs} {ref1} {ref2} {ref3} {out} {width} {height} {ratio} {seed}, 모두 따옴표로 묶입니다.*/
export function fillTemplate(cmd, vars, platform = process.platform) {
  const quote = (value) => quoteShellArg(value, platform);
  return cmd.replace(/\{(\w+)\}/g, (m, k) => (k === 'refs' ? vars.refs.map(quote).join(' ') : k in vars ? quote(vars[k]) : m));
}

export function customGenerate(job, cfg, name) {
  const spec = cfg.models.custom[name];
  if (!spec?.cmd) throw new Error(`설정에 사용자 모델 ${name}이(가) 없습니다(models.custom.${name}.cmd)`);
  const dir = mkdtempSync(join(tmpdir(), 'character-refs-'));
  try {
    const [width, height] = QWEN_SIZES[job.ratio];
    const vars = { prompt_file: join(dir, 'prompt.txt'), negative_file: join(dir, 'negative.txt'), prompt: job.text, negative: job.negative,
      refs: job.refs.map((f) => resolve(f)), ref1: job.refs[0] ?? '', ref2: job.refs[1] ?? '', ref3: job.refs[2] ?? '',
      out: join(dir, 'out.png'), width, height, ratio: job.ratio, seed: job.seed ?? '' };
    writeFileSync(vars.prompt_file, job.text);
    writeFileSync(vars.negative_file, job.negative);
    const r = runShell(fillTemplate(spec.cmd, vars), { encoding: 'utf8', timeout: 20 * 60_000 });
    if (!existsSync(vars.out)) throw new Error(`사용자 모델 ${name}이(가) {out}을 쓰지 않았습니다(종료 코드 ${r.status}): ${(r.stderr ?? '').trim().slice(0, 300)}`);
    return readFileSync(vars.out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

export async function generate(model, job, cfg) {
  const kind = modelKind(model);
  if (kind === 'qwen') return qwenGenerate(job, cfg);
  if (kind === 'codex') return codexGenerate(job, cfg);
  if (kind === 'openai') return openaiGenerate(job, cfg);
  return customGenerate(job, cfg, model.slice('custom:'.length));
}

/** 표시 목적: 비밀번호 및 토큰 코딩.*/
export function maskConfig(cfg) {
  const c = JSON.parse(JSON.stringify(cfg));
  if (c.models?.qwen?.pass) c.models.qwen.pass = '(숨김)';
  return c;
}
