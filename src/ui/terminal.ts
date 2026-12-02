import Phaser from 'phaser';
import { wireButton } from '../utils/buttonSkin';

/**
 * 흰 터미널 UI — 보라 판 자리(설정 · 스토리 목록 · 보상 알림 · 수집 · 능력 보기 · 뽑기 · 확률 · 릴리즈 노트 · 점수 칸 · 게임오버)에 쓰는
 * 공통 색 · 글꼴 · 판. 대표 2026-12-01 「일단 흰색으로 진행」(복원 터미널 A 카드형 · 흰색).
 * 시안: 작업실 사본 ddong-avoid-studio/story/ep1/tutorial/game/public/mockups/collection/ (w-*.html · t-a-*.html, ?c=white) — 레포 밖
 *
 * 판은 캔버스로 한 번 굽는다(키에 크기를 넣어 크기가 바뀌면 새로 굽는다). 2배(R)로 구워 HiDPI 에서도 또렷하게.
 * 등급 색(UR 금 · SR 파랑 · R 초록) · GAME OVER 빨강 · 할인 빨강은 뜻이 있는 색이라 여기서도 그대로 쓴다.
 */
export const T = {
  bg: 0x0f0f0f, bg2: 0x1b1b1a, fg: 0xe8e4d6,
  bgCss: '#0f0f0f', fgCss: '#e8e4d6', hiCss: '#ffffff',
  /** 흐린 글자 — 바탕 위 fg 55% 쯤 */
  dimCss: '#8d8a82',
  lineA: 0.28, softA: 0.06,
  ur: '#ffcf5a', sr: '#7fb0ff', r: '#57e39a', red: '#ff5a4a',
} as const;

/** 명령 줄 · 숫자 · 파일 이름(영문)에만 — 한글은 기본 게임 글꼴(DdongSans) */
export const MONO = 'Consolas, Menlo, "DejaVu Sans Mono", "Courier New", monospace';

export const GRADE_CSS: Record<string, string> = { UR: T.ur, SR: T.sr, R: T.r };

const R = 2;      // 굽는 배율
const RING = 6;   // 판 바깥 검은 테 · 빛 여백

/** 글자 — 흐리지 않게 기본 글꼴, glow 면 살짝 빛 */
export function termText(
  scene: Phaser.Scene, x: number, y: number, s: string,
  o: { size?: number; color?: string; bold?: boolean; mono?: boolean; glow?: boolean; wrap?: number; align?: string; lineSpacing?: number } = {},
): Phaser.GameObjects.Text {
  const t = scene.add.text(x, y, s, {
    fontSize: `${o.size ?? 14}px`, color: o.color ?? T.fgCss, fontStyle: o.bold ? 'bold' : 'normal',
    ...(o.mono ? { fontFamily: MONO } : {}),
    ...(o.wrap ? { wordWrap: { width: o.wrap, useAdvancedWrap: true } } : {}),
    ...(o.align ? { align: o.align } : {}),
    ...(o.lineSpacing !== undefined ? { lineSpacing: o.lineSpacing } : {}),
  });
  if (o.glow) t.setShadow(0, 0, 'rgba(232,228,214,0.5)', 6, false, true);
  return t;
}

/** 주사선 — 3px 마다 1px 어두운 줄 */
function scanlines(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, a = 0.22): void {
  ctx.fillStyle = `rgba(0,0,0,${a})`;
  for (let yy = y + 2; yy < y + h; yy += 3) ctx.fillRect(x, yy, w, 1);
}

export interface PanelOpts {
  /** 테두리 — strong = 또렷한 흰 선(창), soft = 흐린 선(칸) */
  border?: 'strong' | 'soft' | 'none';
  /** 바탕 — grad = 검정 그라데이션(창), soft = 아주 옅은 흰 막, none = 투명 */
  fill?: 'grad' | 'soft' | 'none' | 'solid';
  /** 왼쪽 위 · 오른쪽 아래 괄호 모서리 */
  brackets?: boolean;
  /** 위 반전 제목줄 높이 (0 이면 없음) */
  titleH?: number;
  /** 바깥 검은 테 + 은은한 빛 (떠 있는 창) */
  float?: boolean;
  scan?: boolean;
}

/**
 * 판 텍스처마다 그것을 쓰는 씬 — 마지막 씬이 내려갈 때 텍스처를 지운다. 크기가 키에 들어가서(2배 캔버스)
 * 창 크기 · 회전이 바뀔 때마다 새로 구우면 게임 내내 쌓이기 때문이다(리뷰 1회차). 같은 판을 두 씬이 같이 쓰면 둘 다 내려가야 지운다
 */
const panelUsers = new Map<string, Set<Phaser.Scene>>();
function usePanel(scene: Phaser.Scene, key: string): void {
  let users = panelUsers.get(key);
  if (!users) { users = new Set(); panelUsers.set(key, users); }
  if (users.has(scene)) return;
  users.add(scene);
  const set = users;
  // shutdown 순서상 이 씬의 오브젝트는 먼저 부서진다(DisplayList 가 START 때 건 shutdown 이 먼저) — 그리던 그림 없이 지운다
  scene.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
    set.delete(scene);
    if (set.size > 0 || panelUsers.get(key) !== set) return;
    panelUsers.delete(key);
    if (scene.textures.exists(key)) scene.textures.remove(key);
  });
}

/** 판 텍스처를 굽고 키를 돌려준다 — 텍스처는 판 + 사방 RING 여백 */
export function bakeTermPanel(scene: Phaser.Scene, w: number, h: number, o: PanelOpts = {}): string {
  const border = o.border ?? 'strong', fill = o.fill ?? 'grad', titleH = o.titleH ?? 0;
  const key = `term_${Math.round(w)}x${Math.round(h)}_${border}_${fill}_${o.brackets ? 1 : 0}_${titleH}_${o.float ? 1 : 0}_${o.scan === false ? 0 : 1}`;
  usePanel(scene, key);
  if (scene.textures.exists(key)) return key;
  const W = w + RING * 2, H = h + RING * 2;
  const tex = scene.textures.createCanvas(key, Math.round(W * R), Math.round(H * R));
  if (!tex) return key;
  const ctx = tex.getContext();
  ctx.scale(R, R);
  const x = RING, y = RING;
  if (o.float) {
    ctx.save();
    ctx.shadowColor = 'rgba(232,228,214,0.22)';
    ctx.shadowBlur = 18;
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(x - 4, y - 4, w + 8, h + 8);
    ctx.restore();
  }
  if (fill === 'grad' || fill === 'solid') {
    const g = ctx.createRadialGradient(x + w / 2, y + h * 0.3, 0, x + w / 2, y + h * 0.3, Math.max(w, h) * 0.9);
    g.addColorStop(0, fill === 'solid' ? '#0f0f0f' : '#1b1b1a');
    g.addColorStop(1, '#0f0f0f');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);
  } else if (fill === 'soft') {
    ctx.fillStyle = `rgba(232,228,214,${T.softA})`;
    ctx.fillRect(x, y, w, h);
  }
  if (titleH > 0) {
    ctx.fillStyle = T.fgCss;
    ctx.fillRect(x, y, w, titleH);
  }
  if (o.scan !== false && fill !== 'none') scanlines(ctx, x, y, w, h);
  if (border !== 'none') {
    ctx.strokeStyle = border === 'strong' ? T.fgCss : `rgba(232,228,214,${T.lineA})`;
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  }
  if (o.brackets) {
    ctx.strokeStyle = T.fgCss;
    ctx.lineWidth = 2;
    const L = 14;
    ctx.beginPath();
    ctx.moveTo(x - 1, y - 1 + L); ctx.lineTo(x - 1, y - 1); ctx.lineTo(x - 1 + L, y - 1);
    ctx.moveTo(x + w + 1 - L, y + h + 1); ctx.lineTo(x + w + 1, y + h + 1); ctx.lineTo(x + w + 1, y + h + 1 - L);
    ctx.stroke();
  }
  tex.refresh();
  return key;
}

/** 판 이미지 — (x, y) 가 판 왼쪽 위 */
export function addTermPanel(scene: Phaser.Scene, x: number, y: number, w: number, h: number, o: PanelOpts = {}): Phaser.GameObjects.Image {
  const key = bakeTermPanel(scene, w, h, o);
  const W = w + RING * 2, H = h + RING * 2;
  return scene.add.image(x, y, key).setDisplaySize(W, H).setOrigin(RING / W, RING / H);
}

/**
 * 떠 있는 터미널 창 — 판 + 반전 제목줄(제목 · 경로) + 닫기. parent 컨테이너에 넣고 본문 시작 y 를 돌려준다.
 * (x, y) = 창 왼쪽 위
 */
export function addTermWindow(
  scene: Phaser.Scene, parent: Phaser.GameObjects.Container, x: number, y: number, w: number, h: number,
  title: string, path: string, onClose?: () => void,
): number {
  const TB = 30;
  parent.add(addTermPanel(scene, x, y, w, h, { border: 'strong', fill: 'grad', titleH: TB, float: true }));
  const t = termText(scene, x + 12, y + TB / 2, title, { size: 15, bold: true, color: T.bgCss }).setOrigin(0, 0.5);
  parent.add(t);
  if (path) parent.add(termText(scene, x + 20 + t.width, y + TB / 2 + 1, path, { size: 12, mono: true, color: 'rgba(15,15,15,0.62)' }).setOrigin(0, 0.5));
  if (onClose) {
    const c = scene.add.container(x + w - 8 - 11, y + TB / 2);
    c.add(scene.add.rectangle(0, 0, 22, 22, T.fg, 1).setStrokeStyle(1.5, T.bg));
    c.add(termText(scene, 0, 0, '×', { size: 14, bold: true, mono: true, color: T.bgCss }).setOrigin(0.5));
    wireButton(scene, c, 22, 22, onClose);
    parent.add(c);
  }
  return y + TB;
}

/** 칸(줄) 바탕 — 옅은 흰 막 + 흐린 테두리. (x, y) 왼쪽 위 */
export function termBox(scene: Phaser.Scene, x: number, y: number, w: number, h: number, strong = false): Phaser.GameObjects.Graphics {
  return scene.add.graphics()
    .fillStyle(T.fg, T.softA).fillRect(x, y, w, h)
    .lineStyle(1, T.fg, strong ? 1 : T.lineA).strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
}

/**
 * 단추 — inverse 면 흰 바탕 · 검은 글자(주 단추), 아니면 흰 테두리. 가운데 기준 컨테이너(setSize 됨). wire 는 부르는 쪽이
 */
export function termButton(
  scene: Phaser.Scene, x: number, y: number, w: number, h: number, label: string,
  o: { inverse?: boolean; size?: number; mono?: boolean; sub?: string } = {},
): Phaser.GameObjects.Container {
  const c = scene.add.container(x, y);
  const g = scene.add.graphics();
  if (o.inverse) {
    g.fillStyle(T.fg, 1).fillRect(-w / 2, -h / 2, w, h);
    g.fillStyle(0x000000, 0.12);
    for (let yy = -h / 2 + 2; yy < h / 2; yy += 3) g.fillRect(-w / 2, yy, w, 1);
  } else {
    g.fillStyle(0x0f0f0f, 0.6).fillRect(-w / 2, -h / 2, w, h);
    g.lineStyle(1, T.fg, 1).strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
  }
  c.add(g);
  const col = o.inverse ? T.bgCss : T.hiCss;
  if (o.sub) {
    c.add(termText(scene, 0, -h * 0.16, label, { size: o.size ?? 16, bold: true, color: col, mono: o.mono }).setOrigin(0.5));
    // 아래 작은 줄 — 숫자 · 영어만이면 고정폭, 한글이 있으면 게임 글꼴(고정폭 한글은 자간이 벌어진다)
    c.add(termText(scene, 0, h * 0.24, o.sub, { size: 12, mono: !/[가-힣]/.test(o.sub), color: o.inverse ? 'rgba(15,15,15,0.7)' : T.fgCss }).setOrigin(0.5));
  } else {
    c.add(termText(scene, 0, 0, label, { size: o.size ?? 16, bold: true, color: col, mono: o.mono }).setOrigin(0.5));
  }
  c.setSize(w, h);
  return c;
}

/** [ON][OFF] 반전 칸 — 가운데 (x, y). 돌려준 set(v) 로 바꾼다 */
export function termToggle(scene: Phaser.Scene, parent: Phaser.GameObjects.Container, x: number, y: number, on: boolean): (v: boolean) => void {
  const cw = 36, ch = 26;
  const g = scene.add.graphics();
  const tOn = termText(scene, x - cw / 2, y, 'ON', { size: 13, bold: true, mono: true }).setOrigin(0.5);
  const tOff = termText(scene, x + cw / 2, y, 'OFF', { size: 13, bold: true, mono: true }).setOrigin(0.5);
  parent.add([g, tOn, tOff]);
  const set = (v: boolean) => {
    g.clear().lineStyle(1, T.fg, 1).strokeRect(x - cw + 0.5, y - ch / 2 + 0.5, cw * 2 - 1, ch - 1);
    g.fillStyle(T.fg, 1).fillRect(v ? x - cw : x, y - ch / 2, cw, ch);
    tOn.setColor(v ? T.bgCss : T.dimCss);
    tOff.setColor(v ? T.dimCss : T.bgCss);
  };
  set(on);
  return set;
}

/** 등급 표 [R] [SR] [UR] — 테두리 상자. 가운데 (x, y) */
export function termGrade(scene: Phaser.Scene, x: number, y: number, grade: string, size = 11): Phaser.GameObjects.Container {
  const col = GRADE_CSS[grade] ?? T.fgCss;
  const t = termText(scene, 0, 0, grade, { size, bold: true, mono: true, color: col }).setOrigin(0.5);
  const w = Math.max(t.width + 10, size * 2), h = size + 7;
  const g = scene.add.graphics().lineStyle(1, Phaser.Display.Color.HexStringToColor(col).color, 1).strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
  return scene.add.container(x, y, [g, t]).setSize(w, h);
}

/** 화면 전체 주사선 덮개(가는 줄) — 판 위에 얹는다. 입력은 막지 않는다 */
export function addScreenScanlines(scene: Phaser.Scene, depth: number, a = 0.14): Phaser.GameObjects.TileSprite {
  const key = `term_scan_${a}`;
  if (!scene.textures.exists(key)) {
    const tex = scene.textures.createCanvas(key, 4, 3);
    if (tex) { const c = tex.getContext(); c.fillStyle = `rgba(0,0,0,${a})`; c.fillRect(0, 2, 4, 1); tex.refresh(); }
  }
  const W = scene.scale.width, H = scene.scale.height;
  return scene.add.tileSprite(0, 0, W, H, key).setOrigin(0).setDepth(depth).setScrollFactor(0);
}
