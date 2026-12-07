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

export type DifficultyPresetId = 'squire' | 'knight' | 'grandmaster' | 'nightmare' | 'custom';

export interface DifficultySettings {
  preset: DifficultyPresetId;
  enemyDamageScale: number; // 0.25 - 2.5
  enemyHpScale: number; // 0.4 - 2.5
  enemySpeedScale: number; // 0.5 - 1.6 (higher = faster telegraphs & shorter cooldowns)
  parryWindowSec: number; // 0.15 - 0.60
  flaskCount: number; // 1 - 8
  maxActiveEnemies: number; // 1 - 8
}

export const DIFFICULTY_PRESETS: Record<Exclude<DifficultyPresetId, 'custom'>, DifficultySettings> = {
  squire: {
    preset: 'squire',
    enemyDamageScale: 0.6,
    enemyHpScale: 0.75,
    enemySpeedScale: 0.72,
    parryWindowSec: 0.46,
    flaskCount: 5,
    maxActiveEnemies: 2,
  },
  knight: {
    preset: 'knight',
    enemyDamageScale: 1.0,
    enemyHpScale: 1.0,
    enemySpeedScale: 1.0,
    parryWindowSec: 0.34,
    flaskCount: 3,
    maxActiveEnemies: 4,
  },
  grandmaster: {
    preset: 'grandmaster',
    enemyDamageScale: 1.35,
    enemyHpScale: 1.3,
    enemySpeedScale: 1.24,
    parryWindowSec: 0.26,
    flaskCount: 2,
    maxActiveEnemies: 6,
  },
  nightmare: {
    preset: 'nightmare',
    enemyDamageScale: 1.75,
    enemyHpScale: 1.6,
    enemySpeedScale: 1.48,
    parryWindowSec: 0.2,
    flaskCount: 1,
    maxActiveEnemies: 8,
  },
};

export interface GridCoord {
  col: number;
  row: number;
}

export interface HudSnapshot {
  phase: GamePhase;
  paused: boolean;
  difficulty: DifficultySettings;
  hp: number;
  maxHp: number;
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
  adjacentEnemyCount: number;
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
