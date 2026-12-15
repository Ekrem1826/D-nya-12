import test from 'node:test';
import assert from 'node:assert/strict';
import { GOAL_LEFT, GOAL_RIGHT, CENTER_X, CENTER_Y, PITCH_LEFT, PITCH_TOP, PITCH_HEIGHT, PITCH_WIDTH, getFormationsForTeamSize } from './constants.ts';
import { customFormation, placementError, startingPositions } from './formation.ts';
import { patrolKeeper, areDisksMoving, checkPassSuccess, kickControlledBall, physicsStep, resetDisks, ShotTrackingContext } from './rules.ts';

test('A receiver can kick in every direction, including back through the kicking foot', () => {
  for (const team of [0, 1]) {
    for (let angle = 0; angle < 360; angle += 15) {
      const disks = resetDisks();
      const ball = disks[16];
      const player = disks[team * 8 + 6];
      for (const d of disks.slice(0,16)) d.x = 60 + d.playerIndex! * 55;
      player.x = CENTER_X;
      player.y = CENTER_Y;
      ball.x = player.x;
      ball.y = player.y - 29;
      const shot: ShotTrackingContext = {
        shotTeam: team, shooterPlayerId: 6, shotType: 'shot',
        shooterWasInInteractionRadius: true, shooterTouchedBall: false,
        lastTouchTeam: null, lastTouchPlayerId: null,
        aimDirX: Math.cos(angle * Math.PI / 180), aimDirY: Math.sin(angle * Math.PI / 180),
        ballStartX: ball.x, ballStartY: ball.y, extraShotAlreadyGranted: true,
      };
      kickControlledBall(player, ball, shot, 580);
      for (let step = 0; step < 15; step++) physicsStep(disks, 1 / 120, shot);
      assert.ok(Math.abs(ball.vx * shot.aimDirY - ball.vy * shot.aimDirX) < 0.001, String(angle));
      assert.ok(ball.vx * shot.aimDirX + ball.vy * shot.aimDirY > 480);
      assert.equal(shot.releasingBall, false);
      assert.equal(shot.lastTouchTeam, team);
      assert.equal(checkPassSuccess(disks, team, 6, null, false, 540, 57, shot).reason, 'extra_shot_limit');
    }
  }
});

test('Each preset can become a custom formation and survive a save and a kickoff', () => {
  for (const size of [5,6,7,8]) {
    for (const preset of getFormationsForTeamSize(size)) {
      const points = startingPositions(preset);
      assert.ok(customFormation(points, size));
      const away = resetDisks(undefined, preset.positions, size)[size + 1];
      points[1] = [away.x - PITCH_LEFT, away.y - PITCH_TOP];
      points[0] = [100, 500];
      const saved = customFormation(JSON.parse(JSON.stringify(points)), size);
      assert.ok(saved);
      assert.deepEqual(saved.positions[0], [PITCH_WIDTH / 2, PITCH_HEIGHT - 26]);
      const players = resetDisks(saved.positions, preset.positions, size, true).slice(0, 2 * size);
      saved.positions.forEach(([x,y], i) => {
        assert.equal(players[i].x, PITCH_LEFT + x);
        assert.equal(players[i].y, PITCH_TOP + y);
      });
      for (const a of players) for (const b of players) {
        if (a !== b) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r);
      }
    }
  }
});

test('Formation editor rejects the keeper, boxes, kickoff spot, overlaps and invalid data', () => {
  const points = startingPositions(getFormationsForTeamSize(8)[0]);
  assert.ok(placementError(points, 0, 230, 600));
  assert.ok(placementError(points, 1, 230, 390));
  assert.ok(placementError(points, 1, ...points[2]));
  assert.ok(placementError(points, 1, 230, 710));
  assert.ok(placementError(points, 1, 230, 70));
  assert.equal(customFormation(points, 6), null);
  points[2][1] = NaN;
  assert.equal(customFormation(points, 8), null);
});

test('Both keepers patrol continuously without prolonging a turn and track approaching shots', () => {
  const disks = resetDisks();
  const ball = disks[16];
  for (const keeper of [disks[0], disks[8]]) {
    const homeY = keeper.y;
    const xs: number[] = [];
    ball.vy = 0;
    ball.x = CENTER_X;
    for (let frame = 0; frame < 180; frame++) {
      patrolKeeper(keeper, ball, frame / 60, 1 / 60);
      xs.push(keeper.x);
      assert.ok(keeper.x >= GOAL_LEFT + keeper.r && keeper.x <= GOAL_RIGHT - keeper.r);
      assert.equal(keeper.y, homeY);
    }
    assert.ok(Math.min(...xs) < CENTER_X - 25 && Math.max(...xs) > CENTER_X + 25);
    assert.equal(areDisksMoving(disks), false);
    ball.x = CENTER_X + 50;
    ball.vy = keeper.teamIndex === 1 ? -320 : 320;
    for (let i = 0; i < 40; i++) patrolKeeper(keeper, ball, i / 60, 1 / 60);
    assert.ok(keeper.x > CENTER_X + 20);
  }
});
