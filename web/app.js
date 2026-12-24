/* 네 단계 화면
 *
 *   1 입력 → 2 초안 → 3 사진 생성·편집 → 4 저장
 *
 * 3단계가 작업대다. 사진·아이콘을 채우고 페이지를 고치는 일이 전부 여기서 끝나고,
 * 4단계는 고치지 않고 이미지로 저장만 한다.
 *
 * 문서 하나를 네 화면이 돌아가며 고친다. 뒤로 가도 앞에서 고친 내용은 지우지
 * 않는다 — 1단계를 다시 건드렸다고 2단계에서 쓴 문장이 날아가면 아무도 안 쓴다.
 */

import { PRESETS, PRESET_KEYS, FONT_CHOICES, fontsUrl } from '/src/presets.js';
import { renderPage, darkBg, yearMonth, normMonth, creditText } from '/src/render.js';
import { SECTION_TYPES, GRADES } from '/src/sections.js';
import { measureLogoFile, productColorFromFiles } from '/src/brand.js';
import { listBrands, loadBrand, saveBrand } from '/src/brandlib.js';
import { newProject, STEPS, canDraft, missingForDraft, stripPrice, isPriceRow, parseFeatures, assertNoPrice } from '/src/project.js';
import { buildDraft, buildFromPlan, creditSection } from '/src/draft.js';
import { buildFacts, flagsFor, textOf, isSeriesName, blueprintFromProject, cleanBlueprint } from '/src/plan.js';
import {
  buildChatExtractPrompt, parseChatExtract, buildChatSearchPrompt, parseChatSearch,
  buildChatPlanPrompt, parseChatPlan, buildChatReferencePrompt, parseChatReference
} from '/src/chat.js';
import {
  detectTransport, readCatalog, searchFeatures, planPage, readReference, errorCopy, dataUrlToBlob,
  chatPriceImages, referenceSheets
} from '/src/ai.js';
import { listSlots } from '/src/prompt.js';
import { createEditor } from '/web/editor.js';
import { createChatAsk } from '/web/chatask.js';
import { freezeSections } from '/web/freeze.js';
import { CAN_EXPORT } from '/web/config.js';
import {
  snapshot, parseSnapshot, describe, hasWork, scheduleAutosave, autosave, loadAutosave, clearAutosave,
  download, copyToClipboard, readText, fileName
} from '/web/store.js';

const q = (n) => document.querySelector(`[data-el="${n}"]`);
const esc = (s) => String(s ?? '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const P = newProject();

const readUrl = (file) => new Promise((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(fr.result);
  fr.onerror = () => rej(new Error('파일을 읽지 못했습니다'));
  fr.readAsDataURL(file);
});

/* 올린 사진은 긴 변 2400px 로 줄여서 쓴다. 휴대폰 사진(5MB 안팎)을 그대로 두면
 * 문서와 내보내기 요청이 수십 MB 가 되고, 페이지를 다시 그릴 때마다 느려진다.
 * PNG 는 PNG 로 둔다(아이콘이 투명 배경일 수 있다). */
async function shrinkImage(file, maxSide = 2400) {
  const url = URL.createObjectURL(file);
  try {
    const im = await new Promise((res, rej) => {
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => rej(new Error('이미지를 읽지 못했습니다'));
      i.src = url;
    });
    const k = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
    /* 끌어오거나 붙여 넣은 사진은 avif · svg 같은 꼴일 수 있다. 페이지에 넣을 수 있는 꼴로 바꾼다. */
    if (k === 1 && file.size < 1.5e6 && /^image\/(png|jpe?g|webp|gif)$/.test(file.type)) return readUrl(file);
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(im.naturalWidth * k));
    cv.height = Math.max(1, Math.round(im.naturalHeight * k));
    cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
    return file.type === 'image/png' ? cv.toDataURL('image/png') : cv.toDataURL('image/jpeg', 0.92);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/* ================= 단계 이동 ================= */

const NEXT_LABEL = { 1: '초안 만들기', 2: '사진 생성·편집으로', 3: '이미지로 저장하기', 4: '' };

const hasDraft = () => P.draft.sections.length > 0;

/* 갈 수 있는 단계인가. 뒤로는 언제나. 앞으로는 거기까지 갈 재료가 있을 때만. */
function reachable(n) {
  if (P.handoff && n < 3) return false; /* 편집·저장 전용으로 받은 작업 — 입력·기획은 작성자 몫 */
  if (n <= P.step) return true;
  if (n === 2) return canDraft(P.input);
  return hasDraft();
}

function go(step) {
  P.step = Math.max(P.handoff ? 3 : 1, Math.min(4, step));
  if (P.step === 2) {
    if (!hasDraft() && !planning) makeDraft();
    else {
      paintDraft(); /* 3단계에서 고친 글이 2단계 칸에도 보여야 한다 */
      if (P.draft.colorSig !== shotsSig()) refreshColors().then(paintDraft); /* 사진을 더하거나 뺐다 */
    }
  }
  if (P.step >= 3) { ensureFonts(); ensureCredit(); }
  /* 화면 전환을 먼저 한다. 페이지를 그리다 실패해도 사용자가 다음 화면에 있어야 한다. */
  paintShell();
  if (P.step >= 3) paintSheet();
  scheduleAutosave(P);
}

/* 상단 단계 표시를 눌러 그 단계로 간다 */
function goTo(n) {
  if (n === P.step) return;
  if (!reachable(n)) {
    if (n === 2) {
      const miss = missingForDraft(P.input);
      q('inputMissing').textContent = miss.length ? `초안을 만들려면 먼저 — ${miss.join(', ')}` : '';
    }
    return;
  }
  go(n);
}

q('steps').addEventListener('click', (e) => {
  const li = e.target.closest('li[data-go]');
  if (li) goTo(Number(li.dataset.go));
});
q('steps').addEventListener('keydown', (e) => {
  const li = e.target.closest('li[data-go]');
  if (li && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); goTo(Number(li.dataset.go)); }
});

function paintShell() {
  q('steps').innerHTML = STEPS.map((s) => {
    const state = s.no === P.step ? 'on' : s.no < P.step ? 'done' : '';
    const lock = reachable(s.no) ? '' : ' locked';
    const why = lock
      ? (P.handoff && s.no < 3 ? ' title="작성자가 잠근 단계입니다 — 편집과 저장만 할 수 있습니다"'
        : s.no === 2 ? ' title="입력을 먼저 채워 주세요"' : ' title="초안을 먼저 만들어 주세요"')
      : '';
    return `<li class="${state}${lock}" data-go="${s.no}" role="button" tabindex="0"${why}><b>${s.no}</b>${s.label}</li>`;
  }).join('');

  document.querySelectorAll('.step').forEach((el) => {
    el.hidden = Number(el.dataset.step) !== P.step;
  });

  q('back').hidden = P.step === 1 || (P.handoff && P.step === 3);
  q('next').hidden = P.step === 4;
  q('next').textContent = NEXT_LABEL[P.step];
  q('next').disabled = (P.step === 1 && !canDraft(P.input)) ||
    (P.step === 2 && (!!planning || !hasDraft()));

  const t = [P.input.brand, P.input.name, P.input.code].filter(Boolean).join(' · ');
  q('docTitle').textContent = P.handoff ? `${t} · 편집·저장 전용` : t;
  const hm = q('workMenu').querySelector('[data-work="handoff"]');
  if (hm) hm.hidden = !!P.handoff;
}

q('next').addEventListener('click', () => go(P.step + 1));
q('back').addEventListener('click', () => go(P.step - 1));

/* ================= 1 입력 ================= */

/* 특징은 한 칸에 번호를 붙여 줄을 바꿔 쓴다. 쓰는 대로 나눠서 아래에 보여 준다. */
q('featText').addEventListener('input', (e) => {
  P.input.featText = e.target.value;
  P.input.features = parseFeatures(e.target.value);
  paintInput();
});

q('brandName').addEventListener('input', (e) => { P.input.brand = e.target.value; paintInput(); });
q('prodName').addEventListener('input', (e) => { P.input.name = e.target.value; paintInput(); });

/* 기획자 이름 — 같은 사람이 계속 쓰므로 이 브라우저에 기억해 둔다(없어도 동작한다) */
try { P.input.planner = localStorage.getItem('planner') || ''; } catch { /* 저장소가 막힌 환경 */ }
q('planner').value = P.input.planner;
function setPlanner(v) {
  P.input.planner = v;
  try { localStorage.setItem('planner', v); } catch { /* 저장소가 막힌 환경 */ }
}
q('planner').addEventListener('input', (e) => { setPlanner(e.target.value.trim()); paintCredit(); if (P.step >= 3) paintSheet(); });

/* ---------- 기획 표시 (맨 아래 한 줄) ----------
   "기획 : OOO, 서민규 (26.11월)" — 다 고칠 수 있다. 최초 기획월은 초안을 만든 달로 저장돼 다음 달에도 그대로이고,
   예전에 만든 페이지를 고칠 때 "추가 수정"을 켜면 "(26.11월 / 26.12월 수정)" 이 된다. */
const creditOf = () => {
  if (!P.draft.credit) P.draft.credit = newProject().draft.credit;
  return P.draft.credit;
};
function setCredit(patch) {
  const c = creditOf();
  Object.assign(c, patch);
  if (patch.revised && !String(c.revisedAt || '').trim()) c.revisedAt = yearMonth();
  if ('made' in patch) c.made = normMonth(c.made);
  if ('revisedAt' in patch) c.revisedAt = normMonth(c.revisedAt);
  paintCredit();
  /* 3단계에서는 편집기가 그 개체만 다시 그린다 — 페이지 전체를 다시 그리면 패널이 새로 만들어져 치던 칸에서 커서가 빠진다 */
  if (P.step === 4) paintSheet();
  scheduleAutosave(P);
}
function paintCredit() {
  const c = creditOf();
  const set = (el, v) => { if (document.activeElement !== q(el)) q(el).value = v; };
  set('creditPartner', c.partner ?? '');
  set('creditMade', c.made || '');
  q('creditMade').placeholder = yearMonth();
  q('creditRev').checked = !!c.revised;
  set('creditRevAt', c.revisedAt || '');
  q('creditRevAt').disabled = !c.revised;
  q('creditRevAt').placeholder = yearMonth();
  q('creditPrev').innerHTML = `페이지 맨 아래: <b>${esc(creditText(P.input.planner, c))}</b>`;
}
q('creditPartner').addEventListener('input', (e) => setCredit({ partner: e.target.value }));
q('creditMade').addEventListener('change', (e) => setCredit({ made: e.target.value }));
q('creditRev').addEventListener('change', (e) => setCredit({ revised: e.target.checked }));
q('creditRevAt').addEventListener('change', (e) => setCredit({ revisedAt: e.target.value }));
/* 최초 기획월은 초안을 처음 만들 때 한 번 정한다 */
const stampCredit = () => { const c = creditOf(); if (!String(c.made || '').trim()) { c.made = yearMonth(); paintCredit(); } };
q('prodCode').addEventListener('input', (e) => { P.input.code = e.target.value; paintInput(); });

q('brandName').addEventListener('change', (e) => {
  const saved = loadBrand(e.target.value.trim());
  if (saved && saved.logo) P.input.logo = saved.logo;
  paintInput();
});

function paintInput() {
  const feats = P.input.features.filter((f) => f.trim());
  q('featCount').textContent = `${feats.length}개`;
  q('featPrev').innerHTML = feats.map((f) => `<li>${esc(f)}</li>`).join('');
  q('shotCount').textContent = `${P.input.shots.length}장`;

  const lg = P.input.logo;
  q('logoPrev').classList.toggle('on', !!lg);
  q('logoPrev').innerHTML = lg ? `<img src="${lg.url}" alt="">` : '';
  q('logoHint').textContent = lg
    ? '다른 파일로 바꾸려면 다시 누르세요'
    : '브랜드 로고 — 끌어다 놓거나 눌러서 고르세요';

  const pt = P.input.priceTable;
  q('pricePrev').classList.toggle('on', !!pt);
  q('pricePrev').innerHTML = pt ? `<img src="${pt.url}" alt="">` : '';
  q('priceHint').textContent = pt
    ? '다른 파일로 바꾸려면 다시 누르세요'
    : '카탈로그 가격표 페이지 — 끌어다 놓거나 눌러서 고르세요';

  paintShots();
  paintRef();

  const miss = missingForDraft(P.input);
  q('inputMissing').textContent = miss.length ? `아직 없는 것 — ${miss.join(', ')}` : '';
  paintReadBtn();
  paintShell();
}

/* 끌어놓기 — 세 칸이 같은 방식으로 움직인다 */
function wireDrop(zone, input, handler, multiple) {
  input.addEventListener('change', () => {
    if (input.files.length) handler(multiple ? [...input.files] : input.files[0]);
    input.value = '';
  });
  ['dragenter', 'dragover'].forEach((t) => zone.addEventListener(t, (e) => {
    e.preventDefault();
    zone.classList.add('over');
  }));
  ['dragleave', 'drop'].forEach((t) => zone.addEventListener(t, (e) => {
    e.preventDefault();
    zone.classList.remove('over');
  }));
  zone.addEventListener('drop', (e) => {
    const fs = e.dataTransfer && [...e.dataTransfer.files];
    if (fs && fs.length) handler(multiple ? fs : fs[0]);
  });
}

wireDrop(q('logoDrop'), q('logoFile'), async (f) => {
  if (!f.type.startsWith('image/')) return;
  const m = await measureLogoFile(f);
  if (m.empty) return;
  P.input.logo = { url: await readUrl(f), dark: m.dark, trim: m.trim, natural: m.natural };
  const name = P.input.brand.trim();
  if (name) { saveBrand({ name, logo: P.input.logo }); paintBrandList(); }
  paintInput();
}, false);

wireDrop(q('priceDrop'), q('priceFile'), async (f) => {
  if (!f.type.startsWith('image/')) return;
  P.input.priceTable = { url: await readUrl(f) };
  paintInput();
}, false);

/* 제품 사진은 더하고 뺄 수 있다. 다시 고르면 지워지던 것을 고쳤다. */
const MAX_SHOTS = 8;

function paintShots() {
  const n = P.input.shots.length;
  q('shotThumbs').innerHTML = P.input.shots.map((s, i) => `
    <div class="thumb"><img src="${s.url}" alt="">
      <button type="button" class="x2" data-shot-del="${i}" title="이 사진 빼기">×</button></div>`).join('');
  q('shotHint').textContent = n >= MAX_SHOTS
    ? `최대 ${MAX_SHOTS}장입니다. 더 넣으려면 먼저 빼 주세요`
    : '＋ 사진 추가 — 끌어다 놓거나 눌러서 고르세요 (최대 8장)';
  q('shotDrop').classList.toggle('full', n >= MAX_SHOTS);
}

q('shotThumbs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-shot-del]');
  if (!b) return;
  P.input.shots.splice(Number(b.dataset.shotDel), 1);
  paintInput();
});

wireDrop(q('shotDrop'), q('shotFile'), async (fs) => {
  const room = MAX_SHOTS - P.input.shots.length;
  const list = fs.filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, room));
  if (!list.length) return;
  /* 미리보기는 작게, 대표색은 원본 파일에서 뽑는다 */
  const add = await Promise.all(list.map(async (f) => ({ url: await shrinkImage(f, 600), file: f })));
  P.input.shots.push(...add);
  paintInput();
}, true);

/* ================= 1-a′ 레퍼런스 가져오기 =================
 * 다른 상세페이지(캡처) 또는 이전 자사 작업 파일에서 "구성"만 가져온다.
 * 캡처는 이 화면 메모리에만 두고 작업 파일에는 남기지 않는다 — 남의 이미지다. */
let refShots = [];        /* [{ url }] — 구성 읽기 전용 */
let refReading = null;
let aiKnown = false;      /* 쓸 수 있는 AI 가 있는지 알아봤나 — 그 전에는 단추를 바꾸지 않는다 */
const REF_LAYOUT = { overlay: '사진 위 글', plain: '바탕 위' };
const REF_CUT = { macro: '부위 접사', usecase: '사용 장면', product: '제품 전체', situation: '현장 상황', background: '배경' };

function paintRef() {
  q('refThumbs').innerHTML = refShots.map((s, i) => `
    <div class="thumb"><img src="${s.url}" alt="">
      <button type="button" class="x2" data-ref-del-shot="${i}" title="빼기">×</button></div>`).join('');
  q('refRead').disabled = !refShots.length || !!refReading;
  q('refRead').hidden = aiKnown && !(P.ai && P.ai.canImages);
  q('refChatBtn').hidden = !aiKnown || refAsk.isOpen;
  q('refChatBtn').disabled = !refShots.length;
  const r = P.input.reference;
  q('refOut').hidden = !r || !r.sections?.length;
  if (!r || !r.sections?.length) return;
  q('refCount').textContent = `${r.sections.length}개 · ${r.from === 'file' ? `작업 파일${r.name ? ` "${esc(r.name)}"` : ''}` : '캡처에서 읽음'}`;
  const n = r.sections.length;
  q('refList').innerHTML = r.sections.map((e, i) => {
    const meta = [e.role, REF_LAYOUT[e.layout], e.items && e.type !== 'howto' ? `항목 ${e.items}` : '', REF_CUT[e.cut] ? `사진: ${REF_CUT[e.cut]}` : '']
      .filter(Boolean).map(esc).join(' · ');
    const steps = e.type === 'howto'
      ? `<input class="txt ref-steps" data-ref-steps="${i}" value="${esc((e.steps || []).join(' / '))}"
           placeholder="단계 주제를 / 로 나눠 쓰세요 (예: 배터리 장착 / 비트 끼우기)">` : '';
    return `<li class="${e.type === 'howto' ? 'howto' : ''}"><div class="ref-row">
      <b>${esc(SECTION_TYPES[e.type]?.label || e.type)}${e.type === 'howto' ? ` ${e.items || ''}단계` : ''}</b>
      <span class="ref-meta">${meta}</span>
      <span class="ref-btns">
        <button type="button" data-ref-move="${i}:-1" title="위로"${i === 0 ? ' disabled' : ''}>↑</button>
        <button type="button" data-ref-move="${i}:1" title="아래로"${i === n - 1 ? ' disabled' : ''}>↓</button>
        <button type="button" data-ref-drop="${i}" title="이 섹션 빼기">×</button>
      </span></div>${steps}</li>`;
  }).join('');
  const ex = r.extras || [];
  q('refExtras').innerHTML = [
    r.sections.some((e) => e.type === 'howto')
      ? '사용 · 조립 방법은 단계 주제만 가져왔습니다. 설명은 이 제품의 사실로 새로 쓰고, <b>자사 매뉴얼과 대조</b>하라는 표시가 붙습니다.' : '',
    ex.length ? `레퍼런스에 있던 ${ex.map(esc).join(' · ')} 은(는) 이 생성기의 섹션이 아니라 뺐습니다. 필요하면 3단계에서 글 · 사진 블록으로 넣으세요.` : ''
  ].filter(Boolean).join('<br>');
}

function setReference(ref) {
  if (ref) ref.sections = cleanBlueprint(ref.sections);
  P.input.reference = ref && ref.sections.length ? ref : null;
  paintRef();
  scheduleAutosave(P);
}

document.querySelectorAll('[data-ref-tab]').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('[data-ref-tab]').forEach((x) => x.classList.toggle('on', x === b));
  q('refImagePane').hidden = b.dataset.refTab !== 'image';
  q('refFilePane').hidden = b.dataset.refTab !== 'file';
}));

wireDrop(q('refDrop'), q('refFile'), async (fs) => {
  const list = fs.filter((f) => f.type.startsWith('image/')).slice(0, Math.max(0, 6 - refShots.length));
  if (!list.length) return;
  /* 긴 캡처는 세로가 수만 px 이다. 폭 기준으로 줄이고 세로는 넉넉히 둔다 */
  refShots.push(...await Promise.all(list.map(async (f) => ({ url: await shrinkImage(f, 30000) }))));
  q('refState').textContent = '';
  paintRef();
}, true);
q('refThumbs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-ref-del-shot]');
  if (!b) return;
  refShots.splice(Number(b.dataset.refDelShot), 1);
  paintRef();
});

q('refRead').addEventListener('click', async () => {
  await aiReady;
  if (!P.ai || !P.ai.canImages) { refAsk.open(); return; }
  refReading = new AbortController();
  paintRef();
  q('refState').textContent = '구성을 읽는 중입니다…';
  try {
    const ref = await readReference(P.ai, {
      images: refShots.map((s) => s.url),
      signal: refReading.signal,
      onProgress: (i, n) => { q('refState').textContent = n > 1 ? `구성을 읽는 중입니다 (${i}/${n})…` : '구성을 읽는 중입니다…'; }
    });
    setReference(ref);
    q('refState').textContent = `섹션 ${ref.sections.length}개를 읽었습니다. 아래에서 빼거나 순서를 바꿀 수 있습니다.`;
  } catch (e) {
    q('refState').textContent = `읽지 못했습니다 — ${errorCopy(e)}`;
  }
  refReading = null;
  paintRef();
});

/* 채팅 AI 로 — 긴 캡처를 모음판으로 만들어 복사해 준다 */
const refAsk = createChatAsk(q('refAsk'), {
  title: '채팅 AI 로 구성 읽기',
  tip: 'ChatGPT · Claude · Gemini 어느 것이든 됩니다. 회사에서 허용한 것을 쓰세요.',
  copyText, saveBlob,
  prompt: () => buildChatReferencePrompt(),
  images: () => referenceSheets(refShots.map((s) => s.url)),
  imageName: '레퍼런스 모음판',
  onAnswer: (text) => {
    const ref = parseChatReference(text);
    setReference(ref);
    q('refState').textContent = `섹션 ${ref.sections.length}개를 읽었습니다. 아래에서 빼거나 순서를 바꿀 수 있습니다.`;
  },
  onClose: () => paintRef()
});
q('refChatBtn').addEventListener('click', () => { refAsk.open(); paintRef(); });

async function importRefFile(f) {
  const snap = parseSnapshot(await readText(f).catch(() => ''));
  if (!snap) { q('refFileState').textContent = '상세페이지 생성기 작업 파일이 아닙니다.'; return; }
  try {
    const ref = blueprintFromProject(snap.project);
    setReference(ref);
    /* 같은 회사 작업이니 스타일(판형)도 따라간다 */
    if (ref.preset && PRESETS[ref.preset]) P.draft.preset = ref.preset;
    q('refFileState').textContent = `"${ref.name || '이름 없는 작업'}" 의 구성 ${ref.sections.length}개를 가져왔습니다${ref.preset && PRESETS[ref.preset] ? ` · 스타일 ${PRESETS[ref.preset].name}` : ''}. 글과 사진은 가져오지 않았습니다.`;
  } catch (e) {
    q('refFileState').textContent = e.message;
  }
}
wireDrop(q('refFileDrop'), q('refJson'), importRefFile, false);

q('refList').addEventListener('click', (e) => {
  const r = P.input.reference;
  if (!r) return;
  const mv = e.target.closest('[data-ref-move]');
  const dr = e.target.closest('[data-ref-drop]');
  if (mv) {
    const [i, d] = mv.dataset.refMove.split(':').map(Number);
    const j = i + d;
    if (j < 0 || j >= r.sections.length) return;
    [r.sections[i], r.sections[j]] = [r.sections[j], r.sections[i]];
    setReference(r);
  } else if (dr) {
    r.sections.splice(Number(dr.dataset.refDrop), 1);
    setReference(r);
  }
});
q('refList').addEventListener('change', (e) => {
  const inp = e.target.closest('[data-ref-steps]');
  const r = P.input.reference;
  if (!inp || !r) return;
  const sec = r.sections[Number(inp.dataset.refSteps)];
  sec.steps = inp.value.split(/[\/,·\n]/).map((x) => x.trim()).filter(Boolean);
  if (!sec.steps.length) delete sec.steps;
  sec.items = 0;
  setReference(r);
});
q('refClear').addEventListener('click', () => {
  refShots = [];
  q('refState').textContent = '';
  q('refFileState').textContent = '';
  setReference(null);
});

function paintBrandList() {
  document.getElementById('brandList').innerHTML = listBrands()
    .map((b) => `<option value="${esc(b.name)}">`).join('');
}

/* ================= 1-b 가격표에서 읽기 ================= */

/* 쓸 수 있는 모델 경로. 감지가 끝나기 전에 누르는 경우를 위해 약속을 들고 있는다. */
const aiReady = detectTransport().then((t) => {
  P.ai = t;
  aiKnown = true;
  paintCatalog();
  paintRef();
  if (P.step === 2) paintPlan();
});

let reading = null; /* 읽는 중이면 AbortController */

const gradeInfo = (r) => GRADES[r.grade || 'draft'];

function paintCatalog() {
  const c = P.input.catalog;

  q('specList').innerHTML = c.specs.map((r, i) => `
    <div class="srow${isPriceRow(r) ? ' bad' : ''}">
      <span class="dot ${gradeInfo(r).tone}" title="${gradeInfo(r).label}"></span>
      <input class="txt" data-spec="${i}" data-k="label" value="${esc(r.label)}" placeholder="항목">
      <input class="txt" data-spec="${i}" data-k="value" value="${esc(r.value)}" placeholder="값">
      <button class="x" data-spec-del="${i}" title="지우기">×</button>
    </div>`).join('');

  q('cfeatList').innerHTML = (c.features.length ? '' : '<p class="note">읽은 특징이 없습니다. 가격표에 인쇄된 특징 문구가 없는 제품일 수 있습니다.</p>') + c.features.map((f, i) => `
    <div class="srow">
      <input class="txt" data-cfeat="${i}" value="${esc(f)}" placeholder="특징">
      <button class="x" data-cfeat-del="${i}" title="지우기">×</button>
    </div>`).join('');

  /* 비슷한 행이 여럿이면 하나를 고르거나, 시리즈 전체로 읽을 수 있게 */
  const cands = c.candidates || [];
  q('readCands').innerHTML = cands.length && !c.series
    ? `<span>${c.model ? `<b>${esc(c.model)}</b> 행을 읽었습니다. 다른 행이면 고르세요 —` : '비슷한 행 —'}</span>` +
      [c.model, ...cands].filter(Boolean).map((m) =>
        `<button data-pick="${esc(m)}"${m === c.model ? ' class="on"' : ''}>${esc(m)}</button>`).join('') +
      `<button class="series" data-series="1" title="비슷한 모델 전체를 한 페이지로 — 제품명은 '공통 모델명 시리즈'">시리즈 전체로 읽기</button>`
    : '';

  /* 시리즈 모델별 사양 — 표 그대로 고칠 수 있게 */
  const vt = c.variants || { cols: [], rows: [] };
  q('variantBox').hidden = !vt.rows.length;
  q('variantCount').textContent = vt.rows.length ? `${vt.rows.length}개 모델` : '';
  q('variantTable').innerHTML = vt.rows.length ? `
    <thead><tr><th>모델명</th><th>상품코드</th>${vt.cols.map((col) => `<th>${esc(col)}</th>`).join('')}<th></th></tr></thead>
    <tbody>${vt.rows.map((r, i) => `<tr>
      <td><input data-v="${i}" data-vk="model" value="${esc(r.model)}"></td>
      <td><input data-v="${i}" data-vk="code" value="${esc(r.code)}"></td>
      ${vt.cols.map((_, j) => `<td><input data-v="${i}" data-vj="${j}" value="${esc(r.values[j] || '')}"></td>`).join('')}
      <td class="del"><button class="x" data-v-del="${i}" title="이 모델 빼기">×</button></td></tr>`).join('')}</tbody>` : '';

  /* 웹에서 찾은 특징 — 출처가 딸린다 */
  const web = c.web || [];
  q('webList').innerHTML = web.map((f, i) => `
    <div class="srow">
      <span class="dot warn" title="참고 — 웹에서 찾음"></span>
      <input class="txt" data-web="${i}" value="${esc(f.text)}" placeholder="특징">
      <button class="x" data-web-del="${i}" title="지우기">×</button>
      <span class="srcs">${(f.sources || []).slice(0, 3).map((s) =>
        `<a href="${esc(s.uri)}" target="_blank" rel="noopener">${esc(s.title || s.uri)}</a>`).join('')}</span>
    </div>`).join('');
  q('webCount').textContent = web.length ? `${web.length}개` : '';
  paintWebBtn();

  q('specCount').textContent = `${vt.rows.length ? `${vt.rows.length}개 모델 · ` : ''}사양 ${c.specs.length}줄 · 특징 ${c.features.length + web.length}`;
  q('readNotes').innerHTML = c.notes.map((n) => `<li>${esc(n)}</li>`).join('');
  q('specVerify').hidden = !c.specs.some((r) => (r.grade || 'draft') === 'draft');
  paintReadBtn();
  paintShell();
}

/* ---------- 웹에서 특징 찾기 ----------
   가격표에 특징 문구가 없을 때. 출처가 붙은 것만 받고, 화면에 출처를 보인다. */
let searching = null;

/* 서버가 직접 검색할 수 있나. 아니면 채팅 AI 에 부탁하는 문구를 복사해 준다. */
const canAutoSearch = () => !!(P.ai && P.ai.canSearch);

function paintWebBtn() {
  const c = P.input.catalog;
  const btn = q('webBtn');
  const why = !P.input.name.trim() ? '제품명이 있어야 찾습니다.' : '';
  if (searching) {
    btn.textContent = '멈추기';
    btn.disabled = false;
    q('webState').textContent = `${P.ai.label} 가 웹에서 찾는 중입니다. 20~60초 걸립니다.`;
    return;
  }
  const again = (c.web || []).length;
  btn.textContent = canAutoSearch()
    ? (again ? '다시 찾기' : '웹에서 특징 찾기')
    : (again ? '채팅 AI 로 다시 찾기' : '채팅 AI 로 웹에서 찾기');
  btn.disabled = !!why;
  q('webState').textContent = c.webState || why;
}

const searchKnown = () => {
  const c = P.input.catalog;
  return [...P.input.features, ...c.features, ...c.specs.map((r) => `${r.label} ${r.value}`)].filter(Boolean);
};

/* 채팅 AI 에 부탁 — 문구를 복사하고 붙여 넣을 칸을 연다 */
const webAsk = createChatAsk(q('webAsk'), {
  title: '채팅 AI 로 웹에서 특징 찾기',
  copyText, saveBlob,
  prompt: () => buildChatSearchPrompt({ brand: P.input.brand, name: P.input.name, code: P.input.code, known: searchKnown() }),
  onAnswer: (text) => {
    applySearch(parseChatSearch(text));
    paintCatalog();
    paintInput();
  }
});

function applySearch(r) {
  const c = P.input.catalog;
  c.web = r.features;
  c.webSources = r.sources;
  const dropped = r.found && !r.features.length;
  c.webState = !r.found
    ? '이 모델의 정보를 웹에서 찾지 못했습니다. 특징을 직접 적어 주세요.'
    : dropped
      ? '찾은 내용은 있었지만 출처가 확인되지 않아 쓰지 않았습니다.'
      : `${r.features.length}개를 찾았습니다. 출처를 눌러 확인한 뒤, 맞지 않는 것은 지워 주세요.`;
  if (r.notes.length) c.notes = [...c.notes, ...r.notes.map((n) => `검색: ${n}`)];
}

async function runSearch() {
  const c = P.input.catalog;
  if (!canAutoSearch()) { webAsk.open(); return; }
  if (searching) { searching.abort(); return; }
  searching = new AbortController();
  c.webState = '';
  paintWebBtn();
  try {
    const r = await searchFeatures(P.ai, {
      brand: P.input.brand, name: P.input.name, code: P.input.code, known: searchKnown(), signal: searching.signal
    });
    applySearch(r);
  } catch (e) {
    c.webState = e?.code === 'cancelled' || e?.name === 'AbortError' ? '멈췄습니다.' : errorCopy(e);
  } finally {
    searching = null;
    paintCatalog();
    paintInput();
  }
}

q('webBtn').addEventListener('click', runSearch);

q('webList').addEventListener('input', (e) => {
  const i = e.target.dataset.web;
  if (i === undefined) return;
  P.input.catalog.web[Number(i)].text = e.target.value;
  paintInput();
});
q('webList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-web-del]');
  if (!b) return;
  P.input.catalog.web.splice(Number(b.dataset.webDel), 1);
  paintCatalog();
  paintInput();
});

/* 다른 행을 고르면 그 행으로, "시리즈 전체"면 비슷한 모델 전체를 다시 읽는다 */
q('readCands').addEventListener('click', (e) => {
  if (reading) return;
  /* 채팅 AI 로 읽었으면 다시 읽을 때도 그 길로 */
  const again = (o) => (P.ai && !P.input.catalog.byChat ? readPrice(o) : askPrice(o));
  const s = e.target.closest('[data-series]');
  if (s) { again({ series: true }); return; }
  const b = e.target.closest('[data-pick]');
  if (b) again({ pick: b.dataset.pick });
});

/* 시리즈 모델별 표 고치기 */
q('variantTable').addEventListener('input', (e) => {
  const t = e.target;
  const i = t.dataset.v;
  if (i === undefined) return;
  const row = P.input.catalog.variants.rows[Number(i)];
  if (t.dataset.vk) row[t.dataset.vk] = t.value;
  else row.values[Number(t.dataset.vj)] = t.value;
});
q('variantTable').addEventListener('click', (e) => {
  const b = e.target.closest('[data-v-del]');
  if (!b) return;
  P.input.catalog.variants.rows.splice(Number(b.dataset.vDel), 1);
  paintCatalog();
});

function paintReadBtn() {
  const btn = q('readBtn');
  const chat = q('readChatBtn');
  const c = P.input.catalog;
  const auto = !!P.ai || !aiKnown;
  let why = '';
  if (!P.input.priceTable) why = '가격표 페이지를 먼저 올려 주세요.';
  else if (!P.input.name.trim() && !P.input.code.trim()) why = '제품명이나 상품코드가 있어야 표에서 행을 찾습니다.';

  /* 바로 읽을 수 있는 AI 가 없으면 "채팅 AI 로 읽기"가 큰 단추가 된다 */
  btn.hidden = !auto;
  chat.hidden = !aiKnown || !!reading || readAsk.isOpen;
  chat.disabled = !!why;
  chat.textContent = c.specs.length && !P.ai ? '채팅 AI 로 다시 읽기' : '채팅 AI 로 읽기';

  if (reading) {
    btn.textContent = '멈추기';
    btn.disabled = false;
    q('readState').textContent = `${P.ai.label} 로 읽는 중입니다. 10~60초 걸립니다.`;
    return;
  }
  btn.textContent = c.specs.length ? '다시 읽기' : '가격표에서 읽기';
  btn.disabled = !!why;
  q('readState').textContent = c.state || why;
}

/* 읽은 결과를 1단계 칸에 넣는다. 바로 읽든 채팅 AI 의 답을 붙여 넣든 같은 길로 들어온다.
 * 돌려주는 값: 행은 찾았는데 특징이 하나도 없으면 true */
function applyExtract(r) {
  const c = P.input.catalog;
  c.notes = r.notes;
  c.candidates = r.candidates;
  if (r.series && r.matched) {
    /* 시리즈 — 모델명·상품코드가 여럿. 제품명은 "공통 모델명 시리즈", 상품코드 칸은 비운다(표에 모델마다 있다). */
    const autoCode = P.input.code.trim() && r.variants.rows.some((v) => v.code === P.input.code.trim());
    c.series = true;
    c.model = r.model;
    c.matchedBy = 'series';
    c.variants = r.variants;
    c.specs = r.specs.map((x) => ({ ...x, grade: 'draft' }));
    c.features = r.features;
    c.state = `${r.model || '시리즈'} — ${r.variants.rows.length}개 모델을 읽었습니다. 모델별 표를 원본과 대조해 주세요.`;
    if (r.model && r.model !== P.input.name.trim()) {
      P.input.name = r.model;
      q('prodName').value = r.model;
      c.state += ` 제품명을 "${r.model}" 로 바꿨습니다.`;
    }
    if (autoCode) {
      P.input.code = '';
      q('prodCode').value = '';
      c.state += ' 시리즈라서 상품코드 칸은 비웠습니다(모델별 표에 있습니다).';
    }
  } else if (!r.matched) {
    c.model = '';
    c.matchedBy = '';
    c.state = r.candidates.length
      ? '입력한 제품명과 꼭 맞는 행이 없습니다. 아래 비슷한 행 중에서 고르거나 제품명을 확인해 주세요.'
      : '가격표에서 이 제품의 행을 찾지 못했습니다. 제품명과 상품코드를 확인해 주세요.';
    return false;
  } else {
    c.model = r.model;
    c.matchedBy = r.matchedBy;
    c.series = false;
    c.variants = { cols: [], rows: [] };
    c.specs = r.specs.map((x) => ({ ...x, grade: 'draft' }));
    c.features = r.features;
    /* 시리즈 제품: 입력한 이름과 글자가 다른 행을 골랐으면 그 사실을 말한다 */
    c.state = r.matchedBy === 'similar' && r.model && r.model !== P.input.name.trim()
      ? `입력한 "${P.input.name.trim()}" 과 가장 비슷한 "${r.model}" 행을 읽었습니다. 맞는지 확인하고 원본과 대조해 주세요.`
      : `${r.model || '제품'} 행을 읽었습니다. 원본과 대조해 주세요.`;

    /* 상품코드를 안 적었는데 표에서 읽었으면 채워 준다. 채웠다는 걸 말한다. */
    if (!P.input.code.trim() && /^[-–]/.test(r.code)) {
      c.state += ` 상품코드 앞자리를 읽지 못했습니다("${r.code}"). 가격표를 보고 직접 적어 주세요.`;
    } else if (!P.input.code.trim() && r.code) {
      P.input.code = r.code;
      q('prodCode').value = r.code;
      c.state += ` 상품코드 ${r.code} 를 가져왔습니다.`;
    }
  }
  return !r.features.length && !P.input.features.length;
}
const NO_FEATURES = ' 인쇄된 특징이 없습니다. 아래 "채팅 AI 로 웹에서 찾기"로 채울 수 있습니다.';

async function readPrice({ pick, series } = {}) {
  const c = P.input.catalog;
  reading = new AbortController();
  c.state = '';
  paintReadBtn();

  let needSearch = false;
  try {
    const r = await readCatalog(P.ai, {
      image: P.input.priceTable.url,
      brand: P.input.brand, name: P.input.name, code: P.input.code, pick, series,
      signal: reading.signal
    });
    const bare = applyExtract(r);
    c.byChat = false;
    /* 인쇄된 특징이 없으면 웹에서 찾는다 — 사람이 따로 누르지 않아도 */
    needSearch = bare && !(c.web || []).length && canAutoSearch();
    if (bare && !canAutoSearch() && !(c.web || []).length) c.state += NO_FEATURES;
  } catch (e) {
    c.state = errorCopy(e);
  } finally {
    reading = null;
    paintCatalog();
    paintInput();
  }
  if (needSearch) {
    P.input.catalog.state += ' 인쇄된 특징이 없어 웹에서 찾습니다.';
    paintReadBtn();
    await runSearch();
  }
}

/* 채팅 AI 로 읽기 — 가격표 읽기와 웹에서 특징 찾기를 한 번에 부탁한다 */
let asking = {};
const readAsk = createChatAsk(q('readAsk'), {
  title: '채팅 AI 로 가격표 읽기',
  copyText, saveBlob,
  prompt: () => buildChatExtractPrompt({
    brand: P.input.brand, name: P.input.name, code: P.input.code, ...asking,
    web: !P.input.features.length && !(P.input.catalog.web || []).length
  }),
  images: () => chatPriceImages(P.input.priceTable.url),
  imageName: '가격표 이미지',
  onAnswer: (text) => {
    const c = P.input.catalog;
    const { extract, web } = parseChatExtract(text, { codeHint: P.input.code });
    const bare = applyExtract(extract);
    c.byChat = true;
    if (web && web.features.length) applySearch(web);
    else if (bare && !(c.web || []).length) c.state += NO_FEATURES;
    paintCatalog();
    paintInput();
  },
  onClose: () => paintReadBtn()
});
function askPrice(o = {}) {
  asking = o;
  readAsk.open();
  paintReadBtn();
}
q('readChatBtn').addEventListener('click', () => askPrice());

q('readBtn').addEventListener('click', () => {
  if (reading) { reading.abort(); return; }
  readPrice();
});

q('specList').addEventListener('input', (e) => {
  const t = e.target;
  if (t.dataset.spec === undefined) return;
  const r = P.input.catalog.specs[Number(t.dataset.spec)];
  r[t.dataset.k] = t.value;
  r.grade = 'author'; /* 사람이 고친 값 */
  const row = t.closest('.srow');
  row.classList.toggle('bad', isPriceRow(r));
  const dot = row.querySelector('.dot');
  dot.className = `dot ${GRADES.author.tone}`;
  dot.title = GRADES.author.label;
  q('specVerify').hidden = !P.input.catalog.specs.some((x) => (x.grade || 'draft') === 'draft');
});

q('cfeatList').addEventListener('input', (e) => {
  const i = e.target.dataset.cfeat;
  if (i === undefined) return;
  P.input.catalog.features[Number(i)] = e.target.value;
  paintInput(); /* 특징이 하나라도 있으면 다음 단계로 갈 수 있다 */
});

q('specList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-spec-del]');
  if (!b) return;
  P.input.catalog.specs.splice(Number(b.dataset.specDel), 1);
  paintCatalog();
});
q('cfeatList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cfeat-del]');
  if (!b) return;
  P.input.catalog.features.splice(Number(b.dataset.cfeatDel), 1);
  paintCatalog();
});

q('specAdd').addEventListener('click', () => {
  P.input.catalog.specs.push({ label: '', value: '', grade: 'author' });
  paintCatalog();
  const rows = q('specList').querySelectorAll('.srow');
  rows[rows.length - 1].querySelector('input').focus();
});
q('cfeatAdd').addEventListener('click', () => {
  P.input.catalog.features.push('');
  paintCatalog();
  const rows = q('cfeatList').querySelectorAll('.srow');
  rows[rows.length - 1].querySelector('input').focus();
});

/* 원본과 대조한 값은 확인됨. 대조는 사람이 한다 — 모델이 읽은 값은 틀릴 수 있다. */
q('specVerify').addEventListener('click', () => {
  for (const r of P.input.catalog.specs) if ((r.grade || 'draft') === 'draft') r.grade = 'confirmed';
  paintCatalog();
});

/* ================= 2 초안 ================= */

let planning = null; /* 기획 중이면 AbortController */
let planAskOff = false; /* 기획 부탁 창을 사람이 닫았나 */

/* 프롬프트에 들어가는 제품 정보. 아이콘 프롬프트는 키 색과 바탕의 밝기를 쓴다. */
const product = () => ({
  brand: P.input.brand,
  name: P.input.name,
  code: P.input.code,
  keyColor: P.draft.keyColor,
  darkBg: darkBg((PRESETS[P.draft.preset] || PRESETS.catalog).tokens.bg),
  /* 촬영 장소를 고를 때 공구 종류를 가늠하는 데만 쓴다. 프롬프트에 사실로 넣지 않는다. */
  hints: [...P.input.features, ...(P.input.catalog?.features || []), ...(P.input.catalog?.web || []).map((f) => f.text)]
    .filter(Boolean).join(' ')
});
/* 레퍼런스 구성이 바뀌어도 다시 기획할 때가 된 것이다 */
const factsSig = () => JSON.stringify([buildFacts(P.input).map((f) => f.text), P.input.reference?.sections || null]);

/* 사양표는 문서에 복사해 두지 않고 1단계 값에서 그때그때 만든다.
 * 복사해 두면 1단계에서 고친 값과 어긋난다. */
/* 시리즈 모델별 표 — 1단계 값 그대로, 빈 모델 줄은 뺀다 */
function liveVariants() {
  const v = P.input.catalog.variants || { cols: [], rows: [] };
  const rows = (v.rows || []).filter((r) => String(r.model || '').trim());
  return rows.length ? { cols: v.cols || [], rows } : null;
}

function liveSpecRows() {
  const own = [];
  const brand = P.input.brand.trim();
  const code = P.input.code.trim();
  if (brand) own.push({ label: '브랜드', value: brand, grade: 'author' });
  if (code) own.push({ label: '상품코드', value: code, grade: 'author' });
  const dup = (r) => (code && /상품\s*코드/.test(r.label)) || (brand && /브랜드/.test(r.label));
  return stripPrice([...own, ...P.input.catalog.specs.filter((r) => !dup(r))]);
}

/* 사양표 섹션의 등급은 그 안의 값들에서 나온다 */
function gradeOf(s) {
  if (s.type !== 'spec') return s.grade;
  const cat = P.input.catalog.specs.filter((r) => !isPriceRow(r));
  if (!cat.length) return 'draft';
  if (cat.some((r) => (r.grade || 'draft') === 'draft')) return 'draft';
  return cat.every((r) => r.grade === 'confirmed') ? 'confirmed' : 'author';
}

/* 제품 사진이 바뀌었는지 알아보는 표시 */
const shotsSig = () => P.input.shots.map((x) => `${x.url.length}:${x.url.slice(-24)}`).join('|');

async function refreshColors() {
  /* 불러온 작업에는 File 이 없다 — 저장된 data URL 에서 다시 만든다 */
  const files = P.input.shots.map((x) => x.file || (x.url ? safeBlob(x.url) : null)).filter(Boolean);
  P.draft.colorSig = shotsSig();
  if (!files.length) {
    P.draft.candidates = [];
    return;
  }
  const info = await productColorFromFiles(files);
  if (!info.empty && info.key) {
    P.draft.candidates = info.swatches;
    P.draft.keyColor = info.key;
    P.draft.colorAdjusted = info.adjusted;
  }
}

function setBusy(on, text) {
  q('busy').hidden = !on;
  q('editor').hidden = on;
  paintShell(); /* 기획 중에는 다음 단추를 잠근다 */
  if (text) q('busyText').textContent = text;
}

/* 검증을 거친 기획을 초안으로 */
function applyPlan(plan, by) {
  P.draft.sections = buildFromPlan(P.input, plan);
  P.draft.facts = plan.facts;
  const ref = P.input.reference;
  P.draft.plan = { angle: plan.angle, order: plan.order, notes: plan.notes,
    ref: ref && ref.sections.length ? (ref.from === 'file' ? `이전 작업 "${ref.name || '이름 없음'}"` : '첨부한 레퍼런스') : '' };
  P.draft.mode = 'ai';
  P.draft.by = by;
  P.draft.error = '';
  P.draft.madeText = textSig();
  editor.reset();
}

/* 새 기획으로 바꾸면 사라질 것이 있나 — 초안을 만든 뒤 바뀐 글이나 채운 사진 */
const textSig = () => P.draft.sections.filter((s) => s.type !== 'spec' && s.type !== 'credit')
  .map((s) => `${s.type}:${textOf(s.data)}`).join('\n');
const wouldLose = () => listSlots(P.draft.sections).some((x) => x.filled)
  || (P.draft.madeText === undefined ? P.draft.sections.some((s) => gradeOf(s) === 'author') : P.draft.madeText !== textSig());

/* 채팅 AI 로 기획 — 사실 번호(F1, F2 …)가 답과 맞아야 하니 부탁한 순간의 사실 목록을 함께 저장해 둔다 */
let planSwap = false;
const planAsk = createChatAsk(q('planAsk'), {
  title: '채팅 AI 로 기획하기 — 규칙 초안을 자연스러운 문장으로 바꿉니다',
  tip: 'ChatGPT · Claude · Gemini 어느 것이든 됩니다. 회사에서 허용한 것을 쓰세요.',
  copyText, saveBlob,
  prompt: () => {
    const facts = buildFacts(P.input);
    P.draft.ask = { facts, sig: factsSig() };
    planSwap = false;
    return buildChatPlanPrompt({ brand: P.input.brand, name: P.input.name, code: P.input.code }, facts, P.input.reference);
  },
  onAnswer: (text) => {
    const asked = P.draft.ask || { facts: buildFacts(P.input), sig: factsSig() };
    const who = { brand: P.input.brand, name: P.input.name, code: P.input.code };
    const plan = parseChatPlan(text, asked.facts, who);
    if (wouldLose() && !planSwap) {
      planSwap = true;
      return '고친 글과 채운 사진이 사라집니다. 그래도 바꾸려면 "가져오기"를 한 번 더 누르세요.';
    }
    planSwap = false;
    applyPlan({ ...plan, facts: asked.facts }, '채팅 AI');
    P.draft.sig = asked.sig;
    paintDraft();
    paintShell();
  },
  onClose: () => { planAskOff = true; paintPlan(); }
});
q('planChatBtn').addEventListener('click', () => { planAsk.open(); paintPlan(); });

async function makeDraft({ fresh = false } = {}) {
  await aiReady;
  stampCredit();
  P.draft.error = '';
  P.draft.sections = [];
  paintDraft();
  planning = new AbortController();
  setBusy(true, P.ai ? `${P.ai.label} 가 기획 중입니다` : '초안을 만드는 중입니다');

  /* 대표색은 이 컴퓨터 안에서 바로 나온다. 기획을 기다리지 않는다. */
  const colors = refreshColors();

  try {
    if (P.ai) {
      applyPlan(await planPage(P.ai, P.input, { signal: planning.signal, fresh }), P.ai.label);
    } else {
      planAskOff = false; /* 새 초안이면 기획 부탁 창을 다시 연다 */
      P.draft.sections = buildDraft(P.input, []);
      P.draft.facts = buildFacts(P.input);
      P.draft.plan = null;
      P.draft.mode = 'rules';
      P.draft.madeText = textSig();
      editor.reset();
    }
    P.draft.sig = factsSig();
  } catch (e) {
    if (e && e.code === 'cancelled') { planning = null; setBusy(false); go(1); return; }
    /* 기획이 실패해도 작업이 멈추면 안 된다. 규칙 초안으로 이어 가되 실패를 숨기지 않는다. */
    P.draft.sections = buildDraft(P.input, []);
    P.draft.facts = buildFacts(P.input);
    P.draft.plan = null;
    P.draft.mode = 'rules';
    P.draft.madeText = textSig();
    P.draft.error = `기획에 실패했습니다 — ${errorCopy(e)}`;
    editor.reset();
    P.draft.sig = factsSig();
  }

  await colors;
  planning = null;
  setBusy(false);
  paintDraft();
}

q('busyStop').addEventListener('click', () => planning && planning.abort());

/* 다시 기획하면 손으로 고친 문장이 사라진다. 확인창은 아티팩트에서 안 뜨니 두 번 누르게 한다. */
let replanArmed = null;
q('replan').addEventListener('click', () => {
  if (wouldLose() && !replanArmed) {
    q('replan').textContent = '고친 글과 사진이 사라집니다 — 한 번 더 누르면 다시 기획';
    replanArmed = setTimeout(() => { replanArmed = null; q('replan').textContent = '다시 기획'; }, 5000);
    return;
  }
  clearTimeout(replanArmed);
  replanArmed = null;
  q('replan').textContent = '다시 기획';
  makeDraft({ fresh: true });
});

function paintPlan() {
  const d = P.draft;
  const mode = d.mode === 'ai'
    ? `${d.by || '모델'} 가 입력한 사실을 재구성해 기획했습니다.`
    : d.mode === 'rules'
      ? '규칙으로 만든 초안입니다. 입력한 특징에 순위만 매겨 옮긴 것이라 기획이 아닙니다. 채팅 AI 로 기획하거나, 직접 문장을 고쳐 쓰세요.'
      : '';
  const refLine = d.plan && d.plan.ref ? `\n${d.plan.ref}의 구성(순서 · 배치)을 따랐습니다. 글은 이 제품의 사실로 새로 썼습니다.` : '';
  q('planMode').textContent = (d.error ? `${d.error}\n${mode}` : mode) + refLine;

  const pl = d.plan;
  q('planAngle').textContent = pl && pl.angle ? `기획 의도 — ${pl.angle}` : '';
  q('planRank').innerHTML = pl
    ? pl.order.map((id) => {
        const f = d.facts.find((x) => x.id === id);
        return f ? `<li><span>${esc(f.src)}</span>${esc(f.text)}${srcLink(f)}</li>` : '';
      }).join('')
    : '';
  q('planNotes').innerHTML = pl ? pl.notes.map((n) => `<li>${esc(n)}</li>`).join('') : '';

  const stale = d.sections.length && d.sig && d.sig !== factsSig();
  q('planStale').textContent = stale
    ? '1단계 입력이 기획 뒤에 바뀌었습니다. 다시 기획하면 반영됩니다.' : '';
  q('replan').hidden = !P.ai;
  /* 바로 기획할 AI 가 없으면 부탁 창을 펼쳐 둔다. 닫으면 단추로 다시 연다. */
  if (aiKnown && !P.ai && d.mode === 'rules' && !planning && !planAsk.isOpen && !planAskOff) planAsk.open({ copy: false });
  const pb = q('planChatBtn');
  pb.hidden = !aiKnown || planAsk.isOpen || !d.sections.length;
  pb.textContent = d.mode === 'ai' && !P.ai ? '채팅 AI 로 다시 기획' : '채팅 AI 로 기획';
}

const flagsHtml = (s) => (s.flags || []).map((f) => `<span class="flag">${esc(f)}</span>`).join('');

/* 검색으로 찾은 사실은 출처 링크를 같이 보인다 — 순위·시험 결과 같은 말은 출처가 있어야 쓴다 */
const srcLink = (f) => (f.sources || []).slice(0, 2).map((s) =>
  `<a href="${esc(s.uri)}" target="_blank" rel="noopener" title="${esc(s.title || '')}">출처</a>`).join('');

function basisHtml(s) {
  if (s.type === 'howto') return howtoNote + (P.draft.mode === 'ai' ? basisOnly(s) : '');
  return P.draft.mode === 'ai' ? basisOnly(s) : '';
}
const howtoNote = '<div class="basis gen"><span>확인</span>사용 · 조립 순서는 제품마다 다릅니다. 자사 매뉴얼과 대조해 고쳐 주세요.</div>';
function basisOnly(s) {
  const cited = (s.basis || []).map((id) => P.draft.facts.find((f) => f.id === id)).filter(Boolean);
  if (cited.length) {
    return `<div class="basis"><span>근거</span>${
      cited.map((f) => `<em title="${esc(f.src)}">${esc(f.text)}${srcLink(f)}</em>`).join('')}</div>`;
  }
  if (['problem', 'usecase', 'recommend'].includes(s.type)) {
    return '<div class="basis gen"><span>일반</span>이 공구 종류의 일반적인 현장 이야기입니다. 제품 사실이 아닙니다.</div>';
  }
  return '';
}

function paintDraft() {
  const cs = P.draft.candidates;
  q('swatches').innerHTML = cs.map((s) =>
    `<button class="sw${s.hex === P.draft.keyColor ? ' on' : ''}" data-hex="${s.hex}"
       style="background:${s.hex}"><small>${s.hex}</small></button>`).join('');

  q('colorNote').innerHTML = cs.length
    ? `제품 사진에서 뽑은 후보 ${cs.length}개입니다. 지금 쓰는 색은 <b>${P.draft.keyColor}</b>.` +
      (P.draft.colorAdjusted
        ? ' 사진에서 잰 색이 큰 면으로 깔기엔 어두워서 밝기만 당겼습니다.' : '')
    : '제품 사진이 없어 후보를 뽑지 못했습니다.';

  q('preset').innerHTML = PRESET_KEYS
    .map((k) => `<option value="${k}">${PRESETS[k].name}</option>`).join('');
  q('preset').value = P.draft.preset;
  q('presetNote').textContent = PRESETS[P.draft.preset].for;

  q('secCount').textContent = P.draft.sections.length ? `${P.draft.sections.length}개` : '';
  q('editor').innerHTML = P.draft.sections.map((s, i) => {
    const g = GRADES[gradeOf(s)] || GRADES.draft;
    const label = SECTION_TYPES[s.type]?.label || s.type;
    return `<div class="sec" data-i="${i}">
      <div class="sec-head">
        <span class="dot ${g.tone}" title="${g.label}"></span>
        <span class="sec-name">${label}${s.type === 'point' ? ` ${s.data.no}` : ''}</span>
        <span class="sec-move">
          <button data-move="-1" title="위로"${i === 0 ? ' disabled' : ''}>↑</button>
          <button data-move="1" title="아래로"${i === P.draft.sections.length - 1 ? ' disabled' : ''}>↓</button>
        </span>
      </div>
      <div class="flags" data-flags="${i}">${flagsHtml(s)}</div>
      ${basisHtml(s)}
      ${editableFields(s, i)}
    </div>`;
  }).join('');

  paintGradesOnly();
  paintPlan();
}

/* 섹션마다 고칠 수 있는 글자 칸을 만든다 */
const FIELDS = {
  hero: [['eyebrow', '윗줄'], ['title', '제목']],
  problem: [['kicker', '윗줄'], ['headline', '제목']],
  solutionIntro: [['eyebrow', '윗줄'], ['headline', '제목']],
  featuresGrid: [['headline', '제목']],
  coreSolution: [['specLine', '윗줄'], ['headline', '제목']],
  point: [['headline', '제목'], ['desc', '근거']],
  compare: [['headline', '제목'], ['desc', '설명']],
  cert: [['headline', '제목'], ['note', '안내']],
  usecase: [['headline', '제목']],
  howto: [['headline', '제목']],
  recommend: [['headline', '제목']],
  spec: [['headline', '제목']],
  care: [['headline', '제목']],
  faq: [['headline', '제목']],
  aiNotice: [['text', '문구']]
};

/* 줄바꿈이 든 글은 한 줄짜리 칸에 넣으면 잘려 보인다 */
const rowsFor = (v) => String(v || '').split('\n').length;

function editableFields(s, i) {
  const fs = FIELDS[s.type] || [];
  const rows = fs.map(([k, label]) =>
    `<label class="fl"><span>${label}</span>
      <textarea data-i="${i}" data-k="${k}" rows="${rowsFor(s.data[k])}"
        placeholder="${label}">${esc(s.data[k] || '')}</textarea></label>`).join('');

  /* 항목이 여러 개인 섹션: 특장점·사용 장면·추천은 items, 해결 제시의 아이콘은 icons */
  const list = (arr) => (s.data[arr] || []).map((it, j) => {
    const ta = (k, lab, v) => `<label class="fl sub"><span>${lab}</span>
      <textarea data-i="${i}" data-arr="${arr}" data-item="${j}" data-k="${k}"
        rows="${rowsFor(v)}">${esc(v || '')}</textarea></label>`;
    if (typeof it === 'string') return ta('.', j + 1, it);
    return Object.entries({ label: j + 1, title: '제목', desc: '설명' })
      .filter(([k]) => k in it).map(([k, lab]) => ta(k, lab, it[k])).join('');
  }).join('');

  const spec = s.type === 'spec'
    ? `<p class="note">사양표 ${liveSpecRows().length}줄${liveVariants() ? `과 시리즈 ${liveVariants().rows.length}개 모델 표` : ''}는 1단계에서 읽은 값입니다. 값은 1단계에서 고칩니다.</p>`
    : '';

  return rows + list('items') + list('icons') + spec;
}

q('editor').addEventListener('input', (e) => {
  const t = e.target;
  if (t.tagName !== 'TEXTAREA') return;
  const idx = Number(t.dataset.i);
  const s = P.draft.sections[idx];
  const arr = t.dataset.arr;
  if (arr === undefined) {
    s.data[t.dataset.k] = t.value;
  } else if (t.dataset.k === '.') {
    s.data[arr][Number(t.dataset.item)] = t.value;
  } else {
    s.data[arr][Number(t.dataset.item)][t.dataset.k] = t.value;
  }
  /* 사람이 손댄 문장은 더 이상 초안이 아니다 */
  if (s.grade === 'draft') s.grade = 'author';

  /* 고친 글도 근거 검사를 다시 받는다. 작성자가 숫자를 잘못 쓸 수도 있다. */
  if (P.draft.mode === 'ai') {
    s.flags = flagsFor(s, P.draft.facts, product());
    const box = q('editor').querySelector(`[data-flags="${idx}"]`);
    if (box) box.innerHTML = flagsHtml(s);
  }
  paintGradesOnly();
});

function paintGradesOnly() {
  const counts = {};
  for (const s of P.draft.sections) {
    const g = gradeOf(s);
    counts[g] = (counts[g] || 0) + 1;
  }
  q('grades').innerHTML = Object.entries(GRADES).map(([k, g]) =>
    `<div class="grade"><span class="dot ${g.tone}"></span>${g.label}<b>${counts[k] || 0}</b></div>`
  ).join('');

  const flagged = P.draft.sections.filter((s) => (s.flags || []).length).length;
  q('draftHint').textContent = [
    counts.draft ? `초안 ${counts.draft}개가 아직 작성자 손을 거치지 않았습니다.` : '',
    flagged ? `근거 확인이 필요한 곳이 ${flagged}개 있습니다.` : ''
  ].filter(Boolean).join(' ');

  q('editor').querySelectorAll('.sec').forEach((el, i) => {
    const g = GRADES[gradeOf(P.draft.sections[i])] || GRADES.draft;
    const dot = el.querySelector('.dot');
    dot.className = `dot ${g.tone}`;
    dot.title = g.label;
  });
}

q('editor').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-move]');
  if (!b) return;
  const i = Number(b.closest('.sec').dataset.i);
  const j = i + Number(b.dataset.move);
  if (j < 0 || j >= P.draft.sections.length) return;
  const arr = P.draft.sections;
  [arr[i], arr[j]] = [arr[j], arr[i]];
  renumberPoints();
  paintDraft();
});

/* 포인트 번호는 자리 순서를 따른다 */
function renumberPoints() {
  let n = 0;
  for (const s of P.draft.sections) if (s.type === 'point') s.data.no = ++n;
}

q('swatches').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-hex]');
  if (!b) return;
  P.draft.keyColor = b.dataset.hex;
  paintDraft();
});

q('preset').addEventListener('change', (e) => {
  P.draft.preset = e.target.value;
  q('presetNote').textContent = PRESETS[P.draft.preset].for;
});

/* ================= 3 사진 생성·편집 · 4 저장 ================= */

/* 값만 복제한다. 문자열은 같은 값을 가리킨 채로 둔다 — structuredClone 은 사진 data URL 을
 * 매번 통째로 복사해서, 사진이 여러 장이면 글자 한 자 고칠 때마다 버벅인다. */
const cloneVal = (v) => Array.isArray(v) ? v.map(cloneVal)
  : (v && typeof v === 'object') ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cloneVal(x)]))
  : v;

/* 렌더러에 넘길 모양으로 바꾼다. 상태를 건드리지 않도록 섹션 data 를 복제해서 쓴다.
 * 사진 자리에는 경로(path)를 달아 둔다 — 편집 화면이 그 자리를 찾을 때 쓴다. */
function renderDoc() {
  const sections = P.draft.sections.map((s) => {
    const data = cloneVal(s.data);
    if (s.type === 'spec') { data.rows = liveSpecRows(); data.variants = liveVariants(); }
    return { ...s, grade: gradeOf(s), data };
  });
  for (const { path, img } of listSlots(sections)) img.path = path;

  return {
    product: docProduct(),
    preset: P.draft.preset,
    keyColor: P.draft.keyColor,
    width: P.width,
    sections
  };
}

function docProduct() {
  return {
    brand: P.input.brand,
    brandMark: P.input.brand,
    name: P.input.name,
    model: P.input.name,
    code: P.input.code,
    logo: P.input.logo,
    planner: P.input.planner,
    credit: creditOf()
  };
}

/* 기획 표시는 맨 끝 AI 고지 섹션 안에 함께 있다. 3단계에 들어올 때 문서를 거기에 맞춘다.
 *   · 예전 문서의 따로 떨어진 "기획 표시" 섹션은 지우고, 그 줄을 AI 고지 섹션으로 옮긴다.
 *   · AI 고지가 이미 낱개 개체로 풀려 있으면(3단계에서 한 번 편집) 기획 표시 개체를 그 아래에 붙이고 섹션을 그만큼 늘린다.
 *   · AI 고지를 지운 문서에서만 기획 표시 섹션을 맨 끝에 따로 둔다. */
const CREDIT_GAP = 10;
function ensureCredit() {
  const a = P.draft.sections;
  if (!a.length) return;
  stampCredit();
  const notice = a.find((s) => s.type === 'aiNotice');
  const oldIdx = a.findIndex((s) => s.type === 'credit');
  if (!notice) {
    if (oldIdx < 0) a.push(creditSection());
    return;
  }
  const old = oldIdx >= 0 ? a[oldIdx] : null;
  if (old) a.splice(oldIdx, 1);
  if (!notice.free) return; /* 판형 그대로면 판형이 기획 표시를 그린다 */
  const objs = notice.objects || (notice.objects = []);
  if (objs.some((o) => o.type === 'block' && o.part === 'credit')) return;
  /* 예전 섹션에서 옮겨 온 개체가 있으면 그 크기·가로 위치를, 없으면 오른쪽 아래 기본 자리 */
  const from = old && old.free ? (old.objects || []).find((o) => o.type === 'block' && o.part === 'credit') : null;
  const W = P.width || 860;
  const w = from ? from.w : W - 72;
  const h = from ? from.h : 20;
  const hNow = notice.h || 48;
  objs.push({
    id: 'o' + Math.random().toString(36).slice(2, 9), type: 'block', tpl: true, part: 'credit',
    x: from ? from.x : W - 36 - w, y: hNow - 4, w, h, ...(from && from.style ? { style: from.style } : {})
  });
  notice.h = Math.round(hNow + h + CREDIT_GAP - 4);
}

/* 개체 하나를 다시 그릴 때 쓰는 값 — renderDoc 과 같은 data 를 준다 */
function renderCtx(i) {
  const s = P.draft.sections[i];
  if (!s) return { data: {}, product: docProduct(), i };
  const data = s.type === 'spec' ? { ...s.data, rows: liveSpecRows(), variants: liveVariants() } : s.data;
  return { data, product: docProduct(), i };
}

let fontLink = null;
let extraLink = null;
let allFonts = null;

const linkEl = () => {
  const l = document.createElement('link');
  l.rel = 'stylesheet';
  document.head.appendChild(l);
  return l;
};

/* 편집 화면에서는 고를 수 있는 글꼴을 미리 다 받아 둔다. 골랐을 때 바로 보여야 한다.
 * (내보낼 때는 실제로 쓴 글꼴만 받는다.) */
function ensureFonts() {
  if (allFonts) return;
  allFonts = linkEl();
  allFonts.href = fontsUrl(FONT_CHOICES.map((f) => f.family));
}

const paperOf = () => q(P.step === 4 ? 'paper4' : 'paper3');

function paintSheet() {
  if (P.step < 3) return;
  const { fontLink: href, extraFontLink, css, html } = renderPage(renderDoc());
  fontLink = fontLink || linkEl();
  if (fontLink.href !== href) fontLink.href = href;
  if (extraFontLink) {
    extraLink = extraLink || linkEl();
    if (extraLink.href !== extraFontLink) extraLink.href = extraFontLink;
  }

  let style = document.getElementById('sheet-style');
  if (!style) {
    style = document.createElement('style');
    style.id = 'sheet-style';
    document.head.appendChild(style);
  }
  style.textContent = css;

  /* 쓰지 않는 쪽 화면은 비운다. 사진이 두 번 메모리에 올라가고, 숨은 화면에 같은 글이 남는다. */
  q(P.step === 4 ? 'paper3' : 'paper4').innerHTML = '';
  paperOf().innerHTML = html;

  const slots = listSlots(P.draft.sections);
  const photos = slots.filter((x) => !x.icon);
  const icons = slots.filter((x) => x.icon);
  const n = (arr) => arr.filter((x) => x.filled).length;
  const label = `사진 ${n(photos)}/${photos.length} · 아이콘 ${n(icons)}/${icons.length}`;
  q('slotSum3').textContent = label;
  q('slotSum4').textContent = label;
  q('dims3').textContent = `${P.width}px · ${P.draft.sections.length}섹션`;

  if (P.step === 3) editor.afterPaint();
  if (P.step === 3 && P.draft.sections.some((s) => !s.free && !s.stuck)) scheduleFreeze();
}

/* 3단계에 들어오면 판형 섹션을 낱개 개체로 푼다(web/freeze.js).
 * 글 높이를 재야 하므로 웹폰트가 붙은 뒤에 한다. 먼저 판형 그대로 그려 두고, 풀고 나서 다시 그린다 —
 * 보이는 모양은 같고, 그때부터 하나하나 옮길 수 있다. */
let freezing = null;
const linkReady = (l) => (!l || l.sheet ? Promise.resolve() : new Promise((res) => {
  l.addEventListener('load', res, { once: true });
  l.addEventListener('error', res, { once: true });
  setTimeout(res, 4000);
}));
function scheduleFreeze() {
  if (freezing) return;
  freezing = (async () => {
    try {
      await linkReady(fontLink);
      await linkReady(extraLink);
      const preset = PRESETS[P.draft.preset] || PRESETS.catalog;
      const fams = [preset.fonts.display, preset.fonts.body].map((f) => f.split(',')[0]);
      await Promise.race([
        Promise.all(fams.flatMap((f) => [document.fonts.load(`400 20px ${f}`), document.fonts.load(`700 20px ${f}`)])),
        new Promise((r) => setTimeout(r, 4000))
      ]).catch(() => {});
      await document.fonts.ready;
      if (P.step !== 3) return;
      const targets = P.draft.sections.map((s, i) => (s.free || s.stuck ? -1 : i)).filter((i) => i >= 0);
      if (freezeSections(renderDoc(), P.draft.sections, targets)) paintSheet();
    } finally {
      freezing = null;
    }
  })();
}

/* ---------- 플랫폼 · 확대 (3·4단계가 같이 쓴다) ---------- */
document.querySelectorAll('[data-platform]').forEach((sel) => {
  sel.addEventListener('change', (e) => {
    P.width = { naver: 860, coupang: 780, toss: 1080 }[e.target.value] || 860;
    document.querySelectorAll('[data-platform]').forEach((x) => { x.value = e.target.value; });
    paintSheet();
  });
});

for (const n of ['3', '4']) {
  q(`zoom${n}`).addEventListener('click', (e) => {
    const b = e.target.closest('button[data-z]');
    if (!b) return;
    q(`zoom${n}`).querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    q(`zoomwrap${n}`).style.transform = `scale(${b.dataset.z})`;
  });
}

/* 클립보드가 막힌 환경(아티팩트 틀 안 등)이 있다. 세 단계로 물러선다:
 * clipboard API → 선택해서 복사 → 직접 복사 창. 어디서도 조용히 실패하지 않는다. */
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch { /* 다음 방법 */ }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) return true;
  } catch { /* 다음 방법 */ }

  q('manualText').value = text;
  q('manual').hidden = false;
  q('manualText').focus();
  q('manualText').select();
  return false;
}

q('manualClose').addEventListener('click', () => { q('manual').hidden = true; });

/* 편집기: 글자·사진·아이콘·섹션을 고르고 오른쪽 패널에서 고친다. 자세한 건 editor.js */
const editor = createEditor({
  P, q, esc,
  repaint: () => paintSheet(),
  product,
  copyText,
  readImage: (f) => shrinkImage(f),
  ensureFonts,
  renderCtx,
  canProxy: CAN_EXPORT,
  setPlanner: (v) => { setPlanner(v); q('planner').value = v; paintCredit(); },
  setCredit,
  creditOf
});

document.addEventListener('keydown', (e) => { if (P.step === 3) editor.onKey(e); });

/* ---------- 4 저장 ---------- */
q('toEdit').addEventListener('click', () => go(3));

/* ---- 서버가 없는 창(미리보기 판): 브라우저 안에서 그려서 저장 ----
   로컬 서버의 헤드리스 캡처가 더 정확하지만, 여기서도 같은 이름의 jpg 를 낸다. 파일은 아티팩트의
   downloads 기능으로 건네고(한 번에 zip 하나), 그게 없으면 보통 내려받기, 그것도 막히면 그림을
   오른쪽 클릭으로 저장하게 보여 준다. */
const PLATFORM_WIDTH = { naver: 860, coupang: 780, toss: 1080 };
const PLATFORM_LABEL = { naver: '네이버 스마트 스토어', coupang: '쿠팡', toss: '토스' };
const JPEG_Q = { saver: 0.62, standard: 0.8, original: 0.95 };
let lastExport = null; /* { pages, merged, zipName } — 저장 단추가 다시 쓴다 */

async function saveBlob(name, blob) {
  const dl = await (window.claude?.use ? window.claude.use('downloads').catch(() => null) : null);
  if (dl) {
    try {
      await dl.save({ filename: name, data: blob });
      return 'saved';
    } catch (e) {
      if (e?.code === 'declined') return 'declined';
      if (e?.code === 'rate_limited') throw new Error('저장 창이 이미 열려 있습니다. 먼저 답한 뒤 다시 누르세요.');
      /* 그 밖의 거절은 아래 보통 내려받기로 */
    }
  }
  try {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    return 'saved';
  } catch {
    return 'blocked';
  }
}

function paintGallery(out, info) {
  const items = [...(out.merged ? [out.merged] : []), ...out.pages];
  q('result').innerHTML = `${info}
    <div class="gal-actions">
      <button class="btn primary" data-save="zip">전부 ZIP 으로 저장 (${items.length}장)</button>
      <span class="note">한 장씩 받으려면 그림 아래 단추를, 안 되면 그림에서 오른쪽 클릭 → 이미지 저장.</span>
    </div>
    <div class="gallery">${items.map((p, i) => `
      <figure><img src="${URL.createObjectURL(p.blob)}" alt="${esc(p.name)}" loading="lazy">
        <figcaption>${esc(p.name)} <small>${p.width}×${p.height.toLocaleString()} · ${(p.blob.size / 1024).toFixed(0)}KB</small>
        <button class="btn mini" data-save="${i}">저장</button></figcaption></figure>`).join('')}</div>`;
  q('result').onclick = async (e) => {
    const b = e.target.closest('button[data-save]');
    if (!b || !lastExport) return;
    b.disabled = true;
    try {
      if (b.dataset.save === 'zip') {
        const { zipFiles } = await import('/web/rasterize.js');
        const r = await saveBlob(lastExport.zipName, await zipFiles(items));
        if (r === 'blocked') say('이 창에서는 내려받기가 막혀 있습니다. 그림에서 오른쪽 클릭 → 이미지 저장으로 받아 주세요.');
      } else {
        const p = items[Number(b.dataset.save)];
        const r = await saveBlob(p.name, p.blob);
        if (r === 'blocked') say('이 창에서는 내려받기가 막혀 있습니다. 그림에서 오른쪽 클릭 → 이미지 저장으로 받아 주세요.');
      }
    } catch (err) {
      say(err.message);
    } finally {
      b.disabled = false;
    }
  };
}

async function exportInBrowser() {
  const btn = q('export');
  const platform = document.querySelector('[data-step="4"] [data-platform]').value;
  const width = PLATFORM_WIDTH[platform] || 860;
  const doc = { ...renderDoc(), width };
  btn.disabled = true;
  btn.textContent = '그리는 중…';
  q('result').hidden = false;
  q('result').textContent = '준비 중…';
  try {
    assertNoPrice(doc); /* 마지막 관문 — 가격이 남아 있으면 멈춘다 */
    const { rasterizePage } = await import('/web/rasterize.js');
    const out = await rasterizePage(renderPage(doc), {
      width, jpegQuality: JPEG_Q[q('quality').value] || 0.92, merge: q('merge').checked,
      onProgress: (t) => { q('result').textContent = t; }
    });
    const name = [P.input.brand, P.input.name].filter((s) => String(s || '').trim()).join('-').replace(/[\\/:*?"<>|]+/g, '') || '상세페이지';
    lastExport = { ...out, zipName: `${name}-${platform}.zip` };

    const slots = listSlots(P.draft.sections);
    const emptyPhotos = slots.filter((x) => !x.icon && !x.filled).length;
    const flagged = P.draft.sections.filter((s) => (s.flags || []).length).length;
    const drafts = P.draft.sections.filter((s) => gradeOf(s) === 'draft').length;
    const total = out.pages.reduce((a, p) => a + p.height, 0);
    const info = [
      `<b>${esc(PLATFORM_LABEL[platform] || platform)}</b> ${width}px · ${out.pages.length}장 · 전체 높이 ${total.toLocaleString()}px · 브라우저에서 그림`,
      out.fontsEmbedded < out.fontsWanted ? `<span class="warn">글꼴 ${out.fontsWanted - out.fontsEmbedded}개를 못 받아 그 글은 기본 글꼴로 나갔습니다.</span>` : '',
      drafts ? `<span class="warn">초안 상태인 문장이 ${drafts}개 남아 있습니다. 작성자가 확인한 뒤 내보내세요.</span>` : '',
      emptyPhotos ? `<span class="warn">사진이 비어 있는 곳 ${emptyPhotos}군데는 자리 표시로 나갔습니다.</span>` : '',
      flagged ? `<span class="warn">근거 확인이 필요한 섹션 ${flagged}개가 남아 있습니다.</span>` : '',
      P.draft.sections.some((s) => s.type === 'credit' || s.type === 'aiNotice') && !P.input.planner
        ? '<span class="warn">기획자 이름이 비어 있어 맨 아래에 “OOO” 로 나갔습니다. 1단계에서 적어 주세요.</span>' : ''
    ].filter(Boolean).join('<br>');
    paintGallery(lastExport, info);
  } catch (err) {
    q('result').innerHTML = `<span class="warn">${esc(err.message)}</span>`;
  } finally {
    btn.disabled = false;
    btn.textContent = '이미지로 저장';
  }
}

if (!CAN_EXPORT) {
  q('export').title = '브라우저 안에서 그려서 저장합니다. 로컬 서버의 캡처가 더 정확합니다.';
}

q('export').addEventListener('click', async () => {
  if (!CAN_EXPORT) return exportInBrowser();
  const btn = q('export');
  btn.disabled = true;
  btn.textContent = '저장하는 중…';
  q('result').hidden = false;
  q('result').textContent = '헤드리스 브라우저로 찍는 중입니다…';
  try {
    const res = await fetch('/api/export', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doc: renderDoc(),
        platform: document.querySelector('[data-step="4"] [data-platform]').value,
        quality: q('quality').value,
        merge: q('merge').checked
      })
    });
    const r = await res.json();
    if (r.error) throw new Error(r.error);

    const slots = listSlots(P.draft.sections);
    const emptyPhotos = slots.filter((x) => !x.icon && !x.filled).length;
    const emptyIcons = slots.filter((x) => x.icon && !x.filled).length;
    const flagged = P.draft.sections.filter((s) => (s.flags || []).length).length;
    q('result').innerHTML = [
      `<b>${esc(r.platform)}</b> ${r.width}px · ${r.pages}장 · 전체 높이 ${r.totalHeight.toLocaleString()}px`,
      `→ <code>${esc(r.outDir)}/</code>`,
      r.warning ? `<span class="warn">${esc(r.warning)}</span>` : '',
      emptyPhotos ? `<span class="warn">사진이 비어 있는 곳 ${emptyPhotos}군데는 자리 표시로 나갔습니다.</span>` : '',
      emptyIcons ? `<span class="warn">아이콘이 비어 있는 곳 ${emptyIcons}군데는 점선 상자로 나갔습니다.</span>` : '',
      flagged ? `<span class="warn">근거 확인이 필요한 섹션 ${flagged}개가 남아 있습니다.</span>` : '',
      P.draft.sections.some((s) => s.type === 'credit' || s.type === 'aiNotice') && !P.input.planner
        ? '<span class="warn">기획자 이름이 비어 있어 맨 아래에 “OOO” 로 나갔습니다. 1단계에서 적어 주세요.</span>' : ''
    ].filter(Boolean).join('<br>');
  } catch (err) {
    q('result').innerHTML = `<span class="warn">${esc(err.message)}</span>`;
  } finally {
    btn.disabled = !CAN_EXPORT;
    btn.textContent = '이미지로 저장';
  }
});

/* ================= 작업 저장 · 불러오기 =================
   작업은 바뀔 때마다 이 브라우저에 자동 저장된다. 파일·클립보드로 내보내면 다른 창(미리보기 판 ↔ 로컬 서버)으로 옮긴다. */

function safeBlob(url) {
  try { return dataUrlToBlob(url); } catch { return null; }
}

function say(msg) {
  let el = document.querySelector('.toast');
  if (!el) {
    el = document.createElement('div');
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add('on');
  clearTimeout(say.t);
  say.t = setTimeout(() => el.classList.remove('on'), 4200);
}

/* 노란 띠로 묻는다. confirm() 은 아티팩트 창에서 안 뜬다. */
function ask(text, yesLabel, onYes) {
  q('resumeText').textContent = text;
  q('resumeYes').textContent = yesLabel;
  q('resumeNo').textContent = '취소';
  q('resume').hidden = false;
  ask.onYes = onYes;
}
q('resumeYes').addEventListener('click', () => { q('resume').hidden = true; const f = ask.onYes; ask.onYes = null; if (f) f(); });
q('resumeNo').addEventListener('click', () => { q('resume').hidden = true; ask.onYes = null; });

/* 스냅샷 → 화면. 새 판에 없던 칸은 기본값으로 채운다. */
function restore(snap) {
  const fresh = newProject();
  const p = snap.project;
  reading?.abort?.();
  searching?.abort?.();
  planning?.abort?.();
  P.step = 1;
  P.input = { ...fresh.input, ...(p.input || {}), catalog: { ...fresh.input.catalog, ...((p.input || {}).catalog || {}) } };
  P.input.shots = (P.input.shots || []).filter((s) => s && s.url).map((s) => ({ url: s.url }));
  P.input.features = parseFeatures(P.input.featText || '');
  P.draft = { ...fresh.draft, ...(p.draft || {}) };
  P.width = p.width || fresh.width;
  P.handoff = !!p.handoff;
  refShots = [];
  for (const box of [readAsk, webAsk, refAsk, planAsk]) if (box.isOpen) box.close();
  planAskOff = false;
  /* 글 칸은 문서에서 다시 채운다 */
  q('brandName').value = P.input.brand || '';
  q('prodName').value = P.input.name || '';
  q('prodCode').value = P.input.code || '';
  q('featText').value = P.input.featText || '';
  q('planner').value = P.input.planner || '';
  setPlanner(P.input.planner || '');
  P.draft.credit = { ...fresh.draft.credit, ...((p.draft || {}).credit || {}) };
  paintCredit();
  editor.reset();
  paintCatalog();
  paintInput();
  if (P.draft.sections.length) paintDraft();
  const step = Math.max(1, Math.min(4, Number(p.step) || 1));
  go(step > 1 && !P.draft.sections.length ? 1 : step);
  say(P.handoff
    ? `${describe(snap)} — 불러왔습니다. 입력·기획은 작성자가 잠갔습니다. 3단계에서 고치고 4단계에서 저장하세요.`
    : `${describe(snap)} — 불러왔습니다.`);
}

/* 작업 파일 건네기 — 아티팩트의 downloads 기능 → 보통 내려받기 → 그것도 막히면 클립보드 */
async function saveSnapshot(snap, what) {
  const text = JSON.stringify(snap);
  const name = fileName(snap);
  const dl = await (window.claude?.use ? window.claude.use('downloads').catch(() => null) : null);
  if (dl) {
    try {
      await dl.save({ filename: name, data: text });
      say(`${what} 파일로 저장했습니다 — ${name}`);
      return;
    } catch (e) {
      if (e?.code === 'declined') { say('저장을 취소했습니다.'); return; }
      /* 그 밖에는 아래 길로 */
    }
  }
  if (download(snap)) { say(`${what} 파일로 저장했습니다 — ${name}. 다른 창에서 "작업 ▾ → 파일 불러오기"로 엽니다.`); return; }
  const ok = await copyToClipboard(snap);
  say(ok ? `이 창에서는 파일을 내려받을 수 없어 클립보드로 복사했습니다 (${Math.round(text.length / 1024).toLocaleString()}KB). 다른 창에서 "붙여넣기로 불러오기".`
    : '파일도 클립보드도 막혀 있습니다.');
}

function loadSnapshot(snap, how) {
  if (!snap) { say(`${how}에서 작업 파일을 찾지 못했습니다. "작업 ▾ → 파일로 저장/클립보드로 복사" 로 만든 것이어야 합니다.`); return; }
  if (hasWork(snapshot(P).project)) {
    ask(`지금 작업을 "${describe(snap)}" 으로 바꿉니다. 지금 작업은 사라집니다.`, '바꾸기', () => restore(snap));
  } else {
    restore(snap);
  }
}

/* 메뉴 */
const menu = q('workMenu').querySelector('.menu-list');
q('workBtn').addEventListener('click', (e) => { e.stopPropagation(); menu.hidden = !menu.hidden; });
document.addEventListener('click', (e) => { if (!e.target.closest('[data-el="workMenu"]')) menu.hidden = true; });
menu.addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-work]');
  if (!b) return;
  menu.hidden = true;
  const act = b.dataset.work;
  if (act === 'download' || act === 'copy' || act === 'handoff') {
    const snap = snapshot(P, { handoff: act === 'handoff' });
    if (!hasWork(snap.project)) { say('저장할 작업이 아직 없습니다.'); return; }
    if (act === 'handoff' && !P.draft.sections.length) { say('초안이 있어야 편집·저장 전용으로 넘길 수 있습니다. 2단계까지 먼저 만들어 주세요.'); return; }
    if (act === 'download') {
      await saveSnapshot(snap, '작업을');
    } else if (act === 'handoff') {
      await saveSnapshot(snap, '편집·저장 전용 작업을');
    } else {
      const ok = await copyToClipboard(snap);
      say(ok ? `작업을 복사했습니다 (${Math.round(JSON.stringify(snap).length / 1024).toLocaleString()}KB). 다른 창에서 "작업 ▾ → 붙여넣기로 불러오기".`
        : '복사하지 못했습니다. 브라우저가 클립보드 쓰기를 막았습니다.');
    }
  } else if (act === 'open') {
    q('workFile').click();
  } else if (act === 'paste') {
    q('pasteArea').value = '';
    q('pasteBox').hidden = false;
    q('pasteArea').focus();
  } else if (act === 'new') {
    if (!hasWork(snapshot(P).project)) return;
    ask('지금 작업을 지우고 새로 시작합니다.', '새로 시작', async () => {
      await clearAutosave();
      location.reload();
    });
  }
});

q('workFile').addEventListener('change', async () => {
  const f = q('workFile').files[0];
  q('workFile').value = '';
  if (!f) return;
  loadSnapshot(parseSnapshot(await readText(f).catch(() => '')), '파일');
});
/* 작업 파일(.json)을 창 어디에나 끌어다 놓아도 된다 */
document.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
document.addEventListener('drop', async (e) => {
  if (e.target.closest && e.target.closest('[data-el="refFileDrop"]')) return; /* 레퍼런스로 가져오는 파일 */
  const f = [...(e.dataTransfer?.files || [])].find((x) => /\.json$/i.test(x.name) || x.type === 'application/json');
  if (!f) return;
  e.preventDefault();
  e.stopPropagation();
  loadSnapshot(parseSnapshot(await readText(f).catch(() => '')), '끌어다 놓은 파일');
}, true);

q('pasteLoad').addEventListener('click', () => {
  const snap = parseSnapshot(q('pasteArea').value.trim());
  q('pasteBox').hidden = true;
  loadSnapshot(snap, '붙여 넣은 글');
});
q('pasteClose').addEventListener('click', () => { q('pasteBox').hidden = true; });
/* 붙여넣기 칸을 열지 않고 그냥 Ctrl+V 해도 작업 파일이면 받는다 */
document.addEventListener('paste', (e) => {
  if (!q('pasteBox').hidden) return;
  const t = e.clipboardData?.getData('text/plain') || '';
  if (!t.startsWith('{"app":"cretec-detail"')) return;
  e.preventDefault();
  e.stopPropagation();
  loadSnapshot(parseSnapshot(t), '붙여 넣은 글');
}, true);

/* 자동 저장 — 무엇이든 바뀌면 1.5초 뒤 */
for (const t of ['input', 'change', 'pointerup', 'keyup', 'drop', 'paste']) {
  document.addEventListener(t, () => scheduleAutosave(P), true);
}
document.addEventListener('visibilitychange', () => { if (document.hidden) autosave(P); });
window.addEventListener('pagehide', () => autosave(P));

/* ================= 시작 ================= */
paintCredit();
paintBrandList();
paintCatalog();
paintInput();
go(1);

/* 지난 작업이 있으면 묻는다 */
loadAutosave().then((snap) => {
  if (!snap || hasWork(snapshot(P).project)) return;
  ask(`지난 작업이 있습니다 — ${describe(snap)}`, '이어서 하기', () => restore(snap));
  q('resumeNo').textContent = '새로 시작';
});
