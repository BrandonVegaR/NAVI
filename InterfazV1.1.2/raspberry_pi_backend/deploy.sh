#!/bin/bash
# ═══════════════════════════════════════════════════════════════════════════════
#  NAVI_Project — Script de Despliegue
#  Compila el frontend, copia al backend y arranca el servidor
# ═══════════════════════════════════════════════════════════════════════════════

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(dirname "$SCRIPT_DIR")"

echo "═══════════════════════════════════════════════════════"
echo "  NAVI — Deploy Script"
echo "═══════════════════════════════════════════════════════"

# ── Paso 1: Compilar frontend ────────────────────────────────────────────────
echo ""
echo "[1/3] Compilando frontend..."

cd "$PROJECT_ROOT"

if [ ! -d "node_modules" ]; then
    echo "  Instalando dependencias npm..."
    npm install
fi

npm run build

if [ ! -f "dist/index.html" ]; then
    echo "  ERROR: No se generó dist/index.html"
    exit 1
fi

echo "  Frontend compilado correctamente."

# ── Paso 2: Copiar al backend ────────────────────────────────────────────────
echo ""
echo "[2/3] Copiando frontend al backend..."

mkdir -p "$SCRIPT_DIR/static"
cp "$PROJECT_ROOT/dist/index.html" "$SCRIPT_DIR/static/index.html"

FILE_SIZE=$(du -h "$SCRIPT_DIR/static/index.html" | cut -f1)
echo "  Copiado: static/index.html ($FILE_SIZE)"

# ── Paso 3: Iniciar servidor ────────────────────────────────────────────────
echo ""
echo "[3/3] Iniciando servidor backend..."
echo ""

cd "$SCRIPT_DIR"

# Detectar entorno virtual
if [ -d "venv" ]; then
    echo "  Usando entorno virtual: venv/"
    PYTHON="sudo PYTHONIOENCODING=utf-8 venv/bin/python"
elif [ -d "../venv" ]; then
    echo "  Usando entorno virtual: ../venv/"
    PYTHON="sudo PYTHONIOENCODING=utf-8 ../venv/bin/python"
else
    echo "  Usando Python del sistema"
    PYTHON="sudo PYTHONIOENCODING=utf-8 python3"
fi

# Ejecutar con sudo (requerido para GPIO e I2C)
$PYTHON main.py
