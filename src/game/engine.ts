import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { VignetteShader } from 'three/addons/shaders/VignetteShader.js';
import { soundEngine } from './audio';
import { buildArenaEnvironment, buildEnemyPiece, buildPlayerPawn, PieceModelRig } from './models';
import {
  ChessboardShaderUniforms,
  createChessboardShaderMaterial,
  createEmberParticleMaterial,
  createShockwaveRingMaterial,
  createSlashArcMaterial,
  createTileTelegraphMaterial,
  createVoidAbyssShaderMaterial,
} from './shaders';
import {
  BOARD_HALF,
  BOARD_SIZE,
  DIFFICULTY_PRESETS,
  DifficultySettings,
  EnemyAIState,
  GamePhase,
  GridCoord,
  HudSnapshot,
  PieceKind,
  PlayerActionState,
  QueenAttackPattern,
  TILE_SIZE,
  tileToWorld,
  worldToTile,
} from './types';

// Reusable scratch math objects (zero GC in render loop)
const _v2 = new THREE.Vector3();
const _proj = new THREE.Vector3();
const _rayMouse = new THREE.Vector2();

const DIFFICULTY_STORAGE_KEY = 'ashen_pawn_difficulty_v1';

function clampDifficulty(raw: Partial<DifficultySettings>): DifficultySettings {
  const base =
    raw.preset && raw.preset !== 'custom' && raw.preset in DIFFICULTY_PRESETS
      ? DIFFICULTY_PRESETS[raw.preset]
      : DIFFICULTY_PRESETS.knight;
  return {
    preset: raw.preset ?? base.preset,
    enemyDamageScale: THREE.MathUtils.clamp(Number(raw.enemyDamageScale ?? base.enemyDamageScale), 0.25, 2.5),
    enemyHpScale: THREE.MathUtils.clamp(Number(raw.enemyHpScale ?? base.enemyHpScale), 0.4, 2.5),
    enemySpeedScale: THREE.MathUtils.clamp(Number(raw.enemySpeedScale ?? base.enemySpeedScale), 0.5, 1.6),
    parryWindowSec: THREE.MathUtils.clamp(Number(raw.parryWindowSec ?? base.parryWindowSec), 0.15, 0.6),
    flaskCount: Math.round(THREE.MathUtils.clamp(Number(raw.flaskCount ?? base.flaskCount), 1, 8)),
    maxActiveEnemies: Math.round(THREE.MathUtils.clamp(Number(raw.maxActiveEnemies ?? base.maxActiveEnemies), 1, 8)),
  };
}

function loadDifficultySettings(): DifficultySettings {
  try {
    const saved = window.localStorage.getItem(DIFFICULTY_STORAGE_KEY);
    if (saved) {
      return clampDifficulty(JSON.parse(saved) as Partial<DifficultySettings>);
    }
  } catch {
    // Fallback cleanly if storage is unavailable
  }
  return { ...DIFFICULTY_PRESETS.knight };
}

type QueuedPlayerAction =
  | { type: 'step'; dc: number; dr: number }
  | { type: 'diag'; col: number; row: number; heavy: boolean }
  | { type: 'dodge' };

interface ActiveSlashVfx {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  duration: number;
}

interface ActiveRingVfx {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  age: number;
  duration: number;
  maxRadius: number;
  damagesPlayer: boolean;
  hitPlayer: boolean;
  originX: number;
  originZ: number;
}

interface ActiveBeamVfx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
}

interface ActivePillarVfx {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
}

interface ActiveSparkBurstVfx {
  points: THREE.Points;
  velocities: Float32Array;
  mat: THREE.PointsMaterial;
  age: number;
  duration: number;
}

interface TileTelegraph {
  col: number;
  row: number;
  timer: number;
  duration: number;
  damage: number;
  erupted: boolean;
  isBeamLane: boolean;
  parryable: boolean;
  impactColor: number;
  decalMesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
}

interface EnemyEntity {
  id: number;
  kind: PieceKind;
  name: string;
  rig: PieceModelRig;
  // Authoritative board tile
  col: number;
  row: number;
  // Visual interpolation for chess lift/slide/arc
  fromX: number;
  fromZ: number;
  toX: number;
  toZ: number;
  moveAge: number;
  moveDuration: number;
  moveArcHeight: number;
  pos: THREE.Vector3;
  yaw: number;
  hp: number;
  maxHp: number;
  poise: number;
  maxPoise: number;
  state: EnemyAIState;
  stateTimer: number;
  attackCooldown: number;
  hasDealtHit: boolean;
  aggroRange: number;
  attackRangeTiles: number;
  damage: number;
  soulsReward: number;
  dissolve: number;
  hitFlash: number;
  // Attack targets
  strikeTile: GridCoord | null;
  strikeTiles: GridCoord[];
  attackDuration: number;
  // Queen boss
  bossPhase: 1 | 2;
  queenPattern: QueenAttackPattern;
  queenNextPatternIdx: number;
  queenRayDirs: Array<[number, number]>;
}

function detectSoftwareWebGL(): boolean {
  const gl = document.createElement('canvas').getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

const PIECE_STATS: Record<
  PieceKind,
  { hp: number; poise: number; rangeTiles: number; damage: number; aggro: number; souls: number; label: string }
> = {
  pawn: { hp: 75, poise: 35, rangeTiles: 1, damage: 20, aggro: 11, souls: 120, label: 'Obsidian Pawn' },
  knight: { hp: 150, poise: 60, rangeTiles: 3, damage: 28, aggro: 16, souls: 320, label: 'Obsidian Knight' },
  bishop: { hp: 125, poise: 45, rangeTiles: 7, damage: 24, aggro: 18, souls: 340, label: 'Obsidian Bishop' },
  rook: { hp: 200, poise: 85, rangeTiles: 7, damage: 32, aggro: 16, souls: 400, label: 'Obsidian Rook' },
  king: { hp: 260, poise: 95, rangeTiles: 1, damage: 34, aggro: 12, souls: 650, label: 'Obsidian King' },
  queen: { hp: 1200, poise: 105, rangeTiles: 7, damage: 32, aggro: 32, souls: 3000, label: 'Obsidian Queen' },
};

const ORTHO_DIRS: Array<[number, number]> = [
  [0, -1],
  [0, 1],
  [-1, 0],
  [1, 0],
];

const DIAG_DIRS: Array<[number, number]> = [
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

const ALL_EIGHT_DIRS: Array<[number, number]> = [...ORTHO_DIRS, ...DIAG_DIRS];

const KNIGHT_OFFSETS: Array<[number, number]> = [
  [2, 1],
  [2, -1],
  [-2, 1],
  [-2, -1],
  [1, 2],
  [1, -2],
  [-1, 2],
  [-1, -2],
];

export class AshenPawnEngine {
  private container: HTMLElement;
  private onHudUpdate: (snapshot: HudSnapshot) => void;

  private isSoftwareGl: boolean;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private fxaaPass: ShaderPass | null = null;

  private clock = new THREE.Clock();
  private frameId = 0;
  private disposed = false;

  // Raycasting for tile hover & click
  private raycaster = new THREE.Raycaster();
  private boardCollider!: THREE.Mesh;
  private hoveredTile: GridCoord | null = null;
  private lastHoverCheck = 0;

  // Shaders & Shared Uniforms
  private shaderIntensityRef = { value: 1.0 };
  private tileStateData = new Uint8Array(BOARD_SIZE * BOARD_SIZE * 4);
  private tileStateTex!: THREE.DataTexture;
  private boardUniformsRef: { current: ChessboardShaderUniforms | null } = { current: null };
  private voidMat!: THREE.ShaderMaterial;
  private emberMat!: THREE.ShaderMaterial;
  private brazierLights: THREE.PointLight[] = [];
  private dirLight!: THREE.DirectionalLight;

  // Player Grid & Animation State
  private playerRig!: PieceModelRig;
  private playerCol = 3;
  private playerRow = 6;
  private playerFromX = 0;
  private playerFromZ = 0;
  private playerToX = 0;
  private playerToZ = 0;
  private playerPos = new THREE.Vector3();
  private playerYaw = 0;
  private playerState: PlayerActionState = 'idle';
  private playerStateTimer = 0;
  private playerStateDuration = 0.22;
  private playerMoveCooldown = 0;
  private playerParryWindow = 0;
  private playerHitFlash = 0;
  private playerDissolve = 0;
  private playerAttackTarget: GridCoord | null = null;
  private playerAttackDealt = false;
  private playerAttackHeavy = false;
  private playerInPlaceDodge = false;
  private queuedAction: QueuedPlayerAction | null = null;
  private queuedActionTimer = 0;

  private hp = 140;
  private maxHp = 140;
  private flasks = 3;
  private maxFlasks = 3;
  private souls = 0;
  private parriesCount = 0;

  // Camera state
  private camYaw = 0;
  private camPitch = 0.68;
  private camDistance = 14.5;
  private camLookTarget = new THREE.Vector3(0, 1.0, 5.0);
  private camShake = 0;
  private lockedEnemyId: number | null = null;
  private pointerLocked = false;

  // Game flow & difficulty
  private difficulty: DifficultySettings = loadDifficultySettings();
  private phase: GamePhase = 'title';
  private paused = false;
  private elapsedSeconds = 0;
  private hitstopTimer = 0;
  private bossAwakened = false;
  private bossPhase: 1 | 2 = 1;
  private hazardDamageCooldown = 0;
  private bannerState: HudSnapshot['banner'] = null;
  private bannerTimer = 0;
  private bannerIdCounter = 1;
  private hudSyncAccum = 0;

  // Enemies & VFX
  private enemies: EnemyEntity[] = [];
  private slashVfxs: ActiveSlashVfx[] = [];
  private ringVfxs: ActiveRingVfx[] = [];
  private beamVfxs: ActiveBeamVfx[] = [];
  private pillarVfxs: ActivePillarVfx[] = [];
  private sparkVfxs: ActiveSparkBurstVfx[] = [];
  private tileTelegraphs: TileTelegraph[] = [];
  private telegraphPlaneGeo = new THREE.PlaneGeometry(TILE_SIZE * 0.94, TILE_SIZE * 0.94);

  // Input state
  private keys = new Set<string>();
  private guardHeld = false;
  private draggingCam = false;
  private dragMoved = false;
  private downMouseX = 0;
  private downMouseY = 0;
  private lastMouseX = 0;
  private lastMouseY = 0;

  constructor(container: HTMLElement, onHudUpdate: (snapshot: HudSnapshot) => void) {
    this.container = container;
    this.onHudUpdate = onHudUpdate;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.initScene();
    this.spawnBoardEntities();
    this.bindEvents();
    this.pushHudSnapshot();

    this.clock.start();
    this.loop();
  }

  private initScene(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.12;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x09090d);
    this.scene.fog = new THREE.FogExp2(0x09090d, 0.02);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(48, width / height, 0.1, 220);

    // 3-Point Warm/Cool Cathedral Lighting Rig
    const hemi = new THREE.HemisphereLight(0x8da4d0, 0x1a1412, 0.74);
    this.scene.add(hemi);

    this.dirLight = new THREE.DirectionalLight(0xffd7a3, 2.15);
    this.dirLight.position.set(14, 24, 14);
    this.dirLight.castShadow = !this.isSoftwareGl;
    this.dirLight.shadow.mapSize.set(2048, 2048);
    this.dirLight.shadow.camera.near = 2;
    this.dirLight.shadow.camera.far = 65;
    const d = 17;
    this.dirLight.shadow.camera.left = -d;
    this.dirLight.shadow.camera.right = d;
    this.dirLight.shadow.camera.top = d;
    this.dirLight.shadow.camera.bottom = -d;
    this.dirLight.shadow.bias = -0.0005;
    this.dirLight.shadow.normalBias = 0.02;
    this.scene.add(this.dirLight);

    const rimLight = new THREE.DirectionalLight(0x6e85c9, 0.88);
    rimLight.position.set(-16, 12, -18);
    this.scene.add(rimLight);

    // Tile state DataTexture for chessboard shader telegraphs & highlights
    this.tileStateTex = new THREE.DataTexture(
      this.tileStateData,
      BOARD_SIZE,
      BOARD_SIZE,
      THREE.RGBAFormat,
      THREE.UnsignedByteType
    );
    this.tileStateTex.magFilter = THREE.NearestFilter;
    this.tileStateTex.minFilter = THREE.NearestFilter;
    this.tileStateTex.flipY = false;
    this.tileStateTex.needsUpdate = true;

    const boardMat = createChessboardShaderMaterial(this.tileStateTex, this.boardUniformsRef);
    this.voidMat = createVoidAbyssShaderMaterial();

    const env = buildArenaEnvironment(this.scene, boardMat, this.voidMat);
    this.brazierLights = env.brazierLights;
    this.boardCollider = env.boardCollider;

    // Raycaster strictly checks layer 1 (invisible flat board plane)
    this.raycaster.layers.set(1);

    // Floating Ash & Ember Particles
    const emberCount = 240;
    const positions = new Float32Array(emberCount * 3);
    const scales = new Float32Array(emberCount);
    const phases = new Float32Array(emberCount);
    for (let i = 0; i < emberCount; i++) {
      positions[i * 3] = (Math.random() - 0.5) * 42;
      positions[i * 3 + 1] = Math.random() * 14 - 1.5;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 42;
      scales[i] = 0.6 + Math.random() * 1.4;
      phases[i] = Math.random();
    }
    const emberGeo = new THREE.BufferGeometry();
    emberGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    emberGeo.setAttribute('aScale', new THREE.BufferAttribute(scales, 1));
    emberGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    this.emberMat = createEmberParticleMaterial();
    const embers = new THREE.Points(emberGeo, this.emberMat);
    embers.frustumCulled = false;
    this.scene.add(embers);

    // Classic Staunton Ivory Pawn Rig
    this.playerRig = buildPlayerPawn(this.shaderIntensityRef);
    this.scene.add(this.playerRig.root);

    this.telegraphPlaneGeo.rotateX(-Math.PI / 2);

    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));

      this.bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.34, 0.45, 0.86);
      this.composer.addPass(this.bloomPass);

      const vignette = new ShaderPass(VignetteShader);
      vignette.uniforms['offset'].value = 1.05;
      vignette.uniforms['darkness'].value = 1.1;
      this.composer.addPass(vignette);

      this.fxaaPass = new ShaderPass(FXAAShader);
      const pr = this.renderer.getPixelRatio();
      this.fxaaPass.uniforms['resolution'].value.set(1 / (width * pr), 1 / (height * pr));
      this.composer.addPass(this.fxaaPass);

      this.renderer.compile(this.scene, this.camera);
    }
  }

  private clearEnemiesAndVfx(): void {
    for (const e of this.enemies) {
      this.scene.remove(e.rig.root);
    }
    this.enemies = [];

    for (const s of this.slashVfxs) {
      this.scene.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mat.dispose();
    }
    this.slashVfxs = [];

    for (const r of this.ringVfxs) {
      this.scene.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.mat.dispose();
    }
    this.ringVfxs = [];

    for (const b of this.beamVfxs) {
      this.scene.remove(b.mesh);
      b.mesh.geometry.dispose();
      b.mat.dispose();
    }
    this.beamVfxs = [];

    for (const p of this.pillarVfxs) {
      this.scene.remove(p.mesh);
      p.mesh.geometry.dispose();
      p.mat.dispose();
    }
    this.pillarVfxs = [];

    for (const sp of this.sparkVfxs) {
      this.scene.remove(sp.points);
      sp.points.geometry.dispose();
      sp.mat.dispose();
    }
    this.sparkVfxs = [];

    for (const tg of this.tileTelegraphs) {
      this.scene.remove(tg.decalMesh);
      tg.decalMesh.material.dispose();
    }
    this.tileTelegraphs = [];
    this.tileStateData.fill(0);
    this.tileStateTex.needsUpdate = true;
  }

  private spawnBoardEntities(): void {
    this.clearEnemiesAndVfx();

    // Player Ivory Pawn starts on Rank 2 (col 3, row 6)
    this.playerCol = 3;
    this.playerRow = 6;
    const startPos = tileToWorld(this.playerCol, this.playerRow);
    this.playerFromX = startPos.x;
    this.playerFromZ = startPos.z;
    this.playerToX = startPos.x;
    this.playerToZ = startPos.z;
    this.playerPos.set(startPos.x, 0, startPos.z);
    this.playerYaw = 0;
    this.playerState = 'idle';
    this.playerStateTimer = 0;
    this.playerMoveCooldown = 0;
    this.playerParryWindow = 0;
    this.playerHitFlash = 0;
    this.playerDissolve = 0;
    this.playerRig.root.position.copy(this.playerPos);
    this.playerRig.root.rotation.y = this.playerYaw;
    this.playerRig.bodyPivot.position.set(0, 0, 0);
    this.playerRig.bodyPivot.rotation.set(0, 0, 0);

    this.maxFlasks = this.difficulty.flaskCount;
    this.hp = this.maxHp;
    this.flasks = this.maxFlasks;
    this.souls = 0;
    this.parriesCount = 0;
    this.elapsedSeconds = 0;
    this.bossAwakened = false;
    this.bossPhase = 1;
    this.hazardDamageCooldown = 0;
    this.lockedEnemyId = null;
    this.hoveredTile = null;
    this.camYaw = 0;
    this.camPitch = 0.68;
    this.camLookTarget.set(this.playerPos.x, 1.0, this.playerPos.z - 2.0);

    let nextId = 1;
    const timeScale = 1 / this.difficulty.enemySpeedScale;
    const spawnPiece = (kind: PieceKind, col: number, row: number) => {
      const rig = buildEnemyPiece(kind, this.shaderIntensityRef);
      const wp = tileToWorld(col, row);
      rig.root.position.set(wp.x, 0, wp.z);
      rig.root.rotation.y = Math.PI; // Facing +Z toward Ivory side
      this.scene.add(rig.root);

      const st = PIECE_STATS[kind];
      const scaledHp = Math.max(1, Math.round(st.hp * this.difficulty.enemyHpScale));
      const scaledDamage = Math.max(1, Math.round(st.damage * this.difficulty.enemyDamageScale));
      this.enemies.push({
        id: nextId++,
        kind,
        name: st.label,
        rig,
        col,
        row,
        fromX: wp.x,
        fromZ: wp.z,
        toX: wp.x,
        toZ: wp.z,
        moveAge: 0,
        moveDuration: 0.3,
        moveArcHeight: 0.8,
        pos: new THREE.Vector3(wp.x, 0, wp.z),
        yaw: Math.PI,
        hp: scaledHp,
        maxHp: scaledHp,
        poise: st.poise,
        maxPoise: st.poise,
        state: 'dormant',
        stateTimer: 0,
        attackCooldown: (0.8 + Math.random() * 0.9) * timeScale,
        hasDealtHit: false,
        aggroRange: st.aggro,
        attackRangeTiles: st.rangeTiles,
        damage: scaledDamage,
        soulsReward: st.souls,
        dissolve: 0,
        hitFlash: 0,
        strikeTile: null,
        strikeTiles: [],
        attackDuration: 0.28,
        bossPhase: 1,
        queenPattern: 'queen_glide_strike',
        queenNextPatternIdx: 0,
        queenRayDirs: [],
      });
    };

    // Full opposing Black Army: 8 Pawns on Row 1 (Rank 7), 8 Back-Rank Pieces on Row 0 (Rank 8)
    for (let c = 0; c < 8; c++) {
      spawnPiece('pawn', c, 1);
    }
    const backRank: PieceKind[] = ['rook', 'knight', 'bishop', 'queen', 'king', 'bishop', 'knight', 'rook'];
    backRank.forEach((kind, col) => spawnPiece(kind, col, 0));
  }

  public startGame(): void {
    soundEngine.startAmbience();
    if (this.phase === 'gameover' || this.phase === 'victory') {
      this.spawnBoardEntities();
    }
    this.paused = false;
    this.phase = 'playing';
    this.showBanner('THE EIGHTH RANK AWAITS', 'gold');
    this.pushHudSnapshot();
  }

  public restartGame(): void {
    soundEngine.startAmbience();
    this.paused = false;
    this.spawnBoardEntities();
    this.phase = 'playing';
    this.showBanner('RISE AGAIN, ASHEN PAWN', 'gold');
    this.pushHudSnapshot();
  }

  public setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) {
      this.keys.clear();
      this.guardHeld = false;
      this.draggingCam = false;
      if (this.playerState === 'guard') {
        this.playerState = 'idle';
      }
      if (document.pointerLockElement === this.renderer.domElement) {
        document.exitPointerLock?.();
      }
    }
    this.pushHudSnapshot();
  }

  public setDifficulty(next: DifficultySettings): void {
    const normalized = clampDifficulty(next);
    const prevFlaskMax = this.difficulty.flaskCount;
    this.difficulty = normalized;

    try {
      window.localStorage.setItem(DIFFICULTY_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Ignore storage write issues
    }

    this.maxFlasks = normalized.flaskCount;
    const flaskDelta = this.maxFlasks - prevFlaskMax;
    if (this.phase === 'title') {
      this.flasks = this.maxFlasks;
    } else {
      this.flasks = Math.max(0, Math.min(this.maxFlasks, this.flasks + flaskDelta));
    }

    for (const e of this.enemies) {
      const st = PIECE_STATS[e.kind];
      e.damage = Math.max(1, Math.round(st.damage * normalized.enemyDamageScale));
      if (e.state !== 'dead' && e.state !== 'dying') {
        const hpRatio = e.maxHp > 0 ? e.hp / e.maxHp : 1;
        const nextMax = Math.max(1, Math.round(st.hp * normalized.enemyHpScale));
        e.maxHp = nextMax;
        e.hp = Math.max(1, Math.min(nextMax, Math.round(nextMax * hpRatio)));
      }
    }

    this.pushHudSnapshot();
  }

  public setShaderIntensity(val: number): void {
    this.shaderIntensityRef.value = THREE.MathUtils.clamp(val, 0.3, 1.6);
    if (this.bloomPass) {
      this.bloomPass.strength = 0.28 * this.shaderIntensityRef.value + 0.08;
    }
    this.pushHudSnapshot();
  }

  public requestPointerLock(): void {
    if (this.phase !== 'playing' || this.paused) return;
    try {
      this.renderer.domElement.requestPointerLock?.();
    } catch {
      // Fallback camera controls work cleanly without pointer lock
    }
  }

  private showBanner(text: string, tone: 'gold' | 'crimson' | 'ash'): void {
    this.bannerState = { text, tone, id: this.bannerIdCounter++ };
    this.bannerTimer = 2.6;
  }

  // =========================================================================
  // BOARD OCCUPANCY HELPERS
  // =========================================================================

  private isInBounds(col: number, row: number): boolean {
    return col >= 0 && col < BOARD_SIZE && row >= 0 && row < BOARD_SIZE;
  }

  private getEnemyAtTile(col: number, row: number): EnemyEntity | null {
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.state === 'dying') continue;
      if (e.col === col && e.row === row) return e;
    }
    return null;
  }

  private isTileOccupied(col: number, row: number, ignoreEnemyId?: number): boolean {
    if (!this.isInBounds(col, row)) return true;
    if (this.playerCol === col && this.playerRow === row) return true;
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.state === 'dying') continue;
      if (ignoreEnemyId !== undefined && e.id === ignoreEnemyId) continue;
      if (e.col === col && e.row === row) return true;
    }
    return false;
  }

  private isOrthogonalStepValid(targetCol: number, targetRow: number): boolean {
    if (!this.isInBounds(targetCol, targetRow)) return false;
    const dc = Math.abs(targetCol - this.playerCol);
    const dr = Math.abs(targetRow - this.playerRow);
    if (dc + dr !== 1) return false;
    return !this.getEnemyAtTile(targetCol, targetRow);
  }

  private isAdjacentAttackTile(targetCol: number, targetRow: number): boolean {
    if (!this.isInBounds(targetCol, targetRow)) return false;
    const dc = Math.abs(targetCol - this.playerCol);
    const dr = Math.abs(targetRow - this.playerRow);
    // All 8 directions (orthogonal + all 4 diagonals)
    return dc <= 1 && dr <= 1 && dc + dr > 0;
  }

  /**
   * Walks a chess vector (dc, dr) from (startCol, startRow), stopping cleanly at board edges
   * or any blocking Black piece. Includes the Player's square as the final strike square if reached!
   */
  private getChessRayTiles(
    startCol: number,
    startRow: number,
    dc: number,
    dr: number,
    ignoreEnemyId: number,
    stopAtPlayer = true
  ): { tiles: GridCoord[]; hitsPlayer: boolean } {
    const tiles: GridCoord[] = [];
    let hitsPlayer = false;
    for (let s = 1; s <= 7; s++) {
      const nc = startCol + dc * s;
      const nr = startRow + dr * s;
      if (!this.isInBounds(nc, nr)) break;

      // Enemy piece blocks chess line of sight
      const blocker = this.getEnemyAtTile(nc, nr);
      if (blocker && blocker.id !== ignoreEnemyId) {
        break;
      }

      tiles.push({ col: nc, row: nr });
      if (nc === this.playerCol && nr === this.playerRow) {
        hitsPlayer = true;
        if (stopAtPlayer) break;
      }
    }
    return { tiles, hitsPlayer };
  }

  // =========================================================================
  // INPUT HANDLING (DUAL: CLICK-HIGHLIGHTED TILES + WASD/Q/E)
  // =========================================================================

  private getCameraAlignedOrthoDir(rawDx: number, rawDz: number): [number, number] {
    // Rotate raw keyboard intent by camYaw and snap to nearest orthogonal chess axis
    const sinY = Math.sin(this.camYaw);
    const cosY = Math.cos(this.camYaw);
    const wx = rawDx * cosY + rawDz * sinY;
    const wz = -rawDx * sinY + rawDz * cosY;
    if (Math.abs(wx) > Math.abs(wz)) {
      return [wx >= 0 ? 1 : -1, 0];
    }
    return [0, wz >= 0 ? 1 : -1];
  }

  private getCameraAlignedEightDir(rawDx: number, rawDz: number): [number, number] {
    const sinY = Math.sin(this.camYaw);
    const cosY = Math.cos(this.camYaw);
    const wx = rawDx * cosY + rawDz * sinY;
    const wz = -rawDx * sinY + rawDz * cosY;
    const angle = Math.atan2(wz, wx);
    const octant = Math.round(angle / (Math.PI / 4));
    const dc = Math.round(Math.cos(octant * (Math.PI / 4)));
    const dr = Math.round(Math.sin(octant * (Math.PI / 4)));
    return [dc, dr];
  }

  private getHeldEightDir(): [number, number] | null {
    let rawDx = 0;
    let rawDz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) rawDz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) rawDz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rawDx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rawDx += 1;
    if (rawDx === 0 && rawDz === 0) return null;
    return this.getCameraAlignedEightDir(rawDx, rawDz);
  }

  private resolveOmniAttackTile(preferRawX: number, preferRawZ: number): GridCoord | null {
    // 1. Explicit held WASD / Arrow direction (supports all 8 directions including diagonals)
    const heldDir = this.getHeldEightDir();
    if (heldDir) {
      const c = this.playerCol + heldDir[0];
      const r = this.playerRow + heldDir[1];
      if (this.isInBounds(c, r)) return { col: c, row: r };
    }

    // 2. Camera-relative preferred direction if an enemy occupies it
    const [prefDc, prefDr] = this.getCameraAlignedEightDir(preferRawX, preferRawZ);
    const prefCol = this.playerCol + prefDc;
    const prefRow = this.playerRow + prefDr;
    if (this.isInBounds(prefCol, prefRow) && this.getEnemyAtTile(prefCol, prefRow)) {
      return { col: prefCol, row: prefRow };
    }

    // 3. Hovered adjacent tile with an enemy
    if (
      this.hoveredTile &&
      this.isAdjacentAttackTile(this.hoveredTile.col, this.hoveredTile.row) &&
      this.getEnemyAtTile(this.hoveredTile.col, this.hoveredTile.row)
    ) {
      return { col: this.hoveredTile.col, row: this.hoveredTile.row };
    }

    // 4. Locked-on enemy if within 8-direction adjacent reach
    const locked = this.getLockedEnemy();
    if (locked && this.isAdjacentAttackTile(locked.col, locked.row)) {
      return { col: locked.col, row: locked.row };
    }

    // 5. Any adjacent enemy in all 8 directions (prefer closest to preferred vector)
    let bestTile: GridCoord | null = null;
    let bestScore = -Infinity;
    for (const [dc, dr] of ALL_EIGHT_DIRS) {
      const nc = this.playerCol + dc;
      const nr = this.playerRow + dr;
      if (!this.isInBounds(nc, nr) || !this.getEnemyAtTile(nc, nr)) continue;
      const dot = (dc * prefDc + dr * prefDr) / Math.max(1, Math.hypot(dc, dr) * Math.hypot(prefDc, prefDr));
      if (dot > bestScore) {
        bestScore = dot;
        bestTile = { col: nc, row: nr };
      }
    }
    if (bestTile) return bestTile;

    // 6. Empty swing in preferred direction (or first in-bounds direction)
    if (this.isInBounds(prefCol, prefRow)) return { col: prefCol, row: prefRow };
    for (const [dc, dr] of ALL_EIGHT_DIRS) {
      if (this.isInBounds(this.playerCol + dc, this.playerRow + dr)) {
        return { col: this.playerCol + dc, row: this.playerRow + dr };
      }
    }
    return null;
  }

  private onKeyDown = (e: KeyboardEvent) => {
    const code = e.code;
    this.keys.add(code);

    if (this.phase !== 'playing' || this.paused) return;

    // Orthogonal 1-square Pawn moves (no diagonals!)
    if (code === 'KeyW' || code === 'ArrowUp') {
      const [dc, dr] = this.getCameraAlignedOrthoDir(0, -1);
      this.tryPlayerOrthoStep(dc, dr);
    } else if (code === 'KeyS' || code === 'ArrowDown') {
      const [dc, dr] = this.getCameraAlignedOrthoDir(0, 1);
      this.tryPlayerOrthoStep(dc, dr);
    } else if (code === 'KeyA' || code === 'ArrowLeft') {
      const [dc, dr] = this.getCameraAlignedOrthoDir(-1, 0);
      this.tryPlayerOrthoStep(dc, dr);
    } else if (code === 'KeyD' || code === 'ArrowRight') {
      const [dc, dr] = this.getCameraAlignedOrthoDir(1, 0);
      this.tryPlayerOrthoStep(dc, dr);
    } else if (code === 'KeyQ') {
      // Attack (prefers Front-Left / held direction / any adjacent enemy in 8 directions)
      const target = this.resolveOmniAttackTile(-1, -1);
      if (target) this.tryPlayerAdjacentAttack(target.col, target.row, e.shiftKey);
    } else if (code === 'KeyE') {
      // Attack (prefers Front-Right / held direction / any adjacent enemy in 8 directions)
      const target = this.resolveOmniAttackTile(1, -1);
      if (target) this.tryPlayerAdjacentAttack(target.col, target.row, e.shiftKey);
    } else if (code === 'KeyF') {
      // Universal 8-Direction Attack (prefers Forward / held direction / any adjacent enemy)
      const target = this.resolveOmniAttackTile(0, -1);
      if (target) this.tryPlayerAdjacentAttack(target.col, target.row, e.shiftKey);
    } else if (code === 'Space') {
      e.preventDefault();
      this.triggerDodgeHop();
    } else if (code === 'KeyL') {
      if (!this.guardHeld) {
        this.guardHeld = true;
        this.triggerGuardStart();
      }
    } else if (code === 'KeyR') {
      this.triggerHeal();
    } else if (code === 'Tab') {
      e.preventDefault();
      this.toggleLockOn();
    }
  };

  private onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
    if (e.code === 'KeyL') {
      this.guardHeld = false;
      if (this.playerState === 'guard') {
        this.playerState = 'idle';
      }
    }
  };

  private pickBoardTileFromEvent(clientX: number, clientY: number): GridCoord | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    _rayMouse.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    _rayMouse.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this.raycaster.setFromCamera(_rayMouse, this.camera);
    const hits = this.raycaster.intersectObject(this.boardCollider, false);
    if (hits.length === 0) return null;
    const pt = hits[0].point;
    return worldToTile(pt.x, pt.z);
  }

  private onMouseDown = (e: MouseEvent) => {
    if (this.phase !== 'playing' || this.paused) return;
    if (e.target !== this.renderer.domElement) return;

    soundEngine.startAmbience();

    if (e.button === 0) {
      if (document.pointerLockElement === this.renderer.domElement) {
        this.triggerHeal();
        return;
      }
      this.draggingCam = true;
      this.dragMoved = false;
      this.downMouseX = e.clientX;
      this.downMouseY = e.clientY;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    } else if (e.button === 2) {
      this.guardHeld = true;
      this.triggerGuardStart();
      this.draggingCam = true;
      this.dragMoved = false;
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    } else if (e.button === 1) {
      e.preventDefault();
      this.toggleLockOn();
    }
  };

  private onMouseUp = (e: MouseEvent) => {
    if (this.phase === 'playing' && !this.paused && e.button === 0 && this.draggingCam && !this.dragMoved) {
      this.triggerHeal();
    }

    if (e.button === 2) {
      this.guardHeld = false;
      if (this.playerState === 'guard') {
        this.playerState = 'idle';
      }
    }
    this.draggingCam = false;
  };

  private onMouseMove = (e: MouseEvent) => {
    if (this.phase !== 'playing' || this.paused) return;

    if (document.pointerLockElement === this.renderer.domElement) {
      this.camYaw -= e.movementX * 0.0042;
      this.camPitch = THREE.MathUtils.clamp(this.camPitch + e.movementY * 0.0032, 0.28, 1.25);
      return;
    }

    if (this.draggingCam) {
      const totalDist = Math.hypot(e.clientX - this.downMouseX, e.clientY - this.downMouseY);
      if (totalDist > 6) this.dragMoved = true;

      if (this.dragMoved) {
        const dx = e.clientX - this.lastMouseX;
        const dy = e.clientY - this.lastMouseY;
        this.camYaw -= dx * 0.0055;
        this.camPitch = THREE.MathUtils.clamp(this.camPitch + dy * 0.0042, 0.28, 1.25);
      }
      this.lastMouseX = e.clientX;
      this.lastMouseY = e.clientY;
    }

    // Throttled raycast hover highlight (~30Hz max)
    const now = performance.now();
    if (now - this.lastHoverCheck > 32) {
      this.lastHoverCheck = now;
      this.hoveredTile = this.pickBoardTileFromEvent(e.clientX, e.clientY);
    }
  };

  private onContextMenu = (e: MouseEvent) => {
    if (e.target === this.renderer.domElement) {
      e.preventDefault();
    }
  };

  private onPointerLockChange = () => {
    this.pointerLocked = document.pointerLockElement === this.renderer.domElement;
    this.pushHudSnapshot();
  };

  private onWheel = (e: WheelEvent) => {
    if (this.phase !== 'playing' || this.paused) return;
    this.camDistance = THREE.MathUtils.clamp(this.camDistance + e.deltaY * 0.008, 8.5, 21.0);
  };

  private onResize = () => {
    if (this.disposed) return;
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
    if (this.composer) this.composer.setSize(width, height);
    if (this.fxaaPass) {
      const pr = this.renderer.getPixelRatio();
      this.fxaaPass.uniforms['resolution'].value.set(1 / (width * pr), 1 / (height * pr));
    }
    if (this.bloomPass) {
      this.bloomPass.resolution.set(width, height);
    }
  };

  private onContextLost = (e: Event) => {
    e.preventDefault();
  };

  private bindEvents(): void {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('wheel', this.onWheel, { passive: true });
    window.addEventListener('resize', this.onResize);
    document.addEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost);
  }

  // =========================================================================
  // PLAYER CHESS-SOULS ACTIONS
  // =========================================================================

  private queueAction(action: QueuedPlayerAction): void {
    this.queuedAction = action;
    this.queuedActionTimer = 0.16;
  }

  private tryPlayerOrthoStep(dc: number, dr: number): void {
    if (this.playerState !== 'idle' && this.playerState !== 'guard') {
      if (this.playerState !== 'dead') this.queueAction({ type: 'step', dc, dr });
      return;
    }
    if (this.playerMoveCooldown > 0) {
      this.queueAction({ type: 'step', dc, dr });
      return;
    }

    const targetCol = this.playerCol + dc;
    const targetRow = this.playerRow + dr;
    if (!this.isOrthogonalStepValid(targetCol, targetRow)) return;

    this.queuedAction = null;
    this.playerCol = targetCol;
    this.playerRow = targetRow;
    const dest = tileToWorld(targetCol, targetRow);
    this.playerFromX = this.playerPos.x;
    this.playerFromZ = this.playerPos.z;
    this.playerToX = dest.x;
    this.playerToZ = dest.z;
    this.playerYaw = Math.atan2(-dc, -dr);
    this.playerState = 'hopping';
    this.playerStateDuration = 0.2;
    this.playerStateTimer = 0.2;
    this.playerMoveCooldown = 0.04;
    soundEngine.playRoll();
  }

  private tryPlayerAdjacentAttack(targetCol: number, targetRow: number, heavy: boolean): void {
    if (this.playerState !== 'idle' && this.playerState !== 'guard') {
      if (this.playerState !== 'dead') this.queueAction({ type: 'diag', col: targetCol, row: targetRow, heavy });
      return;
    }
    if (!this.isAdjacentAttackTile(targetCol, targetRow)) return;

    this.queuedAction = null;

    const dc = targetCol - this.playerCol;
    const dr = targetRow - this.playerRow;
    this.playerYaw = Math.atan2(-dc, -dr);
    this.playerAttackTarget = { col: targetCol, row: targetRow };
    this.playerAttackDealt = false;
    this.playerAttackHeavy = heavy;
    this.playerState = 'attack_diag';
    this.playerStateDuration = heavy ? 0.34 : 0.25;
    this.playerStateTimer = this.playerStateDuration;

    const wp = tileToWorld(targetCol, targetRow);
    this.playerFromX = this.playerPos.x;
    this.playerFromZ = this.playerPos.z;
    this.playerToX = THREE.MathUtils.lerp(this.playerPos.x, wp.x, 0.58);
    this.playerToZ = THREE.MathUtils.lerp(this.playerPos.z, wp.z, 0.58);

    soundEngine.playSwing(heavy);
    this.spawnSlashArc(this.playerPos, this.playerYaw, heavy ? 0xffaa44 : 0xffd788, 3.6, heavy ? 1.2 : 1.0);
    this.pushHudSnapshot();
  }

  private triggerDodgeHop(): void {
    if (this.playerState === 'dead' || this.playerState === 'dodge_hop' || this.playerState === 'capturing') {
      if (this.playerState !== 'dead') this.queueAction({ type: 'dodge' });
      return;
    }

    this.queuedAction = null;

    // Check held WASD for orthogonal dodge hop direction
    let rawDx = 0;
    let rawDz = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) rawDz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) rawDz += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) rawDx -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) rawDx += 1;

    let hopCol = this.playerCol;
    let hopRow = this.playerRow;
    let foundTile = false;

    if (rawDx !== 0 || rawDz !== 0) {
      const [dc, dr] = this.getCameraAlignedOrthoDir(rawDx, rawDz);
      if (this.isOrthogonalStepValid(this.playerCol + dc, this.playerRow + dr)) {
        hopCol = this.playerCol + dc;
        hopRow = this.playerRow + dr;
        foundTile = true;
      }
    } else {
      for (const [dc, dr] of [
        [0, 1],
        [-1, 0],
        [1, 0],
        [0, -1],
      ]) {
        if (this.isOrthogonalStepValid(this.playerCol + dc, this.playerRow + dr)) {
          hopCol = this.playerCol + dc;
          hopRow = this.playerRow + dr;
          foundTile = true;
          break;
        }
      }
    }

    this.playerFromX = this.playerPos.x;
    this.playerFromZ = this.playerPos.z;
    if (foundTile) {
      this.playerInPlaceDodge = false;
      this.playerCol = hopCol;
      this.playerRow = hopRow;
      const dest = tileToWorld(hopCol, hopRow);
      this.playerToX = dest.x;
      this.playerToZ = dest.z;
      this.playerYaw = Math.atan2(-(this.playerToX - this.playerFromX), -(this.playerToZ - this.playerFromZ));
    } else {
      this.playerInPlaceDodge = true;
      this.playerToX = this.playerFromX;
      this.playerToZ = this.playerFromZ;
    }

    this.playerState = 'dodge_hop';
    this.playerStateDuration = 0.28;
    this.playerStateTimer = 0.28;
    soundEngine.playRoll();
  }

  private triggerGuardStart(): void {
    if (this.playerState === 'idle' || (this.playerState === 'hopping' && this.playerStateTimer < 0.08)) {
      if (this.playerState === 'hopping') {
        this.playerPos.set(this.playerToX, 0, this.playerToZ);
        this.playerRig.bodyPivot.position.y = 0;
        this.playerRig.bodyPivot.rotation.x = 0;
      }
      this.playerState = 'guard';
      this.playerParryWindow = this.difficulty.parryWindowSec;
      soundEngine.playParryReady();
      this.pushHudSnapshot();
    }
  }

  private triggerHeal(): void {
    const canCancelHopTail = this.playerState === 'hopping' && this.playerStateTimer < 0.08;
    if (this.playerState !== 'idle' && this.playerState !== 'guard' && !canCancelHopTail) return;
    if (this.flasks <= 0 || this.hp >= this.maxHp) return;

    if (canCancelHopTail) {
      this.playerPos.set(this.playerToX, 0, this.playerToZ);
      this.playerRig.bodyPivot.position.y = 0;
      this.playerRig.bodyPivot.rotation.x = 0;
    }

    this.flasks -= 1;
    this.hp = Math.min(this.maxHp, this.hp + 58);
    this.playerState = 'heal';
    this.playerStateDuration = 0.42;
    this.playerStateTimer = 0.42;
    soundEngine.playHeal();
    this.spawnShockwaveRing(this.playerPos.x, this.playerPos.z, 2.4, 0.48, 0xfbbf24, false);
    this.pushHudSnapshot();
  }

  private toggleLockOn(): void {
    if (this.lockedEnemyId !== null) {
      this.lockedEnemyId = null;
      return;
    }
    let best: EnemyEntity | null = null;
    let bestScore = Infinity;
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.state === 'dying') continue;
      const dist = Math.hypot(e.col - this.playerCol, e.row - this.playerRow);
      const score = dist - (e.kind === 'queen' && this.bossAwakened ? 2.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    this.lockedEnemyId = best ? best.id : null;
  }

  private getLockedEnemy(): EnemyEntity | null {
    if (this.lockedEnemyId === null) return null;
    const found = this.enemies.find((e) => e.id === this.lockedEnemyId);
    if (!found || found.state === 'dead' || found.state === 'dying') {
      this.lockedEnemyId = null;
      return null;
    }
    return found;
  }

  // =========================================================================
  // VFX SPAWNERS
  // =========================================================================

  private spawnSlashArc(pos: THREE.Vector3, yaw: number, colorHex: number, radius: number, scale = 1): void {
    const geo = new THREE.RingGeometry(radius * 0.48, radius, 28, 1, -Math.PI * 0.35, Math.PI * 0.7);
    const mat = createSlashArcMaterial(colorHex);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(pos.x, 1.0, pos.z);
    mesh.rotation.x = -Math.PI / 2;
    mesh.rotation.z = yaw + Math.PI / 2;
    mesh.scale.setScalar(scale);
    this.scene.add(mesh);
    this.slashVfxs.push({ mesh, mat, age: 0, duration: 0.24 });
  }

  private spawnShockwaveRing(
    x: number,
    z: number,
    maxRadius: number,
    duration: number,
    colorHex: number,
    damagesPlayer: boolean
  ): void {
    const geo = new THREE.PlaneGeometry(maxRadius * 2, maxRadius * 2);
    geo.rotateX(-Math.PI / 2);
    const mat = createShockwaveRingMaterial(colorHex);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, 0.06, z);
    mesh.renderOrder = 2;
    this.scene.add(mesh);
    this.ringVfxs.push({
      mesh,
      mat,
      age: 0,
      duration,
      maxRadius,
      damagesPlayer,
      hitPlayer: false,
      originX: x,
      originZ: z,
    });
  }

  private spawnBeam(x1: number, z1: number, x2: number, z2: number, colorHex = 0xff2b5c): void {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.max(0.5, Math.hypot(dx, dz));
    const geo = new THREE.CylinderGeometry(0.26, 0.26, len, 10);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set((x1 + x2) * 0.5, 0.9, (z1 + z2) * 0.5);
    mesh.rotation.y = Math.atan2(dx, dz);
    this.scene.add(mesh);
    this.beamVfxs.push({ mesh, mat, age: 0, duration: 0.34 });
  }

  private spawnTileImpact(col: number, row: number, colorHex = 0xff3b5c, heavy = false): void {
    if (!this.isInBounds(col, row)) return;
    const wp = tileToWorld(col, row);

    // 1. Expanding fiery shockwave ring on the square
    this.spawnShockwaveRing(wp.x, wp.z, heavy ? 2.85 : 2.1, heavy ? 0.48 : 0.36, colorHex, false);

    // 2. Vertical impact light pillar
    const pGeo = new THREE.CylinderGeometry(heavy ? 0.22 : 0.14, heavy ? 1.05 : 0.72, heavy ? 4.4 : 2.8, 16, 1, true);
    pGeo.translate(0, heavy ? 2.2 : 1.4, 0);
    const pMat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: heavy ? 0.88 : 0.72,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const pMesh = new THREE.Mesh(pGeo, pMat);
    pMesh.position.set(wp.x, 0.04, wp.z);
    this.scene.add(pMesh);
    this.pillarVfxs.push({ mesh: pMesh, mat: pMat, age: 0, duration: heavy ? 0.42 : 0.3 });

    // 3. Flying ember spark burst
    const count = heavy ? 22 : 14;
    const pos = new Float32Array(count * 3);
    const vel = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = (heavy ? 4.8 : 3.2) * (0.45 + Math.random() * 0.75);
      pos[i * 3] = wp.x + (Math.random() - 0.5) * 0.5;
      pos[i * 3 + 1] = 0.18;
      pos[i * 3 + 2] = wp.z + (Math.random() - 0.5) * 0.5;
      vel[i * 3] = Math.cos(ang) * spd;
      vel[i * 3 + 1] = (heavy ? 7.2 : 5.0) * (0.55 + Math.random() * 0.65);
      vel[i * 3 + 2] = Math.sin(ang) * spd;
    }
    const spGeo = new THREE.BufferGeometry();
    spGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const spMat = new THREE.PointsMaterial({
      color: colorHex,
      size: heavy ? 0.28 : 0.2,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const pts = new THREE.Points(spGeo, spMat);
    this.scene.add(pts);
    this.sparkVfxs.push({ points: pts, velocities: vel, mat: spMat, age: 0, duration: heavy ? 0.55 : 0.42 });

    // 4. Flash board shader burst channel
    const idx = (row * BOARD_SIZE + col) * 4;
    this.tileStateData[idx + 3] = 255;
  }

  private addTileTelegraph(
    col: number,
    row: number,
    duration: number,
    damage: number,
    isBeamLane = false,
    parryable = false,
    impactColor = 0xff3b5c
  ): void {
    if (!this.isInBounds(col, row)) return;
    const wp = tileToWorld(col, row);
    const mat = createTileTelegraphMaterial();
    const decalMesh = new THREE.Mesh(this.telegraphPlaneGeo, mat);
    decalMesh.position.set(wp.x, 0.032, wp.z);
    decalMesh.renderOrder = 2;
    this.scene.add(decalMesh);

    this.tileTelegraphs.push({
      col,
      row,
      timer: duration,
      duration,
      damage,
      erupted: false,
      isBeamLane,
      parryable,
      impactColor,
      decalMesh,
    });
  }

  // =========================================================================
  // DAMAGE, CAPTURE-ON-KILL & PARRY
  // =========================================================================

  private resolvePlayerDiagonalStrike(): boolean {
    if (!this.playerAttackTarget) return false;
    const target = this.getEnemyAtTile(this.playerAttackTarget.col, this.playerAttackTarget.row);
    if (!target) return false;

    const baseDmg = this.playerAttackHeavy ? 56 : 38;
    const poiseDmg = this.playerAttackHeavy ? 42 : 26;
    const isCrit = target.state === 'staggered';
    const finalDmg = Math.round(baseDmg * (isCrit ? 1.75 : 1.0));

    target.hp = Math.max(0, target.hp - finalDmg);
    target.hitFlash = 1.0;

    if (target.kind === 'queen' && !this.bossAwakened) {
      this.awakenQueenBoss();
    } else if (target.state === 'dormant') {
      target.state = 'idle';
      target.attackCooldown = 0.55;
    }

    // Poise break & Stagger
    if (target.hp > 0 && target.state !== 'staggered') {
      target.poise -= poiseDmg;
      if (target.poise <= 0) {
        target.poise = target.maxPoise;
        target.state = 'staggered';
        target.stateTimer = target.kind === 'queen' ? 2.6 : 1.6;
        soundEngine.playBossCue('stagger');
        this.spawnShockwaveRing(target.pos.x, target.pos.z, target.kind === 'queen' ? 4.2 : 2.3, 0.4, 0xfef08a, false);
        if (target.kind === 'queen') {
          this.showBanner('SOVEREIGN STANCE BROKEN', 'gold');
        }
      }
    }

    // Queen Phase 2 transition
    if (target.kind === 'queen' && target.bossPhase === 1 && target.hp > 0 && target.hp <= target.maxHp * 0.5) {
      target.bossPhase = 2;
      this.bossPhase = 2;
      this.showBanner('PHASE II · ECLIPSE OF THE BOARD', 'crimson');
      soundEngine.playBossCue('awaken');
      this.camShake = 0.65;
      this.spawnShockwaveRing(target.pos.x, target.pos.z, 10.5, 0.75, 0xe11d48, false);
    }

    soundEngine.playHit(this.playerAttackHeavy || target.hp <= 0);
    this.hitstopTimer = target.hp <= 0 ? 0.08 : this.playerAttackHeavy ? 0.06 : 0.032;
    this.camShake = Math.max(this.camShake, target.hp <= 0 ? 0.36 : 0.18);

    // KILL & CAPTURE: Pawn takes the slain piece's square!
    if (target.hp <= 0) {
      const capCol = target.col;
      const capRow = target.row;
      this.killEnemy(target);

      this.playerCol = capCol;
      this.playerRow = capRow;
      const dest = tileToWorld(capCol, capRow);
      this.playerFromX = this.playerPos.x;
      this.playerFromZ = this.playerPos.z;
      this.playerToX = dest.x;
      this.playerToZ = dest.z;
      this.playerState = 'capturing';
      this.playerStateDuration = 0.34;
      this.playerStateTimer = 0.34;
      return true;
    }
    return false;
  }

  private killEnemy(e: EnemyEntity): void {
    e.state = 'dying';
    e.stateTimer = 0.95;
    this.souls += e.soulsReward;
    if (this.lockedEnemyId === e.id) {
      this.lockedEnemyId = null;
    }

    if (e.kind === 'queen') {
      soundEngine.playBossCue('slam');
      this.camShake = 0.85;
      this.spawnShockwaveRing(e.pos.x, e.pos.z, 14.0, 1.1, 0xfbbf24, false);
      this.showBanner('CHECKMATE · SOVEREIGN FELLED', 'gold');
      setTimeout(() => {
        if (!this.disposed && this.phase === 'playing') {
          this.phase = 'victory';
          if (document.pointerLockElement === this.renderer.domElement) {
            document.exitPointerLock?.();
          }
          this.pushHudSnapshot();
        }
      }, 1500);
    }
  }

  private damagePlayer(amount: number, attacker: EnemyEntity | null, parryable: boolean): void {
    if (this.playerState === 'dead') return;

    // Dodge Hop & Capture-leap i-frames!
    if (this.playerState === 'dodge_hop' && this.playerStateTimer > 0.04) {
      return;
    }
    if (this.playerState === 'capturing') {
      return;
    }

    // Timed Parry!
    if (parryable && this.playerState === 'guard' && this.playerParryWindow > 0 && attacker) {
      this.parriesCount += 1;
      this.hitstopTimer = 0.11;
      this.camShake = 0.44;
      soundEngine.playParry();
      this.spawnShockwaveRing(this.playerPos.x, this.playerPos.z, 4.2, 0.5, 0xfde047, false);
      this.spawnTileImpact(this.playerCol, this.playerRow, 0xfbbf24, true);

      attacker.poise -= attacker.kind === 'queen' ? 60 : 100;
      attacker.hitFlash = 1.0;
      if (attacker.poise <= 0) {
        attacker.poise = attacker.maxPoise;
        attacker.state = 'staggered';
        attacker.stateTimer = attacker.kind === 'queen' ? 2.8 : 2.2;
        this.showBanner(attacker.kind === 'queen' ? 'SOVEREIGN PARRIED!' : 'PARRY · STAGGERED!', 'gold');
      } else {
        this.showBanner('PARRY DEFLECT!', 'gold');
      }
      return;
    }

    // Shield Guard mitigation
    if (this.playerState === 'guard') {
      const reduced = Math.max(3, Math.round(amount * 0.25));
      this.hp = Math.max(0, this.hp - reduced);
      this.camShake = 0.18;
      soundEngine.playBlock();
      if (this.hp <= 0) this.killPlayer();
      return;
    }

    // Direct Hit
    this.hp = Math.max(0, this.hp - amount);
    this.playerHitFlash = 1.0;
    this.camShake = 0.42;
    soundEngine.playHit(true);

    if (this.hp <= 0) {
      this.killPlayer();
    } else if (this.playerState === 'idle') {
      this.playerState = 'hitstun';
      this.playerStateDuration = 0.2;
      this.playerStateTimer = 0.2;
    }
  }

  private killPlayer(): void {
    this.playerState = 'dead';
    this.playerStateTimer = 1.4;
    this.phase = 'gameover';
    this.showBanner('YOU DIED', 'crimson');
    if (document.pointerLockElement === this.renderer.domElement) {
      document.exitPointerLock?.();
    }
    this.pushHudSnapshot();
  }

  private awakenQueenBoss(): void {
    if (this.bossAwakened) return;
    this.bossAwakened = true;
    const queen = this.enemies.find((e) => e.kind === 'queen');
    if (queen && queen.state === 'dormant') {
      queen.state = 'idle';
      queen.attackCooldown = 1.0;
    }
    soundEngine.playBossCue('awaken');
    this.camShake = 0.45;
    this.showBanner('OBSIDIAN QUEEN AWAKENS', 'crimson');
  }

  // =========================================================================
  // MAIN LOOP
  // =========================================================================

  private loop = (): void => {
    if (this.disposed) return;

    const rawDelta = Math.min(0.05, this.clock.getDelta());
    const elapsed = this.clock.getElapsedTime();

    this.update(rawDelta, elapsed);

    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.loop);
    } else {
      this.frameId = requestAnimationFrame(this.loop);
    }
  };

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private update(rawDt: number, elapsed: number): void {
    const dt = rawDt;

    if (this.phase === 'title') {
      this.camYaw = Math.sin(elapsed * 0.22) * 0.4;
      this.camLookTarget.set(0, 1.2, -1.0);
      const titleDist = 18.5;
      this.camera.position.set(
        Math.sin(this.camYaw) * titleDist,
        10.5,
        Math.cos(this.camYaw) * titleDist
      );
      this.camera.lookAt(this.camLookTarget);
      this.updateShaders(elapsed);
      return;
    }

    if (this.phase === 'playing' && this.paused) {
      this.updateCamera(dt);
      this.updateShaders(elapsed);
      return;
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= rawDt;
      if (this.bannerTimer <= 0) {
        this.bannerState = null;
      }
    }

    if (this.hitstopTimer > 0) {
      this.hitstopTimer -= rawDt;
      this.updateShaders(elapsed);
      return;
    }

    if (this.phase === 'playing') {
      this.elapsedSeconds += dt;
      this.updatePlayer(dt, elapsed);
      this.updateEnemies(dt, elapsed);
      this.updateTileTelegraphs(dt);
    } else if (this.phase === 'gameover') {
      this.playerDissolve = Math.min(1, this.playerDissolve + dt * 0.85);
      for (const u of this.playerRig.uniforms) {
        u.uDissolve.value = this.playerDissolve;
      }
    }

    this.updateVfxs(dt);
    this.updateCamera(dt);
    this.updateShaders(elapsed);

    this.hudSyncAccum += dt;
    if (this.hudSyncAccum >= 0.05) {
      this.hudSyncAccum = 0;
      this.pushHudSnapshot();
    }
  }

  private updatePlayer(dt: number, elapsed: number): void {
    // Keyboard camera orbit Z / C
    if (this.keys.has('KeyZ')) this.camYaw += 2.1 * dt;
    if (this.keys.has('KeyC')) this.camYaw -= 2.1 * dt;

    if (this.playerMoveCooldown > 0) {
      this.playerMoveCooldown = Math.max(0, this.playerMoveCooldown - dt);
    }

    if (this.queuedActionTimer > 0) {
      this.queuedActionTimer -= dt;
      if (this.queuedActionTimer <= 0) {
        this.queuedAction = null;
      }
    }

    if (this.playerParryWindow > 0) {
      this.playerParryWindow = Math.max(0, this.playerParryWindow - dt);
    }
    if (this.playerHitFlash > 0) {
      this.playerHitFlash = Math.max(0, this.playerHitFlash - dt * 5);
    }

    const bp = this.playerRig.bodyPivot;

    if (this.playerState === 'hopping') {
      this.playerStateTimer -= dt;
      const t = 1 - Math.max(0, this.playerStateTimer) / this.playerStateDuration;
      const smooth = t * t * (3 - 2 * t);
      this.playerPos.x = THREE.MathUtils.lerp(this.playerFromX, this.playerToX, smooth);
      this.playerPos.z = THREE.MathUtils.lerp(this.playerFromZ, this.playerToZ, smooth);
      bp.position.y = Math.sin(t * Math.PI) * 1.15;
      bp.rotation.x = Math.sin(t * Math.PI) * -0.18;

      if (this.playerStateTimer <= 0) {
        this.playerPos.set(this.playerToX, 0, this.playerToZ);
        bp.position.y = 0;
        bp.rotation.x = 0;
        soundEngine.playMoveClack(false);
        this.playerState = this.guardHeld ? 'guard' : 'idle';
      }
    } else if (this.playerState === 'dodge_hop') {
      this.playerStateTimer -= dt;
      const t = 1 - Math.max(0, this.playerStateTimer) / this.playerStateDuration;
      this.playerPos.x = THREE.MathUtils.lerp(this.playerFromX, this.playerToX, t);
      this.playerPos.z = THREE.MathUtils.lerp(this.playerFromZ, this.playerToZ, t);
      bp.position.y = Math.sin(t * Math.PI) * (this.playerInPlaceDodge ? 0.65 : 1.35);
      bp.rotation.x = this.playerInPlaceDodge ? Math.sin(t * Math.PI) * 0.35 : -t * Math.PI * 2;

      if (this.playerStateTimer <= 0) {
        this.playerPos.set(this.playerToX, 0, this.playerToZ);
        bp.position.y = 0;
        bp.rotation.x = 0;
        soundEngine.playMoveClack(false);
        this.playerState = this.guardHeld ? 'guard' : 'idle';
      }
    } else if (this.playerState === 'attack_diag') {
      this.playerStateTimer -= dt;
      const t = 1 - Math.max(0, this.playerStateTimer) / this.playerStateDuration;
      const lungeWave = Math.sin(t * Math.PI);
      this.playerPos.x = THREE.MathUtils.lerp(this.playerFromX, this.playerToX, lungeWave);
      this.playerPos.z = THREE.MathUtils.lerp(this.playerFromZ, this.playerToZ, lungeWave);
      bp.position.y = lungeWave * 0.72;
      bp.rotation.x = -lungeWave * 0.28;

      if (!this.playerAttackDealt && t >= 0.42) {
        this.playerAttackDealt = true;
        const captured = this.resolvePlayerDiagonalStrike();
        if (captured) {
          return;
        }
      }

      if (this.playerStateTimer <= 0) {
        this.playerPos.set(this.playerFromX, 0, this.playerFromZ);
        bp.position.y = 0;
        bp.rotation.x = 0;
        this.playerState = this.guardHeld ? 'guard' : 'idle';
      }
    } else if (this.playerState === 'capturing') {
      this.playerStateTimer -= dt;
      const t = 1 - Math.max(0, this.playerStateTimer) / this.playerStateDuration;
      const smooth = t * t * (3 - 2 * t);
      this.playerPos.x = THREE.MathUtils.lerp(this.playerFromX, this.playerToX, smooth);
      this.playerPos.z = THREE.MathUtils.lerp(this.playerFromZ, this.playerToZ, smooth);
      bp.position.y = Math.sin(t * Math.PI) * 1.9;
      bp.rotation.x = Math.sin(t * Math.PI) * -0.22;

      if (this.playerStateTimer <= 0) {
        this.playerPos.set(this.playerToX, 0, this.playerToZ);
        bp.position.y = 0;
        bp.rotation.x = 0;
        soundEngine.playMoveClack(true);
        this.spawnTileImpact(this.playerCol, this.playerRow, 0xfbbf24, true);
        this.playerState = this.guardHeld ? 'guard' : 'idle';
      }
    } else if (this.playerState === 'heal' || this.playerState === 'hitstun') {
      this.playerStateTimer -= dt;
      bp.position.y = this.playerState === 'heal' ? Math.sin((1 - this.playerStateTimer / 0.42) * Math.PI) * 0.28 : 0;
      bp.rotation.x = this.playerState === 'hitstun' ? 0.22 : 0;
      if (this.playerStateTimer <= 0) {
        bp.position.y = 0;
        bp.rotation.x = 0;
        this.playerState = this.guardHeld ? 'guard' : 'idle';
      }
    } else {
      // Drain buffered action immediately on landing!
      if (this.queuedAction && this.playerMoveCooldown <= 0) {
        const qa = this.queuedAction;
        this.queuedAction = null;
        if (qa.type === 'step') this.tryPlayerOrthoStep(qa.dc, qa.dr);
        else if (qa.type === 'diag') this.tryPlayerAdjacentAttack(qa.col, qa.row, qa.heavy);
        else if (qa.type === 'dodge') this.triggerDodgeHop();
      }

      const locked = this.getLockedEnemy();
      if (locked) {
        const dx = locked.pos.x - this.playerPos.x;
        const dz = locked.pos.z - this.playerPos.z;
        this.playerYaw = lerpAngle(this.playerYaw, Math.atan2(-dx, -dz), 1 - Math.exp(-10 * dt));
      } else {
        this.playerYaw = lerpAngle(this.playerYaw, 0, 1 - Math.exp(-8 * dt));
      }
      bp.position.y = this.playerState === 'guard' ? -0.05 : Math.sin(elapsed * 2.4) * 0.02;
      bp.rotation.x = this.playerState === 'guard' ? 0.1 : 0;
    }

    // Sword, Shield & Radiant Parry Ward animations
    const sw = this.playerRig.swordPivot;
    const sh = this.playerRig.shieldPivot;
    const ward = this.playerRig.parryWard;
    const floorRing = this.playerRig.parryFloorRing;

    if (sw && sh) {
      if (this.playerState === 'attack_diag') {
        const t = 1 - Math.max(0, this.playerStateTimer) / this.playerStateDuration;
        const swing = t < 0.28 ? -t / 0.28 : Math.sin(((t - 0.28) / 0.72) * Math.PI);
        sw.rotation.x = 0.45 + swing * 1.15;
        sw.rotation.y = -0.15 + swing * 0.95;
        sw.rotation.z = -0.22 - swing * 0.55;
        sh.position.set(-0.56, 0.94, -0.18);
        sh.rotation.set(0.05, 0.58, 0.08);
      } else if (this.playerState === 'capturing') {
        const t = 1 - Math.max(0, this.playerStateTimer) / this.playerStateDuration;
        sw.rotation.x = THREE.MathUtils.lerp(-0.3, 1.55, Math.min(1, t * 1.35));
        sw.rotation.y = 0;
        sw.rotation.z = 0;
      } else if (this.playerState === 'guard') {
        const isParry = this.playerParryWindow > 0;
        // Shield snaps squarely in front of the Pawn during Parry, braced close during Guard
        const tx = isParry ? -0.08 : -0.24;
        const ty = isParry ? 1.04 : 0.96;
        const tz = isParry ? -0.68 : -0.56;
        sh.position.x = THREE.MathUtils.damp(sh.position.x, tx, 26, dt);
        sh.position.y = THREE.MathUtils.damp(sh.position.y, ty, 26, dt);
        sh.position.z = THREE.MathUtils.damp(sh.position.z, tz, 26, dt);
        sh.rotation.y = THREE.MathUtils.damp(sh.rotation.y, isParry ? 0.08 : 0.24, 24, dt);
        sh.rotation.z = THREE.MathUtils.damp(sh.rotation.z, isParry ? 0.22 : 0.05, 24, dt);

        sw.rotation.x = THREE.MathUtils.damp(sw.rotation.x, isParry ? 0.12 : 0.28, 20, dt);
        sw.rotation.y = THREE.MathUtils.damp(sw.rotation.y, 0.3, 20, dt);
        sw.rotation.z = THREE.MathUtils.damp(sw.rotation.z, isParry ? 0.25 : -0.08, 20, dt);
      } else {
        const idleBob = Math.sin(elapsed * 2.4) * 0.03;
        sh.position.x = THREE.MathUtils.damp(sh.position.x, -0.56, 16, dt);
        sh.position.y = THREE.MathUtils.damp(sh.position.y, 0.94 + idleBob, 16, dt);
        sh.position.z = THREE.MathUtils.damp(sh.position.z, -0.18, 16, dt);
        sh.rotation.set(0.05, THREE.MathUtils.damp(sh.rotation.y, 0.58, 16, dt), THREE.MathUtils.damp(sh.rotation.z, 0.08, 16, dt));

        sw.rotation.x = THREE.MathUtils.damp(sw.rotation.x, 0.45 + idleBob, 16, dt);
        sw.rotation.y = THREE.MathUtils.damp(sw.rotation.y, -0.15, 16, dt);
        sw.rotation.z = THREE.MathUtils.damp(sw.rotation.z, -0.22, 16, dt);
      }
    }

    if (ward && floorRing) {
      if (this.playerState === 'guard') {
        const isParry = this.playerParryWindow > 0;
        ward.visible = true;
        ward.material.uniforms.uTime.value = elapsed;
        ward.material.uniforms.uMode.value = isParry ? 1.0 : 0.0;
        ward.material.uniforms.uOpacity.value = isParry ? 0.92 : 0.36;
        const scale = isParry ? 1.08 + 0.08 * Math.sin(elapsed * 22) : 0.88;
        ward.scale.setScalar(scale);

        floorRing.visible = true;
        floorRing.material.color.setHex(isParry ? 0xfbbf24 : 0x60a5fa);
        floorRing.material.opacity = isParry ? 0.78 + 0.18 * Math.sin(elapsed * 22) : 0.26;
        floorRing.scale.setScalar(isParry ? 1.15 : 0.92);
      } else {
        ward.visible = false;
        floorRing.visible = false;
      }
    }

    // Scale & fade contact shadow with Pawn lift height
    const liftRatio = THREE.MathUtils.clamp(bp.position.y / 2.0, 0, 0.7);
    this.playerRig.contactShadow.scale.setScalar(1 - liftRatio * 0.35);
    this.playerRig.contactShadow.material.opacity = 0.58 * (1 - liftRatio * 0.6);

    // Awaken Queen Boss if player crosses north of Rank 5 (row <= 4) or 5+ pieces defeated
    const defeatedCount = this.enemies.filter((e) => e.state === 'dead' || e.state === 'dying').length;
    if (!this.bossAwakened && (this.playerRow <= 4 || defeatedCount >= 5)) {
      this.awakenQueenBoss();
    }

    this.playerRig.root.position.copy(this.playerPos);
    this.playerRig.root.rotation.y = this.playerYaw;

    for (const u of this.playerRig.uniforms) {
      u.uHitFlash.value = this.playerHitFlash;
      u.uDissolve.value = this.playerDissolve;
    }
  }

  // =========================================================================
  // CHESS-ACCURATE ENEMY AI & ANIMATION
  // =========================================================================

  private startEnemyChessMove(e: EnemyEntity, destCol: number, destRow: number, duration: number, arcHeight: number): void {
    e.col = destCol;
    e.row = destRow;
    const dest = tileToWorld(destCol, destRow);
    e.fromX = e.pos.x;
    e.fromZ = e.pos.z;
    e.toX = dest.x;
    e.toZ = dest.z;
    e.moveAge = 0;
    e.moveDuration = duration * Math.max(0.65, 1 / this.difficulty.enemySpeedScale);
    e.moveArcHeight = arcHeight;
    e.yaw = Math.atan2(-(dest.x - e.fromX), -(dest.z - e.fromZ));
    e.state = 'moving';
  }

  private getRaySlideDestination(
    e: EnemyEntity,
    dirs: Array<[number, number]>,
    maxSteps: number,
    preferCol: number,
    preferRow: number
  ): GridCoord | null {
    let bestTile: GridCoord | null = null;
    let bestDist = Math.hypot(e.col - preferCol, e.row - preferRow);

    for (const [dc, dr] of dirs) {
      for (let step = 1; step <= maxSteps; step++) {
        const nc = e.col + dc * step;
        const nr = e.row + dr * step;
        if (!this.isInBounds(nc, nr) || this.isTileOccupied(nc, nr, e.id)) break;
        const d = Math.hypot(nc - preferCol, nr - preferRow);
        if (d < bestDist) {
          bestDist = d;
          bestTile = { col: nc, row: nr };
        }
      }
    }
    return bestTile;
  }

  private updateEnemies(dt: number, elapsed: number): void {
    let activeCount = 0;
    for (const e of this.enemies) {
      if (e.kind !== 'queen' && e.state !== 'dormant' && e.state !== 'dead' && e.state !== 'dying') {
        activeCount++;
      }
    }

    for (const e of this.enemies) {
      if (e.state === 'dead') continue;

      if (e.hitFlash > 0) {
        e.hitFlash = Math.max(0, e.hitFlash - dt * 5.5);
      }

      if (e.state === 'dying') {
        e.stateTimer -= dt;
        e.dissolve = Math.min(1, 1 - e.stateTimer / 0.95);
        e.rig.contactShadow.material.opacity = Math.max(0, 0.58 * (1 - e.dissolve));
        for (const u of e.rig.uniforms) {
          u.uDissolve.value = e.dissolve;
          u.uHitFlash.value = e.hitFlash;
        }
        if (e.stateTimer <= 0) {
          e.state = 'dead';
          e.rig.root.visible = false;
        }
        continue;
      }

      const distTiles = Math.hypot(this.playerCol - e.col, this.playerRow - e.row);
      const dx = this.playerPos.x - e.pos.x;
      const dz = this.playerPos.z - e.pos.z;
      const angleToPlayer = Math.atan2(-dx, -dz);

      const timeScale = 1 / this.difficulty.enemySpeedScale;

      if (e.state === 'staggered') {
        e.stateTimer -= dt;
        e.rig.bodyPivot.rotation.x = THREE.MathUtils.damp(e.rig.bodyPivot.rotation.x, 0.28, 10, dt);
        e.rig.bodyPivot.position.y = THREE.MathUtils.damp(e.rig.bodyPivot.position.y, -0.1, 10, dt);
        if (e.stateTimer <= 0) {
          e.state = 'idle';
          e.attackCooldown = 0.75 * timeScale;
        }
      } else if (e.kind === 'queen') {
        this.updateQueenBoss(e, dt, elapsed, angleToPlayer);
      } else {
        // Normal Staunton Pieces: strictly grid-based chess movements & attacks!
        if (e.state === 'dormant') {
          if (distTiles * TILE_SIZE < e.aggroRange && activeCount < this.difficulty.maxActiveEnemies) {
            e.state = 'idle';
            e.attackCooldown = (0.5 + Math.random() * 0.5) * timeScale;
            activeCount++;
          }
        } else if (e.state === 'moving') {
          e.moveAge += dt;
          const t = Math.min(1, e.moveAge / e.moveDuration);
          const smooth = t * t * (3 - 2 * t);
          e.pos.x = THREE.MathUtils.lerp(e.fromX, e.toX, smooth);
          e.pos.z = THREE.MathUtils.lerp(e.fromZ, e.toZ, smooth);
          e.rig.bodyPivot.position.y = Math.sin(t * Math.PI) * e.moveArcHeight;
          e.rig.bodyPivot.rotation.x = Math.sin(t * Math.PI) * -0.16;

          if (t >= 1) {
            e.pos.set(e.toX, 0, e.toZ);
            e.rig.bodyPivot.position.y = 0;
            e.rig.bodyPivot.rotation.x = 0;
            soundEngine.playMoveClack(e.kind === 'rook' || e.kind === 'knight');
            if (e.kind === 'knight') {
              this.spawnTileImpact(e.col, e.row, 0xe11d48, false);
            }
            e.state = 'idle';
            e.attackCooldown = (e.kind === 'pawn' ? 1.15 : 1.05) * timeScale;
          }
        } else if (e.state === 'idle') {
          e.rig.bodyPivot.rotation.x = THREE.MathUtils.damp(e.rig.bodyPivot.rotation.x, 0, 10, dt);
          e.rig.bodyPivot.position.y = THREE.MathUtils.damp(e.rig.bodyPivot.position.y, 0, 10, dt);
          e.attackCooldown -= dt;
          e.yaw = lerpAngle(e.yaw, angleToPlayer, 1 - Math.exp(-6 * dt));

          if (e.attackCooldown <= 0) {
            this.decideEnemyChessAction(e);
          }
        } else if (e.state === 'windup') {
          e.stateTimer -= dt;
          e.rig.bodyPivot.position.y = THREE.MathUtils.damp(e.rig.bodyPivot.position.y, 0.45, 10, dt);
          e.rig.bodyPivot.rotation.x = THREE.MathUtils.damp(e.rig.bodyPivot.rotation.x, 0.16, 10, dt);
          if (e.stateTimer <= 0) {
            e.state = 'attack';
            e.hasDealtHit = false;
            if (e.kind === 'knight' && e.strikeTile) {
              const wp = tileToWorld(e.strikeTile.col, e.strikeTile.row);
              e.fromX = e.pos.x;
              e.fromZ = e.pos.z;
              e.toX = wp.x;
              e.toZ = wp.z;
              e.attackDuration = 0.42;
              e.stateTimer = 0.42;
            } else if ((e.kind === 'rook' || e.kind === 'bishop') && e.strikeTiles.length > 0) {
              const dest = e.strikeTiles[e.strikeTiles.length - 1];
              const wp = tileToWorld(dest.col, dest.row);
              e.fromX = e.pos.x;
              e.fromZ = e.pos.z;
              e.toX = wp.x;
              e.toZ = wp.z;
              e.attackDuration = Math.min(0.46, 0.22 + e.strikeTiles.length * 0.04);
              e.stateTimer = e.attackDuration;
              soundEngine.playSwing(true);
            } else {
              e.attackDuration = 0.28;
              e.stateTimer = 0.28;
            }
          }
        } else if (e.state === 'attack') {
          this.executeEnemyChessAttack(e, dt);
        } else if (e.state === 'recover') {
          e.stateTimer -= dt;
          e.rig.bodyPivot.position.y = THREE.MathUtils.damp(e.rig.bodyPivot.position.y, 0, 10, dt);
          e.rig.bodyPivot.rotation.x = THREE.MathUtils.damp(e.rig.bodyPivot.rotation.x, 0, 10, dt);
          if (e.stateTimer <= 0) {
            e.state = 'idle';
            e.attackCooldown = (1.0 + Math.random() * 0.7) * timeScale;
          }
        }
      }

      const liftRatio = THREE.MathUtils.clamp(e.rig.bodyPivot.position.y / 3.0, 0, 0.7);
      e.rig.contactShadow.scale.setScalar(1 - liftRatio * 0.35);
      e.rig.contactShadow.material.opacity = 0.58 * (1 - liftRatio * 0.6);

      e.rig.root.position.copy(e.pos);
      e.rig.root.rotation.y = e.yaw;

      for (const u of e.rig.uniforms) {
        u.uHitFlash.value = e.hitFlash;
        u.uDissolve.value = e.dissolve;
      }
    }
  }

  private decideEnemyChessAction(e: EnemyEntity): void {
    const dc = this.playerCol - e.col;
    const dr = this.playerRow - e.row;
    const timeScale = 1 / this.difficulty.enemySpeedScale;

    if (e.kind === 'pawn') {
      // Chess Black Pawn: attacks strictly on its 2 front-diagonal squares (+1 row, ±1 col)
      if (dr === 1 && Math.abs(dc) === 1) {
        const windup = 0.7 * timeScale;
        e.state = 'windup';
        e.stateTimer = windup;
        e.strikeTile = { col: this.playerCol, row: this.playerRow };
        this.addTileTelegraph(this.playerCol, this.playerRow, windup, 0, true, true, 0xff4d6d);
        return;
      }
      // Chess Black Pawn: advances strictly 1 square forward (+1 row) onto an empty square
      if (this.isInBounds(e.col, e.row + 1) && !this.isTileOccupied(e.col, e.row + 1)) {
        this.startEnemyChessMove(e, e.col, e.row + 1, 0.26, 0.85);
        return;
      }
      e.attackCooldown = 0.65 * timeScale;
    } else if (e.kind === 'knight') {
      // Chess Knight: leaps in a 2x1 L-shape!
      const isLOffset =
        (Math.abs(dc) === 2 && Math.abs(dr) === 1) || (Math.abs(dc) === 1 && Math.abs(dr) === 2);
      if (isLOffset) {
        const windup = 0.82 * timeScale;
        e.state = 'windup';
        e.stateTimer = windup;
        e.strikeTile = { col: this.playerCol, row: this.playerRow };
        this.addTileTelegraph(this.playerCol, this.playerRow, windup, 0, false, true, 0xff4d6d);
        return;
      }
      let bestTile: GridCoord | null = null;
      let bestDist = Infinity;
      for (const [kc, kr] of KNIGHT_OFFSETS) {
        const nc = e.col + kc;
        const nr = e.row + kr;
        if (!this.isInBounds(nc, nr) || this.isTileOccupied(nc, nr)) continue;
        const d = Math.hypot(nc - this.playerCol, nr - this.playerRow);
        if (d < bestDist) {
          bestDist = d;
          bestTile = { col: nc, row: nr };
        }
      }
      if (bestTile) {
        this.startEnemyChessMove(e, bestTile.col, bestTile.row, 0.44, 3.2);
      } else {
        e.attackCooldown = 0.6 * timeScale;
      }
    } else if (e.kind === 'bishop') {
      // Chess Bishop: attacks strictly along an unobstructed diagonal ray
      if (Math.abs(dc) === Math.abs(dr) && dc !== 0) {
        const sx = Math.sign(dc);
        const sz = Math.sign(dr);
        const ray = this.getChessRayTiles(e.col, e.row, sx, sz, e.id, true);
        if (ray.hitsPlayer && ray.tiles.length > 0) {
          const windup = 0.88 * timeScale;
          e.state = 'windup';
          e.stateTimer = windup;
          e.strikeTiles = ray.tiles;
          e.strikeTile = ray.tiles[ray.tiles.length - 1];
          for (let i = 0; i < ray.tiles.length; i++) {
            const tile = ray.tiles[i];
            const isTarget = i === ray.tiles.length - 1;
            this.addTileTelegraph(tile.col, tile.row, windup, 0, true, isTarget, 0xc026d3);
          }
          return;
        }
      }
      // Slide along unobstructed diagonal toward alignment
      const diagDest = this.getRaySlideDestination(e, DIAG_DIRS, 7, this.playerCol, this.playerRow);
      if (diagDest) {
        const steps = Math.abs(diagDest.col - e.col);
        this.startEnemyChessMove(e, diagDest.col, diagDest.row, 0.24 + steps * 0.05, 0.55);
      } else {
        e.attackCooldown = 0.6 * timeScale;
      }
    } else if (e.kind === 'rook') {
      // Chess Rook: attacks strictly along an unobstructed orthogonal rank or file
      if (dc === 0 || dr === 0) {
        const sx = Math.sign(dc);
        const sz = Math.sign(dr);
        const ray = this.getChessRayTiles(e.col, e.row, sx, sz, e.id, true);
        if (ray.hitsPlayer && ray.tiles.length > 0) {
          const windup = 0.86 * timeScale;
          e.state = 'windup';
          e.stateTimer = windup;
          e.strikeTiles = ray.tiles;
          e.strikeTile = ray.tiles[ray.tiles.length - 1];
          for (let i = 0; i < ray.tiles.length; i++) {
            const tile = ray.tiles[i];
            const isTarget = i === ray.tiles.length - 1;
            this.addTileTelegraph(tile.col, tile.row, windup, 0, true, isTarget, 0xe11d48);
          }
          return;
        }
      }
      // Slide along unobstructed rank or file
      const orthoDest = this.getRaySlideDestination(e, ORTHO_DIRS, 7, this.playerCol, this.playerRow);
      if (orthoDest) {
        const steps = Math.abs(orthoDest.col - e.col) + Math.abs(orthoDest.row - e.row);
        this.startEnemyChessMove(e, orthoDest.col, orthoDest.row, 0.26 + steps * 0.05, 0.45);
      } else {
        e.attackCooldown = 0.6 * timeScale;
      }
    } else if (e.kind === 'king') {
      // Chess King: steps 1 square in any 8 directions & captures the single adjacent player square
      if (Math.abs(dc) <= 1 && Math.abs(dr) <= 1) {
        const windup = 0.84 * timeScale;
        e.state = 'windup';
        e.stateTimer = windup;
        e.strikeTile = { col: this.playerCol, row: this.playerRow };
        this.addTileTelegraph(this.playerCol, this.playerRow, windup, 0, false, true, 0xfbbf24);
        return;
      }
      const kingStep = this.getRaySlideDestination(e, ALL_EIGHT_DIRS, 1, this.playerCol, this.playerRow);
      if (kingStep) {
        this.startEnemyChessMove(e, kingStep.col, kingStep.row, 0.34, 0.75);
      } else {
        e.attackCooldown = 0.65 * timeScale;
      }
    }
  }

  private executeEnemyChessAttack(e: EnemyEntity, dt: number): void {
    e.stateTimer -= dt;

    if (e.kind === 'knight' && e.strikeTile) {
      const t = 1 - Math.max(0, e.stateTimer) / e.attackDuration;
      const smooth = t * t * (3 - 2 * t);
      e.pos.x = THREE.MathUtils.lerp(e.fromX, e.toX, smooth);
      e.pos.z = THREE.MathUtils.lerp(e.fromZ, e.toZ, smooth);
      e.rig.bodyPivot.position.y = Math.sin(t * Math.PI) * 3.5;
      e.rig.bodyPivot.rotation.x = Math.sin(t * Math.PI) * -0.18;

      if (!e.hasDealtHit && t >= 0.92) {
        e.hasDealtHit = true;
        soundEngine.playMoveClack(true);
        this.spawnTileImpact(e.strikeTile.col, e.strikeTile.row, 0xff4d6d, true);

        if (this.playerCol === e.strikeTile.col && this.playerRow === e.strikeTile.row) {
          this.damagePlayer(e.damage, e, true);
        }
        // Claim the L-square ONLY if unoccupied (player dodged off it)
        if (!this.isTileOccupied(e.strikeTile.col, e.strikeTile.row, e.id)) {
          e.col = e.strikeTile.col;
          e.row = e.strikeTile.row;
        }
      }

      if (e.stateTimer <= 0) {
        const home = tileToWorld(e.col, e.row);
        e.pos.set(home.x, 0, home.z);
        e.rig.bodyPivot.position.y = 0;
        e.rig.bodyPivot.rotation.x = 0;
        if (e.state !== 'staggered') {
          e.state = 'recover';
          e.stateTimer = 0.75;
        }
      }
      return;
    }

    if ((e.kind === 'rook' || e.kind === 'bishop') && e.strikeTile) {
      const t = 1 - Math.max(0, e.stateTimer) / e.attackDuration;
      const smooth = t * t * (3 - 2 * t);
      e.pos.x = THREE.MathUtils.lerp(e.fromX, e.toX, smooth);
      e.pos.z = THREE.MathUtils.lerp(e.fromZ, e.toZ, smooth);
      e.rig.bodyPivot.position.y = Math.sin(t * Math.PI) * (e.kind === 'bishop' ? 0.95 : 0.45);
      e.rig.bodyPivot.rotation.x = -Math.sin(t * Math.PI) * 0.18;

      if (!e.hasDealtHit && t >= 0.88) {
        e.hasDealtHit = true;
        const impactCol = e.kind === 'bishop' ? 0xc026d3 : 0xe11d48;
        this.spawnTileImpact(e.strikeTile.col, e.strikeTile.row, impactCol, true);
        soundEngine.playMoveClack(true);

        if (this.playerCol === e.strikeTile.col && this.playerRow === e.strikeTile.row) {
          this.damagePlayer(e.damage, e, true);
        }

        // If player dodged off the target square, capture-claim that square; otherwise stop on the square before it if clear
        if (!this.isTileOccupied(e.strikeTile.col, e.strikeTile.row, e.id)) {
          e.col = e.strikeTile.col;
          e.row = e.strikeTile.row;
        } else if (e.strikeTiles.length >= 2) {
          const prev = e.strikeTiles[e.strikeTiles.length - 2];
          if (!this.isTileOccupied(prev.col, prev.row, e.id)) {
            e.col = prev.col;
            e.row = prev.row;
          }
        }
      }

      if (e.stateTimer <= 0) {
        const home = tileToWorld(e.col, e.row);
        e.pos.set(home.x, 0, home.z);
        e.rig.bodyPivot.position.y = 0;
        e.rig.bodyPivot.rotation.x = 0;
        if (e.state !== 'staggered') {
          e.state = 'recover';
          e.stateTimer = 0.78;
        }
      }
      return;
    }

    const t = 1 - Math.max(0, e.stateTimer) / e.attackDuration;
    e.rig.bodyPivot.position.y = Math.sin(t * Math.PI) * 0.65;
    e.rig.bodyPivot.rotation.x = -Math.sin(t * Math.PI) * 0.28;

    if (!e.hasDealtHit && t >= 0.45) {
      e.hasDealtHit = true;
      if ((e.kind === 'pawn' || e.kind === 'king') && e.strikeTile) {
        const wp = tileToWorld(e.strikeTile.col, e.strikeTile.row);
        this.spawnSlashArc(e.pos, e.yaw, e.kind === 'king' ? 0xfbbf24 : 0xe11d48, 3.2, e.kind === 'king' ? 1.15 : 0.95);
        this.spawnTileImpact(e.strikeTile.col, e.strikeTile.row, e.kind === 'king' ? 0xfbbf24 : 0xff4d6d, e.kind === 'king');
        if (this.playerCol === e.strikeTile.col && this.playerRow === e.strikeTile.row) {
          this.damagePlayer(e.damage, e, true);
        } else {
          soundEngine.playSwing(e.kind === 'king');
        }
        e.pos.x = THREE.MathUtils.lerp(e.pos.x, wp.x, 0.34);
        e.pos.z = THREE.MathUtils.lerp(e.pos.z, wp.z, 0.34);
      }
    }

    if (e.stateTimer <= 0) {
      const home = tileToWorld(e.col, e.row);
      e.pos.set(home.x, 0, home.z);
      e.rig.bodyPivot.position.y = 0;
      e.rig.bodyPivot.rotation.x = 0;
      if (e.state !== 'staggered') {
        e.state = 'recover';
        e.stateTimer = e.kind === 'king' ? 0.92 : 0.72;
      }
    }
  }

  // =========================================================================
  // OBSIDIAN QUEEN BOSS MECHANICS (TRUE QUEEN CHESS VECTORS)
  // =========================================================================

  private updateQueenBoss(q: EnemyEntity, dt: number, elapsed: number, angleToPlayer: number): void {
    if (q.state === 'dormant') {
      q.rig.bodyPivot.position.y = Math.sin(elapsed * 1.8) * 0.05;
      return;
    }

    const timeScale = 1 / this.difficulty.enemySpeedScale;

    if (q.state === 'moving') {
      q.moveAge += dt;
      const t = Math.min(1, q.moveAge / q.moveDuration);
      const smooth = t * t * (3 - 2 * t);
      q.pos.x = THREE.MathUtils.lerp(q.fromX, q.toX, smooth);
      q.pos.z = THREE.MathUtils.lerp(q.fromZ, q.toZ, smooth);
      q.rig.bodyPivot.position.y = Math.sin(t * Math.PI) * q.moveArcHeight;

      if (t >= 1) {
        q.pos.set(q.toX, 0, q.toZ);
        q.rig.bodyPivot.position.y = 0;
        soundEngine.playMoveClack(true);
        q.state = 'idle';
        q.attackCooldown = (q.bossPhase === 2 ? 0.45 : 0.75) * timeScale;
      }
      return;
    }

    q.rig.bodyPivot.rotation.x = THREE.MathUtils.damp(q.rig.bodyPivot.rotation.x, 0, 10, dt);

    if (q.state === 'idle') {
      q.rig.bodyPivot.position.y = THREE.MathUtils.damp(q.rig.bodyPivot.position.y, 0.06 + Math.sin(elapsed * 2.2) * 0.04, 8, dt);
      q.yaw = lerpAngle(q.yaw, angleToPlayer, 1 - Math.exp(-7 * dt));
      q.attackCooldown -= dt;

      if (q.attackCooldown <= 0) {
        this.chooseNextQueenAttack(q);
      }
    } else if (q.state === 'windup') {
      q.stateTimer -= dt;
      if (q.queenPattern === 'sovereign_leap_slam') {
        const leapWindup = 1.05 * timeScale;
        const progress = 1 - Math.max(0, q.stateTimer) / leapWindup;
        q.rig.bodyPivot.position.y = THREE.MathUtils.lerp(0, 5.6, Math.sin(progress * Math.PI * 0.5));
      } else {
        q.rig.bodyPivot.position.y = THREE.MathUtils.damp(q.rig.bodyPivot.position.y, 0.65, 8, dt);
      }

      if (q.stateTimer <= 0) {
        q.state = 'attack';
        q.hasDealtHit = false;
        if (q.queenPattern === 'queen_glide_strike' && q.strikeTiles.length > 0) {
          const dest = q.strikeTiles[q.strikeTiles.length - 1];
          const wp = tileToWorld(dest.col, dest.row);
          q.fromX = q.pos.x;
          q.fromZ = q.pos.z;
          q.toX = wp.x;
          q.toZ = wp.z;
          q.attackDuration = Math.min(0.45, 0.24 + q.strikeTiles.length * 0.035);
          q.stateTimer = q.attackDuration;
          soundEngine.playSwing(true);
        } else {
          q.attackDuration = q.queenPattern === 'sovereign_leap_slam' ? 0.25 : 0.34;
          q.stateTimer = q.attackDuration;
        }
      }
    } else if (q.state === 'attack') {
      q.stateTimer -= dt;

      if (q.queenPattern === 'queen_glide_strike') {
        const p = 1 - Math.max(0, q.stateTimer) / q.attackDuration;
        if (q.strikeTile && q.strikeTiles.length > 0) {
          const smooth = p * p * (3 - 2 * p);
          q.pos.x = THREE.MathUtils.lerp(q.fromX, q.toX, smooth);
          q.pos.z = THREE.MathUtils.lerp(q.fromZ, q.toZ, smooth);
          q.rig.bodyPivot.position.y = Math.sin(p * Math.PI) * 0.95;
          q.rig.bodyPivot.rotation.x = -Math.sin(p * Math.PI) * 0.2;

          if (!q.hasDealtHit && p >= 0.88) {
            q.hasDealtHit = true;
            this.spawnSlashArc(q.pos, q.yaw, 0xff2b5c, 4.2, 1.2);
            this.spawnTileImpact(q.strikeTile.col, q.strikeTile.row, 0xff2b5c, true);
            soundEngine.playMoveClack(true);
            if (this.playerCol === q.strikeTile.col && this.playerRow === q.strikeTile.row) {
              this.damagePlayer(q.damage, q, true);
            }
            if (!this.isTileOccupied(q.strikeTile.col, q.strikeTile.row, q.id)) {
              q.col = q.strikeTile.col;
              q.row = q.strikeTile.row;
            } else if (q.strikeTiles.length >= 2) {
              const prev = q.strikeTiles[q.strikeTiles.length - 2];
              if (!this.isTileOccupied(prev.col, prev.row, q.id)) {
                q.col = prev.col;
                q.row = prev.row;
              }
            }
          }
        }
        if (q.stateTimer <= 0) {
          const home = tileToWorld(q.col, q.row);
          q.pos.set(home.x, 0, home.z);
          q.rig.bodyPivot.position.y = 0;
          q.rig.bodyPivot.rotation.x = 0;
          if ((q.state as EnemyAIState) !== 'staggered') {
            q.state = 'recover';
            q.stateTimer = 0.88 * timeScale;
          }
        }
      } else if (q.queenPattern === 'eight_way_rays') {
        if (!q.hasDealtHit) {
          q.hasDealtHit = true;
          soundEngine.playBossCue('beam');
          this.camShake = Math.max(this.camShake, 0.42);
          for (const [rx, rz] of q.queenRayDirs) {
            const ray = this.getChessRayTiles(q.col, q.row, rx, rz, q.id, false);
            if (ray.tiles.length > 0) {
              const endTile = ray.tiles[ray.tiles.length - 1];
              const wp = tileToWorld(endTile.col, endTile.row);
              this.spawnBeam(q.pos.x, q.pos.z, wp.x, wp.z, 0xff2b5c);
              this.spawnTileImpact(endTile.col, endTile.row, 0xff2b5c, false);
            }
          }
        }
        if (q.stateTimer <= 0) {
          q.state = 'recover';
          q.stateTimer = 0.9 * timeScale;
        }
      } else if (q.queenPattern === 'checkmark_sigils') {
        if (!q.hasDealtHit) {
          q.hasDealtHit = true;
          soundEngine.playBossCue('slam');
        }
        if (q.stateTimer <= 0) {
          q.state = 'recover';
          q.stateTimer = 0.75 * timeScale;
        }
      } else if (q.queenPattern === 'sovereign_leap_slam') {
        const p = 1 - Math.max(0, q.stateTimer) / 0.25;
        q.pos.x = THREE.MathUtils.lerp(q.fromX, q.toX, p);
        q.pos.z = THREE.MathUtils.lerp(q.fromZ, q.toZ, p);
        q.rig.bodyPivot.position.y = THREE.MathUtils.lerp(5.6, 0, p * p);

        if (!q.hasDealtHit && q.stateTimer <= 0.04) {
          q.hasDealtHit = true;
          q.pos.set(q.toX, 0, q.toZ);
          q.rig.bodyPivot.position.y = 0;
          soundEngine.playBossCue('slam');
          this.camShake = 0.78;
          this.spawnTileImpact(q.col, q.row, 0xff2b5c, true);
          this.spawnShockwaveRing(q.pos.x, q.pos.z, 13.5, 1.05, 0xff2b5c, true);
          if (Math.abs(this.playerCol - q.col) <= 1 && Math.abs(this.playerRow - q.row) <= 1) {
            this.damagePlayer(Math.max(1, Math.round(38 * this.difficulty.enemyDamageScale)), q, false);
          }
        }
        if (q.stateTimer <= 0) {
          q.state = 'recover';
          q.stateTimer = 1.65 * timeScale;
        }
      }
    } else if (q.state === 'recover') {
      q.stateTimer -= dt;
      q.rig.bodyPivot.position.y = THREE.MathUtils.damp(q.rig.bodyPivot.position.y, 0, 8, dt);
      if (q.stateTimer <= 0) {
        q.state = 'idle';
        q.attackCooldown = (q.bossPhase === 2 ? 0.55 : 0.85) * timeScale;
      }
    }
  }

  private chooseNextQueenAttack(q: EnemyEntity): void {
    const phase1Cycle: QueenAttackPattern[] = ['queen_glide_strike', 'eight_way_rays', 'checkmark_sigils'];
    const phase2Cycle: QueenAttackPattern[] = [
      'queen_glide_strike',
      'sovereign_leap_slam',
      'eight_way_rays',
      'checkmark_sigils',
    ];
    const cycle = q.bossPhase === 2 ? phase2Cycle : phase1Cycle;
    const pattern = cycle[q.queenNextPatternIdx % cycle.length];
    q.queenNextPatternIdx += 1;

    if (pattern === 'queen_glide_strike') {
      const dc = this.playerCol - q.col;
      const dr = this.playerRow - q.row;
      const aligned = dc === 0 || dr === 0 || Math.abs(dc) === Math.abs(dr);
      if (aligned) {
        const ray = this.getChessRayTiles(q.col, q.row, Math.sign(dc), Math.sign(dr), q.id, true);
        if (ray.hitsPlayer && ray.tiles.length > 0) {
          q.strikeTiles = ray.tiles;
          q.strikeTile = ray.tiles[ray.tiles.length - 1];
          this.startQueenPattern(q, 'queen_glide_strike');
          return;
        }
      }
      // Slide along unobstructed Queen ray to get line of sight
      const dest = this.getRaySlideDestination(q, ALL_EIGHT_DIRS, 7, this.playerCol, this.playerRow);
      if (dest) {
        const steps = Math.max(Math.abs(dest.col - q.col), Math.abs(dest.row - q.row));
        this.startEnemyChessMove(q, dest.col, dest.row, 0.28 + steps * 0.04, 0.95);
        return;
      }
    }

    this.startQueenPattern(q, pattern);
  }

  private startQueenPattern(q: EnemyEntity, pattern: QueenAttackPattern): void {
    q.queenPattern = pattern;
    q.state = 'windup';
    const timeScale = 1 / this.difficulty.enemySpeedScale;

    if (pattern === 'queen_glide_strike') {
      const windup = (q.bossPhase === 2 ? 0.72 : 0.86) * timeScale;
      q.stateTimer = windup;
      for (let i = 0; i < q.strikeTiles.length; i++) {
        const t = q.strikeTiles[i];
        const isTarget = i === q.strikeTiles.length - 1;
        this.addTileTelegraph(t.col, t.row, windup, 0, true, isTarget, 0xff2b5c);
      }
    } else if (pattern === 'eight_way_rays') {
      const windup = (q.bossPhase === 2 ? 1.05 : 1.25) * timeScale;
      const rayDmg = Math.max(1, Math.round(34 * this.difficulty.enemyDamageScale));
      q.stateTimer = windup;
      // Phase I alternates Rook Cross (orthogonal) and Bishop X (diagonal); Phase II unleashes all 8 Queen rays!
      q.queenRayDirs =
        q.bossPhase === 2
          ? ALL_EIGHT_DIRS
          : q.queenNextPatternIdx % 2 === 0
          ? ORTHO_DIRS
          : DIAG_DIRS;

      for (const [dx, dz] of q.queenRayDirs) {
        const ray = this.getChessRayTiles(q.col, q.row, dx, dz, q.id, false);
        for (const tile of ray.tiles) {
          this.addTileTelegraph(tile.col, tile.row, windup, rayDmg, true, false, 0xff2b5c);
        }
      }
    } else if (pattern === 'checkmark_sigils') {
      const windup = 1.15 * timeScale;
      const sigilDmg = Math.max(1, Math.round(30 * this.difficulty.enemyDamageScale));
      q.stateTimer = windup;
      const offsets =
        q.bossPhase === 2
          ? [
              [0, 0],
              [1, 1],
              [-1, 1],
              [1, -1],
              [-1, -1],
              [2, 0],
              [-2, 0],
            ]
          : [
              [0, 0],
              [1, 0],
              [-1, 0],
              [0, 1],
              [0, -1],
            ];
      for (const [ox, oz] of offsets) {
        this.addTileTelegraph(this.playerCol + ox, this.playerRow + oz, windup, sigilDmg, false, false, 0xf43f5e);
      }
    } else if (pattern === 'sovereign_leap_slam') {
      q.stateTimer = 1.05 * timeScale;
      let landCol = 3;
      let landRow = 3;
      if (this.isTileOccupied(landCol, landRow, q.id)) {
        const alt = this.getRaySlideDestination(q, ALL_EIGHT_DIRS, 7, 3, 3);
        if (alt) {
          landCol = alt.col;
          landRow = alt.row;
        } else {
          landCol = q.col;
          landRow = q.row;
        }
      }
      q.col = landCol;
      q.row = landRow;
      const wp = tileToWorld(landCol, landRow);
      q.fromX = q.pos.x;
      q.fromZ = q.pos.z;
      q.toX = wp.x;
      q.toZ = wp.z;

      const slamTelegraph = 1.3 * timeScale;
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          this.addTileTelegraph(landCol + ox, landRow + oz, slamTelegraph, 0, false, false, 0xff2b5c);
        }
      }
    }
  }

  // =========================================================================
  // TILE HIGHLIGHTING, TELEGRAPHS & VFX UPDATES
  // =========================================================================

  private updateTileTelegraphs(dt: number): void {
    if (this.hazardDamageCooldown > 0) {
      this.hazardDamageCooldown = Math.max(0, this.hazardDamageCooldown - dt);
    }
    this.tileStateData.fill(0);

    // Paint valid Pawn orthogonal moves (G channel) and front-diagonal attack targets (B channel)
    if (this.phase === 'playing') {
      for (const [dc, dr] of ORTHO_DIRS) {
        const nc = this.playerCol + dc;
        const nr = this.playerRow + dr;
        if (this.isOrthogonalStepValid(nc, nr)) {
          const isHovered = this.hoveredTile?.col === nc && this.hoveredTile?.row === nr;
          const idx = (nr * BOARD_SIZE + nc) * 4;
          this.tileStateData[idx + 1] = isHovered ? 255 : 135;
        }
      }

      for (const [dc, dr] of ALL_EIGHT_DIRS) {
        const nc = this.playerCol + dc;
        const nr = this.playerRow + dr;
        if (this.isInBounds(nc, nr)) {
          const enemy = this.getEnemyAtTile(nc, nr);
          if (enemy) {
            const isHovered = this.hoveredTile?.col === nc && this.hoveredTile?.row === nr;
            const idx = (nr * BOARD_SIZE + nc) * 4;
            this.tileStateData[idx + 2] = isHovered ? 255 : 175;
          }
        }
      }
    }

    const nowSec = this.clock.elapsedTime;
    // Enemy danger telegraphs (R channel) + 3D converging decals + eruption bursts
    for (let i = this.tileTelegraphs.length - 1; i >= 0; i--) {
      const tg = this.tileTelegraphs[i];
      tg.timer -= dt;

      const idx = (tg.row * BOARD_SIZE + tg.col) * 4;
      if (tg.timer > 0) {
        const progress = Math.min(1, Math.max(0, 1 - tg.timer / tg.duration));
        this.tileStateData[idx] = Math.max(this.tileStateData[idx], Math.round((0.4 + 0.6 * progress) * 255));

        tg.decalMesh.material.uniforms.uProgress.value = progress;
        tg.decalMesh.material.uniforms.uTime.value = nowSec;
        // Golden parry cue flashes brightly during final 0.36s before a parryable blow lands!
        tg.decalMesh.material.uniforms.uParryFlash.value =
          tg.parryable && tg.timer <= 0.36 ? 0.65 + 0.35 * Math.sin(nowSec * 30) : 0;
      } else {
        if (!tg.erupted) {
          tg.erupted = true;
          this.tileStateData[idx + 3] = 255;
          tg.decalMesh.visible = false;

          if (tg.damage > 0 && this.hazardDamageCooldown <= 0) {
            if (this.playerCol === tg.col && this.playerRow === tg.row) {
              this.hazardDamageCooldown = 0.32;
              this.damagePlayer(tg.damage, null, false);
            }
          }
          if (tg.damage > 0 && !tg.isBeamLane) {
            this.spawnTileImpact(tg.col, tg.row, tg.impactColor, true);
          }
        }
        if (tg.timer < -0.22) {
          this.scene.remove(tg.decalMesh);
          tg.decalMesh.material.dispose();
          this.tileTelegraphs.splice(i, 1);
        } else {
          this.tileStateData[idx + 3] = Math.round(((tg.timer + 0.22) / 0.22) * 255);
        }
      }
    }

    this.tileStateTex.needsUpdate = true;
  }

  private updateVfxs(dt: number): void {
    for (let i = this.slashVfxs.length - 1; i >= 0; i--) {
      const s = this.slashVfxs[i];
      s.age += dt;
      const p = s.age / s.duration;
      s.mat.uniforms.uProgress.value = Math.min(1.15, p * 1.15);
      s.mat.uniforms.uOpacity.value = Math.max(0, 1 - p);
      if (s.age >= s.duration) {
        this.scene.remove(s.mesh);
        s.mesh.geometry.dispose();
        s.mat.dispose();
        this.slashVfxs.splice(i, 1);
      }
    }

    for (let i = this.ringVfxs.length - 1; i >= 0; i--) {
      const r = this.ringVfxs[i];
      r.age += dt;
      const p = Math.min(1, r.age / r.duration);
      r.mat.uniforms.uProgress.value = p;

      if (r.damagesPlayer && !r.hitPlayer) {
        const ringRad = p * r.maxRadius;
        const playerDist = Math.hypot(this.playerPos.x - r.originX, this.playerPos.z - r.originZ);
        if (Math.abs(playerDist - ringRad) < 1.05 && p > 0.08 && p < 0.92) {
          r.hitPlayer = true;
          this.damagePlayer(Math.max(1, Math.round(34 * this.difficulty.enemyDamageScale)), null, false);
        }
      }

      if (r.age >= r.duration) {
        this.scene.remove(r.mesh);
        r.mesh.geometry.dispose();
        r.mat.dispose();
        this.ringVfxs.splice(i, 1);
      }
    }

    for (let i = this.beamVfxs.length - 1; i >= 0; i--) {
      const b = this.beamVfxs[i];
      b.age += dt;
      const p = b.age / b.duration;
      b.mat.opacity = Math.max(0, (1 - p) * 0.92);
      b.mesh.scale.set(1 - p * 0.6, 1, 1 - p * 0.6);
      if (b.age >= b.duration) {
        this.scene.remove(b.mesh);
        b.mesh.geometry.dispose();
        b.mat.dispose();
        this.beamVfxs.splice(i, 1);
      }
    }

    for (let i = this.pillarVfxs.length - 1; i >= 0; i--) {
      const pv = this.pillarVfxs[i];
      pv.age += dt;
      const p = Math.min(1, pv.age / pv.duration);
      pv.mat.opacity = Math.max(0, (1 - p) * 0.85);
      const scaleXZ = 1 + p * 0.45;
      pv.mesh.scale.set(scaleXZ, 1 - p * 0.35, scaleXZ);
      if (pv.age >= pv.duration) {
        this.scene.remove(pv.mesh);
        pv.mesh.geometry.dispose();
        pv.mat.dispose();
        this.pillarVfxs.splice(i, 1);
      }
    }

    for (let i = this.sparkVfxs.length - 1; i >= 0; i--) {
      const sp = this.sparkVfxs[i];
      sp.age += dt;
      const p = Math.min(1, sp.age / sp.duration);
      const posAttr = sp.points.geometry.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      for (let k = 0; k < arr.length; k += 3) {
        arr[k] += sp.velocities[k] * dt;
        arr[k + 1] += sp.velocities[k + 1] * dt;
        arr[k + 2] += sp.velocities[k + 2] * dt;
        sp.velocities[k + 1] -= 18.0 * dt;
      }
      posAttr.needsUpdate = true;
      sp.mat.opacity = Math.max(0, 1 - p);
      if (sp.age >= sp.duration) {
        this.scene.remove(sp.points);
        sp.points.geometry.dispose();
        sp.mat.dispose();
        this.sparkVfxs.splice(i, 1);
      }
    }
  }

  private updateCamera(dt: number): void {
    const locked = this.getLockedEnemy();
    if (locked) {
      const dx = locked.pos.x - this.playerPos.x;
      const dz = locked.pos.z - this.playerPos.z;
      const desiredYaw = Math.atan2(-dx, -dz);
      this.camYaw = lerpAngle(this.camYaw, desiredYaw, 1 - Math.exp(-5.5 * dt));

      _v2.set(
        this.playerPos.x * 0.65 + locked.pos.x * 0.35,
        1.25,
        this.playerPos.z * 0.65 + locked.pos.z * 0.35
      );
    } else {
      _v2.set(this.playerPos.x, 1.05, this.playerPos.z - 1.8);
    }

    this.camLookTarget.x = THREE.MathUtils.damp(this.camLookTarget.x, _v2.x, 10, dt);
    this.camLookTarget.y = THREE.MathUtils.damp(this.camLookTarget.y, _v2.y, 10, dt);
    this.camLookTarget.z = THREE.MathUtils.damp(this.camLookTarget.z, _v2.z, 10, dt);

    const horizDist = Math.cos(this.camPitch) * this.camDistance;
    const vertDist = Math.sin(this.camPitch) * this.camDistance;
    const desiredCamX = this.camLookTarget.x + Math.sin(this.camYaw) * horizDist;
    const desiredCamY = this.camLookTarget.y + vertDist;
    const desiredCamZ = this.camLookTarget.z + Math.cos(this.camYaw) * horizDist;

    this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, desiredCamX, 12, dt);
    this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, desiredCamY, 12, dt);
    this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, desiredCamZ, 12, dt);

    if (this.camShake > 0) {
      this.camera.position.x += (Math.random() - 0.5) * this.camShake;
      this.camera.position.y += (Math.random() - 0.5) * this.camShake * 0.7;
      this.camShake = Math.max(0, this.camShake - dt * 2.4);
    }

    this.camera.lookAt(this.camLookTarget);
  }

  private updateShaders(elapsed: number): void {
    if (this.boardUniformsRef.current) {
      this.boardUniformsRef.current.uTime.value = elapsed;
      this.boardUniformsRef.current.uPlayerPos.value.copy(this.playerPos);
      this.boardUniformsRef.current.uBossPhase.value = this.bossPhase;
      this.boardUniformsRef.current.uShaderIntensity.value = this.shaderIntensityRef.value;
    }

    this.voidMat.uniforms.uTime.value = elapsed;
    this.voidMat.uniforms.uBossPhase.value = this.bossPhase;
    this.voidMat.uniforms.uShaderIntensity.value = this.shaderIntensityRef.value;

    this.emberMat.uniforms.uTime.value = elapsed;
    this.emberMat.uniforms.uBossPhase.value = this.bossPhase;

    for (const u of this.playerRig.uniforms) {
      u.uTime.value = elapsed;
    }
    for (const e of this.enemies) {
      for (const u of e.rig.uniforms) {
        u.uTime.value = elapsed;
      }
    }

    this.brazierLights.forEach((pt, idx) => {
      pt.intensity = 17 + Math.sin(elapsed * 7.5 + idx * 2.1) * 2.5 + Math.cos(elapsed * 13.0) * 1.2;
      pt.color.setHex(this.bossPhase === 2 ? 0xff4668 : 0xff8438);
    });
  }

  // =========================================================================
  // HUD SNAPSHOT & CLEANUP
  // =========================================================================

  private pushHudSnapshot(): void {
    const queen = this.enemies.find((e) => e.kind === 'queen');
    const aliveCount = this.enemies.filter((e) => e.state !== 'dead' && e.state !== 'dying').length;
    const locked = this.getLockedEnemy();

    let lockedScreen: HudSnapshot['lockedTargetScreen'] = null;
    if (locked) {
      _proj.set(locked.pos.x, locked.kind === 'queen' ? 2.2 : 1.35, locked.pos.z);
      _proj.project(this.camera);
      const visible = _proj.z < 1;
      const w = this.container.clientWidth;
      const h = this.container.clientHeight;
      lockedScreen = {
        x: (_proj.x * 0.5 + 0.5) * w,
        y: (-_proj.y * 0.5 + 0.5) * h,
        visible,
      };
    }

    const patternLabels: Record<QueenAttackPattern, string> = {
      queen_glide_strike: 'Sovereign Strike',
      eight_way_rays: 'Eight-Way Sovereign Rays',
      checkmark_sigils: 'Checkmark Sigil Eruption',
      sovereign_leap_slam: 'Checkmate Leap Slam',
    };

    const canAttackLeftDiag = Boolean(this.getEnemyAtTile(this.playerCol - 1, this.playerRow - 1));
    const canAttackRightDiag = Boolean(this.getEnemyAtTile(this.playerCol + 1, this.playerRow - 1));
    let adjacentEnemyCount = 0;
    for (const [dc, dr] of ALL_EIGHT_DIRS) {
      const nc = this.playerCol + dc;
      const nr = this.playerRow + dr;
      if (this.isInBounds(nc, nr) && this.getEnemyAtTile(nc, nr)) {
        adjacentEnemyCount++;
      }
    }

    this.onHudUpdate({
      phase: this.phase,
      paused: this.paused,
      difficulty: { ...this.difficulty },
      hp: Math.ceil(this.hp),
      maxHp: this.maxHp,
      flasks: this.flasks,
      maxFlasks: this.maxFlasks,
      souls: this.souls,
      enemiesRemaining: aliveCount,
      totalEnemies: this.enemies.length,
      parriesCount: this.parriesCount,
      elapsedSeconds: this.elapsedSeconds,
      isGuarding: this.playerState === 'guard',
      parryActive: this.playerState === 'guard' && this.playerParryWindow > 0,
      parryRatio:
        this.playerState === 'guard' && this.difficulty.parryWindowSec > 0
          ? Math.max(0, this.playerParryWindow / this.difficulty.parryWindowSec)
          : 0,
      isRolling: this.playerState === 'dodge_hop',
      playerTile: { col: this.playerCol, row: this.playerRow },
      canAttackLeftDiag,
      canAttackRightDiag,
      adjacentEnemyCount,
      lockedTargetName: locked ? locked.name : null,
      lockedTargetScreen: lockedScreen,
      boss: {
        active: this.bossAwakened && Boolean(queen && queen.state !== 'dead'),
        name: 'Obsidian Queen',
        subtitle: 'Sovereign of the Eighth Rank',
        hp: queen ? Math.max(0, Math.ceil(queen.hp)) : 0,
        maxHp: queen ? queen.maxHp : 1200,
        phase: queen ? queen.bossPhase : 1,
        poiseBroken: Boolean(queen && queen.state === 'staggered'),
        currentAttackLabel:
          queen && (queen.state === 'windup' || queen.state === 'attack')
            ? patternLabels[queen.queenPattern]
            : null,
      },
      banner: this.bannerState,
      pointerLocked: this.pointerLocked,
      shaderIntensity: this.shaderIntensityRef.value,
    });
  }

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);

    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    window.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('wheel', this.onWheel);
    window.removeEventListener('resize', this.onResize);
    document.removeEventListener('pointerlockchange', this.onPointerLockChange);
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);

    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
        obj.geometry.dispose();
        if (Array.isArray(obj.material)) {
          obj.material.forEach((m) => m.dispose());
        } else {
          obj.material.dispose();
        }
      }
    });

    this.telegraphPlaneGeo.dispose();
    this.tileStateTex.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  let diff = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return a + diff * t;
}
