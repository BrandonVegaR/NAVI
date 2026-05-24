# main.py


from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse
from fastapi.templating import Jinja2Templates
import board
import busio
from adafruit_pca9685 import PCA9685
import uvicorn
import atexit

# ──────────────────────────────────────────────
#  Configuración del Hardware
# ──────────────────────────────────────────────

# Inicializar I2C y PCA9685
i2c = busio.I2C(board.SCL, board.SDA)
pca = PCA9685(i2c)
pca.frequency = 50  # 50 Hz para servos

# Constantes del servo
SERVO_MIN_COUNT = 120   # Cuenta mínima (0°)
SERVO_MAX_COUNT = 560   # Cuenta máxima (180°)
SERVO_MIN_ANGLE = 0
SERVO_MAX_ANGLE = 180
PCA_CHANNELS    = 16

# Estado de cada canal: ángulo actual
channel_states = {}
for ch in range(PCA_CHANNELS):
    channel_states[ch] = {
        "angle": 90,
        "active": False
    }

# Canal seleccionado actualmente
selected_channel = 0


# ──────────────────────────────────────────────
#  Funciones de conversión
# ──────────────────────────────────────────────

def angle_to_count(angle: float) -> int:
    """
    Convierte un ángulo (0-180) a cuentas del PCA9685 (100-560).
    """
    angle = max(SERVO_MIN_ANGLE, min(SERVO_MAX_ANGLE, angle))
    count = SERVO_MIN_COUNT + (angle / SERVO_MAX_ANGLE) * (
        SERVO_MAX_COUNT - SERVO_MIN_COUNT
    )
    return int(count)


def count_to_duty_cycle(count: int) -> int:
    """
    Convierte cuentas de 12 bits (0-4095) a valor de 16 bits (0-65535)
    que espera la librería adafruit_pca9685.
    
    duty_cycle_16bit = count_12bit << 4
    """
    return count << 4


def set_servo_angle(channel: int, angle: float) -> dict:
    """
    Mueve el servo del canal indicado al ángulo especificado.
    Retorna un dict con la info del movimiento.
    """
    angle = max(SERVO_MIN_ANGLE, min(SERVO_MAX_ANGLE, angle))
    count = angle_to_count(angle)
    duty = count_to_duty_cycle(count)

    # Enviar señal PWM al canal
    pca.channels[channel].duty_cycle = duty

    # Actualizar estado
    channel_states[channel]["angle"] = angle
    channel_states[channel]["active"] = True

    return {
        "channel": channel,
        "angle": angle,
        "count": count,
        "duty_cycle_16bit": duty
    }


def stop_channel(channel: int):
    """
    Detiene la señal PWM de un canal (duty_cycle = 0).
    """
    pca.channels[channel].duty_cycle = 0
    channel_states[channel]["active"] = False


def cleanup():
    """Apagar todos los canales y deinicializar."""
    print("\n🔌 Apagando todos los servos...")
    for ch in range(PCA_CHANNELS):
        pca.channels[ch].duty_cycle = 0
    pca.deinit()
    print("✅ PCA9685 deinicializado correctamente.")


# Registrar limpieza al cerrar
atexit.register(cleanup)


# ──────────────────────────────────────────────
#  Aplicación FastAPI
# ──────────────────────────────────────────────

app = FastAPI(
    title="Servo Controller PCA9685",
    description="Control de 16 servos via PCA9685 en Raspberry Pi 5"
)

templates = Jinja2Templates(directory="templates")


# ── Página principal ──────────────────────────

@app.get("/", response_class=HTMLResponse)
async def index(request: Request):
    """Sirve la interfaz web principal."""
    return templates.TemplateResponse(
        "index.html",
        {
            "request": request,
            "channels": PCA_CHANNELS,
            "min_angle": SERVO_MIN_ANGLE,
            "max_angle": SERVO_MAX_ANGLE
        }
    )


# ── API: Estado general ──────────────────────

@app.get("/api/status")
async def get_status():
    """Retorna el estado de todos los canales."""
    return {
        "selected_channel": selected_channel,
        "channels": channel_states,
        "config": {
            "frequency": pca.frequency,
            "min_count": SERVO_MIN_COUNT,
            "max_count": SERVO_MAX_COUNT,
            "min_angle": SERVO_MIN_ANGLE,
            "max_angle": SERVO_MAX_ANGLE
        }
    }


# ── API: Seleccionar canal ───────────────────

@app.post("/api/channel/{channel}")
async def select_channel_endpoint(channel: int):
    """Selecciona un canal como activo en la interfaz."""
    global selected_channel

    if not (0 <= channel < PCA_CHANNELS):
        return {"error": f"Canal inválido. Usa 0-{PCA_CHANNELS - 1}"}

    selected_channel = channel
    return {
        "selected_channel": selected_channel,
        "angle": channel_states[channel]["angle"],
        "active": channel_states[channel]["active"]
    }


# ── API: Mover servo ─────────────────────────

@app.post("/api/servo/{channel}/{angle}")
async def move_servo(channel: int, angle: float):
    """Mueve el servo del canal especificado al ángulo dado."""
    if not (0 <= channel < PCA_CHANNELS):
        return {"error": f"Canal inválido. Usa 0-{PCA_CHANNELS - 1}"}
    if not (SERVO_MIN_ANGLE <= angle <= SERVO_MAX_ANGLE):
        return {"error": f"Ángulo inválido. Usa {SERVO_MIN_ANGLE}-{SERVO_MAX_ANGLE}"}

    result = set_servo_angle(channel, angle)
    print(f"🔧 Canal {channel} → {angle}° (count: {result['count']})")
    return result


# ── API: Detener canal ───────────────────────

@app.post("/api/stop/{channel}")
async def stop_servo(channel: int):
    """Detiene la señal PWM del canal."""
    if not (0 <= channel < PCA_CHANNELS):
        return {"error": f"Canal inválido. Usa 0-{PCA_CHANNELS - 1}"}

    stop_channel(channel)
    print(f"⏹️  Canal {channel} detenido")
    return {"channel": channel, "stopped": True}


# ── API: Detener todos ───────────────────────

@app.post("/api/stop-all")
async def stop_all_servos():
    """Detiene todos los canales PWM."""
    for ch in range(PCA_CHANNELS):
        stop_channel(ch)
    print("⏹️  Todos los canales detenidos")
    return {"stopped_all": True}


# ── API: Centrar servo ───────────────────────

@app.post("/api/center/{channel}")
async def center_servo(channel: int):
    """Centra el servo del canal a 90°."""
    if not (0 <= channel < PCA_CHANNELS):
        return {"error": f"Canal inválido. Usa 0-{PCA_CHANNELS - 1}"}

    result = set_servo_angle(channel, 90)
    print(f"🎯 Canal {channel} centrado a 90°")
    return result


# ──────────────────────────────────────────────
#  Arranque del servidor
# ──────────────────────────────────────────────

if __name__ == "__main__":
    print("=" * 50)
    print("🤖 Servo Controller - PCA9685")
    print(f"📡 Frecuencia PWM: {pca.frequency} Hz")
    print(f"📊 Cuentas: {SERVO_MIN_COUNT} - {SERVO_MAX_COUNT}")
    print(f"🔄 Ángulos: {SERVO_MIN_ANGLE}° - {SERVO_MAX_ANGLE}°")
    print(f"📺 Canales: {PCA_CHANNELS}")
    print("=" * 50)
    print("🌐 Abriendo en http://192.168.0.15:8000")
    print("=" * 50)

    uvicorn.run(
        app,
        host="192.168.0.15",
        port=8000,
        log_level="info"
    )