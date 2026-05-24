import React, { useCallback } from 'react';
import type { MotorState, ServoInfo } from '../types';

// ─── Motor State Configs ──────────────────────────────────────────────────────
const STATE_COLORS: Record<string, string> = {
  ADELANTE: '#10b981',
  ATRAS: '#3b82f6',
  FRENADO: '#f43f5e',
  PARADO: '#475569',
};

const STATE_ICONS: Record<string, string> = {
  ADELANTE: '▲',
  ATRAS: '▼',
  FRENADO: '■',
  PARADO: '○',
};

// ─── Servo Colors ─────────────────────────────────────────────────────────────
const SERVO_COLORS: Record<number, string> = {
  11: '#f59e0b',
  12: '#3b82f6',
  13: '#8b5cf6',
  14: '#10b981',
  15: '#f43f5e',
};

// ─── Props ────────────────────────────────────────────────────────────────────
interface ActuatorsPanelProps {
  motors: {
    delantero: MotorState;
    trasero: MotorState;
    direccion: MotorState;
  };
  servos: ServoInfo[];
  onServoChange: (id: number, angle: number) => void;
  activeServoIds?: number[];
}

export const ActuatorsPanel: React.FC<ActuatorsPanelProps> = ({
  motors, servos, onServoChange, activeServoIds,
}) => {
  return (
    <div className="flex flex-col gap-2">
      {/* ── DC Motors ── */}
      <SectionLabel>Motores DC (SA8302)</SectionLabel>
      <div className="flex flex-col gap-1.5">
        {[
          { key: 'delantero', motor: motors.delantero, icon: '⬆', color: '#3b82f6' },
          { key: 'trasero',   motor: motors.trasero,   icon: '⬇', color: '#10b981' },
          { key: 'direccion', motor: motors.direccion,  icon: '↔', color: '#f59e0b' },
        ].map(({ key, motor, icon, color }) => (
          <CompactMotor key={key} motor={motor} icon={icon} color={color} />
        ))}
      </div>

      {/* ── Servomotors ── */}
      <SectionLabel>Servomotores (PCA9685)</SectionLabel>
      <div className="flex flex-col gap-1.5">
        {servos.map(servo => (
          <CompactServo key={servo.id} servo={servo} onChange={onServoChange} isActive={activeServoIds?.includes(servo.id) ?? false} />
        ))}
      </div>
    </div>
  );
};

// ─── Compact Motor Row ────────────────────────────────────────────────────────
function CompactMotor({ motor, icon, color }: { motor: MotorState; icon: string; color: string }) {
  const stateColor = STATE_COLORS[motor.estado] ?? '#475569';
  const stateIcon = STATE_ICONS[motor.estado] ?? '?';

  return (
    <div
      className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border"
      style={{ borderColor: `${color}25`, background: '#0f172a' }}
    >
      <span className="text-sm shrink-0">{icon}</span>
      <span className="text-xs font-semibold text-slate-300 truncate flex-1 min-w-0">{motor.nombre}</span>

      {/* GPIO badges */}
      <div className="flex items-center gap-1 shrink-0">
        <GpioBadge pin={motor.gpio_a} high={motor.in_a} />
        <GpioBadge pin={motor.gpio_b} high={motor.in_b} />
      </div>

      {/* State tag */}
      <span
        className="text-xs font-black px-1.5 py-0.5 rounded shrink-0"
        style={{
          background: `${stateColor}15`,
          color: stateColor,
          border: `1px solid ${stateColor}35`,
          fontSize: '10px',
        }}
      >
        {stateIcon} {motor.estado}
      </span>
    </div>
  );
}

function GpioBadge({ pin, high }: { pin: number; high: boolean }) {
  return (
    <div
      className="flex items-center gap-0.5 px-1 rounded text-xs font-mono"
      style={{
        background: high ? '#10b98118' : '#1e293b',
        border: `1px solid ${high ? '#10b98140' : '#33415560'}`,
        fontSize: '9px',
      }}
    >
      <span className="text-slate-500">{pin}</span>
      <span style={{ color: high ? '#10b981' : '#475569' }} className="font-black">
        {high ? '1' : '0'}
      </span>
    </div>
  );
}

// ─── Compact Servo Row ────────────────────────────────────────────────────────
function CompactServo({
  servo, onChange, isActive = false
}: {
  servo: ServoInfo;
  onChange: (id: number, angle: number) => void;
  isActive?: boolean;
}) {
  const color = SERVO_COLORS[servo.id] ?? '#00d4ff';
  const percent = ((servo.angle - servo.min) / (servo.max - servo.min)) * 100;

  const handleInput = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    onChange(servo.id, Number(e.target.value));
  }, [servo.id, onChange]);

  const setAngle = useCallback((angle: number) => {
    onChange(servo.id, Math.max(servo.min, Math.min(servo.max, angle)));
  }, [servo.id, servo.min, servo.max, onChange]);

  const mid = Math.round((servo.min + servo.max) / 2);

  return (
    <div
      className="flex flex-col gap-1 px-2.5 py-2 rounded-lg border transition-all"
      style={{
        borderColor: isActive ? color : `${color}25`,
        background:  isActive ? `${color}15` : '#0f172a',
        boxShadow:   isActive ? `0 0 8px ${color}40` : 'none',
      }}
    >
      {/* Header row */}
      <div className="flex items-center gap-2">
         <div
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{
            background: color,
            boxShadow: isActive ? `0 0 6px ${color}` : 'none',
            animation: isActive ? 'navi-pulse 0.8s ease-in-out infinite' : 'none',
          }}
        />
        {isActive && (
          <span style={{ fontSize: '9px', color, fontWeight: 900 }}>● XBOX</span>
        )}
        <span className="text-xs font-bold text-slate-400" style={{ fontSize: '10px' }}>CH{servo.id}</span>
        <span className="text-xs text-slate-500 truncate flex-1 min-w-0" style={{ fontSize: '10px' }}>{servo.label}</span>
        <span className="text-sm font-black font-mono shrink-0" style={{ color, textShadow: `0 0 6px ${color}50` }}>
          {Math.round(servo.angle)}°
        </span>
      </div>

      {/* Slider + presets row */}
      <div className="flex items-center gap-1.5">
        {/* Preset buttons */}
        <button
          onClick={() => setAngle(servo.min)}
          className="text-xs font-mono font-bold px-1 py-0.5 rounded transition-all active:scale-90 shrink-0"
          style={{ background: `${color}12`, color, border: `1px solid ${color}25`, fontSize: '9px' }}
        >
          {servo.min}°
        </button>

        {/* Slider */}
        <div className="flex-1 min-w-0">
          <input
            type="range"
            min={servo.min}
            max={servo.max}
            value={servo.angle}
            step={1}
            onChange={handleInput}
            className="w-full h-1.5 rounded-full appearance-none cursor-pointer"
            style={{
              background: `linear-gradient(to right, ${color} 0%, ${color} ${percent}%, #1e293b ${percent}%, #1e293b 100%)`,
              outline: 'none',
              WebkitAppearance: 'none',
            }}
          />
        </div>

        <button
          onClick={() => setAngle(mid)}
          className="text-xs font-mono font-bold px-1 py-0.5 rounded transition-all active:scale-90 shrink-0"
          style={{ background: `${color}12`, color, border: `1px solid ${color}25`, fontSize: '9px' }}
        >
          {mid}°
        </button>

        <button
          onClick={() => setAngle(servo.max)}
          className="text-xs font-mono font-bold px-1 py-0.5 rounded transition-all active:scale-90 shrink-0"
          style={{ background: `${color}12`, color, border: `1px solid ${color}25`, fontSize: '9px' }}
        >
          {servo.max}°
        </button>
      </div>
    </div>
  );
}

// ─── Section Label ────────────────────────────────────────────────────────────
function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2 pt-1">
      <span className="text-xs font-black uppercase tracking-widest whitespace-nowrap" style={{ color: '#00d4ff', fontSize: '10px' }}>
        {children}
      </span>
      <div className="flex-1 h-px" style={{ background: '#1e293b' }} />
    </div>
  );
}
