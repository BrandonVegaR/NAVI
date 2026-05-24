#!/usr/bin/env python3
"""
BLONWINER 2in1 RPI Robot — Servidor WebSocket + FastAPI
Raspberry Pi 5 / Debian Trixie
Librería GPIO: gpiozero (backend lgpio)

Mapeo de chips y GPIOs (según esquema eléctrico):
  U2 (SA8302) → Motor Delantero  → GPIO26 (IN-A) | GPIO21 (IN-B)
  U3 (SA8302) → Motor Trasero    → GPIO18 (IN-A) | GPIO27 (IN-B)
  U4 (SA8302) → Motor Dirección  → GPIO04 (IN-A) | GPIO17 (IN-B)

Tabla de verdad SA8302 H-Bridge:
  INA=HIGH, INB=LOW  → Motor ADELANTE  (o DERECHA en dirección)
  INA=LOW,  INB=HIGH → Motor ATRÁS     (o IZQUIERDA en dirección)
  INA=LOW,  INB=LOW  → Motor LIBRE     (coast)
  INA=HIGH, INB=HIGH → Motor FRENADO   (brake)

Instalación:
  sudo apt install python3-gpiozero python3-lgpio
  pip install fastapi uvicorn[standard]

Uso:
  1) Primero compila el frontend:  cd .. && npm run build
  2) Copia el build:               cp dist/index.html raspberry_pi_backend/static/index.html
     (o simplemente ejecuta y el backend lo busca automáticamente en ../dist/)
  3) Inicia el servidor:           python main.py
  4) Abre http://<IP_RASPBERRY>:8000
"""

import sys
import json
import signal
import asyncio
import time
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import HTMLResponse, JSONResponse

# ──────────────────────────────────────────────
#  Detección de hardware GPIO
# ──────────────────────────────────────────────
HARDWARE_DISPONIBLE = False

try:
    from gpiozero import OutputDevice
    # Intentar acceder al GPIO para confirmar que estamos en RPi
    test = OutputDevice(26, active_high=True, initial_value=False)
    test.close()
    HARDWARE_DISPONIBLE = True
    print("[INFO] Hardware GPIO detectado — Modo REAL")
except Exception as e:
    print(f"[INFO] GPIO no disponible ({e}) — Modo SIMULACIÓN")


# ──────────────────────────────────────────────
#  Configuración de pines (según esquema PDF)
# ──────────────────────────────────────────────
PIN_MF_A = 26   # INA del SA8302 U2 → Motor Delantero
PIN_MF_B = 21   # INB del SA8302 U2 → Motor Delantero

PIN_MT_A = 18   # INA del SA8302 U3 → Motor Trasero
PIN_MT_B = 27   # INB del SA8302 U3 → Motor Trasero

PIN_MD_A = 4    # INA del SA8302 U4 → Motor Dirección
PIN_MD_B = 17   # INB del SA8302 U4 → Motor Dirección


# ──────────────────────────────────────────────
#  Clase: Motor SA8302 H-Bridge
# ──────────────────────────────────────────────
class MotorSA8302:
    """
    Controla un motor DC mediante el driver H-Bridge SA8302.
    Solo control digital (sin PWM): adelante, atrás, frenar, parar.
    """

    def __init__(self, pin_a: int, pin_b: int, nombre: str = "Motor"):
        self.nombre = nombre
        self.pin_a_num = pin_a
        self.pin_b_num = pin_b
        self.estado = "PARADO"
        self.in_a = False
        self.in_b = False

        if HARDWARE_DISPONIBLE:
            self._pin_a = OutputDevice(pin_a, active_high=True, initial_value=False)
            self._pin_b = OutputDevice(pin_b, active_high=True, initial_value=False)
        else:
            self._pin_a = None
            self._pin_b = None

        print(f"[{self.nombre}] Inicializado → GPIO{pin_a} (A) | GPIO{pin_b} (B)")

    def adelante(self):
        """INA=HIGH, INB=LOW → Motor gira hacia adelante / derecha."""
        if HARDWARE_DISPONIBLE:
            self._pin_a.on()
            self._pin_b.off()
        self.in_a = True
        self.in_b = False
        self.estado = "ADELANTE"

    def atras(self):
        """INA=LOW, INB=HIGH → Motor gira hacia atrás / izquierda."""
        if HARDWARE_DISPONIBLE:
            self._pin_a.off()
            self._pin_b.on()
        self.in_a = False
        self.in_b = True
        self.estado = "ATRÁS"

    def frenar(self):
        """INA=HIGH, INB=HIGH → Freno activo (brake)."""
        if HARDWARE_DISPONIBLE:
            self._pin_a.on()
            self._pin_b.on()
        self.in_a = True
        self.in_b = True
        self.estado = "FRENADO"

    def parar(self):
        """INA=LOW, INB=LOW → Motor libre (coast)."""
        if HARDWARE_DISPONIBLE:
            self._pin_a.off()
            self._pin_b.off()
        self.in_a = False
        self.in_b = False
        self.estado = "PARADO"

    def cerrar(self):
        """Libera los pines GPIO."""
        self.parar()
        if HARDWARE_DISPONIBLE:
            self._pin_a.close()
            self._pin_b.close()
        print(f"[{self.nombre}] GPIO liberados.")

    def get_info(self) -> dict:
        return {
            "nombre": self.nombre,
            "gpio_a": self.pin_a_num,
            "gpio_b": self.pin_b_num,
            "estado": self.estado,
            "in_a": self.in_a,
            "in_b": self.in_b,
        }


# ──────────────────────────────────────────────
#  Clase: Robot — Control de los 3 motores
# ──────────────────────────────────────────────
class RobotMotores:
    """
    Controla los 3 motores DC del robot BLONWINER.
      Motor Delantero  (U2 — GPIO26/21) → Tracción delantera
      Motor Trasero    (U3 — GPIO18/27) → Tracción trasera
      Motor Dirección  (U4 — GPIO04/17) → Dirección izq/der
    """

    def __init__(self):
        print("=" * 55)
        print("  BLONWINER — Iniciando control de motores SA8302")
        print("=" * 55)
        self.motor_delantero = MotorSA8302(PIN_MF_A, PIN_MF_B, "Delantero (U2)")
        self.motor_trasero   = MotorSA8302(PIN_MT_A, PIN_MT_B, "Trasero (U3)")
        self.motor_direccion = MotorSA8302(PIN_MD_A, PIN_MD_B, "Dirección (U4)")
        self.frenado = False
        print("=" * 55)
        print("  ✓ Motores listos.")
        print("=" * 55)

    # ── Movimientos compuestos ──

    def avanzar(self):
        """Ambos motores de tracción hacia adelante."""
        self.frenado = False
        self.motor_delantero.adelante()
        self.motor_trasero.adelante()

    def retroceder(self):
        """Ambos motores de tracción hacia atrás."""
        self.frenado = False
        self.motor_delantero.atras()
        self.motor_trasero.atras()

    def girar_derecha(self):
        """Motor de dirección gira a la derecha (INA=LOW, INB=HIGH)."""
        self.motor_direccion.atras()

    def girar_izquierda(self):
        """Motor de dirección gira a la izquierda (INA=HIGH, INB=LOW)."""
        self.motor_direccion.adelante()

    def centrar_direccion(self):
        """Motor de dirección se detiene (ruedas rectas)."""
        self.motor_direccion.parar()

    def detener_traccion(self):
        """Motores de tracción en modo libre (coast)."""
        self.frenado = False
        self.motor_delantero.parar()
        self.motor_trasero.parar()

    def detener_todo(self):
        """Todos los motores en modo libre."""
        self.frenado = False
        self.motor_delantero.parar()
        self.motor_trasero.parar()
        self.motor_direccion.parar()

    def frenar(self):
        """Freno activo en motores de tracción (brake)."""
        self.frenado = True
        self.motor_delantero.frenar()
        self.motor_trasero.frenar()
        self.motor_direccion.parar()

    def emergencia(self):
        """Freno de emergencia en TODOS los motores."""
        self.frenado = True
        self.motor_delantero.frenar()
        self.motor_trasero.frenar()
        self.motor_direccion.frenar()

    def cerrar(self):
        """Libera todos los GPIO."""
        print("\n[ROBOT] Cerrando motores y liberando GPIO...")
        self.motor_delantero.cerrar()
        self.motor_trasero.cerrar()
        self.motor_direccion.cerrar()
        print("[ROBOT] ✓ GPIO liberados correctamente.\n")

    def procesar_comando(self, data: dict) -> str:
        """
        Procesa un comando recibido del frontend.

        Formato esperado:
        {
            "throttle": float (-1.0 a 1.0),   → negativo=atrás, positivo=adelante
            "steering": float (-1.0 a 1.0),   → negativo=izquierda, positivo=derecha
            "brake": bool,                      → freno activo
            "emergency": bool                   → parada de emergencia
        }
        """
        emergency = data.get("emergency", False)
        brake = data.get("brake", False)
        throttle = data.get("throttle", 0.0)
        steering = data.get("steering", 0.0)

        # Zona muerta para evitar comandos accidentales
        DEADZONE = 0.15

        # ── Emergencia ──
        if emergency:
            self.emergencia()
            return "🚨 EMERGENCIA — Todos frenados"

        # ── Freno ──
        if brake:
            self.frenar()
            return "🛑 FRENO ACTIVO"

        # ── Tracción (throttle) ──
        if throttle > DEADZONE:
            self.avanzar()
            accion_traccion = "⬆ Avanzar"
        elif throttle < -DEADZONE:
            self.retroceder()
            accion_traccion = "⬇ Retroceder"
        else:
            self.detener_traccion()
            accion_traccion = "— Neutro"

        # ── Dirección (steering) ──
        if steering > DEADZONE:
            self.girar_derecha()
            accion_direccion = "➡ Derecha"
        elif steering < -DEADZONE:
            self.girar_izquierda()
            accion_direccion = "⬅ Izquierda"
        else:
            self.centrar_direccion()
            accion_direccion = "⬌ Centro"

        return f"{accion_traccion} | {accion_direccion}"

    def get_estado(self) -> dict:
        return {
            "hardware": HARDWARE_DISPONIBLE,
            "frenado": self.frenado,
            "motores": {
                "delantero": self.motor_delantero.get_info(),
                "trasero": self.motor_trasero.get_info(),
                "direccion": self.motor_direccion.get_info(),
            }
        }


# ──────────────────────────────────────────────
#  Búsqueda inteligente del frontend
# ──────────────────────────────────────────────
def buscar_frontend() -> Optional[Path]:
    """
    Busca el index.html del frontend compilado en múltiples ubicaciones.
    Como usamos vite-plugin-singlefile, todo está en un solo index.html.
    """
    base = Path(__file__).parent
    candidatos = [
        base / "static" / "index.html",     # Carpeta local static/
        base / "static" / "dist" / "index.html",
        base.parent / "dist" / "index.html", # Build de Vite en ../dist/
        base / "index.html",                 # Mismo directorio
    ]
    for path in candidatos:
        if path.exists():
            print(f"[INFO] Frontend encontrado: {path}")
            return path

    print("[AVISO] No se encontró el frontend compilado.")
    print("  Opciones para solucionarlo:")
    print(f"  1) Compila el frontend: cd {base.parent} && npm run build")
    print(f"  2) Copia el resultado:  mkdir -p {base / 'static'} && cp {base.parent / 'dist' / 'index.html'} {base / 'static' / 'index.html'}")
    print(f"  3) O simplemente ejecuta el build y el backend lo encontrará en ../dist/")
    return None


# ──────────────────────────────────────────────
#  FastAPI + WebSocket Server
# ──────────────────────────────────────────────
app = FastAPI(title="BLONWINER RC Control")
robot = RobotMotores()
frontend_path = buscar_frontend()


@app.get("/")
async def root():
    """Sirve el frontend (single-file HTML) o muestra instrucciones."""
    if frontend_path and frontend_path.exists():
        html_content = frontend_path.read_text(encoding="utf-8")
        return HTMLResponse(content=html_content)

    # Página de fallback con instrucciones
    return HTMLResponse(content="""
    <!DOCTYPE html>
    <html lang="es">
    <head>
        <meta charset="UTF-8">
        <meta name="viewport" content="width=device-width, initial-scale=1.0">
        <title>BLONWINER — Setup</title>
        <style>
            * { margin: 0; padding: 0; box-sizing: border-box; }
            body {
                font-family: 'Segoe UI', system-ui, sans-serif;
                background: #0a0e17;
                color: #e2e8f0;
                display: flex;
                align-items: center;
                justify-content: center;
                min-height: 100vh;
                padding: 2rem;
            }
            .card {
                background: rgba(30, 41, 59, 0.6);
                border: 1px solid rgba(51, 65, 85, 0.5);
                border-radius: 1rem;
                padding: 2rem;
                max-width: 600px;
                width: 100%;
            }
            .logo {
                display: flex;
                align-items: center;
                gap: 0.75rem;
                margin-bottom: 1.5rem;
            }
            .logo-icon {
                width: 48px; height: 48px;
                background: linear-gradient(135deg, #3b82f6, #06b6d4);
                border-radius: 12px;
                display: flex; align-items: center; justify-content: center;
                color: white; font-weight: 900; font-size: 18px;
            }
            .logo h1 { font-size: 1.5rem; }
            .logo small { color: #64748b; font-size: 0.75rem; }
            .status {
                display: flex; align-items: center; gap: 0.5rem;
                background: rgba(34, 197, 94, 0.1);
                border: 1px solid rgba(34, 197, 94, 0.3);
                border-radius: 0.5rem;
                padding: 0.75rem 1rem;
                margin-bottom: 1.5rem;
                color: #22c55e;
                font-size: 0.875rem;
            }
            .status .dot {
                width: 8px; height: 8px;
                background: #22c55e;
                border-radius: 50%;
                animation: pulse 2s infinite;
            }
            @keyframes pulse {
                0%, 100% { opacity: 1; }
                50% { opacity: 0.5; }
            }
            .warning {
                background: rgba(245, 158, 11, 0.1);
                border: 1px solid rgba(245, 158, 11, 0.3);
                border-radius: 0.5rem;
                padding: 1rem;
                margin-bottom: 1.5rem;
                color: #f59e0b;
            }
            .warning h3 { margin-bottom: 0.5rem; }
            code {
                display: block;
                background: rgba(0,0,0,0.3);
                border-radius: 0.375rem;
                padding: 0.75rem 1rem;
                margin: 0.5rem 0;
                font-family: 'Fira Code', monospace;
                font-size: 0.8rem;
                color: #93c5fd;
                overflow-x: auto;
            }
            .steps { color: #94a3b8; line-height: 1.8; }
            .steps li { margin-bottom: 0.25rem; }
            .endpoint {
                display: flex;
                justify-content: space-between;
                padding: 0.5rem 0;
                border-bottom: 1px solid rgba(51, 65, 85, 0.3);
                font-size: 0.85rem;
            }
            .endpoint .method { color: #22c55e; font-weight: 600; font-family: monospace; }
            .endpoint .path { color: #93c5fd; font-family: monospace; }
            .endpoint .desc { color: #64748b; }
        </style>
    </head>
    <body>
        <div class="card">
            <div class="logo">
                <div class="logo-icon">BW</div>
                <div>
                    <h1>BLONWINER</h1>
                    <small>RC Motor Control · SA8302 · Raspberry Pi 5</small>
                </div>
            </div>

            <div class="status">
                <div class="dot"></div>
                Backend activo — WebSocket listo en /ws
            </div>

            <div class="warning">
                <h3>⚠️ Frontend no encontrado</h3>
                <p style="font-size: 0.85rem; margin-bottom: 0.5rem;">
                    Compila e instala el frontend con estos comandos:
                </p>
                <code>cd /ruta/al/proyecto && npm run build</code>
                <code>mkdir -p raspberry_pi_backend/static</code>
                <code>cp dist/index.html raspberry_pi_backend/static/index.html</code>
                <p style="font-size: 0.8rem; margin-top: 0.75rem; color: #94a3b8;">
                    Luego reinicia este servidor. El frontend se detectará automáticamente.
                </p>
            </div>

            <h3 style="margin-bottom: 0.75rem; font-size: 0.9rem;">Endpoints disponibles:</h3>
            <div class="endpoint">
                <span class="method">GET</span>
                <span class="path">/</span>
                <span class="desc">Frontend (esta página)</span>
            </div>
            <div class="endpoint">
                <span class="method">GET</span>
                <span class="path">/api/status</span>
                <span class="desc">Estado del robot</span>
            </div>
            <div class="endpoint">
                <span class="method">WS</span>
                <span class="path">/ws</span>
                <span class="desc">Control en tiempo real</span>
            </div>
        </div>
    </body>
    </html>
    """)


@app.get("/api/status")
async def status():
    return {
        "ok": True,
        "hardware": HARDWARE_DISPONIBLE,
        "robot": robot.get_estado(),
    }


@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    client = websocket.client
    print(f"[WS] Cliente conectado: {client}")

    try:
        while True:
            # Recibir comando del frontend
            raw = await websocket.receive_text()
            t_recv = time.time()

            try:
                data = json.loads(raw)
            except json.JSONDecodeError:
                await websocket.send_text(json.dumps({"error": "JSON inválido"}))
                continue

            # Medir timestamp del cliente para calcular latencia
            t_client = data.get("timestamp", 0)

            # Procesar comando
            resultado = robot.procesar_comando(data)

            # Responder con estado actualizado
            estado = robot.get_estado()
            estado["resultado"] = resultado
            estado["timestamp_server"] = t_recv
            estado["timestamp_client"] = t_client

            await websocket.send_text(json.dumps(estado))

    except WebSocketDisconnect:
        print(f"[WS] Cliente desconectado: {client}")
        robot.detener_todo()
        print("[WS] Motores detenidos por seguridad (desconexión).")

    except Exception as e:
        print(f"[WS] Error: {e}")
        robot.detener_todo()


# ──────────────────────────────────────────────
#  Salida segura con Ctrl+C
# ──────────────────────────────────────────────
def salida_segura(sig, frame):
    print("\n[INFO] Interrupción recibida (Ctrl+C)")
    robot.cerrar()
    sys.exit(0)

signal.signal(signal.SIGINT, salida_segura)


# ──────────────────────────────────────────────
#  Punto de entrada
# ──────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn

    # Obtener la IP local para mostrarla
    import socket
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        local_ip = s.getsockname()[0]
        s.close()
    except Exception:
        local_ip = "192.168.0.15"

    print(f"\n{'═' * 55}")
    print("  BLONWINER RC Control — Servidor WebSocket")
    print(f"  Hardware GPIO: {'✓ ACTIVO' if HARDWARE_DISPONIBLE else '✗ SIMULACIÓN'}")
    print(f"  Frontend:      {'✓ Cargado' if frontend_path else '✗ No encontrado'}")
    print(f"  URL: http://{local_ip}:8000")
    print(f"{'═' * 55}\n")

    uvicorn.run(app, host="192.168.0.15", port=8000)
