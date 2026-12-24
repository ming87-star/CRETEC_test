/* 채팅 AI 에 부탁하기 — 복사 · 붙여넣기 방식
 *
 * API 키도 로그인도 없는 화면(공용 주소)에서 AI 를 쓰는 길이다. 사람이 부탁 문구와
 * 이미지를 복사해 쓰던 채팅 AI 에 붙여 넣고, 나온 답을 이 화면에 다시 붙여 넣는다.
 *
 * 무엇을 묻고 답을 어떻게 믿을지는 plan.js 와 똑같다. 여기는 셋만 더 한다.
 *   1. 채팅창에 맞게 문구를 다듬는다 — 답을 코드 블록 하나로 받아야 복사하기 쉽다.
 *   2. 왕복 횟수를 줄인다 — 가격표 읽기와 웹에서 특징 찾기를 한 번에 부탁한다.
 *   3. 붙여 넣은 글이 엉뚱한 것(부탁 문구, 다른 단계의 답, 끊긴 답)이면 무엇이 잘못됐는지 말한다.
 *
 * 순수 함수만 있다. 화면은 web/chatask.js.
 */

import {
  buildExtractPrompt, parseExtract, buildPlanPrompt, parsePlan, buildReferencePrompt, parseReference,
  buildManualSearchPrompt, readSearchAnswer, parseJsonLoose
} from './plan.js';

/* 부탁 문구를 답 칸에 그대로 붙여 넣는 일이 잦다. 이 줄로 알아본다. */
const MARK = '[답 보내는 법 — 상세페이지 생성기에 붙여 넣을 답]';

const forChat = (prompt) => `${prompt}

${MARK}
- 답 전체를 \`\`\`json 코드 블록 하나에 넣는다. 코드 블록 밖에는 아무것도 쓰지 않는다.
- JSON 안에 주석, 인용 표시([1] 같은 것), 링크 꾸밈을 넣지 않는다. 길어도 중간에 줄이거나 끊지 않는다.`;

/* ---------------- 부탁 문구 ---------------- */

/* 가격표 읽기 + (인쇄된 특징이 없으면) 웹에서 특징 찾기 */
export function buildChatExtractPrompt({ brand, name, code, pick, series, web = true }) {
  const base = `${buildExtractPrompt({ brand, name, code, pick, series, tiled: false })}

[이미지가 두 장이면]
한 페이지를 위아래로 나눈 것이다. 겹치는 부분이 있으니 같은 행을 두 번 읽지 않는다. 아래 장에 표 머리글이 없으면 위 장의 머리글을 쓴다.`;
  if (!web) return forChat(base);
  return forChat(`${base}

[인쇄된 특징이 하나도 없을 때만 — 웹 검색]
위에서 features 가 빈 배열이면, 이어서 웹을 검색해 ${series ? '이 시리즈 공통' : '찾은 모델'}의 특징을 web 에 적는다. 인쇄된 특징이 있으면 검색하지 않고 web 은 [] 로 둔다.
- 제조사나 공식 유통사 페이지에 적힌 것만. 모델명이 정확히 같은 제품만 쓴다. 10개 이내, 한 항목에 한 가지씩 자연스러운 한국어 한 문장으로.
- 항목마다 근거가 된 페이지 주소(https://…)를 sources 에 적는다. 주소를 지어내지 않는다. 주소가 없으면 그 항목은 뺀다.
- 가격, 할인, 판매처는 적지 않는다. 순위, 시험 · 인증 결과, 수명 주장은 공식 출처가 그 말을 직접 할 때만 적는다.
- 웹에서 찾은 값을 specs 나 features 에 섞지 않는다. 웹 검색을 할 수 없으면 web 은 [] 로 두고 notes 에 적는다.
답 JSON 에 "web" 을 하나 더 넣는다: "web": [{"text": "특징 한 문장", "sources": ["https://..."]}]`);
}

export const buildChatSearchPrompt = (o) => forChat(buildManualSearchPrompt(o));

export const buildChatPlanPrompt = (product, facts, blueprint) =>
  forChat(`${buildPlanPrompt(product, facts, blueprint)}

웹 검색은 하지 않는다. 이 글 앞에 나눈 대화가 있어도 거기 나온 내용은 쓰지 않는다. 근거는 위 사실 목록이 전부다.`);

/* 긴 캡처를 세로로 잘라 왼쪽에서 오른쪽으로 늘어놓은 "모음판"을 보고 구성을 읽게 한다 */
export const buildChatReferencePrompt = () => forChat(`${buildReferencePrompt({ part: 1, parts: 1 })}

[첨부 이미지 보는 법]
- 아주 긴 상세페이지 한 장을 세로로 잘라, 왼쪽 열부터 오른쪽 열로 늘어놓은 모음판이다. 1열 맨 아래 다음은 2열 맨 위로 이어진다. 모음판이 여러 장이면 열 번호가 이어진다.
- 열 위의 숫자는 순서 표시일 뿐 페이지 내용이 아니다.
- 열이 바뀌는 곳에서 잘린 섹션은 하나로 센다. continues 는 모두 false 로 적는다.`);

/* ---------------- 답 읽기 ---------------- */

const KIND_NAME = {
  extract: '가격표 읽기', search: '웹에서 특징 찾기', plan: '기획', reference: '레퍼런스 구성 읽기'
};
const KIND_WHERE = {
  extract: '1단계 "가격표에서 읽은 사양 · 특징"', search: '1단계 "웹에서 찾은 특징"',
  plan: '2단계 "채팅 AI 로 기획"', reference: '1단계 "레퍼런스 가져오기"'
};
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/* 답의 모양으로 어느 부탁의 답인지 가린다 */
export function answerKind(raw) {
  if (!isObj(raw)) return '';
  if (Array.isArray(raw.sections)) return raw.sections.some((s) => isObj(s) && isObj(s.data)) ? 'plan' : 'reference';
  if ('matched' in raw || Array.isArray(raw.variants) || 'matchedBy' in raw) return 'extract';
  if ('found' in raw || Array.isArray(raw.features)) return 'search';
  return '';
}

export function readAnswer(kind, text) {
  const t = String(text || '').trim();
  if (!t) throw new Error('붙여 넣은 글이 없습니다.');
  if (t.includes(MARK)) {
    throw new Error('부탁 문구를 붙여 넣으셨습니다. 채팅 AI 가 쓴 답을 복사해 붙여 넣어 주세요.');
  }
  let raw;
  try {
    raw = parseJsonLoose(t);
  } catch {
    const open = (t.match(/[{[]/g) || []).length;
    const close = (t.match(/[}\]]/g) || []).length;
    if (open > close) {
      throw new Error('답이 중간에 끊겼습니다. 채팅 AI 에 "JSON 전체를 처음부터 끝까지 다시 써 줘"라고 부탁하고 다시 복사해 주세요.');
    }
    if (!open) throw new Error('답에 JSON 이 없습니다. 채팅 AI 에 "코드 블록 JSON 으로만 답해 줘"라고 부탁해 주세요.');
    throw new Error('답을 읽지 못했습니다. 코드 블록의 복사 단추로 답 전체를 다시 복사해 주세요.');
  }
  const got = answerKind(raw);
  if (got && got !== kind) {
    throw new Error(`이 글은 "${KIND_NAME[got]}" 답입니다. ${KIND_WHERE[got]} 칸에 붙여 넣어 주세요.`);
  }
  if (!got) throw new Error(`"${KIND_NAME[kind]}" 답이 아닙니다. 채팅 AI 가 쓴 답 전체를 복사해 주세요.`);
  return raw;
}

/* 가격표 답 → { extract, web }. web 은 출처 주소가 있는 특징만 남는다. */
export function parseChatExtract(text, { codeHint = '' } = {}) {
  const raw = readAnswer('extract', text);
  const extract = parseExtract(raw, { codeHint });
  const web = extract.matched && Array.isArray(raw.web) && raw.web.length
    ? readSearchAnswer({ found: true, features: raw.web }) : null;
  return { extract, web };
}

export const parseChatSearch = (text) => readSearchAnswer(readAnswer('search', text));
export const parseChatPlan = (text, facts, product) => parsePlan(readAnswer('plan', text), facts, product);
export const parseChatReference = (text) => parseReference([readAnswer('reference', text)]);
