"""
Adaptador del proveedor de modelo de lenguaje (Informe 2: "proveedor externo vía un adaptador").

Cada agente pide una respuesta con un esquema JSON obligatorio (salidas estructuradas): el modelo
no puede devolver texto libre, HTML ni campos que no existen. Después, el agente vuelve a validar
el resultado con Pydantic y con sus propias reglas antes de entregarlo al backend.
"""

import json
from typing import Any, Protocol

import anthropic

from .config import Config


class ErrorAgente(Exception):
    """Fallo del agente o del proveedor. El backend lo recibe como 502 sin detalles internos."""

    def __init__(self, motivo: str):
        super().__init__(motivo)
        self.motivo = motivo


class Proveedor(Protocol):
    async def generar(self, *, sistema: str, usuario: str, esquema: dict[str, Any], esfuerzo: str) -> dict[str, Any]: ...


class ProveedorAnthropic:
    def __init__(self, config: Config, cliente: anthropic.AsyncAnthropic | None = None):
        self._config = config
        # Credenciales desde el entorno (ANTHROPIC_API_KEY o `ant auth login`); nunca en el código.
        self._cliente = cliente or anthropic.AsyncAnthropic(timeout=90.0, max_retries=2)

    async def generar(self, *, sistema: str, usuario: str, esquema: dict[str, Any], esfuerzo: str) -> dict[str, Any]:
        parametros = {
            "model": self._config.modelo,
            "max_tokens": 16000,
            "system": sistema,
            "messages": [{"role": "user", "content": usuario}],
            "output_config": {"effort": esfuerzo, "format": {"type": "json_schema", "schema": esquema}},
        }
        try:
            if self._config.respaldo:
                # Si el modelo rechaza la petición por política, el servidor la reintenta con otro modelo.
                r = await self._cliente.beta.messages.create(
                    **parametros,
                    betas=["server-side-fallback-2026-07-01"],
                    fallbacks="default",
                )
            else:
                # Salidas estructuradas y effort son estables en la API normal (incluido Haiku 5.5).
                r = await self._cliente.messages.create(**parametros)
        except anthropic.RateLimitError as e:
            raise ErrorAgente("proveedor_saturado") from e
        except anthropic.APIStatusError as e:
            raise ErrorAgente(f"proveedor_http_{e.status_code}") from e
        except anthropic.APIConnectionError as e:
            raise ErrorAgente("proveedor_sin_conexion") from e

        if r.stop_reason == "refusal":
            raise ErrorAgente("modelo_rechazo")
        if r.stop_reason == "max_tokens":
            raise ErrorAgente("respuesta_incompleta")
        texto = next((b.text for b in r.content if b.type == "text"), None)
        if texto is None:
            raise ErrorAgente("respuesta_vacia")
        try:
            datos = json.loads(texto)
        except json.JSONDecodeError as e:
            raise ErrorAgente("respuesta_no_json") from e
        if not isinstance(datos, dict):
            raise ErrorAgente("respuesta_no_objeto")
        return datos
