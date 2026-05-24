import { useState, useCallback } from 'react';

interface BrakePedalProps {
  onBrakeChange: (active: boolean) => void;
  braking: boolean;
}

export default function BrakePedal({ onBrakeChange, braking }: BrakePedalProps) {
  const [pressed, setPressed] = useState(false);

  const handleDown = useCallback(() => {
    setPressed(true);
    onBrakeChange(true);
  }, [onBrakeChange]);

  const handleUp = useCallback(() => {
    setPressed(false);
    onBrakeChange(false);
  }, [onBrakeChange]);

  return (
    <div className="flex flex-col items-center gap-2">
      <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
        Freno
      </div>
      <div className="text-[10px] text-slate-500">Mantener presionado</div>

      <button
        className="relative w-20 h-32 rounded-2xl transition-all duration-150 outline-none"
        style={{
          background: braking
            ? 'linear-gradient(180deg, #dc2626, #991b1b)'
            : pressed
            ? 'linear-gradient(180deg, #dc2626, #991b1b)'
            : 'linear-gradient(180deg, #1e293b, #0f172a)',
          border: `2px solid ${braking ? '#ef4444' : '#334155'}`,
          boxShadow: braking
            ? '0 0 30px rgba(239,68,68,0.4), inset 0 -4px 12px rgba(0,0,0,0.3)'
            : 'inset 0 2px 8px rgba(0,0,0,0.5)',
          transform: pressed ? 'scale(0.95)' : 'scale(1)',
        }}
        onPointerDown={handleDown}
        onPointerUp={handleUp}
        onPointerLeave={handleUp}
        onPointerCancel={handleUp}
      >
        {/* Brake icon */}
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1">
          <svg
            width="32"
            height="32"
            viewBox="0 0 24 24"
            fill="none"
            stroke={braking ? '#fca5a5' : '#64748b'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <rect x="3" y="3" width="18" height="18" rx="3" />
            <line x1="9" y1="3" x2="9" y2="21" />
            <line x1="15" y1="3" x2="15" y2="21" />
            <line x1="3" y1="9" x2="21" y2="9" />
            <line x1="3" y1="15" x2="21" y2="15" />
          </svg>
          <span
            className="text-xs font-bold uppercase"
            style={{ color: braking ? '#fca5a5' : '#64748b' }}
          >
            {braking ? 'ACTIVO' : 'FRENO'}
          </span>
        </div>

        {/* Glow ring when active */}
        {braking && (
          <div className="absolute inset-0 rounded-2xl animate-pulse-ring border-2 border-red-500 pointer-events-none" />
        )}
      </button>

      {/* SA8302 state when braking */}
      <div
        className="text-[10px] font-mono px-2 py-0.5 rounded"
        style={{
          background: braking ? '#ef444420' : 'transparent',
          color: braking ? '#f87171' : '#475569',
        }}
      >
        {braking ? 'IN-A: HIGH | IN-B: HIGH' : 'Listo'}
      </div>
    </div>
  );
}
