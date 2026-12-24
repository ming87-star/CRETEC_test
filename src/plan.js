/* 가격표 읽기와 상세페이지 기획 — 프롬프트, 파싱, 근거 검사
 *
 * 모델을 부르는 일(전송)은 src/ai.js 가 하고, 여기는 무엇을 묻고 답을 어떻게
 * 믿을지만 안다. 순수 함수라서 브라우저와 Node 가 같이 쓴다.
 *
 * 이 파일의 핵심은 근거다.
 * 이 제품을 유통하는 건 우리 회사라서, 상세페이지에 박힌 숫자 하나가 거짓이면
 * 우리가 진다. 그래서 기획 모델에게 "사실 목록"만 주고, 모델이 쓴 숫자가 그
 * 목록에서 왔는지 코드로 다시 확인한다. 모델에게 "지어내지 마"라고 부탁하는 것만으로는
 * 모자라다 — 부탁은 검증이 아니다.
 */

import { stripPrice, isPriceRow, hasPriceText, priceTextOf } from './project.js';

/* ------------------------------------------------------------------
   사실 목록

   기획 모델이 쓸 수 있는 근거의 전부. 출처를 붙여 번호를 매긴다.
------------------------------------------------------------------ */

export function buildFacts(input) {
  const facts = [];
  const add = (src, text) => {
    const t = String(text || '').trim();
    if (t) facts.push({ id: `F${facts.length + 1}`, src, text: t });
  };

  for (const f of input.features || []) add('입력', f);
  for (const f of input.catalog?.features || []) add('카탈로그', f);
  for (const r of stripPrice(input.catalog?.specs || [])) {
    if (r.label && r.value) add('사양', `${r.label} ${r.value}`);
  }
  /* 시리즈 — 모델마다 한 줄: "DCPB 358EM: 전압(V/Ah) 20/4.0, 최대토크(N·m) 300/358" */
  const vt = input.catalog?.variants;
  for (const row of vt?.rows || []) {
    const parts = (vt.cols || []).map((c, i) => (row.values[i] ? `${c} ${row.values[i]}` : '')).filter(Boolean);
    if (parts.length) add('사양', `${row.model}: ${parts.join(', ')}`);
  }
  /* 웹에서 찾은 특징. 출처가 딸려 있어야만 사실로 친다 — 출처 없는 검색 결과는 소문이다. */
  for (const f of input.catalog?.web || []) {
    const t = str(isObj(f) ? f.text : f);
    const srcs = isObj(f) && Array.isArray(f.sources) ? f.sources.filter((s) => s && s.uri) : [];
    if (t && srcs.length) {
      facts.push({ id: `F${facts.length + 1}`, src: '검색', text: t, sources: srcs });
    }
  }
  return facts;
}

/* ------------------------------------------------------------------
   0. 웹에서 특징 찾기

   가격표에 특징 문구가 인쇄되지 않은 제품이 많다. 그럴 때 제조사·유통사 페이지에서
   찾아 채운다. 단, 검색으로 찾은 말은 카탈로그에 인쇄된 말과 같은 무게가 아니다.
   출처(주소)가 붙은 것만 쓰고, 화면에도 출처를 보인다. 순위·시험 결과처럼 민감한
   말은 출처가 그 말을 직접 하고 있을 때만 적는다.
------------------------------------------------------------------ */

export function buildSearchPrompt({ brand, name, code, known = [] }) {
  const have = known.map((k) => `- ${k}`).join('\n');
  return `너는 공구 유통사에서 상세페이지에 쓸 제품 정보를 조사하는 담당자다. 웹을 검색해서 아래 제품의 특징과 사양을 찾는다.

[제품]
브랜드: ${brand || '(미입력)'}
제품명(모델명): ${name || '(미입력)'}
상품코드: ${code || '(미입력)'}

[이미 알고 있는 것] — 이것과 겹치는 내용은 다시 적지 않는다
${have || '(없음)'}

[찾을 것]
1. features — 제조사나 공식 유통사 페이지에 적힌 이 모델의 특징. 한 항목에 한 가지만, 10개 이내.
   · 모델명이 정확히 같은 제품의 정보만 쓴다. 같은 시리즈의 다른 모델(뒤 글자가 다른 모델) 정보는 섞지 않는다.
   · 찾은 페이지에 적힌 표현을 바탕으로 자연스러운 한국어 한 문장으로 적는다. 과장하거나 보태지 않는다.
   · 수치가 있으면 단위까지 그대로 적는다.
2. specs — 전압, 토크, 회전수, 중량, 배터리 같은 사양. 찾은 것만.

[하지 말 것]
- 가격, 할인, 판매처 정보는 적지 않는다.
- 순위("1위"), 시험·인증 결과, 수명·내구성 같은 주장은 공식 출처가 그 말을 직접 하고 있을 때만 적고, 아니면 뺀다.
- 찾지 못한 것은 비운다. 일반 상식이나 비슷한 제품으로 채우지 않는다.

[답]
다른 설명 없이 JSON 하나만 낸다.
{"found": true, "features": ["...", "..."], "specs": [{"label": "...", "value": "..."}], "notes": ["확신이 없거나 못 찾은 것"]}
이 모델의 정보를 전혀 못 찾으면 {"found": false, "features": [], "specs": [], "notes": ["이유"]} 로 답한다.`;
}

/* 서버 없이 — 사람이 이 글을 웹 검색이 되는 채팅 AI(Claude · ChatGPT · Gemini)에 붙여 넣고,
 * 나온 답을 다시 붙여 넣는다. 사진을 생성형 AI 에서 만들어 오는 것과 같은 방식이다.
 * 출처는 답 안의 주소로만 받는다. 주소가 없는 특징은 버린다. */
export function buildManualSearchPrompt({ brand, name, code, known = [] }) {
  const have = known.map((k) => `- ${k}`).join('\n');
  const series = isSeriesName(name);
  return `웹 검색을 해서 아래 공구 제품의 특징을 찾아 주세요. 반드시 실제로 검색해서 확인한 페이지만 근거로 씁니다.

[제품]
브랜드: ${brand || '(미입력)'}
${series ? `시리즈: ${name} (모델명이 "${seriesBase(name)}" 로 시작하는 제품군)` : `모델명: ${name || '(미입력)'}`}
상품코드(사내 코드, 검색어로는 쓰지 마세요): ${code || '(없음)'}

[이미 알고 있는 것 — 겹치면 다시 적지 마세요]
${have || '(없음)'}

[찾을 것]
- 제조사 공식 페이지나 공식 유통사 페이지에 적힌 ${series ? '이 시리즈 공통' : '이 모델'}의 특징. 한 항목에 한 가지씩, 10개 이내.
${series ? '' : '- 모델명이 정확히 같은 제품만. 뒤 글자가 다른 같은 시리즈 모델의 정보는 섞지 마세요.\n'}- 찾은 페이지의 표현을 바탕으로 자연스러운 한국어 한 문장으로. 수치는 단위까지 그대로.
- 항목마다 근거가 된 페이지 주소(https://…)를 sources 에 적습니다. 주소를 지어내지 마세요.

[적지 말 것]
- 가격, 할인, 판매처.
- 순위("1위"), 시험·인증 결과, 수명·내구성 주장은 공식 출처가 그 말을 직접 할 때만.
- 못 찾은 것은 비워 둡니다. 비슷한 제품이나 일반 상식으로 채우지 마세요.

[답 형식 — 아래 JSON 만, 다른 설명 없이]
{"found": true,
 "features": [{"text": "특징 한 문장", "sources": ["https://..."]}],
 "specs": [{"label": "중량", "value": "1.4kg", "sources": ["https://..."]}],
 "notes": ["확신이 없거나 못 찾은 것"]}
아무것도 못 찾으면 {"found": false, "features": [], "specs": [], "notes": ["이유"]}`;
}

const hostOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
/* 채팅 AI 는 주소를 "[이름](https://…)" 꼴로 꾸미거나 자기 꼬리표(utm_source)를 붙이기도 한다. 주소만 꺼낸다. */
const cleanUrl = (v) => {
  const m = /https?:\/\/[^\s"'<>()[\]]+/i.exec(str(v));
  if (!m) return '';
  try {
    const u = new URL(m[0]);
    [...u.searchParams.keys()].filter((k) => k.startsWith('utm_')).forEach((k) => u.searchParams.delete(k));
    return u.hostname.includes('.') ? u.href : '';
  } catch { return ''; }
};
const urlsOf = (v) => [...new Set((Array.isArray(v) ? v : typeof v === 'string' ? [v] : [])
  .map((x) => cleanUrl(isObj(x) ? (x.uri || x.url) : x)).filter(Boolean))]
  .map((uri) => ({ title: hostOf(uri), uri }));

export function readSearchAnswer(raw) {
  if (!isObj(raw)) throw new Error('답에서 JSON 을 찾지 못했습니다');
  const found = raw.found !== false;
  const all = (Array.isArray(raw.features) ? raw.features : []).map((f) => ({
    text: cleanFeature(isObj(f) ? f.text : f),
    sources: urlsOf(isObj(f) ? f.sources : [])
  })).filter((f) => f.text && !/(\d[\d,]*\s*원|가격|할인|판매가|최저가)/.test(f.text));
  const features = all.filter((f) => f.sources.length);
  const specs = stripPrice((Array.isArray(raw.specs) ? raw.specs : []).filter(isObj)
    .map((r) => ({ label: str(r.label), value: str(r.value), sources: urlsOf(r.sources) }))
    .filter((r) => r.label && r.value && r.sources.length));
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).map(str).filter(Boolean);
  if (all.length > features.length) notes.push(`출처 주소가 없는 특징 ${all.length - features.length}개는 쓰지 않았습니다.`);
  const sources = [...new Map([...features, ...specs].flatMap((f) => f.sources).map((s) => [s.uri, s])).values()];
  return { found, features: found ? features : [], specs: found ? specs : [], notes, sources, queries: [] };
}

/* 문장이 어느 검색 출처에 기댔는지 — 서버가 준 grounding 의 구간(supports)과 겹치는 것을 고른다.
 * 겹치는 구간이 없으면 답 전체의 출처를 붙인다(모델이 JSON 으로 답하면 구간이 통째로 잡히는 일이 흔하다). */
function sourcesFor(text, grounding) {
  const chunks = grounding?.chunks || [];
  if (!chunks.length) return [];
  const t = str(text);
  const norm = (s) => String(s).replace(/\s+/g, '');
  const hit = new Set();
  for (const sp of grounding.supports || []) {
    const seg = norm(sp.text);
    if (!seg) continue;
    if (seg.includes(norm(t)) || norm(t).includes(seg.slice(0, 40))) sp.chunks.forEach((i) => hit.add(i));
  }
  const idx = hit.size ? [...hit] : chunks.map((_, i) => i);
  return idx.map((i) => chunks[i]).filter((c) => c && c.uri).map((c) => ({ title: c.title, uri: c.uri }));
}

export function parseSearch(raw, grounding) {
  if (!isObj(raw)) throw new Error('응답이 JSON 객체가 아닙니다');
  const found = raw.found !== false;
  const features = (Array.isArray(raw.features) ? raw.features : [])
    .map(cleanFeature).filter(Boolean)
    .map((text) => ({ text, sources: sourcesFor(text, grounding) }))
    /* 가격이 섞여 들어오면 거른다 */
    .filter((f) => !/(\d[\d,]*\s*원|가격|할인|판매가|최저가)/.test(f.text));
  const specs = stripPrice(
    (Array.isArray(raw.specs) ? raw.specs : [])
      .filter(isObj)
      .map((r) => ({ label: str(r.label), value: str(r.value) }))
      .filter((r) => r.label && r.value)
  ).map((r) => ({ ...r, sources: sourcesFor(`${r.label} ${r.value}`, grounding) }));
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).map(str).filter(Boolean);
  return {
    found,
    features: found ? features : [],
    specs: found ? specs : [],
    notes,
    sources: (grounding?.chunks || []).filter((c) => c.uri),
    queries: grounding?.queries || []
  };
}

/* ------------------------------------------------------------------
   1. 가격표 읽기
------------------------------------------------------------------ */

/* 시리즈로 읽을 것인가 — 이름 끝에 "시리즈"를 붙였거나, 후보 중에서 "시리즈 전체"를 골랐을 때 */
export const isSeriesName = (name) => /시리즈\s*$/.test(String(name || '').trim());
export const seriesBase = (name) => String(name || '').trim().replace(/\s*시리즈\s*$/, '').trim();

export function buildExtractPrompt({ name, code, brand, tiled, pick, series }) {
  const asSeries = series || isSeriesName(name);
  if (asSeries) return buildSeriesPrompt({ name, code, brand, tiled });
  return `너는 공구 유통사에서 카탈로그를 읽는 담당자다. 첨부한 이미지는 카탈로그의 한 페이지다.${
    tiled
      ? ' 큰 페이지라서 위에서 아래로 여러 조각으로 나눴다. 조각 사이에는 겹치는 부분이 있으니 같은 행을 두 번 읽지 않는다.'
      : ''
  }

[찾을 제품]
브랜드: ${brand || '(미입력)'}
제품명: ${name || '(미입력)'}
상품코드: ${code || '(미입력)'}
${pick ? `읽을 행: 모델명 "${pick}" 행. 사용자가 후보 중에서 고른 행이니 이 행을 읽는다.\n` : ''}
${CODE_RULE}

[행 찾기]
1. 상품코드가 있으면 코드가 같은 행이다. 위 규칙대로 앞자리를 복원한 코드로 비교한다("-0075" 줄은 "585-0075" 다).
2. 코드가 없으면 모델명으로 찾는다. 입력한 제품명은 표에 인쇄된 모델명과 글자가 조금 다를 수 있다.
   · 띄어쓰기, 하이픈, 대소문자는 무시하고 비교한다. "DCJZ2060" 과 "DCJZ 2060ADM" 은 같은 제품일 수 있다.
   · 시리즈 제품은 앞부분이 같고 뒷부분(용량·버전·구성 표시)만 다르다. 입력한 이름과 가장 많이 겹치는 모델명의 행을 고른다.
   · 입력한 이름이 시리즈 이름이라 여러 행이 똑같이 맞으면, 가장 비슷한 행 하나를 읽되 나머지를 candidates 에 모델명으로 적는다. 사용자가 고를 수 있어야 한다.
   · 입력한 이름과 표의 어떤 모델명도 앞부분조차 겹치지 않으면 matched: false 다. 비슷한 종류라는 이유로 다른 제품을 읽지 않는다.
한 페이지에 여러 제품이 있다. 다른 제품의 값을 절대 섞지 않는다.

[읽을 것]
1. specs — 그 제품 행의 사양.
   · label: 표 머리글에 인쇄된 이름과 단위를 그대로 쓴다. 예) "전압(V/Ah)", "최대토크(N·m)"
   · value: 인쇄된 값을 그대로 쓴다. 예) "0~600/2,300", "20/4.0". 바꾸거나 계산하지 않는다.
   · 여러 행에 걸쳐 병합된 칸은 그 제품 행에도 적용한다.
   · 모델명과 상품코드도 넣는다. 상품코드는 앞자리를 복원한 전체 코드로 적는다.
2. features — 그 제품 바로 옆이나 아래에 인쇄된 특징 문구(글머리표 문장).
   · 인쇄된 문장 그대로.
   · 문구가 어느 제품 것인지 확실하지 않으면 넣지 않는다. 옆 제품의 문구를 가져오지 않는다.
   · 인쇄된 특징 문구가 없으면 빈 배열이다. 지어내서 채우지 않는다.

[하지 말 것]
- 가격은 읽지도 적지도 않는다. 표준가격·소비자가·단가 같은 금액 열은 건너뛴다.
- 인쇄되지 않은 값을 추정하거나 계산하거나 일반 상식으로 채우지 않는다.
- 흐리거나 잘려서 못 읽은 칸은 빼고 notes 에 적는다. 틀린 값을 넣는 것보다 비우는 게 낫다.

[답]
JSON 하나만 낸다. 다른 글은 쓰지 않는다.
{"matched": true, "model": "표에 인쇄된 모델명", "code": "표에 인쇄된 상품코드",
 "matchedBy": "code | exact | similar",
 "candidates": ["똑같이 맞는 다른 행의 모델명", "..."],
 "specs": [{"label": "...", "value": "..."}],
 "features": ["..."],
 "notes": ["읽다가 막힌 곳이나 확신 없는 곳"]}
matchedBy 는 코드로 찾았으면 code, 모델명이 그대로 인쇄돼 있었으면 exact, 비슷한 모델명을 골랐으면 similar 다.
code 에는 앞자리를 복원한 전체 코드를 적는다("-0075" 가 아니라 "585-0075").
그 제품 행을 못 찾으면 {"matched": false, "candidates": ["그나마 비슷한 모델명들"], "specs": [], "features": [], "notes": ["이유"]} 로 답한다.`;
}

/* 우리 가격표는 같은 표 안에서 상품코드 앞자리가 되풀이되면 맨 윗줄만 앞자리까지 적고,
 * 그 아래 줄은 앞자리를 빼고 "-6778" 처럼 뒷자리만 적는다. 모델이 이걸 모르면 "-6778" 을
 * 그대로 돌려주거나, 사용자가 적은 "585-6778" 과 다른 코드라고 판단한다. */
const CODE_RULE = `[상품코드 읽는 법 — 이 회사 가격표의 규칙]
- 같은 표 안에서 상품코드 앞자리가 되풀이되면 맨 윗줄만 앞자리까지 적혀 있다. 예) "585-0011" 다음 줄부터는 "-6778", "-0109" 처럼 뒷자리만 있다.
- 뒷자리만 있는 줄의 코드는, 같은 표에서 그 줄보다 위에 있는 가장 가까운 전체 코드의 앞자리를 붙여 복원한다. "-6778" → "585-6778".
- 표가 바뀌면(새 표 머리글이 나오면) 그 표의 맨 윗줄 코드부터 다시 센다. 다른 표의 앞자리를 가져오지 않는다.
- 코드 칸 앞뒤의 "BL", "NEW", ❶❷ 같은 번호, ● 같은 점은 표시일 뿐 코드가 아니다.`;

/* 시리즈 — 모델명·상품코드가 여럿인 제품군을 한 페이지로. 이름은 "공통 모델명 + 시리즈" */
function buildSeriesPrompt({ name, code, brand, tiled }) {
  const base = seriesBase(name);
  return `너는 공구 유통사에서 카탈로그를 읽는 담당자다. 첨부한 이미지는 카탈로그의 한 페이지다.${
    tiled ? ' 큰 페이지라서 위에서 아래로 여러 조각으로 나눴다. 조각 사이에는 겹치는 부분이 있으니 같은 행을 두 번 읽지 않는다.' : ''
  }

[찾을 제품 — 시리즈]
브랜드: ${brand || '(미입력)'}
시리즈: ${base || '(미입력)'} 로 시작하는 모델들${code ? `\n참고 상품코드: ${code}` : ''}

이 제품은 하나가 아니라 시리즈다. 모델명이 "${base}" 로 시작하는(띄어쓰기·하이픈·대소문자 무시) 행을 같은 표 안에서 모두 읽는다.
다른 표에 비슷한 이름이 있어도, "${base}" 와 가장 많이 겹치는 한 표의 행들만 읽는다. 표 하나에 다른 계열 모델이 섞여 있으면 "${base}" 로 시작하는 행만 고른다.

${CODE_RULE}

[읽을 것]
1. model — 시리즈 이름. 읽은 모델명들의 공통 앞부분 뒤에 " 시리즈"를 붙인다. 예) "DCPB 358EM", "DCPB 698FK" → "DCPB 시리즈".
   공통 앞부분은 단어 중간에서 자르지 않는다. 입력한 "${base}" 보다 짧아지지 않게 한다.
2. variants — 모델마다 하나씩, 표에 인쇄된 순서대로.
   · model: 인쇄된 모델명 그대로. code: 앞자리를 복원한 전체 상품코드.
   · specs: 그 행의 사양. label 은 표 머리글(단위 포함) 그대로, value 는 인쇄된 값 그대로. 여러 행에 걸쳐 병합된 칸은 각 행에 똑같이 넣는다.
   · 모든 모델의 사양 열(label)은 같은 이름·같은 순서로 맞춘다. 값이 없는 칸은 "" 로 둔다.
3. specs — 모든 모델이 똑같이 갖는 값(병합된 칸 등). 없으면 [].
4. features — 이 시리즈 옆이나 아래에 인쇄된 특징 문구(글머리표 문장). 인쇄된 그대로. 없으면 [].

[하지 말 것]
- 가격은 읽지도 적지도 않는다. 표준가격·소비자가·단가 같은 금액 열은 건너뛴다.
- 인쇄되지 않은 값을 추정하거나 계산하거나 일반 상식으로 채우지 않는다.
- 흐리거나 잘려서 못 읽은 칸은 "" 로 두고 notes 에 적는다.

[답]
JSON 하나만 낸다. 다른 글은 쓰지 않는다.
{"matched": true, "series": true, "model": "DCPB 시리즈",
 "variants": [{"model": "DCPB 358EM", "code": "585-0127", "specs": [{"label": "전압(V/Ah)", "value": "20/4.0"}]}],
 "specs": [{"label": "...", "value": "..."}],
 "features": ["..."],
 "notes": ["읽다가 막힌 곳이나 확신 없는 곳"]}
"${base}" 로 시작하는 행이 하나도 없으면 {"matched": false, "series": true, "candidates": ["그나마 비슷한 모델명들"], "variants": [], "specs": [], "features": [], "notes": ["이유"]} 로 답한다.`;
}

/* 앞자리가 빠진 코드("-6778")를 복원한다. 위에서부터 마지막으로 본 전체 코드의 앞자리를 붙인다.
 * 첫 줄부터 빠져 있으면 사용자가 적은 코드의 앞자리를 쓴다. 못 붙이면 그대로 둔다. */
const FULL_CODE = /^(\d{2,4})-(\d{2,6})$/;
const TAIL_CODE = /^[-–]\s*(\d{2,6})$/;
export function fillCodePrefix(codes, hint = '') {
  let prefix = FULL_CODE.exec(String(hint).trim())?.[1] || '';
  return codes.map((c) => {
    const t = String(c || '').trim().replace(/[●•○◎]/g, '').trim();
    const full = FULL_CODE.exec(t);
    if (full) { prefix = full[1]; return t; }
    const tail = TAIL_CODE.exec(t);
    return tail && prefix ? `${prefix}-${tail[1]}` : t;
  });
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim());

/* 카탈로그 글머리표("· ")와 "모델명 :" 머리말은 문구가 아니다.
 * 머리말을 떼고 나서 남는 게 없으면 문구 자체가 모델명이었던 것이니 버린다. */
function cleanFeature(v) {
  let t = str(v).replace(/^[\s·•▪■●○\-–—*]+/, '');
  const head = /^[A-Za-z0-9][A-Za-z0-9\-\s]*[:：]\s*/.exec(t);
  if (head) t = t.slice(head[0].length);
  return t.trim();
}

/* 시리즈의 모델별 사양 → { cols, rows: [{ model, code, values }] }. 가격 열은 여기서 뺀다. */
function parseVariants(list, codeHint) {
  const vs = (Array.isArray(list) ? list : []).filter(isObj)
    .map((v) => ({
      model: str(v.model),
      code: str(v.code),
      specs: (Array.isArray(v.specs) ? v.specs : []).filter(isObj).map((r) => ({ label: str(r.label), value: str(r.value) }))
    }))
    .filter((v) => v.model);
  const codes = fillCodePrefix(vs.map((v) => v.code), codeHint);
  vs.forEach((v, i) => { v.code = codes[i]; });

  /* 열 이름은 처음 나온 순서대로 모은다. 가격 열(이름이 가격이거나 값이 금액 꼴)은 버린다. */
  const cols = [];
  for (const v of vs) for (const r of v.specs) if (r.label && !cols.includes(r.label)) cols.push(r.label);
  const keep = cols.filter((label) => !vs.some((v) => {
    const r = v.specs.find((x) => x.label === label);
    return isPriceRow({ label, value: r ? r.value : '' });
  }) && !/상품\s*코드|모델\s*명/.test(label));
  return {
    cols: keep,
    rows: vs.map((v) => ({
      model: v.model,
      code: v.code,
      values: keep.map((label) => v.specs.find((x) => x.label === label)?.value || '')
    }))
  };
}

export function parseExtract(raw, { codeHint = '' } = {}) {
  if (!isObj(raw)) throw new Error('응답이 JSON 객체가 아닙니다');

  const matched = raw.matched !== false;
  if (raw.series === true) {
    const variants = parseVariants(raw.variants, codeHint);
    const ok = matched && variants.rows.length > 0;
    const commonSpecs = stripPrice((Array.isArray(raw.specs) ? raw.specs : []).filter(isObj)
      .map((r) => ({ label: str(r.label), value: str(r.value) })).filter((r) => r.label && r.value));
    return {
      matched: ok,
      series: true,
      model: str(raw.model),
      code: '',
      matchedBy: ok ? 'series' : '',
      candidates: [...new Set((Array.isArray(raw.candidates) ? raw.candidates : []).map(str).filter(Boolean))].slice(0, 8),
      variants: ok ? variants : { cols: [], rows: [] },
      specs: ok ? commonSpecs : [],
      features: ok ? (Array.isArray(raw.features) ? raw.features : []).map(cleanFeature).filter((f) => f && !hasPriceText(f)) : [],
      notes: (Array.isArray(raw.notes) ? raw.notes : []).map(str).filter(Boolean)
    };
  }
  const specs = stripPrice(
    (Array.isArray(raw.specs) ? raw.specs : [])
      .filter(isObj)
      .map((r) => ({ label: str(r.label), value: str(r.value) }))
      .filter((r) => r.label && r.value)
  );
  const features = (Array.isArray(raw.features) ? raw.features : [])
    .map(cleanFeature).filter((f) => f && !hasPriceText(f));
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).map(str).filter(Boolean);

  const model = str(raw.model);
  const candidates = [...new Set(
    (Array.isArray(raw.candidates) ? raw.candidates : []).map(str).filter((c) => c && c !== model)
  )].slice(0, 8);
  const by = str(raw.matchedBy);

  return {
    matched,
    series: false,
    model,
    code: fillCodePrefix([str(raw.code)], codeHint)[0],
    matchedBy: ['code', 'exact', 'similar'].includes(by) ? by : (matched ? 'exact' : ''),
    candidates,
    /* 못 찾았다고 했는데 값이 딸려 오면 믿지 않는다 */
    specs: matched ? specs : [],
    features: matched ? features : [],
    notes
  };
}

/* ------------------------------------------------------------------
   2. 기획
------------------------------------------------------------------ */

export const PLAN_TYPES = [
  'hero', 'problem', 'solutionIntro', 'featuresGrid',
  'coreSolution', 'point', 'usecase', 'howto', 'recommend'
];
const POINT_CUTS = ['macro', 'usecase', 'product'];

export function buildPlanPrompt({ brand, name, code }, facts, blueprint = null) {
  const list = facts.map((f) => `${f.id} (${f.src}) ${f.text}`).join('\n');
  const bp = blueprintPrompt(blueprint);
  return `너는 공구 상세페이지를 기획하는 MD다. 이 제품을 유통하는 회사의 작성자가 네 초안을 받아 직접 고쳐 쓴다. 너는 초안을 기획한다.

[제품]
브랜드: ${brand || '(미입력)'}
제품명: ${name || '(미입력)'}
상품코드: ${code || '(미입력)'}

[사용할 수 있는 사실] — 이 목록이 근거의 전부다
${list || '(없음)'}

[일하는 방식]
1. 사실을 적힌 순서대로 옮기지 않는다. 먼저 가려낸다.
   · 수치로 증명되는 것, 현장에서 바로 체감되는 것 → 강하다.
   · 같은 말을 되풀이하는 것 → 하나로 합친다.
   · 약한 것 → 강한 것 뒤로 내리고 featuresGrid 에만 둔다.
2. 가장 강한 3~4개를 point 로 세운다. 앞에 놓을수록 강한 순서여야 한다.
3. 사실을 사용자의 이득으로 번역한다. 제목은 이득이고, 수치는 desc 에 근거로 놓는다.
   예) 사실 "최대토크 60N·m" → headline "굵은 나사도\\n한 번에 조여집니다", desc "최대토크 60N·m의 힘으로 긴 피스도 끝까지 박습니다"
4. 흐름은 이렇다: hero(시선) → problem(현장의 불편) → solutionIntro(해결 제시) → featuresGrid(한눈에) →
   coreSolution(핵심 한 줄) → point(강점, 3~4개) → usecase(쓰이는 현장) → recommend(추천 대상).
   사실이 모자라 못 채우는 섹션은 뺀다. 억지로 채우지 않는다.
   howto(사용 · 조립 방법)는 [구성]에 있거나 사실 목록에 사용 · 조립 절차가 있을 때만 넣는다.
${bp}
[지킬 것 — 어기면 초안 전체를 버린다]
- 숫자, 단위, 인증, 시험 결과, 순위, 경쟁 제품과의 비교, "최고·최초·1위·유일" 같은 표현은 사실 목록에 있는 것만 쓴다.
  목록에 없는 숫자는 한 글자도 만들지 않는다.
- 사실을 인용할 때는 수치와 단위를 목록에 적힌 그대로 쓴다. 반올림이나 단위 환산을 하지 않는다.
- problem, usecase, recommend 는 이 공구 종류의 일반적인 작업 현장 이야기만 쓴다.
  이 제품이 그 문제를 해결한다고 단정하는 문장은 사실 목록에 근거가 있을 때만 쓴다.
- 사실이 직접 말하지 않는 성능·수명·효율·안전·정밀도를 이 제품의 장점으로 단정하지 않는다.
  예) 사실이 "브러시리스 모터" 뿐이면 "마모 없이 오래간다", "고효율" 이라고 쓰지 않는다. 그 말은 사실에 없다.
  사실이 말하는 데까지만("브러시리스 모터 탑재") 쓰고, 그 이상은 notes 에 적는다.
  "어떤 ~에도", "완벽", "가장", "강력" 같은 말도 사실에 같은 말이 있을 때만 쓴다.
- 쓸 수 없는 이야기는 쓰지 않는다. 대신 notes 에 "~에 대한 사실이 없어 ~를 못 썼다"고 적는다. 작성자가 채운다.
- 각 섹션의 basis 에 그 섹션 문장이 기댄 사실 id 를 모두 적는다. 일반 현장 이야기는 [] 다.

[말투 — 국내 쇼핑몰 상세페이지의 자연스러운 한국어]
- 사람이 소리 내어 읽었을 때 어색하지 않은 문장이어야 한다. 글자 수를 줄이려고 조사를 빼거나 단어만 나열하지 않는다.
  나쁨: "단단한 체결\\n한 번에"  ·  "가벼움\\n피로 감소"
  좋음: "단단한 체결도\\n한 번에 끝납니다"  ·  "가벼워서\\n오래 써도 덜 피곤합니다"
- headline 은 두 줄 이내. 줄은 \\n 으로 나누되 의미 단위(구와 구 사이)에서 나눈다. 두 줄을 이어 읽으면 한 문장이 되어야 한다.
- headline 은 "~합니다 / ~입니다" 로 끝맺거나, 자연스러운 명사형("~하는 힘", "~까지 한 번에")으로 끝낸다. 한 페이지 안에서 끝맺음을 섞어 쓰지 않는다.
- problem 의 headline 은 고객에게 묻는 질문이다. "~하신 적 있으신가요?", "~때문에 번거로우셨나요?" 처럼 존댓말 의문문으로.
- desc, kicker, eyebrow 는 한 문장. desc 는 수치를 쓸 때도 "최대토크 60N·m로 굵은 나사도 끝까지 조입니다" 처럼 문장 속에 넣는다. 수치만 덩그러니 두지 않는다.
- usecase 의 title 은 장소나 작업 이름(명사), desc 는 거기서 하는 일 한 문장. recommend 의 items 는 "~하시는 분", "~이 필요한 분" 꼴.
- 번역투("~을 제공합니다", "~을 경험하세요", "혁신적인")와 느낌표, 영문 캐치프레이즈는 쓰지 않는다. 과장 대신 구체적인 장면과 동작으로 말한다.

[사진 장면 — scene]
사진이 들어가는 섹션(hero, problem, solutionIntro, featuresGrid, coreSolution, point, usecase 항목, recommend)에는
scene 을 한 문장으로 적는다. 그 섹션의 메시지를 사진 한 장으로 보여 줄 장면이다.
- 장소, 하는 동작, 가장 선명하게 보여야 할 부위, 빛을 구체적으로. 예) "해 질 녘 데크 시공 현장, 장갑 낀 손이 방부목에 긴 피스를 박는 순간, 척과 피스 머리가 가장 선명"
- 섹션끼리 장소·구도·빛이 겹치지 않게 한다. 한 페이지의 사진이 다 비슷해 보이면 실패다.
- 제품에 없는 부품이나 기능을 장면에 넣지 않는다. 사실 목록에 없는 성능을 장면으로 암시하지 않는다.
- 사진 속에 글자를 넣으라고 하지 않는다.

[섹션 모양]
hero          {"eyebrow": "제품을 한 문장으로 소개하는 말 (예: 한 손으로 다루는 20V 충전드릴)", "title": "제품명 그대로", "scene": "..."}
problem       {"kicker": "현장의 불편을 말하는 한 문장", "headline": "존댓말 의문문 두 줄", "scene": "..."}
solutionIntro {"eyebrow": "짧은 구", "headline": "해결을 제시하는 두 줄 문장", "icons": [{"label": "특징 이름 (명사형, 8자 이내)"}, {"label": "..."}, {"label": "..."}], "scene": "..."}
featuresGrid  {"headline": "두 줄 문장", "items": [{"label": "특징 이름, 두 줄 이내"}], "scene": "..."}   ← 사실이 6개 이상일 때만. 개수는 6 또는 9
coreSolution  {"specLine": "근거 수치가 든 한 문장", "headline": "핵심 이득 두 줄 문장", "scene": "..."}
point         {"headline": "이득을 말하는 두 줄 문장", "desc": "근거 수치를 담은 한 문장", "cut": "macro | usecase | product", "scene": "..."}
usecase       {"headline": "...", "items": [{"title": "장소·작업 이름", "desc": "거기서 하는 일 한 문장", "scene": "..."}]}   ← 3개
recommend     {"headline": "두 줄 문장", "items": ["~하시는 분", "..."], "scene": "..."}   ← 3~4개
howto         {"headline": "두 줄 문장", "items": [{"title": "단계 이름 (예: 배터리 장착)", "desc": "그 단계에서 하는 동작 한 문장", "scene": "..."}]}   ← 2~6단계
   howto 의 desc 는 사실 목록에 절차가 있을 때만 구체적으로 쓴다. 없으면 이 공구 종류의 일반적인 동작만 짧게 쓰고,
   notes 에 "사용 방법은 자사 매뉴얼로 확인이 필요합니다"라고 적는다. 레퍼런스의 문장을 옮기지 않는다.
   cut 은 그 포인트를 보여줄 사진의 성격이다. macro=부위 접사, usecase=쓰는 장면, product=제품 전체.

[답]
JSON 하나만 낸다. 다른 글은 쓰지 않는다.
{"angle": "이 제품을 누구에게 무엇으로 세울지 한 줄",
 "order": ["F3", "F1"],   // 사실을 강한 순서로. 실제로 쓴 것만
 "sections": [{"type": "hero", "data": {...}, "basis": ["F1"]}, ...],
 "notes": ["못 쓴 이야기와 그 이유"]}`;
}

/* ------------------------------------------------------------------
   근거 검사

   섹션 글에 든 숫자가 인용한 사실(또는 제품 정보)에 실제로 있는지 본다.
   부분 문자열이 아니라 숫자 덩어리로 비교한다 — "60" 이 "160" 안에 들어 있다고
   근거가 되지는 않는다.
------------------------------------------------------------------ */

/* 글이 아닌 값은 검사하지 않는다. 사진 자리의 이름("포인트 1 컷")과 사진 data URL 안의
 * 숫자("base64" 의 64)까지 읽으면, 글을 한 글자 고칠 때마다 없는 숫자가 있다고 뜬다. */
const NOT_TEXT = new Set([
  'cut', 'type', 'image', 'oursImage', 'theirsImage', 'icon', 'url', 'path', 'prompt', 'label_',
  'extra', 'styles', 'layout', 'scene', 'shot'
]);

export const textOf = (data) => {
  const out = [];
  const walk = (v, key) => {
    if (NOT_TEXT.has(key)) return;
    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => walk(x, key));
    else if (isObj(v)) for (const [k, x] of Object.entries(v)) walk(x, k);
  };
  walk(data, '');
  return out.join('\n');
};

/* 섹션에 보이는 글 전부 — data 의 글과, 3단계에서 직접 넣은 글상자의 글.
 * data 와 묶인 글상자(bind)는 data 쪽에서 이미 읽었다. */
export const sectionText = (section) => [
  textOf(section.data),
  ...(section.objects || []).filter((o) => o && o.type === 'text' && !o.bind && typeof o.text === 'string').map((o) => o.text)
].join('\n');

/* 12,000 / 0.5 / 1.7 → 쉼표를 걷어 낸 숫자 덩어리들 */
const numbers = (s) =>
  [...String(s).replace(/(\d),(?=\d{3}(?!\d))/g, '$1').matchAll(/\d+(?:\.\d+)?/g)].map((m) => m[0]);

/* "3가지" "2곳" 같은 세는 말은 근거가 필요한 수치가 아니다 */
const COUNTING = /(?<![\d.])[1-9]\s*(가지|곳|군데)/g;

export function unsupportedNumbers(section, facts, product = {}) {
  const cited = (section.basis || [])
    .map((id) => facts.find((f) => f.id === id))
    .filter(Boolean);
  const corpus = new Set(numbers([
    ...cited.map((f) => f.text),
    product.brand, product.name, product.code
  ].join('\n')));

  const text = sectionText(section).replace(COUNTING, '');
  return [...new Set(numbers(text))].filter((n) => !corpus.has(n));
}

/* 숫자로는 못 잡는 거짓이 있다. 사실이 "브러시리스 모터" 뿐인데 "마모 없이 오래가는",
 * "고효율" 이라고 쓰면 숫자는 하나도 없어도 근거 없는 성능 주장이다.
 * 이런 말은 사실에 같은 말이 있을 때만 쓸 수 있다. 없으면 걸러서 작성자에게 보인다.
 *
 * 지우지는 않는다. 광고 문구에는 이런 말이 흔하고, 맞는지 판단하는 건 사람이다.
 * 걸러서 눈에 띄게 하는 것까지가 이 코드의 몫이다. */
const CLAIMS = [
  '최고', '최초', '최강', '1위', '유일', '완벽', '절대', '영구', '평생',
  '가장', '업계', '국내', '세계',
  '어떤', '무고장', '고장', '마모', '오래', '수명', '내구',
  '고효율', '고성능', '정밀', '정확', '안전', '빠르', '강력'
];

export function unsupportedClaims(section, facts, product = {}) {
  const cited = (section.basis || [])
    .map((id) => facts.find((f) => f.id === id))
    .filter(Boolean);
  const corpus = [...cited.map((f) => f.text), product.brand, product.name, product.code].join('\n');
  const text = sectionText(section);
  return CLAIMS.filter((w) => text.includes(w) && !corpus.includes(w));
}

/* 섹션 하나의 경고를 한 번에 낸다. 화면에서 글을 고칠 때도 이걸로 다시 본다. */
export function flagsFor(section, facts, product = {}) {
  const price = priceTextOf(sectionText(section));
  return [
    ...(price ? [`가격은 넣을 수 없습니다 "${price}"`] : []),
    ...unsupportedNumbers(section, facts, product).map((n) => `근거에 없는 숫자 ${n}`),
    ...unsupportedClaims(section, facts, product).map((w) => `근거에 없는 표현 "${w}"`)
  ];
}

/* ------------------------------------------------------------------
   기획 응답 → 검증된 계획
------------------------------------------------------------------ */

export function parsePlan(raw, facts, product = {}) {
  if (!isObj(raw)) throw new Error('응답이 JSON 객체가 아닙니다');
  if (!Array.isArray(raw.sections) || !raw.sections.length) {
    throw new Error('섹션이 하나도 없습니다');
  }

  const ids = new Set(facts.map((f) => f.id));
  const dropped = [];
  const sections = [];

  for (const s of raw.sections) {
    if (!isObj(s) || !PLAN_TYPES.includes(s.type) || !isObj(s.data)) {
      dropped.push(`알 수 없는 섹션: ${str(s?.type) || '?'}`);
      continue;
    }
    const data = normalize(s.type, s.data);
    if (!data) { dropped.push(`${s.type}: 내용이 비어 있어 뺐습니다`); continue; }

    /* 존재하지 않는 사실 번호는 근거로 치지 않는다 */
    const basis = (Array.isArray(s.basis) ? s.basis : []).map(str).filter((id) => ids.has(id));
    const sec = { type: s.type, data, basis };

    sec.flags = flagsFor(sec, facts, product);
    sections.push(sec);
  }

  if (!sections.length) throw new Error('쓸 수 있는 섹션이 없습니다');

  return {
    angle: str(raw.angle),
    order: (Array.isArray(raw.order) ? raw.order : []).map(str).filter((id) => ids.has(id)),
    sections,
    notes: [...(Array.isArray(raw.notes) ? raw.notes : []).map(str).filter(Boolean), ...dropped]
  };
}

/* 사진 장면 — 글이 아니라 촬영 지시다. 너무 길면 자른다. */
const sceneOf = (v) => str(v).replace(/\s+/g, ' ').slice(0, 240);

/* 섹션마다 필요한 모양만 남기고 문자열로 맞춘다. 모양이 틀리면 null. */
function normalize(type, d) {
  const out = normalizeText(type, d);
  if (out && sceneOf(d.scene)) out.scene = sceneOf(d.scene);
  return out;
}

function normalizeText(type, d) {
  const lab = (arr, min) => {
    const out = (Array.isArray(arr) ? arr : [])
      .map((x) => ({ label: str(isObj(x) ? x.label : x) }))
      .filter((x) => x.label);
    return out.length >= min ? out : null;
  };

  switch (type) {
    case 'hero':
      return str(d.title) ? { eyebrow: str(d.eyebrow), title: str(d.title) } : null;
    case 'problem':
      return str(d.headline) ? { kicker: str(d.kicker), headline: str(d.headline) } : null;
    case 'solutionIntro': {
      const icons = lab(d.icons, 1);
      return str(d.headline)
        ? { eyebrow: str(d.eyebrow), headline: str(d.headline), icons: (icons || []).slice(0, 3) }
        : null;
    }
    case 'featuresGrid': {
      const items = lab(d.items, 3);
      return items && str(d.headline) ? { headline: str(d.headline), items: items.slice(0, 9) } : null;
    }
    case 'coreSolution':
      return str(d.headline)
        ? { specLine: str(d.specLine), headline: str(d.headline) } : null;
    case 'point':
      return str(d.headline)
        ? {
            headline: str(d.headline),
            desc: str(d.desc),
            cut: POINT_CUTS.includes(str(d.cut)) ? str(d.cut) : 'macro'
          }
        : null;
    case 'usecase': {
      const items = (Array.isArray(d.items) ? d.items : [])
        .filter(isObj)
        .map((x) => ({ title: str(x.title), desc: str(x.desc), ...(sceneOf(x.scene) ? { scene: sceneOf(x.scene) } : {}) }))
        .filter((x) => x.title);
      return items.length ? { headline: str(d.headline), items: items.slice(0, 3) } : null;
    }
    case 'howto': {
      const items = (Array.isArray(d.items) ? d.items : [])
        .filter(isObj)
        .map((x) => ({ title: str(x.title), desc: str(x.desc), ...(sceneOf(x.scene) ? { scene: sceneOf(x.scene) } : {}) }))
        .filter((x) => x.title);
      return items.length >= 2 ? { headline: str(d.headline), items: items.slice(0, 6) } : null;
    }
    case 'recommend': {
      const items = (Array.isArray(d.items) ? d.items : []).map(str).filter(Boolean);
      return items.length ? { headline: str(d.headline), items: items.slice(0, 4) } : null;
    }
    default:
      return null;
  }
}

/* 채팅창을 거친 답에는 JSON 이 아닌 것이 섞인다 — 인용 표시, 줄 끝 쉼표, 주석, 문자열 안의 진짜 줄바꿈.
 * 글자를 하나씩 보며 문자열 안과 밖을 가려 고친다. 문자열 안의 말은 건드리지 않는다. */
function mendJson(src) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === '\\') { out += c + (src[i + 1] ?? ''); i++; continue; }
      if (c === '\n') { out += '\\n'; continue; }
      if (c === '\r') continue;
      if (c === '\t') { out += ' '; continue; }
      if (c === '"') inStr = false;
      out += c;
      continue;
    }
    if (c === '"') { inStr = true; out += c; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 1; continue; }
    if (c === ',' && /^[\s,]*(?:\/\/[^\n]*\n\s*)*[}\]]/.test(src.slice(i + 1))) continue;
    out += c === '\u00a0' ? ' ' : c;
  }
  return out;
}

/* 답에서 JSON 을 꺼낸다. 코드 펜스나 앞뒤 한 문장은 봐 준다. */
export function parseJsonLoose(text) {
  const t = String(text || '').trim()
    .replace(/:?contentReference\[[^\]]*\](?:\{[^}]*\})?/g, '')   /* 채팅 AI 가 남기는 인용 표시 */
    .replace(/【\d+[†:][^】]*】/g, '');
  const tries = [t];
  const fence = /```[a-zA-Z]*\s*([\s\S]*?)```/.exec(t);
  if (fence) tries.push(fence[1].trim());
  const a = t.search(/[{[]/);
  const b = Math.max(t.lastIndexOf('}'), t.lastIndexOf(']'));
  if (a >= 0 && b > a) tries.push(t.slice(a, b + 1));
  for (const x of tries) { try { return JSON.parse(x); } catch { /* 다음 */ } }
  for (const x of tries.slice(1)) { try { return JSON.parse(mendJson(x)); } catch { /* 다음 */ } }
  /* 따옴표가 통째로 둥근 따옴표로 바뀐 답 */
  if (!t.includes('"') && /[“”]/.test(t)) return parseJsonLoose(t.replace(/[“”]/g, '"'));
  throw new Error('응답에서 JSON 을 찾지 못했습니다');
}


/* ------------------------------------------------------------------
   3. 레퍼런스 — 다른 상세페이지의 "구성"만 가져온다

   가져오는 것: 섹션 순서, 각 섹션의 역할, 배치(사진 위 글인지), 항목 · 단계 수,
   사진 성격, 사용 · 조립 방법의 단계 주제. 가져오지 않는 것: 문장, 사진, 숫자.
   남의 문구와 사진은 저작물이고, 숫자는 그 제품의 사실이지 우리 제품의 사실이 아니다.
------------------------------------------------------------------ */

const REF_CUTS = ['macro', 'usecase', 'product', 'situation', 'background'];
const LAYOUT_WORD = { overlay: '사진 위에 글', plain: '바탕 위 글 · 사진 따로' };
const TYPE_WORD = {
  hero: '첫 화면', problem: '현장의 불편', solutionIntro: '해결 제시', featuresGrid: '특징 한눈에',
  coreSolution: '핵심 한 줄', point: '강점 하나', usecase: '사용 장면', howto: '사용 · 조립 방법', recommend: '추천 대상'
};

/* 레퍼런스에서 온 짧은 글(역할 · 단계 주제)에서 숫자와 단위를 지운다 — 그 제품의 수치일 수 있다 */
const noNums = (t, max) => str(t).replace(/[0-9]+(?:[.,][0-9]+)*\s*(?:[a-zA-Z%°·/]+[0-9]*|인치|단계|단|개|매|분|초|회|배)*/g, '')
  .replace(/\s+([,.])/g, '$1').replace(/^[,.\s]+|[,.\s]+$/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

/* 구성 한 줄을 다듬는다. 모양이 틀리면 null */
function cleanEntry(e) {
  if (!isObj(e) || !PLAN_TYPES.includes(str(e.type))) return null;
  const out = { type: str(e.type) };
  const role = noNums(e.role, 60);
  if (role) out.role = role;
  const lay = str(e.layout);
  if (lay === 'overlay' || lay === 'plain') out.layout = lay;
  const n = Math.round(Number(e.items));
  if (Number.isFinite(n) && n > 0) out.items = Math.min(9, n);
  if (REF_CUTS.includes(str(e.cut))) out.cut = str(e.cut);
  if (out.type === 'howto') {
    /* 단계는 주제만 — 짧은 명사구로 자른다. 숫자는 지운다(그 제품의 수치일 수 있다) */
    const steps = (Array.isArray(e.steps) ? e.steps : []).map((x) => noNums(isObj(x) ? x.title : x, 24)).filter(Boolean);
    if (steps.length) out.steps = steps.slice(0, 8);
    out.items = out.steps ? out.steps.length : Math.max(2, Math.min(6, out.items || 4));
  }
  return out;
}

export function cleanBlueprint(list) {
  return (Array.isArray(list) ? list : []).map(cleanEntry).filter(Boolean).slice(0, 20);
}

/* 기획 프롬프트에 넣을 [구성] — 레퍼런스가 없으면 빈 글 */
export function blueprintPrompt(blueprint) {
  const bp = cleanBlueprint(blueprint && blueprint.sections);
  if (!bp.length) return '';
  const lines = bp.map((e, i) => {
    const bits = [`${e.type}(${TYPE_WORD[e.type]})`];
    if (e.role) bits.push(`역할: ${e.role}`);
    if (e.layout) bits.push(LAYOUT_WORD[e.layout]);
    if (e.items && e.type !== 'howto') bits.push(`항목 ${e.items}개`);
    if (e.cut) bits.push(`사진: ${e.cut}`);
    if (e.type === 'howto') bits.push(e.steps ? `단계 ${e.steps.length}개 — ${e.steps.join(' / ')}` : `단계 ${e.items}개`);
    return `${i + 1}. ${bits.join(' · ')}`;
  }).join('\n');
  return `
[구성 — 작성자가 고른 레퍼런스의 섹션 순서. 위 4번의 흐름 대신 이 순서와 개수를 따른다]
${lines}
- 이 구성은 뼈대일 뿐이다. 글은 위 사실 목록으로만 새로 쓴다. 레퍼런스 제품의 문구, 수치, 기능을 짐작해 넣지 않는다.
- 사실이 없어 채울 수 없는 섹션은 빼고 notes 에 "구성 n번(역할)을 사실이 없어 뺐다"고 적는다.
- howto 의 단계 주제는 이 제품에도 맞을 때만 쓴다. 이 제품에 없는 부품(예: 배터리 없는 공구의 배터리 장착)이 나오는 단계는 바꾸거나 빼고 notes 에 적는다.
`;
}

/* 다른 상세페이지 이미지(위에서 아래로 자른 조각들)를 보고 구성만 적게 한다 */
export function buildReferencePrompt({ part = 1, parts = 1 } = {}) {
  return `너는 상세페이지 구성을 분석하는 MD다. 첨부한 이미지는 어떤 공구 상세페이지 한 장을 위에서 아래로 자른 조각이다${parts > 1 ? ` (전체 ${parts}묶음 중 ${part}번째 묶음. 앞 묶음에서 이어지는 섹션이면 continues 를 true 로)` : ''}.
이 페이지의 "구성"만 적는다. 무엇이 어떤 순서로, 어떤 배치로 놓였는지다.

[적지 않는 것 — 어기면 답 전체를 버린다]
- 페이지의 문장, 카피, 제품명, 브랜드, 숫자, 수치, 인증 번호, 가격. 한 글자도 옮기지 않는다.
- role 과 steps 는 네 말로 아주 짧게 쓴다. 예) role "손에 쥔 모습으로 가벼움 강조", steps ["배터리 장착", "비트 끼우기", "방향 선택", "작업"]

[섹션 종류 — 이 중에서만 고른다]
hero(첫 화면 · 제품 대표 사진) · problem(현장 불편을 묻는 장면) · solutionIntro(해결 제시 · 아이콘 몇 개) ·
featuresGrid(특징 목록 · 아이콘 격자) · coreSolution(핵심 한 줄 · 큰 사진) · point(강점 하나씩 · 번호) ·
usecase(쓰이는 현장 여러 장) · howto(사용 방법 · 조립 방법 · 단계별 설명) · recommend(이런 분께 추천)
- 사양표, 구성품, 주의사항, 인증서, 비교표, 자주 묻는 질문, 배송 안내처럼 위에 없는 것은 섹션에 넣지 말고 extras 에 이름만 적는다.
- 번호가 붙은 단계별 사진 · 설명(조립 순서, 사용 순서, 교체 방법)은 howto 다. 단계 수만큼 steps 를 적는다.

[답]
JSON 하나만 낸다.
{"sections": [{"type": "point", "role": "짧은 역할", "layout": "overlay | plain", "items": 3, "cut": "macro | usecase | product | situation | background", "steps": ["howto 일 때만"], "continues": false}],
 "extras": ["사양표", "주의사항"]}
- layout: 사진 위에 글이 얹혀 있으면 overlay, 바탕 위 글과 사진이 따로면 plain.
- items: 아이콘 · 항목 · 사진 칸 개수(있을 때만).`;
}

/* 묶음별 답을 하나로 합친다 — 다음 묶음 첫 섹션이 continues 면 앞 섹션과 합친다 */
export function parseReference(raws) {
  const out = [];
  const extras = new Set();
  for (const raw of (Array.isArray(raws) ? raws : [raws])) {
    if (!isObj(raw)) continue;
    (Array.isArray(raw.extras) ? raw.extras : []).map((x) => str(x).slice(0, 20)).filter(Boolean).forEach((x) => extras.add(x));
    (Array.isArray(raw.sections) ? raw.sections : []).forEach((e, i) => {
      const c = cleanEntry(e);
      if (!c) return;
      const prev = out.at(-1);
      if (i === 0 && e.continues === true && prev && prev.type === c.type) {
        if (c.type === 'howto' && c.steps) { prev.steps = [...(prev.steps || []), ...c.steps].slice(0, 8); prev.items = prev.steps.length; }
        else if (c.items) prev.items = Math.min(9, (prev.items || 0) + c.items);
        return;
      }
      out.push(c);
    });
  }
  if (!out.length) throw new Error('구성을 읽지 못했습니다');
  return { from: 'image', sections: out.slice(0, 20), extras: [...extras] };
}

/* 이전 자사 작업 파일에서 구성을 뽑는다 — 섹션 종류 · 배치 · 항목 수 · 사진 성격만 */
export function blueprintFromProject(project) {
  const secs = (project && project.draft && project.draft.sections) || [];
  const sections = cleanBlueprint(secs.map((s) => {
    const d = s.data || {};
    const items = Array.isArray(d.items) ? d.items.length : Array.isArray(d.icons) ? d.icons.length : 0;
    const cut = (d.image && d.image.cut) || '';
    return {
      type: s.type,
      layout: d.layout ? 'overlay' : 'plain',
      items,
      cut,
      steps: s.type === 'howto' ? (d.items || []).map((x) => x.title) : undefined
    };
  }));
  if (!sections.length) throw new Error('이 파일에는 가져올 섹션이 없습니다');
  const name = str(project.input && project.input.name);
  return { from: 'file', name, preset: str(project.draft && project.draft.preset), sections, extras: [] };
}
