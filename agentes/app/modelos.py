"""
Contratos con el backend (mismas formas que `backend/src/modulos/agentes/analista.ts`).

Toda entrada se valida con Pydantic y se rechazan los campos extra: el servicio solo recibe lo
que el backend ya autorizó y seudonimizó (la inicial del niño o niña, nunca nombre ni RUT).
"""

from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

TipoFuente = Literal["sesion", "hogar", "escuela", "salud"]
Texto = Annotated[str, Field(min_length=1, max_length=4000)]
Corto = Annotated[str, Field(min_length=1, max_length=300)]
Id = Annotated[str, Field(min_length=1, max_length=64)]
FechaIso = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}")]


class Modelo(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True, extra="forbid")


# ---------- Agente Analista ----------


class Nino(Modelo):
    inicial: Annotated[str, Field(min_length=1, max_length=4)]


class Estrategia(Modelo):
    id: Id
    disciplina: Corto
    titulo: Corto
    descripcion: Texto


class Registro(Modelo):
    id: Id
    tipo: Literal["sesion", "observacion_escolar", "indicacion_salud"]
    disciplina_corta: Annotated[str, Field(max_length=40)] | None
    fecha: FechaIso
    detalle: Texto


class RegistroHogar(Modelo):
    id: Id
    fecha: FechaIso
    resultado: Literal["funciono", "no_funciono", "no_pude"]


class EntradaAnalista(Modelo):
    nino: Nino
    disciplina_terapeuta: Annotated[str, Field(max_length=40)] | None
    pregunta: Annotated[str, Field(min_length=1, max_length=300)]
    tipos: Annotated[list[TipoFuente], Field(min_length=1, max_length=4)]
    estrategias: Annotated[list[Estrategia], Field(max_length=50)]
    registros: Annotated[list[Registro], Field(max_length=200)]
    hogar: Annotated[list[RegistroHogar], Field(max_length=100)]
    hay_docente: bool


class FuenteCitada(Modelo):
    tipo: TipoFuente
    id: Id
    titulo: Corto
    fragmento: Texto


class ParaFamilia(Modelo):
    resumen: Annotated[str, Field(min_length=1, max_length=1000)]
    lo_que_vimos: Annotated[str, Field(min_length=1, max_length=1000)]
    lo_que_vamos_a_probar: Annotated[str, Field(min_length=1, max_length=1000)]
    como_ayudar_en_casa: Annotated[str, Field(min_length=1, max_length=1000)]


class Tarea(Modelo):
    estrategia_id: Id
    titulo: Corto
    momento: Corto
    proposito: Annotated[str, Field(min_length=1, max_length=600)]
    # Las tareas para la casa duran 15 minutos o menos (Informe 2, TareaHogar).
    duracion_min: Annotated[int, Field(ge=1, le=15)]
    materiales: Annotated[list[Corto], Field(max_length=10)]
    pasos: Annotated[list[Annotated[str, Field(min_length=1, max_length=400)]], Field(min_length=1, max_length=8)]
    dias_por_semana: Annotated[int, Field(ge=1, le=7)]
    dias_semana: Annotated[list[Annotated[int, Field(ge=1, le=7)]], Field(min_length=1, max_length=7)]
    terminos_glosario: Annotated[list[Annotated[str, Field(max_length=60)]], Field(max_length=10)]
    icono: Literal["movimiento", "imagenes", "rutina"]

    @field_validator("dias_semana")
    @classmethod
    def sin_repetidos(cls, v: list[int]) -> list[int]:
        if len(set(v)) != len(v):
            raise ValueError("días repetidos")
        return sorted(v)


class Aula(Modelo):
    titulo: Corto
    descripcion: Annotated[str, Field(min_length=1, max_length=1000)]
    que_observar: Annotated[str, Field(min_length=1, max_length=600)]


class BorradorPropuesta(Modelo):
    titulo: Corto
    detalle: Annotated[str, Field(min_length=1, max_length=1000)]
    por_que: Annotated[str, Field(min_length=1, max_length=2000)]
    fuentes: Annotated[list[FuenteCitada], Field(min_length=1, max_length=10)]
    estrategia_id: Id
    disciplina: Corto
    para_familia: ParaFamilia
    tarea: Tarea
    aula: Aula | None = None


class RespuestaAnalista(Modelo):
    # null: no hay estrategias activas o las fuentes elegidas no tienen registros.
    borrador: BorradorPropuesta | None


# ---------- Agente Traductor ----------


class EntradaTraductor(Modelo):
    disciplina: Corto
    texto: ParaFamilia


class RespuestaTraductor(Modelo):
    texto: ParaFamilia


# ---------- Agente Orquestador (HU08) ----------


class Indicacion(Modelo):
    tipo: Literal["medicacion", "control", "recomendacion"]
    detalle: Annotated[str, Field(min_length=1, max_length=500)]


class EntradaOrquestador(Modelo):
    indicacion: Indicacion
    estrategias: Annotated[list[Estrategia], Field(max_length=50)]


class Conflicto(Modelo):
    estrategia_id: Id
    sugerencia: Annotated[str, Field(min_length=1, max_length=400)]


class RespuestaOrquestador(Modelo):
    # null: la indicación no choca con ninguna estrategia activa.
    conflicto: Conflicto | None


# ---------- Agente Acompañante (HU05: guía la aplicación de la tarea en casa) ----------

Resultado = Literal["funciono", "no_funciono", "no_pude"]
Derivar = Literal["no", "terapeuta", "urgente"]


class TareaAprobada(Modelo):
    titulo: Corto
    momento: Corto
    proposito: Annotated[str, Field(min_length=1, max_length=600)]
    duracion_min: Annotated[int, Field(ge=1, le=15)]
    materiales: Annotated[list[Corto], Field(max_length=10)]
    pasos: Annotated[list[Annotated[str, Field(min_length=1, max_length=400)]], Field(min_length=1, max_length=8)]


class ResultadoCasa(Modelo):
    fecha: FechaIso
    resultado: Resultado


class PerfilFamilia(Modelo):
    nivel: Literal["basico", "intermedio", "detallado"]
    con_ejemplos: bool
    paso_a_paso: bool


class NinoAcompanante(Modelo):
    inicial: Annotated[str, Field(min_length=1, max_length=4)]
    edad: Annotated[int, Field(ge=0, le=18)]


class EntradaAcompanante(Modelo):
    nino: NinoAcompanante
    tarea: TareaAprobada
    # Solo el resultado de cada día (nunca lo que escribió la familia), lo más reciente primero.
    resultados: Annotated[list[ResultadoCasa], Field(max_length=14)]
    perfil: PerfilFamilia
    pregunta: Annotated[str, Field(min_length=3, max_length=300)]


class RespuestaAcompanante(Modelo):
    respuesta: Annotated[str, Field(min_length=1, max_length=800)]
    # "terapeuta": conviene que la terapeuta la vea; "urgente": pedir ayuda ahora.
    derivar: Derivar
