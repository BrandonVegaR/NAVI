#!/bin/bash
# ═══════════════════════════════════════════════════════════════════════════════
#  NAVI_Project — Script de Configuración para Raspberry Pi 5
#  Instala todas las dependencias necesarias del sistema y Python
# ═══════════════════════════════════════════════════════════════════════════════

set -e

echo "═══════════════════════════════════════════════════════"
echo "  NAVI — Configuracion de Raspberry Pi 5"
echo "═══════════════════════════════════════════════════════"

# ── Paso 1: Dependencias del sistema ────────────────────────────────────────
echo ""
echo "[1/5] Instalando dependencias del sistema..."
sudo apt update
sudo apt install -y \
    python3-dev \
    python3-venv \
    python3-pip \
    python3-gpiozero \
    python3-lgpio \
    python3-picamera2 \
    python3-pil \
    swig \
    liblgpio-dev \
    i2c-tools

# ── Paso 2: Verificar I2C ──────────────────────────────────────────────────
echo ""
echo "[2/5] Verificando I2C..."
if sudo i2cdetect -y 1 2>/dev/null | grep -q "40"; then
    echo "  PCA9685 detectado en 0x40"
else
    echo "  AVISO: PCA9685 no detectado en bus I2C"
    echo "  Ejecuta: sudo raspi-config -> Interface Options -> I2C -> Enable"
fi

# ── Paso 3: Crear entorno virtual ──────────────────────────────────────────
echo ""
echo "[3/5] Configurando entorno virtual Python..."

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

if [ ! -d "venv" ]; then
    python3 -m venv venv --system-site-packages
    echo "  Entorno virtual creado (con paquetes del sistema)"
else
    echo "  Entorno virtual ya existe"
fi

# ── Paso 4: Instalar dependencias Python ───────────────────────────────────
echo ""
echo "[4/5] Instalando dependencias Python..."
source venv/bin/activate

pip install --upgrade pip

# Instalar dependencias del requirements.txt
pip install fastapi uvicorn[standard]

# Intentar instalar lgpio (puede fallar si ya está vía sistema)
pip install lgpio 2>/dev/null || echo "  lgpio: usando version del sistema"

# Adafruit para PCA9685
pip install adafruit-blinka adafruit-circuitpython-pca9685 adafruit-circuitpython-busdevice

# Utilidades
pip install psutil Jinja2

echo "  Dependencias Python instaladas"

# ── Paso 5: Verificación ──────────────────────────────────────────────────
echo ""
echo "[5/5] Verificando instalacion..."

echo -n "  gpiozero: "
python3 -c "import gpiozero; print('OK')" 2>/dev/null || echo "FALLO"

echo -n "  lgpio: "
python3 -c "import lgpio; print('OK')" 2>/dev/null || echo "FALLO"

echo -n "  fastapi: "
python3 -c "import fastapi; print('OK')" 2>/dev/null || echo "FALLO"

echo -n "  board (blinka): "
python3 -c "import board; print('OK')" 2>/dev/null || echo "FALLO"

echo -n "  PCA9685: "
python3 -c "from adafruit_pca9685 import PCA9685; print('OK')" 2>/dev/null || echo "FALLO"

echo -n "  picamera2: "
python3 -c "import picamera2; print('OK')" 2>/dev/null || echo "FALLO (opcional)"

echo -n "  psutil: "
python3 -c "import psutil; print('OK')" 2>/dev/null || echo "FALLO (opcional)"

deactivate

echo ""
echo "═══════════════════════════════════════════════════════"
echo "  Configuracion completada!"
echo ""
echo "  Para iniciar el servidor:"
echo "    cd $SCRIPT_DIR"
echo "    sudo PYTHONIOENCODING=utf-8 venv/bin/python main.py"
echo ""
echo "  O usar el script de deploy:"
echo "    chmod +x deploy.sh"
echo "    ./deploy.sh"
echo "═══════════════════════════════════════════════════════"
