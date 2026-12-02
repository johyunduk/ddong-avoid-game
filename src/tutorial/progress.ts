/**
 * 1화 스토리 진행 기록 — 지금은 폰 저장(localStorage)만 쓴다(로그인 · 서버 기록은 뒤로 — 대표 12-01 「로그인은 뒤로」).
 * 나중에 서버 표 story_progress(본인 행만 읽기 · 쓰기는 서버 함수)를 두면 이게 그 사본(켜자마자 판단 · 끊겨도 됨)이 된다.
 *
 * 누구를 1화로 보내나(shouldStartEp1) — 1화를 안 끝낸 사람 모두. 이미 하던 사람(이 기기에 플레이 흔적)도 새 사람과 똑같이
 * 1화부터 한다(대표 11-21 확정 질문에서 고름 — planner 권고 「이미 함 처리」는 안 고름). 하던 사람은 legacy 로 따로 남겨 둔다
 * (그 사람만 홈으로 보내려면 FORCE_RETURNING = false).
 *
 * 체크포인트 = 각 부분이 「끝났을 때」 남긴다. 앞으로만 간다(뒤로 돌리지 않는다).
 *   none → opening(오프닝 1~7컷을 봄 — 깨어남 대사부터) → t1(첫 튜토리얼을 지남 — 연습 끝 대사부터) → root(루트 등장을 지남 — 부두부터) → done(1화 끝 — 진짜 판)
 * 건너뛰기로 지나간 부분은 skipped 에 이름을 남긴다(다시 보여 줄지 고를 때 쓴다).
 * 주소에 ?story=reset 이 있으면 페이지를 열 때 「처음 온 사람」으로 되돌린다(확인용 — 이 기기 기록만 바뀐다. 첫 실행 흐름을 다시 볼 때).
 */
import Phaser from 'phaser';

export type Ep1Point = 'none' | 'opening' | 't1' | 'root' | 'done';
/** legacy = 1화가 생기기 전부터 하던 사람(처음 판단 때 정해 둔다 — 튜토리얼도 플레이 흔적을 남기니 다시 재지 않는다) */
export interface Ep1Progress { point: Ep1Point; skipped: string[]; at: number; ver: number; legacy?: boolean }

const KEY = 'ddong_story_ep1_v1';
/** 쓰기 시험 키 — 쓰고 바로 지운다(진행 키를 다시 쓰면 그 사이 다른 탭이 앞으로 보낸 기록을 되돌린다 — 리뷰 2회차) */
const PROBE_KEY = 'ddong_story_probe';
const ORDER: readonly Ep1Point[] = ['none', 'opening', 't1', 'root', 'done'];
/** 이미 하던 사람도 1화로 보낼지 — 대표 11-21 「하던 사람도 새 사람과 똑같이 1화부터」 */
const FORCE_RETURNING = true;
// 확인용 — ?story=reset 이면 처음 온 사람으로(기록을 「아직 안 봄 · 처음 온 사람」으로 덮는다)
if (new URLSearchParams(location.search).get('story') === 'reset') {
  try { localStorage.setItem(KEY, JSON.stringify({ point: 'none', skipped: [], at: Date.now(), ver: 20261130, legacy: false })); } catch { /* 없음 */ }
}
/** 대본 판 — 1화 대사를 크게 다시 쓰면 올린다(옛 판으로 본 사람에게 다시 보여 줄지 판단) */
export const EP1_SCRIPT_VER = 20261130;

export function loadEp1(): Ep1Progress {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Ep1Progress | null;
    if (v && ORDER.includes(v.point)) return { ...v, skipped: Array.isArray(v.skipped) ? v.skipped : [], legacy: v.legacy === true };
  } catch { /* 저장소를 못 쓰면 처음부터 */ }
  return { point: 'none', skipped: [], at: 0, ver: EP1_SCRIPT_VER };
}

export function saveEp1(point: Ep1Point, skipped?: string): void {
  const cur = loadEp1();
  const next = ORDER.indexOf(point) > ORDER.indexOf(cur.point) ? point : cur.point;
  const sk = skipped && !cur.skipped.includes(skipped) ? [...cur.skipped, skipped] : cur.skipped;
  try { localStorage.setItem(KEY, JSON.stringify({ point: next, skipped: sk, at: Date.now(), ver: EP1_SCRIPT_VER, legacy: cur.legacy === true })); } catch { /* 못 써도 판은 이어 간다 */ }
}

/**
 * 이 기기에 1화 전부터의 플레이 흔적이 있나 — 판 난이도 · 최고 점수 · 뽑기 상태 · 퀘스트 · 치비 말고 가진 캐릭터
 * (튜토리얼을 시작하기 전에만 잰다 — 튜토리얼 판도 판 난이도를 남긴다)
 */
function hasPlayedBefore(): boolean {
  try {
    if (localStorage.getItem('lastPlayedDifficulty') || localStorage.getItem('ddong_gacha_state_v1') || localStorage.getItem('questProgressCache')) return true;
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)?.startsWith('ddong_game_highscore_season_')) return true;
    const owned = JSON.parse(localStorage.getItem('ownedCharacters') ?? '[]') as unknown;
    if (Array.isArray(owned) && owned.some(id => id !== 'chibi')) return true;   // 치비는 누구나 갖고 시작한다
  } catch { /* 읽을 수 없거나 깨졌으면 흔적 없음 */ }
  return false;
}

/**
 * 타이틀을 누르면 1화로 보낼지 — 1화를 끝냈으면 홈으로, 아니면 1화로(하던 사람은 FORCE_RETURNING 에 따라).
 * 기록이 아예 없을 때 한 번 재서 legacy 로 남긴다.
 * 저장소에 못 쓰면 보내지 않는다 — 읽기는 되고 쓰기만 막힌 브라우저도(전에 남은 체크포인트가 있어도). 진행이 안 남아 켤 때마다
 * 같은 자리로 돌아오기 때문이다. 그래서 기록이 있어도 시험 키로 한 번 써 보고 판단한다(리뷰 1 · 2회차)
 */
export function shouldStartEp1(): boolean {
  let raw: string | null;
  try { raw = localStorage.getItem(KEY); } catch { return false; }
  if (raw === null) {
    const legacy = hasPlayedBefore();
    try { localStorage.setItem(KEY, JSON.stringify({ point: 'none', skipped: [], at: Date.now(), ver: EP1_SCRIPT_VER, legacy })); } catch { return false; }
    return !legacy || FORCE_RETURNING;
  }
  try { localStorage.setItem(PROBE_KEY, '1'); localStorage.removeItem(PROBE_KEY); } catch { return false; }   // 쓰기 확인
  const p = loadEp1();
  return p.point !== 'done' && (!p.legacy || FORCE_RETURNING);
}

/** 오프닝 재생기 문서가 「떴다」(ready)고 알릴 때까지 — 넘으면(오프라인 · 파일 없음) 오프닝 없이 튜토리얼로 */
const OPENING_READY_MS = 10000;
/** 문서는 떴는데 그림을 다 받아 재생을 시작(playing)할 때까지 */
const OPENING_LOAD_MS = 45000;
/** 재생을 시작했는데 끝 알림이 안 올 때까지 — 오프닝은 22.5초 */
const OPENING_PLAY_MS = 60000;

/**
 * 오프닝 1~7컷 — 재생기 페이지(public/story/ep1-opening — 확정 콘티의 재생 코드만, 설명 · 컷 시트는 뺐다)를 게임 화면 위에 띄워
 * 자동 재생하고, 끝나거나 건너뛰면 다음으로. 게임 소리를 꺼 뒀으면 재생기도 소리 없이(?mute=1).
 * 재생기가 안 뜨거나 멈춰도 오프닝 판이 타이틀 · 홈을 덮은 채 남지 않게 시간 제한을 둔다(리뷰 1회차) — 그때는 「봤다」고 남기지 않고,
 * 재생기 문서를 먼저 비워 늦게 뜬 재생기가 게임 소리와 겹쳐 울리지 않게 한다(리뷰 2회차). 다른 앱에 가 있는 동안은 시간을 세지 않는다
 * (그동안 재생도 멈춘다 — 돌아오면 그 단계 시간을 처음부터 다시 센다).
 * ponytail: 띄울 때의 캔버스 자리에 맞춘다(재생 중 창 크기를 바꾸면 다시 맞춘다)
 */
export function playEp1Opening(canvas: HTMLCanvasElement, muted: boolean, next: () => void, skipAll: () => void, whenShown: (reveal: () => void) => void): void {
  const f = document.createElement('iframe');
  f.src = `story/ep1-opening/index.html${muted ? '?mute=1' : ''}`;
  f.allow = 'autoplay';
  const fit = () => {
    const r = canvas.getBoundingClientRect();
    Object.assign(f.style, { position: 'fixed', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px`, border: '0', zIndex: '1000', background: '#000', transition: 'opacity .8s' });
  };
  fit();
  window.addEventListener('resize', fit);
  document.body.appendChild(f);
  let ended = false, limit = 0, limitMs = OPENING_READY_MS;
  /** 재생기의 건너뛰기 확인 창이 떠 있다 — 그동안 시한을 세지 않는다(리뷰 5회차: 창을 연 채 60초에 잘리던 것) */
  let held = false;
  // 숨긴 동안 · 확인 창 동안엔 걸지 않는다 — 돌아올 때(onVis · resume) 그 단계 시간을 처음부터 건다(리뷰 3 · 5회차)
  const arm = (ms: number) => { limitMs = ms; window.clearTimeout(limit); if (!document.hidden && !held) limit = window.setTimeout(() => end('timeout'), ms); };
  const onVis = () => { if (document.hidden) window.clearTimeout(limit); else arm(limitMs); };
  /** watched = 끝까지 봤거나 이 장면만 넘김, all = 1화 전체 건너뛰기(대표 12-02), timeout = 시간 만료 */
  const end = (kind: 'watched' | 'all' | 'timeout') => {
    if (ended) return;
    ended = true;
    window.removeEventListener('message', onMsg);
    document.removeEventListener('visibilitychange', onVis);
    window.clearTimeout(limit);
    if (kind === 'watched') { saveEp1('opening'); start(next); return; }
    if (kind === 'all') { saveEp1('done', 'all'); start(skipAll); return; }
    // 시간 만료 — 재생기를 먼저 멈추고(건너뛰기와 같은 pause · 늦게 그림을 받아도 재생 안 함), 문서를 검은 빈 문서로 바꿔
    // 그 소리 · 시계를 끝낸 뒤 게임을 시작한다. srcdoc 은 비동기라 load 를 기다린다(안 오면 4초). 검은 판은 덮개로 남는다(리뷰 2 · 3회차)
    f.contentWindow?.postMessage({ type: 'ep1-opening-stop' }, location.origin);
    let go = false;
    const startOnce = () => { if (go) return; go = true; start(next); };
    f.addEventListener('load', startOnce, { once: true });
    window.setTimeout(startOnce, 4000);
    f.srcdoc = '<body style="margin:0;background:#000"></body>';
  };
  const start = (then: () => void) => {
    then();   // 튜토리얼(또는 진짜 판)을 오프닝 뒤에서 먼저 띄우고
    let gone = false;
    const reveal = () => { if (gone) return; gone = true; f.style.opacity = '0'; setTimeout(() => { f.remove(); window.removeEventListener('resize', fit); }, 850); };
    whenShown(reveal);   // 튜토리얼 판이 그려지면 오프닝을 걷는다(같은 풀밭으로 0.8초 겹쳐 바뀜)
    setTimeout(reveal, 4000);   // 판이 늦어도 오프닝에 갇히지 않게
  };
  const onMsg = (e: MessageEvent) => {
    if (e.origin !== location.origin || e.source !== f.contentWindow) return;
    const type = (e.data as { type?: string } | null)?.type;
    if (type === 'ep1-opening-ready') arm(OPENING_LOAD_MS);
    else if (type === 'ep1-opening-playing') arm(OPENING_PLAY_MS);
    else if (type === 'ep1-opening-hold') { held = true; window.clearTimeout(limit); }
    else if (type === 'ep1-opening-resume') { held = false; arm(limitMs); }
    else if (type === 'ep1-opening-done') end('watched');
    else if (type === 'ep1-opening-skipall') end('all');
  };
  window.addEventListener('message', onMsg);
  document.addEventListener('visibilitychange', onVis);
  arm(OPENING_READY_MS);
}

/** 홈 스토리 칸 막대 — 1화를 어디까지 봤나(0~1) */
export const EP1_FRACTION: Readonly<Record<Ep1Point, number>> = { none: 0, opening: 0.2, t1: 0.5, root: 0.75, done: 1 };

/**
 * 1화로 — 처음이면 오프닝 1~7컷 → 튜토리얼, 하다 껐으면 마지막 체크포인트부터.
 * replay = 다 본 사람이 다시 보기(홈 스토리 칸) — 오프닝부터 다시. 기록은 앞으로만 가므로 다시 봐도 「1화 끝」은 그대로다
 */
export function startEp1(scene: Phaser.Scene, replay = false): void {
  const point = loadEp1().point;
  const startTut = () => scene.scene.start('GameScene', { gameMode: 'classic', difficulty: 'normal', tutorial: true });
  if (point !== 'none' && !(replay && point === 'done')) { startTut(); return; }
  const game = scene.game;
  const startGame = () => scene.scene.start('GameScene', { gameMode: 'classic', difficulty: 'normal' });   // 1화 전체 건너뛰기 — 진짜 판
  playEp1Opening(game.canvas, game.sound.mute, startTut, startGame, reveal => game.scene.getScene('GameScene')?.events.once(Phaser.Scenes.Events.CREATE, reveal));
}

export function resetEp1(): void {
  try { localStorage.removeItem(KEY); } catch { /* 없음 */ }
}
