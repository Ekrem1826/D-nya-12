/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type StadiumTimeOfDay = 'day' | 'dusk' | 'night';
export type CameraViewMode =
  | 'tactical'
  | 'broadcast'
  | 'follow'
  | 'action'
  | 'topdown'
  | 'turntable';
export type TeamSizeOption = 5 | 6 | 7 | 8;
export type TournamentTeamCountOption = 8 | 16 | 32;
export type MatchDurationMinutesOption = 3 | 5 | 7 | 10;
export const MATCH_DURATION_MINUTES_OPTIONS: readonly MatchDurationMinutesOption[] = [
  3, 5, 7, 10,
] as const;
export type CosmeticBallStyle = 'classic' | 'gold' | 'neon';
export type CosmeticRingStyle = 'classic' | 'flame' | 'emerald';
export type GraphicsQuality = 'low' | 'medium' | 'high';

export interface GameSettings {
  soundEnabled: boolean;
  musicEnabled: boolean;
  vibrationEnabled: boolean;
  passEnabled: boolean;
  aimGuideEnabled: boolean;
  difficulty: number; // 0: Kolay, 1: Normal, 2: Zor
  stadiumTime: StadiumTimeOfDay; // Gündüz / Akşam / Gece
  cameraMode: CameraViewMode; // 3D Kamera Açısı
  tutorialSeen: boolean; // İlk maç öğreticisi / halka rehberi görüldü mü
  playersPerTeam: TeamSizeOption; // 5, 6, 7 veya 8 oyuncu
  tournamentTeamCount: TournamentTeamCountOption; // 8, 16 veya 32 takım
  matchDurationMinutes: MatchDurationMinutesOption; // 3, 5, 7 veya 10 dakika
  selectedBallStyle: CosmeticBallStyle;
  selectedRingStyle: CosmeticRingStyle;
  graphicsQuality: GraphicsQuality;
}

export type AppSettings = GameSettings;

const STORAGE_KEY = 'fiske_futbol_settings_v2';
const LEGACY_STORAGE_KEYS = ['fiske_futbol_settings_v1', 'fiske_futbol_settings'];
const listeners = new Set<(settings: GameSettings) => void>();

export const DEFAULT_SETTINGS: GameSettings = {
  soundEnabled: true,
  musicEnabled: true,
  vibrationEnabled: true,
  passEnabled: true,
  aimGuideEnabled: true,
  difficulty: 1,
  stadiumTime: 'night',
  cameraMode: 'broadcast',
  tutorialSeen: false,
  playersPerTeam: 8,
  tournamentTeamCount: 32,
  matchDurationMinutes: 3,
  selectedBallStyle: 'classic',
  selectedRingStyle: 'classic',
  graphicsQuality: 'medium',
};

export function loadSettings(): GameSettings {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_SETTINGS };
    let raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      for (const legacyKey of LEGACY_STORAGE_KEYS) {
        const candidate = localStorage.getItem(legacyKey);
        if (candidate) {
          raw = candidate;
          break;
        }
      }
    }
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ...DEFAULT_SETTINGS };
    }
    const validTimes: StadiumTimeOfDay[] = ['day', 'dusk', 'night'];
    const validCameras: CameraViewMode[] = [
      'tactical',
      'broadcast',
      'follow',
      'action',
      'topdown',
      'turntable',
    ];
    const validPlayers: TeamSizeOption[] = [5, 6, 7, 8];
    const validTeamCounts: TournamentTeamCountOption[] = [8, 16, 32];
    const validDurations: MatchDurationMinutesOption[] = [3, 5, 7, 10];
    const validBallStyles: CosmeticBallStyle[] = ['classic', 'gold', 'neon'];
    const validRingStyles: CosmeticRingStyle[] = ['classic', 'flame', 'emerald'];
    const validGraphics: GraphicsQuality[] = ['low', 'medium', 'high'];
    return {
      soundEnabled:
        typeof parsed.soundEnabled === 'boolean'
          ? parsed.soundEnabled
          : DEFAULT_SETTINGS.soundEnabled,
      musicEnabled:
        typeof parsed.musicEnabled === 'boolean'
          ? parsed.musicEnabled
          : DEFAULT_SETTINGS.musicEnabled,
      vibrationEnabled:
        typeof parsed.vibrationEnabled === 'boolean'
          ? parsed.vibrationEnabled
          : DEFAULT_SETTINGS.vibrationEnabled,
      passEnabled:
        typeof parsed.passEnabled === 'boolean'
          ? parsed.passEnabled
          : DEFAULT_SETTINGS.passEnabled,
      aimGuideEnabled:
        typeof parsed.aimGuideEnabled === 'boolean'
          ? parsed.aimGuideEnabled
          : DEFAULT_SETTINGS.aimGuideEnabled,
      difficulty:
        typeof parsed.difficulty === 'number' && parsed.difficulty >= 0 && parsed.difficulty <= 2
          ? Math.round(parsed.difficulty)
          : DEFAULT_SETTINGS.difficulty,
      stadiumTime: validTimes.includes(parsed.stadiumTime)
        ? parsed.stadiumTime
        : DEFAULT_SETTINGS.stadiumTime,
      cameraMode: validCameras.includes(parsed.cameraMode)
        ? parsed.cameraMode
        : DEFAULT_SETTINGS.cameraMode,
      tutorialSeen:
        typeof parsed.tutorialSeen === 'boolean'
          ? parsed.tutorialSeen
          : DEFAULT_SETTINGS.tutorialSeen,
      playersPerTeam: validPlayers.includes(parsed.playersPerTeam)
        ? parsed.playersPerTeam
        : DEFAULT_SETTINGS.playersPerTeam,
      tournamentTeamCount: validTeamCounts.includes(parsed.tournamentTeamCount)
        ? parsed.tournamentTeamCount
        : DEFAULT_SETTINGS.tournamentTeamCount,
      matchDurationMinutes: validDurations.includes(parsed.matchDurationMinutes)
        ? parsed.matchDurationMinutes
        : DEFAULT_SETTINGS.matchDurationMinutes,
      selectedBallStyle: validBallStyles.includes(parsed.selectedBallStyle)
        ? parsed.selectedBallStyle
        : DEFAULT_SETTINGS.selectedBallStyle,
      selectedRingStyle: validRingStyles.includes(parsed.selectedRingStyle)
        ? parsed.selectedRingStyle
        : DEFAULT_SETTINGS.selectedRingStyle,
      graphicsQuality: validGraphics.includes(parsed.graphicsQuality)
        ? parsed.graphicsQuality
        : DEFAULT_SETTINGS.graphicsQuality,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(partial: Partial<GameSettings>): GameSettings {
  const current = loadSettings();
  const next: GameSettings = { ...current, ...partial };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
  listeners.forEach((fn) => fn(next));
  return next;
}

export function subscribeSettings(listener: (settings: GameSettings) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

