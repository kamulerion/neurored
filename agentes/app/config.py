"""Configuración del servicio de agentes, leída del entorno (ver `.env.example`)."""

import os
from dataclasses import dataclass

# Decisión de costo del proyecto: solo se permite Haiku 5.5.
# El prefijo acepta también una instantánea fechada del mismo modelo.
MODELO_UNICO = "claude-haiku-5-5"
MODELO_POR_OMISION = MODELO_UNICO


@dataclass(frozen=True)
class Config:
    # Clave compartida con el backend: solo la API de Node.js llama a este servicio.
    clave: str
    # "simulado" (sin modelo de lenguaje, el que usan las pruebas) o "anthropic".
    proveedor: str = "simulado"
    modelo: str = MODELO_POR_OMISION
    # Profundidad del razonamiento: el Analista propone (alta); el Traductor reescribe (media).
    esfuerzo_analista: str = "high"
    esfuerzo_traductor: str = "medium"
    esfuerzo_orquestador: str = "high"
    # El Acompañante responde a la familia mientras espera: rápido y breve.
    esfuerzo_acompanante: str = "low"


def leer_config() -> Config:
    clave = os.environ.get("AGENTES_CLAVE", "")
    if len(clave) < 32:
        raise RuntimeError("AGENTES_CLAVE debe tener al menos 32 caracteres (la misma que usa el backend).")
    proveedor = os.environ.get("AGENTES_PROVEEDOR", "simulado")
    if proveedor not in ("simulado", "anthropic"):
        raise RuntimeError("AGENTES_PROVEEDOR debe ser 'simulado' o 'anthropic'.")
    modelo = os.environ.get("AGENTES_MODELO", MODELO_POR_OMISION)
    if not modelo.startswith(MODELO_UNICO):
        raise RuntimeError(
            f"Este proyecto usa solo {MODELO_UNICO} (Haiku 5.5) por costo; "
            f"AGENTES_MODELO={modelo!r} no está permitido."
        )
    return Config(
        clave=clave,
        proveedor=proveedor,
        modelo=modelo,
        esfuerzo_analista=os.environ.get("AGENTES_ESFUERZO_ANALISTA", "high"),
        esfuerzo_traductor=os.environ.get("AGENTES_ESFUERZO_TRADUCTOR", "medium"),
        esfuerzo_orquestador=os.environ.get("AGENTES_ESFUERZO_ORQUESTADOR", "high"),
        esfuerzo_acompanante=os.environ.get("AGENTES_ESFUERZO_ACOMPANANTE", "low"),
    )
