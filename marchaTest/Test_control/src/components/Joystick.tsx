import { useRef, useCallback, useEffect, useState } from 'react';

interface JoystickProps {
  axis: 'vertical' | 'horizontal';
  label: string;
  sublabel: string;
  value: number;
  onChange: (value: number) => void;
  color?: string;
  disabled?: boolean;
}

export default function Joystick({
  axis,
  label,
  sublabel,
  value,
  onChange,
  color = '#3b82f6',
  disabled = false,
}: JoystickProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const isDragging = useRef(false);
  const [active, setActive] = useState(false);

  const TRACK_SIZE = 200;
  const KNOB_SIZE = 56;
  const MAX_TRAVEL = (TRACK_SIZE - KNOB_SIZE) / 2;

  const computeValue = useCallback(
    (clientX: number, clientY: number) => {
      const el = containerRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();

      let ratio: number;
      if (axis === 'vertical') {
        const centerY = rect.top + rect.height / 2;
        ratio = -(clientY - centerY) / MAX_TRAVEL;
      } else {
        const centerX = rect.left + rect.width / 2;
        ratio = (clientX - centerX) / MAX_TRAVEL;
      }
      return Math.max(-1, Math.min(1, ratio));
    },
    [axis, MAX_TRAVEL]
  );

  const handleStart = useCallback(
    (e: React.PointerEvent) => {
      if (disabled) return;
      e.preventDefault();
      isDragging.current = true;
      setActive(true);
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
      const v = computeValue(e.clientX, e.clientY);
      onChange(v);
    },
    [computeValue, onChange, disabled]
  );

  const handleMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDragging.current) return;
      e.preventDefault();
      const v = computeValue(e.clientX, e.clientY);
      onChange(v);
    },
    [computeValue, onChange]
  );

  const handleEnd = useCallback(
    (e: React.PointerEvent) => {
      if (!isDragging.current) return;
      isDragging.current = false;
      setActive(false);
      (e.target as HTMLElement).releasePointerCapture(e.pointerId);
      onChange(0);
    },
    [onChange]
  );

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      isDragging.current = false;
    };
  }, []);

  // Knob position
  const offset = value * MAX_TRAVEL;
  const knobStyle =
    axis === 'vertical'
      ? { transform: `translateX(-50%) translateY(${-offset}px)`, left: '50%', top: '50%', marginTop: -KNOB_SIZE / 2 }
      : { transform: `translateY(-50%) translateX(${offset}px)`, top: '50%', left: '50%', marginLeft: -KNOB_SIZE / 2 };

  const displayValue = Math.round(value * 100);
  const absValue = Math.abs(displayValue);

  // Direction label
  let dirLabel = '';
  if (axis === 'vertical') {
    if (value > 0.15) dirLabel = 'ADELANTE';
    else if (value < -0.15) dirLabel = 'ATRÁS';
    else dirLabel = 'NEUTRO';
  } else {
    if (value > 0.15) dirLabel = 'DERECHA';
    else if (value < -0.15) dirLabel = 'IZQUIERDA';
    else dirLabel = 'CENTRO';
  }

  // Track fill
  const fillPercent = Math.abs(value) * 100;

  return (
    <div className="flex flex-col items-center gap-2">
      {/* Label */}
      <div className="text-center">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-400">
          {label}
        </div>
        <div className="text-[10px] text-slate-500">{sublabel}</div>
      </div>

      {/* Track container */}
      <div
        ref={containerRef}
        className={`relative rounded-2xl transition-shadow duration-200 ${
          disabled ? 'opacity-40 cursor-not-allowed' : 'cursor-grab active:cursor-grabbing'
        }`}
        style={{
          width: axis === 'vertical' ? 80 : TRACK_SIZE,
          height: axis === 'vertical' ? TRACK_SIZE : 80,
          background: 'linear-gradient(145deg, #1e293b, #0f172a)',
          border: `2px solid ${active ? color : '#334155'}`,
          boxShadow: active ? `0 0 20px ${color}40` : 'inset 0 2px 8px rgba(0,0,0,0.5)',
        }}
        onPointerDown={handleStart}
        onPointerMove={handleMove}
        onPointerUp={handleEnd}
        onPointerCancel={handleEnd}
      >
        {/* Center line */}
        {axis === 'vertical' ? (
          <div className="absolute left-1/2 top-4 bottom-4 w-[2px] -translate-x-1/2 bg-slate-700 rounded-full" />
        ) : (
          <div className="absolute top-1/2 left-4 right-4 h-[2px] -translate-y-1/2 bg-slate-700 rounded-full" />
        )}

        {/* Fill bar */}
        {axis === 'vertical' ? (
          <div
            className="absolute left-1/2 w-[6px] -translate-x-1/2 rounded-full transition-all duration-75"
            style={{
              background: color,
              opacity: 0.5,
              bottom: value >= 0 ? '50%' : undefined,
              top: value < 0 ? '50%' : undefined,
              height: `${fillPercent / 2}%`,
            }}
          />
        ) : (
          <div
            className="absolute top-1/2 h-[6px] -translate-y-1/2 rounded-full transition-all duration-75"
            style={{
              background: color,
              opacity: 0.5,
              right: value >= 0 ? undefined : '50%',
              left: value >= 0 ? '50%' : undefined,
              width: `${fillPercent / 2}%`,
            }}
          />
        )}

        {/* Deadzone indicator */}
        <div
          className="absolute rounded-full opacity-30"
          style={{
            background: '#475569',
            ...(axis === 'vertical'
              ? {
                  left: '50%',
                  top: '50%',
                  width: 20,
                  height: TRACK_SIZE * 0.15,
                  transform: 'translate(-50%, -50%)',
                }
              : {
                  left: '50%',
                  top: '50%',
                  width: TRACK_SIZE * 0.15,
                  height: 20,
                  transform: 'translate(-50%, -50%)',
                }),
          }}
        />

        {/* Knob */}
        <div
          className="absolute rounded-full z-10 flex items-center justify-center"
          style={{
            width: KNOB_SIZE,
            height: KNOB_SIZE,
            background: `radial-gradient(circle at 35% 35%, ${color}, ${color}99)`,
            boxShadow: active
              ? `0 0 24px ${color}80, inset 0 1px 2px rgba(255,255,255,0.2)`
              : `0 4px 12px rgba(0,0,0,0.5), inset 0 1px 2px rgba(255,255,255,0.15)`,
            transition: isDragging.current ? 'none' : 'all 0.2s ease-out',
            ...knobStyle,
          }}
        >
          <span className="text-white font-bold text-sm drop-shadow-lg">
            {absValue}
          </span>
        </div>
      </div>

      {/* Direction indicator */}
      <div
        className="text-xs font-bold px-3 py-1 rounded-full"
        style={{
          background: Math.abs(value) > 0.15 ? `${color}25` : '#1e293b',
          color: Math.abs(value) > 0.15 ? color : '#64748b',
          border: `1px solid ${Math.abs(value) > 0.15 ? `${color}50` : '#334155'}`,
        }}
      >
        {dirLabel}
      </div>
    </div>
  );
}
