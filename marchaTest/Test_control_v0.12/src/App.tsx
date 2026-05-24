import { useState, useEffect, useRef, useCallback } from 'react';
import Joystick from './components/Joystick';
import BrakePedal from './components/BrakePedal';
import MotorCard from './components/MotorCard';
import CommandLog, { LogEntry } from './components/CommandLog';
import KeyBindings, { DEFAULT_KEYMAP, KeyMap, useKeyboardControl } from './components/KeyBindings';

// ─── Types ───
interface MotorState {
  nombre: string;
  gpio_a: number;
  gpio_b: number;
  estado: string;
  in_a?: boolean;
  in_b?: boolean;
}

interface RobotState {
  hardware: boolean;
  frenado: boolean;
  motores: {
    delantero: MotorState;
    trasero: MotorState;
    direccion: MotorState;
  };
  resultado?: string;
}

const DEFAULT_STATE: RobotState = {
  hardware: false,
  frenado: false,
  motores: {
    delantero: { nombre: 'Delantero (U2)', gpio_a: 26, gpio_b: 21, estado: 'PARADO', in_a: false, in_b: false },
    trasero:   { nombre: 'Trasero (U3)',   gpio_a: 18, gpio_b: 27, estado: 'PARADO', in_a: false, in_b: false },
    direccion: { nombre: 'Dirección (U4)', gpio_a: 4,  gpio_b: 17, estado: 'PARADO', in_a: false, in_b: false },
  },
};

// ─── LocalStorage helpers for key bindings ───
const KEYMAP_STORAGE_KEY = 'blonwiner_keymap';

function loadKeyMap(): KeyMap {
  try {
    const saved = localStorage.getItem(KEYMAP_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      // Validate structure
      if (parsed.forward && parsed.backward && parsed.left && parsed.right && parsed.brake && parsed.emergency) {
        return parsed;
      }
    }
  } catch { /* ignore */ }
  return { ...DEFAULT_KEYMAP };
}

function saveKeyMap(km: KeyMap) {
  try {
    localStorage.setItem(KEYMAP_STORAGE_KEY, JSON.stringify(km));
  } catch { /* ignore */ }
}

// ─── App ───
export default function App() {
  // Connection
  const [wsUrl, setWsUrl] = useState(() => {
    const host = window.location.hostname || 'localhost';
    const port = window.location.port || '8000';
    return `ws://${host}:${port}/ws`;
  });
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [latency, setLatency] = useState(0);
  const [packetsIn, setPacketsIn] = useState(0);
  const [packetsOut, setPacketsOut] = useState(0);
  const wsRef = useRef<WebSocket | null>(null);

  // Controls (from joystick touch/mouse)
  const [joyThrottle, setJoyThrottle] = useState(0);
  const [joySteering, setJoySteering] = useState(0);
  const [joyBraking, setJoyBraking] = useState(false);
  const [emergency, setEmergency] = useState(false);

  // Key bindings
  const [keyMap, setKeyMap] = useState<KeyMap>(loadKeyMap);
  const [keyBindingsOpen, setKeyBindingsOpen] = useState(false);
  const { activeKeys, isAction } = useKeyboardControl(keyMap);

  // Input source indicator
  const [inputSource, setInputSource] = useState<'none' | 'joystick' | 'keyboard'>('none');

  // Save keymap changes
  const handleKeyMapChange = useCallback((newMap: KeyMap) => {
    setKeyMap(newMap);
    saveKeyMap(newMap);
  }, []);

  // ─── Merge keyboard + joystick inputs ───
  // Keyboard produces digital (0 or 1), joystick produces analog (-1 to 1)
  // Keyboard takes priority when any movement key is pressed
  const keyForward = isAction('forward');
  const keyBackward = isAction('backward');
  const keyLeft = isAction('left');
  const keyRight = isAction('right');
  const keyBrake = isAction('brake');
  const keyEmergency = isAction('emergency');

  const hasKeyboardInput = keyForward || keyBackward || keyLeft || keyRight || keyBrake;
  const hasJoystickInput = Math.abs(joyThrottle) > 0.05 || Math.abs(joySteering) > 0.05 || joyBraking;

  // Compute merged throttle
  let throttle: number;
  let steering: number;
  let braking: boolean;

  if (hasKeyboardInput) {
    // Keyboard digital mode
    let kT = 0;
    if (keyForward) kT += 1;
    if (keyBackward) kT -= 1;
    throttle = kT;

    let kS = 0;
    if (keyRight) kS += 1;
    if (keyLeft) kS -= 1;
    steering = kS;

    braking = keyBrake;
  } else {
    // Joystick analog mode
    throttle = joyThrottle;
    steering = joySteering;
    braking = joyBraking;
  }

  // Track input source for UI
  useEffect(() => {
    if (hasKeyboardInput) setInputSource('keyboard');
    else if (hasJoystickInput) setInputSource('joystick');
    else setInputSource('none');
  }, [hasKeyboardInput, hasJoystickInput]);

  // Emergency from keyboard
  useEffect(() => {
    if (keyEmergency) {
      setEmergency(true);
    }
  }, [keyEmergency]);

  // Robot state
  const [robotState, setRobotState] = useState<RobotState>(DEFAULT_STATE);

  // Logs
  const logIdRef = useRef(0);
  const [logs, setLogs] = useState<LogEntry[]>([]);

  const addLog = useCallback((command: string, type: LogEntry['type'] = 'info') => {
    const now = new Date();
    const time = now.toLocaleTimeString('es', { hour12: false }) + '.' + String(now.getMilliseconds()).padStart(3, '0');
    logIdRef.current += 1;
    setLogs((prev) => {
      const next = [...prev, { id: logIdRef.current, time, command, type }];
      return next.length > 150 ? next.slice(-100) : next;
    });
  }, []);

  // ─── WebSocket ───
  const connect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }

    setConnecting(true);
    addLog(`Conectando a ${wsUrl}...`, 'connection');
    const ws = new WebSocket(wsUrl);

    ws.onopen = () => {
      setConnected(true);
      setConnecting(false);
      addLog('✓ Conexión establecida', 'connection');
    };

    ws.onmessage = (evt) => {
      try {
        const data = JSON.parse(evt.data);
        setPacketsIn((p) => p + 1);

        if (data.timestamp_client) {
          const lat = Date.now() - data.timestamp_client;
          setLatency(lat);
        }

        if (data.motores) {
          setRobotState({
            hardware: data.hardware ?? false,
            frenado: data.frenado ?? false,
            motores: data.motores,
            resultado: data.resultado,
          });
        }
      } catch { /* ignore */ }
    };

    ws.onerror = () => {
      addLog('✗ Error de conexión', 'emergency');
    };

    ws.onclose = () => {
      setConnected(false);
      setConnecting(false);
      addLog('Desconectado', 'connection');
    };

    wsRef.current = ws;
  }, [wsUrl, addLog]);

  const disconnect = useCallback(() => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setConnected(false);
    setConnecting(false);
  }, []);

  useEffect(() => {
    return () => { if (wsRef.current) wsRef.current.close(); };
  }, []);

  // ─── Send loop (20 Hz) ───
  const prevCmdRef = useRef('');
  useEffect(() => {
    const interval = setInterval(() => {
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;

      const cmd = {
        throttle,
        steering,
        brake: braking,
        emergency,
        timestamp: Date.now(),
      };

      ws.send(JSON.stringify(cmd));
      setPacketsOut((p) => p + 1);

      // Log on changes only
      const cmdKey = `${braking ? 'B' : ''}${emergency ? 'E' : ''}${Math.round(throttle * 10)}:${Math.round(steering * 10)}`;
      if (cmdKey !== prevCmdRef.current) {
        prevCmdRef.current = cmdKey;
        if (emergency) {
          addLog('🚨 PARADA DE EMERGENCIA', 'emergency');
        } else if (braking) {
          addLog('🛑 Freno activo — IN-A: HIGH, IN-B: HIGH', 'brake');
        } else {
          const tDir = throttle > 0.15 ? '⬆ Adelante' : throttle < -0.15 ? '⬇ Atrás' : '— Neutro';
          const sDir = steering > 0.15 ? '➡ Derecha' : steering < -0.15 ? '⬅ Izquierda' : '⬌ Centro';
          const src = hasKeyboardInput ? ' ⌨' : hasJoystickInput ? ' 🕹' : '';
          addLog(`${tDir} | ${sDir}${src}`, 'move');
        }
      }
    }, 50);

    return () => clearInterval(interval);
  }, [throttle, steering, braking, emergency, addLog, hasKeyboardInput, hasJoystickInput]);

  // Reset emergency after 1 second
  useEffect(() => {
    if (emergency) {
      const t = setTimeout(() => setEmergency(false), 1000);
      return () => clearTimeout(t);
    }
  }, [emergency]);

  // ─── Derived values ───
  const activeMotors = [
    robotState.motores.delantero.estado,
    robotState.motores.trasero.estado,
    robotState.motores.direccion.estado,
  ].filter((e) => e !== 'PARADO').length;

  const powerPercent = Math.round(
    ((Math.abs(throttle) + Math.abs(steering)) / 2) * 100
  );

  // ─── Render ───
  return (
    <div className="w-full h-screen flex flex-col bg-[#0a0e17] overflow-hidden">
      {/* ═══ TOP BAR ═══ */}
      <header className="shrink-0 flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900/80 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-blue-500 to-cyan-500 flex items-center justify-center text-white font-black text-sm">
              BW
            </div>
            <div>
              <div className="text-sm font-bold text-white tracking-wide">BLONWINER</div>
              <div className="text-[10px] text-slate-500">RC Motor Control · SA8302 · RPi 5</div>
            </div>
          </div>
        </div>

        {/* Center - input source indicator */}
        <div className="flex items-center gap-3">
          <InputSourceBadge source={inputSource} />
          <div className="hidden sm:flex items-center gap-3 text-[10px] text-slate-500 font-mono">
            <span>TX: {packetsOut}</span>
            <span>RX: {packetsIn}</span>
          </div>
        </div>

        {/* Right - connection status */}
        <div className="flex items-center gap-4">
          <div className="flex items-center gap-2">
            <div
              className={`w-2 h-2 rounded-full ${connected ? 'bg-green-400 glow-green' : connecting ? 'bg-amber-400 animate-pulse' : 'bg-slate-600'}`}
            />
            <span className={`text-xs font-medium ${connected ? 'text-green-400' : 'text-slate-500'}`}>
              {connected ? 'Conectado' : connecting ? 'Conectando...' : 'Desconectado'}
            </span>
          </div>

          {latency > 0 && connected && (
            <div
              className="text-xs font-mono px-2 py-0.5 rounded-full"
              style={{
                color: latency < 50 ? '#22c55e' : latency < 150 ? '#f59e0b' : '#ef4444',
                background: latency < 50 ? '#22c55e15' : latency < 150 ? '#f59e0b15' : '#ef444415',
              }}
            >
              {latency}ms
            </div>
          )}
        </div>
      </header>

      {/* ═══ MAIN CONTENT ═══ */}
      <div className="flex-1 flex overflow-hidden min-h-0">

        {/* ─── LEFT SIDEBAR: Connection + Motors + KeyBindings ─── */}
        <aside className="w-72 shrink-0 flex flex-col border-r border-slate-800 overflow-y-auto custom-scrollbar">
          {/* Connection panel */}
          <div className="p-3 border-b border-slate-800">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-sm">📡</span>
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">Conexión</span>
            </div>

            <div className="space-y-2">
              <div>
                <label className="text-[10px] text-slate-500 block mb-1">WebSocket URL</label>
                <input
                  type="text"
                  value={wsUrl}
                  onChange={(e) => setWsUrl(e.target.value)}
                  disabled={connected}
                  className="w-full bg-slate-800/80 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-slate-300 focus:outline-none focus:border-blue-500 disabled:opacity-50"
                />
              </div>

              <button
                onClick={connected ? disconnect : connect}
                disabled={connecting}
                className={`w-full py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-all ${
                  connected
                    ? 'bg-red-500/20 text-red-400 border border-red-500/30 hover:bg-red-500/30'
                    : 'bg-blue-500/20 text-blue-400 border border-blue-500/30 hover:bg-blue-500/30'
                } disabled:opacity-50`}
              >
                {connected ? 'Desconectar' : connecting ? 'Conectando...' : 'Conectar'}
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2">
              <InfoBox label="Hardware" value={robotState.hardware ? 'RPi GPIO' : 'Simulación'} color={robotState.hardware ? '#22c55e' : '#f59e0b'} />
              <InfoBox label="Protocolo" value="WebSocket" color="#3b82f6" />
              <InfoBox label="Latencia" value={connected ? `${latency}ms` : '—'} color={latency < 50 ? '#22c55e' : '#f59e0b'} />
              <InfoBox label="Frecuencia" value="20 Hz" color="#8b5cf6" />
            </div>
          </div>

          {/* Motors panel */}
          <div className="p-3 border-b border-slate-800">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-sm">⚙️</span>
              <span className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Motores SA8302
              </span>
              <span className="text-[10px] bg-slate-700/50 text-slate-400 px-1.5 py-0.5 rounded-full">
                {activeMotors}/3
              </span>
            </div>

            <div className="space-y-2">
              <MotorCard
                motor={robotState.motores.delantero}
                icon="🔵"
                accentColor="#3b82f6"
                role="Tracción · Adelante / Atrás"
              />
              <MotorCard
                motor={robotState.motores.trasero}
                icon="🟢"
                accentColor="#22c55e"
                role="Tracción · Adelante / Atrás"
              />
              <MotorCard
                motor={robotState.motores.direccion}
                icon="🟠"
                accentColor="#f59e0b"
                role="Dirección · Izquierda / Derecha"
              />
            </div>

            {/* GPIO Map */}
            <div className="mt-3 glass-panel p-2">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                Mapa GPIO → SA8302
              </div>
              <div className="space-y-1 font-mono text-[10px]">
                <div className="flex justify-between text-slate-400">
                  <span>GPIO26 / GPIO21</span>
                  <span className="text-blue-400">→ U2 · Delantero</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>GPIO18 / GPIO27</span>
                  <span className="text-green-400">→ U3 · Trasero</span>
                </div>
                <div className="flex justify-between text-slate-400">
                  <span>GPIO04 / GPIO17</span>
                  <span className="text-amber-400">→ U4 · Dirección</span>
                </div>
              </div>
            </div>
          </div>

          {/* Keyboard Controls panel */}
          <div className="p-3 flex-1">
            <KeyBindings
              keyMap={keyMap}
              onChange={handleKeyMapChange}
              activeKeys={activeKeys}
              isOpen={keyBindingsOpen}
              onToggle={() => setKeyBindingsOpen((o) => !o)}
            />

            {/* SA8302 Truth Table */}
            <div className="mt-2 glass-panel p-2">
              <div className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mb-1.5">
                Tabla SA8302
              </div>
              <div className="space-y-0.5 text-[9px] font-mono">
                <div className="flex items-center gap-2 text-slate-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500/60" />
                  <span>H / L</span>
                  <span className="text-green-400 ml-auto">Adelante</span>
                </div>
                <div className="flex items-center gap-2 text-slate-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500/60" />
                  <span>L / H</span>
                  <span className="text-amber-400 ml-auto">Atrás</span>
                </div>
                <div className="flex items-center gap-2 text-slate-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500/60" />
                  <span>H / H</span>
                  <span className="text-red-400 ml-auto">Frenado</span>
                </div>
                <div className="flex items-center gap-2 text-slate-400">
                  <span className="w-1.5 h-1.5 rounded-full bg-slate-500/60" />
                  <span>L / L</span>
                  <span className="text-slate-500 ml-auto">Libre</span>
                </div>
              </div>
            </div>
          </div>
        </aside>

        {/* ─── CENTER: Controls ─── */}
        <main className="flex-1 flex flex-col items-center justify-center min-w-0 p-4 relative">

          {/* Power + Speed indicators at top */}
          <div className="absolute top-4 left-1/2 -translate-x-1/2 flex items-center gap-6">
            <MiniGauge
              label="POTENCIA"
              value={powerPercent}
              max={100}
              unit="%"
              color={powerPercent > 70 ? '#ef4444' : powerPercent > 40 ? '#f59e0b' : '#22c55e'}
            />
            <MiniGauge
              label="TRACCIÓN"
              value={Math.round(Math.abs(throttle) * 100)}
              max={100}
              unit="%"
              color="#3b82f6"
            />
            <MiniGauge
              label="DIRECCIÓN"
              value={Math.round(Math.abs(steering) * 100)}
              max={100}
              unit="%"
              color="#f59e0b"
            />
          </div>

          {/* Last command result */}
          {robotState.resultado && (
            <div className="absolute top-24 left-1/2 -translate-x-1/2 text-xs font-mono text-slate-400 bg-slate-800/50 px-3 py-1 rounded-full border border-slate-700/50">
              {robotState.resultado}
            </div>
          )}

          {/* Keyboard active overlay */}
          {hasKeyboardInput && (
            <div className="absolute top-36 left-1/2 -translate-x-1/2">
              <KeyboardHUD
                forward={keyForward}
                backward={keyBackward}
                left={keyLeft}
                right={keyRight}
                brake={keyBrake}
              />
            </div>
          )}

          {/* Main controls row */}
          <div className="flex items-center gap-8 md:gap-12">
            {/* Throttle joystick */}
            <div className="relative">
              <Joystick
                axis="vertical"
                label="Acelerador"
                sublabel="Motor Delantero + Trasero"
                value={hasKeyboardInput ? throttle : joyThrottle}
                onChange={setJoyThrottle}
                color="#3b82f6"
                disabled={emergency}
              />
              {hasKeyboardInput && (
                <div className="absolute inset-0 rounded-2xl border-2 border-blue-500/30 pointer-events-none flex items-center justify-center">
                  <span className="text-[10px] font-bold text-blue-400 bg-slate-900/90 px-2 py-0.5 rounded-full">⌨ TECLADO</span>
                </div>
              )}
            </div>

            {/* Brake pedal */}
            <div className="relative">
              <BrakePedal
                onBrakeChange={setJoyBraking}
                braking={braking}
              />
              {keyBrake && (
                <div className="absolute -top-2 left-1/2 -translate-x-1/2">
                  <span className="text-[9px] font-bold text-red-400 bg-red-500/20 px-2 py-0.5 rounded-full border border-red-500/30 whitespace-nowrap">
                    ⌨ FRENO
                  </span>
                </div>
              )}
            </div>

            {/* Steering joystick */}
            <div className="relative">
              <Joystick
                axis="horizontal"
                label="Dirección"
                sublabel="Motor de Dirección (U4)"
                value={hasKeyboardInput ? steering : joySteering}
                onChange={setJoySteering}
                color="#f59e0b"
                disabled={emergency}
              />
              {hasKeyboardInput && (
                <div className="absolute inset-0 rounded-2xl border-2 border-amber-500/30 pointer-events-none flex items-center justify-center">
                  <span className="text-[10px] font-bold text-amber-400 bg-slate-900/90 px-2 py-0.5 rounded-full">⌨ TECLADO</span>
                </div>
              )}
            </div>
          </div>

          {/* Emergency button */}
          <div className="mt-8">
            <button
              onPointerDown={() => setEmergency(true)}
              className={`relative px-8 py-3 rounded-2xl font-black uppercase tracking-widest text-sm transition-all ${
                emergency
                  ? 'bg-red-600 text-white scale-95'
                  : 'bg-red-600/20 text-red-400 border-2 border-red-600/40 hover:bg-red-600/30 hover:scale-105 active:scale-95'
              }`}
              style={{
                boxShadow: emergency
                  ? '0 0 40px rgba(239,68,68,0.6)'
                  : '0 0 15px rgba(239,68,68,0.15)',
              }}
            >
              {emergency && (
                <div className="absolute inset-0 rounded-2xl animate-pulse-ring border-2 border-red-500 pointer-events-none" />
              )}
              🚨 PARADA DE EMERGENCIA
            </button>
            <div className="text-center mt-1.5 text-[9px] text-slate-600 font-mono">
              También: tecla <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">Esc</kbd> o <kbd className="px-1 py-0.5 rounded bg-slate-800 text-slate-400 border border-slate-700">E</kbd>
            </div>
          </div>

          {/* Brake status bar */}
          {robotState.frenado && (
            <div className="absolute bottom-16 left-1/2 -translate-x-1/2 flex items-center gap-2 bg-red-500/15 border border-red-500/30 text-red-400 px-4 py-1.5 rounded-full text-xs font-bold animate-pulse">
              <span className="w-2 h-2 rounded-full bg-red-500" />
              FRENO ACTIVO — IN-A: HIGH | IN-B: HIGH
            </div>
          )}

          {/* Connection hint */}
          {!connected && !connecting && (
            <div className="absolute bottom-8 left-1/2 -translate-x-1/2 text-xs text-slate-600 text-center">
              Conecta al backend para controlar los motores →<br />
              <span className="text-slate-500 font-mono text-[10px]">Panel izquierdo → Botón "Conectar"</span>
            </div>
          )}

          {/* Quick keyboard hint at bottom */}
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-4 text-[9px] text-slate-600">
            <span className="flex items-center gap-1">
              <kbd className="key-hint">W</kbd>
              <kbd className="key-hint">A</kbd>
              <kbd className="key-hint">S</kbd>
              <kbd className="key-hint">D</kbd>
              Mover
            </span>
            <span className="flex items-center gap-1">
              <kbd className="key-hint">␣</kbd>
              Freno
            </span>
            <span className="flex items-center gap-1">
              <kbd className="key-hint">Esc</kbd>
              E-Stop
            </span>
          </div>
        </main>

        {/* ─── RIGHT SIDEBAR: Command Log ─── */}
        <aside className="w-72 shrink-0 border-l border-slate-800 flex flex-col">
          <CommandLog
            entries={logs}
            onClear={() => setLogs([])}
          />
        </aside>
      </div>
    </div>
  );
}


// ─── Small helper components ───

function InfoBox({ label, value, color }: { label: string; value: string; color: string }) {
  return (
    <div className="bg-slate-800/40 rounded-lg px-2 py-1.5">
      <div className="text-[9px] text-slate-600 uppercase tracking-wider">{label}</div>
      <div className="text-[11px] font-semibold" style={{ color }}>{value}</div>
    </div>
  );
}

function MiniGauge({
  label,
  value,
  max,
  unit,
  color,
}: {
  label: string;
  value: number;
  max: number;
  unit: string;
  color: string;
}) {
  const pct = Math.min(100, (value / max) * 100);
  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference * 0.75;

  return (
    <div className="flex flex-col items-center gap-1">
      <div className="relative w-16 h-16">
        <svg className="w-full h-full -rotate-[135deg]" viewBox="0 0 64 64">
          <circle
            cx="32" cy="32" r={radius}
            fill="none" stroke="#1e293b" strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={`${circumference * 0.75} ${circumference * 0.25}`}
          />
          <circle
            cx="32" cy="32" r={radius}
            fill="none" stroke={color} strokeWidth="5"
            strokeLinecap="round"
            strokeDasharray={`${circumference * 0.75} ${circumference * 0.25}`}
            strokeDashoffset={dashOffset}
            className="transition-all duration-150"
            style={{ filter: `drop-shadow(0 0 4px ${color}80)` }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-sm font-bold" style={{ color }}>{value}</span>
          <span className="text-[8px] text-slate-500">{unit}</span>
        </div>
      </div>
      <span className="text-[9px] font-bold uppercase tracking-wider text-slate-500">{label}</span>
    </div>
  );
}

function InputSourceBadge({ source }: { source: 'none' | 'joystick' | 'keyboard' }) {
  if (source === 'none') return null;

  const config = {
    keyboard: { icon: '⌨️', label: 'Teclado', color: '#a78bfa', bg: '#a78bfa20', border: '#a78bfa40' },
    joystick: { icon: '🕹️', label: 'Joystick', color: '#38bdf8', bg: '#38bdf820', border: '#38bdf840' },
  };

  const c = config[source];

  return (
    <div
      className="flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all duration-300"
      style={{ color: c.color, background: c.bg, border: `1px solid ${c.border}` }}
    >
      <span>{c.icon}</span>
      <span>{c.label}</span>
    </div>
  );
}

// ─── Keyboard HUD ───
// Shows a visual WASD-like representation of which direction keys are active
function KeyboardHUD({
  forward,
  backward,
  left,
  right,
  brake,
}: {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  brake: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-1 select-none pointer-events-none">
      {/* Row 1: Forward */}
      <div className="flex justify-center">
        <HUDKey active={forward} label="▲" color="#22c55e" />
      </div>
      {/* Row 2: Left, Brake/Down, Right */}
      <div className="flex gap-1">
        <HUDKey active={left} label="◄" color="#3b82f6" />
        <HUDKey active={backward || brake} label={brake ? '■' : '▼'} color={brake ? '#ef4444' : '#f59e0b'} />
        <HUDKey active={right} label="►" color="#8b5cf6" />
      </div>
    </div>
  );
}

function HUDKey({ active, label, color }: { active: boolean; label: string; color: string }) {
  return (
    <div
      className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-bold transition-all duration-100"
      style={{
        background: active ? `${color}30` : '#1e293b50',
        border: `2px solid ${active ? color : '#334155'}`,
        color: active ? color : '#475569',
        boxShadow: active ? `0 0 12px ${color}40` : 'none',
        transform: active ? 'scale(1.1)' : 'scale(1)',
      }}
    >
      {label}
    </div>
  );
}
