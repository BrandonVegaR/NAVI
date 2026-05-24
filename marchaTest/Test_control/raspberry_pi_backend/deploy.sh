#!/bin/bash
# ─────────────────────────────────────────────────
# BLONWINER RC Control — Script de Deploy
# Compila el frontend y lo copia al backend
# ─────────────────────────────────────────────────

set -e

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

echo "═══════════════════════════════════════════════"
echo "  BLONWINER — Deploy Script"
echo "═══════════════════════════════════════════════"
echo ""

# 1. Compilar frontend
echo "[1/3] Compilando frontend..."
cd "$PROJECT_DIR"
npm run build
echo "  ✓ Frontend compilado"

# 2. Copiar al backend
echo "[2/3] Copiando frontend al backend..."
mkdir -p "$SCRIPT_DIR/static"
cp "$PROJECT_DIR/dist/index.html" "$SCRIPT_DIR/static/index.html"
echo "  ✓ Copiado a $SCRIPT_DIR/static/index.html"

# 3. Iniciar servidor
echo "[3/3] Iniciando servidor..."
echo ""
cd "$SCRIPT_DIR"
python3 main.py
