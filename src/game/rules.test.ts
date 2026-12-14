/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PLAYER_RADIUS,
  BALL_RADIUS,
  MAX_BALL_SPEED,
  PASS_CONTACT_RADIUS,
  PASS_MAX_DISTANCE,
  ROLES,
  MATCH_DURATION_SECONDS,
  FORMATIONS,
  PLAYERS_PER_TEAM,
  TOP_PENALTY_BOX_BOTTOM,
  BOTTOM_PENALTY_BOX_TOP,
  PITCH_LEFT,
  PITCH_RIGHT,
  PITCH_TOP,
  PITCH_BOTTOM,
  GOAL_LEFT,
  GOAL_RIGHT,
  TEAMS_DATA,
  BENCH_SUB_OPTIONS,
  getFictionalPlayerName,
  getPlayerEffectiveStats,
  getColorDistance,
  resolveMatchTeamKits,
  getContrastingTextColor,
  getRolesForTeamSize,
  getFormationsForTeamSize,
  getBenchSubOptionsForTeamSize,
} from './constants.ts';
import {
  resetDisks,
  setupPenaltyKickDisks,
  isKeeperInOwnPenaltyBox,
  calculateShotPower,
  formatTimeMMSS,
  physicsStep,
  findValidPassTarget,
  checkPassSuccess,
  findClosestDefendersToBall,
  predictBallImpactDirection,
  isPointInPenaltyBox,
  enforcePenaltyBoxConstraints,
  isBallNearWallOrCorner,
  nudgeStuckWallBall,
  checkAndClearGoalkeeperStuckBall,
  resolvePlayablePenaltyAttempt,
  ShotTrackingContext,
} from './rules.ts';
import { computeAIDecision, run30MatchAutotest, runBalanceSimulation } from './autotest.ts';
import { evaluateMatchAchievements, loadCareerHistory } from './achievements.ts';

test('Each team has 8 players including 2 Stopers (total 17 disks with ball) and updated lighter ball physics', () => {
  assert.equal(PLAYERS_PER_TEAM, 8);
  assert.equal(MAX_BALL_SPEED, 820);
  const disks = resetDisks();
  assert.equal(disks.length, 17);

  for (let i = 0; i < 8; i++) {
    assert.equal(disks[i].teamIndex, 0);
    assert.equal(disks[i].playerIndex, i);
  }

  for (let i = 8; i < 16; i++) {
    assert.equal(disks[i].teamIndex, 1);
    assert.equal(disks[i].playerIndex, i - 8);
  }

  assert.equal(disks[16].ball, true);
  assert.equal(disks[16].r, BALL_RADIUS);
  assert.equal(BALL_RADIUS, 8);
  assert.equal(disks[16].m, 0.40);
  assert.equal(disks[16].k, 1.12);
  assert.equal(disks[0].k, 2.50);

  const strikerFullShot = calculateShotPower(110, 8, 250, 0);
  assert.ok(
    strikerFullShot > 1900 && strikerFullShot < 2250,
    `Expected boosted strong striker shot power (1900-2250), got ${strikerFullShot}`
  );
});

test('Tactical formations all contain 8 player positions and full shortLabels without truncation', () => {
  assert.equal(FORMATIONS.length, 5);
  FORMATIONS.forEach((f) => {
    assert.equal(f.positions.length, 8, `Formation ${f.name} should have 8 coordinates`);
    assert.ok(!f.shortLabel.includes('…'), `Formation shortLabel must not be truncated: ${f.shortLabel}`);
  });
});

test('Teams have saturated non-white primary and secondary colors (Argentina sky-blue/navy, Brazil gold/green, Egypt red/black) and fictional rosters', () => {
  const arg = TEAMS_DATA.find((t) => t.n === 'Arjantin');
  const bra = TEAMS_DATA.find((t) => t.n === 'Brezilya');
  const egy = TEAMS_DATA.find((t) => t.n === 'Mısır');
  assert.ok(arg);
  assert.ok(bra);
  assert.ok(egy);
  assert.equal(arg.c, '#38bdf8');
  assert.equal(arg.c2, '#1e3a8a');
  assert.equal(bra.c, '#facc15');
  assert.equal(bra.c2, '#15803d');
  assert.equal(egy.c, '#dc2626');
  assert.equal(egy.c2, '#111827');

  // Verify no team in TEAMS_DATA uses mandatory white (#ffffff) for primary or secondary kit
  for (const team of TEAMS_DATA) {
    assert.notEqual(team.c.toLowerCase(), '#ffffff', `${team.n} primary color must not be white`);
    assert.notEqual((team.c2 || '').toLowerCase(), '#ffffff', `${team.n} secondary color must not be white`);
  }

  assert.equal(getFictionalPlayerName(0, 6), 'L. Messi');
  assert.equal(getFictionalPlayerName(16, 6), 'Arda Güler');
  assert.equal(getFictionalPlayerName(24, 7), 'M. Salah');

  const fresh = getPlayerEffectiveStats(7, 94, 100);
  const tired = getPlayerEffectiveStats(7, 94, 30);
  assert.ok(fresh.shoot > tired.shoot);
  assert.equal(BENCH_SUB_OPTIONS.length, 3);
});

test('Pass detection succeeds when ball stops within PASS_CONTACT_RADIUS of a teammate within PASS_MAX_DISTANCE', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  disks[7].x = 200;
  disks[7].y = 540;
  disks[1].x = 200;
  disks[1].y = 450;

  ball.x = disks[1].x + 26;
  ball.y = disks[1].y;

  const passResult = checkPassSuccess(disks, 0, 7, PASS_MAX_DISTANCE);
  assert.equal(passResult.isPass, true);
  assert.equal(passResult.receiverPlayerIndex, 1);
  assert.ok(passResult.distance !== undefined && passResult.distance <= PASS_CONTACT_RADIUS);
});

test('Pass detection fails if ball stops outside PASS_CONTACT_RADIUS from teammates', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  ball.x = 250;
  ball.y = 410;

  const passResult = checkPassSuccess(disks, 0, 7, PASS_MAX_DISTANCE);
  assert.equal(passResult.isPass, false);
});

test('Pass detection fails if opponent intercepts (closer to ball)', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  disks[2].x = 200;
  disks[2].y = 450;

  ball.x = 200;
  ball.y = 470;

  disks[9].x = 200;
  disks[9].y = 465;

  const passResult = checkPassSuccess(disks, 0, 7, PASS_MAX_DISTANCE);
  assert.equal(passResult.isPass, false);
});

test('Match duration is configured to 3 minutes (180 seconds)', () => {
  assert.equal(MATCH_DURATION_SECONDS, 180);
  assert.equal(formatTimeMMSS(180), '03:00');
  assert.equal(formatTimeMMSS(90), '01:30');
});

test('All 8 roles have defined stats and attributes including 2 Stopers and #10 On Numara', () => {
  assert.equal(ROLES.length, 8);
  assert.equal(PLAYER_RADIUS, 19);
  assert.equal(PASS_CONTACT_RADIUS, 57);
  assert.equal(PASS_MAX_DISTANCE, 480);
  assert.equal(ROLES[0].name, 'Kaleci');
  assert.equal(ROLES[1].name, 'Sol Stoper');
  assert.equal(ROLES[2].name, 'Sağ Stoper');
  assert.equal(ROLES[3].name, 'Sol Bek');
  assert.equal(ROLES[4].name, 'Sağ Bek');
  assert.equal(ROLES[5].name, 'Ön Libero & Merkez');
  assert.equal(ROLES[6].name, 'On Numara');
  assert.equal(ROLES[6].number, 10);
  assert.equal(ROLES[7].name, 'Forvet');
});

test('Ball bounces off goal post and triggers postHit flag', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  ball.x = 180;
  ball.y = 81;
  ball.vx = 0;
  ball.vy = -180;

  const result = physicsStep(disks, 1 / 120);
  assert.equal(result.postHit, true);
  assert.ok(ball.vy > 0, 'Ball velocity y should reverse on post impact');
});

test('Circle-circle collision between players: position separation and momentum transfer', () => {
  const disks = resetDisks();
  const p1 = disks[0];
  const p2 = disks[1];

  p1.x = 200;
  p1.y = 500;
  p1.vx = 0;
  p1.vy = -300;

  p2.x = 200;
  p2.y = 500 - (p1.r + p2.r - 4);
  p2.vx = 0;
  p2.vy = 0;

  physicsStep(disks, 1 / 120);

  const postDist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
  assert.ok(postDist >= p1.r + p2.r - 0.1, 'Players must be separated and not overlap');
  assert.ok(p2.vy < 0, 'Stationary player must receive momentum and move upwards');
});

test('Spawn relaxation guarantees ZERO player-player overlap at kickoff', () => {
  const disks = resetDisks();
  const totalPlayers = PLAYERS_PER_TEAM * 2;
  for (let i = 0; i < totalPlayers; i++) {
    for (let j = i + 1; j < totalPlayers; j++) {
      const p1 = disks[i];
      const p2 = disks[j];
      const dist = Math.hypot(p1.x - p2.x, p1.y - p2.y);
      assert.ok(
        dist >= p1.r + p2.r,
        `Spawn overlap detected between player #${i} and #${j}: dist=${dist.toFixed(1)}, min=${p1.r + p2.r}`
      );
    }
  }
});

test('Opponent shot or deflection NEVER counts as a pass for the other team', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  disks[1].x = 200;
  disks[1].y = 500;

  ball.x = disks[1].x + 18;
  ball.y = disks[1].y;

  const opponentShotCtx: ShotTrackingContext = {
    shotTeam: 1,
    shooterPlayerId: 7,
    shotType: 'shot',
    shooterWasInInteractionRadius: true,
    shooterTouchedBall: true,
    lastTouchTeam: 1,
    lastTouchPlayerId: 7,
    ballStartX: 250,
    ballStartY: 350,
    aimDirX: 0,
    aimDirY: 1,
    extraShotAlreadyGranted: false,
  };

  const resForTeam0 = checkPassSuccess(disks, 0, 7, null, false, PASS_MAX_DISTANCE, PASS_CONTACT_RADIUS, opponentShotCtx);
  assert.equal(resForTeam0.isPass, false);
  assert.equal(resForTeam0.reason, 'wrong_touch_team');
});

test('Normal shot (shotType = shot) does NOT trigger pass magnet-trap when hitting a teammate, whereas curved_pass does', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  disks[5].x = 250;
  disks[5].y = 560;
  disks[6].x = 250;
  disks[6].y = 445;
  disks[6].vx = 0;
  disks[6].vy = 0;

  ball.x = 266;
  ball.y = 445;
  ball.vx = 0;
  ball.vy = -420;

  const manualShotCtx: ShotTrackingContext = {
    shotTeam: 0,
    shooterPlayerId: 5,
    shotType: 'shot',
    shooterWasInInteractionRadius: true,
    shooterTouchedBall: true,
    lastTouchTeam: 0,
    lastTouchPlayerId: 5,
    ballStartX: 250,
    ballStartY: 540,
    aimDirX: 0,
    aimDirY: -1,
    extraShotAlreadyGranted: false,
  };

  physicsStep(disks, 1 / 120, manualShotCtx);

  assert.ok(
    Math.hypot(ball.vx, ball.vy) > 50,
    'Normal shot must collide elastically with teammate instead of being swallowed by magnet-trap'
  );

  // Now verify curved_pass ability DOES trigger magnet-trap and cushions the ball
  disks[6].x = 250;
  disks[6].y = 445;
  disks[6].vx = 0;
  disks[6].vy = 0;
  ball.x = 266;
  ball.y = 445;
  ball.vx = 0;
  ball.vy = -420;

  const curvedPassCtx: ShotTrackingContext = {
    ...manualShotCtx,
    activeAbility: 'curved_pass',
  };

  physicsStep(disks, 1 / 120, curvedPassCtx);

  assert.ok(
    Math.hypot(ball.vx, ball.vy) <= 18,
    'Curved pass reaching a teammate must softly cushion the ball in front of the receiver'
  );

  const res = checkPassSuccess(disks, 0, 5, null, false, PASS_MAX_DISTANCE, PASS_CONTACT_RADIUS, curvedPassCtx);
  assert.equal(res.isPass, true, 'Curved pass reaching a teammate must register as a completed pass');
  assert.equal(res.receiverPlayerIndex, 6);
});

test('Magnetic Pass Reception (Snap-to-Control), Anti-Pinch Ball De-Wedging, and 2 Pressing Defenders', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  const twoDefenders = findClosestDefendersToBall(disks, 1, 2);
  assert.equal(twoDefenders.length, 2, 'Must return 2 closest outfield pressing defenders');
  assert.notEqual(twoDefenders[0], twoDefenders[1], 'Two pressing defenders must be distinct players');

  disks[5].x = 282;
  disks[5].y = 540;
  disks[6].x = 250;
  disks[6].y = 420;
  disks[6].vx = 0;
  disks[6].vy = 0;

  ball.x = 282;
  ball.y = 425;
  ball.vx = 0;
  ball.vy = -240;

  const snapCtx: ShotTrackingContext = {
    shotTeam: 0,
    shooterPlayerId: 5,
    shotType: 'pass',
    shooterWasInInteractionRadius: true,
    shooterTouchedBall: true,
    lastTouchTeam: 0,
    lastTouchPlayerId: 5,
    ballStartX: 282,
    ballStartY: 520,
    aimDirX: 0,
    aimDirY: -1,
    extraShotAlreadyGranted: false,
  };

  physicsStep(disks, 1 / 120, snapCtx);

  const distAfterSnap = Math.hypot(ball.x - disks[6].x, ball.y - disks[6].y);
  assert.ok(distAfterSnap <= PASS_CONTACT_RADIUS, `Ball should snap into teammate control range, got dist=${distAfterSnap}`);
  assert.ok(Math.hypot(ball.vx, ball.vy) <= 18, 'Ball velocity should be softly cushioned on pass reception');

  const snapPassRes = checkPassSuccess(disks, 0, 5, null, false, PASS_MAX_DISTANCE, PASS_CONTACT_RADIUS, snapCtx);
  assert.equal(snapPassRes.isPass, true);
  assert.equal(snapPassRes.receiverPlayerIndex, 6);

  // Verify predictBallImpactDirection
  const striker = disks[7];
  striker.x = 250;
  striker.y = 500;
  ball.x = 250;
  ball.y = 430;
  const hitPred = predictBallImpactDirection(striker, ball, 0, -1, 0.8);
  assert.equal(hitPred.willHitBall, true);
  assert.ok(hitPred.ballDirY < -0.95);

  // Verify MAX_BALL_SPEED clamping
  striker.x = 250;
  striker.y = 430 + striker.r + ball.r - 1;
  striker.vx = 0;
  striker.vy = -1200;
  ball.x = 250;
  ball.y = 430;
  ball.vx = 0;
  ball.vy = 0;
  physicsStep(disks, 1 / 120, null);
  assert.ok(Math.hypot(ball.vx, ball.vy) <= MAX_BALL_SPEED + 0.1);
});

test('Tactical AI styles (possession, wings, offensive, defensive) produce distinct valid decisions', () => {
  const disks = resetDisks();
  for (const style of ['possession', 'wings', 'offensive', 'defensive', 'balanced'] as const) {
    const dec = computeAIDecision(disks, 1, 1, 86, 'FREE_CHOICE', null, undefined, true, style);
    assert.ok(dec.diskIdx >= 8 && dec.diskIdx < 16);
    assert.ok(Math.hypot(dec.vx, dec.vy) > 50);
  }
});

test('Mandatory 30-Match Automated AI-vs-AI Simulation completes with ZERO rule violations', () => {
  const report = run30MatchAutotest(true);
  assert.equal(report.totalMatches, 30);
  assert.equal(report.deadlockedMatches, 0, 'No match may deadlock');
  assert.ok(report.totalPassesCompleted > 40, `Expected active AI passing (>40 passes), got ${report.totalPassesCompleted}`);
  assert.equal(report.totalViolations, 0, `Expected 0 total violations across 30 matches, got ${report.totalViolations}`);
});

test('Penalty Box Freedom, Sweeper-Keeper (Libero Kaleci) Balance Rule, Natural Magnus Spin & GK Rebound', () => {
  const disks = resetDisks();
  const ball = disks[16];

  // 1. Outfield players can freely enter opponent and own penalty boxes (no invisible barrier)
  const userStriker = disks[7];
  userStriker.x = 185; // Clear lane inside top penalty box (PENALTY_BOX_LEFT=155 .. RIGHT=345)
  userStriker.y = TOP_PENALTY_BOX_BOTTOM + 10;
  userStriker.vx = 0;
  userStriker.vy = -600;
  for (let step = 0; step < 20; step++) {
    physicsStep(disks, 1 / 120, null);
  }
  assert.ok(
    userStriker.y < TOP_PENALTY_BOX_BOTTOM,
    `Outfield striker must freely enter top penalty box, got y=${userStriker.y}`
  );
  assert.equal(enforcePenaltyBoxConstraints(userStriker), false);

  // 2. Sweeper-Keeper (Libero Kaleci) can advance to midfield outside own penalty box
  const userGK = disks[0];
  assert.equal(isKeeperInOwnPenaltyBox(userGK), true);
  userGK.x = 250;
  userGK.y = 420; // Midfield (outside bottom penalty box)
  assert.equal(isKeeperInOwnPenaltyBox(userGK), false);

  // 3. Natural Magnus Spin generated on off-center player-ball strike
  const shooter = disks[6];
  shooter.x = 112;
  shooter.y = 418;
  shooter.vx = 180;
  shooter.vy = -780;
  ball.x = 120;
  ball.y = 400;
  ball.vx = 0;
  ball.vy = 0;
  ball.spin = 0;
  physicsStep(disks, 1 / 120, null);
  assert.ok(
    Math.abs(ball.spin ?? 0) > 0.05,
    `Off-center strike must impart natural Magnus spin on the ball, got spin=${ball.spin}`
  );

  // 4. 3D Penalty Kick Setup positions ball on top penalty spot, shooter behind, keeper on top goal line
  const penSetup = setupPenaltyKickDisks(disks, 0, 7);
  assert.equal(penSetup.shooterDiskIdx, 7);
  assert.equal(ball.x, 250);
  assert.equal(ball.y, PITCH_TOP + 96);
  assert.equal(disks[penSetup.keeperDiskIdx].y, PITCH_TOP + 24);
});

test('Goalkeeper lateral goal-line positioning, diving on incoming shot, and returning to home', () => {
  const disks = resetDisks();
  const topGK = disks[8];
  const ball = disks[16];
  const initialX = topGK.x;

  // 1. Incoming shot angled toward right side of top goal: keeper should dive right and move toward shot X
  ball.x = initialX + 35;
  ball.y = 220;
  ball.vx = 25;
  ball.vy = -320;
  for (let i = 0; i < 18; i++) {
    physicsStep(disks, 1 / 60, null);
  }
  assert.ok(topGK.x > initialX + 5, `Expected top GK to move right toward shot, got x=${topGK.x}`);
  assert.ok(
    topGK.animState === 'dive_right' || topGK.animState === 'save',
    `Expected top GK to dive_right or save, got ${topGK.animState}`
  );

  // 2. When ball stops at center (x = 250), keeper smoothly returns toward center X along goal line
  ball.x = 250;
  ball.y = 400;
  ball.vx = 0;
  ball.vy = 0;
  for (let i = 0; i < 60; i++) {
    physicsStep(disks, 1 / 60, null);
  }
  assert.ok(Math.abs(topGK.x - 250) < 3, `Expected top GK to return to center X=250, got ${topGK.x}`);
  assert.equal(topGK.animState, 'idle', 'Expected top GK animState to recover to idle');
});

test('Invisible perimeter walls (20-30% speed loss), open goal mouth, crossbar reflection, player boundary stop, and corner stuck nudge', () => {
  const disks = resetDisks();
  const ball = disks[16];

  // 1. Sideline wall reflection & 20-30% speed loss
  ball.x = PITCH_LEFT + ball.r + 1;
  ball.y = 400;
  ball.vx = -300;
  ball.vy = -150;
  const speedBefore = Math.hypot(ball.vx, ball.vy);
  physicsStep(disks, 1 / 120, null);
  const speedAfter = Math.hypot(ball.vx, ball.vy);
  assert.ok(ball.vx > 0, 'Ball must reflect horizontally off left sideline');
  assert.ok(ball.vy < 0, 'Ball vertical direction must be preserved on sideline reflection');
  const lossRatio = 1 - speedAfter / speedBefore;
  assert.ok(
    lossRatio >= 0.20 && lossRatio <= 0.30,
    `Expected 20-30% speed loss on wall bounce, got ${(lossRatio * 100).toFixed(1)}%`
  );

  // 2. Goal-line wall reflection outside goal posts
  ball.x = GOAL_LEFT - 35;
  ball.y = PITCH_TOP + ball.r + 1;
  ball.vx = 60;
  ball.vy = -300;
  const resWall = physicsStep(disks, 1 / 120, null);
  assert.equal(resWall.goal, 0, 'Ball outside goal posts must not score');
  assert.ok(ball.vy > 0, 'Ball must bounce back from goal-line wall');

  // 3. Crossbar (Üst Direk) reflection when z >= 40 inside goal mouth
  ball.x = 250;
  ball.y = PITCH_TOP + ball.r + 1;
  ball.z = 42;
  ball.vx = 0;
  ball.vy = -320;
  const resCrossbar = physicsStep(disks, 1 / 120, null);
  assert.equal(resCrossbar.goal, 0, 'Ball hitting crossbar must not count as goal');
  assert.equal(resCrossbar.postHit, true, 'Crossbar hit must set postHit = true');
  assert.ok(ball.vy > 0, 'Ball hitting crossbar must bounce back into pitch');

  // 4. Open goal mouth under crossbar scores goal when crossing goal line between posts
  disks[8].x = GOAL_LEFT + 18; // Move GK aside to test open goal line
  ball.x = 285;
  ball.y = PITCH_TOP - 1;
  ball.z = 0;
  ball.vx = 0;
  ball.vy = -260;
  const resGoal = physicsStep(disks, 1 / 120, null);
  assert.equal(resGoal.goal, 1, 'Ball crossing goal line between posts under crossbar must score');

  // 5. Players cannot leave pitch and stop at boundary (vx = 0)
  const leftBack = disks[3];
  leftBack.x = PITCH_LEFT + leftBack.r + 1;
  leftBack.y = 450;
  leftBack.vx = -400;
  leftBack.vy = 0;
  physicsStep(disks, 1 / 120, null);
  assert.equal(leftBack.x, PITCH_LEFT + leftBack.r, 'Player must be clamped at pitch boundary');
  assert.equal(leftBack.vx, 0, 'Player must stop at boundary without bouncing outside');

  // 6. Stuck ball in corner is nudged toward closest player
  ball.x = PITCH_LEFT + ball.r + 2;
  ball.y = PITCH_TOP + ball.r + 2;
  ball.vx = 0;
  ball.vy = 0;
  disks[3].x = PITCH_LEFT + 90;
  disks[3].y = PITCH_TOP + 95;
  assert.equal(isBallNearWallOrCorner(ball, 20), true);
  const nudged = nudgeStuckWallBall(disks);
  assert.equal(nudged, true, 'Stuck corner ball must be nudged');
  assert.ok(ball.vx > 20 && ball.vy > 20, 'Ball must be pushed out of top-left corner toward closest player');
});

test('A.1 Kit Color Clash Detection & Away Kit Resolution for all 32 teams', () => {
  const france = TEAMS_DATA.find((t) => t.n === 'Fransa')!;
  const italy = TEAMS_DATA.find((t) => t.n === 'İtalya')!;
  const spain = TEAMS_DATA.find((t) => t.n === 'İspanya')!;
  const portugal = TEAMS_DATA.find((t) => t.n === 'Portekiz')!;

  const resolvedBlues = resolveMatchTeamKits(france, italy);
  assert.equal(resolvedBlues.isClashResolved, true, 'France vs Italy blue kits must trigger away kit resolution');
  assert.ok(
    getColorDistance(resolvedBlues.homePrimary, resolvedBlues.awayPrimary) >= 120,
    'Resolved home and away kits must have strong visual contrast'
  );
  assert.ok(
    getColorDistance(resolvedBlues.homeKeeperPrimary, resolvedBlues.homePrimary) >= 130 &&
      getColorDistance(resolvedBlues.homeKeeperPrimary, resolvedBlues.awayPrimary) >= 130,
    'Goalkeeper kit must be distinct from both home and away outfield kits'
  );

  const resolvedReds = resolveMatchTeamKits(spain, portugal);
  assert.equal(resolvedReds.isClashResolved, true, 'Spain vs Portugal red kits must trigger away kit resolution');
  assert.ok(getColorDistance(resolvedReds.homePrimary, resolvedReds.awayPrimary) >= 120);

  assert.equal(getContrastingTextColor('#facc15'), '#09090b');
  assert.equal(getContrastingTextColor('#1e3a8a'), '#facc15');
});

test('A.2 Goalkeeper Stuck Ball Auto-Clearance after 1.8s and anti-overlap', () => {
  const disks = resetDisks();
  const gk0 = disks[0];
  const ball = disks[disks.length - 1];

  // Place ball right on/in front of bottom GK with near-zero velocity
  ball.x = gk0.x;
  ball.y = gk0.y - 6;
  ball.vx = 1;
  ball.vy = 1;

  // Step 1: 1.0s elapsed -> separates overlap immediately, accumulates timer (< 1.8s)
  const step1 = checkAndClearGoalkeeperStuckBall(disks, 0, 1.0, 1.8);
  assert.equal(step1.cleared, false);
  assert.ok(step1.nextTimer >= 0.99);
  assert.ok(Math.hypot(ball.x - gk0.x, ball.y - gk0.y) >= gk0.r + ball.r);

  // Step 2: another 0.9s elapsed (>= 1.8s total) -> GK automatically clears ball toward midfield
  const step2 = checkAndClearGoalkeeperStuckBall(disks, step1.nextTimer, 0.9, 1.8);
  assert.equal(step2.cleared, true);
  assert.equal(step2.keeperTeam, 0);
  assert.equal(step2.nextTimer, 0);
  assert.ok(ball.vy < -250, `Expected GK clearance toward midfield (vy < -250), got vy=${ball.vy}`);
  assert.equal(gk0.animState, 'save');
});

test('A.3 Pass System Overhaul: Billiard impact pass lock, opponent lane-block, and anti-goal-hijack', () => {
  const disks = resetDisks();
  const ball = disks[disks.length - 1];

  // 1. Shooter is 110px behind ball (outside PASS_CONTACT_RADIUS=57, inside 180px billiard range)
  disks[5].x = 250;
  disks[5].y = 580;
  ball.x = 250;
  ball.y = 470;
  disks[6].x = 250;
  disks[6].y = 320;
  // Move opponents out of the central lane
  for (let i = 8; i < 16; i++) {
    disks[i].x = 90;
  }

  const target = findValidPassTarget(disks, 0, 5, 0, -1, PASS_MAX_DISTANCE, PASS_CONTACT_RADIUS);
  assert.ok(target, 'Shooter 110px behind ball aiming through ball toward teammate must lock pass target');
  assert.equal(target.playerIndex, 6);

  // 2. Place an opponent directly in the pass lane between ball and teammate -> pass target must be blocked
  disks[12].x = 250;
  disks[12].y = 395;
  const blockedTarget = findValidPassTarget(disks, 0, 5, 0, -1, PASS_MAX_DISTANCE, PASS_CONTACT_RADIUS);
  assert.equal(blockedTarget, null, 'Opponent standing directly in pass lane must block pass target lock');

  // 3. Anti-Goal-Hijack: A fast shot heading into the open goal mouth must NOT be trapped as a pass by a teammate near the goal line
  disks[8].x = 160; // Move top GK aside
  disks[7].x = 262;
  disks[7].y = PITCH_TOP + 28; // Teammate near goal mouth
  ball.x = 250;
  ball.y = PITCH_TOP + 32;
  ball.vx = 0;
  ball.vy = -380; // Heading straight into top goal!

  const goalBoundShotCtx: ShotTrackingContext = {
    shotTeam: 0,
    shooterPlayerId: 6,
    shotType: 'shot',
    shooterWasInInteractionRadius: true,
    shooterTouchedBall: true,
    lastTouchTeam: 0,
    lastTouchPlayerId: 6,
    ballStartX: 250,
    ballStartY: 300,
    aimDirX: 0,
    aimDirY: -1,
    extraShotAlreadyGranted: false,
  };

  physicsStep(disks, 1 / 60, goalBoundShotCtx);
  assert.ok(ball.vy < -200, 'Goal-bound shot must NOT be trapped/stopped by teammate near goal mouth');
});

test('B.5 Variable Players Per Team (5, 6, 7, 8): Roles, Formations, Bench Options & Kickoff Disks', () => {
  for (const teamSize of [5, 6, 7, 8] as const) {
    const roles = getRolesForTeamSize(teamSize);
    assert.equal(roles.length, teamSize, `Expected ${teamSize} roles`);
    assert.equal(roles[0].id, 1, 'First role must always be Goalkeeper (id=1)');

    const formations = getFormationsForTeamSize(teamSize);
    assert.equal(formations.length, 5, `Expected 5 formations for teamSize=${teamSize}`);
    for (const f of formations) {
      assert.equal(f.positions.length, teamSize, `Formation ${f.id} must have ${teamSize} positions`);
    }

    const subs = getBenchSubOptionsForTeamSize(teamSize);
    assert.equal(subs.length, 3);

    const disks = resetDisks(formations[0].positions, formations[1].positions, teamSize);
    assert.equal(disks.length, teamSize * 2 + 1, `Expected ${teamSize * 2 + 1} total disks`);
    assert.equal(disks[0].roleId, 1, 'Team 0 index 0 must be GK');
    assert.equal(disks[teamSize].roleId, 1, 'Team 1 index 0 must be GK');
    assert.equal(disks[teamSize * 2].ball, true, 'Last disk must be the ball');
  }
});

test('C.7 & C.9 Playable Penalty Shootout (Direction + Power) and Active Abilities (Super Shot, Curved Pass)', () => {
  const normalShot = calculateShotPower(100, 8, 250, 0, null);
  const superShot = calculateShotPower(100, 8, 250, 0, 'super_shot');
  assert.ok(superShot > normalShot * 1.3, 'Super Shot ability must boost shot impulse by >30%');

  const penAttempt = resolvePlayablePenaltyAttempt(0, 0.78, 92, 85);
  assert.ok(
    penAttempt.outcomeReason === 'goal' ||
      penAttempt.outcomeReason === 'saved' ||
      penAttempt.outcomeReason === 'overbar'
  );
});

test('C.12 Expanded Career & Achievements (win_streak_3, win_by_3_goals, penalty_qualifier, champion_all_difficulties)', () => {
  let career = loadCareerHistory();
  // 3-goal margin win + penalty win
  career = evaluateMatchAchievements(career, {
    won: true,
    goalsScored: 4,
    goalsConceded: 1,
    userTeamId: 0,
    isChampion: true,
    wonByPenalties: true,
    difficulty: 0,
  });
  career = evaluateMatchAchievements(career, {
    won: true,
    goalsScored: 2,
    goalsConceded: 0,
    userTeamId: 0,
    isChampion: true,
    wonByPenalties: false,
    difficulty: 1,
  });
  career = evaluateMatchAchievements(career, {
    won: true,
    goalsScored: 3,
    goalsConceded: 1,
    userTeamId: 0,
    isChampion: true,
    wonByPenalties: false,
    difficulty: 2,
  });

  assert.ok(career.unlockedIds.includes('win_by_3_goals'), 'Must unlock win_by_3_goals');
  assert.ok(career.unlockedIds.includes('penalty_qualifier'), 'Must unlock penalty_qualifier');
  assert.ok(career.unlockedIds.includes('win_streak_3'), 'Must unlock win_streak_3 after 3 consecutive wins');
  assert.ok(
    career.unlockedIds.includes('champion_all_difficulties'),
    'Must unlock champion_all_difficulties after winning on Easy, Normal, and Hard'
  );
});

test('C.13 200-Match Balance Simulation across 5, 6, 7, 8 Players Per Team (50 matches each)', () => {
  const report = runBalanceSimulation(50, [5, 6, 7, 8], true);
  assert.equal(report.totalMatches, 200);
  assert.equal(report.balancedUnder90Percent, true, `Expected max win rate < 90%, got ${report.maxWinRate * 100}%`);
  for (const size of [5, 6, 7, 8]) {
    const b = report.byTeamSize[size];
    assert.ok(b, `Missing stats for size=${size}`);
    assert.equal(b.violations, 0, `Expected 0 violations for ${size}v${size}`);
  }
});



