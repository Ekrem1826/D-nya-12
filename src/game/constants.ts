/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface Team {
  id: number;
  n: string; // Name
  f: string; // Flag emoji
  r: number; // Rating (66-94)
  c: string; // Primary home kit color (saturated, non-white)
  c2: string; // Secondary home stripe/trim color (saturated, non-white)
  awayC: string; // Away primary kit color (high contrast, non-white)
  awayC2: string; // Away secondary trim color (high contrast, non-white)
  preferredFormationId: string; // Default tactical formation
}

export type ActiveAbilityId = 'super_shot' | 'curved_pass';

export interface ResolvedTeamKits {
  homePrimary: string;
  homeSecondary: string;
  homeNumberColor: string;
  awayPrimary: string;
  awaySecondary: string;
  awayNumberColor: string;
  homeKeeperPrimary: string;
  homeKeeperSecondary: string;
  awayKeeperPrimary: string;
  awayKeeperSecondary: string;
  isClashResolved: boolean;
}

export function parseHexRgb(hex: string): [number, number, number] {
  const clean = (hex || '#18181b').replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16) || 0;
    const g = parseInt(clean[1] + clean[1], 16) || 0;
    const b = parseInt(clean[2] + clean[2], 16) || 0;
    return [r, g, b];
  }
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return [r, g, b];
}

/**
 * Perceptually weighted RGB distance (0..765).
 * Values below ~145 look visually similar on a 3D pitch.
 */
export function getColorDistance(hex1: string, hex2: string): number {
  const [r1, g1, b1] = parseHexRgb(hex1);
  const [r2, g2, b2] = parseHexRgb(hex2);
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(
    (2 + rMean / 256) * dr * dr +
      4 * dg * dg +
      (2 + (255 - rMean) / 256) * db * db
  );
}

export function getContrastingTextColor(bgHex: string): string {
  const [r, g, b] = parseHexRgb(bgHex);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.55 ? '#09090b' : '#facc15';
}

export const KIT_CLASH_THRESHOLD = 145;

const HIGH_CONTRAST_AWAY_PALETTES: [string, string][] = [
  ['#0f172a', '#22d3ee'], // Deep navy & bright cyan
  ['#18181b', '#facc15'], // Pitch black & vibrant gold
  ['#facc15', '#1e3a8a'], // Vivid gold & royal blue
  ['#581c87', '#fde047'], // Royal purple & neon yellow
  ['#064e3b', '#a3e635'], // Deep emerald & electric lime
  ['#9d174d', '#fde047'], // Deep magenta & bright yellow
  ['#ea580c', '#18181b'], // Vivid orange & obsidian black
];

const KEEPER_KIT_PALETTES: [string, string][] = [
  ['#7e22ce', '#fde047'], // Purple & yellow
  ['#0891b2', '#fde047'], // Teal cyan & yellow
  ['#65a30d', '#18181b'], // Lime green & black
  ['#db2777', '#fde047'], // Hot pink & yellow
  ['#d97706', '#18181b'], // Amber gold & black
  ['#0d9488', '#18181b'], // Emerald teal & black
];

/**
 * Ensures the two teams on the pitch always wear clearly distinguishable, saturated non-white kits,
 * and assigns distinct goalkeeper kits that never clash with either team's outfield players.
 */
export function resolveMatchTeamKits(homeTeam: Team, awayTeam: Team): ResolvedTeamKits {
  const homePrimary = homeTeam.c;
  let homeSecondary = homeTeam.c2 || getContrastingTextColor(homePrimary);
  if (getColorDistance(homePrimary, homeSecondary) < 65) {
    homeSecondary = getContrastingTextColor(homePrimary);
  }
  const homeNumberColor = '#ffffff';

  let awayPrimary = awayTeam.c;
  let awaySecondary = awayTeam.c2 || getContrastingTextColor(awayPrimary);
  let isClashResolved = false;

  if (getColorDistance(homePrimary, awayPrimary) < KIT_CLASH_THRESHOLD) {
    isClashResolved = true;
    const candidatePrimary = awayTeam.awayC || awayTeam.c2 || '#0f172a';
    const candidateSecondary = awayTeam.awayC2 || awayTeam.c || '#22d3ee';

    if (getColorDistance(homePrimary, candidatePrimary) >= KIT_CLASH_THRESHOLD) {
      awayPrimary = candidatePrimary;
      awaySecondary = candidateSecondary;
    } else {
      let bestPair = HIGH_CONTRAST_AWAY_PALETTES[0];
      let bestDist = -1;
      for (const pair of HIGH_CONTRAST_AWAY_PALETTES) {
        const d = getColorDistance(homePrimary, pair[0]);
        if (d > bestDist) {
          bestDist = d;
          bestPair = pair;
        }
      }
      awayPrimary = bestPair[0];
      awaySecondary = bestPair[1];
    }
  }

  if (getColorDistance(awayPrimary, awaySecondary) < 65) {
    awaySecondary = getContrastingTextColor(awayPrimary);
  }

  const awayNumberColor = '#ffffff';

  // Pick home keeper kit maximally distinct from both homePrimary and awayPrimary
  let homeKeeperPair = KEEPER_KIT_PALETTES[0];
  let bestHomeGkScore = -1;
  for (const gkPair of KEEPER_KIT_PALETTES) {
    const dHome = getColorDistance(gkPair[0], homePrimary);
    const dAway = getColorDistance(gkPair[0], awayPrimary);
    const minDist = Math.min(dHome, dAway);
    if (minDist > bestHomeGkScore) {
      bestHomeGkScore = minDist;
      homeKeeperPair = gkPair;
    }
  }

  // Pick away keeper kit maximally distinct from homePrimary, awayPrimary, AND homeKeeperPair
  let awayKeeperPair = KEEPER_KIT_PALETTES[1];
  let bestAwayGkScore = -1;
  for (const gkPair of KEEPER_KIT_PALETTES) {
    const dHome = getColorDistance(gkPair[0], homePrimary);
    const dAway = getColorDistance(gkPair[0], awayPrimary);
    const dHomeGk = getColorDistance(gkPair[0], homeKeeperPair[0]);
    const minDist = Math.min(dHome, dAway, dHomeGk);
    if (minDist > bestAwayGkScore) {
      bestAwayGkScore = minDist;
      awayKeeperPair = gkPair;
    }
  }

  return {
    homePrimary,
    homeSecondary,
    homeNumberColor,
    awayPrimary,
    awaySecondary,
    awayNumberColor,
    homeKeeperPrimary: homeKeeperPair[0],
    homeKeeperSecondary: homeKeeperPair[1],
    awayKeeperPrimary: awayKeeperPair[0],
    awayKeeperSecondary: awayKeeperPair[1],
    isClashResolved,
  };
}

export interface PlayerAttributes {
  speed: number; // Hız (1-99)
  shoot: number; // Şut (1-99)
  pass: number; // Pas (1-99)
  defense: number; // Savunma (1-99)
}

export interface PlayerRole {
  id: number;
  number: number;
  name: string;
  shortName: string;
  sizeDesc: string;
  radius: number; // base 21 px
  mass: number;
  powerMultiplier: number;
  clearanceBonus?: number;
  blockBonus?: number;
  agilityBonus?: number;
  controlBonus?: number;
  precisionBonus?: number;
  finishingBonus?: number;
  specialAbility: string;
  balanceDesc: string;
  massDesc: string;
  powerDesc: string;
  baseStats: PlayerAttributes;
}

export interface TacticalFormation {
  id: string;
  name: string;
  shortLabel: string;
  description: string;
  icon: string;
  style: 'balanced' | 'offensive' | 'defensive' | 'wings' | 'possession';
  // 8 coordinates for players [0..7] relative to (PITCH_LEFT, PITCH_TOP)
  // Pitch width = 400, height = 680
  positions: [number, number][];
}

export const PLAYER_RADIUS = 19;
export const BALL_RADIUS = 6.5; // Reduced ball size for cleaner visual & tactical proportion
export const MAX_BALL_SPEED = 820; // Raised ball velocity ceiling for faster long shots & passes across the pitch
export const PASS_CONTACT_RADIUS = PLAYER_RADIUS * 3; // 57px (captures ball stopping in front of or touching a teammate)
export const PASS_MAX_DISTANCE = 540; // 540px (scaled with +15% expanded pitch)
export const BASE_RADIUS = PLAYER_RADIUS;
export const PLAYERS_PER_TEAM = 8; // 8 players per team (with 2 Stopers)
export const MATCH_DURATION_OPTIONS = [3, 5, 7, 10] as const;
export type MatchDurationMinutesOption = (typeof MATCH_DURATION_OPTIONS)[number];
export const MATCH_DURATION_SECONDS = 180; // Default 3 minutes
export const EXTRA_TIME_SECONDS = 45; // Default golden goal extra period
export const SHOT_CLOCK_SECONDS = 10; // 10-second shot clock limit per turn
export const INTERACTION_RADIUS = PASS_CONTACT_RADIUS; // Unified interaction radius based on PASS_CONTACT_RADIUS
export const PASS_DIRECTION_MIN_COS = 0.35; // Directional cone for ball travel validation
export const PASS_AIM_LOCK_COS = 0.92; // Tight ~23° cone for 🎯 PAS VER lock-on so shots are never hijacked as passes
export const PLAYER_CAPTURE_RADIUS = PASS_CONTACT_RADIUS; // Alias matching PASS_CONTACT_RADIUS
export const BALL_CONTROL_RADIUS = PASS_CONTACT_RADIUS; // Unified control radius
export const PASS_TARGET_MAX_DISTANCE = PASS_MAX_DISTANCE; // Alias for backward compatibility
export const DEFENDER_CHASE_SPEEDS = [55, 95, 135]; // Defender closing speed (px/s) for Easy, Normal, Hard

export const ROLES: PlayerRole[] = [
  {
    id: 1,
    number: 1,
    name: 'Kaleci',
    shortName: 'KL',
    sizeDesc: 'Dengeli',
    radius: Math.round(PLAYER_RADIUS * 1.06 * 10) / 10, // 20.1px
    mass: 6.4,
    powerMultiplier: 1.08,
    specialAbility:
      'Özel gücü ve otomatik hareketi yoktur. Normal oyuncular gibi hareket eder; ancak hem ceza sahası içinde hem de ceza sahası dışında durabilen tek oyuncudur.',
    balanceDesc:
      'Özel gücü ve otomatik hareketi yoktur. Normal oyuncular gibi hareket eder; ancak hem ceza sahası içinde hem de ceza sahası dışında durabilen tek oyuncudur.',
    massDesc: 'Orta-Yüksek',
    powerDesc: 'Normal',
    baseStats: { speed: 78, shoot: 75, pass: 80, defense: 85 },
  },
  {
    id: 2,
    number: 2,
    name: 'Sol Stoper',
    shortName: 'STP',
    sizeDesc: 'Güçlü Fizik',
    radius: Math.round(PLAYER_RADIUS * 1.14 * 10) / 10, // 21.7px
    mass: 6.8,
    powerMultiplier: 1.10,
    blockBonus: 1.55,
    specialAbility: 'Top çarpışmalarında daha güçlü müdahale ve blok',
    balanceDesc: 'Yavaş ivmelenir, ancak savunma hattında kolay kolay savrulmaz.',
    massDesc: 'Yüksek',
    powerDesc: 'Yüksek',
    baseStats: { speed: 72, shoot: 66, pass: 74, defense: 89 },
  },
  {
    id: 3,
    number: 6,
    name: 'Sağ Stoper',
    shortName: 'STP',
    sizeDesc: 'Güçlü Fizik',
    radius: Math.round(PLAYER_RADIUS * 1.14 * 10) / 10, // 21.7px
    mass: 6.8,
    powerMultiplier: 1.10,
    blockBonus: 1.55,
    specialAbility: 'Top çarpışmalarında daha güçlü müdahale ve merkezi blok',
    balanceDesc: 'Savunma göbeğini partneriyle birlikte kapatır.',
    massDesc: 'Yüksek',
    powerDesc: 'Yüksek',
    baseStats: { speed: 73, shoot: 65, pass: 75, defense: 88 },
  },
  {
    id: 4,
    number: 3,
    name: 'Sol Bek',
    shortName: 'BEK',
    sizeDesc: 'Çevik',
    radius: Math.round(PLAYER_RADIUS * 0.95 * 10) / 10, // 18.1px
    mass: 4.5,
    powerMultiplier: 1.16,
    agilityBonus: 1.25,
    specialAbility: 'Hızlı hareket ve sol kanat çapraz açıyla müdahale',
    balanceDesc: 'Hem savunmada hem hücumda kullanılabilir.',
    massDesc: 'Orta',
    powerDesc: 'Yüksek',
    baseStats: { speed: 88, shoot: 74, pass: 81, defense: 80 },
  },
  {
    id: 5,
    number: 4,
    name: 'Sağ Bek',
    shortName: 'BEK',
    sizeDesc: 'Çevik',
    radius: Math.round(PLAYER_RADIUS * 0.95 * 10) / 10, // 18.1px
    mass: 4.5,
    powerMultiplier: 1.16,
    agilityBonus: 1.25,
    specialAbility: 'Hızlı hareket ve sağ kanat çapraz açıyla müdahale',
    balanceDesc: 'Hem savunmada hem hücumda kullanılabilir.',
    massDesc: 'Orta',
    powerDesc: 'Yüksek',
    baseStats: { speed: 87, shoot: 75, pass: 80, defense: 81 },
  },
  {
    id: 6,
    number: 5,
    name: 'Ön Libero & Merkez',
    shortName: 'ÖNL',
    sizeDesc: 'Dengeli',
    radius: PLAYER_RADIUS, // 19.0px
    mass: 5.0,
    powerMultiplier: 1.20,
    controlBonus: 1.3,
    specialAbility: 'Top kontrolünde ve pas bağlantılarında avantaj',
    balanceDesc: 'İki yönlü oyunun merkezidir; topu takım arkadaşlarına hazırlamakta iyidir.',
    massDesc: 'Orta',
    powerDesc: 'Yüksek',
    baseStats: { speed: 79, shoot: 78, pass: 88, defense: 84 },
  },
  {
    id: 7,
    number: 10,
    name: 'On Numara',
    shortName: 'ON',
    sizeDesc: 'Teknik',
    radius: Math.round(PLAYER_RADIUS * 0.95 * 10) / 10, // 18.1px
    mass: 3.6,
    powerMultiplier: 1.36,
    precisionBonus: 1.6,
    specialAbility: 'İnce açılardan şut ve hassas pas desteği',
    balanceDesc: 'Teknik açıdan güçlüdür ama sert çarpışmalarda dezavantajlıdır.',
    massDesc: 'Orta-düşük',
    powerDesc: 'Çok yüksek',
    baseStats: { speed: 85, shoot: 89, pass: 93, defense: 62 },
  },
  {
    id: 8,
    number: 7,
    name: 'Forvet',
    shortName: 'FVT',
    sizeDesc: 'Atletik',
    radius: Math.round(PLAYER_RADIUS * 0.9 * 10) / 10, // 17.1px
    mass: 3.0,
    powerMultiplier: 1.54,
    finishingBonus: 1.45,
    specialAbility: 'Kaleye yakın şutlarda güç ve isabet bitiricilik bonusu',
    balanceDesc: 'Çabuk hızlanır fakat defans taşlarıyla çarpışınca daha kolay savrulur.',
    massDesc: 'Düşük',
    powerDesc: 'Maksimum',
    baseStats: { speed: 91, shoot: 94, pass: 80, defense: 54 },
  },
];

export interface SubstituteOption {
  subId: number;
  number: number;
  roleLabel: string;
  targetRoleIndices: number[]; // Which field player slots (1..7) can be replaced
  statsBonus: Partial<PlayerAttributes>;
}

export const BENCH_SUB_OPTIONS: SubstituteOption[] = [
  {
    subId: 0,
    number: 14,
    roleLabel: 'Dinamik Savunmacı (STP/BEK)',
    targetRoleIndices: [1, 2, 3, 4],
    statsBonus: { speed: 4, defense: 5 },
  },
  {
    subId: 1,
    number: 8,
    roleLabel: 'Yaratıcı Orta Saha (ÖNL/ON)',
    targetRoleIndices: [3, 4, 5, 6],
    statsBonus: { pass: 5, speed: 3 },
  },
  {
    subId: 2,
    number: 9,
    roleLabel: 'Süper Yedek Golcü (ON/FVT)',
    targetRoleIndices: [5, 6, 7],
    statsBonus: { shoot: 5, speed: 5 },
  },
];

const TEAM_ROSTERS: Record<number, string[]> = {
  0: ['E. Martinez', 'C. Romero', 'L. Martinez', 'N. Tagliafico', 'N. Molina', 'E. Fernandez', 'L. Messi', 'J. Alvarez', 'N. Otamendi', 'A. Mac Allister', 'L. Paredes'],
  1: ['M. Maignan', 'W. Saliba', 'D. Upamecano', 'T. Hernandez', 'J. Kounde', 'A. Tchouameni', 'A. Griezmann', 'K. Mbappe', 'I. Konate', 'E. Camavinga', 'O. Dembele'],
  2: ['U. Simon', 'R. Le Normand', 'A. Laporte', 'M. Cucurella', 'D. Carvajal', 'Rodri', 'Pedri', 'L. Yamal', 'P. Cubarsi', 'D. Olmo', 'N. Williams'],
  3: ['Alisson', 'Marquinhos', 'G. Magalhaes', 'Wendell', 'Danilo', 'B. Guimaraes', 'Rodrygo', 'Vinicius Jr', 'E. Militao', 'L. Paqueta', 'Endrick'],
  4: ['J. Pickford', 'J. Stones', 'M. Guehi', 'L. Shaw', 'K. Walker', 'D. Rice', 'J. Bellingham', 'H. Kane', 'T. Alexander-Arnold', 'P. Foden', 'B. Saka'],
  5: ['D. Costa', 'R. Dias', 'G. Inacio', 'N. Mendes', 'J. Cancelo', 'Vitinha', 'B. Fernandes', 'C. Ronaldo', 'Pepe', 'B. Silva', 'R. Leao'],
  6: ['M. Neuer', 'A. Rüdiger', 'J. Tah', 'M. Mittelstädt', 'J. Kimmich', 'T. Kroos', 'J. Musiala', 'F. Wirtz', 'N. Schlotterbeck', 'I. Gündoğan', 'K. Havertz'],
  16: ['Mert Günok', 'Abdülkerim B.', 'Merih Demiral', 'Ferdi Kadıoğlu', 'Zeki Çelik', 'Hakan Çalhanoğlu', 'Arda Güler', 'Barış Alper', 'Samet Akaydin', 'Orkun Kökçü', 'Kenan Yıldız'],
  24: ['M. El Shenawy', 'A. Hegazi', 'M. Abdelmonem', 'A. Fatouh', 'O. Kamal', 'M. Elneny', 'Trezeguet', 'M. Salah', 'Y. Ibrahim', 'Zizo', 'O. Marmoush'],
};

const GENERIC_SURNAMES = [
  'Silva', 'Santos', 'Kovacic', 'Yılmaz', 'Haddad', 'Kamara', 'Tanaka', 'Smith',
  'Olsen', 'Kim', 'Lewandowski', 'Boyle', 'Taremi', 'Davies', 'Osimhen', 'Kudus',
  'Al-Dawsari', 'Navas', 'Afif', 'Lozano', 'Koulibaly', 'Xhaka', 'Diaz', 'Nunez',
];

export function getFictionalPlayerName(teamId: number, slotIndex: number): string {
  const custom = TEAM_ROSTERS[teamId];
  if (custom && custom[slotIndex]) {
    return custom[slotIndex];
  }
  const surname = GENERIC_SURNAMES[(teamId * 5 + slotIndex * 3) % GENERIC_SURNAMES.length];
  const initial = 'ABCDEFGHJKLMNPRSTV'[((teamId + slotIndex * 2) % 18)];
  return `${initial}. ${surname}`;
}

export function getStaminaPowerMultiplier(stamina: number): number {
  const s = Math.max(0, Math.min(100, stamina));
  if (s >= 70) return 1.0;
  if (s >= 40) return 0.9;
  return 0.78;
}

export function getPlayerEffectiveStats(
  roleIndex: number,
  teamRating: number,
  stamina = 100,
  playersPerTeam = PLAYERS_PER_TEAM,
  statsBonus?: Partial<PlayerAttributes>
): PlayerAttributes {
  const activeRoles = getRolesForTeamSize(playersPerTeam);
  const role = activeRoles[roleIndex] || ROLES[roleIndex] || activeRoles[0];
  const ratingBonus = Math.round((teamRating - 78) * 0.45);
  const stamFactor = getStaminaPowerMultiplier(stamina);
  const clamp = (v: number) => Math.max(35, Math.min(99, Math.round(v * stamFactor)));
  return {
    speed: clamp(role.baseStats.speed + ratingBonus + (statsBonus?.speed ?? 0)),
    shoot: clamp(role.baseStats.shoot + ratingBonus + (statsBonus?.shoot ?? 0)),
    pass: clamp(role.baseStats.pass + ratingBonus + (statsBonus?.pass ?? 0)),
    defense: clamp(role.baseStats.defense + ratingBonus + (statsBonus?.defense ?? 0)),
  };
}

export const WORLD_WIDTH = 540;
export const WORLD_HEIGHT = 900;
export const PITCH_LEFT = 40;
export const PITCH_TOP = 60;
export const PITCH_RIGHT = 500;
export const PITCH_BOTTOM = 840;
export const PITCH_WIDTH = PITCH_RIGHT - PITCH_LEFT; // 460
export const PITCH_HEIGHT = PITCH_BOTTOM - PITCH_TOP; // 780
export const CENTER_X = (PITCH_LEFT + PITCH_RIGHT) / 2; // 270
export const CENTER_Y = (PITCH_TOP + PITCH_BOTTOM) / 2; // 450
export const GOAL_WIDTH = 148;
export const GOAL_LEFT = CENTER_X - 74; // 196
export const GOAL_RIGHT = CENTER_X + 74; // 344
export const PENALTY_BOX_WIDTH = 236;
export const PENALTY_BOX_DEPTH = 80;
export const PENALTY_BOX_LEFT = CENTER_X - PENALTY_BOX_WIDTH / 2; // 152
export const PENALTY_BOX_RIGHT = CENTER_X + PENALTY_BOX_WIDTH / 2; // 388
export const TOP_PENALTY_BOX_BOTTOM = PITCH_TOP + PENALTY_BOX_DEPTH; // 140
export const BOTTOM_PENALTY_BOX_TOP = PITCH_BOTTOM - PENALTY_BOX_DEPTH; // 760
export const POST_RADIUS = 5;
export const PHYSICS_DT = 1 / 120; // 120Hz fixed timestep (~8.33ms)
export const MAX_SUBSTEPS = 8; // Max physics substeps per render frame
export const MIN_VELOCITY_THRESHOLD = 5.0; // px/s cutoff
export const MIN_VELOCITY_SQ = 25.0; // 5^2 px/s
export const MAX_PULL_DISTANCE = 110;

/**
 * Scales a formation coordinate pair [x, y] authored for the legacy 400x680 pitch
 * proportionally to the active PITCH_WIDTH (460) x PITCH_HEIGHT (780).
 */
export function scaleFormationPos([x, y]: [number, number]): [number, number] {
  return [
    Math.round((x / 400) * PITCH_WIDTH),
    Math.round((y / 680) * PITCH_HEIGHT),
  ];
}

/**
 * 5 Distinct Tactical Formations for 8 Players (with 2 Stopers)
 */
const RAW_FORMATIONS: TacticalFormation[] = [
  {
    id: 'classic',
    name: 'Klasik 1-4-2-1',
    shortLabel: 'Klasik 1-4-2-1',
    description: 'Dengeli saha yerleşimi. Merkezde çift stoper, kanatlarda çift bek ve güçlü merkez bağlantısı.',
    icon: '⚖️',
    style: 'balanced',
    positions: [
      [200, 646], // 1: Kaleci (1)
      [162, 574], // 2: Sol Stoper (2)
      [238, 574], // 3: Sağ Stoper (6)
      [92, 548],  // 4: Sol Bek (3)
      [308, 548], // 5: Sağ Bek (4)
      [200, 488], // 6: Ön Libero (5)
      [200, 432], // 7: On Numara (10)
      [200, 384], // 8: Forvet (7)
    ],
  },
  {
    id: 'offensive',
    name: 'Baskı 1-2-2-2-1',
    shortLabel: 'Baskı 1-2-2-2-1',
    description: 'İleri hatta agresif pres. Çift stoper geriyi korurken bekler ve hücum hattı önde basar.',
    icon: '🔥',
    style: 'offensive',
    positions: [
      [200, 646], // 1: Kaleci (1)
      [160, 574], // 2: Sol Stoper (2)
      [240, 574], // 3: Sağ Stoper (6)
      [92, 495],  // 4: İleri fırlayan sol bek (3)
      [308, 495], // 5: İleri fırlayan sağ bek (4)
      [200, 455], // 6: Ön libero merkez kalkan (5)
      [150, 400], // 7: On numara (10)
      [250, 385], // 8: Forvet (7)
    ],
  },
  {
    id: 'catenaccio',
    name: 'Katenaçyo 1-4-2-1',
    shortLabel: 'Katenaçyo 1-4-2-1',
    description: 'Çift stoperli çelik savunma duvarı. Kale önünü kapatıp hızlı paslarla kontraya çıkar.',
    icon: '🛡️',
    style: 'defensive',
    positions: [
      [200, 646], // 1: Kaleci (1)
      [162, 578], // 2: Sol Stoper (2)
      [238, 578], // 3: Sağ Stoper (6)
      [90, 565],  // 4: Sol Bek (3)
      [310, 565], // 5: Sağ Bek (4)
      [155, 510], // 6: Ön libero kalkanı (5)
      [245, 510], // 7: On numara kontra pas istasyonu (10)
      [200, 415], // 8: Tek kontra forveti (7)
    ],
  },
  {
    id: 'wings',
    name: 'Kanat Akını 1-4-1-2',
    shortLabel: 'Kanat Akını 1-4-1-2',
    description: 'Sahanın genişliğini kullanarak kanatlara yayılır ve çapraz pas açıları üretir.',
    icon: '⚡',
    style: 'wings',
    positions: [
      [200, 646], // 1: Kaleci (1)
      [156, 574], // 2: Sol Stoper (2)
      [244, 574], // 3: Sağ Stoper (6)
      [75, 490],  // 4: Sol kanat bek (3)
      [325, 490], // 5: Sağ kanat bek (4)
      [200, 505], // 6: Ön libero (5)
      [140, 420], // 7: On numara (10)
      [260, 390], // 8: Forvet (7)
    ],
  },
  {
    id: 'possession',
    name: 'Tiki-Taka 1-2-3-1-1',
    shortLabel: 'Tiki-Taka 1-2-3-1-1',
    description: 'Orta sahada yakın pas üçgenleri kurup takım arkadaşları arasında seri paslaşma sağlar.',
    icon: '🎯',
    style: 'possession',
    positions: [
      [200, 646], // 1: Kaleci (1)
      [160, 574], // 2: Sol Stoper (2)
      [240, 574], // 3: Sağ Stoper (6)
      [112, 512], // 4: Sol iç pasör bek (3)
      [288, 512], // 5: Sağ iç pasör bek (4)
      [200, 472], // 6: Ön libero merkez (5)
      [165, 422], // 7: On numara serbest (10)
      [235, 388], // 8: Sahte 9 Forvet (7)
    ],
  },
];

export const FORMATIONS: TacticalFormation[] = RAW_FORMATIONS.map((f) => ({
  ...f,
  positions: f.positions.map(scaleFormationPos),
}));

/**
 * Returns the active player roles for a team of size 5, 6, 7, or 8.
 * Index 0 is ALWAYS Goalkeeper (id: 1, number: 1).
 * Key active ability roles (Kaleci id:1, On Numara id:7, Forvet id:8) are always included!
 */
export function getRolesForTeamSize(playersPerTeam = PLAYERS_PER_TEAM): PlayerRole[] {
  const n = Math.max(5, Math.min(8, Math.round(playersPerTeam)));
  if (n === 5) {
    return [ROLES[0], ROLES[1], ROLES[2], ROLES[6], ROLES[7]];
  }
  if (n === 6) {
    return [ROLES[0], ROLES[1], ROLES[2], ROLES[5], ROLES[6], ROLES[7]];
  }
  if (n === 7) {
    return [ROLES[0], ROLES[1], ROLES[2], ROLES[3], ROLES[5], ROLES[6], ROLES[7]];
  }
  return ROLES;
}

/**
 * Returns the 5 tactical formations adapted to 5, 6, 7, or 8 players per team.
 * Index 0 is always Goalkeeper at the scaled center-back line.
 */
export function getFormationsForTeamSize(playersPerTeam = PLAYERS_PER_TEAM): TacticalFormation[] {
  const n = Math.max(5, Math.min(8, Math.round(playersPerTeam)));
  if (n === 8) return FORMATIONS;

  const midX = Math.round(PITCH_WIDTH * 0.5); // 230
  const minLeft5 = Math.round((148 / 400) * PITCH_WIDTH); // 170
  const maxRight5 = Math.round((252 / 400) * PITCH_WIDTH); // 290
  const minLeft6 = Math.round((145 / 400) * PITCH_WIDTH); // 167
  const maxRight6 = Math.round((255 / 400) * PITCH_WIDTH); // 293

  return FORMATIONS.map((f) => {
    const p = f.positions;
    let subset: [number, number][];
    if (n === 5) {
      subset = [
        p[0],
        [Math.min(minLeft5, p[1][0] - 14), p[1][1] - 9],
        [Math.max(maxRight5, p[2][0] + 14), p[2][1] - 9],
        [midX, Math.round((p[5][1] + p[6][1]) * 0.5)],
        p[7],
      ];
    } else if (n === 6) {
      subset = [
        p[0],
        [Math.min(minLeft6, p[1][0] - 17), p[1][1] - 11],
        [Math.max(maxRight6, p[2][0] + 17), p[2][1] - 11],
        p[5],
        p[6],
        p[7],
      ];
    } else {
      subset = [p[0], p[1], p[2], p[3], p[5], p[6], p[7]];
    }
    return {
      ...f,
      positions: subset,
    };
  });
}

export function getBenchSubOptionsForTeamSize(playersPerTeam = PLAYERS_PER_TEAM): SubstituteOption[] {
  const n = Math.max(5, Math.min(8, Math.round(playersPerTeam)));
  if (n === 8) return BENCH_SUB_OPTIONS;
  const maxIdx = n - 1;
  return [
    {
      ...BENCH_SUB_OPTIONS[0],
      targetRoleIndices: [1, 2].filter((idx) => idx <= maxIdx),
    },
    {
      ...BENCH_SUB_OPTIONS[1],
      targetRoleIndices: [Math.max(1, maxIdx - 2), Math.max(1, maxIdx - 1)].filter(
        (v, i, a) => v <= maxIdx && a.indexOf(v) === i
      ),
    },
    {
      ...BENCH_SUB_OPTIONS[2],
      targetRoleIndices: [Math.max(1, maxIdx - 1), maxIdx].filter(
        (v, i, a) => v <= maxIdx && a.indexOf(v) === i
      ),
    },
  ];
}

export const DEFAULT_FORMATION_ID = 'classic';

/**
 * 32 National Teams with saturated, distinct non-white primary (c), secondary (c2), and away (awayC/awayC2) kit colors.
 */
export const TEAMS_DATA: Team[] = [
  { id: 0, n: 'Arjantin', f: '🇦🇷', r: 94, c: '#38bdf8', c2: '#1e3a8a', awayC: '#0f172a', awayC2: '#38bdf8', preferredFormationId: 'offensive' },
  { id: 1, n: 'Fransa', f: '🇫🇷', r: 93, c: '#1d4ed8', c2: '#dc2626', awayC: '#0f172a', awayC2: '#facc15', preferredFormationId: 'offensive' },
  { id: 2, n: 'İspanya', f: '🇪🇸', r: 92, c: '#dc2626', c2: '#facc15', awayC: '#1e3a8a', awayC2: '#facc15', preferredFormationId: 'possession' },
  { id: 3, n: 'Brezilya', f: '🇧🇷', r: 92, c: '#facc15', c2: '#15803d', awayC: '#1d4ed8', awayC2: '#facc15', preferredFormationId: 'offensive' },
  { id: 4, n: 'İngiltere', f: '🇬🇧', r: 91, c: '#1e3a8a', c2: '#dc2626', awayC: '#dc2626', awayC2: '#1e3a8a', preferredFormationId: 'wings' },
  { id: 5, n: 'Portekiz', f: '🇵🇹', r: 89, c: '#b91c1c', c2: '#15803d', awayC: '#065f46', awayC2: '#eab308', preferredFormationId: 'possession' },
  { id: 6, n: 'Almanya', f: '🇩🇪', r: 89, c: '#18181b', c2: '#eab308', awayC: '#be185d', awayC2: '#facc15', preferredFormationId: 'classic' },
  { id: 7, n: 'Hollanda', f: '🇳🇱', r: 88, c: '#f97316', c2: '#1e3a8a', awayC: '#1e3a8a', awayC2: '#f97316', preferredFormationId: 'possession' },
  { id: 8, n: 'İtalya', f: '🇮🇹', r: 87, c: '#2563eb', c2: '#16a34a', awayC: '#0f172a', awayC2: '#2563eb', preferredFormationId: 'catenaccio' },
  { id: 9, n: 'Hırvatistan', f: '🇭🇷', r: 86, c: '#e11d48', c2: '#1d4ed8', awayC: '#0f172a', awayC2: '#38bdf8', preferredFormationId: 'possession' },
  { id: 10, n: 'Belçika', f: '🇧🇪', r: 85, c: '#991b1b', c2: '#facc15', awayC: '#18181b', awayC2: '#facc15', preferredFormationId: 'wings' },
  { id: 11, n: 'Uruguay', f: '🇺🇾', r: 84, c: '#60a5fa', c2: '#18181b', awayC: '#18181b', awayC2: '#60a5fa', preferredFormationId: 'catenaccio' },
  { id: 12, n: 'Kolombiya', f: '🇨🇴', r: 83, c: '#eab308', c2: '#1d4ed8', awayC: '#1e3a8a', awayC2: '#eab308', preferredFormationId: 'wings' },
  { id: 13, n: 'Fas', f: '🇲🇦', r: 82, c: '#dc2626', c2: '#15803d', awayC: '#14532d', awayC2: '#eab308', preferredFormationId: 'catenaccio' },
  { id: 14, n: 'Japonya', f: '🇯🇵', r: 82, c: '#1e3a8a', c2: '#38bdf8', awayC: '#dc2626', awayC2: '#facc15', preferredFormationId: 'classic' },
  { id: 15, n: 'ABD', f: '🇺🇸', r: 81, c: '#1e40af', c2: '#dc2626', awayC: '#991b1b', awayC2: '#38bdf8', preferredFormationId: 'wings' },
  { id: 16, n: 'Türkiye', f: '🇹🇷', r: 80, c: '#dc2626', c2: '#18181b', awayC: '#0f172a', awayC2: '#22d3ee', preferredFormationId: 'classic' },
  { id: 17, n: 'Meksika', f: '🇲🇽', r: 80, c: '#15803d', c2: '#dc2626', awayC: '#7f1d1d', awayC2: '#eab308', preferredFormationId: 'classic' },
  { id: 18, n: 'Senegal', f: '🇸🇳', r: 80, c: '#16a34a', c2: '#facc15', awayC: '#b45309', awayC2: '#16a34a', preferredFormationId: 'wings' },
  { id: 19, n: 'İsviçre', f: '🇨🇭', r: 79, c: '#dc2626', c2: '#7f1d1d', awayC: '#1e293b', awayC2: '#facc15', preferredFormationId: 'catenaccio' },
  { id: 20, n: 'Danimarka', f: '🇩🇰', r: 79, c: '#b91c1c', c2: '#450a0a', awayC: '#1e3a8a', awayC2: '#facc15', preferredFormationId: 'classic' },
  { id: 21, n: 'Güney Kore', f: '🇰🇷', r: 78, c: '#f43f5e', c2: '#1e3a8a', awayC: '#0f172a', awayC2: '#38bdf8', preferredFormationId: 'wings' },
  { id: 22, n: 'Polonya', f: '🇵🇱', r: 74, c: '#be123c', c2: '#881337', awayC: '#1e293b', awayC2: '#f43f5e', preferredFormationId: 'catenaccio' },
  { id: 23, n: 'Avustralya', f: '🇦🇺', r: 73, c: '#fbbf24', c2: '#065f46', awayC: '#065f46', awayC2: '#fbbf24', preferredFormationId: 'catenaccio' },
  { id: 24, n: 'Mısır', f: '🇪🇬', r: 73, c: '#dc2626', c2: '#111827', awayC: '#111827', awayC2: '#eab308', preferredFormationId: 'wings' },
  { id: 25, n: 'İran', f: '🇮🇷', r: 72, c: '#16a34a', c2: '#dc2626', awayC: '#7f1d1d', awayC2: '#22c55e', preferredFormationId: 'catenaccio' },
  { id: 26, n: 'Kanada', f: '🇨🇦', r: 72, c: '#dc2626', c2: '#18181b', awayC: '#18181b', awayC2: '#dc2626', preferredFormationId: 'wings' },
  { id: 27, n: 'Nijerya', f: '🇳🇬', r: 74, c: '#22c55e', c2: '#064e3b', awayC: '#064e3b', awayC2: '#a3e635', preferredFormationId: 'offensive' },
  { id: 28, n: 'Gana', f: '🇬🇭', r: 70, c: '#fde047', c2: '#16a34a', awayC: '#dc2626', awayC2: '#fde047', preferredFormationId: 'classic' },
  { id: 29, n: 'Suudi Arabistan', f: '🇸🇦', r: 68, c: '#059669', c2: '#eab308', awayC: '#064e3b', awayC2: '#34d399', preferredFormationId: 'catenaccio' },
  { id: 30, n: 'Kosta Rika', f: '🇨🇷', r: 67, c: '#ef4444', c2: '#1d4ed8', awayC: '#1e3a8a', awayC2: '#ef4444', preferredFormationId: 'catenaccio' },
  { id: 31, n: 'Katar', f: '🇶🇦', r: 66, c: '#881337', c2: '#eab308', awayC: '#0f172a', awayC2: '#fbbf24', preferredFormationId: 'catenaccio' },
];

export const DIFFICULTY_NAMES = ['Kolay', 'Normal', 'Zor'];
export const ROUND_NAMES: Record<number, string> = {
  8: 'Son 16',
  4: 'Çeyrek Final',
  2: 'Yarı Final',
  1: 'Final',
};
