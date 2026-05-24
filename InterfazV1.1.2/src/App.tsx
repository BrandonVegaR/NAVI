import React, { useState, useCallback, useRef, useEffect } from 'react';
import { VideoFeed } from './components/VideoFeed';
import { Joystick } from './components/Joystick';
import { ActuatorsPanel } from './components/ActuatorsPanel';
import { KeyBindingsPanel } from './components/KeyBindingsPanel';
import { XboxConfigPanel } from './components/XboxConfigPanel';
import { ConnectionPanel } from './components/ConnectionPanel';
import { useWebSocket } from './hooks/useWebSocket';
import { useKeyboard, loadKeyBindings } from './hooks/useKeyboard';
import { useGamepad, loadXboxBindings } from './hooks/useGamepad';
import type {
  ServoInfo, ServerResponse, RobotCommand,
  KeyBindingSet, XboxBindings, ConnectionStatus
} from './types';

// ─── Initial Servo Config ─────────────────────────────────────────────────────
const INITIAL_SERVOS: ServoInfo[] = [
  { id: 11, name: 'camera',  label: 'Cámara',         min: 0,   max: 126, angle: 63 },
  { id: 12, name: 'arm1',    label: 'Brazo Art. 1',   min: 0,   max: 180, angle: 90 },
  { id: 13, name: 'arm2',    label: 'Brazo Art. 2',   min: 0,   max: 180, angle: 90 },
  { id: 14, name: 'rot',     label: 'Rotación Pinza', min: 0,   max: 180, angle: 90 },
  { id: 15, name: 'grip',    label: 'Abrir/Cerrar',   min: 0,   max: 180, angle: 90 },
];

const MOCK_MOTORS = {
  delantero: { nombre: 'Delantero (U2)', gpio_a: 26, gpio_b: 21, estado: 'PARADO' as const, in_a: false, in_b: false },
  trasero:   { nombre: 'Trasero (U3)',   gpio_a: 18, gpio_b: 27, estado: 'PARADO' as const, in_a: false, in_b: false },
  direccion: { nombre: 'Dirección (U4)',  gpio_a: 4,  gpio_b: 17, estado: 'PARADO' as const, in_a: false, in_b: false },
};

type TabKey = 'status' | 'keyboard' | 'xbox';

export function App() {
  // ─── State ──────────────────────────────────────────────────────────────────
  const [wsUrl, setWsUrl] = useState(() => {
    // Auto-detect server URL based on current page location
    if (typeof window !== 'undefined' && window.location.hostname !== 'localhost') {
      return `ws://${window.location.hostname}:8000/ws`;
    }
    return 'ws://192.168.0.15:8000/ws';
  });
  const [streamUrl, setStreamUrl] = useState(() => {
    if (typeof window !== 'undefined' && window.location.hostname !== 'localhost') {
      return `http://${window.location.hostname}:8000/video/stream`;
    }
    return '';
  });
  const [wsStatus, setWsStatus] = useState<ConnectionStatus>('disconnected');
  const [servos, setServos] = useState<ServoInfo[]>(INITIAL_SERVOS);
  const [motors, setMotors] = useState(MOCK_MOTORS);
  const [battery, setBattery] = useState(85);
  const [latency, setLatency] = useState(0);
  const [keyBindings, setKeyBindings] = useState<KeyBindingSet>(loadKeyBindings);
  const [xboxBindings, setXboxBindings] = useState<XboxBindings>(loadXboxBindings);
  const [emergency, setEmergency] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('status');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [, forceRender] = useState(0);

  // Input state refs
  const throttleRef = useRef(0);
  const steerRef = useRef(0);
  const brakeRef = useRef(false);
  const emergencyRef = useRef(false);
  const armXRef = useRef(0);
  const armYRef = useRef(0);

  // Throttle sending to 20Hz
  const sendIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastCmdRef = useRef<string>('');
  const pendingServosRef = useRef<{channel:number;angle:number}[]>([]);

  // Responsive joystick size
  const [joystickSize, setJoystickSize] = useState(() => {
    if (typeof window === 'undefined') return 100;
    if (window.innerWidth < 400) return 70;
    if (window.innerWidth < 640) return 80;
    return 100;
  });

  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 400) setJoystickSize(70);
      else if (window.innerWidth < 640) setJoystickSize(80);
      else setJoystickSize(100);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Auto-close sidebar on small screens
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth < 768) setSidebarOpen(false);
    };
    handleResize(); // Run on mount
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Periodic re-render to update key display indicators (lightweight)
  useEffect(() => {
    const iv = setInterval(() => forceRender(n => n + 1), 200);
    return () => clearInterval(iv);
  }, []);

  // ─── WebSocket ───────────────────────────────────────────────────────────────
  const { status: connStatus, latency: wsLatency, connect, disconnect, sendCommand } = useWebSocket({
    url: wsUrl,
    onMessage: useCallback((data: ServerResponse) => {
      if (data.motores) setMotors(data.motores as typeof MOCK_MOTORS);
      // Battery: -1 means no sensor, ignore and keep simulated value
      if (data.battery !== undefined && data.battery >= 0) setBattery(data.battery);
      if (data.latency_ms !== undefined) setLatency(data.latency_ms);
      // Sync servo angles from server response
      if (data.servos) {
        setServos(prev => prev.map(s => {
          const serverServo = data.servos?.[String(s.id)];
          if (serverServo && serverServo.active) {
            return { ...s, angle: serverServo.angle };
          }
          return s;
        }));
      }
    }, []),
    onStatusChange: useCallback((s: ConnectionStatus) => setWsStatus(s), []),
  });

  useEffect(() => { setLatency(wsLatency); }, [wsLatency]);

  // ─── Command dispatcher ──────────────────────────────────────────────────────
  const dispatchCommand = useCallback(() => {
    const pending = pendingServosRef.current;
    pendingServosRef.current = [];

    const cmd: RobotCommand = {
      throttle: throttleRef.current,
      steering: steerRef.current,
      brake: brakeRef.current,
      emergency: emergencyRef.current,
      timestamp: Date.now(),
    };
    if (pending.length > 0) {
      cmd.servos = pending;
    }
    const cmdStr = JSON.stringify(cmd);
    if (cmdStr !== lastCmdRef.current) {
      lastCmdRef.current = cmdStr;
      sendCommand(cmd);
    }
  }, [sendCommand]);

  useEffect(() => {
    sendIntervalRef.current = setInterval(dispatchCommand, 50);
    return () => { if (sendIntervalRef.current) clearInterval(sendIntervalRef.current); };
  }, [dispatchCommand]);

  // ─── Joystick handlers ───────────────────────────────────────────────────────
  const handleDriveJoystick = useCallback((x: number, y: number) => {
    throttleRef.current = y;
    steerRef.current = x;
  }, []);

  const handleArmJoystick = useCallback((x: number, y: number) => {
    armXRef.current = x;
    armYRef.current = y;
    setServos(prev => {
      const next = prev.map(s => {
        if (s.id === 12) {
          const delta = y * 3;
          const newAngle = Math.max(s.min, Math.min(s.max, s.angle + delta));
          return { ...s, angle: newAngle };
        }
        if (s.id === 13) {
          const delta = x * 3;
          const newAngle = Math.max(s.min, Math.min(s.max, s.angle + delta));
          return { ...s, angle: newAngle };
        }
        return s;
      });
      // Queue servo commands for next dispatch
      const cmds: {channel:number;angle:number}[] = [];
      for (const s of next) {
        if (s.id === 12 || s.id === 13) {
          cmds.push({ channel: s.id, angle: Math.round(s.angle) });
        }
      }
      if (cmds.length > 0) {
        pendingServosRef.current = [
          ...pendingServosRef.current.filter(c => c.channel !== 12 && c.channel !== 13),
          ...cmds,
        ];
      }
      return next;
    });
  }, []);

  // ─── Servo handler ───────────────────────────────────────────────────────────
  const handleServoChange = useCallback((id: number, angle: number) => {
    setServos(prev => prev.map(s => s.id === id ? { ...s, angle } : s));
    // Queue the servo command for the next 20Hz dispatch cycle
    pendingServosRef.current = [
      ...pendingServosRef.current.filter(c => c.channel !== id),
      { channel: id, angle: Math.round(angle) },
    ];
  }, []);

  // ─── Keyboard handler ────────────────────────────────────────────────────────
  useKeyboard({
    bindings: keyBindings,
    enabled: true,
    onStateChange: useCallback((state) => {
      const t = state.forward ? 1 : state.backward ? -1 : 0;
      const s = state.right ? 1 : state.left ? -1 : 0;
      throttleRef.current = t;
      steerRef.current = s;
      brakeRef.current = state.brake;
      if (state.emergency && !emergencyRef.current) {
        triggerEmergency();
      }
    }, []),
  });

  // ─── Gamepad handler ─────────────────────────────────────────────────────────
  const { connectedPads } = useGamepad({
    bindings: xboxBindings,
    enabled: true,
    onStateChange: useCallback((gpState) => {
      if (!gpState.connected) return;
      throttleRef.current = gpState.throttle;
      steerRef.current = gpState.steering;
      brakeRef.current = gpState.brake;
      if (gpState.emergency) triggerEmergency();

      const queueServo = (ch: number, angle: number) => {
        pendingServosRef.current = [
          ...pendingServosRef.current.filter(c => c.channel !== ch),
          { channel: ch, angle: Math.round(angle) },
        ];
      };

      if (Math.abs(gpState.armY) > 0.1) {
        setServos(prev => prev.map(s => {
          if (s.id === 12) {
            const newAngle = Math.max(s.min, Math.min(s.max, s.angle + gpState.armY * 4));
            queueServo(12, newAngle);
            return { ...s, angle: newAngle };
          }
          return s;
        }));
      }
      if (Math.abs(gpState.armX) > 0.1) {
        setServos(prev => prev.map(s => {
          if (s.id === 13) {
            const newAngle = Math.max(s.min, Math.min(s.max, s.angle + gpState.armX * 4));
            queueServo(13, newAngle);
            return { ...s, angle: newAngle };
          }
          return s;
        }));
      }
      if (gpState.rotPos) {
        setServos(prev => prev.map(s => {
          if (s.id === 14) {
            const newAngle = Math.min(s.max, s.angle + 3);
            queueServo(14, newAngle);
            return { ...s, angle: newAngle };
          }
          return s;
        }));
      }
      if (gpState.rotNeg) {
        setServos(prev => prev.map(s => {
          if (s.id === 14) {
            const newAngle = Math.max(s.min, s.angle - 3);
            queueServo(14, newAngle);
            return { ...s, angle: newAngle };
          }
          return s;
        }));
      }
      if (gpState.gripOpen) {
        setServos(prev => prev.map(s => {
          if (s.id === 15) {
            const newAngle = Math.min(s.max, s.angle + 3);
            queueServo(15, newAngle);
            return { ...s, angle: newAngle };
          }
          return s;
        }));
      }
      if (gpState.gripClose) {
        setServos(prev => prev.map(s => {
          if (s.id === 15) {
            const newAngle = Math.max(s.min, s.angle - 3);
            queueServo(15, newAngle);
            return { ...s, angle: newAngle };
          }
          return s;
        }));
      }
    }, []),
  });

  // ─── Emergency ───────────────────────────────────────────────────────────────
  const triggerEmergency = useCallback(() => {
    emergencyRef.current = true;
    throttleRef.current = 0;
    steerRef.current = 0;
    brakeRef.current = true;
    setEmergency(true);
    sendCommand({
      throttle: 0, steering: 0, brake: true, emergency: true, timestamp: Date.now()
    });
    setTimeout(() => {
      emergencyRef.current = false;
      brakeRef.current = false;
      setEmergency(false);
    }, 1500);
  }, [sendCommand]);

  // ─── Keyboard shortcut for emergency ─────────────────────────────────────────
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') triggerEmergency();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [triggerEmergency]);

  // ─── Simulated telemetry ─────────────────────────────────────────────────────
  useEffect(() => {
    if (connStatus !== 'connected') {
      const interval = setInterval(() => {
        setBattery(prev => Math.max(0, Math.min(100, prev + (Math.random() - 0.5) * 0.5)));
        setLatency(prev => Math.max(10, prev + Math.round((Math.random() - 0.5) * 5)));
      }, 2000);
      return () => clearInterval(interval);
    }
  }, [connStatus]);

  // ─── Helpers ──────────────────────────────────────────────────────────────────
  const getLatencyColor = (ms: number) => {
    if (ms < 50) return '#10b981';
    if (ms < 150) return '#f59e0b';
    return '#f43f5e';
  };

  const kThrottle = throttleRef.current;
  const kSteer = steerRef.current;

  const TABS: { key: TabKey; label: string; icon: string }[] = [
    { key: 'status',   label: 'Estado',  icon: '📡' },
    { key: 'keyboard', label: 'Teclado', icon: '⌨️' },
    { key: 'xbox',     label: 'Xbox',    icon: '🎮' },
  ];

  // ─── RENDER ───────────────────────────────────────────────────────────────────
  return (
    <div className="navi-root">

      {/* ══ TOP BAR ════════════════════════════════════════════════════════════ */}
      <header className="navi-header">
        <div className="navi-header-left">
          {/* Logo */}
          <div className="navi-logo">
            <div className="navi-logo-icon">🤖</div>
            <div className="navi-logo-text">
              <h1>NAVI</h1>
              <p>Robot Control Center</p>
            </div>
          </div>

          {/* Status pill */}
          <div className="navi-status-pill" data-status={wsStatus}>
            <div className={`navi-status-dot ${wsStatus === 'connecting' ? 'animate-pulse' : ''}`} />
            <span className="navi-hide-xs">
              {wsStatus === 'connected' ? 'ONLINE' : wsStatus === 'connecting' ? 'CONECTANDO' : 'OFFLINE'}
            </span>
          </div>
        </div>

        <div className="navi-header-right">
          {/* Latency */}
          <div className="navi-stat navi-hide-xs">
            <span className="navi-stat-label">Latencia</span>
            <span className="navi-stat-value" style={{ color: getLatencyColor(latency) }}>{latency}ms</span>
          </div>

          {/* Battery mini */}
          <div className="navi-battery-mini">
            <div className="navi-battery-bars">
              {[0,1,2,3,4].map(i => (
                <div key={i} className="navi-battery-bar" style={{
                  background: i < Math.round((battery / 100) * 5)
                    ? battery < 30 ? '#f43f5e' : battery < 60 ? '#f59e0b' : '#10b981'
                    : '#1e293b'
                }} />
              ))}
            </div>
            <span className="navi-battery-text" style={{
              color: battery < 30 ? '#f43f5e' : battery < 60 ? '#f59e0b' : '#10b981'
            }}>{battery.toFixed(0)}%</span>
          </div>

          {/* E-STOP */}
          <button
            onClick={triggerEmergency}
            className="navi-estop-btn"
            data-active={emergency}
          >
            {emergency ? '🚨 STOP!' : '⚠ E-STOP'}
          </button>

          {/* Sidebar toggle (desktop) */}
          <button
            onClick={() => setSidebarOpen(p => !p)}
            className="navi-sidebar-toggle"
            title={sidebarOpen ? 'Ocultar panel' : 'Mostrar panel'}
          >
            {sidebarOpen ? '◁' : '▷'}
          </button>
        </div>
      </header>

      {/* ══ MAIN LAYOUT ══════════════════════════════════════════════════════ */}
      <div className="navi-main">

        {/* ── VIDEO AREA ── */}
        <div className="navi-video-area" data-sidebar={sidebarOpen}>
          {/* Video feed */}
          <div className="navi-video-container">
            <VideoFeed streamUrl={streamUrl} />

            {/* Floating sidebar toggle on video (visible when sidebar closed) */}
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="navi-floating-open"
              >
                ≡
              </button>
            )}

            {/* Floating servo quick angles on video */}
            <div className="navi-floating-servos">
              {servos.map(s => (
                <div key={s.id} className="navi-floating-servo-chip">
                  <span className="navi-fsc-label">CH{s.id}</span>
                  <span className="navi-fsc-value">{Math.round(s.angle)}°</span>
                </div>
              ))}
            </div>
          </div>

          {/* ── DRIVE CONTROLS BAR ── */}
          <div className="navi-controls-bar">
            {/* Drive Joystick */}
            <Joystick
              label="Conducción"
              mode="omni"
              size={joystickSize}
              color="#00d4ff"
              onMove={handleDriveJoystick}
              externalX={kSteer}
              externalY={kThrottle}
            />

            {/* WASD visual */}
            <div className="navi-wasd-display navi-hide-sm">
              <div className="navi-wasd-label">Teclado</div>
              <div className="navi-wasd-grid">
                <div />
                <KeyDisplay label="W" active={throttleRef.current > 0} />
                <div />
                <KeyDisplay label="A" active={steerRef.current < 0} />
                <KeyDisplay label="S" active={throttleRef.current < 0} />
                <KeyDisplay label="D" active={steerRef.current > 0} />
              </div>
              <KeyDisplay label="SPACE" active={brakeRef.current} wide />
            </div>

            {/* Arm Joystick */}
            <Joystick
              label="Brazo"
              mode="omni"
              size={joystickSize}
              color="#8b5cf6"
              onMove={handleArmJoystick}
            />

            {/* Brake button */}
            <button
              onPointerDown={() => { brakeRef.current = true; }}
              onPointerUp={() => { brakeRef.current = false; }}
              onPointerLeave={() => { brakeRef.current = false; }}
              className="navi-brake-btn"
              data-active={brakeRef.current}
            >
              <span className="navi-brake-icon">🛑</span>
              <span className="navi-brake-text">FRENO</span>
            </button>
          </div>
        </div>

        {/* ── SIDEBAR (overlay on mobile, side panel on desktop) ── */}
        {/* Backdrop for mobile */}
        {sidebarOpen && (
          <div
            className="navi-sidebar-backdrop"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside
          className="navi-sidebar"
          data-open={sidebarOpen}
        >
          {/* Sidebar header with close button */}
          <div className="navi-sidebar-header">
            <span className="navi-sidebar-title">Panel de Control</span>
            <button
              onClick={() => setSidebarOpen(false)}
              className="navi-sidebar-close"
            >
              ✕
            </button>
          </div>

          {/* Tab bar */}
          <div className="navi-tab-bar">
            {TABS.map(tab => (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                className="navi-tab-btn"
                data-active={activeTab === tab.key}
              >
                <span className="navi-tab-icon">{tab.icon}</span>
                <span className="navi-tab-label">{tab.label}</span>
              </button>
            ))}
          </div>

          {/* Tab content */}
          <div className="navi-tab-content">

            {/* ── STATUS TAB (combined) ── */}
            {activeTab === 'status' && (
              <div className="navi-tab-scroll">
                {/* Connection */}
                <SectionTitle>Conexión</SectionTitle>
                <ConnectionPanel
                  status={wsStatus}
                  wsUrl={wsUrl}
                  streamUrl={streamUrl}
                  latency={latency}
                  onWsUrlChange={setWsUrl}
                  onStreamUrlChange={setStreamUrl}
                  onConnect={connect}
                  onDisconnect={disconnect}
                />

                {/* Battery */}
                <SectionTitle>Batería</SectionTitle>
                <BatteryIndicator level={battery} />

                {/* Combined Actuators (Motors + Servos) */}
                <SectionTitle>Actuadores</SectionTitle>
                <ActuatorsPanel
                  motors={motors}
                  servos={servos}
                  onServoChange={handleServoChange}
                />
              </div>
            )}

            {/* ── KEYBOARD TAB ── */}
            {activeTab === 'keyboard' && (
              <div className="navi-tab-scroll">
                <SectionTitle>Control por Teclado</SectionTitle>
                <div className="navi-info-box">
                  <ul>
                    <li>• <strong>WASD</strong> — Conducción básica</li>
                    <li>• <strong>Flechas ↑↓←→</strong> — Conducción alternativa</li>
                    <li>• <strong>SPACE</strong> — Freno</li>
                    <li>• <strong>ESC</strong> — Parada de emergencia</li>
                    <li>• <strong>Custom</strong> — Teclas configurables</li>
                  </ul>
                </div>
                <KeyBindingsPanel
                  bindings={keyBindings}
                  onChange={(b) => { setKeyBindings(b); }}
                />
              </div>
            )}

            {/* ── XBOX TAB ── */}
            {activeTab === 'xbox' && (
              <div className="navi-tab-scroll">
                <SectionTitle>Control Xbox Series S</SectionTitle>
                <div className="navi-info-box">
                  <ul>
                    <li>• <strong>Stick Izq.</strong> — Conducción robot</li>
                    <li>• <strong>Stick Der.</strong> — Brazo robótico</li>
                    <li>• <strong>LB/RB</strong> — Rotar pinza</li>
                    <li>• <strong>A/B</strong> — Abrir/cerrar pinza</li>
                    <li>• <strong>LT</strong> — Freno</li>
                    <li>• <strong>START</strong> — Emergencia</li>
                  </ul>
                </div>
                <XboxConfigPanel
                  bindings={xboxBindings}
                  onChange={(b) => { setXboxBindings(b); }}
                  connectedPads={connectedPads}
                />
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* ── EMERGENCY OVERLAY ─────────────────────────────────────────────────── */}
      {emergency && (
        <div className="navi-emergency-overlay">
          <div className="navi-emergency-card">
            <div className="navi-emergency-icon">🚨</div>
            <div className="navi-emergency-title">PARADA DE EMERGENCIA</div>
            <div className="navi-emergency-sub">Todos los motores detenidos</div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Small helper components ──────────────────────────────────────────────────
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="navi-section-title">
      <span>{children}</span>
      <div className="navi-section-line" />
    </div>
  );
}

interface KeyDisplayProps {
  label: string;
  active: boolean;
  wide?: boolean;
}
function KeyDisplay({ label, active, wide = false }: KeyDisplayProps) {
  return (
    <div
      className={`navi-key ${wide ? 'navi-key-wide' : ''}`}
      data-active={active}
    >
      {label}
    </div>
  );
}

// ─── Compact Battery (inline version for sidebar) ─────────────────────────────
function BatteryIndicator({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(100, level));
  let color = '#10b981';
  if (clamped < 30) color = '#f43f5e';
  else if (clamped < 60) color = '#f59e0b';
  const segments = 5;
  const filled = Math.round((clamped / 100) * segments);

  return (
    <div className="navi-battery-panel" style={{ borderColor: `${color}35` }}>
      <div className="navi-battery-row">
        <div className="navi-battery-icon-group">
          <div className="navi-battery-segments" style={{ borderColor: `${color}50`, background: `${color}10` }}>
            {Array.from({ length: segments }).map((_, i) => (
              <div key={i} className="navi-battery-segment"
                style={{
                  background: i < filled ? color : '#1e293b',
                  boxShadow: i < filled ? `0 0 3px ${color}60` : 'none',
                }} />
            ))}
          </div>
          <div className="navi-battery-nub" style={{ background: `${color}70` }} />
        </div>
        <div className="navi-battery-bar-track">
          <div className="navi-battery-bar-fill"
            style={{
              width: `${clamped}%`,
              background: `linear-gradient(90deg, ${color}80, ${color})`,
              boxShadow: `0 0 4px ${color}60`,
            }} />
        </div>
        <span className="navi-battery-percent" style={{ color }}>{clamped.toFixed(0)}%</span>
      </div>
      {clamped < 20 && (
        <div className="navi-battery-warning animate-pulse" style={{ color }}>⚠ BATERÍA BAJA</div>
      )}
    </div>
  );
}
