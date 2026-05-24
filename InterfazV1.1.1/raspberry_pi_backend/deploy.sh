#!/usr/bin/env bash
# =============================================================================
#  NAVI Project — Script de Despliegue
#  Uso: ./deploy.sh [--build] [--install] [--start]
#
#  Sin argumentos: realiza build + copia + inicia servidor
#  --build   : Solo compila el frontend
#  --install : Solo instala dependencias Python
#  --start   : Solo inicia el servidor (asume build ya hecho)
#  --dev     : Modo desarrollo (uvicorn con --reload)
# =============================================================================

set -e

# ── Colores ───────────────────────────────────────────────────────────────────
RED='\033[0;31m'
GREEN='\033[0;32m'
CYAN='\033[0;36m'
YELLOW='\033[1;33m'
NC='\033[0m' # Sin color

# ── Directorios ───────────────────────────────────────────────────────────────
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"
BACKEND_DIR="$SCRIPT_DIR"
STATIC_DIR="$BACKEND_DIR/static"
VENV_DIR="$BACKEND_DIR/venv"
DIST_DIR="$PROJECT_DIR/dist"

echo -e "${CYAN}"
echo "============================================================"
echo "  NAVI Robot Control — Script de Despliegue"
echo "  Proyecto: $PROJECT_DIR"
echo "  Backend:  $BACKEND_DIR"
echo "============================================================"
echo -e "${NC}"

# ── Funciones ─────────────────────────────────────────────────────────────────

function do_build() {
    echo -e "${CYAN}[1/3] Compilando frontend React...${NC}"
    cd "$PROJECT_DIR"

    if [ ! -f "package.json" ]; then
        echo -e "${RED}ERROR: No se encontró package.json en $PROJECT_DIR${NC}"
        exit 1
    fi

    if [ ! -d "node_modules" ]; then
        echo -e "${YELLOW}  Instalando dependencias npm...${NC}"
        npm install
    fi

    npm run build
    echo -e "${GREEN}  ✓ Frontend compilado en: $DIST_DIR${NC}"

    # Copiar frontend compilado a static/
    echo -e "${CYAN}  Copiando a static/...${NC}"
    mkdir -p "$STATIC_DIR"
    cp -r "$DIST_DIR/"* "$STATIC_DIR/"
    echo -e "${GREEN}  ✓ Copiado a: $STATIC_DIR${NC}"
}

function do_install() {
    echo -e "${CYAN}[2/3] Instalando dependencias Python...${NC}"
    cd "$BACKEND_DIR"

    # Crear entorno virtual si no existe
    if [ ! -d "$VENV_DIR" ]; then
        echo -e "${YELLOW}  Creando entorno virtual...${NC}"
        python3 -m venv "$VENV_DIR"
        echo -e "${GREEN}  ✓ Entorno virtual creado en: $VENV_DIR${NC}"
    fi

    # Instalar dependencias del sistema necesarias para lgpio
    echo -e "${YELLOW}  Verificando dependencias del sistema...${NC}"
    sudo apt-get install -y python3-dev swig liblgpio-dev python3-lgpio 2>/dev/null || true

    # Activar entorno e instalar paquetes
    source "$VENV_DIR/bin/activate"
    pip install --upgrade pip
    pip install -r requirements.txt
    echo -e "${GREEN}  ✓ Dependencias Python instaladas${NC}"
}

function do_start() {
    echo -e "${CYAN}[3/3] Iniciando servidor NAVI...${NC}"
    cd "$BACKEND_DIR"

    if [ ! -d "$VENV_DIR" ]; then
        echo -e "${RED}ERROR: Entorno virtual no encontrado. Ejecuta ./deploy.sh --install${NC}"
        exit 1
    fi

    # Obtener IP local
    LOCAL_IP=$(hostname -I | awk '{print $1}')
    echo -e "${GREEN}"
    echo "  ============================================"
    echo "  Servidor NAVI iniciando..."
    echo "  URL:       http://$LOCAL_IP:8000"
    echo "  WebSocket: ws://$LOCAL_IP:8000/ws"
    echo "  Video:     http://$LOCAL_IP:8000/video"
    echo "  Docs API:  http://$LOCAL_IP:8000/docs"
    echo "  ============================================"
    echo -e "${NC}"

    if [ "$1" == "--dev" ]; then
        # Modo desarrollo con recarga automática
        echo -e "${YELLOW}  Modo desarrollo (--reload activo)${NC}"
        sudo PYTHONIOENCODING=utf-8 "$VENV_DIR/bin/python" -m uvicorn main:app \
            --host 0.0.0.0 \
            --port 8000 \
            --reload \
            --log-level info
    else
        # Modo producción
        sudo PYTHONIOENCODING=utf-8 "$VENV_DIR/bin/python" main.py
    fi
}

# ── Procesar argumentos ────────────────────────────────────────────────────────

case "$1" in
    --build)
        do_build
        ;;
    --install)
        do_install
        ;;
    --start)
        do_start "$2"
        ;;
    --dev)
        do_start --dev
        ;;
    "")
        # Sin argumentos: flujo completo
        do_build
        do_install
        do_start
        ;;
    *)
        echo -e "${RED}Argumento desconocido: $1${NC}"
        echo ""
        echo "Uso:"
        echo "  ./deploy.sh           — Build + Install + Start (flujo completo)"
        echo "  ./deploy.sh --build   — Solo compilar frontend"
        echo "  ./deploy.sh --install — Solo instalar dependencias Python"
        echo "  ./deploy.sh --start   — Solo iniciar servidor"
        echo "  ./deploy.sh --dev     — Iniciar en modo desarrollo (--reload)"
        exit 1
        ;;
esac
