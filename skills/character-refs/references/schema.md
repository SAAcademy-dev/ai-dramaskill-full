# asset.json

캐릭터 하나에 파일 하나, `<출력 폴더>/<캐릭터이름>/asset.json`에 두며 이미지 경로는 모두 이 파일 기준입니다. **스크립트가 읽고 쓰므로 `views`는 손으로 고치지 마세요.**
설명을 고치려면 intake를 고쳐 다시 `new`(새 에셋)하거나, `layers` / 의상 안의 텍스트를 직접 고칩니다. 고치면 옛 텍스트로 뽑은 이미지가 모두 만료로 표시됩니다.

```jsonc
{
  "name": "아린",                     // 파일 이름, 식별자, 리포트에만 쓰고 프롬프트에는 넣지 않음
  "source": "예시 · 자갈치 시장",      // 생략 가능
  "lang": "ko",                       // 확인표와 리포트의 언어. 이 필드가 없으면 ko
  "ui": { … },                        // 내장 언어가 아닐 때만: 직접 번역한 화면 문구
  "layers": {                         // 캐릭터 레이어: 의상을 바꿔도 변하지 않는 것
    "identity": { "age": 17, "gender": "female", "en": "…", "text": "…", "source": "stated" },
    "face":  { "en": "…", "text": "…", "source": "stated" },   // en은 프롬프트에, text는 사람이 읽음(옛 에셋의 zh도 인식)
    "hair":  { … },
    "build": { … },                   // 생략 가능
    "skin":  { … },                   // 생략 가능, 생략하면 나이에 맞춰 채움
    "backCue": { … }                  // 생략 가능, 생략하면 머리 모양과 의상으로 조합
  },
  "outfits": {                        // 의상 레이어. v1은 default뿐
    "default": {
      "label": "평상복 · 가게 일",
      "top":    { "en": "…", "text": "…", "source": "stated" },
      "bottom": { … },
      "details": [ { "slot": "hair", "en": "…", "text": "…", "source": "stated" }, … ],
      "overrides": {},                // 이 의상에서 바꿀 캐릭터 레이어. 예: 머리 모양 변경 { "hair": { … } }
      "look": { "id": "anime", "label": { "ko": "애니메이션", "zh": "动漫", "en": "Anime", "ja": "アニメ" }, "medium": "drawn",
                "style": "…", "clean": "…", "neg": "…" },   // 화풍 스냅숏. medium: photo 사진 / drawn 그린 그림
      "upgrades": [ { "tier": 2, "reason": "3화에 얼굴 클로즈업 있음", "at": "…" } ],
      "views": {
        "front-full": {
          "current": 2,               // 현재 유효한 버전
          "versions": [ { … v1 … }, { … v2 … } ]   // 다시 뽑으면 추가만 하고 지우지 않음
        }
      }
    }
  }
}
```

## 버전 하나

```jsonc
{
  "v": 1,
  "id": "아린/default/front-full/v1",          // 식별자: 캐릭터/의상/뷰/버전
  "file": "default/front-full.v1.png",
  "sha256": "…",                               // 식별자를 써 넣은 뒤의 파일 해시
  "model": "qwen",                             // 이 이미지에 쓴 모델. 한 세트 안에서 섞어 쓰면 알려 주기만 함
  "seed": 1980929016,
  "prompt": "…", "negative": "…",              // 실제로 보낸 프롬프트
  "refs": [ { "view": "front-full", "v": 1, "sha256": "…" } ],   // 실제로 참고한 이미지
  "notes": [],                                 // 예: 「face-front이(가) 없거나 만료되어 이 이미지는 앵커만 참고함」
  "layersHash": "…",                           // 생성 당시의 텍스트 설명 지문
  "lookHash": "…",                             // 생성 당시의 화풍 스냅숏 지문
  "gates": [ { "id": "size", "label": "…", "ok": true, "detail": "1056×1584" }, … ],
  "createdAt": "…",
  "confirmed": true, "confirmedAt": "…"        // 앵커에만: false 확인 대기 / true 확인됨 / "auto" 확인 안 함 설정
}
```

같은 식별자, 모델, 참고 이미지가 PNG의 iTXt 필드(`shuohao:id`, `shuohao:model`, `shuohao:refs`)에도 들어갑니다. iTXt는 UTF-8이라 한글 캐릭터 이름도 그대로 들어갑니다.

## 뷰

| id | 단계 | 비율 | 참고 이미지 |
| --- | --- | --- | --- |
| `front-full` | 1(앵커) | 2:3 | 없음 |
| `face-front` | 2 | 4:5 | 앵커 |
| `side-full` | 2 | 2:3 | 앵커 |
| `back-full` | 2 | 2:3 | 앵커 |
| `detail-hair` / `detail-neck` | 3 | 1:1 | 앵커 + 얼굴 클로즈업 |
| `detail-sleeve` / `detail-feet` | 3 | 1:1 | 앵커 |
| `detail-<id>`(사용자) | 3 | 1:1 | `part`가 hair / neck이면 앵커 + 얼굴 클로즈업, 나머지는 앵커만. 「미검증」 표시 |
| `face-45` | 4 | 4:5 | 앵커 |

## 만료

이미지의 현재 버전이 다음 중 하나라도 해당하면 만료입니다(`check`가 exit 1, 리포트에 빨간 테두리).

- 텍스트 설명 지문이 바뀜: 사람 자체의 설명(신원, 나이, 성별, 얼굴, 머리, 체형, 피부, 상하의, 뒷모습)을 고치면 → 전부 만료.
  어떤 세부 하나를 고치면 → 그 세부 컷만 만료. 세부를 더하거나 빼면 → 다른 이미지에는 영향 없음
- 화풍 스냅숏이 바뀜
- 참고한 이미지의 버전이 바뀜(앵커를 다시 뽑으면 → 나머지 전부 만료, 얼굴 클로즈업을 다시 뽑으면 → 그것을 참고한 세부 컷 만료)

표시만 하고 지우지 않습니다. 그 한 장을 다시 뽑으면 됩니다. 앵커를 다시 뽑으면 다시 확인해야 합니다.
