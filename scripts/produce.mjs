import { execFileSync } from 'node:child_process';
import { closeSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { clipDialogueIssue, editRangeIssue, joinClips, probe } from './join-clips.mjs';
import { reviewFinal } from './final-review.mjs';
import { cutPlan, fileHash, flowReviewFiles, projectJson } from './review-inputs.mjs';
import { advanceReference, compareToReference, findReferenceVideo } from './reference.mjs';
import { advanceHiggsfield, announceHiggsfield, higgsfieldEpisode, higgsfieldFinalStep, higgsfieldHandoffState, higgsfieldInputOnly, higgsfieldReviewFiles, higgsfieldUsesMcp } from './higgsfield.mjs';
import { pendingImages, photoDestination, readRegistration, registerImages, registrationFile, registrationProject } from './image-step.mjs';
import { prepareImages } from './generate-images.mjs';
import { decodeText, isFileAccessDenied, readJson, readingFile, readText, requestField, DEFAULT_VIDEO_MODEL, videoResolution } from './project-files.mjs';
import { receiveSource } from './source-input.mjs';
import { checkSource } from './source-check.mjs';
import { loadConfig } from '../skills/character-refs/scripts/models.mjs';
import { slug } from '../skills/novel-art/scripts/novel-art.mjs';
import { renderMarkdown, validateScript } from '../skills/novel-script/scripts/novel-script.mjs';
import { writersRoom, writerStages } from './writers-room.mjs';
import { confirmedCrew, confirmedScript, crewDisabled, lightFolder, productionFollowup, sourceCrew } from './writers-crew.mjs';
import { lessonModel, nextLesson, preparationSummary } from './student-lesson.mjs';
import { studentSpeech } from './student-speech.mjs';

import { flowEpisode, inspectFlowCards, compareFlowPlan } from './flow-production.mjs';
import { inbox } from './higgsfield-media.mjs';
import { HIGGSFIELD_VIDEO, higgsfieldVideoDestination } from '../skills/novel-storyboard/scripts/handoff.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const stages = [
  ['source.txt', '대본 원문 저장', '받은 대본 원문을 그대로 저장하세요.'],
  ['outline.json', '작품 개요 정리', '원문의 사건 순서와 결말을 보존하세요. 인물의 처지를 드러낼 첫 행동과 바로 이어질 갈등을 짚고, 사용자가 지정했을 때만 목표 분량을 기록하세요.'],
  ['cast.json', '인물 설정', '배역과 인물별 기준 이미지 프롬프트를 작성하세요.'],
  ['art.json', '장소와 소품 설정', '장소와 소품별 기준 이미지 프롬프트를 작성하세요.'],
  ['script.json', '대본 정리', { skill: 'novel-script' }],
  ['staging.json', '장면별 인물 배치와 동선 정리', '장면마다 인물 위치와 동선을 정리하세요.'],
  ['storyboard.json', '컷별 콘티 작성', { skill: 'novel-storyboard' }],
];

function projectRoute(project, request) {
  const value = requestField(request, '경로')?.toLowerCase();
  if (value && value !== '미정') {
    if (/^직접 생성/.test(value)) return 'other';
    if (/flow|플로우/.test(value)) return 'flow';
    if (/higgs|힉스/.test(value)) return 'higgsfield';
    return null;
  }
  // 예전 ZIP에서 시작한 작품은 저장한 경로와 접수 자료를 먼저 확인한다.
  const saved = projectJson(project, '합본기록.json')?.inputs?.route ?? projectJson(project, 'progress.json')?.route;
  if (['flow', 'higgsfield', 'other'].includes(saved)) return saved;
  if (existsSync(join(project, 'image-registration-flow.json')) || existsSync(join(project, 'clips/flow'))) return 'flow';
  if (existsSync(join(project, 'production/seedance-manifest.json'))) return 'other';
  if (existsSync(join(project, 'production/flow/flow-manifest.json'))) return 'flow';
  return 'higgsfield';
}

function retiredFlow() {
  return { route: 'flow', stage: '제작 경로 전환', actor: 'user',
    announcement: '수업 제작 중 Google Flow가 생성을 거부하거나 대본과 다른 목소리·장면을 만든 사례가 있어 신규 제작은 Higgsfield에서 진행합니다.',
    next: '기존 자료를 보존하고 새로 제작하려면 이 채팅에 “Higgsfield로 새 작품 시작”이라고 보내 주세요.' };
}

function briefStage(project, file, title) {
  if (file === 'source.txt') return file;
  const doc = readJson(join(project, file));
  let rows;
  switch (file) {
    case 'outline.json': rows = [doc.summary || doc.adaptation?.core, ...(doc.episodes ?? []).map(e => e.synopsis || e.summary || e.title)]; break;
    case 'cast.json': rows = (doc.characters ?? []).map(c => [c.name, c.oneLiner].filter(Boolean).join(' · ')); break;
    case 'art.json': rows = [...(doc.scenes ?? []), ...(doc.props ?? [])].map(i => [i.name, i.summary].filter(Boolean).join(' · ')); break;
    case 'script.json': {
      const ctx = { outline: readJson(join(project, 'outline.json')), art: readJson(join(project, 'art.json')) };
      return readingFile(project, '촬영-대본', renderMarkdown(doc, ctx));
    }
    case 'staging.json': rows = (doc.locations ?? []).map(l => l.name + ' · ' + (l.items ?? []).map(i => i.name).join(', ')); break;
    default: return;
  }
  return readingFile(project, title, ['# ' + (doc.source || '') + ' ' + title, '', ...rows.filter(Boolean)].join('\n\n') + '\n');
}

function localHiggsfield(step) {
  if (step.stage === '대본 선택' && step.choices?.length > 1) step = { ...step, resultFile: step.choices[0], compare: step.choices[1] };
  if (step.stage === '클립 편집' && step.edits?.length) {
    const edit = step.edits[0];
    step = { ...step, resultFile: edit.clip, next: `${step.episode}화 ${edit.card}번 클립 · ${edit.audioIssue || edit.reason}` };
  }
  return step;
}

function higgsfieldStep(step, browser, status) {
  step = localHiggsfield(step);
  if (browser || !['화면 입력', '접수 확인', '제출 판본 대조', '회차 준비', '영상 생성', '영상 수신', '준비 상태 확인', '합본 판본 대조'].includes(step.stage)) return announceHiggsfield(step);
  if (status === '로그인 필요') return { ...step, stage: '로그인', actor: 'user', next: '같은 Higgsfield 탭에서 지정한 계정으로 로그인하세요.' };
  let next = step.next;
  if (step.stage === '화면 입력') next = `Upload your script에 ${basename(step.upload)}을 첨부하고 표시된 파일명을 확인하세요.`;
  if (step.stage === '접수 확인') next = '같은 계정의 My projects에서 작품 주소와 마지막 진행 단계가 보이는 화면을 보내 주세요.';
  if (step.stage === '제출 판본 대조') next = '기존 프로젝트에서 마지막으로 첨부한 파일명과 회차가 보이는 화면을 보내 주세요.';
  if (step.stage === '영상 생성') next = step.historyCheck
    ? '같은 Higgsfield 계정의 Assets에서 이 회차의 컷 접수 이력이 보이는 화면을 보내 주세요.'
    : '같은 계정의 My projects에서 이 작품이 있는지 확인해 조회 화면을 채팅에 보내 주세요.';
  if (step.stage === '영상 수신') next = step.missingCuts?.length
    ? `기존 프로젝트에서 ${step.episode}화 ${step.missingCuts[0]}번 컷의 MP4를 채팅에 첨부해 주세요.`
    : `기존 프로젝트에서 ${step.episode}화의 개별 컷 MP4를 담은 ZIP을 채팅에 첨부해 주세요.`;
  if (step.generation) {
    const { mode, resolution, eligibleCuts } = step.generation;
    next = mode === 'remaining'
      ? `${step.episode}화 ${eligibleCuts[0]}번 컷의 프롬프트를 넣고, 컷 번호·생성 화질 ${resolution}·크레딧이 보이는 제출 전 화면을 보내 주세요.`
      : step.generation.next || next;
  }
  return announceHiggsfield({ ...step, actor: 'user', next });
}

// Create Video 경로의 접수 조회·컷 생성·수신을 Higgsfield MCP 도구 호출로 안내한다.
// 판본 대조, 컷 선점(claim), 크레딧 한도와 접수 기록은 브라우저 경로와 같은 파일을 쓴다.
const mcpSkill = 'higgsfield-mcp';
const mcpDestination = 'Higgsfield MCP 도구 (show_generations · estimate_video_cost · generate_video_batch · jobs_wait). 브라우저나 computer use로 입력하지 않습니다.';
const mcpResume = '이어서 만들어줘';
const mcpStatusOff = '사용 안 함';
const mcpStatusWaiting = ['로그인 필요', '연결 안 됨'];
const isCreateVideo = step => step?.destination === higgsfieldVideoDestination || String(step?.destination ?? '').includes(HIGGSFIELD_VIDEO);
// 받은 파일을 대조·편집하는 단계는 화면 없이 작품 폴더에서 처리한다.
const mcpLocalStages = new Set(['대본 선택', '대본 대조', '콘티 대조 준비', '회차 대조', '클립 대조', '클립 편집', '수신 파일 선택',
  '기존 합본 보관', '수정 필요', '합본 판본 대조']);
const historyLookup = 'Higgsfield MCP의 show_generations를 type "video", only_completed false로 호출하고 next_cursor가 null이 될 때까지 모든 페이지를 조회하세요';
const lessonHistoryLookup = '계정 전체 show_generations 위젯을 열지 마세요. 이 작품·회차에 연결한 workspace_id, project_id, folder_id로 list_project_assets의 모든 페이지를 확인하고 get_project_asset_prompt로 원문을 읽으세요. 다른 경로의 기존 접수 가능성이 남거나 조회 범위를 확인할 수 없으면 해당 컷을 보류하세요';

function setRequestLine(project, label, value) {
  const file = join(project, '제작요청.md');
  const text = existsSync(file) ? readText(file) : '';
  const pattern = new RegExp(`^([\\t >*-]*${label}\\**[\\t ]*[:：]\\**[\\t ]*)[^\\r\\n]*`, 'm');
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  const next = pattern.test(text) ? text.replace(pattern, `$1${value}`) : text + (text && !/\r?\n$/.test(text) ? eol : '') + `${label}: ${value}${eol}`;
  if (next !== text) writeFileSync(file, next);
}

// 공통 약속 1: 제작요청.md의 `Higgsfield MCP:` 줄이 작품의 MCP 경로를 유지한다.
// --higgsfield-mcp가 오면 줄이 없거나 로그인 대기 상태일 때 연결됨으로 갱신한다. 사용 안 함은 사용자 지정이라 그대로 둔다.
function higgsfieldMcpMode(project, options) {
  const file = join(project, '제작요청.md');
  const read = () => existsSync(file) ? readText(file) : '';
  if (projectRoute(project, read()) !== 'higgsfield') return { mode: false };
  let status = requestField(read(), 'Higgsfield MCP');
  if (status === mcpStatusOff) return { mode: false, status };
  if (options.mcp && (!status || mcpStatusWaiting.includes(status))) {
    setRequestLine(project, 'Higgsfield MCP', '연결됨');
    status = '연결됨';
  }
  const mode = Boolean(options.mcp || status || higgsfieldUsesMcp(project));
  return { mode, status, ready: mode && !mcpStatusWaiting.includes(status) };
}

function mcpLogin(step) {
  return { ...step, stage: 'MCP 로그인', actor: 'user', skill: mcpSkill, destination: mcpDestination,
    announcement: 'Higgsfield MCP 로그인이 필요합니다.',
    next: `Higgsfield에 로그인한 뒤(Codex는 터미널에서 codex mcp login higgsfield, Claude Code는 채팅에서 /mcp) 새 세션에서 “${mcpResume}”라고 보내 주세요.` };
}

function mcpGeneration(step, project, lesson) {
  const { mode, eligibleCuts, unknownCuts, failedCuts, resolution, budget, projectUrl } = step.generation;
  const job = step.job;
  const download = `Higgsfield MCP의 jobs_wait(작업마다 index와 job_id, timeout_seconds 15 이하, 한 번에 12개까지)로 접수한 컷의 상태를 확인하고, 완료된 결과 MP4를 ${inbox}/<두 자리 컷 번호>.mp4로 내려받아 ${job}의 해당 행 status를 "ready"로 바꾼 뒤 같은 제작 명령을 다시 실행하세요. failed·nsfw·ip_detected로 끝난 컷은 그 행의 status를 그 값으로 바꿔 기록하세요.`;
  // 앞 컷 결과가 필요한 컷만 기다린다. 나머지 미접수 컷은 한 번에 견적·선점·제출하고 작업을 함께 기다린다.
  const previousOf = cut => step.cutShots?.find(s => s.cut === cut)?.previousCut;
  const clipOf = cut => `${inbox}/${String(cut).padStart(2, '0')}.mp4`;
  const submittable = eligibleCuts.filter(cut => !previousOf(cut) || existsSync(join(project, clipOf(previousOf(cut)))));
  const blocked = eligibleCuts.filter(cut => !submittable.includes(cut));
  if (mode === 'remaining' && !submittable.length) {
    const cut = blocked[0], previous = previousOf(cut);
    const next = `${cut}번 컷은 ${previous}번 컷의 실제 마지막 화면에서 이어집니다. ${previous}번 컷 결과를 먼저 받아 ${clipOf(previous)}로 저장한 뒤 같은 명령을 다시 실행하세요. ${download}`;
    return { next, generation: { ...step.generation, next } };
  }
  if (mode === 'remaining' && budget && !(budget.remaining > 0)) {
    const agentNext = `Higgsfield MCP의 estimate_video_cost로 남은 ${eligibleCuts.join(', ')}번 컷의 ${resolution} 견적을 보여 주고, 사용자가 늘린 한도를 제작요청.md의 "생성 한도:"에 기록하세요.`;
    return { actor: 'user', next: `이번 회차의 생성 한도 ${budget.limit}크레딧을 모두 썼습니다. 남은 ${eligibleCuts.length}개 컷을 만들려면 늘릴 한도를 채팅에 알려 주세요.`,
      generation: { ...step.generation, next: agentNext } };
  }
  const claimOf = cut => `node "${join(root, 'scripts/higgsfield-generation.mjs')}" "${project}" claim ${cut} "${step.receiptExpected?.version}" "${projectUrl}" <견적 크레딧> --mcp`
    + (previousOf(cut) ? ` --previous "${join(project, clipOf(previousOf(cut)))}" <앞 컷에서 이어 쓸 마지막 프레임 시각(초)>` : '');
  const batch = mode === 'remaining' ? submittable.map(cut => {
    const seconds = step.cutShots?.find(s => s.cut === cut)?.seconds;
    return { cut, ...(seconds && { duration: Math.ceil(seconds) }), ...(previousOf(cut) && { previousCut: previousOf(cut) }),
      ...(failedCuts?.includes(cut) && { retry: true }), claim: claimOf(cut) };
  }) : [];
  const folder = lesson ? '견적은 회차 폴더를 params.folder_id로 지정하세요. ' : '';
  const direction = lesson && batch.some(item => item.previousCut) ? '이어지는 컷은 감독이 앞 영상의 화면·화자·대사와 실제 연결 프레임을 확인한 뒤 진행하세요. ' : '';
  const retry = batch.some(item => item.retry) ? `${batch.filter(item => item.retry).map(item => item.cut).join(', ')}번 컷은 이전 작업이 실패해 새 견적으로 다시 제출합니다. ` : '';
  const waiting = blocked.length ? `${blocked.join(', ')}번 컷은 앞 컷 결과 MP4를 받은 뒤 다음 실행에서 안내합니다. ` : '';
  const one = batch.length === 1 ? batch[0] : null;
  const model = step.videoModel ?? DEFAULT_VIDEO_MODEL;
  const agentNext = {
    budget: `${folder}Higgsfield MCP의 estimate_video_cost(model "${step.videoModel ?? DEFAULT_VIDEO_MODEL}")로 미접수 ${eligibleCuts.join(', ')}번 컷의 ${resolution} 예상 크레딧과 합계를 보여 주고, 사용자가 정한 한도를 제작요청.md의 "생성 한도:"에 기록하세요.`,
    remaining: `${one ? `${one.cut}번 컷을` : `제출할 수 있는 ${batch.map(item => item.cut).join(', ')}번 컷을 한 번에`} 진행하세요. ${waiting}${direction}${folder}${retry}`
      + `컷마다 컷 입력(scripts/higgsfield-cut-input.mjs)의 input.references만 참조로 씁니다(여러 칸 시트는 대표 칸으로 잘려 있음). input.uploads에 mediaId가 있으면 재사용하고, 없는 사진만 media_upload → PUT → media_confirm(type "image")으로 올린 뒤 higgsfield-mcp-cache.mjs media로 ID를 저장하고, `
      + `estimate_video_cost(model "${model}"${model === DEFAULT_VIDEO_MODEL ? ', mode "reference-to-video", 참조 사진 role "image_references"' : ''}, 9:16${one?.duration ? `, duration ${one.duration}` : ', duration은 generation.batch의 값'}, ${resolution})로 견적과 quote_ref를 받은 뒤 `
      + `${one ? one.claim : 'generation.batch의 선점 명령(claim)'}을 실행하세요${one ? '' : '. 선점 명령은 한 번에 하나씩 차례로 실행하고, 거부된 컷은 제출하지 마세요'}. `
      + `반환된 input.prompt가 견적의 params.prompt와 한 글자도 다르지 않은 컷만 ${one ? 'generate_video에 params {"ref": quote_ref}로' : 'generate_video_batch의 requests에 { "index": <컷번호>, "params": {"ref": quote_ref} }로 모아(한 번에 12개까지)'} 한 번만 제출하세요${budget ? `(남은 한도 ${budget.remaining}크레딧, 선점한 견적의 합계가 이를 넘으면 선점이 거부되니 제출하지 말고 사용자에게 한도를 물으세요)` : ''}. `
      + `반환된 작업 ID를 ${job}의 cuts에 { "cut": <컷번호>, "status": "submitted", "provider": "mcp", "requestId": "<작업 ID>" }로 바로 기록하세요. `
      + (one ? '' : '응답이 끊기거나 일부만 접수되면 받은 작업 ID만 기록하고 나머지는 접수 이력부터 확인하세요. 렌더링 완료를 기다리며 컷을 하나씩 제출하지 마세요. ')
      + `${one ? '' : '모든 컷을 제출한 뒤 '}jobs_wait에 기록한 작업을 함께 넘겨 기다리고, 끝난 컷부터 MP4를 ${inbox}/<두 자리 컷 번호>.mp4로 받아 status를 "ready"로 바꾼 뒤(failed·nsfw·ip_detected는 그 값으로) 같은 명령을 다시 실행하세요.`,
    verify: `${lesson ? lessonHistoryLookup : historyLookup}. ${unknownCuts.join(', ')}번 컷의 접수 여부를 실제 프롬프트가 확인표와 정확히 같은 생성으로 대조해 ${job}의 cuts에 기록하세요. 접수가 확인되지 않으면 다시 제출하지 말고 사용자에게 알리세요.`,
    wait: download,
  }[mode];
  return { next: mode === 'budget' ? `이번 회차 영상 생성에 쓸 Higgsfield 크레딧 한도를 채팅에 알려 주세요. 남은 ${eligibleCuts.length}개 컷의 예상 크레딧은 바로 위에 안내합니다.` : agentNext,
    ...(mode === 'budget' && { actor: 'user' }), generation: { ...step.generation, ...(batch.length && { batch }), next: agentNext } };
}

// MCP 작품은 어떤 단계에서도 브라우저 입력 skill을 쓰거나 수강생에게 Higgsfield 화면을 요구하지 않는다.
function mcpStep(step, project, ready) {
  const lesson = nextLesson(project);
  const history = lesson ? lessonHistoryLookup : historyLookup;
  const local = mcpLocalStages.has(step.stage);
  if (local) return { ...step, skill: 'make-drama' };
  const createVideo = isCreateVideo(step) || step.stage === '준비 상태 확인' || step.stage === '수신 파일 확인';
  const base = { ...step, skill: mcpSkill, destination: lesson
    ? 'Higgsfield MCP 도구 (list_project_assets · estimate_video_cost · generate_video_batch · jobs_wait)' : mcpDestination };
  if (step.stage === '참조 이미지' && step.destination?.includes('higgsfield.ai/ai-image')) {
    if (!ready) return mcpLogin(step);
    return { ...base, actor: 'agent', next: 'Higgsfield MCP의 estimate_image_cost로 비용을 알린 뒤 generate_image로 빠진 PNG를 만들어 images에 표시된 file에 저장하고, --session-images를 붙여 같은 명령을 다시 실행하세요.' };
  }
  if (!createVideo) {
    // Short Drama(Studio) 프로젝트 화면이 필요한 단계다. 브라우저로 넘어가지 않고 사용자에게 경로를 묻는다.
    if (step.skill !== 'drama-browser-input' && !['화면 입력', '기준 사진 등록', '로그인', '회차 준비', '영상 생성', '영상 수신', '접수 확인', '제출 판본 대조'].includes(step.stage)) return step;
    return { ...base, stage: 'MCP 경로 확인', actor: 'user', previousStage: step.stage,
      announcement: '이 작품은 Higgsfield Short Drama 프로젝트 화면이 필요한 단계에 있습니다.',
      next: '이 작품의 기존 Short Drama 프로젝트를 브라우저로 이어갈지, 기존 자료를 보존한 채 Create Video에서 Higgsfield MCP로 컷을 만들지 채팅에 알려 주세요.' };
  }
  if (!ready) return mcpLogin(step);
  const job = step.job;
  let changes;
  if (step.stage === '영상 생성' && step.historyCheck) {
    changes = { actor: 'agent', next: `${history}. 각 생성의 실제 프롬프트(params.prompt 또는 배치 항목 원문)를 ${step.resultFile ?? '컷 확인표'}의 컷 프롬프트와 정확히 대조하세요. `
      + `receiptExpected와 historyCheck를 합쳐 ${job}에 저장하고, 생성 중이거나 완료된 컷은 provider "mcp"·status "submitted"·작업 ID로, failed·nsfw·ip_detected로 끝난 컷은 그 status와 작업 ID로, `
      + '모든 페이지에 대응하는 생성이 없는 컷만 status "unsubmitted"로 cuts에 기록한 뒤 같은 명령을 다시 실행하세요. 조회가 실패하거나 끝까지 확인하지 못하면 미접수로 적지 마세요.' };
  } else if (step.stage === '접수 확인' || step.stage === '제출 판본 대조') {
    changes = { actor: 'agent', next: `${history}. ${job}에 남은 컷 기록과 작업 ID를 현재 확인표의 컷 프롬프트와 대조해 같은 판본(receiptExpected)으로 다시 기록하세요. 판본이 다른 컷은 기록을 보존하고 사용자에게 알리세요.` };
  } else if (step.stage === '준비 상태 확인') {
    changes = { actor: 'agent', next: `Higgsfield MCP의 jobs_wait(timeout_seconds 15 이하)로 ${job}에 기록한 모든 컷 작업이 완료됐는지 확인하고, 완료된 행의 status를 "ready"로 바꾼 뒤 같은 명령을 다시 실행하세요.` };
  } else if (step.stage === '수신 파일 확인') {
    changes = { actor: 'agent', next: `${step.file}을 찾지 못했습니다. Higgsfield MCP의 jobs_wait로 완료된 결과 주소를 받아 ${inbox}/<두 자리 컷 번호>.mp4로 내려받거나 제작요청.md의 받은 영상 줄을 실제 위치로 고친 뒤 같은 명령을 다시 실행하세요.` };
  } else if (step.stage === '영상 수신') {
    changes = { actor: 'agent', next: `Higgsfield MCP의 jobs_wait로 접수한 컷의 상태를 확인하고, 완료된 결과 MP4를 ${step.supplementDir ?? inbox}/<두 자리 컷 번호>.mp4로 내려받은 뒤 같은 제작 명령을 다시 실행하세요.` };
  } else if (step.generation) {
    changes = { actor: 'agent', ...mcpGeneration(step, project, lesson) };
  } else {
    changes = { actor: 'agent', next: `${history}. 같은 계정의 이번 회차 생성 이력을 ${job}의 컷 기록과 대조한 뒤 같은 명령을 다시 실행하세요.` };
  }
  return { ...base, ...changes };
}

async function advance(project, done, options) {
  const mcpMode = higgsfieldMcpMode(project, options);
  const step = await advanceSteps(project, done, { ...options, mcpMode });
  if (!mcpMode.mode || !step) return step;
  // 이미지·등록처럼 Higgsfield 컷 생성 밖에서 돌아온 단계도 브라우저 입력 skill을 남기지 않는다.
  const leaked = step.skill === 'drama-browser-input' || step.stage === '참조 이미지' && step.destination?.includes('higgsfield.ai/ai-image');
  return { ...(leaked ? mcpStep(step, project, mcpMode.ready) : step), mcp: true };
}

async function advanceSteps(project, done, options) {
  const path = name => join(project, name);
  const read = name => readText(path(name));
  const run = (script, args) => {
    try {
      return execFileSync(process.execPath, [join(root, script), ...args], {
        cwd: project, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024,
      });
    } catch (error) {
      const message = error.stderr?.trim() || error.message;
      // 독립 제작 명령은 Node 파일 오류를 stderr의 한 줄로 돌려준다.
      const denied = message.match(/^(?:Error: )?(EACCES|EPERM|EROFS): [^,\r\n]+, (open|mkdir|rename|copyfile|link|unlink) (?:'(.+?)' -> )?'(.+)'$/m);
      if (denied) throw Object.assign(new Error(message), { code: denied[1], syscall: denied[2], path: denied[4] });
      throw new Error(message);
    }
  };
  const request = existsSync(path('제작요청.md')) ? read('제작요청.md') : '';
  const field = label => requestField(request, label);
  const route = projectRoute(project, request);
  const flow = route === 'flow';
  const higgsfield = route === 'higgsfield';
  const scope = field('제작 범위');
  const fullVideo = !scope || scope === '영상까지';
  const destinationBeforeVideo = higgsfield ? photoDestination.higgsfield : undefined;
  const browserStatus = field('브라우저 상태');
  const browserAvailable = options.browser && !['수동', '첨부 불가', '제어 불가', '로그인 필요'].includes(browserStatus);
  const mcp = options.mcpMode ?? { mode: false };
  // MCP 작품은 화면 요청으로 바꾸지 않고, 브라우저 입력 skill 대신 MCP 도구나 작품 폴더 작업으로 안내한다.
  const hfStep = step => mcp.mode ? announceHiggsfield(mcpStep(localHiggsfield(step), project, mcp.ready))
    : higgsfieldStep(step, browserAvailable, browserStatus);
  const hasBoard = existsSync(path('storyboard.json'));
  const target = field('대상');
  const chosenUpload = field('업로드 대본');
  const studioProject = /^https:\/\/higgsfield\.ai\/short-drama\//i.test(field('프로젝트 주소') || '');
  const castInput = higgsfield && scope === '입력만' && !chosenUpload && (/(?:Cast\s*&\s*World|배역|배우|장소|소품|사진)/i.test(target || '')
    || !target && !hasBoard && existsSync(path(registrationFile(route))));
  const uploadOnly = higgsfield && scope === '입력만' && !castInput;
  const adapted = higgsfield && ['소재', '소설', '줄거리'].includes(field('원문 유형'));
  const uploadStep = choice => {
    const step = higgsfieldInputOnly(project, choice ? '업로드 대본: ' + choice + '\n' + request : request);
    if (step?.upload && /^https?:\/\/\S+$/i.test(read(step.upload).trim())) return { stage: '대본 받기', actor: 'user', route, next: '첨부할 대본 본문이나 TXT 파일 하나를 보내 주세요.' };
    return step && hfStep(step);
  };
  if (!fullVideo && !['대본만', '콘티만', '프롬프트만', '자료만', '참조 이미지까지', '입력만'].includes(scope)) {
    return { stage: '범위 확인', actor: 'agent', route, announcement: '맡긴 작업의 끝점을 확인합니다.',
      next: '사용자의 요청에서 마지막 작업을 찾아 제작요청.md의 제작 범위에 기록하세요. 불분명할 때만 한 번 물으세요.' };
  }
  const final = path('final.mp4');
  let hasFinal = fullVideo && existsSync(final);
  const legacyManifest = 'production/flow/flow-manifest.json';
  if (!route && scope !== '대본만') return { stage: '경로 확인', actor: 'user',
    announcement: '제작 요청에 수업에서 제공하는 서비스와 다른 경로가 적혀 있습니다.',
    next: 'Higgsfield에서 제작하려면 이 채팅에 “Higgsfield로 시작”이라고 보내 주세요.' };
  if (flow && scope !== '대본만' && !(fullVideo && (hasFinal || hasBoard && existsSync(path(legacyManifest)) && existsSync(path('clips/flow'))))) {
    return retiredFlow();
  }
  if (uploadOnly && chosenUpload) {
    const step = uploadStep(chosenUpload);
    if (step) return step;
  }
  const refLink = field('참고 영상') || field('레퍼런스 링크');
  const intake = refLink ? '참고 영상: ' + refLink.replace(/^(["'])(.*)\1$/, '$2') + '\n' + request : request;
  const input = await receiveSource(project, intake, browserAvailable && field('참고 영상 상태') !== '열리지 않음');
  if (input.step) return { route, destination: destinationBeforeVideo, ...input.step };
  if (uploadOnly && !chosenUpload) {
    const manuscript = adapted && !existsSync(path('production/higgsfield/script.txt')) ? '회차원문.txt' : undefined;
    const step = uploadStep(manuscript);
    if (step) return step;
  }
  const fromReference = existsSync(path('reference.json')) || input.video || findReferenceVideo(project);
  let externalEdit;
  if (fromReference) {
    const step = advanceReference(project, input);
    if (step.stage === '외부 편집') externalEdit = step;
    if (step.stage !== '레퍼런스 완료' && !(externalEdit && hasFinal)) {
      const { ref, ...rest } = step;
      return { route, destination: destinationBeforeVideo, actor: step.actor ?? (['레퍼런스 분석', '각색'].includes(step.stage) ? 'agent' : 'user'), ...rest };
    }
    done.push('reference.json');
  }
  const episode = higgsfield && hasBoard && !castInput && !['대본만', '참조 이미지까지'].includes(scope) ? higgsfieldEpisode(project, request) : undefined;
  if (episode === null) return { stage: '회차 선택', actor: 'user', route, next: '이번에 만들 회차 하나를 알려 주세요.' };
  const finalBoard = (hasFinal || flow && fullVideo) && hasBoard ? projectJson(project, 'storyboard.json') : undefined;
  const finalEpisode = flow && finalBoard?.episodes?.length ? flowEpisode(finalBoard, field) : episode;
  const sourceIssue = scope !== '참조 이미지까지' && checkSource(project, request, scope, finalEpisode, route);
  if (sourceIssue) return { route, destination: destinationBeforeVideo, ...sourceIssue };
  function finish(selected, freshlyJoined = false, cards) {
    const reviewFiles = flow ? flowReviewFiles(project, selected, cards) : higgsfield ? higgsfieldReviewFiles(project, request) : undefined;
    done.push('final.mp4');
    const review = reviewFinal(project, request, route, { episode: selected, reviewFiles, freshlyJoined });
    return freshlyJoined ? { ...review, announcement: '클립을 회차 영상으로 합쳤습니다.' } : review;
  }
  if (hasFinal) {
    const previous = projectJson(project, '합본기록.json');
    const priorRoute = previous?.inputs?.route ?? projectJson(project, 'progress.json')?.route;
    const newProduction = /(?:새로|다시)\s*(?:제작|생성)(?:한다|합니다|하세요|해\s*줘요?|해\s*주세요)?[.!。]?[\t ]*$/mu.test(request);
    if (!flow && priorRoute && priorRoute !== route && newProduction && (!previous || previous.video === fileHash(final))) {
      const folder = path('이전합본');
      mkdirSync(folder, { recursive: true });
      const archive = mkdtempSync(join(folder, '편집-'));
      for (const file of ['최종검수.json', '합본기록.json']) if (existsSync(path(file))) copyFileSync(path(file), join(archive, file));
      renameSync(final, join(archive, 'final.mp4'));
      hasFinal = false;
      if (externalEdit) return { route, actor: 'user', ...externalEdit };
    } else {
      if (!finalBoard?.episodes?.length) return finish(episode);
      if (fromReference) {
        const scoped = finalEpisode == null ? finalBoard : { ...finalBoard, episodes: finalBoard.episodes.filter(ep => ep.ep === finalEpisode) };
        const missing = compareToReference(scoped, projectJson(project, 'reference.json'));
        if (missing.length) return { stage: '콘티 대조 준비', route, file: 'storyboard.json',
          next: `원본의 ${missing[0]} 컷과 대응하는 콘티 구간을 확인하세요.` };
      }
      if (higgsfield) {
        const step = higgsfieldFinalStep(project, request, episode);
        if (!step) return finish(episode);
        if (!step.restart) return hfStep(step);
        hasFinal = false;
      } else if (!flow || !existsSync(path(legacyManifest))) {
        if (flow && existsSync(path('clips/flow')) && readdirSync(path('clips/flow')).some(name =>
          name === '카드버전.json' || /^E\d+-\d+\.(?:job\.txt|mp4)$/i.test(name))) return { stage: '합본 자료 확인', actor: 'user', route,
          next: '이 합본을 만들 때 저장한 flow-manifest.json을 채팅에 첨부해 주세요.' };
        return finish(finalEpisode);
      }
    }
  }
  if (flow && scope !== '대본만') {
    const manifest = projectJson(project, legacyManifest);
    if (!Array.isArray(manifest)) return { stage: '합본 자료 확인', actor: 'user', route,
      next: '이 회차를 만들 때 저장한 flow-manifest.json을 채팅에 첨부해 주세요.' };
    const cards = manifest.filter(card => card.ep === finalEpisode);
    if (!cards?.length) return retiredFlow();
    const units = inspectFlowCards(project, cards, { registration: readRegistration(project, route),
      account: field('계정'), projectUrl: field('Flow 프로젝트') });
    const projects = new Set(units.filter(unit => unit.receipt.state === 'valid').map(unit => unit.receipt.record.projectUrl.replace(/\/$/, '')));
    if (projects.size > 1) return { stage: '기존 작업 확인', actor: 'user', route,
      next: '이 회차를 만들었던 같은 프로젝트의 접수 기록을 채팅에 첨부해 주세요.' };
    const changed = compareFlowPlan(project, units, { hasFinal, multiple: finalBoard.episodes.length > 1,
      returnedEpisode: Number(field('반납 회차')?.match(/\d+/)?.[0]) });
    if (changed) return { ...changed, route, actor: 'user', next: '이 영상과 같은 판본에서 저장한 콘티와 카드 기록을 보내 주세요.' };
    const uncertain = units.find(unit => ['unverified', 'stale'].includes(unit.receipt.state) &&
      !(unit.manualReturn && (hasFinal || existsSync(path(unit.clip)))));
    if (uncertain) return { route, stage: '기존 작업 확인', actor: 'user',
      next: `${uncertain.expected.unit}번에 해당하는 기존 작업의 접수 기록을 채팅에 첨부해 주세요.` };
    if (hasFinal) return finish(finalEpisode, false, units);
    if (units.some(unit => !existsSync(path(unit.clip)))) return retiredFlow();
    return assembleLocal(units, finalBoard, finalEpisode);
  }
  if (scope === '대본만' && existsSync(path('script.json'))) {
    const script = readJson(path('script.json'));
    const ctx = {};
    for (const key of ['outline', 'art', 'cast']) if (existsSync(path(key + '.json'))) ctx[key] = readJson(path(key + '.json'));
    const problems = validateScript(script, ctx);
    if (problems.length) return { stage: '대본 보완', actor: 'agent', route, file: 'script.json', problems,
      resultFile: existsSync(path('source.txt')) ? 'source.txt' : undefined,
      announcement: '촬영 대본에서 보완할 부분을 찾았습니다.', next: problems.join('\n') };
    const file = readingFile(project, '촬영-대본', renderMarkdown(script, ctx));
    done.push('script.json', file);
    return { stage: '대본 완료', actor: 'user', route, file, resultFile: file,
      announcement: '대본의 행동과 대사를 검증하고 읽기용 대본을 저장했습니다.', next: '촬영 대본을 열어 첫 장면의 대사를 읽어 보세요.' };
  }
  const imagesInService = higgsfield && field('참조 이미지') === '서비스에서 준비';
  const serviceProject = higgsfield && (fullVideo || scope === '입력만') ? registrationProject(project, route) : undefined;
  const existingOnly = /기존 (?:사진|이미지)만|장소[·와과 ]+소품 (?:이미지 )?생성 없이/.test(request);
  const imageOptions = { browser: browserAvailable, sessionImages: options.sessionImages && scope !== '입력만' && !existingOnly, imagesInService };
  const imageStep = step => browserStatus === '로그인 필요' && (step.stage === '기준 사진 등록' || imagesInService && step.stage === '참조 이미지')
    ? { stage: '로그인', actor: 'user', route, destination: photoDestination[route], resultFile: step.resultFile,
      next: '열려 있는 같은 서비스 탭에서 지정한 계정으로 로그인하세요.' } : step;
  const getImages = async (only, generate = true) => {
    const mayGenerate = generate && options.lesson?.number !== 2 && !hasFinal && (fullVideo || scope === '참조 이미지까지') && !imagesInService && !existingOnly;
    const selected = mayGenerate && (options.imageModel || (!options.sessionImages && loadConfig().anchorModel));
    try { return await prepareImages(project, { selected, only, reuseOnly: !selected }); }
    catch (error) {
      if (!error.modelFailure) throw error;
      imageOptions.sessionImages = false;
      return prepareImages(project, { only, reuseOnly: true });
    }
  };
  let images;
  let resultFile;
  let completed;
  const materialOnly = ['콘티만', '프롬프트만', '자료만'].includes(scope);
  const reuseScript = materialOnly && existsSync(path('script.json')) && !existsSync(path('source.txt'));
  const neededStages = reuseScript ? stages.slice(1) : stages;
  const previous = (fullVideo || materialOnly) && projectJson(project, 'progress.json');
  const pendingCrew = previous?.stage === '자료 준비' && previous.crew?.task;
  const needsOutline = !existsSync(path('outline.json'));
  // 확정 대본은 작가(형식 정리) → 감독(요점) → 구현(outline·cast·art)을 한 번씩만 거친다.
  // `역할 분담: 사용 안 함`이면 하위 세션 없이 이 세션에서 바로 만든다(fastPath).
  const confirmed = !existsSync(path('작가실/선택.json')) && confirmedScript(project, request);
  const fastPath = confirmed && crewDisabled(request);
  const setupMissing = ['outline.json', 'cast.json', 'art.json'].some(file => !existsSync(path(file)));
  const hasSource = !castInput && !uploadOnly && !existsSync(path('작가실/선택.json'))
    && existsSync(path('source.txt')) && read('source.txt').trim();
  const beforeScript = !hasBoard && !hasFinal && !existsSync(path('script.json'));
  const crew = confirmed
    ? !fastPath && hasSource && beforeScript && (setupMissing || existsSync(path(lightFolder))) ? confirmedCrew(project) : undefined
    : hasSource && (pendingCrew || needsOutline && beforeScript) ? sourceCrew(project) : undefined;
  if (crew?.task) {
    done.push('source.txt');
    const next = `${crew.next} crew.task로 하위 세션을 호출하고 결과를 확인한 뒤 같은 제작 명령을 다시 실행하세요.`;
    return { stage: '자료 준비', actor: 'agent', route, file: 'outline.json', resultFile: 'source.txt', crew,
      destination: destinationBeforeVideo, announcement: '대본 원문을 받았습니다.', next };
  }
  for (const [index, [file, label, instruction]] of neededStages.entries()) {
    if (!existsSync(path(file))) {
      // 긴 작성 지침은 출력에 싣지 않고 경로만 알린다. 같은 지침을 실행마다 다시 읽지 않게 한다.
      const task = typeof instruction === 'string' ? instruction
        : `${join(root, 'skills', instruction.skill, 'references', 'generation-prompt.md')}의 작성 지침을 따르세요.`;
      // 확정 대본은 개요·배역·미술을 한 번에 저장하고 한 번만 다시 실행한다.
      const setup = ['outline.json', 'cast.json', 'art.json'];
      const batch = confirmed && setup.includes(file) ? stages.filter(([name]) => setup.includes(name) && !existsSync(path(name))) : [];
      const save = batch.length > 1 ? batch.map(([name]) => name).join(', ') : file;
      return {
        stage: '자료 준비', actor: file === 'source.txt' ? 'user' : 'agent', route, file, resultFile, serviceProject,
        ...(crew && { crew }), ...(fastPath && file !== 'source.txt' && { fastPath: '확정 대본' }),
        destination: destinationBeforeVideo,
        announcement: completed ? `완료한 작업 · ${completed} / 다음 작업 · ${label}` : `먼저 ${label}부터 진행합니다.`,
        next: file === 'source.txt' ? '대본이나 참고 영상을 이 채팅에 첨부해 주세요.'
          : batch.length > 1
            ? `${fastPath ? '역할 분담을 끈 확정 대본이므로 하위 세션 없이' : '구현 담당이 남긴 자료를 확인하고 빠진 파일만'} 이 세션에서 작성합니다. ${batch.map(([name, , text]) => `${name} · ${text}`).join(' ')}\n\n${save}을 모두 저장한 뒤 produce.mjs를 한 번 다시 실행하세요.`
            : `${task}\n\n${file}을 저장한 뒤 같은 작품 폴더에 produce.mjs를 다시 실행해 다음 단계를 진행하세요.`,
      };
    }
    if (!read(file).trim()) throw new Error(`${file} 파일이 비어 있습니다.`);
    if (file.endsWith('.json')) {
      try { JSON.parse(read(file)); }
      catch (error) { throw new Error(`${file}의 JSON 형식을 확인하세요. ${error.message}`); }
    }
    done.push(file);
    completed = label;
    if (file === 'source.txt' && adapted && castInput && !existsSync(path('회차원문.txt'))) {
      if (scope === '입력만' && !existsSync(path('script.json'))) return { stage: '원문 접수', actor: 'user', route, file: 'source.txt',
        announcement: '소재를 받았습니다.', next: 'Upload your script에 올릴 확정 대본 한 개를 첨부해 주세요.' };
      return { stage: '자료 준비', actor: 'agent', route, destination: photoDestination[route], file: '회차원문.txt', resultFile: 'source.txt',
        announcement: '소재를 받았습니다. 등록에 쓸 회차 원문을 작성합니다.',
        next: '기존 촬영 대본이 있으면 확정한 화자·대사·행동을 그대로 회차원문.txt에 옮기세요. 소재부터 시작하면 원래 소재 파일을 보존하고 지정한 사건·결말·대사로 회차 원문을 작성하세요. 사용자가 승인 대상으로 정한 경우 확정 후 등록하세요.' };
    }
    const nextFile = neededStages[index + 1]?.[0];
    if (nextFile && !existsSync(path(nextFile))) resultFile = briefStage(project, file, label);
    if (file === 'art.json' && options.lesson?.number === 2) {
      return { stage: '자료 준비', actor: 'user', route, resultFile, announcement: '개요·배역·장소·소품과 기준 사진 프롬프트를 정리했습니다.' };
    }
    // 일반 제작도 장면 목록과 컷 수를 보여 주고 사용자 확인을 받은 뒤 사진 준비로 넘어간다. 자동 제작 모드는 끝까지 이어간다.
    if (file === 'art.json' && fullVideo && !options.lesson && !hasBoard && !hasFinal && !castInput
      && field('장면 목록 확인') !== '완료' && field('제작 모드') !== '자동') {
      return { stage: '장면 목록 확인', actor: 'user', route, resultFile,
        announcement: '개요·배역·장소·소품과 장면 목록을 정리했습니다.',
        confirm: '사용자가 확인하면 제작요청.md에 `장면 목록 확인: 완료`를 적고 같은 제작 명령을 다시 실행하세요. 바꿀 곳을 말하면 해당 파일을 고친 뒤 다시 보여 주세요.',
        next: '장면 목록과 컷 수를 확인하고, 바꿀 곳이 없으면 “장면 목록 확인, 이어서 만들어줘”라고 보내 주세요.' };
    }
    const earlyImages = higgsfield && ((!hasBoard && fullVideo) || castInput);
    if (file === 'art.json' && (earlyImages || scope === '참조 이미지까지')) {
      images = await getImages();
      if (existingOnly && !images.some(i => i.ready)) return { stage: '기준 사진 받기', actor: 'user', route,
        next: '이번 작품에 쓸 기존 기준 사진 한 장을 첨부해 주세요.' };
      const needed = existingOnly ? images.filter(i => i.ready) : images;
      const pending = pendingImages(project, needed, route, imageOptions);
      if (pending) return imageStep(pending);
      resultFile = needed[0]?.file || resultFile;
      if (scope === '참조 이미지까지') return { stage: '넘김 자료', actor: 'user', route, destination: photoDestination[route], file: resultFile, resultFile, images: needed,
        announcement: `기준 사진 ${needed.length}장을 준비했습니다.`, next: `${needed[0].name} 사진을 열어 확인하세요.` };
      if (needed.length && (castInput || existsSync(path(registrationFile(route))))) {
        const registration = registerImages(project, needed, route, browserAvailable, castInput,
          adapted && existsSync(path('회차원문.txt')) ? '회차원문.txt' : 'source.txt');
        if (registration) return imageStep(registration);
        completed = '서비스에서 기준 사진 등록 확인';
      } else if (needed.length) completed = '기준 사진 준비';
    }
  }
  const board = 'skills/novel-storyboard/scripts/novel-storyboard.mjs';
  const context = ['storyboard.json', '--script', 'script.json', '--cast', 'cast.json', '--art', 'art.json', '--outline', 'outline.json'];
  const inputOnly = higgsfield && scope === '입력만';
  const storyboard = JSON.parse(read('storyboard.json'));
  const serviceArgs = higgsfield ? ['--protocol', 'higgsfield', '--episode', String(episode)] : [];
  run(board, ['validate', ...context, ...serviceArgs, '--no-log']);
  if (fromReference) {
    const referenceBoard = higgsfield ? { ...storyboard, episodes: storyboard.episodes.filter(ep => ep.ep === episode) } : storyboard;
    const missing = compareToReference(referenceBoard, JSON.parse(read('reference.json')));
    if (missing.length) throw new Error(`콘티가 레퍼런스 컷 순서를 따르지 않습니다. 콘티 컷의 referenceCut에 원본 컷 번호를 순서대로 지정하세요: ${missing.join(', ')}`);
  }
  const outputDir = 'production';
  const resolution = videoResolution(request);
  const settings = ['--resolution', resolution];
  if (higgsfield) {
    settings.push('--episode', String(episode));
    for (const [label, option] of [['(?:영상 스타일|스타일)', '--style'], ['업로드 대본', '--upload'], ['업로드 대본 확인', '--confirm-upload']]) {
      const value = field(label);
      if (value) settings.push(option, value);
    }
  }
  const handoffLog = run(board, ['export', ...context, '--protocol', higgsfield ? 'higgsfield' : 'common', '--out', outputDir, '--images', 'images', ...settings]);
  images = materialOnly || higgsfield ? [] : images ?? await getImages();
  const report = 'production-report.html';
  const inputs = [...neededStages.map(([file]) => file), ...images.filter(i => i.ready).map(i => i.file)];
  const episodeHandoff = higgsfield && higgsfieldHandoffState(project);
  if (episodeHandoff) inputs.push(...episodeHandoff.plan.images.filter(file => existsSync(path(file))));
  if (existsSync(path('제작요청.md'))) inputs.push('제작요청.md');
  if (!existsSync(path(report)) || inputs.some(file => statSync(resolve(project, file)).mtimeMs > statSync(path(report)).mtimeMs)) {
    run('scripts/report.mjs', ['--outline', 'outline.json', '--script', 'script.json', '--cast', 'cast.json',
      '--art', 'art.json', '--storyboard', 'storyboard.json', '--out', report, ...serviceArgs]);
  }
  done.push(report);
  let manifest = [];
  if (!higgsfield) {
    run(board, ['export', ...context, '--protocol', 'seedance', '--out', 'production', '--images', 'images', '--resolution', resolution]);
    manifest = JSON.parse(read('production/seedance-manifest.json'));
    if (!manifest.length) throw new Error('콘티에 영상으로 만들 구간이 없습니다.');
  }
  const speech = handoffLog.split('\n').find(line => line.includes('action이 말하는 행위를 적고 있습니다'));
  if (speech) throw new Error(`storyboard.json을 고치세요. ${speech.replace(/^⚠️\s*/, '')}`);
  const hf = episodeHandoff;
  const handoff = higgsfield ? hf.handoff : manifest.map(scene => scene.prompt);
  done.push('production/대본과-콘티.txt', ...handoff, ...images.filter(i => i.ready).map(i => i.file));
  const missing = images.filter(i => !i.ready);
  const actors = missing.filter(i => i.kind === '인물');
  const destination = hf?.destination;
  if (materialOnly) {
    const file = scope === '프롬프트만' ? (higgsfield ? 'production/higgsfield/' + hf.plan.checklist.file : handoff[0]) : `${outputDir}/대본과-콘티.txt`;
    return { stage: '넘김 자료', actor: 'user', route, file, handoff, destination, actors,
      next: scope === '프롬프트만' ? '첫 장면의 생성 문장을 열어 확인하세요.' : '완성한 콘티를 열어 첫 컷을 확인하세요.' };
  }
  const browser = { route, handoff, destination, serviceProject, skill: 'drama-browser-input' };
  if (!inputOnly && !hasFinal && missing.length && !existingOnly) {
    return { handoff, ...pendingImages(project, images, route, imageOptions) };
  }

  if (higgsfield) {
    const step = advanceHiggsfield(project, request, browser, hf.plan, episode, inputOnly,
      Boolean(serviceProject || studioProject), mcp.mode, options.lesson?.number);
    if (step.stage === '영상 생성') {
      // 기존 접수·수신이나 대본 선택이 우선이다. 새로운 작업의 사진만 이번 회차에 맞춰 준비한다.
      const files = new Set(hf.plan.images);
      const before = new Set([...files].filter(file => existsSync(path(file))));
      const art = readJson(path('art.json'));
      const names = [...readJson(path('cast.json')).characters, ...(art.scenes ?? []), ...(art.props ?? [])]
        .map(item => item.name).filter(name => files.has('images/' + slug(name) + '-sheet.png'));
      const photos = await getImages(names, false);
      const registered = serviceProject && readRegistration(project, route);
      const needed = photos.filter(photo => photo.ready || !registered?.images?.some(r =>
        r?.name === photo.name && typeof r.file === 'string' && path(r.file) === photo.file && /^[a-f\d]{64}$/i.test(r.sha256)
        && typeof r.remote === 'string' && r.remote.trim() && !/^(?:미확인|미등록|대기|없음|unknown|pending)$/i.test(r.remote.trim())));
      const local = needed.some(photo => !photo.ready) ? await getImages(needed.map(photo => photo.name)) : needed;
      if (local.some(photo => !photo.ready) && !existingOnly) return { handoff, ...imageStep(pendingImages(project, local, route, imageOptions)) };
      if (existingOnly && local.length === photos.length && local.length && !local.some(photo => photo.ready)) return {
        stage: '기준 사진 받기', actor: 'user', route, next: '이번 회차에 쓸 기존 기준 사진 한 장을 첨부해 주세요.' };
      if ([...files].some(file => !before.has(file) && existsSync(path(file)))) {
        done.length = 0;
        return advance(project, done, options);
      }
      const ready = local.filter(photo => photo.ready);
      if (existsSync(path(registrationFile(route))) && ready.length) {
        const register = registerImages(project, ready, route, browserAvailable, false, step.upload);
        if (register) return imageStep(register);
      }
      done.push(...ready.map(photo => photo.file));
    }
    if (!step.received) return hfStep(step);
    const review = finish(episode, step.freshlyJoined);
    return step.freshlyJoined ? review : { ...review, announcement: 'Higgsfield에서 받은 회차 영상을 저장했습니다.' };
  }

  return assembleLocal(manifest, storyboard, episode, resolution);

  function assembleLocal(units, storyboard, selectedEpisode, resolution) {
    const clipDir = flow ? 'clips/flow' : 'clips';
    mkdirSync(path(clipDir), { recursive: true });
    const rangesFile = `${clipDir}/편집구간.json`;
    const savedRanges = projectJson(project, rangesFile);
    const selections = savedRanges === undefined ? {} : savedRanges;
    if (!selections || typeof selections !== 'object' || Array.isArray(selections)) {
      throw new Error(`${rangesFile}에 카드별 sourceIn과 sourceOut을 JSON 객체로 저장하세요.`);
    }
    const ranges = [];
    const edits = [];
    const clips = [];
    const plan = cutPlan(project, storyboard, projectJson(project, 'script.json'), selectedEpisode);
    if (flow && JSON.stringify(units.flatMap(unit => unit.sourceCuts)) !== JSON.stringify(plan.map(cut => cut.cut))) {
      return { stage: '콘티 대조 준비', actor: 'user', route, file: 'storyboard.json',
        next: '받은 클립의 컷 번호와 순서가 일치하는 원래 회차 콘티를 채팅에 첨부해 주세요.' };
    }
    const byCut = new Map(plan.map(cut => [cut.cut, cut]));
    const cutPlans = [];
    for (const [index, scene] of units.entries()) {
      const name = flow ? scene.expected.unit : scene.segment;
      const clip = `${clipDir}/${name}.mp4`;
      const job = `${clipDir}/${name}.job.txt`;
      if (!existsSync(path(clip))) {
        if (flow) return retiredFlow();
        const attachments = scene.attachments.map(a => a.path);
        const common = { route, number: index + 1, total: units.length, prompt: scene.prompt, resolution, attachments, clip, job };
        if (existsSync(path(job))) return { ...common, stage: '영상 수신', next: '기록한 요청 ID로 생성 결과를 조회하고 클립을 저장하세요.' };
        if (scene.missing.length) return { ...common, stage: '첨부 준비', next: '이 구간에 필요한 첨부 이미지를 준비하고 다시 실행하세요.', missing: scene.missing };
        return { ...common, stage: '영상 생성', next: `${index + 1}번 구간을 ${resolution}로 설정하고 프롬프트와 첨부 이미지로 영상을 만들어 ${clip}에 저장하세요.` };
      }
      let info;
      try { info = probe(path(clip)); }
      catch (error) {
        if (!flow || error.code === 'ENOENT') throw error;
        return { stage: '클립 다시 받기', actor: 'user', route, next: `${name}번의 정상 MP4를 이 채팅에 첨부해 주세요.` };
      }
      const clipCuts = flow ? scene.sourceCuts.map(number => byCut.get(number)) : plan.filter(c => c.segment === scene.segment);
      if (!clipCuts.length || clipCuts.some(cut => !cut)) throw new Error(`${name}에 대응하는 회차와 콘티 컷을 확인하세요.`);
      const range = selections[name];
      const timing = editRangeIssue(info, range, scene.seconds);
      const sound = (!timing || !info.audio) && clipDialogueIssue(info, range, clipCuts);
      if (timing || sound) edits.push({ card: name, clip, plannedSeconds: scene.seconds, sourceSeconds: info.duration,
        reason: [timing, sound].filter(Boolean).join(' '), ...(sound && { audioIssue: sound }) });
      ranges.push(range);
      clips.push(path(clip));
      cutPlans.push(clipCuts);
      done.push(clip);
    }
    if (edits.length) return { stage: '클립 편집', actor: 'agent', route, edits, file: rangesFile, resultFile: edits[0].clip,
      next: `${edits[0].card} · ${edits[0].audioIssue || edits[0].reason}` };
    joinClips(final, clips, ranges, cutPlans);
    return finish(selectedEpisode, true, flow ? units : undefined);
  }
}

function reportStorageFailure(project, done, error, fallbackPath, result) {
  const failedPath = resolve(project, error.dest || error.path || fallbackPath);
  const file = [result?.student?.file, ...[...done].reverse().filter(name => !name.endsWith('.json')), 'source.txt', 'script.json']
    .find(name => name && existsSync(resolve(project, name)));
  const problem = result ? '진행 기록(progress.json)을 저장하지 못했습니다.' : error.syscall === 'mkdir' ? '폴더를 만들지 못했습니다.' : '파일에 접근할 수 없습니다.';
  const announcement = `${problem} ${failedPath}` + (file ? ` · 작품 폴더에 ${basename(file)} 파일이 있습니다.` : '');
  const next = '이 작품을 저장할 수 있는 다른 폴더 경로를 채팅에 알려 주세요.';
  console.log(JSON.stringify({ project, done, stage: '저장 위치 확인', actor: 'user', code: error.code, failedPath, progressSaved: false,
    ...(result && { route: result.route, stageBeforeSave: result.stage }), resultFile: file, announcement, next,
    student: { actor: 'user', announcement, file, next } }, null, 2));
  process.exitCode = 1;
}

async function runProject(project, options) {
  const done = [];
  try { mkdirSync(project, { recursive: true }); }
  catch (error) { return reportStorageFailure(project, done, error, project); }
  let result, lesson, clips;
  try {
    lesson = nextLesson(project);
    options = { ...options, lesson };
    const path = file => join(project, file);
    const request = existsSync(path('제작요청.md')) ? readText(path('제작요청.md')) : '';
    const crew = productionFollowup(project, request, () => {
      if (existsSync(path('작가실/선택.json'))) return writersRoom(project, 'crew').files;
      if (existsSync(path('source.txt'))) return sourceCrew(project).files;
    });
    if (crew?.state) {
      result = { stage: crew.state, actor: 'agent', crew,
        file: crew.task?.outputs[0] ?? crew.followup.waiting.file,
        next: crew.task
          ? `${crew.next} 기존 담당 세션이 없으면 해당 역할만 새로 열고, 기록을 저장한 뒤 같은 명령을 다시 실행하세요.`
          : crew.next };
    } else {
      result = await advance(project, done, options);
      if (crew) result.crew = { ...result.crew, followup: crew.followup };
    }
    clips = lesson?.number === 5 && result.stage === '클립 대조' && result.confirmation?.kind === 'clips'
      && result.confirmation.files.length > 0 && result.confirmation.files.length === result.shots?.length;
    if (clips && lessonModel(project).id === DEFAULT_VIDEO_MODEL) result.speechAudit = studentSpeech(project, result);
  } catch (error) {
    clips = false;
    if (isFileAccessDenied(error)) {
      return reportStorageFailure(project, done, error, project);
    }
    const next = ['ffmpeg', 'ffprobe'].includes(error.path) && error.code === 'ENOENT'
      ? `[FFmpeg 다운로드](https://ffmpeg.org/download.html)에서 빠진 ${error.path}를 설치한 뒤 ${error.path} -version으로 확인하세요.` : error.message;
    result = { stage: error.stage || '수정 필요', next: error.detail || next, announcement: next, file: error.file, compare: error.compare,
      actor: ['사진 다시 받기', '기준 사진 선택', '참고 영상 다시 받기'].includes(error.stage) || next.startsWith('[FFmpeg') ? 'user' : 'agent' };
    process.exitCode = 1;
  }
  if (!result.route && existsSync(join(project, '제작요청.md'))) {
    try { result.route = projectRoute(project, readText(join(project, '제작요청.md'))); } catch { /* 원래 읽기 오류를 전달한다. */ }
  }
  if (result.route === 'higgsfield' && result.stage !== '참조 이미지') result.destination ??= photoDestination.higgsfield;
  if (result.stage === '자료 준비' && result.file === 'source.txt') result.announcement = result.next;
  const actor = result.actor ?? (result.stage === '완성' ? 'user' : 'agent');
  const file = [result.resultFile, result.edits?.[0]?.clip, result.file, result.upload, result.handoff?.[0], done.includes('final.mp4') && 'final.mp4']
    .find(name => name && (!name.endsWith('.json') || result.stage === '콘티 대조 준비' && name === 'storyboard.json')
      && name !== '제작요청.md' && existsSync(resolve(project, name)));
  result.announcement ??= result.stage === '넘김 자료' ? '읽을 수 있는 제작 자료를 저장했습니다.' : result.stage;
  const agentActions = { '원문 대조': '바뀐 구간을 원문과 대조합니다.', '대본 보완': '해당 장면의 대본을 보완합니다.',
    '레퍼런스 분석': '참고 영상을 재생해 각 컷의 행동과 발화를 확인합니다.', '참조 이미지': '다음 기준 사진을 준비합니다.',
    '기준 사진 등록': '같은 서비스 작품에서 기준 사진의 등록 상태를 확인합니다.', '링크 확인': '링크의 원문을 확인합니다.',
    '화면 입력': '요청한 파일을 첨부하고 미리보기를 확인합니다.',
    '영상 생성': '선택한 서비스에서 이번 작품의 다음 장면을 확인합니다.',
    '영상 수신': '같은 프로젝트에서 생성 결과를 확인합니다.',
    '기존 작업 확인': '같은 프로젝트에서 현재 카드의 기존 접수를 확인합니다.', '옛 버전 확인': '해당 카드의 이전 접수와 지금의 문장·사진을 대조합니다.',
    '입력 자료 확인': '직접 고친 메모와 새 입력 문장을 대조합니다.', '기준 사진 연결': '제공한 사진을 해당 배역이나 장소·소품에 연결합니다.' };
  const parts = result.announcement.split(' / 다음 작업 · ');
  const hfAction = result.route === 'higgsfield' && {
    '화면 입력': '선택한 대본을 첨부해 화면의 파일명을 확인합니다.', '대본 대조': '원문과 선택 대본의 해당 대사를 대조합니다.',
    '접수 확인': '같은 작품에서 접수된 회차와 마지막 진행 단계를 확인합니다.', '제출 판본 대조': '기존 작품에서 마지막으로 첨부한 대본을 확인합니다.',
    '회차 대조': '받은 회차 영상을 재생해 콘티와 대조합니다.', '클립 대조': result.next,
    '합본 판본 대조': '기존 프로젝트의 내보내기 기록과 합본을 대조합니다.',
  }[result.stage];
  const needsRepair = result.stage === '수정 필요' && actor === 'agent';
  const selection = { '대본 변경 확인': '두 원문 중 이번 작품에 쓸 내용을 골라 주세요.', '대본 선택': '이번 제작에 쓸 대본을 골라 주세요.' };
  const next = result.stage === '완성' ? 'final.mp4를 열어 완성된 회차를 확인하세요.'
    : ['수정 필요', '검수 대상 확인', '검수 대기', '클립 편집'].includes(result.stage) ? result.next
    : actor === 'user' ? (selection[result.stage] || result.next)
    : (result.generation?.next || (result.skill === 'higgsfield-mcp' && result.next) || hfAction || parts[1] || agentActions[result.stage] || result.next);
  result.student = { announcement: needsRepair ? '제작 자료에서 보완할 부분을 찾았습니다.' : parts[0].replace(/^완료한 작업 · /, ''), file, actor,
    next: result.crew?.task ? result.crew.next : next,
    ...(result.compare ? { compare: result.compare } : {}),
    ...(result.analysis ? { analysis: result.analysis } : {}),
    ...(actor === 'user' && result.manual ? { promptFile: result.promptFile, ...result.manual } : {}),
    ...(result.destination ? { destination: result.destination } : {}) };
  if (lesson?.number === 4 && result.generation?.mode === 'budget') {
    result.student.approvalTool = join(root, 'scripts/student-lesson.mjs');
    result.student.approvalModel = lessonModel(project);
  }
  const preparation = lesson?.number === 2 && ['자료 준비', '참조 이미지', '넘김 자료'].includes(result.stage)
    && !result.crew?.task && ['outline.json', 'cast.json', 'art.json'].every(file => done.includes(file));
  if (preparation || result.stage === '장면 목록 확인') result.student.preparation = preparationSummary(project);
  const stop = preparation || lesson?.number === 3 && result.stage === '넘김 자료' && result.images?.every(image => image.ready)
    || clips && (!result.speechAudit || result.speechAudit.complete)
    || lesson?.number === 6 && result.stage === '검수 대기';
  if (stop && lesson.command) {
    result.student.lessonCommand = lesson.command;
    if (lesson.number !== 6) result.student.next = `위 ${lesson.number}단계 문장을 그대로 보내 주세요.`;
    result.actor = result.student.actor = 'user';
  } else if (result.speechAudit?.next) {
    result.next = result.student.next = result.speechAudit.next;
    result.actor = result.student.actor = result.speechAudit.actor;
  }
  const status = JSON.stringify({ project, done, actor: result.stage === '완성' ? 'user' : 'agent', ...result }, null, 2);
  const temporary = join(project, `.progress-${process.pid}.tmp`);
  let fd;
  try {
    fd = openSync(temporary, 'wx');
    try { writeFileSync(fd, status + '\n'); }
    finally { closeSync(fd); }
    renameSync(temporary, join(project, 'progress.json'));
  } catch (error) {
    if (fd !== undefined) {
      try { unlinkSync(temporary); } catch { /* 이동·삭제도 거부되면 첫 저장 오류를 안내한다. */ }
    }
    return reportStorageFailure(project, done, error, temporary, result);
  }
  console.log(options.verbose ? status : JSON.stringify(compactStatus(JSON.parse(status), project), null, 2));
}

// 채팅에는 단계·다음 행동·결과 파일만 보낸다. 전체 기록(완료 파일 목록, 이미지 프롬프트 원문 등)은 progress.json에 남는다.
function compactStatus(status, project) {
  const slim = items => items.map(item => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).filter(([key]) => !['text', 'negative'].includes(key))) : item);
  const { done, handoff, images, actors, ...rest } = status;
  const compact = { ...rest, detail: join(project, 'progress.json') };
  if (Array.isArray(done)) compact.doneCount = done.length;
  if (Array.isArray(images)) compact.images = slim(images);
  if (Array.isArray(actors)) compact.actors = slim(actors);
  if (Array.isArray(handoff)) {
    compact.handoff = handoff.slice(0, 3);
    if (handoff.length > 3) compact.handoffCount = handoff.length;
  }
  // student에 같은 문장이 있으면 한 번만 싣는다.
  for (const key of ['next', 'announcement']) if (compact[key] === compact.student?.[key]) delete compact[key];
  return compact;
}

function startFromScript(project, source) {
  const bytes = /\.txt$/i.test(source) && statSync(source).isFile() && readFileSync(source);
  if (!bytes || !decodeText(bytes).trim()) {
    throw new Error('내용이 있는 원문 TXT 파일을 지정하세요.');
  }
  mkdirSync(dirname(project), { recursive: true });
  // 새 폴더를 단독으로 만든 경우에만 원문을 넣는다. 이전 접수·한도·이미지는 넘기지 않는다.
  try { mkdirSync(project); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('대본만 다시 제작할 때는 새 작품 폴더를 지정하세요. 재개할 때는 --fresh-script를 빼세요.');
    throw error;
  }
  writeFileSync(join(project, 'source.txt'), bytes, { flag: 'wx' });
  writeFileSync(join(project, '제작요청.md'), '원문 유형: 확정 대본\n이미지 준비: 모두 새로 생성\n', { flag: 'wx' });
}

const cli = (() => {
  try { return parseArgs({ allowPositionals: true, options: {
    'image-model': { type: 'string' }, 'session-images': { type: 'boolean' }, 'browser-input': { type: 'boolean' },
    'higgsfield-mcp': { type: 'boolean' }, verbose: { type: 'boolean' },
    'writers-room': { type: 'string' }, 'approve-outline': { type: 'string' }, 'fresh-script': { type: 'string' },
  } }); } catch { return null; }
})();
if (cli?.positionals.length !== 1 || (cli.values['approve-outline'] !== undefined && !cli.values['writers-room']) ||
    (cli.values['fresh-script'] !== undefined && cli.values['writers-room'] !== undefined)) {
  console.error(`사용법: node scripts/produce.mjs <작품 폴더> [--fresh-script 원문.txt] [--image-model 모델] [--session-images] [--higgsfield-mcp] [--browser-input] [--verbose] 또는 --writers-room <${writerStages.join('|')}> [--approve-outline 승인 ID]`);
  process.exitCode = 1;
} else if (cli.values['writers-room'] !== undefined) {
  try {
    const stage = cli.values['writers-room'];
    if (!writerStages.includes(stage)) throw new Error(`작가실 단계는 ${writerStages.join(', ')} 중 하나입니다.`);
    const result = writersRoom(resolve(cli.positionals[0]), stage, cli.values['approve-outline']);
    console.log(JSON.stringify(result, null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  const project = resolve(cli.positionals[0]);
  if (cli.values['fresh-script'] !== undefined) {
    try { startFromScript(project, cli.values['fresh-script']); }
    catch (error) { console.error(error.message); process.exitCode = 1; }
  }
  if (!process.exitCode) await runProject(project, { imageModel: cli.values['image-model'], sessionImages: cli.values['session-images'], browser: cli.values['browser-input'], mcp: cli.values['higgsfield-mcp'],
    verbose: cli.values.verbose || process.env.AI_DRAMA_VERBOSE === '1' });
}
