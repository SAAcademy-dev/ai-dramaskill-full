# Higgsfield MCP로 컷 생성하기

Higgsfield Create Video 컷 생성의 기본 경로입니다. 제작 명령이 `skill: higgsfield-mcp`를 반환하면 이 절차를 따릅니다. 플러그인의 `.mcp.json`에 등록된 Higgsfield MCP 도구만 씁니다. **브라우저, Chrome, computer use로 Higgsfield 화면을 조작하지 않습니다.** 도구가 실패하면 실패한 도구와 오류 원문을 알립니다. 기존 Short Drama(Studio) 프로젝트와 `Higgsfield MCP: 사용 안 함` 작품은 대상이 아닙니다.

## MCP 경로 기록

`제작요청.md`의 `Higgsfield MCP:` 줄이 경로를 유지합니다. 값은 `연결됨`, `로그인 필요`, `연결 안 됨`, `사용 안 함`입니다.

- MCP 도구(`generate_video`, `jobs_wait` 등)가 보이고 인증 오류가 없으면 제작·재개 명령마다 `--higgsfield-mcp`를 붙입니다. 제작 명령이 줄을 `연결됨`으로 기록합니다.
- 도구가 없거나 인증 오류가 나면 줄을 `로그인 필요`로 고치고 `--higgsfield-mcp` 없이 다시 실행합니다. `MCP 로그인` 단계의 `student.next`를 안내합니다. Codex는 `codex mcp login higgsfield`(이름이 다르면 `codex mcp list`로 확인), Claude Code는 `/mcp`에서 `plugin:ai-drama-kit:higgsfield`를 인증한 뒤 새 세션에서 “이어서 만들어줘”라고 보냅니다.
- 줄이 `사용 안 함`이 아니거나 접수 기록에 `"provider": "mcp"` 행이 있으면 플래그를 빠뜨려도 MCP 경로와 생성 한도를 그대로 적용합니다.
- 사용자가 브라우저 입력을 직접 지정한 경우에만 `사용 안 함`을 적습니다.

## 단계별 처리

| 제작 명령의 stage | 담당 | 할 일 |
| --- | --- | --- |
| `장면 목록 확인`·`생성 한도 승인` (`budget` 있음) | 사용자 | `balance`로 잔액을, `estimate_image_cost`와 `estimate_video_cost`로 사진 1장·클립 1개(`budget.cutSeconds` 길이) 견적을 받아 `budget`의 장수·클립 수로 곱하고 재생성 여유를 더한 전체 견적을 한 번 보여 줍니다. 승인 금액을 `생성 한도: 200`처럼 적습니다. |
| `참조 이미지` | 에이전트 | 한도 안에서 [기준 사진](#기준-사진)을 만듭니다. |
| `회차 준비` · `remaining` | 에이전트 | [컷 제출](#컷-제출)로 `generation.batch`를 한 번에 제출합니다. |
| `회차 준비` · `budget` | 사용자 | 한도를 다 썼습니다. 남은 컷 견적을 보여 주고 늘릴 한도를 받습니다. |
| `회차 준비` · `verify` | 에이전트 | 작업 ID 없이 선점만 남은 컷을 [이력 확인](#응답이-끊겼을-때)으로 대조합니다. |
| `회차 준비` · `wait`, `영상 수신` 등 | 에이전트 | [결과 받기](#결과-받기). |
| `MCP 로그인` | 사용자 | 위의 로그인 안내. |
| `MCP 경로 확인` | 사용자 | 기존 Short Drama 화면이 필요한 작품입니다. 브라우저로 이어갈지, Create Video에서 MCP로 새로 만들지 답을 받습니다. |

각 단계를 마치면 같은 제작 명령을 다시 실행합니다.

## 모델

기본 모델은 **Seedance 2.5 Flash**(`seedance_2_5_flash`)입니다. 480p, `aspect_ratio: "9:16"`, `mode: "omni_reference"`, `duration` 4~30초 정수, `generate_audio: true`(대사 음성을 함께 생성)를 씁니다. 480p는 초당 약 2크레딧(15초 클립 약 30크레딧)입니다. 컷 하나는 숏 2~4개를 담은 멀티숏 클립(보통 10~20초)입니다. `medias[].role`은 `start_image`, `end_image`, `image_references`(최대 10), `video_references`(최대 5), `audio_references`(최대 5)입니다. 기준 사진은 `image_references`로 넣습니다.

사용자가 다른 모델을 지정하면 `영상 모델: <이름>(<모델 ID>)`로 기록하고 그 모델을 씁니다. 예: Kling 4.0 Flash(`kling_4_0_flash`, `mode: "reference-to-video"`). 역할 이름과 화질 인자는 모델마다 다르므로 `models_explore`(`action: "get"`)로 한 번 확인하고 `higgsfield-mcp-cache.mjs "<작품 폴더>" model <모델 ID> '<JSON>'`으로 저장해 다시 묻지 않습니다. 화질은 `generation.resolution`을 따릅니다.

## 컷 제출

`generation.batch`에 컷마다 `prompt`, `references`, `uploads`, `duration`이 있고, 함께 낼 컷의 선점 명령 `generation.claim`이 하나 있습니다. 콘티가 앞 컷 마지막 화면에서 잇도록 지정한 컷(`previousCut`)만 빠지고, 앞 컷 MP4를 받은 뒤 다음 묶음에 들어갑니다.

1. **참조 업로드** · `uploads`에 `mediaId`가 있으면 재사용합니다. 없는 사진만 `media_upload` → 받은 `upload_url`에 PUT → `media_confirm`(`type: "image"`)으로 올리고 `higgsfield-mcp-cache.mjs "<작품 폴더>" media <파일> <media_id>`로 저장합니다. 여러 칸 시트는 이미 잘라 둔 `references`만 올립니다.
2. **견적** · 컷마다 `estimate_video_cost`를 `params`(`model`, `prompt`, `medias`, `duration`, `aspect_ratio`, 화질, 기본 모델이면 `mode`·`generate_audio`)로 부르고 크레딧과 `quote_ref`를 보관합니다.
3. **선점** · `generation.claim`의 `<견적 크레딧>` 자리에 컷 순서대로 견적을 쉼표로 넣어 **한 번** 실행합니다.
   ```
   node "<플러그인 폴더>/scripts/higgsfield-generation.mjs" "<작품 폴더>" claim 1,2,3 "<version>" "<projectUrl>" 10,10,12 --mcp
   ```
   견적 수가 컷 수와 다르거나, 합계가 남은 한도를 넘거나, 판본이 바뀌었으면 한 컷도 선점하지 않고 거부됩니다. 거부되면 제출하지 않습니다.
4. **제출** · 선점한 컷을 `generate_video_batch`의 `requests`에 `{ "index": <컷번호>, "params": { "ref": "<quote_ref>" } }`로 모아 한 번 호출합니다(12개씩). 한 컷이면 `generate_video`. `use_unlim`은 넣지 않습니다. 응답이 `unlim_choice`면 아무것도 제출되지 않았으니 무료 생성과 크레딧 중 무엇을 쓸지 묻습니다. 크레딧 부족이면 `Recovery:`가 가리키는 `show_plans_and_credits`를 보여 주고 기다립니다.
5. **기록** · 반환된 작업 ID를 즉시 `job` 파일의 `cuts`에 `{ "cut": <컷번호>, "status": "submitted", "provider": "mcp", "requestId": "<작업 ID>" }`로 적습니다.
6. **함께 기다리기** · 기록한 작업을 모두 [결과 받기](#결과-받기)에 넘깁니다.

앞 컷에서 잇는 컷은 `batch`의 `claim`에 `--previous "<앞 컷 MP4>" <이어 쓸 마지막 프레임 시각(초)>`가 붙어 있습니다. `higgsfield-cut-input.mjs "<작품 폴더>" <회차> <컷> "<앞 컷 MP4>" <시각>`으로 입력을 읽고 같은 방식으로 견적·선점·제출합니다.

실패한 작업(`failed`·`nsfw`·`ip_detected`)은 행의 `status`를 그 값으로 고치고 제작 명령을 다시 실행합니다. 같은 컷이 다시 `batch`에 오면 한도 안에서 새 견적으로 진행합니다.

## 응답이 끊겼을 때

생성 이력은 작업 ID 없이 선점만 남은 컷이 있을 때만 봅니다. 새 회차나 콘티 수정 때마다 훑지 않습니다.

- 받은 작업 ID는 바로 기록하고, 나머지 컷은 같은 요청을 다시 보내지 않습니다.
- `show_generations`를 `type: "video"`, `only_completed: false`로 부르고 `next_cursor`가 `null`이 될 때까지 넘깁니다. 작품 폴더를 연결했다면 `list_project_assets`(`has_more`·`cursor`)를 씁니다. 실제 프롬프트가 컷 프롬프트와 **정확히** 같은 생성만 같은 컷으로 봅니다.
- 찾으면 그 작업 ID로 기록합니다. 끝 페이지까지 없을 때만 제작 명령이 알려 준 시도 ID를 그 컷의 `clearedClaim`에 적고 재개합니다. 조회가 실패하면 미접수로 적지 말고 사용자에게 알립니다.

## 결과 받기

1. `jobs_wait`에 `jobs: [{ "index": <컷번호>, "job_id": "<작업 ID>" }, …]`를 넘깁니다(12개까지, `timeout_seconds` 15 이하). `all_terminal`이 `false`면 `poll_after_seconds` 뒤 다시 부릅니다.
2. 완료된 결과 URL의 MP4를 `clips/higgsfield/01.mp4`처럼 두 자리 컷 번호로 저장하고 `status`를 `ready`로 바꿉니다. `supplementDir`가 있으면 그 폴더에 저장합니다.
3. 실패한 작업은 상태와 `error`를 기록하고 위 실패 절차로 다시 만듭니다.
4. 모든 컷을 받으면 제작 명령이 콘티 순서로 합본해 `final.mp4`를 만듭니다.

## 기준 사진

이미지 생성 도구가 없고(Claude Code 포함) MCP가 연결돼 있으면 `참조 이미지` 단계의 프롬프트로 `generate_image`를 부릅니다. 승인한 생성 한도 안에서 사진마다 다시 묻지 않습니다. `images`에 표시된 경로에 PNG로 저장하고, 쓴 크레딧 합계를 `제작요청.md`의 `사진 사용 크레딧:`에 적은 뒤 `--session-images`를 붙여 다시 실행합니다. 확인은 `reference-image.mjs preview`의 사본으로 한 번만 합니다.

## 사용자에게 보이는 답변

도구 호출과 기록은 에이전트가 맡습니다. 채팅에는 완료한 컷, 사용한 크레딧과 남은 한도를 씁니다.
