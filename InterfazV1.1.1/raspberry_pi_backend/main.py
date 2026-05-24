# =============================================================================
#  NAVI Project — Backend Principal
#  Archivo: raspberry_pi_backend/main.py
#
#  Sistema unificado de control para el robot BLONWINER 2-in-1 RPI Board
#  ─ FastAPI + WebSocket para control de motores DC y servomotores
#  ─ Motores DC: SA8302 H-Bridge via GPIO (gpiozero / lgpio)
#  ─ Servomotores: PCA9685 via I2C (adafruit-circuitpython-pca9685)
#  ─ Video: MJPEG stream desde cámara USB o PiCamera2
#  ─ Telemetría: batería (ADC o simulada), temperatura CPU
#
#  Autor: brandonv — NAVI_Project — Raspberry Pi 5 / Debian Trixie
#  Ejecución:
#    source venv/bin/activate
#    sudo PYTHONIOENCODING=utf-8 venv/bin/python main.py
# =============================================================================

from __future__ import annotations

import adafruit_ads1x15.ads1115 as ADS
import sys
import io
import os
import asyncio
import json
import time
import signal
import atexit
import logging
import threading
from pathlib import Path
from typing import Optional, Dict, Any
from adafruit_ads1x15.analog_in import AnalogIn

# ── Forzar UTF-8 (necesario al ejecutar con sudo) ──────────────────────────────
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")

# ── FastAPI / Starlette ────────────────────────────────────────────────────────
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request
from fastapi.responses import HTMLResponse, StreamingResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
import uvicorn

# =============================================================================
#  DETECCIÓN DE HARDWARE
# =============================================================================

HARDWARE_GPIO   = False
HARDWARE_I2C    = False
HARDWARE_CAMERA = False

# ── Intentar cargar gpiozero (motores DC) ─────────────────────────────────────
try:
    from gpiozero import DigitalOutputDevice
    from gpiozero.pins.lgpio import LGPIOFactory
    from gpiozero import Device as GpiozeroDevice
    GpiozeroDevice.pin_factory = LGPIOFactory()
    HARDWARE_GPIO = True
    print("[GPIO] gpiozero + lgpio cargado correctamente")
except Exception as e:
    print(f"[GPIO] Sin hardware GPIO — modo simulacion ({e})")

# ── Intentar cargar adafruit PCA9685 (servomotores) ──────────────────────────
try:
    import board
    import busio
    from adafruit_pca9685 import PCA9685
    HARDWARE_I2C = True
    print("[I2C] adafruit_pca9685 cargado correctamente")
except Exception as e:
    print(f"[I2C] Sin hardware I2C — modo simulacion ({e})")

# ── Intentar cargar cámara ────────────────────────────────────────────────────
# ── Detección de cámara (reemplaza el try/except de cv2 al inicio) ────────────
HARDWARE_CAMERA = False
try:
    from picamera2 import Picamera2
    import simplejpeg
    HARDWARE_CAMERA = True
    print("[CAM] picamera2 + simplejpeg cargado correctamente")
except Exception as e:
    try:
        import cv2
        HARDWARE_CAMERA = True
        print("[CAM] OpenCV cargado (fallback)")
    except Exception as e2:
        print(f"[CAM] Sin cámara disponible ({e2})")

# try:
#     import cv2
#     HARDWARE_CAMERA = True
#     print("[CAM] OpenCV cargado correctamente")
# except Exception as e:
#     print(f"[CAM] Sin OpenCV — streaming desactivado ({e})")

# =============================================================================
#  CONFIGURACIÓN DE HARDWARE
# =============================================================================

# ── Pines GPIO — Motores DC (SA8302 H-Bridge) ─────────────────────────────────
#   Motor Delantero — SA8302 (U2)
PIN_MF_A = 26   # INA → GPIO26
PIN_MF_B = 21   # INB → GPIO21
#   Motor Trasero — SA8302 (U3)
PIN_MT_A = 18   # INA → GPIO18
PIN_MT_B = 27   # INB → GPIO27
#   Motor Dirección — SA8302 (U4)
PIN_MD_A = 4    # INA → GPIO04
PIN_MD_B = 17   # INB → GPIO17

# ── PCA9685 — Servomotores ────────────────────────────────────────────────────
PCA_FREQUENCY   = 50     # Hz
SERVO_MIN_COUNT = 120    # ~585 us → 0° estable (calibrado)
SERVO_MAX_COUNT = 560    # ~2734 us → 180°

# Canales y límites de los servos del robot
SERVO_CONFIG = {
    11: {"name": "Camara",         "min": 0,   "max": 126, "default": 90},
    12: {"name": "Brazo Art. 1",   "min": 0,   "max": 180, "default": 90},
    13: {"name": "Brazo Art. 2",   "min": 0,   "max": 180, "default": 90},
    14: {"name": "Rotacion Pinza", "min": 0,   "max": 180, "default": 90},
    15: {"name": "Abrir/Cerrar",   "min": 0,   "max": 180, "default": 90},
}

# ── Video ─────────────────────────────────────────────────────────────────────
CAMERA_INDEX  = 0       # 0 = primera cámara USB, -1 = desactivado
STREAM_WIDTH  = 640
STREAM_HEIGHT = 480
STREAM_FPS    = 60
STREAM_QUALITY = 70     # JPEG quality (0-100)

# =============================================================================
#  CLASE: MOTOR SA8302 H-BRIDGE
# =============================================================================

class MotorSA8302:
    """
    Control de un motor DC mediante el driver SA8302 (puente H digital).

    Tabla de verdad SA8302:
        INA=HIGH, INB=LOW  → ADELANTE
        INA=LOW,  INB=HIGH → ATRAS
        INA=LOW,  INB=LOW  → LIBRE (coast)
        INA=HIGH, INB=HIGH → FRENADO (brake)
    """

    def __init__(self, pin_a: int, pin_b: int, nombre: str):
        self.nombre  = nombre
        self.pin_a_n = pin_a
        self.pin_b_n = pin_b
        self._estado = "PARADO"
        self._in_a   = False
        self._in_b   = False

        if HARDWARE_GPIO:
            self._a = DigitalOutputDevice(pin_a, active_high=True, initial_value=False)
            self._b = DigitalOutputDevice(pin_b, active_high=True, initial_value=False)
        else:
            self._a = None
            self._b = None

    def _set(self, a: bool, b: bool):
        self._in_a = a
        self._in_b = b
        if HARDWARE_GPIO and self._a and self._b:
            self._a.value = a
            self._b.value = b

    def adelante(self):
        self._set(True, False)
        self._estado = "ADELANTE"

    def atras(self):
        self._set(False, True)
        self._estado = "ATRAS"

    def frenar(self):
        self._set(True, True)
        self._estado = "FRENADO"

    def parar(self):
        self._set(False, False)
        self._estado = "PARADO"

    def estado_dict(self) -> dict:
        return {
            "nombre": self.nombre,
            "gpio_a": self.pin_a_n,
            "gpio_b": self.pin_b_n,
            "estado": self._estado,
            "in_a":   self._in_a,
            "in_b":   self._in_b,
        }

    def cleanup(self):
        self.parar()
        if HARDWARE_GPIO and self._a and self._b:
            self._a.close()
            self._b.close()


# =============================================================================
#  CLASE: ROBOT (Motores DC + lógica de movimiento)
# =============================================================================

class RobotMotores:
    """
    Abstracción de alto nivel para el tren motriz del BLONWINER.
    Combina los tres motores en movimientos compuestos.
    """

    DEADZONE = 0.15   # Zona muerta para joystick (15%)

    def __init__(self):
        self.delantero = MotorSA8302(PIN_MF_A, PIN_MF_B, "Delantero (U2)")
        self.trasero   = MotorSA8302(PIN_MT_A, PIN_MT_B, "Trasero (U3)")
        self.direccion = MotorSA8302(PIN_MD_A, PIN_MD_B, "Direccion (U4)")
        self._frenado  = False
        print(f"[Motor] Delantero (U2) → GPIO{PIN_MF_A}(A) | GPIO{PIN_MF_B}(B)")
        print(f"[Motor] Trasero   (U3) → GPIO{PIN_MT_A}(A) | GPIO{PIN_MT_B}(B)")
        print(f"[Motor] Direccion (U4) → GPIO{PIN_MD_A}(A) | GPIO{PIN_MD_B}(B)")

    def _dead(self, v: float) -> float:
        return v if abs(v) >= self.DEADZONE else 0.0

    def procesar_comando(self, throttle: float, steering: float,
                         brake: bool, emergency: bool) -> str:
        """
        Procesa los valores de joystick y aplica el movimiento adecuado.

        Args:
            throttle: -1.0 (atrás) a +1.0 (adelante)
            steering: -1.0 (izquierda) a +1.0 (derecha)
            brake:    True = freno activo
            emergency: True = freno de emergencia en todos los motores
        """
        # Freno de emergencia — prioridad máxima
        if emergency:
            self.emergencia()
            self._frenado = True
            return "EMERGENCIA — Todos los motores frenados"

        # Freno normal
        if brake:
            self.delantero.frenar()
            self.trasero.frenar()
            self.direccion.parar()
            self._frenado = True
            return "FRENADO activo"

        self._frenado = False
        t = self._dead(throttle)
        s = self._dead(steering)

        # Tracción
        if t > 0:
            self.delantero.adelante()
            self.trasero.adelante()
            trac_label = "Avanzar"
        elif t < 0:
            self.delantero.atras()
            self.trasero.atras()
            trac_label = "Retroceder"
        else:
            self.delantero.parar()
            self.trasero.parar()
            trac_label = "Neutro"

        # Dirección
        if s > 0:
            # Nota: invertido según corrección en Iteración 4 del desarrollo
            self.direccion.atras()
            dir_label = "Derecha"
        elif s < 0:
            self.direccion.adelante()
            dir_label = "Izquierda"
        else:
            self.direccion.parar()
            dir_label = "Centro"

        return f"{trac_label} | {dir_label}"

    def emergencia(self):
        """Freno activo en todos los motores (máxima prioridad)."""
        self.delantero.frenar()
        self.trasero.frenar()
        self.direccion.frenar()

    def parar_todo(self):
        """Libera todos los motores (coast)."""
        self.delantero.parar()
        self.trasero.parar()
        self.direccion.parar()

    def estado_dict(self) -> dict:
        return {
            "delantero": self.delantero.estado_dict(),
            "trasero":   self.trasero.estado_dict(),
            "direccion": self.direccion.estado_dict(),
        }

    def cleanup(self):
        self.parar_todo()
        self.delantero.cleanup()
        self.trasero.cleanup()
        self.direccion.cleanup()
        print("[Motor] Todos los motores detenidos y GPIO liberados")


# =============================================================================
#  CLASE: CONTROLADOR DE SERVOMOTORES (PCA9685)
# =============================================================================

class ServoController:
    """
    Control de servomotores mediante el módulo PCA9685 via I2C.
    Calibrado para los servos del robot NAVI (BLONWINER).
    """

    def __init__(self):
        self._pca: Optional[object] = None
        self._angles: Dict[int, float] = {}
        self._active: Dict[int, bool] = {}

        # Inicializar estado desde configuración
        for ch, cfg in SERVO_CONFIG.items():
            self._angles[ch] = float(cfg["default"])
            self._active[ch] = False

        if HARDWARE_I2C:
            try:
                i2c = busio.I2C(board.SCL, board.SDA)
                self._pca = PCA9685(i2c)
                self._pca.frequency = PCA_FREQUENCY
                print(f"[Servo] PCA9685 inicializado @ {PCA_FREQUENCY} Hz")
                print(f"[Servo] Cuentas: {SERVO_MIN_COUNT} - {SERVO_MAX_COUNT}")
                # Mover a posición inicial
                for ch, cfg in SERVO_CONFIG.items():
                    self.set_angle(ch, float(cfg["default"]))
            except Exception as e:
                self._pca = None
                print(f"[Servo] Error inicializando PCA9685: {e}")
        else:
            print("[Servo] Sin hardware I2C — modo simulacion")

    def _angle_to_count(self, angle: float, ch: int) -> int:
        """Convierte ángulo a cuentas PCA9685, respetando límites del canal."""
        cfg = SERVO_CONFIG.get(ch, {"min": 0, "max": 180})
        angle = max(float(cfg["min"]), min(float(cfg["max"]), angle))
        # Mapeado al rango físico del servo
        count = SERVO_MIN_COUNT + (angle / 180.0) * (SERVO_MAX_COUNT - SERVO_MIN_COUNT)
        return int(count)

    def set_angle(self, channel: int, angle: float) -> dict:
        """Mueve el servo del canal dado al ángulo especificado."""
        if channel not in SERVO_CONFIG:
            return {"error": f"Canal {channel} no configurado"}

        cfg = SERVO_CONFIG[channel]
        angle = max(float(cfg["min"]), min(float(cfg["max"]), float(angle)))
        count = self._angle_to_count(angle, channel)
        duty  = count << 4   # 12-bit → 16-bit

        if self._pca:
            try:
                self._pca.channels[channel].duty_cycle = duty
            except Exception as e:
                print(f"[Servo] Error moviendo canal {channel}: {e}")

        self._angles[channel] = angle
        self._active[channel] = True

        return {
            "channel": channel,
            "angle":   angle,
            "count":   count,
            "duty_16": duty,
        }

    def set_multiple(self, commands: list) -> list:
        """Procesa múltiples comandos de servo en una sola llamada."""
        results = []
        for cmd in commands:
            ch  = cmd.get("channel")
            ang = cmd.get("angle")
            if ch is not None and ang is not None:
                results.append(self.set_angle(ch, ang))
        return results

    def stop_channel(self, channel: int):
        """Detiene el PWM de un canal (servo queda sin par)."""
        if self._pca:
            try:
                self._pca.channels[channel].duty_cycle = 0
            except Exception:
                pass
        self._active[channel] = False

    def stop_all(self):
        """Detiene todos los canales PWM."""
        for ch in SERVO_CONFIG.keys():
            self.stop_channel(ch)

    def center_all(self):
        """Centra todos los servos configurados."""
        for ch, cfg in SERVO_CONFIG.items():
            self.set_angle(ch, float(cfg["default"]))

    def get_angles(self) -> dict:
        """Retorna ángulos actuales de todos los canales configurados."""
        return {ch: {"angle": self._angles[ch], "active": self._active[ch],
                     "name": SERVO_CONFIG[ch]["name"],
                     "min": SERVO_CONFIG[ch]["min"],
                     "max": SERVO_CONFIG[ch]["max"]}
                for ch in SERVO_CONFIG}

    def cleanup(self):
        """Apaga todos los canales y desinicializa el PCA9685."""
        self.stop_all()
        if self._pca:
            try:
                self._pca.deinit()
                print("[Servo] PCA9685 desinicializado correctamente")
            except Exception:
                pass


# # =============================================================================
# #  CLASE: GESTOR DE VIDEO MJPEG
# # =============================================================================

# class VideoStreamer:
#     """
#     Stream MJPEG usando picamera2 (RPi5 CSI) con fallback a OpenCV (USB).
#     picamera2 con BGR888 + simplejpeg → colores correctos, latencia mínima.
#     """

#     def __init__(self):
#         self._frame: bytes | None = None
#         self._running  = False
#         self._lock     = threading.Lock()
#         self._cond     = threading.Condition()
#         self._thread: threading.Thread | None = None
#         self._mode     = None   # 'picamera2' | 'opencv'

#     def start(self, index: int = 0):
#         if not HARDWARE_CAMERA:
#             print("[Cam] Sin hardware de cámara — streaming desactivado")
#             return False

#         self._running = True

#         # Intentar picamera2 primero (cámara CSI nativa RPi5)
#         try:
#             from picamera2 import Picamera2
#             self._mode = 'picamera2'
#             self._thread = threading.Thread(
#                 target=self._loop_picamera2, daemon=True)
#         except ImportError:
#             # Fallback a OpenCV (webcam USB)
#             self._mode = 'opencv'
#             self._thread = threading.Thread(
#                 target=self._loop_opencv, args=(index,), daemon=True)

#         self._thread.start()
#         print(f"[Cam] Hilo de captura iniciado (modo: {self._mode})")
#         return True

#     def _loop_picamera2(self):
#         """Captura con picamera2 — colores BGR nativos, latencia mínima."""
#         try:
#             from picamera2 import Picamera2
#             import simplejpeg
#             cam = Picamera2()
#             cam.configure(cam.create_video_configuration(
#                 main={"size": (STREAM_WIDTH, STREAM_HEIGHT), "format": "BGR888"},
#                 controls={"FrameDurationLimits": (1_000_000 // STREAM_FPS,) * 2},
#                 buffer_count=2
#             ))
#             cam.start()
#             print(f"[Cam] picamera2 OK — {STREAM_WIDTH}×{STREAM_HEIGHT} @ {STREAM_FPS}fps")

#             while self._running:
#                 frame = cam.capture_array()
#                 jpg = simplejpeg.encode_jpeg(
#                     frame, quality=STREAM_QUALITY,
#                     colorspace='BGR', fastdct=True
#                 )
#                 with self._cond:
#                     self._frame = jpg
#                     self._cond.notify_all()

#             cam.stop()
#         except Exception as e:
#             print(f"[Cam] Error picamera2: {e}")
#             self._running = False

#     def _loop_opencv(self, index: int):
#         """Fallback: captura con OpenCV (webcam USB)."""
#         try:
#             cap = cv2.VideoCapture(index)
#             cap.set(cv2.CAP_PROP_FRAME_WIDTH,  STREAM_WIDTH)
#             cap.set(cv2.CAP_PROP_FRAME_HEIGHT, STREAM_HEIGHT)
#             cap.set(cv2.CAP_PROP_FPS, STREAM_FPS)

#             if not cap.isOpened():
#                 print(f"[Cam] No se pudo abrir device {index}")
#                 self._running = False
#                 return

#             w = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
#             h = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
#             print(f"[Cam] OpenCV OK — {w}×{h}")

#             enc_params = [cv2.IMWRITE_JPEG_QUALITY, STREAM_QUALITY]
#             while self._running:
#                 ret, frame = cap.read()
#                 if ret:
#                     ok, buf = cv2.imencode('.jpg', frame, enc_params)
#                     if ok:
#                         with self._cond:
#                             self._frame = buf.tobytes()
#                             self._cond.notify_all()
#                 else:
#                     time.sleep(0.01)

#             cap.release()
#         except Exception as e:
#             print(f"[Cam] Error OpenCV: {e}")
#             self._running = False

#     def get_frame(self) -> bytes | None:
#         with self._lock:
#             return self._frame

#     async def generate_mjpeg(self):
#         """Generador MJPEG notificado por Condition — latencia mínima."""
#         while True:
#             try:
#                 with self._cond:
#                     self._cond.wait(timeout=2.0)
#                     frame = self._frame
#                 if frame:
#                     yield (b"--frame\r\n"
#                            b"Content-Type: image/jpeg\r\n\r\n"
#                            + frame + b"\r\n")
#             except Exception:
#                 break

#     def stop(self):
#         self._running = False
#         with self._cond:
#             self._cond.notify_all()
#         if self._thread:
#             self._thread.join(timeout=2.0)
#         print("[Cam] Captura detenida")

class VideoStreamer:
    """
    Captura frames desde una cámara y los sirve como stream MJPEG.
    Soporta cámaras USB via OpenCV y PiCamera2.
    """

    def __init__(self):
        self._cap       = None
        self._frame     = None
        self._running   = False
        self._lock      = threading.Lock()
        self._thread: Optional[threading.Thread] = None

    def start(self, index: int = CAMERA_INDEX):
        """Inicia la captura de video en un hilo separado."""
        if not HARDWARE_CAMERA:
            print("[Cam] Sin OpenCV — streaming desactivado")
            return
        
        if index < 0:
            print("[Cam] Cámara desactivada (index=-1)")
            return

        self._running = True
        self._thread = threading.Thread(
            target=self._capture_loop,
            args=(index,),
            daemon=True
        )
        self._thread.start()
        print(f"[Cam] Hilo de captura iniciado (device {index})")

    def _capture_loop(self, index: int):
        """Loop de captura usando Picamera2 para RPi 5."""
        try:
            from picamera2 import Picamera2
            import simplejpeg
            
            cam = Picamera2()
            cam.configure(cam.create_video_configuration(
                main={"size": (STREAM_WIDTH, STREAM_HEIGHT), "format": "BGR888"},
                controls={"FrameDurationLimits": (1_000_000 // STREAM_FPS,) * 2},
                buffer_count=2
            ))
            cam.start()
            
            print(f"[Cam] picamera2 OK — {STREAM_WIDTH}x{STREAM_HEIGHT} @ {STREAM_FPS}fps")
            
            while self._running:
                frame = cam.capture_array()
                # Codificación rápida usando simplejpeg
                jpg = simplejpeg.encode_jpeg(
                    frame, quality=STREAM_QUALITY,
                    colorspace='BGR', fastdct=True
                )
                with self._lock:
                    self._frame = jpg
            
            cam.stop()
            
        except Exception as e:
            print(f"[Cam] Error: {e}")
            self._running = False 

    def get_frame(self) -> Optional[bytes]:
        """Obtiene el último frame capturado."""
        with self._lock:
            return self._frame

    async def generate_mjpeg(self):
        """Generador asíncrono para el stream MJPEG."""
        while True:
            frame = self.get_frame()
            if frame:
                yield (b"--frame\r\n"
                       b"Content-Type: image/jpeg\r\n\r\n"
                       + frame + b"\r\n")
            await asyncio.sleep(1.0 / STREAM_FPS)

    def stop(self):
        """Detiene la captura de video."""
        self._running = False
        if self._thread:
            self._thread.join(timeout=2.0)
        if self._cap:
            self._cap.release()




# =============================================================================
#  TELEMETRÍA (batería, temperatura, etc.)
# =============================================================================

class Telemetry:
    """
    Lectura de datos de telemetría del robot.
    Incluye temperatura de CPU y (si está disponible) voltaje de batería via ADC.
    """

    def __init__(self):
        self._battery    = 85.0   # % — simulado por defecto
        self._last_read  = 0.0

    def read_cpu_temp(self) -> float:
        """Lee temperatura de la CPU del Raspberry Pi."""
        try:
            with open("/sys/class/thermal/thermal_zone0/temp", "r") as f:
                return float(f.read().strip()) / 1000.0
        except Exception:
            return 0.0

    # def read_battery(self) -> float:
    #     """
    #     Lee el voltaje de la batería.
    #     Si hay ADC disponible, úsalo; si no, retorna valor simulado.
    #     """
    #     # TODO: Implementar lectura ADC real cuando esté disponible
    #     # Ejemplo con ADS1115:
    #     #   import adafruit_ads1x15.ads1115 as ADS
    #     #   from adafruit_ads1x15.analog_in import AnalogIn
    #     ads = ADS.ADS1115(self._i2c)
    #     chan = AnalogIn(ads, ADS.P0)
    #     voltage = chan.voltage

        
    #     battery_pct = map_voltage_to_percent(voltage, 6.0, 8.4)
    #     return self._battery

    def map_voltage_to_percent(self, voltage: float, min_v: float, max_v: float) -> float:
        """Convierte el voltaje a un rango de 0% a 100%."""
        if voltage >= max_v:
            return 100.0
        if voltage <= min_v:
            return 0.0
        return round(((voltage - min_v) / (max_v - min_v)) * 100, 2)

    def read_battery(self) -> float:
        """
        Lee el voltaje de la batería usando el ADC ADS1115.
        Si hay error o no hay hardware, retorna el último valor conocido.
        """
        try:
            ads = ADS.ADS1115(self._i2c)
            chan = AnalogIn(ads, ADS.P0)
            
            # 2. Factor de corrección: 
            # La batería es de 7.4V-8.4V, pero el ADC solo lee hasta ~4V.
            # Multiplicamos por 2 para obtener el voltaje real de la batería.
            voltage_real = chan.voltage * 2.0 

            # 3. Mapeo a porcentaje (6.0V = Crítico, 8.4V = Full)
            self._battery = self.map_voltage_to_percent(voltage_real, 6.0, 8.4)
            
            # (Opcional) Debug en consola de la Pi
            # print(f"[ADC] Pin: {chan.voltage:.2f}V | Real: {voltage_real:.2f}V | {self._battery}%")
            
        except Exception as e:
            # Si el hardware no está conectado, mantenemos el valor simulado
            # o imprimimos un aviso discreto
            pass

        return self._battery

    def simulate_discharge(self):
        """Simula descarga lenta para modo de prueba."""
        self._battery = max(0.0, self._battery - 0.01)

    def get_all(self) -> dict:
        return {
            "battery": round(self.read_battery(), 1),
            "cpu_temp": round(self.read_cpu_temp(), 1),
        }


# =============================================================================
#  GESTOR DE CONEXIONES WEBSOCKET
# =============================================================================

class ConnectionManager:
    """Gestiona múltiples conexiones WebSocket simultáneas."""

    def __init__(self):
        self._active: list[WebSocket] = []

    async def connect(self, ws: WebSocket):
        await ws.accept()
        self._active.append(ws)
        print(f"[WS] Cliente conectado. Total: {len(self._active)}")

    def disconnect(self, ws: WebSocket):
        if ws in self._active:
            self._active.remove(ws)
        print(f"[WS] Cliente desconectado. Total: {len(self._active)}")

    async def broadcast(self, data: dict):
        """Envía un mensaje a todos los clientes conectados."""
        msg = json.dumps(data)
        dead = []
        for ws in self._active:
            try:
                await ws.send_text(msg)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)

    @property
    def count(self) -> int:
        return len(self._active)


# =============================================================================
#  INICIALIZACIÓN DE SUBSISTEMAS
# =============================================================================

print("=" * 60)
print("  NAVI Robot Control — Inicializando subsistemas")
print("=" * 60)

robot     = RobotMotores()
servos    = ServoController()
camera    = VideoStreamer()
telemetry = Telemetry()
ws_manager = ConnectionManager()

# Iniciar cámara en hilo separado
camera.start(CAMERA_INDEX)

print("=" * 60)
print("  Hardware GPIO:  ", "ACTIVO" if HARDWARE_GPIO   else "SIMULACION")
print("  Hardware I2C:   ", "ACTIVO" if HARDWARE_I2C    else "SIMULACION")
print("  Hardware Camara:", "ACTIVO" if HARDWARE_CAMERA else "SIMULACION")
print("=" * 60)


# =============================================================================
#  CLEANUP AL SALIR
# =============================================================================

def _cleanup():
    """Limpieza segura al cerrar la aplicación."""
    print("\n[Cleanup] Deteniendo robot...")
    try:
        robot.cleanup()
    except Exception as e:
        print(f"[Cleanup] Error motores: {e}")
    try:
        servos.cleanup()
    except Exception as e:
        print(f"[Cleanup] Error servos: {e}")
    try:
        camera.stop()
    except Exception as e:
        print(f"[Cleanup] Error camara: {e}")
    print("[Cleanup] Listo. Hasta luego.")

atexit.register(_cleanup)

def _signal_handler(sig, frame):
    # _cleanup()
    # ❌ sys.exit(0)  ← esto conflictúa con uvicorn
    pass  # ✅ dejar que uvicorn maneje el shutdown normalmente

signal.signal(signal.SIGINT,  _signal_handler)
signal.signal(signal.SIGTERM, _signal_handler)


# =============================================================================
#  BÚSQUEDA DEL FRONTEND COMPILADO
# =============================================================================

def buscar_frontend() -> Optional[Path]:
    """
    Busca el frontend compilado (index.html) en varias ubicaciones posibles.
    El frontend se genera con `npm run build` desde el directorio raíz.
    """
    base = Path(__file__).parent
    candidates = [
        base / "static" / "index.html",
        base.parent / "dist" / "index.html",
        base / "dist" / "index.html",
        base / "index.html",
    ]
    for p in candidates:
        if p.exists():
            print(f"[Frontend] Encontrado en: {p}")
            return p
    print("[Frontend] No encontrado. Usa la ruta /api/* directamente.")
    return None

FRONTEND_PATH = buscar_frontend()


# =============================================================================
#  APLICACIÓN FASTAPI
# =============================================================================

app = FastAPI(
    title="NAVI Robot Control",
    description="Control unificado para el robot BLONWINER 2-in-1 RPI (Raspberry Pi 5)",
    version="2.0.0",
)

# ── CORS (permite conexión desde cualquier origen en la red local) ─────────────
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ── Servir archivos estáticos (si existen assets separados) ───────────────────
static_dir = Path(__file__).parent / "static"
if static_dir.exists():
    # Monta assets/* pero NO index.html (se sirve manualmente)
    assets_dir = static_dir / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")


# =============================================================================
#  RUTAS HTTP
# =============================================================================

@app.get("/", response_class=HTMLResponse)
async def index():
    """Sirve el frontend compilado (React + Vite)."""
    if FRONTEND_PATH and FRONTEND_PATH.exists():
        return HTMLResponse(content=FRONTEND_PATH.read_text(encoding="utf-8"))
    # Página de fallback si no hay frontend compilado
    return HTMLResponse(content=_fallback_page())


@app.get("/health")
async def health():
    """Endpoint de verificación de estado del servidor."""
    tele = telemetry.get_all()
    return {
        "status":    "ok",
        "hardware": {
            "gpio":   HARDWARE_GPIO,
            "i2c":    HARDWARE_I2C,
            "camera": HARDWARE_CAMERA,
        },
        "ws_clients": ws_manager.count,
        **tele,
    }


@app.get("/api/status")
async def api_status():
    """Estado completo del robot (motores + servos + telemetría)."""
    tele = telemetry.get_all()
    return {
        "hardware_gpio":   HARDWARE_GPIO,
        "hardware_i2c":    HARDWARE_I2C,
        "hardware_camera": HARDWARE_CAMERA,
        "motores":  robot.estado_dict(),
        "servos":   servos.get_angles(),
        "ws_clients": ws_manager.count,
        **tele,
    }


# ── REST API de Servos (complemento al WebSocket) ─────────────────────────────

@app.post("/api/servo/{channel}/{angle}")
async def move_servo_http(channel: int, angle: float):
    """Mueve un servo a un ángulo específico via HTTP POST."""
    if channel not in SERVO_CONFIG:
        return JSONResponse(
            status_code=400,
            content={"error": f"Canal {channel} no configurado. Canales disponibles: {list(SERVO_CONFIG.keys())}"}
        )
    result = servos.set_angle(channel, angle)
    print(f"[Servo HTTP] CH{channel} -> {angle:.1f}°")
    return result


@app.post("/api/servo/stop/{channel}")
async def stop_servo_http(channel: int):
    """Detiene el PWM de un canal de servo via HTTP POST."""
    if channel not in SERVO_CONFIG:
        return JSONResponse(status_code=400, content={"error": f"Canal {channel} no configurado"})
    servos.stop_channel(channel)
    return {"channel": channel, "stopped": True}


@app.post("/api/servo/center/all")
async def center_all_servos():
    """Centra todos los servos a su posición por defecto."""
    servos.center_all()
    return {"centered": True, "angles": servos.get_angles()}


@app.get("/api/servo/angles")
async def get_servo_angles():
    """Retorna los ángulos actuales de todos los servos."""
    return servos.get_angles()


# ── REST API de Motores ────────────────────────────────────────────────────────

@app.post("/api/motors/stop")
async def stop_motors():
    """Detiene todos los motores DC (coast)."""
    robot.parar_todo()
    return {"stopped": True, "motores": robot.estado_dict()}


@app.post("/api/motors/emergency")
async def emergency_stop():
    """Freno de emergencia en todos los motores."""
    robot.emergencia()
    return {"emergency": True, "motores": robot.estado_dict()}


# ── Video Stream MJPEG ────────────────────────────────────────────────────────

@app.get("/video")
async def video_stream():
    """
    Stream MJPEG desde la cámara del robot.
    URL del stream: http://<ip>:8000/video
    """
    if not HARDWARE_CAMERA:
        return JSONResponse(
            status_code=503,
            content={"error": "Camera not available. Install OpenCV: pip install opencv-python"}
        )
    return StreamingResponse(
        camera.generate_mjpeg(),
        media_type="multipart/x-mixed-replace; boundary=frame"
    )


# =============================================================================
#  WEBSOCKET — CANAL DE CONTROL PRINCIPAL
# =============================================================================

@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    """
    Canal WebSocket principal para control del robot en tiempo real.

    Protocolo de entrada (cliente → servidor):
    {
        "throttle":  float,   // -1.0 a +1.0  (adelante/atrás)
        "steering":  float,   // -1.0 a +1.0  (izquierda/derecha)
        "brake":     bool,    // freno activo
        "emergency": bool,    // parada de emergencia
        "servos":    [        // (opcional) comandos de servo
            {"channel": int, "angle": float}, ...
        ],
        "timestamp": int      // ms epoch del cliente
    }

    Protocolo de respuesta (servidor → cliente):
    {
        "hardware":          bool,
        "frenado":           bool,
        "motores":           { delantero, trasero, direccion },
        "servos":            { 11: {...}, 12: {...}, ... },
        "resultado":         str,
        "battery":           float,
        "cpu_temp":          float,
        "timestamp_server":  float,
        "timestamp_client":  int
    }
    """
    await ws_manager.connect(ws)
    client_addr = ws.client.host if ws.client else "?"

    try:
        # ── Enviar estado inicial al cliente al conectarse ─────────────────────
        tele = telemetry.get_all()
        init_msg = {
            "type":          "init",
            "hardware":      HARDWARE_GPIO,
            "hardware_i2c":  HARDWARE_I2C,
            "hardware_cam":  HARDWARE_CAMERA,
            "frenado":       False,
            "motores":       robot.estado_dict(),
            "servos":        servos.get_angles(),
            "resultado":     "Conectado",
            **tele,
            "timestamp_server": time.time(),
            "timestamp_client": 0,
        }
        await ws.send_text(json.dumps(init_msg))
        print(f"[WS] Cliente {client_addr} conectado — estado inicial enviado")

        # ── Loop principal ─────────────────────────────────────────────────────
        async for raw in ws.iter_text():
            try:
                cmd = json.loads(raw)
            except json.JSONDecodeError:
                continue

            t_client = cmd.get("timestamp", 0)

            # ── Procesar motores DC ────────────────────────────────────────────
            throttle  = float(cmd.get("throttle",  0.0))
            steering  = float(cmd.get("steering",  0.0))
            brake     = bool(cmd.get("brake",     False))
            emergency = bool(cmd.get("emergency", False))

            resultado = robot.procesar_comando(throttle, steering, brake, emergency)

            # ── Procesar servos (si hay comandos) ──────────────────────────────
            servo_cmds = cmd.get("servos", [])
            if servo_cmds:
                servos.set_multiple(servo_cmds)

            # ── Leer telemetría ────────────────────────────────────────────────
            tele = telemetry.get_all()

            # ── Construir respuesta ────────────────────────────────────────────
            response = {
                "hardware":         HARDWARE_GPIO,
                "hardware_i2c":     HARDWARE_I2C,
                "frenado":          brake or emergency,
                "motores":          robot.estado_dict(),
                "servos":           servos.get_angles(),
                "resultado":        resultado,
                **tele,
                "timestamp_server": time.time(),
                "timestamp_client": t_client,
            }
            await ws.send_text(json.dumps(response))

    except WebSocketDisconnect:
        pass
    except Exception as e:
        print(f"[WS] Error con cliente {client_addr}: {e}")
    finally:
        ws_manager.disconnect(ws)
        # ── Seguridad: detener motores al desconectar ─────────────────────────
        robot.parar_todo()
        print(f"[WS] Motores detenidos tras desconexión de {client_addr}")


# =============================================================================
#  PÁGINA DE FALLBACK (cuando no hay frontend compilado)
# =============================================================================

def _fallback_page() -> str:
    """Página HTML de instrucciones cuando no se encuentra el frontend compilado."""
    return """<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>NAVI Backend — Sin Frontend</title>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body {
            font-family: 'Courier New', monospace;
            background: #0f1923; color: #e0e0e0;
            min-height: 100vh; display: flex;
            align-items: center; justify-content: center; padding: 20px;
        }
        .card {
            background: #1a2733; border: 1px solid #2a3f52;
            border-radius: 12px; padding: 32px; max-width: 600px;
            width: 100%; box-shadow: 0 20px 60px rgba(0,0,0,0.5);
        }
        h1 { color: #00d4ff; font-size: 1.5rem; margin-bottom: 8px; }
        p  { color: #90a4ae; margin-bottom: 16px; font-size: 0.9rem; }
        pre {
            background: #0f1923; border: 1px solid #2a3f52;
            border-radius: 8px; padding: 16px;
            font-size: 0.8rem; overflow-x: auto;
            color: #00d4ff; margin-bottom: 12px;
        }
        .ok   { color: #00e676; }
        .warn { color: #ffab00; }
        .badge {
            display: inline-block; padding: 2px 8px;
            border-radius: 4px; font-size: 0.75rem;
            margin: 2px; font-weight: bold;
        }
        .badge-ok   { background: rgba(0,230,118,0.15); color: #00e676; border: 1px solid #00e676; }
        .badge-warn { background: rgba(255,171, 0,0.15); color: #ffab00; border: 1px solid #ffab00; }
        h3 { color: #00d4ff; margin: 16px 0 8px; font-size: 0.95rem; }
        a  { color: #00d4ff; }
    </style>
</head>
<body>
<div class="card">
    <h1>NAVI Robot Control — Backend Activo</h1>
    <p>El servidor FastAPI esta funcionando correctamente.<br>
       El frontend compilado no se encontro en ninguna ruta conocida.</p>

    <h3>Estado del Hardware</h3>
    <div>
""" + f"""
        <span class="badge {'badge-ok' if HARDWARE_GPIO   else 'badge-warn'}">
            GPIO {'ACTIVO' if HARDWARE_GPIO   else 'SIMULACION'}
        </span>
        <span class="badge {'badge-ok' if HARDWARE_I2C    else 'badge-warn'}">
            I2C  {'ACTIVO' if HARDWARE_I2C    else 'SIMULACION'}
        </span>
        <span class="badge {'badge-ok' if HARDWARE_CAMERA else 'badge-warn'}">
            CAM  {'ACTIVO' if HARDWARE_CAMERA else 'SIN CAMARA'}
        </span>
""" + """
    </div>

    <h3>Como compilar el frontend</h3>
    <pre># En tu maquina de desarrollo (o en la Raspberry Pi):
cd /home/brandonv/NAVI_Project/

# Instalar dependencias Node.js (solo la primera vez)
npm install

# Compilar frontend React
npm run build

# El archivo generado es: dist/index.html
# El backend lo buscara automaticamente en:
#   ./static/index.html
#   ../dist/index.html
#   ./dist/index.html
#   ./index.html</pre>

    <h3>APIs disponibles</h3>
    <pre>GET  /health              — Estado del servidor
GET  /api/status          — Estado completo del robot
GET  /video               — Stream MJPEG de la camara
WS   /ws                  — WebSocket de control (20 Hz)
POST /api/servo/{ch}/{ang} — Mover servo via HTTP
POST /api/motors/stop     — Detener motores DC
POST /api/motors/emergency — Freno de emergencia
GET  /docs                — Documentacion FastAPI (Swagger)</pre>

    <p><a href="/docs">Ver documentacion interactiva (Swagger UI)</a></p>
</div>
</body>
</html>"""


# =============================================================================
#  ARRANQUE DEL SERVIDOR
# =============================================================================

# if __name__ == "__main__":
#     import socket

#     # Obtener IP local para mostrar en consola
#     try:
#         s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
#         s.connect(("8.8.8.8", 80))
#         local_ip = s.getsockname()[0]
#         s.close()
#     except Exception:
#         local_ip = "l92.168.0.15"

#     print("\n" + "=" * 60)
#     print("  NAVI Robot Control — Servidor iniciando")
#     print("=" * 60)
#     print(f"  URL local:  http://{local_ip}:8000")
#     print(f"  WebSocket:  ws://{local_ip}:8000/ws")
#     print(f"  Video:      http://{local_ip}:8000/video")
#     print(f"  API Docs:   http://{local_ip}:8000/docs")
#     print(f"  Health:     http://{local_ip}:8000/health")
#     print("=" * 60)
#     print(f"  GPIO:   {'ACTIVO (hardware real)' if HARDWARE_GPIO   else 'SIMULACION (sin hardware)'}")
#     print(f"  I2C:    {'ACTIVO (hardware real)' if HARDWARE_I2C    else 'SIMULACION (sin hardware)'}")
#     print(f"  Camara: {'ACTIVO' if HARDWARE_CAMERA else 'SIN CAMARA'}")
#     print("=" * 60)
#     print("  Presiona Ctrl+C para detener el servidor")
#     print("=" * 60 + "\n")

#     uvicorn.run(
#         app,
#         host="0.0.0.0",
#         port=8000,
#         log_level="warning",
#         access_log=True,
#     )


if __name__ == "__main__":
    import socket, sys

    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        local_ip = s.getsockname()[0]
        s.close()
    except Exception:
        local_ip = "192.168.0.15"  # ← fallback a IP real conocida

    print("\n" + "=" * 60, flush=True)
    print("  NAVI Robot Control — Servidor iniciando", flush=True)
    print("=" * 60, flush=True)
    print(f"  URL local:  http://{local_ip}:8000", flush=True)
    print(f"  WebSocket:  ws://{local_ip}:8000/ws", flush=True)
    print(f"  Video:      http://{local_ip}:8000/video", flush=True)
    print(f"  API Docs:   http://{local_ip}:8000/docs", flush=True)
    print(f"  Health:     http://{local_ip}:8000/health", flush=True)
    print("=" * 60, flush=True)
    print(f"  GPIO:   {'ACTIVO' if HARDWARE_GPIO   else 'SIMULACION'}", flush=True)
    print(f"  I2C:    {'ACTIVO' if HARDWARE_I2C    else 'SIMULACION'}", flush=True)
    print(f"  Camara: {'ACTIVO' if HARDWARE_CAMERA else 'SIN CAMARA'}", flush=True)
    print("=" * 60, flush=True)
    print("  Presiona Ctrl+C para detener el servidor", flush=True)
    print("=" * 60 + "\n", flush=True)
    sys.stdout.flush()

    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8000,
        log_level="warning",  # ← "INFO" → "warning" para menos ruido
        access_log=False,
    )