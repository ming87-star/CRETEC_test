/* 채팅 AI 에 부탁하는 창 — ① 문구 복사 → ② 이미지 복사 → ③ 답 붙여넣기
 *
 * API 키도 로그인도 없이 AI 를 쓰는 길이다. 가격표 읽기 · 웹에서 특징 찾기 · 레퍼런스 구성 읽기 ·
 * 기획이 모두 이 창 하나를 쓴다. 무엇을 묻고 답을 어떻게 읽는지는 src/chat.js 에 있다.
 *
 * 손이 가는 일을 줄이려고:
 *   - 창을 열면 문구가 바로 복사된다(누른 단추에 이어서 열릴 때만. 브라우저가 그때만 허락한다).
 *   - 답을 붙여 넣으면 "가져오기"를 누르지 않아도 바로 읽는다.
 *   - 이미지 복사가 막힌 창에서는 파일로 내려준다.
 */

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/* spec: { title, tip?, prompt(), images()?, imageName, onAnswer(text), onClose? }
 *   prompt    → 부탁 문구(글)
 *   images    → [Blob(PNG)] — 없으면 ② 가 안 보인다
 *   onAnswer  → 답을 읽어 화면에 넣는다. 못 읽으면 Error 를 던진다(그 글이 그대로 보인다) */
export function createChatAsk(root, { copyText, saveBlob, ...spec }) {
  let blobs = [];
  let session = 0;

  root.classList.add('chatask');
  root.hidden = true;
  root.innerHTML = `
    <div class="ca-head"><b>${esc(spec.title)}</b><button type="button" class="x" data-ca="close" title="닫기">×</button></div>
    <ol class="ca-steps">
      <li data-ca-step="1"><i>1</i><div><button type="button" class="btn mini" data-ca="prompt">부탁 문구 복사</button>
        <span>채팅 AI 새 대화에 붙여넣기</span></div></li>
      <li data-ca-step="2" hidden><i>2</i><div><span class="ca-imgs"></span>
        <span>같은 칸에 이어서 붙여넣고 보내기</span></div></li>
      <li data-ca-step="3"><i>3</i><div><textarea class="txt" rows="3" spellcheck="false"
        placeholder="채팅 AI 의 답을 복사해 여기에 Ctrl+V — 붙여 넣으면 바로 읽습니다"></textarea>
        <div class="rowbtns"><button type="button" class="btn mini" data-ca="load">가져오기</button></div></div></li>
    </ol>
    <p class="ca-msg" role="status"></p>
    <p class="ca-tip">${esc(spec.tip || '웹 검색이 되는 채팅 AI(ChatGPT · Claude · Gemini)를 쓰세요. 회사에서 허용한 것이어야 합니다.')}</p>`;

  const $ = (s) => root.querySelector(s);
  const area = $('textarea');
  const step = (n) => $(`[data-ca-step="${n}"]`);
  const done = (n, on = true) => step(n).classList.toggle('done', on);
  const msg = (text, bad = false) => { const m = $('.ca-msg'); m.textContent = text; m.classList.toggle('bad', bad); };

  async function copyPrompt() {
    let text;
    try { text = spec.prompt(); } catch (e) { msg(e.message, true); return false; }
    const ok = await copyText(text);
    done(1, ok);
    $('[data-ca="prompt"]').textContent = ok ? '복사됨 ✓ 다시 복사' : '부탁 문구 복사';
    if (ok) msg('부탁 문구를 복사했습니다. 채팅 AI 새 대화에 붙여 넣으세요.');
    return ok;
  }

  function paintImages() {
    const many = blobs.length > 1;
    $('.ca-imgs').innerHTML = blobs.map((_, i) =>
      `<button type="button" class="btn mini" data-ca-img="${i}">${esc(spec.imageName || '이미지')}${many ? ` ${i + 1}` : ''} 복사</button>`).join(' ');
  }

  async function copyImage(i, btn) {
    const blob = blobs[i];
    if (!blob) return;
    const name = `${(spec.imageName || '이미지').replace(/\s+/g, '-')}${blobs.length > 1 ? `-${i + 1}` : ''}.png`;
    let how = '';
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      how = 'copied';
    } catch {
      const r = await saveBlob(name, blob).catch(() => 'blocked');
      how = r === 'saved' ? 'saved' : 'blocked';
    }
    if (how === 'blocked') { msg('이미지 복사가 막혀 있습니다. 원본 파일을 채팅 AI 에 직접 끌어다 놓아 주세요.', true); return; }
    btn.classList.add('ok');
    btn.textContent = `${btn.textContent.replace(/ ?✓$/, '')} ✓`;
    const left = root.querySelectorAll('[data-ca-img]:not(.ok)').length;
    if (!left) done(2);
    msg(how === 'saved'
      ? `이 창에서는 이미지 복사가 막혀 파일로 저장했습니다 — ${name}. 그 파일을 채팅 AI 에 끌어다 놓으세요.`
      : left ? '복사했습니다. 붙여 넣은 뒤 다음 이미지도 복사해 이어서 붙여 넣으세요.' : '복사했습니다. 채팅 AI 에 이어서 붙여 넣고 보내세요.');
  }

  function load() {
    try {
      const keep = spec.onAnswer(area.value);
      if (keep) { msg(keep, true); return; }   /* 한 번 더 확인이 필요하다는 말 */
      close();
    } catch (e) {
      msg(e.message, true);
    }
  }

  /* copy: 누른 단추에 이어서 열릴 때 true — 문구를 바로 복사한다 */
  async function open({ copy = true } = {}) {
    const mine = ++session;
    root.hidden = false;
    area.value = '';
    done(1, false); done(2, false);
    $('[data-ca="prompt"]').textContent = '부탁 문구 복사';
    msg('');
    step(2).hidden = !spec.images;
    step(3).querySelector('i').textContent = spec.images ? '3' : '2';
    /* 복사는 누른 순간에만 허락된다. 이미지 준비를 기다리지 않는다. */
    const copied = copy ? copyPrompt() : null;
    if (spec.images) {
      blobs = [];
      paintImages();
      try {
        const list = await spec.images();
        if (mine !== session) return;
        blobs = list;
        paintImages();
      } catch (e) { msg(`이미지를 준비하지 못했습니다 — ${e.message}`, true); }
    }
    await copied;
  }
  function close() {
    session++;
    root.hidden = true;
    blobs = [];
    spec.onClose?.();
  }

  root.addEventListener('click', (e) => {
    const img = e.target.closest('[data-ca-img]');
    if (img) { copyImage(Number(img.dataset.caImg), img); return; }
    const b = e.target.closest('[data-ca]');
    if (!b) return;
    if (b.dataset.ca === 'close') close();
    if (b.dataset.ca === 'prompt') copyPrompt();
    if (b.dataset.ca === 'load') load();
  });
  /* 붙여 넣으면 바로 읽는다. 이 칸의 붙여넣기가 창 전체의 작업 불러오기로 새지 않게 막는다. */
  area.addEventListener('paste', (e) => { e.stopPropagation(); setTimeout(load, 0); });

  return { open, close, get isOpen() { return !root.hidden; } };
}
