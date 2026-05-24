# BLONWINER RC Control — Raspberry Pi 5

## Arquitectura del Sistema

```
┌────────────────────────────────────────────────┐
│                 Raspberry Pi 5                 │
│                                                │
│  ┌──────────────┐    ┌──────────────────────┐  │
│  │   FastAPI     │    │   GPIO (gpiozero)    │  │
│  │   WebSocket   │◄──►│                      │  │
│  │   :8000       │    │  GPIO26/21 → U2 (MF) │  │
│  │              │    │  GPIO18/27 → U3 (MT) │  │
│  │  ┌─────────┐ │    │  GPIO04/17 → U4 (MD) │  │
│  │  │index.html│ │    │                      │  │
│  │  │(frontend)│ │    └──────────┬───────────┘  │
│  │  └─────────┘ │               │              │
│  └──────┬───────┘               │              │
│         │                       │              │
└─────────┼───────────────────────┼──────────────┘
          │ WiFi                  │ Cables
          ▼                       ▼
    ┌───────────┐        ┌────────────────┐
    │  Browser  │        │  3x SA8302     │
    │  (Phone/  │        │  H-Bridge      │
    │   Laptop) │        │  ├── Motor Del.│
    └───────────┘        │  ├── Motor Tra.│
                         │  └── Motor Dir.│
                         └────────────────┘
```

## Motores y GPIO

| Motor            | Chip SA8302 | IN-A (GPIO) | IN-B (GPIO) | Función                    |
|------------------|-------------|-------------|-------------|----------------------------|
| Motor Delantero  | U2          | GPIO 26     | GPIO 21     | Tracción: adelante / atrás |
| Motor Trasero    | U3          | GPIO 18     | GPIO 27     | Tracción: adelante / atrás |
| Motor Dirección  | U4          | GPIO 04     | GPIO 17     | Dirección: izq / der       |

## Tabla de Verdad SA8302

| IN-A  | IN-B  | Acción             |
|-------|-------|--------------------|
| HIGH  | LOW   | Motor ADELANTE     |
| LOW   | HIGH  | Motor ATRÁS        |
| LOW   | LOW   | Motor LIBRE (coast)|
| HIGH  | HIGH  | Motor FRENADO      |

## Instalación en Raspberry Pi 5 (Debian Trixie)

### 1. Dependencias del sistema
```bash
sudo apt update
sudo apt install python3-gpiozero python3-lgpio python3-pip
```

### 2. Dependencias Python
```bash
pip install fastapi uvicorn[standard]
```

### 3. Compilar el Frontend
Desde un PC con Node.js (o en la propia RPi si tienes Node):
```bash
cd /ruta/al/proyecto
npm install
npm run build
```

### 4. Copiar frontend al backend
```bash
mkdir -p raspberry_pi_backend/static
cp dist/index.html raspberry_pi_backend/static/index.html
```

> **Nota:** Usamos `vite-plugin-singlefile`, así que todo el frontend
> se empaqueta en un solo `index.html` (CSS + JS inlineados).
> Solo necesitas copiar ese archivo.

### 5. Ejecutar el servidor
```bash
cd raspberry_pi_backend
python3 main.py
```

### 6. Acceder desde el navegador
Abre `http://<IP_DE_TU_RPI>:8000` desde cualquier dispositivo en la misma red.

## Uso Rápido (todo en un comando)

```bash
cd /ruta/al/proyecto
npm run build && \
mkdir -p raspberry_pi_backend/static && \
cp dist/index.html raspberry_pi_backend/static/index.html && \
cd raspberry_pi_backend && \
python3 main.py
```

## Modo Simulación

Si ejecutas el backend en un PC sin GPIO (para desarrollo/pruebas),
automáticamente se activa el modo **SIMULACIÓN**:
- Los motores reportan estados pero no controlan pines
- Puedes probar toda la interfaz sin hardware

## Estructura de archivos

```
proyecto/
├── src/                          # Frontend React
│   ├── App.tsx                   # Componente principal
│   ├── main.tsx                  # Entry point
│   ├── index.css                 # Estilos Tailwind
│   └── components/
│       ├── Joystick.tsx          # Joystick de acelerador/dirección
│       ├── BrakePedal.tsx        # Pedal de freno
│       ├── MotorCard.tsx         # Tarjeta de estado del motor
│       └── CommandLog.tsx        # Historial de comandos
│
├── raspberry_pi_backend/
│   ├── main.py                   # Backend FastAPI + gpiozero
│   ├── static/
│   │   └── index.html            # Frontend compilado (copiar de dist/)
│   └── README.md                 # Este archivo
│
├── index.html                    # HTML template (dev)
├── package.json
├── vite.config.ts
└── tsconfig.json
```

## Protocolo WebSocket

El frontend envía comandos JSON a 20Hz:

```json
{
  "throttle": 0.75,      // -1.0 (atrás) a 1.0 (adelante)
  "steering": -0.5,      // -1.0 (izquierda) a 1.0 (derecha)
  "brake": false,         // true = freno activo (H/H)
  "emergency": false,     // true = parada de emergencia
  "timestamp": 1234567890 // Para calcular latencia
}
```

El backend responde con el estado actual:

```json
{
  "hardware": true,
  "frenado": false,
  "motores": {
    "delantero": {
      "nombre": "Delantero (U2)",
      "gpio_a": 26,
      "gpio_b": 21,
      "estado": "ADELANTE",
      "in_a": true,
      "in_b": false
    },
    "trasero": { ... },
    "direccion": { ... }
  },
  "resultado": "⬆ Avanzar | ⬌ Centro",
  "timestamp_server": 1234567890.123,
  "timestamp_client": 1234567890
}
```
