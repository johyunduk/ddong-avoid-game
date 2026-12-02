import Phaser from 'phaser';
import { charAnimKey, sheetTextureKey, type CharDir } from '../utils/charAnim';

export default class Player extends Phaser.Physics.Arcade.Sprite {
  private cursors!: Phaser.Types.Input.Keyboard.CursorKeys;
  private speed: number;
  private baseSpeed: number; // 기본 속도 저장
  private texturePrefix: string;
  private leftKeyDown: boolean = false;
  private rightKeyDown: boolean = false;
  private touchLeft: boolean = false;
  private touchRight: boolean = false;
  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  // 캔버스 DOM 이벤트 (scene.input 우회 → 게임오브젝트 pointerdown 과 충돌 없음)
  private readonly canvas: HTMLCanvasElement;
  private canvasRect: DOMRect;
  /**
   * 이동 판정에서 **빼는** 게임 좌표 영역 (액티브 스킬 버튼 자리).
   *
   * 이동은 `scene.input` 을 우회해 캔버스 DOM 이벤트로 좌/우 반을 가른다. 그래서
   * Phaser 버튼 위를 눌러도 **DOM 은 그걸 모른 채 화면 오른쪽으로 읽는다** —
   * 버튼을 누를 때마다 캐릭터가 오른쪽으로 걷는다. 여기 등록된 영역은 무시한다.
   */
  private inputExclusion: Phaser.Geom.Rectangle | null = null;
  private readonly onTouchTrack: (e: TouchEvent) => void;
  private readonly onInputEnd: () => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onResize: () => void;

  // 현재 텍스처 방향 캐시 — setTexture를 매 프레임 호출하지 않기 위해
  private currentDir: CharDir = 'front';

  // ── 애니메이션 (시트가 있는 캐릭터만) ──
  /** 시트 캐릭터 id. null 이면 기존 정적 텍스처 방식으로 동작한다 */
  private animId: string | null = null;
  /** 재생 중인 애니메이션 키 — 매 프레임 play() 재호출을 막는다 */
  private currentAnimKey: string | null = null;
  /** 피격 애니메이션 재생 중이면 idle/walk 로 덮어쓰지 않는다 */
  private isHitAnim: boolean = false;
  private hitAnimTimer?: Phaser.Time.TimerEvent;
  // resize 인자 보관 — 텍스처가 바뀌어도 표시 크기·히트박스를 그대로 되돌리기 위해
  private displayW: number = 0;
  private displayH: number = 0;

  // 아이템 효과 상태
  private isInvincible: boolean = false;
  private speedBoostActive: boolean = false;

  // 효과 타이머
  private invincibleTimer?: Phaser.Time.TimerEvent;
  private speedBoostTimer?: Phaser.Time.TimerEvent;
  private rainbowTimer?: Phaser.Time.TimerEvent;

  constructor(scene: Phaser.Scene, x: number, y: number, speed: number = 300, texturePrefix: string = '', displayW: number = 50, displayH: number = 80, animId: string | null = null) {
    // 기본 텍스처는 front (정면)
    super(scene, x, y, `${texturePrefix}front`);
    this.speed = speed;
    this.baseSpeed = speed; // 기본 속도 저장
    this.texturePrefix = texturePrefix;

    // 씬에 추가
    scene.add.existing(this);
    scene.physics.add.existing(this);

    // 시트가 준비돼 있으면 애니메이션 텍스처로 전환한다.
    // resize() 전에 바꿔야 표시 크기·히트박스가 시트 프레임 기준으로 정확히 잡힌다.
    if (animId && scene.textures.exists(sheetTextureKey(animId, 'front'))) {
      this.animId = animId;
      this.setTexture(sheetTextureKey(animId, 'front'), 0);
    }

    // 캐릭터 크기 + 히트박스 설정 (resize에 world 16×40 히트박스 계산이 있음)
    this.resize(displayW, displayH);

    // 물리 설정
    this.setCollideWorldBounds(true);
    this.setImmovable(true);

    // Phaser 키보드 입력
    this.cursors = scene.input.keyboard!.createCursorKeys();

    // window 레벨 키보드 이벤트 (canvas 포커스와 무관하게 동작)
    this.onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') this.leftKeyDown = true;
      if (e.key === 'ArrowRight') this.rightKeyDown = true;
    };
    this.onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'ArrowLeft') this.leftKeyDown = false;
      if (e.key === 'ArrowRight') this.rightKeyDown = false;
    };
    // capture: true → window capture phase는 이벤트 전파 최우선 단계
    // Vercel Preview 툴바 등 외부 스크립트가 ArrowLeft/Right를 가로채도 우선 실행됨
    window.addEventListener('keydown', this.onKeyDown, { capture: true });
    window.addEventListener('keyup', this.onKeyUp, { capture: true });

    // 터치/마우스를 캔버스 DOM 이벤트로 직접 추적
    // — scene.input.on() 을 쓰면 Phaser 내부 입력 파이프라인과 충돌해 게임오브젝트
    //   pointerdown(버튼 등)이 무시되는 버그가 발생하므로 DOM 레벨에서 처리
    this.canvas = scene.game.canvas;
    this.canvasRect = this.canvas.getBoundingClientRect();

    const applyDir = (clientX: number, clientY: number) => {
      const gameX = (clientX - this.canvasRect.left) * (scene.scale.width / this.canvasRect.width);
      const gameY = (clientY - this.canvasRect.top) * (scene.scale.height / this.canvasRect.height);
      // 버튼 자리를 누른 것이면 이동으로 읽지 않는다 (누르고 있던 방향도 놓는다)
      if (this.inputExclusion && this.inputExclusion.contains(gameX, gameY)) {
        this.touchLeft = false;
        this.touchRight = false;
        return;
      }
      const cx = scene.scale.width / 2;
      const newLeft  = gameX < cx;
      const newRight = gameX > cx;
      if (newLeft === this.touchLeft && newRight === this.touchRight) return;
      this.touchLeft  = newLeft;
      this.touchRight = newRight;
    };

    this.onTouchTrack = (e: TouchEvent) => {
      if (e.touches.length > 0) applyDir(e.touches[0].clientX, e.touches[0].clientY);
    };
    this.onInputEnd  = () => { this.touchLeft = false; this.touchRight = false; };
    this.onMouseDown = (e: MouseEvent) => { applyDir(e.clientX, e.clientY); };
    this.onMouseMove = (e: MouseEvent) => { if (e.buttons > 0) applyDir(e.clientX, e.clientY); };
    this.onResize    = () => { this.canvasRect = this.canvas.getBoundingClientRect(); };

    const canvas = this.canvas;
    canvas.addEventListener('touchstart',  this.onTouchTrack, { passive: true });
    canvas.addEventListener('touchend',    this.onInputEnd);
    canvas.addEventListener('touchcancel', this.onInputEnd);
    canvas.addEventListener('touchmove',   this.onTouchTrack, { passive: true });
    canvas.addEventListener('mousedown',   this.onMouseDown);
    canvas.addEventListener('mouseup',     this.onInputEnd);
    canvas.addEventListener('mousemove',   this.onMouseMove);
    window.addEventListener('resize',      this.onResize);

    // shutdown은 restart/stop/destroy 시 항상 먼저 호출됨 → 한 번만 등록으로 충분
    scene.events.once('shutdown', this.removeListeners, this);
  }

  /**
   * 이동 판정에서 뺄 영역을 등록한다 (게임 좌표). `null` 이면 해제.
   * GameScene 이 액티브 스킬 버튼을 만든 뒤 그 자리를 넘긴다.
   */
  setInputExclusion(rect: Phaser.Geom.Rectangle | null): void {
    this.inputExclusion = rect;
  }

  private removeListeners() {
    window.removeEventListener('keydown', this.onKeyDown, { capture: true });
    window.removeEventListener('keyup', this.onKeyUp, { capture: true });
    const canvas = this.canvas;
    canvas.removeEventListener('touchstart',  this.onTouchTrack);
    canvas.removeEventListener('touchend',    this.onInputEnd);
    canvas.removeEventListener('touchcancel', this.onInputEnd);
    canvas.removeEventListener('touchmove',   this.onTouchTrack);
    canvas.removeEventListener('mousedown',   this.onMouseDown);
    canvas.removeEventListener('mouseup',     this.onInputEnd);
    canvas.removeEventListener('mousemove',   this.onMouseMove);
    window.removeEventListener('resize',      this.onResize);
  }

  /** @param holdInput true 면 입력을 읽지 않고 제자리(정면 idle) — 튜토리얼 대사를 눌러 넘기는 동안(누른 손가락으로 움직이지 않게) */
  update(holdInput = false) {
    let isMoving = false;
    let nextDir: string = this.currentDir;

    if (holdInput) { this.touchLeft = false; this.touchRight = false; }

    // 좌우 이동 (Phaser 키보드 OR window 레벨 키보드 둘 다 체크)
    if (holdInput) {
      this.setVelocityX(0);
    } else if (this.cursors.left.isDown || this.leftKeyDown) {
      this.setVelocityX(-this.speed);
      nextDir = 'left';
      isMoving = true;
    } else if (this.cursors.right.isDown || this.rightKeyDown) {
      this.setVelocityX(this.speed);
      nextDir = 'right';
      isMoving = true;
    } else {
      this.setVelocityX(0);
    }

    if (this.touchLeft) {
      this.setVelocityX(-this.speed);
      nextDir = 'left';
      isMoving = true;
    } else if (this.touchRight) {
      this.setVelocityX(this.speed);
      nextDir = 'right';
      isMoving = true;
    }

    // 멈춰있을 때는 정면 이미지
    if (!isMoving && this.body?.velocity.x === 0) {
      nextDir = 'front';
    }

    // 방향이 실제로 바뀔 때만 텍스처 교체 (매 프레임 호출 방지)
    if (nextDir !== this.currentDir) {
      if (!this.animId) this.setTexture(`${this.texturePrefix}${nextDir}`);
      this.currentDir = nextDir as CharDir;
    }

    if (this.animId) this.updateAnimState(isMoving);
  }

  /**
   * 정지 → front 시트의 idle, 좌/우 이동 → 해당 방향 시트의 walk.
   * 피격 애니메이션 중에는 건드리지 않는다.
   */
  private updateAnimState(isMoving: boolean): void {
    if (!this.animId || this.isHitAnim) return;

    const key = charAnimKey(this.animId, this.currentDir, isMoving ? 'walk' : 'idle');
    if (key === this.currentAnimKey) return;
    if (!this.scene.anims.exists(key)) return;

    this.currentAnimKey = key;
    this.play(key, true);
  }

  /**
   * 피격 — 현재 방향 시트의 hit 프레임을 짧게 보여주고 이전 상태로 복귀한다.
   * 시트가 없는 캐릭터에서는 아무 일도 하지 않는다.
   */
  playHitAnim(duration: number = 260): void {
    if (!this.animId) return;
    const key = charAnimKey(this.animId, this.currentDir, 'hit');
    if (!this.scene.anims.exists(key)) return;

    this.isHitAnim = true;
    this.currentAnimKey = key;
    this.play(key, true);

    this.hitAnimTimer?.remove();
    this.hitAnimTimer = this.scene.time.delayedCall(duration, () => {
      this.isHitAnim = false;
      this.currentAnimKey = null; // 다음 update 에서 idle/walk 로 복귀
    });
  }

  // 텍스처 프리픽스 변경 (골드 스프라이트 전환 등)
  setTexturePrefix(prefix: string): void {
    this.texturePrefix = prefix;
    // 프리픽스 전환은 정적 스프라이트 전용이다 — 시트 캐릭터라면 정적 모드로 내려간다
    if (this.animId) {
      this.animId = null;
      this.currentAnimKey = null;
      this.isHitAnim = false;
      this.hitAnimTimer?.remove();
      this.stop();
    }
    this.setTexture(`${prefix}${this.currentDir}`);
    // 프레임 크기가 달라졌을 수 있으므로 표시 크기·히트박스를 다시 잡는다
    if (this.displayW > 0) this.resize(this.displayW, this.displayH);
  }

  // 표시 크기 + 히트박스 재설정 (승계 시 태이 크기로 변경 등)
  // 생성자와 동일하게 world 16×40 히트박스를 유지한다.
  resize(displayW: number, displayH: number): void {
    this.displayW = displayW;
    this.displayH = displayH;
    this.setDisplaySize(displayW, displayH);
    const sx = this.scaleX;
    const sy = this.scaleY;
    this.setSize(16 / sx, 40 / sy);
    this.setOffset((displayW - 16) / 2 / sx, (displayH - 40) / 2 / sy);
  }

  getTexturePrefix(): string {
    return this.texturePrefix;
  }

  // 영구 기본 속도 보너스 추가 (구미 꼬리 능력 등)
  addPermanentSpeed(amount: number) {
    this.baseSpeed += amount;
    this.speed = this.speedBoostActive ? this.baseSpeed * 2 : this.baseSpeed;
  }

  // 헤르메스 신발 효과: 10초간 속도 2배 증가
  activateSpeedBoost(duration: number = 10000) {
    // 기존 타이머가 있으면 제거
    if (this.speedBoostTimer) {
      this.speedBoostTimer.remove();
    }

    // 속도 증가 (2배)
    this.speedBoostActive = true;
    this.speed = this.baseSpeed * 2;

    // 시각적 피드백: 노란색 틴트
    this.setTint(0xffff00);

    // 일정 시간 후 원래 속도로 복구
    this.speedBoostTimer = this.scene.time.addEvent({
      delay: duration,
      callback: () => {
        this.speedBoostActive = false;
        this.speed = this.baseSpeed;
        // 무적이 아니면 틴트 제거
        if (!this.isInvincible) {
          this.clearTint();
        } else {
          // 무적 효과만 남김
          this.setTint(0x00ffff);
        }
      },
      callbackScope: this
    });
  }

  // 무지개 별 효과: 5초간 무적
  activateInvincibility(duration: number = 5000) {
    // 기존 타이머가 있으면 제거
    if (this.invincibleTimer) {
      this.invincibleTimer.remove();
    }
    if (this.rainbowTimer) {
      this.rainbowTimer.remove();
    }

    // 무적 활성화
    this.isInvincible = true;

    // 무지개 색상 배열 (빨주노초파남보)
    const rainbowColors = [
      0xff0000, // 빨강
      0xff7700, // 주황
      0xffff00, // 노랑
      0x00ff00, // 초록
      0x00ffff, // 하늘
      0x0000ff, // 파랑
      0xff00ff  // 보라
    ];

    let colorIndex = 0;

    // 무지개 색상 순환 효과 (150ms마다 색상 변경)
    this.rainbowTimer = this.scene.time.addEvent({
      delay: 150,
      callback: () => {
        this.setTint(rainbowColors[colorIndex]);
        colorIndex = (colorIndex + 1) % rainbowColors.length;
      },
      callbackScope: this,
      loop: true
    });

    // 일정 시간 후 무적 해제
    this.invincibleTimer = this.scene.time.addEvent({
      delay: duration,
      callback: () => {
        this.isInvincible = false;
        // 무지개 타이머 정지
        if (this.rainbowTimer) {
          this.rainbowTimer.remove();
          this.rainbowTimer = undefined;
        }
        // 속도 증가가 아니면 틴트 제거
        if (!this.speedBoostActive) {
          this.clearTint();
        } else {
          // 속도 증가 효과만 남김
          this.setTint(0xffff00);
        }
      },
      callbackScope: this
    });
  }

  // 무적 상태 확인
  getIsInvincible(): boolean {
    return this.isInvincible;
  }

  // 시각 효과 없는 단순 무적 (센티넬 보호막 흡수용)
  setInvincibleBriefly(duration: number): void {
    if (this.invincibleTimer) {
      this.invincibleTimer.remove();
    }
    this.isInvincible = true;
    this.invincibleTimer = this.scene.time.addEvent({
      delay: duration,
      callback: () => { this.isInvincible = false; },
      callbackScope: this,
    });
  }

  // 효과 정리 (씬 종료 시)
  cleanupEffects() {
    if (this.speedBoostTimer) {
      this.speedBoostTimer.remove();
    }
    if (this.invincibleTimer) {
      this.invincibleTimer.remove();
    }
    if (this.rainbowTimer) {
      this.rainbowTimer.remove();
    }
    if (this.hitAnimTimer) {
      this.hitAnimTimer.remove();
    }
  }
}
