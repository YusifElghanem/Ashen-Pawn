import { useCallback, useEffect, useRef, useState } from 'react';
import { GameHud } from './components/GameHud';
import { soundEngine } from './game/audio';
import { AshenPawnEngine } from './game/engine';
import { DIFFICULTY_PRESETS, DifficultySettings, HudSnapshot } from './game/types';

const INITIAL_HUD: HudSnapshot = {
  phase: 'title',
  paused: false,
  difficulty: { ...DIFFICULTY_PRESETS.knight },
  hp: 140,
  maxHp: 140,
  flasks: 3,
  maxFlasks: 3,
  souls: 0,
  enemiesRemaining: 16,
  totalEnemies: 16,
  parriesCount: 0,
  elapsedSeconds: 0,
  isGuarding: false,
  parryActive: false,
  parryRatio: 0,
  isRolling: false,
  playerTile: { col: 3, row: 6 },
  canAttackLeftDiag: false,
  canAttackRightDiag: false,
  adjacentEnemyCount: 0,
  lockedTargetName: null,
  lockedTargetScreen: null,
  boss: {
    active: false,
    name: 'Obsidian Queen',
    subtitle: 'Sovereign of the Eighth Rank',
    hp: 1200,
    maxHp: 1200,
    phase: 1,
    poiseBroken: false,
    currentAttackLabel: null,
  },
  banner: null,
  pointerLocked: false,
  shaderIntensity: 1.0,
};

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<AshenPawnEngine | null>(null);
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [muted, setMuted] = useState(false);
  const [webglError, setWebglError] = useState<string | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    try {
      const engine = new AshenPawnEngine(container, (snapshot) => {
        setHud(snapshot);
      });
      engineRef.current = engine;

      return () => {
        engine.dispose();
        engineRef.current = null;
      };
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL initialization failed.');
    }
  }, []);

  const handleStart = useCallback(() => {
    engineRef.current?.startGame();
  }, []);

  const handleRestart = useCallback(() => {
    engineRef.current?.restartGame();
  }, []);

  const handleToggleMute = useCallback(() => {
    const next = soundEngine.toggleMute();
    setMuted(next);
  }, []);

  const handleShaderIntensity = useCallback((val: number) => {
    engineRef.current?.setShaderIntensity(val);
  }, []);

  const handleLockPointer = useCallback(() => {
    engineRef.current?.requestPointerLock();
  }, []);

  const handleSetDifficulty = useCallback((next: DifficultySettings) => {
    engineRef.current?.setDifficulty(next);
  }, []);

  const handleSetPaused = useCallback((paused: boolean) => {
    engineRef.current?.setPaused(paused);
  }, []);

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#09090d]">
      {/* Dedicated isolated WebGL canvas container */}
      <div ref={mountRef} className="h-full w-full" />

      {webglError ? (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#09090d] p-6 text-center">
          <div className="max-w-md border border-white/12 bg-[#0b0c12] p-6 space-y-2">
            <h2 className="font-display text-xl text-[#f5efe6]">3D Renderer Unavailable</h2>
            <p className="text-sm text-[#a8a095]">{webglError}</p>
          </div>
        </div>
      ) : (
        <GameHud
          hud={hud}
          muted={muted}
          onStart={handleStart}
          onRestart={handleRestart}
          onToggleMute={handleToggleMute}
          onShaderIntensityChange={handleShaderIntensity}
          onLockPointer={handleLockPointer}
          onSetDifficulty={handleSetDifficulty}
          onSetPaused={handleSetPaused}
        />
      )}
    </main>
  );
}
