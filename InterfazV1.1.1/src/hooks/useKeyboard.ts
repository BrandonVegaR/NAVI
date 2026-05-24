import { useEffect, useRef, useCallback, useState } from 'react';
import type { KeyBindingSet } from '../types';

export const DEFAULT_KEY_BINDINGS: KeyBindingSet = {
  wasd: {
    forward: 'w',
    backward: 's',
    left: 'a',
    right: 'd',
    brake: ' ',
    emergency: 'Escape',
  },
  arrows: {
    forward: 'ArrowUp',
    backward: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    brake: ' ',
    emergency: 'Escape',
  },
  custom: {
    forward: 'ArrowUp',
    backward: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
    brake: ' ',
    emergency: 'Escape',
  },
};

export interface KeyState {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  brake: boolean;
  emergency: boolean;
}

interface UseKeyboardOptions {
  bindings: KeyBindingSet;
  onStateChange: (state: KeyState) => void;
  enabled: boolean;
}

export function useKeyboard({ bindings, onStateChange, enabled }: UseKeyboardOptions) {
  const pressedKeys = useRef<Set<string>>(new Set());
  const stateRef = useRef<KeyState>({
    forward: false, backward: false,
    left: false, right: false,
    brake: false, emergency: false,
  });

  const computeState = useCallback(() => {
    const keys = pressedKeys.current;
    const allBindings = [bindings.wasd, bindings.arrows, bindings.custom];

    const newState: KeyState = {
      forward: allBindings.some(b => keys.has(b.forward.toLowerCase())),
      backward: allBindings.some(b => keys.has(b.backward.toLowerCase())),
      left: allBindings.some(b => keys.has(b.left.toLowerCase())),
      right: allBindings.some(b => keys.has(b.right.toLowerCase())),
      brake: allBindings.some(b => keys.has(b.brake.toLowerCase())),
      emergency: allBindings.some(b => keys.has(b.emergency.toLowerCase())),
    };

    const changed = JSON.stringify(newState) !== JSON.stringify(stateRef.current);
    if (changed) {
      stateRef.current = newState;
      onStateChange(newState);
    }
  }, [bindings, onStateChange]);

  useEffect(() => {
    if (!enabled) return;

    const handleDown = (e: KeyboardEvent) => {
      // Prevent page scroll for arrow/space keys
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) {
        e.preventDefault();
      }
      pressedKeys.current.add(e.key.toLowerCase());
      computeState();
    };

    const handleUp = (e: KeyboardEvent) => {
      pressedKeys.current.delete(e.key.toLowerCase());
      computeState();
    };

    const handleBlur = () => {
      pressedKeys.current.clear();
      computeState();
    };

    window.addEventListener('keydown', handleDown);
    window.addEventListener('keyup', handleUp);
    window.addEventListener('blur', handleBlur);

    return () => {
      window.removeEventListener('keydown', handleDown);
      window.removeEventListener('keyup', handleUp);
      window.removeEventListener('blur', handleBlur);
    };
  }, [enabled, computeState]);

  return stateRef;
}

// ─── Key Bindings Persistence ────────────────────────────────────────────────
const STORAGE_KEY = 'navi_keybindings';

export function loadKeyBindings(): KeyBindingSet {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return DEFAULT_KEY_BINDINGS;
}

export function saveKeyBindings(bindings: KeyBindingSet) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch { /* ignore */ }
}

// ─── Active keys display hook ─────────────────────────────────────────────────
export function useActiveKeys() {
  const [activeKeys, setActiveKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    const handleDown = (e: KeyboardEvent) => {
      setActiveKeys(prev => new Set([...prev, e.key.toLowerCase()]));
    };
    const handleUp = (e: KeyboardEvent) => {
      setActiveKeys(prev => {
        const next = new Set(prev);
        next.delete(e.key.toLowerCase());
        return next;
      });
    };
    window.addEventListener('keydown', handleDown);
    window.addEventListener('keyup', handleUp);
    return () => {
      window.removeEventListener('keydown', handleDown);
      window.removeEventListener('keyup', handleUp);
    };
  }, []);

  return activeKeys;
}
