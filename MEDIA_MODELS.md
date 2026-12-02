# 이미지·영상 모델 선택 안내

사용할 이미지 모델과 영상 모델을 각각 고르세요. 같은 서비스를 써도 되고, 이미 준비한 참조 이미지나 클립이 있으면 재사용할 수 있습니다. 모르는 항목은 비워 두고 [공용 프롬프트](WORKFLOW.md#복사해서-쓰는-프롬프트)를 보내면 대본과 장면 자료부터 준비합니다.

## 이미지 만들기

| 환경 | 선택할 모델 | 사용 방법 |
| --- | --- | --- |
| Codex 이미지 생성 | 세션에 연결된 이미지 생성 모델 | 이미지 생성 도구가 보이면 채팅에서 바로 요청합니다. 인물당 기준 이미지 한 장과 필요한 장소·소품 이미지를 파일로 저장합니다. |
| Higgsfield | Soul, Nano Banana 2 또는 Pro | 웹에서 프롬프트를 붙여넣거나, 공식 CLI를 연결해 Codex·Claude Code에서 요청합니다. Soul은 인물, Nano Banana는 인물·장소·소품 생성과 이미지 편집에 쓸 수 있습니다. [공식 CLI 안내](https://higgsfield.ai/creator-hub/help-center/integrations/how-do-i-access-higgsfield-via-cli) |
| Google Flow | 화면에 표시되는 Nano Banana 계열 | Flow에서 이미지 제작을 선택해 프롬프트를 붙여넣습니다. 이후 Flow 작업에 이미지를 재사용하거나 PNG를 내려받아 다른 영상 서비스에 첨부합니다. [Flow 모델 안내](https://support.google.com/flow/answer/16352836?hl=ko) |
| fal.ai | Nano Banana 계열 등 계정에서 이용 가능한 이미지 모델 | `genmedia` CLI나 fal API를 연결합니다. 모델을 지정한 경우 CLI에서 모델을 조회하고 입력 형식을 확인합니다. [fal CLI 안내](https://fal.ai/learn/devs/genmedia-cli-guide) |

## 장면 영상 만들기

| 환경 | 선택할 모델 | 장면과 참조 이미지 |
| --- | --- | --- |
| Higgsfield | Seedance 2.0 Mini, Seedance 2.5, Kling 3.0 Omni, Kling 4.0 Flash 등 | 인물과 장소를 여러 이미지로 참조할 수 있는 모드를 고릅니다. Kling 3.0 Omni는 3~15초, Kling 4.0 Flash는 720p에서 3~20초입니다. 대사가 있는 장면에는 오디오가 켜져 있는지 확인합니다. [Kling 3.0 Omni](https://open.higgsfield.ai/models/kling-video/o3/image-reference/api-reference) · [Kling 4.0 Flash](https://open.higgsfield.ai/models/kling-video/v4.0-flash/reference-to-video/playground) |
| Google Flow | Veo 3.1 Lite, Gemini Omni Flash 1.2 | Veo Lite의 텍스트·프레임 입력은 4·6·8초, 여러 참조 이미지 기능은 8초입니다. Omni Flash는 계정에 표시되는 모드와 길이를 확인합니다. Flow에서 생성한 클립을 내려받아 합본에 사용합니다. [Flow 기능과 모드](https://support.google.com/flow/answer/16352836?hl=ko) |
| fal.ai | Seedance 2.0 Mini 또는 Seedance 2.5 등 | Mini의 참조 영상 생성 모드는 4~15초, 480p·720p입니다. 2.5의 참조 영상 생성 모드는 4~30초입니다. 두 모델 모두 참조 이미지, 세로 화면, 오디오 생성을 지원합니다. [Mini API](https://fal.ai/models/bytedance/seedance-2.0/mini/reference-to-video/api) · [2.5 API](https://fal.ai/models/bytedance/seedance-2.5/us/reference-to-video/api) |

예를 들어 **6·14·15·11·8초**로 구성한 1화는 Seedance Mini나 Kling 3.0 Omni의 길이 범위에 들어갑니다. Flow Veo Lite를 선택하면 긴 장면의 분할 지점을 대사와 동작에 맞춰 정합니다. 참조 영상과 동작·편집을 유지하면서 얼굴만 바꾸려면, 해당 서비스에서 원본 영상 입력과 인물 변경을 지원하는 편집 모드를 확인합니다.

## Codex·Claude Code에 연결하기

- **Higgsfield** — 공식 안내에 따라 CLI를 설치하고 `higgsfield auth login`으로 로그인합니다. 웹과 동일 계정의 크레딧을 쓰며, 웹 전용 무료·무제한 혜택은 CLI에 적용되지 않습니다. `higgsfield generate cost`로 생성 전에 차감량을 확인할 수 있습니다. [설치 및 비용 조회](https://higgsfield.ai/blog/higgsfield-cli)
- **Google Flow** — Flow 웹에서 프로젝트를 열어 생성합니다. 이 저장소에서는 Flow 로그인이나 웹 구독 크레딧을 자동 연결하지 않습니다. Google API로 자동화할 때는 별도 프로젝트와 인증·과금이 필요한지 확인합니다. [Flow 크레딧](https://support.google.com/flow/answer/16526234?hl=ko) · [Google Cloud Veo API](https://docs.cloud.google.com/gemini-enterprise-agent-platform/models/video/generate-videos-from-an-image)
- **fal.ai** — 환경 변수 `FAL_KEY`를 설정하고 `genmedia`를 사용합니다. `genmedia models`와 `genmedia schema`로 모델과 입력을 확인합니다. 영상은 `genmedia run --async`로 요청하고 요청 ID를 기록한 뒤 `genmedia status`에서 결과를 받습니다. Seedance API에는 이미지 목록 순서대로 `@Image1`, `@Image2`처럼 표기합니다. [CLI 안내](https://fal.ai/learn/devs/genmedia-cli-guide) · [작업 대기열](https://fal.ai/docs/documentation/model-apis/inference/queue)

직접 선택할 때는 같은 해상도의 **생성당 크레딧이나 초당 단가**, **한 번에 만들 수 있는 길이**, **인물·장소 참조와 오디오 지원**을 확인하세요. 한국어 대사와 화자 구분은 실제로 생성한 클립에서 검토합니다.

## 받은 영상을 MP4 한 파일로 합치기

FFmpeg와 ffprobe가 PATH에 있으면 아래처럼 실행합니다. 입력 경로는 원하는 재생 순서대로 적습니다. 합본 명령은 첫 클립의 화면 크기에 맞추고, 소리 없는 클립에는 무음을 채웁니다.

```bash
node scripts/join-clips.mjs "output/episode-01.mp4" "output/clips/01.mp4" "output/clips/02.mp4"
```
