// ============================================================
//  NAVI Robot Control Center — App.tsx
//  Interfaz principal de control del robot BLONWINER 2in1
//
//  Arquitectura de control:
//    Teclado WASD / Flechas  → throttle/steering refs
//    Xbox (Gamepad API)      → throttle/steering + servos
//    Joystick virtual        → throttle/steering (touch/mouse)
//    Sliders sidebar         → servo individual directo
//
//  Flujo de datos:
//    Input (teclado/xbox/joystick) → refs → dispatchCommand (20Hz) → WebSocket → RPi5
// ============================================================

import React, { useState, useCallback, useRef, useEffect } from 'react';

// ─── Componentes UI ───────────────────────────────────────────
import { VideoFeed }        from './components/VideoFeed';
import { Joystick }         from './components/Joystick';
import { ActuatorsPanel }   from './components/ActuatorsPanel';
import { KeyBindingsPanel } from './components/KeyBindingsPanel';
import { XboxConfigPanel }  from './components/XboxConfigPanel';
import { ConnectionPanel }  from './components/ConnectionPanel';

// ─── Hooks ────────────────────────────────────────────────────
import { useWebSocket }                    from './hooks/useWebSocket';
import { useKeyboard, loadKeyBindings }    from './hooks/useKeyboard';
import { useGamepad,  loadXboxBindings }   from './hooks/useGamepad';

// ─── Tipos ────────────────────────────────────────────────────
import type {
  ServoInfo, ServerResponse, RobotCommand,
  KeyBindingSet, XboxBindings, ConnectionStatus,
} from './types';

// ============================================================
//  CONFIGURACIÓN INICIAL
// ============================================================

// Configuración de servos: id, nombre, rango de ángulo y posición inicial
const INITIAL_SERVOS: ServoInfo[] = [
  { id: 11, name: 'camera', label: 'Cámara',         min: 0, max: 126, angle: 90 },
  { id: 12, name: 'arm1',   label: 'Brazo Art. 1',   min: 0, max: 180, angle: 90 },
  { id: 13, name: 'arm2',   label: 'Brazo Art. 2',   min: 0, max: 180, angle: 90 },
  { id: 14, name: 'rot',    label: 'Rotación Pinza', min: 0, max: 180, angle: 90 },
  { id: 15, name: 'grip',   label: 'Abrir/Cerrar',   min: 0, max: 180, angle: 90 },
];

// Estado inicial de motores DC (se actualiza desde el backend via WebSocket)
const MOCK_MOTORS = {
  delantero: { nombre: 'Delantero (U2)', gpio_a: 26, gpio_b: 21, estado: 'PARADO' as const, in_a: false, in_b: false },
  trasero:   { nombre: 'Trasero (U3)',   gpio_a: 18, gpio_b: 27, estado: 'PARADO' as const, in_a: false, in_b: false },
  direccion: { nombre: 'Dirección (U4)', gpio_a: 4,  gpio_b: 17, estado: 'PARADO' as const, in_a: false, in_b: false },
};

// Tabs del sidebar
type TabKey = 'status' | 'keyboard' | 'xbox';

// Velocidad de movimiento de servos via Xbox (grados por tick a presión máxima)
// Tick = 50ms (20Hz). Presión máxima (1.0) = SERVO_RATE °/tick
// Ejemplo: SERVO_RATE=4 → presión total = 4°/50ms = 80°/s máximo
const SERVO_RATE = 100;

// ============================================================
//  COMPONENTE PRINCIPAL
// ============================================================

export function App() {

  // ─── Estado de UI ──────────────────────────────────────────
  const [wsUrl,      setWsUrl]      = useState('ws://192.168.0.15:8000/ws');
  const [streamUrl,  setStreamUrl]  = useState('http://192.168.0.15:8000/video');
  const [wsStatus,   setWsStatus]   = useState<ConnectionStatus>('disconnected');
  const [servos,     setServos]     = useState<ServoInfo[]>(INITIAL_SERVOS);
  const [motors,     setMotors]     = useState(MOCK_MOTORS);
  const [battery,    setBattery]    = useState(85);
  const [latency,    setLatency]    = useState(0);
  const [keyBindings,  setKeyBindings]  = useState<KeyBindingSet>(loadKeyBindings);
  const [xboxBindings, setXboxBindings] = useState<XboxBindings>(loadXboxBindings);
  const [emergency,    setEmergency]    = useState(false);
  const [activeTab,    setActiveTab]    = useState<TabKey>('status');
  const [sidebarOpen,  setSidebarOpen]  = useState(true);
  const [joystickSize, setJoystickSize] = useState(() => {
    if (typeof window === 'undefined') return 100;
    if (window.innerWidth < 400) return 70;
    if (window.innerWidth < 640) return 80;
    return 100;
  });

  // IDs de servos resaltados en la UI cuando están activos por Xbox
  const [activeServoIds, setActiveServoIds] = useState<number[]>([]);

  // Fuerza re-render periódico para refrescar indicadores de teclado (WASD)
  const [, forceRender] = useState(0);

  // ─── Refs de control (no causan re-render, actualizados en cada evento) ──────
  // Conducción
  const throttleRef   = useRef(0);      // -1.0 (atrás) a +1.0 (adelante)
  const steerRef      = useRef(0);      // -1.0 (izq)   a +1.0 (der)
  const brakeRef      = useRef(false);  // freno activo
  const emergencyRef  = useRef(false);  // emergencia activa

  // Xbox — gatillos para control de servos
  const ltRef      = useRef(0);      // LT: 0.0 → 1.0 (dirección negativa)
  const rtRef      = useRef(0);      // RT: 0.0 → 1.0 (dirección positiva)
  const camAxisRef = useRef(0);      // Stick der Y: cámara CH11

  // Xbox — botones de selección de servo (mantenidos = servo activo)
  const ch12Ref = useRef(false);  // A  → CH12 Brazo Art. 1
  const ch13Ref = useRef(false);  // X  → CH13 Brazo Art. 2
  const ch14Ref = useRef(false);  // Y  → CH14 Rotación Pinza
  const ch15Ref = useRef(false);  // B  → CH15 Abrir/Cerrar

  // WebSocket — control de frecuencia de envío
  const sendIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastCmdRef      = useRef<string>('');

  // Comandos de servo pendientes de envío en el próximo tick
  // Map<channel, angle> — se llena desde sliders, Xbox y joystick
  const pendingServosRef = useRef<Map<number, number>>(new Map());

  // ─── Efectos de inicialización ─────────────────────────────

  // Ajustar tamaño del joystick al redimensionar ventana
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 400) setJoystickSize(70);
      else if (window.innerWidth < 640) setJoystickSize(80);
      else setJoystickSize(100);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Cerrar sidebar automáticamente en pantallas pequeñas
  useEffect(() => {
    const onResize = () => {
      if (window.innerWidth < 768) setSidebarOpen(false);
    };
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Re-render cada 200ms para actualizar indicadores visuales de teclado (WASD)
  useEffect(() => {
    const iv = setInterval(() => forceRender(n => n + 1), 200);
    return () => clearInterval(iv);
  }, []);

  // ============================================================
  //  WEBSOCKET
  // ============================================================

  const {
    status: connStatus,
    latency: wsLatency,
    connect,
    disconnect,
    sendCommand,
  } = useWebSocket({
    url: wsUrl,

    // Procesar mensajes entrantes del backend
    onMessage: useCallback((data: ServerResponse) => {
      // Actualizar estado de motores DC
      if (data.motores) setMotors(data.motores as typeof MOCK_MOTORS);

      // Actualizar telemetría
      if (data.battery    !== undefined) setBattery(data.battery);
      if (data.latency_ms !== undefined) setLatency(data.latency_ms);

      // Sincronizar ángulos de servo confirmados por el backend
      // Evita que la UI diverga del estado real del hardware
      if (data.servos) {
        setServos(prev => prev.map(s => {
          const srv = data.servos![String(s.id)];
          return srv ? { ...s, angle: srv.angle } : s;
        }));
      }
    }, []),

    onStatusChange: useCallback((s: ConnectionStatus) => setWsStatus(s), []),
  });

  useEffect(() => { setLatency(wsLatency); }, [wsLatency]);

  // ============================================================
  //  DISPATCH COMMAND — Loop de 20Hz
  //
  //  Se ejecuta cada 50ms vía setInterval.
  //  Responsabilidades:
  //    1. Aplicar movimiento continuo de servos (Xbox gatillos + stick cámara)
  //    2. Empaquetar comando con throttle/steering/brake + servos pendientes
  //    3. Enviar por WebSocket solo si algo cambió (evita tráfico innecesario)
  // ============================================================

  const dispatchCommand = useCallback(() => {

    // ── 1. Movimiento continuo de servos via Xbox ─────────────
    // Los gatillos LT/RT controlan velocidad proporcional de servos activos.
    // Se aplica en cada tick mientras el gatillo esté presionado.

    const lt = ltRef.current > 0.05 ? ltRef.current : 0;  // umbral ruido
    const rt = rtRef.current > 0.05 ? rtRef.current : 0;
    const delta = (rt - lt) * SERVO_RATE;  // positivo = RT, negativo = LT

    // CH11 Cámara — stick derecho eje Y (invertido: arriba = ángulo mayor)
    const camDelta = camAxisRef.current * (SERVO_RATE * 0.2);

    if (Math.abs(delta) > 0.001 || Math.abs(camDelta) > 0.001) {
      setServos(prev => prev.map(s => {
        // CH11 — stick derecho controla la cámara independientemente
        if (s.id === 11 && Math.abs(camDelta) > 0.001) {
          const a = Math.max(s.min, Math.min(s.max, s.angle + camDelta));
          pendingServosRef.current.set(11, a);
          return { ...s, angle: a };
        }
        // CH12-15 — se mueven solo si su botón está presionado (mantenido)
        if (Math.abs(delta) > 0.001) {
          if (s.id === 12 && ch12Ref.current) {
            const a = Math.max(s.min, Math.min(s.max, s.angle + (delta * 0.4)));
            pendingServosRef.current.set(12, a);
            return { ...s, angle: a };
          }
          if (s.id === 13 && ch13Ref.current) {
            const a = Math.max(s.min, Math.min(s.max, s.angle + (delta * 0.4)));
            pendingServosRef.current.set(13, a);
            return { ...s, angle: a };
          }
          if (s.id === 14 && ch14Ref.current) {
            const a = Math.max(s.min, Math.min(s.max, s.angle + delta));
            pendingServosRef.current.set(14, a);
            return { ...s, angle: a };
          }
          if (s.id === 15 && ch15Ref.current) {
            const a = Math.max(s.min, Math.min(s.max, s.angle + delta));
            pendingServosRef.current.set(15, a);
            return { ...s, angle: a };
          }
        }
        return s;
      }));
    }

    // ── 2. Empaquetar comando WebSocket ───────────────────────
    // Incluye movimiento DC + servos pendientes (de sliders o Xbox)
    const servoEntries = Array.from(pendingServosRef.current.entries());
    const servoPayload = servoEntries.length > 0
      ? servoEntries.map(([ch, ang]) => ({ channel: ch, angle: ang }))
      : undefined;

    const cmd: RobotCommand = {
      throttle:  throttleRef.current,
      steering:  steerRef.current,
      brake:     brakeRef.current,
      emergency: emergencyRef.current,
      servos:    servoPayload,
      timestamp: Date.now(),
    };

    // ── 3. Enviar solo si cambió algo ─────────────────────────
    // El timestamp se excluye del diff para no enviar en cada tick sin cambios
    const { timestamp: _ts, ...cmdForDiff } = cmd;
    const cmdStr = JSON.stringify(cmdForDiff);
    if (cmdStr !== lastCmdRef.current || servoPayload) {
      lastCmdRef.current = cmdStr;
      sendCommand(cmd);
      if (servoPayload) pendingServosRef.current.clear();
    }
  }, [sendCommand]);

  // Iniciar loop de 20Hz al montar, limpiar al desmontar
  useEffect(() => {
    sendIntervalRef.current = setInterval(dispatchCommand, 50);
    return () => {
      if (sendIntervalRef.current) clearInterval(sendIntervalRef.current);
    };
  }, [dispatchCommand]);

  // ============================================================
  //  HANDLERS DE INPUT
  // ============================================================

  // ── Joystick virtual de conducción ────────────────────────
  // x = steering (-1 izq, +1 der) | y = throttle (-1 atrás, +1 adelante)
  const handleDriveJoystick = useCallback((x: number, y: number) => {
    throttleRef.current = y;
    steerRef.current    = x;
  }, []);

  // ── Sliders de servo en sidebar ───────────────────────────
  // Actualiza el estado visual y encola el comando para el próximo tick
  const handleServoChange = useCallback((id: number, angle: number) => {
    setServos(prev => prev.map(s => s.id === id ? { ...s, angle } : s));
    pendingServosRef.current.set(id, angle);
  }, []);

  // ── Teclado WASD / Flechas ────────────────────────────────
  useKeyboard({
    bindings: keyBindings,
    enabled:  true,
    onStateChange: useCallback((state) => {
      throttleRef.current = state.forward ? 1 : state.backward ? -1 : 0;
      steerRef.current    = state.right   ? 1 : state.left     ? -1 : 0;
      brakeRef.current    = state.brake;
      if (state.emergency && !emergencyRef.current) triggerEmergency();
    }, []),
  });

  // ── Xbox Series S (Gamepad API) ───────────────────────────
  //
  //  Mapeado de controles:
  //    Stick izq Y  → throttle (adelante/atrás)
  //    Stick izq X  → steering (izquierda/derecha)
  //    LB           → freno
  //    START        → emergencia
  //    Stick der Y  → CH11 cámara (continuo, proporcional)
  //    A (mantener) → activa CH12 | LT/RT controlan velocidad
  //    X (mantener) → activa CH13 | LT/RT controlan velocidad
  //    Y (mantener) → activa CH14 | LT/RT controlan velocidad
  //    B (mantener) → activa CH15 | LT/RT controlan velocidad
  //    LT           → mover servo(s) activo(s) en dirección negativa
  //    RT           → mover servo(s) activo(s) en dirección positiva
  //    A+B          → mueve CH12 y CH15 simultáneamente
  //
  //  NOTA: El movimiento real de servos ocurre en dispatchCommand (20Hz),
  //  no aquí. Aquí solo se actualizan los refs.

  const { connectedPads } = useGamepad({
    enabled: true,
    onStateChange: useCallback((gp) => {
      if (!gp.connected) return;

      // Conducción
      throttleRef.current = gp.throttle;
      steerRef.current    = gp.steering;
      brakeRef.current    = gp.brake;
      if (gp.emergency) triggerEmergency();

      // Guardar valores de gatillos y cámara para dispatchCommand
      ltRef.current      = gp.ltValue;
      rtRef.current      = gp.rtValue;
      camAxisRef.current = gp.camAxis;

      // Guardar estado de botones de selección de servo
      ch12Ref.current = gp.ch12;
      ch13Ref.current = gp.ch13;
      ch14Ref.current = gp.ch14;
      ch15Ref.current = gp.ch15;

      // Actualizar resaltado visual de servos activos en la UI
      const active: number[] = [];
      if (gp.ch12) active.push(12);
      if (gp.ch13) active.push(13);
      if (gp.ch14) active.push(14);
      if (gp.ch15) active.push(15);
      setActiveServoIds(active);
    }, []),
  });

  // ============================================================
  //  PARADA DE EMERGENCIA
  //
  //  Detiene inmediatamente motores y servos.
  //  Se activa por: botón E-STOP, tecla ESC, o botón START de Xbox.
  //  Se desactiva automáticamente tras 1.5s.
  // ============================================================

  const triggerEmergency = useCallback(() => {
    emergencyRef.current = true;
    throttleRef.current  = 0;
    steerRef.current     = 0;
    brakeRef.current     = true;
    setEmergency(true);

    // Envío inmediato de emergencia (sin esperar el tick de 20Hz)
    sendCommand({
      throttle: 0, steering: 0,
      brake: true, emergency: true,
      timestamp: Date.now(),
    });

    setTimeout(() => {
      emergencyRef.current = false;
      brakeRef.current     = false;
      setEmergency(false);
    }, 1500);
  }, [sendCommand]);

  // Atajo de teclado global: ESC → emergencia
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') triggerEmergency();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [triggerEmergency]);

  // ── Telemetría simulada (solo cuando no hay conexión) ─────
  useEffect(() => {
    if (connStatus !== 'connected') {
      const iv = setInterval(() => {
        setBattery(p => Math.max(0, Math.min(100, p + (Math.random() - 0.5) * 0.5)));
        setLatency(p => Math.max(10, p + Math.round((Math.random() - 0.5) * 5)));
      }, 2000);
      return () => clearInterval(iv);
    }
  }, [connStatus]);

  // ─── Helpers de UI ─────────────────────────────────────────
  const getLatencyColor = (ms: number) =>
    ms < 50 ? '#10b981' : ms < 150 ? '#f59e0b' : '#f43f5e';

  const kThrottle = throttleRef.current;
  const kSteer    = steerRef.current;

  const TABS: { key: TabKey; label: string; icon: string }[] = [
    { key: 'status',   label: 'Estado',  icon: '📡' },
    { key: 'keyboard', label: 'Teclado', icon: '⌨️' },
    { key: 'xbox',     label: 'Xbox',    icon: '🎮' },
  ];

  // ============================================================
  //  RENDER
  // ============================================================

  return (
    <div className="navi-root">

      {/* ══ HEADER ═══════════════════════════════════════════════ */}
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

          {/* Estado de conexión WebSocket */}
          <div className="navi-status-pill" data-status={wsStatus}>
            <div className={`navi-status-dot ${wsStatus === 'connecting' ? 'animate-pulse' : ''}`} />
            <span className="navi-hide-xs">
              {wsStatus === 'connected' ? 'ONLINE'
                : wsStatus === 'connecting' ? 'CONECTANDO'
                : 'OFFLINE'}
            </span>
          </div>
        </div>

        <div className="navi-header-right">
          {/* Latencia WebSocket */}
          <div className="navi-stat navi-hide-xs">
            <span className="navi-stat-label">Latencia</span>
            <span className="navi-stat-value" style={{ color: getLatencyColor(latency) }}>
              {latency}ms
            </span>
          </div>

          {/* Indicador de batería compacto */}
          <div className="navi-battery-mini">
            <div className="navi-battery-bars">
              {[0,1,2,3,4].map(i => (
                <div key={i} className="navi-battery-bar" style={{
                  background: i < Math.round((battery / 100) * 5)
                    ? battery < 30 ? '#f43f5e' : battery < 60 ? '#f59e0b' : '#10b981'
                    : '#1e293b',
                }} />
              ))}
            </div>
            <span className="navi-battery-text" style={{
              color: battery < 30 ? '#f43f5e' : battery < 60 ? '#f59e0b' : '#10b981',
            }}>
              {battery.toFixed(0)}%
            </span>
          </div>

          {/* Botón de parada de emergencia */}
          <button
            onClick={triggerEmergency}
            className="navi-estop-btn"
            data-active={emergency}
          >
            {emergency ? '🚨 STOP!' : '⚠ E-STOP'}
          </button>

          {/* Toggle del sidebar */}
          <button
            onClick={() => setSidebarOpen(p => !p)}
            className="navi-sidebar-toggle"
            title={sidebarOpen ? 'Ocultar panel' : 'Mostrar panel'}
          >
            {sidebarOpen ? '◁' : '▷'}
          </button>
        </div>
      </header>

      {/* ══ LAYOUT PRINCIPAL ══════════════════════════════════════ */}
      <div className="navi-main">

        {/* ── ÁREA DE VIDEO ── */}
        <div className="navi-video-area" data-sidebar={sidebarOpen}>

          {/* Feed de video MJPEG */}
          <div className="navi-video-container">
            <VideoFeed streamUrl={streamUrl} />

            {/* Botón flotante para abrir sidebar cuando está cerrado */}
            {!sidebarOpen && (
              <button
                onClick={() => setSidebarOpen(true)}
                className="navi-floating-open"
              >
                ≡
              </button>
            )}

            {/* Chips flotantes con ángulos actuales de cada servo */}
            <div className="navi-floating-servos">
              {servos.map(s => (
                <div key={s.id} className="navi-floating-servo-chip">
                  <span className="navi-fsc-label">CH{s.id}</span>
                  <span className="navi-fsc-value">{Math.round(s.angle)}°</span>
                </div>
              ))}
            </div>
          </div>

          {/* ── BARRA DE CONTROLES (bajo el video) ── */}
          <div className="navi-controls-bar">

            {/* Joystick virtual de conducción */}
            <Joystick
              label="Conducción"
              mode="omni"
              size={joystickSize}
              color="#00d4ff"
              onMove={handleDriveJoystick}
              externalX={kSteer}     // refleja entrada de teclado/Xbox
              externalY={kThrottle}
            />

            {/* Indicador visual de teclas WASD activas */}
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

            {/* Botón de freno táctil */}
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

        {/* ── SIDEBAR ── */}

        {/* Backdrop oscuro para cerrar sidebar en mobile */}
        {sidebarOpen && (
          <div
            className="navi-sidebar-backdrop"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        <aside className="navi-sidebar" data-open={sidebarOpen}>

          {/* Cabecera del sidebar */}
          <div className="navi-sidebar-header">
            <span className="navi-sidebar-title">Panel de Control</span>
            <button onClick={() => setSidebarOpen(false)} className="navi-sidebar-close">
              ✕
            </button>
          </div>

          {/* Tabs de navegación */}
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

          {/* Contenido de tabs */}
          <div className="navi-tab-content">

            {/* ── TAB: ESTADO ── */}
            {activeTab === 'status' && (
              <div className="navi-tab-scroll">
                {/* Conexión WebSocket + URL de video */}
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

                {/* Nivel de batería */}
                <SectionTitle>Batería</SectionTitle>
                <BatteryIndicator level={battery} />

                {/* Motores DC + Servos con sliders */}
                {/* activeServoIds resalta los servos controlados por Xbox */}
                <SectionTitle>Actuadores</SectionTitle>
                <ActuatorsPanel
                  motors={motors}
                  servos={servos}
                  onServoChange={handleServoChange}
                  activeServoIds={activeServoIds}
                />
              </div>
            )}

            {/* ── TAB: TECLADO ── */}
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
                  onChange={setKeyBindings}
                />
              </div>
            )}

            {/* ── TAB: XBOX ── */}
            {activeTab === 'xbox' && (
              <div className="navi-tab-scroll">
                <SectionTitle>Control Xbox Series S</SectionTitle>
                <div className="navi-info-box">
                  <ul>
                    <li>• <strong>Stick Izq.</strong> — Conducción robot</li>
                    <li>• <strong>Stick Der. Y</strong> — Cámara CH11</li>
                    <li>• <strong>A / X / Y / B</strong> — Seleccionar servo</li>
                    <li>• <strong>LT</strong> — Mover servo (−)</li>
                    <li>• <strong>RT</strong> — Mover servo (+)</li>
                    <li>• <strong>LB</strong> — Freno</li>
                    <li>• <strong>START</strong> — Emergencia</li>
                  </ul>
                </div>
                <XboxConfigPanel
                  bindings={xboxBindings}
                  onChange={setXboxBindings}
                  connectedPads={connectedPads}
                />
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* ── OVERLAY DE EMERGENCIA ── */}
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

// ============================================================
//  COMPONENTES AUXILIARES
// ============================================================

// ── Título de sección en el sidebar ──────────────────────────
function SectionTitle({ children }: { children: React.ReactNode }) {
  return (
    <div className="navi-section-title">
      <span>{children}</span>
      <div className="navi-section-line" />
    </div>
  );
}

// ── Indicador visual de tecla (WASD) ─────────────────────────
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

// ── Indicador de nivel de batería ─────────────────────────────
function BatteryIndicator({ level }: { level: number }) {
  const clamped = Math.max(0, Math.min(100, level));
  const color   = clamped < 30 ? '#f43f5e' : clamped < 60 ? '#f59e0b' : '#10b981';
  const segments = 5;
  const filled   = Math.round((clamped / 100) * segments);

  return (
    <div className="navi-battery-panel" style={{ borderColor: `${color}35` }}>
      <div className="navi-battery-row">
        <div className="navi-battery-icon-group">
          <div className="navi-battery-segments"
            style={{ borderColor: `${color}50`, background: `${color}10` }}>
            {Array.from({ length: segments }).map((_, i) => (
              <div key={i} className="navi-battery-segment" style={{
                background: i < filled ? color : '#1e293b',
                boxShadow:  i < filled ? `0 0 3px ${color}60` : 'none',
              }} />
            ))}
          </div>
          <div className="navi-battery-nub" style={{ background: `${color}70` }} />
        </div>
        <div className="navi-battery-bar-track">
          <div className="navi-battery-bar-fill" style={{
            width:      `${clamped}%`,
            background: `linear-gradient(90deg, ${color}80, ${color})`,
            boxShadow:  `0 0 4px ${color}60`,
          }} />
        </div>
        <span className="navi-battery-percent" style={{ color }}>
          {clamped.toFixed(0)}%
        </span>
      </div>
      {clamped < 20 && (
        <div className="navi-battery-warning animate-pulse" style={{ color }}>
          ⚠ BATERÍA BAJA
        </div>
      )}
    </div>
  );
}
