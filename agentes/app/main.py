"""
Servicio de agentes de NeuroRed (FastAPI). Solo lo llama la API de Node.js, desde la red privada,
con la clave compartida `AGENTES_CLAVE`. No guarda nada: recibe fragmentos autorizados, responde un
borrador y olvida. No registra el contenido de las peticiones.

Ejecutar: `uvicorn app.main:app --host 127.0.0.1 --port 8001` (ver README).
"""

import hmac
import logging
import uuid

from fastapi import Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from .acompanante import responder_con_modelo, responder_simulado
from .analista import proponer_con_modelo, proponer_simulado
from .config import Config, leer_config
from .modelos import (
    EntradaAcompanante,
    EntradaAnalista,
    EntradaOrquestador,
    EntradaTraductor,
    RespuestaAcompanante,
    RespuestaAnalista,
    RespuestaOrquestador,
    RespuestaTraductor,
)
from .orquestador import revisar_con_modelo, revisar_simulado
from .proveedor import ErrorAgente, Proveedor, ProveedorAnthropic
from .traductor import otra_version_con_modelo, otra_version_simulada

MAX_CUERPO = 512 * 1024
log = logging.getLogger("neurored.agentes")


def crear_app(config: Config, proveedor: Proveedor | None = None) -> FastAPI:
    # Sin documentación pública: el servicio no está pensado para navegarse.
    app = FastAPI(title="NeuroRed · agentes", docs_url=None, redoc_url=None, openapi_url=None)
    if proveedor is None and config.proveedor == "anthropic":
        proveedor = ProveedorAnthropic(config)
    clave = config.clave.encode()

    def error(estado: int, codigo: str) -> JSONResponse:
        return JSONResponse(status_code=estado, content={"error": codigo, "seguimiento": str(uuid.uuid4())})

    @app.middleware("http")
    async def limitar_cuerpo(request: Request, siguiente):
        largo = request.headers.get("content-length")
        if largo is not None and (not largo.isdigit() or int(largo) > MAX_CUERPO):
            return error(413, "datos_invalidos")
        return await siguiente(request)

    async def exigir_clave(request: Request) -> None:
        h = request.headers.get("authorization", "")
        dada = h[7:].encode() if h.startswith("Bearer ") else b""
        if not hmac.compare_digest(dada, clave):
            raise PermissionError

    @app.exception_handler(PermissionError)
    async def sin_permiso(_: Request, __: PermissionError):
        return error(401, "sin_permiso")

    @app.exception_handler(RequestValidationError)
    async def invalido(_: Request, exc: RequestValidationError):
        # Solo los nombres de los campos: nunca el contenido recibido.
        campos = [".".join(str(p) for p in e["loc"][1:]) for e in exc.errors()]
        return JSONResponse(status_code=400, content={"error": "datos_invalidos", "detalle": {"campos": campos}})

    @app.exception_handler(ErrorAgente)
    async def fallo_agente(_: Request, exc: ErrorAgente):
        respuesta = error(502, "agente_no_disponible")
        log.warning("agente falló: %s (seguimiento %s)", exc.motivo, respuesta.body.decode())
        return respuesta

    @app.get("/salud")
    async def salud():
        return {"ok": True, "proveedor": config.proveedor}

    @app.post("/analista/proponer", dependencies=[Depends(exigir_clave)], response_model=RespuestaAnalista)
    async def proponer(entrada: EntradaAnalista) -> RespuestaAnalista:
        if proveedor is None:
            return RespuestaAnalista(borrador=proponer_simulado(entrada))
        return RespuestaAnalista(borrador=await proponer_con_modelo(entrada, proveedor, config.esfuerzo_analista))

    @app.post("/traductor/otra-version", dependencies=[Depends(exigir_clave)], response_model=RespuestaTraductor)
    async def otra_version(entrada: EntradaTraductor) -> RespuestaTraductor:
        if proveedor is None:
            return RespuestaTraductor(texto=otra_version_simulada(entrada))
        return RespuestaTraductor(texto=await otra_version_con_modelo(entrada, proveedor, config.esfuerzo_traductor))

    @app.post("/orquestador/revisar", dependencies=[Depends(exigir_clave)], response_model=RespuestaOrquestador)
    async def revisar(entrada: EntradaOrquestador) -> RespuestaOrquestador:
        if proveedor is None:
            return RespuestaOrquestador(conflicto=revisar_simulado(entrada))
        return RespuestaOrquestador(conflicto=await revisar_con_modelo(entrada, proveedor, config.esfuerzo_orquestador))

    @app.post("/acompanante/responder", dependencies=[Depends(exigir_clave)], response_model=RespuestaAcompanante)
    async def acompanar(entrada: EntradaAcompanante) -> RespuestaAcompanante:
        if proveedor is None:
            return responder_simulado(entrada)
        return await responder_con_modelo(entrada, proveedor, config.esfuerzo_acompanante)

    return app


def _app_desde_entorno() -> FastAPI:
    try:
        from dotenv import load_dotenv  # opcional

        load_dotenv()
    except ImportError:
        pass
    return crear_app(leer_config())


def __getattr__(nombre: str):
    # `uvicorn app.main:app` crea la aplicación recién al arrancar (las pruebas usan crear_app).
    if nombre == "app":
        return _app_desde_entorno()
    raise AttributeError(nombre)
