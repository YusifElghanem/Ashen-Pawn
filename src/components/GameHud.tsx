import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Crosshair,
  RotateCcw,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  DIFFICULTY_PRESETS,
  DifficultyPresetId,
  DifficultySettings,
  HudSnapshot,
} from '../game/types';

interface GameHudProps {
  hud: HudSnapshot;
  muted: boolean;
  onStart: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onShaderIntensityChange: (val: number) => void;
  onLockPointer: () => void;
  onSetDifficulty: (next: DifficultySettings) => void;
  onSetPaused: (paused: boolean) => void;
}

const PRESET_META: Array<{
  id: Exclude<DifficultyPresetId, 'custom'>;
  label: string;
  tagline: string;
}> = [
  { id: 'squire', label: 'Squire', tagline: 'Forgiving · 5 Flasks' },
  { id: 'knight', label: 'Knight', tagline: 'Standard Souls Balance' },
  { id: 'grandmaster', label: 'Grandmaster', tagline: 'Brutal · Tight Parry' },
  { id: 'nightmare', label: 'Nightmare', tagline: 'Relentless Swarm' },
];

const PRESET_LABEL_MAP: Record<DifficultyPresetId, string> = {
  squire: 'Squire',
  knight: 'Knight',
  grandmaster: 'Grandmaster',
  nightmare: 'Nightmare',
  custom: 'Custom',
};

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

function toAlgebraic(col: number, row: number): string {
  const file = String.fromCharCode(65 + Math.max(0, Math.min(7, col)));
  const rank = 8 - Math.max(0, Math.min(7, row));
  return `${file}${rank}`;
}

interface DifficultyEditorProps {
  difficulty: DifficultySettings;
  onChange: (next: DifficultySettings) => void;
  compact?: boolean;
  showSliders: boolean;
  onToggleSliders?: () => void;
}

const DifficultyEditor: React.FC<DifficultyEditorProps> = ({
  difficulty,
  onChange,
  compact = false,
  showSliders,
  onToggleSliders,
}) => {
  const applyPreset = (id: Exclude<DifficultyPresetId, 'custom'>) => {
    onChange({ ...DIFFICULTY_PRESETS[id] });
  };

  const updateField = <K extends keyof Omit<DifficultySettings, 'preset'>>(
    key: K,
    value: DifficultySettings[K]
  ) => {
    onChange({
      ...difficulty,
      preset: 'custom',
      [key]: value,
    });
  };

  return (
    <div className="space-y-3 text-left">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs">
          <span className="tracking-[0.16em] uppercase text-[#ca9a48] font-semibold">
            Difficulty
          </span>
          <span className="text-[#8e8679]" aria-hidden="true">·</span>
          <span className="font-mono-tabular text-[#f5efe6]">
            {PRESET_LABEL_MAP[difficulty.preset]}
          </span>
        </div>
        {onToggleSliders && (
          <button
            type="button"
            onClick={onToggleSliders}
            className="flex items-center gap-1.5 border border-white/15 bg-[#12131c] px-2.5 py-1 text-[11px] font-medium text-[#d6cfc2] hover:border-[#fbbf24]/50 hover:text-white transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="h-3 w-3 text-[#fbbf24]" />
            <span>{showSliders ? 'Hide Tuning' : 'Customize Freely'}</span>
          </button>
        )}
      </div>

      {/* Preset Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {PRESET_META.map((p) => {
          const active = difficulty.preset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className={`border px-3 py-2 text-left transition-colors cursor-pointer ${
                active
                  ? 'border-[#fbbf24] bg-[#78350f]/35 text-[#fef3c7]'
                  : 'border-white/12 bg-[#12131c] text-[#c7bfb2] hover:border-white/30 hover:text-white'
              }`}
            >
              <div className="font-display text-xs font-semibold tracking-wide">
                {p.label}
              </div>
              {!compact && (
                <div className="mt-0.5 text-[10px] text-[#9c9487] leading-tight">
                  {p.tagline}
                </div>
              )}
            </button>
          );
        })}
      </div>

      {/* Free Customization Sliders */}
      {showSliders && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5 border border-white/10 bg-[#090a10] p-3.5 text-xs">
          <label className="space-y-1">
            <div className="flex items-center justify-between text-[#c7bfb2]">
              <span>Enemy Damage</span>
              <span className="font-mono-tabular text-[#fbbf24]">
                {difficulty.enemyDamageScale.toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min="0.25"
              max="2.5"
              step="0.05"
              value={difficulty.enemyDamageScale}
              onChange={(e) => updateField('enemyDamageScale', parseFloat(e.target.value))}
              className="w-full accent-[#d97706] cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex items-center justify-between text-[#c7bfb2]">
              <span>Enemy Health</span>
              <span className="font-mono-tabular text-[#fbbf24]">
                {difficulty.enemyHpScale.toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min="0.4"
              max="2.5"
              step="0.05"
              value={difficulty.enemyHpScale}
              onChange={(e) => updateField('enemyHpScale', parseFloat(e.target.value))}
              className="w-full accent-[#d97706] cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex items-center justify-between text-[#c7bfb2]">
              <span>Enemy Speed</span>
              <span className="font-mono-tabular text-[#fbbf24]">
                {difficulty.enemySpeedScale.toFixed(2)}x
              </span>
            </div>
            <input
              type="range"
              min="0.5"
              max="1.6"
              step="0.04"
              value={difficulty.enemySpeedScale}
              onChange={(e) => updateField('enemySpeedScale', parseFloat(e.target.value))}
              className="w-full accent-[#d97706] cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex items-center justify-between text-[#c7bfb2]">
              <span>Parry Window</span>
              <span className="font-mono-tabular text-[#fbbf24]">
                {difficulty.parryWindowSec.toFixed(2)}s
              </span>
            </div>
            <input
              type="range"
              min="0.15"
              max="0.6"
              step="0.02"
              value={difficulty.parryWindowSec}
              onChange={(e) => updateField('parryWindowSec', parseFloat(e.target.value))}
              className="w-full accent-[#d97706] cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex items-center justify-between text-[#c7bfb2]">
              <span>Crimson Flasks</span>
              <span className="font-mono-tabular text-[#fbbf24]">
                {difficulty.flaskCount}
              </span>
            </div>
            <input
              type="range"
              min="1"
              max="8"
              step="1"
              value={difficulty.flaskCount}
              onChange={(e) => updateField('flaskCount', parseInt(e.target.value, 10))}
              className="w-full accent-[#d97706] cursor-pointer"
            />
          </label>

          <label className="space-y-1">
            <div className="flex items-center justify-between text-[#c7bfb2]">
              <span>Active Foes Limit</span>
              <span className="font-mono-tabular text-[#fbbf24]">
                {difficulty.maxActiveEnemies}
              </span>
            </div>
            <input
              type="range"
              min="1"
              max="8"
              step="1"
              value={difficulty.maxActiveEnemies}
              onChange={(e) => updateField('maxActiveEnemies', parseInt(e.target.value, 10))}
              className="w-full accent-[#d97706] cursor-pointer"
            />
          </label>
        </div>
      )}
    </div>
  );
};

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  muted,
  onStart,
  onRestart,
  onToggleMute,
  onShaderIntensityChange,
  onLockPointer,
  onSetDifficulty,
  onSetPaused,
}) => {
  const [dockOpen, setDockOpen] = useState(true);
  const [titleSlidersOpen, setTitleSlidersOpen] = useState(false);
  const [difficultyModalOpen, setDifficultyModalOpen] = useState(false);
  const [trailHp, setTrailHp] = useState(hud.hp);
  const [trailBossHp, setTrailBossHp] = useState(hud.boss.hp);

  useEffect(() => {
    const id = window.setTimeout(() => setTrailHp(hud.hp), 240);
    return () => window.clearTimeout(id);
  }, [hud.hp]);

  useEffect(() => {
    const id = window.setTimeout(() => setTrailBossHp(hud.boss.hp), 260);
    return () => window.clearTimeout(id);
  }, [hud.boss.hp]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyH' && !difficultyModalOpen) {
        setDockOpen((prev) => !prev);
      } else if (e.code === 'Escape' && hud.phase === 'playing') {
        setDifficultyModalOpen((prev) => {
          const next = !prev;
          onSetPaused(next);
          return next;
        });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [difficultyModalOpen, hud.phase, onSetPaused]);

  const openDifficultyModal = () => {
    setDifficultyModalOpen(true);
    if (hud.phase === 'playing') {
      onSetPaused(true);
    }
  };

  const closeDifficultyModal = () => {
    setDifficultyModalOpen(false);
    if (hud.phase === 'playing') {
      onSetPaused(false);
    }
  };

  const handleRestartClick = () => {
    setDifficultyModalOpen(false);
    onRestart();
  };

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const trailHpPct = Math.max(hpPct, Math.min(100, (trailHp / hud.maxHp) * 100));

  const bossPct = Math.max(0, Math.min(100, (hud.boss.hp / hud.boss.maxHp) * 100));
  const bossTrailPct = Math.max(bossPct, Math.min(100, (trailBossHp / hud.boss.maxHp) * 100));

  const squareLabel = toAlgebraic(hud.playerTile.col, hud.playerTile.row);

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between">
      {/* 3D Lock-On Reticle */}
      {hud.phase === 'playing' &&
        !hud.paused &&
        hud.lockedTargetScreen &&
        hud.lockedTargetScreen.visible && (
          <div
            className="pointer-events-none fixed z-20"
            style={{
              left: `${hud.lockedTargetScreen.x}px`,
              top: `${hud.lockedTargetScreen.y}px`,
              transform: 'translate(-50%, -50%)',
            }}
          >
            <div className="relative flex items-center justify-center">
              <div className="h-6 w-6 rotate-45 border border-[#fbbf24] shadow-[0_0_12px_rgba(251,191,36,0.65)]" />
              <div className="absolute h-1.5 w-1.5 bg-[#fef08a]" />
            </div>
          </div>
        )}

      {/* Top HUD Bar */}
      {hud.phase !== 'title' && (
        <div className="flex items-start justify-between px-6 pt-5">
          <div className="w-[340px] max-w-[84vw] space-y-2 bg-[#0b0c12]/88 border border-white/10 px-4 py-3">
            {/* HP Bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs text-[#d6cfc2]">
                <span className="font-display tracking-wide text-[#f5efe6]">Ivory Pawn</span>
                <span className="font-mono-tabular text-[#b8b0a2]">
                  {hud.hp} / {hud.maxHp}
                </span>
              </div>
              <div className="relative h-2.5 w-full overflow-hidden bg-[#1a1820] border border-white/10">
                <div
                  className="absolute inset-y-0 left-0 bg-[#d97706] transition-all duration-300"
                  style={{ width: `${trailHpPct}%` }}
                />
                <div
                  className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#881337] to-[#dc2626]"
                  style={{ width: `${hpPct}%` }}
                />
              </div>
            </div>

            {/* Parry Window / Guard Stance Bar */}
            {hud.isGuarding && (
              <div className="space-y-1 pt-0.5">
                <div className="flex items-center justify-between text-[11px] font-mono-tabular">
                  <span className={hud.parryActive ? 'text-[#fbbf24] font-semibold tracking-wider' : 'text-[#93c5fd]'}>
                    {hud.parryActive ? 'PARRY WINDOW ACTIVE' : 'SHIELD GUARDING'}
                  </span>
                  {hud.parryActive && (
                    <span className="text-[#fde68a]">{Math.round(hud.parryRatio * 100)}%</span>
                  )}
                </div>
                <div className="relative h-1.5 w-full overflow-hidden bg-[#1a1820] border border-white/10">
                  <div
                    className={`absolute inset-y-0 left-0 ${
                      hud.parryActive
                        ? 'bg-gradient-to-r from-[#f59e0b] to-[#fef08a] shadow-[0_0_8px_rgba(251,191,36,0.8)]'
                        : 'bg-[#3b82f6]/75'
                    }`}
                    style={{ width: `${hud.parryActive ? Math.round(hud.parryRatio * 100) : 100}%` }}
                  />
                </div>
              </div>
            )}

            {/* Adjacent 8-Direction Attack Range Prompts */}
            {hud.adjacentEnemyCount > 0 && (
              <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] font-mono-tabular">
                <span className="text-[#fbbf24] font-semibold">
                  [F / Q / E] Target in Range ({hud.adjacentEnemyCount})
                </span>
              </div>
            )}

            {/* Unboxed Metadata Row (Zero-Pill Rule) */}
            <div className="flex items-center gap-2 pt-0.5 text-xs text-[#a8a095] font-mono-tabular whitespace-nowrap">
              <span className="text-[#f5efe6]">{squareLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="text-[#fbbf24]">Flasks {hud.flasks}/{hud.maxFlasks}</span>
              <span aria-hidden="true">·</span>
              <span>Foes {hud.enemiesRemaining}/{hud.totalEnemies}</span>
              <span aria-hidden="true">·</span>
              <span>Souls {hud.souls}</span>
            </div>
          </div>

          {/* Right Quick Action Strip */}
          <div className="pointer-events-auto flex items-center gap-2">
            {hud.phase === 'playing' && !hud.pointerLocked && !hud.paused && (
              <button
                type="button"
                onClick={onLockPointer}
                className="flex items-center gap-1.5 bg-[#0b0c12]/88 border border-white/12 px-3 py-2 text-xs font-medium text-[#e5dfd5] hover:border-[#fbbf24]/50 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                title="Enable mouse-look camera"
              >
                <Crosshair className="h-3.5 w-3.5 text-[#fbbf24]" />
                <span>Mouse Look</span>
              </button>
            )}
            <button
              type="button"
              onClick={openDifficultyModal}
              className="flex items-center gap-1.5 bg-[#0b0c12]/88 border border-white/12 px-3 py-2 text-xs font-medium text-[#e5dfd5] hover:border-[#fbbf24]/50 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              title="Adjust difficulty settings (Esc)"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 text-[#fbbf24]" />
              <span>Difficulty · {PRESET_LABEL_MAP[hud.difficulty.preset]}</span>
            </button>
            <button
              type="button"
              onClick={onToggleMute}
              className="flex items-center justify-center bg-[#0b0c12]/88 border border-white/12 p-2 text-[#d6cfc2] hover:border-white/30 hover:text-white transition-colors cursor-pointer"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={handleRestartClick}
              className="flex items-center gap-1.5 bg-[#0b0c12]/88 border border-white/12 px-3 py-2 text-xs font-medium text-[#d6cfc2] hover:border-white/30 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Board</span>
            </button>
          </div>
        </div>
      )}

      {/* Center Souls-Like Event Banner */}
      {hud.banner && hud.phase === 'playing' && !hud.paused && (
        <div
          key={hud.banner.id}
          className="pointer-events-none fixed inset-x-0 top-[22%] flex justify-center px-4"
        >
          <div className="animate-souls-banner border-y border-white/15 bg-[#09090d]/82 px-10 py-3.5 text-center">
            <p
              className={`font-display text-xl sm:text-3xl font-semibold tracking-[0.24em] ${
                hud.banner.tone === 'crimson'
                  ? 'text-[#f43f5e]'
                  : hud.banner.tone === 'gold'
                  ? 'text-[#fbbf24]'
                  : 'text-[#e5dfd5]'
              }`}
            >
              {hud.banner.text}
            </p>
          </div>
        </div>
      )}

      {/* Mid-Run Difficulty Settings & Pause Modal */}
      {difficultyModalOpen && hud.phase !== 'title' && (
        <div className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#07070b]/82 px-6">
          <div className="max-w-xl w-full bg-[#0b0c12]/96 border border-white/15 px-7 py-6 space-y-5">
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div>
                <h2 className="font-display text-xl font-semibold tracking-wider text-[#f5efe6]">
                  Difficulty Tuning
                </h2>
                <p className="text-xs text-[#9c9487]">
                  {hud.phase === 'playing'
                    ? 'Combat paused. Changes apply live to remaining pieces.'
                    : 'Choose a preset or tune every combat multiplier freely.'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeDifficultyModal}
                className="border border-white/12 p-1.5 text-[#a8a095] hover:border-white/30 hover:text-white transition-colors cursor-pointer"
                aria-label="Close difficulty settings"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <DifficultyEditor
              difficulty={hud.difficulty}
              onChange={onSetDifficulty}
              showSliders={true}
            />

            <div className="flex items-center justify-between gap-3 border-t border-white/10 pt-4">
              <button
                type="button"
                onClick={() => onSetDifficulty({ ...DIFFICULTY_PRESETS.knight })}
                className="border border-white/15 bg-[#12131c] px-4 py-2 text-xs font-medium text-[#d6cfc2] hover:border-white/30 hover:text-white transition-colors cursor-pointer"
              >
                Reset to Knight
              </button>
              <button
                type="button"
                onClick={closeDifficultyModal}
                className="font-display bg-[#b45309] hover:bg-[#d97706] text-[#fffbeb] font-semibold tracking-wider px-6 py-2 text-xs transition-colors cursor-pointer border border-[#fbbf24]/40 whitespace-nowrap"
              >
                {hud.phase === 'playing' ? 'Resume Fight' : 'Done'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Title Overlay */}
      {hud.phase === 'title' && (
        <div className="pointer-events-auto fixed inset-0 flex items-center justify-center bg-[#07070b]/78 px-4 py-6 overflow-y-auto">
          <div className="max-w-2xl w-full bg-[#0b0c12]/94 border border-white/12 px-7 py-7 text-center space-y-5">
            <div className="space-y-2">
              <p className="text-xs tracking-[0.22em] text-[#ca9a48] font-medium">
                Eighth Rank Chess Arena
              </p>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-wide text-[#f5efe6] [text-wrap:balance]">
                Ashen Pawn
              </h1>
              <p className="text-sm text-[#b8b0a2] leading-relaxed max-w-md mx-auto">
                Step orthogonally across the obsidian squares, strike in all 8 directions to capture foes on kill, and fell the Obsidian Queen.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-y border-white/10 py-3.5 text-xs text-[#c7bfb2]">
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">WASD / Arrows</div>
                <div className="text-[#8e8679]">Orthogonal Step</div>
              </div>
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">F · Q · E (+Shift)</div>
                <div className="text-[#8e8679]">8-Dir Attack</div>
              </div>
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">RMB / L</div>
                <div className="text-[#8e8679]">Guard & Parry</div>
              </div>
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">LMB / R · Space</div>
                <div className="text-[#8e8679]">Flask · Dodge</div>
              </div>
            </div>

            <DifficultyEditor
              difficulty={hud.difficulty}
              onChange={onSetDifficulty}
              showSliders={titleSlidersOpen}
              onToggleSliders={() => setTitleSlidersOpen((v) => !v)}
            />

            <div className="pt-1">
              <button
                type="button"
                onClick={onStart}
                className="font-display bg-[#b45309] hover:bg-[#d97706] text-[#fffbeb] font-semibold tracking-wider px-8 py-3 text-sm transition-colors cursor-pointer border border-[#fbbf24]/40 whitespace-nowrap"
              >
                Enter the Board
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Game Over / Victory Overlay */}
      {(hud.phase === 'gameover' || hud.phase === 'victory') && !difficultyModalOpen && (
        <div className="pointer-events-auto fixed inset-0 flex items-center justify-center bg-[#07070b]/80 px-6">
          <div className="max-w-md w-full bg-[#0b0c12]/95 border border-white/12 px-8 py-8 text-center space-y-6">
            <div className="space-y-2">
              <h2
                className={`font-display text-3xl sm:text-4xl font-bold tracking-[0.18em] ${
                  hud.phase === 'victory' ? 'text-[#fbbf24]' : 'text-[#ef4444]'
                }`}
              >
                {hud.phase === 'victory' ? 'Checkmate' : 'You Died'}
              </h2>
              <p className="text-sm text-[#b8b0a2]">
                {hud.phase === 'victory'
                  ? 'The Obsidian Queen has shattered into ash. The Eighth Rank belongs to the Pawn.'
                  : 'Your ivory Pawn fell upon the obsidian board. Rise once more at D2.'}
              </p>
            </div>

            <div className="grid grid-cols-3 gap-3 border-y border-white/10 py-4 text-xs font-mono-tabular">
              <div>
                <div className="text-base font-semibold text-[#f5efe6]">
                  {formatDuration(hud.elapsedSeconds)}
                </div>
                <div className="text-[#8e8679]">Time</div>
              </div>
              <div>
                <div className="text-base font-semibold text-[#f5efe6]">
                  {hud.parriesCount}
                </div>
                <div className="text-[#8e8679]">Parries</div>
              </div>
              <div>
                <div className="text-base font-semibold text-[#fbbf24]">
                  {hud.souls}
                </div>
                <div className="text-[#8e8679]">Souls</div>
              </div>
            </div>

            <div className="flex items-center justify-center gap-3">
              <button
                type="button"
                onClick={openDifficultyModal}
                className="border border-white/15 bg-[#12131c] hover:border-[#fbbf24]/50 text-[#e5dfd5] px-4 py-2.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                Difficulty ({PRESET_LABEL_MAP[hud.difficulty.preset]})
              </button>
              <button
                type="button"
                onClick={handleRestartClick}
                className="font-display bg-[#b45309] hover:bg-[#d97706] text-[#fffbeb] font-semibold tracking-wider px-7 py-2.5 text-sm transition-colors cursor-pointer border border-[#fbbf24]/40 whitespace-nowrap"
              >
                {hud.phase === 'victory' ? 'Play Again' : 'Rise Again'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Area: Queen Boss Bar + Collapsible Control Dock */}
      {hud.phase !== 'title' && (
        <div className="flex flex-col items-center gap-3 px-4 pb-4">
          {/* Boss Health Bar */}
          {hud.boss.active && hud.phase === 'playing' && (
            <div className="w-full max-w-[720px] bg-[#0b0c12]/90 border border-white/12 px-5 py-3 space-y-1.5">
              <div className="flex items-baseline justify-between gap-4">
                <div className="flex items-baseline gap-2.5">
                  <span className="font-display text-sm sm:text-base font-semibold tracking-wider text-[#f5efe6]">
                    {hud.boss.name}
                  </span>
                  <span className="text-xs text-[#9c9487]">
                    {hud.boss.subtitle}
                    {hud.boss.phase === 2 ? ' · Phase II' : ''}
                  </span>
                </div>
                <div className="flex items-center gap-3 text-xs font-mono-tabular">
                  {hud.boss.poiseBroken && (
                    <span className="text-[#fbbf24] font-semibold">Staggered</span>
                  )}
                  {hud.boss.currentAttackLabel && !hud.boss.poiseBroken && (
                    <span className="text-[#f43f5e]">{hud.boss.currentAttackLabel}</span>
                  )}
                  <span className="text-[#c7bfb2]">
                    {hud.boss.hp} / {hud.boss.maxHp}
                  </span>
                </div>
              </div>

              <div className="relative h-3 w-full overflow-hidden bg-[#19151e] border border-white/12">
                <div
                  className="absolute inset-y-0 left-0 bg-[#f59e0b] transition-all duration-300"
                  style={{ width: `${bossTrailPct}%` }}
                />
                <div
                  className={`absolute inset-y-0 left-0 ${
                    hud.boss.phase === 2
                      ? 'bg-gradient-to-r from-[#881337] via-[#e11d48] to-[#c026d3]'
                      : 'bg-gradient-to-r from-[#7f1d1d] to-[#dc2626]'
                  }`}
                  style={{ width: `${bossPct}%` }}
                />
              </div>
            </div>
          )}

          {/* Collapsible Bottom Dock */}
          <div className="pointer-events-auto flex flex-col items-center max-w-[min(960px,95vw)]">
            <button
              type="button"
              onClick={() => setDockOpen((v) => !v)}
              className="flex items-center gap-1.5 bg-[#0b0c12]/90 border border-white/12 border-b-0 px-3 py-1 text-[11px] font-medium text-[#b8b0a2] hover:text-white transition-colors cursor-pointer whitespace-nowrap"
            >
              {dockOpen ? (
                <>
                  <ChevronDown className="h-3.5 w-3.5" />
                  <span>Hide Controls (H)</span>
                </>
              ) : (
                <>
                  <ChevronUp className="h-3.5 w-3.5" />
                  <span>Show Controls (H)</span>
                </>
              )}
            </button>

            {dockOpen && (
              <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 bg-[#0b0c12]/92 border border-white/12 px-5 py-2.5 text-xs text-[#c7bfb2]">
                <div className="flex items-center gap-2 whitespace-nowrap">
                  <span className="text-[#f5efe6] font-mono-tabular">WASD</span>
                  <span className="text-[#8e8679]">Step</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">F·Q·E (+Shift Heavy)</span>
                  <span className="text-[#8e8679]">8-Dir Attack</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">RMB / L</span>
                  <span className="text-[#8e8679]">Parry & Guard</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">Space</span>
                  <span className="text-[#8e8679]">Dodge</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">LMB / R</span>
                  <span className="text-[#8e8679]">Flask</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">Esc</span>
                  <span className="text-[#8e8679]">Difficulty</span>
                </div>

                <div className="h-3.5 w-px bg-white/12 hidden sm:block" />

                <label className="flex items-center gap-2 whitespace-nowrap shrink-0">
                  <span className="text-[#9c9487]">Shader Glow</span>
                  <input
                    type="range"
                    min="0.4"
                    max="1.5"
                    step="0.05"
                    value={hud.shaderIntensity}
                    onChange={(e) => onShaderIntensityChange(parseFloat(e.target.value))}
                    className="w-20 accent-[#d97706] cursor-pointer"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
