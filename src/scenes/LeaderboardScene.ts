import Phaser from 'phaser';
import { Difficulty, Difficulty as DifficultyEnum } from '../types/GameMode';
import {
  getLeaderboard,
  claimSeasonReward,
  claimCharacterReward,
  getCachedClaimAmount,
  getCachedCharClaimAmount,
  getUserInitials,
  getExtremeCharSummary,
  type ExtremeCharSummaryResponse,
  type LeaderboardEntry,
  type PrevSeasonReward,
} from '../utils/leaderboard';
import { CHARACTERS, getVisibleCharacters, getOwnedCharacters, getGradeImgKey, type CharacterDef } from '../utils/character';
import BaseScene from './BaseScene';
import { addBackground } from '../utils/background';
import { bakeRoundedImage, clipToViewport, wireButton } from '../utils/buttonSkin';
import { MONO, T, addTermPanel, termText } from '../ui/terminal';
import { addRoundRect } from '../utils/bakeShape';

// ── 배치 (A안 — 시상대 + 목록 + 아래 고정 내 순위) ─────────────────────────
// 위 고정 영역(뒤로 · 제목 · 시즌 · 탭 · 캐릭터 필터)은 화면 위에 붙는다. 그 아래가 시상대와 목록.
// 흰 터미널 결 + 옥상 배경을 어둡게(대표 12-02 「1 어둡게」 · 시안 w-rank.html?bg=dim). 그리기만 바꿨다 — 불러오기 · 내 순위 · 보상 · 실패 표시는 그대로.
// 제목과 시즌 줄이 한 줄에 서서 탭 · 필터 · 목록이 그만큼 위로 올라왔다
const TABS: Difficulty[] = [DifficultyEnum.NORMAL, DifficultyEnum.HARD, DifficultyEnum.EXTREME, DifficultyEnum.PHYSICAL];
const TAB_LABEL: Record<Difficulty, string> = {
  [DifficultyEnum.NORMAL]: 'NORMAL', [DifficultyEnum.HARD]: 'HARD',
  [DifficultyEnum.EXTREME]: 'EXTREME', [DifficultyEnum.PHYSICAL]: 'PHYSICAL',
};
const SEASON_Y = 69;
const TAB_Y = 113;
// 탭 아래 — 탭과 칩의 눌리는 영역(각 MIN_TOUCH 44)이 겹치지 않는 자리 (탭 113 + 22 = 135 ≤ 칩 160 - 22)
const FILTER_Y = 160;
/** 시상대 · 목록이 시작하는 y */
const CONTENT_TOP = 184;
/** 아래 내 순위 판 높이 · 판 가운데가 화면 아래에서 얼마나 위인지 */
const BAR_H = 66;
const BAR_FROM_BOTTOM = 46;
const ROW_H = 42;
/** 시상대 전체 높이 (왕관 ~ 1등 단 아래, 축소 1배 기준) — 화면이 낮으면 줄인다 */
const PODIUM_H = 270;
/** 캐릭터 선택 시트 색 — 흰 터미널(먹 · 크림), 고른 것 · 보상권은 노랑 */
const SHEET = { bg: 0x0f0f0f, line: 0x4a4844, dim: '#8d8a82', gold: '#ffc21a', goldInt: 0xffc21a };
/** 1위 · 보상 노랑 (홈 뽑기 · 재화 색) */
const GOLD = { css: '#ffc21a', int: 0xffc21a };
/** 캐릭터 선택 시트를 열 때 캐릭터별 요약(내 순위 · 보상권)을 기다리는 최대 시간 — 넘으면 그 줄 없이 연다 */
const SUMMARY_WAIT_MS = 1500;
/** 캐릭터 선택 시트의 칸 순서 — 높은 등급부터 */
const GRADE_ORDER: CharacterDef['grade'][] = ['UR', 'SR', 'R', '등급외'];

export default class LeaderboardScene extends BaseScene {
  private selectedDifficulty: Difficulty = DifficultyEnum.NORMAL;
  private leaderboardData: LeaderboardEntry[] = [];
  private leaderboardTexts: Phaser.GameObjects.GameObject[] = [];
  private loadingText?: Phaser.GameObjects.Text;
  private errorText?: Phaser.GameObjects.Text;
  private currentRequestId: number = 0;
  /** 난이도 탭 — 고른 탭(on)과 안 고른 탭(off)을 둘 다 만들어 두고 보이기만 바꾼다 */
  private difficultyTabs = new Map<Difficulty, { on: Phaser.GameObjects.Container; off: Phaser.GameObjects.Container }>();

  // EXTREME 캐릭터 필터
  private selectedCharFilter: string | null = null;
  private charFilterObjects: Phaser.GameObjects.GameObject[] = [];
  private charOverlayObjects: Phaser.GameObjects.GameObject[] = [];
  private charOverlayLoading = false;
  /** 시트 열기 차례 — 씬을 다시 열면 올린다. 늦게 온 썸네일 · 요약이 다음 실행에 시트를 띄우지 않게 */
  private overlayOpenSeq = 0;
  private overlayCleanup?: () => void;
  /** 시트가 덮는 동안 카메라에서 뺀 뒤 랭킹 화면 — 시트를 닫으면 되돌린다 */
  private behindSheet: Phaser.GameObjects.GameObject[] = [];

  // 시즌 UI 요소
  private seasonText?: Phaser.GameObjects.Text;
  private seasonBadge?: Phaser.GameObjects.Graphics;
  private seasonBadgeText?: Phaser.GameObjects.Text;
  /** 시즌 줄 가운데 x · 폭 — 글 · 상태 칸을 화살표 사이에 맞춘다 */
  private seasonBar = { x: 0, w: 0 };
  private prevSeasonReward: PrevSeasonReward | null = null;
  private viewingYearMonth: string | null = null; // null = 현재 시즌
  private leftArrowBtn?: Phaser.GameObjects.Text;
  private rightArrowBtn?: Phaser.GameObjects.Text;

  /** 응답의 내 순위 (보고 있는 시즌 · 난이도 · 캐릭터 필터 기준) */
  private myRank: { rank: number; score: number } | null = null;
  /** 한 번 받으려 한 카드·얼굴 그림 — 파일이 없는 캐릭터(새로 들어온 캐릭터)를 다시 받지 않는다 */
  private triedTextures = new Set<string>();

  // 보상수령 버튼 (create에서 1회 생성, updateRewardUI에서 상태 변경) — 아래 내 순위 판 오른쪽
  private rewardBtnG?: Phaser.GameObjects.Graphics;
  private rewardBtnHit?: Phaser.GameObjects.Zone;
  private rewardBtnLabel?: Phaser.GameObjects.Text;
  private rewardBtnRect = { x: 0, y: 0, w: 0, h: 0 };

  constructor() {
    super('LeaderboardScene');
  }

  init() {
    const last = localStorage.getItem('lastPlayedDifficulty') as Difficulty | null;
    if (last) {
      this.selectedDifficulty = last;
    }
    this.viewingYearMonth = null;
    // 씬 인스턴스 재사용 대비 stale 상태 리셋 (로딩 중 이탈 시 오버레이가 영영 안 열리는 것 방지)
    this.charOverlayObjects = [];
    this.charOverlayLoading = false;
    this.overlayOpenSeq++;
    this.behindSheet = [];
    this.leaderboardTexts = [];
    this.charFilterObjects = [];
    this.difficultyTabs.clear();
    this.myRank = null;
    this.triedTextures.clear();
  }

  preload() {
    if (!this.textures.exists('background2')) {
      this.load.image('background2', 'assets/backgrounds/background2.webp');
    }
    // 캐릭터 스프라이트 — 카드·얼굴 그림이 없는 캐릭터의 대신 그림
    // 시상대 카드(ui/collection/card)와 목록 얼굴(ui/collection/face)은 랭킹이 오면 보이는 캐릭터 것만 받는다.
    // EXTREME 캐릭터 고르기 시트는 시상대와 같은 카드 썸네일(rank_cardsrc_*)과 등급 배지를 showCharSelectOverlay()에서 온디맨드 로드
    CHARACTERS.forEach(char => {
      if (!this.textures.exists(char.imageKey)) {
        this.load.image(char.imageKey, char.imagePath);
      }
    });
  }

  create() {
    super.create();

    this.events.once('shutdown', () => {
      this.overlayCleanup?.();
      this.overlayCleanup = undefined;
      // 열려 있던 시트 — 화면 목록의 것은 DisplayList 가 이미 부쉈지만, 목록 밖에서 만든 마스크 그래픽은 여기서 부숴야 한다
      // (destroy 는 이미 부서진 것에는 아무것도 안 한다)
      this.charOverlayObjects.forEach(o => o.destroy());
      this.charOverlayObjects = [];
      this.cancelCharSelectOpen();
      // 카드 썸네일(시상대 · 캐릭터 고르기) · 목록 얼굴 · 고르기 시트의 구운 판(rank_sheet_rr_*)은 이 씬에서만 쓴다 — 나갈 때 내린다.
      // 시트 판은 키에 카드 크기(화면 폭)가 들어가 남겨 두면 폭이 바뀔 때마다 쌓인다 (리뷰 7d42e04a P2)
      // DisplayList 의 SHUTDOWN 리스너가 부팅 때 걸려 먼저 돌아서, 여기 올 때는 이 그림을 쓰던 이미지가 이미 다 부서져 있다
      const own = ['rank_cardsrc_', 'rank_card_', 'rank_facesrc_', 'rank_face_', 'rank_sheet_rr_'];
      for (const key of this.textures.getTextureKeys()) {
        if (own.some(p => key.startsWith(p))) this.textures.remove(key);
      }
    });

    const { W, H, cx } = this.getScaleInfo();

    // 옥상 배경을 어둡게 깐다 — 수집 화면과 같은 결
    addBackground(this, 'background2', W, H);
    this.add.rectangle(cx, H / 2, W, H, 0x0f0f0f, 0.8);

    // 뒤로 — 왼쪽 위 「← 뒤로」 흰 테 칸 (릴리즈 노트 · 수집과 같다)
    this.createBackButton(50, 27);

    // 제목 — 왼쪽 「랭킹」, 같은 줄 오른쪽에 시즌 줄 (‹ 2026.10 D-25 ›)
    termText(this, 16, SEASON_Y - 6, '랭킹', { size: 26, bold: true, color: T.hiCss, glow: true }).setOrigin(0, 0.5);
    const sw = Math.min(210, W - 120);
    this.createSeasonBar(W - 16 - sw / 2, SEASON_Y, sw);

    // 난이도 탭
    this.createDifficultyButtons();

    // 랭킹 표시 영역 (초기 로딩)
    this.loadingText = this.add.text(cx, (CONTENT_TOP + H - BAR_FROM_BOTTOM - BAR_H / 2) / 2, '로딩 중...', {
      fontSize: '18px', color: T.fgCss,
    }).setOrigin(0.5);

    // 아래 고정 — 내 순위 + 보상수령
    this.createMyRankBar();

    // 초기 데이터 로드
    this.loadLeaderboard();
  }

  /** 시즌 줄 — 먹색 칸 위에 ‹ 2026.12 · D-day 칸 › (흰 터미널) */
  private createSeasonBar(x: number, y: number, w: number) {
    const g = this.add.graphics();
    g.fillStyle(0x0f0f0f, 0.85).fillRect(x - w / 2, y - 15, w, 30);
    g.lineStyle(1, T.fg, T.lineA).strokeRect(x - w / 2 + 0.5, y - 14.5, w - 1, 29);

    const arrowStyle = { fontSize: '20px', color: T.fgCss, fontStyle: 'bold', fontFamily: MONO };
    // 화살표: 글자 + 투명 히트박스
    this.leftArrowBtn = this.add.text(x - w / 2 + 16, y - 1, '‹', arrowStyle).setOrigin(0.5);
    // 누름 칸 — 보통 44, 좁은 줄에서는 날짜(약 60px) 밖까지만 (가운데 날짜를 눌러 시즌이 넘어가지 않게 · 리뷰 6회차)
    const zw = Phaser.Math.Clamp((w - 60) / 2, 28, 44);
    this.add.rectangle(x - w / 2 + zw / 2, y, zw, 36, 0xffffff, 0).setInteractive({ useHandCursor: true })   // 딱 그 크기(setTouchInteractive 는 44 로 넓힌다)
      .on('pointerdown', () => this.navigateSeason(-1));
    this.rightArrowBtn = this.add.text(x + w / 2 - 16, y - 1, '›', arrowStyle).setOrigin(0.5);
    this.add.rectangle(x + w / 2 - zw / 2, y, zw, 36, 0xffffff, 0).setInteractive({ useHandCursor: true })   // 딱 그 크기(setTouchInteractive 는 44 로 넓힌다)
      .on('pointerdown', () => this.navigateSeason(1));

    this.seasonBar = { x, w };
    this.seasonText = this.add.text(x, y, '', {
      fontSize: '14px', color: T.hiCss, fontStyle: 'bold', fontFamily: MONO,
    }).setOrigin(0, 0.5);
    this.seasonBadge = this.add.graphics();
    this.seasonBadgeText = this.add.text(x + 36, y, '', {
      fontSize: '11px', color: T.bgCss, fontStyle: 'bold',
    }).setOrigin(0.5);
  }

  /** 시즌 이름 · 칸 갱신. 지금 시즌이면 크림 칸 D-day, 지난 시즌이면 흐린 테 「종료」 */
  private updateSeasonLabel(yearMonth: string, isCurrentSeason: boolean) {
    if (!this.seasonText || !this.seasonBadge || !this.seasonBadgeText) return;
    const [y, m] = yearMonth.split('-');
    this.seasonText.setText(`${y}.${m.padStart(2, '0')}`);
    // 글 · 상태 칸을 두 화살표(양 끝 32px) 사이 가운데에 — 자리가 모자라면(좁은 화면) 상태 칸은 빼서 화살표를 덮지 않게 (리뷰 5회차)
    const { x, w } = this.seasonBar, by = this.seasonBadgeText.y;
    const tw = this.seasonText.width, bw = 48, gap = 6;
    const both = tw + gap + bw <= w - 64;
    const left = x - (both ? tw + gap + bw : tw) / 2;
    this.seasonText.setX(left);
    const bx = left + tw + gap + bw / 2;
    this.seasonBadge.clear();
    if (both && isCurrentSeason) this.seasonBadge.fillStyle(T.fg, 1).fillRect(bx - bw / 2, by - 9, bw, 18);
    else if (both) this.seasonBadge.lineStyle(1, T.fg, 0.45).strokeRect(bx - bw / 2 + 0.5, by - 8.5, bw - 1, 17);
    this.seasonBadgeText.setText(isCurrentSeason ? `D-${this.calcDaysUntilMonthEnd()}` : '종료')
      .setColor(isCurrentSeason ? T.bgCss : T.dimCss).setX(bx).setVisible(both);
  }

  /** 난이도 탭 — 고른 탭은 크림 반전 칸, 나머지는 흐린 테 칸 (흰 터미널) */
  private createDifficultyButtons() {
    const { W } = this.getScaleInfo();
    const gap = 6, h = 30;
    const tw = Math.floor((W - 32 - gap * 3) / 4);

    TABS.forEach((difficulty, i) => {
      const x = 16 + tw / 2 + i * (tw + gap);
      const style = (color: string) => ({ fontSize: '12px', color, fontStyle: 'bold', fontFamily: MONO });

      // 좁은 화면(탭 폭 < 글 폭)에서는 글을 탭 안에 맞게 줄인다 — 고정폭 글은 넓다
      const fit = (t: Phaser.GameObjects.Text) => (t.width > tw - 6 ? t.setScale((tw - 6) / t.width) : t);
      const on = this.add.container(x, TAB_Y);
      on.add(this.add.rectangle(0, 0, tw, h, T.fg, 1));
      on.add(fit(this.add.text(0, 0, TAB_LABEL[difficulty], style(T.bgCss)).setOrigin(0.5).setLetterSpacing(1)));

      const off = this.add.container(x, TAB_Y);
      off.add(this.add.rectangle(0, 0, tw, h, 0x0f0f0f, 0.85).setStrokeStyle(1, T.fg, T.lineA));
      off.add(fit(this.add.text(0, 0, TAB_LABEL[difficulty], style(T.dimCss)).setOrigin(0.5).setLetterSpacing(1)));
      wireButton(this, off, tw, h, () => this.selectDifficulty(difficulty), true);

      this.difficultyTabs.set(difficulty, { on, off });
    });
    this.refreshTabs();
  }

  private refreshTabs() {
    this.difficultyTabs.forEach(({ on, off }, difficulty) => {
      const selected = difficulty === this.selectedDifficulty;
      on.setVisible(selected);
      off.setVisible(!selected).setScale(1);
    });
  }

  private selectDifficulty(difficulty: Difficulty) {
    if (this.selectedDifficulty === difficulty) return;

    this.selectedDifficulty = difficulty;

    // 난이도 전환 시 캐릭터 필터 초기화
    this.selectedCharFilter = null;
    this.charFilterObjects.forEach(o => o.destroy());
    this.charFilterObjects = [];

    this.refreshTabs();

    this.loadLeaderboard();
  }

  /** 아래 고정 판 — 왼쪽 내 순위(displayLeaderboard 가 채운다), 오른쪽 보상수령 */
  private createMyRankBar() {
    const { W, H, cx } = this.getScaleInfo();
    const bw = W - 24;
    const y = H - BAR_FROM_BOTTOM;
    // 흰 테 먹색 판 (흰 터미널) — 판 텍스처는 terminal.ts 가 씬을 떠날 때 정리한다
    addTermPanel(this, cx - bw / 2, y - BAR_H / 2, bw, BAR_H, { border: 'strong', fill: 'solid' });

    const rw = 108, rh = 40;
    this.rewardBtnRect = { x: cx + bw / 2 - 14 - rw / 2, y, w: rw, h: rh };
    this.rewardBtnG = this.add.graphics();
    this.rewardBtnHit = this.add.zone(this.rewardBtnRect.x, y, rw, rh);
    this.rewardBtnLabel = this.add.text(this.rewardBtnRect.x, y, '보상수령', {
      fontSize: '15px', color: T.dimCss, fontStyle: 'bold',
    }).setOrigin(0.5);
    this.paintRewardButton(0x1b1b1a, 0x4a4844, '보상수령', T.dimCss);
  }

  private async loadLeaderboard() {
    // 난이도 · 시즌 · 캐릭터 필터가 바뀌었다 — 받는 중인 시트 열기는 이전 화면의 것이라 버린다
    this.cancelCharSelectOpen();
    // 요청 ID 증가 (새로운 요청 시작)
    this.currentRequestId++;
    const requestId = this.currentRequestId;

    // 기존 랭킹 텍스트 제거
    this.leaderboardTexts.forEach(text => text.destroy());
    this.leaderboardTexts = [];
    this.prevSeasonReward = null;
    this.myRank = null;

    if (this.errorText) {
      this.errorText.destroy();
      this.errorText = undefined;
    }

    // 로딩 표시
    if (!this.loadingText) {
      this.loadingText = this.add.text(this.scale.width / 2, this.scale.height / 2, '로딩 중...', {
        fontSize: '18px', color: T.fgCss,
      }).setOrigin(0.5);
    } else {
      this.loadingText.setVisible(true);
    }

    try {
      const response = await getLeaderboard(
        this.selectedDifficulty,
        10,
        this.selectedCharFilter ?? undefined,
        this.viewingYearMonth ?? undefined
      );

      if (requestId !== this.currentRequestId) return;

      this.leaderboardData = response.leaderboard;
      this.myRank = response.currentUserRank ?? null;

      // 시즌 이름 갱신 — viewingYearMonth 우선 (response는 항상 현재 달 반환)
      const displayYM = this.viewingYearMonth ?? response.yearMonth;
      if (displayYM) this.updateSeasonLabel(displayYM, this.viewingYearMonth === null);

      // 화살표 활성/비활성 업데이트
      this.updateArrowStates();

      // 직전 달 보상 상태 결정 (localStorage 캐시 우선)
      if (response.yearMonth) {
        const [y, m] = response.yearMonth.split('-').map(Number) as [number, number];
        const prevDate = new Date(Date.UTC(y, m - 2, 1));
        const prevYM = `${prevDate.getUTCFullYear()}-${String(prevDate.getUTCMonth() + 1).padStart(2, '0')}`;

        if (this.selectedCharFilter !== null) {
          const cached = getCachedCharClaimAmount(prevYM, this.selectedCharFilter);
          if (cached !== null) {
            this.prevSeasonReward = {
              yearMonth: prevYM,
              rank: response.prevSeasonReward?.rank ?? null,
              skorAwarded: cached,
              alreadyClaimed: true,
            };
          } else {
            this.prevSeasonReward = response.prevSeasonReward;
          }
        } else {
          const cached = getCachedClaimAmount(prevYM, this.selectedDifficulty);
          if (cached !== null) {
            this.prevSeasonReward = {
              yearMonth: prevYM,
              rank: response.prevSeasonReward?.rank ?? null,
              skorAwarded: cached,
              alreadyClaimed: true,
            };
          } else {
            this.prevSeasonReward = response.prevSeasonReward;
          }
        }
      } else {
        this.prevSeasonReward = null;
      }

      if (this.loadingText) {
        this.loadingText.setVisible(false);
      }

      this.displayLeaderboard();
      this.updateCharFilterRow();
      this.updateRewardUI();
    } catch (error) {
      // 에러가 발생했을 때도 최신 요청인지 확인
      if (requestId !== this.currentRequestId) {
        // 이미 새로운 요청이 시작됨 - 이 에러는 무시
        return;
      }

      console.error('Failed to load leaderboard:', error);

      if (this.loadingText) {
        this.loadingText.setVisible(false);
      }

      this.errorText = this.add.text(this.scale.width / 2, this.scale.height / 2, '랭킹을 불러올 수 없습니다\n\n나중에 다시 시도해주세요', {
        fontSize: '16px', color: '#ff6b5e', align: 'center',
      }).setOrigin(0.5);
    }
  }

  /** 랭킹 줄의 캐릭터 정의 — 모르는 id 는 첫 캐릭터로 */
  private charOf(entry: LeaderboardEntry): CharacterDef {
    return CHARACTERS.find(c => c.id === (entry.characterType ?? 'chibi')) ?? CHARACTERS[0];
  }

  /**
   * 시상대(1~3위) + 목록(4위부터) + 아래 내 순위. 다시 부르면 처음부터 다시 그린다.
   * 카드·얼굴 그림이 아직 없으면 보이는 캐릭터 것만 받고, 다 받은 뒤 다시 그린다
   */
  private displayLeaderboard() {
    this.leaderboardTexts.forEach(o => o.destroy());
    this.leaderboardTexts = [];

    const { W, H, cx } = this.getScaleInfo();
    const data = this.leaderboardData;
    const bottom = H - BAR_FROM_BOTTOM - BAR_H / 2 - 12;

    // 화면이 낮으면 시상대를 줄여 목록 자리를 낸다 (5줄 몫을 남기고, 시상대는 0.6배까지만)
    const k = Phaser.Math.Clamp((bottom - CONTENT_TOP - 5 * ROW_H - 12) / PODIUM_H, 0.6, 1);
    const base = CONTENT_TOP + Math.round(22 * k) + Math.round(142 * k) + 34;   // 단 윗면 = 카드 아래 + 이름 자리
    const rowsTop = base + Math.round(76 * k) + 12;
    const maxRows = Math.max(0, Math.floor((bottom - rowsTop) / ROW_H));
    const podium = data.slice(0, 3);
    const rest = data.slice(3, 3 + maxRows);

    // ── 필요한 그림 받기 ─────────────────────────────────
    const want = new Map<string, string>();
    podium.forEach(e => { const id = this.charOf(e).id; want.set(`rank_cardsrc_${id}`, `assets/ui/collection/card/${id}.webp`); });
    rest.forEach(e => { const id = this.charOf(e).id; want.set(`rank_facesrc_${id}`, `assets/ui/collection/face/${id}.webp`); });
    const missing = [...want].filter(([key]) => !this.textures.exists(key) && !this.triedTextures.has(key));
    if (missing.length > 0) {
      const requestId = this.currentRequestId;
      this.loadingText?.setVisible(true);
      missing.forEach(([key, path]) => { this.triedTextures.add(key); this.load.image(key, path); });
      this.load.once(Phaser.Loader.Events.COMPLETE, () => {
        if (!this.scene.isActive() || requestId !== this.currentRequestId) return;
        this.loadingText?.setVisible(false);
        this.displayLeaderboard();
      });
      this.load.start();
      return;
    }

    this.renderMyRank();

    // ── 데이터 없음 ──────────────────────────────────────
    if (data.length === 0) {
      this.leaderboardTexts.push(this.add.text(cx, (CONTENT_TOP + bottom) / 2,
        '아직 랭킹이 없습니다\n\n첫 번째 플레이어가 되어보세요!',
        { fontSize: '17px', color: T.hiCss, align: 'center', fontStyle: 'bold' }
      ).setOrigin(0.5));
      return;
    }

    // ── 시상대 — 2 · 1 · 3 (흰 터미널: 먹색 단 · 네모 카드 틀, 1위만 노랑) ─────
    const slots: [number, number][] = [[1, -1], [0, 0], [2, 1]];   // [순서, 왼쪽(-1)·가운데·오른쪽]
    const podG = this.add.graphics();
    this.leaderboardTexts.push(podG);
    for (const [idx, dir] of slots) {
      const place = idx + 1;
      const big = idx === 0;
      const cw = Math.round((big ? 108 : 92) * k), ch = Math.round((big ? 142 : 120) * k);
      const ph = Math.round([76, 52, 38][idx] * k);
      // 옆 단 사이 6px — 1등 단 반폭 + 2·3등 단 반폭 + 틈 (카드가 줄면 같이 좁힌다)
      const x = cx + dir * Math.round(100 * k + 20);
      const entry = podium[idx];
      const sw = cw + 14;

      // 단 — 먹색 칸 · 흐린 테(1위는 크림 테), 가운데 순위 숫자
      podG.fillStyle(0x0f0f0f, 0.9).fillRect(x - sw / 2, base, sw, ph);
      podG.lineStyle(1, T.fg, big ? 1 : T.lineA).strokeRect(x - sw / 2 + 0.5, base + 0.5, sw - 1, ph - 1);
      this.leaderboardTexts.push(this.add.text(x, base + ph / 2, String(entry?.rank ?? place), {
        fontSize: big ? '26px' : '22px', color: big ? GOLD.css : T.hiCss, fontStyle: 'bold', fontFamily: MONO,
      }).setOrigin(0.5));

      // 카드 — 네모 틀(1위는 크림 테 + 노란 빛), 일러스트 카드
      const cy = base - 34 - ch / 2;
      if (big) podG.fillStyle(GOLD.int, 0.18).fillRect(x - cw / 2 - 4, cy - ch / 2 - 4, cw + 8, ch + 8);
      podG.fillStyle(0x141414, 1).fillRect(x - cw / 2, cy - ch / 2, cw, ch);

      if (entry) {
        const def = this.charOf(entry);
        const src = `rank_cardsrc_${def.id}`;
        if (this.textures.exists(src)) {
          const key = bakeRoundedImage(this, `rank_card_${def.id}_${cw - 6}x${ch - 6}`, src, cw - 6, ch - 6, 0, 0.2);
          this.leaderboardTexts.push(this.add.image(x, cy, key).setDisplaySize(cw - 6, ch - 6));
        } else if (this.textures.exists(def.imageKey)) {
          // 카드 그림이 없는 캐릭터 — 게임 스프라이트로 대신한다
          const img = this.add.image(x, cy, def.imageKey);
          img.setScale(Math.min((cw - 16) / img.width, (ch - 16) / img.height));
          this.leaderboardTexts.push(img);
        }
        this.leaderboardTexts.push(
          this.add.text(x, base - 24, entry.userName, {
            fontSize: '15px', color: T.hiCss, fontStyle: 'bold', fontFamily: MONO,
          }).setOrigin(0.5).setShadow(0, 1, '#000000', 3, false, true),
          this.add.text(x, base - 8, entry.score.toLocaleString(), {
            fontSize: '12px', color: big ? GOLD.css : T.fgCss, fontStyle: 'bold', fontFamily: MONO,
          }).setOrigin(0.5),
        );
      } else {
        this.leaderboardTexts.push(this.add.text(x, cy, '—', {
          fontSize: '24px', color: T.dimCss, fontStyle: 'bold',
        }).setOrigin(0.5));
      }
      // 카드 테는 그림 위에 (그림이 테를 덮지 않게 따로 Graphics)
      const frame = this.add.graphics().lineStyle(big ? 1.5 : 1, T.fg, big ? 1 : 0.5)
        .strokeRect(x - cw / 2 + 0.5, cy - ch / 2 + 0.5, cw - 1, ch - 1);
      this.leaderboardTexts.push(frame);

      if (big) {
        this.leaderboardTexts.push(this.add.text(x, cy - ch / 2 - 14, '♛', {
          fontSize: `${Math.round(22 * k)}px`, color: GOLD.css, fontStyle: 'bold',
        }).setOrigin(0.5));
      }
    }

    // ── 4위부터 — 먹색 줄 · 흐린 테, 네모 얼굴 ─────────────────
    const rowsG = this.add.graphics();
    this.leaderboardTexts.push(rowsG);
    let y = rowsTop + ROW_H / 2;
    for (const entry of rest) {
      rowsG.fillStyle(0x0f0f0f, 0.85).fillRect(16, y - ROW_H / 2 + 3, W - 32, ROW_H - 6);
      rowsG.lineStyle(1, T.fg, 0.2).strokeRect(16.5, y - ROW_H / 2 + 3.5, W - 33, ROW_H - 7);

      const def = this.charOf(entry);
      const src = `rank_facesrc_${def.id}`;
      if (this.textures.exists(src)) {
        const key = bakeRoundedImage(this, `rank_face_${def.id}_30`, src, 30, 30, 0);
        this.leaderboardTexts.push(this.add.image(74, y, key).setDisplaySize(30, 30));
      } else if (this.textures.exists(def.imageKey)) {
        const img = this.add.image(74, y, def.imageKey);
        img.setScale(Math.min(28 / img.width, 28 / img.height));
        this.leaderboardTexts.push(img);
      }
      rowsG.lineStyle(1, T.fg, T.lineA).strokeRect(59.5, y - 14.5, 29, 29);

      this.leaderboardTexts.push(
        this.add.text(40, y, String(entry.rank), { fontSize: '15px', color: T.dimCss, fontStyle: 'bold', fontFamily: MONO }).setOrigin(0.5),
        this.add.text(98, y, entry.userName, { fontSize: '15px', color: T.hiCss, fontStyle: 'bold', fontFamily: MONO }).setOrigin(0, 0.5),
        this.add.text(W - 30, y, entry.score.toLocaleString(), { fontSize: '15px', color: T.fgCss, fontStyle: 'bold', fontFamily: MONO }).setOrigin(1, 0.5),
      );
      y += ROW_H;
    }
    // 화면에 못 실은 줄이 남았으면 이어진다는 표시
    if (data.length > 3 + rest.length) {
      this.leaderboardTexts.push(this.add.text(cx, y - ROW_H / 2 + 8, '· · ·', {
        fontSize: '14px', color: T.dimCss, fontStyle: 'bold',
      }).setOrigin(0.5));
    }
  }

  /** 아래 판 왼쪽 — 내 순위 · 이니셜 · 점수 (응답의 currentUserRank) */
  private renderMyRank() {
    const { W, H } = this.getScaleInfo();
    const L = 12 + 16;
    const y = H - BAR_FROM_BOTTOM;

    if (!this.myRank) {
      this.leaderboardTexts.push(
        this.add.text(L, y - 9, this.viewingYearMonth === null ? '이번 시즌 기록 없음' : '이 시즌 기록 없음', {
          fontSize: '15px', color: T.hiCss, fontStyle: 'bold',
        }).setOrigin(0, 0.5),
        this.add.text(L, y + 13, '한 판 하면 여기에 내 순위가 떠요', {
          fontSize: '11px', color: T.dimCss, fontStyle: 'bold',
        }).setOrigin(0, 0.5),
      );
      return;
    }

    const label = this.add.text(L, y - 19, '내 순위', { fontSize: '10px', color: T.dimCss, fontStyle: 'bold' }).setOrigin(0, 0.5);
    const rank = this.add.text(L, y + 5, `${this.myRank.rank}위`, {
      fontSize: '24px', color: T.hiCss, fontStyle: 'bold',
    }).setOrigin(0, 0.5);
    const rx = Math.min(L + rank.width + 14, W / 2);
    this.leaderboardTexts.push(
      label, rank,
      this.add.text(rx, y - 9, getUserInitials() ?? '나', {
        fontSize: '15px', color: T.hiCss, fontStyle: 'bold', fontFamily: MONO,
      }).setOrigin(0, 0.5),
      this.add.text(rx, y + 13, `${this.myRank.score.toLocaleString()}점`, {
        fontSize: '13px', color: T.fgCss, fontFamily: MONO,
      }).setOrigin(0, 0.5),
    );
  }

  /** EXTREME 선택 시 캐릭터 필터 칩 */
  private updateCharFilterRow() {
    this.charFilterObjects.forEach(o => o.destroy());
    this.charFilterObjects = [];

    if (this.selectedDifficulty !== DifficultyEnum.EXTREME) return;

    const { cx } = this.getScaleInfo();
    const selectedName = this.selectedCharFilter === null
      ? '전체'
      : (CHARACTERS.find(c => c.id === this.selectedCharFilter)?.name ?? this.selectedCharFilter);

    const w = 170, h = 26;
    const chip = this.add.container(cx, FILTER_Y);
    const g = this.add.graphics();
    g.fillStyle(0x0f0f0f, 0.85).fillRect(-w / 2, -h / 2, w, h);
    g.lineStyle(1, T.fg, 1).strokeRect(-w / 2 + 0.5, -h / 2 + 0.5, w - 1, h - 1);
    chip.add(g);
    chip.add(this.add.text(-6, 0, `캐릭터: ${selectedName}`, {
      fontSize: '12px', color: T.fgCss, fontStyle: 'bold',
    }).setOrigin(0.5));
    chip.add(this.add.text(w / 2 - 16, 0, '▼', { fontSize: '9px', color: T.dimCss }).setOrigin(0.5));
    wireButton(this, chip, w, h, () => this.showCharSelectOverlay(), true);

    this.charFilterObjects.push(chip);
  }

  /**
   * 캐릭터 선택 시트 열기 — 카드 썸네일(ui/collection/card, 216x288)과 등급 배지는 이 시점에 온디맨드 로드.
   * 예전에는 일러스트 원본(768x1344) 26장을 올려 GPU 79MB 가 씬을 나가도 남았다 (2026-10-07 측정).
   * 캐릭터별 내 순위 · 보상권은 요약 한 번(getExtremeCharSummary)으로 같이 받는다 — 실패하거나 SUMMARY_WAIT_MS 를 넘기면 그 줄 없이 연다
   */
  private showCharSelectOverlay() {
    if (this.charOverlayObjects.length > 0 || this.charOverlayLoading) return;
    this.charOverlayLoading = true;
    const seq = ++this.overlayOpenSeq;
    const ym = this.viewingYearMonth;

    const summary = Promise.race([
      getExtremeCharSummary(ym ?? undefined).catch(() => null),
      new Promise<null>(resolve => setTimeout(() => resolve(null), SUMMARY_WAIT_MS)),
    ]);

    const textures = new Promise<void>(resolve => {
      const want: [string, string][] = getVisibleCharacters().map(c => [`rank_cardsrc_${c.id}`, `assets/ui/collection/card/${c.id}.webp`]);
      for (const g of ['ur', 'sr', 'r']) want.push([`grade_${g}`, `assets/character_ranks/${g}.png`]);
      const missing = want.filter(([key]) => !this.textures.exists(key) && !this.triedTextures.has(key));
      missing.forEach(([key, path]) => { this.triedTextures.add(key); this.load.image(key, path); });
      // 버려진 열기가 걸어 둔 받기가 아직 돌고 있으면 그것도 기다린다 (안 기다리면 그 카드만 게임 스프라이트로 열린다)
      const stillLoading = this.load.isLoading() && want.some(([key]) => !this.textures.exists(key));
      if (missing.length === 0 && !stillLoading) { resolve(); return; }
      this.load.once(Phaser.Loader.Events.COMPLETE, () => resolve());
      if (missing.length > 0) this.load.start();
    });

    void Promise.all([summary, textures]).then(([s]) => {
      // 기다리는 사이 난이도 · 시즌 · 필터가 바뀌었거나 씬이 닫혔으면 이 열기는 버려졌다 (cancelCharSelectOpen)
      if (seq !== this.overlayOpenSeq || !this.scene.isActive() || this.selectedDifficulty !== DifficultyEnum.EXTREME) return;
      this.charOverlayLoading = false;
      this.buildCharSelectOverlay(s);
    });
  }

  /** 받는 중인 시트 열기를 버린다 — 늦게 온 썸네일 · 요약이 다른 화면 위에 이전 시트를 띄우지 않게 */
  private cancelCharSelectOpen() {
    this.overlayOpenSeq++;
    this.charOverlayLoading = false;
  }

  /**
   * 캐릭터 선택 시트 (A안) — 화면을 덮고 UR · SR · R 칸으로 나눈다. 같은 등급 안에서는 보유 먼저, 미보유는 흐리게.
   * 자리는 실제 화면 높이 기준이다 (예전 오버레이는 600 높이 기준 yOff 로 띄웠고, 360 폭에서 카드가 화면 끝에 붙었다).
   * summary 가 있으면 카드 아래에 내 순위 줄 — 기록이 있으면 'N위', 이번 달 보상 자리면 'N위 · 보상권', 보유했는데 기록이 없으면 '기록 없음'.
   * summary 가 없으면(요청 실패 · 늦음) 그 줄을 통째로 뺀다 — 가짜 값이나 빈 칸을 띄우지 않는다
   */
  private buildCharSelectOverlay(summary: ExtremeCharSummaryResponse | null) {
    if (this.charOverlayObjects.length > 0) return;

    const { W, H, cx } = this.getScaleInfo();
    const DEPTH = 500;
    const keep = <T extends Phaser.GameObjects.GameObject>(o: T): T => { this.charOverlayObjects.push(o); return o; };

    // 시트가 화면을 다 덮는 동안 뒤 랭킹 화면은 그리지 않는다 (목록 줄 · 시즌 줄 Graphics 가 매 프레임 다시 그려진다).
    // 보이기(visible)는 받는 중인 그림의 로딩 글자처럼 시트가 떠 있는 동안에도 다른 코드가 바꾸니, 카메라에서만 뺐다가 닫을 때 되돌린다
    this.behindSheet = [...this.children.list];
    this.cameras.main.ignore(this.behindSheet);

    // 시트 — 뒤 랭킹을 덮고 입력을 흡수한다
    keep(this.add.rectangle(cx, H / 2, W, H, SHEET.bg, 1).setDepth(DEPTH).setInteractive());

    // 오버레이가 열린 시각을 기록해 200ms 이내 입력은 모두 무시한다.
    // (칩 pointerdown → 시트 생성 → 같은 손가락 pointerup 이 카드·버튼에 전달되는 고스트 클릭 방지)
    const openedAt = Date.now();
    const OPEN_DEBOUNCE = 200;
    const fresh = () => Date.now() - openedAt < OPEN_DEBOUNCE;

    const scroll = { y: 0, startY: 0, startScrollY: 0, active: false, hasDragged: false };

    // 머리 — 제목 · 보는 시즌 · 닫기
    keep(this.add.text(16, 26, '캐릭터별 랭킹', { fontSize: '19px', fontStyle: 'bold', color: '#ffffff' })
      .setOrigin(0, 0.5).setDepth(DEPTH + 2));
    const season = this.seasonText?.text;
    keep(this.add.text(16, 48, season ? `EXTREME · ${season}` : 'EXTREME', { fontSize: '12px', color: SHEET.dim })
      .setOrigin(0, 0.5).setDepth(DEPTH + 2));

    const close = keep(this.add.container(W - 16 - 29, 30).setDepth(DEPTH + 2));
    close.add(this.add.rectangle(0, 0, 58, 30, 0x0f0f0f, 1).setStrokeStyle(1, T.fg, 1));
    close.add(this.add.text(0, 0, '닫기', { fontSize: '14px', fontStyle: 'bold', color: T.hiCss }).setOrigin(0.5));
    wireButton(this, close, 58, 32, () => { if (!fresh()) this.hideCharSelectOverlay(); }, true);

    // "전체 랭킹" 줄 — 지금 보고 있으면 파란 판
    const allSel = this.selectedCharFilter === null;
    const rw = W - 24, ry = 90;
    const all = keep(this.add.container(cx, ry).setDepth(DEPTH + 2));
    // 보고 있으면 크림 테 · 노란 「보는 중」, 아니면 흐린 테
    all.add(this.add.rectangle(0, 0, rw, 42, 0x141414, 1).setStrokeStyle(1, T.fg, allSel ? 1 : T.lineA));
    all.add(this.add.text(-rw / 2 + 16, 0, '전체 랭킹', { fontSize: '15px', fontStyle: 'bold', color: allSel ? T.hiCss : T.fgCss })
      .setOrigin(0, 0.5));
    if (allSel) all.add(this.add.text(rw / 2 - 16, 0, '보는 중', { fontSize: '12px', fontStyle: 'bold', color: SHEET.gold }).setOrigin(1, 0.5));
    wireButton(this, all, rw, 42, () => {
      if (fresh()) return;
      this.hideCharSelectOverlay();
      if (this.selectedCharFilter !== null) {
        this.selectedCharFilter = null;
        this.loadLeaderboard();
      }
    }, true);

    // 스크롤 창 — 전체 랭킹 줄 아래부터 화면 끝까지
    const SCROLL_TOP = ry + 32;
    const viewH = H - SCROLL_TOP;
    const scrollView = new Phaser.Geom.Rectangle(0, SCROLL_TOP, W, viewH);
    const maskGfx = keep(this.make.graphics({}, false));
    maskGfx.fillStyle(0xffffff).fillRect(0, SCROLL_TOP, W, viewH);
    const box = keep(this.add.container(0, 0).setDepth(DEPTH + 1));
    box.setMask(maskGfx.createGeometryMask());

    // 4열 — 좌우 여백 SIDE 를 두고 화면 폭에 맞춰 카드 폭을 정한다
    const COLS = 4, SIDE = 12, GAP = 8;
    const cw = Math.floor((W - SIDE * 2 - GAP * (COLS - 1)) / COLS);
    const ch = Math.round(cw * 1.18);
    const showRank = summary !== null;
    const rowH = ch + 30 + (showRank ? 20 : 0);   // 카드 + 이름 (+ 내 순위)
    const mine = new Map((summary?.characters ?? []).map(c => [c.characterType, c]));
    // 보상권은 이번 달만 — 지난 시즌의 rewardEligible 은 '그 달 지급 대상이었나'라 뜻이 다르다
    const isCurrent = this.viewingYearMonth === null;

    const owned = new Set(getOwnedCharacters());
    const visible = getVisibleCharacters();
    let y = SCROLL_TOP + 8;
    for (const grade of GRADE_ORDER) {
      // 같은 등급 안에서는 보유 먼저 (sort 는 안정 정렬 — 나머지는 등록 순 그대로)
      const list = visible.filter(c => c.grade === grade).sort((a, b) => Number(owned.has(b.id)) - Number(owned.has(a.id)));
      if (list.length === 0) continue;

      // 칸 머리 — 등급 배지 · 등급 · 인원 · 보유 수
      const hy = y + 12;
      const badge = getGradeImgKey(grade);
      let tx = SIDE;
      if (badge && this.textures.exists(badge)) {
        box.add(this.add.image(SIDE + 12, hy, badge).setDisplaySize(24, 24));
        tx = SIDE + 30;
      }
      const label = this.add.text(tx, hy, grade, { fontSize: '15px', fontStyle: 'bold', color: list[0].gradeColor }).setOrigin(0, 0.5);
      box.add([
        label,
        this.add.text(tx + label.width + 8, hy, `${list.length}명 · 보유 ${list.filter(c => owned.has(c.id)).length}`, {
          fontSize: '12px', color: SHEET.dim,
        }).setOrigin(0, 0.5),
        this.add.rectangle(SIDE, hy + 16, W - SIDE * 2, 1, SHEET.line).setOrigin(0, 0.5),
      ]);
      y += 34;

      list.forEach((char, i) => {
        const x = SIDE + (i % COLS) * (cw + GAP);
        const top = y + Math.floor(i / COLS) * rowH;
        const own = owned.has(char.id);
        const isSel = this.selectedCharFilter === char.id;

        // 바탕 · 테 · 알약은 구운 그림 (utils/bakeShape) — 카드 26장의 Graphics 를 매 프레임 다시 그리지 않게
        box.add(addRoundRect(this, 'rank_sheet', x, top, cw, ch, 0, { fill: 0x141414 }));

        // 카드 썸네일 (3:4 → 칸 비율에 맞게 위쪽을 살려 둥글게 굽는다). 없으면 게임 스프라이트
        const src = `rank_cardsrc_${char.id}`;
        let art: Phaser.GameObjects.Image;
        if (this.textures.exists(src)) {
          const key = bakeRoundedImage(this, `rank_card_${char.id}_${cw}x${ch}`, src, cw, ch, 0, 0.2);
          art = this.add.image(x, top, key).setOrigin(0).setDisplaySize(cw, ch);
        } else {
          art = this.add.image(x + cw / 2, top + ch / 2, char.imageKey);
          art.setScale(Math.min((cw - 16) / art.width, (ch - 16) / art.height));
        }
        if (!own) art.setTint(0x6a6a6a).setAlpha(0.5);
        box.add(art);

        box.add(addRoundRect(this, 'rank_sheet', x, top, cw, ch, 0, { line: isSel ? SHEET.goldInt : SHEET.line, lineWidth: isSel ? 2 : 1 }));

        const gk = getGradeImgKey(char.grade);
        if (gk && this.textures.exists(gk)) box.add(this.add.image(x + 13, top + 13, gk).setDisplaySize(22, 22));

        if (!own) {
          const t = this.add.text(x + cw / 2, top + ch - 14, '미보유', { fontSize: '11px', fontStyle: 'bold', color: T.fgCss }).setOrigin(0.5);
          const pill = addRoundRect(this, 'rank_sheet', x + cw / 2 - t.width / 2 - 7, top + ch - 23, t.width + 14, 18, 0, { fill: 0x000000, fillAlpha: 0.7 });
          box.add([pill, t]);
        }

        const name = this.add.text(x + cw / 2, top + ch + 13, char.name, {
          fontSize: '13px', fontStyle: 'bold', color: isSel ? SHEET.gold : own ? T.hiCss : SHEET.dim,
        }).setOrigin(0.5);
        if (name.width > cw) name.setScale(cw / name.width);
        box.add(name);

        if (showRank) {
          const s = mine.get(char.id);
          const ly = top + ch + 32;
          if (s?.myRank != null) {
            const reward = isCurrent && s.rewardEligible;
            const t = this.add.text(x + cw / 2, ly, reward ? `${s.myRank}위 · 보상권` : `${s.myRank}위`, {
              fontSize: '12px', fontStyle: 'bold', color: reward ? '#141210' : T.hiCss,
            }).setOrigin(0.5);
            if (t.width + 14 > cw) t.setScale((cw - 14) / t.width);
            const pw = Math.round(t.displayWidth + 14);   // 구운 그림 키가 폭마다라 정수로
            const pill = addRoundRect(this, 'rank_sheet', x + (cw - pw) / 2, ly - 9, pw, 18, 0, { fill: reward ? SHEET.goldInt : 0x2a2926 });
            box.add([pill, t]);
          } else if (own) {
            box.add(this.add.text(x + cw / 2, ly, '기록 없음', { fontSize: '12px', color: SHEET.dim }).setOrigin(0.5));
          }
        }

        // 눌리는 자리 = 카드 + 이름 (+ 내 순위). 스크롤 창 밖으로 밀려난 카드는 눌리지 않게 (마스크는 입력을 자르지 않는다)
        const hitH = rowH - 6;
        const hit = this.add.zone(x, top, cw, hitH).setOrigin(0);
        hit.setInteractive(clipToViewport(new Phaser.Geom.Rectangle(0, 0, cw, hitH), scrollView));
        hit.on('pointerup', (ptr: Phaser.Input.Pointer) => {
          if (fresh() || scroll.hasDragged) return;
          if (ptr.y < SCROLL_TOP) return;
          this.hideCharSelectOverlay();
          if (this.selectedCharFilter !== char.id) {
            this.selectedCharFilter = char.id;
            this.loadLeaderboard();
          }
        });
        box.add(hit);
      });
      y += Math.ceil(list.length / COLS) * rowH + 4;
    }

    // 아래 여백 — 맨 끝 줄이 바닥 흐림에 덮이지 않게
    const contentH = y + 32 - SCROLL_TOP;
    const maxScroll = Math.max(0, contentH - viewH);

    // 더 있다는 표시 — 바닥 흐림 · 오른쪽 스크롤 막대
    let thumb: Phaser.GameObjects.Rectangle | null = null;
    const trackH = viewH - 12;
    if (maxScroll > 0) {
      const fade = keep(this.add.graphics().setDepth(DEPTH + 2));
      fade.fillGradientStyle(SHEET.bg, SHEET.bg, SHEET.bg, SHEET.bg, 0, 0, 1, 1).fillRect(0, H - 32, W, 32);
      keep(this.add.rectangle(W - 5, SCROLL_TOP + 4, 3, trackH, 0xffffff, 0.12).setOrigin(0.5, 0).setDepth(DEPTH + 3));
      thumb = keep(this.add.rectangle(W - 5, SCROLL_TOP + 4, 3, Math.max(30, trackH * viewH / contentH), 0xffffff, 0.55)
        .setOrigin(0.5, 0).setDepth(DEPTH + 3));
    }
    const scrollTo = (v: number) => {
      scroll.y = Phaser.Math.Clamp(v, 0, maxScroll);
      box.y = -scroll.y;
      if (thumb) thumb.y = SCROLL_TOP + 4 + (trackH - thumb.height) * (scroll.y / maxScroll);
    };

    // 씬 레벨 드래그 핸들러 (스크롤)
    const onDown = (ptr: Phaser.Input.Pointer) => {
      if (ptr.y < SCROLL_TOP) return;
      scroll.startY = ptr.y;
      scroll.startScrollY = scroll.y;
      scroll.active = true;
      scroll.hasDragged = false;
    };
    const onMove = (ptr: Phaser.Input.Pointer) => {
      if (!scroll.active || !ptr.isDown) return;
      const delta = scroll.startY - ptr.y;
      if (Math.abs(delta) > 6) scroll.hasDragged = true;
      scrollTo(scroll.startScrollY + delta);
    };
    const onUp = () => {
      scroll.active = false;
      scroll.hasDragged = false;
    };

    this.input.on('pointerdown', onDown);
    this.input.on('pointermove', onMove);
    this.input.on('pointerup', onUp);

    this.overlayCleanup = () => {
      this.input.off('pointerdown', onDown);
      this.input.off('pointermove', onMove);
      this.input.off('pointerup', onUp);
    };
  }

  /** 캐릭터 선택 시트 닫기 */
  private hideCharSelectOverlay() {
    this.overlayCleanup?.();
    this.overlayCleanup = undefined;
    this.charOverlayObjects.forEach(o => o.destroy());
    this.charOverlayObjects = [];
    this.restoreBehindSheet();
    this.updateCharFilterRow();
  }

  /** 시트를 열 때 카메라에서 뺀 뒤 화면을 되돌린다 (그사이 부서진 것에는 아무 일도 없다) */
  private restoreBehindSheet() {
    const id = this.cameras.main.id;
    for (const o of this.behindSheet) o.cameraFilter &= ~id;
    this.behindSheet = [];
  }

  /** 클라이언트 기준 현재 'YYYY-MM' */
  private getClientCurrentYM(): string {
    const now = new Date();
    const y = now.getUTCFullYear();
    const m = String(now.getUTCMonth() + 1).padStart(2, '0');
    return `${y}-${m}`;
  }

  /** 시즌 탐색 (delta: -1 = 이전달, +1 = 다음달) */
  private navigateSeason(delta: number) {
    const currentYM = this.getClientCurrentYM();
    const viewingYM = this.viewingYearMonth ?? currentYM;
    const [y, m] = viewingYM.split('-').map(Number) as [number, number];
    const date = new Date(Date.UTC(y, m - 1 + delta, 1));
    const newYM = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;

    if (newYM < '2026-01' || newYM > currentYM) return;

    this.viewingYearMonth = newYM === currentYM ? null : newYM;

    // 난이도 전환 시와 동일하게 캐릭터 필터 유지하고 리로드
    this.selectedCharFilter = null;
    this.charFilterObjects.forEach(o => o.destroy());
    this.charFilterObjects = [];

    this.loadLeaderboard();
  }

  /** 화살표 버튼 활성/비활성 색상 갱신 */
  private updateArrowStates() {
    const currentYM = this.getClientCurrentYM();
    const viewingYM = this.viewingYearMonth ?? currentYM;

    if (this.leftArrowBtn) {
      const canGoBack = viewingYM > '2026-01';
      this.leftArrowBtn.setColor(canGoBack ? T.fgCss : 'rgba(232,228,214,0.22)');
    }
    if (this.rightArrowBtn) {
      const canGoForward = viewingYM < currentYM;
      this.rightArrowBtn.setColor(canGoForward ? T.fgCss : 'rgba(232,228,214,0.22)');
    }
  }

  /** 이번 달 말일까지 남은 일수 */
  private calcDaysUntilMonthEnd(): number {
    const now = new Date();
    const lastDay = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    const diff = lastDay.getTime() - now.getTime();
    return Math.max(0, Math.ceil(diff / (1000 * 60 * 60 * 24)));
  }

  /** 보상수령 버튼을 다시 칠한다(네모 칸 · 1px 테). onClick 이 있을 때만 눌린다 */
  private paintRewardButton(fill: number, stroke: number, label: string, color: string, onClick?: () => void) {
    if (!this.rewardBtnG || !this.rewardBtnHit || !this.rewardBtnLabel) return;
    const { x, y, w, h } = this.rewardBtnRect;
    this.rewardBtnG.clear()
      .fillStyle(fill).fillRect(x - w / 2, y - h / 2, w, h)
      .lineStyle(1, stroke).strokeRect(x - w / 2 + 0.5, y - h / 2 + 0.5, w - 1, h - 1);
    this.rewardBtnLabel.setText(label).setColor(color);
    this.rewardBtnHit.removeAllListeners();
    this.rewardBtnHit.disableInteractive();
    if (onClick) {
      this.rewardBtnHit.setInteractive({ useHandCursor: true });
      this.rewardBtnHit.on('pointerdown', onClick);
    }
  }

  /** 보상수령 버튼 상태 갱신 */
  private updateRewardUI() {
    // 흰 터미널 — 못 받음: 흐린 칸 / 받음: 크림 테 / 받을 수 있음: 노랑 반전 칸(재화 색)
    const OFF: [number, number, string] = [0x1b1b1a, 0x4a4844, T.dimCss];
    const DONE: [number, number, string] = [0x0f0f0f, T.fg, T.fgCss];
    const READY: [number, number, string] = [GOLD.int, GOLD.int, '#141210'];

    // 과거 시즌 조회 중이면 보상 버튼 비활성
    if (this.viewingYearMonth !== null) {
      this.paintRewardButton(0x141414, 0x3a3936, '현재 시즌만', 'rgba(232,228,214,0.45)');
      return;
    }

    const reward = this.prevSeasonReward;
    const charMode = this.selectedCharFilter !== null;

    if (!reward || reward.rank === null || reward.skorAwarded === 0) {
      // 비활성: 기록 없음 또는 100위 밖
      this.paintRewardButton(OFF[0], OFF[1], charMode ? '보상없음' : '보상수령', OFF[2]);
    } else if (reward.alreadyClaimed) {
      // 비활성: 수령 완료
      this.paintRewardButton(DONE[0], DONE[1], '수령완료', DONE[2]);
    } else {
      // 활성: 수령 가능
      this.paintRewardButton(READY[0], READY[1], charMode ? '캐릭터 보상' : '보상수령', READY[2],
        () => (charMode ? this.handleClaimCharReward() : this.handleClaimReward()));
    }
  }

  /** 보상받기 버튼 클릭 처리 */
  private async handleClaimReward() {
    if (!this.rewardBtnHit || !this.rewardBtnLabel) return;

    // 처리 중 표시 (중복 클릭 방지)
    this.rewardBtnHit.disableInteractive();
    this.rewardBtnLabel.setText('처리중...').setColor('#aaaaaa');

    try {
      const result = await claimSeasonReward(this.selectedDifficulty);

      if (result.success && (result.skorAwarded ?? 0) > 0) {
        if (this.prevSeasonReward) {
          this.prevSeasonReward = { ...this.prevSeasonReward, alreadyClaimed: true };
        }
        this.updateRewardUI();

        // 획득 플래시 연출
        const flashText = this.add.text(
          this.scale.width / 2, this.scale.height / 2 - 60,
          `+${result.skorAwarded} SKOR 획득!`, {
            fontSize: '24px',
            color: '#ffcc00',
            fontStyle: 'bold',
            stroke: '#000',
            strokeThickness: 5,
          }
        ).setOrigin(0.5);

        this.tweens.add({
          targets: flashText,
          alpha: { from: 1, to: 0 },
          y: flashText.y - 40,
          duration: 1500,
          ease: 'Cubic.easeOut',
          onComplete: () => flashText.destroy(),
        });
      } else {
        if (this.prevSeasonReward && result.alreadyClaimed) {
          this.prevSeasonReward = { ...this.prevSeasonReward, alreadyClaimed: true };
        }
        this.updateRewardUI();
      }
    } catch {
      // 실패 시 원래 상태로 복구
      this.updateRewardUI();
    }
  }

  /** 캐릭터 보상 버튼 클릭 처리 */
  private async handleClaimCharReward() {
    if (!this.rewardBtnHit || !this.rewardBtnLabel || !this.selectedCharFilter) return;

    this.rewardBtnHit.disableInteractive();
    this.rewardBtnLabel.setText('처리중...').setColor('#aaaaaa');

    try {
      const result = await claimCharacterReward(this.selectedCharFilter);

      if (result.success && (result.skorAwarded ?? 0) > 0) {
        if (this.prevSeasonReward) {
          this.prevSeasonReward = { ...this.prevSeasonReward, alreadyClaimed: true };
        }
        this.updateRewardUI();

        const flashText = this.add.text(
          this.scale.width / 2, this.scale.height / 2 - 60,
          `+${result.skorAwarded} SKOR 획득!`, {
            fontSize: '24px',
            color: '#ffcc00',
            fontStyle: 'bold',
            stroke: '#000',
            strokeThickness: 5,
          }
        ).setOrigin(0.5);

        this.tweens.add({
          targets: flashText,
          alpha: { from: 1, to: 0 },
          y: flashText.y - 40,
          duration: 1500,
          ease: 'Cubic.easeOut',
          onComplete: () => flashText.destroy(),
        });
      } else {
        if (this.prevSeasonReward && result.alreadyClaimed) {
          this.prevSeasonReward = { ...this.prevSeasonReward, alreadyClaimed: true };
        }
        this.updateRewardUI();
      }
    } catch {
      this.updateRewardUI();
    }
  }

  /** 뒤로 — 왼쪽 위 「← 뒤로」 흰 테 칸 (릴리즈 노트 · 수집과 같다) */
  private createBackButton(x: number, y: number) {
    const box = this.add.container(x, y);
    box.add(this.add.rectangle(0, 0, 68, 26, 0x0a0a0a, 0.85).setStrokeStyle(1, T.fg));
    box.add(this.add.text(0, 0, '← 뒤로', { fontSize: '13px', color: T.fgCss, fontStyle: 'bold' }).setOrigin(0.5));
    wireButton(this, box, 68, 26, () => {
      this.sound.stopAll();
      this.scene.start('ModeSelectScene');
    });
  }
}
