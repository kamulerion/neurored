"""Prueba real del proveedor Anthropic con una llamada mínima.

Uso (desde agentes/, con la API key en .env o en el entorno):

    .venv/bin/python scripts/probar_proveedor.py

No imprime la clave. Si el modelo no está disponible, muestra el motivo.
El proyecto solo permite Haiku 5.5; la configuración rechaza cualquier otro modelo.
"""

import asyncio
import json
import sys
from pathlib import Path

from dotenv import load_dotenv

# El script vive en agentes/scripts/; el paquete app/ está un nivel arriba.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import leer_config
from app.proveedor import ErrorAgente, ProveedorAnthropic

ESQUEMA = {
    "type": "object",
    "properties": {
        "ok": {"type": "boolean"},
        "mensaje": {"type": "string"},
    },
    "required": ["ok", "mensaje"],
    "additionalProperties": False,
}

SISTEMA = (
    "Eres una prueba técnica de una API. Responde únicamente con el objeto JSON "
    "pedido, sin texto adicional."
)
USUARIO = "Devuelve ok=true y un mensaje breve en español que diga que la conexión funciona."


async def probar(config) -> int:
    try:
        resultado = await ProveedorAnthropic(config).generar(
            sistema=SISTEMA,
            usuario=USUARIO,
            esquema=ESQUEMA,
            esfuerzo="low",
        )
        print("OK", json.dumps(resultado, ensure_ascii=False))
        return 0
    except ErrorAgente as e:
        print("ERROR", e.motivo)
        return 1


async def main() -> int:
    load_dotenv()
    try:
        config = leer_config()
    except RuntimeError as e:
        print("ERROR config:", e)
        return 1
    if config.proveedor != "anthropic":
        print("ERROR: AGENTES_PROVEEDOR no es 'anthropic' (actual: %s)." % config.proveedor)
        return 1
    print("Modelo:", config.modelo)
    return await probar(config)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
