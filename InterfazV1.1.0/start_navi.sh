#!/bin/bash
# NAVI Robot Control System — Launch Script
# Run from ~/NAVI_Project directory
# Usage: bash start_navi.sh

cd "$(dirname "$0")"

# Activate virtual environment
if [ -f "../env/bin/activate" ]; then
    source ../env/bin/activate
elif [ -f "env/bin/activate" ]; then
    source env/bin/activate
fi

export PYTHONIOENCODING=utf-8

echo "═══════════════════════════════════════"
echo "  NAVI Robot Control System"
echo "  http://192.168.0.15:8000"
echo "═══════════════════════════════════════"

sudo PYTHONIOENCODING=utf-8 "$(which python3)" navi_main.py
