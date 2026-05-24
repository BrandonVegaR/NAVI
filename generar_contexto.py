import os

# CONFIGURACIÓN: Carpetas y archivos que el script va a ignorar para no saturar el contexto
CARPETAS_IGNORADAS = {
    '.git', 'node_modules', '__pycache__', '.pytest_cache', 
    'venv', '.venv', 'env', 'build', 'dist', '.vscode'
}

EXTENSIONES_PERMITIDAS = {
    '.py', '.tsx', '.ts', '.js', '.jsx', '.json', 
    '.html', '.css', '.md', '.ini', '.cfg', '.sh'
}

ARCHIVOS_IGNORADOS = {'generar_contexto.py', 'NAVY_CONTEXTO_MAESTRO.txt', 'package-lock.json'}

def generar_arbol(ruta_raiz, prefijo=""):
    """Genera una representación visual en texto de la estructura de carpetas."""
    lineas = []
    try:
        elementos = sorted(os.listdir(ruta_raiz))
    except PermissionError:
        return []
    
    # Filtrar elementos ignorados
    elementos = [e for e in elementos if e not in CARPETAS_IGNORADAS and e not in ARCHIVOS_IGNORADOS]
    
    for i, elemento in enumerate(elementos):
        ruta_completa = os.path.join(ruta_raiz, elemento)
        es_ultimo = (i == len(elementos) - 1)
        conector = "└── " if es_ultimo else "├── "
        
        if os.path.isdir(ruta_completa):
            lineas.append(f"{prefijo}{conector}{elemento}/")
            nuevo_prefijo = prefijo + ("    " if es_ultimo else "│   ")
            lineas.extend(generar_arbol(ruta_completa, nuevo_prefijo))
        else:
            _, ext = os.path.splitext(elemento)
            if ext in EXTENSIONES_PERMITIDAS:
                lineas.append(f"{prefijo}{conector}{elemento}")
    return lineas

def empaquetar_proyecto(ruta_raiz, archivo_salida):
    """Recorre el proyecto y concatena el mapa y el código en un único archivo."""
    print("🤖 Iniciando recopilación del ecosistema de Navi...")
    
    with open(archivo_salida, 'w', encoding='utf-8') as f_salida:
        # 1. Escribir el encabezado y el mapa del proyecto
        f_salida.write("==================================================\n")
        f_salida.write("       ESTRUCTURA DEL PROYECTO ROBÓTICO NAVI       \n")
        f_salida.write("==================================================\n\n")
        
        arbol = generar_arbol(ruta_raiz)
        f_salida.write(".\n" + "\n".join(arbol) + "\n\n")
        f_salida.write("==================================================\n")
        f_salida.write("          CONTENIDO COMPLETO DEL CÓDIGO           \n")
        f_salida.write("==================================================\n\n")
        
        # 2. Recorrer y escribir el contenido de cada archivo válido
        for raiz, carpetas, archivos in os.walk(ruta_raiz):
            # Filtrar carpetas ignoradas en el camino
            carpetas[:] = [d for d in carpetas if d not in CARPETAS_IGNORADAS]
            
            for archivo in sorted(archivos):
                if archivo in ARCHIVOS_IGNORADOS:
                    continue
                    
                ruta_completa = os.path.join(raiz, archivo)
                ruta_relativa = os.path.relpath(ruta_completa, ruta_raiz)
                _, ext = os.path.splitext(archivo)
                
                if ext in EXTENSIONES_PERMITIDAS:
                    f_salida.write(f"--- INICIO ARCHIVO: {ruta_relativa} ---\n")
                    try:
                        with open(ruta_completa, 'r', encoding='utf-8', errors='replace') as f_entrada:
                            f_salida.write(f_entrada.read())
                    except Exception as e:
                        f_salida.write(f"[ERROR AL LEER ARCHIVO: {str(e)}]\n")
                    f_salida.write(f"\n--- FIN ARCHIVO: {ruta_relativa} ---\n\n")
                    print(f"✔ Agregado: {ruta_relativa}")

    print(f"\n🚀 ¡Listo! Archivo maestro generado con éxito en: {archivo_salida}")

if __name__ == "__main__":
    # Obtiene la ruta donde está guardado este script (la raíz del proyecto)
    raiz_proyecto = os.path.dirname(os.path.abspath(__file__))
    archivo_destino = os.path.join(raiz_proyecto, "NAVY_CONTEXTO_MAESTRO.txt")
    empaquetar_proyecto(raiz_proyecto, archivo_destino)