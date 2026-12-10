"""Prueba real del proveedor Anthropic con una llamada mínima.

Uso (desde agentes/, con la API key en .env o en el entorno):

    .venv/bin/python scripts/probar_proveedor.py

No imprime la clave. Si el modelo o la beta de respaldo no están disponibles,
muestra el motivo y, cuando corresponde, reintenta sin la beta de respaldo.
"""

import asyncio
import json
import sys
from dataclasses import replace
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
        if e.motivo == "proveedor_http_400" and config.respaldo:
            print("La beta de respaldo no fue aceptada; reintentando sin ella…")
            try:
                resultado = await ProveedorAnthropic(replace(config, respaldo=False)).generar(
                    sistema=SISTEMA,
                    usuario=USUARIO,
                    esquema=ESQUEMA,
                    esfuerzo="low",
                )
                print("OK (sin respaldo)", json.dumps(resultado, ensure_ascii=False))
                return 0
            except ErrorAgente as e2:
                print("ERROR", e2.motivo)
                return 1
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
    if not config.modelo:
        print("ERROR: AGENTES_MODELO está vacío.")
        return 1
    return await probar(config)


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
