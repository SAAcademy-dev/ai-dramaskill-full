# Higgsfield MCP로 컷 생성하기

Higgsfield Create Video 컷 생성의 기본 경로입니다. 제작 명령이 `skill: higgsfield-mcp`를 반환하면 이 절차를 따릅니다. 플러그인의 `.mcp.json`에 등록된 Higgsfield MCP 도구만 사용합니다. **Create Video 컷 생성에서는 브라우저, Chrome, computer use로 Higgsfield 화면을 조작하지 않습니다.** MCP 도구가 실패해도 화면 조작으로 넘어가지 말고 실패한 도구와 오류 원문을 알려 주세요. 기존 Short Drama(Studio) 프로젝트와 사용자가 브라우저 입력을 지정한 작품(`Higgsfield MCP: 사용 안 함`)은 이 절차의 대상이 아닙니다.

## MCP 경로 기록

작품의 `제작요청.md`에 있는 `Higgsfield MCP:` 줄이 작품의 경로를 유지합니다. 상태값은 `연결됨`, `로그인 필요`, `연결 안 됨`, `사용 안 함` 네 가지입니다.

- 현재 세션에 Higgsfield MCP 도구(`show_generations`, `generate_video`, `jobs_wait` 등)가 보이고 인증 오류가 없으면 제작 명령과 재개 명령마다 `--higgsfield-mcp`를 붙입니다. 제작 명령이 줄을 `연결됨`으로 기록하거나 `로그인 필요`·`연결 안 됨`을 `연결됨`으로 바꿉니다.
  ```
  node "<플러그인 폴더>/scripts/produce.mjs" "<작품 폴더>" --higgsfield-mcp
  ```
- 도구가 보이지 않거나 호출에서 인증 오류가 나면 줄을 `Higgsfield MCP: 로그인 필요`로 고치고 **`--higgsfield-mcp` 없이** 제작 명령을 다시 실행합니다. 결과가 `MCP 로그인` 단계이면 `student.next`를 그대로 안내합니다. 수강생은 터미널에서 `codex mcp login higgsfield`를 실행하고 새 Codex 세션에서 “이어서 만들어줘”라고 보냅니다. 서버 이름이 다르게 등록돼 로그인이 실패하면 `codex mcp list`에서 실제 이름을 확인해 안내합니다.
- 줄이 `사용 안 함` 이외의 값이거나 접수 기록에 `"provider": "mcp"` 행이 있으면, 플래그를 빠뜨린 실행이나 `--mcp`를 빠뜨린 선점도 MCP 작품의 경로와 생성 한도를 그대로 적용합니다.
- 사용자가 브라우저나 화면 입력을 직접 지정한 경우에만 줄을 `Higgsfield MCP: 사용 안 함`으로 적습니다. 이 값은 제작 명령이 바꾸지 않습니다.

## 단계별 처리

| 제작 명령의 stage | 담당 | 할 일 |
| --- | --- | --- |
| `영상 생성` (`historyCheck` 있음) | 에이전트 | 아래 [접수 이력 조회](#접수-이력-조회)로 컷마다 접수 여부를 확인하고 `receiptExpected`와 `historyCheck`를 합쳐 `job` 파일에 저장합니다. |
| `회차 준비` · `budget` | 수강생 | 에이전트가 `estimate_video_cost`로 미접수 컷의 예상 크레딧과 합계를 보여 주고 한도를 묻습니다. 받은 숫자를 `제작요청.md`에 `생성 한도: 40`처럼 적습니다. `40크레딧`, `1,200`처럼 적어도 숫자로 읽습니다. 한도 없이 유료 컷을 제출하지 않습니다. |
| `회차 준비` · `remaining` | 에이전트 | 아래 [컷 제출 절차](#컷-제출-절차)로 `generation.batch`에 안내된 컷을 한 번에 제출합니다. 남은 한도를 모두 썼으면 제작 명령이 수강생에게 늘릴 한도를 묻습니다. |
| `회차 준비` · `verify` | 에이전트 | 접수 이력 조회로 상태가 불명확한 컷을 대조해 `cuts`를 갱신합니다. 접수 여부를 확인할 수 없으면 다시 제출하지 말고 사용자에게 알립니다. |
| `회차 준비` · `wait`, `영상 수신`, `준비 상태 확인`, `수신 파일 확인` | 에이전트 | [결과 받기](#결과-받기)로 상태를 확인하고 MP4를 내려받습니다. |
| `접수 확인`, `제출 판본 대조` | 에이전트 | 접수 이력 조회로 `job` 파일의 컷 기록과 작업 ID를 현재 확인표의 컷 프롬프트와 대조해 같은 판본으로 다시 기록합니다. 판본이 다른 컷은 기록을 보존하고 사용자에게 알립니다. |
| `클립 대조`, `클립 편집`, `회차 대조`, `수신 파일 선택` 등 | 에이전트 | `skill: make-drama`입니다. 받은 파일을 작품 폴더에서 재생·대조·편집합니다. Higgsfield 화면은 쓰지 않습니다. |
| `MCP 로그인` | 수강생 | Codex는 터미널에서 `codex mcp login higgsfield`, Claude Code는 채팅의 `/mcp`에서 `plugin:ai-drama-kit:higgsfield`를 인증한 뒤 새 세션에서 “이어서 만들어줘”라고 보냅니다. |
| `MCP 경로 확인` | 수강생 | 기존 Short Drama 프로젝트 화면이 필요한 작품입니다. 브라우저로 이어갈지, 기존 자료를 보존한 채 Create Video에서 MCP로 만들지 답을 받습니다. 브라우저를 고르면 `Higgsfield MCP: 사용 안 함`을 적습니다. |

각 단계를 마치면 같은 제작 명령을 다시 실행합니다.

## 접수 이력 조회

중복 과금을 막는 단계입니다. 확인하지 못한 컷을 미접수로 적으면 같은 컷이 다시 제출됩니다.

1. 수업에서는 계정 전체 위젯 `show_generations`를 열지 않습니다. 확인한 Higgsfield 워크스페이스·작품·회차 폴더 ID를 `수업메모.md`에 남기고 `list_project_assets`에 `workspace_id`, `project_id`, `folder_id`, `output_kinds: ["video"]`, `source_types: ["job"]`를 전달합니다. 커서가 끝날 때까지 확인하고 `get_project_asset_prompt`로 배치 항목의 실제 프롬프트를 읽어 회차·컷·판본을 맞춥니다. 이미 기록한 작업 ID는 `jobs_wait`로 확인합니다. 새 수업 작품은 전용 프로젝트·회차 폴더를 연결하고 견적의 `params.folder_id`에 그 폴더를 넣어 같은 `quote_ref`로 제출합니다. 폴더 밖 과거 요청이나 아직 배치되지 않은 작업이 남았을 수 있으면 미접수로 기록하지 않고 해당 컷을 보류합니다.
   수업 이외에 사용자가 계정 전체 기록을 요청했으면 `show_generations`를 `type: "video"`, `only_completed: false`로 호출할 수 있습니다. 기본값은 생성 중인 작업을 제외합니다.
2. 작품 폴더 조회는 응답의 `has_more`가 끝날 때까지 반환된 `cursor`를 사용합니다. 계정 위젯은 `next_cursor`가 `null`이 될 때까지 사용합니다.
3. 각 생성의 실제 프롬프트를 확인표의 컷 프롬프트와 **정확히** 비교합니다. 일부만 같거나 비슷한 생성은 같은 컷으로 보지 않습니다.
4. `cuts`에 이렇게 적습니다.
   - 생성 중이거나 완료된 컷: `{ "cut": 1, "status": "submitted", "provider": "mcp", "requestId": "<id>" }`. 완료된 컷은 `"status": "ready"`로 적습니다.
   - `failed`·`nsfw`·`ip_detected`로 끝난 컷: `{ "cut": 2, "status": "failed", "provider": "mcp", "requestId": "<id>" }`처럼 그 상태를 그대로 적습니다. 이 행은 접수 증거가 아니며 같은 컷을 다시 선점할 수 있습니다.
   - 모든 페이지에 대응하는 생성이 없는 컷만 `{ "cut": 3, "status": "unsubmitted", "provider": "mcp" }`.
5. 조회가 실패하거나 끝 페이지까지 확인하지 못하면 미접수로 적지 말고 그 사실을 알립니다.
6. 조회 결과는 `job` 파일에 바로 기록하고, 같은 회차를 다시 조회하지 않습니다. 이후 상태는 기록한 작업 ID로 `jobs_wait`만 부릅니다.

`cuts`의 `provider`는 `studio`, `video`, `cli`, `kling`, `mcp` 중 하나입니다. MCP로 조회하거나 제출한 행은 항상 `mcp`로 적습니다.

## 컷 제출 절차

제작 명령의 `generation.batch`가 지금 제출할 수 있는 컷과 컷마다의 선점 명령(`claim`)·`duration`을 알려 줍니다. 앞 컷에 이어지지 않는 컷과, 앞 컷 결과 MP4를 이미 받은 종속 컷이 모두 들어 있습니다. 앞 컷 결과가 필요한 컷만 빠지고, 그 MP4를 받은 뒤 제작 명령을 다시 실행하면 다음 `batch`에 들어갑니다. 컷마다 1~6번을 마친 뒤 7번에서 함께 제출하고, 렌더링을 컷마다 기다리지 않습니다.

1. **입력 확인** · `node "<플러그인 폴더>/scripts/higgsfield-cut-input.mjs" "<작품 폴더>" <회차> <컷번호>`로 프롬프트와 참조 사진 목록을 읽습니다. 앞 컷에 이어지는 컷(`previousCut`이 숫자)은 앞 컷 결과 MP4를 먼저 받아 `clips/higgsfield/<두 자리 번호>.mp4`로 저장하고, 같은 명령 끝에 그 MP4와 이어 쓸 마지막 프레임 시각(초)을 붙입니다. 저장 전에는 제작 명령이 앞 컷 수신을 먼저 안내합니다.
   - `input.references`가 실제로 올릴 참조입니다. 여러 칸 설정 시트는 대표 큰 칸만 잘라 `images/영상참조/`에 저장한 파일이 들어 있고, 원본 시트는 그대로 남습니다(`input.sheetPanels`). 시트 전체를 직접 첨부하면 칸이 영상 화면에 박히므로 원본 시트를 올리지 않습니다. 자동으로 칸을 찾지 못하는 레이아웃은 `cast.json`·`art.json` 항목의 `image.panel`에 `{ "x": 0, "y": 0, "width": 0.72, "height": 0.7 }`처럼 0~1 비율로 적고, 자르지 않을 사진은 `false`로 적습니다.
   - 참조 확인은 `input.preview`(긴 변 768px 이하 모음) 한 장만 한 번 읽습니다. 원본 이미지를 직접 Read하지 않습니다.
   - `input.promptWarnings`가 있으면 연출 본문이 약 400자(영어 약 800자)를 넘은 것입니다. 감독이 콘티에서 이 컷의 행동 하나·카메라·첫 화면만 남기고 반복되는 동선·현장음과 외형 묘사를 덜어 다시 내보낸 뒤 진행합니다. 대사는 줄이지 않습니다.
   - 점·흉터 같은 인물 외형 특징은 기준 사진에 맡깁니다. 프롬프트에 크기나 강조를 덧붙이면 과장된 얼룩으로 나오므로 입력 확인이 멈춥니다.
2. **참조 업로드** · `input.uploads`에 `mediaId`가 있는 파일은 같은 바이트로 이미 올린 것이므로 그 ID를 다시 씁니다. 없는 파일만 참조 사진마다 `media_upload`(`filename` 또는 `files[]`)로 `upload_url`을 받고, 파일 바이트를 그 주소에 PUT합니다. 모든 PUT이 HTTP 200이면 `media_confirm`을 `type: "image"`와 `media_id` 또는 `media_ids`로 호출합니다. 확인한 ID는 `node "<플러그인 폴더>/scripts/higgsfield-mcp-cache.mjs" "<작품 폴더>" media <파일> <media_id>`로 저장합니다. 저장한 ID가 거부되면 다시 올리고 기록을 갱신합니다. 감독은 앞 영상의 화면·화자·대사를 재생으로 대조하고 실제 연결 프레임과 시각을 확인합니다. `input.previousFrame.use`가 `연결 대조 전용`이면 그 프레임은 올리지 않습니다. 시작 화면으로 채택했다면 모델의 해당 역할로 올립니다.
3. **모델과 화질 확인** · 기본 모델은 **Kling 4.0 Flash**(`kling_4_0_flash`, 720p, 3~20초)이고 `mode: "reference-to-video"`로 참조 사진을 `image_references` 역할로 넣습니다. 사용자가 다른 모델을 지정하면 제작요청.md에 `영상 모델: <이름>(<모델 ID>)`로 기록하고 그 모델을 씁니다. Kling 4.0 Flash에는 별도 오디오 스위치가 없으므로 대사가 있는 컷은 결과를 받은 뒤 대사가 실제로 들리는지 확인합니다. `medias[].role`과 화질 인자 이름은 모델마다 다르므로 `models_explore`(`action: "get"`, `model_id`)로 확인합니다. 한 번 확인한 값은 `higgsfield-mcp-cache.mjs "<작품 폴더>" model <모델 ID> '{"role":"image_references",...}'`로 `production/higgsfield/mcp-cache.json`에 저장하고, 다음 컷부터는 `show`로 읽어 `models_explore`를 다시 부르지 않습니다. `models_explore`의 `action: "list"`, `type: "video"`는 기본 모델과 용도별 모델을 보여 줍니다. 화질은 제작 명령의 `generation.resolution`(기본 720p)을 씁니다.
4. **견적** · `estimate_video_cost`를 `params`로 호출합니다. `params`에는 `model`, `prompt`(1번의 프롬프트), `medias`(`[{ "value": "<media_id>", "role": "<모델의 역할>" }]`, 참조 순서 유지), `duration`(콘티 컷 길이를 올림한 정수, 제작 명령의 `duration` 값), `aspect_ratio: "9:16"`, 화질 인자를 넣습니다. 응답의 크레딧과 `quote_ref`를 보관합니다.
5. **선점** · `generation.batch`의 해당 컷 선점 명령에서 `<견적 크레딧>`에 4번의 숫자를 넣어 실행합니다. 종속 컷은 `--previous "<앞 컷 MP4>" <앞 컷에서 이어 쓸 마지막 프레임 시각(초)>`가 붙어 있습니다.
   ```
   node "<플러그인 폴더>/scripts/higgsfield-generation.mjs" "<작품 폴더>" claim <컷번호> "<version>" "<projectUrl>" <견적 크레딧> --mcp
   ```
   선점 명령은 한 번에 하나씩 차례로 실행합니다(동시에 실행하면 기록 충돌로 거부됩니다). 앞서 선점한 컷의 견적은 바로 남은 한도에서 빠지므로, 이번 묶음의 견적 합계가 한도를 넘으면 넘는 컷부터 거부됩니다. 견적이 남은 한도를 넘거나 판본이 바뀌었으면 선점이 거부됩니다. 거부되면 제출하지 않습니다. 한도를 넘은 경우 이 컷의 견적과 남은 한도를 알리고 한도를 늘릴지 사용자에게 묻습니다. 사용자가 늘리면 `생성 한도`를 고친 뒤 다시 선점합니다.
6. **대조** · 선점 결과의 `input.prompt`가 견적의 `params.prompt`와 한 글자라도 다르거나 `input.references`의 순서·파일이 첨부와 다르면 그 견적으로 제출하지 않습니다. 반복 화자의 `input.voices`가 있으면 해당 음원이나 보이스 설정을 함께 넣습니다.
7. **제출** · 선점과 대조를 통과한 컷을 `generate_video_batch`의 `requests`에 `{ "index": <컷번호>, "params": { "ref": "<quote_ref>" } }`로 모아 **한 번만** 호출합니다(한 번에 12개까지, 넘으면 12개씩 나눠 호출). 컷이 하나면 `generate_video`를 `params: { "ref": "<quote_ref>" }`로 부릅니다. 견적한 요청 그대로 제출됩니다. 거부된 컷은 넣지 않습니다.
   - `use_unlim`은 넣지 않습니다. 응답이 `unlim_choice`를 돌려주면 아무것도 제출되지 않은 상태이니, 무료 생성과 크레딧 중 무엇을 쓸지 사용자에게 묻고 같은 `params`에 `use_unlim`을 붙여 다시 호출합니다.
   - 크레딧 부족이나 요금제 제한으로 거부되면 응답의 `Recovery:` 줄이 가리키는 `show_plans_and_credits`를 호출해 사용자에게 보여 주고 기다립니다.
   - 응답이 끊기거나 일부 항목만 작업 ID를 돌려주면 받은 ID는 8번대로 기록하고, 나머지 컷은 같은 요청을 다시 보내지 말고 [접수 이력 조회](#접수-이력-조회)부터 합니다. 실제 미접수가 확인된 경우에만 제작 명령이 알려 준 시도 ID를 그 컷의 `clearedClaim`에 적고 재개합니다.
8. **기록** · 반환된 작업 ID를 컷마다 즉시 `job` 파일의 `cuts`에 `{ "cut": <컷번호>, "status": "submitted", "provider": "mcp", "requestId": "<작업 ID>" }`로 적습니다(`index`가 컷 번호입니다).
9. **함께 기다리기** · 기록한 작업을 모두 [결과 받기](#결과-받기)의 `jobs_wait`에 한꺼번에 넘깁니다. 끝난 컷부터 MP4를 받아 `ready`로 고치고 제작 명령을 다시 실행합니다. 받은 클립이 앞 컷인 종속 컷은 이때 다음 `batch`로 안내되고, 나머지 작업은 계속 함께 기다립니다. 같은 인물의 목소리 연속성 검수는 앞뒤 컷을 모두 받은 뒤 하면 되므로 제출 순서를 바꾸지 않습니다.

실패한 작업(`failed`·`nsfw`·`ip_detected`)은 그 행의 `status`를 해당 값으로 고치고 제작 명령을 다시 실행합니다. 제작 명령이 같은 컷을 다시 안내하면 새 견적으로 1번부터 진행합니다. 실패한 시도의 예약 크레딧은 남은 한도에서 빠진 상태로 유지됩니다. 환불이 확인돼 한도를 늘릴지는 사용자에게 묻습니다.

## 결과 받기

1. `jobs_wait`에 `jobs: [{ "index": 0, "job_id": "<작업 ID>" }, …]`를 넘깁니다. `index`는 컷마다 정한 고정 번호이고, 한 번에 12개까지, `timeout_seconds`는 15 이하입니다. `all_terminal`이 `false`이면 `poll_after_seconds`만큼 기다렸다가 다시 부릅니다.
2. 완료된 작업의 결과 URL에서 MP4를 내려받아 `clips/higgsfield/01.mp4`처럼 두 자리 컷 번호로 저장하고 해당 행의 `status`를 `ready`로 바꿉니다. 제작 명령이 `supplementDir`를 주면 그 폴더에 저장합니다.
3. `failed`·`nsfw`·`ip_detected`로 끝난 작업은 그 상태와 `error` 문구를 행에 기록하고 사용자에게 알립니다.
4. 받은 클립의 화면 확인은 `node "<플러그인 폴더>/scripts/reference-image.mjs" tile "<작품 폴더>" clips/higgsfield/01.mp4`가 만든 타일 한 장(긴 변 768px 이하)을 한 번 읽습니다. 프레임을 여러 장 따로 읽지 않습니다. 동작 연결은 재생으로 확인합니다.
5. `show_generation_by_ids`는 완료된 결과를 사용자에게 보여 주는 화면용 도구입니다. 상태 확인에는 `jobs_wait`를 씁니다.

수업 4단계에서 Kling 4.0 Flash 개별 MP4를 모두 받으면 합본 전에 대사 컷마다 실제 발화를 직접 듣거나 오디오를 자동 전사합니다. `speechAudit.id`로 현재 회차·판본·수신 파일에 묶어 `clips/higgsfield/발화확인.json`에 `{"id":"<speechAudit.id>","cuts":[...]}` 형식으로 기록합니다. 행에는 `cut`, `file`, `method`(직접 청취 또는 자동 전사), `status`(발화 확인, 발화 없음, 미확인 중 하나), 실제 들은 `text`를 적습니다. 오디오 스트림이 빠졌거나 전체가 무음인 파일은 도구가 발화 없음으로 표시합니다. 전사나 청취가 불가능하면 상태를 미확인으로 기록하고 실제 원인과 사용자가 들어 볼 컷을 알립니다. 발화가 빠지거나 다르면 원 대사로 후시녹음할지 묻습니다. 자동 전사 일치는 5단계의 직접 청취나 화면·화자·연속성 검수를 대신하지 않습니다.

## 기준 사진

세션에 이미지 생성 도구(Codex 이미지 생성 도구)가 없고(Claude Code 포함) Higgsfield MCP가 연결돼 있으면 `참조 이미지` 단계의 프롬프트로 `generate_image`를 호출합니다. 이미지도 유료이므로 먼저 `estimate_image_cost`로 확인한 비용을 알립니다. 결과를 `images`에 표시된 경로에 PNG로 저장하고 `--session-images`를 붙여 제작 명령을 다시 실행합니다. 만든 사진은 원본을 직접 Read하지 말고 `node "<플러그인 폴더>/scripts/reference-image.mjs" preview "<작품 폴더>" images/<파일>...`이 만든 확인용 사본(여러 장이면 한 장 모음)을 한 번만 읽어 확인합니다.

## 수강생에게 보이는 답변

도구 호출과 기록은 에이전트가 맡습니다. 채팅에는 완료한 컷, 사용한 크레딧과 남은 한도를 쓰고, 마지막 줄을 `**다음에 할 일** · student.next의 행동`으로 마칩니다.
