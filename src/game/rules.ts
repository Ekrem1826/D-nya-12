/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  PLAYER_RADIUS,
  BALL_RADIUS,
  MAX_BALL_SPEED,
  PASS_CONTACT_RADIUS,
  PASS_MAX_DISTANCE,
  BASE_RADIUS,
  ROLES,
  PlayerRole,
  PITCH_LEFT,
  PITCH_TOP,
  PITCH_RIGHT,
  PITCH_BOTTOM,
  PITCH_WIDTH,
  PITCH_HEIGHT,
  GOAL_LEFT,
  GOAL_RIGHT,
  PENALTY_BOX_LEFT,
  PENALTY_BOX_RIGHT,
  TOP_PENALTY_BOX_BOTTOM,
  BOTTOM_PENALTY_BOX_TOP,
  CENTER_X,
  CENTER_Y,
  PHYSICS_DT,
  MAX_PULL_DISTANCE,
  MATCH_DURATION_SECONDS,
  SHOT_CLOCK_SECONDS,
  FORMATIONS,
  PLAYERS_PER_TEAM,
  INTERACTION_RADIUS,
  PASS_DIRECTION_MIN_COS,
  PASS_AIM_LOCK_COS,
  PLAYER_CAPTURE_RADIUS,
  BALL_CONTROL_RADIUS,
  PASS_TARGET_MAX_DISTANCE,
  DEFENDER_CHASE_SPEEDS,
  POST_RADIUS,
  MIN_VELOCITY_THRESHOLD,
  MIN_VELOCITY_SQ,
  ActiveAbilityId,
  getRolesForTeamSize,
  getFormationsForTeamSize,
} from './constants.ts';

export type PlayerAnimState =
  | 'idle'
  | 'run'
  | 'kick'
  | 'pass'
  | 'tackle'
  | 'stumble'
  | 'dive_left'
  | 'dive_right'
  | 'save'
  | 'celebrate'
  | 'sad';

export interface Disk {
  x: number;
  y: number;
  vx: number;
  vy: number;
  z?: number; // 3D vertical height above turf (px)
  vz?: number; // 3D vertical velocity (px/s)
  spin?: number; // 3D curve / Magnus spin
  r: number;
  m: number;
  k: number; // friction drag coefficient
  f: number; // Math.exp(-k * DT)
  ball?: boolean;
  roleId?: number; // 1..8
  teamIndex?: number; // 0: User, 1: Bot
  playerIndex?: number; // 0..(teamSize-1)
  animState?: PlayerAnimState;
  animTimer?: number;
  facingAngle?: number;
  safeX?: number;
  safeY?: number;
}

export const BALL_INDEX = PLAYERS_PER_TEAM * 2; // 16 (for default 8v8; always use disks.length - 1 dynamically)

export function getTeamSizeFromDisks(disks: Disk[]): number {
  if (!disks || disks.length < 3) return PLAYERS_PER_TEAM;
  return Math.max(1, Math.floor((disks.length - 1) / 2));
}

export type ShotActionType = 'pass' | 'shot' | 'clearance' | 'interception';

export interface ShotTrackingContext {
  shotTeam: number; // 0 or 1
  shooterPlayerId: number; // 0..(teamSize-1)
  shotType: ShotActionType;
  shooterWasInInteractionRadius: boolean;
  shooterTouchedBall: boolean;
  lastTouchTeam: number | null;
  lastTouchPlayerId: number | null;
  ballStartX: number;
  ballStartY: number;
  aimDirX: number;
  aimDirY: number;
  extraShotAlreadyGranted: boolean;
  passDisabled?: boolean;
  activeAbility?: ActiveAbilityId | null;
  isPenaltyMode?: boolean;
  releasingBall?: boolean;
}

/**
 * Creates disk representation.
 */
export function createDisk(
  x: number,
  y: number,
  r: number,
  m: number,
  k: number,
  ball = false,
  roleId?: number,
  teamIndex?: number,
  playerIndex?: number
): Disk {
  return {
    x,
    y,
    vx: 0,
    vy: 0,
    z: 0,
    vz: 0,
    spin: 0,
    r,
    m,
    k,
    f: Math.exp(-k * PHYSICS_DT),
    ball,
    roleId,
    teamIndex,
    playerIndex,
    animState: 'idle',
    animTimer: 0,
    facingAngle: teamIndex === 1 ? Math.PI * 0.5 : -Math.PI * 0.5,
  };
}

/**
 * Checks whether a given point (with optional radius) overlaps the Top or Bottom penalty box.
 */
export function isPointInPenaltyBox(
  x: number,
  y: number,
  radius = 0
): { inTopBox: boolean; inBottomBox: boolean } {
  const inHorizontalSpan =
    x + radius > PENALTY_BOX_LEFT && x - radius < PENALTY_BOX_RIGHT;
  const inTopBox =
    inHorizontalSpan &&
    y + radius > PITCH_TOP &&
    y - radius < TOP_PENALTY_BOX_BOTTOM;
  const inBottomBox =
    inHorizontalSpan &&
    y + radius > BOTTOM_PENALTY_BOX_TOP &&
    y - radius < PITCH_BOTTOM;
  return { inTopBox, inBottomBox };
}

/**
 * Checks whether a goalkeeper disk is currently inside their own penalty box.
 */
export function isKeeperInOwnPenaltyBox(gk: Disk): boolean {
  if (!gk || gk.ball) return false;
  const box = isPointInPenaltyBox(gk.x, gk.y, 0);
  return gk.teamIndex === 1 ? box.inTopBox : box.inBottomBox;
}

/**
 * Pushes an outfield player disk outside both penalty boxes with at least (d.r + 4) clearance.
 * Goalkeepers (roleId === 1) and the ball are exempt.
 */
export function pushOutfieldDiskOutsidePenaltyBox(d: Disk): void {
  if (!d || d.ball || d.roleId === 1) return;
  const margin = d.r + 4;
  const box = isPointInPenaltyBox(d.x, d.y, margin);
  if (box.inTopBox) {
    const targetFrontY = TOP_PENALTY_BOX_BOTTOM + margin;
    const targetLeftX = PENALTY_BOX_LEFT - margin;
    const targetRightX = PENALTY_BOX_RIGHT + margin;
    const distFront = Math.abs(targetFrontY - d.y);
    const distLeft =
      targetLeftX >= PITCH_LEFT + d.r + 2 ? Math.abs(d.x - targetLeftX) : Infinity;
    const distRight =
      targetRightX <= PITCH_RIGHT - d.r - 2 ? Math.abs(targetRightX - d.x) : Infinity;

    if (distLeft < distFront && distLeft <= distRight) {
      d.x = targetLeftX;
    } else if (distRight < distFront && distRight < distLeft) {
      d.x = targetRightX;
    } else {
      d.y = targetFrontY;
    }
  } else if (box.inBottomBox) {
    const targetFrontY = BOTTOM_PENALTY_BOX_TOP - margin;
    const targetLeftX = PENALTY_BOX_LEFT - margin;
    const targetRightX = PENALTY_BOX_RIGHT + margin;
    const distFront = Math.abs(d.y - targetFrontY);
    const distLeft =
      targetLeftX >= PITCH_LEFT + d.r + 2 ? Math.abs(d.x - targetLeftX) : Infinity;
    const distRight =
      targetRightX <= PITCH_RIGHT - d.r - 2 ? Math.abs(targetRightX - d.x) : Infinity;

    if (distLeft < distFront && distLeft <= distRight) {
      d.x = targetLeftX;
    } else if (distRight < distFront && distRight < distLeft) {
      d.x = targetRightX;
    } else {
      d.y = targetFrontY;
    }
  }
  d.x = Math.max(PITCH_LEFT + d.r + 2, Math.min(PITCH_RIGHT - d.r - 2, d.x));
  d.y = Math.max(PITCH_TOP + d.r + 2, Math.min(PITCH_BOTTOM - d.r - 2, d.y));
}

/**
 * Saves the pre-shot safe positions (safeX, safeY) of all outfield players currently outside both penalty boxes.
 */
export function saveOutfieldSafePositions(disks: Disk[]): void {
  for (let i = 0; i < disks.length; i++) {
    const d = disks[i];
    if (!d || d.ball || d.roleId === 1) continue;
    const box = isPointInPenaltyBox(d.x, d.y, d.r * 0.45);
    if (!box.inTopBox && !box.inBottomBox) {
      d.safeX = d.x;
      d.safeY = d.y;
    } else if (d.safeX === undefined || d.safeY === undefined) {
      const clone = { ...d };
      pushOutfieldDiskOutsidePenaltyBox(clone);
      d.safeX = clone.x;
      d.safeY = clone.y;
    }
  }
}

export interface PenaltyBoxViolatorMove {
  diskIndex: number;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
}

/**
 * Detects any outfield players (roleId !== 1) that stopped inside either penalty box
 * and computes a non-overlapping return position (toX, toY) outside both penalty boxes.
 */
export function collectPenaltyBoxViolators(disks: Disk[]): PenaltyBoxViolatorMove[] {
  const violators: number[] = [];
  const violatorSet = new Set<number>();

  for (let i = 0; i < disks.length; i++) {
    const d = disks[i];
    if (!d || d.ball || d.roleId === 1) continue;
    const box = isPointInPenaltyBox(d.x, d.y, d.r * 0.45);
    if (box.inTopBox || box.inBottomBox) {
      violators.push(i);
      violatorSet.add(i);
    }
  }

  if (violators.length === 0) return [];

  const assignedTargets: { x: number; y: number; r: number }[] = [];
  const moves: PenaltyBoxViolatorMove[] = [];

  const isSpotValid = (candX: number, candY: number, radius: number): boolean => {
    if (
      candX < PITCH_LEFT + radius + 2 ||
      candX > PITCH_RIGHT - radius - 2 ||
      candY < PITCH_TOP + radius + 2 ||
      candY > PITCH_BOTTOM - radius - 2
    ) {
      return false;
    }
    const box = isPointInPenaltyBox(candX, candY, radius + 3);
    if (box.inTopBox || box.inBottomBox) return false;

    for (let j = 0; j < disks.length; j++) {
      if (violatorSet.has(j)) continue;
      const other = disks[j];
      if (!other) continue;
      const minDist = radius + other.r + 4;
      if (Math.hypot(candX - other.x, candY - other.y) < minDist) {
        return false;
      }
    }

    for (const prev of assignedTargets) {
      const minDist = radius + prev.r + 4;
      if (Math.hypot(candX - prev.x, candY - prev.y) < minDist) {
        return false;
      }
    }

    return true;
  };

  for (const diskIndex of violators) {
    const d = disks[diskIndex];
    const baseClone: Disk = {
      ...d,
      x: d.safeX ?? d.x,
      y: d.safeY ?? d.y,
    };
    pushOutfieldDiskOutsidePenaltyBox(baseClone);

    let toX = baseClone.x;
    let toY = baseClone.y;

    if (!isSpotValid(toX, toY, d.r)) {
      let found = false;
      for (let ring = 1; ring <= 14 && !found; ring++) {
        const rad = ring * 14;
        for (let step = 0; step < 16; step++) {
          const ang = (step / 16) * Math.PI * 2;
          const cx = baseClone.x + Math.cos(ang) * rad;
          const cy = baseClone.y + Math.sin(ang) * rad;
          if (isSpotValid(cx, cy, d.r)) {
            toX = cx;
            toY = cy;
            found = true;
            break;
          }
        }
      }
    }

    assignedTargets.push({ x: toX, y: toY, r: d.r });
    moves.push({
      diskIndex,
      fromX: d.x,
      fromY: d.y,
      toX,
      toY,
    });
  }

  return moves;
}

/**
 * Kept as a no-op returning false for backward compatibility.
 */
export function enforcePenaltyBoxConstraints(_disk: Disk): boolean {
  return false;
}

/**
 * Positions disks on the 3D pitch for a live 3D physics penalty kick toward the top goal.
 * Places the ball on the penalty spot, the shooter behind the ball, the defending goalkeeper
 * on the top goal line, and lines up all other players near midfield out of the way.
 */
export function setupPenaltyKickDisks(
  disks: Disk[],
  shooterTeam: number,
  preferredShooterPlayerIndex?: number
): { shooterDiskIdx: number; keeperDiskIdx: number } {
  const teamSize = getTeamSizeFromDisks(disks);
  const shooterTeamOffset = shooterTeam === 1 ? teamSize : 0;
  const defenderTeamOffset = shooterTeam === 1 ? 0 : teamSize;

  // Pick striker (last index) or preferred shooter
  const shooterPlayerIdx =
    preferredShooterPlayerIndex !== undefined &&
    preferredShooterPlayerIndex > 0 &&
    preferredShooterPlayerIndex < teamSize
      ? preferredShooterPlayerIndex
      : teamSize - 1;
  const shooterDiskIdx = shooterTeamOffset + shooterPlayerIdx;
  const keeperDiskIdx = defenderTeamOffset; // playerIndex 0 is always Goalkeeper

  // Park all non-participating players neatly along the halfway line
  let parkSlot = 0;
  for (let i = 0; i < teamSize * 2; i++) {
    const d = disks[i];
    if (!d || d.ball) continue;
    d.vx = 0;
    d.vy = 0;
    d.z = 0;
    d.vz = 0;
    d.spin = 0;
    d.animState = 'idle';
    d.animTimer = 0;

    if (i === shooterDiskIdx || i === keeperDiskIdx) continue;

    const col = parkSlot % 7;
    const row = Math.floor(parkSlot / 7);
    d.x = PITCH_LEFT + 55 + col * 48;
    d.y = CENTER_Y + 65 + row * 46;
    d.facingAngle = -Math.PI * 0.5;
    parkSlot++;
  }

  // Place defending goalkeeper on the top goal line
  const keeper = disks[keeperDiskIdx];
  if (keeper) {
    keeper.x = CENTER_X;
    keeper.y = PITCH_TOP + 24;
    keeper.vx = 0;
    keeper.vy = 0;
    keeper.facingAngle = Math.PI * 0.5;
    keeper.animState = 'idle';
    keeper.animTimer = 0;
  }

  // Place shooter behind the penalty spot facing the top goal
  const shooter = disks[shooterDiskIdx];
  if (shooter) {
    shooter.x = CENTER_X;
    shooter.y = PITCH_TOP + 154;
    shooter.vx = 0;
    shooter.vy = 0;
    shooter.facingAngle = -Math.PI * 0.5;
    shooter.animState = 'idle';
    shooter.animTimer = 0;
  }

  // Place ball on the top penalty spot
  const ball = disks[disks.length - 1];
  if (ball) {
    ball.x = CENTER_X;
    ball.y = PITCH_TOP + 96;
    ball.vx = 0;
    ball.vy = 0;
    ball.z = 0;
    ball.vz = 0;
    ball.spin = 0;
  }

  return { shooterDiskIdx, keeperDiskIdx };
}

/**
 * Resets the disks on the field for 5, 6, 7, or 8 players per team:
 * Disks 0..(N-1): User's N players (bottom half with formationA)
 * Disks N..(2N-1): Bot's N players (top half with formationB)
 * Disk 2N: Ball (center)
 */
export function resetDisks(
  formationA?: [number, number][],
  formationB?: [number, number][],
  playersPerTeam?: number,
  preserveHomePositions = false
): Disk[] {
  const inferredSize =
    playersPerTeam ??
    (formationA && formationA.length >= 5 && formationA.length <= 8
      ? formationA.length
      : PLAYERS_PER_TEAM);
  const teamSize = Math.max(5, Math.min(8, Math.round(inferredSize)));
  const activeRoles = getRolesForTeamSize(teamSize);
  const defaultFormations = getFormationsForTeamSize(teamSize);
  const posA =
    formationA && formationA.length === teamSize
      ? formationA
      : formationA && formationA.length > teamSize
      ? getFormationsForTeamSize(teamSize)[0].positions
      : defaultFormations[0].positions;
  const posB =
    formationB && formationB.length === teamSize
      ? formationB
      : formationB && formationB.length > teamSize
      ? getFormationsForTeamSize(teamSize)[0].positions
      : defaultFormations[0].positions;

  const disks: Disk[] = [];
  const ballRadius = BALL_RADIUS;

  posA.forEach((p, idx) => {
    const role = activeRoles[idx] || activeRoles[activeRoles.length - 1];
    disks.push(
      createDisk(
        PITCH_LEFT + p[0],
        PITCH_TOP + p[1],
        role.radius,
        role.mass,
        2.50,
        false,
        role.id,
        0,
        idx
      )
    );
  });

  posB.forEach((p, idx) => {
    const role = activeRoles[idx] || activeRoles[activeRoles.length - 1];
    disks.push(
      createDisk(
        PITCH_LEFT + p[0],
        PITCH_TOP + PITCH_HEIGHT - p[1],
        role.radius,
        role.mass,
        2.50,
        false,
        role.id,
        1,
        idx
      )
    );
  });

  // Lighter ball (m = 0.40) and smoother turf friction (k = 1.12) for fast, fluid play
  disks.push(createDisk(CENTER_X, CENTER_Y, ballRadius, 0.40, 1.12, true));

  const totalPlayers = teamSize * 2;
  for (let iter = 0; iter < 24; iter++) {
    for (let i = 0; i < totalPlayers; i++) {
      for (let j = i + 1; j < totalPlayers; j++) {
        const p1 = disks[i];
        const p2 = disks[j];
        let dx = p2.x - p1.x;
        let dy = p2.y - p1.y;
        let dist = Math.hypot(dx, dy);
        const minDist = p1.r + p2.r + 3;

        if (dist < minDist) {
          if (dist < 0.001) {
            dx = 1;
            dy = 0;
            dist = 1;
          }
          const overlap = minDist - dist;
          const nx = dx / dist;
          const ny = dy / dist;
          // In a custom lineup, resolve cross-team clashes on the opponent's side.
          const share = preserveHomePositions && i < teamSize && j >= teamSize ? 0 : 0.5;
          p1.x -= nx * overlap * share;
          p1.y -= ny * overlap * share;
          p2.x += nx * overlap * (1 - share);
          p2.y += ny * overlap * (1 - share);
        }
      }
    }

    for (let i = 0; i < totalPlayers; i++) {
      const p = disks[i];
      let dx = p.x - CENTER_X;
      let dy = p.y - CENTER_Y;
      let dist = Math.hypot(dx, dy);
      const minBallClearance = p.r + ballRadius + 16;

      if (dist < minBallClearance) {
        if (dist < 0.001) {
          dy = p.teamIndex === 0 ? 1 : -1;
          dx = 0;
          dist = 1;
        }
        const pushDirY = p.teamIndex === 0 ? 1 : -1;
        p.y = CENTER_Y + pushDirY * minBallClearance;
      }

      p.x = Math.max(PITCH_LEFT + p.r + 2, Math.min(PITCH_RIGHT - p.r - 2, p.x));
      p.y = Math.max(PITCH_TOP + p.r + 2, Math.min(PITCH_BOTTOM - p.r - 2, p.y));
      if (p.roleId === 1) {
        p.x = CENTER_X;
        p.y = p.teamIndex === 1 ? PITCH_TOP + 26 : PITCH_BOTTOM - 26;
      } else {
        pushOutfieldDiskOutsidePenaltyBox(p);
      }
    }
  }

  for (let i = 0; i < totalPlayers; i++) {
    const p = disks[i];
    if (p.roleId === 1) {
      p.x = CENTER_X;
      p.y = p.teamIndex === 1 ? PITCH_TOP + 26 : PITCH_BOTTOM - 26;
      p.safeX = p.x;
      p.safeY = p.y;
    } else {
      pushOutfieldDiskOutsidePenaltyBox(p);
      p.safeX = p.x;
      p.safeY = p.y;
    }
  }

  const ball = disks[disks.length - 1];
  ball.x = CENTER_X;
  ball.y = CENTER_Y;
  ball.vx = 0;
  ball.vy = 0;
  ball.z = 0;
  ball.vz = 0;
  ball.spin = 0;

  return disks;
}

export interface StepResult {
  goal: number; // 0: none, 1: team A goal (top net), 2: team B goal (bottom net)
  highestCollisionImpulse: number;
  ballContactRoleId: number | null;
  ballContactTeam: number | null;
  ballContactPlayerIndex: number | null;
  postHit: boolean;
  keeperSave?: boolean;
}

const GOAL_POSTS: [number, number][] = [
  [GOAL_LEFT, PITCH_TOP],
  [GOAL_RIGHT, PITCH_TOP],
  [GOAL_LEFT, PITCH_BOTTOM],
  [GOAL_RIGHT, PITCH_BOTTOM],
];

// Ball loses 25% of its speed (retains 75%) on each wall/post/crossbar bounce (within 20-30% range)
export const WALL_BOUNCE_RETENTION = 0.75;
// Footballers retain 82% of their speed and reflect optically (angle of incidence === angle of reflection) off sidelines & goal-lines
export const PLAYER_WALL_BOUNCE_RETENTION = 0.82;

// Patrol is positional. It must never keep the turn alive in areDisksMoving.
// A displaced keeper jogs back instead of snapping to the goal after a kick.
export function patrolKeeper(keeper: Disk, ball: Disk, elapsed: number, dt: number) {
  if (Math.hypot(keeper.vx, keeper.vy) > 12) return;
  const top = keeper.teamIndex === 1;
  const homeY = top ? PITCH_TOP + 26 : PITCH_BOTTOM - 26;
  const tracking = (top ? -ball.vy : ball.vy) > 40;
  const offset = Math.sin(elapsed * 2.8) * 32 * (top ? 1 : -1);
  const targetX = CENTER_X + (tracking
    ? Math.max(-48, Math.min(48, (ball.x - CENTER_X) * 0.6 + offset * 0.25))
    : offset);
  const dx = targetX - keeper.x;
  const dy = homeY - keeper.y;
  const step = Math.min(1, 125 * dt / (Math.hypot(dx, dy) || 1));
  const x = keeper.x + dx * step;
  const y = keeper.y + dy * step;
  // Waiting for a turn must not cause a new ball contact.
  if (Math.hypot(ball.vx, ball.vy) < 12 && Math.hypot(ball.x - x, ball.y - y) < keeper.r + ball.r &&
      Math.hypot(ball.x - x, ball.y - y) < Math.hypot(ball.x - keeper.x, ball.y - keeper.y)) return;
  keeper.x = x;
  keeper.y = y;
}

// The receiver controls the ball at their feet. Keep its real position, even
// next to a wall, and let it clear the kicking foot before testing self-contact.
export function kickControlledBall(player: Disk, ball: Disk, shot: ShotTrackingContext, speed: number) {
  shot.shooterTouchedBall = true;
  shot.lastTouchTeam = shot.shotTeam;
  shot.lastTouchPlayerId = shot.shooterPlayerId;
  shot.releasingBall = true;
  player.animState = shot.shotType === 'pass' ? 'pass' : 'kick';
  player.animTimer = player.animState === 'pass' ? 0.35 : 0.48;
  player.vx = shot.aimDirX * 30;
  player.vy = shot.aimDirY * 30;
  ball.vx = shot.aimDirX * Math.min(MAX_BALL_SPEED, speed);
  ball.vy = shot.aimDirY * Math.min(MAX_BALL_SPEED, speed);
  ball.spin = shot.activeAbility === 'curved_pass' ? (player.x < CENTER_X ? 3.6 : -3.6) : 0;
}

export function physicsStep(
  disks: Disk[],
  dt = PHYSICS_DT,
  shotContext?: ShotTrackingContext | null
): StepResult {
  let goal = 0;
  let highestImpulse = 0;
  let ballContactRoleId: number | null = null;
  let ballContactTeam: number | null = null;
  let ballContactPlayerIndex: number | null = null;
  let postHit = false;
  let keeperSave = false;
  let ballWallOrPostBounced = false;

  const ball = disks[disks.length - 1];

  for (let i = 0; i < disks.length; i++) {
    const o = disks[i];

    if (!o.ball) {
      if (o.animTimer && o.animTimer > 0) {
        o.animTimer = Math.max(0, o.animTimer - dt);
        if (o.animTimer === 0 && o.animState !== 'celebrate' && o.animState !== 'sad') {
          o.animState = 'idle';
        }
      }
      const pSpd = Math.hypot(o.vx, o.vy);
      if (pSpd > 12) {
        o.facingAngle = Math.atan2(o.vy, o.vx);
        if (!o.animTimer || o.animTimer <= 0) {
          o.animState = 'run';
        }
      } else if (o.animState === 'run') {
        o.animState = 'idle';
      }
    } else {
      if ((o.z ?? 0) > 0 || (o.vz ?? 0) !== 0) {
        o.z = (o.z ?? 0) + (o.vz ?? 0) * dt;
        o.vz = (o.vz ?? 0) - 920 * dt;
        if (o.z <= 0) {
          o.z = 0;
          if ((o.vz ?? 0) < -42) {
            o.vz = -(o.vz ?? 0) * 0.56;
          } else {
            o.vz = 0;
          }
        }
      }
      // Magnus effect: curve ball flight path proportional to ball.spin
      if (o.spin && Math.abs(o.spin) > 0.04) {
        const bSpd = Math.hypot(o.vx, o.vy);
        if (bSpd > 38) {
          const perpX = -o.vy / bSpd;
          const perpY = o.vx / bSpd;
          const curveAccel = o.spin * 34 * dt;
          o.vx += perpX * curveAccel;
          o.vy += perpY * curveAccel;
          const newSpd = Math.hypot(o.vx, o.vy) || 1;
          o.vx = (o.vx / newSpd) * bSpd;
          o.vy = (o.vy / newSpd) * bSpd;
        }
        o.spin *= Math.exp(-1.85 * dt);
        if (Math.abs(o.spin) < 0.04) o.spin = 0;
      }
    }

    if (o.vx === 0 && o.vy === 0) continue;

    o.x += o.vx * dt;
    o.y += o.vy * dt;

    const f = dt === PHYSICS_DT ? o.f : Math.exp(-o.k * dt);
    const sp = Math.hypot(o.vx, o.vy);
    const minSpeedLoss = o.ball ? 11 : 45;
    const ns = Math.max(0, sp * f - minSpeedLoss * dt);

    if (ns < MIN_VELOCITY_THRESHOLD) {
      o.vx = 0;
      o.vy = 0;
    } else {
      o.vx *= ns / sp;
      o.vy *= ns / sp;
    }

    if (o.vx * o.vx + o.vy * o.vy < MIN_VELOCITY_SQ) {
      o.vx = 0;
      o.vy = 0;
    }
  }

  const isPenaltyMode = Boolean(shotContext?.isPenaltyMode);

  let releasingPlayer: Disk | undefined;
  if (shotContext?.releasingBall) {
    const p = disks[shotContext.shotTeam * getTeamSizeFromDisks(disks) + shotContext.shooterPlayerId];
    const dx = ball.x - p.x;
    const dy = ball.y - p.y;
    if (dx * shotContext.aimDirX + dy * shotContext.aimDirY >= p.r + ball.r ||
        ball.vx * shotContext.aimDirX + ball.vy * shotContext.aimDirY <= 0 ||
        shotContext.lastTouchTeam !== shotContext.shotTeam ||
        shotContext.lastTouchPlayerId !== shotContext.shooterPlayerId) {
      shotContext.releasingBall = false;
    } else {
      releasingPlayer = p;
    }
  }
  const SOLVER_ITERATIONS = 8;

  for (let iter = 0; iter < SOLVER_ITERATIONS; iter++) {
    if (iter === 0 && ball) {
      const pinchingPlayers: { disk: Disk; dist: number }[] = [];
      for (let i = 0; i < disks.length - 1; i++) {
        const p = disks[i];
        if (p.ball || p === releasingPlayer) continue;
        const dist = Math.hypot(p.x - ball.x, p.y - ball.y);
        if (dist <= p.r + ball.r + 4.5) {
          pinchingPlayers.push({ disk: p, dist });
        }
      }
      if (pinchingPlayers.length >= 2) {
        pinchingPlayers.sort((a, b) => a.dist - b.dist);
        const p1 = pinchingPlayers[0].disk;
        const p2 = pinchingPlayers[1].disk;
        let dxP = p2.x - p1.x;
        let dyP = p2.y - p1.y;
        let distP = Math.hypot(dxP, dyP);
        if (distP < 0.001) {
          dxP = 1;
          dyP = 0;
          distP = 1;
        }
        const ux = dxP / distP;
        const uy = dyP / distP;
        const minSafePlayerGap = p1.r + p2.r + ball.r * 2 + 4;
        if (distP < minSafePlayerGap) {
          const push = (minSafePlayerGap - distP) * 0.5 + 2;
          p1.x = Math.max(PITCH_LEFT + p1.r, Math.min(PITCH_RIGHT - p1.r, p1.x - ux * push));
          p1.y = Math.max(PITCH_TOP + p1.r, Math.min(PITCH_BOTTOM - p1.r, p1.y - uy * push));
          p2.x = Math.max(PITCH_LEFT + p2.r, Math.min(PITCH_RIGHT - p2.r, p2.x + ux * push));
          p2.y = Math.max(PITCH_TOP + p2.r, Math.min(PITCH_BOTTOM - p2.r, p2.y + uy * push));

          let escX = -uy;
          let escY = ux;
          if (escX * (CENTER_X - ball.x) + escY * (CENTER_Y - ball.y) < 0) {
            escX = -escX;
            escY = -escY;
          }
          ball.x = Math.max(PITCH_LEFT + ball.r, Math.min(PITCH_RIGHT - ball.r, ball.x + escX * 6));
          ball.y = Math.max(PITCH_TOP + ball.r, Math.min(PITCH_BOTTOM - ball.r, ball.y + escY * 6));
          if (Math.hypot(ball.vx, ball.vy) < 85) {
            ball.vx += escX * 85;
            ball.vy += escY * 85;
          }
        }
      }
    }

    for (let i = 0; i < disks.length; i++) {
      for (let j = i + 1; j < disks.length; j++) {
        const a = disks[i];
        const b = disks[j];
        if (a === releasingPlayer && b.ball) continue;

        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const rr = a.r + b.r;
        const d2 = dx * dx + dy * dy;

        if (d2 < rr * rr) {
          let d = Math.sqrt(d2);
          if (d < 0.0001) {
            dx = 1;
            dy = 0;
            d = 1;
          }

          const nx = dx / d;
          const ny = dy / d;
          const overlap = rr - d;

          const imA = 1 / a.m;
          const imB = 1 / b.m;
          const imSum = imA + imB;
          if (imSum <= 0) continue;

          const sepA = (overlap * imA) / imSum;
          const sepB = (overlap * imB) / imSum;

          a.x -= nx * sepA;
          a.y -= ny * sepA;
          b.x += nx * sepB;
          b.y += ny * sepB;

          const isBallCollision = Boolean(a.ball || b.ball);
          const vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
          if (vn < 0 || isBallCollision) {
            if (vn < 0) {
              highestImpulse = Math.max(highestImpulse, -vn);
            }

            let eRest = isBallCollision ? 0.88 : 0.60;
            let isTeammatePassTrap = false;
            let wasFirstShooterStrike = false;

            if (isBallCollision) {
              const playerDisk = a.ball ? b : a;
              if (playerDisk && playerDisk.roleId) {
                ballContactRoleId = playerDisk.roleId;
                ballContactTeam = playerDisk.teamIndex ?? null;
                ballContactPlayerIndex = playerDisk.playerIndex ?? null;

                if (shotContext) {
                  if (
                    playerDisk.teamIndex === shotContext.shotTeam &&
                    playerDisk.playerIndex === shotContext.shooterPlayerId
                  ) {
                    if (!shotContext.shooterTouchedBall) {
                      wasFirstShooterStrike = true;
                      shotContext.shooterTouchedBall = true;
                      shotContext.shooterWasInInteractionRadius = true;
                      shotContext.ballStartX = ball.x;
                      shotContext.ballStartY = ball.y;
                    }
                    shotContext.lastTouchTeam = playerDisk.teamIndex;
                    shotContext.lastTouchPlayerId = playerDisk.playerIndex ?? null;
                  } else {
                    shotContext.lastTouchTeam = playerDisk.teamIndex ?? null;
                    shotContext.lastTouchPlayerId = playerDisk.playerIndex ?? null;
                  }
                }

                const isGoalLineTapIn =
                  ball.x > GOAL_LEFT - 14 &&
                  ball.x < GOAL_RIGHT + 14 &&
                  ((shotContext?.shotTeam === 0 && playerDisk.y < PITCH_TOP + 85 && ball.vy < -95) ||
                    (shotContext?.shotTeam === 1 && playerDisk.y > PITCH_BOTTOM - 85 && ball.vy > 95));

                const passDistFromStart = shotContext
                  ? Math.hypot(
                      playerDisk.x - shotContext.ballStartX,
                      playerDisk.y - shotContext.ballStartY
                    )
                  : 0;

                // Magnet-Trap Rule: ONLY activate teammate pass magnet-trap when the move is an intentional pass
                // (shotType === 'pass' or activeAbility === 'curved_pass'). Normal shots hit teammates with elastic bounce!
                const isIntentionalPassMove =
                  shotContext?.shotType === 'pass' ||
                  shotContext?.activeAbility === 'curved_pass';

                if (
                  shotContext &&
                  isIntentionalPassMove &&
                  !shotContext.passDisabled &&
                  !shotContext.extraShotAlreadyGranted &&
                  (!isGoalLineTapIn || shotContext.shotType === 'pass') &&
                  passDistFromStart <= PASS_MAX_DISTANCE &&
                  playerDisk.teamIndex === shotContext.shotTeam &&
                  playerDisk.playerIndex !== shotContext.shooterPlayerId &&
                  shotContext.shooterTouchedBall &&
                  shotContext.lastTouchTeam === shotContext.shotTeam
                ) {
                  isTeammatePassTrap = true;
                  eRest = 0.0;
                } else {
                  const pRole = ROLES.find((r) => r.id === playerDisk.roleId);
                  if (playerDisk.roleId === 1) {
                    // Standard physical bounce for goalkeeper (~0.85, no artificial clearance bonus)
                    eRest = 0.85;
                  } else if (pRole?.clearanceBonus) {
                    const isNearOwnGoal =
                      playerDisk.teamIndex === 0
                        ? playerDisk.y > PITCH_BOTTOM - 150
                        : playerDisk.y < PITCH_TOP + 150;
                    eRest = isNearOwnGoal ? 1.18 : 1.02;
                  } else if (pRole?.blockBonus) {
                    eRest = 0.98;
                  } else if (pRole?.controlBonus) {
                    eRest = 0.80;
                  } else if (pRole?.finishingBonus) {
                    const inOffensiveHalf =
                      playerDisk.teamIndex === 0
                        ? playerDisk.y < CENTER_Y
                        : playerDisk.y > CENTER_Y;
                    if (inOffensiveHalf) {
                      eRest = 1.12;
                    }
                  }
                }
              }
            }

            if (vn < 0 && !isTeammatePassTrap) {
              const playerDisk = isBallCollision ? (a.ball ? b : a) : null;
              const prePlayerVx = playerDisk ? playerDisk.vx : 0;
              const prePlayerVy = playerDisk ? playerDisk.vy : 0;

              const impulse = -((1 + eRest) * vn) / imSum;
              a.vx -= impulse * nx * imA;
              a.vy -= impulse * ny * imA;
              b.vx += impulse * nx * imB;
              b.vy += impulse * ny * imB;

              if (isBallCollision && ball && playerDisk) {
                // Natural Magnus Spin (Doğal Falso):
                // Compute tangential component between striking player's velocity and collision normal
                const p2bNx = a.ball ? -nx : nx;
                const p2bNy = a.ball ? -ny : ny;
                const tangentX = -p2bNy;
                const tangentY = p2bNx;
                const playerSpd = Math.hypot(prePlayerVx, prePlayerVy);
                if (playerSpd > 65) {
                  const vt = prePlayerVx * tangentX + prePlayerVy * tangentY;
                  const offCenterRatio = Math.max(-0.85, Math.min(0.85, vt / playerSpd));
                  if (Math.abs(offCenterRatio) > 0.05 && shotContext?.activeAbility !== 'curved_pass') {
                    const spinDelta = offCenterRatio * 3.4;
                    ball.spin = Math.max(-4.5, Math.min(4.5, (ball.spin ?? 0) + spinDelta));
                  }
                }

                if (
                  shotContext &&
                  playerDisk.teamIndex === shotContext.shotTeam &&
                  playerDisk.playerIndex === shotContext.shooterPlayerId
                ) {
                  if (shotContext.shotType === 'shot' || shotContext.shotType === 'clearance') {
                    const superShotBoost = shotContext.activeAbility === 'super_shot' ? 1.24 : 1.05;
                    ball.vx *= superShotBoost;
                    ball.vy *= superShotBoost;
                  }
                  if (shotContext.activeAbility === 'curved_pass') {
                    ball.spin = (ball.x < CENTER_X ? 1 : -1) * 3.6;
                  }
                  if (wasFirstShooterStrike) {
                    playerDisk.vx *= 0.52;
                    playerDisk.vy *= 0.52;
                    playerDisk.animState = shotContext.shotType === 'pass' ? 'pass' : 'kick';
                    playerDisk.animTimer = 0.48;
                  }
                } else {
                  if (playerDisk.roleId === 1 && isKeeperInOwnPenaltyBox(playerDisk) &&
                      (isPenaltyMode || (shotContext && shotContext.shotTeam !== playerDisk.teamIndex))) {
                    playerDisk.animState = 'save';
                    playerDisk.animTimer = 0.45;
                    keeperSave = true;
                  } else {
                    playerDisk.animState = 'tackle';
                    playerDisk.animTimer = 0.42;
                  }
                }
                const maxAllowedBallSpeed =
                  shotContext?.activeAbility === 'super_shot'
                    ? MAX_BALL_SPEED * 1.22
                    : MAX_BALL_SPEED;
                const bSpd = Math.hypot(ball.vx, ball.vy);
                if (bSpd > maxAllowedBallSpeed) {
                  const scale = maxAllowedBallSpeed / bSpd;
                  ball.vx *= scale;
                  ball.vy *= scale;
                }
                if (wasFirstShooterStrike && bSpd > 240 && shotContext?.shotType !== 'pass') {
                  ball.vz = Math.max(ball.vz ?? 0, Math.min(285, (bSpd - 200) * 0.52));
                }
              } else if (!isBallCollision && -vn > 115) {
                const lighter = a.m <= b.m ? a : b;
                lighter.animState = 'stumble';
                lighter.animTimer = 0.55;
              }
            }

            if (isTeammatePassTrap) {
              const playerDisk = a.ball ? b : a;
              // Cushion the ball softly in front of the receiver (toward opponent goal) instead of freezing at 0 speed
              const attackDirY = playerDisk.teamIndex === 0 ? -1 : 1;
              const dxContact = (ball.x - playerDisk.x) * 0.65;
              const dyContact = (ball.y - playerDisk.y) * 0.35 + attackDirY * 10;
              const lenContact = Math.hypot(dxContact, dyContact) || 1;
              const ux = dxContact / lenContact;
              const uy = dyContact / lenContact;
              const trapDist = playerDisk.r + ball.r + 3.5;
              ball.x = Math.max(
                PITCH_LEFT + ball.r + 2,
                Math.min(PITCH_RIGHT - ball.r - 2, playerDisk.x + ux * trapDist)
              );
              ball.y = Math.max(
                PITCH_TOP + ball.r + 2,
                Math.min(PITCH_BOTTOM - ball.r - 2, playerDisk.y + uy * trapDist)
              );
              // Gentle first-touch cushion roll in front of the receiver
              ball.vx = ux * 16;
              ball.vy = uy * 16;
              ball.vz = 0;
              ball.z = 0;
              ball.spin = 0;
              playerDisk.vx *= 0.15;
              playerDisk.vy *= 0.15;
              playerDisk.facingAngle = Math.atan2(uy, ux);
              playerDisk.animState = 'pass';
              playerDisk.animTimer = 0.35;
              if (shotContext) {
                shotContext.shotType = 'pass';
                const teamSz = getTeamSizeFromDisks(disks);
                const shooterOffset = shotContext.shotTeam === 1 ? teamSz : 0;
                const shooterDisk = disks[shooterOffset + shotContext.shooterPlayerId];
                if (shooterDisk) {
                  shooterDisk.vx *= 0.15;
                  shooterDisk.vy *= 0.15;
                }
              }
            }
          }
        }
      }
    }

    for (let i = 0; i < disks.length; i++) {
      const d = disks[i];
      for (const [px, py] of GOAL_POSTS) {
        const dx = d.x - px;
        const dy = d.y - py;
        const dist = Math.hypot(dx, dy);
        const minD = d.r + POST_RADIUS;

        if (dist < minD && dist > 0.0001) {
          const nx = dx / dist;
          const ny = dy / dist;

          d.x = px + nx * minD;
          d.y = py + ny * minD;

          const vn = d.vx * nx + d.vy * ny;
          if (vn < 0) {
            if (d.ball) {
              // Exact specular reflection off circular goal post
              d.vx -= 2 * vn * nx;
              d.vy -= 2 * vn * ny;
              postHit = true;
              ballWallOrPostBounced = true;
              highestImpulse = Math.max(highestImpulse, -vn * 1.5);
            } else {
              // Footballers reflect elastically off circular goalposts
              d.vx -= (1 + 0.72) * vn * nx;
              d.vy -= (1 + 0.72) * vn * ny;
              d.facingAngle = Math.atan2(d.vy, d.vx);
              highestImpulse = Math.max(highestImpulse, -vn * 0.65);
            }
          }
        }
      }
    }

    for (let i = 0; i < disks.length; i++) {
      const o = disks[i];
      const r = o.r;

      if (!o.ball) {
        // Footballers bounce off touchlines (Taç) and goal-lines (Aut) with exact optical reflection
        // (angle of incidence === angle of reflection) instead of sliding parallel along the boundary.
        let playerReflected = false;
        if (o.x < PITCH_LEFT + r) {
          o.x = PITCH_LEFT + r;
          if (o.vx < 0) {
            o.vx = -o.vx * PLAYER_WALL_BOUNCE_RETENTION;
            o.vy = o.vy * PLAYER_WALL_BOUNCE_RETENTION;
            playerReflected = true;
          }
        } else if (o.x > PITCH_RIGHT - r) {
          o.x = PITCH_RIGHT - r;
          if (o.vx > 0) {
            o.vx = -o.vx * PLAYER_WALL_BOUNCE_RETENTION;
            o.vy = o.vy * PLAYER_WALL_BOUNCE_RETENTION;
            playerReflected = true;
          }
        }

        if (o.y < PITCH_TOP + r) {
          o.y = PITCH_TOP + r;
          if (o.vy < 0) {
            o.vy = -o.vy * PLAYER_WALL_BOUNCE_RETENTION;
            o.vx = o.vx * PLAYER_WALL_BOUNCE_RETENTION;
            playerReflected = true;
          }
        } else if (o.y > PITCH_BOTTOM - r) {
          o.y = PITCH_BOTTOM - r;
          if (o.vy > 0) {
            o.vy = -o.vy * PLAYER_WALL_BOUNCE_RETENTION;
            o.vx = o.vx * PLAYER_WALL_BOUNCE_RETENTION;
            playerReflected = true;
          }
        }

        if (playerReflected) {
          const pSpeed = Math.hypot(o.vx, o.vy);
          if (pSpeed > 5) {
            o.facingAngle = Math.atan2(o.vy, o.vx);
          }
          highestImpulse = Math.max(highestImpulse, pSpeed * 0.45);
        }
        continue;
      }

      // Ball collision with left & right invisible sideline walls
      if (o.x < PITCH_LEFT + r) {
        o.x = PITCH_LEFT + r;
        if (o.vx < 0) {
          o.vx = -o.vx;
          ballWallBouncedOrReflected();
        }
      } else if (o.x > PITCH_RIGHT - r) {
        o.x = PITCH_RIGHT - r;
        if (o.vx > 0) {
          o.vx = -o.vx;
          ballWallBouncedOrReflected();
        }
      }

      // Goal mouth vs. Goal-line invisible walls & Crossbar (Üst Direk)
      const inGoalMouthX =
        o.x > GOAL_LEFT + POST_RADIUS * 0.5 && o.x < GOAL_RIGHT - POST_RADIUS * 0.5;
      const ballZ = o.z ?? 0;

      if (inGoalMouthX) {
        if (ballZ >= 40) {
          // Crossbar (Üst Direk) hit: reflects back into the pitch
          if (o.y < PITCH_TOP + r) {
            o.y = PITCH_TOP + r;
            if (o.vy < 0) {
              o.vy = -o.vy;
              o.vz = Math.abs(o.vz ?? 0) * 0.65;
              postHit = true;
              ballWallBouncedOrReflected();
            }
          } else if (o.y > PITCH_BOTTOM - r) {
            o.y = PITCH_BOTTOM - r;
            if (o.vy > 0) {
              o.vy = -o.vy;
              o.vz = Math.abs(o.vz ?? 0) * 0.65;
              postHit = true;
              ballWallBouncedOrReflected();
            }
          }
        } else {
          // Open goal mouth under crossbar: ball crosses goal line between posts -> GOAL!
          if (o.y < PITCH_TOP - 2) {
            goal = 1;
            if (o.y < PITCH_TOP - 32) {
              o.y = PITCH_TOP - 32;
              o.vy = Math.abs(o.vy) * 0.25;
            }
            if (o.x < GOAL_LEFT + r) {
              o.x = GOAL_LEFT + r;
              o.vx = Math.abs(o.vx) * 0.3;
            } else if (o.x > GOAL_RIGHT - r) {
              o.x = GOAL_RIGHT - r;
              o.vx = -Math.abs(o.vx) * 0.3;
            }
          } else if (o.y > PITCH_BOTTOM + 2) {
            goal = 2;
            if (o.y > PITCH_BOTTOM + 32) {
              o.y = PITCH_BOTTOM + 32;
              o.vy = -Math.abs(o.vy) * 0.25;
            }
            if (o.x < GOAL_LEFT + r) {
              o.x = GOAL_LEFT + r;
              o.vx = Math.abs(o.vx) * 0.3;
            } else if (o.x > GOAL_RIGHT - r) {
              o.x = GOAL_RIGHT - r;
              o.vx = -Math.abs(o.vx) * 0.3;
            }
          }
        }
      } else {
        // Invisible goal-line walls outside the goal mouth: reflect back into pitch
        if (o.y < PITCH_TOP + r) {
          o.y = PITCH_TOP + r;
          if (o.vy < 0) {
            o.vy = -o.vy;
            ballWallBouncedOrReflected();
          }
        } else if (o.y > PITCH_BOTTOM - r) {
          o.y = PITCH_BOTTOM - r;
          if (o.vy > 0) {
            o.vy = -o.vy;
            ballWallBouncedOrReflected();
          }
        }
      }
    }
  }

  function ballWallBouncedOrReflected() {
    ballWallOrPostBounced = true;
  }

  // Apply 25% speed loss (retaining 75% of speed) while preserving exact reflection direction
  if (ballWallOrPostBounced && ball && goal === 0) {
    ball.vx *= WALL_BOUNCE_RETENTION;
    ball.vy *= WALL_BOUNCE_RETENTION;
    highestImpulse = Math.max(highestImpulse, Math.hypot(ball.vx, ball.vy) * 0.6);
  }

  const isIntentionalPassContext =
    shotContext?.shotType === 'pass' || shotContext?.activeAbility === 'curved_pass';

  if (
    goal === 0 &&
    ball &&
    shotContext &&
    isIntentionalPassContext &&
    !shotContext.passDisabled &&
    !shotContext.extraShotAlreadyGranted &&
    shotContext.shooterTouchedBall &&
    shotContext.lastTouchTeam === shotContext.shotTeam
  ) {
    const ballSpeed = Math.hypot(ball.vx, ball.vy);
    const travelFromStart = Math.hypot(
      ball.x - shotContext.ballStartX,
      ball.y - shotContext.ballStartY
    );

    const curvedPassBonus = shotContext.activeAbility === 'curved_pass' ? 22 : 0;

    if (travelFromStart >= 20 && ballSpeed > 18) {
      let bestTm: Disk | null = null;
      let bestTmDist = Infinity;
      let closestOppDist = Infinity;

      for (let i = 0; i < disks.length - 1; i++) {
        const d = disks[i];
        if (d.ball) continue;
        const dist = Math.hypot(d.x - ball.x, d.y - ball.y);
        if (d.teamIndex === shotContext.shotTeam) {
          if (d.playerIndex !== shotContext.shooterPlayerId) {
            const originDist = Math.hypot(
              d.x - shotContext.ballStartX,
              d.y - shotContext.ballStartY
            );
            const snapThreshold = Math.min(
              PASS_CONTACT_RADIUS - 2 + curvedPassBonus,
              d.r + ball.r + 22 + curvedPassBonus
            );
            if (
              dist <= snapThreshold &&
              originDist <= PASS_MAX_DISTANCE &&
              dist < bestTmDist
            ) {
              bestTmDist = dist;
              bestTm = d;
            }
          }
        } else {
          if (dist < closestOppDist) {
            closestOppDist = dist;
          }
        }
      }

      if (bestTm && closestOppDist > bestTmDist + 4) {
        const attackDirY = bestTm.teamIndex === 0 ? -1 : 1;
        const dxContact = (ball.x - bestTm.x) * 0.65;
        const dyContact = (ball.y - bestTm.y) * 0.35 + attackDirY * 10;
        const lenContact = Math.hypot(dxContact, dyContact) || 1;
        const ux = dxContact / lenContact;
        const uy = dyContact / lenContact;
        const snapDist = bestTm.r + ball.r + 3.5;
        ball.x = Math.max(
          PITCH_LEFT + ball.r + 2,
          Math.min(PITCH_RIGHT - ball.r - 2, bestTm.x + ux * snapDist)
        );
        ball.y = Math.max(
          PITCH_TOP + ball.r + 2,
          Math.min(PITCH_BOTTOM - ball.r - 2, bestTm.y + uy * snapDist)
        );
        // Cushion the ball gently in front of the teammate instead of freezing at 0 velocity
        ball.vx = ux * 14;
        ball.vy = uy * 14;
        ball.vz = 0;
        ball.z = 0;
        ball.spin = 0;
        bestTm.vx *= 0.15;
        bestTm.vy *= 0.15;
        bestTm.facingAngle = Math.atan2(uy, ux);
        bestTm.animState = 'pass';
        bestTm.animTimer = 0.35;
        shotContext.shotType = 'pass';
        const shooterDisk = disks.find(
          (d) =>
            !d.ball &&
            d.teamIndex === shotContext.shotTeam &&
            d.playerIndex === shotContext.shooterPlayerId
        );
        if (shooterDisk) {
          shooterDisk.vx *= 0.15;
          shooterDisk.vy *= 0.15;
        }
        ballContactRoleId = bestTm.roleId ?? null;
        ballContactTeam = bestTm.teamIndex ?? null;
        ballContactPlayerIndex = bestTm.playerIndex ?? null;
      }
    }
  }

  return {
    goal,
    highestCollisionImpulse: highestImpulse,
    ballContactRoleId,
    ballContactTeam,
    ballContactPlayerIndex,
    postHit,
    keeperSave,
  };
}

/**
 * Checks whether the ball is right next to a sideline, endline wall, or pitch corner.
 */
export function isBallNearWallOrCorner(ball: Disk, margin = 20): boolean {
  if (!ball) return false;
  const r = ball.r || BALL_RADIUS;
  const nearLeft = ball.x <= PITCH_LEFT + r + margin;
  const nearRight = ball.x >= PITCH_RIGHT - r - margin;
  const inGoalMouth =
    ball.x > GOAL_LEFT + POST_RADIUS * 0.5 && ball.x < GOAL_RIGHT - POST_RADIUS * 0.5;
  const nearTop = !inGoalMouth && ball.y <= PITCH_TOP + r + margin;
  const nearBottom = !inGoalMouth && ball.y >= PITCH_BOTTOM - r - margin;
  return nearLeft || nearRight || nearTop || nearBottom;
}

/**
 * Gently nudges a ball that has been stuck near a corner or wall with very low speed
 * for 2-3 seconds toward the closest player on the pitch.
 */
export function nudgeStuckWallBall(disks: Disk[]): boolean {
  const ball = disks[disks.length - 1];
  if (!ball || !ball.ball) return false;
  if (!isBallNearWallOrCorner(ball, 24)) return false;

  const closest = findClosestPlayerToBall(disks);
  if (!closest) return false;

  const targetDisk = disks[closest.diskIndex];
  if (!targetDisk) return false;

  let dirX = targetDisk.x - ball.x;
  let dirY = targetDisk.y - ball.y;
  let dist = Math.hypot(dirX, dirY);

  // If the closest player is right against the ball pinning it to the wall,
  // angle the push slightly toward the pitch interior beside that player
  if (dist < targetDisk.r + ball.r + 8) {
    dirX = (CENTER_X - ball.x) * 0.65 + dirX * 0.35;
    dirY = (CENTER_Y - ball.y) * 0.65 + dirY * 0.35;
    dist = Math.hypot(dirX, dirY);
  }

  if (dist < 0.001) {
    dirX = CENTER_X - ball.x;
    dirY = CENTER_Y - ball.y;
    dist = Math.hypot(dirX, dirY) || 1;
  }

  let ux = dirX / dist;
  let uy = dirY / dist;

  // Ensure the nudge vector moves away from the wall/corner the ball is touching
  const r = ball.r || BALL_RADIUS;
  if (ball.x <= PITCH_LEFT + r + 16 && ux < 0.25) ux = 0.35;
  if (ball.x >= PITCH_RIGHT - r - 16 && ux > -0.25) ux = -0.35;
  if (ball.y <= PITCH_TOP + r + 16 && uy < 0.25) uy = 0.35;
  if (ball.y >= PITCH_BOTTOM - r - 16 && uy > -0.25) uy = -0.35;

  const norm = Math.hypot(ux, uy) || 1;
  ux /= norm;
  uy /= norm;

  const nudgeSpeed = 115;
  ball.x = Math.max(PITCH_LEFT + r + 3, Math.min(PITCH_RIGHT - r - 3, ball.x + ux * 6));
  ball.y = Math.max(PITCH_TOP + r + 3, Math.min(PITCH_BOTTOM - r - 3, ball.y + uy * 6));
  ball.vx = ux * nudgeSpeed;
  ball.vy = uy * nudgeSpeed;
  return true;
}

/**
 * Goalkeepers are now freely moving players without artificial auto-clearance.
 * Only delegates to wall/corner stuck ball nudge (`nudgeStuckWallBall`) if the ball is trapped at a wall.
 */
export function checkAndClearGoalkeeperStuckBall(
  disks: Disk[],
  currentTimer: number,
  dt: number,
  thresholdSeconds = 2.3
): { cleared: boolean; keeperTeam: number | null; nextTimer: number } {
  const ball = disks[disks.length - 1];
  if (!ball || !ball.ball) {
    return { cleared: false, keeperTeam: null, nextTimer: 0 };
  }

  const ballSpeed = Math.hypot(ball.vx, ball.vy);
  if (!isBallNearWallOrCorner(ball, 20) || ballSpeed >= 18) {
    return { cleared: false, keeperTeam: null, nextTimer: 0 };
  }

  const nextTimer = currentTimer + dt;
  if (nextTimer < thresholdSeconds) {
    return { cleared: false, keeperTeam: null, nextTimer };
  }

  const nudged = nudgeStuckWallBall(disks);
  return { cleared: nudged, keeperTeam: null, nextTimer: 0 };
}

export function areDisksMoving(disks: Disk[], minSpeedSq = MIN_VELOCITY_SQ): boolean {
  for (let i = 0; i < disks.length; i++) {
    const o = disks[i];
    if (o.vx * o.vx + o.vy * o.vy > minSpeedSq) return true;
  }
  return false;
}

export interface PassResult {
  isPass: boolean;
  receiverPlayerIndex?: number;
  receiverDiskIndex?: number;
  distance?: number;
  reason?:
    | 'success'
    | 'out_of_range'
    | 'intercepted_by_opponent'
    | 'no_ball'
    | 'not_captured'
    | 'wrong_touch_team'
    | 'shooter_not_in_radius'
    | 'wrong_angle'
    | 'out_of_bounds'
    | 'extra_shot_limit';
}

export function findClosestPlayerToBall(
  disks: Disk[],
  teamIndex?: number
): { diskIndex: number; playerIndex: number; teamIndex: number; distance: number } | null {
  const ball = disks[disks.length - 1];
  if (!ball || !ball.ball) return null;
  const teamSize = getTeamSizeFromDisks(disks);

  let minDist = Infinity;
  let bestDiskIdx = -1;
  let bestPlayerIdx = -1;
  let bestTeamIdx = -1;

  for (let i = 0; i < disks.length - 1; i++) {
    const d = disks[i];
    if (d.ball) continue;
    if (teamIndex !== undefined && d.teamIndex !== teamIndex) continue;

    const dist = Math.hypot(d.x - ball.x, d.y - ball.y);
    if (dist < minDist) {
      minDist = dist;
      bestDiskIdx = i;
      bestPlayerIdx = d.playerIndex ?? (i % teamSize);
      bestTeamIdx = d.teamIndex ?? 0;
    }
  }

  if (bestDiskIdx === -1) return null;
  return {
    diskIndex: bestDiskIdx,
    playerIndex: bestPlayerIdx,
    teamIndex: bestTeamIdx,
    distance: minDist,
  };
}

export function findClosestDefendersToBall(
  disks: Disk[],
  teamIndex: number,
  count = 2
): number[] {
  const ball = disks[disks.length - 1];
  if (!ball || !ball.ball) return [];

  const candidates: { diskIndex: number; dist: number }[] = [];
  for (let i = 0; i < disks.length - 1; i++) {
    const d = disks[i];
    if (d.ball || d.teamIndex !== teamIndex) continue;
    if (d.roleId === 1) continue;
    const dist = Math.hypot(d.x - ball.x, d.y - ball.y);
    candidates.push({ diskIndex: i, dist });
  }

  candidates.sort((a, b) => a.dist - b.dist);
  return candidates.slice(0, count).map((c) => c.diskIndex);
}

export function canPlayerControlBall(
  playerDisk: Disk,
  ballDisk: Disk,
  controlRadius = PASS_CONTACT_RADIUS
): boolean {
  if (!playerDisk || !ballDisk) return false;
  const dist = Math.hypot(playerDisk.x - ballDisk.x, playerDisk.y - ballDisk.y);
  const maxAllowedDist = Math.max(controlRadius, (playerDisk.r || PLAYER_RADIUS) * 3);
  return dist <= maxAllowedDist && dist <= controlRadius;
}

export type TurnMode = 'FREE_CHOICE' | 'PASS_RECEIVER_ONLY';

export function isPlayerSelectable(
  playerIndex: number,
  turnMode: TurnMode,
  passReceiverPlayerIndex: number | null,
  disks?: Disk[],
  activeTeam?: number
): boolean {
  if (turnMode === 'PASS_RECEIVER_ONLY') {
    if (passReceiverPlayerIndex === null || playerIndex !== passReceiverPlayerIndex) {
      return false;
    }
    if (disks && activeTeam !== undefined) {
      const teamSize = getTeamSizeFromDisks(disks);
      const receiverDisk = disks[activeTeam * teamSize + passReceiverPlayerIndex];
      const ball = disks[disks.length - 1];
      if (!receiverDisk || !ball || !canPlayerControlBall(receiverDisk, ball, PASS_CONTACT_RADIUS)) {
        return false;
      }
    }
    return true;
  }
  return true;
}

export function distancePointToSegment(
  px: number,
  py: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number
): number {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x0, py - y0);
  const t = Math.max(0, Math.min(1, ((px - x0) * dx + (py - y0) * dy) / lenSq));
  const projX = x0 + t * dx;
  const projY = y0 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

export function findValidPassTarget(
  disks: Disk[],
  activeTeam: number,
  shooterPlayerIndex: number,
  aimDirX: number,
  aimDirY: number,
  maxPassDistance = PASS_MAX_DISTANCE,
  interactionRadius = PASS_CONTACT_RADIUS
): { playerIndex: number; diskIndex: number; distance: number } | null {
  const ball = disks[disks.length - 1];
  const teamSize = getTeamSizeFromDisks(disks);
  const teamOffset = activeTeam === 1 ? teamSize : 0;
  const shooterDisk = disks[teamOffset + shooterPlayerIndex];
  if (!ball || !shooterDisk) return null;

  const shooterToBallDist = Math.hypot(shooterDisk.x - ball.x, shooterDisk.y - ball.y);
  let effectiveBallDirX = aimDirX;
  let effectiveBallDirY = aimDirY;

  if (shooterToBallDist > Math.max(interactionRadius, 62)) {
    if (shooterToBallDist > 180) {
      return null;
    }
    // Shooter is striking the ball from medium distance: use billiard impact direction
    const impact = predictBallImpactDirection(shooterDisk, ball, aimDirX, aimDirY, 0.78, false);
    if (!impact.willHitBall) {
      return null;
    }
    effectiveBallDirX = impact.ballDirX;
    effectiveBallDirY = impact.ballDirY;
  }

  let bestTargetPlayerIdx = -1;
  let bestTargetDiskIdx = -1;
  let bestScore = -Infinity;
  let bestDist = 0;

  for (let i = 0; i < teamSize; i++) {
    if (i === shooterPlayerIndex) continue;
    const diskIdx = teamOffset + i;
    const tm = disks[diskIdx];
    if (!tm) continue;

    const dx = tm.x - ball.x;
    const dy = tm.y - ball.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 24 || dist > maxPassDistance) continue;

    const dirX = dx / dist;
    const dirY = dy / dist;
    const cos = dirX * effectiveBallDirX + dirY * effectiveBallDirY;

    if (cos >= PASS_AIM_LOCK_COS) {
      // Check if an opponent directly blocks the pass corridor
      let blockedByOpponent = false;
      for (let j = 0; j < disks.length - 1; j++) {
        const opp = disks[j];
        if (!opp || opp.ball || opp.teamIndex === activeTeam) continue;
        const dStart = Math.hypot(opp.x - ball.x, opp.y - ball.y);
        const dEnd = Math.hypot(opp.x - tm.x, opp.y - tm.y);
        if (dStart < dist && dEnd < dist) {
          const perp = distancePointToSegment(opp.x, opp.y, ball.x, ball.y, tm.x, tm.y);
          if (perp < opp.r + ball.r - 2) {
            blockedByOpponent = true;
            break;
          }
        }
      }
      if (blockedByOpponent) continue;

      const score = cos * 100 - dist * 0.08;
      if (score > bestScore) {
        bestScore = score;
        bestTargetPlayerIdx = i;
        bestTargetDiskIdx = diskIdx;
        bestDist = dist;
      }
    }
  }

  if (bestTargetPlayerIdx === -1) return null;
  return {
    playerIndex: bestTargetPlayerIdx,
    diskIndex: bestTargetDiskIdx,
    distance: bestDist,
  };
}

/**
 * Evaluates whether a completed move resulted in a valid pass to a teammate.
 * Supports both simple 4-argument calls (disks, activeTeam, shooterPlayerIndex, maxPassDistance)
 * and full 8-argument calls with targetTeammateDiskIdx, ballEnteredCaptureZone, interactionRadius, and shotContext.
 */
export function checkPassSuccess(
  disks: Disk[],
  activeTeam: number,
  shooterPlayerIndex: number,
  arg4?: number | null,
  ballEnteredCaptureZone = false,
  maxPassDistance = PASS_MAX_DISTANCE,
  interactionRadius = PASS_CONTACT_RADIUS,
  shotContext?: ShotTrackingContext
): PassResult {
  const ball = disks[disks.length - 1];
  if (!ball || !ball.ball) {
    return { isPass: false, reason: 'no_ball' };
  }

  let targetTeammateDiskIdx: number | null = null;
  let effectiveMaxDist = maxPassDistance;

  // Support 4-argument overload: checkPassSuccess(disks, activeTeam, shooterPlayerIndex, PASS_MAX_DISTANCE)
  if (typeof arg4 === 'number' && arg4 > 30 && arguments.length <= 4) {
    effectiveMaxDist = arg4;
    targetTeammateDiskIdx = null;
  } else {
    targetTeammateDiskIdx = arg4 ?? null;
  }

  if (shotContext) {
    if (shotContext.passDisabled) {
      return { isPass: false, reason: 'not_captured' };
    }
    if (shotContext.extraShotAlreadyGranted) {
      return { isPass: false, reason: 'extra_shot_limit' };
    }
    if (shotContext.shotTeam !== activeTeam || shotContext.lastTouchTeam !== activeTeam) {
      return { isPass: false, reason: 'wrong_touch_team' };
    }
    if (!shotContext.shooterWasInInteractionRadius || !shotContext.shooterTouchedBall) {
      return { isPass: false, reason: 'shooter_not_in_radius' };
    }
  }

  const teamSize = getTeamSizeFromDisks(disks);
  const teamOffset = activeTeam === 1 ? teamSize : 0;
  const shooterDisk = disks[teamOffset + shooterPlayerIndex];

  let closestTeammateIdx = -1;
  let closestTeammateDiskIdx = -1;
  let minTeammateDist = Infinity;
  let minOpponentDist = Infinity;

  for (let i = 0; i < disks.length - 1; i++) {
    const d = disks[i];
    if (d.ball) continue;
    const dist = Math.hypot(d.x - ball.x, d.y - ball.y);

    if (d.teamIndex === activeTeam) {
      const pIdx = d.playerIndex ?? (i - teamOffset);
      if (pIdx === shooterPlayerIndex) continue;
      if (dist < minTeammateDist) {
        minTeammateDist = dist;
        closestTeammateIdx = pIdx;
        closestTeammateDiskIdx = i;
      }
    } else {
      if (dist < minOpponentDist) {
        minOpponentDist = dist;
      }
    }
  }

  if (closestTeammateIdx === -1 || minTeammateDist > interactionRadius) {
    return { isPass: false, reason: 'not_captured' };
  }

  if (minOpponentDist < minTeammateDist - 1.5) {
    return { isPass: false, reason: 'intercepted_by_opponent' };
  }

  const receiverDisk = disks[closestTeammateDiskIdx];
  const originX = shotContext ? shotContext.ballStartX : shooterDisk ? shooterDisk.x : ball.x;
  const originY = shotContext ? shotContext.ballStartY : shooterDisk ? shooterDisk.y : ball.y;
  const passTravelDist = Math.hypot(receiverDisk.x - originX, receiverDisk.y - originY);

  if (passTravelDist > effectiveMaxDist) {
    return { isPass: false, reason: 'out_of_range' };
  }

  void targetTeammateDiskIdx;
  void ballEnteredCaptureZone;

  return {
    isPass: true,
    receiverPlayerIndex: closestTeammateIdx,
    receiverDiskIndex: closestTeammateDiskIdx,
    distance: minTeammateDist,
    reason: 'success',
  };
}

export function stepDefenderClosing(
  defender: Disk,
  targetX: number,
  targetY: number,
  speedPxSec: number,
  dt: number
): void {
  const dx = targetX - defender.x;
  const dy = targetY - defender.y;
  const dist = Math.hypot(dx, dy);

  if (dist < 1.0) return;

  const moveDist = Math.min(dist, speedPxSec * dt);
  defender.x += (dx / dist) * moveDist;
  defender.y += (dy / dist) * moveDist;
  defender.facingAngle = Math.atan2(dy, dx);
  defender.animState = 'run';

  defender.x = Math.max(PITCH_LEFT + defender.r, Math.min(PITCH_RIGHT - defender.r, defender.x));
  defender.y = Math.max(PITCH_TOP + defender.r, Math.min(PITCH_BOTTOM - defender.r, defender.y));
}

export function checkDefenderInterception(defender: Disk, ball: Disk): boolean {
  if (!defender || !ball) return false;
  const dx = ball.x - defender.x;
  const dy = ball.y - defender.y;
  const dist = Math.hypot(dx, dy);
  return dist <= defender.r + ball.r + 2.0;
}

export function calculateTrajectoryForecast(
  startX: number,
  startY: number,
  vx: number,
  vy: number,
  radius = 10,
  maxPoints = 14,
  dt = 0.025,
  spin = 0,
  isBall = true
): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  let cx = startX;
  let cy = startY;
  let cvx = vx;
  let cvy = vy;
  let cSpin = spin;
  const retention = isBall ? WALL_BOUNCE_RETENTION : PLAYER_WALL_BOUNCE_RETENTION;
  void PITCH_WIDTH;

  for (let i = 0; i < maxPoints; i++) {
    if (isBall && cSpin && Math.abs(cSpin) > 0.04) {
      const bSpd = Math.hypot(cvx, cvy);
      if (bSpd > 38) {
        const perpX = -cvy / bSpd;
        const perpY = cvx / bSpd;
        const curveAccel = cSpin * 34 * dt;
        cvx += perpX * curveAccel;
        cvy += perpY * curveAccel;
        const newSpd = Math.hypot(cvx, cvy) || 1;
        cvx = (cvx / newSpd) * bSpd;
        cvy = (cvy / newSpd) * bSpd;
      }
      cSpin *= Math.exp(-1.85 * dt);
      if (Math.abs(cSpin) < 0.04) cSpin = 0;
    }

    cx += cvx * dt;
    cy += cvy * dt;
    cvx *= 0.96;
    cvy *= 0.96;

    if (cx < PITCH_LEFT + radius) {
      cx = PITCH_LEFT + radius;
      cvx = -cvx * retention;
      cvy *= retention;
    } else if (cx > PITCH_RIGHT - radius) {
      cx = PITCH_RIGHT - radius;
      cvx = -cvx * retention;
      cvy *= retention;
    }

    const inGoalMouth =
      isBall && cx > GOAL_LEFT + POST_RADIUS * 0.5 && cx < GOAL_RIGHT - POST_RADIUS * 0.5;
    if (!inGoalMouth) {
      if (cy < PITCH_TOP + radius) {
        cy = PITCH_TOP + radius;
        cvy = -cvy * retention;
        cvx *= retention;
      } else if (cy > PITCH_BOTTOM - radius) {
        cy = PITCH_BOTTOM - radius;
        cvy = -cvy * retention;
        cvx *= retention;
      }
    }

    points.push({ x: cx, y: cy });
    if (cvx * cvx + cvy * cvy < 40) break;
  }

  return points;
}

export interface BallImpactPrediction {
  willHitBall: boolean;
  impactPlayerX: number;
  impactPlayerY: number;
  ballDirX: number;
  ballDirY: number;
  ballTrajectory: { x: number; y: number }[];
}

export function predictBallImpactDirection(
  playerDisk: Disk,
  ballDisk: Disk,
  aimDirX: number,
  aimDirY: number,
  pullRatio: number,
  isDirectKickOrPass = false,
  directDirX?: number,
  directDirY?: number,
  spin = 0
): BallImpactPrediction {
  const estBallSpeed = Math.min(MAX_BALL_SPEED, 220 + pullRatio * 560);

  if (isDirectKickOrPass) {
    const bDx = directDirX ?? aimDirX;
    const bDy = directDirY ?? aimDirY;
    const len = Math.hypot(bDx, bDy) || 1;
    const ux = bDx / len;
    const uy = bDy / len;
    return {
      willHitBall: true,
      impactPlayerX: ballDisk.x - ux * (playerDisk.r + ballDisk.r),
      impactPlayerY: ballDisk.y - uy * (playerDisk.r + ballDisk.r),
      ballDirX: ux,
      ballDirY: uy,
      ballTrajectory: calculateTrajectoryForecast(
        ballDisk.x,
        ballDisk.y,
        ux * estBallSpeed,
        uy * estBallSpeed,
        ballDisk.r,
        14,
        0.028,
        spin
      ),
    };
  }

  const dx = ballDisk.x - playerDisk.x;
  const dy = ballDisk.y - playerDisk.y;
  const distToBall = Math.hypot(dx, dy);
  const combinedRadius = playerDisk.r + ballDisk.r;

  const proj = dx * aimDirX + dy * aimDirY;
  const perpDistSq = Math.max(0, distToBall * distToBall - proj * proj);
  const maxReachDist = 140 + pullRatio * 420;

  if (proj <= 0 || perpDistSq >= combinedRadius * combinedRadius) {
    return {
      willHitBall: false,
      impactPlayerX: playerDisk.x,
      impactPlayerY: playerDisk.y,
      ballDirX: aimDirX,
      ballDirY: aimDirY,
      ballTrajectory: [],
    };
  }

  const tImpact = Math.max(
    0,
    proj - Math.sqrt(Math.max(0, combinedRadius * combinedRadius - perpDistSq))
  );

  if (tImpact > maxReachDist) {
    return {
      willHitBall: false,
      impactPlayerX: playerDisk.x,
      impactPlayerY: playerDisk.y,
      ballDirX: aimDirX,
      ballDirY: aimDirY,
      ballTrajectory: [],
    };
  }

  const impactPlayerX = playerDisk.x + aimDirX * tImpact;
  const impactPlayerY = playerDisk.y + aimDirY * tImpact;
  const normX = ballDisk.x - impactPlayerX;
  const normY = ballDisk.y - impactPlayerY;
  const normLen = Math.hypot(normX, normY) || 1;
  const ballDirX = normX / normLen;
  const ballDirY = normY / normLen;

  // Estimate natural off-center Magnus spin if no explicit spin was passed
  const tangentX = -ballDirY;
  const tangentY = ballDirX;
  const offCenter = Math.max(-0.85, Math.min(0.85, aimDirX * tangentX + aimDirY * tangentY));
  const effectiveSpin =
    Math.abs(spin) > 0.01 ? spin : Math.abs(offCenter) > 0.05 ? offCenter * 3.4 : 0;

  return {
    willHitBall: true,
    impactPlayerX,
    impactPlayerY,
    ballDirX,
    ballDirY,
    ballTrajectory: calculateTrajectoryForecast(
      ballDisk.x,
      ballDisk.y,
      ballDirX * estBallSpeed,
      ballDirY * estBallSpeed,
      ballDisk.r,
      14,
      0.028,
      effectiveSpin
    ),
  };
}

export function calculateShotPower(
  pullDistance: number,
  roleId: number,
  diskY: number,
  teamIndex: number,
  activeAbility?: ActiveAbilityId | null
): number {
  const clampedPull = Math.min(pullDistance, MAX_PULL_DISTANCE);
  // +33% stronger shot impulse so full-pull shots from Forvet (#7/#9) & On Numara (#10) challenge the goalkeeper
  const baseImpulse = 146 + 945 * Math.pow(clampedPull / MAX_PULL_DISTANCE, 1.28);
  const role = ROLES.find((r) => r.id === roleId) || ROLES[4];

  let power = baseImpulse * role.powerMultiplier;

  if (role.finishingBonus) {
    const isAttackingHalf =
      teamIndex === 0 ? diskY < CENTER_Y : diskY > CENTER_Y;
    if (isAttackingHalf) {
      power *= 1.2;
    }
  }

  if (role.precisionBonus) {
    power *= 1.1;
  }

  if (activeAbility === 'super_shot') {
    power *= 1.38;
  } else if (activeAbility === 'curved_pass') {
    power *= 1.12;
  }

  return power;
}

/**
 * Evaluates a playable penalty attempt given target zone (0..4), shot power ratio (0..1),
 * shooter team rating, and goalkeeper team rating.
 */
export function resolvePlayablePenaltyAttempt(
  zoneIndex: number,
  powerRatio: number,
  shooterTeamRating = 82,
  keeperTeamRating = 80,
  randomRoll = Math.random(),
  keeperDiveZoneOverride?: number
): {
  scored: boolean;
  keeperDiveZone: number;
  outcomeReason: 'goal' | 'saved' | 'overbar';
} {
  const clampedPower = Math.max(0.15, Math.min(1.0, powerRatio));
  const keeperDiveZone =
    keeperDiveZoneOverride !== undefined
      ? keeperDiveZoneOverride
      : Math.floor(Math.random() * 5);

  // Overpowered shots (> 0.94) have a chance to hit the crossbar/sky unless team rating is high
  const ratingAccuracyBonus = (shooterTeamRating - 75) * 0.004;
  if (clampedPower > 0.94 && randomRoll > 0.78 + ratingAccuracyBonus) {
    return {
      scored: false,
      keeperDiveZone,
      outcomeReason: 'overbar',
    };
  }

  const sameZone = keeperDiveZone === zoneIndex;
  const adjacentZone = Math.abs(keeperDiveZone - zoneIndex) === 1;
  const keeperSkill = (keeperTeamRating - shooterTeamRating) * 0.006;

  // High power makes even a guessed corner harder to stop; low power makes adjacent dives saveable
  let saveProb = 0.08;
  if (sameZone) {
    saveProb = Math.max(0.28, Math.min(0.88, 0.78 - (clampedPower - 0.5) * 0.38 + keeperSkill));
  } else if (adjacentZone) {
    saveProb = Math.max(0.05, Math.min(0.45, 0.26 - (clampedPower - 0.5) * 0.30 + keeperSkill));
  }

  if (randomRoll < saveProb) {
    return {
      scored: false,
      keeperDiveZone,
      outcomeReason: 'saved',
    };
  }

  return {
    scored: true,
    keeperDiveZone,
    outcomeReason: 'goal',
  };
}

export function formatTimeMMSS(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

export function formatFootballMatchMinute(
  remainingSeconds: number,
  totalSeconds = MATCH_DURATION_SECONDS,
  isExtraTime = false
): string {
  if (isExtraTime) {
    return 'Uzatma (Altın Gol)';
  }
  const elapsed = Math.max(0, totalSeconds - remainingSeconds);
  const minute = Math.min(90, Math.ceil((elapsed / totalSeconds) * 90));
  if (minute >= 90 && remainingSeconds <= 0) {
    return "90'+";
  }
  return `${Math.max(1, minute)}'`;
}

export function checkMatchEnd(
  remainingSeconds: number,
  scoreA: number,
  scoreB: number,
  isKnockout: boolean,
  isExtraTime: boolean
): { finished: boolean; startExtraTime: boolean; startPenalties: boolean } {
  if (remainingSeconds > 0) {
    return { finished: false, startExtraTime: false, startPenalties: false };
  }

  const isTied = scoreA === scoreB;

  if (!isKnockout) {
    return { finished: true, startExtraTime: false, startPenalties: false };
  }

  if (!isTied) {
    return { finished: true, startExtraTime: false, startPenalties: false };
  }

  if (!isExtraTime) {
    return { finished: false, startExtraTime: true, startPenalties: false };
  } else {
    return { finished: false, startExtraTime: false, startPenalties: true };
  }
}

export function checkTurnTimeout(
  turnTimer: number,
  phase: string
): boolean {
  if (phase !== 'aim' && phase !== 'bot_thinking' && phase !== 'bot_aiming') {
    return false;
  }
  return turnTimer <= 0;
}

export function simulatePenaltyShootout(teamARating = 80, teamBRating = 80): [number, number] {
  let scoreA = 0;
  let scoreB = 0;
  const probA = Math.min(0.85, Math.max(0.55, 0.72 + (teamARating - teamBRating) * 0.005));
  const probB = Math.min(0.85, Math.max(0.55, 0.72 + (teamBRating - teamARating) * 0.005));

  for (let round = 0; round < 5; round++) {
    if (Math.random() < probA) scoreA++;
    const remA = 4 - round;
    const remB = 5 - round;
    if (scoreA > scoreB + remB || scoreB > scoreA + remA) break;

    if (Math.random() < probB) scoreB++;
    const remAfterB = 4 - round;
    if (scoreA > scoreB + remAfterB || scoreB > scoreA + remAfterB) break;
  }

  let suddenDeathSafety = 0;
  while (scoreA === scoreB && suddenDeathSafety < 25) {
    suddenDeathSafety++;
    const goalA = Math.random() < probA;
    const goalB = Math.random() < probB;
    if (goalA !== goalB) {
      if (goalA) scoreA++;
      else scoreB++;
    } else if (suddenDeathSafety === 25) {
      if (teamARating >= teamBRating) scoreA++;
      else scoreB++;
    }
  }

  return [scoreA, scoreB];
}
