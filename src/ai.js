/* 모델 호출 — 브라우저 쪽
 *
 * 무엇을 묻는지(프롬프트)와 답을 어떻게 믿는지(검증)는 plan.js 에 있다. 여기는
 * 그 질문을 어디로 보낼지만 안다. 길이 둘이다.
 *
 *   sample  아티팩트 안에서 열었을 때. 보는 사람의 Claude 로 묻는다. 키가 필요 없다.
 *   server  npm start 로 띄웠을 때. 서버가 Gemini 를 부른다. 키는 서버에만 있다.
 *
 * 둘 다 같은 모양의 전송 객체를 돌려준다: transport.json(prompt, { images, tier })
 * 사내 서버 + 회사 키로 옮길 때는 server 전송의 주소만 바꾸면 된다.
 */

import {
  buildExtractPrompt, parseExtract, buildPlanPrompt, parsePlan, buildFacts, parseJsonLoose,
  buildSearchPrompt, parseSearch, buildReferencePrompt, parseReference
} from './plan.js';

/* ---------------- 이미지 ---------------- */

/* data URL → Blob. fetch(data:) 를 쓰면 안 된다 — 아티팩트는 연결을 막아 두어서
 * "Failed to fetch" 로 죽는다. 큰 이미지는 캔버스를 거치는 다른 길을 타서 이걸
 * 안 거치기 때문에, 작게 잘라 올린 가격표에서만 터진다. 직접 풀어서 만든다. */
export function dataUrlToBlob(url) {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(url || '');
  if (!m) throw new Error('이미지 주소를 읽지 못했습니다');
  const raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new Blob([bytes], { type: m[1] });
}

const loadImg = (url) => new Promise((res, rej) => {
  const i = new Image();
  i.onload = () => res(i);
  i.onerror = () => rej(new Error('이미지를 읽지 못했습니다'));
  i.src = url;
});

/*
 * sample 은 이미지를 약 120만 화소로 줄여서 보낸다. 카탈로그 한 페이지(1848×2326 =
 * 430만 화소)는 3.6배 줄어서 표의 작은 글자가 뭉개진다. 그래서 줄어들기 전에
 * 위에서 아래로 띠로 잘라 각 조각이 한도 안에 들어가게 한다. 띠 사이는 조금
 * 겹치게 해서 경계에 걸린 행이 잘리지 않게 한다.
 */
const MAX_PIXELS = 1.1e6;
const OVERLAP = 60;

export function planStrips(w, h, maxCount) {
  let scale = 1;
  for (;;) {
    const W = Math.round(w * scale);
    const H = Math.round(h * scale);
    if (W * H <= MAX_PIXELS * 1.08) return { scale, W, H, strips: [[0, H]] };

    const stripH = Math.max(120, Math.floor(MAX_PIXELS / W));
    const step = stripH - OVERLAP;
    const strips = [];
    for (let y = 0; y < H; y += step) {
      strips.push([y, Math.min(H, y + stripH)]);
      if (y + stripH >= H) break;
    }
    /* 조각이 한도보다 많으면 전체를 조금 줄여서 다시 센다 */
    if (strips.length <= maxCount || scale < 0.4) return { scale, W, H, strips };
    scale *= 0.9;
  }
}

export async function toStrips(dataUrl, maxCount = 4) {
  const im = await loadImg(dataUrl);
  const plan = planStrips(im.naturalWidth, im.naturalHeight, maxCount);
  if (plan.strips.length === 1 && plan.scale === 1) {
    return { blobs: [dataUrlToBlob(dataUrl)], tiled: false };
  }
  const blobs = [];
  for (const [y0, y1] of plan.strips) {
    const cv = document.createElement('canvas');
    cv.width = plan.W;
    cv.height = y1 - y0;
    const ctx = cv.getContext('2d');
    ctx.drawImage(im, 0, y0 / plan.scale, im.naturalWidth, (y1 - y0) / plan.scale,
      0, 0, plan.W, y1 - y0);
    blobs.push(await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.92)));
  }
  return { blobs, tiled: blobs.length > 1 };
}

/* ---------------- 전송 ---------------- */

const ERR_COPY = {
  not_granted: 'Claude 사용을 허용하지 않았습니다.',
  sampling_disabled: '이 계정에서는 Claude 를 쓸 수 없습니다.',
  images_unavailable: '이 화면에서는 이미지를 Claude 에 보낼 수 없습니다.',
  image_rejected: '이미지를 읽을 수 없는 형식이거나 너무 큽니다.',
  rate_limited: '요청이 너무 많거나 사용 한도에 닿았습니다. 잠시 뒤에 다시 눌러 주세요.',
  session_expired: '로그인이 만료됐습니다. 다시 로그인해 주세요.',
  invalid_json: '응답을 읽지 못했습니다. 다시 눌러 주세요.',
  refused: 'Claude 가 이 입력을 처리하지 않았습니다.',
  empty_completion: '빈 응답이 왔습니다. 다시 눌러 주세요.',
  cancelled: '취소했습니다.'
};

export const errorCopy = (e) => {
  const copy = ERR_COPY[e?.code] || '모델 호출에 실패했습니다. 다시 눌러 주세요.';
  /* 문구만 보여 주면 무엇이 막혔는지 알 수 없다. 코드와 원문을 뒤에 붙인다. */
  const detail = [e?.code, e?.message && e.message !== copy ? String(e.message).slice(0, 120) : '']
    .filter(Boolean).join(' · ');
  return detail ? `${copy} (${detail})` : copy;
};

function sampleTransport(sample, limits) {
  const maxCount = limits?.images?.maxCount || 4;
  return {
    kind: 'sample',
    label: 'Claude',
    canImages: !!limits?.images,
    maxImages: maxCount,
    async json(prompt, { images = [], tier = 'default', signal, fresh = false } = {}) {
      /* 이미지는 띠로 잘라서 보낸다 */
      let blobs = [];
      let tiled = false;
      for (const url of images) {
        const out = await toStrips(url, Math.max(1, Math.floor(maxCount / Math.max(1, images.length))));
        blobs = blobs.concat(out.blobs);
        tiled = tiled || out.tiled;
      }
      const text = tiled
        ? `${prompt}\n\n[이미지 안내] 이미지 ${blobs.length}장은 한 페이지를 위에서 아래로 나눈 조각이다.`
        : prompt;
      /* 같은 입력은 5분 동안 저장된 답을 쓴다(사용량 절약). 다시 기획할 때는 fresh 로 끈다. */
      const opts = { modelTier: tier, signal, cache: fresh ? false : { gcTime: 5 * 60 * 1000 } };
      if (blobs.length) opts.images = blobs;
      return sample.json(text, opts);
    },
    /* 프롬프트에 "조각" 안내를 넣을지 정하려고 호출 전에 알아야 한다 */
    wouldTile: async (url) => {
      const im = await loadImg(url);
      return planStrips(im.naturalWidth, im.naturalHeight, maxCount).strips.length > 1;
    }
  };
}

function serverTransport() {
  async function call(prompt, { images = [], tier = 'default', signal, search = false } = {}) {
    const res = await fetch('/api/ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, images, tier, search }),
      signal
    });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.error) throw Object.assign(new Error(j.error || `서버 ${res.status}`), { code: 'upstream_error' });
    return { data: parseJsonLoose(j.text), grounding: j.grounding || null };
  }
  return {
    kind: 'server',
    label: 'Gemini',
    canImages: true,
    /* 웹 검색은 서버 길에서만 된다. 아티팩트 안의 Claude 는 검색 도구가 없다. */
    canSearch: true,
    json: async (prompt, opts) => (await call(prompt, opts)).data,
    /* 검색을 붙인 답은 출처(grounding)까지 받아야 한다 */
    jsonWithSources: (prompt, opts) => call(prompt, { ...opts, search: true }),
    wouldTile: async () => false
  };
}

/* 쓸 수 있는 전송을 고른다. 없으면 null — 화면은 수동 입력으로 돌아간다. */
export async function detectTransport() {
  try {
    const use = window.claude && window.claude.use;
    const sample = use ? await window.claude.use('sample') : null;
    if (sample) {
      const limits = await sample.limits().catch(() => null);
      return sampleTransport(sample, limits);
    }
  } catch { /* 서버 쪽으로 */ }

  try {
    const r = await fetch('/api/ai/status');
    if (r.ok && (await r.json()).ok) return serverTransport();
  } catch { /* 없음 */ }
  return null;
}

/* ---------------- 높은 수준 ---------------- */

/* 가격표 이미지에서 사양과 특징을 읽는다.
 * pick   후보 중 사용자가 고른 모델명 하나
 * series 시리즈 전체로 읽기(이름이 "… 시리즈"면 저절로) */
export async function readCatalog(t, { image, brand, name, code, pick, series, signal }) {
  if (!t.canImages) throw Object.assign(new Error('이미지를 보낼 수 없습니다'), { code: 'images_unavailable' });
  const tiled = await t.wouldTile(image);
  const raw = await t.json(buildExtractPrompt({ brand, name, code, tiled, pick, series }), {
    images: [image], tier: 'complex', signal
  });
  return parseExtract(raw, { codeHint: code });
}

/* 웹에서 특징을 찾는다. 출처가 붙은 것만 돌려준다. */
export async function searchFeatures(t, { brand, name, code, known = [], signal }) {
  if (!t.canSearch || !t.jsonWithSources) {
    throw Object.assign(new Error('이 화면에서는 웹 검색을 쓸 수 없습니다'), { code: 'search_unavailable' });
  }
  const { data, grounding } = await t.jsonWithSources(buildSearchPrompt({ brand, name, code, known }), {
    tier: 'default', signal
  });
  return parseSearch(data, grounding);
}

/* 입력과 사실로 상세페이지를 기획한다 */
export async function planPage(t, input, { signal, fresh = false } = {}) {
  const facts = buildFacts(input);
  const product = { brand: input.brand, name: input.name, code: input.code };
  const raw = await t.json(buildPlanPrompt(product, facts, input.reference), { tier: 'complex', signal, fresh });
  return { ...parsePlan(raw, facts, product), facts };
}

/* 레퍼런스 상세페이지 — 긴 이미지를 폭 640 정도로 줄여 띠로 자른다.
 * 구성만 보면 되니 글자가 읽힐 만큼 크지 않아도 된다(오히려 문장을 옮기지 않게 된다). */
const REF_W = 640;
const REF_STRIP = 1600;

export async function referenceStrips(dataUrl) {
  const im = await loadImg(dataUrl);
  const scale = Math.min(1, REF_W / im.naturalWidth);
  const W = Math.round(im.naturalWidth * scale);
  const H = Math.round(im.naturalHeight * scale);
  const out = [];
  for (let y = 0; y < H; y += REF_STRIP) {
    const h = Math.min(REF_STRIP, H - y);
    if (h < 40 && out.length) break; /* 끝에 남은 몇 줄은 버린다 */
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = h;
    cv.getContext('2d').drawImage(im, 0, y / scale, im.naturalWidth, h / scale, 0, 0, W, h);
    out.push(cv.toDataURL('image/jpeg', 0.8));
  }
  return out;
}

/* 여러 장(위에서 아래 순서)을 띠로 잘라 묶음마다 묻고 합친다 */
export async function readReference(t, { images, signal, onProgress } = {}) {
  if (!t.canImages) throw Object.assign(new Error('이미지를 보낼 수 없습니다'), { code: 'images_unavailable' });
  let strips = [];
  for (const url of images) strips = strips.concat(await referenceStrips(url));
  if (!strips.length) throw new Error('이미지가 없습니다');
  strips = strips.slice(0, 40); /* 아주 긴 페이지도 40조각(약 25,000px)까지 */
  const per = Math.max(1, Math.min(4, t.maxImages || 4));
  const parts = Math.ceil(strips.length / per);
  const raws = [];
  for (let i = 0; i < parts; i++) {
    if (signal && signal.aborted) throw Object.assign(new Error('취소'), { code: 'cancelled' });
    onProgress && onProgress(i + 1, parts);
    raws.push(await t.json(buildReferencePrompt({ part: i + 1, parts }), {
      images: strips.slice(i * per, (i + 1) * per), tier: 'complex', signal
    }));
  }
  return parseReference(raws);
}

/* ---------------- 채팅 AI 에 붙여 넣을 이미지 ----------------
 * 클립보드에는 PNG 만 들어간다. 채팅 AI 는 큰 이미지를 스스로 줄여서 보므로, 줄어들기 전에
 * 글자가 읽힐 크기로 나눠 준다. 너무 여러 장이면 복사가 번거로워서 두 장까지만 나눈다. */
const pngOf = (cv) => new Promise((res, rej) => cv.toBlob((b) => (b ? res(b) : rej(new Error('이미지를 만들지 못했습니다'))), 'image/png'));

export async function chatPriceImages(dataUrl) {
  const im = await loadImg(dataUrl);
  const w = im.naturalWidth;
  const h = im.naturalHeight;
  const halves = w * h > 2e6 && h > w * 0.7;
  const lap = halves ? Math.round(h * 0.04) : 0;
  const cuts = halves ? [[0, Math.round(h / 2) + lap], [Math.round(h / 2) - lap, h]] : [[0, h]];
  const out = [];
  for (const [y0, y1] of cuts) {
    const k = Math.min(1, 2400 / Math.max(w, y1 - y0));
    const cv = document.createElement('canvas');
    cv.width = Math.round(w * k);
    cv.height = Math.round((y1 - y0) * k);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(im, 0, y0, w, y1 - y0, 0, 0, cv.width, cv.height);
    out.push(await pngOf(cv));
  }
  return out;
}

/* 레퍼런스 모음판 — 세로로 수만 px 인 캡처는 채팅 AI 가 실처럼 가늘게 줄여 버린다.
 * 띠로 잘라 왼쪽에서 오른쪽으로 늘어놓은 판으로 만들면 한 장으로도 구성이 보인다. */
const SHEET = { colW: 380, colH: 1500, gap: 14, head: 26, cols: 6, max: 4 };

export async function referenceSheets(images) {
  const cols = [];
  for (const url of images) {
    const im = await loadImg(url);
    const k = SHEET.colW / im.naturalWidth;
    const H = Math.round(im.naturalHeight * k);
    for (let y = 0; y < H; y += SHEET.colH) {
      const h = Math.min(SHEET.colH, H - y);
      if (h < 30 && y > 0) break;
      cols.push({ im, k, y, h });
    }
  }
  const out = [];
  for (let i = 0; i < cols.length && out.length < SHEET.max; i += SHEET.cols) {
    const part = cols.slice(i, i + SHEET.cols);
    const cv = document.createElement('canvas');
    cv.width = SHEET.gap + part.length * (SHEET.colW + SHEET.gap);
    cv.height = SHEET.head + Math.max(...part.map((c) => c.h)) + SHEET.gap;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#5b6470';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.font = '600 16px sans-serif';
    ctx.textAlign = 'center';
    part.forEach((c, j) => {
      const x = SHEET.gap + j * (SHEET.colW + SHEET.gap);
      ctx.fillStyle = '#fff';
      ctx.fillText(String(i + j + 1), x + SHEET.colW / 2, 19);
      ctx.fillRect(x, SHEET.head, SHEET.colW, c.h);
      ctx.drawImage(c.im, 0, c.y / c.k, c.im.naturalWidth, c.h / c.k, x, SHEET.head, SHEET.colW, c.h);
    });
    out.push(await pngOf(cv));
  }
  return out;
}
