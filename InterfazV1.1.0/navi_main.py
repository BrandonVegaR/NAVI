"""
╔══════════════════════════════════════════════════════════════╗
║           NAVI ROBOT — Control System Backend               ║
║   Raspberry Pi 5 | FastAPI | PCA9685 + SA8302 + Camera      ║
╚══════════════════════════════════════════════════════════════╝
Servos  : PCA9685 I2C 0x40  → canales 11-15 (BW90S)
Motors  : SA8302 H-Bridge   → GPIO 26/21 | 18/27 | 4/17
Camera  : picamera2 MJPEG   → /video stream
WebSocket: /ws  →  control en tiempo real (20 Hz)
"""

import asyncio, json, time, sys, io, threading
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request
from fastapi.responses import HTMLResponse, StreamingResponse, JSONResponse
from fastapi.templating import Jinja2Templates
import uvicorn, atexit

sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")

# ═══════════════════════════════════════════════════════════════
#  SERVO CONFIGURATION
# ═══════════════════════════════════════════════════════════════
# BW90S @ 50Hz:  counts 115-560  →  562-2734 µs
# Camera ch11: 0-126°  → max count = 115 + (126/180)*445 ≈ 426

def _us(count): return round(count * 20000 / 4096)
_C_MIN, _C_MAX = 115, 560
_C_CAM_MAX = int(_C_MIN + (126 / 180) * (_C_MAX - _C_MIN))   # ≈ 426

SERVO_CFG = {
    11: {"label": "CAMERA",   "max": 126, "min_us": _us(_C_MIN), "max_us": _us(_C_CAM_MAX), "default": 63},
    12: {"label": "ARM-1",    "max": 180, "min_us": _us(_C_MIN), "max_us": _us(_C_MAX),     "default": 90},
    13: {"label": "ARM-2",    "max": 180, "min_us": _us(_C_MIN), "max_us": _us(_C_MAX),     "default": 90},
    14: {"label": "ROTATE",   "max": 180, "min_us": _us(_C_MIN), "max_us": _us(_C_MAX),     "default": 90},
    15: {"label": "GRIPPER",  "max": 180, "min_us": _us(_C_MIN), "max_us": _us(_C_MAX),     "default": 90},
}
servo_angles = {ch: float(cfg["default"]) for ch, cfg in SERVO_CFG.items()}

# ─── Servo hardware init ──────────────────────────────────────
SERVO_OK = False
kit = None
try:
    from adafruit_servokit import ServoKit
    kit = ServoKit(channels=16, frequency=50)
    for ch, c in SERVO_CFG.items():
        kit.servo[ch].set_pulse_width_range(c["min_us"], c["max_us"])
        kit.servo[ch].actuation_range = c["max"]
        kit.servo[ch].angle = c["default"]
    SERVO_OK = True
    print("✓ ServoKit OK — canales 11-15 inicializados")
except Exception as e:
    print(f"✗ ServoKit no disponible: {e}")

# ═══════════════════════════════════════════════════════════════
#  MOTOR CONFIGURATION  (SA8302 H-Bridge, digital HIGH/LOW)
# ═══════════════════════════════════════════════════════════════
# INA HIGH INB LOW  → FORWARD  / RIGHT
# INA LOW  INB HIGH → BACKWARD / LEFT
# INA LOW  INB LOW  → COAST (free spin)
# INA HIGH INB HIGH → BRAKE (active stop)
# NOTE: Direction motor (U4) inverted by physical mount:
#       d_right() → INA LOW INB HIGH
#       d_left()  → INA HIGH INB LOW

PIN_MF_A, PIN_MF_B = 26, 21   # Motor Delantero (U2)
PIN_MT_A, PIN_MT_B = 18, 27   # Motor Trasero   (U3)
PIN_MD_A, PIN_MD_B =  4, 17   # Motor Dirección (U4)

GPIO_OK = False
_p = {}

try:
    from gpiozero.pins.lgpio import LGPIOFactory
    from gpiozero import Device, OutputDevice
    Device.pin_factory = LGPIOFactory()
    for name, num in [("mfa",PIN_MF_A),("mfb",PIN_MF_B),
                       ("mta",PIN_MT_A),("mtb",PIN_MT_B),
                       ("mda",PIN_MD_A),("mdb",PIN_MD_B)]:
        _p[name] = OutputDevice(num)
    GPIO_OK = True
    print("✓ GPIO OK — SA8302 motores inicializados")
except Exception as e:
    print(f"✗ GPIO no disponible: {e}")

def _motor(a, b, fwd=None, brake=False):
    if not GPIO_OK: return
    pa, pb = _p.get(a), _p.get(b)
    if not pa or not pb: return
    if brake:        pa.on();  pb.on()
    elif fwd is True: pa.on(); pb.off()
    elif fwd is False: pa.off(); pb.on()
    else:             pa.off(); pb.off()

def m_fwd():    _motor("mfa","mfb",True);  _motor("mta","mtb",True)
def m_bwd():    _motor("mfa","mfb",False); _motor("mta","mtb",False)
def m_coast():  _motor("mfa","mfb",None);  _motor("mta","mtb",None)
def m_brake():  _motor("mfa","mfb",None,True); _motor("mta","mtb",None,True)
def d_right():  _motor("mda","mdb",False)   # inverted by physical mount
def d_left():   _motor("mda","mdb",True)
def d_center(): _motor("mda","mdb",None)
def e_stop():
    for k in _p.values(): k.on()   # brake all = INA=HIGH INB=HIGH

# ═══════════════════════════════════════════════════════════════
#  CAMERA  (picamera2 MJPEG)
# ═══════════════════════════════════════════════════════════════
CAM_OK     = False
_cam_lock  = threading.Lock()
_latest_jpg: bytes | None = None

try:
    from picamera2 import Picamera2
    from PIL import Image
    _cam = Picamera2()
    _cam.configure(_cam.create_video_configuration(
        main={"size": (1280, 720), "format": "RGB888"},
        controls={"FrameDurationLimits": (33333, 33333)}
    ))
    _cam.start()
    CAM_OK = True
    print("✓ Camera OK — 1280×720 @ 30fps")
except Exception as e:
    print(f"✗ Camera no disponible: {e}")

def _cam_worker():
    global _latest_jpg
    while True:
        try:
            if CAM_OK:
                arr = _cam.capture_array()
                img = Image.fromarray(arr)
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=80)
                with _cam_lock:
                    _latest_jpg = buf.getvalue()
        except Exception:
            pass
        time.sleep(0.033)

if CAM_OK:
    threading.Thread(target=_cam_worker, daemon=True).start()

def _gen_mjpeg():
    while True:
        with _cam_lock:
            jpg = _latest_jpg
        if jpg:
            yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpg + b"\r\n"
        time.sleep(0.033)

# ═══════════════════════════════════════════════════════════════
#  SERVO CONTROL
# ═══════════════════════════════════════════════════════════════
def move_servo(ch: int, angle: float):
    cfg = SERVO_CFG.get(ch)
    if not cfg: return
    angle = round(max(0.0, min(float(cfg["max"]), float(angle))), 1)
    servo_angles[ch] = angle
    if SERVO_OK and kit:
        try: kit.servo[ch].angle = angle
        except Exception: pass

def center_all_servos():
    for ch, cfg in SERVO_CFG.items():
        move_servo(ch, cfg["default"])

# ═══════════════════════════════════════════════════════════════
#  COMMAND PROCESSOR  (called by WebSocket handler)
# ═══════════════════════════════════════════════════════════════
DEADZONE = 0.12

def process_cmd(data: dict):
    # ── Emergency stop ─────────────────────────────────────────
    if data.get("emergency"):
        e_stop()
        return

    # ── Throttle + Brake ───────────────────────────────────────
    throttle = float(data.get("throttle", 0.0))
    if data.get("brake"):
        m_brake()
    elif abs(throttle) > DEADZONE:
        m_fwd() if throttle > 0 else m_bwd()
    else:
        m_coast()

    # ── Steering ───────────────────────────────────────────────
    steering = float(data.get("steering", 0.0))
    if abs(steering) > DEADZONE:
        d_right() if steering > 0 else d_left()
    else:
        d_center()

    # ── Servo angles (keys: s11 … s15) ─────────────────────────
    for ch in SERVO_CFG:
        key = f"s{ch}"
        if key in data:
            move_servo(ch, float(data[key]))

    # ── Center all servos ──────────────────────────────────────
    if data.get("center_all"):
        center_all_servos()

# ═══════════════════════════════════════════════════════════════
#  BATTERY  (placeholder — replace body with ADC read)
# ═══════════════════════════════════════════════════════════════
_bat = 85.0

def read_battery() -> float:
    """
    Stub — replace with real ADC reading.
    Example: INA219 via I2C, or MCP3008 via SPI.
    """
    global _bat
    _bat = max(0.0, _bat - 0.002)   # slow sim drain
    return round(_bat, 1)

# ═══════════════════════════════════════════════════════════════
#  FastAPI APPLICATION
# ═══════════════════════════════════════════════════════════════
app = FastAPI(title="NAVI Control System")
templates = Jinja2Templates(directory="templates")
_clients: list[WebSocket] = []

@app.get("/", response_class=HTMLResponse)
async def root(request: Request):
    return templates.TemplateResponse("navi_index.html", {"request": request})

@app.get("/video")
async def video():
    if CAM_OK and _latest_jpg:
        return StreamingResponse(
            _gen_mjpeg(),
            media_type="multipart/x-mixed-replace; boundary=frame"
        )
    return JSONResponse({"error": "camera_unavailable"}, status_code=503)

@app.get("/api/status")
async def api_status():
    return {
        "hw":           {"servo": SERVO_OK, "gpio": GPIO_OK, "camera": CAM_OK},
        "servo_angles": servo_angles,
        "battery":      read_battery(),
        "ts":           time.time()
    }

@app.websocket("/ws")
async def ws_handler(ws: WebSocket):
    await ws.accept()
    _clients.append(ws)
    print(f"[WS] +1 cliente — total: {len(_clients)}")
    try:
        while True:
            raw  = await ws.receive_text()
            data = json.loads(raw)
            process_cmd(data)
            reply = {
                "servo_angles": servo_angles,
                "hw":           {"servo": SERVO_OK, "gpio": GPIO_OK, "camera": CAM_OK},
                "battery":      read_battery(),
                "ts_server":    time.time(),
                "ts_client":    data.get("ts", 0),
            }
            await ws.send_text(json.dumps(reply))
    except WebSocketDisconnect:
        pass
    except Exception as ex:
        print(f"[WS] Error: {ex}")
    finally:
        if ws in _clients: _clients.remove(ws)
        m_coast(); d_center()   # safety on disconnect
        print(f"[WS] -1 cliente — total: {len(_clients)}")

# ═══════════════════════════════════════════════════════════════
#  CLEANUP & ENTRY
# ═══════════════════════════════════════════════════════════════
def _cleanup():
    print("\n[NAVI] Shutdown...")
    m_coast(); d_center()
    if SERVO_OK and kit:
        for ch, cfg in SERVO_CFG.items():
            try: kit.servo[ch].angle = cfg["default"]
            except Exception: pass

atexit.register(_cleanup)

if __name__ == "__main__":
    bar = "═" * 54
    print(f"\n{bar}")
    print("  NAVI Robot Control System")
    print(f"  Servos  : {'✓ ACTIVO' if SERVO_OK else '✗ SIMULACION'}")
    print(f"  Motores : {'✓ ACTIVO' if GPIO_OK  else '✗ SIMULACION'}")
    print(f"  Camara  : {'✓ ACTIVO' if CAM_OK   else '✗ SIMULACION'}")
    print(f"  URL     : http://192.168.0.15:8000")
    print(f"{bar}\n")
    uvicorn.run(app, host="0.0.0.0", port=8000, log_level="warning")
