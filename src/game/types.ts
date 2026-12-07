export type PieceKind = 'pawn' | 'knight' | 'bishop' | 'rook' | 'king' | 'queen';

export type GamePhase = 'title' | 'playing' | 'victory' | 'gameover';

export type PlayerActionState =
  | 'idle'
  | 'hopping'
  | 'dodge_hop'
  | 'attack_diag'
  | 'capturing'
  | 'guard'
  | 'heal'
  | 'hitstun'
  | 'dead';

export type EnemyAIState =
  | 'dormant'
  | 'idle'
  | 'moving'
  | 'windup'
  | 'attack'
  | 'recover'
  | 'staggered'
  | 'dying'
  | 'dead';

export type QueenAttackPattern =
  | 'queen_glide_strike'
  | 'eight_way_rays'
  | 'checkmark_sigils'
  | 'sovereign_leap_slam';

export interface GridCoord {
  col: number;
  row: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  hp: number;
  maxHp: number;
  stamina: number;
  maxStamina: number;
  flasks: number;
  maxFlasks: number;
  souls: number;
  enemiesRemaining: number;
  totalEnemies: number;
  parriesCount: number;
  elapsedSeconds: number;
  isGuarding: boolean;
  parryActive: boolean;
  parryRatio: number;
  isRolling: boolean;
  playerTile: GridCoord;
  canAttackLeftDiag: boolean;
  canAttackRightDiag: boolean;
  lockedTargetName: string | null;
  lockedTargetScreen: { x: number; y: number; visible: boolean } | null;
  boss: {
    active: boolean;
    name: string;
    subtitle: string;
    hp: number;
    maxHp: number;
    phase: 1 | 2;
    poiseBroken: boolean;
    currentAttackLabel: string | null;
  };
  banner: {
    text: string;
    tone: 'gold' | 'crimson' | 'ash';
    id: number;
  } | null;
  pointerLocked: boolean;
  shaderIntensity: number;
}

export const BOARD_SIZE = 8;
export const TILE_SIZE = 3.2;
export const BOARD_WORLD_SPAN = BOARD_SIZE * TILE_SIZE; // 25.6
export const BOARD_HALF = BOARD_WORLD_SPAN * 0.5; // 12.8

export function tileToWorld(col: number, row: number): { x: number; z: number } {
  return {
    x: (col - 3.5) * TILE_SIZE,
    z: (row - 3.5) * TILE_SIZE,
  };
}

export function worldToTile(x: number, z: number): GridCoord {
  const col = Math.max(0, Math.min(7, Math.floor((x + BOARD_HALF) / TILE_SIZE)));
  const row = Math.max(0, Math.min(7, Math.floor((z + BOARD_HALF) / TILE_SIZE)));
  return { col, row };
}
