// 사진·영상 프롬프트에 공통으로 적용하는 문장 규칙.
// 인물 외형 특징(점·흉터 등)에 크기나 강조를 덧붙이면 생성 모델이 큰 얼룩이나 과장된 자국으로 그린다.
export const featureWord = /흉터|주근깨|모반|반점|문신|(?:^|[\s(,])점(?=[이을은과도,.\s]|$)|\b(?:moles?|scars?|freckles?|birthmarks?|tattoos?|beauty marks?)\b/i;
export const emphasisWord = /크게|큰|커다란|뚜렷|선명|강조|눈에 띄|도드라|두드러|진하게|짙게|확대|\b(?:large|big|prominent|visible|noticeable|clearly|distinct|pronounced|striking|conspicuous|emphasi[sz]ed?|bold)\b/i;

// 외형 특징과 강조어가 같은 문장에 있으면 그 문장을 돌려준다.
export function exaggeratedFeature(text) {
  return String(text ?? '').split(/(?<=[.!?。;])\s+|\n|,\s*(?=[A-Za-z가-힣])/)
    .find(sentence => featureWord.test(sentence) && emphasisWord.test(sentence))?.trim();
}
