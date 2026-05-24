import { useState, useEffect, useCallback, useRef } from 'react';

// ─── Types ───
export interface KeyMap {
  forward: string[];
  backward: string[];
  left: string[];
  right: string[];
  brake: string[];
  emergency: string[];
}

export const DEFAULT_KEYMAP: KeyMap = {
  forward:   ['KeyW', 'ArrowUp', 'Numpad8'],
  backward:  ['KeyS', 'ArrowDown', 'Numpad2'],
  left:      ['KeyA', 'ArrowLeft', 'Numpad4'],
  right:     ['KeyD', 'ArrowRight', 'Numpad6'],
  brake:     ['Space', 'Numpad0'],
  emergency: ['Escape', 'KeyE'],
};

const ACTION_META: Record<keyof KeyMap, { label: string; icon: string; color: string }> = {
  forward:   { label: 'Adelante',   icon: '⬆',  color: '#22c55e' },
  backward:  { label: 'Atrás',      icon: '⬇',  color: '#f59e0b' },
  left:      { label: 'Izquierda',  icon: '⬅',  color: '#3b82f6' },
  right:     { label: 'Derecha',    icon: '➡',  color: '#8b5cf6' },
  brake:     { label: 'Freno',      icon: '🛑', color: '#ef4444' },
  emergency: { label: 'Emergencia', icon: '🚨', color: '#dc2626' },
};

// Pretty key name display
function prettyKey(code: string): string {
  const map: Record<string, string> = {
    KeyW: 'W', KeyA: 'A', KeyS: 'S', KeyD: 'D', KeyE: 'E',
    ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    Numpad0: 'Num0', Numpad2: 'Num2', Numpad4: 'Num4',
    Numpad6: 'Num6', Numpad8: 'Num8',
    Space: '␣ Space', Escape: 'Esc',
    ShiftLeft: 'LShift', ShiftRight: 'RShift',
    ControlLeft: 'LCtrl', ControlRight: 'RCtrl',
    AltLeft: 'LAlt', AltRight: 'RAlt',
    Tab: 'Tab', Enter: 'Enter', Backspace: '⌫',
    KeyQ: 'Q', KeyR: 'R', KeyF: 'F', KeyZ: 'Z', KeyX: 'X', KeyC: 'C',
    Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5',
    Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9', Digit0: '0',
    Numpad1: 'Num1', Numpad3: 'Num3', Numpad5: 'Num5',
    Numpad7: 'Num7', Numpad9: 'Num9',
  };
  return map[code] || code.replace('Key', '').replace('Digit', '');
}

// ─── Key Bindings Config Panel ───
interface KeyBindingsProps {
  keyMap: KeyMap;
  onChange: (keyMap: KeyMap) => void;
  activeKeys: Set<string>;
  isOpen: boolean;
  onToggle: () => void;
}

export default function KeyBindings({ keyMap, onChange, activeKeys, isOpen, onToggle }: KeyBindingsProps) {
  const [editingAction, setEditingAction] = useState<keyof KeyMap | null>(null);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const captureRef = useRef<HTMLDivElement>(null);

  // Key capture for editing
  useEffect(() => {
    if (editingAction === null) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();

      const code = e.code;
      if (code === 'Escape' && editingIndex === null) {
        setEditingAction(null);
        return;
      }

      const newMap = { ...keyMap };
      const keys = [...newMap[editingAction]];

      if (editingIndex !== null && editingIndex < keys.length) {
        // Replacing existing key
        keys[editingIndex] = code;
      } else {
        // Adding new key
        if (!keys.includes(code)) {
          keys.push(code);
        }
      }

      newMap[editingAction] = keys;
      onChange(newMap);
      setEditingAction(null);
      setEditingIndex(null);
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', handleKeyDown, { capture: true });
  }, [editingAction, editingIndex, keyMap, onChange]);

  const removeKey = useCallback(
    (action: keyof KeyMap, index: number) => {
      const newMap = { ...keyMap };
      const keys = [...newMap[action]];
      if (keys.length > 1) {
        keys.splice(index, 1);
        newMap[action] = keys;
        onChange(newMap);
      }
    },
    [keyMap, onChange]
  );

  const resetDefaults = useCallback(() => {
    onChange({ ...DEFAULT_KEYMAP });
  }, [onChange]);

  // Check if any key for an action is currently pressed
  const isActionActive = (action: keyof KeyMap): boolean => {
    return keyMap[action].some((k) => activeKeys.has(k));
  };

  return (
    <div className="glass-panel overflow-hidden">
      {/* Header - always visible */}
      <button
        onClick={onToggle}
        className="w-full flex items-center justify-between px-3 py-2 hover:bg-slate-700/30 transition-colors"
      >
        <div className="flex items-center gap-2">
          <span className="text-sm">⌨️</span>
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
            Controles de Teclado
          </span>
        </div>
        <div className="flex items-center gap-2">
          {/* Active keys indicator dots */}
          {activeKeys.size > 0 && (
            <span className="text-[9px] bg-green-500/20 text-green-400 px-1.5 py-0.5 rounded-full font-mono">
              {activeKeys.size} activa{activeKeys.size !== 1 ? 's' : ''}
            </span>
          )}
          <svg
            className={`w-3.5 h-3.5 text-slate-500 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
            strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
          </svg>
        </div>
      </button>

      {/* Compact active keys bar - visible when collapsed */}
      {!isOpen && activeKeys.size > 0 && (
        <div className="px-3 pb-2 flex flex-wrap gap-1">
          {Array.from(activeKeys).map((k) => (
            <span
              key={k}
              className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-green-500/20 text-green-400 border border-green-500/30"
            >
              {prettyKey(k)}
            </span>
          ))}
        </div>
      )}

      {/* Expandable panel */}
      {isOpen && (
        <div ref={captureRef} className="px-3 pb-3 border-t border-slate-700/50">
          {/* Editing overlay notice */}
          {editingAction !== null && (
            <div className="my-2 flex items-center gap-2 bg-blue-500/15 border border-blue-500/30 rounded-lg px-3 py-2">
              <div className="w-2 h-2 rounded-full bg-blue-500 animate-pulse" />
              <span className="text-[11px] text-blue-300">
                Presiona una tecla para asignar a <strong>{ACTION_META[editingAction].label}</strong>...
              </span>
              <button
                onClick={() => { setEditingAction(null); setEditingIndex(null); }}
                className="ml-auto text-[10px] text-slate-400 hover:text-white"
              >
                Cancelar
              </button>
            </div>
          )}

          {/* Key bindings list */}
          <div className="mt-2 space-y-1.5">
            {(Object.keys(ACTION_META) as (keyof KeyMap)[]).map((action) => {
              const meta = ACTION_META[action];
              const keys = keyMap[action];
              const active = isActionActive(action);

              return (
                <div
                  key={action}
                  className={`flex items-center gap-2 rounded-lg px-2 py-1.5 transition-all duration-150 ${
                    active ? 'bg-slate-700/60' : 'bg-slate-800/40'
                  }`}
                  style={{
                    borderLeft: `3px solid ${active ? meta.color : 'transparent'}`,
                    boxShadow: active ? `inset 0 0 12px ${meta.color}15` : 'none',
                  }}
                >
                  {/* Action icon + label */}
                  <div className="flex items-center gap-1.5 w-20 shrink-0">
                    <span className="text-xs">{meta.icon}</span>
                    <span
                      className="text-[10px] font-bold uppercase tracking-wider"
                      style={{ color: active ? meta.color : '#94a3b8' }}
                    >
                      {meta.label}
                    </span>
                  </div>

                  {/* Keys */}
                  <div className="flex-1 flex flex-wrap gap-1">
                    {keys.map((key, idx) => {
                      const isKeyActive = activeKeys.has(key);
                      return (
                        <button
                          key={`${key}-${idx}`}
                          onClick={() => {
                            if (editingAction === null) {
                              setEditingAction(action);
                              setEditingIndex(idx);
                            }
                          }}
                          className="group relative flex items-center"
                        >
                          <span
                            className="text-[10px] font-mono font-bold px-2 py-0.5 rounded border transition-all duration-150"
                            style={{
                              background: isKeyActive ? `${meta.color}25` : '#0f172a',
                              color: isKeyActive ? meta.color : '#94a3b8',
                              borderColor: isKeyActive ? `${meta.color}60` : '#334155',
                              boxShadow: isKeyActive ? `0 0 8px ${meta.color}30` : 'none',
                              transform: isKeyActive ? 'scale(1.05) translateY(-1px)' : 'none',
                            }}
                          >
                            {prettyKey(key)}
                          </span>
                          {/* Remove button (only if more than 1 key) */}
                          {keys.length > 1 && (
                            <span
                              onClick={(e) => {
                                e.stopPropagation();
                                removeKey(action, idx);
                              }}
                              className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-red-500/80 text-white text-[7px] flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                            >
                              ×
                            </span>
                          )}
                        </button>
                      );
                    })}

                    {/* Add key button */}
                    <button
                      onClick={() => {
                        setEditingAction(action);
                        setEditingIndex(null);
                      }}
                      className="text-[10px] font-mono text-slate-600 hover:text-slate-400 px-1.5 py-0.5 rounded border border-dashed border-slate-700 hover:border-slate-500 transition-colors"
                    >
                      +
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Footer */}
          <div className="mt-3 flex items-center justify-between">
            <button
              onClick={resetDefaults}
              className="text-[10px] text-slate-500 hover:text-slate-300 px-2 py-1 rounded hover:bg-slate-700/50 transition-colors"
            >
              ↺ Restaurar predeterminados
            </button>
            <span className="text-[9px] text-slate-600 font-mono">
              Click tecla → editar · + → agregar
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Hook: useKeyboardControl ───
export function useKeyboardControl(keyMap: KeyMap) {
  const [activeKeys, setActiveKeys] = useState<Set<string>>(new Set());
  const activeKeysRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Skip if typing in an input field
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      const code = e.code;

      // Check if this key is in any binding
      const allBound = Object.values(keyMap).flat();
      if (allBound.includes(code)) {
        e.preventDefault();

        if (!activeKeysRef.current.has(code)) {
          const next = new Set(activeKeysRef.current);
          next.add(code);
          activeKeysRef.current = next;
          setActiveKeys(next);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const code = e.code;
      if (activeKeysRef.current.has(code)) {
        const next = new Set(activeKeysRef.current);
        next.delete(code);
        activeKeysRef.current = next;
        setActiveKeys(next);
      }
    };

    // Clear all keys when window loses focus
    const handleBlur = () => {
      activeKeysRef.current = new Set();
      setActiveKeys(new Set());
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', handleBlur);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [keyMap]);

  // Derive control state from active keys
  const isAction = useCallback(
    (action: keyof KeyMap): boolean => {
      return keyMap[action].some((k) => activeKeysRef.current.has(k));
    },
    [keyMap]
  );

  return { activeKeys, isAction };
}
