import React, { useState, useEffect, useCallback } from 'react';
import type { KeyBindingSet, KeyBindings } from '../types';
import { saveKeyBindings } from '../hooks/useKeyboard';

interface KeyBindingsPanelProps {
  bindings: KeyBindingSet;
  onChange: (bindings: KeyBindingSet) => void;
}

type ActionKey = keyof KeyBindings;
type SchemeKey = 'wasd' | 'arrows' | 'custom';

const ACTION_LABELS: Record<ActionKey, string> = {
  forward: 'Adelante',
  backward: 'Atrás',
  left: 'Izquierda',
  right: 'Derecha',
  brake: 'Freno',
  emergency: 'Emergencia',
};

const SCHEME_LABELS: Record<SchemeKey, string> = {
  wasd: 'WASD',
  arrows: 'Flechas',
  custom: 'Custom',
};

function formatKey(key: string): string {
  const map: Record<string, string> = {
    ' ': 'SPACE',
    'ArrowUp': '↑',
    'ArrowDown': '↓',
    'ArrowLeft': '←',
    'ArrowRight': '→',
    'Escape': 'ESC',
    'Enter': '↵',
    'Backspace': '⌫',
    'Tab': '⇥',
    'Shift': '⇧',
    'Control': 'CTRL',
    'Alt': 'ALT',
  };
  return map[key] ?? key.toUpperCase();
}

export const KeyBindingsPanel: React.FC<KeyBindingsPanelProps> = ({ bindings, onChange }) => {
  const [capturing, setCapturing] = useState<{ scheme: SchemeKey; action: ActionKey } | null>(null);
  const [activeScheme, setActiveScheme] = useState<SchemeKey>('custom');

  const startCapture = useCallback((scheme: SchemeKey, action: ActionKey) => {
    if (scheme !== 'custom') return;
    setCapturing({ scheme, action });
  }, []);

  useEffect(() => {
    if (!capturing) return;
    const handler = (e: KeyboardEvent) => {
      e.preventDefault();
      const newBindings: KeyBindingSet = {
        ...bindings,
        [capturing.scheme]: {
          ...bindings[capturing.scheme],
          [capturing.action]: e.key,
        },
      };
      onChange(newBindings);
      saveKeyBindings(newBindings);
      setCapturing(null);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [capturing, bindings, onChange]);

  const scheme = activeScheme;
  const currentBindings = bindings[scheme];

  return (
    <div className="flex flex-col gap-3">
      {/* Scheme selector */}
      <div className="flex gap-1">
        {(Object.keys(SCHEME_LABELS) as SchemeKey[]).map(s => (
          <button
            key={s}
            onClick={() => setActiveScheme(s)}
            className="flex-1 py-1 text-xs font-bold rounded transition-all"
            style={{
              background: activeScheme === s ? '#00d4ff20' : '#1e293b',
              color: activeScheme === s ? '#00d4ff' : '#64748b',
              border: `1px solid ${activeScheme === s ? '#00d4ff40' : '#334155'}`,
            }}
          >
            {SCHEME_LABELS[s]}
          </button>
        ))}
      </div>

      {/* Bindings table */}
      <div className="flex flex-col gap-1">
        {(Object.keys(ACTION_LABELS) as ActionKey[]).map(action => {
          const isCapturing = capturing?.scheme === scheme && capturing?.action === action;
          const keyVal = currentBindings[action];

          return (
            <div key={action} className="flex items-center justify-between gap-2">
              <span className="text-xs text-slate-400 w-20">{ACTION_LABELS[action]}</span>
              <button
                onClick={() => startCapture(scheme as SchemeKey, action)}
                className={`flex-1 py-1 px-2 rounded font-mono font-bold text-xs transition-all
                  ${scheme !== 'custom' ? 'cursor-default' : 'cursor-pointer hover:scale-105 active:scale-95'}`}
                style={{
                  background: isCapturing
                    ? '#f59e0b20'
                    : scheme === 'custom' ? '#1e293b' : '#0f172a',
                  color: isCapturing ? '#f59e0b' : '#00d4ff',
                  border: `1px solid ${isCapturing ? '#f59e0b60' : '#334155'}`,
                  animation: isCapturing ? 'pulse 1s infinite' : 'none',
                }}
                title={scheme === 'custom' ? 'Click para reasignar' : 'Esquema fijo'}
              >
                {isCapturing ? '⌨ Presiona...' : formatKey(keyVal)}
              </button>
            </div>
          );
        })}
      </div>

      {capturing && (
        <div className="text-xs text-amber-400 text-center animate-pulse">
          Presiona cualquier tecla para asignar...
          <button
            className="ml-2 text-slate-500 hover:text-slate-300"
            onClick={() => setCapturing(null)}
          >
            [cancelar]
          </button>
        </div>
      )}

      {activeScheme === 'custom' && (
        <p className="text-xs text-slate-500 text-center">
          Click en una tecla para reasignarla
        </p>
      )}
    </div>
  );
};
