import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronUp, Crosshair, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { HudSnapshot } from '../game/types';

interface GameHudProps {
  hud: HudSnapshot;
  muted: boolean;
  onStart: () => void;
  onRestart: () => void;
  onToggleMute: () => void;
  onShaderIntensityChange: (val: number) => void;
  onLockPointer: () => void;
}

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

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  muted,
  onStart,
  onRestart,
  onToggleMute,
  onShaderIntensityChange,
  onLockPointer,
}) => {
  const [dockOpen, setDockOpen] = useState(true);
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
      if (e.code === 'KeyH') {
        setDockOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const trailHpPct = Math.max(hpPct, Math.min(100, (trailHp / hud.maxHp) * 100));
  const stamPct = Math.max(0, Math.min(100, (hud.stamina / hud.maxStamina) * 100));

  const bossPct = Math.max(0, Math.min(100, (hud.boss.hp / hud.boss.maxHp) * 100));
  const bossTrailPct = Math.max(bossPct, Math.min(100, (trailBossHp / hud.boss.maxHp) * 100));

  const squareLabel = toAlgebraic(hud.playerTile.col, hud.playerTile.row);

  return (
    <div className="pointer-events-none fixed inset-0 z-10 flex flex-col justify-between">
      {/* 3D Lock-On Reticle */}
      {hud.phase === 'playing' &&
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

            {/* Stamina Bar */}
            <div className="relative h-1.5 w-full overflow-hidden bg-[#1a1820] border border-white/10">
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#854d0e] to-[#eab308]"
                style={{ width: `${stamPct}%` }}
              />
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

            {/* Front-Diagonal Attack Range Prompts (Q / E) */}
            {(hud.canAttackLeftDiag || hud.canAttackRightDiag) && (
              <div className="flex items-center gap-3 pt-0.5 text-[11px] font-mono-tabular">
                {hud.canAttackLeftDiag && (
                  <span className="text-[#fbbf24] font-semibold">
                    [Q] Front-Left Target
                  </span>
                )}
                {hud.canAttackRightDiag && (
                  <span className="text-[#fbbf24] font-semibold">
                    [E] Front-Right Target
                  </span>
                )}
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
            {hud.phase === 'playing' && !hud.pointerLocked && (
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
              onClick={onToggleMute}
              className="flex items-center justify-center bg-[#0b0c12]/88 border border-white/12 p-2 text-[#d6cfc2] hover:border-white/30 hover:text-white transition-colors cursor-pointer"
              aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            >
              {muted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={onRestart}
              className="flex items-center gap-1.5 bg-[#0b0c12]/88 border border-white/12 px-3 py-2 text-xs font-medium text-[#d6cfc2] hover:border-white/30 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Board</span>
            </button>
          </div>
        </div>
      )}

      {/* Center Souls-Like Event Banner */}
      {hud.banner && hud.phase === 'playing' && (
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

      {/* Title Overlay */}
      {hud.phase === 'title' && (
        <div className="pointer-events-auto fixed inset-0 flex items-center justify-center bg-[#07070b]/78 px-6">
          <div className="max-w-xl w-full bg-[#0b0c12]/94 border border-white/12 px-8 py-9 text-center space-y-6">
            <div className="space-y-2">
              <p className="text-xs tracking-[0.22em] text-[#ca9a48] font-medium">
                Eighth Rank Chess Arena
              </p>
              <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-wide text-[#f5efe6] [text-wrap:balance]">
                Ashen Pawn
              </h1>
              <p className="text-sm sm:text-base text-[#b8b0a2] leading-relaxed max-w-md mx-auto">
                Step orthogonally across the obsidian squares, strike front-diagonally like true chess to capture foes on kill, and fell the Obsidian Queen.
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-y border-white/10 py-4 text-xs text-[#c7bfb2]">
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">WASD / Click</div>
                <div className="text-[#8e8679]">Orthogonal Step</div>
              </div>
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">Q · E / Click</div>
                <div className="text-[#8e8679]">Front-Diag Attack</div>
              </div>
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">RMB / L</div>
                <div className="text-[#8e8679]">Guard & Parry</div>
              </div>
              <div>
                <div className="font-mono-tabular text-[#f5efe6] font-semibold">Space / R / Tab</div>
                <div className="text-[#8e8679]">Dodge · Flask · Lock</div>
              </div>
            </div>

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
      {(hud.phase === 'gameover' || hud.phase === 'victory') && (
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

            <button
              type="button"
              onClick={onRestart}
              className="font-display bg-[#b45309] hover:bg-[#d97706] text-[#fffbeb] font-semibold tracking-wider px-7 py-2.5 text-sm transition-colors cursor-pointer border border-[#fbbf24]/40 whitespace-nowrap"
            >
              {hud.phase === 'victory' ? 'Play Again' : 'Rise Again'}
            </button>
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
                  <span className="text-[#f5efe6] font-mono-tabular">Click / WASD</span>
                  <span className="text-[#8e8679]">Step</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">Q·E (+Shift Heavy) / Click Target</span>
                  <span className="text-[#8e8679]">Diag Attack</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">RMB / L</span>
                  <span className="text-[#8e8679]">Parry & Guard</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">Space</span>
                  <span className="text-[#8e8679]">Dodge</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">R</span>
                  <span className="text-[#8e8679]">Flask</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#f5efe6] font-mono-tabular">Drag / Z·C</span>
                  <span className="text-[#8e8679]">Orbit</span>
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
