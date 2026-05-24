#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
═══════════════════════════════════════════════════════════════════════════════
  NAVI_Project — Backend Unificado
  Control de Motores DC (SA8302 vía GPIO) + Servomotores (PCA9685 vía I2C)
  + Video Streaming (picamera2)
  
  Raspberry Pi 5 · Debian Trixie · FastAPI + WebSocket
═══════════════════════════════════════════════════════════════════════════════

  Motores DC (SA8302 H-Bridge):
    - Delantero (U2):  GPIO26 (IN-A) / GPIO21 (IN-B)
    - Trasero   (U3):  GPIO18 (IN-A) / GPIO27 (IN-B)
    - Dirección (U4):  GPIO04 (IN-A) / GPIO17 (IN-B)

  Servomotores (PCA9685 I2C 0x40):
    - CH11: Cámara           (0°–126°)
    - CH12: Brazo Art. 1     (0°–180°)
    - CH13: Brazo Art. 2     (0°–180°)
    - CH14: Rotación Pinza   (0°–180°)
    - CH15: Abrir/Cerrar     (0°–180°)

  Autor: Brandon Vega
═══════════════════════════════════════════════════════════════════════════════
"""

import os
import sys
import io
import time
import json
import signal
import atexit
import threading
from pathlib import Path
from typing import Optional

import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, StreamingResponse, JSONResponse

# ─── Forzar UTF-8 para compatibilidad con sudo ────────────────────────────────
try:
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
    sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding='utf-8')
except Exception:
    pass

# ═══════════════════════════════════════════════════════════════════════════════
#  DETECCION DE HARDWARE
# ═══════════════════════════════════════════════════════════════════════════════

HARDWARE_GPIO = False
HARDWARE_PCA = False
HARDWARE_CAMERA = False

# ── GPIO (gpiozero + lgpio) ───────────────────────────────────────────────────
try:
    from gpiozero import DigitalOutputDevice
    from gpiozero.pins.lgpio import LGPIOFactory
    from gpiozero import Device
    Device.pin_factory = LGPIOFactory()
    HARDWARE_GPIO = True
    print("[OK] Hardware GPIO detectado (gpiozero + lgpio)")
except Exception as e:
    print(f"[WARN] GPIO no disponible: {e}")
    print("[INFO] Motores DC en modo SIMULACION")

# ── PCA9685 (I2C — Servomotores) ─────────────────────────────────────────────
pca = None
try:
    import board
    import busio
    from adafruit_pca9685 import PCA9685

    i2c = busio.I2C(board.SCL, board.SDA)
    pca = PCA9685(i2c)
    pca.frequency = 50
    HARDWARE_PCA = True
    print(f"[OK] PCA9685 detectado (I2C) — Frecuencia: {pca.frequency} Hz")
except Exception as e:
    print(f"[WARN] PCA9685 no disponible: {e}")
    print("[INFO] Servomotores en modo SIMULACION")

# ── Camera (picamera2) ───────────────────────────────────────────────────────
picam2 = None
try:
    from picamera2 import Picamera2
    from picamera2.encoders import MJPEGEncoder
    from picamera2.outputs import FileOutput
    picam2 = Picamera2()
    HARDWARE_CAMERA = True
    print("[OK] Camara detectada (picamera2)")
except Exception as e:
    print(f"[WARN] Camara no disponible: {e}")
    print("[INFO] Video streaming deshabilitado")

# ── PSUtil (telemetria del sistema) ──────────────────────────────────────────
try:
    import psutil
    HAS_PSUTIL = True
except ImportError:
    HAS_PSUTIL = False

# ═══════════════════════════════════════════════════════════════════════════════
#  CONSTANTES
# ═══════════════════════════════════════════════════════════════════════════════

# ── GPIO Pins (SA8302 H-Bridge) ──────────────────────────────────────────────
PIN_MF_A = 26    # Motor Delantero (U2) — IN-A
PIN_MF_B = 21    # Motor Delantero (U2) — IN-B
PIN_MT_A = 18    # Motor Trasero   (U3) — IN-A
PIN_MT_B = 27    # Motor Trasero   (U3) — IN-B
PIN_MD_A = 4     # Motor Dirección (U4) — IN-A
PIN_MD_B = 17    # Motor Dirección (U4) — IN-B

# ── PCA9685 (Servomotores) ───────────────────────────────────────────────────
SERVO_MIN_COUNT = 115     # ~562 us → 0° estable
SERVO_MAX_COUNT = 560     # ~2734 us → 180°
PCA_CHANNELS = 16

# ── Definición de servos activos ─────────────────────────────────────────────
SERVO_CONFIG = {
    11: {"name": "camera",  "label": "Camara",         "min": 0,   "max": 126, "default": 63},
    12: {"name": "arm1",    "label": "Brazo Art. 1",   "min": 0,   "max": 180, "default": 90},
    13: {"name": "arm2",    "label": "Brazo Art. 2",   "min": 0,   "max": 180, "default": 90},
    14: {"name": "rot",     "label": "Rotacion Pinza", "min": 0,   "max": 180, "default": 90},
    15: {"name": "grip",    "label": "Abrir/Cerrar",   "min": 0,   "max": 180, "default": 90},
}

# ── Control ──────────────────────────────────────────────────────────────────
DEADZONE = 0.15    # Zona muerta para joysticks
SEND_RATE = 50     # ms entre envíos al cliente (20 Hz)

# ═══════════════════════════════════════════════════════════════════════════════
#  CLASE: Motor SA8302
# ═══════════════════════════════════════════════════════════════════════════════

class MotorSA8302:
    """
    Control de un motor DC mediante driver SA8302 H-Bridge.
    
    Tabla de verdad SA8302:
        IN-A HIGH + IN-B LOW  → ADELANTE
        IN-A LOW  + IN-B HIGH → ATRAS
        IN-A LOW  + IN-B LOW  → LIBRE (coast)
        IN-A HIGH + IN-B HIGH → FRENADO (brake)
    """

    def __init__(self, nombre: str, pin_a: int, pin_b: int):
        self.nombre = nombre
        self.pin_a_num = pin_a
        self.pin_b_num = pin_b
        self.estado = "PARADO"
        self._in_a = False
        self._in_b = False

        if HARDWARE_GPIO:
            self.gpio_a = DigitalOutputDevice(pin_a, initial_value=False)
            self.gpio_b = DigitalOutputDevice(pin_b, initial_value=False)
            print(f"  [{self.nombre}] Inicializado -> GPIO{pin_a} (A) | GPIO{pin_b} (B)")
        else:
            self.gpio_a = None
            self.gpio_b = None
            print(f"  [{self.nombre}] SIMULADO -> GPIO{pin_a} (A) | GPIO{pin_b} (B)")

    def _set(self, a: bool, b: bool, estado: str):
        """Establece las señales IN-A e IN-B del driver SA8302."""
        self._in_a = a
        self._in_b = b
        self.estado = estado
        if HARDWARE_GPIO and self.gpio_a and self.gpio_b:
            if a:
                self.gpio_a.on()
            else:
                self.gpio_a.off()
            if b:
                self.gpio_b.on()
            else:
                self.gpio_b.off()

    def adelante(self):
        """IN-A: HIGH, IN-B: LOW → Motor gira hacia adelante."""
        self._set(True, False, "ADELANTE")

    def atras(self):
        """IN-A: LOW, IN-B: HIGH → Motor gira hacia atrás."""
        self._set(False, True, "ATRAS")

    def frenar(self):
        """IN-A: HIGH, IN-B: HIGH → Frenado activo (brake)."""
        self._set(True, True, "FRENADO")

    def parar(self):
        """IN-A: LOW, IN-B: LOW → Motor libre (coast)."""
        self._set(False, False, "PARADO")

    def get_estado(self) -> dict:
        """Retorna el estado actual del motor como diccionario."""
        return {
            "nombre": self.nombre,
            "gpio_a": self.pin_a_num,
            "gpio_b": self.pin_b_num,
            "estado": self.estado,
            "in_a": self._in_a,
            "in_b": self._in_b,
        }

    def cleanup(self):
        """Libera los GPIO."""
        self.parar()
        if HARDWARE_GPIO and self.gpio_a:
            self.gpio_a.close()
        if HARDWARE_GPIO and self.gpio_b:
            self.gpio_b.close()


# ═══════════════════════════════════════════════════════════════════════════════
#  CLASE: Robot (motores + servos)
# ═══════════════════════════════════════════════════════════════════════════════

class Robot:
    """
    Controlador del robot BLONWINER completo:
    - 3 motores DC (SA8302) para tracción y dirección
    - 5 servomotores (PCA9685) para cámara + brazo robótico
    """

    def __init__(self):
        # ── Motores DC ──
        print("\n" + "=" * 58)
        print("  BLONWINER — Iniciando control de motores SA8302")
        print("=" * 58)

        self.motor_delantero = MotorSA8302("Delantero (U2)", PIN_MF_A, PIN_MF_B)
        self.motor_trasero   = MotorSA8302("Trasero (U3)",   PIN_MT_A, PIN_MT_B)
        self.motor_direccion = MotorSA8302("Direccion (U4)", PIN_MD_A, PIN_MD_B)

        print("=" * 58)
        print("  Motores DC listos.")
        print("=" * 58)

        # ── Servos ──
        self.servo_angles: dict[int, float] = {}
        self.servo_active: dict[int, bool] = {}

        for ch, cfg in SERVO_CONFIG.items():
            self.servo_angles[ch] = cfg["default"]
            self.servo_active[ch] = False

        if HARDWARE_PCA:
            print("\n" + "=" * 58)
            print("  PCA9685 — Iniciando servomotores")
            print("=" * 58)
            for ch, cfg in SERVO_CONFIG.items():
                print(f"  [CH{ch}] {cfg['label']} — Rango: {cfg['min']}-{cfg['max']} grados")
            print("=" * 58)

        # ── Estado ──
        self.frenado = False
        self.emergency_active = False

    # ── Movimientos compuestos (Motores DC) ──────────────────────────────────

    def avanzar(self):
        """Motores de tracción hacia adelante."""
        self.motor_delantero.adelante()
        self.motor_trasero.adelante()

    def retroceder(self):
        """Motores de tracción hacia atrás."""
        self.motor_delantero.atras()
        self.motor_trasero.atras()

    def girar_izquierda(self):
        """Motor de dirección gira a la izquierda."""
        self.motor_direccion.adelante()

    def girar_derecha(self):
        """Motor de dirección gira a la derecha."""
        self.motor_direccion.atras()

    def direccion_centro(self):
        """Motor de dirección al centro (libre)."""
        self.motor_direccion.parar()

    def traccion_parar(self):
        """Detener motores de tracción (coast)."""
        self.motor_delantero.parar()
        self.motor_trasero.parar()

    def frenar_todo(self):
        """Freno activo en todos los motores."""
        self.motor_delantero.frenar()
        self.motor_trasero.frenar()
        self.motor_direccion.frenar()
        self.frenado = True

    def parar_todo(self):
        """Detener todos los motores (coast)."""
        self.motor_delantero.parar()
        self.motor_trasero.parar()
        self.motor_direccion.parar()
        self.frenado = False

    def emergencia(self):
        """Parada de emergencia — freno activo en todos los motores."""
        self.frenar_todo()
        self.emergency_active = True

    # ── Control de servos (PCA9685) ──────────────────────────────────────────

    def _angle_to_count(self, angle: float, max_angle: float = 180) -> int:
        """Convierte angulo (0-max) a cuentas PCA9685 (115-560)."""
        angle = max(0.0, min(max_angle, angle))
        proportion = angle / max_angle
        count = SERVO_MIN_COUNT + proportion * (SERVO_MAX_COUNT - SERVO_MIN_COUNT)
        return int(count)

    def set_servo(self, channel: int, angle: float) -> dict:
        """Mueve un servo al angulo especificado."""
        if channel not in SERVO_CONFIG:
            return {"error": f"Canal {channel} no configurado"}

        cfg = SERVO_CONFIG[channel]
        angle = max(cfg["min"], min(cfg["max"], angle))
        angle = round(angle, 1)

        # Calcular cuentas basado en el rango completo 0-180
        # pero limitando al rango real del servo
        count = self._angle_to_count(angle, 180)
        duty = count << 4  # 12 bits → 16 bits

        if HARDWARE_PCA and pca:
            pca.channels[channel].duty_cycle = duty

        self.servo_angles[channel] = angle
        self.servo_active[channel] = True

        return {
            "channel": channel,
            "angle": angle,
            "count": count,
            "duty_cycle_16bit": duty,
        }

    def stop_servo(self, channel: int):
        """Detiene la señal PWM de un canal."""
        if HARDWARE_PCA and pca:
            pca.channels[channel].duty_cycle = 0
        if channel in self.servo_active:
            self.servo_active[channel] = False

    def stop_all_servos(self):
        """Detiene todos los servos."""
        for ch in SERVO_CONFIG:
            self.stop_servo(ch)

    # ── Procesamiento de comandos WebSocket ──────────────────────────────────

    def procesar_comando(self, data: dict) -> dict:
        """
        Procesa un comando del cliente WebSocket.
        
        Formato esperado:
        {
            "throttle": float (-1.0 a 1.0),
            "steering": float (-1.0 a 1.0),
            "brake": bool,
            "emergency": bool,
            "servos": [{"channel": int, "angle": float}, ...],  # Opcional
            "timestamp": int
        }
        """
        throttle = data.get("throttle", 0)
        steering = data.get("steering", 0)
        brake = data.get("brake", False)
        emergency = data.get("emergency", False)
        servo_cmds = data.get("servos", [])
        timestamp_client = data.get("timestamp", 0)

        resultado_partes = []

        # ── Emergencia ──
        if emergency:
            self.emergencia()
            resultado_partes.append("!! EMERGENCIA !!")
            return self._build_response(
                " | ".join(resultado_partes) if resultado_partes else "Idle",
                timestamp_client
            )

        # ── Reset emergency ──
        if self.emergency_active and not emergency:
            self.emergency_active = False

        # ── Freno ──
        if brake:
            self.frenar_todo()
            resultado_partes.append("FRENADO")
        else:
            self.frenado = False

            # ── Tracción ──
            if abs(throttle) > DEADZONE:
                if throttle > 0:
                    self.avanzar()
                    resultado_partes.append("Avanzar")
                else:
                    self.retroceder()
                    resultado_partes.append("Retroceder")
            else:
                self.traccion_parar()
                resultado_partes.append("Neutro")

            # ── Dirección ──
            if abs(steering) > DEADZONE:
                if steering > 0:
                    self.girar_derecha()
                    resultado_partes.append("Derecha")
                elif steering < 0:
                    self.girar_izquierda()
                    resultado_partes.append("Izquierda")
            else:
                self.direccion_centro()
                resultado_partes.append("Centro")

        # ── Servos ──
        for scmd in servo_cmds:
            ch = scmd.get("channel")
            ang = scmd.get("angle")
            if ch is not None and ang is not None:
                self.set_servo(int(ch), float(ang))

        return self._build_response(
            " | ".join(resultado_partes) if resultado_partes else "Idle",
            timestamp_client
        )

    def _build_response(self, resultado: str, timestamp_client: int) -> dict:
        """Construye la respuesta completa del servidor."""
        return {
            "hardware": HARDWARE_GPIO,
            "hardware_pca": HARDWARE_PCA,
            "frenado": self.frenado,
            "motores": {
                "delantero": self.motor_delantero.get_estado(),
                "trasero":   self.motor_trasero.get_estado(),
                "direccion": self.motor_direccion.get_estado(),
            },
            "servos": {
                str(ch): {
                    "angle": self.servo_angles[ch],
                    "active": self.servo_active[ch],
                    "config": SERVO_CONFIG[ch],
                }
                for ch in SERVO_CONFIG
            },
            "battery": self._get_battery(),
            "resultado": resultado,
            "timestamp_server": time.time(),
            "timestamp_client": timestamp_client,
        }

    def _get_battery(self) -> float:
        """
        Intenta leer el nivel de batería.
        En la Raspberry Pi esto depende del hardware específico.
        Retorna un valor simulado si no hay sensor.
        """
        # Si tienes un ADC conectado para leer voltaje de batería,
        # implementa la lectura real aquí.
        # Por ahora, retornamos un valor fijo.
        # Podrías leer la tensión vía un ADC en un canal del PCA
        # o un ADC externo (ADS1115, MCP3008, etc.)
        return -1  # -1 indica "sin sensor"

    # ── Cleanup ──────────────────────────────────────────────────────────────

    def cleanup(self):
        """Limpieza total de hardware al apagar."""
        print("\n[SHUTDOWN] Apagando todos los actuadores...")
        
        # Motores DC
        self.motor_delantero.cleanup()
        self.motor_trasero.cleanup()
        self.motor_direccion.cleanup()
        print("[SHUTDOWN] Motores DC liberados")

        # Servos
        if HARDWARE_PCA and pca:
            for ch in range(PCA_CHANNELS):
                pca.channels[ch].duty_cycle = 0
            pca.deinit()
            print("[SHUTDOWN] PCA9685 deinicializado")

        print("[SHUTDOWN] Cleanup completado")


# ═══════════════════════════════════════════════════════════════════════════════
#  VIDEO STREAMING (MJPEG)
# ═══════════════════════════════════════════════════════════════════════════════

class VideoStreamer:
    """
    Streaming MJPEG desde picamera2.
    Genera frames JPEG continuamente para servir vía HTTP multipart.
    """

    def __init__(self):
        self.camera = None
        self.running = False
        self.frame = None
        self.lock = threading.Lock()

    def start(self):
        """Inicia la cámara y el hilo de captura."""
        if not HARDWARE_CAMERA or picam2 is None:
            print("[VIDEO] Camara no disponible — streaming deshabilitado")
            return False

        try:
            self.camera = picam2
            # Configurar para video con resolución media
            config = self.camera.create_video_configuration(
                main={"size": (640, 480), "format": "RGB888"},
                buffer_count=4,
            )
            self.camera.configure(config)
            self.camera.start()
            self.running = True
            print("[VIDEO] Camara iniciada — 640x480")
            return True
        except Exception as e:
            print(f"[VIDEO] Error al iniciar camara: {e}")
            return False

    def get_frame_jpeg(self) -> Optional[bytes]:
        """Captura un frame como JPEG."""
        if not self.running or self.camera is None:
            return None
        try:
            import io as _io
            from PIL import Image
            
            array = self.camera.capture_array()
            img = Image.fromarray(array)
            buf = _io.BytesIO()
            img.save(buf, format='JPEG', quality=70)
            return buf.getvalue()
        except Exception:
            return None

    def generate_mjpeg(self):
        """Generador de frames MJPEG para StreamingResponse."""
        while self.running:
            frame = self.get_frame_jpeg()
            if frame:
                yield (
                    b"--frame\r\n"
                    b"Content-Type: image/jpeg\r\n\r\n"
                    + frame
                    + b"\r\n"
                )
            time.sleep(0.033)  # ~30 fps

    def stop(self):
        """Detiene la cámara."""
        self.running = False
        if self.camera:
            try:
                self.camera.stop()
                print("[VIDEO] Camara detenida")
            except Exception:
                pass


# ═══════════════════════════════════════════════════════════════════════════════
#  BUSCAR FRONTEND
# ═══════════════════════════════════════════════════════════════════════════════

def buscar_frontend() -> Optional[str]:
    """
    Busca el archivo index.html del frontend compilado en varias
    ubicaciones posibles.
    """
    script_dir = Path(__file__).parent
    posibles = [
        script_dir / "static" / "index.html",
        script_dir / "dist" / "index.html",
        script_dir.parent / "dist" / "index.html",
        script_dir / "index.html",
    ]
    for ruta in posibles:
        if ruta.is_file():
            print(f"[FRONTEND] Encontrado: {ruta}")
            return str(ruta)
    
    print("[FRONTEND] No se encontro index.html en ninguna ubicacion:")
    for r in posibles:
        print(f"  - {r}")
    return None


# ═══════════════════════════════════════════════════════════════════════════════
#  APLICACIÓN FASTAPI
# ═══════════════════════════════════════════════════════════════════════════════

# ── Instancias globales ──────────────────────────────────────────────────────
robot = Robot()
video_streamer = VideoStreamer()

app = FastAPI(
    title="NAVI Robot Control",
    description="Backend unificado — Motores DC + Servos + Video",
    version="2.0.0",
)

# ── Cleanup al salir ─────────────────────────────────────────────────────────
def shutdown_handler(*args):
    """Maneja señales de apagado limpio."""
    robot.cleanup()
    video_streamer.stop()
    sys.exit(0)

atexit.register(lambda: robot.cleanup())
signal.signal(signal.SIGINT, shutdown_handler)
signal.signal(signal.SIGTERM, shutdown_handler)


# ─────────────────────────────────────────────────────────────────────────────
#  RUTAS HTTP
# ─────────────────────────────────────────────────────────────────────────────

@app.get("/", response_class=HTMLResponse)
async def serve_frontend():
    """Sirve la interfaz web compilada (single-file HTML)."""
    frontend_path = buscar_frontend()
    if frontend_path:
        with open(frontend_path, "r", encoding="utf-8") as f:
            return HTMLResponse(content=f.read())
    else:
        return HTMLResponse(content="""
        <!DOCTYPE html>
        <html lang="es">
        <head><meta charset="UTF-8"><title>NAVI — Frontend No Encontrado</title>
        <style>
            body { 
                font-family: monospace; background: #0f172a; color: #e2e8f0;
                display: flex; justify-content: center; align-items: center;
                min-height: 100vh; margin: 0; padding: 20px;
            }
            .box {
                background: #1e293b; border: 1px solid #334155; border-radius: 12px;
                padding: 40px; max-width: 600px; width: 100%;
            }
            h1 { color: #f59e0b; margin-bottom: 20px; }
            code { 
                background: #0f172a; padding: 2px 6px; border-radius: 4px;
                color: #38bdf8; font-size: 0.9em;
            }
            pre { 
                background: #0f172a; padding: 16px; border-radius: 8px;
                overflow-x: auto; margin: 12px 0; color: #94a3b8;
            }
            .ok { color: #22c55e; }
            .warn { color: #f59e0b; }
        </style>
        </head>
        <body>
        <div class="box">
            <h1>NAVI Backend <span class="ok">ACTIVO</span></h1>
            <p class="warn">Frontend no encontrado.</p>
            <p>Coloca el archivo <code>index.html</code> compilado en una de estas rutas:</p>
            <pre>raspberry_pi_backend/static/index.html
raspberry_pi_backend/dist/index.html
dist/index.html</pre>
            <p><strong>Pasos para compilar el frontend:</strong></p>
            <pre>cd proyecto_frontend/
npm install
npm run build
cp dist/index.html ../raspberry_pi_backend/static/</pre>
            <p>API activa en <code>/api/status</code> y WebSocket en <code>/ws</code></p>
        </div>
        </body>
        </html>
        """, status_code=200)


# ─── API REST ────────────────────────────────────────────────────────────────

@app.get("/api/status")
async def api_status():
    """
    Retorna el estado completo del robot:
    - Hardware disponible
    - Estado de motores DC
    - Estado de servomotores
    - Información del sistema
    """
    system_info = {}
    if HAS_PSUTIL:
        try:
            system_info = {
                "cpu_percent": psutil.cpu_percent(interval=0),
                "memory_percent": psutil.virtual_memory().percent,
                "cpu_temp": _get_cpu_temp(),
            }
        except Exception:
            pass

    return {
        "hardware_gpio": HARDWARE_GPIO,
        "hardware_pca": HARDWARE_PCA,
        "hardware_camera": HARDWARE_CAMERA,
        "motores": {
            "delantero": robot.motor_delantero.get_estado(),
            "trasero":   robot.motor_trasero.get_estado(),
            "direccion": robot.motor_direccion.get_estado(),
        },
        "servos": {
            str(ch): {
                "angle": robot.servo_angles[ch],
                "active": robot.servo_active[ch],
                "config": SERVO_CONFIG[ch],
            }
            for ch in SERVO_CONFIG
        },
        "system": system_info,
        "frenado": robot.frenado,
    }


@app.post("/api/servo/{channel}/{angle}")
async def api_move_servo(channel: int, angle: float):
    """Mueve un servo a un ángulo específico (endpoint REST)."""
    if channel not in SERVO_CONFIG:
        return JSONResponse(
            {"error": f"Canal {channel} no configurado. Canales validos: {list(SERVO_CONFIG.keys())}"},
            status_code=400
        )
    result = robot.set_servo(channel, angle)
    if "error" in result:
        return JSONResponse(result, status_code=400)
    return result


@app.post("/api/servo/stop/{channel}")
async def api_stop_servo(channel: int):
    """Detiene un servo específico."""
    if channel not in SERVO_CONFIG:
        return JSONResponse(
            {"error": f"Canal {channel} no configurado"},
            status_code=400
        )
    robot.stop_servo(channel)
    return {"channel": channel, "stopped": True}


@app.post("/api/servo/stop-all")
async def api_stop_all_servos():
    """Detiene todos los servos."""
    robot.stop_all_servos()
    return {"stopped_all": True}


@app.post("/api/emergency")
async def api_emergency():
    """Parada de emergencia vía REST."""
    robot.emergencia()
    return {"emergency": True, "message": "Todos los motores frenados"}


@app.post("/api/stop-all-actuators")
async def api_stop_all_actuators():
    """Detener todo (motores DC + servos)."""
    robot.parar_todo()
    robot.stop_all_servos()
    return {"stopped_all": True}


# ─── VIDEO STREAMING ────────────────────────────────────────────────────────

@app.get("/video/stream")
async def video_stream():
    """
    Endpoint de video MJPEG.
    Usar en el frontend como: <img src="http://ip:8000/video/stream" />
    """
    if not video_streamer.running:
        return JSONResponse(
            {"error": "Camara no disponible o no iniciada"},
            status_code=503
        )
    
    return StreamingResponse(
        video_streamer.generate_mjpeg(),
        media_type="multipart/x-mixed-replace; boundary=frame",
    )


@app.get("/video/snapshot")
async def video_snapshot():
    """Captura una imagen JPEG estática."""
    if not video_streamer.running:
        return JSONResponse(
            {"error": "Camara no disponible"},
            status_code=503
        )
    
    frame = video_streamer.get_frame_jpeg()
    if frame:
        return StreamingResponse(
            iter([frame]),
            media_type="image/jpeg"
        )
    return JSONResponse({"error": "No se pudo capturar frame"}, status_code=500)


# ─── WEBSOCKET ───────────────────────────────────────────────────────────────

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    """
    WebSocket principal para control en tiempo real.
    
    Recibe del cliente (20 Hz):
    {
        "throttle": float,      // -1.0 a 1.0
        "steering": float,      // -1.0 a 1.0
        "brake": bool,
        "emergency": bool,
        "servos": [{"channel": int, "angle": float}],  // Opcional
        "timestamp": int
    }
    
    Responde al cliente:
    {
        "hardware": bool,
        "frenado": bool,
        "motores": {...},
        "servos": {...},
        "battery": float,
        "resultado": str,
        "timestamp_server": float,
        "timestamp_client": int
    }
    """
    await ws.accept()
    client_addr = ws.client.host if ws.client else "unknown"
    print(f"\n[WS] Cliente conectado: {client_addr}")

    try:
        while True:
            # Recibir comando del cliente
            raw = await ws.receive_text()
            
            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                await ws.send_json({"error": "JSON invalido"})
                continue

            # Procesar comando
            response = robot.procesar_comando(data)

            # Enviar respuesta
            await ws.send_json(response)

    except WebSocketDisconnect:
        print(f"[WS] Cliente desconectado: {client_addr}")
    except Exception as e:
        print(f"[WS] Error con cliente {client_addr}: {e}")
    finally:
        # SEGURIDAD: Al desconectarse el cliente, detener todos los motores
        robot.parar_todo()
        print(f"[WS] Motores detenidos (seguridad por desconexion)")


# ─── UTILIDADES ──────────────────────────────────────────────────────────────

def _get_cpu_temp() -> float:
    """Lee la temperatura del CPU de la Raspberry Pi."""
    try:
        temp_path = "/sys/class/thermal/thermal_zone0/temp"
        if os.path.exists(temp_path):
            with open(temp_path, "r") as f:
                return float(f.read().strip()) / 1000.0
    except Exception:
        pass
    return -1


# ═══════════════════════════════════════════════════════════════════════════════
#  MAIN
# ═══════════════════════════════════════════════════════════════════════════════

if __name__ == "__main__":
    # ── Banner ──
    print("\n" + "=" * 58)
    print("  NAVI — Robot Control Backend Unificado")
    print("=" * 58)
    print(f"  Hardware GPIO:   {'ACTIVO' if HARDWARE_GPIO else 'SIMULACION'}")
    print(f"  Hardware PCA:    {'ACTIVO' if HARDWARE_PCA else 'SIMULACION'}")
    print(f"  Hardware Camera: {'ACTIVO' if HARDWARE_CAMERA else 'NO DISPONIBLE'}")
    print(f"  Motores DC:      3x SA8302 H-Bridge")
    print(f"  Servomotores:    {len(SERVO_CONFIG)} canales PCA9685")
    print("=" * 58)

    # ── Iniciar video streaming si hay cámara ──
    if HARDWARE_CAMERA:
        video_ok = video_streamer.start()
        if video_ok:
            print(f"  Video Stream:    http://0.0.0.0:8000/video/stream")

    # ── Detectar frontend ──
    frontend_path = buscar_frontend()
    if frontend_path:
        print(f"  Frontend:        CARGADO")
    else:
        print(f"  Frontend:        NO ENCONTRADO (ver /)")

    print(f"\n  URL:  http://0.0.0.0:8000")
    print(f"  WS:   ws://0.0.0.0:8000/ws")
    print("=" * 58 + "\n")

    # ── Arrancar Uvicorn ──
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8000,
        log_level="info",
    )
