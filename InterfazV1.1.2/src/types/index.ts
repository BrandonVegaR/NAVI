// ─── Motor State ───────────────────────────────────────────────────────────
export interface MotorState {
  nombre: string;
  gpio_a: number;
  gpio_b: number;
  estado: 'ADELANTE' | 'ATRAS' | 'FRENADO' | 'PARADO';
  in_a: boolean;
  in_b: boolean;
}

// ─── Servo State ───────────────────────────────────────────────────────────
export interface ServoInfo {
  id: number;       // PCA9685 channel (11-15)
  name: string;
  min: number;
  max: number;
  angle: number;
  label: string;
}

// ─── WebSocket Command (Client → Server) ────────────────────────────────────
export interface RobotCommand {
  throttle: number;    // -1.0 to 1.0
  steering: number;    // -1.0 to 1.0
  brake: boolean;
  emergency: boolean;
  servos?: ServoCommand[];
  timestamp: number;
}

export interface ServoCommand {
  channel: number;
  angle: number;
}

// ─── Server Response (Server → Client) ──────────────────────────────────────
export interface ServerResponse {
  hardware: boolean;
  hardware_pca?: boolean;
  frenado: boolean;
  motores: {
    delantero: MotorState;
    trasero: MotorState;
    direccion: MotorState;
  };
  servos?: {
    [channel: string]: {
      angle: number;
      active: boolean;
      config: {
        name: string;
        label: string;
        min: number;
        max: number;
        default: number;
      };
    };
  };
  resultado: string;
  battery?: number;       // 0-100 or -1 if no sensor
  latency_ms?: number;
  timestamp_server: number;
  timestamp_client: number;
}

// ─── Key Bindings ───────────────────────────────────────────────────────────
export interface KeyBindings {
  forward: string;
  backward: string;
  left: string;
  right: string;
  brake: string;
  emergency: string;
}

export interface KeyBindingSet {
  wasd: KeyBindings;
  arrows: KeyBindings;
  custom: KeyBindings;
}

// ─── Xbox Controller ────────────────────────────────────────────────────────
export interface XboxBindings {
  throttleAxis: number;    // gamepad axis index
  steerAxis: number;
  brakeButton: number;     // gamepad button index
  emergencyButton: number;
  armAxis_X: number;       // for servo arm control
  armAxis_Y: number;
  servoRotButton: number;
  servoGripButton: number;
  servoGripNegButton: number;
  servoRotNegButton: number;
}

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';
