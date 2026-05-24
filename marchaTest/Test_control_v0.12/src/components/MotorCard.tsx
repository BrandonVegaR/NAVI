interface MotorInfo {
  nombre: string;
  gpio_a: number;
  gpio_b: number;
  estado: string;
  in_a?: boolean;
  in_b?: boolean;
}

interface MotorCardProps {
  motor: MotorInfo;
  icon: string;
  accentColor: string;
  role: string;
}

const ESTADO_CONFIG: Record<string, { color: string; bg: string; glow: string; label: string }> = {
  PARADO:   { color: '#64748b', bg: '#64748b15', glow: '', label: 'LIBRE' },
  ADELANTE: { color: '#22c55e', bg: '#22c55e15', glow: '0 0 8px #22c55e30', label: 'ADELANTE' },
  'ATRÁS':  { color: '#f59e0b', bg: '#f59e0b15', glow: '0 0 8px #f59e0b30', label: 'ATRÁS' },
  FRENADO:  { color: '#ef4444', bg: '#ef444415', glow: '0 0 12px #ef444430', label: 'FRENADO' },
};

export default function MotorCard({ motor, icon, accentColor, role }: MotorCardProps) {
  const cfg = ESTADO_CONFIG[motor.estado] ?? ESTADO_CONFIG.PARADO;
  const isActive = motor.estado !== 'PARADO';

  // Use in_a/in_b from backend if available, otherwise derive from state
  const inA = motor.in_a ?? (motor.estado === 'ADELANTE' || motor.estado === 'FRENADO');
  const inB = motor.in_b ?? (motor.estado === 'ATRÁS' || motor.estado === 'FRENADO');

  return (
    <div
      className="glass-panel p-2.5 flex flex-col gap-1.5 transition-all duration-300"
      style={{
        borderColor: isActive ? `${cfg.color}50` : undefined,
        boxShadow: cfg.glow,
      }}
    >
      {/* Header row */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="text-base">{icon}</span>
          <div>
            <div className="text-[11px] font-semibold text-slate-300">{motor.nombre}</div>
            <div className="text-[9px] text-slate-500">{role}</div>
          </div>
        </div>

        {/* Status badge */}
        <div className="flex items-center gap-1.5">
          <div
            className={`w-1.5 h-1.5 rounded-full ${isActive ? 'blink-active' : ''}`}
            style={{ background: cfg.color }}
          />
          <span
            className="text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full"
            style={{ color: cfg.color, background: cfg.bg }}
          >
            {cfg.label}
          </span>
        </div>
      </div>

      {/* SA8302 Pin states row */}
      <div className="flex gap-1.5">
        <PinIndicator
          label={`IN-A`}
          gpioNum={motor.gpio_a}
          high={inA}
          color={accentColor}
        />
        <PinIndicator
          label={`IN-B`}
          gpioNum={motor.gpio_b}
          high={inB}
          color={accentColor}
        />
      </div>
    </div>
  );
}

function PinIndicator({
  label,
  gpioNum,
  high,
  color,
}: {
  label: string;
  gpioNum: number;
  high: boolean;
  color: string;
}) {
  return (
    <div className="flex-1 flex items-center justify-between bg-slate-900/60 rounded-lg px-2 py-1">
      <div className="flex flex-col">
        <span className="text-[9px] font-mono text-slate-500">{label}</span>
        <span className="text-[8px] font-mono text-slate-600">GPIO{gpioNum}</span>
      </div>
      <div className="flex items-center gap-1">
        <div
          className="w-1.5 h-1.5 rounded-full transition-all duration-150"
          style={{
            background: high ? color : '#334155',
            boxShadow: high ? `0 0 6px ${color}60` : 'none',
          }}
        />
        <span
          className="text-[10px] font-bold font-mono"
          style={{ color: high ? color : '#475569' }}
        >
          {high ? 'HIGH' : 'LOW'}
        </span>
      </div>
    </div>
  );
}
