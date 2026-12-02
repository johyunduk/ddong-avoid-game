import Phaser from 'phaser';
import { Difficulty, GameMode, DIFFICULTIES, type DifficultyConfig } from '../types/GameMode';
import { isChristmasSeason } from '../utils/seasonChecker';
import { getSafeSelectedWallpaper, getWallpaperDef } from '../utils/wallpaper';
import BaseScene from './BaseScene';
import { addBackground, seasonalBackground } from '../utils/background';
import { getHighScore } from '../utils/localStorage';
import { wireButton } from '../utils/buttonSkin';
import { MONO, T, termText } from '../ui/terminal';
import { discardPendingLoads, loadCharacterAssets } from '../utils/characterAssets';
import { getSafeSelectedCharacter } from '../utils/character';

/**
 * 카드 한 장 (C안 — 위는 그 난이도의 게임 맵, 아래는 똥 개수 · 속도 · 이번 달 최고).
 * 흰 터미널 결 + 배경 어둡게(대표 12-02 「1 어둡게」 · 시안 w-diff.html?bg=dim). 난이도 색은 뜻이 있어 칸 위 가는 띠 · 속도 막대에만 남긴다
 */
interface CardSpec {
  /** 텍스처 키·점수 키로 쓰는 난이도 (PHYSICAL 포함) */
  id: Difficulty;
  name: string;
  description: string;
  poopCount: number;
  baseSpeed: number;
  /** 맵 썸네일로 쓸 게임 배경 키 */
  bgKey: string;
  /** 난이도 색 — 칸 위 띠 · 속도 막대 */
  color: number;
  /** 오른쪽 위 뱃지 똥 — 없으면 '능력 OFF' 표시 (PHYSICAL) */
  badge?: string;
  onClick: () => void;
}

// GameScene 의 난이도별 배경과 같다 (getBackgroundKey)
const MAP_BG: Record<string, string> = {
  [Difficulty.NORMAL]: 'background3',
  [Difficulty.HARD]: 'background',
  [Difficulty.EXTREME]: 'background2',
  [Difficulty.PHYSICAL]: 'background2',
};
const BADGE: Record<string, string> = {
  [Difficulty.NORMAL]: 'poop',
  [Difficulty.HARD]: 'poop_glasses',
  [Difficulty.EXTREME]: 'poop_sunglass',
};
/** 똥 줄 칸 수 — 가장 많은 난이도(EXTREME 8개) 기준 */
const POOP_SLOTS = 8;
/** 카드 아래 글 자리(이름 · 한 줄 · 똥 · 속도 · 최고) 높이 — 나머지가 맵 그림 */
const TEXT_H = 128;
/** 난이도 색 — 홈 · 랭킹 탭 이전부터 쓰던 노랑 · 주황 · 빨강 · 회색 */
const DIFF_COLOR: Record<string, number> = {
  [Difficulty.NORMAL]: 0xffc21a, [Difficulty.HARD]: 0xff8a1f, [Difficulty.EXTREME]: 0xff4a3d, [Difficulty.PHYSICAL]: 0x9aa4b2,
};

export default class DifficultySelectScene extends BaseScene {
  private gameMode: GameMode = GameMode.CLASSIC;

  constructor() {
    super('DifficultySelectScene');
  }

  init(data: { gameMode?: GameMode }) {
    if (data.gameMode) {
      this.gameMode = data.gameMode;
    }
  }

  preload() {
    // 선택된 배경화면 미리 로딩 (GameScene 진입 전 캐싱)
    const wpId = getSafeSelectedWallpaper();
    // 시즌(12 · 1월)엔 GameScene 이 깔 크리스마스판을 받는다 — 기본 배경의 크리스마스판은 난이도를 고른 뒤 GameScene 이 한 장만 받는다
    const wpDef = wpId ? getWallpaperDef(wpId) : null;
    const wpBg = wpDef ? seasonalBackground(wpDef.bgKey, wpDef.bgPath, isChristmasSeason()) : null;
    if (wpBg && !this.textures.exists(wpBg.key)) {
      this.load.image(wpBg.key, wpBg.path);
    }

    // 난이도 선택 화면 배경
    if (!this.textures.exists('background')) {
      this.load.image('background', 'assets/backgrounds/background.webp');
    }

    // 카드 썸네일 = 난이도별 게임 배경 (NORMAL=background3 · HARD=background · EXTREME/PHYSICAL=background2)
    // 게임에서 어차피 쓰는 그림이라 여기서 미리 받아 둔다
    if (!this.textures.exists('background2')) this.load.image('background2', 'assets/backgrounds/background2.webp');
    if (!this.textures.exists('background3')) this.load.image('background3', 'assets/backgrounds/background3.webp');
    // 카드 똥 줄·뱃지
    if (!this.textures.exists('poop')) this.load.image('poop', 'assets/poops/poop.webp');
    if (!this.textures.exists('poop_glasses')) this.load.image('poop_glasses', 'assets/poops/poop_glasses.webp');
    if (!this.textures.exists('poop_sunglass')) this.load.image('poop_sunglass', 'assets/poops/poop_sunglass.webp');

    // ── 게임 에셋 미리 로딩 (캐시된 항목은 건너뜀) ──
    if (this.gameMode === GameMode.CLASSIC) {
      // 똥 이미지
      if (!this.textures.exists('poop_sunglass2')) this.load.image('poop_sunglass2', 'assets/poops/poop_sunglass2.webp');
      if (!this.textures.exists('poop_smile')) this.load.image('poop_smile', 'assets/poops/poop_smile.webp');
      if (!this.textures.exists('gold_poop')) this.load.image('gold_poop', 'assets/poops/gold_poop.webp');
      if (!this.textures.exists('diamond_poop')) this.load.image('diamond_poop', 'assets/poops/diamond_poop.webp');
      if (!this.textures.exists('topaz_poop')) this.load.image('topaz_poop', 'assets/poops/topaz.webp');

      // 크리스마스 시즌 똥
      if (isChristmasSeason()) {
        if (!this.textures.exists('xmas_poop_ribbon')) this.load.image('xmas_poop_ribbon', 'assets/poops/xmas_present_poop.webp');
        if (!this.textures.exists('xmas_poop_nose')) this.load.image('xmas_poop_nose', 'assets/poops/xmas_nose_poop.webp');
        if (!this.textures.exists('xmas_poop_santa')) this.load.image('xmas_poop_santa', 'assets/poops/xmas_santa_poop.webp');
        if (!this.textures.exists('xmas_poop_rudolf')) this.load.image('xmas_poop_rudolf', 'assets/poops/xmas_rudolf_poop.webp');
        if (!this.textures.exists('xmas_poop_beard')) this.load.image('xmas_poop_beard', 'assets/poops/xmas_beard_poop.webp');
      }

      // BGM — 크리스마스 곡(xmas_poop.mp3)은 여기서 받지 않는다. EXTREME 판에서만 쓰는데 Web Audio 는 곡 전체를
      // PCM 으로 들고 있어 175초 = 64MB 다 (2026-10-18 렉 실측). GameScene.preload 가 EXTREME 판일 때만 받는다
      if (!this.cache.audio.exists('bgMusic')) this.load.audio('bgMusic', 'assets/bgms/poop.mp3');

    }
  }

  create() {
    super.create();

    // 카드가 남은 높이를 나눠 채우므로 옛 가운데 맞춤(yOff)은 쓰지 않는다
    const { W, H, cx } = this.getScaleInfo();
    // 이 화면에서 구운 카드 그림(diffw_*)은 나갈 때 내린다 — 키에 카드 크기가 들어가 남겨 두면 화면 크기마다 쌓인다
    this.events.once('shutdown', () => {
      for (const key of this.textures.getTextureKeys()) if (key.startsWith('diffw_')) this.textures.remove(key);
    });

    // 배경을 어둡게 깐다 — 수집 · 랭킹과 같은 결
    addBackground(this, 'background', W, H);
    this.add.rectangle(cx, H / 2, W, H, 0x0f0f0f, 0.8);

    // 뒤로 — 왼쪽 위 「← 뒤로」 흰 테 칸
    this.createBackButton(50, 27);

    // 제목 — 왼쪽 「난이도 선택」 · 아래 한 줄
    termText(this, 16, 63, '난이도 선택', { size: 26, bold: true, color: T.hiCss, glow: true }).setOrigin(0, 0.5);
    termText(this, 16, 92, '한 칸을 누르면 바로 시작해요', { size: 12, color: T.dimCss }).setOrigin(0, 0.5);

    // 2x2 카드 — NORMAL · HARD / EXTREME · PHYSICAL. 남은 높이를 나눠 쓰되 너무 커지거나 작아지지 않게
    const SIDE = 16, GAP = 12;
    const cw = Math.floor((W - SIDE * 2 - GAP) / 2);
    const top = 112;
    // 하한 170 — 글 자리(TEXT_H 128) 위에 그림이 조금은 남게. 그보다 낮은 화면은 아래가 잘린다(ponytail: 320×480 아래)
    const ch = Phaser.Math.Clamp(Math.floor((H - top - 16 - GAP) / 2), 170, 290);
    const specs: CardSpec[] = [
      ...DIFFICULTIES.map((d: DifficultyConfig): CardSpec => ({
        id: d.difficulty, name: d.name, description: d.description, poopCount: d.poopCount, baseSpeed: d.baseSpeed,
        bgKey: MAP_BG[d.difficulty], color: DIFF_COLOR[d.difficulty], badge: BADGE[d.difficulty],
        onClick: () => this.startGame(d.difficulty),
      })),
      this.physicalSpec(),
    ];
    specs.forEach((spec, i) => {
      const x = SIDE + cw / 2 + (i % 2) * (cw + GAP);
      const y = top + ch / 2 + Math.floor(i / 2) * (ch + GAP);
      this.createCard(spec, x, y, cw, ch);
    });

    // 판 캐릭터 에셋을 미리 받아 둔다 (렉 #7) — 화면은 먼저 띄우고, 난이도를 고르는 동안 뒤에서.
    // 이전 판과 다른 캐릭터면 이전 캐릭터 몫을 여기서 내린다 (판이 끝나 그 텍스처를 그리는 오브젝트가 없다).
    // 다 받기 전에 판을 시작해도 GameScene.preload 가 남은 것만 받는다
    loadCharacterAssets(this, getSafeSelectedCharacter(), { deferred: true });
    this.load.start();
  }

  /** PHYSICAL — EXTREME 규칙 그대로, 캐릭터 능력만 끈다. 점수는 PHYSICAL 키로 따로 쌓인다 */
  private physicalSpec(): CardSpec {
    const ext = DIFFICULTIES.find(d => d.difficulty === Difficulty.EXTREME) ?? DIFFICULTIES[DIFFICULTIES.length - 1];
    return {
      id: Difficulty.PHYSICAL, name: 'PHYSICAL', description: '능력 없음 · 순수 실력',
      poopCount: ext.poopCount, baseSpeed: ext.baseSpeed,
      bgKey: MAP_BG[Difficulty.PHYSICAL], color: DIFF_COLOR[Difficulty.PHYSICAL],
      onClick: () => {
        this.sound.stopAll();
        discardPendingLoads(this);   // 뒤에서 받던 캐릭터 에셋 — 늦게 와서 되살아나지 않게
        this.scene.start('GameScene', { gameMode: this.gameMode, difficulty: Difficulty.EXTREME, purePhysical: true });
      },
    };
  }

  /** 카드 — 먹색 칸 · 흐린 테, 위 난이도 색 띠, 맵 그림(주사선 · 아래로 먹색에 녹음), 이름 · 한 줄 · 똥 · 속도 · 최고 */
  private createCard(spec: CardSpec, x: number, y: number, w: number, h: number) {
    const box = this.add.container(x, y);
    const L = -w / 2, Tp = -h / 2;
    const ph = h - TEXT_H;   // 맵 그림 높이

    box.add(this.add.rectangle(0, 0, w, h, 0x141414, 1).setStrokeStyle(1, T.fg, T.lineA));
    const face = this.bakeCardFace(`diffw_face_${spec.id}_${w - 2}x${ph}`, spec.bgKey, w - 2, ph, spec.id === Difficulty.PHYSICAL);
    box.add(this.add.image(0, Tp + 1, face).setOrigin(0.5, 0).setDisplaySize(w - 2, ph));
    box.add(this.add.rectangle(0, Tp, w, 3, spec.color, 1).setOrigin(0.5, 0));

    // 오른쪽 위 — 뱃지 똥 / 왼쪽 위 — 능력 OFF (PHYSICAL)
    if (spec.badge) {
      // 그림이 낮은(짧은 화면) 카드에서는 뱃지를 그림 높이에 맞춰 줄인다 — 이름 글을 덮지 않게
      const bs = Math.min(40, ph - 10);
      if (this.textures.exists(spec.badge)) box.add(this.add.image(w / 2 - 10 - bs / 2, Tp + 6 + bs / 2, spec.badge).setDisplaySize(bs, bs));
    } else {
      box.add(this.add.rectangle(L + 10, Tp + 12, 70, 20, 0x0f0f0f, 0.75).setOrigin(0).setStrokeStyle(1, T.fg, 1));
      box.add(this.add.text(L + 45, Tp + 22, '능력 OFF', { fontSize: '11px', color: T.hiCss, fontStyle: 'bold' }).setOrigin(0.5));
    }

    // 아래 — 이름 · 한 줄 · 똥 · 속도 · 최고
    const lx = L + 12, ty = Tp + ph;
    box.add(this.add.text(lx, ty + 8, spec.name, { fontSize: '23px', color: T.hiCss, fontStyle: 'bold', fontFamily: MONO }).setOrigin(0, 0.5).setLetterSpacing(1));
    box.add(this.add.text(lx, ty + 33, spec.description, { fontSize: '12px', color: T.fgCss }).setOrigin(0, 0.5));
    const label = { fontSize: '11px', color: T.dimCss };
    const g = this.add.graphics();
    box.add(g);
    // 똥 — 칸 수만큼 크림 네모, 나머지는 흐리게
    box.add(this.add.text(lx, ty + 56, '똥', label).setOrigin(0, 0.5));
    const cell = Math.min(9, Math.floor((w - 24 - 34 - (POOP_SLOTS - 1) * 3) / POOP_SLOTS));
    for (let i = 0; i < POOP_SLOTS; i++) {
      g.fillStyle(T.fg, i < spec.poopCount ? 1 : 0.15).fillRect(lx + 34 + i * (cell + 3), ty + 56 - cell / 2, cell, cell);
    }
    // 속도 — 4칸 막대(난이도 색), 나머지는 흐리게
    box.add(this.add.text(lx, ty + 76, '속도', label).setOrigin(0, 0.5));
    const level = this.getSpeedLevel(spec.baseSpeed), bw = Math.min(18, Math.floor((w - 24 - 34 - 9) / 4));
    for (let i = 0; i < 4; i++) {
      g.fillStyle(i < level ? spec.color : T.fg, i < level ? 1 : 0.15).fillRect(lx + 34 + i * (bw + 3), ty + 72, bw, 9);
    }
    // 점선 · 이번 달 최고
    for (let dx = 0; dx < w - 24; dx += 6) g.fillStyle(T.fg, 0.16).fillRect(lx + dx, ty + 94, 3, 1);
    box.add(this.add.text(lx, ty + 110, '최고', label).setOrigin(0, 0.5));
    const best = getHighScore(spec.id);
    box.add(this.add.text(w / 2 - 12, ty + 110, best > 0 ? best.toLocaleString() : '—', {
      fontSize: '13px', color: T.hiCss, fontStyle: 'bold', fontFamily: MONO,
    }).setOrigin(1, 0.5));

    wireButton(this, box, w, h, spec.onClick);
  }

  /**
   * 맵 그림을 한 번 굽는다 — 게임 배경을 스카이라인 쪽으로 잘라 넣고, 가는 주사선 · 아래 30% 를 먹색(#141414)에 녹인다.
   * 2배로 굽고 절반 크기로 띄운다. PHYSICAL 은 흑백
   */
  private bakeCardFace(key: string, srcKey: string, w: number, h: number, gray: boolean): string {
    if (this.textures.exists(key)) return key;
    const R = 2;
    const tex = this.textures.createCanvas(key, Math.round(w * R), Math.round(h * R));
    if (!tex) return key;
    const ctx = tex.getContext();
    ctx.scale(R, R);
    ctx.fillStyle = '#141414';
    ctx.fillRect(0, 0, w, h);
    if (this.textures.exists(srcKey)) {
      const src = this.textures.get(srcKey).getSourceImage() as HTMLImageElement;
      // 덮어 채우기 — 세로는 스카이라인(아래 70% 지점)에 맞춘다
      const sc = Math.max(w / src.width, h / src.height);
      const sw = w / sc, sh = h / sc;
      ctx.drawImage(src, (src.width - sw) / 2, (src.height - sh) * 0.7, sw, sh, 0, 0, w, h);
      if (gray) {
        const img = ctx.getImageData(0, 0, Math.round(w * R), Math.round(h * R));
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const v = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
          d[i] = d[i + 1] = d[i + 2] = v;
        }
        ctx.putImageData(img, 0, 0);
      }
    }
    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    for (let yy = 3; yy < h; yy += 4) ctx.fillRect(0, yy, w, 1);
    const g = ctx.createLinearGradient(0, h * 0.55, 0, h);
    g.addColorStop(0, 'rgba(20,20,20,0)');
    g.addColorStop(1, 'rgba(20,20,20,1)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    tex.refresh();
    return key;
  }

  /** 뒤로 — 왼쪽 위 「← 뒤로」 흰 테 칸 (랭킹 · 릴리즈 노트와 같다) */
  private createBackButton(x: number, y: number) {
    const box = this.add.container(x, y);
    box.add(this.add.rectangle(0, 0, 68, 26, 0x0a0a0a, 0.85).setStrokeStyle(1, T.fg));
    box.add(this.add.text(0, 0, '← 뒤로', { fontSize: '13px', color: T.fgCss, fontStyle: 'bold' }).setOrigin(0.5));
    wireButton(this, box, 68, 26, () => {
      this.sound.stopAll();
      discardPendingLoads(this);
      this.scene.start('ModeSelectScene');
    });
  }

  /** baseSpeed → 속도 막대 칸 수 (1~4) */
  private getSpeedLevel(baseSpeed: number): number {
    if (baseSpeed <= 125) return 1;
    if (baseSpeed <= 150) return 2;
    if (baseSpeed <= 200) return 3;
    return 4;
  }

  private startGame(difficulty: Difficulty) {
    this.sound.stopAll();
    discardPendingLoads(this);
    this.scene.start('GameScene', {
      gameMode: this.gameMode,
      difficulty: difficulty
    });
  }
}
