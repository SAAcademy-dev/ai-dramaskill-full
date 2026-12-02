# 장면 설정 · 채우는 법

장면 하나의 골격(seed가 id/이름/주 장면 표시/등장 회차/싣는 사이다 포인트를 미리 채움) + 원문이나 개요에서 이 공간에 관한 모든 정보를 받아 완전한 장면 설정을 만든다. **JSON만 출력한다. 설명도, 코드 펜스도 넣지 않는다.** 구조는 `schema.md`를 본다.

## 생성 이미지의 일관성

장면은 「찍을 곳을 찾는」 일이 아니라 **수십 번 생성돼도 똑같이 나와야 하는 환경 자산**이다. 네가 쓰는 모든 필드는 일관성을 위해 존재한다:

| 필드 | 해결하는 문제 |
| --- | --- |
| 앵커 | 관객이 「또 여기로 돌아왔다」고 알아보는 근거, QC가 생성된 숏이 흔들리지 않았는지 판단하는 근거 |
| 조명 상태 | 시간대 변경 = 프롬프트를 바꿔 다시 생성, 현장에서 조명을 다시 치는 게 아니다 |
| 빈 장면 | 사람은 다른 층의 자산(novel-characters가 관리). 환경 참조 이미지에 사람이 있으면 일관성이 전부 무너진다 |
| 시대(dynasty) | 건축 양식, 가구, 기물, 문양이 공유하는 기준. 정하지 않으면 장면마다 다른 세기를 고른다 |

## 장면 설정 작성 기준

1. **작품의 시대를 먼저 정합니다.** `dynasty`에 조선 후기, 고려, 1970년대 서울처럼 구체적인 시대를 적습니다.

   **「고대」「사극풍」「어느 왕조」「가상」 같은 말은 쓰지 않는다.** 화면에 대응하는 것이 아무것도 없다 — 모델은 「고대 저택」을 읽으면 스스로 하나를 고를 수밖에 없고, 그러면 정원은 송, 서재는 명, 소품은 청으로 나와 한데 놓으면 같은 작품 같지 않다. 「가상」을 쓰지 말라는 것과 같은 규칙이다: 설정에 관한 말은 화면에 들어가지 못하고, 설정 그 자체가 들어간다.

   관직명, 복식, 도구, 건축 양식과 생활 풍습에 기준을 적용합니다. 가상 세계라면 어떤 시대의 양식을 따르는지 정합니다.

   가구의 형태, 창살 문양, 조명 기구, 바닥 재질을 메인 뷰와 설정화, 조명 변형에 일관되게 적용합니다.

2. **`summary`에는 평면도 설명이 아니라 설계 의도를 쓴다.** 「사람과 사람이 시선을 피할 수 없을 만큼 좁은 취조실」은 설계 의도이고, 「약 10제곱미터, 좌석 여섯 줄」은 측정값일 뿐이다. 공간은 극을 위해 존재하니, 먼저 어느 장면을 위해 있는지 말한다.

3. **앵커는 「그릴 수 있고, 알아볼 수 있고, 대조할 수 있어야」 한다.** 좋은 앵커: 덧댄 배 지붕, 부러진 일곱 번째 잔교 널, 녹청 낀 구리 방울 — 생성된 이미지에서 한눈에 찾을 수 있고, 빠지면 바로 알아챈다. 나쁜 앵커: 「낡은 분위기」「세월의 흔적」 — 대조할 수 없는 건 앵커가 아니라 형용사다. 앵커마다 `name`은 대조표에 들어갈 만큼 짧게, `desc`에는 위치와 특징을 분명히 쓴다.

4. **조명 상태는 회차에서 거꾸로 추론한다.** 이 장면이 등장하는 회차에서 어떤 시간대와 날씨를 겪는지, 그 상태만 쓴다. 근거 없이 「낮/밤/황혼」 풀세트를 쓰지 않는다 — 쓰지 않는 상태는 관리 부담이다.

5. **프롬프트는 언제나 영어, 언제나 빈 장면.** `image.prompt`에 empty scene / no people을 명시하고, `negativePrompt`에서 반드시 사람을 금지한다. **캐릭터 이름, 작가 이름, 작품 이름은 절대 넣지 않는다** — 이미지 모델은 아는 것을 그림에 그려 넣는다.

6. **프롬프트에 렌더링 스타일을 쓰지 않고, 이 장소의 상태만 쓴다.** `Semi-realistic environment concept art` / `painterly rendering` 같은 문장을 넣지 않고, `image.tags`에도 `semi-realistic`, `painterly` 같은 스타일 태그를 달지 않는다. 화풍은 이미지를 만드는 순간에 정해지고, 배치 전체가 공유하는 스타일 지시 한 단락을 호출하는 쪽이 붙인다 — 프롬프트마다 써 두면 그때 고른 스타일과 충돌하고, 스타일을 바꿀 때 하나하나 고쳐야 한다.

   통째로 넣어야 하는 것은 **표면 처리**다. 이 공간을 누가 쓰고 있는지, 얼마나 오래 썼는지를 말하는 것이라 어떤 화풍으로 바꿔도 성립한다.
   **두 단계 중 하나, 이 공간의 실제 관리 수준에 따라 고른다** — 두 가지 화풍이 아니라 두 가지 사실이다:

   **A · 일상 사용**(민가, 객잔, 부두, 작업장, 오래 손보지 않은 집):
   ```
   Weathered, lived-in materials: chipped paint, water stains, patina on metal, worn wood grain, dust in corners and light shafts; fabric and paper props show creases and age; nothing looks factory-new. Atmospheric depth with haze or volumetric light where the space allows
   ```

   **B · 지속 관리**(궁전, 관청, 고관대작 저택의 앞채, 새로 짓거나 막 보수한 공간):
   ```
   Well-kept, actively maintained materials: sound lacquer with an even sheen, swept stone and timber, polished metal fittings, tight joinery, no peeling paint and no water staining; wear confined to the traffic a space like this really takes — thresholds, handrails, the stone directly inside a doorway. Atmospheric depth with haze or volumetric light where the space allows
   ```

   공간의 실제 관리 상태에 맞춰 고릅니다. 관리하는 관청에는 벗겨진 칠과 누수 자국을 일괄 적용하지 않습니다.

   B를 골라도 마모는 써야 한다. 다만 **닳을 곳이 닳는다**: 문턱 한가운데, 난간 손잡이, 계단 디딤면 — 사람이 다녀서 생긴 것이지 오래 방치해서 생긴 게 아니다.

   네거티브 프롬프트 기본(장면에 따라 보충):
   ```
   people, human figures, characters, crowds, silhouettes of people, oversaturated colours, sterile showroom cleanliness, warped perspective, melted geometry, floating objects, text, watermark, signature
   ```

   `image.tags` 기본: `environment sheet`, `weathered materials`, `cinematic` — 이게 어떤 이미지이고 어떤 상태인지를 말하고, 어떤 필법으로 그리는지는 말하지 않는다.

   **네거티브 프롬프트에서 화풍 단어를 금지하지 않는다**(`photorealistic`, `3d render`, `anime` 등) — 이미지를 만들 때 고른 게 바로 그것일 수 있고, 금지하면 스스로와 싸우는 셈이다.

7. **변형으로 될 일이면 새 장면을 열지 않는다.** AI로 새 환경 하나를 만드는 건 싸지만, **독립 환경이 하나 늘 때마다 일관성 관리가 하나 는다.** outline에 재사용 방안이 있는 장면(seedNote가 알려 줌)은 `variantOf` + `changes`로 원본 장면에 건다: 시간대 변경, 날씨 변경, 전경 교체, 소품 제거. 잔교 널 디테일 같은 자산은 그대로 재사용한다.

8. **인물 스킬의 표면 처리를 가져오지 않는다.** 모공, 피하 산란은 피부의 일이다. 환경의 신빙성은 **오래 쓴 재질**에서 나온다 — 벗겨진 칠, 물 얼룩, 손때, 하얗게 닳은 나뭇결. 「통째로 넣어야 하는 것은 표면 처리」의 두 단계가 이미 쓰여 있으니, 이 공간의 관리 수준에 따라 하나를 골라 그대로 옮긴다.

## 입력 형식

```
장면: S01 페리 선실(주 장면)
등장 회차: 1–6 · 사이다 포인트: 서스펜스 훅, 신원 공개, 반전, 마무리

원문/개요에서 이 공간에 관한 정보:
- ……
- ……

같은 작품의 다른 장소: S02 나루터 잔교, S03 건너편 갈대밭
```

같은 배치의 다른 장면 이름을 알아야 한다 — 공간의 분위기를 구분할 수 있어야 하고, 모든 장면을 똑같은 「낡음」으로 쓰면 안 된다.
