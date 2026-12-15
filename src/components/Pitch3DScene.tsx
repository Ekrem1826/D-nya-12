/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { paintGrass, playerMarker, contactShade, floodGlow, roofTexture } from './stadiumArt';
import { fitPitch } from '../game/framing';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  BALL_RADIUS,
  BOTTOM_PENALTY_BOX_TOP,
  CENTER_X,
  CENTER_Y,
  GOAL_LEFT,
  GOAL_RIGHT,
  PENALTY_BOX_LEFT,
  PENALTY_BOX_RIGHT,
  PITCH_BOTTOM,
  PITCH_LEFT,
  PITCH_RIGHT,
  PITCH_TOP,
  PLAYERS_PER_TEAM,
  ROLES,
  TOP_PENALTY_BOX_BOTTOM,
  Team,
  getRolesForTeamSize,
  resolveMatchTeamKits,
} from '../game/constants';
import { Disk, getTeamSizeFromDisks } from '../game/rules';
import {
  CameraViewMode,
  CosmeticBallStyle,
  CosmeticRingStyle,
  GraphicsQuality,
  StadiumTimeOfDay,
} from '../game/settings';

export interface AimVisualState {
  isDragging: boolean;
  selectedPlayerIdx: number; // 0..(teamSize-1) on active team
  pullDistance: number;
  maxPullDistance: number;
  aimDirX: number;
  aimDirY: number;
  powerRatio: number;
  passTargetDiskIdx: number | null;
  playerTrajectory: { x: number; y: number }[];
  ballTrajectory: { x: number; y: number }[];
  willHitBall: boolean;
  showShotDirection: boolean;
  anchorAtBall?: boolean;
}

export interface Pitch3DSceneUpdateParams {
  disks: Disk[];
  teamA: Team;
  teamB: Team;
  turn: number; // 0 or 1
  turnMode: 'FREE_CHOICE' | 'PASS_RECEIVER_ONLY';
  passReceiverPlayerIndex: number | null;
  phase:
    | 'aim'
    | 'move'
    | 'bot_thinking'
    | 'bot_aiming'
    | 'goal_pause'
    | 'penalty_aim'
    | 'penalty_move'
    | 'penalty_result';
  lastScoringTeam: number | null; // 1 (Team A scored in top goal) or 2 (Team B scored in bottom goal)
  replayMode?: 'replay' | 'celebration' | null;
  scorerDiskIdx?: number | null;
  aimState: AimVisualState;
  botAimInfo?: {
    diskIdx: number;
    vx: number;
    vy: number;
    trajPoints: { x: number; y: number }[];
  } | null;
  closingDefenderIndices: number[];
  cameraShake: number;
  stadiumTime: StadiumTimeOfDay;
  cameraMode: CameraViewMode;
  graphicsQuality?: GraphicsQuality;
  freeKickTarget?: {
    active: boolean;
    x: number;
    zHeight: number;
    hitFlash?: boolean;
  } | null;
  score?: [number, number];
  playerStamina?: [number[], number[]];
  ballStyle?: CosmeticBallStyle;
  ringStyle?: CosmeticRingStyle;
  dt: number;
}

interface PlayerRig {
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headGroup: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftElbow: THREE.Group;
  rightElbow: THREE.Group;
  leftKnee: THREE.Group;
  rightKnee: THREE.Group;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  baseRing: THREE.Mesh;
  baseRingMat: THREE.MeshBasicMaterial;
  glowRing: THREE.Mesh;
  glowRingMat: THREE.MeshBasicMaterial;
  jerseyMat: THREE.MeshStandardMaterial;
  diskTopMat: THREE.MeshStandardMaterial;
  numberSprite: THREE.Sprite;
  kitPrimary: string;
  kitSecondary: string;
  patternIndex: number;
  shadowMesh: THREE.Mesh;
  staminaFillMesh: THREE.Mesh;
  staminaFillMat: THREE.MeshBasicMaterial;
  runCycle: number;
  teamIndex: number;
  roleId: number;
}

interface DeformableNet {
  mesh: THREE.Mesh;
  basePositions: Float32Array;
  impactX: number;
  impactY: number;
  impactIntensity: number;
  goalZ: number;
}

const PITCH_W = PITCH_RIGHT - PITCH_LEFT; // 460
const PITCH_H = PITCH_BOTTOM - PITCH_TOP; // 780
const TURF_W = PITCH_W + 64; // 524 (with 32px turf apron on each side)
const TURF_H = PITCH_H + 74; // 854 (with 37px turf apron behind each goal line)
const GOAL_W = GOAL_RIGHT - GOAL_LEFT; // 148
const GOAL_DEPTH = 34;
const GOAL_HEIGHT = 38;
const PITCH_CAMERA_SCALE = Math.max(PITCH_W / 400, PITCH_H / 680); // ~1.15x

// Pre-allocated module-scope math helpers (Zero GC in render loop)
const _rollAxis = new THREE.Vector3();
const _dummyMat = new THREE.Matrix4();
const _bounceTranslation = new THREE.Matrix4();
const _ndcVec2 = new THREE.Vector2();

function toWorldX(px: number): number {
  return px - CENTER_X;
}

function toWorldZ(py: number): number {
  return py - CENTER_Y;
}

/**
 * Generates high-resolution procedural grass texture with mower stripes, micro-blades, and crisp pitch lines.
 */
function createPitchTextures(): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1664;
  const ctx = canvas.getContext('2d')!;

  const w = canvas.width;
  const h = canvas.height;

  // Pitch inner rectangle in texture UV coordinates
  // Total ground plane is TURF_W x TURF_H; Pitch is PITCH_W x PITCH_H centered
  const padX = ((TURF_W - PITCH_W) / 2 / TURF_W) * w;
  const padY = ((TURF_H - PITCH_H) / 2 / TURF_H) * h;
  const pw = (PITCH_W / TURF_W) * w;
  const ph = (PITCH_H / TURF_H) * h;

  paintGrass(ctx, padX, padY, pw, ph);

  const tx = (px: number) => padX + ((px - PITCH_LEFT) / PITCH_W) * pw;
  const ty = (py: number) => padY + ((py - PITCH_TOP) / PITCH_H) * ph;
  const scaleX = pw / PITCH_W;
  const scaleY = ph / PITCH_H;

  // Penalty Box dimensions
  const boxLeftPx = tx(PENALTY_BOX_LEFT);
  const boxWidthPx = (PENALTY_BOX_RIGHT - PENALTY_BOX_LEFT) * scaleX;
  const topBoxHeightPx = (TOP_PENALTY_BOX_BOTTOM - PITCH_TOP) * scaleY;
  const botBoxTopPx = ty(BOTTOM_PENALTY_BOX_TOP);

  // Crisp White Pitch Lines
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
  ctx.lineWidth = 5.5;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Outer boundary
  ctx.strokeRect(padX, padY, pw, ph);

  // Halfway line
  const midY = ty(CENTER_Y);
  ctx.beginPath();
  ctx.moveTo(padX, midY);
  ctx.lineTo(padX + pw, midY);
  ctx.stroke();

  // Center circle & spot
  ctx.beginPath();
  ctx.arc(tx(CENTER_X), midY, 58 * scaleX, 0, Math.PI * 2);
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(tx(CENTER_X), midY, 6, 0, Math.PI * 2);
  ctx.fill();

  // Top & Bottom Penalty Boxes (210 x 70)
  ctx.strokeRect(boxLeftPx, padY, boxWidthPx, topBoxHeightPx);
  ctx.strokeRect(boxLeftPx, botBoxTopPx, boxWidthPx, topBoxHeightPx);

  // 6-yard Goal Areas (110 x 26)
  const goalAreaW = (GOAL_W + 28) * scaleX;
  const goalAreaH = 26 * scaleY;
  ctx.strokeRect(tx(CENTER_X) - goalAreaW / 2, padY, goalAreaW, goalAreaH);
  ctx.strokeRect(tx(CENTER_X) - goalAreaW / 2, padY + ph - goalAreaH, goalAreaW, goalAreaH);

  // Penalty spots & D-arcs
  const topPenY = ty(PITCH_TOP + 52);
  const botPenY = ty(PITCH_BOTTOM - 52);
  ctx.beginPath();
  ctx.arc(tx(CENTER_X), topPenY, 4.5, 0, Math.PI * 2);
  ctx.arc(tx(CENTER_X), botPenY, 4.5, 0, Math.PI * 2);
  ctx.fill();

  const arcAngle = Math.asin(Math.min(1, (topBoxHeightPx - 52 * scaleY) / (42 * scaleX)));
  // Top D-arc
  ctx.beginPath();
  ctx.arc(tx(CENTER_X), topPenY, 42 * scaleX, arcAngle, Math.PI - arcAngle);
  ctx.stroke();

  // Bottom D-arc
  ctx.beginPath();
  ctx.arc(tx(CENTER_X), botPenY, 42 * scaleX, Math.PI + arcAngle, Math.PI * 2 - arcAngle);
  ctx.stroke();

  // Corner arcs
  const cornerR = 14 * scaleX;
  ctx.beginPath();
  ctx.arc(padX, padY, cornerR, 0, Math.PI * 0.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + pw, padY, cornerR, Math.PI * 0.5, Math.PI);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX + pw, padY + ph, cornerR, Math.PI, Math.PI * 1.5);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(padX, padY + ph, cornerR, Math.PI * 1.5, Math.PI * 2);
  ctx.stroke();

  // Technical coach areas along West touchline
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.lineWidth = 3;
  ctx.setLineDash([8, 6]);
  ctx.strokeRect(padX - 24, midY - 150, 22, 110);
  ctx.strokeRect(padX - 24, midY + 40, 22, 110);
  ctx.restore();

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  // Bump map for turf micro-surface
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = 256;
  bumpCanvas.height = 256;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 8000; i++) {
    bCtx.fillStyle = Math.random() > 0.5 ? '#b0b0b0' : '#505050';
    bCtx.fillRect(Math.random() * 256, Math.random() * 256, 2, 3);
  }
  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(16, 26);

  return { map, bumpMap };
}

/**
 * Generates classic black-and-white pentagonal/hexagonal 3D soccer ball texture.
 */
function createSoccerBallTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  // Pearl white leather base
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#ffffff');
  grad.addColorStop(0.5, '#f8fafc');
  grad.addColorStop(1, '#e2e8f0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 256);

  // Seam grid lines
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 3;

  const pentagonCenters = [
    [64, 64],
    [192, 58],
    [320, 64],
    [448, 58],
    [128, 128],
    [256, 128],
    [384, 128],
    [64, 196],
    [192, 198],
    [320, 196],
    [448, 198],
  ];

  // Draw connecting hex seams
  for (let i = 0; i < pentagonCenters.length; i++) {
    for (let j = i + 1; j < pentagonCenters.length; j++) {
      const [x1, y1] = pentagonCenters[i];
      const [x2, y2] = pentagonCenters[j];
      if (Math.hypot(x2 - x1, y2 - y1) < 155) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    }
  }

  // Draw black pentagon panels
  ctx.fillStyle = '#0f172a';
  for (const [cx, cy] of pentagonCenters) {
    const r = 24;
    ctx.beginPath();
    for (let k = 0; k < 5; k++) {
      const a = (k * Math.PI * 2) / 5 - Math.PI / 2;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a footballer jersey texture with saturated primary/secondary country patterns (stripes, halves, chest band, or sash) and large high-contrast jersey number without any mandatory white fill.
 */
function createJerseyTexture(
  kitHex: string,
  secondaryHex: string,
  jerseyNumber: number,
  patternIndex: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const primaryColor = kitHex;
  const secColor = secondaryHex || kitHex;
  ctx.fillStyle = primaryColor;
  ctx.fillRect(0, 0, 256, 256);

  if (secColor.toLowerCase() !== primaryColor.toLowerCase()) {
    ctx.fillStyle = secColor;
    const pat = Math.abs(patternIndex) % 4;
    if (pat === 0) {
      // Classic vertical stripes
      ctx.fillRect(18, 0, 34, 256);
      ctx.fillRect(111, 0, 34, 256);
      ctx.fillRect(204, 0, 34, 256);
    } else if (pat === 1) {
      // Halves kit (Parçalı forma)
      ctx.fillRect(0, 0, 128, 256);
    } else if (pat === 2) {
      // Bold chest band & side panels
      ctx.fillRect(0, 72, 256, 56);
      ctx.fillRect(0, 0, 20, 256);
      ctx.fillRect(236, 0, 20, 256);
    } else {
      // Diagonal sash & shoulder panels
      ctx.beginPath();
      ctx.moveTo(0, 210);
      ctx.lineTo(200, 0);
      ctx.lineTo(256, 0);
      ctx.lineTo(256, 46);
      ctx.lineTo(56, 256);
      ctx.lineTo(0, 256);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Collar & hem trim in secondary color
  ctx.fillStyle = secColor;
  ctx.fillRect(0, 0, 256, 22);
  ctx.fillRect(0, 234, 256, 22);

  // Semi-transparent dark circular badge behind the digits for instant legibility
  ctx.fillStyle = 'rgba(9, 9, 11, 0.78)';
  ctx.beginPath();
  ctx.arc(128, 130, 72, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = secColor;
  ctx.lineWidth = 6;
  ctx.stroke();

  // Draw bold 124px jersey number without '#'
  const numStr = String(jerseyNumber);
  ctx.font = '900 124px "Inter", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 14;
  ctx.strokeStyle = '#09090b';
  ctx.strokeText(numStr, 128, 134);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(numStr, 128, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates a 256x256 top-facing player disk texture painted entirely with the team's primary/secondary kit pattern and large 124px jersey number (zero mandatory white background or border).
 */
function createTopDiskKitTexture(
  kitHex: string,
  secondaryHex: string,
  jerseyNumber: number,
  patternIndex: number
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;

  const primaryColor = kitHex;
  const secColor = secondaryHex || kitHex;

  ctx.save();
  ctx.beginPath();
  ctx.arc(128, 128, 124, 0, Math.PI * 2);
  ctx.clip();

  // Base primary fill
  ctx.fillStyle = primaryColor;
  ctx.fillRect(0, 0, 256, 256);

  // Secondary kit pattern
  if (secColor.toLowerCase() !== primaryColor.toLowerCase()) {
    ctx.fillStyle = secColor;
    const pat = Math.abs(patternIndex) % 4;
    if (pat === 0) {
      // Vertical stripes
      ctx.fillRect(28, 0, 36, 256);
      ctx.fillRect(110, 0, 36, 256);
      ctx.fillRect(192, 0, 36, 256);
    } else if (pat === 1) {
      // Halves
      ctx.fillRect(0, 0, 128, 256);
    } else if (pat === 2) {
      // Chest band
      ctx.fillRect(0, 84, 256, 88);
    } else {
      // Diagonal sash
      ctx.beginPath();
      ctx.moveTo(0, 195);
      ctx.lineTo(195, 0);
      ctx.lineTo(256, 0);
      ctx.lineTo(256, 61);
      ctx.lineTo(61, 256);
      ctx.lineTo(0, 256);
      ctx.closePath();
      ctx.fill();
    }
  }

  // Outer team-colored ring (never white!)
  ctx.strokeStyle = secColor;
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(128, 128, 117, 0, Math.PI * 2);
  ctx.stroke();

  // Semi-transparent dark circular badge behind digits
  ctx.fillStyle = 'rgba(9, 9, 11, 0.76)';
  ctx.beginPath();
  ctx.arc(128, 128, 76, 0, Math.PI * 2);
  ctx.fill();

  // Large 124px jersey number with thick outer stroke
  const numStr = String(jerseyNumber);
  ctx.font = '900 124px "Inter", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 14;
  ctx.strokeStyle = '#09090b';
  ctx.strokeText(numStr, 128, 134);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(numStr, 128, 134);

  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Creates a cross-hatched goal net texture with alpha transparency.
 */
function createNetTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 128, 128);

  ctx.strokeStyle = 'rgba(248, 250, 252, 0.82)';
  ctx.lineWidth = 2.2;

  const step = 16;
  for (let i = -128; i <= 256; i += step) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 128, 128);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(i + 128, 0);
    ctx.lineTo(i, 128);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(5, 2.5);
  return tex;
}

/**
 * Creates LED perimeter ad-board texture.
 */
function createLedBoardTexture(teamAName: string, teamBName: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, 1024, 0);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.25, '#1e3a8a');
  grad.addColorStop(0.5, '#007499');
  grad.addColorStop(0.75, '#143475');
  grad.addColorStop(1, '#0f172a');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1024, 64);

  ctx.strokeStyle = 'rgba(251, 191, 36, 0.6)';
  ctx.lineWidth = 3;
  ctx.strokeRect(2, 2, 1020, 60);

  ctx.font = '900 26px Inter, system-ui, sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.textBaseline = 'middle';
  const bannerText = `⚽ FİSKE FUTBOL 3D ARENA   ★   ${teamAName.toLocaleUpperCase('tr-TR')} vs ${teamBName.toLocaleUpperCase('tr-TR')}   ★   DÜNYA KUPASI   ★   `;
  ctx.fillText(bannerText, 24, 34, 976);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  return tex;
}

/**
 * Creates a crisp 256x256 3D overhead jersey number badge sprite without '#' so numbers are legible at a glance from all camera angles.
 */
function createOverheadNumberSprite(
  jerseyNumber: number,
  kitHex: string,
  secondaryHex: string,
  patternIndex: number
): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 256);

  const primaryColor = kitHex;
  const secColor = secondaryHex || kitHex;

  // Circular badge clipped to team kit colors (zero white fill/border)
  ctx.save();
  ctx.beginPath();
  ctx.arc(128, 128, 114, 0, Math.PI * 2);
  ctx.clip();

  ctx.fillStyle = primaryColor;
  ctx.fillRect(0, 0, 256, 256);

  if (secColor.toLowerCase() !== primaryColor.toLowerCase()) {
    ctx.fillStyle = secColor;
    const pat = Math.abs(patternIndex) % 3;
    if (pat === 0) {
      ctx.fillRect(26, 0, 42, 256);
      ctx.fillRect(188, 0, 42, 256);
    } else if (pat === 1) {
      ctx.fillRect(128, 0, 128, 256);
    } else {
      ctx.fillRect(0, 172, 256, 84);
    }
  }
  ctx.restore();

  // Semi-transparent dark contrast center disc behind digits
  ctx.fillStyle = 'rgba(9, 9, 11, 0.82)';
  ctx.beginPath();
  ctx.arc(128, 128, 86, 0, Math.PI * 2);
  ctx.fill();

  // Outer ring in team secondary color
  ctx.strokeStyle = secColor;
  ctx.lineWidth = 12;
  ctx.beginPath();
  ctx.arc(128, 128, 110, 0, Math.PI * 2);
  ctx.stroke();

  const numStr = String(jerseyNumber);
  ctx.font = '900 124px "Inter", "Arial Black", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 14;
  ctx.strokeStyle = '#09090b';
  ctx.strokeText(numStr, 128, 134);
  ctx.fillStyle = '#ffffff';
  ctx.fillText(numStr, 128, 134);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({
    map: tex,
    transparent: true,
    depthTest: false,
  });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(17.5, 17.5, 1);
  sprite.position.set(0, 45.2, 0);
  return sprite;
}

export class Pitch3DSceneController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private pmremGenerator: THREE.PMREMGenerator;
  private environmentTarget: THREE.WebGLRenderTarget | null = null;
  private selectedMarker = playerMarker(false);
  private receiverMarker = playerMarker(true);
  private towerGlow = floodGlow();
  private initialFrame = true;
  private isSoftwareGl = false;
  private disposed = false;
  private isContextLost = false;

  private handleContextLost = (e: Event): void => {
    e.preventDefault();
    this.isContextLost = true;
  };

  private handleContextRestored = (): void => {
    if (this.disposed) return;
    this.isContextLost = false;
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          m.needsUpdate = true;
          const anyMat = m as unknown as Record<string, unknown>;
          for (const key of ['map', 'emissiveMap', 'bumpMap', 'normalMap', 'roughnessMap']) {
            const tex = anyMat[key];
            if (tex && tex instanceof THREE.Texture) {
              tex.needsUpdate = true;
            }
          }
        }
      }
    });
    if (this.ledTexture) this.ledTexture.needsUpdate = true;
    if (this.jumbotronTexture) this.jumbotronTexture.needsUpdate = true;
    if (!this.isSoftwareGl) {
      try {
        this.renderer.compile(this.scene, this.camera);
      } catch {
        // ignore compile errors during restore
      }
    }
    this.renderer.render(this.scene, this.camera);
  };

  // Lights & environment
  private sunLight: THREE.DirectionalLight;
  private hemiLight: THREE.HemisphereLight;
  private floodlightSpots: THREE.SpotLight[] = [];
  private floodlightPanels: THREE.MeshStandardMaterial[] = [];
  private currentStadiumTime: StadiumTimeOfDay | null = null;
  private currentGraphicsQuality: GraphicsQuality | null = null;
  private turfMesh: THREE.Mesh | null = null;
  private turfBumpMap: THREE.CanvasTexture | null = null;
  private targetRingGroup: THREE.Group | null = null;
  private targetOuterMat: THREE.MeshStandardMaterial | null = null;
  private targetInnerMat: THREE.MeshBasicMaterial | null = null;
  private ledTexture: THREE.CanvasTexture | null = null;
  private ledMat: THREE.MeshStandardMaterial | null = null;
  private ledFlashTimer = 0;
  private cornerFlagClothMeshes: THREE.Mesh[] = [];
  private jumbotronCanvas: HTMLCanvasElement | null = null;
  private jumbotronTexture: THREE.CanvasTexture | null = null;
  private lastJumbotronScoreKey = '';

  // Dynamic entities
  private playerRigs: PlayerRig[] = [];
  private sharedPlayerGeometries: {
    stamBg: THREE.PlaneGeometry;
    stamFill: THREE.PlaneGeometry;
    pelvis: THREE.BoxGeometry;
    torso: THREE.BoxGeometry;
    collar: THREE.CylinderGeometry;
    neck: THREE.CylinderGeometry;
    head: THREE.SphereGeometry;
    hair: THREE.SphereGeometry;
    sleeve: THREE.CylinderGeometry;
    armband: THREE.CylinderGeometry;
    forearm: THREE.CylinderGeometry;
    fieldHand: THREE.SphereGeometry;
    gkHand: THREE.BoxGeometry;
    thigh: THREE.CylinderGeometry;
    knee: THREE.SphereGeometry;
    shin: THREE.CylinderGeometry;
    boot: THREE.BoxGeometry;
    stripe: THREE.BoxGeometry;
  } | null = null;
  private sharedPlayerMaterials: THREE.Material[] = [];
  private currentTeamAColor = '';
  private currentTeamBColor = '';
  private currentTeamAId = -1;
  private currentTeamBId = -1;
  private currentTeamSize = PLAYERS_PER_TEAM;

  private ballMesh: THREE.Mesh;
  private ballShadow: THREE.Mesh;
  private ballTrailMesh: THREE.Mesh;
  private ballTrailPositions: Float32Array;
  private ballHistory: { x: number; y: number; z: number }[] = [];

  // Deformable 3D goal nets
  private nets: DeformableNet[] = [];

  // Animated stadium crowd (InstancedMesh)
  private crowdMesh: THREE.InstancedMesh | null = null;
  private crowdBaseMatrices: THREE.Matrix4[] = [];
  private crowdPhases: Float32Array = new Float32Array(0);
  private crowdCount = 0;
  private crowdUpdateAccumulator = 0;

  // Aiming & trajectory 3D helpers
  private aimGroup: THREE.Group;
  private aimArrowLine: THREE.Line;
  private aimShaftMesh: THREE.Mesh;
  private aimHeadMesh: THREE.Mesh;
  private aimShadowMesh: THREE.Mesh;
  private aimPowerRing: THREE.Mesh;
  private aimPassRing: THREE.Mesh;
  private trajDots: THREE.Mesh[] = [];
  private ballTrajDots: THREE.Mesh[] = [];

  // Kick particles, Goal Confetti Burst & Foot-to-Ball Contact Shockwave Ring
  private particleMesh: THREE.Points;
  private particlePositions: Float32Array;
  private particleVelocities: { vx: number; vy: number; vz: number; life: number }[] = [];
  private confettiMesh: THREE.Points;
  private confettiPositions: Float32Array;
  private confettiColors: Float32Array;
  private confettiVelocities: { vx: number; vy: number; vz: number; life: number }[] = [];
  private contactShockwaveRing: THREE.Mesh;
  private contactShockwaveTimer = 0;

  // Camera state
  private camPos = new THREE.Vector3(0, 660 * PITCH_CAMERA_SCALE, 480 * PITCH_CAMERA_SCALE);
  private camLookAt = new THREE.Vector3(0, 0, -8);
  private userZoomFactor = 1.0; // Pinch-zoom / wheel scale (0.78..1.35)
  private elapsedTime = 0;
  private lastWidth = 0;
  private lastHeight = 0;

  // Raycasting for pointer input
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  private rayHitVec = new THREE.Vector3();

  constructor(container: HTMLElement, teamA: Team, teamB: Team, stadiumTime: StadiumTimeOfDay,
    quality: GraphicsQuality = 'medium', teamSize = PLAYERS_PER_TEAM) {
    this.container = container;

    const width = Math.max(320, Math.round(container.clientWidth || window.innerWidth));
    const height = Math.max(480, Math.round(container.clientHeight || window.innerHeight));
    this.lastWidth = width;
    this.lastHeight = height;

    this.renderer = new THREE.WebGLRenderer({
      antialias: quality !== 'low',
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
    });

    // Detect Software WebGL (SwiftShader / llvmpipe) per Three.js skill guidelines
    const gl = this.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const rendererInfo = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    this.isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererInfo);

    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;

    // Ensure canvas fills container cleanly
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.touchAction = 'none';
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.addEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.addEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
      false
    );

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070b14);
    this.scene.fog = new THREE.FogExp2(0x070b14, 0.00042);

    // PMREM Environment for realistic metallic goalposts & leather highlights
    this.pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    if (!this.isSoftwareGl && quality !== 'low') {
      const room = new RoomEnvironment();
      this.environmentTarget = this.pmremGenerator.fromScene(room, 0.04);
      room.dispose();
      this.scene.environment = this.environmentTarget.texture;
      this.scene.environmentIntensity = 0.62;
    }
    this.scene.add(this.selectedMarker, this.receiverMarker);

    this.camera = new THREE.PerspectiveCamera(45, width / height, 10, 2600);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.camLookAt);

    // Lights
    this.hemiLight = new THREE.HemisphereLight(0x93c5fd, 0x14532d, 0.85);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff7ed, 2.5);
    this.sunLight.position.set(180, 440, 220);
    if (!this.isSoftwareGl) {
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      const d = 500;
      this.sunLight.shadow.camera.left = -d;
      this.sunLight.shadow.camera.right = d;
      this.sunLight.shadow.camera.top = d;
      this.sunLight.shadow.camera.bottom = -d;
      this.sunLight.shadow.camera.near = 60;
      this.sunLight.shadow.camera.far = 1200;
      this.sunLight.shadow.bias = -0.0005;
    }
    this.scene.add(this.sunLight);

    // Build 3D Stadium, Pitch, Goals, Nets, Players, Ball, Aiming Helpers, and Particles
    this.buildPitchAndStadium(teamA, teamB);
    this.buildGoalsAndDeformableNets();
    this.buildPlayers(teamA, teamB, teamSize);
    const { ballMesh, ballShadow, trailMesh, trailPositions } = this.buildSoccerBall();
    this.ballMesh = ballMesh;
    this.ballShadow = ballShadow;
    this.ballTrailMesh = trailMesh;
    this.ballTrailPositions = trailPositions;

    const {
      aimGroup,
      aimArrowLine,
      aimShaftMesh,
      aimHeadMesh,
      aimShadowMesh,
      aimPowerRing,
      aimPassRing,
    } = this.buildAimHelpers();
    this.aimGroup = aimGroup;
    this.aimArrowLine = aimArrowLine;
    this.aimShaftMesh = aimShaftMesh;
    this.aimHeadMesh = aimHeadMesh;
    this.aimShadowMesh = aimShadowMesh;
    this.aimPowerRing = aimPowerRing;
    this.aimPassRing = aimPassRing;

    const {
      particleMesh,
      particlePositions,
      confettiMesh,
      confettiPositions,
      confettiColors,
      contactShockwaveRing,
    } = this.buildParticles();
    this.particleMesh = particleMesh;
    this.particlePositions = particlePositions;
    this.confettiMesh = confettiMesh;
    this.confettiPositions = confettiPositions;
    this.confettiColors = confettiColors;
    this.contactShockwaveRing = contactShockwaveRing;

    this.buildFreeKickTargetRing();
    this.applyStadiumAtmosphere(stadiumTime);
    this.applyGraphicsQuality(quality);
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }
  }

  public isUsingSoftwareGl(): boolean {
    return this.isSoftwareGl;
  }

  public getRenderer(): THREE.WebGLRenderer {
    return this.renderer;
  }

  public resize(width: number, height: number): void {
    if (this.disposed || this.isContextLost || width <= 0 || height <= 0) return;
    const w = Math.round(width);
    const h = Math.round(height);
    if (Math.abs(w - this.lastWidth) < 2 && Math.abs(h - this.lastHeight) < 2) {
      return;
    }
    this.lastWidth = w;
    this.lastHeight = h;
    this.initialFrame = true;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
    this.renderer.render(this.scene, this.camera);
  }

  public setPinchZoom(zoom: number): number {
    this.userZoomFactor = Math.max(0.78, Math.min(1.35, zoom));
    return this.userZoomFactor;
  }

  public getPinchZoom(): number {
    return this.userZoomFactor;
  }

  /**
   * Projects screen clientX/clientY onto the 3D pitch plane (y = 0) and returns 2D physics coordinates (x, y).
   */
  public screenToPitchCoords(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { x: CENTER_X, y: CENTER_Y };
    }
    _ndcVec2.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _ndcVec2.y = -((clientY - rect.top) / rect.height) * 2 + 1;

    this.raycaster.setFromCamera(_ndcVec2, this.camera);
    const hit = this.raycaster.ray.intersectPlane(this.groundPlane, this.rayHitVec);
    if (!hit) {
      return { x: CENTER_X, y: CENTER_Y };
    }
    return {
      x: hit.x + CENTER_X,
      y: hit.z + CENTER_Y,
    };
  }

  /**
   * Triggers a 3D burst of turf/spark particles and a Foot-to-Ball Contact Shockwave Ring at (px, py).
   */
  public spawnImpactParticles(px: number, py: number, colorHex = 0xfbbf24): void {
    const wx = toWorldX(px);
    const wz = toWorldZ(py);
    const mat = this.particleMesh.material as THREE.PointsMaterial;
    mat.color.setHex(colorHex);

    // Trigger 3D foot-to-ball contact shockwave ring on turf
    this.contactShockwaveRing.position.set(wx, 0.9, wz);
    this.contactShockwaveRing.scale.set(0.35, 0.35, 1);
    this.contactShockwaveRing.visible = true;
    (this.contactShockwaveRing.material as THREE.MeshBasicMaterial).color.setHex(colorHex);
    (this.contactShockwaveRing.material as THREE.MeshBasicMaterial).opacity = 0.92;
    this.contactShockwaveTimer = 0.34;

    for (let i = 0; i < this.particleVelocities.length; i++) {
      const idx = i * 3;
      this.particlePositions[idx] = wx + (Math.random() - 0.5) * 8;
      this.particlePositions[idx + 1] = 3 + Math.random() * 6;
      this.particlePositions[idx + 2] = wz + (Math.random() - 0.5) * 8;

      const angle = Math.random() * Math.PI * 2;
      const spd = 45 + Math.random() * 120;
      this.particleVelocities[i].vx = Math.cos(angle) * spd;
      this.particleVelocities[i].vy = 55 + Math.random() * 110;
      this.particleVelocities[i].vz = Math.sin(angle) * spd;
      this.particleVelocities[i].life = 0.35 + Math.random() * 0.25;
    }
    this.particleMesh.geometry.attributes.position.needsUpdate = true;
  }

  /**
   * Triggers a physical wave deformation on the Top (goal === 1) or Bottom (goal === 2) 3D goal net.
   */
  public triggerGoalNetRipple(goalIndex: number, ballX: number, ballZHeight = 14): void {
    const targetNet = this.nets[goalIndex === 1 ? 0 : 1];
    if (!targetNet) return;
    targetNet.impactX = toWorldX(ballX);
    targetNet.impactY = Math.max(8, Math.min(GOAL_HEIGHT - 4, ballZHeight));
    targetNet.impactIntensity = 1.0;
  }

  /**
   * Flashes the perimeter LED advertising boards brightly and decays back to normal over 0.3s.
   */
  public triggerLedBoardFlash(): void {
    this.ledFlashTimer = 0.3;
    if (this.ledMat) {
      this.ledMat.emissiveIntensity = 2.15;
    }
  }

  /**
   * Triggers a 3D team-colored confetti & spark burst behind the scored goal and along the sidelines.
   */
  public spawnGoalConfetti(
    goalCode: 1 | 2,
    primaryColor = '#fbbf24',
    secondaryColor = '#38bdf8'
  ): void {
    const goalZ = goalCode === 1 ? toWorldZ(PITCH_TOP) - 18 : toWorldZ(PITCH_BOTTOM) + 18;
    const c1 = new THREE.Color(primaryColor);
    const c2 = new THREE.Color(secondaryColor);
    const cGold = new THREE.Color(0xfbbf24);
    const cWhite = new THREE.Color(0xffffff);
    const palette = [c1, c2, cGold, cWhite];

    const total = this.confettiVelocities.length;
    for (let i = 0; i < total; i++) {
      const idx = i * 3;
      // 70% behind goal mouth, 30% along left & right sidelines near goal
      if (i < total * 0.7) {
        this.confettiPositions[idx] = (Math.random() - 0.5) * (GOAL_W + 70);
        this.confettiPositions[idx + 1] = 8 + Math.random() * 24;
        this.confettiPositions[idx + 2] = goalZ + (Math.random() - 0.5) * 20;
      } else {
        const sideSign = i % 2 === 0 ? -1 : 1;
        this.confettiPositions[idx] = sideSign * (PITCH_W * 0.5 + 15 + Math.random() * 16);
        this.confettiPositions[idx + 1] = 10 + Math.random() * 18;
        this.confettiPositions[idx + 2] = goalZ * 0.55 + (Math.random() - 0.5) * 180;
      }

      const angle = Math.random() * Math.PI * 2;
      const horizSpd = 35 + Math.random() * 135;
      this.confettiVelocities[i].vx = Math.cos(angle) * horizSpd;
      this.confettiVelocities[i].vy = 95 + Math.random() * 175;
      this.confettiVelocities[i].vz = Math.sin(angle) * horizSpd;
      this.confettiVelocities[i].life = 1.6 + Math.random() * 1.4;

      const col = palette[i % palette.length];
      this.confettiColors[idx] = col.r;
      this.confettiColors[idx + 1] = col.g;
      this.confettiColors[idx + 2] = col.b;
    }

    this.confettiMesh.geometry.attributes.position.needsUpdate = true;
    this.confettiMesh.geometry.attributes.color.needsUpdate = true;
    this.triggerLedBoardFlash();
  }

  private buildPitchAndStadium(teamA: Team, teamB: Team): void {
    const { map, bumpMap } = createPitchTextures();
    const maxAniso = Math.min(4, this.renderer.capabilities.getMaxAnisotropy());
    map.anisotropy = maxAniso;
    bumpMap.anisotropy = maxAniso;

    // 1. Main Turf Ground Plane (TURF_W x TURF_H)
    const turfGeo = new THREE.PlaneGeometry(TURF_W, TURF_H);
    turfGeo.rotateX(-Math.PI / 2);
    const turfMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map,
      bumpMap,
      bumpScale: 0.9,
      roughness: 0.78,
      metalness: 0.04,
    });
    const turfMesh = new THREE.Mesh(turfGeo, turfMat);
    turfMesh.receiveShadow = !this.isSoftwareGl;
    this.turfMesh = turfMesh;
    this.turfBumpMap = bumpMap;
    this.scene.add(turfMesh);

    // 2. Outer Stadium Tartan Track / Concrete Apron
    const apronGeo = new THREE.PlaneGeometry(TURF_W + 520, TURF_H + 530);
    apronGeo.rotateX(-Math.PI / 2);
    const apronMat = new THREE.MeshStandardMaterial({
      color: 0x161d2a,
      roughness: 0.9,
      metalness: 0.05,
    });
    const apronMesh = new THREE.Mesh(apronGeo, apronMat);
    apronMesh.position.y = -0.6;
    this.scene.add(apronMesh);

    // 3. Animated Perimeter LED Advertising Boards
    this.ledTexture = createLedBoardTexture(teamA.n, teamB.n);
    const ledMat = new THREE.MeshStandardMaterial({
      map: this.ledTexture,
      emissive: new THREE.Color(0xffffff),
      emissiveMap: this.ledTexture,
      emissiveIntensity: 0.55,
      roughness: 0.35,
    });
    this.ledMat = ledMat;

    const boardH = 14;
    const sideLedX = TURF_W * 0.5 + 4; // 266
    const sideLedLen = PITCH_H + 20; // 800
    // Left & Right sideline LED boards
    const sideLedGeo = new THREE.BoxGeometry(3, boardH, sideLedLen);
    const leftLed = new THREE.Mesh(sideLedGeo, ledMat);
    leftLed.position.set(-sideLedX, boardH / 2, 0);
    const rightLed = new THREE.Mesh(sideLedGeo, ledMat);
    rightLed.position.set(sideLedX, boardH / 2, 0);
    this.scene.add(leftLed, rightLed);

    // Top & Bottom endline LED boards (split on either side of the goals)
    const endLedZ = TURF_H * 0.5 + 7; // 434
    const endSegmentW = Math.max(120, (TURF_W - GOAL_W - 36) * 0.5);
    const endSegmentCenterX = GOAL_W * 0.5 + 14 + endSegmentW * 0.5;
    const endLedGeo = new THREE.BoxGeometry(endSegmentW, boardH, 3);
    const positions: [number, number][] = [
      [-endSegmentCenterX, -endLedZ],
      [endSegmentCenterX, -endLedZ],
      [-endSegmentCenterX, endLedZ],
      [endSegmentCenterX, endLedZ],
    ];
    for (const [bx, bz] of positions) {
      const m = new THREE.Mesh(endLedGeo, ledMat);
      m.position.set(bx, boardH / 2, bz);
      this.scene.add(m);
    }

    // 4. 3D Tiered Stadium Grandstands (4 sides) + Team Banners
    const standMat = new THREE.MeshStandardMaterial({
      color: 0x1e293b,
      roughness: 0.82,
      metalness: 0.15,
    });
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: roofTexture(),
      roughness: 0.6,
      metalness: 0.35,
    });
    const bannerMatA = new THREE.MeshStandardMaterial({
      color: new THREE.Color(teamA.c),
      roughness: 0.5,
    });
    const bannerMatB = new THREE.MeshStandardMaterial({
      color: new THREE.Color(teamB.c),
      roughness: 0.5,
    });

    // Helper to build a 3-tier grandstand along a side
    const buildStand = (
      cx: number,
      cz: number,
      length: number,
      isAlongZ: boolean,
      dirSign: number,
      bannerMat: THREE.Material
    ) => {
      const group = new THREE.Group();
      for (let tier = 0; tier < 3; tier++) {
        const tierDepth = 26;
        const tierHeight = 18 + tier * 18;
        const offset = tier * 24 * dirSign;
        const geo = isAlongZ
          ? new THREE.BoxGeometry(tierDepth, tierHeight, length)
          : new THREE.BoxGeometry(length, tierHeight, tierDepth);
        const mesh = new THREE.Mesh(geo, standMat);
        if (isAlongZ) {
          mesh.position.set(cx + offset, tierHeight / 2, cz);
        } else {
          mesh.position.set(cx, tierHeight / 2, cz + offset);
        }
        group.add(mesh);
      }

      // Team-colored fascia wall in front of the stand
      const fasciaGeo = isAlongZ
        ? new THREE.BoxGeometry(2.5, 9, length)
        : new THREE.BoxGeometry(length, 9, 2.5);
      const fascia = new THREE.Mesh(fasciaGeo, bannerMat);
      if (isAlongZ) {
        fascia.position.set(cx - dirSign * 14, 4.5, cz);
      } else {
        fascia.position.set(cx, 4.5, cz - dirSign * 14);
      }
      group.add(fascia);

      // Stadium Roof Overhang on West, East, and North stands (leave South open so camera never clips!)
      if (!(!isAlongZ && dirSign > 0)) {
        // Keep the lower terraces and supporters visible from above.
        const roofGeo = new THREE.BoxGeometry(length + 16, 3, 34);
        const roof = new THREE.Mesh(roofGeo, roofMat);
        if (isAlongZ) {
          roof.rotation.y = Math.PI / 2;
          roof.position.set(cx + dirSign * 54, 75, cz);
        } else {
          roof.position.set(cx, 75, cz + dirSign * 54);
        }
        group.add(roof);
      }

      this.scene.add(group);
    };

    const sideStandX = TURF_W * 0.5 + 45; // 307
    const sideStandLen = PITCH_H + 60; // 840
    const northStandZ = -(TURF_H * 0.5 + 50); // -477
    const southStandZ = TURF_H * 0.5 + 60; // 487
    const endStandLen = TURF_W + 60; // 584

    // West (-X), East (+X), North (-Z), and low South (+Z) stands
    buildStand(-sideStandX, 0, sideStandLen, true, -1, bannerMatA);
    buildStand(sideStandX, 0, sideStandLen, true, 1, bannerMatB);
    buildStand(0, northStandZ, endStandLen, false, -1, bannerMatB);
    buildStand(0, southStandZ, endStandLen, false, 1, bannerMatA);

    // One instanced draw for the entire luminous rail around the terraces.
    const rim = new THREE.InstancedMesh(new THREE.BoxGeometry(1,1,1),
      new THREE.MeshBasicMaterial({ color: 0x8adcff, toneMapped: false }), 8);
    const rail = new THREE.Object3D();
    let railIdx = 0;
    for (const side of [-1, 1]) for (const level of [0,1]) {
      rail.position.set(side*(sideStandX - 13 + level*24), 16 + level*18, 0);
      rail.scale.set(2, 2.2, sideStandLen);
      rail.updateMatrix();
      rim.setMatrixAt(railIdx++, rail.matrix);
      rail.position.set(0, 16 + level*18, (side < 0 ? northStandZ : southStandZ) + side*(level*24 - 13));
      rail.scale.set(endStandLen, 2.2, 2);
      rail.updateMatrix();
      rim.setMatrixAt(railIdx++, rail.matrix);
    }
    this.scene.add(rim);

    // 5. Animated 3D Spectators (InstancedMesh across stands)
    const seatPositions: { x: number; y: number; z: number; team: number }[] = [];
    const halfPitchH = PITCH_H * 0.5;
    const halfPitchW = PITCH_W * 0.5;
    // West & East spectators
    for (const side of [-1, 1]) {
      for (let tier = 0; tier < 3; tier++) {
        const sx = side * (sideStandX - 1 + tier * 24);
        const sy = 19 + tier * 18;
        for (let sz = -halfPitchH; sz <= halfPitchH; sz += 12) {
          seatPositions.push({
            x: sx + (Math.random() - 0.5) * 6,
            y: sy,
            z: sz + (Math.random() - 0.5) * 6,
            team: sz > 0 ? 0 : 1,
          });
        }
      }
    }
    // North spectators (behind top goal)
    for (let tier = 0; tier < 3; tier++) {
      const sz = northStandZ + 1 - tier * 24;
      const sy = 19 + tier * 18;
      for (let sx = -(halfPitchW + 30); sx <= halfPitchW + 30; sx += 12) {
        seatPositions.push({
          x: sx + (Math.random() - 0.5) * 6,
          y: sy,
          z: sz + (Math.random() - 0.5) * 6,
          team: 1,
        });
      }
    }

    // Visitors in the south end, plus interleaved seating so low quality retains all sides.
    for (let tier=0; tier<3; tier++) {
      for (let sx=-halfPitchW-30; sx<=halfPitchW+30; sx+=12) {
        seatPositions.push({x:sx, y:19+tier*18, z:southStandZ+tier*24, team:0});
      }
    }
    seatPositions.sort((a,b) => (Math.floor((a.x+a.z)/12)&1) - (Math.floor((b.x+b.z)/12)&1));
    this.crowdCount = seatPositions.length;
    const fanGeo = new THREE.LatheGeometry([
      new THREE.Vector2(0,0), new THREE.Vector2(3.7,0), new THREE.Vector2(4.4,7),
      new THREE.Vector2(2.4,9), new THREE.Vector2(2.5,12), new THREE.Vector2(0,13),
    ], 6);
    const fanMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
    this.crowdMesh = new THREE.InstancedMesh(fanGeo, fanMat, this.crowdCount);
    this.crowdBaseMatrices = [];
    this.crowdPhases = new Float32Array(this.crowdCount);

    const colorA = new THREE.Color(teamA.c);
    const colorB = new THREE.Color(teamB.c);
    const neutralColors = [
      new THREE.Color(0xf8fafc),
      new THREE.Color(0xfbbf24),
      new THREE.Color(0x94a3b8),
    ];
    const dummy = new THREE.Object3D();

    for (let i = 0; i < this.crowdCount; i++) {
      const pos = seatPositions[i];
      dummy.position.set(pos.x, pos.y, pos.z);
      dummy.rotation.set(0, Math.atan2(-pos.x, -pos.z), 0);
      dummy.updateMatrix();
      this.crowdBaseMatrices.push(dummy.matrix.clone());
      this.crowdMesh.setMatrixAt(i, dummy.matrix);

      this.crowdPhases[i] = Math.random() * Math.PI * 2;
      const rPick = Math.random();
      let fanColor: THREE.Color;
      if (rPick < 0.62) {
        fanColor = pos.team === 0 ? colorA : colorB;
      } else {
        fanColor = neutralColors[i % neutralColors.length];
      }
      this.crowdMesh.setColorAt(i, fanColor);
    }
    this.crowdMesh.instanceMatrix.needsUpdate = true;
    if (this.crowdMesh.instanceColor) this.crowdMesh.instanceColor.needsUpdate = true;
    this.crowdMesh.frustumCulled = false;
    this.crowdMesh.computeBoundingSphere();
    this.scene.add(this.crowdMesh);

    // 6. Four Corner Floodlight Towers
    const towerPoleMat = new THREE.MeshStandardMaterial({
      color: 0x475569,
      metalness: 0.7,
      roughness: 0.35,
    });
    const towerX = TURF_W * 0.5 + 55; // 317
    const towerZ = TURF_H * 0.5 + 40; // 467
    const corners: [number, number][] = [
      [-towerX, -towerZ],
      [towerX, -towerZ],
      [-towerX, towerZ],
      [towerX, towerZ],
    ];

    for (const [cx, cz] of corners) {
      const towerGroup = new THREE.Group();
      const poleGeo = new THREE.CylinderGeometry(3.5, 6.5, 165, 8);
      const pole = new THREE.Mesh(poleGeo, towerPoleMat);
      pole.position.set(cx, 82.5, cz);
      towerGroup.add(pole);

      const headGeo = new THREE.BoxGeometry(36, 18, 8);
      const panelMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: new THREE.Color(0xfef08a),
        emissiveIntensity: 1.8,
        roughness: 0.2,
      });
      this.floodlightPanels.push(panelMat);
      const head = new THREE.Mesh(headGeo, panelMat);
      head.position.set(cx, 168, cz);
      head.lookAt(-cx, 0, -cz);
      const halo = new THREE.Sprite(this.towerGlow);
      halo.position.set(cx, 182, cz);
      halo.scale.set(145, 120, 1);
      towerGroup.add(halo);
      towerGroup.add(head);

      this.scene.add(towerGroup);
    }

    // 7. Four Animated 3D Corner Flags
    const flagPoleMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      roughness: 0.3,
      metalness: 0.2,
    });
    const flagClothMat = new THREE.MeshStandardMaterial({
      color: 0xf97316,
      emissive: new THREE.Color(0xf97316),
      emissiveIntensity: 0.18,
      side: THREE.DoubleSide,
      roughness: 0.5,
    });
    const pitchCorners: [number, number][] = [
      [toWorldX(PITCH_LEFT), toWorldZ(PITCH_TOP)],
      [toWorldX(PITCH_RIGHT), toWorldZ(PITCH_TOP)],
      [toWorldX(PITCH_LEFT), toWorldZ(PITCH_BOTTOM)],
      [toWorldX(PITCH_RIGHT), toWorldZ(PITCH_BOTTOM)],
    ];
    this.cornerFlagClothMeshes = [];
    for (const [fx, fz] of pitchCorners) {
      const flagGroup = new THREE.Group();
      flagGroup.position.set(fx, 0, fz);

      const fPoleGeo = new THREE.CylinderGeometry(0.65, 0.75, 16, 8);
      const fPole = new THREE.Mesh(fPoleGeo, flagPoleMat);
      fPole.position.y = 8;
      flagGroup.add(fPole);

      const clothGeo = new THREE.PlaneGeometry(6.5, 4.2, 4, 2);
      clothGeo.translate(3.25, 0, 0);
      const cloth = new THREE.Mesh(clothGeo, flagClothMat);
      cloth.position.set(0, 13.8, 0);
      flagGroup.add(cloth);
      this.cornerFlagClothMeshes.push(cloth);

      this.scene.add(flagGroup);
    }

    // 8. 3D Team Technical Benches / Dugouts on West Touchline
    const dugoutCanopyMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.4,
      metalness: 0.35,
    });
    const dugoutX = -(PITCH_W * 0.5 + 20); // -250
    for (const [dz, teamCol] of [
      [-105, teamB.c],
      [105, teamA.c],
    ] as [number, string][]) {
      const dugout = new THREE.Group();
      dugout.position.set(dugoutX, 0, dz);

      const backWall = new THREE.Mesh(
        new THREE.BoxGeometry(3, 14, 52),
        dugoutCanopyMat
      );
      backWall.position.set(-4, 7, 0);
      dugout.add(backWall);

      const roof = new THREE.Mesh(
        new THREE.BoxGeometry(11, 2, 54),
        new THREE.MeshStandardMaterial({ color: new THREE.Color(teamCol), roughness: 0.45 })
      );
      roof.position.set(-0.5, 14.5, 0);
      dugout.add(roof);

      const benchSeat = new THREE.Mesh(
        new THREE.BoxGeometry(5, 4, 46),
        new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.7 })
      );
      benchSeat.position.set(-1.5, 2.2, 0);
      dugout.add(benchSeat);

      this.scene.add(dugout);
    }

    // 9. 3D Stadium Jumbo Scoreboard above the North Grandstand
    this.jumbotronCanvas = document.createElement('canvas');
    this.jumbotronCanvas.width = 512;
    this.jumbotronCanvas.height = 128;
    this.jumbotronTexture = new THREE.CanvasTexture(this.jumbotronCanvas);
    this.jumbotronTexture.colorSpace = THREE.SRGBColorSpace;
    this.updateJumbotronScore(teamA, teamB, [0, 0]);

    const jumboGroup = new THREE.Group();
    jumboGroup.position.set(0, 96, -(TURF_H * 0.5 + 85));

    const jumboFrame = new THREE.Mesh(
      new THREE.BoxGeometry(176, 46, 8),
      new THREE.MeshStandardMaterial({ color: 0x090d16, metalness: 0.6, roughness: 0.3 })
    );
    jumboGroup.add(jumboFrame);

    const jumboScreen = new THREE.Mesh(
      new THREE.PlaneGeometry(166, 38),
      new THREE.MeshBasicMaterial({ map: this.jumbotronTexture })
    );
    jumboScreen.position.z = 4.5;
    jumboGroup.add(jumboScreen);

    this.scene.add(jumboGroup);
  }

  private updateJumbotronScore(teamA: Team, teamB: Team, score: [number, number]): void {
    const key = `${teamA.n}:${score[0]}-${score[1]}:${teamB.n}`;
    if (key === this.lastJumbotronScoreKey || !this.jumbotronCanvas || !this.jumbotronTexture) {
      return;
    }
    this.lastJumbotronScoreKey = key;
    const ctx = this.jumbotronCanvas.getContext('2d')!;
    ctx.fillStyle = '#070b14';
    ctx.fillRect(0, 0, 512, 128);

    ctx.strokeStyle = '#fbbf24';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 4, 504, 120);

    ctx.fillStyle = teamA.c;
    ctx.fillRect(10, 10, 14, 108);
    ctx.fillStyle = teamB.c;
    ctx.fillRect(488, 10, 14, 108);

    ctx.font = '800 24px system-ui, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(teamA.n.slice(0, 10).toUpperCase(), 34, 64);

    ctx.textAlign = 'right';
    ctx.fillText(teamB.n.slice(0, 10).toUpperCase(), 478, 64);

    ctx.font = '900 52px monospace';
    ctx.fillStyle = '#fbbf24';
    ctx.textAlign = 'center';
    ctx.fillText(`${score[0]} - ${score[1]}`, 256, 66);

    this.jumbotronTexture.needsUpdate = true;
  }

  private buildGoalsAndDeformableNets(): void {
    const postMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      metalness: 0.45,
      roughness: 0.18,
    });
    const netTex = createNetTexture();
    const netMat = new THREE.MeshStandardMaterial({
      map: netTex,
      color: 0xffffff,
      transparent: true,
      alphaTest: 0.15,
      opacity: 0.86,
      side: THREE.DoubleSide,
      roughness: 0.65,
    });

    const buildSingleGoal = (goalZ: number, dirSign: number) => {
      const goalGroup = new THREE.Group();
      const halfW = GOAL_W / 2; // 70

      // Left & Right vertical goalposts
      const postGeo = new THREE.CylinderGeometry(4.2, 4.2, GOAL_HEIGHT, 14);
      const leftPost = new THREE.Mesh(postGeo, postMat);
      leftPost.position.set(-halfW, GOAL_HEIGHT / 2, goalZ);
      const rightPost = new THREE.Mesh(postGeo, postMat);
      rightPost.position.set(halfW, GOAL_HEIGHT / 2, goalZ);

      // Crossbar
      const crossbarGeo = new THREE.CylinderGeometry(4.2, 4.2, GOAL_W + 8, 14);
      crossbarGeo.rotateZ(Math.PI / 2);
      const crossbar = new THREE.Mesh(crossbarGeo, postMat);
      crossbar.position.set(0, GOAL_HEIGHT, goalZ);

      // Back ground frame & side stanchions
      const backZ = goalZ + dirSign * GOAL_DEPTH;
      const backBarGeo = new THREE.CylinderGeometry(2.2, 2.2, GOAL_W, 10);
      backBarGeo.rotateZ(Math.PI / 2);
      const backBottomBar = new THREE.Mesh(backBarGeo, postMat);
      backBottomBar.position.set(0, 1.5, backZ);

      const sideBottomGeo = new THREE.CylinderGeometry(2.2, 2.2, GOAL_DEPTH, 10);
      sideBottomGeo.rotateX(Math.PI / 2);
      const leftBottomBar = new THREE.Mesh(sideBottomGeo, postMat);
      leftBottomBar.position.set(-halfW, 1.5, goalZ + (dirSign * GOAL_DEPTH) / 2);
      const rightBottomBar = new THREE.Mesh(sideBottomGeo, postMat);
      rightBottomBar.position.set(halfW, 1.5, goalZ + (dirSign * GOAL_DEPTH) / 2);

      goalGroup.add(
        leftPost,
        rightPost,
        crossbar,
        backBottomBar,
        leftBottomBar,
        rightBottomBar
      );
      this.scene.add(goalGroup);

      // Deformable 3D Goal Net (box without front & bottom faces, subdivided for ripple physics)
      const netGeo = new THREE.BoxGeometry(GOAL_W, GOAL_HEIGHT, GOAL_DEPTH, 14, 8, 6);
      // Shift so front of box sits at goalZ and extends to goalZ + dirSign * GOAL_DEPTH
      netGeo.translate(0, GOAL_HEIGHT / 2, goalZ + (dirSign * GOAL_DEPTH) / 2);

      // Remove vertices on the front goal mouth opening so the ball enters cleanly
      const posAttr = netGeo.attributes.position as THREE.BufferAttribute;
      const basePositions = new Float32Array(posAttr.array.length);
      basePositions.set(posAttr.array);

      const netMesh = new THREE.Mesh(netGeo, netMat);
      this.scene.add(netMesh);

      this.nets.push({
        mesh: netMesh,
        basePositions,
        impactX: 0,
        impactY: GOAL_HEIGHT * 0.4,
        impactIntensity: 0,
        goalZ,
      });
    };

    // Top Goal (Team 1's net at Z = -340, extends toward -374)
    buildSingleGoal(toWorldZ(PITCH_TOP), -1);
    // Bottom Goal (Team 0's net at Z = +340, extends toward +374)
    buildSingleGoal(toWorldZ(PITCH_BOTTOM), 1);
  }

  private getOrCreateSharedPlayerGeometries() {
    if (!this.sharedPlayerGeometries) {
      this.sharedPlayerGeometries = {
        stamBg: new THREE.PlaneGeometry(13.2, 2.1),
        stamFill: new THREE.PlaneGeometry(12.2, 1.35),
        pelvis: new RoundedBoxGeometry(10.6, 5.6, 6.8, 1, 1.6),
        torso: new RoundedBoxGeometry(12.8, 13.8, 7.5, 2, 2.3),
        collar: new THREE.CylinderGeometry(3.1, 3.5, 1.4, 12),
        neck: new THREE.CylinderGeometry(2.1, 2.4, 3, 10),
        head: new THREE.SphereGeometry(4.6, 14, 14),
        hair: new THREE.SphereGeometry(
          4.78,
          12,
          10,
          0,
          Math.PI * 2,
          0,
          Math.PI * 0.58
        ),
        sleeve: new THREE.CylinderGeometry(2.2, 1.95, 5.6, 10),
        armband: new THREE.CylinderGeometry(2.28, 2.22, 1.8, 10),
        forearm: new THREE.CylinderGeometry(1.75, 1.5, 6.5, 10),
        fieldHand: new THREE.SphereGeometry(1.75, 8, 8),
        gkHand: new RoundedBoxGeometry(4.2, 4.4, 3.2, 1, 1),
        thigh: new THREE.CylinderGeometry(2.65, 2.25, 5.8, 10),
        knee: new THREE.SphereGeometry(2.05, 8, 8),
        shin: new THREE.CylinderGeometry(2.05, 1.68, 6.2, 10),
        boot: new RoundedBoxGeometry(3.65, 2.65, 6.5, 1, 1),
        stripe: new THREE.BoxGeometry(3.6, 0.9, 2.2),
      };
      // Taper the shirt at the waist while retaining the jersey texture UVs.
      const shirt = this.sharedPlayerGeometries.torso;
      const pos = shirt.attributes.position;
      for (let i = 0; i < pos.count; i++) {
        pos.setX(i, pos.getX(i) * (0.93 + pos.getY(i) * 0.013));
      }
      shirt.computeVertexNormals();
    }
    return this.sharedPlayerGeometries;
  }

  private disposeMaterialWithTextures(mat: THREE.Material): void {
    const texMat = mat as THREE.MeshStandardMaterial &
      THREE.SpriteMaterial & {
        map?: THREE.Texture | null;
        emissiveMap?: THREE.Texture | null;
        bumpMap?: THREE.Texture | null;
      };
    if (texMat.map) {
      texMat.map.dispose();
      texMat.map = null;
    }
    if (texMat.emissiveMap) {
      texMat.emissiveMap.dispose();
      texMat.emissiveMap = null;
    }
    if (texMat.bumpMap) {
      texMat.bumpMap.dispose();
      texMat.bumpMap = null;
    }
    mat.dispose();
  }

  private disposePlayerRigs(disposeSharedGeometries = false): void {
    const sharedGeoSet = new Set<THREE.BufferGeometry>(
      this.sharedPlayerGeometries ? Object.values(this.sharedPlayerGeometries) : []
    );

    for (const rig of this.playerRigs) {
      rig.root.traverse((obj) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry && (disposeSharedGeometries || !sharedGeoSet.has(mesh.geometry))) {
          mesh.geometry.dispose();
        }
        if (mesh.material) {
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            this.disposeMaterialWithTextures(m);
          }
        }
      });
      this.scene.remove(rig.root);
    }
    this.playerRigs = [];

    for (const mat of this.sharedPlayerMaterials) {
      this.disposeMaterialWithTextures(mat);
    }
    this.sharedPlayerMaterials = [];

    if (disposeSharedGeometries && this.sharedPlayerGeometries) {
      for (const geo of Object.values(this.sharedPlayerGeometries)) {
        geo.dispose();
      }
      this.sharedPlayerGeometries = null;
    }
  }

  private buildPlayers(teamA: Team, teamB: Team, teamSize = PLAYERS_PER_TEAM): void {
    // Dispose old rigs, CanvasTextures, and materials cleanly (keep shared geometries in pool)
    this.disposePlayerRigs(false);

    const sharedGeos = this.getOrCreateSharedPlayerGeometries();

    const resolvedKits = resolveMatchTeamKits(teamA, teamB);
    this.currentTeamAColor = resolvedKits.homePrimary;
    this.currentTeamBColor = resolvedKits.awayPrimary;
    this.currentTeamAId = teamA.id;
    this.currentTeamBId = teamB.id;
    this.currentTeamSize = teamSize;

    const skinPalette = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xeab68c];
    const hairPalette = [0x1c1917, 0x3f2305, 0x0f172a, 0x451a03, 0x78350f];
    const skinMats = skinPalette.map(
      (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.62 })
    );
    const hairMats = hairPalette.map(
      (hex) => new THREE.MeshStandardMaterial({ color: hex, roughness: 0.85 })
    );
    const bootMat = new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.32,
      metalness: 0.22,
    });
    const bootStripeMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.4,
    });
    const gkGloveMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      roughness: 0.38,
    });
    const armbandMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      roughness: 0.4,
    });
    const stamBgMat = new THREE.MeshBasicMaterial({
      color: 0x090d16,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.85,
      depthTest: false,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.64,
      map: contactShade(),
      depthWrite: false,
    });

    this.sharedPlayerMaterials.push(
      ...skinMats,
      ...hairMats,
      bootMat,
      bootStripeMat,
      gkGloveMat,
      armbandMat,
      stamBgMat,
      shadowMat
    );

    const activeRoles = getRolesForTeamSize(teamSize);
    const totalPlayers = teamSize * 2;
    for (let i = 0; i < totalPlayers; i++) {
      const teamIndex = i < teamSize ? 0 : 1;
      const playerIndex = i % teamSize;
      const role = activeRoles[playerIndex] || ROLES[playerIndex] || ROLES[0];
      const isGoalkeeper = role.id === 1;
      const isCaptain = role.number === 10;
      const teamObj = teamIndex === 0 ? teamA : teamB;

      const kitPrimary = isGoalkeeper
        ? teamIndex === 0
          ? resolvedKits.homeKeeperPrimary
          : resolvedKits.awayKeeperPrimary
        : teamIndex === 0
        ? resolvedKits.homePrimary
        : resolvedKits.awayPrimary;
      const kitSecondary = isGoalkeeper
        ? teamIndex === 0
          ? resolvedKits.homeKeeperSecondary
          : resolvedKits.awayKeeperSecondary
        : teamIndex === 0
        ? resolvedKits.homeSecondary
        : resolvedKits.awaySecondary;

      const patternIndex = isGoalkeeper ? 2 : teamObj.id;

      const skinMat = skinMats[(i + teamObj.id) % skinMats.length];
      const hairMat = hairMats[(i * 3 + teamObj.id) % hairMats.length];

      // Small height differences are independent of collision radii.
      const scale = isGoalkeeper ? 1.2 : 1.12 + (role.number % 4) * 0.02;

      const root = new THREE.Group();

      // 1. Tactical Selection / Role Base Ring on the grass
      const ringGeo = new THREE.RingGeometry(role.radius * 0.92, role.radius * 1.24, 32);
      ringGeo.rotateX(-Math.PI / 2);
      const baseRingMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(kitPrimary),
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.82,
      });
      const baseRing = new THREE.Mesh(ringGeo, baseRingMat);
      baseRing.position.y = 0.45;
      root.add(baseRing);

      // 1a. Full Team-Colored Top Disk Base (painted with primary & secondary kit pattern + large number, zero white background)
      const diskKitTex = createTopDiskKitTexture(
        kitPrimary,
        kitSecondary,
        role.number,
        patternIndex
      );
      const diskBaseGeo = new THREE.CylinderGeometry(
        role.radius * 0.92,
        role.radius * 0.96,
        1.7,
        32
      );
      const diskSideMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(kitSecondary),
        roughness: 0.48,
        metalness: 0.12,
      });
      const diskTopMat = new THREE.MeshStandardMaterial({
        map: diskKitTex,
        roughness: 0.42,
        metalness: 0.08,
      });
      const diskBaseMesh = new THREE.Mesh(diskBaseGeo, [
        diskSideMat,
        diskTopMat,
        diskSideMat,
      ]);
      diskBaseMesh.position.y = 0.95;
      root.add(diskBaseMesh);

      // 1b. Outer Glowing Aura Ring for Selected Player / Pass Target
      const glowGeo = new THREE.RingGeometry(role.radius * 1.24, role.radius * 1.68, 32);
      glowGeo.rotateX(-Math.PI / 2);
      const glowRingMat = new THREE.MeshBasicMaterial({
        color: 0xfbbf24,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.0,
        depthWrite: false,
      });
      const glowRing = new THREE.Mesh(glowGeo, glowRingMat);
      glowRing.position.y = 0.55;
      root.add(glowRing);

      // 2. Contact Shadow Disc
      const shadowGeo = new THREE.PlaneGeometry(role.radius * 3.25, role.radius * 3.1);
      shadowGeo.rotateX(-Math.PI / 2);
      const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
      shadowMesh.position.y = 0.25;
      root.add(shadowMesh);

      // 3. Articulated Humanoid Body Pivot
      const bodyPivot = new THREE.Group();
      bodyPivot.scale.set(scale, scale, scale);
      root.add(bodyPivot);

      // 4. Floating 3D Overhead Jersey Number Badge (1, 2, 6, 3, 4, 5, 10, 7 - no '#')
      const numberSprite = createOverheadNumberSprite(
        role.number,
        kitPrimary,
        kitSecondary,
        patternIndex
      );
      bodyPivot.add(numberSprite);

      // 4b. Overhead 3D Stamina Bar (Shared Background & Fill Geometries)
      const stamBgMesh = new THREE.Mesh(sharedGeos.stamBg, stamBgMat);
      stamBgMesh.position.set(0, 39.2, 0);
      stamBgMesh.rotation.x = -0.55;
      root.add(stamBgMesh);

      const stamFillMat = new THREE.MeshBasicMaterial({
        color: 0x22c55e,
        side: THREE.DoubleSide,
        depthTest: false,
      });
      const staminaFillMesh = new THREE.Mesh(sharedGeos.stamFill, stamFillMat);
      staminaFillMesh.position.set(0, 39.25, 0.08);
      staminaFillMesh.rotation.x = -0.55;
      root.add(staminaFillMesh);

      // Kit materials with saturated primary/secondary country patterns (no white fallback)
      const jerseyTex = createJerseyTexture(
        kitPrimary,
        kitSecondary,
        role.number,
        patternIndex
      );
      const jerseyMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: jerseyTex,
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
        roughness: 0.52,
        metalness: 0.06,
      });

      const primaryCol = new THREE.Color(kitPrimary);
      const secondaryCol = new THREE.Color(kitSecondary);
      const shortsMat = new THREE.MeshStandardMaterial({
        color: secondaryCol,
        roughness: 0.68,
      });
      const collarMat = new THREE.MeshStandardMaterial({
        color: secondaryCol,
        roughness: 0.55,
      });
      const sockMat = new THREE.MeshStandardMaterial({
        color: primaryCol,
        roughness: 0.68,
      });

      // Pelvis / Shorts hip block (Shared geometry)
      const pelvis = new THREE.Mesh(sharedGeos.pelvis, shortsMat);
      pelvis.position.set(0, 14, 0);
      bodyPivot.add(pelvis);

      // Torso / Athletic Jersey (Shared geometry)
      const torso = new THREE.Mesh(sharedGeos.torso, jerseyMat);
      torso.position.set(0, 23, 0);
      torso.castShadow = !this.isSoftwareGl;
      bodyPivot.add(torso);

      // Jersey Collar Trim Ring (Shared geometry)
      const collar = new THREE.Mesh(sharedGeos.collar, collarMat);
      collar.position.set(0, 30.1, 0);
      bodyPivot.add(collar);

      // Head & Hair Group (Shared geometries)
      const headGroup = new THREE.Group();
      headGroup.position.set(0, 31.5, 0.45);
      headGroup.scale.set(0.81, 0.95, 0.88);

      const neck = new THREE.Mesh(sharedGeos.neck, skinMat);
      neck.position.y = 0.5;
      headGroup.add(neck);

      const head = new THREE.Mesh(sharedGeos.head, skinMat);
      head.position.y = 4.6;
      head.castShadow = !this.isSoftwareGl;
      headGroup.add(head);

      const hair = new THREE.Mesh(sharedGeos.hair, hairMat);
      hair.position.y = 4.95;
      hair.rotation.x = 0.3;
      hair.scale.y = 0.92 + ((i + teamObj.id) % 4) * 0.115;
      const nose = new THREE.Mesh(sharedGeos.fieldHand, skinMat);
      nose.scale.set(0.37, 0.56, 0.5);
      nose.position.set(0, 4, 4.35);
      headGroup.add(nose);
      for (const side of [-1, 1]) {
        const eye = new THREE.Mesh(sharedGeos.fieldHand, bootMat);
        eye.position.set(side * 1.65, 5.1, 4.23);
        eye.scale.setScalar(0.23);
        headGroup.add(eye);
      }
      headGroup.add(hair);

      bodyPivot.add(headGroup);

      // Left & Right Arms (articulated at shoulder y = 28.2, using shared geometries)
      const buildArm = (sideSign: number) => {
        const armPivot = new THREE.Group();
        armPivot.position.set(sideSign * 7.2, 27.6, 0);

        const sleeve = new THREE.Mesh(sharedGeos.sleeve, jerseyMat);
        sleeve.position.y = -2.5;
        armPivot.add(sleeve);

        // Captain's Armband on left arm of #10
        if (isCaptain && sideSign === -1) {
          const band = new THREE.Mesh(sharedGeos.armband, armbandMat);
          band.position.y = -3.6;
          armPivot.add(band);
        }

        const elbow = new THREE.Group();
        elbow.position.y = -4.85;
        armPivot.add(elbow);
        const forearm = new THREE.Mesh(sharedGeos.forearm, isGoalkeeper ? sockMat : skinMat);
        forearm.position.y = -3.0;
        elbow.add(forearm);

        const hand = new THREE.Mesh(
          isGoalkeeper ? sharedGeos.gkHand : sharedGeos.fieldHand,
          isGoalkeeper ? gkGloveMat : skinMat
        );
        hand.position.y = -6.75;
        elbow.add(hand);

        bodyPivot.add(armPivot);
        return { armPivot, elbow };
      };

      const { armPivot: leftArmPivot, elbow: leftElbow } = buildArm(-1);
      const { armPivot: rightArmPivot, elbow: rightElbow } = buildArm(1);

      // Left & Right Legs (articulated at hip y = 13.5, using shared geometries)
      const buildLeg = (sideSign: number) => {
        const legPivot = new THREE.Group();
        legPivot.position.set(sideSign * 3.4, 13.5, 0);

        const thigh = new THREE.Mesh(sharedGeos.thigh, shortsMat);
        thigh.position.y = -2.9;
        legPivot.add(thigh);

        const knee = new THREE.Mesh(sharedGeos.knee, skinMat);
        knee.position.y = -6.0;
        legPivot.add(knee);

        const kneePivot = new THREE.Group();
        kneePivot.position.y = -6;
        legPivot.add(kneePivot);
        const shin = new THREE.Mesh(sharedGeos.shin, sockMat);
        shin.position.y = -3.1;
        kneePivot.add(shin);

        const boot = new THREE.Mesh(sharedGeos.boot, bootMat);
        boot.position.set(0, -6.3, 1.25);
        kneePivot.add(boot);

        const stripe = new THREE.Mesh(sharedGeos.stripe, bootStripeMat);
        stripe.position.set(0, -5.8, 1.6);
        kneePivot.add(stripe);

        bodyPivot.add(legPivot);
        return { legPivot, kneePivot };
      };

      const { legPivot: leftLegPivot, kneePivot: leftKnee } = buildLeg(-1);
      const { legPivot: rightLegPivot, kneePivot: rightKnee } = buildLeg(1);

      this.scene.add(root);
      this.playerRigs.push({
        root,
        bodyPivot,
        headGroup,
        leftKnee, rightKnee, leftElbow, rightElbow,
        leftArmPivot,
        rightArmPivot,
        leftLegPivot,
        rightLegPivot,
        baseRing,
        baseRingMat,
        glowRing,
        glowRingMat,
        jerseyMat,
        diskTopMat,
        numberSprite,
        kitPrimary,
        kitSecondary,
        patternIndex,
        shadowMesh,
        staminaFillMesh,
        staminaFillMat: stamFillMat,
        runCycle: Math.random() * Math.PI * 2,
        teamIndex,
        roleId: role.id,
      });
    }
  }

  /**
   * Updates a single 3D player's jersey texture, top disk texture, and overhead number sprite
   * when a substitution occurs, disposing of the previous textures cleanly without rebuilding the team.
   */
  public updatePlayerJerseyNumber(diskIndex: number, newNumber: number): void {
    if (this.disposed) return;
    const rig = this.playerRigs[diskIndex];
    if (!rig) return;

    // 1. Update back/torso jersey texture and dispose old texture
    const oldJerseyTex = rig.jerseyMat.map;
    const newJerseyTex = createJerseyTexture(
      rig.kitPrimary,
      rig.kitSecondary,
      newNumber,
      rig.patternIndex
    );
    rig.jerseyMat.map = newJerseyTex;
    rig.jerseyMat.needsUpdate = true;
    if (oldJerseyTex) {
      oldJerseyTex.dispose();
    }

    // 2. Update top disk base texture and dispose old texture
    const oldDiskTex = rig.diskTopMat.map;
    const newDiskTex = createTopDiskKitTexture(
      rig.kitPrimary,
      rig.kitSecondary,
      newNumber,
      rig.patternIndex
    );
    rig.diskTopMat.map = newDiskTex;
    rig.diskTopMat.needsUpdate = true;
    if (oldDiskTex) {
      oldDiskTex.dispose();
    }

    // 3. Replace overhead number sprite and dispose old sprite texture & material
    const oldSprite = rig.numberSprite;
    if (oldSprite) {
      const oldSpriteMat = oldSprite.material as THREE.SpriteMaterial;
      if (oldSpriteMat.map) {
        oldSpriteMat.map.dispose();
      }
      oldSpriteMat.dispose();
      rig.bodyPivot.remove(oldSprite);
    }
    const newSprite = createOverheadNumberSprite(
      newNumber,
      rig.kitPrimary,
      rig.kitSecondary,
      rig.patternIndex
    );
    rig.bodyPivot.add(newSprite);
    rig.numberSprite = newSprite;
  }

  private buildSoccerBall(): {
    ballMesh: THREE.Mesh;
    ballShadow: THREE.Mesh;
    trailMesh: THREE.Mesh;
    trailPositions: Float32Array;
  } {
    const ballTex = createSoccerBallTexture();
    const ballGeo = new THREE.SphereGeometry(BALL_RADIUS * 1.02, 24, 24);
    const ballMat = new THREE.MeshStandardMaterial({
      map: ballTex,
      roughness: 0.25,
      metalness: 0.08,
    });
    const ballMesh = new THREE.Mesh(ballGeo, ballMat);
    ballMesh.castShadow = !this.isSoftwareGl;
    ballMesh.position.set(0, BALL_RADIUS * 1.02, 0);
    // Contrasting edge where the ball crosses a white marking, goal net or bright kit.
    const edge = new THREE.Mesh(ballGeo, new THREE.MeshBasicMaterial({
      color: 0x09162b, side: THREE.BackSide, toneMapped: false,
    }));
    edge.scale.setScalar(1.14);
    ballMesh.add(edge);
    this.scene.add(ballMesh);

    const shadowGeo = new THREE.PlaneGeometry(BALL_RADIUS * 3.6, BALL_RADIUS * 3.6);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.58,
      map: contactShade(),
      depthWrite: false,
    });
    const ballShadow = new THREE.Mesh(shadowGeo, shadowMat);
    ballShadow.position.set(0, 0.32, 0);
    this.scene.add(ballShadow);

    // Speed Trail Ribbon behind moving ball
    const trailSegments = 12;
    const trailGeo = new THREE.BufferGeometry();
    const trailPositions = new Float32Array(trailSegments * 2 * 3);
    trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
    const indices: number[] = [];
    for (let i = 0; i < trailSegments - 1; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, b, c, b, d, c);
    }
    trailGeo.setIndex(indices);
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const trailMesh = new THREE.Mesh(trailGeo, trailMat);
    trailMesh.frustumCulled = false;
    this.scene.add(trailMesh);

    return { ballMesh, ballShadow, trailMesh, trailPositions };
  }

  private buildAimHelpers(): {
    aimGroup: THREE.Group;
    aimArrowLine: THREE.Line;
    aimShaftMesh: THREE.Mesh;
    aimHeadMesh: THREE.Mesh;
    aimShadowMesh: THREE.Mesh;
    aimPowerRing: THREE.Mesh;
    aimPassRing: THREE.Mesh;
  } {
    const aimGroup = new THREE.Group();

    // Legacy line reference kept for compatibility
    const lineGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 1.4, 0),
      new THREE.Vector3(0, 1.4, -60),
    ]);
    const lineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      toneMapped: false,
      opacity: 0.95,
    });
    const aimArrowLine = new THREE.Line(lineGeo, lineMat);
    aimGroup.add(aimArrowLine);

    // Bold 3D Drop-Shadow Ribbon under the aim arrow for high contrast on turf
    const shadowGeo = new THREE.PlaneGeometry(10, 1);

    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x020617,
      transparent: true,
      toneMapped: false,
      opacity: 0.65,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const aimShadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
    aimShadowMesh.visible = false;
    aimShadowMesh.renderOrder = 1;
    aimGroup.add(aimShadowMesh);

    // Bold 3D Aim Arrow Shaft (scales dynamically with pull power)
    const shaftGeo = new THREE.PlaneGeometry(5.8, 1);

    const shaftMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      toneMapped: false,
      opacity: 0.96,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const aimShaftMesh = new THREE.Mesh(shaftGeo, shaftMat);
    aimShaftMesh.visible = false;
    aimShaftMesh.renderOrder = 2;
    aimGroup.add(aimShaftMesh);

    // Bold 3D Arrowhead Cone/Triangle on the turf
    const headGeo = new THREE.ConeGeometry(6.8, 14, 3);
    headGeo.rotateX(Math.PI / 2);
    const headMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      toneMapped: false,
      opacity: 0.98,
      depthWrite: false,
    });
    const aimHeadMesh = new THREE.Mesh(headGeo, headMat);
    aimHeadMesh.visible = false;
    aimHeadMesh.renderOrder = 3;
    aimGroup.add(aimHeadMesh);

    // Selected player power gauge ring
    const pRingGeo = new THREE.RingGeometry(23, 29, 36);
    pRingGeo.rotateX(-Math.PI / 2);
    const pRingMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      side: THREE.DoubleSide,
      transparent: true,
      toneMapped: false,
      opacity: 0.92,
    });
    const aimPowerRing = new THREE.Mesh(pRingGeo, pRingMat);
    aimPowerRing.position.y = 0.8;
    aimGroup.add(aimPowerRing);

    // Pass target teammate highlight ring (glowing double aura)
    const passRingGeo = new THREE.RingGeometry(23, 32, 36);
    passRingGeo.rotateX(-Math.PI / 2);
    const passRingMat = new THREE.MeshBasicMaterial({
      color: 0x10b981,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.95,
    });
    const aimPassRing = new THREE.Mesh(passRingGeo, passRingMat);
    aimPassRing.position.y = 0.95;
    aimPassRing.visible = false;
    aimGroup.add(aimPassRing);

    // Trajectory forecast spheres on turf (larger & high-contrast)
    const dotGeo = new THREE.SphereGeometry(3.2, 10, 10);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1 - i / 16,
      });
      const dot = new THREE.Mesh(dotGeo, mat);
      dot.visible = false;
      this.scene.add(dot);
      this.trajDots.push(dot);
    }

    const ballDotGeo = new THREE.SphereGeometry(3.0, 10, 10);
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x38bdf8,
        transparent: true,
        opacity: 1 - i / 16,
      });
      const dot = new THREE.Mesh(ballDotGeo, mat);
      dot.visible = false;
      this.scene.add(dot);
      this.ballTrajDots.push(dot);
    }

    this.scene.add(aimGroup);
    return {
      aimGroup,
      aimArrowLine,
      aimShaftMesh,
      aimHeadMesh,
      aimShadowMesh,
      aimPowerRing,
      aimPassRing,
    };
  }

  private buildParticles(): {
    particleMesh: THREE.Points;
    particlePositions: Float32Array;
    confettiMesh: THREE.Points;
    confettiPositions: Float32Array;
    confettiColors: Float32Array;
    contactShockwaveRing: THREE.Mesh;
  } {
    const count = 24;
    const particlePositions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      particlePositions[i * 3 + 1] = -100;
      this.particleVelocities.push({ vx: 0, vy: 0, vz: 0, life: 0 });
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xfbbf24,
      size: 5.5,
      transparent: true,
      opacity: 0.9,
    });
    const particleMesh = new THREE.Points(geo, mat);
    this.scene.add(particleMesh);

    // 3D Goal Celebration Confetti & Spark Particles (vertex colored)
    const confettiCount = 96;
    const confettiPositions = new Float32Array(confettiCount * 3);
    const confettiColors = new Float32Array(confettiCount * 3);
    for (let i = 0; i < confettiCount; i++) {
      confettiPositions[i * 3 + 1] = -100;
      confettiColors[i * 3] = 1;
      confettiColors[i * 3 + 1] = 0.8;
      confettiColors[i * 3 + 2] = 0.2;
      this.confettiVelocities.push({ vx: 0, vy: 0, vz: 0, life: 0 });
    }
    const confettiGeo = new THREE.BufferGeometry();
    confettiGeo.setAttribute('position', new THREE.BufferAttribute(confettiPositions, 3));
    confettiGeo.setAttribute('color', new THREE.BufferAttribute(confettiColors, 3));
    const confettiMat = new THREE.PointsMaterial({
      size: 6.8,
      vertexColors: true,
      transparent: true,
      opacity: 0.95,
    });
    const confettiMesh = new THREE.Points(confettiGeo, confettiMat);
    this.scene.add(confettiMesh);

    // Expanding 3D Foot-to-Ball Contact Shockwave Ring
    const ringGeo = new THREE.RingGeometry(10, 14, 28);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    const contactShockwaveRing = new THREE.Mesh(ringGeo, ringMat);
    contactShockwaveRing.visible = false;
    this.scene.add(contactShockwaveRing);

    return {
      particleMesh,
      particlePositions,
      confettiMesh,
      confettiPositions,
      confettiColors,
      contactShockwaveRing,
    };
  }

  private applyStadiumAtmosphere(stadiumTime: StadiumTimeOfDay): void {
    if (this.currentStadiumTime === stadiumTime) return;
    this.currentStadiumTime = stadiumTime;
    this.towerGlow.opacity = stadiumTime === 'day' ? .06 : stadiumTime === 'dusk' ? .55 : .86;
    this.renderer.toneMappingExposure = stadiumTime === 'day' ? 1 : stadiumTime === 'dusk' ? 1.08 : 1.17;

    if (stadiumTime === 'day') {
      const sky = new THREE.Color(0x38bdf8);
      this.scene.background = sky;
      this.scene.fog = new THREE.FogExp2(0x9dd8ff, 0.00016);
      this.sunLight.color.setHex(0xfffbeb);
      this.sunLight.intensity = 2.85;
      this.sunLight.position.set(220, 520, 180);
      this.hemiLight.color.setHex(0xe0f2fe);
      this.hemiLight.groundColor.setHex(0x14532d);
      this.hemiLight.intensity = 1.23;
      for (const p of this.floodlightPanels) p.emissiveIntensity = 0.25;
    } else if (stadiumTime === 'dusk') {
      const sky = new THREE.Color(0x1e1b4b);
      this.scene.background = sky;
      this.scene.fog = new THREE.FogExp2(0x432a48, 0.00024);
      this.sunLight.color.setHex(0xffbb86);
      this.sunLight.intensity = 2.92;
      this.sunLight.position.set(-280, 340, 140);
      this.hemiLight.color.setHex(0xc4deff);
      this.hemiLight.groundColor.setHex(0x1e1b4b);
      this.hemiLight.intensity = 1.52;
      for (const p of this.floodlightPanels) p.emissiveIntensity = 1.6;
    } else {
      // night
      const sky = new THREE.Color(0x060a12);
      this.scene.background = sky;
      this.scene.fog = new THREE.FogExp2(0x081831, 0.00026);
      this.sunLight.color.setHex(0xf8fafc);
      this.sunLight.intensity = 3.18;
      this.sunLight.position.set(160, 460, 200);
      this.hemiLight.color.setHex(0x9dcaff);
      this.hemiLight.groundColor.setHex(0x0f291e);
      this.hemiLight.intensity = 1.17;
      for (const p of this.floodlightPanels) p.emissiveIntensity = 2.5;
    }
  }

  /**
   * Builds a 3D glowing Target Ring inside the top goal mouth for the "Frikik & Hedef" training mode.
   */
  private buildFreeKickTargetRing(): void {
    const group = new THREE.Group();
    group.visible = false;

    const outerGeo = new THREE.TorusGeometry(13.5, 1.75, 14, 36);
    const outerMat = new THREE.MeshStandardMaterial({
      color: 0xfbbf24,
      emissive: new THREE.Color(0xf59e0b),
      emissiveIntensity: 1.35,
      roughness: 0.25,
      metalness: 0.35,
    });
    const outerTorus = new THREE.Mesh(outerGeo, outerMat);
    group.add(outerTorus);

    const innerGeo = new THREE.TorusGeometry(7.2, 0.95, 12, 28);
    const innerMat = new THREE.MeshBasicMaterial({
      color: 0x22d3ee,
      transparent: true,
      opacity: 0.92,
    });
    const innerTorus = new THREE.Mesh(innerGeo, innerMat);
    group.add(innerTorus);

    const centerDiscGeo = new THREE.CircleGeometry(12.2, 28);
    const centerDiscMat = new THREE.MeshBasicMaterial({
      color: 0xfbbf24,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const centerDisc = new THREE.Mesh(centerDiscGeo, centerDiscMat);
    group.add(centerDisc);

    this.targetRingGroup = group;
    this.targetOuterMat = outerMat;
    this.targetInnerMat = innerMat;
    this.scene.add(group);
  }

  /**
   * Dynamically applies Graphics Quality ('low' | 'medium' | 'high') to pixelRatio, shadowMap, crowd count, and turf bumpMap.
   */
  private applyGraphicsQuality(quality: GraphicsQuality): void {
    if (this.currentGraphicsQuality === quality) return;
    this.currentGraphicsQuality = quality;

    if (this.isSoftwareGl) {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      if (this.turfMesh) {
        const mat = this.turfMesh.material as THREE.MeshStandardMaterial;
        mat.bumpMap = null;
        mat.needsUpdate = true;
      }
      if (this.crowdMesh) {
        this.crowdMesh.count = Math.floor(this.crowdCount * 0.5);
      }
      return;
    }

    const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;

    if (quality === 'low') {
      this.renderer.setPixelRatio(1);
      this.renderer.shadowMap.enabled = false;
      this.sunLight.castShadow = false;
      if (this.turfMesh) {
        this.turfMesh.receiveShadow = false;
        const tMat = this.turfMesh.material as THREE.MeshStandardMaterial;
        tMat.bumpMap = null;
        tMat.bumpScale = 0;
        tMat.needsUpdate = true;
      }
      if (this.crowdMesh) {
        this.crowdMesh.count = Math.floor(this.crowdCount * 0.5);
      }
    } else if (quality === 'medium') {
      this.renderer.setPixelRatio(Math.min(dpr, 1.5));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(512, 512);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
      if (this.turfMesh) {
        this.turfMesh.receiveShadow = true;
        const tMat = this.turfMesh.material as THREE.MeshStandardMaterial;
        tMat.bumpMap = this.turfBumpMap;
        tMat.bumpScale = 0.65;
        tMat.needsUpdate = true;
      }
      if (this.crowdMesh) {
        this.crowdMesh.count = this.crowdCount;
      }
    } else {
      // 'high'
      this.renderer.setPixelRatio(Math.min(dpr, 2));
      this.renderer.shadowMap.enabled = true;
      this.sunLight.castShadow = true;
      this.sunLight.shadow.mapSize.set(1024, 1024);
      if (this.sunLight.shadow.map) {
        this.sunLight.shadow.map.dispose();
        this.sunLight.shadow.map = null;
      }
      if (this.turfMesh) {
        this.turfMesh.receiveShadow = true;
        const tMat = this.turfMesh.material as THREE.MeshStandardMaterial;
        tMat.bumpMap = this.turfBumpMap;
        tMat.bumpScale = 0.9;
        tMat.needsUpdate = true;
      }
      if (this.crowdMesh) {
        this.crowdMesh.count = this.crowdCount;
      }
    }

    this.renderer.shadowMap.needsUpdate = true;
    if (this.lastWidth > 0 && this.lastHeight > 0) {
      this.renderer.setSize(this.lastWidth, this.lastHeight, false);
    }
  }

  /**
   * Updates all 3D footballer animations, ball physics visuals, deformable nets, stadium crowd, and camera.
   */
  public updateAndRender(params: Pitch3DSceneUpdateParams): void {
    if (this.disposed || this.isContextLost) return;

    const {
      disks,
      teamA,
      teamB,
      turn,
      turnMode,
      passReceiverPlayerIndex,
      phase,
      lastScoringTeam,
      replayMode,
      scorerDiskIdx,
      aimState,
      botAimInfo,
      closingDefenderIndices,
      cameraShake,
      stadiumTime,
      cameraMode,
      graphicsQuality,
      freeKickTarget,
      score,
      playerStamina,
      ballStyle,
      ringStyle,
      dt,
    } = params;

    const safeDt = Number.isFinite(dt) ? Math.max(0.001, Math.min(0.1, dt)) : 0.016;
    this.elapsedTime += safeDt;
    if (graphicsQuality) {
      this.applyGraphicsQuality(graphicsQuality);
    }
    this.applyStadiumAtmosphere(stadiumTime);
    if (score) {
      this.updateJumbotronScore(teamA, teamB, score);
    }

    // Update 3D Free Kick Target Ring visibility & pulse
    if (this.targetRingGroup) {
      if (freeKickTarget && freeKickTarget.active) {
        this.targetRingGroup.visible = true;
        this.targetRingGroup.position.set(
          toWorldX(freeKickTarget.x),
          freeKickTarget.zHeight,
          toWorldZ(PITCH_TOP) + 1.5
        );
        const pulse = 1 + Math.sin(this.elapsedTime * 6.5) * 0.07;
        this.targetRingGroup.scale.set(pulse, pulse, 1);
        this.targetRingGroup.rotation.z = this.elapsedTime * 1.4;
        if (this.targetOuterMat && this.targetInnerMat) {
          if (freeKickTarget.hitFlash) {
            this.targetOuterMat.color.setHex(0x10b981);
            this.targetOuterMat.emissive.setHex(0x10b981);
            this.targetOuterMat.emissiveIntensity = 2.4;
            this.targetInnerMat.color.setHex(0xffffff);
          } else {
            this.targetOuterMat.color.setHex(0xfbbf24);
            this.targetOuterMat.emissive.setHex(0xf59e0b);
            this.targetOuterMat.emissiveIntensity = 1.35 + Math.sin(this.elapsedTime * 8) * 0.35;
            this.targetInnerMat.color.setHex(0x22d3ee);
          }
        }
      } else {
        this.targetRingGroup.visible = false;
      }
    }

    const teamSize = getTeamSizeFromDisks(disks);

    // Rebuild player kits if teams or teamSize changed
    if (
      teamA.id !== this.currentTeamAId ||
      teamB.id !== this.currentTeamBId ||
      teamSize !== this.currentTeamSize
    ) {
      this.buildPlayers(teamA, teamB, teamSize);
    }

    // Apply cosmetic ball tint
    const ballMat = this.ballMesh.material as THREE.MeshStandardMaterial;
    if (ballStyle === 'gold') {
      ballMat.color.setHex(0xfde047);
      ballMat.metalness = 0.35;
    } else if (ballStyle === 'neon') {
      ballMat.color.setHex(0x38bdf8);
      ballMat.metalness = 0.22;
    } else {
      ballMat.color.setHex(0xffffff);
      ballMat.metalness = 0.08;
    }

    // Scroll perimeter LED ad boards subtly & wave corner flags
    if (this.ledTexture) {
      this.ledTexture.offset.x = (this.elapsedTime * 0.03) % 1;
    }
    for (let cIdx = 0; cIdx < this.cornerFlagClothMeshes.length; cIdx++) {
      this.cornerFlagClothMeshes[cIdx].rotation.y =
        Math.sin(this.elapsedTime * 4.5 + cIdx * 1.4) * 0.28;
    }

    const ball = disks[disks.length - 1];
    const ballWx = ball ? toWorldX(ball.x) : 0;
    const ballWz = ball ? toWorldZ(ball.y) : 0;
    const ballWy = ball ? (ball.z ?? 0) : 0;
    const ballSpeed = ball ? Math.hypot(ball.vx, ball.vy) : 0;

    // Flash LED perimeter boards when moving ball impacts side or end walls, and decay in 0.3s
    if (ball && ballSpeed > 65 && phase === 'move') {
      const hitSideWall =
        ball.x <= PITCH_LEFT + ball.r + 2.5 || ball.x >= PITCH_RIGHT - ball.r - 2.5;
      const hitEndWall =
        (ball.y <= PITCH_TOP + ball.r + 2.5 || ball.y >= PITCH_BOTTOM - ball.r - 2.5) &&
        (ball.x < CENTER_X - GOAL_W * 0.5 || ball.x > CENTER_X + GOAL_W * 0.5);
      if (hitSideWall || hitEndWall) {
        this.ledFlashTimer = 0.3;
      }
    }
    if (this.ledMat) {
      if (this.ledFlashTimer > 0) {
        this.ledFlashTimer = Math.max(0, this.ledFlashTimer - safeDt);
        this.ledMat.emissiveIntensity = 0.55 + (this.ledFlashTimer / 0.3) * 1.6;
      } else {
        this.ledMat.emissiveIntensity = 0.55;
      }
    }

    // 1. Update 3D Ball position, rolling rotation, loft shadow, and speed trail
    if (ball) {
      this.ballMesh.position.set(ballWx, BALL_RADIUS * 1.02 + ballWy, ballWz);

      // Roll rotation perpendicular to velocity vector (vx, vz) using pre-allocated vector
      if (ballSpeed > 5) {
        _rollAxis.set(ball.vy, 0, -ball.vx).normalize();
        const rollAngle = (ballSpeed * dt) / (BALL_RADIUS * 1.02);
        this.ballMesh.rotateOnWorldAxis(_rollAxis, rollAngle);
      }

      this.ballShadow.position.set(ballWx + ballWy * 0.14, 0.32, ballWz + ballWy * 0.14);
      const shadowScale = Math.max(0.48, 1 - ballWy / 110);
      this.ballShadow.scale.set(shadowScale, 1, shadowScale);
      (this.ballShadow.material as THREE.MeshBasicMaterial).opacity = 0.58 * shadowScale;

      // Update ball trail ribbon on all passes and shots (visible from ballSpeed > 65)
      this.ballHistory.unshift({
        x: ballWx,
        y: BALL_RADIUS * 1.02 + ballWy,
        z: ballWz,
      });
      if (this.ballHistory.length > 12) this.ballHistory.pop();

      const trailMat = this.ballTrailMesh.material as THREE.MeshBasicMaterial;
      if ((ballSpeed > 65 || replayMode === 'replay') && this.ballHistory.length >= 2) {
        trailMat.color.setHex(ballSpeed > 320 ? 0xfbbf24 : 0x38bdf8);
        trailMat.opacity =
          replayMode === 'replay'
            ? 0.65
            : Math.min(0.68, Math.max(0.22, (ballSpeed - 65) / 420));
        const perpX = -ball.vy / (ballSpeed || 1);
        const perpZ = ball.vx / (ballSpeed || 1);

        for (let i = 0; i < 12; i++) {
          const pt = this.ballHistory[Math.min(i, this.ballHistory.length - 1)];
          const halfW = BALL_RADIUS * 0.85 * (1 - i / 12.5);
          const idx = i * 6;
          this.ballTrailPositions[idx] = pt.x + perpX * halfW;
          this.ballTrailPositions[idx + 1] = pt.y;
          this.ballTrailPositions[idx + 2] = pt.z + perpZ * halfW;
          this.ballTrailPositions[idx + 3] = pt.x - perpX * halfW;
          this.ballTrailPositions[idx + 4] = pt.y;
          this.ballTrailPositions[idx + 5] = pt.z - perpZ * halfW;
        }
        this.ballTrailMesh.geometry.attributes.position.needsUpdate = true;
      } else {
        trailMat.opacity = 0;
      }
    }

    // 2. Update 3D Articulated Footballers & Procedural Animations
    this.selectedMarker.visible = this.receiverMarker.visible = false;
    const totalPlayers = Math.min(this.playerRigs.length, disks.length - 1);
    for (let i = 0; i < totalPlayers; i++) {
      const d = disks[i];
      const rig = this.playerRigs[i];
      if (!d || !rig) continue;

      const wx = toWorldX(d.x);
      const wz = toWorldZ(d.y);
      const stepX = wx - rig.root.position.x;
      const sideSpeed = Math.abs(stepX) < 12 ? Math.abs(stepX) / safeDt : 0;
      rig.root.position.set(wx, 0, wz);

      const speed = Math.hypot(d.vx, d.vy);
      const isUserTeam = d.teamIndex === 0;
      const pIdx = d.playerIndex ?? (i % teamSize);

      // Update overhead 3D stamina bar
      const stamVal =
        playerStamina && d.teamIndex !== undefined && playerStamina[d.teamIndex]?.[pIdx] !== undefined
          ? playerStamina[d.teamIndex][pIdx]
          : 100;
      const stamRatio = Math.max(0.15, Math.min(1, stamVal / 100));
      rig.staminaFillMesh.scale.x = stamRatio;
      rig.staminaFillMesh.position.x = -(1 - stamRatio) * 6.1;
      if (stamVal > 65) {
        rig.staminaFillMat.color.setHex(0x22c55e);
      } else if (stamVal > 38) {
        rig.staminaFillMat.color.setHex(0xeab308);
      } else {
        rig.staminaFillMat.color.setHex(0xef4444);
      }

      // Smoothly orient player toward movement direction, aim direction, or toward the ball
      const localSelectedIdx =
        aimState.selectedPlayerIdx >= teamSize
          ? aimState.selectedPlayerIdx % teamSize
          : aimState.selectedPlayerIdx;
      let targetYaw: number;
      if (
        d.teamIndex === turn &&
        (phase === 'aim' || phase === 'penalty_aim') &&
        aimState.isDragging &&
        localSelectedIdx === pIdx
      ) {
        targetYaw = Math.atan2(aimState.aimDirX, aimState.aimDirY);
      } else if (speed > 10) {
        targetYaw = Math.atan2(d.vx, d.vy);
      } else {
        targetYaw = Math.atan2(ballWx - wx, ballWz - wz);
      }

      // Shortest-angle smooth interpolation for body yaw
      let diffYaw = targetYaw - rig.bodyPivot.rotation.y;
      while (diffYaw > Math.PI) diffYaw -= Math.PI * 2;
      while (diffYaw < -Math.PI) diffYaw += Math.PI * 2;
      rig.bodyPivot.rotation.y += diffYaw * Math.min(1, dt * 12);

      // Determine active animation state
      let anim = d.animState || 'idle';
      if (phase === 'goal_pause' && lastScoringTeam !== null) {
        const scoredTeamIdx = lastScoringTeam === 1 ? 0 : 1;
        anim = d.teamIndex === scoredTeamIdx ? 'celebrate' : 'sad';
      }

      // Reset default pose targets (never scale bodyPivot; use rotation & position only)
      let bodyX = 0;
      let bodyY = 0;
      let bodyPitch = 0;
      let bodyRoll = 0;
      let leftLegX = 0;
      let rightLegX = 0;
      let leftArmX = 0;
      let rightArmX = 0;
      let leftKneeX = 0.12;
      let rightKneeX = 0.12;
      let elbowX = -0.27;
      let stance = 0.05;
      let leftArmZ = -0.15;
      let rightArmZ = 0.15;
      let headPitch = 0;

      if (anim === 'dive_left' || anim === 'dive_right') {
        // Lateral goalkeeper dive by rotating torso horizontally toward the ball (no scale stretching!)
        const dir = anim === 'dive_left' ? 1 : -1;
        const diveProgress = Math.max(0, Math.min(1, 1 - (d.animTimer ?? 0.25) / 0.52));
        const arc = Math.sin(diveProgress * Math.PI);
        bodyRoll = dir * (1.25 * arc + 0.15);
        bodyX = -dir * 6.5 * arc;
        bodyY = 2.5 + 4.0 * arc;
        // Both arms reach overhead toward the dive side (no T-pose stretching)
        leftArmX = -2.45 * arc;
        rightArmX = -2.45 * arc;
        leftArmZ = 0.22;
        rightArmZ = -0.22;
        leftLegX = 0.18 * arc;
        rightLegX = -0.18 * arc;
      } else if (anim === 'save') {
        const saveArc = Math.sin(Math.max(0, Math.min(1, (d.animTimer ?? 0.2) / 0.42)) * Math.PI);
        bodyY = 1.8 * saveArc;
        bodyPitch = -0.12 * saveArc;
        leftArmX = -1.75 * saveArc;
        rightArmX = -1.75 * saveArc;
        leftArmZ = 0.32;
        rightArmZ = -0.32;
      } else if (anim === 'kick') {
        const t = (d.animTimer ?? 0.25) / 0.48;
        rightLegX = -Math.sin(t * Math.PI) * 1.35; // High follow-through kick
        rightKneeX = 0.48 * t;
        leftKneeX = 0.35;
        leftLegX = -0.16;
        bodyRoll = 0.12;
        elbowX = -0.65;
        leftArmX = -0.75;
        rightArmX = 0.55;
        bodyPitch = -0.18;
      } else if (anim === 'pass') {
        const t = (d.animTimer ?? 0.2) / 0.35;
        rightLegX = -Math.sin(t * Math.PI) * 0.85;
        leftArmZ = -0.35;
        rightArmZ = 0.35;
        rightKneeX = 0.32 * t;
      } else if (anim === 'tackle') {
        rightLegX = -1.15;
        leftLegX = 0.55;
        bodyPitch = -0.35;
        bodyY = -3.0;
        leftArmX = -0.6;
        rightArmX = -0.6;
      } else if (anim === 'stumble') {
        const wobble = Math.sin(this.elapsedTime * 18) * 0.45;
        bodyRoll = wobble;
        bodyPitch = 0.42;
        leftArmZ = 0.85;
        rightArmZ = -0.85;
      } else if (anim === 'celebrate') {
        const jumpPhase = this.elapsedTime * 9 + i * 0.9;
        bodyY = Math.max(0, Math.sin(jumpPhase)) * 9.5;
        leftArmZ = 2.4 + Math.sin(jumpPhase * 1.5) * 0.25;
        rightArmZ = -2.4 - Math.sin(jumpPhase * 1.5) * 0.25;
        leftLegX = Math.sin(jumpPhase) * 0.35;
        rightLegX = -Math.sin(jumpPhase) * 0.35;
        rig.bodyPivot.rotation.y += safeDt * 3.2; // Joyful spin
      } else if (anim === 'sad') {
        headPitch = 0.55; // Head bowed in disappointment
        bodyPitch = 0.25;
        bodyY = -1.5;
        leftArmZ = 0.06;
        rightArmZ = -0.06;
      } else if (speed > 10 || anim === 'run') {
        const pace = Math.min(1, speed / 320);
        rig.runCycle += safeDt * (8 + 13 * pace);
        const stride = Math.sin(rig.runCycle);
        const swing = stride * (0.32 + 0.48 * pace);
        const recovery = Math.cos(rig.runCycle);
        leftKneeX = 0.18 + Math.max(0, -recovery) * (0.46 + pace);
        rightKneeX = 0.18 + Math.max(0, recovery) * (0.46 + pace);
        leftLegX = swing - leftKneeX * 0.48;
        rightLegX = -swing - rightKneeX * 0.48;
        leftArmX = 0.28 - swing * 0.85;
        rightArmX = 0.28 + swing * 0.85;
        elbowX = -0.72 - 0.58 * pace;
        bodyPitch = 0.08 + pace * 0.14;
        headPitch = -bodyPitch * 0.65;
        bodyRoll = stride * 0.04;
        bodyY = (1 - Math.abs(stride)) * (0.55 + pace);
      } else if (rig.roleId === 1) {
        // Keep eyes on the ball during lateral goal-line footwork.
        const pace = Math.min(1, sideSpeed / 85);
        rig.runCycle += safeDt * (3 + 12 * pace);
        const shuffle = Math.sin(rig.runCycle) * pace;
        stance = 0.22 + Math.abs(shuffle) * 0.14;
        leftKneeX = 0.62 + Math.max(0, shuffle) * 0.56;
        rightKneeX = 0.62 + Math.max(0, -shuffle) * 0.56;
        leftLegX = -leftKneeX * 0.6;
        rightLegX = -rightKneeX * 0.6;
        leftArmZ = -0.69;
        rightArmZ = 0.69;
        elbowX = -0.85;
        bodyPitch = 0.14;
        headPitch = -0.15;
        bodyY = -0.9 + Math.abs(shuffle) * 0.55;
        bodyRoll = -shuffle * 0.055;
      } else {
        const breath = Math.sin(this.elapsedTime * 3.2 + i * 0.7);
        bodyY = breath * 0.25;
        bodyRoll = breath * 0.025;
        leftLegX = -0.12;
        rightLegX = -0.04;
        leftArmZ = -0.17 - breath * 0.04;
        rightArmZ = -leftArmZ;
      }

      // Smoothly damp limbs and torso back toward target pose (returns keeper to upright idle after dive)
      const damp = 1 - Math.exp(-safeDt * 21);
      rig.leftKnee.rotation.x += (leftKneeX - rig.leftKnee.rotation.x) * damp;
      rig.rightKnee.rotation.x += (rightKneeX - rig.rightKnee.rotation.x) * damp;
      rig.leftElbow.rotation.x += (elbowX - rig.leftElbow.rotation.x) * damp;
      rig.rightElbow.rotation.x += (elbowX - rig.rightElbow.rotation.x) * damp;
      rig.leftLegPivot.rotation.z += (-stance - rig.leftLegPivot.rotation.z) * damp;
      rig.rightLegPivot.rotation.z += (stance - rig.rightLegPivot.rotation.z) * damp;
      rig.bodyPivot.position.x += (bodyX - rig.bodyPivot.position.x) * damp;
      rig.bodyPivot.position.y += (1.9 + bodyY - rig.bodyPivot.position.y) * damp;
      rig.bodyPivot.rotation.x += (bodyPitch - rig.bodyPivot.rotation.x) * damp;
      rig.bodyPivot.rotation.z += (bodyRoll - rig.bodyPivot.rotation.z) * damp;
      rig.leftLegPivot.rotation.x += (leftLegX - rig.leftLegPivot.rotation.x) * damp;
      rig.rightLegPivot.rotation.x += (rightLegX - rig.rightLegPivot.rotation.x) * damp;
      rig.leftArmPivot.rotation.x += (leftArmX - rig.leftArmPivot.rotation.x) * damp;
      rig.rightArmPivot.rotation.x += (rightArmX - rig.rightArmPivot.rotation.x) * damp;
      rig.leftArmPivot.rotation.z += (leftArmZ - rig.leftArmPivot.rotation.z) * damp;
      rig.rightArmPivot.rotation.z += (rightArmZ - rig.rightArmPivot.rotation.z) * damp;
      rig.headGroup.rotation.x += (headPitch - rig.headGroup.rotation.x) * damp;

      // Update tactical ground ring color/opacity & selected player glow
      const isPassTarget = aimState.isDragging && aimState.passTargetDiskIdx === i;
      const isPassReceiverLocked =
        turnMode === 'PASS_RECEIVER_ONLY' &&
        d.teamIndex === turn &&
        pIdx === passReceiverPlayerIndex;
      const isSelected =
        d.teamIndex === turn &&
        (phase === 'aim' || phase === 'penalty_aim') &&
        localSelectedIdx === pIdx;
      const isClosingDef = closingDefenderIndices.includes(i);
      const isGoalScorerHighlight =
        phase === 'goal_pause' && scorerDiskIdx !== null && scorerDiskIdx === i;

      const receiving = isPassTarget || isPassReceiverLocked;
      if (receiving || isSelected) {
        const marker = receiving ? this.receiverMarker : this.selectedMarker;
        marker.visible = true;
        marker.position.set(wx, 47 + Math.sin(this.elapsedTime * 4) * 2, wz);
      }
      rig.glowRing.visible = receiving || isSelected || isGoalScorerHighlight;
      if (receiving) {
        rig.baseRingMat.color.setHex(0x10b981);
        rig.baseRingMat.opacity = 0.98;
        const pulse = 1.05 + Math.sin(this.elapsedTime * 9) * 0.16;
        rig.baseRing.scale.set(pulse, 1, pulse);
        rig.glowRingMat.color.setHex(0x10b981);
        rig.glowRingMat.opacity = 0.38 + Math.sin(this.elapsedTime * 9) * 0.15;
        rig.glowRing.scale.set(pulse * 1.12, 1, pulse * 1.12);
        rig.jerseyMat.emissive.setHex(0x10b981);
        rig.jerseyMat.emissiveIntensity = 0.28;
      } else if (isSelected || isGoalScorerHighlight) {
        const selHex =
          turn === 1
            ? 0x22d3ee
            : ringStyle === 'flame'
            ? 0xf97316
            : ringStyle === 'emerald'
            ? 0x10b981
            : 0xfbbf24;
        rig.baseRingMat.color.setHex(selHex);
        rig.baseRingMat.opacity = 0.98;
        const pulse = 1.06 + Math.sin(this.elapsedTime * 7) * 0.1;
        rig.baseRing.scale.set(pulse, 1, pulse);
        rig.glowRingMat.color.setHex(selHex);
        rig.glowRingMat.opacity = 0.36 + Math.sin(this.elapsedTime * 7) * 0.14;
        rig.glowRing.scale.set(pulse * 1.10, 1, pulse * 1.10);
        rig.jerseyMat.emissive.setHex(selHex);
        rig.jerseyMat.emissiveIntensity = 0.32 + Math.sin(this.elapsedTime * 7) * 0.12;
      } else if (isClosingDef) {
        rig.baseRingMat.color.setHex(0xf97316);
        rig.baseRingMat.opacity = 0.85;
        rig.baseRing.scale.set(1.0, 1.0, 1);
        rig.glowRingMat.opacity = 0;
        rig.jerseyMat.emissiveIntensity = 0;
      } else {
        const teamRingColor = isUserTeam
          ? this.currentTeamAColor || '#38bdf8'
          : this.currentTeamBColor || '#f43f5e';
        rig.baseRingMat.color.set(teamRingColor);
        rig.baseRingMat.opacity = d.teamIndex === turn ? 0.78 : 0.46;
        rig.baseRing.scale.set(1.0, 1.0, 1);
        rig.glowRingMat.opacity = 0;
        rig.jerseyMat.emissiveIntensity = 0;
      }
    }

    // 3. Update Deformable 3D Goal Nets
    for (const net of this.nets) {
      // Check if ball is physically inside this goal mouth right now
      const inGoalX = Math.abs(ballWx) < GOAL_W / 2;
      const inTopGoalZ = net.goalZ < 0 && ballWz < net.goalZ && ballWz > net.goalZ - GOAL_DEPTH - 8;
      const inBotGoalZ = net.goalZ > 0 && ballWz > net.goalZ && ballWz < net.goalZ + GOAL_DEPTH + 8;

      if (inGoalX && (inTopGoalZ || inBotGoalZ)) {
        net.impactX = ballWx;
        net.impactY = Math.max(6, Math.min(GOAL_HEIGHT - 4, BALL_RADIUS + ballWy));
        net.impactIntensity = Math.max(net.impactIntensity, Math.min(1.2, 0.45 + ballSpeed / 360));
      }

      if (net.impactIntensity > 0.01) {
        net.impactIntensity = Math.max(0, net.impactIntensity - dt * 1.45);
        const posAttr = net.mesh.geometry.attributes.position as THREE.BufferAttribute;
        const arr = posAttr.array as Float32Array;
        const base = net.basePositions;
        const dirSign = net.goalZ < 0 ? -1 : 1;
        const wave = Math.sin(this.elapsedTime * 24) * net.impactIntensity;

        for (let k = 0; k < arr.length; k += 3) {
          const bx = base[k];
          const by = base[k + 1];
          const bz = base[k + 2];

          // Keep front goal-post line pinned; deform back/side net mesh
          const distFromFront = Math.abs(bz - net.goalZ);
          if (distFromFront < 1.5) {
            arr[k] = bx;
            arr[k + 1] = by;
            arr[k + 2] = bz;
            continue;
          }

          const dImpact = Math.hypot(bx - net.impactX, by - net.impactY);
          const falloff = Math.exp(-dImpact * 0.032) * (distFromFront / GOAL_DEPTH);
          arr[k] = bx + (bx - net.impactX) * 0.14 * falloff * wave;
          arr[k + 1] = by + 3.5 * falloff * wave;
          arr[k + 2] = bz + dirSign * 14.0 * falloff * (0.55 * net.impactIntensity + 0.45 * Math.abs(wave));
        }
        posAttr.needsUpdate = true;
      }
    }

    // 4. Update Animated 3D Spectators & Goal Floodlight Wave (Throttled to ~15 FPS outside goal celebrations; static in 'low' quality except goal celebrations)
    if (this.crowdMesh && this.crowdBaseMatrices.length > 0) {
      const isGoalCelebration = phase === 'goal_pause';
      const isLowQuality = this.currentGraphicsQuality === 'low';
      this.crowdUpdateAccumulator += safeDt;

      if (isGoalCelebration || (!isLowQuality && this.crowdUpdateAccumulator >= 0.066)) {
        this.crowdUpdateAccumulator = 0;
        const activeCrowdCount = isLowQuality
          ? Math.floor(this.crowdCount * 0.5)
          : this.crowdCount;
        const step = this.isSoftwareGl || isLowQuality ? 2 : 1;
        const startOffset = Math.abs(Math.floor(this.elapsedTime * 60)) % step;

        for (let i = startOffset; i < activeCrowdCount; i += step) {
          const baseMat = this.crowdBaseMatrices[i];
          if (!baseMat) continue;
          const phaseVal = this.crowdPhases[i] || 0;
          const amp = isGoalCelebration ? 6.5 : 1.1;
          const freq = isGoalCelebration ? 11.0 : 3.2;
          const dy = Math.max(0, Math.sin(this.elapsedTime * freq + phaseVal)) * amp;
          _bounceTranslation.makeTranslation(0, dy, 0);
          _dummyMat.multiplyMatrices(_bounceTranslation, baseMat);
          this.crowdMesh.setMatrixAt(i, _dummyMat);
        }
        this.crowdMesh.instanceMatrix.needsUpdate = true;
      }

      const normal = stadiumTime === 'night' ? 2.5 : stadiumTime === 'dusk' ? 1.6 : .25;
      const glow = isGoalCelebration ? .8 + Math.sin(this.elapsedTime * 4) * .46 : 0;
      for (const p of this.floodlightPanels) p.emissiveIntensity = normal + glow;
    }

    // 5. Update 3D Aiming Visuals & Trajectory Dots
    this.updateAimVisuals(disks, turn, phase, aimState, botAimInfo);

    // 6. Update Kick/Impact Particles & Foot-to-Ball Contact Shockwave Ring
    if (this.contactShockwaveTimer > 0) {
      this.contactShockwaveTimer = Math.max(0, this.contactShockwaveTimer - dt);
      const progress = 1 - this.contactShockwaveTimer / 0.34;
      const s = 0.4 + progress * 2.1;
      this.contactShockwaveRing.scale.set(s, s, 1);
      (this.contactShockwaveRing.material as THREE.MeshBasicMaterial).opacity =
        (1 - progress) * 0.88;
      if (this.contactShockwaveTimer <= 0) {
        this.contactShockwaveRing.visible = false;
      }
    }

    let anyActiveParticle = false;
    for (let i = 0; i < this.particleVelocities.length; i++) {
      const p = this.particleVelocities[i];
      if (p.life > 0) {
        p.life -= dt;
        anyActiveParticle = true;
        const idx = i * 3;
        this.particlePositions[idx] += p.vx * dt;
        this.particlePositions[idx + 1] += p.vy * dt;
        this.particlePositions[idx + 2] += p.vz * dt;
        p.vy -= 320 * dt;
        if (this.particlePositions[idx + 1] < 0.5) {
          this.particlePositions[idx + 1] = 0.5;
          p.vy = -p.vy * 0.4;
        }
      } else {
        this.particlePositions[i * 3 + 1] = -100;
      }
    }
    if (anyActiveParticle) {
      this.particleMesh.geometry.attributes.position.needsUpdate = true;
    }

    // Update 3D Goal Celebration Confetti & Spark Particles
    let anyActiveConfetti = false;
    for (let i = 0; i < this.confettiVelocities.length; i++) {
      const c = this.confettiVelocities[i];
      if (c.life > 0) {
        c.life -= safeDt;
        anyActiveConfetti = true;
        const idx = i * 3;
        const flutter = Math.sin(this.elapsedTime * 10 + i) * 14;
        this.confettiPositions[idx] += (c.vx + flutter) * safeDt;
        this.confettiPositions[idx + 1] += c.vy * safeDt;
        this.confettiPositions[idx + 2] += c.vz * safeDt;
        c.vy -= 185 * safeDt;
        c.vx *= 0.985;
        c.vz *= 0.985;
        if (this.confettiPositions[idx + 1] < 0.8) {
          this.confettiPositions[idx + 1] = 0.8;
          c.vy = -c.vy * 0.28;
        }
      } else {
        this.confettiPositions[i * 3 + 1] = -100;
      }
    }
    if (anyActiveConfetti) {
      this.confettiMesh.geometry.attributes.position.needsUpdate = true;
    }

    // 7. Update Dynamic 3D Camera (6 Perspectives, Ball Tracking, Goal Replay & Celebration, Pinch-Zoom, Penalty Action)
    const scorerDisk =
      scorerDiskIdx !== undefined && scorerDiskIdx !== null && disks[scorerDiskIdx]
        ? disks[scorerDiskIdx]
        : null;
    const teamOffsetForCam = turn === 1 ? teamSize : 0;
    const localSelForCam =
      aimState.selectedPlayerIdx >= teamSize
        ? aimState.selectedPlayerIdx % teamSize
        : aimState.selectedPlayerIdx;
    const selectedPlayerDisk =
      disks[teamOffsetForCam + localSelForCam] || null;
    this.updateDynamicCamera(
      ballWx,
      ballWy,
      ballWz,
      ballSpeed,
      phase,
      turn,
      selectedPlayerDisk,
      lastScoringTeam,
      replayMode || null,
      scorerDisk,
      cameraMode,
      cameraShake,
      safeDt,
      !!freeKickTarget?.active
    );

    this.renderer.render(this.scene, this.camera);
  }

  private updateAimVisuals(
    disks: Disk[],
    turn: number,
    phase: string,
    aimState: AimVisualState,
    botAimInfo?: Pitch3DSceneUpdateParams['botAimInfo']
  ): void {
    // Hide all trajectory dots and arrow meshes initially
    for (const d of this.trajDots) d.visible = false;
    for (const d of this.ballTrajDots) d.visible = false;
    this.aimPassRing.visible = false;
    this.aimShaftMesh.visible = false;
    this.aimHeadMesh.visible = false;
    this.aimShadowMesh.visible = false;

    const teamSize = getTeamSizeFromDisks(disks);

    if (phase === 'aim' || phase === 'penalty_aim') {
      const teamOffset = turn === 1 ? teamSize : 0;
      const localSelectedIdx =
        aimState.selectedPlayerIdx >= teamSize
          ? aimState.selectedPlayerIdx % teamSize
          : aimState.selectedPlayerIdx;
      const selectedDisk = disks[teamOffset + localSelectedIdx];
      const ball = disks[disks.length - 1];
      const anchorDisk = aimState.anchorAtBall && ball ? ball : selectedDisk;
      if (anchorDisk) {
        const sx = toWorldX(anchorDisk.x);
        const sz = toWorldZ(anchorDisk.y);
        this.aimPowerRing.visible = true;
        this.aimPowerRing.position.set(sx, 0.85, sz);
        const ringScale =
          1 +
          (aimState.isDragging
            ? aimState.powerRatio * 0.42
            : Math.sin(this.elapsedTime * 5) * 0.06);
        this.aimPowerRing.scale.set(ringScale, 1, ringScale);

        // High-contrast power color for both Player 1 (turn === 0) and Player 2 (turn === 1)
        // If dragging with pullDistance < 12px, show grey/dim Cancel Zone
        const isInCancelZone = aimState.isDragging && aimState.pullDistance < 12;
        const activeColorHex = isInCancelZone ? 0x9ca3af
          : aimState.passTargetDiskIdx !== null ? 0xff70ee
          : aimState.powerRatio >= 0.75 ? 0xff713d
          : aimState.powerRatio >= 0.42 ? 0xffe23a
          : 0xffffff;

        const pMat = this.aimPowerRing.material as THREE.MeshBasicMaterial;
        pMat.color.setHex(activeColorHex);
        pMat.opacity = isInCancelZone ? 0.45 : 0.92;

        if (aimState.isDragging && aimState.pullDistance > 2) {
          const pulseFlow = isInCancelZone ? 1 : 1 + Math.sin(this.elapsedTime * 11) * 0.08;
          const arrowLen = isInCancelZone
            ? 24 + aimState.pullDistance * 1.5
            : (44 + aimState.powerRatio * 108) * pulseFlow;
          const endX = sx + aimState.aimDirX * arrowLen;
          const endZ = sz + aimState.aimDirY * arrowLen;
          const midX = sx + aimState.aimDirX * (arrowLen * 0.5);
          const midZ = sz + aimState.aimDirY * (arrowLen * 0.5);
          const yaw = Math.atan2(aimState.aimDirX, aimState.aimDirY);

          this.aimArrowLine.visible = true;
          (this.aimArrowLine.material as THREE.LineBasicMaterial).color.setHex(activeColorHex);
          (this.aimArrowLine.material as THREE.LineBasicMaterial).opacity = isInCancelZone ? 0.4 : 0.95;
          const posAttr = this.aimArrowLine.geometry.attributes.position as THREE.BufferAttribute;
          posAttr.setXYZ(0, sx, 2.1, sz);
          posAttr.setXYZ(1, endX, 2.1, endZ);
          posAttr.needsUpdate = true;

          // Bold 3D Shadow Ribbon underneath
          this.aimShadowMesh.visible = true;
          this.aimShadowMesh.position.set(midX, 0.8, midZ);
          this.aimShadowMesh.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
          this.aimShadowMesh.scale.set(1 + aimState.powerRatio * 0.35, arrowLen, 1);

          // Bold 3D Arrow Shaft
          this.aimShaftMesh.visible = true;
          const shaftMat = this.aimShaftMesh.material as THREE.MeshBasicMaterial;
          shaftMat.color.setHex(activeColorHex);
          shaftMat.opacity = isInCancelZone ? 0.42 : 0.96;
          this.aimShaftMesh.position.set(midX, 1.55, midZ);
          this.aimShaftMesh.rotation.set(-Math.PI / 2, yaw, 0, 'YXZ');
          this.aimShaftMesh.scale.set(1 + aimState.powerRatio * 0.35, arrowLen, 1);

          // Bold 3D Arrow Head
          this.aimHeadMesh.visible = true;
          const headMat = this.aimHeadMesh.material as THREE.MeshBasicMaterial;
          headMat.color.setHex(activeColorHex);
          headMat.opacity = isInCancelZone ? 0.45 : 0.98;
          this.aimHeadMesh.position.set(endX, 1.85, endZ);
          this.aimHeadMesh.rotation.set(0, yaw, 0);
          const headScale = isInCancelZone ? 0.85 : 1.05 + aimState.powerRatio * 0.35;
          this.aimHeadMesh.scale.set(headScale, headScale, headScale);

          // Pass target highlight with pulsing aura (only when outside cancel zone)
          if (!isInCancelZone && aimState.passTargetDiskIdx !== null && disks[aimState.passTargetDiskIdx]) {
            const tm = disks[aimState.passTargetDiskIdx];
            this.aimPassRing.visible = true;
            this.aimPassRing.position.set(toWorldX(tm.x), 0.98, toWorldZ(tm.y));
            const passPulse = 1.08 + Math.sin(this.elapsedTime * 10) * 0.16;
            this.aimPassRing.scale.set(passPulse, 1, passPulse);
          }

          // Animated Trajectory dots (including wall-bounce points) for both Player 1 and Player 2
          if (!isInCancelZone && aimState.showShotDirection) {
            for (
              let i = 0;
              i < Math.min(this.trajDots.length, aimState.playerTrajectory.length);
              i++
            ) {
              const pt = aimState.playerTrajectory[i];
              const dot = this.trajDots[i];
              dot.visible = true;
              dot.position.set(toWorldX(pt.x), 1.9, toWorldZ(pt.y));
              const dotWave = 0.88 + 0.24 * Math.sin(this.elapsedTime * 12 - i * 0.65);
              dot.scale.setScalar(dotWave);
              (dot.material as THREE.MeshBasicMaterial).color.setHex(activeColorHex);
            }
            if (aimState.willHitBall) {
              for (
                let i = 0;
                i < Math.min(this.ballTrajDots.length, aimState.ballTrajectory.length);
                i++
              ) {
                const pt = aimState.ballTrajectory[i];
                const dot = this.ballTrajDots[i];
                dot.visible = true;
                dot.position.set(toWorldX(pt.x), 2.3, toWorldZ(pt.y));
                const dotWave = 0.95 + 0.28 * Math.sin(this.elapsedTime * 14 - i * 0.55);
                dot.scale.setScalar(dotWave);
                (dot.material as THREE.MeshBasicMaterial).color.setHex(
                  aimState.passTargetDiskIdx !== null ? 0xff70ee : 0xffffff
                );
              }
            }
          }
        } else {
          this.aimArrowLine.visible = false;
        }
      }
    } else if (phase === 'bot_aiming' && botAimInfo && disks[botAimInfo.diskIdx]) {
      const botDisk = disks[botAimInfo.diskIdx];
      this.aimPowerRing.visible = true;
      this.aimPowerRing.position.set(toWorldX(botDisk.x), 0.85, toWorldZ(botDisk.y));
      (this.aimPowerRing.material as THREE.MeshBasicMaterial).color.setHex(0xf43f5e);
      this.aimArrowLine.visible = false;

      for (let i = 0; i < Math.min(this.trajDots.length, botAimInfo.trajPoints.length); i++) {
        const pt = botAimInfo.trajPoints[i];
        const dot = this.trajDots[i];
        dot.visible = true;
        dot.position.set(toWorldX(pt.x), 1.85, toWorldZ(pt.y));
        (dot.material as THREE.MeshBasicMaterial).color.setHex(0xf43f5e);
      }
    } else {
      this.aimPowerRing.visible = false;
      this.aimArrowLine.visible = false;
    }
  }

  private turntableAzimuth = 0;

  private updateDynamicCamera(
    ballWx: number,
    ballWy: number,
    ballWz: number,
    _ballSpeed: number,
    phase: string,
    turn: number,
    selectedPlayerDisk: Disk | null,
    lastScoringTeam: number | null,
    replayMode: 'replay' | 'celebration' | null,
    scorerDisk: Disk | null,
    cameraMode: CameraViewMode,
    cameraShake: number,
    dt: number,
    isFreeKick: boolean
  ): void {
    // Frame the entire pitch + both goals + bottom goalkeeper with extra bottom clearance on mobile portrait
    const aspect = this.camera.aspect || 1;
    const portraitFactor = aspect < 0.82 ? (0.82 - aspect) * 475 : 0;
    const zoomDiv = Math.max(0.78, Math.min(1.35, this.userZoomFactor));
    const scale = PITCH_CAMERA_SCALE; // ~1.15x proportional to expanded 460x780 pitch

    let targetX = 0;
    let targetY = ((665 + portraitFactor * 1.38) * scale) / zoomDiv;
    let targetZ = ((470 + portraitFactor * 0.54) * scale) / zoomDiv;
    let lookX = 0;
    let lookY = 0;
    let lookZ = -10 * scale; // Shifted slightly north so the bottom goal & keeper sit well above the bottom bar

    const isPenaltyPhase =
      phase === 'penalty_aim' || phase === 'penalty_move' || phase === 'penalty_result';

    if (isPenaltyPhase) {
      // 3D Physics Penalty Shootout: Behind-the-shooter action angle looking directly at the Top Goal
      targetX = THREE.MathUtils.clamp(ballWx * 0.45, -80, 80);
      targetY = (240 + portraitFactor * 0.42) / zoomDiv;
      targetZ = Math.max(-65, ballWz + 245 / zoomDiv);
      lookX = THREE.MathUtils.clamp(ballWx * 0.65, -70, 70);
      lookY = Math.max(14, ballWy * 0.6);
      lookZ = toWorldZ(PITCH_TOP) + 12;
    } else if (phase === 'goal_pause' && lastScoringTeam !== null) {
      const goalZ = lastScoringTeam === 1 ? toWorldZ(PITCH_TOP) : toWorldZ(PITCH_BOTTOM);
      if (replayMode === 'replay') {
        // Stage 1: Slow-motion Goal Replay following the ball & scorer into the goal
        targetX = ballWx * 0.55;
        targetY = 310;
        targetZ = ballWz + (goalZ < 0 ? 240 : -220);
        lookX = ballWx * 0.85;
        lookY = Math.max(10, ballWy);
        lookZ = ballWz;
      } else {
        // Stage 2: Stadium Celebration focusing on the goalscorer & teammates
        const focusX = scorerDisk ? toWorldX(scorerDisk.x) : ballWx * 0.5;
        const focusZ = scorerDisk ? toWorldZ(scorerDisk.y) : goalZ * 0.75;
        targetX = focusX * 0.65;
        targetY = 235;
        targetZ = focusZ + (goalZ < 0 ? 210 : -190);
        lookX = focusX;
        lookY = 22;
        lookZ = focusZ;
      }
    } else if (cameraMode === 'tactical') {
      // 1. Geniş Saha (Taktik): High-angle full-pitch view
      targetY = ((785 + portraitFactor * 1.42) * scale) / zoomDiv;
      targetZ = ((310 + portraitFactor * 0.35) * scale) / zoomDiv;
      lookZ = -6 * scale;
    } else if (cameraMode === 'topdown') {
      // 5. Kuşbakışı 2.5D (Top-Down): Nearly 90° directly overhead for zero-distortion passing & billiard angles
      targetX = 0;
      targetY = ((885 + portraitFactor * 1.62) * scale) / zoomDiv;
      targetZ = 14 * scale;
      lookX = 0;
      lookY = 0;
      lookZ = -4 * scale;
    } else if (cameraMode === 'turntable') {
      // 6. Karşılıklı / Tur Kamerası (180° Turntable): Smoothly orbits 180° behind whichever team's turn it is
      const desiredAzimuth = turn === 1 ? Math.PI : 0;
      this.turntableAzimuth = THREE.MathUtils.damp(
        this.turntableAzimuth,
        desiredAzimuth,
        5.8,
        dt
      );
      const radiusZ = ((470 + portraitFactor * 0.54) * scale) / zoomDiv;
      targetX = Math.sin(this.turntableAzimuth) * (radiusZ * 0.55);
      targetY = ((665 + portraitFactor * 1.38) * scale) / zoomDiv;
      targetZ = Math.cos(this.turntableAzimuth) * radiusZ;
      lookX = THREE.MathUtils.clamp(ballWx * 0.08, -35 * scale, 35 * scale);
      lookY = 0;
      lookZ = -Math.cos(this.turntableAzimuth) * 10 * scale;
    } else if (cameraMode === 'action') {
      // 4. Kale Arkası / Aksiyon (Behind-the-Player / Action): Smoothly blends between active player and ball without sudden jumps
      const playerWx = selectedPlayerDisk ? toWorldX(selectedPlayerDisk.x) : ballWx;
      const playerWz = selectedPlayerDisk ? toWorldZ(selectedPlayerDisk.y) : ballWz;
      const anchorWx = phase === 'aim' ? playerWx * 0.65 + ballWx * 0.35 : ballWx;
      const anchorWz = phase === 'aim' ? playerWz * 0.65 + ballWz * 0.35 : ballWz;
      const dirSignZ = turn === 1 ? -1 : 1; // +1 means camera sits at +Z looking toward -Z (top goal)
      targetX = THREE.MathUtils.clamp(anchorWx * 0.68, -145 * scale, 145 * scale);
      targetY = ((375 + portraitFactor * 0.78) * scale) / zoomDiv;
      targetZ = THREE.MathUtils.clamp(
        anchorWz + dirSignZ * (((295 + portraitFactor * 0.35) * scale) / zoomDiv),
        -560 * scale,
        560 * scale
      );
      lookX = THREE.MathUtils.clamp((anchorWx + ballWx) * 0.42, -115 * scale, 115 * scale);
      lookY = 10 + ballWy * 0.2;
      lookZ = THREE.MathUtils.clamp(ballWz - dirSignZ * 125 * scale, -345 * scale, 345 * scale);
    } else if (cameraMode === 'follow') {
      // 3. Yakın Top Takibi (Follow): Continuous smooth ball tracking across aim and move
      targetY = ((565 + portraitFactor * 1.12) * scale) / zoomDiv;
      targetZ = ((445 + portraitFactor * 0.48) * scale) / zoomDiv;
      const followStrength = 0.24;
      targetX = THREE.MathUtils.clamp(ballWx * followStrength, -52 * scale, 52 * scale);
      targetZ += THREE.MathUtils.clamp(ballWz * (followStrength * 0.32), -42 * scale, 32 * scale);
      lookX = THREE.MathUtils.clamp(ballWx * (followStrength * 0.82), -60 * scale, 60 * scale);
      lookY = ballWy * 0.14;
      lookZ = -10 * scale + THREE.MathUtils.clamp(ballWz * (followStrength * 0.52), -48 * scale, 38 * scale);
    } else {
      // 2. 3D TV Yayın (Broadcast): Continuous gentle ball tracking in both 'aim' and 'move' so shot release never jumps
      const followStrength = 0.08;
      targetX = THREE.MathUtils.clamp(ballWx * followStrength, -42 * scale, 42 * scale);
      targetZ += THREE.MathUtils.clamp(ballWz * (followStrength * 0.3), -32 * scale, 26 * scale);
      lookX = THREE.MathUtils.clamp(ballWx * (followStrength * 0.8), -48 * scale, 48 * scale);
      lookY = ballWy * 0.12;
      lookZ = -10 * scale + THREE.MathUtils.clamp(ballWz * (followStrength * 0.48), -38 * scale, 32 * scale);
    }

    // Fit the playable rectangle at default zoom, including the near goal and corner players.
    if (!isPenaltyPhase && phase !== 'goal_pause' &&
        (cameraMode === 'broadcast' || cameraMode === 'tactical' || cameraMode === 'topdown')) {
      const broadcast = cameraMode === 'broadcast';
      const tilt = broadcast ? .50 : cameraMode === 'tactical' ? .28 : .01;
      const shift = broadcast ? 78 : cameraMode === 'tactical' ? 46 : 0;
      const pan = broadcast ? 14 : 0;
      const distance = fitPitch(aspect, this.camera.fov, PITCH_W / 2 + 15, TURF_H / 2 + 15,
        tilt, shift, pan) / zoomDiv;
      lookZ = shift;
      lookX = broadcast ? THREE.MathUtils.clamp(ballWx * .06, -pan, pan) : 0;
      targetX = lookX;
      lookY = 0;
      targetY = distance * Math.cos(tilt);
      targetZ = shift + distance * Math.sin(tilt);
    }
    if (isFreeKick && cameraMode === 'broadcast' && phase !== 'goal_pause') {
      // Frame only the attacking half, including the most distant shooter and both posts.
      const distance = fitPitch(aspect, this.camera.fov, 174, 228, .71, 49, 0) / zoomDiv;
      lookX = targetX = lookY = 0;
      lookZ = -155;
      targetZ = lookZ + Math.sin(.71) * distance;
      targetY = Math.cos(.71) * distance;
    }
    if (this.initialFrame) {
      this.camPos.set(targetX,targetY,targetZ);
      this.camLookAt.set(lookX,lookY,lookZ);
      this.initialFrame = false;
    }

    // Smooth low-frequency damping prevents any sudden camera jumps on shot release or turn change
    const lambda =
      phase === 'goal_pause' || isPenaltyPhase
        ? 3.6
        : cameraMode === 'turntable'
        ? 5.8
        : 3.2;
    this.camPos.x = THREE.MathUtils.damp(this.camPos.x, targetX, lambda, dt);
    this.camPos.y = THREE.MathUtils.damp(this.camPos.y, targetY, lambda, dt);
    this.camPos.z = THREE.MathUtils.damp(this.camPos.z, targetZ, lambda, dt);

    this.camLookAt.x = THREE.MathUtils.damp(this.camLookAt.x, lookX, lambda * 1.1, dt);
    this.camLookAt.y = THREE.MathUtils.damp(this.camLookAt.y, lookY, lambda * 1.1, dt);
    this.camLookAt.z = THREE.MathUtils.damp(this.camLookAt.z, lookZ, lambda * 1.1, dt);

    let shakeX = 0;
    let shakeY = 0;
    if (cameraShake > 0.25) {
      shakeX = (Math.random() - 0.5) * cameraShake * 0.45;
      shakeY = (Math.random() - 0.5) * cameraShake * 0.45;
    }

    this.camera.position.set(this.camPos.x + shakeX, this.camPos.y + shakeY, this.camPos.z);
    this.camera.lookAt(this.camLookAt);
    this.camera.updateMatrixWorld();
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.renderer.domElement.removeEventListener('webglcontextlost', this.handleContextLost, false);
    this.renderer.domElement.removeEventListener(
      'webglcontextrestored',
      this.handleContextRestored,
      false
    );
    this.disposePlayerRigs(true);
    this.scene.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry) {
        mesh.geometry.dispose();
      }
      if (mesh.material) {
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) {
          this.disposeMaterialWithTextures(m);
        }
      }
    });
    if (this.ledTexture) {
      this.ledTexture.dispose();
      this.ledTexture = null;
    }
    if (this.jumbotronTexture) {
      this.jumbotronTexture.dispose();
      this.jumbotronTexture = null;
    }
    this.sunLight.shadow.dispose();
    this.environmentTarget?.dispose();
    this.turfBumpMap?.dispose();
    this.pmremGenerator.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.renderer.forceContextLoss();
  }
}

export { Pitch3DSceneController as Pitch3DScene };
