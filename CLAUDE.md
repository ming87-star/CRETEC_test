# 인수인계 — 크레텍 공구 상세페이지 생성기

이 파일은 새 세션의 Claude 가 처음 읽는 안내서다. 앞선 대화(개인 계정)에서 정한 규칙과 결정을 모았다.
작업자는 개발자가 아니다. **한국어로, 짧고 쉬운 말로** 답하고, 가능하면 그림·예시로 보여 준다.

## 무엇을 만드는가

제품 사진 + 카탈로그 가격표 캡처 → 쇼핑몰 상세페이지(네이버 860 · 쿠팡 780 · 토스 1080px) 이미지.
흐름: **1 입력 → 2 초안(기획) → 3 사진 생성·편집 → 4 저장**. 자세한 사용법은 `README.md`.

## 절대 규칙 (어기면 안 됨)

1. **가격은 정보가 있어도 상세페이지에 절대 넣지 않는다.** 사양 줄 · 글 · 시리즈 표 모두. (`src/project.js` 의 `isPriceRow` · `assertNoPrice` · `stripPrice`, 웹 검색 결과에서도 가격 글은 버린다)
2. **순위 · 시험 데이터 같은 민감한 정보는 출처를 꼭 남긴다.** 웹에서 찾은 특징은 https 출처가 있는 것만 쓰고 등급은 '참고'.
3. **최종 문구는 작성자의 것.** AI 는 초안만 만든다. AI 문장은 '초안' 등급으로 표시되고, 사실 목록에 없는 숫자 · 인증 · 순위 · 비교 · "최고/1위" 는 쓰지 못하게 프롬프트와 근거 검사(`flagsFor`)로 막는다.
4. **웹 검색은 일반 지식 확인용**으로만.
5. **API 키는 git 에 안 올라가는 `.env.local` 에만.** 브라우저로 내려보내지 않는다. 서버(`server.js`)만 Gemini 를 부른다.
6. 커밋 · 문서 · 코드 주석에 **AI 모델 이름을 넣지 않는다.**
7. **레퍼런스(다른 회사 상세페이지)는 구성만** 가져온다 — 섹션 순서 · 역할 · 배치 · 항목 수 · 사진 성격 · 사용 방법 단계 주제. 글 · 사진 · 숫자는 가져오지 않는다(`src/plan.js` 의 `cleanBlueprint` 가 숫자와 단위를 지운다). 첨부한 캡처는 작업 파일에 남기지 않는다.

## 페이지 규칙 (작업자가 정한 것)

- **기획 표시**: 페이지 맨 아래 마지막 섹션(AI 안내 문구) 안에 `기획 : OOO, 서민규 (26.11월)`.
  - OOO = 1단계 기획자 이름, "서민규" = 함께(기본값, 비우면 빠짐, `FIXED_PLANNER`).
  - 잠그지 않는다 — 1단계와 3단계 패널에서 고칠 수 있다. 최초 기획월은 초안을 만들 때 찍힌다.
  - **추가 수정**을 체크하면 `기획 : OOO, 서민규 (26.11월 / 26.12월 수정)`.
- **시리즈 제품**: 이름은 `공통 모델명 + 시리즈`. 모델별 사양 표를 페이지에 넣는다(가격 열 없음).
- **상품코드 앞자리 생략 규칙**: 가격표에서 같은 표의 첫 줄만 `585-0011` 처럼 전체가 있고 다음 줄은 `-6778` 처럼 뒷자리만 있다 → 위쪽 가장 가까운 전체 코드의 앞자리를 붙여 복원(`CODE_RULE`).
- **말투**: 국내 쇼핑몰의 자연스러운 한국어. 조사 빼고 단어만 나열 금지, 번역투 · 느낌표 · 영어 캐치프레이즈 금지. 문제 섹션 제목은 존댓말 의문문.
- **스튜디오 사진 프롬프트**는 페이지 안에서 바닥 · 빛 · 톤이 겹치지 않게 돌려 쓴다(`src/prompt.js` 의 `STUDIO`). 사용 방법 단계 사진은 반대로 같은 작업대 · 같은 각도로 맞춘다.
- **사용 · 조립 방법(howto)** 섹션은 2단계에서 항상 "자사 매뉴얼과 대조" 표시가 붙는다.
- **아이콘 시트 붙여넣기**: 3개는 한 줄, 4개 이하는 그 수만큼, 5개 이상은 3열(6개=3×2, 9개=3×3)로 생성하게 하고, 붙여 넣으면 자동으로 나눈다(`web/iconsheet.js`).

## 어디서 돌아가는가

| | 쓰는 사람 | AI | 비고 |
|---|---|---|---|
| **Claude 아티팩트** | 작성자(기획까지) | 보는 사람의 Claude (`window.claude.use('sample')`) | 웹 검색 없음 → "검색 부탁 문구 복사 → 채팅 AI 답 붙여넣기"로 대신 |
| **로컬 서버** `npm start` (127.0.0.1:4173) | 작성자 PC (Windows, `C:\상세페이지`) | Gemini (`.env.local` 의 `GEMINI_API_KEY`) | 웹 검색 · 헤드리스 캡처 저장 가능 |
| **공용 주소** https://detailpage.cretec.workers.dev | 동료 누구나(로그인 없음) | 채팅 AI 에 복사 · 붙여넣기 | Cloudflare Workers 정적 호스팅. GitHub 아이디가 안 보이게 하려고 만든 주소 |
| **HTML 한 파일** `dist-onefile/` | 파일을 받은 사람 | 채팅 AI 에 복사 · 붙여넣기 | 더블클릭으로 열린다. `node scripts/build-web.js --onefile` (약 15MB) |

- **채팅 AI 로 하기**(복사 · 붙여넣기)는 AI 가 없는 화면의 주된 길이고, AI 가 있는 화면에도 보조 단추로 있다. 문구와 답 읽기는 `src/chat.js`, 창은 `web/chatask.js`.
- 아티팩트 · 공용 주소에서는 4단계 저장이 브라우저 안에서 그림을 그려 ZIP 으로 내려받는다(`web/rasterize.js`).
- 작업은 브라우저 IndexedDB 에 자동 저장되고 **주소(출처)마다 따로**다. 다른 주소로 옮길 때는 `작업 ▾ → 파일로 저장(.json)` → 새 주소에서 `파일 불러오기`.
- `작업 ▾ → 편집·저장 전용으로 내보내기`: 받는 사람은 1 · 2단계가 잠기고 3단계부터 연다(`project.handoff`).
- 브랜드 로고 라이브러리 · 기획자 이름은 localStorage 라 주소마다 다시 넣어야 한다.

## 빌드 · 배포

- 작업 브랜치: **`claude/tool-product-detail-page-traswv`**. Cloudflare 가 이 브랜치에 push 될 때 공용 주소로 자동 배포했다(다른 브랜치로 옮기면 Cloudflare 대시보드 → Workers → detailpage → 설정 → 빌드의 브랜치도 바꿔야 한다).
- Cloudflare 빌드 명령 `node scripts/build-web.js --site`, 배포 `npx wrangler deploy` (`wrangler.jsonc`). `wrangler` 는 devDependency 이고 package-lock 에 있어야 `npm ci` 가 통과한다.
- **아티팩트 게시**: `npm install --ignore-scripts` → `node scripts/build-web.js` (인자 없음 = 아티팩트용) → `dist/index.html` 을 게시하고 `dist/` 의 나머지(app.js · app.css · editor.js · objects.js · freeze.js · store.js · rasterize.js · iconsheet.js · drop.js · chatask.js · config.js · `src/*.js` · `fonts/*`)를 같은 경로로 함께 올린다.
  - 필요한 기능(capabilities): `sample` (`{"images": true}`) 와 `downloads`.
  - 아티팩트는 다른 호스트로 요청을 못 보낸다(CSP). `fetch(data:)` 도 막혀서 `dataUrlToBlob` 으로 직접 푼다.
  - 회사 계정에서 새로 게시하면 주소가 새로 생긴다. 동료에게 새 링크를 공유한다.
- 글꼴: `web/fonts/*.woff2` 는 git 에 들어 있다(호스팅 빌드에 필요). 다시 만들 때만 `node scripts/fetch-fonts.mjs` (pyftsubset 필요).

## 코드 지도

- `src/project.js` 문서 모양(`newProject`) · 가격 차단 · 초안 가능 여부
- `src/plan.js` 모든 프롬프트와 답 검증 — 가격표 읽기(`buildExtractPrompt`/`parseExtract`, 시리즈 · 코드 앞자리), 웹 특징(`buildSearchPrompt`, 수동 `buildManualSearchPrompt`), 기획(`buildPlanPrompt`/`parsePlan`, `PLAN_TYPES`), 레퍼런스(`buildReferencePrompt`/`parseReference`/`blueprintFromProject`)
- `src/chat.js` 채팅 AI 에 부탁하는 문구와 붙여 넣은 답 검사(엉뚱한 답 · 끊긴 답 알려 주기)
- `src/ai.js` 전송(아티팩트 sample / 서버 Gemini), 큰 이미지를 띠로 자르기, 채팅용 가격표 이미지 · 레퍼런스 모음판
- `src/draft.js` 기획 결과 → 섹션(사진 자리 `SLOT`, 배치 리듬 `applyRhythm`, 레퍼런스 배치 `applyBlueprint`)
- `src/render.js` 섹션 판형 HTML/CSS, `LAYOUTS`, 기획 표시(`creditParts`)
- `src/sections.js` 섹션 종류 목록 · 근거 등급 · `src/presets.js` 스타일 4종 · `src/prompt.js` 사진 · 아이콘 프롬프트
- `web/app.js` 1 · 2 · 4단계 화면, `web/editor.js` + `web/objects.js` 3단계 편집기(PowerPoint 처럼), `web/freeze.js` 판형 → 낱개 개체, `web/store.js` 저장 · 불러오기, `web/rasterize.js` 브라우저 저장, `web/chatask.js` 채팅 AI 부탁 창
- `server.js` + `server/gemini.js` 로컬 서버, `scripts/export.js` 헤드리스 캡처
- `docs/기획서.md` 전체 설계(회사 계정에서 그대로 다시 만들 때의 기준), `docs/프롬프트-템플릿.md` 프롬프트 설계 기록, `docs/상세페이지-생성기-한장요약.pptx` 사업계획서용 한 장 요약

## 확인하는 법

- 바뀐 기능은 Playwright 로 실제 화면을 눌러 본다. 앞선 테스트 스크립트는 저장소에 없다(임시 폴더에 있었다).
  - 아티팩트 AI 는 `page.addInitScript` 로 `window.claude = { use: async (n) => n === 'sample' ? sample : null }` 를 흉내 내고, 프롬프트 내용에 따라 JSON 답을 돌려준다.
  - 클라우드 컨테이너에서는 `chromium.launch({ executablePath: '/opt/pw-browsers/chromium' })` (프로젝트는 playwright 1.56.1 고정).
  - 3단계 섹션 캡처는 뷰포트를 크게(세로 2000) 잡아야 아래 고정 막대에 안 가린다.
- Gemini 실제 호출은 키의 선불 크레딧이 떨어지면 402 가 난다.

## 남은 일

- **보류: 사용 현황 대시보드** — 누가 몇 건 만들었는지, 제작 중인 사람 수 같은 보고용 지표. 개인 요금제에선 동료 기록을 한곳에 모을 수 없어 멈췄다. 회사 계정이 Team/Enterprise 면 아티팩트 공유 저장소로 다시 검토(이름 표시 OK, "기록됩니다" 안내 문구는 넣지 않기로 함).
- **작업자가 실데이터로 확인할 것**: 웹에서 특징 찾기, 시리즈 · 상품코드 앞자리 복원, 레퍼런스 캡처 "구성 읽기"(섹션을 잘못 나누는지), 채팅 AI 복사 · 붙여넣기를 실제 채팅 AI 로 한 바퀴.
