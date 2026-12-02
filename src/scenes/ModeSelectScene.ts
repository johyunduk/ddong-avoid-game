import Phaser from 'phaser';
import { GameMode, Difficulty } from '../types/GameMode';
import { getSkorBalance, getCachedSkorBalance } from '../utils/skor';
import { setBgmMuted, isFxBloomEnabled } from '../utils/settings';
import { setBloomEnabled } from '../utils/vfx';
import { getUserInitials, setUserInitials, getSeasonRewardNotices, ackSeasonRewardNotices, type SeasonRewardNotice } from '../utils/leaderboard';
import { getHighScore } from '../utils/localStorage';
import { RELEASE_NOTES } from '../data/releaseNotes';
import BaseScene from './BaseScene';
import { addBackground } from '../utils/background';
import { CHARACTERS, getCharacterDef, getSafeSelectedCharacter, type CharacterDef } from '../utils/character';
import { BANNERS, type BannerDef } from '../config/banners';
import { visibleBanners, standardGachaPool } from '../utils/gacha';
import { bakeRoundedImage, bakeShine, MIN_TOUCH, wireButton } from '../utils/buttonSkin';
import { EP1_FRACTION, loadEp1, startEp1 } from '../tutorial/progress';
import { MONO, T, addTermWindow, termBox, termButton, termGrade, termText, termToggle } from '../ui/terminal';

// ── 홈 — 흰 터미널 A 「뷰파인더」 (대표 12-01 「A 좋은데? 일단 홈화면은 A 로」) ─────────────
// 시안: 작업실 사본 mockups/collection/w-homeA.html · 아티팩트 「보라 UI 바꾸기 시안」 맨 위 칸.
// 화면 가득 고른 캐릭터 일러스트(줄무늬 없이 깨끗하게) → 위 [캐릭터 칩 · SKOR · 설정] · 오른쪽 [랭킹 · 노트] →
// 얼굴 둘레 모서리 틀 · 그림 위 큰 이름 → [이벤트 픽업 판(넘김 · 밀기)] → [캐릭터 · 스토리 | 게임 시작].
// 요소 · 순서는 11-23 홈(L1)과 같다. 색은 크림 · 먹 두 색, 노랑은 뽑기 · 재화에만(11-23 홈의 노란 뽑기 색).
// 치수는 폰 폭(fw)의 % 단위(u). 넓은 화면에서는 가운데 폰 폭 기둥에만 놓는다

/** 뽑기 · 재화 노랑 (11-23 홈 뽑기 판 색) */
const PULL = { css: '#FFC21A', int: 0xffc21a, ink: '#141210' } as const;

/** 상시 판 줄기 순서 — 센티넬을 왼쪽에 (대표 2026-11-23). 여기 없는 UR 은 풀 순서대로 그 뒤에 */
const STANDARD_UR_ORDER = ['sentinel', 'legacy'];

/** 상시 뽑기에 진열하는 캐릭터 — 상시 풀의 UR (GachaScene featuredIds 와 같은 규칙, 지금 센티넬 · 레거시) */
function standardURIds(): string[] {
  const rank = (id: string) => { const i = STANDARD_UR_ORDER.indexOf(id); return i < 0 ? STANDARD_UR_ORDER.length : i; };
  return standardGachaPool().filter(c => c.grade === 'UR').map(c => c.id).sort((a, b) => rank(a) - rank(b));
}

/**
 * 뽑기 판 글 — GachaScene 의 배너 이름과 같은 규칙 (픽업은 픽업 UR 이름, 이벤트는 이벤트 픽업, 상시는 상시 UR).
 * sub 는 [글, 노랑인가] 조각 — 「확률 UP」 · 「UR」 만 노랑. 남은 날은 daysLeft 로 배지 옆에 따로
 */
function pullTexts(b: BannerDef): { badge: string; title: string; sub: [string, boolean][] } {
  const name = (id: string) => getCharacterDef(id).name;
  const ups = [...(b.pickupUR ? [b.pickupUR] : []), ...b.pickupSR].map(name);
  const urs = b.kind === 'standard' ? standardURIds().map(name) : [];
  const sub: [string, boolean][] = ups.length > 0 ? [[ups.join(' · '), false], ['확률 UP', true]]
    : urs.length > 0 ? [['UR', true], [urs.join(' · '), false]] : [['캐릭터 · 배경화면 뽑기', false]];
  if (b.kind === 'pickup') return { badge: 'PICK UP', title: b.pickupUR ? `${name(b.pickupUR)} 픽업` : '픽업', sub };
  if (b.kind === 'event') return { badge: 'EVENT', title: '이벤트 픽업', sub };
  return { badge: 'GACHA', title: '상시 뽑기', sub };
}

/** 배너 남은 날 — 닫는 날이 없거나 지났으면 null */
function daysLeft(b: BannerDef): number | null {
  if (!b.closesAt) return null;
  const days = Math.ceil((Date.parse(b.closesAt) - Date.now()) / 86400000);
  return days > 0 ? days : null;
}

/** 배너 줄기 안 얼굴 자리 (가로 · 세로 초점 0~1) — 컬렉션 배너 그림마다 얼굴 위치가 달라서. 없는 캐릭터는 (0.55, 0.2) */
const STRIP_FOCUS: Record<string, [number, number]> = { legacy: [0.66, 0.08], sentinel: [0.5, 0.22] };

/** 이번 달 가장 높은 기록 (모든 난이도 중) — 없으면 0 */
function bestThisMonth(): number {
  return Math.max(0, ...Object.values(Difficulty).map(d => getHighScore(d)));
}

export default class ModeSelectScene extends BaseScene {
  private skorText!: Phaser.GameObjects.Text;
  private settingsPanel: Phaser.GameObjects.Container | null = null;
  /** '보상 도착' 팝업 — 떠 있는 동안 메뉴 버튼 입력을 꺼 둔다 */
  private rewardNotice: Phaser.GameObjects.Container | null = null;
  /** 메뉴 버튼들 — 설정 팝업이 떠 있는 동안 입력을 꺼 둔다 */
  private menuButtons: Phaser.GameObjects.Container[] = [];
  /** create 때 화면 크기 — 바뀌면 다시 그린다 (checkResize) */
  private builtW = 0;
  private builtH = 0;
  /** 다른 화면으로 넘어가는 중 (뽑기 판 눌림 트윈 포함) — 그동안 크기 바뀜으로 다시 그리지 않는다 */
  private leaving = false;
  /** 이번 실행 번호 — 잔액 · 보상 알림 응답이 늦게 와서 다시 그린(재시작한) 홈을 덮지 않게 */
  private runId = 0;
  /** 마지막으로 단추 · 판을 누른 때 — 눌림 트윈(140ms) 중에 다시 그리면 트윈이 지워져 누른 게 안 먹는다 */
  private pressedAt = -Infinity;

  constructor() {
    super('ModeSelectScene');
  }

  init() {
    // 클래스 프로퍼티는 씬 재시작 후에도 남는다 — preload 보다 먼저 비운다
    this.settingsPanel = null;
    this.rewardNotice = null;
    this.menuButtons = [];
    this.builtW = 0;
    this.builtH = 0;
    this.leaving = false;
    this.runId++;
    this.pressedAt = -Infinity;
  }

  /** 다른 화면으로 — 넘어가기 전에 소리를 모두 끈다 (씬 전환 규칙) */
  private go(key: string, data?: object) {
    this.leaving = true;
    this.sound.stopAll();
    this.scene.start(key, data);
  }

  /**
   * 화면 크기가 create 때와 다르면 처음부터 다시 그린다 — 배치와 누르는 칸이 create 때 치수에 묶여 있다.
   * 팝업이 떠 있으면 미룬다 (이니셜 입력 중 키보드가 올라와 높이가 바뀌어도 팝업을 부수지 않게). 팝업을 닫을 때 다시 본다.
   * 넘어가는 중이면 하지 않는다 — 뽑기 판 눌림 트윈 사이에 재시작하면 트윈이 지워져 뽑기가 안 열린다
   */
  private checkResize() {
    if (this.leaving || !this.scene.isActive() || this.settingsPanel || this.rewardNotice) return;
    if (this.scale.width === this.builtW && this.scale.height === this.builtH) return;
    if (this.time.now - this.pressedAt < 300) {
      // 방금 누른 단추의 눌림 트윈이 끝나 그 동작이 돌 때까지 미룬다 (넘어가면 이 타이머는 씬과 함께 사라진다)
      this.time.delayedCall(300, () => this.checkResize());
      return;
    }
    this.scene.restart();
  }

  preload() {
    if (!this.textures.exists('background2')) {
      this.load.image('background2', 'assets/backgrounds/background2.webp');
    }
    // 아이콘은 선으로 그린다(흰 터미널 A) — 메뉴 그림은 SKOR 동전 · 뽑기 판 대신 그림만
    const ui: [string, string][] = [['menu_gacha_face', 'gacha_face'], ['menu_skor', 'skor']];
    for (const [k, f] of ui) {
      if (!this.textures.exists(k)) this.load.image(k, `assets/ui/menu/${f}.webp`);
    }
    // 게임 시작 칸의 선글라스 똥 — 게임 판(GameScene)도 같은 키로 쓴다
    if (!this.textures.exists('poop_sunglass')) this.load.image('poop_sunglass', 'assets/poops/poop_sunglass.webp');
    // (설정 팝업 아이콘 그림은 12-01 흰 터미널 창으로 바꾸며 뺐다 — 글리프로 쓴다)
    // 고른 캐릭터의 일러스트(화면 바탕)와 얼굴(칩). home_* 는 홈을 떠날 때 지운다 — create 의 shutdown
    const sel = getCharacterDef(getSafeSelectedCharacter());
    if (!this.textures.exists(`home_art_${sel.id}`)) this.load.image(`home_art_${sel.id}`, sel.illustPath);
    if (!this.textures.exists(`home_face_${sel.id}`)) this.load.image(`home_face_${sel.id}`, `assets/ui/collection/face/${sel.id}.webp`);
    // 얼굴 그림이 없는 캐릭터(새로 들어온 캐릭터)의 대신 그림 — 게임 스프라이트. 로드 실패는 넘어간다
    if (!this.textures.exists(sel.imageKey)) this.load.image(sel.imageKey, sel.imagePath);
    // 뽑기 판에 깔 배너 그림 — 열린 배너의 픽업 캐릭터들 (컬렉션 배너 그림 440×292)
    for (const b of visibleBanners()) {
      for (const id of this.pullArt(b).ids) {
        if (!this.textures.exists(`home_bn_${id}`)) this.load.image(`home_bn_${id}`, `assets/ui/collection/banner/${id}.webp`);
      }
    }
  }

  create() {
    super.create();

    const W = this.scale.width;
    const H = this.scale.height;
    this.builtW = W;
    this.builtH = H;
    // 회전 · 창 크기 — 0.15초 모아서 한 번 본다
    let resizeTimer: Phaser.Time.TimerEvent | undefined;
    const onResize = () => {
      resizeTimer?.remove();
      resizeTimer = this.time.delayedCall(150, () => this.checkResize());
    };
    this.scale.on(Phaser.Scale.Events.RESIZE, onResize);
    this.events.once('shutdown', () => this.scale.off(Phaser.Scale.Events.RESIZE, onResize));
    const def = getCharacterDef(getSafeSelectedCharacter());

    // 폰 폭 기둥 — 짧은 화면에서는 폭을 줄여 세로로 다 들어가게 (시안 폰 높이 ≈ 156u)
    const fw = Math.min(W, 460, H / 1.55);
    const x0 = (W - fw) / 2;
    const u = fw / 100;
    const g = 4.4 * u;
    const L = { W, H, x0, fw, u, g };

    // 아래부터 쌓는다: [캐릭터 · 스토리 | 게임 시작] → [이벤트 픽업 판] → 그림 위 이름 → 얼굴 둘레 모서리 틀
    // 칸(x, y, w, h)은 보이는 바깥 끝이다 — 테두리는 칸 안에 그려 같은 줄끼리 위아래 끝이 맞는다 (11-24)
    const inner = fw - g * 2, gap = 2.6 * u;
    // 작은 칸 둘(캐릭터 · 스토리)이 각각 손가락 크기(MIN_TOUCH) 이상 — 아니면 wireButton 이 넓힌 누름 칸이 서로 겹친다 (리뷰 4회차)
    const lastH = Math.max(26.5 * u, MIN_TOUCH * 2 + gap * 0.7), lastTop = H - g - lastH;
    const pullH = 26.5 * u, pullTop = lastTop - gap - pullH;
    const leftW = inner * 0.36, miniH = (lastH - gap * 0.7) / 2;

    this.addArt(def, W, H, pullTop, u);
    // 홈에서 불러오거나 구운 텍스처(home_*)는 홈을 떠날 때 모두 지운다 — 일러스트 · 배너 그림 · 구운 판이 게임 중에 남지 않게
    this.events.once('shutdown', () => {
      for (const key of this.textures.getTextureKeys()) if (key.startsWith('home_')) this.textures.remove(key);
    });

    this.createTopBar(def, L);
    this.createRail(L);
    this.createCharTile(def, x0 + g, lastTop, leftW, miniH, u);
    this.createStoryCard(x0 + g, lastTop + lastH - miniH, leftW, miniH, u);
    this.createStartButton(x0 + g + leftW + gap, lastTop, inner - leftW - gap, lastH, u);
    this.createPullCard(x0 + g, pullTop, inner, pullH, u);
    const nameTop = this.createNameplate(def, x0 + g + 0.8 * u, pullTop - 3 * u, u);
    this.createViewfinder(x0 + g + 5 * u, g + 15.6 * u, x0 + fw - g - 13.7 * u, nameTop - 3 * u, u);

    // SKOR 잔액 비동기 로드
    this.loadSkorBalance();
  }

  // ── 바탕 ──────────────────────────────────────────────────────────────

  /**
   * 고른 캐릭터 일러스트를 화면 가득 (위 10% 쪽에 초점) — 줄무늬 없이 깨끗하게(흰 터미널 A).
   * 덮개: 위 줄 뒤만 살짝, 아래는 이름 자리부터 어두워져 뽑기 판 위 끝에서 거의 먹색 → 판 아래는 먹색
   */
  private addArt(def: CharacterDef, W: number, H: number, pullTop: number, u: number) {
    const key = `home_art_${def.id}`;
    if (this.textures.exists(key)) {
      const img = this.add.image(W / 2, 0, key).setOrigin(0.5, 0);
      const s = Math.max(W / img.width, H / img.height);
      img.setScale(s).setY(-(img.height * s - H) * 0.1);
    } else {
      addBackground(this, 'background2', W, H);   // 일러스트를 못 불러오면 옥상 배경
    }
    // 멈춤 자리가 화면 높이 · 판 자리마다 달라 키에 넣는다 (홈을 떠날 때 home_* 로 지운다)
    const f = (y: number) => Phaser.Math.Clamp(y / H, 0, 1);
    const fadeKey = `home_fade_${Math.round(H)}_${Math.round(pullTop)}`;
    if (!this.textures.exists(fadeKey)) {
      const tex = this.textures.createCanvas(fadeKey, 4, 512);
      if (tex) {
        const ctx = tex.getContext();
        const gr = ctx.createLinearGradient(0, 0, 0, 512);
        gr.addColorStop(0, 'rgba(15,15,15,0.72)');
        gr.addColorStop(f(18 * u), 'rgba(15,15,15,0)');
        gr.addColorStop(f(pullTop - 26 * u), 'rgba(15,15,15,0)');
        gr.addColorStop(f(pullTop - 2 * u), 'rgba(15,15,15,0.86)');
        gr.addColorStop(f(pullTop + 10 * u), 'rgba(15,15,15,1)');
        gr.addColorStop(1, 'rgba(15,15,15,1)');
        ctx.fillStyle = gr;
        ctx.fillRect(0, 0, 4, 512);
        tex.refresh();
      }
    }
    this.add.image(0, 0, fadeKey).setOrigin(0).setDisplaySize(W, H);
  }

  private async loadSkorBalance() {
    const run = this.runId;
    try {
      // 캐시는 getSkorBalance 가 쓴다 (겹친 조회 중 마지막으로 시작한 것만)
      const balance = await getSkorBalance();
      // 그 사이 홈이 다시 그려졌으면(재시작) 새 실행이 제 응답으로 채운다 — 늦게 온 이 값으로 덮지 않는다
      if (run === this.runId && this.skorText?.active) {
        this.skorText.setText(Math.floor(balance).toLocaleString());
      }
    } catch {
      // 잔액 로드 실패 시 캐시 값 유지
    }
    // 잔액 조회가 세션을 확보한 뒤에 — 월초 자동 지급된 시즌 보상 알림
    if (run === this.runId) await this.showSeasonRewardNotices(run);
  }

  /**
   * '보상 도착' — 월초에 서버가 자동 지급한 시즌 보상 중 아직 안 보여 준 것.
   * 잔액에는 이미 들어가 있다. 한 장에 5줄씩 넘기며, 닫을 때 그 장에 띄운 것만 본 것으로 돌려준다.
   * 닫기 전에 씬을 떠나면 남은 것은 다음 접속 때 다시 띄운다
   */
  private async showSeasonRewardNotices(run: number) {
    const notices = await getSeasonRewardNotices();
    if (run !== this.runId || this.leaving) return;   // 다시 그린 홈은 제 실행이 따로 띄운다
    if (notices.length === 0 || !this.scene.isActive() || this.settingsPanel || this.rewardNotice) return;
    this.menuButtons.forEach(b => b.disableInteractive());
    const total = notices.reduce((s, n) => s + Number(n.skor_awarded), 0);
    this.openRewardNoticePage(notices, total);
  }

  /** 알림 한 장 — 5줄까지. 남으면 버튼이 '다음'이 되고 닫으면 다음 장을 연다. 마지막 장을 닫으면 메뉴 입력을 되살린다 */
  private openRewardNoticePage(notices: SeasonRewardNotice[], total: number) {
    const SW = this.scale.width, SH = this.scale.height;
    const cx = SW / 2;
    const PAGE = 5;
    const page = notices.slice(0, PAGE);
    const rest = notices.slice(PAGE);
    const pw = Math.min(360, SW - 32);
    const rowH = 32, rowGap = 6, pad = 14;
    const listH = page.length * (rowH + rowGap);
    const ph = 30 + pad + 24 + listH + 36 + 64;
    const top = Math.round((SH - ph) / 2), left = Math.round(cx - pw / 2);
    const panelRect = new Phaser.Geom.Rectangle(left, top, pw, ph);

    const overlay = this.add.rectangle(cx, SH / 2, SW, SH, 0x060606, 0.72).setDepth(60).setInteractive();
    const panel = this.add.container(0, 0).setDepth(61);
    this.rewardNotice = panel;

    const teardown = () => {
      overlay.destroy();
      panel.destroy();
      this.rewardNotice = null;
      this.events.off('shutdown', teardown);
    };
    this.events.once('shutdown', teardown);
    const close = () => {
      if (this.rewardNotice !== panel) return;
      teardown();
      void ackSeasonRewardNotices(page.map(n => n.id));
      if (rest.length > 0) {
        this.openRewardNoticePage(rest, total);
        return;
      }
      this.menuButtons.forEach(b => { if (b.active) b.setInteractive().setScale(1); });
      this.checkResize();   // 떠 있는 동안 화면 크기가 바뀌었으면 이제 다시 그린다
    };
    overlay.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (!panelRect.contains(p.x, p.y)) close();
    });

    // 흰 터미널 창 — 설정 팝업과 같은 화법
    const bodyTop = addTermWindow(this, panel, left, top, pw, ph, '보상 도착', '');
    const x0 = left + pad, rw = pw - pad * 2;
    panel.add(termText(this, x0, bodyTop + pad, 'EXTREME 캐릭터 시즌 보상이 들어왔어요', { size: 13, color: T.dimCss }).setOrigin(0, 0));

    // 줄마다: '9월 · 테드 1위' · '+5,000'
    page.forEach((n, i) => {
      const y = bodyTop + pad + 24 + i * (rowH + rowGap) + rowH / 2;
      const month = Number(n.year_month.split('-')[1]);
      const name = CHARACTERS.find(c => c.id === n.character_type)?.name ?? n.character_type;
      panel.add(termBox(this, x0, y - rowH / 2, rw, rowH));
      panel.add(termText(this, x0 + 12, y, `${month}월 · ${name} ${n.rank}위`, { size: 15, bold: true, color: T.hiCss }).setOrigin(0, 0.5));
      panel.add(termText(this, x0 + rw - 12, y, `+${Number(n.skor_awarded).toLocaleString()}`, { size: 15, bold: true, mono: true, color: T.hiCss }).setOrigin(1, 0.5));
    });
    // 합계는 모든 장을 합친 값 (잔액에 들어간 총액)
    panel.add(termText(this, cx, bodyTop + pad + 24 + listH + 16, `합계 +${total.toLocaleString()} SKOR`, { size: 16, bold: true, color: T.hiCss, glow: true }).setOrigin(0.5));

    const okW = 170, okH = 44;
    const ok = termButton(this, cx, top + ph - 36, okW, okH, rest.length > 0 ? `다음 (${rest.length}개 더)` : '확인', { inverse: true, size: 17 });
    wireButton(this, ok, okW, okH, close);
    panel.add(ok);
  }

  // ── 홈 판들 ────────────────────────────────────────────────────────────
  // 판 · 그림이 든 단추는 캔버스로 한 번 굽는다(utils/buttonSkin 과 같은 방식). 키에 크기를 넣어 화면 크기가 바뀌면 새로 굽는다

  /** 누르는 칸 — (x, y) 가 왼쪽 위, 컨테이너 가운데가 칸 가운데. 팝업이 뜨면 menuButtons 로 입력을 끈다 */
  private makeBox(x: number, y: number, w: number, h: number, onClick: () => void, repeatable = false) {
    const box = this.add.container(x + w / 2, y + h / 2).setDepth(5);
    wireButton(this, box, w, h, onClick, repeatable);
    box.on('pointerdown', () => { this.pressedAt = this.time.now; });   // checkResize 가 눌림 트윈 동안 미룬다
    this.menuButtons.push(box);
    return box;
  }

  /** 어두운 칸 바탕 + 1px 테 (가운데 기준) — 흰 터미널. 테는 칸 안쪽에 그려 바깥 끝이 칸과 같다 */
  private darkBox(w: number, h: number, a = 0.82) {
    return this.add.graphics().fillStyle(0x0f0f0f, a).fillRect(-w / 2, -h / 2, w, h)
      .lineStyle(1, T.fg, T.lineA).strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
  }

  /** 글자 크기 — u 단위, 너무 작아지지 않게 10px 바닥 */
  private fs(n: number, u: number) {
    return `${Math.max(10, Math.round(n * u))}px`;
  }

  /** 선 아이콘(24 칸, 선 1.7) — 시안 home-icons.js 와 같은 꼴. 가운데 기준, 한 변 size */
  private lineIcon(kind: 'set' | 'rank' | 'note' | 'story' | 'go', size: number, alpha = 1): Phaser.GameObjects.Graphics {
    const k = size / 24;
    const g = this.add.graphics().lineStyle(Math.max(1.2, 1.7 * k), T.fg, alpha);
    const at = (v: number) => (v - 12) * k;
    const line = (...pts: number[]) => {
      g.beginPath();
      g.moveTo(at(pts[0]), at(pts[1]));
      for (let i = 2; i < pts.length; i += 2) g.lineTo(at(pts[i]), at(pts[i + 1]));
      g.strokePath();
    };
    const ring = (x: number, y: number, r: number) => g.strokeCircle(at(x), at(y), r * k);
    switch (kind) {
      case 'set': line(4, 7, 13, 7); line(17, 7, 20, 7); line(4, 17, 7, 17); line(11, 17, 20, 17); ring(15, 7, 2.2); ring(9, 17, 2.2); break;
      case 'rank':
        line(8, 9, 8, 4, 16, 4, 16, 9);
        g.beginPath(); g.arc(at(12), at(9), 4 * k, 0, Math.PI, false); g.strokePath();   // 컵 아래 반원
        line(8, 6, 5, 6, 5, 7.5, 8, 10.5); line(16, 6, 19, 6, 19, 7.5, 16, 10.5); line(12, 13, 12, 16.5); line(8.5, 20, 15.5, 20); line(10, 16.5, 14, 16.5);
        break;
      case 'note': line(6, 3, 14.5, 3, 18, 6.5, 18, 21, 6, 21, 6, 3); line(9, 10, 15, 10); line(9, 13.5, 15, 13.5); line(9, 17, 12.5, 17); break;
      case 'story': line(3.5, 5.5, 12, 6.5, 20.5, 5.5, 20.5, 18.5, 12, 19.5, 3.5, 18.5, 3.5, 5.5); line(12, 6.5, 12, 19.5); break;
      case 'go': line(9, 5, 16, 12, 9, 19); break;
    }
    return g;
  }

  /** 그림 위 글자 그림자 — 일러스트 위에서도 읽히게 */
  private shade<O extends Phaser.GameObjects.Text>(t: O): O {
    return t.setShadow(0, 1, 'rgba(0,0,0,0.85)', 4, false, true);
  }

  /** 위 줄 — 왼쪽 캐릭터 칩(얼굴 네모 · 이름 · 이번 달 최고) · 오른쪽 SKOR 칸 · 설정 네모 */
  private createTopBar(def: CharacterDef, L: { x0: number; fw: number; u: number; g: number }) {
    const { x0, fw, u, g } = L;
    const h = 9.6 * u, face = 8.7 * u;
    const best = bestThisMonth();

    const name = this.shade(this.add.text(0, 0, def.name, { fontSize: this.fs(3.3, u), color: T.hiCss, fontStyle: 'bold' }).setOrigin(0, 0.5));
    const sub = this.shade(this.add.text(0, 0, best > 0 ? `최고 ${best.toLocaleString()}` : '이번 달 기록 없음', {
      fontSize: this.fs(2.5, u), color: T.fgCss,
    }).setOrigin(0, 0.5)).setAlpha(0.85);
    const cw = face + 2.2 * u + Math.max(name.width, sub.width) + 1 * u;
    const chip = this.makeBox(x0 + g, g, cw, h, () => this.go('CharacterSelectScene'));
    const fx = -cw / 2 + face / 2;
    const faceKey = `home_face_${def.id}`;
    if (this.textures.exists(faceKey)) {
      const k = bakeRoundedImage(this, `home_facec_${def.id}_${Math.round(face)}`, faceKey, face, face, 0, 0.3);
      chip.add(this.add.image(fx, 0, k).setDisplaySize(face, face));
    } else if (this.textures.exists(def.imageKey)) {
      const spr = this.add.image(fx, face / 2, def.imageKey).setOrigin(0.5, 1);
      chip.add(spr.setScale(face / spr.height));
    }
    chip.add(this.add.rectangle(fx, 0, face, face).setStrokeStyle(1, T.fg, 1));
    const tx = fx + face / 2 + 2.2 * u;
    chip.add(name.setPosition(tx, -1.4 * u));
    chip.add(sub.setPosition(tx, 2.1 * u));

    // 설정 — 오른쪽 끝 네모(선 아이콘)
    const sq = 7 * u, sy = g + (h - sq) / 2;
    const sx = x0 + fw - g - sq;
    const set = this.makeBox(sx, sy, sq, sq, () => this.showSettingsPanel(), true);
    set.add(this.darkBox(sq, sq, 0.72));
    set.add(this.lineIcon('set', 4.6 * u));

    // SKOR — 설정 왼쪽 칸. 글자 칸은 여섯 자리 폭을 잡아 둬서 잔액이 늦게 와도 칸이 안 움직인다
    const cached = getCachedSkorBalance();
    this.skorText = this.add.text(0, 0, '000,000', { fontSize: this.fs(3.3, u), color: T.hiCss, fontStyle: 'bold', fontFamily: MONO }).setOrigin(1, 0.5);
    const tw = this.skorText.width;
    this.skorText.setText(cached !== null ? Math.floor(cached).toLocaleString() : '--');
    const icon = 4 * u, pw = 1.8 * u + icon + 1.6 * u + tw + 2.6 * u;
    const coin = this.add.container(sx - 1.8 * u - pw / 2, g + h / 2).setDepth(5);
    coin.add(this.darkBox(pw, sq, 0.72));
    if (this.textures.exists('menu_skor')) coin.add(this.add.image(-pw / 2 + 1.8 * u + icon / 2, 0, 'menu_skor').setDisplaySize(icon, icon));
    coin.add(this.skorText.setPosition(pw / 2 - 2.6 * u, 0));
  }

  /** 오른쪽 줄 — 랭킹 · 노트(릴리즈 노트). 어두운 네모 + 선 아이콘 + 아래 이름 */
  private createRail(L: { x0: number; fw: number; u: number; g: number }) {
    const { x0, fw, u, g } = L;
    const d = 8.7 * u, x = x0 + fw - g - d;
    // 누름 칸은 wireButton 이 MIN_TOUCH 까지 넓힌다 — 좁은 화면에서도 설정 · 랭킹 · 노트 누름 칸이 겹치지 않게 띄운다 (리뷰 4회차)
    const hit = Math.max(d, MIN_TOUCH);
    const setBottom = g + 4.8 * u + Math.max(7 * u, MIN_TOUCH) / 2;   // 설정 네모 가운데(위 줄 가운데) + 누름 칸 절반
    const y0 = Math.max(g + 11.4 * u, setBottom + 1 + hit / 2 - d / 2);
    const step = Math.max(16 * u, hit + 2);
    const items: ['rank' | 'note', string, () => void][] = [
      ['rank', '랭킹', () => this.go('LeaderboardScene')],
      ['note', '노트', () => this.go('ReleaseNotesScene')],
    ];
    items.forEach(([icon, label, go], i) => {
      const y = y0 + i * step;
      const box = this.makeBox(x, y, d, d, go);
      box.add(this.darkBox(d, d));
      box.add(this.lineIcon(icon, 5.4 * u));
      box.add(this.shade(this.add.text(0, d / 2 + 2.2 * u, label, { fontSize: this.fs(2.3, u), color: T.hiCss, fontStyle: 'bold' }).setOrigin(0.5)));
    });
  }

  /** 얼굴 둘레 모서리 틀 — 사진기 뷰파인더처럼 네 모서리와 변 가운데 눈금 (누르지 않는다). 칸이 작으면(낮은 화면) 뺀다 */
  private createViewfinder(l: number, t: number, r: number, b: number, u: number) {
    if (b - t < 24 * u || r - l < 30 * u) return;
    const arm = 4.8 * u, g = this.add.graphics().setDepth(2);
    g.lineStyle(2, 0xffffff, 0.85);
    for (const [x, y, dx, dy] of [[l, t, 1, 1], [r, t, -1, 1], [l, b, 1, -1], [r, b, -1, -1]]) {
      g.beginPath(); g.moveTo(x, y + dy * arm); g.lineTo(x, y); g.lineTo(x + dx * arm, y); g.strokePath();
    }
    const mx = (l + r) / 2, my = (t + b) / 2, tk = 1.7 * u;
    g.lineStyle(1, 0xffffff, 0.55);
    g.lineBetween(mx, t, mx, t + tk); g.lineBetween(mx, b, mx, b - tk);
    g.lineBetween(l, my, l + tk, my); g.lineBetween(r, my, r - tk, my);
  }

  /** 그림 위 큰 이름 — 위 한 줄에 등급 · 「장착 중」. bottom 에 아래 끝을 맞추고 맨 위 y 를 돌려준다 (누르지 않는다) */
  private createNameplate(def: CharacterDef, x: number, bottom: number, u: number): number {
    // 자리는 글자 크기로 잰다 — Text 높이에는 위아래 여백(textSafety)이 붙어 그것으로 쌓으면 줄 사이가 벌어진다
    const fpx = Math.max(10, Math.round(10.9 * u));
    const nameY = bottom - fpx * 0.55;
    this.add.text(x, nameY, def.name, { fontSize: `${fpx}px`, color: T.hiCss, fontStyle: 'bold' })
      .setOrigin(0, 0.5).setShadow(0, 2, 'rgba(0,0,0,0.6)', 14, false, true).setDepth(3);
    const rowY = nameY - fpx * 0.55 - 2.6 * u;
    const gb = termGrade(this, 0, rowY, def.grade, Math.round(2.4 * u)).setDepth(3);
    gb.setX(x + gb.width / 2);
    this.shade(this.add.text(x + gb.width + 1.8 * u, rowY, '장착 중', { fontSize: this.fs(2.6, u), color: T.fgCss, fontStyle: 'bold' })
      .setOrigin(0, 0.5).setDepth(3));
    return rowY - gb.height / 2;
  }

  /** 아래 왼쪽 작은 칸의 왼쪽 네모 폭 — 캐릭터 무대 · 스토리 아이콘 자리를 같게 맞춘다 */
  private miniLead(h: number, u: number) {
    return Math.min(h - 1, 11 * u);
  }

  /** 아래 왼쪽 작은 칸의 글 · › — 위 작은 이름표, 아래 큰 글. 무대 · 아이콘 오른쪽에 */
  private miniText(box: Phaser.GameObjects.Container, w: number, lead: number, u: number, label: string) {
    const tx = -w / 2 + lead + 2.4 * u;
    box.add(this.add.text(tx, -2.6 * u, label, { fontSize: this.fs(2.4, u), color: T.dimCss, fontStyle: 'bold' }).setOrigin(0, 0.5));
    box.add(this.lineIcon('go', 4.2 * u, 0.55).setPosition(w / 2 - 3 * u, 0));
    return tx;
  }

  /**
   * 캐릭터 칸 — 왼쪽 무대 네모(옥상 그림 위에 고른 캐릭터의 도트 그림이 들썩) · 「캐릭터」 · 등급 + 이름 · ›.
   * 누르면 캐릭터 고르기 (11-24 도트 무대를 흰 터미널 칸 안으로)
   */
  private createCharTile(def: CharacterDef, x: number, y: number, w: number, h: number, u: number) {
    const box = this.makeBox(x, y, w, h, () => this.go('CharacterSelectScene'));
    box.add(this.darkBox(w, h));
    const lead = this.miniLead(h, u), sl = -w / 2 + 0.5, sh = h - 1;
    box.add(this.add.image(sl, 0, this.bakeStageFace(`home_stage_${Math.round(lead)}x${Math.round(sh)}`, lead, sh)).setOrigin(0, 0.5).setDisplaySize(lead, sh));
    box.add(this.add.rectangle(sl + lead, 0, 1, sh, T.fg, T.lineA).setOrigin(0, 0.5));
    if (this.textures.exists(def.imageKey)) {
      const spr = this.add.image(sl + lead / 2, h / 2 - 0.5 * u, def.imageKey).setOrigin(0.5, 1);
      spr.setScale(Math.min(sh * 0.8 / spr.height, lead * 0.8 / spr.width));
      box.add(spr);
      // 들썩임 — 0.45초마다 0.5u 위아래로 뚝뚝 (도트 걷기 느낌)
      const y0 = spr.y;
      this.time.addEvent({ delay: 450, loop: true, callback: () => spr.setY(spr.y === y0 ? y0 - 0.5 * u : y0) });
    }
    const tx = this.miniText(box, w, lead, u, '캐릭터');
    const gb = termGrade(this, 0, 2.4 * u, def.grade, Math.round(2.2 * u));
    gb.setX(tx + gb.width / 2);
    box.add(gb);
    box.add(this.add.text(tx + gb.width + 1.4 * u, 2.4 * u, def.name, { fontSize: this.fs(3.3, u), color: T.hiCss, fontStyle: 'bold' }).setOrigin(0, 0.5));
  }

  /** 무대 네모 그림 — 옥상 스테이지(background2) 아래쪽을 3배쯤 키워 도시 · 바닥만 (테두리 없음) */
  private bakeStageFace(key: string, w: number, h: number): string {
    if (this.textures.exists(key)) return key;
    const R = 2;
    const tex = this.textures.createCanvas(key, Math.round(w * R), Math.round(h * R));
    if (!tex) return key;
    const ctx = tex.getContext();
    ctx.scale(R, R);
    ctx.fillStyle = '#8fd0ff';
    ctx.fillRect(0, 0, w, h);
    if (this.textures.exists('background2')) {
      const src = this.textures.get('background2').getSourceImage() as HTMLImageElement;
      const sc = Math.max(w * 3.1 / src.width, h / src.height);
      const sw = w / sc, sh = h / sc;
      ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) * 0.8, sw, sh, 0, 0, w, h);
    }
    tex.refresh();
    return key;
  }

  /**
   * 넓은 뽑기 판 — 열린 배너를 **모두** 차례로 돌려 보인다(3.5초마다, 순서는 뽑기 화면과 같은 banners.ts 배열 순서).
   * 판마다 제 그림(픽업 = 픽업 UR 배너 그림, 이벤트 = 픽업 SR 넷을 세로 줄기로, 상시 = 메뉴 뽑기 그림)과 글.
   * 누르면 그때 보이던 배너로 뽑기 화면을 연다. 좌우로 밀면 앞 · 뒤 배너로 넘어가고(끝 다음은 처음), 자동 넘김은 다시 3.5초부터.
   * 밀기와 누르기를 가르려고 wireButton 대신 손가락을 뗄 때 판정한다. 노란 테두리 · 빛 번짐 · 지나가는 빛은 판 공통
   */
  private createPullCard(x: number, top: number, w: number, h: number, u: number) {
    const r = 0;   // 흰 터미널 — 네모 판
    // 판이 좁으면(왼쪽 캐릭터 무대 몫만큼) 글씨 · 여백을 줄이고 그림 줄기를 오른쪽으로 — 폭 78u 에서 1, 0.8 아래로는 안 줄인다
    const tk = Phaser.Math.Clamp(w / (78 * u), 0.8, 1);
    const open = visibleBanners();
    const list = open.length > 0 ? open : [BANNERS[0]];
    let idx = 0;
    const box = this.add.container(x + w / 2, top + h / 2).setDepth(5).setSize(w, h);
    box.setInteractive(new Phaser.Geom.Rectangle(0, 0, w, h), Phaser.Geom.Rectangle.Contains);
    if (box.input) box.input.cursor = 'pointer';
    this.menuButtons.push(box);

    const slides = list.map((b, i) => {
      const slide = this.add.container(0, 0).setAlpha(i === 0 ? 1 : 0);
      this.fillPullSlide(slide, b, w, h, r, u, tk);
      box.add(slide);
      return slide;
    });

    // 지나가는 빛 — 판 안에서만 (마스크)
    const shine = this.add.image(-w / 2 - 12 * u, 0, bakeShine(this, 'home_shine', 70, 240))
      .setDisplaySize(16 * u, h * 1.4).setAngle(18).setBlendMode(Phaser.BlendModes.ADD).setAlpha(0.3);   // 먹색 판 위라 옅게
    box.add(shine);
    const maskG = this.make.graphics({}, false);
    maskG.fillStyle(0xffffff).fillRect(x, top, w, h);
    shine.setMask(maskG.createGeometryMask());
    this.tweens.add({ targets: shine, x: w / 2 + 12 * u, duration: 1000, repeat: -1, repeatDelay: 1800, ease: 'Cubic.easeInOut' });
    this.events.once('shutdown', () => maskG.destroy());
    // 넘김 · 밀기로 판이 옆으로 비켜도 판 밖(옆 · 아래 칸, 위 이름)에 비치지 않게 자른다 (11-24 5eb93339).
    // 판보다 2.4u 넓게 — 구운 판의 빛 번짐이 잘리지 않을 만큼, 아래 칸과의 틈(2.6u)보다는 좁게
    const e = 2.4 * u;
    const slideMaskG = this.make.graphics({}, false);
    slideMaskG.fillStyle(0xffffff).fillRect(x - e, top - e, w + e * 2, h + e * 2);
    const slideMask = slideMaskG.createGeometryMask();
    for (const s of slides) s.setMask(slideMask);
    this.events.once('shutdown', () => slideMaskG.destroy());

    // 누르기 · 밀기 — 누른 자리에서 8px 넘게 움직이면 밀기. 판 폭 12% 넘게 밀고 떼면 넘기고, 덜 밀면 제자리로.
    // 누르고 있는 동안은 자동 넘김을 멈춘다 — 손가락 아래서 판이 바뀌지 않게
    let downX: number | null = null, dragging = false, opening = false;
    let timer: Phaser.Time.TimerEvent | undefined;
    /** 지금 보이는 판 — 넘김(280ms) 중이면 idx 는 이미 들어오는 판이라, 더 진하게 보이는 판을 고른다 */
    const shownNow = () => {
      let s = idx;
      for (let i = 0; i < slides.length; i++) if (slides[i].alpha > slides[s].alpha) s = i;
      return s;
    };
    /** 손가락을 댄 순간 보이던 판 — 떼기 전에 넘김이 계속돼 다른 판이 진해져도 이것을 연다 */
    let pressedShown = 0;
    const openGacha = () => {
      if (opening) return;
      opening = true;
      this.leaving = true;   // 눌림 트윈 사이에 크기 바뀜으로 재시작하지 않게
      // 눌림 트윈(140ms) 끝에서 읽지 않는다 — 그 사이 자동 넘김이 idx 를 바꿀 수 있다
      const bannerId = list[pressedShown].id;
      timer?.remove();
      this.tweens.add({
        targets: box, scale: 0.96, duration: 70, yoyo: true, ease: 'Quad.easeOut',
        onComplete: () => this.go('GachaScene', { bannerId }),
      });
    };
    const release = () => {
      downX = null;
      dragging = false;
      if (timer) timer.paused = false;
    };
    const settle = () => this.tweens.add({ targets: slides[idx], x: 0, duration: 160, ease: 'Quad.easeOut' });
    box.on('pointerdown', (ptr: Phaser.Input.Pointer) => {
      downX = ptr.x;
      dragging = false;
      pressedShown = shownNow();
      this.pressedAt = this.time.now;
      if (timer) timer.paused = true;
    });
    const onMove = (ptr: Phaser.Input.Pointer) => {
      if (downX === null || !ptr.isDown || list.length < 2) return;
      const dx = ptr.x - downX;
      if (Math.abs(dx) > 8) dragging = true;
      if (dragging) slides[idx].setX(dx * 0.6);
    };
    // 누름을 버린다(뽑기를 열지 않는다) — 끌던 판은 제자리로
    const discard = () => {
      if (downX === null) return;
      const wasDrag = dragging;
      release();
      if (wasDrag) settle();
    };
    const onUp = (ptr: Phaser.Input.Pointer) => {
      if (downX === null) return;
      // 터치가 취소되면(touchcancel) Phaser 는 wasCanceled 를 단 pointerup 을 보낸다 — 누른 것으로 치지 않는다
      if (ptr.wasCanceled) { discard(); return; }
      const dx = ptr.x - downX, wasDrag = dragging;
      release();
      if (!wasDrag) { openGacha(); return; }
      if (Math.abs(dx) > w * 0.12) turn(dx < 0 ? 1 : -1);
      else settle();
    };
    // 캔버스 밖에서 떼면 Phaser 는 pointerup 대신 pointerupoutside 를 보낸다 — 버린다.
    // 안 버리면 남은 downX 때문에 다음 아무 데나 누른 것이 뽑기를 연다
    const onUpOutside = () => discard();
    this.input.on('pointermove', onMove);
    this.input.on('pointerup', onUp);
    this.input.on('pointerupoutside', onUpOutside);
    this.events.once('shutdown', () => {
      this.input.off('pointermove', onMove);
      this.input.off('pointerup', onUp);
      this.input.off('pointerupoutside', onUpOutside);
    });

    if (list.length < 2) return;
    // 점 — 판 왼쪽 아래. 지금 판은 노란 긴 막대, 나머지는 흐린 짧은 막대
    const dots = this.add.graphics();
    box.add(dots);
    const dy = h / 2 - 3 * u, d = 1.3 * u, th = 0.7 * u, lx = -w / 2 + 3.6 * tk * u;
    const drawDots = () => {
      dots.clear();
      let x = lx;
      list.forEach((_, i) => {
        const dw = i === idx ? 4 * u : d;
        dots.fillStyle(i === idx ? PULL.int : T.fg, i === idx ? 1 : 0.35).fillRect(x, dy - th / 2, dw, th);
        x += dw + 0.9 * u;
      });
    };
    drawDots();
    /** dir 쪽 이웃 배너로 — 지금 판은 반대쪽으로 비키며 흐려지고, 새 판은 dir 쪽에서 들어온다 */
    const turn = (dir: 1 | -1) => {
      const prev = slides[idx];
      idx = (idx + dir + slides.length) % slides.length;
      const next = slides[idx];
      this.tweens.killTweensOf([prev, next]);
      this.tweens.add({ targets: prev, x: -dir * w * 0.18, alpha: 0, duration: 280, ease: 'Quad.easeOut' });
      next.setX(dir * w * 0.18).setAlpha(0);
      this.tweens.add({ targets: next, x: 0, alpha: 1, duration: 280, ease: 'Quad.easeOut' });
      drawDots();
      timer?.remove();
      timer = this.time.addEvent({ delay: 3500, loop: true, callback: () => turn(1) });
    };
    timer = this.time.addEvent({ delay: 3500, loop: true, callback: () => turn(1) });
  }

  /**
   * 뽑기 판 한 장 — 구운 판 그림 + [노란 배지 · 남은 날] · 제목 · 설명. 값 단추(1회 · 10회)는 두지 않는다 — 값은 뽑기 화면에서 본다
   * (대표 2026-11-23 「1회 10회 버튼은 저기에 없어도 될 듯」). 판 어디를 눌러도 뽑기 화면이다
   */
  private fillPullSlide(slide: Phaser.GameObjects.Container, b: BannerDef, w: number, h: number, r: number, u: number, tk: number) {
    const P = 18;
    const key = this.bakePullCard(`home_pull_${b.id}_${Math.round(w)}x${Math.round(h)}`, b, w, h, r, P, 1.6, tk < 1, 3.5 * u);
    slide.add(this.add.image(0, 0, key).setDisplaySize(w + P * 2, h + P * 2));

    // 글 — 왼쪽, 위에서 아래로 [배지 · D-n] · 제목 · 설명. 줄 칸 높이(u)를 정해 두고 판 가운데(점 자리만큼 위)에 묶는다
    // (Text 높이는 textSafety 여백이 붙어 실제 글자보다 커서, 그 높이로 쌓으면 판 밖으로 샌다)
    const txt = pullTexts(b), days = daysLeft(b);
    const k = u * tk, lx = -w / 2 + 3.6 * k;
    const chipH = 3.6 * k, titleH = 7 * k, subH = 3 * k;
    let y = -(chipH + 1.4 * k + titleH + 1.2 * k + subH) / 2 - 1.6 * u;
    const badgeT = this.add.text(0, 0, txt.badge, { fontSize: this.fs(2.3, k), color: PULL.ink, fontStyle: 'bold', fontFamily: MONO }).setOrigin(0.5).setLetterSpacing(2);
    const bw = badgeT.width + 2.6 * k;
    slide.add(this.add.rectangle(lx, y, bw, chipH, PULL.int, 1).setOrigin(0));
    slide.add(badgeT.setPosition(lx + bw / 2, y + chipH / 2));
    if (days !== null) {
      slide.add(this.add.text(lx + bw + 1.6 * k, y + chipH / 2, `D-${days}`, { fontSize: this.fs(2.7, k), color: PULL.css, fontStyle: 'bold', fontFamily: MONO }).setOrigin(0, 0.5));
    }
    y += chipH + 1.4 * k;
    slide.add(this.add.text(lx, y + titleH / 2, txt.title, { fontSize: this.fs(6.3, k), color: T.hiCss, fontStyle: 'bold' }).setOrigin(0, 0.5)
      .setShadow(0, 0, 'rgba(232,228,214,0.35)', 8, false, true));
    y += titleH + 1.2 * k;
    // 설명 — 흐린 크림, 「확률 UP」 · 「UR」 만 노랑
    let sx = lx;
    for (const [t, isAcc] of txt.sub) {
      const part = this.add.text(sx, y + subH / 2, t, {
        fontSize: this.fs(2.6, k), color: isAcc ? PULL.css : T.dimCss, fontStyle: isAcc ? 'bold' : 'normal',
      }).setOrigin(0, 0.5);
      slide.add(part);
      sx += part.width + 0.8 * k;
    }
  }

  /** 배너마다 판 오른쪽에 깔 그림 — 픽업 = 픽업 UR 하나, 이벤트 = 픽업 SR 들 · 상시 = 상시 UR 들을 세로 줄기로 (없으면 메뉴 뽑기 그림) */
  private pullArt(b: BannerDef): { ids: string[]; strips: boolean } {
    if (b.kind === 'pickup' && b.pickupUR) return { ids: [b.pickupUR], strips: false };
    if (b.kind === 'event' && b.pickupSR.length > 0) return { ids: b.pickupSR.slice(0, 4), strips: true };
    if (b.kind === 'standard') {
      const urs = standardURIds().slice(0, 4);
      if (urs.length > 0) return { ids: urs, strips: true };
    }
    return { ids: [], strips: false };
  }

  /**
   * 뽑기 판 그림 — 먹색 판 · 오른쪽에 배너 그림(이벤트 · 상시 = 비스듬한 세로 줄기, 픽업 = 한 장) · 노란 테두리 + 빛 번짐 ·
   * 왼쪽 위 노란 삼각 표. 한 번 굽는다
   */
  private bakePullCard(key: string, b: BannerDef, w: number, h: number, _r: number, P: number, bw: number, narrow: boolean, tab: number): string {
    if (this.textures.exists(key)) return key;
    const R = 2;
    const tex = this.textures.createCanvas(key, Math.round((w + P * 2) * R), Math.round((h + P * 2) * R));
    if (!tex) return key;
    const ctx = tex.getContext();
    ctx.scale(R, R);
    ctx.translate(P, P);
    /** 그림을 (dx, dy, dw, dh) 칸에 덮어 채운다 — fx · fy 는 가로 · 세로 초점 */
    const cover = (srcKey: string, dx: number, dy: number, dw: number, dh: number, fx: number, fy: number) => {
      if (!this.textures.exists(srcKey)) return false;
      const src = this.textures.get(srcKey).getSourceImage() as HTMLImageElement;
      const sc = Math.max(dw / src.width, dh / src.height);
      const sw = dw / sc, sh = dh / sc;
      ctx.drawImage(src, (src.width - sw) * fx, (src.height - sh) * fy, sw, sh, dx, dy, dw, dh);
      return true;
    };
    // 빛 번짐 (노랑)
    ctx.save();
    ctx.shadowColor = 'rgba(255,194,26,0.32)';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#0f0f0f';
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    // 판 + 그림
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, w, h);
    ctx.clip();
    ctx.fillStyle = '#0f0f0f';
    ctx.fillRect(0, 0, w, h);
    const art = this.pullArt(b);
    const x0 = w * (narrow ? 0.44 : 0.4);
    if (art.strips) {
      // 비스듬한 세로 줄기 — 판 오른쪽(폭 40% 부터)을 그림 수만큼. 줄기 사이는 먹색 틈
      const n = art.ids.length, sw = (w - x0) / n, k = h * 0.106;
      for (let i = 0; i < n; i++) {
        const a = x0 + i * sw, z = i === n - 1 ? w + k * 2 : a + sw;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(a + k, 0); ctx.lineTo(z + k, 0); ctx.lineTo(z - k, h); ctx.lineTo(a - k, h);
        ctx.closePath();
        ctx.clip();
        const [fx, fy] = STRIP_FOCUS[art.ids[i]] ?? [0.55, 0.2];
        cover(`home_bn_${art.ids[i]}`, a - k, 0, z - a + k * 2, h, fx, fy);
        ctx.restore();
        if (i > 0) {
          ctx.strokeStyle = '#0f0f0f';
          ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(a + k, 0); ctx.lineTo(a - k, h); ctx.stroke();
        }
      }
    } else if (art.ids.length === 1 && this.textures.exists(`home_bn_${art.ids[0]}`)) {
      // 픽업 그림 — 판 높이의 1.2배로(자르면 위 30% · 아래 70%) 오른쪽에 붙인다 (대표 11-23 「확대돼 보인다」)
      const src = this.textures.get(`home_bn_${art.ids[0]}`).getSourceImage() as HTMLImageElement;
      const dh = h * 1.2, dw = dh * src.width / src.height;
      ctx.drawImage(src, w - dw, -(dh - h) * 0.3, dw, dh);
    } else {
      cover('menu_gacha_face', x0, 0, w - x0, h, 0.75, 0.28);
    }
    // 왼쪽 먹색 덮개 — 글 자리(40% 까지)는 먹색, 그림 왼쪽 끝을 먹색에 녹인다
    const fade = ctx.createLinearGradient(0, 0, w, 0);
    fade.addColorStop(0, 'rgba(15,15,15,1)');
    fade.addColorStop(Math.max(0, x0 / w - 0.02), 'rgba(15,15,15,1)');
    fade.addColorStop(Math.min(1, x0 / w + 0.13), 'rgba(15,15,15,0)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, 0, w, h);
    ctx.restore();
    // 테두리 노랑 — 칸 안쪽에 그려 바깥 끝이 칸과 같다 (11-24 aa653efa 와 같은 까닭)
    ctx.lineWidth = bw;
    ctx.strokeStyle = PULL.css;
    ctx.strokeRect(bw / 2, bw / 2, w - bw, h - bw);
    // 왼쪽 위 노란 삼각 표
    ctx.fillStyle = PULL.css;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(tab, 0); ctx.lineTo(0, tab); ctx.closePath(); ctx.fill();
    tex.refresh();
    return key;
  }

  /** 스토리 칸 — 1화가 열렸다(대표 12-01 「곧 열려요면 안 된다」). 진행 기록대로 「1화 보기 · 이어 보기 · 완료」,
   *  아래 막대 = 1화를 어디까지 봤나. 누르면 화 목록(대표 12-01 「목록처럼 떠야」). 캐릭터 칸과 같은 짜임(왼쪽 네모 · 글 · ›) */
  private createStoryCard(x: number, y: number, w: number, h: number, u: number) {
    const p = loadEp1();
    const label = p.point === 'done' ? '1화 완료' : p.point === 'none' ? '1화 보기' : '1화 이어 보기';
    const box = this.makeBox(x, y, w, h, () => this.showStoryPanel(), true);
    box.add(this.darkBox(w, h));
    const lead = this.miniLead(h, u);
    box.add(this.lineIcon('story', 5.4 * u).setPosition(-w / 2 + lead / 2, 0));
    const tx = this.miniText(box, w, lead, u, '스토리');
    box.add(this.add.text(tx, 1.4 * u, label, { fontSize: this.fs(3.3, u), color: T.hiCss, fontStyle: 'bold' }).setOrigin(0, 0.5));
    const barW = w / 2 - 6.4 * u - tx, by = 4.6 * u;
    box.add(this.add.rectangle(tx, by, barW, 0.7 * u, T.fg, 0.16).setOrigin(0, 0.5));
    box.add(this.add.rectangle(tx, by, Math.max(0.7 * u, barW * EP1_FRACTION[p.point]), 0.7 * u, T.fg, 1).setOrigin(0, 0.5));
  }

  /**
   * 게임 시작 — 크림 반전 칸(오른쪽 위 모서리를 자름) · 가는 빗금 · 「START」 · 「게임 시작」 · ▶▶▶(차례로 밝아짐) · 선글라스 똥.
   * 그림은 칸 크기 그대로 굽는다(테두리 · 턱 없음) — 옆 캐릭터 · 스토리 칸과 위아래 끝이 맞는다
   */
  private createStartButton(x: number, y: number, w: number, h: number, u: number) {
    const P = 12;
    const key = this.bakeStart(`home_start_${Math.round(w)}x${Math.round(h)}`, w, h, 4 * u, P);
    const box = this.makeBox(x, y, w, h, () => this.startGame(GameMode.CLASSIC));
    box.add(this.add.image(0, 0, key).setDisplaySize(w + P * 2, h + P * 2));
    const ink = PULL.ink, lx = -w / 2 + 4.8 * u;
    box.add(this.add.text(lx, -6.6 * u, 'START', { fontSize: this.fs(2.4, u), color: ink, fontStyle: 'bold', fontFamily: MONO })
      .setOrigin(0, 0.5).setLetterSpacing(Math.round(0.8 * u)).setAlpha(0.55));
    box.add(this.add.text(lx, 0, '게임 시작', { fontSize: this.fs(7.4, u), color: ink, fontStyle: 'bold' }).setOrigin(0, 0.5));
    // ▶▶▶ — 0.25초마다 밝은 칸이 오른쪽으로 (가는 쪽을 보인다)
    const arrows = [0, 1, 2].map(i => this.add.text(lx + i * 2.8 * u, 6.8 * u, '▶', { fontSize: this.fs(3.1, u), color: ink, fontStyle: 'bold' }).setOrigin(0, 0.5));
    box.add(arrows);
    let lit = 0;
    const paint = () => arrows.forEach((a, i) => a.setAlpha([0.25, 0.5, 1][(i - lit + 3) % 3]));
    paint();
    this.time.addEvent({ delay: 250, loop: true, callback: () => { lit = (lit + 1) % 3; paint(); } });
    if (this.textures.exists('poop_sunglass')) {
      const pp = this.add.image(w / 2 - 8.6 * u, h / 2 - 8 * u, 'poop_sunglass').setAngle(8);
      pp.setScale(13.9 * u / Math.max(pp.width, pp.height));
      box.add(pp);
    }
  }

  /** 시작 칸 그림 — 크림 면(오른쪽 위 cut 만큼 자름) · 가는 빗금 · 둘레 은은한 빛 */
  private bakeStart(key: string, w: number, h: number, cut: number, P: number): string {
    if (this.textures.exists(key)) return key;
    const R = 2;
    const tex = this.textures.createCanvas(key, Math.round((w + P * 2) * R), Math.round((h + P * 2) * R));
    if (!tex) return key;
    const ctx = tex.getContext();
    ctx.scale(R, R);
    ctx.translate(P, P);
    const shape = () => {
      ctx.beginPath();
      ctx.moveTo(0, 0); ctx.lineTo(w - cut, 0); ctx.lineTo(w, cut); ctx.lineTo(w, h); ctx.lineTo(0, h);
      ctx.closePath();
    };
    ctx.save();
    ctx.shadowColor = 'rgba(232,228,214,0.22)';
    ctx.shadowBlur = 18;
    shape();
    ctx.fillStyle = T.fgCss;
    ctx.fill();
    ctx.restore();
    ctx.save();
    shape();
    ctx.clip();
    ctx.strokeStyle = 'rgba(0,0,0,0.05)';
    ctx.lineWidth = 2;
    for (let sx = 0; sx < w + h; sx += 9) { ctx.beginPath(); ctx.moveTo(sx, 0); ctx.lineTo(sx - h * 0.7, h); ctx.stroke(); }
    ctx.restore();
    tex.refresh();
    return key;
  }


  // ── 스토리 화 목록 (대표 12-01 「누르면 목록처럼」 · 흰 터미널 창) ─────────────
  // 창 「스토리」, 줄 = 화 하나. 지금은 1화 + 다음 화(잠김) 한 줄만 —
  // 몇 화까지 있는지 · 제목 · 여는 조건은 아직 안 정했다. 떠 있는 동안은 settingsPanel 자리를 같이 써서 다시 그리기 · 알림이 기다린다

  private showStoryPanel() {
    if (this.settingsPanel) return;
    const SW = this.scale.width, SH = this.scale.height, cx = SW / 2;
    const pw = Math.min(432, SW - 32), rowH = 62, rowGap = 8, pad = 12, rows = 2;
    const ph = 30 + pad + rows * (rowH + rowGap) + pad - rowGap + 4;
    const top = Math.round((SH - ph) / 2), left = Math.round(cx - pw / 2);
    const panelRect = new Phaser.Geom.Rectangle(left, top, pw, ph);

    const overlay = this.add.rectangle(cx, SH / 2, SW, SH, 0x060606, 0.72).setDepth(50).setInteractive();
    const panel = this.add.container(0, 0).setDepth(51);
    this.settingsPanel = panel;
    this.menuButtons.forEach(b => b.disableInteractive());
    const closePanel = () => {
      overlay.destroy();
      panel.destroy();
      this.settingsPanel = null;
      this.menuButtons.forEach(b => { if (b.active) b.setInteractive().setScale(1); });
      this.events.off('shutdown', closePanel);
      this.checkResize();
    };
    this.events.once('shutdown', closePanel);
    overlay.on('pointerdown', (p: Phaser.Input.Pointer) => { if (!panelRect.contains(p.x, p.y)) closePanel(); });

    const bodyTop = addTermWindow(this, panel, left, top, pw, ph, '스토리', '', closePanel);
    const x0 = left + pad, rw = pw - pad * 2;

    /** 화 한 줄 — 왼쪽 번호 칸 · 제목 · 한 줄 설명 · 진행 막대 · 오른쪽 상태. 열린 화만 눌린다 */
    const makeRow = (i: number, n: number, sub: string, open: boolean, right: string, fill: number, onTap?: () => void) => {
      const y = bodyTop + pad + i * (rowH + rowGap) + rowH / 2;
      const row = this.add.container(x0 + rw / 2, y).setAlpha(open ? 1 : 0.55);
      row.add(termBox(this, -rw / 2, -rowH / 2, rw, rowH));
      const nb = this.add.graphics().lineStyle(1, T.fg, 1);
      if (open) nb.strokeRect(-rw / 2 + 12, -20, 40, 40);
      else for (let k = 0; k < 40; k += 6) { nb.lineBetween(-rw / 2 + 12 + k, -20, -rw / 2 + 12 + Math.min(k + 3, 40), -20); nb.lineBetween(-rw / 2 + 12 + k, 20, -rw / 2 + 12 + Math.min(k + 3, 40), 20); nb.lineBetween(-rw / 2 + 12, -20 + k, -rw / 2 + 12, -20 + Math.min(k + 3, 40)); nb.lineBetween(-rw / 2 + 52, -20 + k, -rw / 2 + 52, -20 + Math.min(k + 3, 40)); }
      row.add(nb);
      row.add(termText(this, -rw / 2 + 32, 0, String(n).padStart(2, '0'), { size: 17, bold: true, mono: true, color: open ? T.hiCss : T.dimCss }).setOrigin(0.5));
      row.add(termText(this, -rw / 2 + 64, -12, `${n}화`, { size: 17, bold: true, color: T.hiCss }).setOrigin(0, 0.5));
      row.add(termText(this, -rw / 2 + 64, 8, sub, { size: 11, color: T.dimCss }).setOrigin(0, 0.5));
      if (open) {
        const barW = rw - 64 - 112;
        row.add(this.add.rectangle(-rw / 2 + 64, 22, barW, 3, T.fg, 0.15).setOrigin(0, 0.5));
        if (fill > 0) row.add(this.add.rectangle(-rw / 2 + 64, 22, Math.max(4, barW * fill), 3, T.fg, 1).setOrigin(0, 0.5));
        row.add(termButton(this, rw / 2 - 54, 0, 84, 32, right, { inverse: true, size: 13 }));
      } else {
        row.add(termText(this, rw / 2 - 14, -8, '잠김', { size: 12, bold: true, color: T.dimCss }).setOrigin(1, 0.5));
        row.add(termText(this, rw / 2 - 14, 10, right, { size: 12, color: T.dimCss }).setOrigin(1, 0.5));
      }
      if (open && onTap) wireButton(this, row, rw, rowH, onTap, true);
      panel.add(row);
    };

    const p = loadEp1();
    const done = p.point === 'done';
    const action = done ? '다시 보기' : p.point === 'none' ? '보기' : '이어 보기';
    makeRow(0, 1, done ? '다 봤어요 · 치비 · 광부 · 루트' : '치비 · 광부 · 루트', true, action, EP1_FRACTION[p.point], () => {
      this.leaving = true;   // 먼저 — closePanel 의 checkResize 가 미뤄 둔 크기 바뀜으로 홈을 다시 그리지 않게 (리뷰 4회차)
      closePanel();
      this.sound.stopAll();
      startEp1(this, done);
    });
    makeRow(1, 2, '다음 이야기', false, '곧 열려요', 0);
  }

  // ── 설정 팝업 (A안) ─────────────────────────────────────────────────────
  // 흰 터미널 창(12-01) — 줄은 셋(소리 · 화면 효과 · 랭킹 이니셜)이고 줄 전체가 눌린다. 맨 아래 버전 정보 한 줄.
  // 시안: 작업실 사본(레포 밖) mockups/collection/w-settings.html (?c=white). 예전 보라 판 · 나무 제목판은 12-01 에 뺐다

  private showSettingsPanel() {
    if (this.settingsPanel) return;

    // 흰 터미널 창 (대표 12-01 「흰색으로 진행」) — 제목줄 「설정」, 줄 셋(소리 · 화면 효과 · 랭킹 이니셜) + 버전 한 줄
    const SW = this.scale.width, SH = this.scale.height;
    const cx = SW / 2;
    const pw = Math.min(432, SW - 32);
    const rowH = 56, rowGap = 8, pad = 14;
    const ph = 30 + pad + 3 * (rowH + rowGap) + 30;
    const top = Math.round((SH - ph) / 2);
    const left = Math.round(cx - pw / 2);
    const panelRect = new Phaser.Geom.Rectangle(left, top, pw, ph);

    // 덮개 — 판 밖을 누르면 닫힌다. 판 안 빈자리는 덮개로 새지 않게 여기서 거른다
    const overlay = this.add.rectangle(cx, SH / 2, SW, SH, 0x060606, 0.72).setDepth(50).setInteractive();
    const panel = this.add.container(0, 0).setDepth(51);
    this.settingsPanel = panel;
    // 뒤 메뉴 버튼은 팝업이 떠 있는 동안 꺼 둔다 — 판 위를 누른 손가락이 뒤로 새지 않게
    this.menuButtons.forEach(b => b.disableInteractive());

    let initialsInput: HTMLInputElement | null = null;
    const closePanel = () => {
      initialsInput?.remove();
      initialsInput = null;
      overlay.destroy();
      panel.destroy();
      this.settingsPanel = null;
      this.menuButtons.forEach(b => { if (b.active) b.setInteractive().setScale(1); });
      this.events.off('shutdown', closePanel);
      this.checkResize();   // 떠 있는 동안 화면 크기가 바뀌었으면 이제 다시 그린다 (씬이 끝나는 중이면 안 한다)
    };
    this.events.once('shutdown', closePanel);
    overlay.on('pointerdown', (p: Phaser.Input.Pointer) => {
      if (!panelRect.contains(p.x, p.y)) closePanel();
    });

    const bodyTop = addTermWindow(this, panel, left, top, pw, ph, '설정', '', closePanel);
    const x0 = left + pad, rw = pw - pad * 2;

    /** 줄 하나 — 흐린 테두리 칸 · 글리프 · 제목 · 설명. 줄 전체가 버튼이다. 오른쪽 조작부는 호출하는 쪽이 붙인다 */
    const makeRow = (i: number, glyph: string, label: string, sub: string, onTap: () => void) => {
      const y = bodyTop + pad + i * (rowH + rowGap) + rowH / 2;
      const row = this.add.container(cx, y);
      row.add(termBox(this, -rw / 2, -rowH / 2, rw, rowH));
      const icon = termText(this, -rw / 2 + 22, 0, glyph, { size: 15, bold: true, mono: true, color: T.dimCss }).setOrigin(0.5);
      const t = termText(this, -rw / 2 + 46, -9, label, { size: 17, bold: true, color: T.hiCss }).setOrigin(0, 0.5);
      const s = termText(this, -rw / 2 + 46, 12, sub, { size: 11, color: T.dimCss }).setOrigin(0, 0.5);
      row.add([icon, t, s]);
      wireButton(this, row, rw, rowH, onTap, true);
      panel.add(row);
      return { row, icon, title: t, sub: s };
    };

    // 소리 — 런타임 상태(this.sound.mute)가 단일 진실. 저장은 setBgmMuted
    const sound = makeRow(0, '♪', '소리', '배경음악 (끄면 모든 소리 꺼짐)', () => {
      const muted = !this.sound.mute;
      this.sound.mute = muted;
      setBgmMuted(muted);
      setSound(!muted);
    });
    const setSound = termToggle(this, sound.row, rw / 2 - 48, 0, !this.sound.mute);

    // 화면 효과 — 빛 번짐(블룸). setBloomEnabled 가 저장하고 떠 있는 씬에도 바로 반영한다
    const fx = makeRow(1, '✦', '화면 효과', '빛 번짐 — 느린 기기면 꺼 두세요', () => {
      const on = !isFxBloomEnabled();
      setBloomEnabled(on);
      setFx(on);
    });
    const setFx = termToggle(this, fx.row, rw / 2 - 48, 0, isFxBloomEnabled());

    // 랭킹 이니셜 — 게임오버 입력과 같은 규칙 (영어 대문자 3자, setUserInitials 가 검증)
    let editing = false;
    const ini = makeRow(2, 'ID', '랭킹 이니셜', '랭킹에 표시되는 3글자', () => {
      if (editing) commitInitials(); else startInitials();
    });
    const subDefault = ini.sub.text;
    const bw = 52, bx = rw / 2 - 10 - bw / 2;
    const btn = termButton(this, bx, 0, bw, 32, '변경', { inverse: true, size: 14 });
    const btnLabel = btn.list[1] as Phaser.GameObjects.Text;
    ini.row.add(btn);
    // 글자 칸 — 제목·설명 오른쪽에 붙는다. 폭이 좁으면 칸을 줄인다
    const textRight = -rw / 2 + 46 + Math.max(ini.title.width, ini.sub.width) + 8;
    const tilesRight = bx - bw / 2 - 8;
    const tile = Math.max(20, Math.min(26, Math.floor((tilesRight - textRight - 8) / 3)));
    const tilesW = tile * 3 + 8;
    const tilesX = tilesRight - tilesW;
    const tileTexts: Phaser.GameObjects.Text[] = [];
    for (let k = 0; k < 3; k++) {
      const tx = tilesX + k * (tile + 4) + tile / 2;
      ini.row.add(this.add.rectangle(tx, 0, tile, tile + 4, T.bg, 1).setStrokeStyle(1, T.fg));
      const ch = termText(this, tx, 0, '', { size: Math.round(tile * 0.6), bold: true, mono: true, color: T.hiCss }).setOrigin(0.5);
      tileTexts.push(ch);
      ini.row.add(ch);
    }
    const showInitials = () => {
      const s = getUserInitials() ?? '';
      tileTexts.forEach((t, k) => t.setText(s[k] ?? '_').setColor(s[k] ? T.hiCss : T.dimCss));
    };
    showInitials();
    const setSub = (msg: string, err: boolean) => ini.sub.setText(msg).setColor(err ? '#ff6b6b' : T.dimCss);

    // 입력은 게임오버처럼 HTML input — 글자 칸 위에 겹쳐 띄운다 (캔버스 위치·스케일에 맞춘다)
    const startInitials = () => {
      editing = true;
      btnLabel.setText('저장');
      const rect = this.game.canvas.getBoundingClientRect();
      const kx = rect.width / SW, ky = rect.height / SH;
      const m = ini.row.getWorldTransformMatrix();
      const leftPx = rect.left + (m.tx + tilesX - 2) * kx;
      const h = Math.max(44, tile + 8);
      const topPx = rect.top + (m.ty - h / 2) * ky;
      const el = document.createElement('input');
      el.type = 'text';
      el.maxLength = 3;
      el.placeholder = 'ABC';
      el.value = getUserInitials() ?? '';
      el.autocapitalize = 'characters';
      el.style.cssText = `
        position: fixed; left: ${leftPx}px; top: ${topPx}px;
        width: ${Math.round((tilesW + 4) * kx)}px; height: ${Math.round(h * ky)}px;
        font-size: ${Math.round(tile * 0.7 * ky)}px; text-align: center; text-transform: uppercase;
        border: ${Math.max(1, Math.round(1.5 * ky))}px solid ${T.fgCss}; border-radius: 0;
        background: ${T.bgCss}; color: #fff; font-weight: bold; letter-spacing: ${Math.round(4 * kx)}px; font-family: ${MONO};
        outline: none; box-sizing: border-box; padding: 0; z-index: 9999;
      `;
      el.addEventListener('input', () => { el.value = el.value.toUpperCase().replace(/[^A-Z]/g, ''); });
      el.addEventListener('keydown', (e) => { if (e.key === 'Enter') commitInitials(); });
      document.body.appendChild(el);
      el.focus();
      initialsInput = el;
      setSub('영어 대문자 3자', false);
    };
    const commitInitials = () => {
      if (!initialsInput) return;
      const v = initialsInput.value.trim().toUpperCase();
      if (v.length !== 3) { setSub('정확히 3글자를 입력하세요', true); initialsInput.focus(); return; }
      if (!setUserInitials(v)) { setSub('영어 대문자만 입력하세요', true); initialsInput.focus(); return; }
      initialsInput.remove();
      initialsInput = null;
      editing = false;
      btnLabel.setText('변경');
      setSub(subDefault, false);
      showInitials();
    };

    // 버전 정보 — 릴리스 노트 최신 버전
    const vy = bodyTop + pad + 3 * (rowH + rowGap) + 8;
    panel.add(termText(this, x0 + 4, vy, '버전 정보', { size: 13, color: T.dimCss }).setOrigin(0, 0.5));
    panel.add(termText(this, x0 + rw - 4, vy, RELEASE_NOTES[0]?.version ?? '', { size: 13, mono: true, color: T.hiCss }).setOrigin(1, 0.5));
  }

  private startGame(mode: GameMode) {
    if (mode === GameMode.CLASSIC) {
      this.go('DifficultySelectScene', { gameMode: mode });
    } else {
      this.go('GameScene', { gameMode: mode, difficulty: 'HARD' });
    }
  }
}
