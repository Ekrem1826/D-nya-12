import React, { useState, useEffect, useMemo } from 'react';
import {
  TEAMS_DATA,
  DIFFICULTY_NAMES,
  ROUND_NAMES,
  Team,
  PITCH_WIDTH,
  PITCH_HEIGHT,
  getFormationsForTeamSize,
  getFictionalPlayerName,
} from './game/constants';
import { PitchCanvas, MatchStats } from './components/PitchCanvas';
import { QuickMatchModal } from './components/QuickMatchModal';
import { TeamFlag } from './components/TeamFlag';
import {
  loadSettings,
  saveSettings,
  CameraViewMode,
  TeamSizeOption,
  GraphicsQuality,
  MatchDurationMinutesOption,
  MATCH_DURATION_MINUTES_OPTIONS,
} from './game/settings';
import {
  loadCareerHistory,
  evaluateMatchAchievements,
  getBallCosmeticUnlockStatus,
  getRingCosmeticUnlockStatus,
  AchievementId,
  BestStageRank,
  CareerHistoryState,
} from './game/achievements';
import { STRINGS } from './strings';

type ScreenView =
  | 'title'
  | 'select'
  | 'hub'
  | 'tactics'
  | 'bracket'
  | 'match'
  | 'champion';

type TournamentFinishOutcome =
  | 'champion'
  | 'runner_up'
  | 'third_place'
  | 'fourth_place'
  | null;

interface GroupStanding {
  team: Team;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  pts: number;
}

interface MatchPair {
  a: Team;
  b: Team;
  scoreA: number | null;
  scoreB: number | null;
}

interface GroupMatchResult {
  day: number;
  a: Team;
  b: Team;
  scoreA: number | null;
  scoreB: number | null;
}

interface TournamentGroupData {
  name: string;
  teams: Team[];
  standings: GroupStanding[];
  results: GroupMatchResult[];
}

interface TopScorerEntry {
  key: string;
  playerName: string;
  jerseyNumber: number;
  teamId: number;
  teamName: string;
  teamFlag: string;
  goals: number;
}

const GROUP_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

const GROUP_FIXTURES: [number, number][][] = [
  [
    [0, 1],
    [2, 3],
  ],
  [
    [0, 2],
    [1, 3],
  ],
  [
    [0, 3],
    [1, 2],
  ],
];

function getKnockoutStageLabels(teamCount: 8 | 16 | 32): string[] {
  if (teamCount === 8) {
    return [ROUND_NAMES[2] || 'Yarı Final', ROUND_NAMES[1] || 'Final'];
  }
  if (teamCount === 16) {
    return [
      ROUND_NAMES[4] || 'Çeyrek Final',
      ROUND_NAMES[2] || 'Yarı Final',
      ROUND_NAMES[1] || 'Final',
    ];
  }
  return [
    ROUND_NAMES[8] || 'Son 16',
    ROUND_NAMES[4] || 'Çeyrek Final',
    ROUND_NAMES[2] || 'Yarı Final',
    ROUND_NAMES[1] || 'Final',
  ];
}

function createGroupFixtures(gTeams: Team[]): GroupMatchResult[] {
  const fixtures: GroupMatchResult[] = [];
  GROUP_FIXTURES.forEach((dayPairs, dIdx) => {
    dayPairs.forEach(([i, j]) => {
      fixtures.push({
        day: dIdx,
        a: gTeams[i],
        b: gTeams[j],
        scoreA: null,
        scoreB: null,
      });
    });
  });
  return fixtures;
}

function createInitialStandings(gTeams: Team[]): GroupStanding[] {
  return gTeams.map((t) => ({
    team: t,
    played: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    gf: 0,
    ga: 0,
    pts: 0,
  }));
}

function sortStandingsList(list: GroupStanding[]): GroupStanding[] {
  return [...list].sort((x, y) => {
    if (y.pts !== x.pts) return y.pts - x.pts;
    const gdX = x.gf - x.ga;
    const gdY = y.gf - y.ga;
    if (gdY !== gdX) return gdY - gdX;
    if (y.gf !== x.gf) return y.gf - x.gf;
    return y.team.r - x.team.r;
  });
}

function recomputeGroupStandings(
  teams: Team[],
  results: GroupMatchResult[]
): GroupStanding[] {
  const map = new Map<number, GroupStanding>();
  teams.forEach((t) => {
    map.set(t.id, {
      team: t,
      played: 0,
      won: 0,
      drawn: 0,
      lost: 0,
      gf: 0,
      ga: 0,
      pts: 0,
    });
  });

  results.forEach((m) => {
    if (m.scoreA === null || m.scoreB === null) return;
    const stA = map.get(m.a.id);
    const stB = map.get(m.b.id);
    if (!stA || !stB) return;
    stA.played += 1;
    stB.played += 1;
    stA.gf += m.scoreA;
    stA.ga += m.scoreB;
    stB.gf += m.scoreB;
    stB.ga += m.scoreA;

    if (m.scoreA > m.scoreB) {
      stA.won += 1;
      stA.pts += 3;
      stB.lost += 1;
    } else if (m.scoreB > m.scoreA) {
      stB.won += 1;
      stB.pts += 3;
      stA.lost += 1;
    } else {
      stA.drawn += 1;
      stB.drawn += 1;
      stA.pts += 1;
      stB.pts += 1;
    }
  });

  return sortStandingsList(Array.from(map.values()));
}

const STORAGE_KEY = 'fiske_futbol_2026_save_v5';
const LEGACY_TOURNAMENT_STORAGE_KEYS = [
  'fiske_futbol_2026_save_v4',
  'fiske_futbol_2026_save_v3',
];

interface SavedTournamentState {
  myTeamId: number;
  myFormationIdx: number;
  stageType: 'group' | 'knockout';
  groupDay: number;
  groupTeamsIds: number[];
  standingsData: {
    teamId: number;
    played: number;
    won: number;
    drawn: number;
    lost: number;
    gf: number;
    ga: number;
    pts: number;
  }[];
  groupResultsData: {
    day: number;
    aId: number;
    bId: number;
    scoreA: number | null;
    scoreB: number | null;
  }[];
  otherGroupsData?: {
    name: string;
    teamIds: number[];
    resultsData: {
      day: number;
      aId: number;
      bId: number;
      scoreA: number | null;
      scoreB: number | null;
    }[];
  }[];
  knockoutRound: number;
  roundsHistoryIds: {
    aId: number;
    bId: number;
    scoreA: number | null;
    scoreB: number | null;
  }[][];
  passMode: boolean;
  showTrajectory: boolean;
  difficulty: number;
  playersPerTeam?: 5 | 6 | 7 | 8;
  tournamentTeamCount?: 8 | 16 | 32;
  matchDurationMinutes?: 3 | 5 | 7 | 10;
  tournamentGoalsScored?: number;
  tournamentGoalsConceded?: number;
  tournamentWins?: number;
  tournamentCleanSheets?: number;
  tournamentGroupUndefeated?: boolean;
  isThirdPlaceMatch?: boolean;
  topScorers?: TopScorerEntry[];
}

export function App() {
  const [view, setView] = useState<ScreenView>('title');
  const [myTeam, setMyTeam] = useState<Team>(TEAMS_DATA[0]);
  const [myFormationIdx, setMyFormationIdx] = useState<number>(0);

  // Tournament Config State (B.5 & B.6)
  const [playersPerTeam, setPlayersPerTeam] = useState<5 | 6 | 7 | 8>(
    () => loadSettings().playersPerTeam || 8
  );
  const [tournamentTeamCount, setTournamentTeamCount] = useState<8 | 16 | 32>(
    () => loadSettings().tournamentTeamCount || 32
  );
  const [matchDurationMinutes, setMatchDurationMinutes] = useState<MatchDurationMinutesOption>(
    () => loadSettings().matchDurationMinutes || 3
  );
  const [pendingTeamForSetup, setPendingTeamForSetup] = useState<Team | null>(null);

  // Local 2-Player, Quick Match & Free Kick Training Mode State (C.10)
  const [isTwoPlayerMatch, setIsTwoPlayerMatch] = useState<boolean>(false);
  const [isFreeKickMode, setIsFreeKickMode] = useState<boolean>(false);
  const [showQuickMatchModal, setShowQuickMatchModal] = useState<boolean>(false);
  const [graphicsQuality, setGraphicsQuality] = useState<GraphicsQuality>(
    () => loadSettings().graphicsQuality || 'medium'
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() =>
    typeof document !== 'undefined' ? Boolean(document.fullscreenElement) : false
  );

  // Career & Achievements + Cosmetics Modal State (C.12)
  const [showCareerModal, setShowCareerModal] = useState<boolean>(false);
  const [careerHistory, setCareerHistory] = useState<CareerHistoryState>(() => loadCareerHistory());
  const [unlockedToast, setUnlockedToast] = useState<string | null>(null);
  const [selectedBallStyle, setSelectedBallStyle] = useState<'classic' | 'gold' | 'neon'>(
    () => loadSettings().selectedBallStyle || 'classic'
  );
  const [selectedRingStyle, setSelectedRingStyle] = useState<'classic' | 'flame' | 'emerald'>(
    () => loadSettings().selectedRingStyle || 'classic'
  );

  // Tournament Stage State
  const [stageType, setStageType] = useState<'group' | 'knockout'>('group');
  const [groupDay, setGroupDay] = useState<number>(0); // 0, 1, 2
  const [groupTeams, setGroupTeams] = useState<Team[]>([]);
  const [standings, setStandings] = useState<GroupStanding[]>([]);
  const [groupResults, setGroupResults] = useState<GroupMatchResult[]>([]);
  const [otherGroups, setOtherGroups] = useState<TournamentGroupData[]>([]);
  const [hubGroupTab, setHubGroupTab] = useState<'my_group' | 'other_groups'>('my_group');

  // Knockout & Third-Place State
  const [knockoutRound, setKnockoutRound] = useState<number>(0);
  const [roundsHistory, setRoundsHistory] = useState<MatchPair[][]>([]);
  const [isThirdPlaceMatch, setIsThirdPlaceMatch] = useState<boolean>(false);
  const [tournamentFinishOutcome, setTournamentFinishOutcome] =
    useState<TournamentFinishOutcome>(null);

  // Cumulative Tournament Stats & Top Scorers Leaderboard
  const [tournamentGoalsScored, setTournamentGoalsScored] = useState<number>(0);
  const [tournamentGoalsConceded, setTournamentGoalsConceded] = useState<number>(0);
  const [tournamentWins, setTournamentWins] = useState<number>(0);
  const [tournamentCleanSheets, setTournamentCleanSheets] = useState<number>(0);
  const [tournamentGroupUndefeated, setTournamentGroupUndefeated] = useState<boolean>(false);
  const [topScorers, setTopScorers] = useState<TopScorerEntry[]>([]);

  // Match State
  const [currentOpp, setCurrentOpp] = useState<Team>(TEAMS_DATA[24] || TEAMS_DATA[1]);
  const [oppFormationIdx, setOppFormationIdx] = useState<number>(0);
  const [eliminatedMessage, setEliminatedMessage] = useState<string | null>(null);
  const [passMode, setPassMode] = useState<boolean>(() => loadSettings().passEnabled);
  const [showTrajectory, setShowTrajectory] = useState<boolean>(
    () => loadSettings().aimGuideEnabled
  );
  const [difficulty, setDifficulty] = useState<number>(() => loadSettings().difficulty);
  const [hasSavedTournament, setHasSavedTournament] = useState<boolean>(false);

  const activeFormations = useMemo(
    () => getFormationsForTeamSize(playersPerTeam),
    [playersPerTeam]
  );
  const knockoutLabels = useMemo(
    () => getKnockoutStageLabels(tournamentTeamCount),
    [tournamentTeamCount]
  );

  const handleDifficultyChange = (newDiff: number) => {
    setDifficulty(newDiff);
    saveSettings({ difficulty: newDiff });
  };

  const handleMatchDurationChange = (mins: MatchDurationMinutesOption) => {
    setMatchDurationMinutes(mins);
    saveSettings({ matchDurationMinutes: mins });
  };

  const handleGraphicsQualityChange = (quality: GraphicsQuality) => {
    setGraphicsQuality(quality);
    saveSettings({ graphicsQuality: quality });
  };

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen?.();
      } else {
        await document.exitFullscreen?.();
      }
    } catch {
      // Ignore fullscreen permission errors on restricted WebViews
    }
  };

  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Android / Browser Hardware Back Button (popstate) Modal & Screen Stack Management outside Match
  const appNavStateRef = React.useRef({
    view,
    showCareerModal,
    showQuickMatchModal,
    pendingTeamForSetup,
  });
  appNavStateRef.current = {
    view,
    showCareerModal,
    showQuickMatchModal,
    pendingTeamForSetup,
  };

  useEffect(() => {
    if (view === 'match') return; // Match view manages its own popstate modal stack & pause menu
    try {
      window.history.pushState({ fiskeAppGuard: true }, '');
    } catch {
      // Ignore history API errors
    }

    const handleAppPopState = () => {
      const st = appNavStateRef.current;
      if (st.view === 'match') return;
      if (st.showCareerModal) {
        setShowCareerModal(false);
      } else if (st.showQuickMatchModal) {
        setShowQuickMatchModal(false);
      } else if (st.pendingTeamForSetup) {
        setPendingTeamForSetup(null);
      } else if (st.view === 'tactics' || st.view === 'bracket') {
        setView('hub');
      } else if (st.view === 'select' || st.view === 'hub' || st.view === 'champion') {
        setView('title');
      }
      try {
        window.history.pushState({ fiskeAppGuard: true }, '');
      } catch {
        // Ignore
      }
    };

    window.addEventListener('popstate', handleAppPopState);
    return () => window.removeEventListener('popstate', handleAppPopState);
  }, [view]);

  const handlePassModeToggle = () => {
    setPassMode((prev) => {
      const next = !prev;
      saveSettings({ passEnabled: next });
      return next;
    });
  };

  const handleTrajectoryToggle = () => {
    setShowTrajectory((prev) => {
      const next = !prev;
      saveSettings({ aimGuideEnabled: next });
      return next;
    });
  };

  const handleBallStyleChange = (style: 'classic' | 'gold' | 'neon') => {
    const status = getBallCosmeticUnlockStatus(careerHistory, style);
    if (!status.unlocked) {
      setUnlockedToast(`🔒 Kilitli Kozmetik: ${status.requirementText}`);
      setTimeout(() => setUnlockedToast(null), 2800);
      return;
    }
    setSelectedBallStyle(style);
    saveSettings({ selectedBallStyle: style });
  };

  const handleRingStyleChange = (style: 'classic' | 'flame' | 'emerald') => {
    const status = getRingCosmeticUnlockStatus(careerHistory, style);
    if (!status.unlocked) {
      setUnlockedToast(`🔒 Kilitli Kozmetik: ${status.requirementText}`);
      setTimeout(() => setUnlockedToast(null), 2800);
      return;
    }
    setSelectedRingStyle(style);
    saveSettings({ selectedRingStyle: style });
  };

  useEffect(() => {
    try {
      let raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        for (const legacyKey of LEGACY_TOURNAMENT_STORAGE_KEYS) {
          const candidate = localStorage.getItem(legacyKey);
          if (candidate) {
            raw = candidate;
            break;
          }
        }
      }
      if (raw) {
        const parsed = JSON.parse(raw);
        if (
          parsed &&
          typeof parsed === 'object' &&
          Array.isArray(parsed.groupTeamsIds) &&
          parsed.groupTeamsIds.length === 4
        ) {
          setHasSavedTournament(true);
        }
      }
    } catch {
      // ignore storage errors
    }

    // Support ?autostart=1 for automated browser verification
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1') {
        const defaultTeam = TEAMS_DATA[0]; // Arjantin
        const egypt = TEAMS_DATA.find((t) => t.n === 'Mısır') || TEAMS_DATA[1];
        const others = TEAMS_DATA.filter((t) => t.id !== defaultTeam.id && t.id !== egypt.id);
        const gTeams = [defaultTeam, egypt, others[0], others[1]];
        setMyTeam(defaultTeam);
        setGroupTeams(gTeams);
        setStandings(createInitialStandings(gTeams));
        setGroupResults(createGroupFixtures(gTeams));
        setCurrentOpp(egypt);
        setIsTwoPlayerMatch(false);
        setView('match');
      }
    } catch {
      // ignore
    }
  }, []);

  // Save tournament state whenever key progression changes
  useEffect(() => {
    if (groupTeams.length === 0 || isTwoPlayerMatch || isFreeKickMode) return;
    try {
      const payload: SavedTournamentState = {
        myTeamId: myTeam.id,
        myFormationIdx,
        stageType,
        groupDay,
        groupTeamsIds: groupTeams.map((t) => t.id),
        standingsData: standings.map((s) => ({
          teamId: s.team.id,
          played: s.played,
          won: s.won,
          drawn: s.drawn,
          lost: s.lost,
          gf: s.gf,
          ga: s.ga,
          pts: s.pts,
        })),
        groupResultsData: groupResults.map((r) => ({
          day: r.day,
          aId: r.a.id,
          bId: r.b.id,
          scoreA: r.scoreA,
          scoreB: r.scoreB,
        })),
        otherGroupsData: otherGroups.map((og) => ({
          name: og.name,
          teamIds: og.teams.map((t) => t.id),
          resultsData: og.results.map((r) => ({
            day: r.day,
            aId: r.a.id,
            bId: r.b.id,
            scoreA: r.scoreA,
            scoreB: r.scoreB,
          })),
        })),
        knockoutRound,
        roundsHistoryIds: roundsHistory.map((rnd) =>
          rnd.map((m) => ({
            aId: m.a.id,
            bId: m.b.id,
            scoreA: m.scoreA,
            scoreB: m.scoreB,
          }))
        ),
        passMode,
        showTrajectory,
        difficulty,
        playersPerTeam,
        tournamentTeamCount,
        matchDurationMinutes,
        tournamentGoalsScored,
        tournamentGoalsConceded,
        tournamentWins,
        tournamentCleanSheets,
        tournamentGroupUndefeated,
        isThirdPlaceMatch,
        topScorers,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      setHasSavedTournament(true);
    } catch {
      // ignore storage errors
    }
  }, [
    myTeam,
    myFormationIdx,
    stageType,
    groupDay,
    groupTeams,
    standings,
    groupResults,
    otherGroups,
    knockoutRound,
    roundsHistory,
    passMode,
    showTrajectory,
    difficulty,
    playersPerTeam,
    tournamentTeamCount,
    matchDurationMinutes,
    tournamentGoalsScored,
    tournamentGoalsConceded,
    tournamentWins,
    tournamentCleanSheets,
    tournamentGroupUndefeated,
    isThirdPlaceMatch,
    topScorers,
    isTwoPlayerMatch,
    isFreeKickMode,
  ]);

  const clearSavedTournament = () => {
    try {
      localStorage.removeItem(STORAGE_KEY);
      for (const legacyKey of LEGACY_TOURNAMENT_STORAGE_KEYS) {
        localStorage.removeItem(legacyKey);
      }
      setHasSavedTournament(false);
    } catch {
      // ignore
    }
  };

  const loadSavedTournament = () => {
    try {
      let raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        for (const legacyKey of LEGACY_TOURNAMENT_STORAGE_KEYS) {
          const candidate = localStorage.getItem(legacyKey);
          if (candidate) {
            raw = candidate;
            break;
          }
        }
      }
      if (!raw) {
        setView('select');
        return;
      }
      const data: Partial<SavedTournamentState> = JSON.parse(raw);
      if (
        !data ||
        typeof data !== 'object' ||
        !Array.isArray(data.groupTeamsIds) ||
        data.groupTeamsIds.length !== 4
      ) {
        clearSavedTournament();
        setView('select');
        return;
      }

      const findT = (id: unknown): Team | undefined =>
        typeof id === 'number' ? TEAMS_DATA.find((t) => t.id === id) : undefined;

      const resolvedGroupTeams = data.groupTeamsIds
        .map(findT)
        .filter((t): t is Team => Boolean(t));
      const resolvedMyTeam = findT(data.myTeamId) || resolvedGroupTeams[0];

      if (resolvedGroupTeams.length !== 4 || !resolvedMyTeam) {
        clearSavedTournament();
        setView('select');
        return;
      }

      const validTeamCount: 8 | 16 | 32 =
        data.tournamentTeamCount === 8 ||
        data.tournamentTeamCount === 16 ||
        data.tournamentTeamCount === 32
          ? data.tournamentTeamCount
          : 32;
      const validPlayersPerTeam: 5 | 6 | 7 | 8 =
        data.playersPerTeam === 5 ||
        data.playersPerTeam === 6 ||
        data.playersPerTeam === 7 ||
        data.playersPerTeam === 8
          ? data.playersPerTeam
          : 8;
      const validMatchDuration: MatchDurationMinutesOption =
        data.matchDurationMinutes === 3 ||
        data.matchDurationMinutes === 5 ||
        data.matchDurationMinutes === 7 ||
        data.matchDurationMinutes === 10
          ? data.matchDurationMinutes
          : loadSettings().matchDurationMinutes || 3;

      const forms = getFormationsForTeamSize(validPlayersPerTeam);
      const safeFormationIdx =
        typeof data.myFormationIdx === 'number' &&
        data.myFormationIdx >= 0 &&
        data.myFormationIdx < forms.length
          ? data.myFormationIdx
          : 0;

      const resolvedResults: GroupMatchResult[] =
        Array.isArray(data.groupResultsData) && data.groupResultsData.length === 6
          ? data.groupResultsData.map((r, idx) => {
              const teamA = findT(r?.aId) || resolvedGroupTeams[0];
              const teamB = findT(r?.bId) || resolvedGroupTeams[1];
              return {
                day: typeof r?.day === 'number' ? r.day : Math.floor(idx / 2),
                a: teamA,
                b: teamB,
                scoreA: typeof r?.scoreA === 'number' ? r.scoreA : null,
                scoreB: typeof r?.scoreB === 'number' ? r.scoreB : null,
              };
            })
          : createGroupFixtures(resolvedGroupTeams);

      const resolvedStandings = recomputeGroupStandings(resolvedGroupTeams, resolvedResults);

      const expectedOtherGroupsCount =
        (validTeamCount === 32 ? 8 : validTeamCount === 16 ? 4 : 2) - 1;
      let resolvedOtherGroups: TournamentGroupData[] = [];

      if (
        Array.isArray(data.otherGroupsData) &&
        data.otherGroupsData.length === expectedOtherGroupsCount
      ) {
        resolvedOtherGroups = data.otherGroupsData
          .map((og, idx) => {
            const ogTeams = Array.isArray(og?.teamIds)
              ? og.teamIds.map(findT).filter((t): t is Team => Boolean(t))
              : [];
            if (ogTeams.length !== 4) return null;
            const ogResults: GroupMatchResult[] =
              Array.isArray(og?.resultsData) && og.resultsData.length === 6
                ? og.resultsData.map((r, rIdx) => ({
                    day: typeof r?.day === 'number' ? r.day : Math.floor(rIdx / 2),
                    a: findT(r?.aId) || ogTeams[0],
                    b: findT(r?.bId) || ogTeams[1],
                    scoreA: typeof r?.scoreA === 'number' ? r.scoreA : null,
                    scoreB: typeof r?.scoreB === 'number' ? r.scoreB : null,
                  }))
                : createGroupFixtures(ogTeams);
            return {
              name:
                typeof og?.name === 'string' && og.name.trim()
                  ? og.name
                  : `${GROUP_LETTERS[idx + 1] || 'B'} Grubu`,
              teams: ogTeams,
              results: ogResults,
              standings: recomputeGroupStandings(ogTeams, ogResults),
            };
          })
          .filter((g): g is TournamentGroupData => Boolean(g));
      }

      // If older save lacked otherGroupsData or had mismatched count, rebuild other groups deterministically
      if (resolvedOtherGroups.length !== expectedOtherGroupsCount) {
        const usedIds = new Set(resolvedGroupTeams.map((t) => t.id));
        const remainingPool = TEAMS_DATA.filter((t) => !usedIds.has(t.id));
        resolvedOtherGroups = [];
        let cursor = 0;
        for (let gIdx = 1; gIdx <= expectedOtherGroupsCount; gIdx++) {
          const ogTeams = remainingPool.slice(cursor, cursor + 4);
          cursor += 4;
          if (ogTeams.length === 4) {
            resolvedOtherGroups.push({
              name: `${GROUP_LETTERS[gIdx] || 'B'} Grubu`,
              teams: ogTeams,
              standings: createInitialStandings(ogTeams),
              results: createGroupFixtures(ogTeams),
            });
          }
        }
      }

      const resolvedRoundsHistory: MatchPair[][] = Array.isArray(data.roundsHistoryIds)
        ? data.roundsHistoryIds
            .map((rnd) =>
              Array.isArray(rnd)
                ? rnd
                    .map((m) => {
                      const a = findT(m?.aId);
                      const b = findT(m?.bId);
                      if (!a || !b) return null;
                      return {
                        a,
                        b,
                        scoreA: typeof m?.scoreA === 'number' ? m.scoreA : null,
                        scoreB: typeof m?.scoreB === 'number' ? m.scoreB : null,
                      };
                    })
                    .filter((m): m is MatchPair => Boolean(m))
                : []
            )
            .filter((rnd) => rnd.length > 0)
        : [];

      const requestedStage = data.stageType === 'knockout' ? 'knockout' : 'group';
      const safeStage: 'group' | 'knockout' =
        requestedStage === 'knockout' && resolvedRoundsHistory.length === 0
          ? 'group'
          : requestedStage;

      const safeGroupDay =
        typeof data.groupDay === 'number' && data.groupDay >= 0 && data.groupDay <= 2
          ? Math.floor(data.groupDay)
          : 0;
      const safeKnockoutRound =
        typeof data.knockoutRound === 'number' &&
        data.knockoutRound >= 0 &&
        data.knockoutRound < Math.max(1, resolvedRoundsHistory.length)
          ? Math.floor(data.knockoutRound)
          : 0;

      const safeTopScorers: TopScorerEntry[] = Array.isArray(data.topScorers)
        ? data.topScorers
            .filter(
              (entry): entry is TopScorerEntry =>
                Boolean(
                  entry &&
                    typeof entry === 'object' &&
                    typeof entry.key === 'string' &&
                    typeof entry.playerName === 'string' &&
                    typeof entry.goals === 'number' &&
                    entry.goals > 0
                )
            )
            .map((entry) => ({
              key: entry.key,
              playerName: entry.playerName,
              jerseyNumber: typeof entry.jerseyNumber === 'number' ? entry.jerseyNumber : 9,
              teamId: typeof entry.teamId === 'number' ? entry.teamId : resolvedMyTeam.id,
              teamName:
                typeof entry.teamName === 'string' ? entry.teamName : resolvedMyTeam.n,
              teamFlag:
                typeof entry.teamFlag === 'string' ? entry.teamFlag : resolvedMyTeam.f,
              goals: Math.floor(entry.goals),
            }))
        : [];

      setMyTeam(resolvedMyTeam);
      setMyFormationIdx(safeFormationIdx);
      setStageType(safeStage);
      setGroupDay(safeGroupDay);
      setGroupTeams(resolvedGroupTeams);
      setStandings(resolvedStandings);
      setGroupResults(resolvedResults);
      setOtherGroups(resolvedOtherGroups);
      setKnockoutRound(safeKnockoutRound);
      setRoundsHistory(resolvedRoundsHistory);
      setPassMode(typeof data.passMode === 'boolean' ? data.passMode : true);
      setShowTrajectory(typeof data.showTrajectory === 'boolean' ? data.showTrajectory : true);
      if (typeof data.difficulty === 'number' && data.difficulty >= 0 && data.difficulty <= 2) {
        handleDifficultyChange(Math.round(data.difficulty));
      }
      setPlayersPerTeam(validPlayersPerTeam);
      setTournamentTeamCount(validTeamCount);
      setMatchDurationMinutes(validMatchDuration);
      saveSettings({
        playersPerTeam: validPlayersPerTeam,
        tournamentTeamCount: validTeamCount,
        matchDurationMinutes: validMatchDuration,
      });
      setTournamentGoalsScored(
        typeof data.tournamentGoalsScored === 'number' && data.tournamentGoalsScored >= 0
          ? Math.floor(data.tournamentGoalsScored)
          : 0
      );
      setTournamentGoalsConceded(
        typeof data.tournamentGoalsConceded === 'number' && data.tournamentGoalsConceded >= 0
          ? Math.floor(data.tournamentGoalsConceded)
          : 0
      );
      setTournamentWins(
        typeof data.tournamentWins === 'number' && data.tournamentWins >= 0
          ? Math.floor(data.tournamentWins)
          : 0
      );
      setTournamentCleanSheets(
        typeof data.tournamentCleanSheets === 'number' && data.tournamentCleanSheets >= 0
          ? Math.floor(data.tournamentCleanSheets)
          : 0
      );
      setTournamentGroupUndefeated(Boolean(data.tournamentGroupUndefeated));
      setIsThirdPlaceMatch(Boolean(data.isThirdPlaceMatch));
      setTopScorers(safeTopScorers);
      setTournamentFinishOutcome(null);
      setIsTwoPlayerMatch(false);
      setEliminatedMessage(null);
      setView('hub');
    } catch {
      clearSavedTournament();
      setView('select');
    }
  };

  // Helper to simulate goals for an AI vs AI match and record into topScorers map
  const recordSimulatedMatchScorers = (
    scorersMap: Map<string, TopScorerEntry>,
    teamA: Team,
    scoreA: number,
    teamB: Team,
    scoreB: number
  ) => {
    const addTeamGoals = (tm: Team, goals: number) => {
      for (let g = 0; g < goals; g++) {
        // Weighted pick toward forward/attacking midfield slots (5, 6, 7)
        const attackerSlots = [7, 7, 6, 6, 5, 4, 3];
        const slotIdx = attackerSlots[Math.floor(Math.random() * attackerSlots.length)];
        const pName = getFictionalPlayerName(tm.id, slotIdx);
        const jersey = slotIdx === 7 ? 9 : slotIdx === 6 ? 10 : slotIdx === 5 ? 8 : 7;
        const key = `${tm.id}_${pName}`;
        const existing = scorersMap.get(key);
        if (existing) {
          existing.goals += 1;
        } else {
          scorersMap.set(key, {
            key,
            playerName: pName,
            jerseyNumber: jersey,
            teamId: tm.id,
            teamName: tm.n,
            teamFlag: tm.f,
            goals: 1,
          });
        }
      }
    };
    addTeamGoals(teamA, scoreA);
    addTeamGoals(teamB, scoreB);
  };

  // Start a new tournament with selected team & chosen setup options (B.6)
  const startTournamentWithSetup = (
    selectedTeam: Team,
    chosenTeamCount: 8 | 16 | 32,
    chosenPlayersPerTeam: 5 | 6 | 7 | 8,
    chosenMatchDuration: MatchDurationMinutesOption = matchDurationMinutes
  ) => {
    setPlayersPerTeam(chosenPlayersPerTeam);
    setTournamentTeamCount(chosenTeamCount);
    setMatchDurationMinutes(chosenMatchDuration);
    saveSettings({
      playersPerTeam: chosenPlayersPerTeam,
      tournamentTeamCount: chosenTeamCount,
      matchDurationMinutes: chosenMatchDuration,
    });

    setMyTeam(selectedTeam);
    const forms = getFormationsForTeamSize(chosenPlayersPerTeam);
    const prefFormIdx = forms.findIndex((f) => f.id === selectedTeam.preferredFormationId);
    setMyFormationIdx(prefFormIdx >= 0 ? prefFormIdx : 0);
    setEliminatedMessage(null);
    setIsTwoPlayerMatch(false);
    setPendingTeamForSetup(null);
    setHubGroupTab('my_group');

    // Reset tournament cumulative stats
    setTournamentGoalsScored(0);
    setTournamentGoalsConceded(0);
    setTournamentWins(0);
    setTournamentCleanSheets(0);
    setTournamentGroupUndefeated(false);
    setIsThirdPlaceMatch(false);
    setTournamentFinishOutcome(null);
    setTopScorers([]);

    const others = TEAMS_DATA.filter((t) => t.id !== selectedTeam.id);
    const shuffled = [...others].sort(() => Math.random() - 0.5);

    const gTeams = [selectedTeam, shuffled[0], shuffled[1], shuffled[2]];
    setGroupTeams(gTeams);
    setStandings(createInitialStandings(gTeams));
    setGroupResults(createGroupFixtures(gTeams));

    // Create all other groups (2 groups for 8 teams, 4 groups for 16 teams, 8 groups for 32 teams)
    const totalGroupsCount = chosenTeamCount === 32 ? 8 : chosenTeamCount === 16 ? 4 : 2;
    const builtOtherGroups: TournamentGroupData[] = [];
    let poolCursor = 3;
    for (let gIdx = 1; gIdx < totalGroupsCount; gIdx++) {
      const ogTeams = [
        shuffled[poolCursor],
        shuffled[poolCursor + 1],
        shuffled[poolCursor + 2],
        shuffled[poolCursor + 3],
      ];
      poolCursor += 4;
      builtOtherGroups.push({
        name: `${GROUP_LETTERS[gIdx]} Grubu`,
        teams: ogTeams,
        standings: createInitialStandings(ogTeams),
        results: createGroupFixtures(ogTeams),
      });
    }
    setOtherGroups(builtOtherGroups);

    setStageType('group');
    setGroupDay(0);
    setKnockoutRound(0);
    setRoundsHistory([]);
    setView('hub');
  };

  // Launch Local 2-Player or Quick Match from QuickMatchModal (C.10)
  const handleStartQuickMatch = (
    homeTeamId: number,
    awayTeamId: number,
    twoPlayer: boolean,
    teamSize?: TeamSizeOption,
    cameraMode?: CameraViewMode,
    chosenDuration?: MatchDurationMinutesOption
  ) => {
    const homeTeam = TEAMS_DATA[homeTeamId] || TEAMS_DATA[0];
    const awayTeam = TEAMS_DATA[awayTeamId] || TEAMS_DATA[1];
    const chosenSize = (teamSize ?? playersPerTeam ?? 8) as 5 | 6 | 7 | 8;
    const activeDuration = (chosenDuration ?? matchDurationMinutes ?? 3) as MatchDurationMinutesOption;
    setPlayersPerTeam(chosenSize);
    setMatchDurationMinutes(activeDuration);
    saveSettings({
      playersPerTeam: chosenSize,
      matchDurationMinutes: activeDuration,
      ...(cameraMode ? { cameraMode } : {}),
    });
    const forms = getFormationsForTeamSize(chosenSize);
    const homeFormIdx = forms.findIndex((f) => f.id === homeTeam.preferredFormationId);
    const awayFormIdx = forms.findIndex((f) => f.id === awayTeam.preferredFormationId);
    setMyFormationIdx(homeFormIdx >= 0 ? homeFormIdx : 0);
    setOppFormationIdx(awayFormIdx >= 0 ? awayFormIdx : 0);
    setMyTeam(homeTeam);
    setCurrentOpp(awayTeam);
    setIsTwoPlayerMatch(twoPlayer);
    setIsFreeKickMode(false);
    setShowQuickMatchModal(false);
    setView('match');
  };

  // Launch "🎯 Frikik & Hedef" Single-Player Skill/Training Mode
  const handleStartFreeKickMode = () => {
    const userTm = myTeam || TEAMS_DATA[0];
    const oppTm =
      TEAMS_DATA.find((t) => t.id !== userTm.id && t.n === 'Brezilya') ||
      TEAMS_DATA.find((t) => t.id !== userTm.id) ||
      TEAMS_DATA[1];
    setMyTeam(userTm);
    setCurrentOpp(oppTm);
    setIsTwoPlayerMatch(false);
    setIsFreeKickMode(true);
    setView('match');
  };

  const getCurrentRoundDisplayName = (): string => {
    if (stageType === 'group') {
      return `GRUP MAÇI ${groupDay + 1}/3`;
    }
    if (isThirdPlaceMatch) {
      return STRINGS.tournamentHub.thirdPlaceRoundName;
    }
    return knockoutLabels[knockoutRound] || 'ELEME TURU';
  };

  const getNextOpponent = (): Team => {
    if (stageType === 'group') {
      const todayMatches = groupResults.filter((m) => m.day === groupDay);
      const myMatch = todayMatches.find((m) => m.a.id === myTeam.id || m.b.id === myTeam.id);
      if (!myMatch) return TEAMS_DATA[1];
      return myMatch.a.id === myTeam.id ? myMatch.b : myMatch.a;
    } else {
      const currentPairs = roundsHistory[knockoutRound] || [];
      const myPair = currentPairs.find((p) => p.a.id === myTeam.id || p.b.id === myTeam.id);
      if (!myPair) return TEAMS_DATA[1];
      return myPair.a.id === myTeam.id ? myPair.b : myPair.a;
    }
  };

  const launchNextMatch = () => {
    const opp = getNextOpponent();
    setCurrentOpp(opp);
    const oppPrefIdx = activeFormations.findIndex((f) => f.id === opp.preferredFormationId);
    setOppFormationIdx(
      oppPrefIdx >= 0 ? oppPrefIdx : Math.floor(Math.random() * activeFormations.length)
    );
    setIsTwoPlayerMatch(false);
    setIsFreeKickMode(false);
    setView('match');
  };

  const handleMatchEnd = (
    myScore: number,
    oppScore: number,
    stats?: MatchStats,
    penaltyScore?: [number, number]
  ) => {
    // If local 2-player exhibition match or Free Kick training mode, return to title
    if (isTwoPlayerMatch || isFreeKickMode) {
      setIsTwoPlayerMatch(false);
      setIsFreeKickMode(false);
      setView('title');
      return;
    }

    const totalKnockoutRounds = knockoutLabels.length;
    const isFinalRound =
      stageType === 'knockout' &&
      !isThirdPlaceMatch &&
      knockoutRound === totalKnockoutRounds - 1;
    const isSemiFinalRound =
      stageType === 'knockout' &&
      !isThirdPlaceMatch &&
      knockoutLabels[knockoutRound] === (ROUND_NAMES[2] || 'Yarı Final');

    const wonViaPenalties =
      Boolean(penaltyScore) && (penaltyScore?.[0] ?? 0) > (penaltyScore?.[1] ?? 0);
    const wonMatch = myScore > oppScore || wonViaPenalties;
    const becameChampion = isFinalRound && wonMatch;
    const wonThirdPlace = stageType === 'knockout' && isThirdPlaceMatch && wonMatch;

    // Update cumulative tournament stats
    const nextGoalsScored = tournamentGoalsScored + myScore;
    const nextGoalsConceded = tournamentGoalsConceded + oppScore;
    const nextWins = tournamentWins + (wonMatch ? 1 : 0);
    const nextCleanSheets = tournamentCleanSheets + (oppScore === 0 ? 1 : 0);
    setTournamentGoalsScored(nextGoalsScored);
    setTournamentGoalsConceded(nextGoalsConceded);
    setTournamentWins(nextWins);
    setTournamentCleanSheets(nextCleanSheets);

    // Build updated Top Scorers map starting from current topScorers
    const scorersMap = new Map<string, TopScorerEntry>();
    topScorers.forEach((entry) => {
      scorersMap.set(entry.key, { ...entry });
    });

    // Record real goals scored in user's match from stats.goalsList
    if (stats?.goalsList && stats.goalsList.length > 0) {
      stats.goalsList.forEach((gRec) => {
        const tm = gRec.teamIndex === 0 ? myTeam : currentOpp;
        const key = `${tm.id}_${gRec.playerName}`;
        const existing = scorersMap.get(key);
        if (existing) {
          existing.goals += 1;
        } else {
          scorersMap.set(key, {
            key,
            playerName: gRec.playerName,
            jerseyNumber: gRec.jerseyNumber,
            teamId: tm.id,
            teamName: tm.n,
            teamFlag: tm.f,
            goals: 1,
          });
        }
      });
    } else {
      recordSimulatedMatchScorers(scorersMap, myTeam, myScore, currentOpp, oppScore);
    }

    if (stageType === 'group') {
      const updatedResults = groupResults.map((m) => {
        if (m.day !== groupDay) return m;
        const involvesMe = m.a.id === myTeam.id || m.b.id === myTeam.id;
        if (involvesMe) {
          return {
            ...m,
            scoreA: m.a.id === myTeam.id ? myScore : oppScore,
            scoreB: m.b.id === myTeam.id ? myScore : oppScore,
          };
        } else {
          // Simulate the other group match in Group A based on team ratings
          const rA = m.a.r;
          const rB = m.b.r;
          const sA = Math.max(0, Math.floor(Math.random() * 3 + (rA - rB) * 0.08));
          const sB = Math.max(0, Math.floor(Math.random() * 3 + (rB - rA) * 0.08));
          recordSimulatedMatchScorers(scorersMap, m.a, sA, m.b, sB);
          return { ...m, scoreA: sA, scoreB: sB };
        }
      });

      setGroupResults(updatedResults);
      const newStandings = recomputeGroupStandings(groupTeams, updatedResults);
      setStandings(newStandings);

      // Simulate the same matchday for all other groups (B..D or B..H)
      const updatedOtherGroups = otherGroups.map((og) => {
        const nextOgResults = og.results.map((m) => {
          if (m.day !== groupDay) return m;
          const rA = m.a.r;
          const rB = m.b.r;
          const sA = Math.max(0, Math.floor(Math.random() * 3 + (rA - rB) * 0.08));
          const sB = Math.max(0, Math.floor(Math.random() * 3 + (rB - rA) * 0.08));
          recordSimulatedMatchScorers(scorersMap, m.a, sA, m.b, sB);
          return { ...m, scoreA: sA, scoreB: sB };
        });
        return {
          ...og,
          results: nextOgResults,
          standings: recomputeGroupStandings(og.teams, nextOgResults),
        };
      });
      setOtherGroups(updatedOtherGroups);

      // Save sorted top scorers
      const sortedScorers = Array.from(scorersMap.values()).sort((a, b) => b.goals - a.goals);
      setTopScorers(sortedScorers);

      const myRank = newStandings.findIndex((s) => s.team.id === myTeam.id);
      const myStanding = newStandings[myRank];
      const undefeatedGroupDone =
        groupDay === 2 && myRank <= 1 && Boolean(myStanding && myStanding.lost === 0);
      if (undefeatedGroupDone) {
        setTournamentGroupUndefeated(true);
      }

      const stageRankReached = groupDay === 2 && myRank <= 1 ? 2 : 1;

      // Evaluate & Persist Career and Achievements with complete tournament stats
      const prevUnlocked = new Set(careerHistory.unlockedIds);
      const updatedCareer = evaluateMatchAchievements(careerHistory, {
        won: wonMatch,
        goalsScored: myScore,
        goalsConceded: oppScore,
        userTeamId: myTeam.id,
        isChampion: false,
        isThirdPlaceWinner: false,
        wonByPenalties: wonViaPenalties,
        undefeatedGroupComplete: undefeatedGroupDone,
        tournamentGoalsScored: nextGoalsScored,
        tournamentGoalsConceded: nextGoalsConceded,
        stageRankReached,
        difficulty,
      });
      setCareerHistory(updatedCareer);
      const newlyUnlocked = updatedCareer.unlockedIds.filter((id) => !prevUnlocked.has(id));
      if (newlyUnlocked.length > 0) {
        const firstId = newlyUnlocked[0];
        const info = STRINGS.achievements.list[firstId];
        if (info) {
          setUnlockedToast(`🏅 Yeni Başarım Kazanıldı: ${info.title}`);
          setTimeout(() => setUnlockedToast(null), 4000);
        }
      }

      if (groupDay < 2) {
        setGroupDay(groupDay + 1);
        setView('hub');
      } else {
        // End of Group Stage -> Top 2 from each group qualify for First Knockout Stage
        const nextStageLabel = knockoutLabels[0] || 'Eleme';
        if (myRank > 1) {
          setEliminatedMessage(
            `Grup aşamasını ${myRank + 1}. sırada tamamladınız. İlk 2 takım ${nextStageLabel} turuna yükseldi.`
          );
          clearSavedTournament();
          setView('hub');
          return;
        }

        // Cross-pair Group Winners (1st) vs Runners-Up (2nd) across adjacent groups (A1 vs B2, B1 vs A2, C1 vs D2, D1 vs C2...)
        const allGroupsOrdered: GroupStanding[][] = [
          newStandings,
          ...updatedOtherGroups.map((og) => og.standings),
        ];
        const firstKoPairs: MatchPair[] = [];

        for (let gIdx = 0; gIdx < allGroupsOrdered.length; gIdx += 2) {
          const grp1 = allGroupsOrdered[gIdx];
          const grp2 = allGroupsOrdered[gIdx + 1];
          if (grp1 && grp2 && grp1.length >= 2 && grp2.length >= 2) {
            firstKoPairs.push({
              a: grp1[0].team,
              b: grp2[1].team,
              scoreA: null,
              scoreB: null,
            });
            firstKoPairs.push({
              a: grp2[0].team,
              b: grp1[1].team,
              scoreA: null,
              scoreB: null,
            });
          }
        }

        setRoundsHistory([firstKoPairs]);
        setStageType('knockout');
        setKnockoutRound(0);
        setIsThirdPlaceMatch(false);
        setView('hub');
      }
    } else {
      // Knockout Stage
      let finalMyScore = myScore;
      let finalOppScore = oppScore;

      if (finalMyScore === finalOppScore) {
        if (penaltyScore && penaltyScore[0] !== penaltyScore[1]) {
          if (penaltyScore[0] > penaltyScore[1]) finalMyScore += 1;
          else finalOppScore += 1;
        } else {
          finalMyScore += 1;
        }
      }

      const currentPairs = roundsHistory[knockoutRound] || [];
      const winners: Team[] = [];
      const losers: Team[] = [];

      const resolvedPairs = currentPairs.map((pair) => {
        const involvesMe = pair.a.id === myTeam.id || pair.b.id === myTeam.id;
        let sA = 0;
        let sB = 0;

        if (involvesMe) {
          sA = pair.a.id === myTeam.id ? finalMyScore : finalOppScore;
          sB = pair.b.id === myTeam.id ? finalMyScore : finalOppScore;
        } else {
          const rA = pair.a.r;
          const rB = pair.b.r;
          sA = Math.max(0, Math.floor(Math.random() * 3 + (rA - rB) * 0.08));
          sB = Math.max(0, Math.floor(Math.random() * 3 + (rB - rA) * 0.08));
          if (sA === sB) {
            if (pair.a.r >= pair.b.r) sA += 1;
            else sB += 1;
          }
          recordSimulatedMatchScorers(scorersMap, pair.a, sA, pair.b, sB);
        }

        if (sA > sB) {
          winners.push(pair.a);
          losers.push(pair.b);
        } else {
          winners.push(pair.b);
          losers.push(pair.a);
        }
        return { ...pair, scoreA: sA, scoreB: sB };
      });

      const sortedScorers = Array.from(scorersMap.values()).sort((a, b) => b.goals - a.goals);
      setTopScorers(sortedScorers);

      const updatedHistory = [...roundsHistory];
      updatedHistory[knockoutRound] = resolvedPairs;

      const userWon = finalMyScore > finalOppScore;

      // Determine stageRankReached for career record (matching BestStageRank: 7=Champion, 6=RunnerUp, 5=Third, 4=Fourth, 3=QF, 2=R16)
      let stageRankReached: BestStageRank = 2;
      if (becameChampion) {
        stageRankReached = 7;
      } else if (isFinalRound && !userWon) {
        stageRankReached = 6;
      } else if (isThirdPlaceMatch) {
        stageRankReached = userWon ? 5 : 4;
      } else if (isSemiFinalRound) {
        stageRankReached = userWon ? 6 : 4;
      } else if (knockoutLabels[knockoutRound] === (ROUND_NAMES[4] || 'Çeyrek Final')) {
        stageRankReached = userWon ? 4 : 3;
      } else {
        stageRankReached = userWon ? 3 : 2;
      }

      // Evaluate & Persist Career and Achievements
      const prevUnlocked = new Set(careerHistory.unlockedIds);
      const updatedCareer = evaluateMatchAchievements(careerHistory, {
        won: wonMatch,
        goalsScored: myScore,
        goalsConceded: oppScore,
        userTeamId: myTeam.id,
        isChampion: becameChampion,
        isThirdPlaceWinner: wonThirdPlace,
        wonByPenalties: wonViaPenalties,
        undefeatedGroupComplete: tournamentGroupUndefeated,
        tournamentGoalsScored: nextGoalsScored,
        tournamentGoalsConceded: nextGoalsConceded,
        stageRankReached,
        difficulty,
      });
      setCareerHistory(updatedCareer);
      const newlyUnlocked = updatedCareer.unlockedIds.filter((id) => !prevUnlocked.has(id));
      if (newlyUnlocked.length > 0) {
        const firstId = newlyUnlocked[0];
        const info = STRINGS.achievements.list[firstId];
        if (info) {
          setUnlockedToast(`🏅 Yeni Başarım Kazanıldı: ${info.title}`);
          setTimeout(() => setUnlockedToast(null), 4000);
        }
      }

      // Case 1: Third-Place Match just finished
      if (isThirdPlaceMatch) {
        setRoundsHistory(updatedHistory);
        setIsThirdPlaceMatch(false);
        clearSavedTournament();
        setTournamentFinishOutcome(userWon ? 'third_place' : 'fourth_place');
        setView('champion');
        return;
      }

      // Case 2: User lost in the Semi-Final -> Route to Third-Place Match ("Üçüncülük Maçı") against the other Semi-Final loser!
      if (!userWon && isSemiFinalRound) {
        const otherSemiLoser =
          losers.find((t) => t.id !== myTeam.id) ||
          TEAMS_DATA.find((t) => t.id !== myTeam.id && t.id !== currentOpp.id) ||
          TEAMS_DATA[1];

        const thirdPlacePair: MatchPair = {
          a: myTeam,
          b: otherSemiLoser,
          scoreA: null,
          scoreB: null,
        };
        updatedHistory.push([thirdPlacePair]);
        setRoundsHistory(updatedHistory);
        setKnockoutRound(knockoutRound + 1);
        setIsThirdPlaceMatch(true);
        setUnlockedToast('🥉 Yarı Finalde kaybettiniz — Dünya Üçüncülük Maçına çıkıyorsunuz!');
        setTimeout(() => setUnlockedToast(null), 4000);
        setView('hub');
        return;
      }

      // Case 3: User lost in Final -> Runner-Up ("Dünya İkincisi")
      if (!userWon && isFinalRound) {
        setRoundsHistory(updatedHistory);
        clearSavedTournament();
        setTournamentFinishOutcome('runner_up');
        setView('champion');
        return;
      }

      // Case 4: User lost in Round of 16 or Quarter-Final -> Eliminated
      if (!userWon) {
        setRoundsHistory(updatedHistory);
        setEliminatedMessage(
          `${knockoutLabels[knockoutRound] || 'Eleme'} turunda ${currentOpp.n} karşısında elendiniz.`
        );
        clearSavedTournament();
        setView('hub');
        return;
      }

      // Case 5: User won the Final -> World Champion!
      if (knockoutRound >= knockoutLabels.length - 1 || winners.length <= 1) {
        setRoundsHistory(updatedHistory);
        clearSavedTournament();
        setTournamentFinishOutcome('champion');
        setView('champion');
        return;
      }

      // Case 6: User won earlier knockout round -> Advance to next knockout round
      const nextPairs: MatchPair[] = [];
      for (let i = 0; i < winners.length; i += 2) {
        nextPairs.push({
          a: winners[i],
          b: winners[i + 1],
          scoreA: null,
          scoreB: null,
        });
      }

      updatedHistory.push(nextPairs);
      setRoundsHistory(updatedHistory);
      setKnockoutRound(knockoutRound + 1);
      setView('hub');
    }
  };

  // Career, Achievements & Cosmetics Modal (C.12)
  const renderCareerModal = () => {
    if (!showCareerModal) return null;
    const achievementOrder: { id: AchievementId; icon: string }[] = [
      { id: 'first_win', icon: '⚽' },
      { id: 'win_streak_3', icon: '🔥' },
      { id: 'win_by_3_goals', icon: '⚡' },
      { id: 'penalty_qualifier', icon: '🧤' },
      { id: 'score_5_goals', icon: '🎯' },
      { id: 'undefeated_group', icon: '🛡️' },
      { id: 'third_place_medal', icon: '🥉' },
      { id: 'turkey_champion', icon: '🇹🇷' },
      { id: 'clean_sheet_champion', icon: '🧱' },
      { id: 'champion_all_difficulties', icon: '👑' },
    ];
    return (
      <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto touch-pan-y">
        <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto touch-pan-y scrollable-view bg-zinc-900 border-2 border-amber-400 rounded-3xl p-5 text-white shadow-2xl">
          <div className="flex items-center justify-between mb-4">
            <div>
              <div className="text-[10px] font-black uppercase tracking-widest text-amber-400">
                PROFİL & KOZMETİK
              </div>
              <h3 className="text-xl font-black">{STRINGS.achievements.modalTitle}</h3>
            </div>
            <button
              onClick={() => setShowCareerModal(false)}
              className="px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold cursor-pointer"
            >
              Kapat
            </button>
          </div>

          {/* Career Summary Grid */}
          <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 mb-4 text-center">
            {[
              { label: 'Maç', val: careerHistory.totalMatchesPlayed },
              { label: STRINGS.achievements.totalWins, val: careerHistory.totalWins },
              {
                label: STRINGS.achievements.winStreakLabel,
                val: `${careerHistory.currentWinStreak ?? 0}/${careerHistory.bestWinStreak ?? 0}`,
              },
              { label: STRINGS.achievements.totalGoals, val: careerHistory.totalGoalsScored },
              { label: STRINGS.achievements.penaltiesWonLabel, val: careerHistory.penaltiesWon ?? 0 },
              { label: STRINGS.achievements.totalChampionships, val: careerHistory.totalChampionships },
            ].map((st, i) => (
              <div
                key={i}
                className="bg-zinc-950 border border-zinc-800 rounded-xl p-2 flex flex-col justify-center"
              >
                <div className="text-sm font-black text-amber-400">{st.val}</div>
                <div className="text-[9px] text-zinc-400 font-bold uppercase mt-0.5">
                  {st.label}
                </div>
              </div>
            ))}
          </div>

          {/* Cosmetics Selector with Real Unlock Conditions (Ball & Ring Styles) */}
          <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-3.5 mb-4 space-y-3">
            <div className="text-xs font-black text-amber-400">
              {STRINGS.achievements.cosmeticsHeading}
            </div>
            <div>
              <div className="text-xs font-bold text-amber-200 mb-1.5">
                {STRINGS.achievements.ballStyleLabel}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'classic', label: STRINGS.achievements.ballStyles.classic },
                    { id: 'gold', label: STRINGS.achievements.ballStyles.gold },
                    { id: 'neon', label: STRINGS.achievements.ballStyles.neon },
                  ] as const
                ).map((b) => {
                  const status = getBallCosmeticUnlockStatus(careerHistory, b.id);
                  const isSelected = selectedBallStyle === b.id && status.unlocked;
                  return (
                    <button
                      key={b.id}
                      onClick={() => handleBallStyleChange(b.id)}
                      disabled={!status.unlocked}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black border transition-all flex flex-col items-center justify-center gap-0.5 ${
                        isSelected
                          ? 'bg-amber-400 text-zinc-950 border-white shadow cursor-pointer'
                          : status.unlocked
                          ? 'bg-zinc-900 text-zinc-200 border-zinc-800 hover:border-zinc-700 cursor-pointer'
                          : 'bg-zinc-950/60 text-zinc-500 border-zinc-800/60 opacity-75 cursor-not-allowed'
                      }`}
                    >
                      <span>
                        {!status.unlocked ? '🔒 ' : ''}
                        {b.label}
                      </span>
                      {!status.unlocked && (
                        <span className="text-[9px] font-semibold text-amber-400/80 leading-tight text-center">
                          {status.requirementText}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <div className="text-xs font-bold text-sky-200 mb-1.5">
                {STRINGS.achievements.ringStyleLabel}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'classic', label: STRINGS.achievements.ringStyles.classic },
                    { id: 'flame', label: STRINGS.achievements.ringStyles.flame },
                    { id: 'emerald', label: STRINGS.achievements.ringStyles.emerald },
                  ] as const
                ).map((r) => {
                  const status = getRingCosmeticUnlockStatus(careerHistory, r.id);
                  const isSelected = selectedRingStyle === r.id && status.unlocked;
                  return (
                    <button
                      key={r.id}
                      onClick={() => handleRingStyleChange(r.id)}
                      disabled={!status.unlocked}
                      className={`py-2 px-2 rounded-xl text-[11px] font-black border transition-all flex flex-col items-center justify-center gap-0.5 ${
                        isSelected
                          ? 'bg-sky-400 text-zinc-950 border-white shadow cursor-pointer'
                          : status.unlocked
                          ? 'bg-zinc-900 text-zinc-200 border-zinc-800 hover:border-zinc-700 cursor-pointer'
                          : 'bg-zinc-950/60 text-zinc-500 border-zinc-800/60 opacity-75 cursor-not-allowed'
                      }`}
                    >
                      <span>
                        {!status.unlocked ? '🔒 ' : ''}
                        {r.label}
                      </span>
                      {!status.unlocked && (
                        <span className="text-[9px] font-semibold text-sky-400/80 leading-tight text-center">
                          {status.requirementText}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Achievements List */}
          <div className="space-y-2">
            {achievementOrder.map(({ id, icon }) => {
              const unlocked = careerHistory.unlockedIds.includes(id);
              const meta = STRINGS.achievements.list[id];
              return (
                <div
                  key={id}
                  className={`p-3 rounded-xl border flex items-center justify-between gap-3 ${
                    unlocked
                      ? 'bg-emerald-500/15 border-emerald-400/50 text-white'
                      : 'bg-zinc-950/70 border-zinc-800 text-zinc-400'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <span className="text-2xl">{icon}</span>
                    <div>
                      <div className="text-xs font-black text-white">{meta.title}</div>
                      <div className="text-[11px] text-zinc-400">{meta.desc}</div>
                    </div>
                  </div>
                  <span
                    className={`text-[10px] font-black px-2.5 py-1 rounded-lg shrink-0 ${
                      unlocked
                        ? 'bg-emerald-400 text-zinc-950'
                        : 'bg-zinc-800 text-zinc-500'
                    }`}
                  >
                    {unlocked ? STRINGS.achievements.unlocked : STRINGS.achievements.locked}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  // Pre-Tournament Setup Modal (B.6: Kaç takım? & Takım başına kaç oyuncu?)
  const renderPreTournamentSetupModal = () => {
    if (!pendingTeamForSetup) return null;
    return (
      <div className="fixed inset-0 bg-black/80 backdrop-blur-md z-50 flex items-center justify-center p-4 overflow-y-auto touch-pan-y">
        <div className="w-full max-w-md bg-zinc-900 border-2 border-amber-400 rounded-3xl p-6 text-white shadow-2xl">
          <div className="inline-flex items-center gap-1.5 text-xs font-black uppercase tracking-widest text-amber-400 mb-1">
            <TeamFlag flag={pendingTeamForSetup.f} className="w-5 h-3.5" />
            <span>{pendingTeamForSetup.n} SEÇİLDİ</span>
          </div>
          <h3 className="text-2xl font-black mb-1">{STRINGS.tournamentSetup.modalTitle}</h3>
          <p className="text-xs text-zinc-400 mb-4">{STRINGS.tournamentSetup.modalSubtitle}</p>

          {/* Question 1: Kaç takım katılsın? (8 / 16 / 32) */}
          <div className="mb-4">
            <div className="text-xs font-black uppercase tracking-wider text-amber-300 mb-2">
              1. {STRINGS.tournamentSetup.teamCountLabel}
            </div>
            <div className="grid grid-cols-3 gap-2">
              {([8, 16, 32] as const).map((cnt) => {
                const active = tournamentTeamCount === cnt;
                const desc =
                  cnt === 8
                    ? STRINGS.tournamentSetup.teamCount8
                    : cnt === 16
                    ? STRINGS.tournamentSetup.teamCount16
                    : STRINGS.tournamentSetup.teamCount32;
                return (
                  <button
                    key={cnt}
                    onClick={() => setTournamentTeamCount(cnt)}
                    className={`p-3 rounded-2xl border text-center transition-all cursor-pointer ${
                      active
                        ? 'bg-amber-500/20 border-amber-400 text-white shadow-lg'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="text-lg font-black text-amber-400">{cnt} Takım</div>
                    <div className="text-[10px] font-semibold mt-0.5 leading-tight">{desc}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Question 2: Takım başına kaç kişi olsun? (5 / 6 / 7 / 8) */}
          <div className="mb-4">
            <div className="text-xs font-black uppercase tracking-wider text-emerald-300 mb-2">
              2. {STRINGS.tournamentSetup.playersPerTeamLabel}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {([5, 6, 7, 8] as const).map((pCount) => {
                const active = playersPerTeam === pCount;
                return (
                  <button
                    key={pCount}
                    onClick={() => setPlayersPerTeam(pCount)}
                    className={`p-2.5 rounded-2xl border text-center transition-all cursor-pointer ${
                      active
                        ? 'bg-emerald-500/20 border-emerald-400 text-white shadow-lg'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="text-base font-black text-emerald-400">{pCount} Kişi</div>
                    <div className="text-[9px] font-semibold mt-0.5 leading-tight">
                      1 KL + {pCount - 1} Saha
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Question 3: Maç Süresi (Dakika) (3 / 5 / 7 / 10) */}
          <div className="mb-5">
            <div className="text-xs font-black uppercase tracking-wider text-amber-300 mb-2">
              3. {STRINGS.tournamentSetup.matchDurationLabel}
            </div>
            <div className="grid grid-cols-4 gap-2">
              {MATCH_DURATION_MINUTES_OPTIONS.map((mins) => {
                const active = matchDurationMinutes === mins;
                return (
                  <button
                    key={mins}
                    onClick={() => handleMatchDurationChange(mins)}
                    className={`p-2.5 rounded-2xl border text-center transition-all cursor-pointer ${
                      active
                        ? 'bg-amber-500/20 border-amber-400 text-white shadow-lg'
                        : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700'
                    }`}
                  >
                    <div className="text-base font-black text-amber-400">{mins} dk</div>
                    <div className="text-[9px] font-semibold mt-0.5 leading-tight">
                      {mins * 60} sn
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              onClick={() => setPendingTeamForSetup(null)}
              className="px-4 py-3.5 rounded-2xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold cursor-pointer"
            >
              {STRINGS.tournamentSetup.cancelBtn}
            </button>
            <button
              onClick={() =>
                startTournamentWithSetup(
                  pendingTeamForSetup,
                  tournamentTeamCount,
                  playersPerTeam,
                  matchDurationMinutes
                )
              }
              className="flex-1 py-3.5 rounded-2xl bg-gradient-to-r from-amber-500 to-yellow-400 hover:brightness-110 text-zinc-950 font-black text-sm shadow-lg cursor-pointer"
            >
              {STRINGS.tournamentSetup.confirmStartBtn}
            </button>
          </div>
        </div>
      </div>
    );
  };

  // 1. TITLE SCREEN
  if (view === 'title') {
    return (
      <div className="h-dvh w-full overflow-y-auto touch-pan-y scrollable-view bg-[radial-gradient(circle_at_center,#064e3b_0%,#022c22_60%,#09090b_100%)] flex flex-col items-center p-4 py-8 text-white select-none">
        {unlockedToast && (
          <div className="fixed top-4 z-50 bg-amber-400 text-zinc-950 font-black text-xs px-4 py-2 rounded-xl shadow-2xl">
            {unlockedToast}
          </div>
        )}
        {renderCareerModal()}
        <QuickMatchModal
          isOpen={showQuickMatchModal}
          mode="twoPlayer"
          initialMatchDurationMinutes={matchDurationMinutes}
          onClose={() => setShowQuickMatchModal(false)}
          onStartMatch={handleStartQuickMatch}
        />

        <div className="max-w-lg w-full my-auto bg-zinc-900/90 border-2 border-amber-500/40 rounded-3xl p-6 sm:p-8 text-center shadow-[0_25px_70px_rgba(0,0,0,0.85)] backdrop-blur-md">
          <div className="inline-flex items-center gap-2 bg-amber-500/20 border border-amber-400/40 text-amber-300 text-xs font-black uppercase tracking-widest px-3.5 py-1.5 rounded-xl mb-3">
            <span>🏆 2026 DÜNYA KUPASI</span>
            <span className="text-amber-200/80">• ⏱️ Her Maç {matchDurationMinutes} Dakika</span>
          </div>
          <h1 className="text-4xl sm:text-5xl font-black tracking-tight text-transparent bg-clip-text bg-gradient-to-b from-white via-amber-200 to-amber-500 drop-shadow mb-2">
            3D FİSKE FUTBOL
          </h1>
          <p className="text-zinc-300 text-sm mb-5">
            Ülkeni seç, 5-8 kişilik kadronu ve taktiğini kur, gruplardan çıkıp Dünya Kupası&apos;nı
            kaldır!
          </p>

          {/* Game Mode & AI Difficulty Options */}
          <div className="bg-zinc-950/80 border border-zinc-800 rounded-2xl p-4 mb-5 text-left space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <div className="text-xs font-black uppercase tracking-wider text-amber-400">
                  Paslı Oyun Sistemi
                </div>
                <div className="text-[11px] text-zinc-400">
                  Takım arkadaşına isabetli pasta ekstra hamle hakkı verir
                </div>
              </div>
              <button
                onClick={handlePassModeToggle}
                className={`px-3.5 py-1.5 rounded-xl font-black text-xs transition-all cursor-pointer shrink-0 border ${
                  passMode
                    ? 'bg-emerald-500 text-zinc-950 border-emerald-300'
                    : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                }`}
              >
                {passMode ? 'AÇIK' : 'KAPALI'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-800/80">
              <div>
                <div className="text-xs font-black uppercase tracking-wider text-sky-400">
                  Atış Yönü Kılavuzu
                </div>
                <div className="text-[11px] text-zinc-400">
                  Nişan alırken topun gideceği yönü ve pas hedefini gösterir
                </div>
              </div>
              <button
                onClick={handleTrajectoryToggle}
                className={`px-3.5 py-1.5 rounded-xl font-black text-xs transition-all cursor-pointer shrink-0 border ${
                  showTrajectory
                    ? 'bg-sky-400 text-zinc-950 border-sky-200'
                    : 'bg-zinc-800 text-zinc-400 border-zinc-700'
                }`}
              >
                {showTrajectory ? 'AÇIK' : 'KAPALI'}
              </button>
            </div>

            <div className="pt-2 border-t border-zinc-800/80">
              <div className="text-xs font-black uppercase tracking-wider text-amber-300 mb-2">
                Yapay Zekâ Zorluk Seviyesi
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[0, 1, 2].map((dIdx) => {
                  const active = difficulty === dIdx;
                  return (
                    <button
                      key={dIdx}
                      onClick={() => handleDifficultyChange(dIdx)}
                      className={`py-2 px-2 rounded-xl border text-center transition-all cursor-pointer ${
                        active
                          ? 'bg-amber-500/20 border-amber-400 text-amber-300 font-black shadow'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700 font-bold'
                      }`}
                    >
                      <div className="text-xs">{DIFFICULTY_NAMES[dIdx]}</div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="pt-2 border-t border-zinc-800/80">
              <div className="text-xs font-black uppercase tracking-wider text-amber-300 mb-2">
                {STRINGS.tournamentSetup.matchDurationLabel}
              </div>
              <div className="grid grid-cols-4 gap-2">
                {MATCH_DURATION_MINUTES_OPTIONS.map((mins) => {
                  const active = matchDurationMinutes === mins;
                  return (
                    <button
                      key={mins}
                      onClick={() => handleMatchDurationChange(mins)}
                      className={`py-2 px-2 rounded-xl border text-center transition-all cursor-pointer ${
                        active
                          ? 'bg-amber-500/20 border-amber-400 text-amber-300 font-black shadow'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700 font-bold'
                      }`}
                    >
                      <div className="text-xs">{mins} dk</div>
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="pt-2 border-t border-zinc-800/80">
              <div className="flex items-center justify-between mb-2">
                <div className="text-xs font-black uppercase tracking-wider text-emerald-300">
                  Grafik Kalitesi (Android / WebView FPS)
                </div>
                <button
                  onClick={toggleFullscreen}
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all cursor-pointer ${
                    isFullscreen
                      ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                      : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:border-zinc-500'
                  }`}
                >
                  {isFullscreen ? '🗗 Tam Ekran Kapat' : '⛶ Tam Ekran'}
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'low', label: 'Düşük' },
                    { id: 'medium', label: 'Orta' },
                    { id: 'high', label: 'Yüksek' },
                  ] as { id: GraphicsQuality; label: string }[]
                ).map((gq) => {
                  const active = graphicsQuality === gq.id;
                  return (
                    <button
                      key={gq.id}
                      onClick={() => handleGraphicsQualityChange(gq.id)}
                      className={`py-2 px-2 rounded-xl border text-center transition-all cursor-pointer ${
                        active
                          ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300 font-black shadow'
                          : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:border-zinc-700 font-bold'
                      }`}
                    >
                      <div className="text-xs">{gq.label}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="space-y-2.5">
            {hasSavedTournament && (
              <button
                onClick={loadSavedTournament}
                className="w-full py-3.5 bg-emerald-500 hover:bg-emerald-400 active:scale-[0.99] text-zinc-950 font-black text-base rounded-2xl shadow-lg transition-all cursor-pointer"
              >
                KAYITLI TURNUVAYA DEVAM ET
              </button>
            )}
            <button
              onClick={() => setView('select')}
              className="w-full py-4 bg-gradient-to-r from-amber-500 via-amber-400 to-yellow-500 hover:brightness-110 active:scale-[0.99] text-zinc-950 font-black text-lg rounded-2xl shadow-[0_10px_30px_rgba(245,158,11,0.4)] transition-all cursor-pointer"
            >
              {hasSavedTournament ? 'YENİ TURNUVA BAŞLAT' : 'TURNUVAYA BAŞLA'}
            </button>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                onClick={() => setShowQuickMatchModal(true)}
                className="py-3 bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/50 text-sky-200 font-black text-xs rounded-2xl transition-all cursor-pointer"
              >
                👥 2 KİŞİLİK / HIZLI MAÇ
              </button>
              <button
                onClick={handleStartFreeKickMode}
                className="py-3 bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-emerald-200 font-black text-xs rounded-2xl transition-all cursor-pointer"
              >
                🎯 FRİKİK & HEDEF
              </button>
            </div>

            <div className="pt-0.5">
              <button
                onClick={() => setShowCareerModal(true)}
                className="w-full py-2.5 bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/50 text-purple-200 font-black text-xs rounded-2xl transition-all cursor-pointer"
              >
                🏅 BAŞARIMLAR & KOZMETİK
              </button>
            </div>

            <div className="pt-1">
              <a
                href="/fiske-futbol-tek-dosya.html"
                download="dunya-kupasi-fiske-futbol-3d.html"
                className="w-full py-2.5 px-3 bg-zinc-900/90 hover:bg-zinc-800 border border-zinc-700 text-emerald-300 font-black text-xs rounded-xl transition-all cursor-pointer flex items-center justify-center gap-2"
              >
                <span>📥 TÜM KODU TEK HTML DOSYASI OLARAK İNDİR (10.125 Satır)</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 2. TEAM SELECTION SCREEN (Opens Pre-Tournament Setup Modal on Team Click)
  if (view === 'select') {
    return (
      <div className="h-dvh w-full overflow-y-auto touch-pan-y scrollable-view bg-zinc-950 text-white flex flex-col items-center p-4 sm:p-6 pb-12 select-none">
        {renderPreTournamentSetupModal()}
        <div className="max-w-4xl w-full">
          <div className="flex items-center justify-between mb-6">
            <div>
              <div className="text-xs font-bold uppercase tracking-widest text-amber-400">
                32 MİLLİ TAKIM
              </div>
              <h2 className="text-2xl sm:text-3xl font-black">ÜLKENİ SEÇ</h2>
            </div>
            <button
              onClick={() => setView('title')}
              className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold cursor-pointer"
            >
              ← Geri
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {TEAMS_DATA.map((t) => (
              <button
                key={t.id}
                onClick={() => setPendingTeamForSetup(t)}
                className="group bg-zinc-900 hover:bg-zinc-800/90 border-2 border-zinc-800 hover:border-amber-400 rounded-2xl p-3.5 flex flex-col items-center text-center transition-all cursor-pointer shadow-lg"
              >
                <div
                  className="w-14 h-14 rounded-full flex items-center justify-center font-black text-sm shadow-md mb-2.5 group-hover:scale-110 transition-transform border-4"
                  style={{
                    background: `linear-gradient(135deg, ${t.c} 55%, ${t.c2 || '#18181b'} 45%)`,
                    borderColor: t.c2 || '#18181b',
                    color: '#ffffff',
                    textShadow: '0 1px 3px rgba(0,0,0,0.9)',
                  }}
                >
                  {t.r}
                </div>
                <div className="inline-flex items-center justify-center gap-1.5 font-black text-sm text-white leading-tight break-words">
                  <TeamFlag flag={t.f} className="w-5 h-3.5" />
                  <span>{t.n}</span>
                </div>
                <div className="text-[11px] text-amber-400 font-bold mt-1">Güç: {t.r}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  // 3. TACTICS / FORMATION SCREEN
  if (view === 'tactics') {
    const selectedForm = activeFormations[myFormationIdx] || activeFormations[0];
    return (
      <div className="h-dvh w-full overflow-y-auto touch-pan-y scrollable-view bg-zinc-950 text-white flex flex-col items-center p-4 sm:p-6 pb-12 select-none">
        <div className="max-w-3xl w-full">
          <div className="flex items-center justify-between mb-5">
            <div>
              <div className="text-xs font-bold uppercase tracking-widest text-amber-400">
                TAKTİK TAHTASI ({playersPerTeam} OYUNCU)
              </div>
              <h2 className="text-2xl font-black">DİZİLİŞ & TAKTİK SEÇİMİ</h2>
            </div>
            <button
              onClick={() => setView('hub')}
              className="px-4 py-2 rounded-xl bg-amber-400 text-zinc-950 font-black text-xs cursor-pointer"
            >
              Kaydet ve Dön
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Formation List */}
            <div className="space-y-2.5">
              {activeFormations.map((f, idx) => {
                const active = idx === myFormationIdx;
                return (
                  <button
                    key={f.id}
                    onClick={() => setMyFormationIdx(idx)}
                    className={`w-full text-left p-4 rounded-2xl border-2 transition-all cursor-pointer ${
                      active
                        ? 'bg-emerald-950/60 border-amber-400 shadow-lg'
                        : 'bg-zinc-900 border-zinc-800 hover:border-zinc-700'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1 gap-2">
                      <span className="font-black text-base text-white">
                        {f.icon} {f.shortLabel}
                      </span>
                      {active && (
                        <span className="text-[10px] bg-amber-400 text-zinc-950 font-black px-2 py-0.5 rounded shrink-0">
                          SEÇİLİ
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-zinc-400">{f.description}</p>
                  </button>
                );
              })}
            </div>

            {/* Visual Mini Pitch Preview */}
            <div className="bg-emerald-900 border-4 border-white/80 rounded-2xl p-4 relative h-80 flex flex-col justify-between overflow-hidden shadow-inner">
              <div className="absolute inset-x-0 top-1/2 h-0.5 bg-white/40" />
              <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-20 h-20 rounded-full border-2 border-white/40" />
              <div className="text-center text-[11px] font-black uppercase tracking-widest text-emerald-200/80 z-10">
                Rakip Yarı Saha ↑
              </div>

              {selectedForm.positions.map(([px, py], idx) => {
                const leftPct = (px / PITCH_WIDTH) * 100;
                const topPct = (py / PITCH_HEIGHT) * 100;
                return (
                  <div
                    key={idx}
                    style={{
                      left: `${leftPct}%`,
                      top: `${topPct}%`,
                      backgroundColor: myTeam.c,
                      borderColor: myTeam.c2 || '#18181b',
                    }}
                    className="absolute -translate-x-1/2 -translate-y-1/2 w-8 h-8 rounded-full border-2 flex items-center justify-center text-[10px] font-black text-white shadow-lg"
                  >
                    {idx === 0 ? 'KL' : idx}
                  </div>
                );
              })}

              <div className="text-center text-[11px] font-black uppercase tracking-widest text-emerald-200/80 z-10">
                Kendi Kalemiz ({selectedForm.shortLabel})
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // 4. KNOCKOUT BRACKET SCREEN
  if (view === 'bracket') {
    const bracketLabels = isThirdPlaceMatch
      ? [...knockoutLabels.slice(0, knockoutRound), STRINGS.tournamentHub.thirdPlaceRoundName]
      : knockoutLabels;

    return (
      <div className="h-dvh w-full overflow-y-auto touch-pan-y scrollable-view bg-zinc-950 text-white flex flex-col items-center p-4 sm:p-6 pb-12 select-none">
        <div className="max-w-5xl w-full">
          <div className="flex items-center justify-between mb-6">
            <div>
              <div className="text-xs font-bold uppercase tracking-widest text-amber-400">
                TURNUVA AĞACI ({tournamentTeamCount} TAKIM)
              </div>
              <h2 className="text-2xl font-black">ELEME TURLARI EŞLEŞMELERİ</h2>
            </div>
            <button
              onClick={() => setView('hub')}
              className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold cursor-pointer"
            >
              ← Turnuva Merkezine Dön
            </button>
          </div>

          {roundsHistory.length === 0 ? (
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-8 text-center text-zinc-400">
              Eleme turları grup aşaması tamamlandığında (ilk 2 takım çıktığında) başlayacaktır.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {bracketLabels.map((rName, rIdx) => {
                const pairs = roundsHistory[rIdx] || [];
                return (
                  <div
                    key={`${rName}_${rIdx}`}
                    className="bg-zinc-900/90 border border-zinc-800 rounded-2xl p-3.5"
                  >
                    <div className="text-xs font-black uppercase tracking-wider text-amber-400 mb-3 pb-2 border-b border-zinc-800">
                      {rName}
                    </div>
                    {pairs.length === 0 ? (
                      <div className="text-xs text-zinc-600 italic py-4 text-center">
                        Henüz oynanmadı
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {pairs.map((p, idx) => {
                          const isMine = p.a.id === myTeam.id || p.b.id === myTeam.id;
                          return (
                            <div
                              key={idx}
                              className={`p-2.5 rounded-xl border text-xs ${
                                isMine
                                  ? 'bg-amber-500/10 border-amber-500/50'
                                  : 'bg-zinc-950 border-zinc-800'
                              }`}
                            >
                              <div className="flex justify-between items-center gap-2 mb-1">
                                <span
                                  className={`inline-flex items-center gap-1.5 font-bold break-words ${
                                    p.a.id === myTeam.id ? 'text-amber-300' : 'text-zinc-200'
                                  }`}
                                >
                                  <TeamFlag flag={p.a.f} className="w-4 h-3" />
                                  <span>{p.a.n}</span>
                                </span>
                                <span className="font-mono font-black">
                                  {p.scoreA !== null ? p.scoreA : '-'}
                                </span>
                              </div>
                              <div className="flex justify-between items-center gap-2">
                                <span
                                  className={`inline-flex items-center gap-1.5 font-bold break-words ${
                                    p.b.id === myTeam.id ? 'text-amber-300' : 'text-zinc-200'
                                  }`}
                                >
                                  <TeamFlag flag={p.b.f} className="w-4 h-3" />
                                  <span>{p.b.n}</span>
                                </span>
                                <span className="font-mono font-black">
                                  {p.scoreB !== null ? p.scoreB : '-'}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    );
  }

  // 5. MATCH SCREEN
  if (view === 'match') {
    const roundLabel = isFreeKickMode
      ? '🎯 FRİKİK & HEDEF'
      : isTwoPlayerMatch
      ? '2 KİŞİLİK YEREL MAÇ'
      : getCurrentRoundDisplayName();

    return (
      <div className="w-full h-dvh overflow-hidden">
        <PitchCanvas
          myTeam={myTeam}
          oppTeam={currentOpp}
          myFormation={activeFormations[myFormationIdx] || activeFormations[0]}
          oppFormation={activeFormations[oppFormationIdx] || activeFormations[0]}
          roundLabel={roundLabel}
          isGroupStage={isTwoPlayerMatch || isFreeKickMode ? true : stageType === 'group'}
          passMode={passMode}
          showTrajectory={showTrajectory}
          difficulty={difficulty}
          playersPerTeam={playersPerTeam}
          matchDurationMinutes={matchDurationMinutes}
          isTwoPlayer={isTwoPlayerMatch}
          isFreeKickMode={isFreeKickMode}
          onMatchEnd={handleMatchEnd}
          onForfeit={() => {
            if (isFreeKickMode || isTwoPlayerMatch) {
              setIsFreeKickMode(false);
              setIsTwoPlayerMatch(false);
              setView('title');
            } else {
              setView('hub');
            }
          }}
          onChangeFormation={(idx) => setMyFormationIdx(idx)}
        />
      </div>
    );
  }

  // 6. TOURNAMENT FINISH SCREEN (CHAMPION / RUNNER-UP / 3RD PLACE / 4TH PLACE)
  if (view === 'champion') {
    const outcome = tournamentFinishOutcome || 'champion';
    const badgeEmoji =
      outcome === 'champion'
        ? '🏆'
        : outcome === 'runner_up'
        ? '🥈'
        : outcome === 'third_place'
        ? '🥉'
        : '🎖️';
    const titleText =
      outcome === 'champion'
        ? STRINGS.endScreen.championTitle
        : outcome === 'runner_up'
        ? STRINGS.endScreen.runnerUpTitle
        : outcome === 'third_place'
        ? STRINGS.endScreen.thirdPlaceWonTitle
        : STRINGS.endScreen.fourthPlaceTitle;
    const descText =
      outcome === 'champion'
        ? 'Tebrikler! Grup aşamasını ve tüm eleme turlarını geçerek Dünya Kupası’nı kazandınız!'
        : outcome === 'runner_up'
        ? STRINGS.endScreen.runnerUpDesc
        : outcome === 'third_place'
        ? STRINGS.endScreen.thirdPlaceWonDesc
        : STRINGS.endScreen.fourthPlaceDesc;

    return (
      <div className="h-dvh w-full overflow-y-auto touch-pan-y scrollable-view bg-[radial-gradient(circle_at_center,#78350f_0%,#09090b_75%)] text-white flex flex-col items-center p-6 text-center select-none">
        <div className="max-w-md w-full my-auto bg-zinc-900/90 border-2 border-amber-400 rounded-3xl p-7 shadow-[0_0_80px_rgba(251,191,36,0.35)]">
          <div className="text-6xl mb-3">{badgeEmoji}</div>
          <div className="text-xs font-black uppercase tracking-widest text-amber-400 mb-1">
            {titleText}
          </div>
          <h1 className="inline-flex items-center justify-center gap-2.5 text-3xl sm:text-4xl font-black text-white mb-2">
            <TeamFlag flag={myTeam.f} className="w-9 h-6" />
            <span>{myTeam.n}</span>
          </h1>
          <p className="text-sm text-zinc-300 mb-5">{descText}</p>

          {/* Tournament Summary Stats Box */}
          <div className="bg-zinc-950/90 border border-zinc-800 rounded-2xl p-3.5 mb-5">
            <div className="text-[10px] font-black uppercase tracking-widest text-amber-400 mb-2">
              {STRINGS.endScreen.statsTitle}
            </div>
            <div className="grid grid-cols-4 gap-2 text-center">
              <div className="bg-zinc-900 rounded-xl p-2">
                <div className="text-base font-black text-emerald-400">{tournamentWins}</div>
                <div className="text-[9px] text-zinc-400 font-bold uppercase">
                  {STRINGS.endScreen.wins}
                </div>
              </div>
              <div className="bg-zinc-900 rounded-xl p-2">
                <div className="text-base font-black text-amber-400">{tournamentGoalsScored}</div>
                <div className="text-[9px] text-zinc-400 font-bold uppercase">
                  {STRINGS.endScreen.goalsFor}
                </div>
              </div>
              <div className="bg-zinc-900 rounded-xl p-2">
                <div className="text-base font-black text-rose-400">{tournamentGoalsConceded}</div>
                <div className="text-[9px] text-zinc-400 font-bold uppercase">
                  {STRINGS.endScreen.goalsAgainst}
                </div>
              </div>
              <div className="bg-zinc-900 rounded-xl p-2">
                <div className="text-base font-black text-sky-400">{tournamentCleanSheets}</div>
                <div className="text-[9px] text-zinc-400 font-bold uppercase">
                  {STRINGS.endScreen.cleanSheets}
                </div>
              </div>
            </div>
          </div>

          <button
            onClick={() => setView('title')}
            className="w-full py-4 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black rounded-2xl text-base cursor-pointer"
          >
            {STRINGS.endScreen.newTournament}
          </button>
        </div>
      </div>
    );
  }

  // 7. TOURNAMENT HUB SCREEN
  const nextOpponent = getNextOpponent();
  const activeFormation = activeFormations[myFormationIdx] || activeFormations[0];

  return (
    <div className="h-dvh w-full overflow-y-auto touch-pan-y scrollable-view bg-zinc-950 text-white flex flex-col items-center p-4 sm:p-6 pb-12 select-none">
      {unlockedToast && (
        <div className="fixed top-4 z-50 bg-amber-400 text-zinc-950 font-black text-xs px-4 py-2 rounded-xl shadow-2xl">
          {unlockedToast}
        </div>
      )}
      {renderCareerModal()}

      <div className="max-w-4xl w-full space-y-4">
        {/* Top Header */}
        <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className="w-12 h-12 rounded-full border-4 flex items-center justify-center font-black text-sm shadow shrink-0"
              style={{
                background: `linear-gradient(135deg, ${myTeam.c} 55%, ${myTeam.c2 || '#18181b'} 45%)`,
                borderColor: myTeam.c2 || '#18181b',
              }}
            >
              {myTeam.r}
            </div>
            <div>
              <div className="text-[11px] font-bold uppercase tracking-widest text-amber-400">
                TURNUVA MERKEZİ ({tournamentTeamCount} TAKIM • {playersPerTeam}v{playersPerTeam} • ⏱️{' '}
                {matchDurationMinutes} DK)
              </div>
              <h2 className="inline-flex items-center gap-2 text-xl font-black leading-tight">
                <TeamFlag flag={myTeam.f} className="w-6 h-4" />
                <span>{myTeam.n}</span>
              </h2>
              <div className="text-xs text-emerald-400 font-bold mt-0.5">
                📋 {activeFormation.shortLabel} • ⏱️ {matchDurationMinutes} Dakika ({matchDurationMinutes * 60}s)
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              onClick={handlePassModeToggle}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                passMode
                  ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                  : 'bg-zinc-800 border-zinc-700 text-zinc-400'
              }`}
            >
              Paslı Oyun: {passMode ? 'AÇIK' : 'KAPALI'}
            </button>
            <button
              onClick={handleTrajectoryToggle}
              className={`px-3 py-2 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                showTrajectory
                  ? 'bg-sky-500/20 border-sky-400 text-sky-300'
                  : 'bg-zinc-800 border-zinc-700 text-zinc-400'
              }`}
            >
              Nişan Çizgisi: {showTrajectory ? 'AÇIK' : 'KAPALI'}
            </button>
            <button
              onClick={() => setShowCareerModal(true)}
              className="px-3 py-2 rounded-xl bg-purple-500/20 border border-purple-400/50 text-purple-200 text-xs font-bold cursor-pointer"
            >
              🏅 Başarımlar
            </button>
            <button
              onClick={() => setView('select')}
              className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-bold cursor-pointer"
            >
              Takım Değiştir
            </button>
          </div>
        </div>

        {eliminatedMessage ? (
          <div className="bg-red-950/60 border-2 border-red-500/60 rounded-2xl p-6 text-center space-y-4">
            <div className="text-2xl font-black text-red-300">TURNUVADAN ELENDİNİZ</div>
            <p className="text-sm text-zinc-200">{eliminatedMessage}</p>
            <button
              onClick={() =>
                startTournamentWithSetup(myTeam, tournamentTeamCount, playersPerTeam)
              }
              className="px-6 py-3 bg-amber-400 hover:bg-amber-300 text-zinc-950 font-black rounded-xl text-sm cursor-pointer"
            >
              TEKRAR DENE
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Left Column: Standings (My Group / Other Groups) or Knockout Progress + Top Scorers */}
            <div className="lg:col-span-2 space-y-4">
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4">
                {stageType === 'group' ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => setHubGroupTab('my_group')}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                            hubGroupTab === 'my_group'
                              ? 'bg-amber-400 text-zinc-950 shadow'
                              : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                          }`}
                        >
                          A Grubu (Grubum)
                        </button>
                        {otherGroups.length > 0 && (
                          <button
                            onClick={() => setHubGroupTab('other_groups')}
                            className={`px-3 py-1.5 rounded-xl text-xs font-black transition-all cursor-pointer ${
                              hubGroupTab === 'other_groups'
                                ? 'bg-amber-400 text-zinc-950 shadow'
                                : 'bg-zinc-800 text-zinc-300 hover:bg-zinc-700'
                            }`}
                          >
                            Diğer Gruplar ({otherGroups.length})
                          </button>
                        )}
                      </div>
                      <span className="text-xs text-zinc-400 font-bold">
                        Maç Günü: {groupDay + 1} / 3
                      </span>
                    </div>

                    {hubGroupTab === 'my_group' ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-zinc-800 text-zinc-400">
                              <th className="py-2">Sıra</th>
                              <th className="py-2">Takım</th>
                              <th className="py-2 text-center">O</th>
                              <th className="py-2 text-center">G</th>
                              <th className="py-2 text-center">B</th>
                              <th className="py-2 text-center">M</th>
                              <th className="py-2 text-center">AV</th>
                              <th className="py-2 text-right">P</th>
                            </tr>
                          </thead>
                          <tbody>
                            {standings.map((s, idx) => {
                              const isMe = s.team.id === myTeam.id;
                              return (
                                <tr
                                  key={s.team.id}
                                  className={`border-b border-zinc-800/60 ${
                                    isMe ? 'bg-amber-500/10 font-bold text-amber-300' : ''
                                  }`}
                                >
                                  <td className="py-2.5 pr-2">
                                    <span
                                      className={`inline-block w-5 h-5 rounded-full text-center leading-5 text-[11px] font-black ${
                                        idx < 2
                                          ? 'bg-emerald-500 text-zinc-950'
                                          : 'bg-zinc-800 text-zinc-400'
                                      }`}
                                    >
                                      {idx + 1}
                                    </span>
                                  </td>
                                  <td className="py-2.5 flex items-center gap-2">
                                    <span
                                      className="w-3.5 h-3.5 rounded-full inline-block border shrink-0"
                                      style={{
                                        backgroundColor: s.team.c,
                                        borderColor: s.team.c2 || '#18181b',
                                      }}
                                    />
                                    <span className="inline-flex items-center gap-1.5 break-words">
                                      <TeamFlag flag={s.team.f} className="w-4 h-3" />
                                      <span>{s.team.n}</span>
                                    </span>
                                  </td>
                                  <td className="py-2.5 text-center">{s.played}</td>
                                  <td className="py-2.5 text-center">{s.won}</td>
                                  <td className="py-2.5 text-center">{s.drawn}</td>
                                  <td className="py-2.5 text-center">{s.lost}</td>
                                  <td className="py-2.5 text-center">{s.gf - s.ga}</td>
                                  <td className="py-2.5 text-right font-black text-sm">{s.pts}</td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-h-80 overflow-y-auto pr-1">
                        {otherGroups.map((og) => (
                          <div
                            key={og.name}
                            className="bg-zinc-950 border border-zinc-800 rounded-xl p-3"
                          >
                            <div className="text-xs font-black text-amber-400 mb-2">
                              {og.name}
                            </div>
                            <table className="w-full text-left text-[11px]">
                              <thead>
                                <tr className="border-b border-zinc-800 text-zinc-500">
                                  <th className="pb-1">#</th>
                                  <th className="pb-1">Takım</th>
                                  <th className="pb-1 text-center">O</th>
                                  <th className="pb-1 text-center">AV</th>
                                  <th className="pb-1 text-right">P</th>
                                </tr>
                              </thead>
                              <tbody>
                                {og.standings.map((s, idx) => (
                                  <tr
                                    key={s.team.id}
                                    className="border-b border-zinc-900/80 last:border-none"
                                  >
                                    <td className="py-1 pr-1">
                                      <span
                                        className={`inline-block w-4 h-4 rounded-full text-center leading-4 text-[10px] font-black ${
                                          idx < 2
                                            ? 'bg-emerald-500 text-zinc-950'
                                            : 'bg-zinc-800 text-zinc-400'
                                        }`}
                                      >
                                        {idx + 1}
                                      </span>
                                    </td>
                                    <td className="py-1 font-semibold">
                                      <span className="inline-flex items-center gap-1.5">
                                        <TeamFlag flag={s.team.f} className="w-3.5 h-2.5" />
                                        <span>{s.team.n}</span>
                                      </span>
                                    </td>
                                    <td className="py-1 text-center text-zinc-400">{s.played}</td>
                                    <td className="py-1 text-center text-zinc-400">
                                      {s.gf - s.ga}
                                    </td>
                                    <td className="py-1 text-right font-black text-amber-300">
                                      {s.pts}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="flex items-center justify-between mb-3">
                      <h3 className="text-sm font-black uppercase tracking-wider text-amber-400">
                        ELEME AŞAMASI: {getCurrentRoundDisplayName()}
                      </h3>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {(roundsHistory[knockoutRound] || []).map((p, i) => {
                        const isMine = p.a.id === myTeam.id || p.b.id === myTeam.id;
                        return (
                          <div
                            key={i}
                            className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                              isMine
                                ? 'bg-amber-500/10 border-amber-400 text-white font-bold'
                                : 'bg-zinc-950 border-zinc-800 text-zinc-300'
                            }`}
                          >
                            <span className="inline-flex items-center gap-1.5 break-words">
                              <TeamFlag flag={p.a.f} className="w-4 h-3" />
                              <span>{p.a.n}</span>
                            </span>
                            <span className="text-amber-400 font-black px-2 shrink-0">VS</span>
                            <span className="inline-flex items-center justify-end gap-1.5 break-words text-right">
                              <span>{p.b.n}</span>
                              <TeamFlag flag={p.b.f} className="w-4 h-3" />
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </div>

              {/* Top Scorers (Gol Krallığı) Leaderboard Card */}
              <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4">
                <div className="flex items-center justify-between mb-2.5">
                  <h3 className="text-xs font-black uppercase tracking-wider text-amber-400">
                    ⚽ TURNUVA GOL KRALLIĞI
                  </h3>
                  <span className="text-[11px] text-zinc-400 font-semibold">
                    Toplam Atılan Golünüz: {tournamentGoalsScored}
                  </span>
                </div>
                {topScorers.length === 0 ? (
                  <div className="text-xs text-zinc-500 italic py-2">
                    İlk maçlar oynandığında gol krallığı sıralaması burada görünecek.
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {topScorers.slice(0, 6).map((sc, idx) => {
                      const isMyTeamPlayer = sc.teamId === myTeam.id;
                      return (
                        <div
                          key={sc.key}
                          className={`flex items-center justify-between px-3 py-2 rounded-xl border text-xs ${
                            isMyTeamPlayer
                              ? 'bg-amber-500/15 border-amber-400/50 text-amber-200'
                              : 'bg-zinc-950 border-zinc-800 text-zinc-300'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[11px] font-black text-amber-400 w-4">
                              {idx + 1}.
                            </span>
                            <span className="inline-flex items-center gap-1.5 truncate font-bold">
                              <TeamFlag flag={sc.teamFlag} className="w-4 h-3" />
                              <span className="truncate">
                                #{sc.jerseyNumber} {sc.playerName}
                              </span>
                            </span>
                          </div>
                          <span className="font-black text-emerald-400 shrink-0 ml-2">
                            {sc.goals} Gol
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Right Column: Next Match Card & Action Buttons */}
            <div className="bg-zinc-900 border border-zinc-800 rounded-2xl p-4 flex flex-col justify-between space-y-4">
              <div>
                <div className="text-xs font-black uppercase tracking-widest text-emerald-400 mb-2">
                  SIRADAKİ KARŞILAŞMA ({getCurrentRoundDisplayName()})
                </div>
                <div className="bg-zinc-950 border border-zinc-800 rounded-2xl p-4 text-center">
                  <div className="flex items-center justify-around mb-3 gap-2">
                    <div className="flex flex-col items-center flex-1">
                      <div
                        className="w-12 h-12 rounded-full border-4 flex items-center justify-center font-black text-xs mb-1.5"
                        style={{
                          background: `linear-gradient(135deg, ${myTeam.c} 55%, ${myTeam.c2 || '#18181b'} 45%)`,
                          borderColor: myTeam.c2 || '#18181b',
                        }}
                      >
                        {myTeam.r}
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-black leading-tight break-words">
                        <TeamFlag flag={myTeam.f} className="w-4 h-3" />
                        <span>{myTeam.n}</span>
                      </span>
                    </div>

                    <div className="text-lg font-black text-amber-400 shrink-0">VS</div>

                    <div className="flex flex-col items-center flex-1">
                      <div
                        className="w-12 h-12 rounded-full border-4 flex items-center justify-center font-black text-xs mb-1.5"
                        style={{
                          background: `linear-gradient(135deg, ${nextOpponent.c} 55%, ${nextOpponent.c2 || '#18181b'} 45%)`,
                          borderColor: nextOpponent.c2 || '#18181b',
                        }}
                      >
                        {nextOpponent.r}
                      </div>
                      <span className="inline-flex items-center gap-1 text-xs font-black leading-tight break-words">
                        <TeamFlag flag={nextOpponent.f} className="w-4 h-3" />
                        <span>{nextOpponent.n}</span>
                      </span>
                    </div>
                  </div>

                  {/* Difficulty Selector in Hub */}
                  <div className="pt-2.5 border-t border-zinc-800/80">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-zinc-400 mb-1.5">
                      Maç Zorluğu
                    </div>
                    <div className="grid grid-cols-3 gap-1.5">
                      {[0, 1, 2].map((dIdx) => (
                        <button
                          key={dIdx}
                          onClick={() => handleDifficultyChange(dIdx)}
                          className={`py-1.5 rounded-lg text-[11px] font-black border transition-all cursor-pointer ${
                            difficulty === dIdx
                              ? 'bg-amber-500/20 border-amber-400 text-amber-300'
                              : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {DIFFICULTY_NAMES[dIdx]}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setView('tactics')}
                    className="py-2.5 bg-zinc-800 hover:bg-zinc-700 text-amber-300 rounded-xl text-xs font-black border border-zinc-700 cursor-pointer transition-colors"
                  >
                    📋 Diziliş & Taktik
                  </button>
                  <button
                    onClick={() => setView('bracket')}
                    className="py-2.5 bg-zinc-800 hover:bg-zinc-700 text-sky-300 rounded-xl text-xs font-black border border-zinc-700 cursor-pointer transition-colors"
                  >
                    🏆 Turnuva Ağacı
                  </button>
                </div>

                <button
                  onClick={launchNextMatch}
                  className="w-full py-3.5 bg-gradient-to-r from-emerald-500 to-green-400 hover:brightness-110 text-zinc-950 font-black rounded-xl text-base shadow-lg cursor-pointer"
                >
                  MAÇA ÇIK ⚽
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
export default App;
