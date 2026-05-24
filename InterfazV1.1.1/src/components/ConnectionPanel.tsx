import React, { useState } from 'react';
import type { ConnectionStatus } from '../types';

interface ConnectionPanelProps {
  status:            ConnectionStatus;
  wsUrl:             string;
  streamUrl:         string;
  latency:           number;
  onWsUrlChange:     (url: string) => void;
  onStreamUrlChange: (url: string) => void;
  onConnect:         () => void;
  onDisconnect:      () => void;
}

const STATUS_CONFIG: Record<ConnectionStatus, { color: string; label: string; pulse: boolean }> = {
  connected:    { color: '#10b981', label: 'CONECTADO',    pulse: false },
  connecting:   { color: '#f59e0b', label: 'CONECTANDO...', pulse: true  },
  disconnected: { color: '#475569', label: 'DESCONECTADO', pulse: false },
  error:        { color: '#f43f5e', label: 'ERROR',        pulse: true  },
};

/** Derives the video stream URL from a WS URL, appending /video */
function deriveVideoUrl(wsUrl: string): string {
  try {
    const httpBase = wsUrl
      .replace(/^ws:\/\//,  'http://')
      .replace(/^wss:\/\//, 'https://')
      .replace(/\/ws$/, '');
    return `${httpBase}/video`;
  } catch {
    return '';
  }
}

export const ConnectionPanel: React.FC<ConnectionPanelProps> = ({
  status, wsUrl, streamUrl, latency,
  onWsUrlChange, onStreamUrlChange, onConnect, onDisconnect,
}) => {
  const [showStream, setShowStream] = useState(false);
  const cfg = STATUS_CONFIG[status];

  const getLatencyColor = (ms: number) => {
    if (ms < 50)  return '#10b981';
    if (ms < 150) return '#f59e0b';
    return '#f43f5e';
  };

  const autoFillVideoUrl = () => {
    onStreamUrlChange(deriveVideoUrl(wsUrl));
  };

  return (
    <div className="flex flex-col gap-2">

      {/* ── Status pill ── */}
      <div
        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border"
        style={{ borderColor: `${cfg.color}35`, background: `${cfg.color}08` }}
      >
        <div
          className={`w-2 h-2 rounded-full shrink-0 ${cfg.pulse ? 'animate-pulse' : ''}`}
          style={{ background: cfg.color, boxShadow: `0 0 6px ${cfg.color}` }}
        />
        <span style={{ fontSize: '10px', fontWeight: 900, letterSpacing: '0.5px', color: cfg.color }}>
          {cfg.label}
        </span>
        {status === 'connected' && (
          <span className="ml-auto font-mono font-bold" style={{ fontSize: '10px', color: getLatencyColor(latency) }}>
            {latency}ms
          </span>
        )}
      </div>

      {/* ── WebSocket URL ── */}
      <div className="flex flex-col gap-1">
        <label style={{ fontSize: '10px', color: '#64748b', fontWeight: 600 }}>
          WebSocket URL
        </label>
        <input
          type="text"
          value={wsUrl}
          onChange={e => onWsUrlChange(e.target.value)}
          placeholder="ws://192.168.x.x:8000/ws"
          className="w-full px-2 py-1.5 rounded border outline-none"
          style={{
            background: '#0f172a', color: '#e2e8f0', borderColor: '#334155',
            fontSize: '11px', fontFamily: 'ui-monospace, monospace',
          }}
        />
      </div>

      {/* ── Video stream URL (collapsible) ── */}
      <div className="flex items-center justify-between">
        <button
          onClick={() => setShowStream(p => !p)}
          style={{
            fontSize: '10px', color: '#64748b', textAlign: 'left',
            background: 'none', border: 'none', cursor: 'pointer', padding: 0,
          }}
        >
          {showStream ? '▼' : '▶'} Stream de Video
        </button>
        <button
          onClick={autoFillVideoUrl}
          title="Rellenar automáticamente desde la IP del WebSocket"
          style={{
            fontSize: '9px', color: '#00d4ff', background: '#00d4ff12',
            border: '1px solid #00d4ff30', borderRadius: 4, padding: '1px 6px', cursor: 'pointer',
          }}
        >
          Auto
        </button>
      </div>

      {showStream && (
        <div className="flex flex-col gap-1">
          <input
            type="text"
            value={streamUrl}
            onChange={e => onStreamUrlChange(e.target.value)}
            placeholder={`http://192.168.x.x:8000/video`}
            className="w-full px-2 py-1.5 rounded border outline-none"
            style={{
              background: '#0f172a', color: '#e2e8f0', borderColor: '#334155',
              fontSize: '11px', fontFamily: 'ui-monospace, monospace',
            }}
          />
          <p style={{ fontSize: '9px', color: '#475569' }}>
            El backend NAVI sirve MJPEG en <code style={{ color: '#00d4ff' }}>/video</code>
          </p>
        </div>
      )}

      {/* ── Connect / Disconnect buttons ── */}
      <div className="flex gap-2">
        <button
          onClick={onConnect}
          disabled={status === 'connected' || status === 'connecting'}
          className="flex-1 py-1.5 rounded font-bold transition-all active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed"
          style={{
            background: '#10b98118', color: '#10b981',
            border: '1px solid #10b98135', fontSize: '11px',
          }}
        >
          Conectar
        </button>
        <button
          onClick={onDisconnect}
          disabled={status === 'disconnected'}
          className="flex-1 py-1.5 rounded font-bold transition-all active:scale-95 disabled:opacity-35 disabled:cursor-not-allowed"
          style={{
            background: '#f43f5e18', color: '#f43f5e',
            border: '1px solid #f43f5e35', fontSize: '11px',
          }}
        >
          Desconectar
        </button>
      </div>

      {/* ── Hardware status badges (shown when connected) ── */}
      {status === 'connected' && (
        <div className="flex gap-1 flex-wrap">
          {[
            { label: 'GPIO', key: 'hardware' },
            { label: 'I2C',  key: 'hardware_i2c' },
            { label: 'CAM',  key: 'hardware_cam' },
          ].map(({ label }) => (
            <span
              key={label}
              style={{
                fontSize: '9px', padding: '1px 5px', borderRadius: 3,
                background: '#10b98118', color: '#10b981',
                border: '1px solid #10b98130', fontWeight: 700,
              }}
            >
              {label}
            </span>
          ))}
        </div>
      )}

      {/* ── Quick info tip ── */}
      <div style={{ fontSize: '9px', color: '#334155', lineHeight: 1.5 }}>
        Backend: <code style={{ color: '#00d4ff' }}>ws://&lt;ip&gt;:8000/ws</code><br/>
        Video: <code style={{ color: '#00d4ff' }}>http://&lt;ip&gt;:8000/video</code>
      </div>
    </div>
  );
};
