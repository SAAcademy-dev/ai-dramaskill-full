# 이미지 생성 모델

네 가지이며 `config`에서 고릅니다. 앵커와 파생 이미지를 따로 정할 수 있고, 한 장을 다시 뽑을 때는 `gen --model`로 임시로 바꿀 수 있습니다.
어댑터는 모두 `scripts/models.mjs`에 있고 인터페이스가 같습니다: `{text, negative, ratio, refs[파일 경로], seed}`를 주면 PNG 바이트를 돌려줍니다.

크기 세 가지(네 모델 공통, 모두 gpt-image-2의 크기 규칙을 만족하고 영상 모델 참고 이미지 조건의 교집합 안에 들어감):

| 비율 | 크기 | 쓰이는 곳 |
| --- | --- | --- |
| 2:3 | 1056×1584 | 정면 전신, 측면, 뒷모습 |
| 4:5 | 1152×1440 | 얼굴 클로즈업 |
| 1:1 | 1328×1328 | 세부 |

영상 모델 참고 이미지 조건의 교집합(H3 / Wan / Seedance): 한 변 300–5760픽셀, 가로세로비 0.4–2.5, 장당 ≤20MB. 검사 게이트가 이 기준으로 검사합니다.

## qwen — Qwen Image 2.1(자체 ComfyUI)

- 연결: `COMFY_URL`, 인증이 있으면 `COMFY_USER` / `COMFY_PASS`(Basic). 환경 변수에 두거나 `config --qwen-env-file <.env>`
- 워크플로: `UNETLoader`(`qwen_image_2.1_int8_convrot.safetensors`) → `ModelSamplingAuraFlow`(shift 3.1) →
  `KSampler`(euler / simple, 20스텝, cfg 2.5). `CLIPLoader`(`qwen3vl_8b_int8_convrot.safetensors`, type `qwen_image`),
  `VAELoader`(`qwen_image_2.1_vae_bf16.safetensors`), `EmptySD3LatentImage`로 크기 지정
- 앵커는 `CLIPTextEncode`로 텍스트 생성, 파생 이미지는 `TextEncodeQwenImageEditPlus`로 참고 이미지를 `image1..3`에 연결(최대 3장, 이 skill은 최대 2장 연결)
- 참고 이미지를 먼저 `POST /upload/image`, 그다음 `POST /prompt`, `/history/<id>`를 폴링, `/view`에서 이미지를 받음
- 서버의 모델 파일 이름이 다르면 `config.local.json`의 `models.qwen` 안 `unet` / `clip` / `vae`를 고칩니다
- 실측: 장당 25–50초, 크기 정확, 인물 일관성 좋음. 각도와 구도는 전적으로 프롬프트 첫 문장에 달림(`prompting.md` 참고)

## codex — codex 내장 이미지 생성(GPT)

- 로컬 `codex exec`를 호출하고 참고 이미지는 `-i`로, 프롬프트는 표준 입력으로 넘깁니다. 버전이 가장 높은 codex를 자동으로 찾으며 `--codex-bin`으로 지정할 수도 있습니다
- **API key는 필요 없지만 ChatGPT 구독 한도를 씁니다**: Plus는 약 25장이면 한도에 걸리고(`usage_limit_reached`) 몇 시간 뒤 풀립니다. 한 작품에 캐릭터가 많으면 모자라므로
  앵커나 한 장 보완에 쓰고, 대량 파생은 qwen / openai에 맡깁니다
- 내장 도구는 크기 인수를 받지 않아 비율을 프롬프트에 씁니다. 실측에서 2:3과 4:5를 정확히 지켰습니다
- 장당 80–160초. 로그인이 만료되면 401이 나오며 `codex logout && codex login`
- **투명 배경 PNG가 나옵니다**(이미지 뷰어에서는 흰 배경으로 보이지만 실제로는 투명한 검정). 저장하기 전에 자동으로 흰 배경을 깔고 기록에 메모를 남깁니다. 영상 모델이 투명 이미지의 배경을 어떻게 처리할지 알 수 없기 때문입니다
- 실측: 각도가 가장 정확하고(45°가 45°에 더 가까움) 세부 컷 재질이 가장 좋음

## openai — OpenAI Images API(GPT Image 2)

- key: `OPENAI_API_KEY`, 환경 변수에 두거나 `config --openai-env-file <.env>`. API 주소 기본값은 `https://api.openai.com/v1`,
  OpenAI 형식 호환 중계 서버는 `--openai-base-url`(또는 `.env`의 `OPENAI_BASE_URL`)
- 앵커는 `POST /images/generations`, 파생 이미지는 `POST /images/edits`(multipart, 참고 이미지는 `image[]`)
- 기본 `gpt-image-2`, `quality: high`. gpt-image-2는 크기가 자유롭고(양 변이 16의 배수, 총 픽셀 655,360–8,294,400),
  참고 이미지는 항상 고충실도라 `input_fidelity`를 받지 않습니다. 네거티브 인수가 없어서 네거티브는 프롬프트 끝의 `Avoid: …`로 붙입니다
- `gpt-image-1` 계열로 바꾸면 `input_fidelity=high`를 보내지만, 이들은 1024×1024 / 1024×1536 / 1536×1024만 지원해서
  이 skill의 크기는 API에서 거부됩니다. gpt-image-2만 쓰세요
- **로컬 가짜 서버로 요청 형식만 검증했고 실제 key로는 돌려 보지 않았습니다.** 처음 쓸 때는 앵커 한 장부터 뽑아 확인하세요

## custom:<이름> — 사용자 명령

```bash
node scripts/character-refs.mjs config --custom 'mine=mytool --prompt-file {prompt_file} --neg-file {negative_file} --ref {refs} --size {width}x{height} --out {out}'
node scripts/character-refs.mjs config --model custom:mine
```

자리표시자(모두 자동으로 따옴표 처리, 모르는 것은 그대로 둠):

| 자리표시자 | 값 |
| --- | --- |
| `{prompt}` / `{negative}` | 프롬프트 / 네거티브 본문. Windows 명령줄은 줄바꿈을 공백으로 접으므로, 줄바꿈을 지켜야 하면 아래 파일 자리표시자를 씀 |
| `{prompt_file}` / `{negative_file}` | 미리 써 둔 텍스트 파일 경로(긴 프롬프트는 이쪽이 더 안정적) |
| `{refs}` | 참고 이미지 경로, 공백으로 구분. 앵커처럼 참고 이미지가 없으면 비어 있음 |
| `{ref1}` `{ref2}` `{ref3}` | 참고 이미지 한 장씩, 없으면 빈 문자열 |
| `{out}` | 명령이 PNG를 반드시 여기에 써야 함 |
| `{width}` `{height}` `{ratio}` | 크기와 비율 |
| `{seed}` | 시드 |

같은 템플릿이 참고 이미지가 있는 경우와 없는 경우(앵커)를 모두 처리해야 합니다. 명령이 끝난 뒤 `{out}`이 없으면 실패로 보고, 오류에 stderr 앞 300자를 붙입니다.

## 모델 바꾸기

일관성은 같은 앵커에서 나오지 같은 모델에서 나오지 않습니다. 실측 조합(沈知微, 조합마다 시드 1개):

| 앵커 | 파생 | 결과 |
| --- | --- | --- |
| Qwen | GPT | 7/7 한 번에 모두 맞음, 세부 컷이 가장 좋음 |
| GPT | Qwen | 쓸 만함, Qwen이 GPT 앵커의 디자인을 그대로 따라감(칠부 소매까지 그대로) |
| Qwen | Qwen + GPT 섞어 쓰기 | 자연스럽게 이어지고, 세부 컷끼리 밝기가 약간 다름 |

권장: 파생은 기본 qwen(빠르고 한도를 안 씀), 잘 안 나온 한 장은 `gen <뷰> --model codex`로 다시 뽑기.
