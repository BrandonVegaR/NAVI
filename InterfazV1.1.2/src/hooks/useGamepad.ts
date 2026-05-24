import { useEffect, useRef, useCallback, useState } from 'react';
import type { XboxBindings } from '../types';

export const DEFAULT_XBOX_BINDINGS: XboxBindings = {
  throttleAxis: 1,        // Left stick Y (inverted)
  steerAxis: 0,           // Left stick X
  brakeButton: 6,         // LT (left trigger axis index 2 on some, button 6 on others)
  emergencyButton: 9,     // Start
  armAxis_X: 2,           // Right stick X → servo rotation / gripper
  armAxis_Y: 3,           // Right stick Y → arm joints
  servoRotButton: 5,      // RB → rotate gripper +
  servoRotNegButton: 4,   // LB → rotate gripper -
  servoGripButton: 0,     // A → open gripper
  servoGripNegButton: 1,  // B → close gripper
};

const STORAGE_KEY = 'navi_xbox_bindings';

export function loadXboxBindings(): XboxBindings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch { /* ignore */ }
  return DEFAULT_XBOX_BINDINGS;
}

export function saveXboxBindings(bindings: XboxBindings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch { /* ignore */ }
}

export interface GamepadState {
  throttle: number;    // -1 to 1
  steering: number;    // -1 to 1
  brake: boolean;
  emergency: boolean;
  armX: number;        // -1 to 1
  armY: number;        // -1 to 1
  gripOpen: boolean;
  gripClose: boolean;
  rotPos: boolean;
  rotNeg: boolean;
  connected: boolean;
  id: string;
}

const DEADZONE = 0.12;

function applyDeadzone(value: number): number {
  return Math.abs(value) < DEADZONE ? 0 : value;
}

interface UseGamepadOptions {
  bindings: XboxBindings;
  onStateChange: (state: GamepadState) => void;
  enabled: boolean;
}

export function useGamepad({ bindings, onStateChange, enabled }: UseGamepadOptions) {
  const [connectedPads, setConnectedPads] = useState<string[]>([]);
  const animFrameRef = useRef<number | null>(null);
  const prevStateRef = useRef<string>('');
  const bindingsRef = useRef(bindings);
  bindingsRef.current = bindings;

  const poll = useCallback(() => {
    if (!enabled) return;

    const gamepads = navigator.getGamepads();
    let found = false;

    for (const gp of gamepads) {
      if (!gp) continue;
      found = true;

      const b = bindingsRef.current;
      const throttleRaw = gp.axes[b.throttleAxis] ?? 0;
      const steerRaw = gp.axes[b.steerAxis] ?? 0;
      const armXRaw = gp.axes[b.armAxis_X] ?? 0;
      const armYRaw = gp.axes[b.armAxis_Y] ?? 0;

      const state: GamepadState = {
        throttle: applyDeadzone(-throttleRaw), // invert Y axis
        steering: applyDeadzone(steerRaw),
        brake: (gp.buttons[b.brakeButton]?.pressed) ?? false,
        emergency: (gp.buttons[b.emergencyButton]?.pressed) ?? false,
        armX: applyDeadzone(armXRaw),
        armY: applyDeadzone(-armYRaw),
        gripOpen: (gp.buttons[b.servoGripButton]?.pressed) ?? false,
        gripClose: (gp.buttons[b.servoGripNegButton]?.pressed) ?? false,
        rotPos: (gp.buttons[b.servoRotButton]?.pressed) ?? false,
        rotNeg: (gp.buttons[b.servoRotNegButton]?.pressed) ?? false,
        connected: true,
        id: gp.id,
      };

      const stateStr = JSON.stringify(state);
      if (stateStr !== prevStateRef.current) {
        prevStateRef.current = stateStr;
        onStateChange(state);
      }
      break; // Use first connected gamepad
    }

    if (!found && prevStateRef.current !== '') {
      prevStateRef.current = '';
      onStateChange({
        throttle: 0, steering: 0, brake: false, emergency: false,
        armX: 0, armY: 0, gripOpen: false, gripClose: false,
        rotPos: false, rotNeg: false, connected: false, id: '',
      });
    }

    animFrameRef.current = requestAnimationFrame(poll);
  }, [enabled, onStateChange]);

  useEffect(() => {
    const handleConnect = (e: GamepadEvent) => {
      setConnectedPads(prev => [...prev, e.gamepad.id]);
    };
    const handleDisconnect = (e: GamepadEvent) => {
      setConnectedPads(prev => prev.filter(id => id !== e.gamepad.id));
    };

    window.addEventListener('gamepadconnected', handleConnect);
    window.addEventListener('gamepaddisconnected', handleDisconnect);

    if (enabled) {
      animFrameRef.current = requestAnimationFrame(poll);
    }

    return () => {
      window.removeEventListener('gamepadconnected', handleConnect);
      window.removeEventListener('gamepaddisconnected', handleDisconnect);
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
    };
  }, [enabled, poll]);

  return { connectedPads };
}
