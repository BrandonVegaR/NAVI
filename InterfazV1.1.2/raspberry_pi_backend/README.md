# NAVI Backend — Raspberry Pi 5

Backend unificado para el robot BLONWINER: control de motores DC (SA8302), servomotores (PCA9685) y video streaming (picamera2).

## Arquitectura

```
Cliente (Navegador)
    │
    ├── WebSocket /ws (20 Hz)
    │     ├── Envía: { throttle, steering, brake, emergency, servos, timestamp }
    │     └── Recibe: { motores, servos, battery, resultado, timestamps }
    │
    ├── GET /video/stream (MJPEG continuo)
    │
    ├── GET /api/status
    ├── POST /api/servo/{channel}/{angle}
    ├── POST /api/emergency
    └── GET / (frontend HTML)
    
    │
    ▼
Raspberry Pi 5 (FastAPI + Uvicorn)
    │
    ├── gpiozero + lgpio → SA8302 H-Bridge → 3 Motores DC
    ├── adafruit-blinka → PCA9685 I2C → 5 Servomotores
    └── picamera2 → MJPEG Streaming
```

## Instalación rápida

```bash
# 1. En la Raspberry Pi:
cd raspberry_pi_backend/
chmod +x setup_rpi.sh
./setup_rpi.sh

# 2. Copiar el frontend compilado:
mkdir -p static/
cp ../dist/index.html static/index.html

# 3. Iniciar:
sudo PYTHONIOENCODING=utf-8 venv/bin/python main.py
```

## Hardware

| Componente | Pins | Función |
|---|---|---|
| Motor Delantero (U2) | GPIO26/21 | Tracción adelante/atrás |
| Motor Trasero (U3) | GPIO18/27 | Tracción adelante/atrás |
| Motor Dirección (U4) | GPIO4/17 | Dirección izquierda/derecha |
| Servo CH11 | PCA9685 | Cámara (0°–126°) |
| Servo CH12 | PCA9685 | Brazo Art. 1 (0°–180°) |
| Servo CH13 | PCA9685 | Brazo Art. 2 (0°–180°) |
| Servo CH14 | PCA9685 | Rotación Pinza (0°–180°) |
| Servo CH15 | PCA9685 | Abrir/Cerrar (0°–180°) |

## Protocolo WebSocket

### Cliente → Servidor
```json
{
    "throttle": 0.75,
    "steering": -0.5,
    "brake": false,
    "emergency": false,
    "servos": [{"channel": 12, "angle": 90}],
    "timestamp": 1700000000
}
```

### Servidor → Cliente
```json
{
    "hardware": true,
    "hardware_pca": true,
    "frenado": false,
    "motores": {
        "delantero": {"nombre": "Delantero (U2)", "gpio_a": 26, "gpio_b": 21, "estado": "ADELANTE", "in_a": true, "in_b": false},
        "trasero": {"nombre": "Trasero (U3)", "gpio_a": 18, "gpio_b": 27, "estado": "ADELANTE", "in_a": true, "in_b": false},
        "direccion": {"nombre": "Dirección (U4)", "gpio_a": 4, "gpio_b": 17, "estado": "PARADO", "in_a": false, "in_b": false}
    },
    "servos": {
        "11": {"angle": 63, "active": true, "config": {"name": "camera", "label": "Camara", "min": 0, "max": 126, "default": 63}},
        "12": {"angle": 90, "active": true, "config": {...}},
        ...
    },
    "battery": -1,
    "resultado": "Avanzar | Centro",
    "timestamp_server": 1700000000.123,
    "timestamp_client": 1700000000
}
```

## Seguridad

- Desconexión WebSocket → todos los motores se detienen
- Señales SIGINT/SIGTERM → cleanup de GPIO + PCA9685
- Zona muerta 15% en joysticks
- `atexit` registra cleanup automático
