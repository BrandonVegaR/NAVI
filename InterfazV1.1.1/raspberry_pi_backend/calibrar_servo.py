#!/usr/bin/env python3
# =============================================================================
#  NAVI Project — Script de Calibración de Servomotores
#  Archivo: raspberry_pi_backend/calibrar_servo.py
#
#  Uso: sudo PYTHONIOENCODING=utf-8 venv/bin/python calibrar_servo.py
#
#  Permite encontrar los valores mínimo y máximo de cuentas PCA9685
#  para cada servomotor individual del robot NAVI.
#
#  Servos del robot:
#    Canal 11 — Cámara         (rango 0° - 126°)
#    Canal 12 — Brazo Art. 1   (rango 0° - 180°)
#    Canal 13 — Brazo Art. 2   (rango 0° - 180°)
#    Canal 14 — Rotación Pinza (rango 0° - 180°)
#    Canal 15 — Abrir/Cerrar   (rango 0° - 180°)
# =============================================================================

from __future__ import annotations

import sys
import io
import time

# Forzar UTF-8
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding="utf-8")
sys.stderr = io.TextIOWrapper(sys.stderr.buffer, encoding="utf-8")

# ── Detectar hardware ─────────────────────────────────────────────────────────
try:
    import board
    import busio
    from adafruit_pca9685 import PCA9685
    HARDWARE = True
except ImportError as e:
    print(f"[ERROR] No se puede importar libreria I2C: {e}")
    print("  Instala con: pip install adafruit-blinka adafruit-circuitpython-pca9685")
    sys.exit(1)

# =============================================================================
#  CONFIGURACIÓN
# =============================================================================

# Canales disponibles en el robot NAVI
SERVO_CHANNELS = {
    11: "Camara         (max 126°)",
    12: "Brazo Art. 1   (max 180°)",
    13: "Brazo Art. 2   (max 180°)",
    14: "Rotacion Pinza (max 180°)",
    15: "Abrir/Cerrar   (max 180°)",
}

# Valores calibrados conocidos (punto de partida)
SERVO_MIN_COUNT = 115   # ~562 us → 0° estable
SERVO_MAX_COUNT = 560   # ~2734 us → 180°
PCA_FREQUENCY   = 50    # Hz

# =============================================================================
#  INICIALIZACIÓN PCA9685
# =============================================================================

def init_pca():
    """Inicializa el PCA9685."""
    try:
        i2c = busio.I2C(board.SCL, board.SDA)
        pca = PCA9685(i2c)
        pca.frequency = PCA_FREQUENCY
        print(f"[OK] PCA9685 inicializado @ {PCA_FREQUENCY} Hz")
        return pca
    except Exception as e:
        print(f"[ERROR] No se pudo inicializar PCA9685: {e}")
        print("  Verifica:")
        print("  1. Conexion I2C (SDA GPIO2, SCL GPIO3)")
        print("  2. i2cdetect -y 1  (debe mostrar 0x40)")
        print("  3. sudo raspi-config → Interface Options → I2C → Enable")
        sys.exit(1)

# =============================================================================
#  FUNCIONES DE CONTROL
# =============================================================================

def count_to_us(count: int) -> float:
    """Convierte cuenta PCA9685 a microsegundos."""
    return count * (20_000.0 / 4096.0)

def us_to_count(us: float) -> int:
    """Convierte microsegundos a cuenta PCA9685."""
    return int(us / (20_000.0 / 4096.0))

def set_count(pca, channel: int, count: int):
    """Envía un valor de cuenta directamente al canal PCA9685."""
    count = max(0, min(4095, count))
    pca.channels[channel].duty_cycle = count << 4

def set_angle(pca, channel: int, angle: float,
              min_count: int = SERVO_MIN_COUNT,
              max_count: int = SERVO_MAX_COUNT,
              max_angle: float = 180.0):
    """Mueve el servo a un ángulo (usando los límites dados)."""
    angle  = max(0.0, min(max_angle, angle))
    count  = int(min_count + (angle / max_angle) * (max_count - min_count))
    set_count(pca, channel, count)
    return count

def stop_channel(pca, channel: int):
    """Detiene el PWM del canal (servo sin par)."""
    pca.channels[channel].duty_cycle = 0

# =============================================================================
#  MODO INTERACTIVO DE CALIBRACIÓN
# =============================================================================

def calibrar_canal(pca, channel: int):
    """Calibración interactiva para un canal específico."""
    nombre = SERVO_CHANNELS.get(channel, f"Canal {channel}")

    print(f"\n{'=' * 60}")
    print(f"  CALIBRANDO: {nombre} (Canal {channel})")
    print(f"{'=' * 60}")
    print(f"  Frecuencia: {PCA_FREQUENCY} Hz")
    print(f"  Valores actuales: MIN={SERVO_MIN_COUNT}, MAX={SERVO_MAX_COUNT}")
    print()
    print("  Comandos disponibles:")
    print("    <numero>    — Mover a esa cuenta PCA9685 (0-4095)")
    print("    a <angulo>  — Mover a ese angulo (0-180)")
    print("    scan        — Escaneo automatico 90→150 cuentas")
    print("    test        — Prueba MIN/CENTRO/MAX")
    print("    sweep       — Barrido completo MIN→MAX→MIN")
    print("    stop        — Detener señal PWM")
    print("    info        — Tabla de referencia")
    print("    q           — Volver al menu principal")
    print(f"{'=' * 60}")

    min_encontrado: int | None = None
    max_encontrado: int | None = None

    try:
        while True:
            try:
                cmd_raw = input("\n  Cuenta/Comando > ").strip()
            except (EOFError, KeyboardInterrupt):
                break

            if not cmd_raw:
                continue

            cmd = cmd_raw.lower()

            # ── Salir ─────────────────────────────────────────────────────────
            if cmd == "q":
                break

            # ── Detener PWM ───────────────────────────────────────────────────
            elif cmd == "stop":
                stop_channel(pca, channel)
                print("  [OK] PWM detenido (servo sin par)")

            # ── Mover a ángulo ────────────────────────────────────────────────
            elif cmd.startswith("a "):
                try:
                    angle = float(cmd[2:])
                    count = set_angle(pca, channel, angle)
                    us    = count_to_us(count)
                    print(f"  [OK] Angulo {angle:.1f}° -> Cuenta {count} ({us:.1f} us)")
                except ValueError:
                    print("  [ERR] Angulo invalido. Ejemplo: a 90")

            # ── Escaneo automático ────────────────────────────────────────────
            elif cmd == "scan":
                print("\n  --- Escaneo 90 → 150 cuentas ---")
                print("  Observa el servo. Nota donde empieza a moverse ESTABLE.")
                print("  Presiona Ctrl+C para detener.\n")
                try:
                    for c in range(90, 151):
                        us = count_to_us(c)
                        print(f"  Cuenta: {c:4d}  ({us:7.1f} us)", end="  ")
                        set_count(pca, channel, c)
                        time.sleep(1.2)
                        respuesta = input("¿Estable? (s/n/jitter/q): ").strip().lower()
                        if respuesta == "q":
                            break
                        if respuesta == "s" and min_encontrado is None:
                            min_encontrado = c
                            print(f"  >>> MINIMO ESTABLE guardado: {c}")
                except KeyboardInterrupt:
                    print("\n  Escaneo detenido.")

            # ── Prueba MIN/CENTRO/MAX ─────────────────────────────────────────
            elif cmd == "test":
                mn = min_encontrado or SERVO_MIN_COUNT
                mx = max_encontrado or SERVO_MAX_COUNT
                mid = (mn + mx) // 2
                print(f"\n  Test: MIN={mn} | MID={mid} | MAX={mx}")
                for lbl, cnt in [("MIN", mn), ("MID", mid), ("MAX", mx)]:
                    print(f"  -> {lbl} = {cnt} ({count_to_us(cnt):.0f} us)")
                    set_count(pca, channel, cnt)
                    time.sleep(2.0)
                print(f"\n  Resultado sugerido:")
                print(f"    SERVO_MIN_COUNT = {mn}")
                print(f"    SERVO_MAX_COUNT = {mx}")

            # ── Barrido completo ──────────────────────────────────────────────
            elif cmd == "sweep":
                mn = min_encontrado or SERVO_MIN_COUNT
                mx = max_encontrado or SERVO_MAX_COUNT
                print(f"\n  Barrido: {mn} → {mx} → {mn}")
                try:
                    for c in list(range(mn, mx + 1, 5)) + list(range(mx, mn - 1, -5)):
                        set_count(pca, channel, c)
                        time.sleep(0.05)
                    print("  Barrido completo.")
                except KeyboardInterrupt:
                    print("\n  Barrido detenido.")

            # ── Tabla de referencia ───────────────────────────────────────────
            elif cmd == "info":
                print("\n  Tabla de referencia PCA9685 @ 50 Hz:")
                print("  " + "-" * 38)
                print("  {:>6}  {:>10}  {:>8}".format("Cuenta", "Pulso (us)", "Angulo"))
                print("  " + "-" * 38)
                refs = [
                    (100, "Limite bajo (problematico)"),
                    (SERVO_MIN_COUNT, "0° (calibrado)"),
                    (115, "0° (referencia)"),
                    (220, "~45°"),
                    (337, "~90° (centro)"),
                    (450, "~135°"),
                    (SERVO_MAX_COUNT, "180° (calibrado)"),
                ]
                for cnt, nota in refs:
                    us    = count_to_us(cnt)
                    angle = (cnt - SERVO_MIN_COUNT) / (SERVO_MAX_COUNT - SERVO_MIN_COUNT) * 180
                    print(f"  {cnt:>6}  {us:>10.1f}  {angle:>8.1f}°  ← {nota}")
                print()

            # ── Mover a cuenta numérica ───────────────────────────────────────
            else:
                try:
                    count = int(cmd_raw)
                    if 0 <= count <= 4095:
                        us = count_to_us(count)
                        set_count(pca, channel, count)
                        angle_approx = (count - SERVO_MIN_COUNT) / (SERVO_MAX_COUNT - SERVO_MIN_COUNT) * 180
                        angle_approx = max(0.0, min(180.0, angle_approx))
                        print(f"  [OK] Cuenta {count} ({us:.1f} us, ~{angle_approx:.1f}°)")
                    else:
                        print("  [ERR] Cuenta fuera de rango (0-4095)")
                except ValueError:
                    print(f"  [ERR] Comando desconocido: '{cmd_raw}'")
                    print("       Escribe un numero de cuenta, 'a <angulo>', o 'scan'")

    except KeyboardInterrupt:
        pass
    finally:
        stop_channel(pca, channel)

    # Resumen final
    if min_encontrado or max_encontrado:
        mn = min_encontrado or SERVO_MIN_COUNT
        mx = max_encontrado or SERVO_MAX_COUNT
        print(f"\n{'=' * 60}")
        print(f"  RESULTADO DE CALIBRACION — Canal {channel} ({nombre})")
        print(f"{'=' * 60}")
        print(f"  SERVO_MIN_COUNT = {mn}  ({count_to_us(mn):.0f} us)")
        print(f"  SERVO_MAX_COUNT = {mx}  ({count_to_us(mx):.0f} us)")
        print(f"  Actualiza main.py → SERVO_CONFIG o SERVO_MIN/MAX_COUNT")
        print(f"{'=' * 60}")


# =============================================================================
#  MENÚ PRINCIPAL
# =============================================================================

def mostrar_menu(pca):
    """Menú principal de selección de canal."""
    print("\n" + "=" * 60)
    print("  NAVI Project — Calibracion de Servomotores PCA9685")
    print("=" * 60)
    print(f"  Frecuencia: {PCA_FREQUENCY} Hz")
    print(f"  MIN count: {SERVO_MIN_COUNT}  ({count_to_us(SERVO_MIN_COUNT):.0f} us)")
    print(f"  MAX count: {SERVO_MAX_COUNT}  ({count_to_us(SERVO_MAX_COUNT):.0f} us)")
    print()
    print("  Canales del robot NAVI:")
    for ch, nombre in SERVO_CHANNELS.items():
        print(f"    [{ch}] {nombre}")
    print()
    print("  Otros comandos:")
    print("    [0-15] — Cualquier canal PCA9685")
    print("    [a]    — Mover todos a posicion inicial")
    print("    [s]    — Detener todos los canales")
    print("    [q]    — Salir")
    print("=" * 60)

    try:
        while True:
            try:
                cmd = input("\n  Selecciona canal (o comando) > ").strip().lower()
            except (EOFError, KeyboardInterrupt):
                break

            if cmd == "q":
                break

            elif cmd == "a":
                print("  Moviendo todos los servos a posicion inicial...")
                for ch in SERVO_CHANNELS:
                    if ch == 11:
                        count = set_angle(pca, ch, 63, max_angle=126)
                    else:
                        count = set_angle(pca, ch, 90)
                    print(f"    Canal {ch} -> 90° (cuenta {count})")
                print("  [OK] Todos posicionados")

            elif cmd == "s":
                print("  Deteniendo todos los canales...")
                for ch in range(16):
                    stop_channel(pca, ch)
                print("  [OK] Todos detenidos")

            else:
                try:
                    ch = int(cmd)
                    if 0 <= ch <= 15:
                        calibrar_canal(pca, ch)
                        mostrar_menu(pca)  # Mostrar menú de nuevo tras calibrar
                    else:
                        print("  [ERR] Canal fuera de rango (0-15)")
                except ValueError:
                    print(f"  [ERR] Comando no reconocido: '{cmd}'")

    except KeyboardInterrupt:
        pass


# =============================================================================
#  PUNTO DE ENTRADA
# =============================================================================

def main():
    print("  Iniciando calibracion de servos...")
    pca = init_pca()

    try:
        mostrar_menu(pca)
    finally:
        print("\n  Apagando todos los canales...")
        for ch in range(16):
            stop_channel(pca, ch)
        pca.deinit()
        print("  PCA9685 desinicializado. Hasta luego.")


if __name__ == "__main__":
    main()
