from pathlib import Path
import os

from dotenv import load_dotenv


# Directorio principal del proyecto
BASE_DIR = Path(__file__).resolve().parent.parent

# Cargar variables del archivo .env
ENV_FILE = BASE_DIR / ".env"

load_dotenv(dotenv_path=ENV_FILE, override=False)


# Configuración del servidor
HOST = os.getenv("HOST", "0.0.0.0").strip()
PORT = int(os.getenv("PORT", "8000"))


# Token privado para autenticar las conexiones
AIRCONTROL_TOKEN = os.getenv("AIRCONTROL_TOKEN", "").strip()


# Validar configuración
if not AIRCONTROL_TOKEN:
    raise RuntimeError(
        "No se encontró AIRCONTROL_TOKEN. Revisa el archivo .env."
    )

if len(AIRCONTROL_TOKEN) < 32:
    raise RuntimeError(
        "El token debe tener al menos 32 caracteres."
    )

if not 1 <= PORT <= 65535:
    raise RuntimeError(
        "El puerto debe estar entre 1 y 65535."
    )
