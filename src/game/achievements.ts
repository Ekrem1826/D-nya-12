/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { STRINGS } from '../strings.ts';

export type AchievementId =
  | 'first_win'
  | 'score_5_goals'
  | 'turkey_champion'
  | 'clean_sheet_champion'
  | 'undefeated_group'
  | 'third_place_medal'
  | 'win_streak_3'
  | 'win_by_3_goals'
  | 'penalty_qualifier'
  | 'champion_all_difficulties';

export type BestStageRank =
  | 0 // Henüz Yok
  | 1 // Grup Aşaması
  | 2 // Son 16
  | 3 // Çeyrek Final
  | 4 // Dünya Dördüncüsü
  | 5 // Dünya Üçüncüsü
  | 6 // Dünya İkincisi
  | 7; // Dünya Şampiyonu

export interface CareerHistoryState {
  unlockedIds: AchievementId[];
  totalChampionships: number;
  bestStageRank: BestStageRank;
  totalMatchesPlayed: number;
  totalWins: number;
  totalGoalsScored: number;
  currentWinStreak?: number;
  bestWinStreak?: number;
  penaltiesWon?: number;
  difficultiesWon?: number[]; // [0, 1, 2]
}

const ACHIEVEMENTS_STORAGE_KEY = 'worldcup_fiske_achievements';

const DEFAULT_CAREER_STATE: CareerHistoryState = {
  unlockedIds: [],
  totalChampionships: 0,
  bestStageRank: 0,
  totalMatchesPlayed: 0,
  totalWins: 0,
  totalGoalsScored: 0,
  currentWinStreak: 0,
  bestWinStreak: 0,
  penaltiesWon: 0,
  difficultiesWon: [],
};

export function getBestResultLabel(rank: BestStageRank): string {
  switch (rank) {
    case 7:
      return STRINGS.achievements.bestResults.champion;
    case 6:
      return STRINGS.achievements.bestResults.runnerUp;
    case 5:
      return STRINGS.achievements.bestResults.third;
    case 4:
      return STRINGS.achievements.bestResults.fourth;
    case 3:
      return STRINGS.achievements.bestResults.qf;
    case 2:
      return STRINGS.achievements.bestResults.r16;
    case 1:
      return STRINGS.achievements.bestResults.group;
    default:
      return STRINGS.achievements.bestResults.none;
  }
}

const VALID_ACHIEVEMENT_IDS: Set<AchievementId> = new Set([
  'first_win',
  'score_5_goals',
  'turkey_champion',
  'clean_sheet_champion',
  'undefeated_group',
  'third_place_medal',
  'win_streak_3',
  'win_by_3_goals',
  'penalty_qualifier',
  'champion_all_difficulties',
]);

function sanitizeNonNegativeInt(val: unknown, fallback = 0): number {
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : fallback;
}

export function loadCareerHistory(): CareerHistoryState {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_CAREER_STATE };
    const raw = localStorage.getItem(ACHIEVEMENTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CAREER_STATE };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_CAREER_STATE };
    }
    const rawRank = sanitizeNonNegativeInt(parsed.bestStageRank, 0);
    const clampedRank = Math.max(0, Math.min(7, rawRank)) as BestStageRank;
    const unlockedIds: AchievementId[] = Array.isArray(parsed.unlockedIds)
      ? Array.from(
          new Set<AchievementId>(
            parsed.unlockedIds.filter(
              (id: unknown): id is AchievementId =>
                typeof id === 'string' && VALID_ACHIEVEMENT_IDS.has(id as AchievementId)
            )
          )
        )
      : [];
    const difficultiesWon: number[] = Array.isArray(parsed.difficultiesWon)
      ? Array.from(
          new Set<number>(
            parsed.difficultiesWon.filter(
              (d: unknown): d is number =>
                typeof d === 'number' && (d === 0 || d === 1 || d === 2)
            )
          )
        )
      : [];
    return {
      unlockedIds,
      totalChampionships: sanitizeNonNegativeInt(parsed.totalChampionships, 0),
      bestStageRank: clampedRank,
      totalMatchesPlayed: sanitizeNonNegativeInt(parsed.totalMatchesPlayed, 0),
      totalWins: sanitizeNonNegativeInt(parsed.totalWins, 0),
      totalGoalsScored: sanitizeNonNegativeInt(parsed.totalGoalsScored, 0),
      currentWinStreak: sanitizeNonNegativeInt(parsed.currentWinStreak, 0),
      bestWinStreak: sanitizeNonNegativeInt(parsed.bestWinStreak, 0),
      penaltiesWon: sanitizeNonNegativeInt(parsed.penaltiesWon, 0),
      difficultiesWon,
    };
  } catch {
    return { ...DEFAULT_CAREER_STATE };
  }
}

export function saveCareerHistory(state: CareerHistoryState): CareerHistoryState {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(ACHIEVEMENTS_STORAGE_KEY, JSON.stringify(state));
    }
  } catch {}
  return state;
}

/**
 * Evaluate and update achievements after a single match or tournament finish
 */
export function evaluateMatchAchievements(
  current: CareerHistoryState,
  params: {
    won: boolean;
    goalsScored: number;
    goalsConceded: number;
    userTeamId: number;
    tournamentGoalsScored?: number;
    tournamentGoalsConceded?: number;
    isChampion?: boolean;
    isThirdPlaceWinner?: boolean;
    undefeatedGroupComplete?: boolean;
    stageRankReached?: BestStageRank;
    wonByPenalties?: boolean;
    difficulty?: number;
  }
): CareerHistoryState {
  const unlockedSet = new Set<AchievementId>(current.unlockedIds);

  const nextWinStreak = params.won ? (current.currentWinStreak ?? 0) + 1 : 0;
  const nextBestWinStreak = Math.max(current.bestWinStreak ?? 0, nextWinStreak);
  const nextPenaltiesWon = (current.penaltiesWon ?? 0) + (params.won && params.wonByPenalties ? 1 : 0);
  const diffsSet = new Set<number>(current.difficultiesWon ?? []);

  if (params.won) {
    unlockedSet.add('first_win');
  }

  if (nextWinStreak >= 3) {
    unlockedSet.add('win_streak_3');
  }

  if (params.won && params.goalsScored - params.goalsConceded >= 3) {
    unlockedSet.add('win_by_3_goals');
  }

  if (params.won && params.wonByPenalties) {
    unlockedSet.add('penalty_qualifier');
  }

  if (params.goalsScored >= 5 || (params.tournamentGoalsScored ?? 0) >= 5) {
    unlockedSet.add('score_5_goals');
  }

  if (params.undefeatedGroupComplete) {
    unlockedSet.add('undefeated_group');
  }

  if (params.isThirdPlaceWinner) {
    unlockedSet.add('third_place_medal');
  }

  if (params.isChampion) {
    if (typeof params.difficulty === 'number') {
      diffsSet.add(params.difficulty);
    }
    if (diffsSet.has(0) && diffsSet.has(1) && diffsSet.has(2)) {
      unlockedSet.add('champion_all_difficulties');
    }
    if (params.userTeamId === 16) {
      // Türkiye (id: 16)
      unlockedSet.add('turkey_champion');
    }
    if (
      typeof params.tournamentGoalsConceded === 'number' &&
      params.tournamentGoalsConceded === 0
    ) {
      unlockedSet.add('clean_sheet_champion');
    }
  }

  const nextBestRank = Math.max(
    current.bestStageRank,
    params.stageRankReached ?? 0,
    params.isChampion ? 7 : 0,
    params.isThirdPlaceWinner ? 5 : 0
  ) as BestStageRank;

  const updated: CareerHistoryState = {
    unlockedIds: Array.from(unlockedSet),
    totalChampionships: current.totalChampionships + (params.isChampion ? 1 : 0),
    bestStageRank: nextBestRank,
    totalMatchesPlayed: current.totalMatchesPlayed + 1,
    totalWins: current.totalWins + (params.won ? 1 : 0),
    totalGoalsScored: current.totalGoalsScored + Math.max(0, params.goalsScored),
    currentWinStreak: nextWinStreak,
    bestWinStreak: nextBestWinStreak,
    penaltiesWon: nextPenaltiesWon,
    difficultiesWon: Array.from(diffsSet),
  };

  return saveCareerHistory(updated);
}

export function getBallCosmeticUnlockStatus(
  career: CareerHistoryState,
  style: 'classic' | 'gold' | 'neon'
): { unlocked: boolean; requirementText: string } {
  const unlockedSet = new Set(career.unlockedIds);
  if (style === 'classic') {
    return { unlocked: true, requirementText: 'Her zaman açık' };
  }
  if (style === 'gold') {
    const unlocked = career.totalChampionships >= 1 || unlockedSet.has('score_5_goals');
    return {
      unlocked,
      requirementText: 'Şart: 1 Şampiyonluk veya "5+ Gol At" başarımı',
    };
  }
  // neon
  const unlocked = unlockedSet.has('win_streak_3') || unlockedSet.has('win_by_3_goals');
  return {
    unlocked,
    requirementText: 'Şart: "3 Maçlık Seri" veya "3+ Farklı Galibiyet"',
  };
}

export function getRingCosmeticUnlockStatus(
  career: CareerHistoryState,
  style: 'classic' | 'flame' | 'emerald'
): { unlocked: boolean; requirementText: string } {
  const unlockedSet = new Set(career.unlockedIds);
  if (style === 'classic') {
    return { unlocked: true, requirementText: 'Her zaman açık' };
  }
  if (style === 'flame') {
    const unlocked =
      unlockedSet.has('penalty_qualifier') || unlockedSet.has('undefeated_group');
    return {
      unlocked,
      requirementText: 'Şart: "Penaltılarla Tur Atla" veya "Namağlup Grup Lideri"',
    };
  }
  // emerald
  const unlocked =
    unlockedSet.has('turkey_champion') || unlockedSet.has('clean_sheet_champion');
  return {
    unlocked,
    requirementText: 'Şart: "Türkiye ile Kupa Kaldır" veya "Gol Yemeden Şampiyon"',
  };
}

