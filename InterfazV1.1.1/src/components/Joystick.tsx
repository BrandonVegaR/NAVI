import React, { useRef, useCallback, useEffect, useState } from 'react';

interface JoystickProps {
  label: string;
  mode: 'omni' | 'vertical' | 'horizontal';
  onMove: (x: number, y: number) => void;
  externalX?: number;
  externalY?: number;
  size?: number;
  color?: string;
  className?: string;
}

const DEADZONE = 0.08;

function applyDeadzone(v: number) {
  return Math.abs(v) < DEADZONE ? 0 : v;
}

export const Joystick: React.FC<JoystickProps> = ({
  label, mode, onMove, externalX, externalY, size: propSize, color = '#00d4ff', className = ''
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: 0, y: 0 });
  const isDragging = useRef(false);
  const activePointerId = useRef<number | null>(null);

  // Responsive size: use prop size, but allow it to shrink
  const size = propSize ?? 100;
  const radius = size / 2;
  const thumbRadius = size * 0.2;

  const computePos = useCallback((clientX: number, clientY: number) => {
    const el = containerRef.current;
    if (!el) return { x: 0, y: 0 };
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;

    let dx = (clientX - cx) / radius;
    let dy = (clientY - cy) / radius;

    if (mode === 'vertical') dx = 0;
    if (mode === 'horizontal') dy = 0;

    const dist = Math.sqrt(dx * dx + dy * dy);
    if (dist > 1) {
      dx /= dist;
      dy /= dist;
    }

    return { x: applyDeadzone(dx), y: applyDeadzone(dy) };
  }, [radius, mode]);

  const handleStart = useCallback((clientX: number, clientY: number, pointerId: number) => {
    isDragging.current = true;
    activePointerId.current = pointerId;
    const p = computePos(clientX, clientY);
    setPos(p);
    onMove(p.x, -p.y);
  }, [computePos, onMove]);

  const handleMove = useCallback((clientX: number, clientY: number, pointerId: number) => {
    if (!isDragging.current || activePointerId.current !== pointerId) return;
    const p = computePos(clientX, clientY);
    setPos(p);
    onMove(p.x, -p.y);
  }, [computePos, onMove]);

  const handleEnd = useCallback((pointerId: number) => {
    if (activePointerId.current !== pointerId) return;
    isDragging.current = false;
    activePointerId.current = null;
    setPos({ x: 0, y: 0 });
    onMove(0, 0);
  }, [onMove]);

  useEffect(() => {
    if (externalX !== undefined && externalY !== undefined) {
      let x = mode === 'horizontal' ? externalX : (mode === 'omni' ? externalX : 0);
      let y = mode === 'vertical' ? -externalY : (mode === 'omni' ? -externalY : 0);
      if (mode === 'vertical') { x = 0; y = -externalY; }
      if (mode === 'horizontal') { x = externalX; y = 0; }
      const clamp = (v: number) => Math.max(-1, Math.min(1, v));
      setPos({ x: clamp(x), y: clamp(y) });
    }
  }, [externalX, externalY, mode]);

  const thumbX = pos.x * radius * 0.65;
  const thumbY = pos.y * radius * 0.65;
  const isActive = Math.abs(pos.x) > 0.05 || Math.abs(pos.y) > 0.05;

  return (
    <div className={`flex flex-col items-center gap-1 shrink-0 ${className}`}>
      <span style={{ fontSize: '9px', color: '#64748b', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
        {label}
      </span>
      <div
        ref={containerRef}
        style={{ width: size, height: size, touchAction: 'none', userSelect: 'none' }}
        className="relative rounded-full cursor-pointer select-none"
        onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); handleStart(e.clientX, e.clientY, e.pointerId); }}
        onPointerMove={e => handleMove(e.clientX, e.clientY, e.pointerId)}
        onPointerUp={e => handleEnd(e.pointerId)}
        onPointerCancel={e => handleEnd(e.pointerId)}
      >
        <svg width={size} height={size} className="absolute inset-0">
          <defs>
            <radialGradient id={`jg-${label.replace(/\s/g, '')}`} cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#1e293b" />
              <stop offset="100%" stopColor="#0f172a" />
            </radialGradient>
          </defs>
          {/* Outer ring */}
          <circle cx={radius} cy={radius} r={radius - 2}
            fill={`url(#jg-${label.replace(/\s/g, '')})`}
            stroke={isActive ? color : '#334155'}
            strokeWidth={isActive ? 2 : 1.5}
            style={{ filter: isActive ? `drop-shadow(0 0 6px ${color}60)` : 'none', transition: 'all 0.15s' }}
          />
          {/* Guide lines */}
          {mode !== 'horizontal' && (
            <line x1={radius} y1={radius * 0.25} x2={radius} y2={radius * 1.75}
              stroke="#334155" strokeWidth={1} strokeDasharray="3,3" />
          )}
          {mode !== 'vertical' && (
            <line x1={radius * 0.25} y1={radius} x2={radius * 1.75} y2={radius}
              stroke="#334155" strokeWidth={1} strokeDasharray="3,3" />
          )}
          {/* Center dot */}
          <circle cx={radius} cy={radius} r={2.5} fill="#475569" />
          {/* Thumb */}
          <circle
            cx={radius + thumbX}
            cy={radius + thumbY}
            r={thumbRadius}
            fill={isActive ? color : '#334155'}
            stroke={isActive ? `${color}80` : '#475569'}
            strokeWidth={1.5}
            style={{
              filter: isActive ? `drop-shadow(0 0 6px ${color})` : 'none',
              transition: isDragging.current ? 'none' : 'all 0.15s ease-out',
            }}
          />
        </svg>
      </div>
      <div style={{ display: 'flex', gap: '6px', fontSize: '9px', fontFamily: 'ui-monospace, monospace' }}>
        <span style={{ color: '#475569' }}>X:<span style={{ color, fontWeight: 700 }}>{pos.x.toFixed(1)}</span></span>
        {mode !== 'horizontal' && (
          <span style={{ color: '#475569' }}>Y:<span style={{ color, fontWeight: 700 }}>{(-pos.y).toFixed(1)}</span></span>
        )}
      </div>
    </div>
  );
};
