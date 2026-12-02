import Phaser from 'phaser';
import { HUD_BOTTOM } from '../scenes/hud/HudView';
import { isFxBloomEnabled } from '../utils/settings';

/**
 * 튜토리얼 대사 — 위 대화창 + SD 얼굴(대표 11-27 「말풍선보다 이전 방식이 좋다, 얼굴을 SD 로」 · 11-30 확정,
 * 12-02 흰 터미널 「D 초상」 + 아주 조금의 글리치).
 * 대사 줄 셋: wait = 눌러야 넘어감(▼), play = 플레이 중 안내(떠 있기만), auto = 저절로 넘어감.
 * (시안 때 견준 말풍선 · SD 스탠딩 · 아래 창은 작업실 사본 story/ep1/tutorial 에 남겨 두고 여기엔 옮기지 않았다)
 */
export type Who = 'miner' | 'chibi' | 'root';
export type LineMode = 'wait' | 'play' | 'auto';

export const TALK_TEX = { faceMiner: 'tut_sdface_miner', faceChibi: 'tut_sdface_chibi', faceRoot: 'tut_sdface_root' } as const;
const NAME: Record<Who, string> = { miner: '광부', chibi: '치비', root: '루트' };

export function preloadTalk(scene: Phaser.Scene): void {
  const img = (k: string, p: string) => { if (!scene.textures.exists(k)) scene.load.image(k, p); };
  img(TALK_TEX.faceMiner, 'assets/story/face_miner.png');
  img(TALK_TEX.faceChibi, 'assets/story/face_chibi.png');
  img(TALK_TEX.faceRoot, 'assets/story/face_root.png');
}

/**
 * 번쩍 말 — 다 친 글 끝에 한 번(FLASH_MS) 떴다가 사라진다. 눈여겨보거나 영상을 멈춰 봐야 보이는 이스터에그용.
 * 대사를 넘기며 치기를 건너뛰면 아예 안 뜬다
 */
const FLASH_ON = '\u0001', FLASH_OFF = '\u0002', FLASH_MS = 120;
export const flash = (w: string): string => FLASH_ON + w + FLASH_OFF;

/** 한 글자씩 치기 */
class Typer {
  private ev?: Phaser.Time.TimerEvent;
  private full = '';
  done = true;
  private readonly s: Phaser.Scene;
  private readonly onDone: () => void;
  constructor(s: Phaser.Scene, onDone: () => void) { this.s = s; this.onDone = onDone; }
  /** 글자마다 다음 글자까지 기다리는 시간 — 「…」 뒤는 머뭇거리듯 길게, 문장 끝은 조금 길게 */
  private static gap(ch: string): number { return ch === '…' ? 300 : ch === '.' || ch === '?' || ch === '!' ? 140 : 34; }
  /** 치는 동안 보일 글과 그 글이 머무는 시간. flash() 로 감싼 말은 한 번에 번쩍 떴다가 바로 사라진다 */
  private static frames(text: string): { t: string; ms: number }[] {
    const out: { t: string; ms: number }[] = []; let cur = '';
    for (let i = 0; i < text.length; i++) {
      if (text[i] === FLASH_ON) {
        const j = text.indexOf(FLASH_OFF, i);
        out.push({ t: cur + text.slice(i + 1, j), ms: FLASH_MS }, { t: cur, ms: 34 });
        i = j; continue;
      }
      cur += text[i]; out.push({ t: cur, ms: Typer.gap(text[i]) });
    }
    return out;
  }
  run(t: Phaser.GameObjects.Text, text: string): void {
    const fr = Typer.frames(text);
    this.ev?.remove(); this.full = fr[fr.length - 1]?.t ?? ''; this.done = false; t.setText('');
    let n = 0;
    const tick = () => {
      t.setText(fr[n].t);
      if (++n >= fr.length) { this.done = true; this.onDone(); return; }
      this.ev = this.s.time.delayedCall(fr[n - 1].ms, tick);
    };
    this.ev = this.s.time.delayedCall(34, tick);
  }
  finish(t: Phaser.GameObjects.Text): void { this.ev?.remove(); t.setText(this.full); if (!this.done) { this.done = true; this.onDone(); } }
  stop(): void { this.ev?.remove(); }
}

export interface Talk {
  say(who: Who, text: string, mode: LineMode): void;
  /** 치는 중이면 다 보이게 하고 true */
  skipTyping(): boolean;
  /** 이야기 대사가 끝났다 */
  endStory(): void;
  hide(): void;
  update(): void;
  destroy(): void;
}

export function makeTalk(s: Phaser.Scene): Talk {
  return new FaceTalk(s);
}

// 위 대화창 — 흰 터미널 「D 초상」(대표 12-02 「D 로 해줘」, 시안 w-talk2.html?v=d): 먹색 창 · 크림 1px 테,
// 얼굴은 틀 없이 크게 창 위로 튀어나오고, 이름은 큰 글자 + 짧은 크림 밑줄.
// 대표 「배경이 너무 까만데 아주아주 조금의 글리치」 — 글자 위에는 걸지 않는다(가장자리 · 빈자리 · 글 뒤만):
// 구운 창에 위쪽 옅은 빛 · 주사선 · 빈자리(오른쪽)의 끊긴 띠 둘과 데이터 조각 · 테 바깥 마젠타 · 시안 어긋남 · 모서리 픽셀 조각,
// 그리고 약 5초마다 0.14초 글 뒤로 가는 띠 하나(화면 효과를 끄면 없음)
const FACE_TEX: Record<Who, string> = { miner: TALK_TEX.faceMiner, chibi: TALK_TEX.faceChibi, root: TALK_TEX.faceRoot };
const CREAM = 0xe8e4d6;
/** 타이틀 글리치와 같은 색 */
const MAGENTA = 0xff2ea8, CYAN = 0x00d6ff;

/** 창 판을 한 번 굽는다(2배) — 판 + 사방 P 여백(어긋난 테 · 조각이 판 밖으로 조금 나간다). 키 tut_ 라 튜토리얼이 끝나면 내린다 */
function bakeTalkBox(s: Phaser.Scene, w: number, h: number, P: number): string {
  const key = `tut_talkbox_${w}x${h}`;
  if (s.textures.exists(key)) return key;
  const R = 2;
  const tex = s.textures.createCanvas(key, (w + P * 2) * R, (h + P * 2) * R);
  if (!tex) return key;
  const ctx = tex.getContext();
  ctx.scale(R, R);
  ctx.translate(P, P);
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(-3, -3, w + 6, h + 6);                                   // 바깥 검은 테(판 위에서 떠 보이게)
  const g = ctx.createLinearGradient(0, 0, w, 0);
  g.addColorStop(0, 'rgba(15,15,15,0.96)');
  g.addColorStop(0.3, 'rgba(15,15,15,0.96)');
  g.addColorStop(1, 'rgba(15,15,15,0.9)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  const sheen = ctx.createLinearGradient(0, 0, 0, h);                   // 위쪽만 살짝 밝게(아주 옅게)
  sheen.addColorStop(0, 'rgba(232,228,214,0.05)');
  sheen.addColorStop(0.5, 'rgba(232,228,214,0)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = 'rgba(232,228,214,0.05)';                             // 옅은 주사선
  for (let y = 1; y < h; y += 3) ctx.fillRect(0, y, w, 1);
  // 빈자리(오른쪽 40%)에만 — 짧게 끊긴 띠 둘 · 옅은 데이터 조각. 늘 같은 자리(씨앗 고정)라 깜빡이지 않는다
  const x0 = Math.round(w * 0.6);
  ctx.fillStyle = 'rgba(0,214,255,0.13)';
  ctx.fillRect(x0 + 18, Math.round(h * 0.3), Math.round(w * 0.22), 2);
  ctx.fillStyle = 'rgba(255,46,168,0.11)';
  ctx.fillRect(x0 + 64, Math.round(h * 0.68), Math.round(w * 0.16), 2);
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let i = 0; i < 26; i++) {
    const bx = x0 + rnd() * (w - x0 - 30), by = 6 + rnd() * (h - 14);
    ctx.fillStyle = `rgba(232,228,214,${(0.04 + rnd() * 0.05).toFixed(3)})`;
    ctx.fillRect(Math.round(bx), Math.round(by), Math.round(4 + rnd() * 14), rnd() < 0.7 ? 1 : 2);
  }
  ctx.lineWidth = 1;                                                     // 테 바깥 어긋남 — 마젠타는 왼쪽 위로, 시안은 오른쪽 아래로
  ctx.strokeStyle = 'rgba(255,46,168,0.45)';
  ctx.strokeRect(-1, -0.5, w, h);
  ctx.strokeStyle = 'rgba(0,214,255,0.45)';
  ctx.strokeRect(1.5, 0.5, w, h);
  ctx.strokeStyle = '#e8e4d6';
  ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  // 모서리 픽셀 조각 — 오른쪽 위 · 아래 가장자리와 왼쪽 아래에만(글 자리는 비운다)
  const frags: [number, number, number, number, string][] = [
    [w - 30, -3, 7, 2, 'rgba(255,46,168,0.6)'], [w - 16, h + 1, 9, 2, 'rgba(0,214,255,0.55)'], [w + 1, 10, 2, 6, 'rgba(255,46,168,0.45)'],
    [w - 46, h - 5, 3, 3, 'rgba(232,228,214,0.35)'], [-3, h - 20, 2, 5, 'rgba(0,214,255,0.5)'],
  ];
  for (const [x, y, fw, fh, c] of frags) { ctx.fillStyle = c; ctx.fillRect(x, y, fw, fh); }
  tex.refresh();
  return key;
}

class FaceTalk implements Talk {
  private readonly c: Phaser.GameObjects.Container;
  private readonly face: Phaser.GameObjects.Image;
  private readonly name: Phaser.GameObjects.Text;
  private readonly text: Phaser.GameObjects.Text;
  private readonly more: Phaser.GameObjects.Text;
  private readonly band: Phaser.GameObjects.Graphics;
  private readonly glitchEv?: Phaser.Time.TimerEvent;
  private readonly typer: Typer;
  private readonly s: Phaser.Scene;
  private readonly w: number;
  private who: Who | null = null;
  private mode: LineMode = 'wait';
  private static readonly H = 92;
  /** 얼굴 크기 — 창보다 커서 위로 튀어나온다 */
  private static readonly FACE = 118;
  constructor(s: Phaser.Scene) {
    this.s = s;
    const W = s.scale.width, w = W - 28, h = FaceTalk.H, P = 6;
    this.w = w;
    const box = s.add.image(-P, -P, bakeTalkBox(s, w, h, P)).setOrigin(0).setDisplaySize(w + P * 2, h + P * 2);
    this.band = s.add.graphics();                                           // 가끔 지나가는 띠 — 글 뒤
    this.face = s.add.image(6, h, FACE_TEX.miner).setOrigin(0, 1);         // 틀 없이, 아래 끝을 창 아래에 맞춰 위로 튀어나온다
    this.name = s.add.text(134, 21, '', { fontSize: '18px', color: '#ffffff', fontStyle: 'bold' }).setOrigin(0, 0.5);
    const line = s.add.rectangle(134, 34, 22, 3, CREAM).setOrigin(0, 0.5);
    this.text = s.add.text(134, 44, '', { fontSize: '17px', color: '#ffffff', wordWrap: { width: w - 150 }, lineSpacing: 5 });
    this.more = s.add.text(w - 10, h - 8, '▼', { fontSize: '12px', color: '#e8e4d6' }).setOrigin(1, 1).setAlpha(0.9);
    s.tweens.add({ targets: this.more, alpha: 0.15, duration: 450, yoyo: true, repeat: -1 });
    // 창 위 끝 — 얼굴이 튀어나올 자리(약 34px)를 두고 HUD 아래에
    this.c = s.add.container(14, HUD_BOTTOM + 86, [box, this.band, this.face, this.name, line, this.text, this.more]).setDepth(50).setVisible(false);
    this.typer = new Typer(s, () => this.more.setVisible(this.mode === 'wait'));
    if (isFxBloomEnabled()) this.glitchEv = s.time.addEvent({ delay: 5200, loop: true, callback: () => this.glitch() });
  }
  /** 0.14초 글 뒤로 가는 띠 하나 — 마젠타나 시안, 창 안 아무 줄에, 폭 30~60% */
  private glitch(): void {
    if (!this.c.visible) return;
    const h = FaceTalk.H, y = Phaser.Math.Between(6, h - 10), bw = this.w * Phaser.Math.FloatBetween(0.3, 0.6);
    const x = Phaser.Math.Between(0, Math.round(this.w - bw));
    this.band.clear().fillStyle(Math.random() < 0.5 ? MAGENTA : CYAN, 0.16).fillRect(x, y, bw, Phaser.Math.Between(2, 4));
    this.s.time.delayedCall(140, () => { if (this.band.active) this.band.clear(); });
  }
  say(who: Who, text: string, mode: LineMode): void {
    this.mode = mode;
    this.c.setVisible(true);
    this.more.setVisible(false);
    if (who !== this.who) this.setSpeaker(who);
    this.typer.run(this.text, text);
  }
  private setSpeaker(who: Who): void {
    this.who = who;
    // 얼굴 — 폭 FACE 에 맞춘다. 말하는 사람이 바뀌면 잠깐 밝아지며 살짝 올라온다
    this.face.setTexture(FACE_TEX[who]);
    this.face.setScale(FaceTalk.FACE / this.face.width);
    this.face.setAlpha(0.35).setY(FaceTalk.H + 6);
    this.s.tweens.add({ targets: this.face, alpha: 1, y: FaceTalk.H, duration: 180, ease: 'Quad.out' });
    this.name.setText(NAME[who]);
  }
  skipTyping(): boolean { if (this.typer.done) return false; this.typer.finish(this.text); return true; }
  endStory(): void {}
  hide(): void { this.c.setVisible(false); }
  update(): void {}
  destroy(): void {   // ▼ 깜빡임은 끝없이 돈다 · 글리치 시계도 뗀다
    this.typer.stop();
    this.glitchEv?.remove();
    this.s.tweens.killTweensOf([this.more, this.face]);
    this.c.destroy();
  }
}
