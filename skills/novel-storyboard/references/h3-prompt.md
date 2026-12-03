# H3 영상 프롬프트 작성

세그먼트마다 `h3Prompt` 하나를 작성합니다. 컷 본문의 작성 기준은 [숏 본문](shot-writing.md)에 있습니다.

## 언어와 구조

기본값 `promptLang: 'en'`은 정렬 문장, 필드 이름, 숏 본문을 영어로 작성합니다. `ko`를 지정하면 같은 구조를 한국어로 작성합니다. 대사와 가사, 화면에 실제로 나오는 글자는 원래 언어를 유지합니다.

첫 줄에는 키프레임 정렬 문장을 씁니다. 첫 키프레임은 0.00초에, 나머지는 각 컷의 시작 시점에 맞춥니다. 이후 각 숏을 한 줄에 하나씩 적습니다. 두 번째 숏부터 시작 시점은 앞선 컷의 길이를 더해 계산합니다. 컷 길이를 수정하면 정렬 문장과 컷 시점을 함께 수정합니다.

```text
How the reference pictures align with the target video — Picture 1 (from Shot 1) aligns with the 0.00-second mark of the target video; Picture 2 (from Shot 2) aligns with the 3.00-second mark of the target video.

integrated_multimodal_description:
[Shot 1] In <Picture 1>, a young woman runs toward the pier. A tracking shot follows her from behind.
[Shot 2] At 00:03.000, the camera cuts to <Picture 2>. In a static shot, an old ferryman (S1, a gravelly, unhurried voice) calls out <d>[Korean] 배 탑니다!</d>

overall_soundscape: Footsteps on wet planks and water lapping against the hull.

non_diegetic_music: N/A
```

컷이 하나인 영어 프롬프트의 첫 줄은 다음과 같습니다.

```text
For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.
```

한국어 정렬 문장은 `참조 그림과 타깃 영상의 정렬 — `로 시작합니다. 항목은 `그림 k(숏 k)는 타깃 영상의 X.XX초 지점에 정렬` 형식이며 `; `로 구분합니다. 단일 컷은 `타깃 영상의 0.00초 지점에서 그림 1(숏 1)을 완전히 참조한다.`로 시작합니다. 필드 이름은 `통합 시청각 묘사:`, `전체 사운드스케이프:`, `비디제틱 음악:`입니다. 두 번째 숏부터 `[숏 k] 00:0X.XXX에,`로 시작합니다.

## 화자와 사운드

- 카메라 무빙은 해당 숏의 줄에 씁니다. 영어와 한국어 표현은 [스키마의 어휘표](schema.md)를 따릅니다.
- 한국어 대사는 문장부호까지 유지해 `<d>[Korean] …</d>`에 넣습니다. 인물의 역할, 나이대, 목소리, 말 빠르기는 대사 밖에 씁니다. 같은 세그먼트에서 화자 번호 `(S1)`, `(S2)`를 재사용하고, 함께 말하면 `(S1,S2)`로 표시합니다.
- 보이스오버는 인물이 입을 다문 상태임을 함께 설명합니다. 간판이나 쪽지의 문구는 영어 큰따옴표 안에 원문을 넣습니다.
- 한국어 대사가 있는 구간을 내보내면 속도를 따로 지정하지 않은 대사에 기본 1.1배 연기 지시가 한 번 붙습니다. 작품별 속도를 지정하려면 대본의 `params.charsPerSecond`를 쓰고, 반전을 맺는 한마디처럼 별도 호흡이 필요한 대사는 숏의 연기 지시에 직접 적습니다.
- 대사, 노래, 극 중 음악은 해당 숏 줄에 둡니다. 발소리와 환경음은 `overall_soundscape`에, 관객만 듣는 음악은 `non_diegetic_music`에 둡니다. 배경음악이 없으면 영어는 `N/A`, 한국어는 `없음`을 씁니다.
