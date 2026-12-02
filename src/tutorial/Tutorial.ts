import Phaser from 'phaser';
import type Player from '../objects/Player';
import type { Difficulty } from '../types/GameMode';
import type { GameSceneAPI } from '../abilities/types';
import { HUD_BOTTOM } from '../scenes/hud/HudView';
import { makeTalk, preloadTalk, type LineMode, type Talk, type Who } from './Talk';
import { loadEp1, saveEp1 } from './progress';
import { T, addTermWindow, termButton, termText } from '../ui/terminal';
import { wireButton } from '../utils/buttonSkin';

/**
 * 1화 튜토리얼 — 오프닝이 끝나면 진짜 NORMAL 판 위에서 광부와 같이 한 단계씩 해 본다.
 *   이야기 대사 → 움직이기 → 하나 피하기 → 10초 버티기 → 끝 대사 → 루트 등장(R1~R5) → 진짜 판(부두)
 * 튜토리얼 동안은 점수를 세지 않고, 맞아도 게임오버가 아니라 그 단계부터 다시 한다.
 * 대표 11-27: 「진짜 판 위에서 단계 튜토리얼」 → 「느낌은 맞다, 대사랑 보여 주는 방식을 바꿔 보자」.
 * 대사 = EDITH 초안 6판(대표 11-30 「너무 AI 같다, 자연스럽게」) — 노션 말투 초안(광부: 짧고 무뚝뚝 / 루트: 여유 · 능청 / 치비: 담담).
 * 보여 주는 방식 = Talk.ts 셋(?talk=bubble | sd | box).
 */
export interface TutorialHost {
  scene: Phaser.Scene;
  player: Player;
  poops: Phaser.Physics.Arcade.Group;
  difficulty: Difficulty;
  /** 튜토리얼이 끝나 진짜 판을 시작한다 */
  onFinish(): void;
  /** 능력 API — 두 번째 튜토리얼이 특수 똥 그룹 · 생성 경로를 쓴다 */
  api: GameSceneAPI;
  /** 풀밭(오프닝 자리) → 원래 판 배경(부두). 루트 등장 장면이 화면을 덮은 동안 부른다 */
  toGameBackground(): void;
  /** 판 배경 그림 — 구덩이 · 광부를 그 바로 위(똥 · 치비보다 아래)에 깐다 */
  background: Phaser.GameObjects.Image | null;
}

type Step = 'talk' | 'move' | 'dodge' | 'survive' | 'pause' | 'outro' | 'root' | 'pier' | 't2' | 'gold' | 'diamond' | 'topaz' | 'done';
type Line = [Who, string, (() => void)?];   // 셋째 = 그 줄이 뜰 때 함께 하는 연출

// ---------- 대사 (초안 6판 — 대표 11-30 「대사가 전부 너무 AI 같다, 자연스럽게」). 오프닝(떨어짐 → 머리부터 박힘 → 광부가 발목 잡고 뽑음)에서 이어진다.
// 6판 원칙: 사람이 실제로 하는 말 — 그 자리에서 본 것에 반응하고(「다리만 나와 있더라」), 감탄 · 맞장구 · '걔' · '~잖아/~는데?' 를 쓰고,
//   멋 부린 한 줄 · 설명조(「반짝이는 건 쓸모가 있어」 「여기 일은 내가 좀 알아」)와 줄 앞 「…」 는 안 쓴다.
//   웃음은 하나로 꿴다 — 머리부터 「꽂혔다」 → 「맞으면 아까처럼 꽂힌다」 → 끝 「또 꽂히면 불러」.
// 대표가 고친 줄은 그대로 둔다: 「이름은 기억해?」 「이름은 기억하네. 나도 그랬어.」(11-27), 광부 → 루트 = 궁금한 건 루트한테(꿍꿍이 안 보이게, 헌장 32).
// 설정: 떨어진 건 치비뿐, 나머지는 루트가 복원(대표 11-29) — 광부 「루트가 깨워 줬지」. 루트는 여자 — '애' · '걔'. 여기가 휴지통이라는 말은 안 한다(대표 생각 11-13).
// 말투(노션 초안): 광부 = 짧고 무뚝뚝 · 루트 = 여유 · 능청 · 치비 = 담담.
const STORY: Line[] = [
  ['miner', '야. 정신 들어?'],
  ['chibi', '으, 머리야.'],
  ['miner', '그럴 만해.\n머리부터 꽂혀 있었거든.'],
  ['chibi', '내가? 땅에?'],
  ['miner', '응. 다리만 나와 있더라.\n그래서 뽑았지.'],
  ['chibi', '아, 고마워.'],
  ['miner', '근데 사람이 떨어지는 건\n처음 봤어.'],
  ['miner', '이름은 기억해?'],
  ['chibi', '치비.\n그거 말곤 생각이 안 나.'],
  ['miner', '이름은 기억하네. 나도 그랬어.'],
  ['miner', '여긴 위에서 이것저것 떨어져.\n피하는 법 알려 줄게.'],
];
const SAY = {
  move: '일단 좌우로 좀 걸어 봐.',
  moved: '됐어. 다리는 멀쩡하네.',
  dodge: '위! 하나 온다.',
  dodged: '그렇지.\n맞으면 아까처럼 꽂힌다.',
  hit: '또 뽑아 줄게. 다시 해 봐.',
  survive: '이번엔 좀 많이 온다.\n10초만 버텨.',
  survived: '처음치곤 잘하네.',
};
const OUTRO: Line[] = [
  ['chibi', '근데 여긴 어디야?'],
  ['miner', '나도 몰라.\n눈 떠 보니까 여기였어.'],
  ['miner', '루트가 깨워 줬지.'],
  ['chibi', '루트?'],
  ['miner', '여기 일 제일 잘 아는 애.\n궁금한 건 걔한테 물어봐.'],
  ['miner', '곧 올 거야.\n너 떨어질 때 소리가 엄청 컸거든.'],
];

// ---------- 루트 등장 (대표 11-28 「이거로 뽑아 봐」 — EDITH 컷 안 R1~R5)
const ROOT_MEET: Line[] = [
  ['miner', '봐, 왔다.'],
  ['root', '뭐가 그렇게 요란하게\n떨어졌나 했더니.'],
  ['root', '너구나? 생각보다 멀쩡하네.'],
  ['chibi', '네가 루트야?'],   // 광부가 연습 끝에 루트 얘기를 했다 — 「넌 누구야?」 는 어색(대표 11-30)
  ['root', '그렇다고 할 수 있지.\n모르는 거 있으면 나한테 물어.'],   // 여지 하나 — 루트가 '루트' 그 자체인지 흐린다(대표 11-30 안, 「응.」 에서 바꿈)
  ['root', '일단 따라와.\n여기 계속 있으면 또 깔려.'],
];

// ---------- 두 번째 튜토리얼 — 반짝이는 똥 = 누가 아끼던 걸 실수로 지운 것 · 쓸모 있는 데이터(헌장 6 · 16)
const T2_INTRO: Line[] = [
  ['root', '여기선 피하기만 하면 아까워.'],
  ['root', '가끔 반짝이는 게\n같이 떨어지거든.'],
  ['miner', '그건 피하지 말고 받아.'],
];
const T2 = {
  gold: '금 온다. 받아 봐.',
  goldOk: '잘했어.\n그런 건 모아 두면 쓸 데가 있어.',
  diamond: '이번엔 다이아.\n똥 조심하면서 받아.',
  diamondOk: '오, 잘 받네.',
  topaz: '토파즈는 빨라.\n반짝이는 자리에 먼저 가 있어.',
  topazOk: '오, 반응 좋은데?',
  miss: '아깝다. 한 번 더.',
  hit: '괜찮아. 다시 해 보자.',
};
// 토파즈 다음 바로 끝 인사 — 광부 대발파 · 능력 소개 · 주운 개수 세기는 뺐다(대표 11-29, 대발파 판 = Tutorial_v20.ts).
// 치비 손 빛(handGlint)은 끝 인사 첫 줄에 — 말 없이 빛만, 루트 · 광부는 반응하지 않는다. 광부도 끝에 한마디(대발파를 빼며 광부 마지막 말이 다이아 때였다).
const T2_END: Line[] = [
  ['root', '반짝이는 거 보이면 챙겨 와.\n좋은 거 보여 줄게.'],
  ['miner', '똥은 피하고, 반짝이는 건 받고.\n알지?'],   // 두 튜토리얼을 광부 말로 한 번에(대표 11-30 「다른 내용으로」 — 앞은 「또 꽂히면 불러. 뽑아 줄게.」)
  ['root', '자, 그럼 달려 볼까?'],
];

const TEX = { minerFront: 'tut_miner_front', minerRight: 'tut_miner_right', minerLeft: 'tut_miner_left', rootFront: 'tut_root_front', rootRight: 'tut_root_right', rootLeft: 'tut_root_left' } as const;
const SURVIVE_MS = 10000;
const MINER_DY = -40;           // 광부는 치비가 뛰는 줄보다 위(뒤쪽 풀밭)에 — 대표 11-27 「광부 위쪽으로」. 구덩이도 광부 발치로 같이
const MOVE_NEED = 36;            // 왼쪽 · 오른쪽으로 이만큼(px) 가면 「해 봤다」
const DODGE_SPEED = 140, DODGE_SLOW = 75, WAVE_SPEED = 125, WAVE_EVERY = 1300, WAVE_COUNT = 3;

/** GameScene.preload 에서 부른다 — 광부 시트 둘 + 대사 그림(얼굴 · SD) */
export function preloadTutorial(scene: Phaser.Scene): void {
  const sheet = { frameWidth: 208, frameHeight: 312 };
  if (!scene.textures.exists(TEX.minerFront)) scene.load.spritesheet(TEX.minerFront, 'assets/sheets/miner_front.webp', sheet);
  if (!scene.textures.exists(TEX.minerRight)) scene.load.spritesheet(TEX.minerRight, 'assets/sheets/miner_right.webp', sheet);
  if (!scene.textures.exists(TEX.minerLeft)) scene.load.spritesheet(TEX.minerLeft, 'assets/sheets/miner_left.webp', sheet);
  if (!scene.textures.exists(TEX.rootFront)) scene.load.spritesheet(TEX.rootFront, 'assets/sheets/hacker_front.webp', sheet);
  if (!scene.textures.exists(TEX.rootLeft)) scene.load.spritesheet(TEX.rootLeft, 'assets/sheets/hacker_left.webp', sheet);
  if (!scene.textures.exists(TEX.rootRight)) scene.load.spritesheet(TEX.rootRight, 'assets/sheets/hacker_right.webp', sheet);
  if (!scene.textures.exists('tut_ground')) scene.load.image('tut_ground', 'assets/story/tut_ground.webp');   // 오프닝 4~7컷과 같은 풀밭
  preloadTalk(scene);
}

/**
 * 1화 판을 떠날 때 튜토리얼 몫(광부 · 루트 시트 · 풀밭 · 대사 그림 · 동작)을 내린다 — 1화는 한 번 보는 것이라 메뉴 · 다음 판까지 들고 가지 않는다.
 * GameScene shutdown 에서 부른다(그 순서에서는 이 씬의 오브젝트가 이미 부서졌다). 다시 보면 preloadTutorial 이 다시 받는다
 */
export function releaseTutorialAssets(scene: Phaser.Scene): void {
  for (const k of scene.anims.toJSON().anims.map(a => a.key)) if (k.startsWith('tut_')) scene.anims.remove(k);
  for (const k of scene.textures.getTextureKeys()) if (k.startsWith('tut_')) scene.textures.remove(k);
}

/** 확인용 건너뛰기 — 개발 빌드(npm run dev)에서만 ?from= 을 읽는다 */
function devFrom(): string | null {
  return import.meta.env.DEV ? new URLSearchParams(location.search).get('from') : null;
}

/** 진행 기록에서 이어 갈 자리 — 중간에 껐으면 마지막 체크포인트 다음부터, 아니면 처음부터(다 본 사람이 다시 보기도 처음부터) */
function fromProgress(): string | null {
  const point = loadEp1().point;
  return point === 't1' ? 'outro' : point === 'root' ? 't2' : null;
}

export class Tutorial {
  active = true;
  /** 루트 등장처럼 정해진 연출 동안은 치비 조작을 막는다 — GameScene.update 가 본다 */
  lockPlayer = false;
  /** 대사를 눌러 넘기는 동안 + 마지막 줄을 넘긴 손가락을 뗄 때까지는 치비가 안 움직인다(대표 11-30) — GameScene.update 가 본다 */
  get holdInput(): boolean { return this.talking || this.holdTap || this.confirm !== null; }
  /** 건너뛰기 확인 창이 떠 있다 — 판(물리 · 튜토리얼 시계)이 멈춰 있다. GameScene 은 그동안 똥 맞음을 재지 않는다 */
  get paused(): boolean { return this.confirm !== null; }
  /** 건너뛰기 확인 창(덮개 · 창) — 없으면 null */
  private confirm: Phaser.GameObjects.GameObject[] | null = null;
  private pausedAt = 0;
  private holdTap = false;
  private rootSpr?: Phaser.GameObjects.Sprite;
  private talking = false;
  private onScriptEnd: () => void = () => {};
  private step: Step = 'talk';
  private readonly host: TutorialHost;
  private readonly s: Phaser.Scene;
  private readonly W: number;
  private readonly H: number;
  private readonly touch: boolean;
  private readonly miner: Phaser.GameObjects.Sprite;
  private readonly talk: Talk;
  private readonly skipBtn: Phaser.GameObjects.Container;
  private layer: Phaser.GameObjects.GameObject[] = [];   // 단계마다 띄웠다 지우는 안내
  /**
   * 튜토리얼이 건 시계 · 트윈 · 잠깐 뜨는 그림(축하 글 · 손 빛) — 건너뛰기 · 끝날 때 한꺼번에 걷는다.
   * 건너뛰기 전에 걸어 둔 다음 줄 · 재시도가 진짜 판에서 튀어나오지 않게(리뷰 1회차: 놓친 금똥 재시도가 진짜 판에 떨어졌다)
   */
  private timers: Phaser.Time.TimerEvent[] = [];
  private tws: Phaser.Tweens.Tween[] = [];
  private fx: Phaser.GameObjects.GameObject[] = [];
  /** 끝 인사 뒤 걸어 나가는 중 — 건너뛰기를 또 눌러도 진짜 판을 두 번 열지 않게 */
  private ending = false;
  private script: Line[] = STORY;
  private lineIdx = 0;
  private moveMin = 0;
  private moveMax = 0;
  private movedL = false;
  private movedR = false;
  private dodgePoop: Phaser.Physics.Arcade.Sprite | null = null;
  private dodgeSlowed = false;
  private surviveStart = 0;
  private retry: 'dodge' | 'survive' = 'dodge';
  private waveTimer?: Phaser.Time.TimerEvent;
  private bar?: Phaser.GameObjects.Graphics;
  private keyHandler = (e: KeyboardEvent) => { if (e.code === 'Space' || e.code === 'Enter') this.advance(); };

  constructor(host: TutorialHost) {
    this.host = host;
    this.s = host.scene;
    this.W = this.s.scale.width;
    this.H = this.s.scale.height;
    this.touch = this.s.sys.game.device.input.touch;
    this.makeHole();
    this.miner = this.makeMiner();
    // 광부 · 구덩이는 치비가 뛰는 줄보다 뒤쪽이라 치비는 판 끝까지 다닌다(대표 11-27). 둘은 배경 바로 위 — 똥 · 치비가 앞을 지나간다
    // 그리는 순서: 배경 → 구덩이 → 광부 → 치비 → 똥. moveAbove 는 「이미 위면 안 옮긴다」라 광부가 치비 위에 남았다(11-27) — 치비 바로 아래로 옮긴다
    this.s.children.moveBelow(this.miner, this.host.player);
    this.talk = makeTalk(this.s);
    this.skipBtn = this.makeSkip();
    this.s.input.on('pointerdown', this.onTap, this);
    window.addEventListener('keydown', this.keyHandler);
    this.s.events.once('shutdown', () => this.cleanup());
    // 확인용(개발 빌드만) — ?from=outro 면 끝 대사부터, ?from=root 면 루트 등장부터, ?from=end 면 마지막 인사부터
    const from = devFrom() ?? fromProgress();
    if (from === 'outro') this.outro();
    else if (from === 'root') this.rootScene();
    else if (from === 't2' || from === 'end') { this.ensureRootAnims(); this.toPier(); }
    else this.runScript(STORY, () => { this.talk.endStory(); this.startMove(); });
  }

  // ---------- 그리기
  private makeMiner(): Phaser.GameObjects.Sprite {
    const a = this.s.anims;
    if (!a.exists('tut_miner_idle')) a.create({ key: 'tut_miner_idle', frames: a.generateFrameNumbers(TEX.minerFront, { frames: [0, 1, 2, 3, 2, 1] }), frameRate: 4, repeat: -1 });
    if (!a.exists('tut_miner_walk')) a.create({ key: 'tut_miner_walk', frames: a.generateFrameNumbers(TEX.minerRight, { start: 0, end: 5 }), frameRate: 12, repeat: -1 });
    const p = this.host.player;
    return this.s.add.sprite(this.W - 30, p.y + MINER_DY, TEX.minerFront, 0).setDisplaySize(p.displayWidth, p.displayHeight).setDepth(p.depth).play('tut_miner_idle');
  }

  /** 치비가 박혔던 구덩이 — 오프닝 6 · 7컷 끝 모양을 게임 속 치비 크기에 맞춰 줄였다(오프닝 치비는 크게 잡아서 그대로 쓰면 구덩이가 치비의 네 배쯤 됐다 — 대표 11-27 「너무 크다」).
   *  폭 = 치비 폭의 1.5배쯤. 칸은 480 화면 3px(캐릭터 칸 4.5 게임px) */
  private hole?: Phaser.GameObjects.Graphics;
  private makeHole(): void {
    const g = this.s.add.graphics().setDepth(this.host.player.depth);
    this.s.children.moveBelow(g as unknown as Phaser.GameObjects.GameObject, this.host.player);   // 배경 위 · 치비 아래(깊이가 같으면 그린 순서)
    const C = 3, cx = this.W - 80, cy = this.host.player.y + MINER_DY + 30;   // 광부 바로 왼쪽 — 광부가 판 자리. 치비가 못 가는 오른쪽 끝이라 앞길을 막지 않는다(대표 11-27)
    const ell = (rx: number, ry: number, dy: number, col: number) => {
      g.fillStyle(col, 1);
      for (let j = -Math.ceil(ry); j <= Math.ceil(ry); j++) {
        const k = 1 - (j / ry) ** 2; if (k < 0) continue;
        const w = Math.round(rx * Math.sqrt(k));
        g.fillRect(cx - (w + 0.5) * C, cy + (j + dy) * C, (2 * w + 1) * C, C);
      }
    };
    ell(12, 3.2, 0, 0x8b643f);    // 파낸 흙 둔덕
    ell(7.5, 1.9, -0.5, 0x2e1f14);   // 구덩이
    ell(9.5, 1, 1.5, 0x74512f);   // 앞쪽 흙 턱
    for (const [dx, dy, sz] of [[-13, 0, 1], [12, 1, 1], [-8, 3, 1], [7, 3, 1], [14, -1, 1]]) g.fillStyle(0x5a3d24, 1).fillRect(cx + dx * C, cy + dy * C, sz * C, sz * C);
    this.hole = g;
  }

  private makeSkip(): Phaser.GameObjects.Container {
    // 흰 터미널 칸(대표 12-02 대사창 B 와 같은 결)
    const label = this.s.add.text(0, 0, '건너뛰기 ▶▶', { fontSize: '13px', color: T.hiCss, fontStyle: 'bold' }).setOrigin(0.5);
    const w = label.width + 20, h = 28;
    const bg = this.s.add.graphics().fillStyle(0x0f0f0f, 0.82).fillRect(-w / 2, -h / 2, w, h)
      .lineStyle(1, T.fg, 1).strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
    const x = this.W - 12 - w / 2, y = HUD_BOTTOM + 22;
    const c = this.s.add.container(x, y, [bg, label]).setDepth(60).setSize(w, h).setInteractive({ useHandCursor: true });
    c.on('pointerdown', (_p: unknown, _x: unknown, _y: unknown, ev: Phaser.Types.Input.EventData) => { ev.stopPropagation(); this.askSkip(); });
    this.host.player.setInputExclusion(new Phaser.Geom.Rectangle(x - w / 2 - 6, y - h / 2 - 6, w + 12, h + 12));
    return c;
  }

  // ---------- 대사
  private say(who: Who, text: string, mode: LineMode = 'play'): void { this.talk.say(who, text, mode); }

  /** 이야기 대본 하나 — 눌러서 넘기고, 끝나면 done */
  private runScript(lines: Line[], done: () => void): void {
    this.script = lines; this.onScriptEnd = done; this.talking = true;
    this.line(0);
  }

  /** 이야기 대사 한 줄 — 눌러야 넘어간다 */
  private line(i: number): void {
    this.lineIdx = i;
    const [who, text, cue] = this.script[i];
    this.say(who, text, 'wait');
    cue?.();
  }

  private nextLine(): void {
    if (this.step === 'done') return;
    if (this.lineIdx + 1 < this.script.length) { this.line(this.lineIdx + 1); return; }
    this.talking = false;
    this.onScriptEnd();
  }

  /** 화면을 눌러 대사 넘기기 — 그 손가락을 뗄 때까지 치비를 붙잡아 둔다(마지막 줄을 넘긴 탭으로 치비가 미끄러지지 않게) */
  private onTap(): void {
    if (this.talking) this.holdTap = true;
    this.advance();
  }

  private advance(): void {
    if (!this.talking || this.confirm) return;
    if (this.talk.skipTyping()) return;   // 치는 중이면 한 번에 다 보이게
    this.nextLine();
  }

  // ---------- 단계
  private clearLayer(): void { for (const o of this.layer) o.destroy(); this.layer = []; }

  private later(ms: number, fn: () => void): void { this.timers.push(this.s.time.delayedCall(ms, fn)); }
  private tween(cfg: Phaser.Types.Tweens.TweenBuilderConfig): void { this.tws.push(this.s.tweens.add(cfg)); }
  private tweenCounter(cfg: Phaser.Types.Tweens.NumberTweenBuilderConfig): void { this.tws.push(this.s.tweens.addCounter(cfg)); }

  /** 걸어 둔 시계 · 트윈(콜백은 부르지 않는다)과 잠깐 뜬 그림을 걷는다 */
  private cancelPending(): void {
    for (const t of this.timers) t.remove(false);
    for (const t of this.tws) t.remove();
    for (const o of this.fx) o.destroy();
    this.timers = []; this.tws = []; this.fx = [];
  }

  private startMove(): void {
    this.step = 'move';
    this.say('miner', SAY.move);
    const p = this.host.player;
    this.moveMin = this.moveMax = p.x; this.movedL = this.movedR = false;
    this.clearLayer();
    if (this.touch) {   // 폰 — 화면 왼쪽 반 · 오른쪽 반을 누르고 있으면 그쪽으로 간다
      for (const side of [-1, 1]) {
        const x = side < 0 ? this.W / 4 : this.W * 3 / 4, y = this.H * 0.6;
        const pad = this.s.add.rectangle(x, y, this.W / 2 - 16, 150, 0xffffff, 0.12).setStrokeStyle(2, 0xffffff, 0.5).setDepth(40);
        const t = this.s.add.text(x, y, side < 0 ? '◀\n여기를 꾹' : '▶\n여기를 꾹', { fontSize: '20px', color: '#ffffff', align: 'center', stroke: '#000000', strokeThickness: 4 }).setOrigin(0.5).setDepth(41);
        this.tween({ targets: [pad, t], alpha: 0.45, duration: 600, yoyo: true, repeat: -1 });
        pad.setData('side', side);
        this.layer.push(pad, t);
      }
    } else {           // PC — 치비 양옆에 ← → 키
      for (const side of [-1, 1]) {
        const x = p.x + side * 64, y = p.y - 6;
        const cap = this.s.add.rectangle(x, y, 40, 40, 0xffffff, 0.92).setStrokeStyle(3, 0x333333).setDepth(41);
        const t = this.s.add.text(x, y, side < 0 ? '←' : '→', { fontSize: '24px', color: '#222222' }).setOrigin(0.5).setDepth(42);
        this.tween({ targets: [cap, t], y: y - 6, duration: 420, yoyo: true, repeat: -1 });
        cap.setData('side', side);
        this.layer.push(cap, t);
      }
    }
  }

  private markMoved(side: number): void {
    for (const o of this.layer) {
      if (o instanceof Phaser.GameObjects.Rectangle && o.getData('side') === side) o.setFillStyle(0x6ee07a, this.touch ? 0.35 : 0.95);
    }
  }

  private startDodge(): void {
    this.step = 'dodge';
    this.clearLayer();
    this.say('miner', SAY.dodge);
    this.later(700, () => {
      if (this.step !== 'dodge') return;
      this.talk.hide();   // 똥이 떨어지는 동안은 대사를 치운다 — 위를 가린다(대표 11-30)
      const x = Phaser.Math.Clamp(this.host.player.x, 30, this.W - 30);
      this.dodgePoop = this.spawn(x, -30, DODGE_SPEED);
      this.dodgeSlowed = false;
    });
  }

  private startSurvive(): void {
    this.step = 'survive';
    this.clearLayer();
    this.say('miner', SAY.survive);
    this.surviveStart = this.s.time.now + 700;
    this.bar = this.s.add.graphics().setDepth(45);
    const label = this.s.add.text(this.W / 2, HUD_BOTTOM + 192, '10초 버티기', { fontSize: '14px', color: '#ffffff', stroke: '#000000', strokeThickness: 3 }).setOrigin(0.5).setDepth(45);
    this.layer.push(this.bar, label);
    this.waveTimer = this.s.time.addEvent({ delay: WAVE_EVERY, startAt: WAVE_EVERY - 700, loop: true, callback: () => this.wave() });
    this.later(700, () => { if (this.step === 'survive') this.talk.hide(); });   // 첫 똥과 같이 대사를 치운다 — 「10초 버티기」 막대는 남는다
  }

  private wave(): void {
    if (this.step !== 'survive') return;
    for (let i = 0; i < WAVE_COUNT; i++) this.spawn(Phaser.Math.Between(24, this.W - 24), Phaser.Math.Between(-150, -20), WAVE_SPEED);
  }

  /** 똥 하나 */
  private spawn(x: number, y: number, vy: number): Phaser.Physics.Arcade.Sprite | null {
    const poop = this.host.poops.get() as (Phaser.Physics.Arcade.Sprite & { reinit(x: number, y: number, d?: Difficulty): void }) | null;
    if (!poop) return null;
    poop.reinit(x, y, this.host.difficulty);
    if (poop.body) (poop.body as Phaser.Physics.Arcade.Body).velocity.y = vy;
    return poop;
  }

  private clearPoops(): void {
    for (const o of this.host.poops.getChildren()) {
      const p = o as Phaser.Physics.Arcade.Sprite & { recycle(silent?: boolean): void };
      if (p.active) p.recycle(true);
    }
  }

  /** 한마디 뒤 다음 단계 */
  private then(text: string, next: () => void, ms = 1000, who: Who = 'miner'): void {
    this.step = 'pause';
    this.say(who, text);
    this.later(ms, next);
  }

  /** GameScene.hitPoop 이 튜토리얼 동안 여기로 넘긴다 — 게임오버 대신 그 단계부터 다시 */
  onHit(_poop: unknown): void {
    if (this.step === 'gold' || this.step === 'diamond' || this.step === 'topaz') {
      this.host.player.playHitAnim(); this.s.cameras.main.shake(180, 0.006); this.retryT2(T2.hit); return;
    }
    if (this.step !== 'dodge' && this.step !== 'survive') return;
    this.retry = this.step;
    this.waveTimer?.remove(); this.waveTimer = undefined;
    this.host.player.playHitAnim();
    this.s.cameras.main.shake(180, 0.006);
    this.clearPoops();
    this.dodgePoop = null;
    this.then(SAY.hit, () => (this.retry === 'dodge' ? this.startDodge() : this.startSurvive()), 1500);
  }

  /** GameScene.update 에서 매 프레임 */
  update(): void {
    if (!this.active || this.confirm) return;   // 건너뛰기 확인 창 — 판정도 멈춘다(창을 닫을 때 버티기 시작을 그만큼 민다 · 리뷰 5회차)
    if (this.holdTap && !this.s.input.activePointer.isDown) this.holdTap = false;
    this.talk.update();
    this.updateT2();
    const p = this.host.player;
    if (this.step === 'move') {
      this.moveMin = Math.min(this.moveMin, p.x); this.moveMax = Math.max(this.moveMax, p.x);
      if (!this.movedL && this.moveMax - p.x >= MOVE_NEED) { this.movedL = true; this.markMoved(-1); }
      if (!this.movedR && p.x - this.moveMin >= MOVE_NEED) { this.movedR = true; this.markMoved(1); }
      if (this.movedL && this.movedR) this.then(SAY.moved, () => this.startDodge(), 800);
    } else if (this.step === 'dodge' && this.dodgePoop) {
      const d = this.dodgePoop;
      if (!this.dodgeSlowed && d.active && d.y > p.y - 190) {   // 가까워지면 잠깐 느려지며 「피해!」
        this.dodgeSlowed = true;
        (d.body as Phaser.Physics.Arcade.Body).velocity.y = DODGE_SLOW;
        this.pop('피해!');
      }
      if (!d.active || d.y > p.y + 44) { this.dodgePoop = null; this.then(SAY.dodged, () => this.startSurvive(), 900); }
    } else if (this.step === 'survive' && this.bar) {
      const u = Phaser.Math.Clamp((this.s.time.now - this.surviveStart) / SURVIVE_MS, 0, 1);
      const w = this.W - 120, x = 60, y = HUD_BOTTOM + 174;
      this.bar.clear().fillStyle(0x000000, 0.45).fillRoundedRect(x, y, w, 10, 5).fillStyle(0xffd66b, 1).fillRoundedRect(x, y, Math.max(10, w * u), 10, 5);
      if (u >= 1) {
        this.waveTimer?.remove(); this.waveTimer = undefined;
        this.clearPoops();
        this.then(SAY.survived, () => this.outro(), 1000);
      }
    }
  }

  private pop(text: string): void {
    const t = this.s.add.text(this.W / 2, this.H * 0.42, text, { fontSize: '40px', color: '#ffef7a', stroke: '#3a1a00', strokeThickness: 7 }).setOrigin(0.5).setDepth(55).setScale(0.4);
    this.fx.push(t);
    this.tween({ targets: t, scale: 1, duration: 180, ease: 'Back.out' });
    this.tween({ targets: t, alpha: 0, delay: 1500, duration: 300, onComplete: () => t.destroy() });
  }

  // ---------- 끝
  private outro(): void {
    this.step = 'outro';
    saveEp1('t1');   // 체크포인트 — 첫 튜토리얼을 지났다(다시 켜면 연습 끝 대사부터)
    this.clearLayer();
    // 광부는 떠나지 않고 같이 루트를 기다린다(끝 인사 줄은 대표 11-27 삭제)
    this.runScript(OUTRO, () => { this.talk.hide(); this.later(400, () => this.rootScene()); });
  }

  /**
   * 건너뛰기를 누르면 — 「이 장면만 넘기기 / 1화 전체 건너뛰기」 확인 창(대표 12-02 「3 1」). 끝나는 중 · 부두로 넘어가는 중엔 무시.
   * 떠 있는 동안 물리 · 이 장면 시계를 멈춘다(트윈은 그대로 — 창 단추의 눌림 트윈이 끝나야 눌린다)
   */
  private askSkip(): void {
    if (this.confirm || this.step === 'done' || this.ending || this.step === 'pier') return;
    this.pausedAt = this.s.time.now;
    this.s.physics.pause();
    this.s.time.paused = true;
    const W = this.W, H = this.H, pw = Math.min(400, W - 48), ph = 240;
    const left = Math.round((W - pw) / 2), top = Math.round((H - ph) / 2);
    const overlay = this.s.add.rectangle(W / 2, H / 2, W, H, 0x060606, 0.72).setDepth(90).setInteractive();
    overlay.on('pointerdown', (_p: unknown, _x: unknown, _y: unknown, ev: Phaser.Types.Input.EventData) => ev.stopPropagation());
    const panel = this.s.add.container(0, 0).setDepth(91);
    // 한 번만 고른다 — 두 단추 · 닫기(×)를 잇달아 눌러도 처음 것만. 이 창이 아직 떠 있을 때만(닫은 뒤 늦게 끝난 눌림 트윈은 버린다 · 리뷰 5 · 6회차)
    const mine: Phaser.GameObjects.GameObject[] = [overlay, panel];
    let chosen = false;
    const pick = (fn: () => void) => { if (chosen || this.confirm !== mine) return; chosen = true; this.closeSkip(); fn(); };
    const bodyTop = addTermWindow(this.s, panel, left, top, pw, ph, '건너뛰기', '', () => pick(() => {}));
    panel.add(termText(this.s, left + 16, bodyTop + 16, '어디까지 건너뛸까요?', { size: 15, bold: true, color: T.hiCss }).setOrigin(0, 0));
    panel.add(termText(this.s, left + 16, bodyTop + 40, '1화는 홈 → 스토리에서 언제든 다시 볼 수 있어요', { size: 12, color: T.dimCss }).setOrigin(0, 0));
    const bw = pw - 32, bh = 52;
    const one = termButton(this.s, W / 2, bodyTop + 94, bw, bh, '이 장면만 넘기기', { size: 16, sub: '다음 장면부터 이어서' });
    const all = termButton(this.s, W / 2, bodyTop + 94 + bh + 10, bw, bh, '1화 전체 건너뛰기', { inverse: true, size: 16, sub: '바로 진짜 판으로' });
    panel.add([one, all]);
    wireButton(this.s, one, bw, bh, () => pick(() => this.skip()));
    wireButton(this.s, all, bw, bh, () => pick(() => this.skipAll()));
    this.confirm = mine;
  }

  /** 확인 창을 닫고 판을 다시 돌린다 — 멈춘 동안은 버티기 시간에서 뺀다 */
  private closeSkip(): void {
    if (!this.confirm) return;
    for (const o of this.confirm) o.destroy();
    this.confirm = null;
    this.s.time.paused = false;
    if (this.s.physics?.world) this.s.physics.resume();   // 씬 종료 중이면 world 가 이미 없다
    this.surviveStart += this.s.time.now - this.pausedAt;
  }

  /**
   * 1화 전체 건너뛰기 — 기록을 끝(건너뜀 'all')으로 남기고 지금 판을 진짜 판으로(대표 12-02).
   * done 이면 다시 켜도 1화로 보내지 않는다(shouldStartEp1). 저장이 막혀도 판은 그대로 진짜 판으로 간다
   */
  private skipAll(): void {
    if (this.step === 'done' || this.ending) return;
    saveEp1('done', 'all');
    this.cancelPending();
    this.talking = false;
    this.waveTimer?.remove(); this.waveTimer = undefined;
    this.clearPoops(); this.clearSpecials(); this.clearLayer(); this.talk.hide();
    this.s.cameras.main.resetFX();
    this.host.toGameBackground();
    const p = this.host.player;
    this.s.tweens.killTweensOf(p);   // 루트 등장 · 부두로 걸어 나가던 중이면 화면 가운데로 되돌린다
    p.x = this.W / 2;
    if (this.s.anims.exists('canim_chibi_front_idle')) p.play('canim_chibi_front_idle', true);
    this.finish();
  }

  /** 이 장면만 넘기기 — 다음 체크포인트로(확인 창에서) */
  skip(): void {
    if (this.step === 'done' || this.ending || this.step === 'pier') return;   // 끝나는 중 · 부두로 넘어가는 중(화면이 어두워지는 중)엔 무시
    this.cancelPending();
    this.talking = false;
    this.waveTimer?.remove(); this.waveTimer = undefined;
    this.clearPoops();
    this.clearLayer();
    this.talk.hide();
    if (this.inT2) { saveEp1('done', 't2'); this.clearSpecials(); this.endT2(); return; }          // 두 번째 튜토리얼 중 — 진짜 판
    if (this.step === 'root') { saveEp1('root', 'root'); this.toPier(); return; }   // 루트 등장 중 — 부두(두 번째 튜토리얼)로
    if (this.step !== 'outro') saveEp1('t1', 't1');          // 첫 튜토리얼을 건너뜀(연습 끝 대사 중이면 이미 지난 것)
    this.later(300, () => this.rootScene());   // 튜토리얼 중 — 루트 등장으로(이야기는 이어진다)
  }

  // ---------- 루트 등장 (R2 등장 → R4 대화 → R5 이동 — R1 광부 돌아봄 · R3 가까이 컷은 대표 11-28 뺌)
  private ensureRootAnims(): void {
    const a = this.s.anims;
    if (!a.exists('tut_root_walk')) a.create({ key: 'tut_root_walk', frames: a.generateFrameNumbers(TEX.rootRight, { start: 0, end: 5 }), frameRate: 12, repeat: -1 });
    if (!a.exists('tut_miner_walk_left')) a.create({ key: 'tut_miner_walk_left', frames: a.generateFrameNumbers(TEX.minerLeft, { start: 0, end: 5 }), frameRate: 12, repeat: -1 });
    if (!a.exists('tut_root_walk_left')) a.create({ key: 'tut_root_walk_left', frames: a.generateFrameNumbers(TEX.rootLeft, { start: 0, end: 5 }), frameRate: 12, repeat: -1 });
    if (!a.exists('tut_root_idle')) a.create({ key: 'tut_root_idle', frames: a.generateFrameNumbers(TEX.rootFront, { frames: [0, 1, 2, 3, 2, 1] }), frameRate: 4, repeat: -1 });
  }

  /** 치비를 걸어서 옮긴다 — 시트 애니(걷기 → 정면 대기)를 직접 틀고 x 를 옮긴다 */
  private walkChibi(x: number, done: () => void): void {
    const p = this.host.player, dir = x > p.x ? 'right' : 'left';
    const walk = `canim_chibi_${dir}_walk`, idle = 'canim_chibi_front_idle';
    if (this.s.anims.exists(walk)) p.play(walk, true);
    this.tween({ targets: p, x, duration: Math.abs(x - p.x) / 150 * 1000, onComplete: () => { if (this.s.anims.exists(idle)) p.play(idle, true); done(); } });
  }

  rootScene(): void {
    if (this.step === 'root' || this.step === 'done') return;
    this.step = 'root';
    this.talking = false;
    this.clearLayer(); this.talk.hide();
    this.lockPlayer = true;
    this.ensureRootAnims();
    const p = this.host.player;
    const r1 = () => this.later(600, () => this.r2());   // 광부가 돌아보는 건 뺐다(대표 11-28) — 잠깐 쉬고 바로 루트
    const cx = Phaser.Math.Clamp(p.x, 210, this.W - 150);   // 왼쪽엔 루트, 오른쪽엔 광부가 설 자리를 남긴다
    if (Math.abs(cx - p.x) > 2) this.walkChibi(cx, r1); else r1();
  }

  /** R2 등장 — 왼쪽 끝에서 걸어 들어온다. 노을을 등져 어둡다가 다가오며 밝아진다 */
  private r2(): void {
    const p = this.host.player;
    const stopX = Math.max(60, p.x - 110);
    const r = this.s.add.sprite(-40, p.y, TEX.rootRight, 0).setDisplaySize(p.displayWidth, p.displayHeight).setDepth(p.depth).play('tut_root_walk');
    this.s.children.moveBelow(r, p);
    this.rootSpr = r;
    this.minerToChibi();
    const dur = (stopX + 40) / 120 * 1000;
    const dark = Phaser.Display.Color.ValueToColor(0x3a3550), lit = Phaser.Display.Color.ValueToColor(0xffffff);
    this.tweenCounter({ from: 0, to: 100, duration: dur, onUpdate: tw => {
      const c = Phaser.Display.Color.Interpolate.ColorWithColor(dark, lit, 100, tw.getValue() ?? 0);
      r.setTint(Phaser.Display.Color.GetColor(c.r, c.g, c.b));
    } });
    this.tween({ targets: r, x: stopX, duration: dur, onComplete: () => { r.clearTint(); r.play('tut_root_idle'); this.later(450, () => this.r4()); } });   // R3 가까이 컷은 뺐다(대표 11-28)
  }

  /** 광부가 치비 옆(오른쪽, 치비와 같은 줄)으로 걸어온다 — 대표 11-28 「광부도 치비 옆으로 와야」 */
  private minerToChibi(): void {
    const p = this.host.player, m = this.miner;
    const tx = p.x + 70, dist = Math.hypot(m.x - tx, m.y - p.y);
    m.play('tut_miner_walk_left');
    this.tween({ targets: m, x: tx, y: p.y, duration: dist / 110 * 1000, onComplete: () => m.play('tut_miner_idle') });
  }

  /** R4 대화 → R5 이동 */
  private r4(): void {
    this.runScript(ROOT_MEET, () => { this.talk.hide(); this.r5(); });
  }

  /** R5 — 루트가 앞장서고, 치비 · 광부가 따라 오른쪽(항구 쪽)으로 걸어 나간다 → 화면이 넘어가 부두 */
  private r5(): void {
    const out = this.W + 60, r = this.rootSpr;
    if (r) { r.play('tut_root_walk'); this.tween({ targets: r, x: out, duration: (out - r.x) / 120 * 1000 }); }
    this.later(350, () => this.walkChibi(out, () => {}));
    this.later(700, () => { this.miner.play('tut_miner_walk'); this.tween({ targets: this.miner, x: out, duration: (out - this.miner.x) / 120 * 1000 }); });
    this.later(1900, () => this.toPier());
  }

  // ---------- 두 번째 튜토리얼 — 부두에서 루트 · 광부와 특수 똥(금 → 다이아 → 토파즈) → 끝 인사
  // 대표 11-28: 「두 번째 튜토리얼 — 루트와 광부 둘 다 대화, 금 · 다이아 · 토파즈 같은 특수 똥」.
  // 그때 넣은 광부 대발파(능력 소개)는 11-29 대표 「대발파 자체를 빼자」 로 뺐다 — 그 판은 Tutorial_v20.ts.
  // 튜토리얼 동안 주운 특수 똥은 점수 · 수집 수에 안 넣는다(GameScene.handleSpecialCollected 가 onCollect 로 넘긴다).

  /** 부두로 — 화면을 어둡게 넘기고, 루트 · 광부를 뒤쪽에 세운 뒤 두 번째 튜토리얼 */
  private toPier(): void {
    if (this.step === 'pier' || this.inT2 || this.step === 'done') return;
    this.step = 'pier';
    saveEp1('root');   // 체크포인트 — 루트 등장을 지났다(다시 켜면 부두부터)
    this.talking = false;
    this.talk.hide();
    const cam = this.s.cameras.main;
    cam.fadeOut(450, 5, 6, 10);
    cam.once('camerafadeoutcomplete', () => {
      this.host.toGameBackground();
      this.hole?.destroy();
      const p = this.host.player;
      for (const o of [p, this.miner, this.rootSpr]) if (o) this.s.tweens.killTweensOf(o);
      p.x = this.W / 2;
      if (this.s.anims.exists('canim_chibi_front_idle')) p.play('canim_chibi_front_idle', true);
      if (!this.rootSpr) {   // ?from=t2 처럼 루트 등장을 건너뛰고 온 경우
        this.ensureRootAnims();
        this.rootSpr = this.s.add.sprite(0, 0, TEX.rootFront, 0).setDisplaySize(p.displayWidth, p.displayHeight).setDepth(p.depth);
      }
      this.rootSpr.setPosition(62, p.y + MINER_DY).setVisible(true).clearTint().play('tut_root_idle');
      this.miner.setPosition(this.W - 40, p.y + MINER_DY).setVisible(true).play('tut_miner_idle');
      this.s.children.moveBelow(this.rootSpr, p); this.s.children.moveBelow(this.miner, p);
      cam.fadeIn(450, 5, 6, 10);
      this.later(700, () => this.startT2());
    });
  }

  private inT2 = false;
  private t2Poop: Phaser.Physics.Arcade.Sprite | null = null;
  private t2Got = false;
  private marker?: Phaser.GameObjects.Graphics;

  private startT2(): void {
    this.inT2 = true;
    this.step = 't2';
    this.lockPlayer = false;
    if (devFrom() === 'end') { this.t2End(); return; }   // 확인용(개발 빌드만) — 토파즈 다음 끝 인사부터
    this.runScript(T2_INTRO, () => { this.talk.hide(); this.t2Gold(); });
  }

  /** 특수 똥 하나 — GameScene 의 원래 생성 경로로 만들고, 만든 그 자리에서 위치 · 속도만 바꾼다(광부 대발파 spawnRain 과 같은 방법) */
  private spawnSpecial(kind: 'gold' | 'diamond' | 'topaz', x: number, y: number, vy: number, vx = 0): Phaser.Physics.Arcade.Sprite | null {
    const api = this.host.api;
    const group = kind === 'gold' ? api.goldPoops : kind === 'diamond' ? api.diamondPoops : api.topazPoops;
    const before = new Set(group.getChildren().filter(o => o.active));
    if (kind === 'gold') api.spawnGoldPoopAt(x, y);
    else if (kind === 'diamond') api.spawnDiamondPoop();
    else api.spawnTopazPoop();
    const sp = group.getChildren().find(o => o.active && !before.has(o)) as Phaser.Physics.Arcade.Sprite | undefined;
    if (!sp) return null;
    const body = sp.body as Phaser.Physics.Arcade.Body;
    body.reset(x, y);
    body.setVelocity(vx, vy);
    return sp;
  }

  private clearSpecials(): void {
    const api = this.host.api;
    for (const g of [api.goldPoops, api.diamondPoops, api.topazPoops, api.rainbowPoops]) {
      for (const o of g.getChildren()) {
        const sp = o as Phaser.Physics.Arcade.Sprite & { recycle(silent?: boolean): void };
        if (sp.active) sp.recycle(true);
      }
    }
  }

  /** 치비에서 떨어진 쪽 x — 조금은 움직여야 받게 */
  private awayX(d: number): number {
    const p = this.host.player;
    const x = p.x + (p.x < this.W / 2 ? d : -d);
    return Phaser.Math.Clamp(x, 40, this.W - 40);
  }

  private t2Gold(): void {
    this.step = 'gold'; this.t2Got = false;
    this.say('miner', T2.gold);
    this.later(700, () => { if (this.step === 'gold') { this.talk.hide(); this.t2Poop = this.spawnSpecial('gold', this.awayX(110), -30, 115); } });
  }

  private t2Diamond(): void {
    this.step = 'diamond'; this.t2Got = false;
    this.say('root', T2.diamond);
    const p = this.host.player, dx = this.awayX(130);
    this.later(800, () => {
      if (this.step !== 'diamond') return;
      this.talk.hide();
      this.t2Poop = this.spawnSpecial('diamond', dx, -30, 115);
      this.spawn(p.x, -160, 125);                    // 치비 바로 위에 하나
      this.spawn((p.x + dx) / 2, -60, 125);          // 다이아로 가는 길에 하나 — 피하면서 받기
    });
  }

  private t2Topaz(): void {
    this.step = 'topaz'; this.t2Got = false;
    this.say('root', T2.topaz);
    const x = this.awayX(170), gy = this.host.player.y + 30;
    // 떨어질 자리 — 땅에 반짝이는 표시를 먼저 보여 준다
    const g = this.s.add.graphics().setDepth(this.host.player.depth);
    this.s.children.moveBelow(g as unknown as Phaser.GameObjects.GameObject, this.host.player);   // 배경 위 · 치비 아래(깊이가 낮으면 배경 뒤로 숨는다)
    g.fillStyle(0xffc300, 0.45).fillEllipse(x, gy, 54, 14).lineStyle(2, 0xfff1a8, 0.9).strokeEllipse(x, gy, 54, 14);
    this.tween({ targets: g, alpha: 0.35, duration: 260, yoyo: true, repeat: -1 });
    this.marker?.destroy(); this.marker = g;
    this.later(1300, () => { if (this.step === 'topaz') { this.talk.hide(); this.t2Poop = this.spawnSpecial('topaz', x, -30, 330); } });
  }

  /** 토파즈 다음 — 루트 끝 인사 두 줄, 첫 줄에 치비 손 빛 → 진짜 판 */
  private t2End(): void {
    this.step = 'pause';
    const [first, ...rest] = T2_END;
    this.runScript([[first[0], first[1], () => this.handGlint()], ...rest], () => { this.talk.hide(); this.endT2(); });
  }

  /** 끝 인사 첫 줄이 뜨고 잠깐 뒤 — 치비 왼손(화면 오른쪽, 루트 반대편)에 빛이 살짝 났다 꺼진다. 나중에 능력이 생긴다는 숨은 복선(대표 11-29).
   *  0.55초 · 작은 십자 반짝임 + 옅은 번짐. 게임 속 치비는 화면 폭 30px 남짓이라 크기는 치비 몸에 맞춰 잡는다(효과 칸 6 게임px 로 그리면 1~2px 라 안 보였다).
   *  서 있을 때만(걷는 중이면 손 자리가 달라 건너뛴다). 루트 · 광부는 반응하지 않는다.
   *  ponytail: 손 자리는 chibi_front 시트(208×312) 를 재서 박았다 — 시트가 바뀌면 다시 잰다 */
  private handGlint(): void {
    const HAND_X = 143, HAND_Y = [232, 229, 225, 232];   // 시트 px — idle 1~4 프레임마다 숨 쉬며 손이 오르내린다
    const COL = 0xcff8ff;
    // [가운데 칸 수, 밝기, 십자 팔 칸 수, 밝기, 번짐 반지름(칸), 밝기, 머무는 ms] — 켜지고 · 가장 밝고 · 줄어든다
    const STEPS: [number, number, number, number, number, number, number][] = [
      [1, 0.5, 0, 0, 3, 0.1, 60], [2, 0.9, 2, 0.45, 5, 0.16, 90], [2, 1, 3, 0.55, 6, 0.2, 160], [2, 0.8, 2, 0.35, 5, 0.14, 120], [1, 0.5, 0, 0, 3, 0.08, 120],
    ];
    this.later(1000, () => {   // 줄이 뜨고 1초 뒤
      const p = this.host.player;
      if (!this.inT2 || p.anims.currentAnim?.key !== 'canim_chibi_front_idle') return;
      const k = p.displayWidth / 208, u = Math.max(1, Math.round(k * 4));   // 한 칸 ≈ 시트 4px(치비 그림 칸 하나 남짓)
      const g = this.s.add.graphics().setDepth(p.depth + 1).setBlendMode(Phaser.BlendModes.ADD);
      this.fx.push(g);
      let i = 0;
      const draw = () => {
        if (i >= STEPS.length || !p.active) { g.destroy(); return; }
        const [core, coreA, arm, armA, hr, hA, ms] = STEPS[i++];
        const f = Number(p.frame.name), cx = Math.round(p.x + (HAND_X - 104) * k), cy = Math.round(p.y + ((HAND_Y[f] ?? 232) - 156) * k);
        g.clear();
        g.fillStyle(COL, hA * 0.6).fillCircle(cx, cy, hr * u).fillCircle(cx, cy, hr * u * 0.72).fillCircle(cx, cy, hr * u * 0.45);   // 세 겹 — 테두리 없이 가운데로 갈수록 밝게
        if (arm) {
          const len = (core + 2 * arm) * u;
          g.fillStyle(COL, armA).fillRect(cx - len / 2, cy - u / 2, len, u).fillRect(cx - u / 2, cy - len / 2, u, len);
        }
        g.fillStyle(COL, coreA).fillRect(cx - core * u / 2, cy - core * u / 2, core * u, core * u);
        this.later(ms, draw);
      };
      draw();
    });
  }

  /** 두 번째 튜토리얼 끝 — 루트 · 광부가 양쪽으로 걸어 나가고 진짜 판 */
  private endT2(): void {
    if (this.step === 'done' || this.ending) return;
    this.ending = true;
    this.step = 'pause';
    this.clearSpecials(); this.clearPoops();
    this.marker?.destroy(); this.marker = undefined;
    const r = this.rootSpr, m = this.miner;
    if (r) { if (this.s.anims.exists('tut_root_walk_left')) r.play('tut_root_walk_left'); this.tween({ targets: r, x: -40, duration: 900 }); }
    m.play('tut_miner_walk'); this.tween({ targets: m, x: this.W + 40, duration: 900 });
    this.later(950, () => { r?.setVisible(false); m.setVisible(false); this.finish(); });
  }

  /** GameScene.handleSpecialCollected 가 튜토리얼 동안 넘긴다 */
  onCollect(type: string): void {
    if (this.step !== type || this.t2Got) return;
    this.t2Got = true;
    this.t2Poop = null;
    this.marker?.destroy(); this.marker = undefined;
    if (type === 'gold') this.then(T2.goldOk, () => this.t2Diamond(), 1300, 'root');
    else if (type === 'diamond') { this.clearPoops(); this.then(T2.diamondOk, () => this.t2Topaz(), 1300, 'miner'); }
    else if (type === 'topaz') this.then(T2.topazOk, () => this.t2End(), 1300, 'root');
  }

  /** 두 번째 튜토리얼 — 놓쳤거나 맞았으면 그 단계부터 다시 */
  private retryT2(text: string): void {
    const st = this.step;
    this.t2Poop = null;
    this.clearSpecials(); this.clearPoops();
    this.marker?.destroy(); this.marker = undefined;
    const again = st === 'gold' ? () => this.t2Gold() : st === 'diamond' ? () => this.t2Diamond() : () => this.t2Topaz();
    this.then(text, again, 1300, st === 'gold' ? 'miner' : 'root');
  }

  /** 매 프레임 — 특수 똥 하나 단계에서 바닥까지 놓쳤는지 */
  private updateT2(): void {
    if (this.step !== 'gold' && this.step !== 'diamond' && this.step !== 'topaz') return;
    const d = this.t2Poop, p = this.host.player;
    if (!d || this.t2Got) return;
    if (!d.active || d.y > p.y + 50) this.retryT2(T2.miss);
  }

  private finish(): void {
    if (this.step === 'done') return;
    this.step = 'done';
    saveEp1('done');   // 체크포인트 — 1화 끝(진짜 판). 레포에선 여기서 서버 함수 story-progress 도 부른다
    this.lockPlayer = false;
    this.active = false;
    this.cleanup();
    this.host.onFinish();
  }

  private cleaned = false;
  private cleanup(): void {
    if (this.cleaned) return;   // 끝날 때 한 번 + 씬이 내려갈 때 한 번 불린다
    this.cleaned = true;
    this.waveTimer?.remove();
    this.closeSkip();
    this.cancelPending();
    window.removeEventListener('keydown', this.keyHandler);
    this.s.input?.off('pointerdown', this.onTap, this);
    this.host.player?.setInputExclusion(null);
    this.clearLayer();
    this.talk.destroy();
    for (const o of [this.skipBtn, this.miner, this.rootSpr, this.hole, this.marker]) o?.destroy();
    this.rootSpr = undefined; this.hole = undefined; this.marker = undefined;
  }
}
