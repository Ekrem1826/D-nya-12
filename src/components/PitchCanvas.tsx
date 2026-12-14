import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import {
  Team,
  TacticalFormation,
  SubstituteOption,
  ActiveAbilityId,
  getRolesForTeamSize,
  getFormationsForTeamSize,
  getBenchSubOptionsForTeamSize,
  resolveMatchTeamKits,
  getFictionalPlayerName,
  getPlayerEffectiveStats,
  getStaminaPowerMultiplier,
  PITCH_LEFT,
  PITCH_RIGHT,
  PITCH_TOP,
  PITCH_BOTTOM,
  CENTER_X,
  CENTER_Y,
  GOAL_LEFT,
  GOAL_RIGHT,
  PASS_CONTACT_RADIUS,
  PASS_MAX_DISTANCE,
  MAX_PULL_DISTANCE,
  SHOT_CLOCK_SECONDS,
  MATCH_DURATION_SECONDS,
  EXTRA_TIME_SECONDS,
  PHYSICS_DT,
  MAX_SUBSTEPS,
} from '../game/constants';
import {
  Disk,
  TurnMode,
  ShotTrackingContext,
  PenaltyBoxViolatorMove,
  resetDisks,
  setupPenaltyKickDisks,
  physicsStep,
  areDisksMoving,
  calculateShotPower,
  calculateTrajectoryForecast,
  predictBallImpactDirection,
  findValidPassTarget,
  checkPassSuccess,
  findClosestPlayerToBall,
  canPlayerControlBall,
  isBallNearWallOrCorner,
  nudgeStuckWallBall,
  saveOutfieldSafePositions,
  collectPenaltyBoxViolators,
  formatFootballMatchMinute,
  checkMatchEnd,
} from '../game/rules';
import { computeAIDecision } from '../game/autotest';
import { sound } from '../game/sound';
import { haptics } from '../game/haptics';
import {
  GameSettings,
  MatchDurationMinutesOption,
  loadSettings,
  saveSettings,
} from '../game/settings';
import { STRINGS } from '../strings';
import { PauseModal } from './PauseModal';
import { SubstitutionModal, PlayerMatchSlot } from './SubstitutionModal';
import { MatchSummaryModal, MatchStats, GoalRecord } from './MatchSummaryModal';
import { Pitch3DScene, AimVisualState } from './Pitch3DScene';
import { TeamFlag } from './TeamFlag';
import {
  Volume2,
  VolumeX,
  Pause,
  Camera,
  Users,
  Target,
  HelpCircle,
  FastForward,
  X,
} from 'lucide-react';

export type { GoalRecord, MatchStats };

interface PitchCanvasProps {
  myTeam: Team;
  oppTeam: Team;
  myFormation: TacticalFormation;
  oppFormation: TacticalFormation;
  roundLabel: string;
  isGroupStage?: boolean;
  passMode?: boolean;
  showTrajectory?: boolean;
  difficulty?: number; // 0: Kolay, 1: Normal, 2: Zor
  playersPerTeam?: 5 | 6 | 7 | 8;
  matchDurationMinutes?: MatchDurationMinutesOption;
  isTwoPlayer?: boolean;
  isFreeKickMode?: boolean;
  onMatchEnd: (
    myScore: number,
    oppScore: number,
    stats?: MatchStats,
    penaltyScore?: [number, number]
  ) => void;
  onForfeit: () => void;
  onChangeFormation?: (newFormationIndex: number) => void;
}

type MatchPhase =
  | 'aim'
  | 'move'
  | 'bot_thinking'
  | 'bot_aiming'
  | 'goal_pause'
  | 'halftime_pause'
  | 'extratime_pause'
  | 'penalty_aim'
  | 'penalty_move'
  | 'penalty_result'
  | 'summary'
  | 'ended';

interface ReplaySnapshot {
  disks: Disk[];
}

interface PenaltyLockedShot {
  aimDirX: number;
  aimDirY: number;
  pullDist: number;
  spin: number;
}

interface PenaltyShootoutState {
  active: boolean;
  round: number;
  kickingTeam: 0 | 1;
  myPenScore: number;
  oppPenScore: number;
  historyA: ('goal' | 'miss')[];
  historyB: ('goal' | 'miss')[];
  lastResultText: string;
  stage: 'shooter_aim' | 'keeper_choice' | 'moving';
  lockedShot?: PenaltyLockedShot | null;
}

function createInitialSlots(teamId: number, teamSize: number): PlayerMatchSlot[] {
  const roles = getRolesForTeamSize(teamSize);
  return roles.map((r, idx) => ({
    name: getFictionalPlayerName(teamId, idx),
    number: r.number,
    shortName: r.shortName,
    roleTitle: r.name,
    stamina: 100,
    goals: 0,
    passes: 0,
    saves: 0,
  }));
}

/**
 * Clamps any drag aim direction during penalty kicks so the ball is always launched
 * toward the top goal mouth area and can never be accidentally shot backward.
 */
function clampPenaltyAimDirection(
  rawDirX: number,
  rawDirY: number,
  ballX: number,
  ballY: number
): { aimDirX: number; aimDirY: number } {
  const safeDy = rawDirY > -0.2 ? -Math.max(0.55, Math.abs(rawDirY)) : rawDirY;
  const distToGoalLine = Math.max(40, ballY - PITCH_TOP);
  const t = distToGoalLine / Math.max(0.25, -safeDy);
  const projectedGoalX = ballX + rawDirX * t;
  const clampedGoalX = Math.max(GOAL_LEFT - 14, Math.min(GOAL_RIGHT + 14, projectedGoalX));
  const dx = clampedGoalX - ballX;
  const dy = PITCH_TOP - ballY;
  const len = Math.hypot(dx, dy) || 1;
  return {
    aimDirX: dx / len,
    aimDirY: dy / len,
  };
}

interface FreeKickScenario {
  ballX: number;
  ballY: number;
  wallCount: 2 | 3;
  targetX: number;
  targetZHeight: number;
  label: string;
}

const FREE_KICK_HIGHSCORE_KEY = 'fiske_futbol_freekick_highscore_v1';

const FREE_KICK_SCENARIOS: FreeKickScenario[] = [
  { ballX: CENTER_X, ballY: PITCH_TOP + 175, wallCount: 2, targetX: GOAL_RIGHT - 22, targetZHeight: 23, label: 'Ceza Yayından Sağ 90' },
  { ballX: CENTER_X - 95, ballY: PITCH_TOP + 185, wallCount: 2, targetX: GOAL_LEFT + 22, targetZHeight: 23, label: 'Sol İç Koridor Yakın 90' },
  { ballX: CENTER_X + 95, ballY: PITCH_TOP + 185, wallCount: 2, targetX: GOAL_RIGHT - 22, targetZHeight: 14, label: 'Sağ İç Koridor Alt Köşe' },
  { ballX: CENTER_X - 45, ballY: PITCH_TOP + 220, wallCount: 3, targetX: GOAL_RIGHT - 20, targetZHeight: 24, label: 'Uzak Mesafe Ters 90' },
  { ballX: CENTER_X + 50, ballY: PITCH_TOP + 215, wallCount: 3, targetX: GOAL_LEFT + 20, targetZHeight: 24, label: 'Sağ Çaprazdan Sol 90' },
  { ballX: CENTER_X - 130, ballY: PITCH_TOP + 165, wallCount: 2, targetX: GOAL_RIGHT - 22, targetZHeight: 22, label: 'Sol Kanat Kavisli Köşe' },
  { ballX: CENTER_X + 130, ballY: PITCH_TOP + 165, wallCount: 2, targetX: GOAL_LEFT + 22, targetZHeight: 22, label: 'Sağ Kanat Falsolu Köşe' },
  { ballX: CENTER_X, ballY: PITCH_TOP + 245, wallCount: 3, targetX: GOAL_LEFT + 21, targetZHeight: 24, label: '30 Metre Merkez Sol 90' },
  { ballX: CENTER_X - 75, ballY: PITCH_TOP + 210, wallCount: 3, targetX: GOAL_LEFT + 20, targetZHeight: 14, label: 'Baraj Yanından Alt Köşe' },
  { ballX: CENTER_X, ballY: PITCH_TOP + 195, wallCount: 3, targetX: GOAL_RIGHT - 19, targetZHeight: 25, label: 'Final Atışı: Tam 90!' },
];

export const PitchCanvas: React.FC<PitchCanvasProps> = ({
  myTeam,
  oppTeam,
  myFormation,
  oppFormation,
  roundLabel,
  isGroupStage = false,
  passMode = true,
  showTrajectory = true,
  difficulty = 1,
  playersPerTeam,
  matchDurationMinutes,
  isTwoPlayer = false,
  isFreeKickMode = false,
  onMatchEnd,
  onForfeit,
  onChangeFormation,
}) => {
  const mount3DRef = useRef<HTMLDivElement | null>(null);
  const scene3DRef = useRef<Pitch3DScene | null>(null);

  const [settings, setSettings] = useState<GameSettings>(() => loadSettings());
  const teamSize = (playersPerTeam ?? settings.playersPerTeam ?? 8) as 5 | 6 | 7 | 8;
  const teamSizeRef = useRef<5 | 6 | 7 | 8>(teamSize);
  teamSizeRef.current = teamSize;

  const activeDurationMinutes = (matchDurationMinutes ??
    settings.matchDurationMinutes ??
    3) as MatchDurationMinutesOption;
  const totalMatchSeconds = activeDurationMinutes * 60;
  const totalMatchSecondsRef = useRef<number>(totalMatchSeconds);
  totalMatchSecondsRef.current = totalMatchSeconds;
  const extraTimeSeconds = Math.max(30, Math.round(totalMatchSeconds * 0.25));
  const extraTimeSecondsRef = useRef<number>(extraTimeSeconds);
  extraTimeSecondsRef.current = extraTimeSeconds;

  const isTwoPlayerRef = useRef<boolean>(isTwoPlayer);
  isTwoPlayerRef.current = isTwoPlayer;
  const isFreeKickModeRef = useRef<boolean>(isFreeKickMode);
  isFreeKickModeRef.current = isFreeKickMode;

  const resolvedKits = useMemo(() => resolveMatchTeamKits(myTeam, oppTeam), [myTeam, oppTeam]);
  const teamFormations = useMemo(() => getFormationsForTeamSize(teamSize), [teamSize]);
  const benchSubOptions = useMemo(() => getBenchSubOptionsForTeamSize(teamSize), [teamSize]);

  const [score, setScore] = useState<[number, number]>([0, 0]);
  const [turn, setTurn] = useState<0 | 1>(0);
  const [turnTimeLeft, setTurnTimeLeft] = useState<number>(SHOT_CLOCK_SECONDS);
  const [matchTimeLeft, setMatchTimeLeft] = useState<number>(totalMatchSeconds);
  const [goalBanner, setGoalBanner] = useState<{
    teamName: string;
    teamFlag: string;
    color: string;
    scorerName: string;
    jerseyNumber: number;
    minute: string;
    stage: 'replay' | 'celebration';
  } | null>(null);
  const [passBanner, setPassBanner] = useState<string | null>(null);
  const [extraTimeBanner, setExtraTimeBanner] = useState<boolean>(false);
  const [isExtraTime, setIsExtraTime] = useState<boolean>(false);
  const [showHalftimeModal, setShowHalftimeModal] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string>(
    'Oyuncu seçin veya sürükleyip nişan alın'
  );
  const [selectedPlayerIdx, setSelectedPlayerIdx] = useState<number>(teamSize - 1);
  const [currentFormation, setCurrentFormation] = useState<TacticalFormation>(() => {
    const forms = getFormationsForTeamSize(teamSize);
    return forms.find((f) => f.id === myFormation.id) || forms[0];
  });
  const [currentOppFormation, setCurrentOppFormation] = useState<TacticalFormation>(() => {
    const forms = getFormationsForTeamSize(teamSize);
    return forms.find((f) => f.id === oppFormation.id) || forms[0];
  });
  const [pendingFormation, setPendingFormation] = useState<TacticalFormation | null>(null);
  const [pendingOppFormation, setPendingOppFormation] = useState<TacticalFormation | null>(null);
  const pendingFormationRef = useRef<TacticalFormation | null>(null);
  const pendingOppFormationRef = useRef<TacticalFormation | null>(null);

  const [showTacticsModal, setShowTacticsModal] = useState<boolean>(false);
  const [showSubModal, setShowSubModal] = useState<boolean>(false);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [showTutorialModal, setShowTutorialModal] = useState<boolean>(() => {
    const s = loadSettings();
    const isAuto =
      typeof window !== 'undefined' && window.location.search.includes('autostart=1');
    return !s.tutorialSeen && !isAuto && !isFreeKickMode;
  });
  const [showMiniRingLegend, setShowMiniRingLegend] = useState<boolean>(
    () => !loadSettings().tutorialSeen && !isFreeKickMode
  );
  const [summaryData, setSummaryData] = useState<{
    myScore: number;
    oppScore: number;
    stats: MatchStats;
    penaltyScore?: [number, number];
  } | null>(null);

  // "🎯 Frikik & Hedef" (10-Shot Free Kick Training Mode) State
  const [freeKickShotIdx, setFreeKickShotIdx] = useState<number>(0); // 0..9
  const [freeKickScore, setFreeKickScore] = useState<number>(0);
  const [freeKickStreak, setFreeKickStreak] = useState<number>(0);
  const [freeKickGoals, setFreeKickGoals] = useState<number>(0);
  const [freeKickTargetHits, setFreeKickTargetHits] = useState<number>(0);
  const [freeKickCurve, setFreeKickCurve] = useState<'left' | 'straight' | 'right'>('straight');
  const [freeKickHighScore, setFreeKickHighScore] = useState<number>(() => {
    try {
      const saved = localStorage.getItem(FREE_KICK_HIGHSCORE_KEY);
      const parsed = saved ? parseInt(saved, 10) : 0;
      return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    } catch {
      return 0;
    }
  });
  const [freeKickNewRecord, setFreeKickNewRecord] = useState<boolean>(false);
  const [freeKickSummaryOpen, setFreeKickSummaryOpen] = useState<boolean>(false);

  const freeKickShotIdxRef = useRef<number>(0);
  freeKickShotIdxRef.current = freeKickShotIdx;
  const freeKickScoreRef = useRef<number>(0);
  freeKickScoreRef.current = freeKickScore;
  const freeKickStreakRef = useRef<number>(0);
  freeKickStreakRef.current = freeKickStreak;
  const freeKickGoalsRef = useRef<number>(0);
  freeKickGoalsRef.current = freeKickGoals;
  const freeKickTargetHitsRef = useRef<number>(0);
  freeKickTargetHitsRef.current = freeKickTargetHits;
  const freeKickCurveRef = useRef<'left' | 'straight' | 'right'>('straight');
  freeKickCurveRef.current = freeKickCurve;
  const freeKickHighScoreRef = useRef<number>(freeKickHighScore);
  freeKickHighScoreRef.current = freeKickHighScore;
  const freeKickAttemptMetaRef = useRef<{
    postHit: boolean;
    targetHit: boolean;
    moveElapsed: number;
    resolving: boolean;
  }>({
    postHit: false,
    targetHit: false,
    moveElapsed: 0,
    resolving: false,
  });

  // Player slots state (fictional names, stamina, individual stats, substitutions)
  const [mySlots, setMySlots] = useState<PlayerMatchSlot[]>(() =>
    createInitialSlots(myTeam.id, teamSize)
  );
  const [oppSlots, setOppSlots] = useState<PlayerMatchSlot[]>(() =>
    createInitialSlots(oppTeam.id, teamSize)
  );
  const mySlotsRef = useRef<PlayerMatchSlot[]>(mySlots);
  const oppSlotsRef = useRef<PlayerMatchSlot[]>(oppSlots);
  mySlotsRef.current = mySlots;
  oppSlotsRef.current = oppSlots;

  // Equal substitution states for both Team 0 and Team 1 (for 2-Player mode & Hard AI)
  const [subsRemaining, setSubsRemaining] = useState<number>(3);
  const [usedSubIds, setUsedSubIds] = useState<number[]>([]);
  const [subsRemainingB, setSubsRemainingB] = useState<number>(3);
  const [usedSubIdsB, setUsedSubIdsB] = useState<number[]>([]);
  const subsRemainingBRef = useRef<number>(subsRemainingB);
  subsRemainingBRef.current = subsRemainingB;
  const usedSubIdsBRef = useRef<number[]>(usedSubIdsB);
  usedSubIdsBRef.current = usedSubIdsB;
  const [subOutSlotIdx, setSubOutSlotIdx] = useState<number>(Math.max(1, teamSize - 2));

  // Refs to avoid per-frame React re-renders for match & shot clock timers
  const lastDisplayedMatchTimeRef = useRef<number>(totalMatchSeconds);
  const lastDisplayedTurnTimeRef = useRef<number>(SHOT_CLOCK_SECONDS);

  // Once-Per-Match Active Abilities (C.9 — super_shot & curved_pass only; goalkeeper has no ability)
  const [usedAbilities, setUsedAbilities] = useState<
    Record<0 | 1, Record<ActiveAbilityId, boolean>>
  >({
    0: { super_shot: false, curved_pass: false },
    1: { super_shot: false, curved_pass: false },
  });
  const [armedAbility, setArmedAbility] = useState<ActiveAbilityId | null>(null);

  const usedAbilitiesRef = useRef(usedAbilities);
  usedAbilitiesRef.current = usedAbilities;
  const armedAbilityRef = useRef<ActiveAbilityId | null>(armedAbility);
  armedAbilityRef.current = armedAbility;

  // 3D Physics Penalty Shootout State
  const [penaltyState, setPenaltyState] = useState<PenaltyShootoutState | null>(null);
  const penaltyStateRef = useRef<PenaltyShootoutState | null>(null);
  penaltyStateRef.current = penaltyState;

  const isPausedRef = useRef(false);
  isPausedRef.current =
    isPaused ||
    showTutorialModal ||
    showSubModal ||
    showTacticsModal ||
    showHalftimeModal ||
    freeKickSummaryOpen;

  // Screen Wake Lock API: Prevent screen dimming/sleep during active match on Android/mobile WebView
  useEffect(() => {
    let wakeLockSentinel: { release: () => Promise<void> } | null = null;
    let isMounted = true;

    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (isMounted && nav.wakeLock && document.visibilityState === 'visible') {
          wakeLockSentinel = await nav.wakeLock.request('screen');
        }
      } catch {
        // Silently ignore wakeLock permission or unsupported browser errors
      }
    };

    requestWakeLock();

    const handleVis = () => {
      if (document.visibilityState === 'visible') {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVis);

    return () => {
      isMounted = false;
      document.removeEventListener('visibilitychange', handleVis);
      if (wakeLockSentinel) {
        wakeLockSentinel.release().catch(() => {});
        wakeLockSentinel = null;
      }
    };
  }, []);

  // Android / Browser Hardware Back Button (popstate) Modal Stack & Pause Protection
  const modalStackStateRef = useRef({
    showTutorialModal,
    showSubModal,
    showTacticsModal,
    isPaused,
  });
  modalStackStateRef.current = {
    showTutorialModal,
    showSubModal,
    showTacticsModal,
    isPaused,
  };

  useEffect(() => {
    try {
      window.history.pushState({ fiskeMatchGuard: true }, '');
    } catch {
      // Ignore history API errors in sandboxed iframes
    }

    const handlePopState = () => {
      const st = modalStackStateRef.current;
      if (st.showTutorialModal) {
        setShowTutorialModal(false);
      } else if (st.showSubModal) {
        setShowSubModal(false);
      } else if (st.showTacticsModal) {
        setShowTacticsModal(false);
      } else if (st.isPaused) {
        setIsPaused(false);
      } else {
        setIsPaused(true);
      }

      try {
        window.history.pushState({ fiskeMatchGuard: true }, '');
      } catch {
        // Ignore history API errors
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => {
      window.removeEventListener('popstate', handlePopState);
    };
  }, []);

  // Refs for runtime state so the main physics loop useEffect never restarts mid-match
  const selectedPlayerIdxRef = useRef<number>(selectedPlayerIdx);
  selectedPlayerIdxRef.current = selectedPlayerIdx;
  const userManuallySelectedRef = useRef<boolean>(false);

  const currentFormationRef = useRef<TacticalFormation>(currentFormation);
  currentFormationRef.current = currentFormation;
  const oppFormationRef = useRef<TacticalFormation>(currentOppFormation);
  oppFormationRef.current = currentOppFormation;
  const passModeRef = useRef<boolean>(passMode);
  passModeRef.current = passMode;
  const showTrajectoryRef = useRef<boolean>(showTrajectory);
  showTrajectoryRef.current = showTrajectory;
  const difficultyRef = useRef<number>(difficulty);
  difficultyRef.current = difficulty;
  const isGroupStageRef = useRef<boolean>(isGroupStage);
  isGroupStageRef.current = isGroupStage;
  const isExtraTimeRef = useRef<boolean>(isExtraTime);
  isExtraTimeRef.current = isExtraTime;
  const settingsRef = useRef<GameSettings>(settings);
  settingsRef.current = settings;

  const updateSelectedPlayer = useCallback((idx: number, manual: boolean) => {
    const safeIdx = Math.max(0, Math.min(teamSizeRef.current - 1, idx));
    userManuallySelectedRef.current = manual;
    selectedPlayerIdxRef.current = safeIdx;
    setSelectedPlayerIdx(safeIdx);
  }, []);

  // Replay circular buffer for 3.0s Slow-Motion Goal Replay (180 frames at 60fps)
  const replayBufferRef = useRef<ReplaySnapshot[]>([]);
  const goalReplayFramesRef = useRef<ReplaySnapshot[]>([]);
  const goalScorerDiskIdxRef = useRef<number | null>(null);

  // Pinch-zoom gesture state
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartZoomRef = useRef<number>(1.0);
  const [zoomIndicator, setZoomIndicator] = useState<number | null>(null);
  const [dragCancelUi, setDragCancelUi] = useState<{
    active: boolean;
    inCancelZone: boolean;
  }>({ active: false, inCancelZone: false });

  useEffect(() => {
    const forms = getFormationsForTeamSize(teamSize);
    const matched = forms.find((f) => f.id === myFormation.id) || forms[0];
    setCurrentFormation(matched);
    currentFormationRef.current = matched;
    const oppMatched = forms.find((f) => f.id === oppFormation.id) || forms[0];
    setCurrentOppFormation(oppMatched);
    oppFormationRef.current = oppMatched;
  }, [myFormation, oppFormation, teamSize]);

  const handleUpdateSettings = useCallback((partial: Partial<GameSettings>) => {
    const updated = saveSettings(partial);
    setSettings(updated);
    sound.isMuted = !updated.soundEnabled;
    sound.isMusicMuted = !updated.musicEnabled;
    if (updated.musicEnabled) {
      sound.startAmbience();
    } else {
      sound.stopAmbience();
    }
  }, []);

  const cycleCameraMode = useCallback(() => {
    const order: GameSettings['cameraMode'][] = [
      'tactical',
      'broadcast',
      'follow',
      'action',
      'topdown',
      'turntable',
    ];
    const nextIdx = (order.indexOf(settings.cameraMode) + 1) % order.length;
    const nextMode = order[nextIdx];
    handleUpdateSettings({ cameraMode: nextMode });
    const labelMap: Record<GameSettings['cameraMode'], string> = {
      tactical: '🎥 Kamera: Taktik (Tam Saha)',
      broadcast: '🎥 Kamera: TV Yayın Açısı',
      follow: '🎥 Kamera: Top Takibi',
      action: '🎥 Kamera: Yakın Aksiyon',
      topdown: '🎥 Kamera: Kuşbakışı (2B Taktik)',
      turntable: '🎥 Kamera: Tur Dönüşü (2 Kişilik 180°)',
    };
    setPassBanner(labelMap[nextMode]);
    setTimeout(() => setPassBanner(null), 1500);
  }, [settings.cameraMode, handleUpdateSettings]);

  const dismissTutorial = useCallback(() => {
    setShowTutorialModal(false);
    handleUpdateSettings({ tutorialSeen: true });
  }, [handleUpdateSettings]);

  const gameRef = useRef<{
    disks: Disk[];
    phase: MatchPhase;
    turn: 0 | 1;
    turnMode: TurnMode;
    passReceiverPlayerIndex: number | null;
    extraShotGrantedThisTurn: boolean;
    turnTimer: number;
    matchTimer: number;
    score: [number, number];
    isDragging: boolean;
    dragStartX: number;
    dragStartY: number;
    dragStartClientX: number;
    dragStartClientY: number;
    dragCurrentX: number;
    dragCurrentY: number;
    waitTimer: number;
    activeShotContext: ShotTrackingContext | null;
    shotResolved: boolean;
    lastScoringTeam: number | null; // 1 (Team 0 scored) or 2 (Team 1 scored)
    lastScorerDiskIdx: number;
    halftimeTriggered: boolean;
    extraTimeTriggered: boolean;
    closingDefenderIndices: number[];
    cameraShake: number;
    wallStuckTimer: number;
    wallStuckAnchorX: number;
    wallStuckAnchorY: number;
    gkStuckTimer: number;
    penaltyBotShotTimer: number;
    penaltyMoveElapsed: number;
    physicsAccumulator: number;
    replaySampleAccumulator: number;
    hitstopTimer: number;
    penaltyBoxReturnAnim: {
      active: boolean;
      elapsed: number;
      duration: number;
      moves: PenaltyBoxViolatorMove[];
    } | null;
    botDecision: ReturnType<typeof computeAIDecision> | null;
    stats: MatchStats;
  }>({
    disks: [],
    phase: 'aim',
    turn: 0,
    turnMode: 'FREE_CHOICE',
    passReceiverPlayerIndex: null,
    extraShotGrantedThisTurn: false,
    turnTimer: SHOT_CLOCK_SECONDS,
    matchTimer: totalMatchSeconds,
    score: [0, 0],
    isDragging: false,
    dragStartX: CENTER_X,
    dragStartY: CENTER_Y,
    dragStartClientX: 0,
    dragStartClientY: 0,
    dragCurrentX: CENTER_X,
    dragCurrentY: CENTER_Y,
    waitTimer: 0,
    activeShotContext: null,
    shotResolved: false,
    lastScoringTeam: null,
    lastScorerDiskIdx: teamSize - 1,
    halftimeTriggered: false,
    extraTimeTriggered: false,
    closingDefenderIndices: [],
    cameraShake: 0,
    wallStuckTimer: 0,
    wallStuckAnchorX: CENTER_X,
    wallStuckAnchorY: CENTER_Y,
    gkStuckTimer: 0,
    penaltyBotShotTimer: 0,
    penaltyMoveElapsed: 0,
    physicsAccumulator: 0,
    replaySampleAccumulator: 0,
    hitstopTimer: 0,
    penaltyBoxReturnAnim: null,
    botDecision: null,
    stats: {
      shotsA: 0,
      shotsB: 0,
      passesA: 0,
      passesB: 0,
      savesA: 0,
      savesB: 0,
      possessionA: 1,
      possessionB: 1,
      goalsList: [],
      mvpName: '',
      mvpTeamName: '',
      mvpReason: '',
    },
  });

  // Auto-select closest player to the ball for the active turn
  const selectClosestPlayer = useCallback(() => {
    const g = gameRef.current;
    const activeTeam = g.turn;
    const closest = findClosestPlayerToBall(g.disks, activeTeam);
    const idx = closest ? closest.playerIndex : teamSizeRef.current - 1;
    updateSelectedPlayer(idx, false);
    const slots = activeTeam === 0 ? mySlotsRef.current : oppSlotsRef.current;
    const slot = slots[idx];
    if (slot) {
      setStatusMessage(`🎯 En yakın oyuncu seçildi: ${slot.number} ${slot.name}`);
    }
    sound.playSelection();
    haptics.vibrateTap();
  }, [updateSelectedPlayer]);

  // Activate a Once-Per-Match Ability (C.9 — super_shot & curved_pass)
  const handleActivateAbility = useCallback(
    (abilityId: ActiveAbilityId) => {
      const g = gameRef.current;
      const activeTeam = g.turn;
      if (g.phase !== 'aim') return;
      if (activeTeam === 1 && !isTwoPlayerRef.current) return;
      if (usedAbilitiesRef.current[activeTeam][abilityId]) return;

      // Toggle or arm super_shot / curved_pass for this shot
      if (armedAbilityRef.current === abilityId) {
        setArmedAbility(null);
        armedAbilityRef.current = null;
        return;
      }

      setArmedAbility(abilityId);
      armedAbilityRef.current = abilityId;

      if (g.turnMode === 'FREE_CHOICE') {
        const targetLocalIdx =
          abilityId === 'super_shot'
            ? teamSizeRef.current - 1
            : Math.max(1, teamSizeRef.current - 2);
        updateSelectedPlayer(targetLocalIdx, true);
      }

      setPassBanner(
        abilityId === 'super_shot'
          ? `${STRINGS.abilities.activatedToast} 🚀 ${STRINGS.abilities.superShotName}`
          : `${STRINGS.abilities.activatedToast} 🌀 ${STRINGS.abilities.curvedPassName}`
      );
      setTimeout(() => setPassBanner(null), 2000);
      sound.playSelection();
      haptics.vibrateTap();
    },
    [updateSelectedPlayer]
  );

  const setupPositions = useCallback(
    (
      kickoffTeam: 0 | 1,
      reason:
        | 'MAC_BASLANGICI'
        | 'IKINCI_YARI_BASLANGICI'
        | 'GOL_SONRASI'
        | 'UZATMA_BASLANGICI'
        | 'KULLANICI_YENIDEN_BASLAT' = 'MAC_BASLANGICI'
    ) => {
      // Apply any queued mid-match formation changes at kickoff / halftime
      if (pendingFormationRef.current) {
        currentFormationRef.current = pendingFormationRef.current;
        setCurrentFormation(pendingFormationRef.current);
        pendingFormationRef.current = null;
        setPendingFormation(null);
      }
      if (pendingOppFormationRef.current) {
        oppFormationRef.current = pendingOppFormationRef.current;
        setCurrentOppFormation(pendingOppFormationRef.current);
        pendingOppFormationRef.current = null;
        setPendingOppFormation(null);
      }

      const tSize = teamSizeRef.current;
      const disks = resetDisks(
        currentFormationRef.current.positions,
        oppFormationRef.current.positions,
        tSize
      );
      const g = gameRef.current;
      console.info('[SANTRA TETİKLENDİ] Neden:', reason, {
        kickoffTeam: kickoffTeam === 0 ? myTeam.n : oppTeam.n,
        score: [...g.score],
      });

      g.disks = disks;
      g.turn = kickoffTeam;
      g.turnMode = 'FREE_CHOICE';
      g.passReceiverPlayerIndex = null;
      g.extraShotGrantedThisTurn = false;
      g.turnTimer = SHOT_CLOCK_SECONDS;
      g.isDragging = false;
      g.activeShotContext = null;
      g.shotResolved = false;
      g.closingDefenderIndices = [];
      g.wallStuckTimer = 0;
      g.wallStuckAnchorX = CENTER_X;
      g.wallStuckAnchorY = CENTER_Y;
      g.gkStuckTimer = 0;
      g.physicsAccumulator = 0;
      g.replaySampleAccumulator = 0;
      g.hitstopTimer = 0;
      g.penaltyBoxReturnAnim = null;
      g.botDecision = null;
      const isHumanTurn = kickoffTeam === 0 || isTwoPlayerRef.current;
      g.phase = isHumanTurn ? 'aim' : 'bot_thinking';
      g.waitTimer = isHumanTurn ? 0 : 0.55;
      replayBufferRef.current = [];

      setTurn(kickoffTeam);
      lastDisplayedTurnTimeRef.current = SHOT_CLOCK_SECONDS;
      setTurnTimeLeft(SHOT_CLOCK_SECONDS);
      const closest = findClosestPlayerToBall(disks, kickoffTeam);
      updateSelectedPlayer(closest ? closest.playerIndex : tSize - 1, false);

      if (isTwoPlayerRef.current) {
        setStatusMessage(
          kickoffTeam === 0 ? STRINGS.matchHud.twoPlayerTurn1 : STRINGS.matchHud.twoPlayerTurn2
        );
      } else {
        setStatusMessage(
          kickoffTeam === 0
            ? 'Sıra sizde! Sahadaki oyuncunuza dokunun veya çekip bırakarak vurun'
            : `${oppTeam.n} santra yapıyor...`
        );
      }
    },
    [myTeam.n, oppTeam.n, updateSelectedPlayer]
  );

  // Set up a specific Free Kick & Target attempt (0..9) with shooter, goalkeeper, 2-3 defender wall (baraj), and 3D target ring
  const setupFreeKickAttempt = useCallback(
    (shotIndex: number) => {
      const scenario = FREE_KICK_SCENARIOS[shotIndex % FREE_KICK_SCENARIOS.length];
      const tSize = teamSizeRef.current;
      const disks = resetDisks(
        currentFormationRef.current.positions,
        oppFormationRef.current.positions,
        tSize
      );

      const ball = disks[disks.length - 1];
      if (ball) {
        ball.x = scenario.ballX;
        ball.y = scenario.ballY;
        ball.vx = 0;
        ball.vy = 0;
        ball.z = 0;
        ball.vz = 0;
        ball.spin = 0;
      }

      // Park non-shooter Team 0 teammates neatly in own half so they never obstruct the free kick
      const shooterLocalIdx = tSize - 1;
      for (let i = 0; i < tSize; i++) {
        const d = disks[i];
        if (!d) continue;
        d.vx = 0;
        d.vy = 0;
        if (i === 0) {
          d.x = CENTER_X;
          d.y = PITCH_BOTTOM - 40;
        } else if (i === shooterLocalIdx) {
          // Place shooter slightly behind the ball along the ball-to-goal line
          const toGoalDx = CENTER_X - scenario.ballX;
          const toGoalDy = PITCH_TOP - scenario.ballY;
          const toGoalLen = Math.hypot(toGoalDx, toGoalDy) || 1;
          d.x = scenario.ballX - (toGoalDx / toGoalLen) * 34;
          d.y = scenario.ballY - (toGoalDy / toGoalLen) * 34;
        } else {
          d.x = PITCH_LEFT + 70 + i * 44;
          d.y = CENTER_Y + 110 + (i % 2) * 35;
        }
      }

      // Place Opponent Goalkeeper in Top Goal and 2-3 Opponent Defenders in a realistic defensive wall (baraj)
      const wallDx = CENTER_X - scenario.ballX;
      const wallDy = PITCH_TOP - scenario.ballY;
      const wallDist = Math.hypot(wallDx, wallDy) || 1;
      const dirX = wallDx / wallDist;
      const dirY = wallDy / wallDist;
      const perpX = -dirY;
      const perpY = dirX;
      const wallCenterX = scenario.ballX + dirX * 78;
      const wallCenterY = scenario.ballY + dirY * 78;

      for (let i = 0; i < tSize; i++) {
        const d = disks[tSize + i];
        if (!d) continue;
        d.vx = 0;
        d.vy = 0;
        if (i === 0) {
          // Opponent Goalkeeper patrols near center/opposite side of target ring
          d.x =
            scenario.targetX > CENTER_X
              ? CENTER_X - 10
              : scenario.targetX < CENTER_X
              ? CENTER_X + 10
              : CENTER_X;
          d.y = PITCH_TOP + 22;
        } else if (i <= scenario.wallCount) {
          // Wall defender (baraj)
          const wallSlot = i - 1 - (scenario.wallCount - 1) * 0.5;
          const spacing = d.r * 2.15;
          d.x = Math.max(
            PITCH_LEFT + d.r + 8,
            Math.min(PITCH_RIGHT - d.r - 8, wallCenterX + perpX * wallSlot * spacing)
          );
          d.y = Math.max(
            PITCH_TOP + 44,
            Math.min(CENTER_Y - 20, wallCenterY + perpY * wallSlot * spacing)
          );
        } else {
          // Park remaining opponent defenders behind midfield
          d.x = PITCH_LEFT + 70 + i * 44;
          d.y = CENTER_Y + 180;
        }
      }

      const g = gameRef.current;
      g.disks = disks;
      g.turn = 0;
      g.turnMode = 'FREE_CHOICE';
      g.passReceiverPlayerIndex = null;
      g.extraShotGrantedThisTurn = false;
      g.turnTimer = 25;
      g.isDragging = false;
      g.activeShotContext = null;
      g.shotResolved = false;
      g.closingDefenderIndices = [];
      g.physicsAccumulator = 0;
      g.hitstopTimer = 0;
      g.phase = 'aim';

      freeKickAttemptMetaRef.current = {
        postHit: false,
        targetHit: false,
        moveElapsed: 0,
        resolving: false,
      };

      setTurn(0);
      lastDisplayedTurnTimeRef.current = 25;
      setTurnTimeLeft(25);
      updateSelectedPlayer(shooterLocalIdx, true);
      setStatusMessage(
        `🎯 Atış ${shotIndex + 1}/10 (${scenario.label}) — Falso seçin ve parmağınızı çekip bırakarak hedefe vurun!`
      );
    },
    [updateSelectedPlayer]
  );

  // Start Second Half after 45' Halftime Break
  const handleStartSecondHalf = useCallback(() => {
    setShowHalftimeModal(false);
    setupPositions(1, 'IKINCI_YARI_BASLANGICI');
    sound.playWhistle(false);
    setPassBanner('⚽ 2. Yarı Başladı!');
    setTimeout(() => setPassBanner(null), 1600);
  }, [setupPositions]);

  // Launch a Penalty Kick (used by 1P direct release, 1P bot kick, and 2P after keeper dive choice)
  const executePenaltyKickLaunch = useCallback(
    (
      kickingTeam: 0 | 1,
      shot: PenaltyLockedShot,
      keeperDiveChoice?: 'left' | 'center' | 'right'
    ) => {
      const g = gameRef.current;
      const tSize = teamSizeRef.current;
      const shooterLocalIdx = tSize - 1;
      const shooterDisk = g.disks[kickingTeam * tSize + shooterLocalIdx];
      const ball = g.disks[g.disks.length - 1];
      const defendingTeam: 0 | 1 = kickingTeam === 0 ? 1 : 0;
      const defKeeper = g.disks[defendingTeam * tSize];
      if (!shooterDisk || !ball) return;

      const powerRatio = Math.max(0.25, Math.min(1, shot.pullDist / MAX_PULL_DISTANCE));
      const ballSpeed = 720 + powerRatio * 340;

      // Place shooter just behind ball with follow-through kick animation (never misses the ball!)
      shooterDisk.x = ball.x - shot.aimDirX * (shooterDisk.r + ball.r + 3);
      shooterDisk.y = ball.y - shot.aimDirY * (shooterDisk.r + ball.r + 3);
      shooterDisk.vx = shot.aimDirX * 150;
      shooterDisk.vy = shot.aimDirY * 150;
      shooterDisk.animState = 'kick';
      shooterDisk.animTimer = 0.45;

      // Launch ball directly toward the aimed goal target with corner spin & slight loft
      ball.vx = shot.aimDirX * ballSpeed;
      ball.vy = shot.aimDirY * ballSpeed;
      ball.vz = 95 + powerRatio * 90;
      ball.spin = shot.spin;

      // Goalkeeper dive reaction (either explicit choice in 2P / 1P quick button, or AI reaction)
      if (defKeeper) {
        let chosenDive: 'left' | 'center' | 'right' = keeperDiveChoice ?? 'center';
        if (!keeperDiveChoice && !isTwoPlayerRef.current && defendingTeam === 1) {
          // AI keeper dive logic: guesses direction with difficulty-based accuracy
          const activeDiff = settingsRef.current.difficulty ?? difficultyRef.current;
          const readChance = activeDiff === 0 ? 0.25 : activeDiff === 1 ? 0.38 : 0.5;
          const actualSide: 'left' | 'center' | 'right' =
            shot.aimDirX < -0.11 ? 'left' : shot.aimDirX > 0.11 ? 'right' : 'center';
          if (Math.random() < readChance) {
            chosenDive = actualSide;
          } else {
            const options: ('left' | 'center' | 'right')[] = ['left', 'center', 'right'];
            chosenDive = options[Math.floor(Math.random() * options.length)];
          }
        }

        if (chosenDive === 'left') {
          defKeeper.vx = -295;
          defKeeper.vy = 0;
          defKeeper.animState = 'dive_left';
          defKeeper.animTimer = 0.55;
        } else if (chosenDive === 'right') {
          defKeeper.vx = 295;
          defKeeper.vy = 0;
          defKeeper.animState = 'dive_right';
          defKeeper.animTimer = 0.55;
        } else {
          defKeeper.vx = 0;
          defKeeper.vy = 0;
          defKeeper.animState = 'save';
          defKeeper.animTimer = 0.55;
        }
      }

      g.activeShotContext = {
        shotTeam: kickingTeam,
        shooterPlayerId: shooterLocalIdx,
        shotType: 'shot',
        shooterWasInInteractionRadius: true,
        shooterTouchedBall: true,
        lastTouchTeam: kickingTeam,
        lastTouchPlayerId: shooterLocalIdx,
        ballStartX: ball.x,
        ballStartY: ball.y,
        aimDirX: shot.aimDirX,
        aimDirY: shot.aimDirY,
        extraShotAlreadyGranted: true,
        passDisabled: true,
        isPenaltyMode: true,
      };

      const pen = penaltyStateRef.current;
      if (pen) {
        const nextPen: PenaltyShootoutState = {
          ...pen,
          stage: 'moving',
          lockedShot: null,
        };
        penaltyStateRef.current = nextPen;
        setPenaltyState(nextPen);
      }

      sound.playKick(powerRatio);
      haptics.vibrateTap();
      g.penaltyMoveElapsed = 0;
      g.physicsAccumulator = 0;
      g.phase = 'penalty_move';
      setStatusMessage('⚽ Penaltı vuruşu yapıldı!');
    },
    []
  );

  // 2-Player (or 1-Player Keeper) Penalty Dive Selection Handler
  const handlePenaltyKeeperDiveChoice = useCallback(
    (diveDir: 'left' | 'center' | 'right') => {
      const g = gameRef.current;
      const pen = penaltyStateRef.current;
      if (!pen || g.phase !== 'penalty_aim') return;

      // In 2-Player mode when shooter has locked their shot: launch ball and dive keeper
      if (pen.stage === 'keeper_choice' && pen.lockedShot) {
        executePenaltyKickLaunch(pen.kickingTeam, pen.lockedShot, diveDir);
        return;
      }

      // In 1-Player mode when AI is about to shoot: move human keeper immediately toward chosen side
      if (!isTwoPlayerRef.current && pen.kickingTeam === 1) {
        const myKeeper = g.disks[0];
        if (myKeeper) {
          const targetX =
            diveDir === 'left'
              ? GOAL_LEFT + myKeeper.r + 16
              : diveDir === 'right'
              ? GOAL_RIGHT - myKeeper.r - 16
              : CENTER_X;
          myKeeper.x = targetX;
          myKeeper.y = PITCH_TOP + 24;
          myKeeper.animState =
            diveDir === 'left' ? 'dive_left' : diveDir === 'right' ? 'dive_right' : 'save';
          myKeeper.animTimer = 0.45;
          haptics.vibrateTap();
        }
      }
    },
    [executePenaltyKickLaunch]
  );

  // Equal Substitution Handler for both Team 0 and Team 1 (in 2P mode)
  const handleSubstitute = useCallback(
    (subOpt: SubstituteOption) => {
      const tSize = teamSizeRef.current;
      const activeTeam: 0 | 1 =
        isTwoPlayerRef.current && gameRef.current.turn === 1 ? 1 : 0;

      if (subOutSlotIdx <= 0 || subOutSlotIdx >= tSize) return;
      if (!subOpt.targetRoleIndices.includes(subOutSlotIdx)) return;

      if (activeTeam === 0) {
        if (subsRemaining <= 0 || usedSubIds.includes(subOpt.subId)) return;
        const outSlot = mySlotsRef.current[subOutSlotIdx];
        const benchName = getFictionalPlayerName(myTeam.id, 8 + subOpt.subId);
        setMySlots((prev) =>
          prev.map((slot, idx) =>
            idx === subOutSlotIdx
              ? {
                  ...slot,
                  name: benchName,
                  number: subOpt.number,
                  roleTitle: subOpt.roleLabel,
                  stamina: 100,
                  subbedIn: true,
                  statsBonus: { ...subOpt.statsBonus },
                }
              : slot
          )
        );
        if (scene3DRef.current) {
          scene3DRef.current.updatePlayerJerseyNumber(subOutSlotIdx, subOpt.number);
        }
        setSubsRemaining((prev) => prev - 1);
        setUsedSubIds((prev) => [...prev, subOpt.subId]);
        setShowSubModal(false);
        updateSelectedPlayer(subOutSlotIdx, true);
        setPassBanner(
          `🔄 Oyuncu Değişikliği (${myTeam.n}): ${outSlot.number} ${outSlot.name} ➔ ${subOpt.number} ${benchName}`
        );
      } else {
        if (subsRemainingB <= 0 || usedSubIdsB.includes(subOpt.subId)) return;
        const outSlot = oppSlotsRef.current[subOutSlotIdx];
        const benchName = getFictionalPlayerName(oppTeam.id, 8 + subOpt.subId);
        setOppSlots((prev) =>
          prev.map((slot, idx) =>
            idx === subOutSlotIdx
              ? {
                  ...slot,
                  name: benchName,
                  number: subOpt.number,
                  roleTitle: subOpt.roleLabel,
                  stamina: 100,
                  subbedIn: true,
                  statsBonus: { ...subOpt.statsBonus },
                }
              : slot
          )
        );
        if (scene3DRef.current) {
          scene3DRef.current.updatePlayerJerseyNumber(tSize + subOutSlotIdx, subOpt.number);
        }
        setSubsRemainingB((prev) => prev - 1);
        setUsedSubIdsB((prev) => [...prev, subOpt.subId]);
        setShowSubModal(false);
        updateSelectedPlayer(subOutSlotIdx, true);
        setPassBanner(
          `🔄 Oyuncu Değişikliği (${oppTeam.n}): ${outSlot.number} ${outSlot.name} ➔ ${subOpt.number} ${benchName}`
        );
      }

      setTimeout(() => setPassBanner(null), 2600);
      sound.playSelection();
      haptics.vibrateTap();
    },
    [
      subsRemaining,
      usedSubIds,
      subsRemainingB,
      usedSubIdsB,
      subOutSlotIdx,
      myTeam.id,
      myTeam.n,
      oppTeam.id,
      oppTeam.n,
      updateSelectedPlayer,
    ]
  );

  const computeMatchMVP = useCallback(
    (
      myFinalScore: number,
      oppFinalScore: number
    ): { mvpName: string; mvpTeamName: string; mvpReason: string } => {
      const strikerIdx = teamSizeRef.current - 1;
      let bestScore = -1;
      let bestName = mySlotsRef.current[strikerIdx]?.name || 'Kaptan';
      let bestNumber = mySlotsRef.current[strikerIdx]?.number || 9;
      let bestTeam = myTeam.n;
      let bestReason = 'Maçın en etkili performansı';

      const evaluateSlots = (slots: PlayerMatchSlot[], teamName: string, won: boolean) => {
        slots.forEach((s) => {
          const pts = s.goals * 12 + s.passes * 2 + s.saves * 5 + (won ? 4 : 0);
          if (pts > bestScore) {
            bestScore = pts;
            bestName = s.name;
            bestNumber = s.number;
            bestTeam = teamName;
            if (s.goals > 0) {
              bestReason = `${s.goals} Gol${s.passes > 0 ? ` • ${s.passes} Başarılı Pas` : ''}`;
            } else if (s.saves >= 2) {
              bestReason = `${s.saves} Kritik Kurtarış`;
            } else {
              bestReason = `${s.passes} Başarılı Pas • %${Math.round(s.stamina)} Kondisyon`;
            }
          }
        });
      };

      evaluateSlots(mySlotsRef.current, myTeam.n, myFinalScore >= oppFinalScore);
      evaluateSlots(oppSlotsRef.current, oppTeam.n, oppFinalScore > myFinalScore);

      return {
        mvpName: `${bestNumber} ${bestName}`,
        mvpTeamName: bestTeam,
        mvpReason: bestReason,
      };
    },
    [myTeam.n, oppTeam.n]
  );

  // Initialize 3D WebGL Scene + ResizeObserver
  useEffect(() => {
    const container = mount3DRef.current;
    if (!container) return;

    const initialSettings = loadSettings();
    const scene3D = new Pitch3DScene(
      container,
      myTeam,
      oppTeam,
      initialSettings.stadiumTime
    );
    scene3DRef.current = scene3D;

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          scene3D.resize(width, height);
        }
      }
    });
    ro.observe(container);

    return () => {
      ro.disconnect();
      scene3D.dispose();
      scene3DRef.current = null;
    };
  }, [myTeam, oppTeam, teamSize]);

  // Initialize audio & ambience
  useEffect(() => {
    const initial = loadSettings();
    sound.isMuted = !initial.soundEnabled;
    sound.isMusicMuted = !initial.musicEnabled;
    sound.startAmbience();
    sound.playWhistle(true);
    return () => {
      sound.stopAmbience();
    };
  }, []);

  // Main Physics + 3D Render Loop
  useEffect(() => {
    if (isFreeKickModeRef.current) {
      setupFreeKickAttempt(0);
    } else {
      setupPositions(0, 'MAC_BASLANGICI');
    }

    let animationFrameId: number;
    let lastTime = performance.now();

    const triggerSummary = (myScore: number, oppScore: number, penScore?: [number, number]) => {
      const g = gameRef.current;
      g.phase = 'summary';
      sound.playWhistle(true);
      haptics.vibrateMatchEnd();
      const mvp = computeMatchMVP(myScore, oppScore);
      g.stats.mvpName = mvp.mvpName;
      g.stats.mvpTeamName = mvp.mvpTeamName;
      g.stats.mvpReason = mvp.mvpReason;
      setSummaryData({
        myScore,
        oppScore,
        stats: { ...g.stats, goalsList: [...g.stats.goalsList] },
        penaltyScore: penScore,
      });
    };

    const handleGoal = (goalCode: 1 | 2) => {
      // goalCode 1 = Team 0 scored in top goal; goalCode 2 = Team 1 scored in bottom goal
      const scoringTeam: 0 | 1 = goalCode === 1 ? 0 : 1;
      const tSize = teamSizeRef.current;
      const g = gameRef.current;
      g.score[scoringTeam] += 1;
      g.lastScoringTeam = goalCode;
      setScore([g.score[0], g.score[1]]);
      g.phase = 'goal_pause';
      // 4.5 seconds total: first 3.0s is 3D slow-motion replay following ball (C.11), last 1.5s is celebration
      g.waitTimer = 4.5;
      g.isDragging = false;
      g.activeShotContext = null;
      g.closingDefenderIndices = [];
      g.cameraShake = 3.2;

      let scorerDiskIdx = g.lastScorerDiskIdx;
      if (scoringTeam === 0 && (scorerDiskIdx < 0 || scorerDiskIdx >= tSize)) {
        scorerDiskIdx = tSize - 1;
      }
      if (scoringTeam === 1 && (scorerDiskIdx < tSize || scorerDiskIdx >= tSize * 2)) {
        scorerDiskIdx = tSize * 2 - 1;
      }
      goalScorerDiskIdxRef.current = scorerDiskIdx;

      const slotList = scoringTeam === 0 ? mySlotsRef.current : oppSlotsRef.current;
      const localIdx = scoringTeam === 0 ? scorerDiskIdx : scorerDiskIdx - tSize;
      const scorerSlot = slotList[localIdx] || slotList[tSize - 1];
      const matchMinute = formatFootballMatchMinute(
        g.matchTimer,
        totalMatchSecondsRef.current,
        isExtraTimeRef.current
      );

      if (scoringTeam === 0) {
        setMySlots((prev) =>
          prev.map((s, idx) => (idx === localIdx ? { ...s, goals: s.goals + 1 } : s))
        );
      } else {
        setOppSlots((prev) =>
          prev.map((s, idx) => (idx === localIdx ? { ...s, goals: s.goals + 1 } : s))
        );
      }

      g.stats.goalsList.push({
        teamIndex: scoringTeam,
        playerName: scorerSlot.name,
        jerseyNumber: scorerSlot.number,
        minute: matchMinute,
      });

      goalReplayFramesRef.current = [...replayBufferRef.current];

      const scoringTeamObj = scoringTeam === 0 ? myTeam : oppTeam;
      const scoringPrimary =
        scoringTeam === 0 ? resolvedKits.homePrimary : resolvedKits.awayPrimary;
      const scoringSecondary =
        scoringTeam === 0 ? resolvedKits.homeSecondary : resolvedKits.awaySecondary;
      if (scene3DRef.current) {
        scene3DRef.current.spawnGoalConfetti(goalCode, scoringPrimary, scoringSecondary);
      }
      setGoalBanner({
        teamName: scoringTeamObj.n,
        teamFlag: scoringTeamObj.f,
        color: scoringPrimary,
        scorerName: scorerSlot.name,
        jerseyNumber: scorerSlot.number,
        minute: matchMinute,
        stage: 'replay',
      });
      setStatusMessage(
        `⚽ GOL! ${scorerSlot.number} ${scorerSlot.name} (${matchMinute}) - ${scoringTeamObj.n}`
      );
      sound.playGoal();
      haptics.vibrateGoal();
    };

    const advanceToNextTurn = (nextTeam: 0 | 1, customMessage?: string) => {
      const g = gameRef.current;
      const tSize = teamSizeRef.current;
      g.turn = nextTeam;
      g.turnMode = 'FREE_CHOICE';
      g.passReceiverPlayerIndex = null;
      g.extraShotGrantedThisTurn = false;
      g.turnTimer = SHOT_CLOCK_SECONDS;
      g.closingDefenderIndices = [];
      setTurn(nextTeam);
      lastDisplayedTurnTimeRef.current = SHOT_CLOCK_SECONDS;
      setTurnTimeLeft(SHOT_CLOCK_SECONDS);
      setArmedAbility(null);
      armedAbilityRef.current = null;

      const activeDiff = settingsRef.current.difficulty ?? difficultyRef.current;

      // Hard AI (difficulty === 2): Automatic substitution when a bot outfield player's stamina < 45%
      if (!isTwoPlayerRef.current && activeDiff === 2 && subsRemainingBRef.current > 0) {
        const tiredIdx = oppSlotsRef.current.findIndex((s, idx) => idx > 0 && s.stamina < 45);
        if (tiredIdx > 0) {
          const availableOpts = getBenchSubOptionsForTeamSize(tSize);
          const subOpt = availableOpts.find(
            (opt) =>
              !usedSubIdsBRef.current.includes(opt.subId) &&
              opt.targetRoleIndices.includes(tiredIdx)
          );
          if (subOpt) {
            const outSlot = oppSlotsRef.current[tiredIdx];
            const benchName = getFictionalPlayerName(oppTeam.id, 8 + subOpt.subId);
            const nextUsed = [...usedSubIdsBRef.current, subOpt.subId];
            usedSubIdsBRef.current = nextUsed;
            subsRemainingBRef.current = Math.max(0, subsRemainingBRef.current - 1);
            setUsedSubIdsB(nextUsed);
            setSubsRemainingB(subsRemainingBRef.current);
            setOppSlots((prev) =>
              prev.map((slot, idx) =>
                idx === tiredIdx
                  ? {
                      ...slot,
                      name: benchName,
                      number: subOpt.number,
                      roleTitle: subOpt.roleLabel,
                      stamina: 100,
                      subbedIn: true,
                      statsBonus: { ...subOpt.statsBonus },
                    }
                  : slot
              )
            );
            if (scene3DRef.current) {
              scene3DRef.current.updatePlayerJerseyNumber(tSize + tiredIdx, subOpt.number);
            }
            setPassBanner(
              `🔄 ${oppTeam.n} Değişikliği: ${outSlot.number} ${outSlot.name} ➔ ${subOpt.number} ${benchName}`
            );
            setTimeout(() => setPassBanner(null), 2400);
          }
        }
      }

      if (nextTeam === 0) {
        g.phase = 'aim';
        let activeIdx = selectedPlayerIdxRef.current;
        if (!userManuallySelectedRef.current || activeIdx < 0 || activeIdx >= tSize) {
          const closest = findClosestPlayerToBall(g.disks, 0);
          activeIdx = closest ? closest.playerIndex : tSize - 1;
          updateSelectedPlayer(activeIdx, false);
        }
        const slot = mySlotsRef.current[activeIdx];
        if (isTwoPlayerRef.current) {
          setPassBanner(STRINGS.matchHud.twoPlayerTurn1);
          setTimeout(() => setPassBanner(null), 1500);
        }
        setStatusMessage(
          customMessage ||
            (isTwoPlayerRef.current
              ? `${STRINGS.matchHud.twoPlayerTurn1} — Seçili: ${slot?.number ?? 9} ${slot?.name ?? ''}`
              : `Sıra sizde! Seçili: ${slot?.number ?? 9} ${slot?.name ?? ''} (Başka oyuncuya dokunabilir veya vurabilirsiniz)`)
        );
      } else if (isTwoPlayerRef.current) {
        // Local 2-Player mode: Team 1 is also controlled by human touch!
        userManuallySelectedRef.current = false;
        g.phase = 'aim';
        const closest = findClosestPlayerToBall(g.disks, 1);
        const activeIdx = closest ? closest.playerIndex : tSize - 1;
        updateSelectedPlayer(activeIdx, false);
        const slot = oppSlotsRef.current[activeIdx];
        setPassBanner(STRINGS.matchHud.twoPlayerTurn2);
        setTimeout(() => setPassBanner(null), 1500);
        setStatusMessage(
          customMessage ||
            `${STRINGS.matchHud.twoPlayerTurn2} — Seçili: ${slot?.number ?? 9} ${slot?.name ?? ''}`
        );
      } else {
        // Possession switched to bot opponent
        userManuallySelectedRef.current = false;
        g.phase = 'bot_thinking';
        g.waitTimer = activeDiff === 0 ? 0.75 : activeDiff === 1 ? 0.55 : 0.42;
        setStatusMessage(customMessage || `${oppTeam.n} hamle düşünüyor...`);
      }
    };

    const prepareBotAim = () => {
      const g = gameRef.current;
      const activeDiff = settingsRef.current.difficulty ?? difficultyRef.current;
      const decision = computeAIDecision(
        g.disks,
        1,
        activeDiff,
        oppTeam.r,
        g.turnMode,
        g.passReceiverPlayerIndex,
        undefined,
        passModeRef.current,
        oppFormationRef.current.style
      );
      g.botDecision = decision;
      g.phase = 'bot_aiming';
      g.waitTimer = 0.28;
    };

    const executeBotShot = () => {
      const g = gameRef.current;
      const decision = g.botDecision;
      if (!decision) {
        advanceToNextTurn(0);
        return;
      }

      const shooterDisk = g.disks[decision.diskIdx];
      const ball = g.disks[g.disks.length - 1];
      if (!shooterDisk || !ball) {
        advanceToNextTurn(0);
        return;
      }

      // Save safe pre-shot positions of all outfield players currently outside both penalty boxes
      saveOutfieldSafePositions(g.disks);

      const oppSlot = oppSlotsRef.current[decision.playerIndex];
      const botStamina = oppSlot?.stamina ?? 100;
      const oppStats = getPlayerEffectiveStats(
        decision.playerIndex,
        oppTeam.r,
        botStamina,
        teamSizeRef.current,
        oppSlot?.statsBonus
      );
      const staminaTierMult = getStaminaPowerMultiplier(botStamina);
      const statBoost = (0.88 + ((oppStats.shoot + oppStats.pass) / 200) * 0.22) * staminaTierMult;

      const shooterInRadius = canPlayerControlBall(shooterDisk, ball, PASS_CONTACT_RADIUS);
      const speed = Math.hypot(decision.vx, decision.vy) || 1;
      const activeDiff = settingsRef.current.difficulty ?? difficultyRef.current;
      const isBotClutchTime =
        activeDiff === 2 && g.matchTimer <= 45 && g.score[1] <= g.score[0];

      let botActiveAbility: ActiveAbilityId | undefined = undefined;

      if (decision.shotType === 'pass' && decision.targetTeammateIdx >= 0 && shooterInRadius) {
        if (isBotClutchTime && !usedAbilitiesRef.current[1].curved_pass) {
          botActiveAbility = 'curved_pass';
          setUsedAbilities((prev) => ({
            ...prev,
            1: { ...prev[1], curved_pass: true },
          }));
          setPassBanner(`🌀 ${oppTeam.n} Özel Yetenek: ${STRINGS.abilities.curvedPassName}!`);
          setTimeout(() => setPassBanner(null), 2000);
        }

        const targetTm = g.disks[decision.targetTeammateIdx];
        const kickOriginX = ball.x;
        const kickOriginY = ball.y;
        const toTmX = targetTm.x - ball.x;
        const toTmY = targetTm.y - ball.y;
        const distBallToTm = Math.hypot(toTmX, toTmY) || 1;
        const passDirX = toTmX / distBallToTm;
        const passDirY = toTmY / distBallToTm;

        g.activeShotContext = {
          shotTeam: 1,
          shooterPlayerId: decision.playerIndex,
          shotType: 'pass',
          shooterWasInInteractionRadius: true,
          shooterTouchedBall: true,
          lastTouchTeam: 1,
          lastTouchPlayerId: decision.playerIndex,
          ballStartX: kickOriginX,
          ballStartY: kickOriginY,
          aimDirX: passDirX,
          aimDirY: passDirY,
          extraShotAlreadyGranted: g.extraShotGrantedThisTurn,
          passDisabled: !passModeRef.current,
          activeAbility: botActiveAbility,
        };

        shooterDisk.vx = passDirX * 30;
        shooterDisk.vy = passDirY * 30;
        const passSpeed = Math.min(620, distBallToTm * 1.85 + 140) * statBoost;
        ball.vx = passDirX * passSpeed;
        ball.vy = passDirY * passSpeed;
        if (botActiveAbility === 'curved_pass') {
          ball.spin = targetTm.x >= ball.x ? 1.45 : -1.45;
        }
      } else {
        if (
          isBotClutchTime &&
          decision.shotType === 'shot' &&
          !usedAbilitiesRef.current[1].super_shot
        ) {
          botActiveAbility = 'super_shot';
          setUsedAbilities((prev) => ({
            ...prev,
            1: { ...prev[1], super_shot: true },
          }));
          setPassBanner(`🚀 ${oppTeam.n} Özel Yetenek: ${STRINGS.abilities.superShotName}!`);
          setTimeout(() => setPassBanner(null), 2000);
        }

        let dirX = decision.vx / speed;
        let dirY = decision.vy / speed;
        if (botStamina < 40) {
          const jitter = (Math.random() - 0.5) * 0.11;
          const cosJ = Math.cos(jitter);
          const sinJ = Math.sin(jitter);
          const jx = dirX * cosJ - dirY * sinJ;
          const jy = dirX * sinJ + dirY * cosJ;
          dirX = jx;
          dirY = jy;
        }

        g.activeShotContext = {
          shotTeam: 1,
          shooterPlayerId: decision.playerIndex,
          shotType: decision.shotType,
          shooterWasInInteractionRadius: shooterInRadius,
          shooterTouchedBall: false,
          lastTouchTeam: null,
          lastTouchPlayerId: null,
          ballStartX: ball.x,
          ballStartY: ball.y,
          aimDirX: dirX,
          aimDirY: dirY,
          extraShotAlreadyGranted: g.extraShotGrantedThisTurn,
          passDisabled: !passModeRef.current,
          activeAbility: botActiveAbility,
        };

        const superMult = botActiveAbility === 'super_shot' ? 1.32 : 1.0;
        shooterDisk.vx = dirX * speed * statBoost * superMult;
        shooterDisk.vy = dirY * speed * statBoost * superMult;
      }

      // Active shooter loses -7 stamina, non-acting teammates passively recover +2 stamina
      setOppSlots((prev) =>
        prev.map((s, idx) => {
          if (idx === decision.playerIndex) {
            return { ...s, stamina: Math.max(20, s.stamina - 7) };
          }
          return { ...s, stamina: Math.min(100, s.stamina + 2) };
        })
      );

      g.stats.shotsB += 1;
      g.lastScorerDiskIdx = decision.diskIdx;
      g.shotResolved = false;
      g.closingDefenderIndices = [];
      g.physicsAccumulator = 0;

      if (decision.shotType === 'pass') {
        setStatusMessage(`⚡ ${oppTeam.n} (${oppFormationRef.current.shortLabel}) pas oyunu kuruyor!`);
      } else {
        setStatusMessage(`🔥 ${oppTeam.n} kaleye şut çekti!`);
      }

      sound.playKick(botActiveAbility === 'super_shot' ? 1.0 : 0.8);
      g.botDecision = null;
      g.phase = 'move';
    };

    const startNextPenaltyKick = (
      kickingTeam: 0 | 1,
      roundNum: number,
      myPenScore: number,
      oppPenScore: number,
      historyA: ('goal' | 'miss')[],
      historyB: ('goal' | 'miss')[],
      bannerText?: string
    ) => {
      const g = gameRef.current;
      const tSize = teamSizeRef.current;
      const setup = setupPenaltyKickDisks(g.disks, kickingTeam, tSize - 1);
      g.turn = kickingTeam;
      g.turnMode = 'FREE_CHOICE';
      g.passReceiverPlayerIndex = null;
      g.extraShotGrantedThisTurn = false;
      g.turnTimer = 10;
      g.isDragging = false;
      g.activeShotContext = null;
      g.shotResolved = false;
      g.closingDefenderIndices = [];
      g.penaltyMoveElapsed = 0;
      g.physicsAccumulator = 0;
      g.phase = 'penalty_aim';

      setTurn(kickingTeam);
      setTurnTimeLeft(10);

      const isHumanKicker = kickingTeam === 0 || isTwoPlayerRef.current;
      if (isHumanKicker) {
        g.penaltyBotShotTimer = 0;
        const shooterLocalIdx = Math.max(1, setup.shooterDiskIdx - kickingTeam * tSize);
        updateSelectedPlayer(shooterLocalIdx, true);
      } else {
        // AI is shooting against human keeper: allow user to slide keeper along goal line or pick a corner!
        g.penaltyBotShotTimer = 1.45;
      }

      const defaultPrompt = isHumanKicker
        ? isTwoPlayerRef.current
          ? `1. Aşama: ${kickingTeam === 0 ? myTeam.n : oppTeam.n} vuruş yönünü ve gücünü seçiyor (Gizli Nişan)`
          : STRINGS.penalties.shooterPrompt
        : STRINGS.penalties.keeperPrompt;

      const nextPenState: PenaltyShootoutState = {
        active: true,
        round: roundNum,
        kickingTeam,
        myPenScore,
        oppPenScore,
        historyA,
        historyB,
        lastResultText: bannerText || defaultPrompt,
        stage: 'shooter_aim',
        lockedShot: null,
      };
      penaltyStateRef.current = nextPenState;
      setPenaltyState(nextPenState);
      setStatusMessage(
        `🎯 TUR ${roundNum}/5 — ${
          kickingTeam === 0 ? myTeam.n : oppTeam.n
        } penaltı kullanıyor! (${myPenScore}-${oppPenScore})`
      );
    };

    const resolvePenaltyKickOutcome = (scored: boolean, reasonText: string) => {
      const g = gameRef.current;
      const pen = penaltyStateRef.current;
      if (!pen) return;

      g.isDragging = false;
      g.activeShotContext = null;
      g.phase = 'penalty_result';
      g.waitTimer = 1.35;

      const isTeam0Kick = pen.kickingTeam === 0;
      const nextMyScore = pen.myPenScore + (isTeam0Kick && scored ? 1 : 0);
      const nextOppScore = pen.oppPenScore + (!isTeam0Kick && scored ? 1 : 0);
      const nextHistoryA = isTeam0Kick
        ? [...pen.historyA, scored ? ('goal' as const) : ('miss' as const)]
        : pen.historyA;
      const nextHistoryB = !isTeam0Kick
        ? [...pen.historyB, scored ? ('goal' as const) : ('miss' as const)]
        : pen.historyB;

      if (scored) {
        sound.playGoal();
        haptics.vibrateGoal();
        g.cameraShake = 3.0;
      } else {
        sound.playSave();
        haptics.vibrateSave();
      }

      const updatedPen: PenaltyShootoutState = {
        ...pen,
        myPenScore: nextMyScore,
        oppPenScore: nextOppScore,
        historyA: nextHistoryA,
        historyB: nextHistoryB,
        lastResultText: reasonText,
        stage: 'moving',
        lockedShot: null,
      };
      penaltyStateRef.current = updatedPen;
      setPenaltyState(updatedPen);
      setStatusMessage(reasonText);
    };

    const updateLoop = (dt: number) => {
      const g = gameRef.current;
      const tSize = teamSizeRef.current;

      if (isPausedRef.current || g.phase === 'halftime_pause') {
        g.physicsAccumulator = 0;
        g.replaySampleAccumulator = 0;
        g.hitstopTimer = 0;
        return;
      }

      if (g.cameraShake > 0) {
        g.cameraShake = Math.max(0, g.cameraShake - dt * 22);
      }

      // "🎯 Frikik & Hedef" Mode Dedicated Update Loop
      if (isFreeKickModeRef.current) {
        const curIdx = freeKickShotIdxRef.current;
        const scenario = FREE_KICK_SCENARIOS[curIdx % FREE_KICK_SCENARIOS.length];
        const meta = freeKickAttemptMetaRef.current;
        const ball = g.disks[g.disks.length - 1];
        const oppKeeper = g.disks[tSize];

        // Gentle goalkeeper lateral patrol inside the goal mouth so keeper can save central/unplaced shots
        if (oppKeeper && (g.phase === 'aim' || g.phase === 'move')) {
          const patrolOffset = Math.sin(performance.now() * 0.0028) * 28;
          const targetKeeperX =
            g.phase === 'move' && ball && ball.vy < -40
              ? Math.max(GOAL_LEFT + 22, Math.min(GOAL_RIGHT - 22, CENTER_X + (ball.x - CENTER_X) * 0.45))
              : CENTER_X + patrolOffset;
          const kDx = targetKeeperX - oppKeeper.x;
          oppKeeper.x += Math.sign(kDx) * Math.min(Math.abs(kDx), 125 * dt);
          oppKeeper.y = PITCH_TOP + 22;
        }

        const finishFreeKickAttempt = (scoredGoal: boolean) => {
          if (meta.resolving) return;
          meta.resolving = true;

          let nextScore = freeKickScoreRef.current;
          let nextStreak = freeKickStreakRef.current;
          let nextGoals = freeKickGoalsRef.current;
          let nextTargets = freeKickTargetHitsRef.current;

          if (scoredGoal) {
            nextStreak += 1;
            nextGoals += 1;
            if (meta.targetHit) {
              nextTargets += 1;
            }
            const comboMult =
              nextStreak === 1 ? 1 : nextStreak === 2 ? 1.5 : nextStreak === 3 ? 2 : 3;
            const basePts = meta.targetHit ? 250 : 100;
            const postBonus = meta.postHit ? 50 : 0;
            const earned = Math.round((basePts + postBonus) * comboMult);
            nextScore += earned;

            freeKickScoreRef.current = nextScore;
            freeKickStreakRef.current = nextStreak;
            freeKickGoalsRef.current = nextGoals;
            freeKickTargetHitsRef.current = nextTargets;

            setFreeKickScore(nextScore);
            setFreeKickStreak(nextStreak);
            setFreeKickGoals(nextGoals);
            setFreeKickTargetHits(nextTargets);
            setScore([nextGoals, 0]);

            if (nextScore > freeKickHighScoreRef.current) {
              freeKickHighScoreRef.current = nextScore;
              setFreeKickHighScore(nextScore);
              setFreeKickNewRecord(true);
              try {
                localStorage.setItem(FREE_KICK_HIGHSCORE_KEY, String(nextScore));
              } catch {
                // Ignore storage quota errors
              }
            }

            const tags: string[] = [];
            if (meta.targetHit) tags.push("🎯 90'A İSABET (+250)");
            else tags.push('⚽ GOL (+100)');
            if (meta.postHit) tags.push('🥅 DİREKTEN GİRDİ (+50)');
            if (comboMult > 1) tags.push(`🔥 x${comboMult} KOMBO`);

            const bannerMsg = `${tags.join(' • ')} ➔ +${earned} PUAN!`;
            setPassBanner(bannerMsg);
            setStatusMessage(bannerMsg);
            sound.playGoal();
            haptics.vibrateGoal();
            g.cameraShake = 3.2;
            if (scene3DRef.current) {
              scene3DRef.current.spawnGoalConfetti(
                1,
                resolvedKits.homePrimary,
                resolvedKits.homeSecondary
              );
            }
          } else {
            nextStreak = 0;
            freeKickStreakRef.current = 0;
            setFreeKickStreak(0);
            setPassBanner('❌ Kaçtı! Kombo sıfırlandı (x1)');
            setStatusMessage('❌ Atış gol olmadı — Sıradaki frikik hazırlanıyor...');
            sound.playSave();
          }

          g.phase = 'goal_pause';
          g.waitTimer = scoredGoal ? 1.55 : 1.05;
        };

        if (g.phase === 'aim') {
          g.turnTimer -= dt;
          const nextSec = Math.max(0, Math.ceil(g.turnTimer));
          if (nextSec !== lastDisplayedTurnTimeRef.current) {
            lastDisplayedTurnTimeRef.current = nextSec;
            setTurnTimeLeft(nextSec);
          }
          if (g.turnTimer <= 0) {
            g.isDragging = false;
            finishFreeKickAttempt(false);
          }
          return;
        }

        if (g.phase === 'move') {
          meta.moveElapsed += dt;
          if (g.hitstopTimer > 0) {
            g.hitstopTimer = Math.max(0, g.hitstopTimer - dt);
            return;
          }

          g.physicsAccumulator = Math.min(
            g.physicsAccumulator + dt,
            PHYSICS_DT * MAX_SUBSTEPS
          );
          let topGoalScored = false;
          let steps = 0;

          while (g.physicsAccumulator >= PHYSICS_DT && steps < MAX_SUBSTEPS) {
            g.physicsAccumulator -= PHYSICS_DT;
            steps++;
            const res = physicsStep(g.disks, PHYSICS_DT, g.activeShotContext);

            if (res.postHit) {
              meta.postHit = true;
              sound.playPost();
              g.hitstopTimer = 0.035;
              g.cameraShake = Math.max(g.cameraShake, 2.6);
            } else if (res.highestCollisionImpulse > 320) {
              g.hitstopTimer = 0.035;
              g.cameraShake = Math.max(g.cameraShake, 2.3);
            }

            if (res.keeperSave) {
              sound.playSave();
              haptics.vibrateSave();
            }

            // Check if the ball passes through the 3D Target Ring near the top goal line
            if (
              ball &&
              !meta.targetHit &&
              ball.y <= PITCH_TOP + 18 &&
              ball.x >= GOAL_LEFT &&
              ball.x <= GOAL_RIGHT
            ) {
              const distX = Math.abs(ball.x - scenario.targetX);
              const ballHeight = (ball.z ?? 0) + ball.r;
              const distZ = Math.abs(ballHeight - scenario.targetZHeight);
              if (distX <= 23 && distZ <= 19) {
                meta.targetHit = true;
                if (scene3DRef.current) {
                  scene3DRef.current.spawnImpactParticles(scenario.targetX, PITCH_TOP, 0x22d3ee);
                }
              }
            }

            if (res.goal === 1) {
              topGoalScored = true;
              break;
            }
            if (g.hitstopTimer > 0) {
              break;
            }
          }

          if (topGoalScored) {
            finishFreeKickAttempt(true);
            return;
          }

          const stoppedOrOut =
            !areDisksMoving(g.disks) ||
            meta.moveElapsed > 3.1 ||
            (ball && meta.moveElapsed > 0.35 && ball.y > 380 && ball.vy >= 0);

          if (stoppedOrOut && meta.moveElapsed > 0.2) {
            finishFreeKickAttempt(false);
          }
          return;
        }

        if (g.phase === 'goal_pause') {
          g.waitTimer -= dt;
          if (g.waitTimer <= 0) {
            setPassBanner(null);
            setGoalBanner(null);
            const nextShotIdx = freeKickShotIdxRef.current + 1;
            if (nextShotIdx >= 10) {
              g.phase = 'summary';
              sound.playWhistle(true);
              setFreeKickSummaryOpen(true);
            } else {
              freeKickShotIdxRef.current = nextShotIdx;
              setFreeKickShotIdx(nextShotIdx);
              setupFreeKickAttempt(nextShotIdx);
            }
          }
          return;
        }

        return;
      }

      // Match Clock, Goalkeeper Stuck Ball Auto-Clearance & Wall Stuck Ball Nudge
      if (
        g.phase === 'aim' ||
        g.phase === 'move' ||
        g.phase === 'bot_thinking' ||
        g.phase === 'bot_aiming'
      ) {
        g.matchTimer = Math.max(0, g.matchTimer - dt);
        const nextMatchSec = Math.ceil(g.matchTimer);
        if (nextMatchSec !== lastDisplayedMatchTimeRef.current) {
          lastDisplayedMatchTimeRef.current = nextMatchSec;
          setMatchTimeLeft(nextMatchSec);
        }

        const ball = g.disks[g.disks.length - 1];
        if (ball) {
          if (g.turn === 0 || ball.y < CENTER_Y) {
            g.stats.possessionA += dt;
          } else {
            g.stats.possessionB += dt;
          }

          g.gkStuckTimer = 0;

          // Corner / Wall Stuck Ball Detection (only when not actively aiming/dragging)
          if (!g.isDragging && g.phase !== 'aim') {
            const bSpd = Math.hypot(ball.vx, ball.vy);
            const movedFromAnchor = Math.hypot(
              ball.x - g.wallStuckAnchorX,
              ball.y - g.wallStuckAnchorY
            );
            if (isBallNearWallOrCorner(ball, 20) && bSpd < 18 && movedFromAnchor < 5) {
              g.wallStuckTimer += dt;
              if (g.wallStuckTimer >= 2.3) {
                g.wallStuckTimer = 0;
                if (nudgeStuckWallBall(g.disks)) {
                  g.wallStuckAnchorX = ball.x;
                  g.wallStuckAnchorY = ball.y;
                }
              }
            } else {
              g.wallStuckTimer = 0;
              g.wallStuckAnchorX = ball.x;
              g.wallStuckAnchorY = ball.y;
            }
          }

          // If the ball was cleared by GK or gently nudged while waiting in 'bot_thinking', step fixed physics
          if (g.phase !== 'move' && g.phase !== 'aim' && (ball.vx !== 0 || ball.vy !== 0)) {
            physicsStep(g.disks, PHYSICS_DT, null);
          }
        }

        // 45th Minute Halftime Break Check (at midpoint of selected match duration when play stops)
        const halftimeThreshold = totalMatchSecondsRef.current * 0.5;
        if (
          !isExtraTimeRef.current &&
          !g.halftimeTriggered &&
          g.matchTimer <= halftimeThreshold &&
          g.phase !== 'move'
        ) {
          g.halftimeTriggered = true;
          g.matchTimer = halftimeThreshold;
          setMatchTimeLeft(Math.ceil(halftimeThreshold));
          g.phase = 'halftime_pause';
          g.isDragging = false;
          setDragCancelUi({ active: false, inCancelZone: false });

          // Restore +15% stamina to all players at halftime
          setMySlots((prev) =>
            prev.map((s) => ({ ...s, stamina: Math.min(100, s.stamina + 15) }))
          );
          setOppSlots((prev) =>
            prev.map((s) => ({ ...s, stamina: Math.min(100, s.stamina + 15) }))
          );

          // Apply any pending tactical formations queued during the 1st half
          if (pendingFormationRef.current) {
            currentFormationRef.current = pendingFormationRef.current;
            setCurrentFormation(pendingFormationRef.current);
            pendingFormationRef.current = null;
            setPendingFormation(null);
          }
          if (pendingOppFormationRef.current) {
            oppFormationRef.current = pendingOppFormationRef.current;
            setCurrentOppFormation(pendingOppFormationRef.current);
            pendingOppFormationRef.current = null;
            setPendingOppFormation(null);
          }

          sound.playWhistle(true);
          haptics.vibrateTap();
          setShowHalftimeModal(true);
          setStatusMessage("⏸️ İLK YARI SONA ERDİ (45') — Devre Arası");
          return;
        }

        // Full-time check when clock hits 0 and disks are stopped
        if (g.matchTimer <= 0 && g.phase !== 'move') {
          const endCheck = checkMatchEnd(
            g.matchTimer,
            g.score[0],
            g.score[1],
            !isGroupStageRef.current,
            isExtraTimeRef.current
          );

          if (endCheck.finished) {
            triggerSummary(g.score[0], g.score[1]);
            return;
          }

          if (endCheck.startExtraTime) {
            g.extraTimeTriggered = true;
            isExtraTimeRef.current = true;
            setIsExtraTime(true);
            g.phase = 'extratime_pause';
            g.waitTimer = 2.5;
            g.isDragging = false;
            setExtraTimeBanner(true);
            setStatusMessage('⚡ NORMAL SÜRE BERABERE! Uzatma devresi başlıyor...');
            sound.playWhistle(true);
            return;
          }

          if (endCheck.startPenalties) {
            sound.playWhistle(true);
            startNextPenaltyKick(0, 1, 0, 0, [], [], STRINGS.penalties.shooterPrompt);
            return;
          }
        }
      }

      // 3D Physics Penalty Shootout Phases
      if (g.phase === 'penalty_aim') {
        const pen = penaltyStateRef.current;
        if (!pen) return;

        // If AI is kicking (in 1-player mode), allow human player to slide their keeper along the top goal line before shot
        if (pen.kickingTeam === 1 && !isTwoPlayerRef.current) {
          if (g.isDragging) {
            const myKeeper = g.disks[0];
            if (myKeeper) {
              myKeeper.x = Math.max(
                GOAL_LEFT + myKeeper.r + 2,
                Math.min(GOAL_RIGHT - myKeeper.r - 2, g.dragCurrentX)
              );
              myKeeper.y = PITCH_TOP + 24;
            }
          }
          g.penaltyBotShotTimer -= dt;
          if (g.penaltyBotShotTimer <= 0) {
            const ball = g.disks[g.disks.length - 1];
            if (ball) {
              const targetCorners = [
                GOAL_LEFT + 22,
                GOAL_LEFT + 38,
                CENTER_X,
                GOAL_RIGHT - 38,
                GOAL_RIGHT - 22,
              ];
              const chosenGoalX =
                targetCorners[Math.floor(Math.random() * targetCorners.length)] +
                (Math.random() - 0.5) * 12;
              const aimDx = chosenGoalX - ball.x;
              const aimDy = PITCH_TOP - ball.y;
              const aimLen = Math.hypot(aimDx, aimDy) || 1;
              const dirX = aimDx / aimLen;
              const dirY = aimDy / aimLen;
              const pullDist = MAX_PULL_DISTANCE * (0.72 + Math.random() * 0.26);

              executePenaltyKickLaunch(1, {
                aimDirX: dirX,
                aimDirY: dirY,
                pullDist,
                spin: dirX * 1.9,
              });
            }
          }
          return;
        }

        // Human shooter or 2P keeper choice shot clock
        g.turnTimer -= dt;
        const nextPenTurnSec = Math.max(0, Math.ceil(g.turnTimer));
        if (nextPenTurnSec !== lastDisplayedTurnTimeRef.current) {
          lastDisplayedTurnTimeRef.current = nextPenTurnSec;
          setTurnTimeLeft(nextPenTurnSec);
          if (nextPenTurnSec >= 1 && nextPenTurnSec <= 3) {
            sound.playTick();
          }
        }
        if (g.turnTimer <= 0) {
          if (pen.stage === 'keeper_choice' && pen.lockedShot) {
            executePenaltyKickLaunch(pen.kickingTeam, pen.lockedShot, 'center');
          } else {
            resolvePenaltyKickOutcome(false, '⏱️ Süre doldu! Penaltı kaçtı.');
          }
        }
        return;
      }

      if (g.phase === 'penalty_move') {
        const pen = penaltyStateRef.current;
        if (!pen) return;
        g.penaltyMoveElapsed += dt;

        if (g.hitstopTimer > 0) {
          g.hitstopTimer = Math.max(0, g.hitstopTimer - dt);
          return;
        }

        const ball = g.disks[g.disks.length - 1];
        const defendingTeam: 0 | 1 = pen.kickingTeam === 0 ? 1 : 0;
        const defKeeper = g.disks[defendingTeam * tSize];

        // Allow human keeper to dive/slide laterally along top goal line when defending against bot penalty
        if (!isTwoPlayerRef.current && defendingTeam === 0 && defKeeper && g.isDragging) {
          const targetX = Math.max(
            GOAL_LEFT + defKeeper.r + 2,
            Math.min(GOAL_RIGHT - defKeeper.r - 2, g.dragCurrentX)
          );
          const dx = targetX - defKeeper.x;
          defKeeper.x += Math.sign(dx) * Math.min(Math.abs(dx), 270 * dt);
          defKeeper.y = PITCH_TOP + 24;
          defKeeper.animState = dx < -3 ? 'dive_left' : dx > 3 ? 'dive_right' : 'save';
          defKeeper.animTimer = 0.35;
        }

        // Fixed Timestep (120Hz) Accumulator Loop for Penalty Physics
        g.physicsAccumulator = Math.min(
          g.physicsAccumulator + dt,
          PHYSICS_DT * MAX_SUBSTEPS
        );
        let topGoalScored = false;
        let steps = 0;

        while (g.physicsAccumulator >= PHYSICS_DT && steps < MAX_SUBSTEPS) {
          g.physicsAccumulator -= PHYSICS_DT;
          steps++;
          const res = physicsStep(g.disks, PHYSICS_DT, g.activeShotContext);
          if (res.postHit) {
            sound.playPost();
            g.hitstopTimer = 0.035;
            g.cameraShake = Math.max(g.cameraShake, 2.6);
          } else if (res.highestCollisionImpulse > 320) {
            g.hitstopTimer = 0.035;
            g.cameraShake = Math.max(g.cameraShake, 2.4);
          }
          if (res.keeperSave) {
            sound.playSave();
            haptics.vibrateSave();
          }
          if (res.goal === 1) {
            topGoalScored = true;
            break;
          }
          if (g.hitstopTimer > 0) {
            break;
          }
        }

        if (topGoalScored) {
          const teamName = pen.kickingTeam === 0 ? myTeam.n : oppTeam.n;
          resolvePenaltyKickOutcome(true, `⚽ PENALTI GOLÜ! (${teamName})`);
          return;
        }

        const ballStoppedOrRebounded =
          !areDisksMoving(g.disks) ||
          g.penaltyMoveElapsed > 2.6 ||
          (ball && g.penaltyMoveElapsed > 0.35 && ball.y > PITCH_TOP + 125 && ball.vy >= 0);

        if (ballStoppedOrRebounded && g.penaltyMoveElapsed > 0.22) {
          resolvePenaltyKickOutcome(
            false,
            '🧤 PENALTI KAÇTI! Kaleci kurtardı veya direk/aut!'
          );
        }
        return;
      }

      if (g.phase === 'penalty_result') {
        g.waitTimer -= dt;
        if (g.waitTimer <= 0) {
          const pen = penaltyStateRef.current;
          if (!pen) return;

          if (pen.kickingTeam === 0) {
            // Now Team 1 takes their penalty in the same round
            startNextPenaltyKick(
              1,
              pen.round,
              pen.myPenScore,
              pen.oppPenScore,
              pen.historyA,
              pen.historyB
            );
          } else {
            // End of round: check if 5-shot series or sudden death has a winner
            const roundsPlayed = pen.round;
            const myScoreNow = pen.myPenScore;
            const oppScoreNow = pen.oppPenScore;
            let finished = false;
            if (roundsPlayed < 5) {
              const remaining = 5 - roundsPlayed;
              if (
                myScoreNow > oppScoreNow + remaining ||
                oppScoreNow > myScoreNow + remaining
              ) {
                finished = true;
              }
            } else if (myScoreNow !== oppScoreNow) {
              finished = true;
            }

            if (finished) {
              setPenaltyState(null);
              penaltyStateRef.current = null;
              triggerSummary(g.score[0], g.score[1], [myScoreNow, oppScoreNow]);
            } else {
              startNextPenaltyKick(
                0,
                pen.round + 1,
                myScoreNow,
                oppScoreNow,
                pen.historyA,
                pen.historyB
              );
            }
          }
        }
        return;
      }

      if (g.phase === 'extratime_pause') {
        g.waitTimer -= dt;
        if (g.waitTimer <= 0) {
          setExtraTimeBanner(false);
          const etSecs = extraTimeSecondsRef.current;
          g.matchTimer = etSecs;
          setMatchTimeLeft(etSecs);
          setupPositions(0, 'UZATMA_BASLANGICI');
          sound.playWhistle(false);
        }
        return;
      }

      if (g.phase === 'aim') {
        g.turnTimer -= dt;
        const nextTurnSec = Math.max(0, Math.ceil(g.turnTimer));
        if (nextTurnSec !== lastDisplayedTurnTimeRef.current) {
          lastDisplayedTurnTimeRef.current = nextTurnSec;
          setTurnTimeLeft(nextTurnSec);
          if (nextTurnSec >= 1 && nextTurnSec <= 3) {
            sound.playTick();
          }
        }
        if (g.turnTimer <= 0) {
          g.isDragging = false;
          const nextTurn: 0 | 1 = g.turn === 0 ? 1 : 0;
          advanceToNextTurn(nextTurn);
        }
        return;
      }

      if (g.phase === 'bot_thinking') {
        g.waitTimer -= dt;
        if (g.waitTimer <= 0) {
          prepareBotAim();
        }
        return;
      }

      if (g.phase === 'bot_aiming') {
        g.waitTimer -= dt;
        if (g.waitTimer <= 0) {
          executeBotShot();
        }
        return;
      }

      if (g.phase === 'goal_pause') {
        g.waitTimer -= dt;
        if (g.waitTimer <= 1.5) {
          setGoalBanner((prev) =>
            prev && prev.stage !== 'celebration' ? { ...prev, stage: 'celebration' } : prev
          );
        }
        if (g.waitTimer <= 0) {
          setGoalBanner(null);
          if (isExtraTimeRef.current && g.score[0] !== g.score[1]) {
            triggerSummary(g.score[0], g.score[1]);
            return;
          }
          const nextKickoff: 0 | 1 = g.lastScoringTeam === 1 ? 1 : 0;
          setupPositions(nextKickoff, 'GOL_SONRASI');
          sound.playWhistle(false);
        }
        return;
      }

      if (g.phase === 'move') {
        const ball = g.disks[g.disks.length - 1];

        // 35ms Hitstop micro-freeze on heavy collision, super_shot impact, or post hit
        if (g.hitstopTimer > 0) {
          g.hitstopTimer = Math.max(0, g.hitstopTimer - dt);
          return;
        }

        // Fixed Timestep (120Hz) Accumulator Loop (max 8 substeps per frame to prevent spiral of death)
        g.physicsAccumulator = Math.min(
          g.physicsAccumulator + dt,
          PHYSICS_DT * MAX_SUBSTEPS
        );
        let goalDetected = 0;
        let steps = 0;

        while (g.physicsAccumulator >= PHYSICS_DT && steps < MAX_SUBSTEPS) {
          g.physicsAccumulator -= PHYSICS_DT;
          steps++;
          const res = physicsStep(g.disks, PHYSICS_DT, g.activeShotContext);

          if (res.highestCollisionImpulse > 30) {
            sound.playCollision(res.highestCollisionImpulse);
            if (res.highestCollisionImpulse > 210 && scene3DRef.current && ball) {
              scene3DRef.current.spawnImpactParticles(ball.x, ball.y, 0xfbbf24);
            }
          }

          const isSuperShotContact =
            g.activeShotContext?.activeAbility === 'super_shot' &&
            res.ballContactTeam !== null &&
            res.highestCollisionImpulse > 180;

          if (res.postHit) {
            sound.playPost();
            g.hitstopTimer = 0.035;
            g.cameraShake = Math.max(g.cameraShake, 2.6);
          } else if (res.highestCollisionImpulse > 320 || isSuperShotContact) {
            g.hitstopTimer = 0.035;
            g.cameraShake = Math.max(
              g.cameraShake,
              isSuperShotContact ? 2.8 : 2.3
            );
          }

          if (res.keeperSave) {
            const keeperTeam = g.activeShotContext?.shotTeam === 0 ? 1 : 0;
            if (keeperTeam === 0) {
              g.stats.savesA += 1;
              setMySlots((prev) =>
                prev.map((sl, idx) => (idx === 0 ? { ...sl, saves: sl.saves + 1 } : sl))
              );
            } else {
              g.stats.savesB += 1;
              setOppSlots((prev) =>
                prev.map((sl, idx) => (idx === 0 ? { ...sl, saves: sl.saves + 1 } : sl))
              );
            }
            sound.playSave();
            haptics.vibrateSave();
            setPassBanner(
              `🧤 KRİTİK KURTARIŞ! (${keeperTeam === 0 ? myTeam.n : oppTeam.n} Kalecisi)`
            );
            setTimeout(() => setPassBanner(null), 1600);
          }

          // Track last scorer disk
          if (
            res.ballContactTeam !== null &&
            res.ballContactPlayerIndex !== null &&
            g.activeShotContext &&
            res.ballContactTeam === g.activeShotContext.shotTeam
          ) {
            g.lastScorerDiskIdx =
              res.ballContactTeam * tSize + res.ballContactPlayerIndex;
          }

          if (res.goal > 0) {
            goalDetected = res.goal;
            break;
          }

          if (g.hitstopTimer > 0) {
            break;
          }
        }

        // Grass roll & player running step sound hooks while moving
        if (ball) {
          const bSpeed = Math.hypot(ball.vx, ball.vy);
          if (bSpeed > 90 && (ball.z ?? 0) <= 1) {
            sound.playGrassRoll(bSpeed);
          }
        }
        for (let pIdx = 0; pIdx < tSize * 2; pIdx++) {
          const pd = g.disks[pIdx];
          if (pd && Math.hypot(pd.vx, pd.vy) > 135) {
            sound.playPlayerStep();
            break;
          }
        }

        // C.11: Record snapshot into circular replay buffer at fixed 30 FPS (0.033s interval, max 90 frames = 3.0s)
        g.replaySampleAccumulator += dt;
        if (g.replaySampleAccumulator >= 0.033 || goalDetected > 0) {
          g.replaySampleAccumulator =
            goalDetected > 0 ? 0 : g.replaySampleAccumulator - 0.033;
          replayBufferRef.current.push({
            disks: g.disks.map((d) => ({ ...d })),
          });
          if (replayBufferRef.current.length > 90) {
            replayBufferRef.current.shift();
          }
        }

        if (goalDetected === 1 || goalDetected === 2) {
          handleGoal(goalDetected);
          return;
        }

        // Check if all disks have stopped
        if (!areDisksMoving(g.disks) && !g.shotResolved) {
          // Penalty Box Rule: Outfield players cannot remain inside either penalty box after a move stops.
          // Smoothly slide any outfield violators back to their previous safe positions over 0.25s before resolving the turn.
          if (g.penaltyBoxReturnAnim && g.penaltyBoxReturnAnim.active) {
            const anim = g.penaltyBoxReturnAnim;
            anim.elapsed = Math.min(anim.duration, anim.elapsed + dt);
            const rawT = anim.duration > 0 ? anim.elapsed / anim.duration : 1;
            const easeT = 1 - Math.pow(1 - rawT, 3);
            for (const mv of anim.moves) {
              const d = g.disks[mv.diskIndex];
              if (d && !d.ball && d.roleId !== 1) {
                d.x = mv.fromX + (mv.toX - mv.fromX) * easeT;
                d.y = mv.fromY + (mv.toY - mv.fromY) * easeT;
                d.vx = 0;
                d.vy = 0;
                if (rawT >= 1) {
                  d.x = mv.toX;
                  d.y = mv.toY;
                  d.safeX = mv.toX;
                  d.safeY = mv.toY;
                  d.animState = 'idle';
                } else {
                  d.facingAngle = Math.atan2(mv.toY - mv.fromY, mv.toX - mv.fromX);
                  d.animState = 'run';
                }
              }
            }
            if (rawT < 1) {
              return;
            }
            g.penaltyBoxReturnAnim = null;
          } else {
            const violators = collectPenaltyBoxViolators(g.disks);
            if (violators.length > 0) {
              g.penaltyBoxReturnAnim = {
                active: true,
                elapsed: 0,
                duration: 0.25,
                moves: violators,
              };
              setPassBanner(STRINGS.matchHud.penaltyBoxReturnNotice);
              setStatusMessage(STRINGS.matchHud.penaltyBoxReturnNotice);
              setTimeout(() => setPassBanner(null), 2000);
              return;
            }
          }

          saveOutfieldSafePositions(g.disks);

          g.shotResolved = true;
          const ctx = g.activeShotContext;
          g.activeShotContext = null;
          const shotTeam = (ctx?.shotTeam ?? g.turn) as 0 | 1;
          const shooterId = ctx?.shooterPlayerId ?? 0;

          // Check Pass Completion (A.3)
          const passRes = checkPassSuccess(
            g.disks,
            shotTeam,
            shooterId,
            null,
            false,
            PASS_MAX_DISTANCE,
            PASS_CONTACT_RADIUS,
            ctx ?? undefined
          );

          if (
            passModeRef.current &&
            passRes.isPass &&
            passRes.receiverPlayerIndex !== undefined &&
            passRes.receiverDiskIndex !== undefined
          ) {
            sound.playPass();
            g.turn = shotTeam;
            g.turnMode = 'PASS_RECEIVER_ONLY';
            g.passReceiverPlayerIndex = passRes.receiverPlayerIndex;
            g.extraShotGrantedThisTurn = true;
            g.turnTimer = SHOT_CLOCK_SECONDS;
            setTurn(shotTeam);
            setTurnTimeLeft(SHOT_CLOCK_SECONDS);

            if (shotTeam === 0) {
              g.stats.passesA += 1;
              setMySlots((prev) =>
                prev.map((sl, idx) => (idx === shooterId ? { ...sl, passes: sl.passes + 1 } : sl))
              );
              g.phase = 'aim';
              updateSelectedPlayer(passRes.receiverPlayerIndex, true);
              const rSlot =
                mySlotsRef.current[passRes.receiverPlayerIndex] ||
                mySlotsRef.current[tSize - 1];
              setPassBanner(`✨ İSABETLİ PAS! ${rSlot.number} ${rSlot.name} — Ekstra Hamle!`);
              setStatusMessage(
                `İsabetli pas! ${rSlot.number} ${rSlot.name} ile tekrar oynayın!`
              );
              setTimeout(() => setPassBanner(null), 1700);
              return;
            } else if (isTwoPlayerRef.current) {
              g.stats.passesB += 1;
              setOppSlots((prev) =>
                prev.map((sl, idx) => (idx === shooterId ? { ...sl, passes: sl.passes + 1 } : sl))
              );
              g.phase = 'aim';
              updateSelectedPlayer(passRes.receiverPlayerIndex, true);
              const rSlot =
                oppSlotsRef.current[passRes.receiverPlayerIndex] ||
                oppSlotsRef.current[tSize - 1];
              setPassBanner(`✨ İSABETLİ PAS! ${rSlot.number} ${rSlot.name} — Ekstra Hamle!`);
              setStatusMessage(
                `İsabetli pas! ${rSlot.number} ${rSlot.name} ile tekrar oynayın!`
              );
              setTimeout(() => setPassBanner(null), 1700);
              return;
            } else {
              g.stats.passesB += 1;
              setOppSlots((prev) =>
                prev.map((sl, idx) => (idx === shooterId ? { ...sl, passes: sl.passes + 1 } : sl))
              );
              g.phase = 'bot_thinking';
              g.waitTimer = 0.48;
              setPassBanner(`⚡ ${oppTeam.n} Pas Bağlantısı!`);
              setStatusMessage(`${oppTeam.n} pas yaptı, atağa devam ediyor...`);
              setTimeout(() => setPassBanner(null), 1400);
              return;
            }
          }

          const nextTeam: 0 | 1 = shotTeam === 0 ? 1 : 0;
          advanceToNextTurn(nextTeam);
        } else if (g.turn === 0 || isTwoPlayerRef.current) {
          setStatusMessage('⚽ Top hareket halinde, pozisyon tamamlanıyor...');
        }
      }
    };

    const render3D = (dt: number) => {
      const g = gameRef.current;
      if (!scene3DRef.current) return;

      const tSize = teamSizeRef.current;
      const curSelectedLocalIdx = selectedPlayerIdxRef.current;
      const activeTeam = g.turn;
      const curSelectedDiskIdx = activeTeam * tSize + curSelectedLocalIdx;
      const curShowTraj = showTrajectoryRef.current;
      const curPassMode = passModeRef.current;
      const curSettings = settingsRef.current;

      // Build stamina tuple [[team0], [team1]] for 3D overhead stamina bars (C.8)
      const staminaTuple: [number[], number[]] = [
        mySlotsRef.current.map((s) => s.stamina),
        oppSlotsRef.current.map((s) => s.stamina),
      ];

      const emptyAim: AimVisualState = {
        isDragging: false,
        selectedPlayerIdx: curSelectedLocalIdx,
        pullDistance: 0,
        maxPullDistance: MAX_PULL_DISTANCE,
        aimDirX: 0,
        aimDirY: -1,
        powerRatio: 0,
        passTargetDiskIdx: null,
        playerTrajectory: [],
        ballTrajectory: [],
        willHitBall: false,
        showShotDirection: curShowTraj,
      };

      // C.11: During first 3.0s of goal_pause (4.5 -> 1.5), play back the recorded 3D slow-motion replay
      if (
        g.phase === 'goal_pause' &&
        g.waitTimer > 1.5 &&
        goalReplayFramesRef.current.length > 0
      ) {
        const frames = goalReplayFramesRef.current;
        const progress = Math.max(0, Math.min(1, (4.5 - g.waitTimer) / 3.0));
        const frameIdx = Math.min(
          frames.length - 1,
          Math.floor(progress * (frames.length - 1))
        );
        const snap = frames[frameIdx];

        scene3DRef.current.updateAndRender({
          disks: snap.disks,
          teamA: myTeam,
          teamB: oppTeam,
          turn: g.turn,
          turnMode: g.turnMode,
          passReceiverPlayerIndex: g.passReceiverPlayerIndex,
          phase: 'goal_pause',
          lastScoringTeam: g.lastScoringTeam,
          replayMode: 'replay',
          scorerDiskIdx: goalScorerDiskIdxRef.current,
          aimState: emptyAim,
          botAimInfo: null,
          closingDefenderIndices: [],
          cameraShake: g.cameraShake,
          stadiumTime: curSettings.stadiumTime,
          cameraMode: curSettings.cameraMode,
          graphicsQuality: curSettings.graphicsQuality,
          freeKickTarget: null,
          score: g.score,
          playerStamina: staminaTuple,
          ballStyle: curSettings.selectedBallStyle,
          ringStyle: curSettings.selectedRingStyle,
          dt,
        });
        return;
      }

      // Compute human aim visual state if in 'aim' or 'penalty_aim' phase
      let aimState = emptyAim;
      const selDisk = g.disks[curSelectedDiskIdx];
      const ball = g.disks[g.disks.length - 1];
      if (
        (g.phase === 'aim' || g.phase === 'penalty_aim') &&
        (g.turn === 0 || isTwoPlayerRef.current) &&
        selDisk &&
        ball
      ) {
        const pen = penaltyStateRef.current;
        if (g.phase === 'penalty_aim' && pen && pen.stage === 'shooter_aim' && g.isDragging) {
          const rawDx = g.dragStartX - g.dragCurrentX;
          const rawDy = g.dragStartY - g.dragCurrentY;
          const rawDist = Math.hypot(rawDx, rawDy);
          const pullDist = Math.min(MAX_PULL_DISTANCE, rawDist);
          const rawDirX = rawDist > 0.01 ? rawDx / rawDist : 0;
          const rawDirY = rawDist > 0.01 ? rawDy / rawDist : -1;
          const clamped = clampPenaltyAimDirection(rawDirX, rawDirY, ball.x, ball.y);
          const powerRatio = pullDist / MAX_PULL_DISTANCE;
          const penBallSpeed = 720 + Math.max(0.25, powerRatio) * 340;
          const penSpin = clamped.aimDirX * 2.1;

          // In 2P penalty mode, hide the exact corner trajectory dots so the defending player watching can't see the corner
          const bTraj = isTwoPlayerRef.current
            ? []
            : calculateTrajectoryForecast(
                ball.x,
                ball.y,
                clamped.aimDirX * penBallSpeed,
                clamped.aimDirY * penBallSpeed,
                ball.r,
                16,
                0.025,
                penSpin
              );

          aimState = {
            isDragging: true,
            selectedPlayerIdx: curSelectedLocalIdx,
            pullDistance: pullDist,
            maxPullDistance: MAX_PULL_DISTANCE,
            aimDirX: isTwoPlayerRef.current ? 0 : clamped.aimDirX,
            aimDirY: -1,
            powerRatio,
            passTargetDiskIdx: null,
            playerTrajectory: [],
            ballTrajectory: bTraj,
            willHitBall: true,
            showShotDirection: !isTwoPlayerRef.current && curShowTraj,
            anchorAtBall: true,
          };
        } else if (g.phase === 'aim' && g.isDragging && isFreeKickModeRef.current) {
          const rawDx = g.dragStartX - g.dragCurrentX;
          const rawDy = g.dragStartY - g.dragCurrentY;
          const rawDist = Math.hypot(rawDx, rawDy);
          const pullDist = Math.min(MAX_PULL_DISTANCE, rawDist);
          const aimDirX = rawDist > 0.01 ? rawDx / rawDist : 0;
          const aimDirY = rawDist > 0.01 ? rawDy / rawDist : -1;
          const powerRatio = pullDist / MAX_PULL_DISTANCE;
          const fkSpeed = 540 + Math.max(0.2, powerRatio) * 430;
          const fkSpin =
            freeKickCurveRef.current === 'left'
              ? -2.85
              : freeKickCurveRef.current === 'right'
              ? 2.85
              : 0;
          const bTraj = calculateTrajectoryForecast(
            ball.x,
            ball.y,
            aimDirX * fkSpeed,
            aimDirY * fkSpeed,
            ball.r,
            18,
            0.025,
            fkSpin
          );
          aimState = {
            isDragging: true,
            selectedPlayerIdx: curSelectedLocalIdx,
            pullDistance: pullDist,
            maxPullDistance: MAX_PULL_DISTANCE,
            aimDirX,
            aimDirY,
            powerRatio,
            passTargetDiskIdx: null,
            playerTrajectory: [],
            ballTrajectory: bTraj,
            willHitBall: true,
            showShotDirection: curShowTraj,
            anchorAtBall: true,
          };
        } else if (g.phase === 'aim' && g.isDragging) {
          const rawDx = g.dragStartX - g.dragCurrentX;
          const rawDy = g.dragStartY - g.dragCurrentY;
          const rawDist = Math.hypot(rawDx, rawDy);
          const pullDist = Math.min(MAX_PULL_DISTANCE, rawDist);
          const aimDirX = rawDist > 0.01 ? rawDx / rawDist : 0;
          const aimDirY = rawDist > 0.01 ? rawDy / rawDist : -1;
          const powerRatio = pullDist / MAX_PULL_DISTANCE;
          const curArmed = armedAbilityRef.current;

          const passTarget =
            curPassMode && curArmed !== 'super_shot'
              ? findValidPassTarget(
                  g.disks,
                  activeTeam,
                  curSelectedLocalIdx,
                  aimDirX,
                  aimDirY,
                  PASS_MAX_DISTANCE,
                  PASS_CONTACT_RADIUS
                )
              : null;

          const shooterInRadius = canPlayerControlBall(selDisk, ball, PASS_CONTACT_RADIUS);
          const isDirectPass = Boolean(passTarget && shooterInRadius);
          const previewSpin =
            curArmed === 'curved_pass'
              ? isDirectPass && passTarget
                ? g.disks[passTarget.diskIndex].x >= ball.x
                  ? 1.45
                  : -1.45
                : 3.6 * (selDisk.x < CENTER_X ? 1 : -1)
              : 0;

          const impulse = calculateShotPower(
            pullDist,
            selDisk.roleId || 8,
            selDisk.y,
            activeTeam,
            curArmed
          );
          const pTraj = calculateTrajectoryForecast(
            selDisk.x,
            selDisk.y,
            aimDirX * impulse,
            aimDirY * impulse,
            selDisk.r,
            12,
            0.024,
            0,
            false
          );
          const ballPred = predictBallImpactDirection(
            selDisk,
            ball,
            aimDirX,
            aimDirY,
            powerRatio,
            isDirectPass,
            passTarget ? g.disks[passTarget.diskIndex].x - ball.x : undefined,
            passTarget ? g.disks[passTarget.diskIndex].y - ball.y : undefined,
            previewSpin
          );

          aimState = {
            isDragging: true,
            selectedPlayerIdx: curSelectedLocalIdx,
            pullDistance: pullDist,
            maxPullDistance: MAX_PULL_DISTANCE,
            aimDirX,
            aimDirY,
            powerRatio,
            passTargetDiskIdx: passTarget ? passTarget.diskIndex : null,
            playerTrajectory: pTraj,
            ballTrajectory: ballPred.ballTrajectory,
            willHitBall: ballPred.willHitBall,
            showShotDirection: curShowTraj,
            anchorAtBall: false,
          };
        }
      }

      const scenePhase =
        g.phase === 'aim' ||
        g.phase === 'move' ||
        g.phase === 'bot_thinking' ||
        g.phase === 'bot_aiming' ||
        g.phase === 'goal_pause' ||
        g.phase === 'penalty_aim' ||
        g.phase === 'penalty_move' ||
        g.phase === 'penalty_result'
          ? g.phase
          : 'aim';

      const activeFkScenario = isFreeKickModeRef.current
        ? FREE_KICK_SCENARIOS[freeKickShotIdxRef.current % FREE_KICK_SCENARIOS.length]
        : null;

      scene3DRef.current.updateAndRender({
        disks: g.disks,
        teamA: myTeam,
        teamB: oppTeam,
        turn: g.turn,
        turnMode: g.turnMode,
        passReceiverPlayerIndex: g.passReceiverPlayerIndex,
        phase: scenePhase,
        lastScoringTeam: g.lastScoringTeam,
        replayMode: g.phase === 'goal_pause' ? 'celebration' : null,
        scorerDiskIdx: goalScorerDiskIdxRef.current,
        aimState,
        botAimInfo: g.botDecision
          ? {
              diskIdx: g.botDecision.diskIdx,
              vx: g.botDecision.vx,
              vy: g.botDecision.vy,
              trajPoints: g.botDecision.trajPoints,
            }
          : null,
        closingDefenderIndices: g.closingDefenderIndices,
        cameraShake: g.cameraShake,
        stadiumTime: curSettings.stadiumTime,
        cameraMode: curSettings.cameraMode,
        graphicsQuality: curSettings.graphicsQuality,
        freeKickTarget: activeFkScenario
          ? {
              active: true,
              x: activeFkScenario.targetX,
              zHeight: activeFkScenario.targetZHeight,
              hitFlash: freeKickAttemptMetaRef.current.targetHit,
            }
          : null,
        score: g.score,
        playerStamina: staminaTuple,
        ballStyle: curSettings.selectedBallStyle,
        ringStyle: curSettings.selectedRingStyle,
        dt,
      });
    };

    const resetTimingAccumulators = () => {
      lastTime = performance.now();
      const g = gameRef.current;
      g.physicsAccumulator = 0;
      g.replaySampleAccumulator = 0;
      g.hitstopTimer = 0;
    };

    const handleVisibilityChange = () => {
      resetTimingAccumulators();
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('focus', resetTimingAccumulators);
    window.addEventListener('blur', resetTimingAccumulators);

    const loop = (now: number) => {
      const rawElapsed = (now - lastTime) / 1000;
      lastTime = now;

      if (
        isPausedRef.current ||
        gameRef.current.phase === 'halftime_pause' ||
        rawElapsed > 0.25
      ) {
        gameRef.current.physicsAccumulator = 0;
        gameRef.current.replaySampleAccumulator = 0;
        gameRef.current.hitstopTimer = 0;
      }

      const dt = Math.max(0.001, Math.min(0.05, rawElapsed));

      updateLoop(dt);
      render3D(dt);

      animationFrameId = requestAnimationFrame(loop);
    };

    animationFrameId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(animationFrameId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('focus', resetTimingAccumulators);
      window.removeEventListener('blur', resetTimingAccumulators);
    };
  }, [
    myTeam,
    oppTeam,
    resolvedKits,
    setupPositions,
    setupFreeKickAttempt,
    computeMatchMVP,
    updateSelectedPlayer,
    executePenaltyKickLaunch,
  ]);

  const handleSkipReplay = useCallback(() => {
    const g = gameRef.current;
    if (g.phase === 'goal_pause') {
      g.waitTimer = 0.01;
      setGoalBanner(null);
      haptics.vibrateTap();
    }
  }, []);

  // Pointer & Pinch-Zoom Events on 3D Viewport
  const getPitchCoords = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scene3DRef.current) {
      return scene3DRef.current.screenToPitchCoords(e.clientX, e.clientY);
    }
    return { x: CENTER_X, y: CENTER_Y };
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && scene3DRef.current) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchStartDistRef.current = Math.hypot(dx, dy);
      pinchStartZoomRef.current = scene3DRef.current.getPinchZoom();
      gameRef.current.isDragging = false;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (
      e.touches.length === 2 &&
      pinchStartDistRef.current !== null &&
      scene3DRef.current
    ) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      if (pinchStartDistRef.current > 10) {
        const ratio = dist / pinchStartDistRef.current;
        const newZoom = scene3DRef.current.setPinchZoom(pinchStartZoomRef.current * ratio);
        setZoomIndicator(Math.round(newZoom * 100));
      }
    }
  };

  const handleTouchEnd = () => {
    if (pinchStartDistRef.current !== null) {
      pinchStartDistRef.current = null;
      setTimeout(() => setZoomIndicator(null), 900);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!scene3DRef.current) return;
    const cur = scene3DRef.current.getPinchZoom();
    const next = scene3DRef.current.setPinchZoom(cur - e.deltaY * 0.0008);
    setZoomIndicator(Math.round(next * 100));
    setTimeout(() => setZoomIndicator(null), 900);
  };

  const handleCancelShot = useCallback(() => {
    const g = gameRef.current;
    if (!g.isDragging) return;
    g.isDragging = false;
    setDragCancelUi({ active: false, inCancelZone: false });
    setStatusMessage('✋ Atış iptal edildi — Yeniden nişan alabilirsiniz.');
    haptics.vibrateTap();
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    sound.unlockAudio();
    if (pinchStartDistRef.current !== null) return;
    const g = gameRef.current;
    if (isPausedRef.current || g.phase === 'halftime_pause') return;

    // 3D Penalty Shootout Pointer Handling
    if (g.phase === 'penalty_aim' || g.phase === 'penalty_move') {
      const { x, y } = getPitchCoords(e);
      const pen = penaltyStateRef.current;
      if (!pen) return;

      // If in 2-Player keeper choice stage, ignore canvas drag (keeper chooses via the 3 dive buttons)
      if (pen.stage === 'keeper_choice') return;

      // If AI is shooting against human keeper, let human drag keeper along top goal line
      if (pen.kickingTeam === 1 && !isTwoPlayerRef.current) {
        g.isDragging = true;
        g.dragStartX = x;
        g.dragStartY = y;
        g.dragStartClientX = e.clientX;
        g.dragStartClientY = e.clientY;
        g.dragCurrentX = x;
        g.dragCurrentY = y;
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      if (
        g.phase === 'penalty_aim' &&
        pen.stage === 'shooter_aim' &&
        (pen.kickingTeam === 0 || isTwoPlayerRef.current)
      ) {
        const tSize = teamSizeRef.current;
        const shooterIdx = pen.kickingTeam * tSize + (tSize - 1);
        const shooterDisk = g.disks[shooterIdx];
        if (shooterDisk) {
          updateSelectedPlayer(tSize - 1, true);
          g.isDragging = true;
          g.dragStartX = x;
          g.dragStartY = y;
          g.dragStartClientX = e.clientX;
          g.dragStartClientY = e.clientY;
          g.dragCurrentX = x;
          g.dragCurrentY = y;
          setDragCancelUi({ active: true, inCancelZone: true });
          e.currentTarget.setPointerCapture(e.pointerId);
        }
      }
      return;
    }

    if (g.phase !== 'aim') return;
    if (g.turn === 1 && !isTwoPlayerRef.current) return;

    const tSize = teamSizeRef.current;
    const activeTeam = g.turn;
    const teamOffset = activeTeam * tSize;
    const slots = activeTeam === 0 ? mySlotsRef.current : oppSlotsRef.current;
    const { x, y } = getPitchCoords(e);

    // Check if the user tapped one of their own players on the pitch (including goalkeeper, within d.r + 24)
    for (let i = 0; i < tSize; i++) {
      const d = g.disks[teamOffset + i];
      if (!d) continue;
      if (g.turnMode === 'PASS_RECEIVER_ONLY' && g.passReceiverPlayerIndex !== i) continue;
      const dist = Math.hypot(x - d.x, y - d.y);
      if (dist <= d.r + 24) {
        updateSelectedPlayer(i, true);
        g.isDragging = true;
        g.dragStartX = x;
        g.dragStartY = y;
        g.dragStartClientX = e.clientX;
        g.dragStartClientY = e.clientY;
        g.dragCurrentX = x;
        g.dragCurrentY = y;
        setDragCancelUi({ active: true, inCancelZone: true });
        const slot = slots[i];
        setStatusMessage(
          `${slot.number} ${slot.name} (${slot.roleTitle}) seçildi — Geriye çekip bırakarak vurun!`
        );
        sound.playSelection();
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }
    }

    // Relative drag-to-aim from anywhere on the screen using the currently selected player
    const rawActiveLocalIdx =
      g.turnMode === 'PASS_RECEIVER_ONLY' && g.passReceiverPlayerIndex !== null
        ? g.passReceiverPlayerIndex
        : selectedPlayerIdxRef.current;
    const activeLocalIdx = Math.max(0, Math.min(tSize - 1, rawActiveLocalIdx));
    const selectedDisk = g.disks[teamOffset + activeLocalIdx];
    if (selectedDisk) {
      g.isDragging = true;
      g.dragStartX = x;
      g.dragStartY = y;
      g.dragStartClientX = e.clientX;
      g.dragStartClientY = e.clientY;
      g.dragCurrentX = x;
      g.dragCurrentY = y;
      setDragCancelUi({ active: true, inCancelZone: true });
      e.currentTarget.setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (pinchStartDistRef.current !== null) return;
    const g = gameRef.current;
    if (!g.isDragging) return;
    if (scene3DRef.current) {
      const startPt = scene3DRef.current.screenToPitchCoords(
        g.dragStartClientX,
        g.dragStartClientY
      );
      g.dragStartX = startPt.x;
      g.dragStartY = startPt.y;
    }
    const { x, y } = getPitchCoords(e);
    g.dragCurrentX = x;
    g.dragCurrentY = y;
    const pullDist = Math.hypot(g.dragStartX - x, g.dragStartY - y);
    const inCancel = pullDist < 12;
    setDragCancelUi((prev) =>
      prev.active && prev.inCancelZone === inCancel
        ? prev
        : { active: true, inCancelZone: inCancel }
    );
  };

  const handlePointerUp = () => {
    const g = gameRef.current;
    if (!g.isDragging) return;
    g.isDragging = false;
    setDragCancelUi({ active: false, inCancelZone: false });

    // 3D Penalty Shootout Shot Release (Unmissable direct ball kick + 2P Keeper Dive Stage)
    if (g.phase === 'penalty_aim') {
      const pen = penaltyStateRef.current;
      if (!pen || pen.stage !== 'shooter_aim') return;
      if (pen.kickingTeam === 1 && !isTwoPlayerRef.current) return;

      const ball = g.disks[g.disks.length - 1];
      if (!ball) return;

      const rawDx = g.dragStartX - g.dragCurrentX;
      const rawDy = g.dragStartY - g.dragCurrentY;
      const rawDist = Math.hypot(rawDx, rawDy);
      const pullDist = Math.min(MAX_PULL_DISTANCE, rawDist);
      if (pullDist < 12) return;

      const rawDirX = rawDx / rawDist;
      const rawDirY = rawDy / rawDist;
      const clamped = clampPenaltyAimDirection(rawDirX, rawDirY, ball.x, ball.y);
      const lockedShot: PenaltyLockedShot = {
        aimDirX: clamped.aimDirX,
        aimDirY: clamped.aimDirY,
        pullDist,
        spin: clamped.aimDirX * 2.1,
      };

      if (isTwoPlayerRef.current) {
        // 2-Player Mode Stage 2: Lock shot secretly and ask defending player to pick keeper dive corner!
        const defendingTeamName = pen.kickingTeam === 0 ? oppTeam.n : myTeam.n;
        const nextPen: PenaltyShootoutState = {
          ...pen,
          stage: 'keeper_choice',
          lockedShot,
          lastResultText: `🧤 2. Aşama: ${defendingTeamName} Kalecisi Atlayacağı Köşeyi Seçiyor!`,
        };
        penaltyStateRef.current = nextPen;
        setPenaltyState(nextPen);
        g.turnTimer = 8;
        setTurnTimeLeft(8);
        sound.playSelection();
        haptics.vibrateTap();
        setStatusMessage(`🧤 ${defendingTeamName}: Kalecinin atlayacağı yönü seçin!`);
        return;
      }

      // 1-Player Mode: Launch penalty kick immediately
      executePenaltyKickLaunch(pen.kickingTeam, lockedShot);
      return;
    }

    if (g.phase !== 'aim') return;
    if (g.turn === 1 && !isTwoPlayerRef.current) return;

    const tSize = teamSizeRef.current;
    const activeTeam = g.turn;
    const teamOffset = activeTeam * tSize;
    const rawActiveLocalIdx =
      g.turnMode === 'PASS_RECEIVER_ONLY' && g.passReceiverPlayerIndex !== null
        ? g.passReceiverPlayerIndex
        : selectedPlayerIdxRef.current;
    const activeLocalIdx = Math.max(0, Math.min(tSize - 1, rawActiveLocalIdx));
    const diskIdx = teamOffset + activeLocalIdx;
    const disk = g.disks[diskIdx];
    const ball = g.disks[g.disks.length - 1];
    if (!disk || !ball) return;

    const rawDx = g.dragStartX - g.dragCurrentX;
    const rawDy = g.dragStartY - g.dragCurrentY;
    const rawDist = Math.hypot(rawDx, rawDy);
    const pullDist = Math.min(MAX_PULL_DISTANCE, rawDist);

    // Cancel shot if drag distance is < 12px (Cancel Zone)
    if (pullDist < 12) return;

    let aimDirX = rawDx / rawDist;
    let aimDirY = rawDy / rawDist;

    // "🎯 Frikik & Hedef" Mode Shot Release: Direct ball launch with selected curve (Sol / Düz / Sağ) & loft
    if (isFreeKickModeRef.current) {
      const powerRatio = Math.max(0.2, Math.min(1, pullDist / MAX_PULL_DISTANCE));
      const ballSpeed = 540 + powerRatio * 430;
      const fkSpin =
        freeKickCurveRef.current === 'left'
          ? -2.85
          : freeKickCurveRef.current === 'right'
          ? 2.85
          : 0;

      // Place shooter right behind the ball with follow-through kick animation
      disk.x = ball.x - aimDirX * (disk.r + ball.r + 3);
      disk.y = ball.y - aimDirY * (disk.r + ball.r + 3);
      disk.vx = aimDirX * 135;
      disk.vy = aimDirY * 135;
      disk.animState = 'kick';
      disk.animTimer = 0.45;

      ball.vx = aimDirX * ballSpeed;
      ball.vy = aimDirY * ballSpeed;
      ball.vz = 75 + powerRatio * 125;
      ball.spin = fkSpin;

      g.activeShotContext = {
        shotTeam: 0,
        shooterPlayerId: activeLocalIdx,
        shotType: 'shot',
        shooterWasInInteractionRadius: true,
        shooterTouchedBall: true,
        lastTouchTeam: 0,
        lastTouchPlayerId: activeLocalIdx,
        ballStartX: ball.x,
        ballStartY: ball.y,
        aimDirX,
        aimDirY,
        extraShotAlreadyGranted: true,
        passDisabled: true,
      };
      g.lastScorerDiskIdx = diskIdx;
      g.shotResolved = false;
      g.physicsAccumulator = 0;
      freeKickAttemptMetaRef.current.moveElapsed = 0;
      sound.playKick(powerRatio);
      haptics.vibrateTap();
      g.phase = 'move';
      setStatusMessage('⚽ Frikik vuruşu yapıldı!');
      return;
    }

    const slots = activeTeam === 0 ? mySlotsRef.current : oppSlotsRef.current;
    const teamRating = activeTeam === 0 ? myTeam.r : oppTeam.r;
    const slot = slots[activeLocalIdx];
    const shooterStamina = slot?.stamina ?? 100;
    const effStats = getPlayerEffectiveStats(
      activeLocalIdx,
      teamRating,
      shooterStamina,
      tSize,
      slot?.statsBonus
    );
    const staminaTierMult = getStaminaPowerMultiplier(shooterStamina);
    const statPowerMult = (0.88 + effStats.shoot * 0.002) * staminaTierMult;

    // Low stamina (< 40%) introduces slight aim deviation on shots
    if (shooterStamina < 40) {
      const jitterAngle = (Math.random() - 0.5) * 0.11;
      const cosJ = Math.cos(jitterAngle);
      const sinJ = Math.sin(jitterAngle);
      const jx = aimDirX * cosJ - aimDirY * sinJ;
      const jy = aimDirX * sinJ + aimDirY * cosJ;
      aimDirX = jx;
      aimDirY = jy;
    }

    // Save safe pre-shot positions of all outfield players currently outside both penalty boxes
    saveOutfieldSafePositions(g.disks);

    const curArmed = armedAbilityRef.current;

    const passTarget =
      passModeRef.current && curArmed !== 'super_shot'
        ? findValidPassTarget(
            g.disks,
            activeTeam,
            activeLocalIdx,
            aimDirX,
            aimDirY,
            PASS_MAX_DISTANCE,
            PASS_CONTACT_RADIUS
          )
        : null;

    const shooterInRadius = canPlayerControlBall(disk, ball, PASS_CONTACT_RADIUS);

    if (passTarget && shooterInRadius) {
      const targetTm = g.disks[passTarget.diskIndex];
      const kickOriginX = ball.x;
      const kickOriginY = ball.y;
      const toTmX = targetTm.x - ball.x;
      const toTmY = targetTm.y - ball.y;
      const distBallToTm = Math.hypot(toTmX, toTmY) || 1;
      const passDirX = toTmX / distBallToTm;
      const passDirY = toTmY / distBallToTm;

      g.activeShotContext = {
        shotTeam: activeTeam,
        shooterPlayerId: activeLocalIdx,
        shotType: 'pass',
        shooterWasInInteractionRadius: true,
        shooterTouchedBall: true,
        lastTouchTeam: activeTeam,
        lastTouchPlayerId: activeLocalIdx,
        ballStartX: kickOriginX,
        ballStartY: kickOriginY,
        aimDirX: passDirX,
        aimDirY: passDirY,
        extraShotAlreadyGranted: g.extraShotGrantedThisTurn,
        passDisabled: !passModeRef.current,
        activeAbility: curArmed ?? undefined,
      };

      disk.vx = passDirX * 30;
      disk.vy = passDirY * 30;
      const passSpeed = Math.min(620, distBallToTm * 1.85 + 140) * staminaTierMult;
      ball.vx = passDirX * passSpeed;
      ball.vy = passDirY * passSpeed;
      if (curArmed === 'curved_pass') {
        ball.spin = targetTm.x >= ball.x ? 1.45 : -1.45;
      }
    } else {
      const impulse =
        calculateShotPower(
          pullDist,
          disk.roleId || 8,
          disk.y,
          activeTeam,
          curArmed
        ) * statPowerMult;
      disk.vx = aimDirX * impulse;
      disk.vy = aimDirY * impulse;

      g.activeShotContext = {
        shotTeam: activeTeam,
        shooterPlayerId: activeLocalIdx,
        shotType: 'shot',
        shooterWasInInteractionRadius: shooterInRadius,
        shooterTouchedBall: false,
        lastTouchTeam: null,
        lastTouchPlayerId: null,
        ballStartX: ball.x,
        ballStartY: ball.y,
        aimDirX,
        aimDirY,
        extraShotAlreadyGranted: g.extraShotGrantedThisTurn,
        passDisabled: !passModeRef.current,
        activeAbility: curArmed ?? undefined,
      };
    }

    // Consume armed ability if used on this shot
    if (curArmed) {
      setUsedAbilities((prev) => ({
        ...prev,
        [activeTeam]: { ...prev[activeTeam], [curArmed]: true },
      }));
      setArmedAbility(null);
      armedAbilityRef.current = null;
    }

    // Shooter loses -7 stamina; teammates who didn't shoot passively recover +2 stamina
    const updateTeamStamina = (prev: PlayerMatchSlot[]) =>
      prev.map((s, idx) => {
        if (idx === activeLocalIdx) {
          return { ...s, stamina: Math.max(20, s.stamina - 7) };
        }
        return { ...s, stamina: Math.min(100, s.stamina + 2) };
      });

    if (activeTeam === 0) {
      setMySlots(updateTeamStamina);
      g.stats.shotsA += 1;
    } else {
      setOppSlots(updateTeamStamina);
      g.stats.shotsB += 1;
    }
    g.lastScorerDiskIdx = diskIdx;
    g.shotResolved = false;
    g.closingDefenderIndices = [];
    g.physicsAccumulator = 0;

    sound.playKick(pullDist / MAX_PULL_DISTANCE);
    g.phase = 'move';
    setStatusMessage('⚽ Top hareket halinde, pozisyon tamamlanıyor...');
  };

  const handleSelectRoleButton = (roleIdx: number) => {
    const g = gameRef.current;
    if (g.phase !== 'aim') return;
    if (g.turn === 1 && !isTwoPlayerRef.current) return;
    if (g.turnMode === 'PASS_RECEIVER_ONLY' && g.passReceiverPlayerIndex !== roleIdx) return;
    updateSelectedPlayer(roleIdx, true);
    const slots = g.turn === 0 ? mySlotsRef.current : oppSlotsRef.current;
    const slot = slots[roleIdx];
    sound.playSelection();
    haptics.vibrateTap();
    if (slot) {
      setStatusMessage(
        `${slot.number} ${slot.name} (${slot.roleTitle}) seçildi — Sahada sürükleyerek nişan alın!`
      );
    }
  };

  // Active Team Formation Change (Queues formation for next kickoff/halftime instead of mid-play teleporting)
  const handleFormationSelect = (formIdx: number) => {
    const newForm = teamFormations[formIdx];
    if (!newForm) return;
    const g = gameRef.current;
    const activeTeam: 0 | 1 = isTwoPlayerRef.current && g.turn === 1 ? 1 : 0;
    const isAtHalftime = g.phase === 'halftime_pause' || showHalftimeModal;

    if (activeTeam === 0) {
      if (onChangeFormation) onChangeFormation(formIdx);
      if (isAtHalftime) {
        setCurrentFormation(newForm);
        currentFormationRef.current = newForm;
        pendingFormationRef.current = null;
        setPendingFormation(null);
      } else {
        pendingFormationRef.current = newForm;
        setPendingFormation(newForm);
      }
    } else {
      if (isAtHalftime) {
        setCurrentOppFormation(newForm);
        oppFormationRef.current = newForm;
        pendingOppFormationRef.current = null;
        setPendingOppFormation(null);
      } else {
        pendingOppFormationRef.current = newForm;
        setPendingOppFormation(newForm);
      }
    }

    setShowTacticsModal(false);
    sound.playSelection();
    haptics.vibrateTap();
    if (isAtHalftime) {
      setPassBanner(
        `📋 Devre Arası Dizilişi Güncellendi (${activeTeam === 0 ? myTeam.n : oppTeam.n}): ${newForm.shortLabel}`
      );
    } else {
      setPassBanner(
        `📋 Yeni diziliş (${newForm.shortLabel}) bir sonraki santra / devre arasında uygulanacak`
      );
    }
    setTimeout(() => setPassBanner(null), 2400);
  };

  const handleRestartMatch = () => {
    const g = gameRef.current;
    const totSecs = totalMatchSecondsRef.current;
    g.score = [0, 0];
    g.matchTimer = totSecs;
    g.halftimeTriggered = false;
    g.extraTimeTriggered = false;
    g.physicsAccumulator = 0;
    g.penaltyBoxReturnAnim = null;
    g.stats = {
      shotsA: 0,
      shotsB: 0,
      passesA: 0,
      passesB: 0,
      savesA: 0,
      savesB: 0,
      possessionA: 1,
      possessionB: 1,
      goalsList: [],
      mvpName: '',
      mvpTeamName: '',
      mvpReason: '',
    };
    pendingFormationRef.current = null;
    pendingOppFormationRef.current = null;
    setPendingFormation(null);
    setPendingOppFormation(null);
    setShowHalftimeModal(false);
    setScore([0, 0]);
    lastDisplayedMatchTimeRef.current = totSecs;
    setMatchTimeLeft(totSecs);
    setIsExtraTime(false);
    setPenaltyState(null);
    penaltyStateRef.current = null;
    setSummaryData(null);
    setIsPaused(false);
    setMySlots(createInitialSlots(myTeam.id, teamSize));
    setOppSlots(createInitialSlots(oppTeam.id, teamSize));
    setSubsRemaining(3);
    setUsedSubIds([]);
    setSubsRemainingB(3);
    setUsedSubIdsB([]);
    setUsedAbilities({
      0: { super_shot: false, curved_pass: false },
      1: { super_shot: false, curved_pass: false },
    });
    setArmedAbility(null);
    if (isFreeKickModeRef.current) {
      freeKickShotIdxRef.current = 0;
      freeKickScoreRef.current = 0;
      freeKickStreakRef.current = 0;
      freeKickGoalsRef.current = 0;
      freeKickTargetHitsRef.current = 0;
      setFreeKickShotIdx(0);
      setFreeKickScore(0);
      setFreeKickStreak(0);
      setFreeKickGoals(0);
      setFreeKickTargetHits(0);
      setFreeKickNewRecord(false);
      setFreeKickSummaryOpen(false);
      setupFreeKickAttempt(0);
    } else {
      setupPositions(0, 'KULLANICI_YENIDEN_BASLAT');
    }
    sound.playWhistle(true);
  };

  const footballMinute = formatFootballMatchMinute(
    matchTimeLeft,
    totalMatchSeconds,
    isExtraTime
  );

  const activeHumanTeam: 0 | 1 = isTwoPlayer && turn === 1 ? 1 : 0;
  const activeSlots = activeHumanTeam === 0 ? mySlots : oppSlots;
  const activeTeamObj = activeHumanTeam === 0 ? myTeam : oppTeam;
  const activeSubsRemaining = activeHumanTeam === 0 ? subsRemaining : subsRemainingB;
  const activeUsedSubIds = activeHumanTeam === 0 ? usedSubIds : usedSubIdsB;
  const activeDisplayedFormation =
    activeHumanTeam === 0 ? currentFormation : currentOppFormation;
  const activePendingFormation =
    activeHumanTeam === 0 ? pendingFormation : pendingOppFormation;
  const isHumanTurnNow = turn === 0 || isTwoPlayer;
  const selectedSlot = activeSlots[selectedPlayerIdx] || activeSlots[activeSlots.length - 1];
  const selectedStats = getPlayerEffectiveStats(
    selectedPlayerIdx,
    activeTeamObj.r,
    selectedSlot?.stamina ?? 100,
    teamSize,
    selectedSlot?.statsBonus
  );

  const cameraShortLabel =
    settings.cameraMode === 'tactical'
      ? 'Taktik'
      : settings.cameraMode === 'follow'
      ? 'Top Takibi'
      : settings.cameraMode === 'action'
      ? 'Aksiyon'
      : settings.cameraMode === 'topdown'
      ? 'Kuşbakışı'
      : settings.cameraMode === 'turntable'
      ? '180° Tur'
      : 'Yayın';

  return (
    <div className="flex flex-col items-center justify-between w-full h-full bg-zinc-950 select-none overflow-hidden">
      {/* Top Broadcast Scoreboard Bar */}
      <div className="w-full bg-zinc-900/95 border-b border-zinc-800 px-2.5 py-1.5 z-10 shadow-lg shrink-0">
        <div className="max-w-3xl mx-auto flex flex-col gap-1">
          {/* Row 1: Round & Full Formation Name + 3 Simplified Controls */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap min-w-0">
              <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 bg-amber-500/10 border border-amber-500/30 px-2 py-0.5 rounded">
                {roundLabel}
              </span>
              <button
                onClick={() => setShowTacticsModal(true)}
                className="text-[10px] font-bold text-emerald-300 bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 px-2 py-0.5 rounded cursor-pointer transition-colors"
                title="Diziliş ve Taktiği Değiştir"
              >
                📋 {activeDisplayedFormation.shortLabel}
                {activePendingFormation ? ` ➔ ${activePendingFormation.shortLabel}` : ''}
              </button>
              {resolvedKits.isClashResolved && (
                <span className="text-[9px] font-bold text-sky-300 bg-sky-500/10 border border-sky-500/30 px-1.5 py-0.5 rounded">
                  👕 Deplasman Forması
                </span>
              )}
              {isExtraTime && (
                <span className="text-[10px] bg-amber-500 text-zinc-950 px-1.5 py-0.5 rounded font-black">
                  UZATMA
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={cycleCameraMode}
                title="Kamera Açısını Değiştir (6 Kamera Modu)"
                className="h-8 px-2.5 rounded-lg flex items-center gap-1 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 text-[11px] font-bold transition-colors cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5 shrink-0" />
                <span>{cameraShortLabel}</span>
              </button>

              <button
                onClick={() => handleUpdateSettings({ soundEnabled: !settings.soundEnabled })}
                title={settings.soundEnabled ? 'Sesi Kapat' : 'Sesi Aç'}
                className="w-8 h-8 rounded-lg flex items-center justify-center bg-zinc-800 hover:bg-zinc-700 text-zinc-300 transition-colors cursor-pointer border border-zinc-700"
              >
                {settings.soundEnabled ? (
                  <Volume2 className="w-4 h-4" />
                ) : (
                  <VolumeX className="w-4 h-4 text-red-400" />
                )}
              </button>

              <button
                onClick={() => setIsPaused(true)}
                aria-label="Menü ve Duraklat"
                title="Duraklat & Maç Menüsü"
                className="h-8 px-2.5 rounded-lg flex items-center gap-1 bg-zinc-800 hover:bg-zinc-700 text-amber-400 text-[11px] font-black border border-zinc-700 transition-colors cursor-pointer"
              >
                <Pause className="w-3.5 h-3.5" />
                <span>Menü</span>
              </button>
            </div>
          </div>

          {/* Row 2: Full Team Names & Scoreboard (With Resolved Kit Colors) */}
          <div className="flex items-center justify-between gap-2 bg-zinc-950/90 px-3 py-1 rounded-xl border border-zinc-800">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <span
                className="w-3.5 h-3.5 rounded-sm shrink-0 border border-white/40 shadow-sm"
                style={{
                  background: `linear-gradient(135deg, ${resolvedKits.homePrimary} 50%, ${resolvedKits.homeSecondary} 50%)`,
                }}
              />
              <TeamFlag flag={myTeam.f} className="w-5 h-3.5" />
              <span className="font-black text-xs sm:text-sm text-white leading-tight break-words">
                {myTeam.n}
              </span>
            </div>

            <div className="flex items-center gap-2.5 shrink-0 px-2">
              <span className="text-lg sm:text-xl font-black text-amber-400 font-mono leading-none">
                {score[0]} - {score[1]}
              </span>
              <div className="flex items-center gap-1 bg-zinc-900 px-2 py-0.5 rounded border border-zinc-800">
                <span className="text-[11px] font-mono font-black text-emerald-400">
                  {footballMinute}
                </span>
                <span className="text-zinc-600 text-[10px]">|</span>
                <span
                  className={`text-[11px] font-mono font-bold ${
                    turnTimeLeft <= 3 ? 'text-red-400 animate-pulse' : 'text-zinc-300'
                  }`}
                >
                  {turnTimeLeft}sn
                </span>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 min-w-0 flex-1 text-right">
              <span className="font-black text-xs sm:text-sm text-white leading-tight break-words">
                {oppTeam.n}
              </span>
              <TeamFlag flag={oppTeam.f} className="w-5 h-3.5" />
              <span
                className="w-3.5 h-3.5 rounded-sm shrink-0 border border-white/40 shadow-sm"
                style={{
                  background: `linear-gradient(135deg, ${resolvedKits.awayPrimary} 50%, ${resolvedKits.awaySecondary} 50%)`,
                }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Main 3D WebGL Stadium & Pitch Area */}
      <div className="relative flex-1 w-full flex items-center justify-center overflow-hidden bg-zinc-950">
        <div
          ref={mount3DRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onWheel={handleWheel}
          className="w-full h-full touch-none cursor-grab active:cursor-grabbing"
        />

        {/* Full-Text Top Notification Banner (Fixed h-9 height to prevent layout shifts, zero backdrop-blur over WebGL) */}
        <div className="absolute top-2 inset-x-2 flex flex-col items-center gap-1 pointer-events-none z-20">
          <div className="max-w-lg w-full h-9 min-h-[36px] max-h-[36px] overflow-hidden bg-zinc-950/92 border border-zinc-700/80 px-3 rounded-xl shadow-lg flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1 overflow-hidden">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  turn === 0 ? 'bg-amber-400 animate-ping' : 'bg-cyan-400 animate-ping'
                }`}
              />
              <span className="text-[11px] sm:text-xs font-bold text-zinc-100 truncate">
                {statusMessage}
              </span>
            </div>
            <button
              onClick={() => setShowTutorialModal(true)}
              className="pointer-events-auto shrink-0 text-[10px] font-bold text-sky-300 bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 px-2 py-0.5 rounded-md flex items-center gap-1 cursor-pointer"
              title="Halka Renkleri ve Oyun Rehberi"
            >
              <HelpCircle className="w-3 h-3" />
              <span>Rehber</span>
            </button>
          </div>

          {/* "🎯 Frikik & Hedef" 10-Shot Training Mode Top HUD & Curve (Falso) Selector */}
          {isFreeKickMode && (
            <div className="max-w-lg w-full bg-zinc-950/92 border border-amber-400/70 px-3 py-2 rounded-2xl shadow-xl pointer-events-auto flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-1.5">
                  <span className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-400/50 text-amber-300 font-black">
                    🎯 ATIŞ {freeKickShotIdx + 1} / 10
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-black">
                    PUAN: {freeKickScore}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={`px-2 py-0.5 rounded-md font-black border ${
                      freeKickStreak >= 2
                        ? 'bg-rose-500/25 border-rose-400 text-rose-200 animate-pulse'
                        : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                    }`}
                  >
                    🔥 KOMBO x
                    {freeKickStreak <= 1
                      ? '1'
                      : freeKickStreak === 2
                      ? '1.5'
                      : freeKickStreak === 3
                      ? '2'
                      : '3'}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-700 text-sky-300 font-bold text-[11px]">
                    🏆 REKOR: {freeKickHighScore}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-zinc-800/80">
                <span className="text-[10px] font-black uppercase tracking-wider text-zinc-300">
                  🌀 ŞUT FALSOSU (KAVİS):
                </span>
                <div className="grid grid-cols-3 gap-1.5 flex-1 max-w-[240px]">
                  {(
                    [
                      { id: 'left', label: '↩️ Sol Falso' },
                      { id: 'straight', label: '⬆️ Düz Şut' },
                      { id: 'right', label: '↪️ Sağ Falso' },
                    ] as const
                  ).map((cOpt) => (
                    <button
                      key={cOpt.id}
                      type="button"
                      onClick={() => {
                        setFreeKickCurve(cOpt.id);
                        sound.playSelection();
                      }}
                      className={`py-1 px-2 rounded-lg text-[10px] font-black border transition-all cursor-pointer ${
                        freeKickCurve === cOpt.id
                          ? 'bg-sky-500 text-zinc-950 border-sky-300 shadow'
                          : 'bg-zinc-900 text-zinc-300 border-zinc-700 hover:border-zinc-500'
                      }`}
                    >
                      {cOpt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Live 3D Physics Penalty Shootout Compact Top HUD Scoreboard + Keeper Dive Controls */}
          {penaltyState && penaltyState.active && (
            <div className="max-w-lg w-full bg-zinc-950/92 border-2 border-amber-400 px-3.5 py-2 rounded-2xl shadow-2xl pointer-events-auto">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10px] font-black uppercase tracking-widest text-amber-400">
                  🎯 {STRINGS.penalties.title} • {penaltyState.round}. TUR
                </span>
                <span className="text-xs font-black text-white font-mono bg-zinc-900 px-2.5 py-0.5 rounded-lg border border-zinc-700">
                  {myTeam.n} {penaltyState.myPenScore} - {penaltyState.oppPenScore} {oppTeam.n}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px] mb-1">
                <div className="flex items-center justify-between bg-zinc-900/90 px-2.5 py-1 rounded-lg border border-zinc-800">
                  <span className="font-bold text-zinc-200 truncate">{myTeam.n}</span>
                  <div className="flex gap-1">
                    {[0, 1, 2, 3, 4].map((i) => {
                      const res = penaltyState.historyA[i];
                      return (
                        <span
                          key={i}
                          className={`w-3 h-3 rounded-full border ${
                            res === 'goal'
                              ? 'bg-emerald-500 border-emerald-300'
                              : res === 'miss'
                              ? 'bg-red-500 border-red-300'
                              : 'bg-zinc-800 border-zinc-700'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
                <div className="flex items-center justify-between bg-zinc-900/90 px-2.5 py-1 rounded-lg border border-zinc-800">
                  <span className="font-bold text-zinc-200 truncate">{oppTeam.n}</span>
                  <div className="flex gap-1">
                    {[0, 1, 2, 3, 4].map((i) => {
                      const res = penaltyState.historyB[i];
                      return (
                        <span
                          key={i}
                          className={`w-3 h-3 rounded-full border ${
                            res === 'goal'
                              ? 'bg-emerald-500 border-emerald-300'
                              : res === 'miss'
                              ? 'bg-red-500 border-red-300'
                              : 'bg-zinc-800 border-zinc-700'
                          }`}
                        />
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="text-[11px] font-bold text-amber-200 text-center">
                {penaltyState.lastResultText}
              </div>

              {/* 2-Player Keeper Choice Stage OR 1-Player Keeper Quick Dive Buttons */}
              {(penaltyState.stage === 'keeper_choice' ||
                (!isTwoPlayer &&
                  penaltyState.kickingTeam === 1 &&
                  penaltyState.stage === 'shooter_aim')) && (
                <div className="mt-2 pt-2 border-t border-zinc-800 flex flex-col gap-1.5">
                  <div className="text-[10px] font-black uppercase tracking-wider text-center text-sky-300">
                    {penaltyState.stage === 'keeper_choice'
                      ? `🧤 ${
                          penaltyState.kickingTeam === 0 ? oppTeam.n : myTeam.n
                        } Kalecisi: Atlayacağınız Köşeyi Seçin!`
                      : '🧤 Kaleci Köşe Seçimi (veya Kalede Parmağınızla Kaydırın)'}
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => handlePenaltyKeeperDiveChoice('left')}
                      className="py-2 px-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/35 active:scale-95 border border-sky-400/60 text-sky-200 font-black text-xs cursor-pointer transition-all"
                    >
                      ⬅️ SOLA ATLA
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePenaltyKeeperDiveChoice('center')}
                      className="py-2 px-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/35 active:scale-95 border border-amber-400/60 text-amber-200 font-black text-xs cursor-pointer transition-all"
                    >
                      ⬆️ ORTADA KAL
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePenaltyKeeperDiveChoice('right')}
                      className="py-2 px-2 rounded-xl bg-sky-500/20 hover:bg-sky-500/35 active:scale-95 border border-sky-400/60 text-sky-200 font-black text-xs cursor-pointer transition-all"
                    >
                      ➡️ SAĞA ATLA
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* First-Match Ring Colors Mini Guide Pill */}
          {showMiniRingLegend && !penaltyState && (
            <div className="max-w-lg w-full bg-zinc-900/95 border border-amber-500/40 px-2.5 py-1 rounded-lg shadow-md flex items-center justify-between gap-2 pointer-events-auto">
              <div className="flex items-center flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] font-bold text-zinc-200">
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-amber-400 inline-block shadow-[0_0_6px_#fbbf24]" />
                  Sarı: Seçili Oyuncu
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 inline-block" />
                  Yeşil: Pas Hedefi
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-sky-400 inline-block" />
                  Mavi: Takımımız
                </span>
                <span className="flex items-center gap-1">
                  <span className="w-2.5 h-2.5 rounded-full bg-red-500 inline-block" />
                  Kırmızı: Rakip
                </span>
              </div>
              <button
                onClick={() => {
                  setShowMiniRingLegend(false);
                  handleUpdateSettings({ tutorialSeen: true });
                }}
                className="text-zinc-400 hover:text-white p-0.5 cursor-pointer"
                title="Gizle"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Event / Ability / Pass Banner */}
          {passBanner && !goalBanner && (
            <div className="bg-emerald-500/95 text-zinc-950 font-black text-xs sm:text-sm px-4 py-1.5 rounded-xl shadow-xl border border-emerald-200">
              {passBanner}
            </div>
          )}

          {/* Pinch Zoom Indicator */}
          {zoomIndicator !== null && (
            <div className="bg-zinc-900/90 text-sky-300 text-[11px] font-black px-3 py-1 rounded-lg border border-sky-500/40">
              🔍 Yakınlaştırma: %{zoomIndicator}
            </div>
          )}
        </div>

        {/* Bottom-Right Cancel Shot Zone / Indicator while dragging */}
        {dragCancelUi.active && (
          <div className="absolute bottom-3 right-3 z-30 flex items-center gap-2">
            <button
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                handleCancelShot();
              }}
              onPointerEnter={(e) => {
                if (e.buttons > 0 || e.pointerType === 'touch') {
                  handleCancelShot();
                }
              }}
              onClick={(e) => {
                e.stopPropagation();
                handleCancelShot();
              }}
              className={`px-3 py-2 rounded-xl border text-[11px] font-black shadow-xl flex items-center gap-1.5 transition-all cursor-pointer ${
                dragCancelUi.inCancelZone
                  ? 'bg-zinc-800/95 border-zinc-500 text-zinc-300'
                  : 'bg-red-950/90 hover:bg-red-900 border-red-500/70 text-red-200'
              }`}
            >
              <X className="w-3.5 h-3.5 text-red-400 shrink-0" />
              <span>
                {dragCancelUi.inCancelZone
                  ? 'İptal Bölgesi (Bırakırsanız Vurmaz)'
                  : 'İptal Et (Başlangıca Dön / Dokun)'}
              </span>
            </button>
          </div>
        )}

        {/* C.11: 3-Second Slow-Motion Goal Replay & Celebration Overlay with "Atla ⏭️" Button */}
        {goalBanner && (
          <div className="absolute inset-x-0 top-16 flex flex-col items-center justify-center pointer-events-none z-30 px-4">
            <div className="bg-zinc-950/92 border-2 border-amber-400 px-6 py-4 rounded-2xl text-center shadow-[0_0_50px_rgba(251,191,36,0.45)] max-w-md w-full">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-md mb-1 bg-amber-500/20 text-amber-300 border border-amber-500/40">
                {goalBanner.stage === 'replay'
                  ? STRINGS.matchHud.slowMoReplayBadge
                  : '🎉 STADYUM GOL KUTLAMASI'}
              </div>
              <div className="text-3xl sm:text-4xl font-black tracking-tighter text-white drop-shadow mb-1">
                GOOOOL!
              </div>
              <div
                className="text-sm sm:text-base font-black uppercase tracking-wider px-3 py-0.5 rounded-lg inline-flex items-center gap-1.5 mb-1.5"
                style={{ backgroundColor: goalBanner.color, color: '#fff' }}
              >
                <TeamFlag flag={goalBanner.teamFlag} className="w-5 h-3.5" />
                <span>{goalBanner.teamName}</span>
              </div>
              <div className="text-sm sm:text-base font-black text-amber-300">
                ⚽ {goalBanner.jerseyNumber} {goalBanner.scorerName} • {goalBanner.minute}
              </div>

              <div className="mt-3 flex items-center justify-center">
                <button
                  onClick={handleSkipReplay}
                  className="pointer-events-auto px-4 py-1.5 bg-zinc-800 hover:bg-zinc-700 active:scale-95 text-white font-black text-xs rounded-xl border border-zinc-600 flex items-center gap-1.5 shadow-md cursor-pointer transition-all"
                >
                  <FastForward className="w-3.5 h-3.5 text-amber-400" />
                  <span>{STRINGS.matchHud.skipReplayBtn}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 45th Minute Halftime Break Overlay Modal */}
        {showHalftimeModal && !showSubModal && !showTacticsModal && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/80 z-40 p-4 overflow-y-auto touch-pan-y">
            <div className="w-full max-w-md bg-zinc-900 border-2 border-amber-400 rounded-2xl p-5 text-white shadow-2xl text-center">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest px-2.5 py-0.5 rounded-md mb-1.5 bg-amber-500/20 text-amber-300 border border-amber-500/40">
                45&apos; İLK YARI SONU
              </div>
              <h3 className="text-2xl font-black tracking-tight text-white mb-1">
                DEVRE ARASI
              </h3>
              <div className="inline-flex items-center justify-center gap-2 text-lg font-black text-amber-400 font-mono mb-3">
                <TeamFlag flag={myTeam.f} className="w-5 h-3.5" />
                <span>
                  {myTeam.n} {score[0]} - {score[1]} {oppTeam.n}
                </span>
                <TeamFlag flag={oppTeam.f} className="w-5 h-3.5" />
              </div>

              <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 mb-4 text-xs text-zinc-200 space-y-1.5 text-left">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">⚡ Devre Arası Dinlenmesi:</span>
                  <span className="font-black text-emerald-400">+%15 Kondisyon Yenilendi</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">📋 Aktif Diziliş ({activeTeamObj.n}):</span>
                  <span className="font-black text-amber-300">
                    {activeDisplayedFormation.shortLabel}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">🔄 Kalan Değişiklik Hakkı:</span>
                  <span className="font-black text-sky-300">{activeSubsRemaining} Oyuncu</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5 mb-3">
                <button
                  type="button"
                  onClick={() => setShowSubModal(true)}
                  className="py-2.5 px-3 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  <Users className="w-4 h-4 shrink-0" />
                  <span>Oyuncu Değiştir ({activeSubsRemaining})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowTacticsModal(true)}
                  className="py-2.5 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/40 text-sky-300 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer transition-all"
                >
                  <span>📋 Diziliş Değiştir</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleStartSecondHalf}
                className="w-full py-3 bg-amber-400 hover:bg-amber-300 active:scale-98 text-zinc-950 font-black rounded-xl text-sm shadow-lg transition-all cursor-pointer"
              >
                2. YARIYA BAŞLA ⚽
              </button>
            </div>
          </div>
        )}

        {/* Extra-Time Overlay */}
        {extraTimeBanner && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/75 pointer-events-none z-30">
            <div className="bg-zinc-900 border-2 border-amber-400 px-8 py-6 rounded-2xl text-center shadow-2xl">
              <div className="text-xs font-bold uppercase tracking-widest text-amber-400 mb-1">
                90&apos; NORMAL SÜRE SONU
              </div>
              <div className="text-3xl font-black text-white mb-2">UZATMA DEVRESİ</div>
              <div className="text-sm text-zinc-300">
                Eleme turunda eşitlik bozulmadı! Altın gol uzatma devresi başlıyor.
              </div>
            </div>
          </div>
        )}

        {/* Modular Match Summary & Rematch Modal */}
        <MatchSummaryModal
          summaryData={summaryData}
          myTeam={myTeam}
          oppTeam={oppTeam}
          isTwoPlayer={isTwoPlayer}
          onRematch={handleRestartMatch}
          onFinish={onMatchEnd}
        />

        {/* "🎯 Frikik & Hedef" 10-Shot Final Summary Modal */}
        {isFreeKickMode && freeKickSummaryOpen && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/85 z-50 p-4 overflow-y-auto touch-pan-y">
            <div className="w-full max-w-md bg-zinc-900 border-2 border-amber-400 rounded-3xl p-6 text-white shadow-2xl text-center">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded-full mb-2 bg-amber-500/20 text-amber-300 border border-amber-500/40">
                🎯 FRİKİK & HEDEF ANTRENMANI TAMAMLANDI
              </div>
              <h2 className="text-2xl font-black tracking-tight text-white mb-1">
                10 ATIŞ SONUCU
              </h2>
              {freeKickNewRecord && (
                <div className="inline-block bg-gradient-to-r from-amber-400 to-rose-500 text-zinc-950 font-black text-xs px-3 py-1 rounded-full mb-3 shadow-lg animate-bounce">
                  🏆 YENİ REKOR PUAN!
                </div>
              )}

              <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 my-3 space-y-2.5">
                <div className="text-xs font-bold text-zinc-400 uppercase tracking-wider">
                  TOPLAM PUAN
                </div>
                <div className="text-4xl font-black text-amber-400 font-mono">
                  {freeKickScore}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-zinc-800 text-xs">
                  <div className="bg-zinc-900/90 p-2 rounded-xl border border-zinc-800">
                    <div className="text-[10px] text-zinc-400 font-bold">GOL İSABETİ</div>
                    <div className="text-sm font-black text-emerald-400 mt-0.5">
                      {freeKickGoals} / 10 (%{Math.round((freeKickGoals / 10) * 100)})
                    </div>
                  </div>
                  <div className="bg-zinc-900/90 p-2 rounded-xl border border-zinc-800">
                    <div className="text-[10px] text-zinc-400 font-bold">90&apos;A HEDEF</div>
                    <div className="text-sm font-black text-sky-400 mt-0.5">
                      {freeKickTargetHits} Kez
                    </div>
                  </div>
                  <div className="bg-zinc-900/90 p-2 rounded-xl border border-zinc-800">
                    <div className="text-[10px] text-zinc-400 font-bold">EN İYİ REKOR</div>
                    <div className="text-sm font-black text-amber-300 mt-0.5">
                      {freeKickHighScore}
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 mt-4">
                <button
                  type="button"
                  onClick={handleRestartMatch}
                  className="py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:scale-95 text-zinc-950 font-black text-xs tracking-wider uppercase shadow-lg cursor-pointer transition-all"
                >
                  🔄 Tekrar Dene
                </button>
                <button
                  type="button"
                  onClick={onForfeit}
                  className="py-3 px-4 rounded-xl bg-zinc-800 hover:bg-zinc-700 active:scale-95 text-white font-black text-xs tracking-wider uppercase border border-zinc-700 cursor-pointer transition-all"
                >
                  🏠 Ana Menü
                </button>
              </div>
            </div>
          </div>
        )}

        {/* First-Match Interactive Tutorial & Ring Colors Guide Modal */}
        {showTutorialModal && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/80 backdrop-blur-md z-50 p-4 overflow-y-auto touch-pan-y">
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto touch-pan-y scrollable-view bg-zinc-900 border-2 border-amber-400 rounded-2xl p-5 text-white shadow-2xl">
              <div className="text-[10px] font-black uppercase tracking-widest text-amber-400 mb-1">
                İLK MAÇ ÖĞRETİCİSİ & REHBER
              </div>
              <h3 className="text-lg font-black mb-3">NASIL OYNANIR & HALKA RENKLERİ</h3>

              <div className="space-y-2.5 text-xs text-zinc-200 mb-4">
                <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-1.5">
                  <div className="font-black text-amber-300 mb-1">🎨 Oyuncu Halka Renkleri</div>
                  <div className="flex items-center gap-2">
                    <span className="w-3.5 h-3.5 rounded-full bg-amber-400 shadow-[0_0_8px_#fbbf24] shrink-0" />
                    <span>
                      <strong>Sarı Parlayan Halka:</strong> Şu an seçili olan oyuncunuz.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3.5 h-3.5 rounded-full bg-emerald-400 shrink-0" />
                    <span>
                      <strong>Yeşil Halka:</strong> Pas atabileceğiniz uygun takım arkadaşınız
                      (isabetli pasta ekstra hamle hakkı kazanırsınız!).
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3.5 h-3.5 rounded-full bg-sky-400 shrink-0" />
                    <span>
                      <strong>Mavi Halka:</strong> Sizin takımınızın oyuncuları.
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="w-3.5 h-3.5 rounded-full bg-red-500 shrink-0" />
                    <span>
                      <strong>Kırmızı / Turuncu Halka:</strong> Rakip takım ve pres yapan oyuncular.
                    </span>
                  </div>
                </div>

                <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-3 space-y-1">
                  <div>
                    🎯 <strong>Şut & Pas:</strong> Sahadaki oyuncunuza dokunun veya alt çubuktan
                    seçin; parmağınızı geriye çekip bırakarak vurun.
                  </div>
                  <div>
                    🧤 <strong>Özgür Kaleci & Ceza Sahası Kuralı:</strong> Kaleciniz özel gücü
                    olmadan diğer tüm oyuncular gibi hareket eder, pas alıp verebilir ve hem ceza
                    sahası içinde hem dışında kalabilir. Diğer oyuncular ise ceza sahasına
                    girerlerse hamle sonunda eski yerlerine dönerler.
                  </div>
                  <div>
                    ⚡ <strong>Özel Yetenekler:</strong> Maçta 1 kez <em>Süper Şut</em> (Forvet) ve{' '}
                    <em>Falsolu Pas</em> (On Numara) kullanabilirsiniz.
                  </div>
                  <div>
                    🔄 <strong>Kondisyon & Değişiklik:</strong> Oyuncuların üstündeki kondisyon
                    çubuğu azaldığında <em>Değiştir</em> butonuyla yedekleri oyuna alın.
                  </div>
                </div>
              </div>

              <button
                onClick={dismissTutorial}
                className="w-full py-3 bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-black rounded-xl text-sm shadow-lg transition-all cursor-pointer"
              >
                ANLADIM, MAÇA BAŞLA ⚽
              </button>
            </div>
          </div>
        )}

        {/* Modular Substitution Modal (Supports both Team 0 and Team 1 in 2P mode) */}
        <SubstitutionModal
          isOpen={showSubModal}
          onClose={() => setShowSubModal(false)}
          activeTeam={activeTeamObj}
          activeSlots={activeSlots}
          subsRemaining={activeSubsRemaining}
          usedSubIds={activeUsedSubIds}
          subOutSlotIdx={subOutSlotIdx}
          onSelectSubOutSlot={setSubOutSlotIdx}
          benchSubOptions={benchSubOptions}
          onSubstitute={handleSubstitute}
        />

        {/* In-Match Tactics Modal */}
        {showTacticsModal && (
          <div className="absolute inset-0 flex items-center justify-center bg-black/75 backdrop-blur-sm z-40 p-4 overflow-y-auto touch-pan-y">
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto touch-pan-y scrollable-view bg-zinc-900 border-2 border-zinc-700 rounded-2xl p-4 text-white shadow-2xl">
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-sm font-black uppercase tracking-wider text-amber-400">
                  DİZİLİŞ & TAKTİK ({activeTeamObj.n} • {teamSize} OYUNCU)
                </h3>
                <button
                  onClick={() => setShowTacticsModal(false)}
                  className="text-xs font-bold text-zinc-400 hover:text-white px-2 py-1 bg-zinc-800 rounded cursor-pointer"
                >
                  Kapat
                </button>
              </div>
              {!showHalftimeModal && (
                <div className="text-[11px] text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-lg px-2.5 py-1.5 mb-3">
                  ℹ️ Maç ortasında seçilen yeni diziliş, adil oyun için bir sonraki santra veya devre arasında uygulanır.
                </div>
              )}
              <div className="space-y-2">
                {teamFormations.map((f, idx) => {
                  const active = f.id === activeDisplayedFormation.id;
                  const queued = activePendingFormation?.id === f.id;
                  return (
                    <button
                      key={f.id}
                      onClick={() => handleFormationSelect(idx)}
                      className={`w-full text-left p-3 rounded-xl border transition-all flex items-center justify-between cursor-pointer ${
                        queued
                          ? 'bg-amber-500/20 border-amber-400 text-white'
                          : active
                          ? 'bg-emerald-500/20 border-emerald-400 text-white'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      <div>
                        <div className="text-xs font-black">
                          {f.icon} {f.shortLabel}
                        </div>
                        <div className="text-[11px] text-zinc-400">{f.description}</div>
                      </div>
                      {queued ? (
                        <span className="text-[10px] bg-amber-400 text-zinc-950 font-black px-2 py-0.5 rounded">
                          SIRADAKİ SANTRA
                        </span>
                      ) : active ? (
                        <span className="text-[10px] bg-emerald-400 text-zinc-950 font-black px-2 py-0.5 rounded">
                          AKTİF
                        </span>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Pause Modal */}
      {isPaused && (
        <PauseModal
          settings={settings}
          onUpdateSettings={handleUpdateSettings}
          onResume={() => setIsPaused(false)}
          onRestart={handleRestartMatch}
          onQuitToMenu={onForfeit}
          onChangeFormation={() => {
            setIsPaused(false);
            setShowTacticsModal(true);
          }}
          onOpenTutorial={() => {
            setIsPaused(false);
            setShowTutorialModal(true);
          }}
          onOpenSubstitutions={() => {
            setIsPaused(false);
            setShowSubModal(true);
          }}
          subsRemaining={activeSubsRemaining}
          teamName={myTeam.n}
          oppName={oppTeam.n}
          score={score}
        />
      )}

      {/* Bottom Player Selection & Active Abilities Dock */}
      <div className="w-full bg-zinc-900/95 border-t border-zinc-800 px-2 py-1.5 z-10 shrink-0">
        <div className="max-w-3xl mx-auto flex flex-col gap-1.5">
          {/* Row 1: Selected Player Attributes + Active Abilities (C.9) + Quick Actions (Fixed h-8 height, no wrap) */}
          <div className="flex items-center justify-between gap-1 px-0.5 h-8 min-h-[32px] max-h-[32px] overflow-hidden flex-nowrap">
            <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
              {isTwoPlayer && (
                <span className="inline-flex items-center text-[9px] font-black px-1 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 shrink-0">
                  <TeamFlag flag={activeTeamObj.f} className="w-3.5 h-2.5" />
                </span>
              )}
              <span className="text-[10px] sm:text-xs font-black text-amber-400 truncate">
                {selectedSlot?.number} {selectedSlot?.name}
              </span>
              <div className="hidden sm:flex items-center gap-1 text-[9px] sm:text-[10px] font-bold text-zinc-300 bg-zinc-950 px-1.5 py-0.5 rounded-md border border-zinc-800 shrink-0">
                <span>HIZ {selectedStats.speed}</span>
                <span className="text-zinc-600">·</span>
                <span>ŞUT {selectedStats.shoot}</span>
                <span className="text-zinc-600">·</span>
                <span
                  className={
                    (selectedSlot?.stamina ?? 100) >= 70
                      ? 'text-emerald-400'
                      : (selectedSlot?.stamina ?? 100) >= 40
                      ? 'text-amber-400'
                      : 'text-red-400'
                  }
                >
                  ⚡%{Math.round(selectedSlot?.stamina ?? 100)}
                </span>
              </div>
            </div>

            {/* C.9: 2 Once-Per-Match Active Ability Buttons (Süper Şut & Falsolu Pas) + En Yakın + Değiştir */}
            <div className="flex items-center gap-1 shrink-0 flex-nowrap">
              {(
                [
                  {
                    id: 'super_shot' as ActiveAbilityId,
                    icon: '🚀',
                    shortText: STRINGS.abilities.superShotName,
                    active: armedAbility === 'super_shot',
                  },
                  {
                    id: 'curved_pass' as ActiveAbilityId,
                    icon: '🌀',
                    shortText: STRINGS.abilities.curvedPassName,
                    active: armedAbility === 'curved_pass',
                  },
                ] as const
              ).map((ab) => {
                const isUsed = usedAbilities[activeHumanTeam][ab.id] && !ab.active;
                return (
                  <button
                    key={ab.id}
                    disabled={!isHumanTurnNow || isUsed}
                    onClick={() => handleActivateAbility(ab.id)}
                    className={`h-7 px-1.5 rounded-lg text-[10px] font-black border flex items-center gap-0.5 transition-all cursor-pointer shrink-0 ${
                      ab.active
                        ? 'bg-amber-400 text-zinc-950 border-white shadow-[0_0_10px_rgba(251,191,36,0.7)]'
                        : isUsed
                        ? 'bg-zinc-900 text-zinc-600 border-zinc-800 opacity-45 cursor-not-allowed'
                        : 'bg-purple-500/15 hover:bg-purple-500/25 border-purple-500/40 text-purple-200'
                    }`}
                    title="Maçta 1 kez kullanılabilir özel yetenek"
                  >
                    <span>{ab.icon}</span>
                    <span className="truncate max-w-[54px] sm:max-w-none">{ab.shortText}</span>
                  </button>
                );
              })}

              <button
                onClick={selectClosestPlayer}
                disabled={!isHumanTurnNow}
                className="h-7 px-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 border border-sky-500/40 text-sky-300 text-[10px] font-black flex items-center gap-0.5 cursor-pointer transition-all shrink-0"
                title="Topa En Yakın Oyuncuyu Otomatik Seç"
              >
                <Target className="w-3 h-3 shrink-0" />
                <span>Yakın</span>
              </button>

              <button
                onClick={() => {
                  if (selectedPlayerIdx > 0) {
                    setSubOutSlotIdx(selectedPlayerIdx);
                  }
                  setShowSubModal(true);
                }}
                disabled={!isHumanTurnNow}
                className={`h-7 px-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-300 text-[10px] font-black flex items-center gap-0.5 cursor-pointer transition-all shrink-0 ${
                  !isHumanTurnNow ? 'invisible pointer-events-none' : ''
                }`}
                title="Oyuncu Değişikliği Yap"
              >
                <Users className="w-3 h-3 shrink-0" />
                <span>Yedek({activeSubsRemaining})</span>
              </button>
            </div>
          </div>

          {/* Dynamic N Player Buttons (5, 6, 7, or 8 players per team, min-h-[46px]; all players including Goalkeeper idx 0 are selectable) */}
          <div
            className="grid gap-1 w-full"
            style={{ gridTemplateColumns: `repeat(${activeSlots.length}, minmax(0, 1fr))` }}
          >
            {activeSlots.map((slot, idx) => {
              const isSelected = isHumanTurnNow && selectedPlayerIdx === idx;
              const stam = Math.round(slot.stamina);
              const stamColor =
                stam >= 70 ? 'bg-emerald-400' : stam >= 40 ? 'bg-amber-400' : 'bg-red-500';
              return (
                <button
                  key={idx}
                  disabled={!isHumanTurnNow}
                  onClick={() => handleSelectRoleButton(idx)}
                  title={`${slot.number} ${slot.name} (${slot.roleTitle})`}
                  className={`min-h-[46px] rounded-xl font-black transition-all flex flex-col items-center justify-center border relative overflow-hidden ${
                    isSelected
                      ? 'bg-amber-400 text-zinc-950 border-white shadow-[0_0_12px_rgba(251,191,36,0.75)] scale-[1.03] cursor-pointer'
                      : isHumanTurnNow
                      ? 'bg-zinc-800/95 text-zinc-100 border-zinc-700 hover:bg-zinc-700 cursor-pointer'
                      : 'bg-zinc-900 text-zinc-600 border-zinc-800 opacity-50 cursor-not-allowed'
                  }`}
                >
                  <span className="text-xs sm:text-sm leading-none font-black">{slot.number}</span>
                  <span className="text-[10px] leading-tight font-extrabold opacity-90 mt-0.5">
                    {slot.shortName}
                  </span>
                  <div className="w-4/5 h-1 bg-black/40 rounded-full mt-1 overflow-hidden">
                    <div
                      className={`h-full ${isSelected ? 'bg-zinc-950' : stamColor}`}
                      style={{ width: `${stam}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
