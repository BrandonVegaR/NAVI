# NAVI Robot Control — Backend

> Backend Python para el robot NAVI sobre **Raspberry Pi 5**

## Estructura

```
raspberry_pi_backend/
├── main.py            ← Servidor principal (FastAPI + WebSocket + GPIO + I2C + Cámara)
├── calibrar_servo.py  ← Script interactivo de calibración de servos
├── requirements.txt   ← Dependencias Python
├── deploy.sh          ← Script de despliegue automatizado
└── static/            ← Frontend compilado (generado por npm run build)
    └── index.html
```

## Instalación rápida

```bash
# 1. Entrar al directorio del backend
cd ~/NAVI_Project/raspberry_pi_backend

# 2. Crear entorno virtual
python3 -m venv venv
source venv/bin/activate

# 3. Instalar dependencias del sistema
sudo apt update
sudo apt install -y python3-dev swig liblgpio-dev python3-lgpio

# 4. Instalar dependencias Python
pip install -r requirements.txt

# 5. Habilitar I2C (si no lo has hecho)
sudo raspi-config
# → Interface Options → I2C → Enable

# 6. Compilar el frontend (desde el directorio raíz del proyecto)
cd ~/NAVI_Project
npm install
npm run build

# 7. Iniciar el servidor
cd raspberry_pi_backend
sudo PYTHONIOENCODING=utf-8 venv/bin/python main.py
```

## Despliegue con script automático

```bash
cd raspberry_pi_backend
chmod +x deploy.sh

./deploy.sh           # Flujo completo: build + install + start
./deploy.sh --build   # Solo compilar frontend
./deploy.sh --install # Solo instalar dependencias
./deploy.sh --start   # Solo iniciar servidor
./deploy.sh --dev     # Modo desarrollo con recarga automática
```

## API Endpoints

| Método | Ruta                         | Descripción                              |
|--------|------------------------------|------------------------------------------|
| GET    | `/`                          | Frontend web (React)                     |
| GET    | `/health`                    | Estado del servidor y hardware           |
| GET    | `/api/status`                | Estado completo (motores + servos)       |
| WS     | `/ws`                        | WebSocket control en tiempo real (20 Hz) |
| GET    | `/video`                     | Stream MJPEG de la cámara                |
| POST   | `/api/servo/{channel}/{angle}` | Mover servo via HTTP                   |
| POST   | `/api/servo/stop/{channel}`  | Detener canal servo                      |
| POST   | `/api/servo/center/all`      | Centrar todos los servos                 |
| GET    | `/api/servo/angles`          | Ángulos actuales de los servos           |
| POST   | `/api/motors/stop`           | Detener motores DC                       |
| POST   | `/api/motors/emergency`      | Freno de emergencia                      |
| GET    | `/docs`                      | Swagger UI (documentación interactiva)   |

## Protocolo WebSocket

### Cliente → Servidor (cada 50ms / 20 Hz)

```json
{
    "throttle":  0.75,
    "steering": -0.5,
    "brake":     false,
    "emergency": false,
    "servos": [
        {"channel": 11, "angle": 63},
        {"channel": 12, "angle": 120}
    ],
    "timestamp": 1700000000000
}
```

### Servidor → Cliente (respuesta inmediata)

```json
{
    "hardware":      true,
    "hardware_i2c":  true,
    "frenado":       false,
    "motores": {
        "delantero": {"nombre": "Delantero (U2)", "gpio_a": 26, "gpio_b": 21, "estado": "ADELANTE", "in_a": true, "in_b": false},
        "trasero":   {"nombre": "Trasero (U3)",   "gpio_a": 18, "gpio_b": 27, "estado": "ADELANTE", "in_a": true, "in_b": false},
        "direccion": {"nombre": "Direccion (U4)", "gpio_a": 4,  "gpio_b": 17, "estado": "PARADO",   "in_a": false,"in_b": false}
    },
    "servos": {
        "11": {"angle": 63,  "active": true,  "name": "Camara",         "min": 0, "max": 126},
        "12": {"angle": 120, "active": true,  "name": "Brazo Art. 1",   "min": 0, "max": 180},
        "13": {"angle": 90,  "active": false, "name": "Brazo Art. 2",   "min": 0, "max": 180},
        "14": {"angle": 90,  "active": false, "name": "Rotacion Pinza", "min": 0, "max": 180},
        "15": {"angle": 90,  "active": false, "name": "Abrir/Cerrar",   "min": 0, "max": 180}
    },
    "resultado":        "Avanzar | Centro",
    "battery":          82.5,
    "cpu_temp":         45.2,
    "timestamp_server": 1700000000.123,
    "timestamp_client": 1700000000000
}
```

## Configuración de Hardware

### Motores DC (SA8302 H-Bridge)

| Motor       | Driver     | GPIO IN-A | GPIO IN-B |
|-------------|------------|-----------|-----------|
| Delantero   | SA8302 U2  | GPIO 26   | GPIO 21   |
| Trasero     | SA8302 U3  | GPIO 18   | GPIO 27   |
| Dirección   | SA8302 U4  | GPIO 04   | GPIO 17   |

### Servomotores (PCA9685 via I2C)

| Canal | Servo           | Rango  | Posición inicial |
|-------|-----------------|--------|-----------------|
| 11    | Cámara          | 0-126° | 63°             |
| 12    | Brazo Art. 1    | 0-180° | 90°             |
| 13    | Brazo Art. 2    | 0-180° | 90°             |
| 14    | Rotación Pinza  | 0-180° | 90°             |
| 15    | Abrir/Cerrar    | 0-180° | 90°             |

### Video Stream

- **URL del stream**: `http://<ip_raspberry>:8000/video`
- **Formato**: MJPEG (compatible con la mayoría de navegadores)
- **Resolución**: 640×480 @ 20 FPS (configurable en `main.py`)
- **Cámara**: Primera cámara USB detectada (`/dev/video0`)

Para cámaras PiCamera Module 3, instalar picamera2:
```bash
sudo apt install python3-picamera2
```

## Calibración de Servos

```bash
sudo PYTHONIOENCODING=utf-8 venv/bin/python calibrar_servo.py
```

El script interactivo permite:
- Mover el servo a cualquier cuenta PCA9685 (0-4095)
- Escanear el rango estable del servo
- Guardar los valores calibrados MIN/MAX
- Hacer barrido completo para verificar el rango de movimiento

## Modo Simulación

Si el backend se ejecuta en una PC (sin hardware GPIO/I2C), funciona en **modo simulación**:
- Las llamadas GPIO no producen errores
- El estado de los motores se actualiza virtualmente
- Los servos responden a comandos sin mover hardware real
- Útil para desarrollo y pruebas del frontend

## Seguridad

- **Stop automático**: Al desconectarse un cliente WebSocket, todos los motores se detienen
- **Freno de emergencia**: Endpoint `/api/motors/emergency` y comando `emergency: true` en WS
- **Zona muerta 15%**: Joystick valores menores al 15% se ignoran
- **Signal handlers**: `SIGINT`/`SIGTERM` limpian GPIO antes de salir
- **atexit**: Cleanup garantizado al cerrar Python normalmente
