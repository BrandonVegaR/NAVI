import React, { useState, useEffect, useCallback } from 'react';
import type { XboxBindings } from '../types';
import { saveXboxBindings } from '../hooks/useGamepad';

interface XboxConfigPanelProps {
  bindings: XboxBindings;
  onChange: (bindings: XboxBindings) => void;
  connectedPads: string[];
}

type BindingKey = keyof XboxBindings;

const BINDING_LABELS: Record<BindingKey, string> = {
  throttleAxis: 'Acelerador (Eje)',
  steerAxis: 'Dirección (Eje)',
  brakeButton: 'Freno (Botón)',
  emergencyButton: 'Emergencia (Botón)',
  armAxis_X: 'Brazo Eje X',
  armAxis_Y: 'Brazo Eje Y',
  servoRotButton: 'Rotar+ Pinza',
  servoRotNegButton: 'Rotar- Pinza',
  servoGripButton: 'Abrir Pinza',
  servoGripNegButton: 'Cerrar Pinza',
};

const AXIS_KEYS: BindingKey[] = ['throttleAxis', 'steerAxis', 'armAxis_X', 'armAxis_Y'];

const STANDARD_BUTTONS = [
  'A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'SEL', 'START',
  'L3', 'R3', '↑', '↓', '←', '→',
];

const AXES_LABELS = ['L-X', 'L-Y', 'R-X', 'R-Y', 'LT', 'RT'];

export const XboxConfigPanel: React.FC<XboxConfigPanelProps> = ({
  bindings, onChange, connectedPads
}) => {
  const [capturing, setCapturing] = useState<BindingKey | null>(null);
  const isAxisCapture = capturing ? AXIS_KEYS.includes(capturing) : false;

  const handleCapture = useCallback((key: BindingKey) => {
    setCapturing(key);
  }, []);

  useEffect(() => {
    if (!capturing) return;

    let animFrame: number;

    const poll = () => {
      const gamepads = navigator.getGamepads();
      for (const gp of gamepads) {
        if (!gp) continue;

        if (isAxisCapture) {
          // Detect axis with highest deviation
          let maxAxis = -1;
          let maxVal = 0.5;
          gp.axes.forEach((v, i) => {
            if (Math.abs(v) > maxVal) { maxVal = Math.abs(v); maxAxis = i; }
          });
          if (maxAxis >= 0) {
            const newBindings = { ...bindings, [capturing]: maxAxis };
            onChange(newBindings);
            saveXboxBindings(newBindings);
            setCapturing(null);
            return;
          }
        } else {
          // Detect pressed button
          gp.buttons.forEach((btn, i) => {
            if (btn.pressed) {
              const newBindings = { ...bindings, [capturing]: i };
              onChange(newBindings);
              saveXboxBindings(newBindings);
              setCapturing(null);
              return;
            }
          });
        }
      }
      animFrame = requestAnimationFrame(poll);
    };

    animFrame = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(animFrame);
  }, [capturing, isAxisCapture, bindings, onChange]);

  const formatValue = (key: BindingKey) => {
    const v = bindings[key];
    if (AXIS_KEYS.includes(key)) {
      return `Eje ${v} (${AXES_LABELS[v as number] ?? `Eje${v}`})`;
    }
    return `Btn ${v} (${STANDARD_BUTTONS[v as number] ?? `Btn${v}`})`;
  };

  return (
    <div className="flex flex-col gap-2">
      {/* Connection status */}
      <div className="flex items-center gap-2 p-2 rounded-lg" style={{ background: '#0f172a' }}>
        <div
          className="w-2 h-2 rounded-full"
          style={{
            background: connectedPads.length > 0 ? '#10b981' : '#f43f5e',
            boxShadow: connectedPads.length > 0 ? '0 0 6px #10b981' : 'none',
          }}
        />
        <span className="text-xs text-slate-300">
          {connectedPads.length > 0
            ? `Control conectado`
            : 'Sin control detectado'}
        </span>
      </div>

      {connectedPads.length > 0 && (
        <div className="p-2 rounded-lg bg-slate-900 border border-slate-700">
          <p className="text-xs text-slate-400 truncate">{connectedPads[0]}</p>
        </div>
      )}

      <p className="text-xs text-slate-500">
        Click en un binding → mueve eje / presiona botón en el control Xbox
      </p>

      {/* Bindings */}
      <div className="flex flex-col gap-1">
        {(Object.keys(BINDING_LABELS) as BindingKey[]).map(key => {
          const isCapturingThis = capturing === key;
          return (
            <div key={key} className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400 flex-1 min-w-0 truncate">{BINDING_LABELS[key]}</span>
              <button
                onClick={() => handleCapture(key)}
                className="px-2 py-0.5 rounded font-mono font-bold text-xs transition-all hover:scale-105 active:scale-95"
                style={{
                  background: isCapturingThis ? '#f59e0b20' : '#1e293b',
                  color: isCapturingThis ? '#f59e0b' : '#00d4ff',
                  border: `1px solid ${isCapturingThis ? '#f59e0b60' : '#334155'}`,
                  minWidth: 90,
                }}
              >
                {isCapturingThis
                  ? `⌨ ${isAxisCapture ? 'Mueve eje...' : 'Btn...'}`
                  : formatValue(key)}
              </button>
            </div>
          );
        })}
      </div>

      {/* Connection instructions */}
      <div className="mt-1 p-2 rounded-lg border border-slate-700 bg-slate-900">
        <p className="text-xs text-amber-400 font-bold mb-1">Conexión Xbox:</p>
        <ul className="text-xs text-slate-400 space-y-0.5">
          <li>• USB-C directo a Raspberry Pi 5</li>
          <li>• Bluetooth (empareja en OS primero)</li>
          <li>• Receptor USB inalámbrico Xbox</li>
        </ul>
      </div>
    </div>
  );
};
