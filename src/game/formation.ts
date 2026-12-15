import {
  BALL_RADIUS, PITCH_HEIGHT, PITCH_LEFT, PITCH_TOP, PITCH_WIDTH,
  getRolesForTeamSize, TacticalFormation,
} from './constants.ts';
import { isPointInPenaltyBox, resetDisks } from './rules.ts';

export type Positions = TacticalFormation['positions'];

export function startingPositions(preset: TacticalFormation): Positions {
  const size = preset.positions.length;
  return resetDisks(preset.positions, undefined, size).slice(0, size)
    .map(p => [p.x - PITCH_LEFT, p.y - PITCH_TOP]);
}

export function placementError(points: Positions, index: number, x: number, y: number) {
  if (index === 0) return 'Kalecinin yeri sabit.';
  const roles = getRolesForTeamSize(points.length);
  const r = roles[index].radius;
  if (!Number.isFinite(x) || !Number.isFinite(y) ||
      x < r + 2 || x > PITCH_WIDTH - r - 2 || y < r + 2 || y > PITCH_HEIGHT - r - 2)
    return 'Oyuncuyu saha içinde tut.';
  const box = isPointInPenaltyBox(x + PITCH_LEFT, y + PITCH_TOP, r + 4);
  if (box.inBottomBox || box.inTopBox) return 'Ceza sahalarını boş bırak.';
  if (Math.hypot(x - PITCH_WIDTH / 2, y - PITCH_HEIGHT / 2) < r + BALL_RADIUS + 16)
    return 'Santra noktasından biraz uzaklaş.';
  if (points.some(([px, py], i) => i !== index && Math.hypot(px - x, py - y) < r + roles[i].radius + 3))
    return 'Oyuncuların arasında boşluk bırak.';
  return '';
}

export function customFormation(points: unknown, size: number): TacticalFormation | null {
  if (!Array.isArray(points) || points.length !== size ||
      !points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite))) return null;
  const positions: Positions = points.slice();
  positions[0] = [PITCH_WIDTH / 2, PITCH_HEIGHT - 26];
  if (positions.some(([x, y], i) => i > 0 && placementError(positions, i, x, y))) return null;
  return {
    id: 'custom', name: 'Özel diziliş', shortLabel: 'Özel diziliş',
    description: 'Turnuva başında oluşturduğun diziliş.',
    icon: '✍️', style: 'balanced', positions,
  };
}
