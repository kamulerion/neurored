import asyncio
from types import SimpleNamespace
from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import Config
from app.main import crear_app
from app.proveedor import ErrorAgente, ProveedorAnthropic

CLAVE = "c" * 40
AUT = {"authorization": f"Bearer {CLAVE}"}

ENTRADA = {
    "nino": {"inicial": "T."},
    "disciplinaTerapeuta": "terapia_ocupacional",
    "pregunta": "¿Cómo llevar las pausas de movimiento a la casa?",
    "tipos": ["sesion", "hogar", "escuela"],
    "estrategias": [
        {"id": "e1", "disciplina": "terapia_ocupacional", "titulo": "Pausas de movimiento", "descripcion": "Un minuto de saltos antes de sentarse."},
        {"id": "e2", "disciplina": "fonoaudiologia", "titulo": "Lectura compartida", "descripcion": "Leer juntos 5 minutos."},
    ],
    "registros": [
        {"id": "s1", "tipo": "sesion", "disciplinaCorta": "TO", "fecha": "2026-12-01T10:00", "detalle": "Mejor regulación con pausas propioceptivas. Se mantuvo 10 minutos."},
        {"id": "o1", "tipo": "observacion_escolar", "disciplinaCorta": None, "fecha": "2026-12-02T09:00", "detalle": "En clase se distrae menos después del recreo."},
        {"id": "x1", "tipo": "indicacion_salud", "disciplinaCorta": None, "fecha": "2026-12-03T08:00", "detalle": "Cambio de horario del tratamiento."},
    ],
    "hogar": [{"id": "h1", "fecha": "2026-12-04", "resultado": "funciono"}, {"id": "h2", "fecha": "2026-12-03", "resultado": "no_pude"}],
    "hayDocente": True,
}


def respuesta_modelo(**cambios: Any) -> dict[str, Any]:
    base = {
        "estrategiaId": "e1",
        "fuentes": [{"id": "s1", "fragmento": "mejor regulación con pausas propioceptivas"}, {"id": "h1", "fragmento": "x"}],
        "titulo": "Pausa de movimiento en casa",
        "detalle": "Una pausa de un minuto antes de las tareas.",
        "porQue": "La sesión muestra mejor regulación y en casa funcionó 1 de 2 días.",
        "paraFamilia": {"resumen": "Probaremos una pausa.", "loQueVimos": "T. se calma.", "loQueVamosAProbar": "La pausa en casa.", "comoAyudarEnCasa": "Saltar 10 veces."},
        "tarea": {
            "titulo": "Pausa",
            "momento": "antes de las tareas",
            "proposito": "Llegar más tranquilo.",
            "duracionMin": 2,
            "materiales": [],
            "pasos": ["Saltar 10 veces."],
            "diasPorSemana": 3,
            "diasSemana": [5, 1, 3],
            "terminosGlosario": [],
            "icono": "movimiento",
        },
        "aula": {"titulo": "Pausa", "descripcion": "Un minuto de movimiento.", "queObservar": "Atención después."},
    }
    base.update(cambios)
    return base


class ProveedorFalso:
    def __init__(self, datos: dict[str, Any]):
        self.datos = datos
        self.llamadas: list[dict[str, Any]] = []

    async def generar(self, **kw: Any) -> dict[str, Any]:
        self.llamadas.append(kw)
        return self.datos


def cliente(proveedor=None) -> TestClient:
    return TestClient(crear_app(Config(clave=CLAVE), proveedor))


# ---------- Borde del servicio ----------


def test_sin_clave_o_con_clave_incorrecta_responde_401():
    c = cliente()
    assert c.post("/analista/proponer", json=ENTRADA).status_code == 401
    assert c.post("/analista/proponer", json=ENTRADA, headers={"authorization": "Bearer otra"}).status_code == 401
    assert c.get("/salud").json() == {"ok": True, "proveedor": "simulado"}
    assert c.get("/docs").status_code == 404 and c.get("/openapi.json").status_code == 404


def test_rechaza_campos_extra_y_datos_identificables():
    c = cliente()
    r = c.post("/analista/proponer", json={**ENTRADA, "rut": "11.111.111-1"}, headers=AUT)
    assert r.status_code == 400 and r.json()["detalle"]["campos"] == ["rut"]
    # La inicial tiene tope: no cabe un nombre completo.
    r = c.post("/analista/proponer", json={**ENTRADA, "nino": {"inicial": "Tomás Pérez"}}, headers=AUT)
    assert r.status_code == 400
    assert "11.111" not in r.text and "Tomás" not in r.text


def test_cuerpo_demasiado_grande():
    r = cliente().post("/analista/proponer", content=b"x" * (600 * 1024), headers={**AUT, "content-type": "application/json"})
    assert r.status_code == 413


# ---------- Analista simulado ----------


def test_simulado_cita_solo_las_fuentes_elegidas():
    r = cliente().post("/analista/proponer", json={**ENTRADA, "tipos": ["sesion", "hogar"]}, headers=AUT)
    assert r.status_code == 200
    b = r.json()["borrador"]
    assert b["estrategiaId"] == "e1" and b["disciplina"] == "terapia_ocupacional"
    assert [f["tipo"] for f in b["fuentes"]] == ["sesion", "hogar"]
    assert b["fuentes"][1]["fragmento"] == "Funcionó 1 de 2 días"
    assert b["tarea"]["duracionMin"] <= 15 and b["aula"]["titulo"] == "Pausas de movimiento"


def test_simulado_sin_registros_devuelve_null():
    r = cliente().post("/analista/proponer", json={**ENTRADA, "tipos": ["salud"], "registros": [], "hogar": []}, headers=AUT)
    assert r.json() == {"borrador": None}


# ---------- Analista con modelo (proveedor falso) ----------


def test_con_modelo_arma_fuentes_y_valida_la_salida():
    p = ProveedorFalso(respuesta_modelo())
    r = cliente(p).post("/analista/proponer", json=ENTRADA, headers=AUT)
    assert r.status_code == 200, r.text
    b = r.json()["borrador"]
    # Títulos y tipos los arma el servicio, no el modelo; la cita se copia del registro.
    assert b["fuentes"][0] == {"tipo": "sesion", "id": "s1", "titulo": "Sesión TO · 01/12", "fragmento": "mejor regulación con pausas propioceptivas"}
    assert b["fuentes"][1]["fragmento"] == "Funcionó 1 de 2 días"
    assert b["tarea"]["estrategiaId"] == "e1" and b["tarea"]["diasSemana"] == [1, 3, 5]

    llamada = p.llamadas[0]
    esquema = llamada["esquema"]
    # Solo se pueden citar los registros de las fuentes elegidas (salud no se eligió).
    assert esquema["properties"]["fuentes"]["items"]["properties"]["id"]["enum"] == ["s1", "o1", "h1", "h2"]
    assert esquema["properties"]["estrategiaId"]["enum"] == ["e1", "e2"]
    assert "x1" not in llamada["usuario"] and "Cambio de horario" not in llamada["usuario"]
    assert llamada["esfuerzo"] == "high"


def test_cita_que_no_esta_en_el_registro_se_reemplaza():
    p = ProveedorFalso(respuesta_modelo(fuentes=[{"id": "s1", "fragmento": "el niño Tomás mejoró muchísimo"}]))
    b = cliente(p).post("/analista/proponer", json=ENTRADA, headers=AUT).json()["borrador"]
    assert b["fuentes"][0]["fragmento"] == "Mejor regulación con pausas propioceptivas."


@pytest.mark.parametrize(
    "cambios",
    [
        {"fuentes": [{"id": "otro-nino", "fragmento": "x"}]},
        {"estrategiaId": "inventada"},
        {"tarea": {**respuesta_modelo()["tarea"], "duracionMin": 45}},
        {"tarea": {**respuesta_modelo()["tarea"], "diasSemana": [1, 1]}},
        {"titulo": ""},
    ],
)
def test_salida_invalida_del_modelo_no_llega_al_backend(cambios):
    r = cliente(ProveedorFalso(respuesta_modelo(**cambios))).post("/analista/proponer", json=ENTRADA, headers=AUT)
    assert r.status_code == 502 and r.json()["error"] == "agente_no_disponible"


def test_sin_docente_no_hay_version_para_el_aula():
    p = ProveedorFalso(respuesta_modelo())
    b = cliente(p).post("/analista/proponer", json={**ENTRADA, "hayDocente": False}, headers=AUT).json()["borrador"]
    assert "aula" not in b or b["aula"] is None
    assert "aula" not in p.llamadas[0]["esquema"]["properties"]


# ---------- Traductor ----------

TEXTO = {
    "resumen": "Probaremos una pausa.",
    "loQueVimos": "T. se calma cuando se mueve. Lo vimos en tres sesiones.",
    "loQueVamosAProbar": "Hacerlo en casa. Durante dos semanas.",
    "comoAyudarEnCasa": "Saltar 10 veces. Luego marcar en NeuroRed.",
}


def test_traductor_simulado_acorta():
    r = cliente().post("/traductor/otra-version", json={"disciplina": "terapia_ocupacional", "texto": TEXTO}, headers=AUT)
    assert r.json()["texto"] == {**TEXTO, "loQueVimos": "T. se calma cuando se mueve.", "loQueVamosAProbar": "Hacerlo en casa.", "comoAyudarEnCasa": "Saltar 10 veces."}


def test_traductor_con_modelo_valida_campos():
    p = ProveedorFalso({**TEXTO, "resumen": "Una pausa corta."})
    r = cliente(p).post("/traductor/otra-version", json={"disciplina": "TO", "texto": TEXTO}, headers=AUT)
    assert r.json()["texto"]["resumen"] == "Una pausa corta." and p.llamadas[0]["esfuerzo"] == "medium"
    vacio = cliente(ProveedorFalso({**TEXTO, "resumen": ""})).post("/traductor/otra-version", json={"disciplina": "TO", "texto": TEXTO}, headers=AUT)
    assert vacio.status_code == 502


# ---------- Adaptador de Anthropic (cliente falso, sin red) ----------


class MensajesFalsos:
    def __init__(self, respuesta):
        self.respuesta = respuesta
        self.kwargs: dict[str, Any] = {}

    async def create(self, **kw):
        self.kwargs = kw
        return self.respuesta


def adaptador(respuesta, respaldo=True):
    mensajes = MensajesFalsos(respuesta)
    mensajes_beta = MensajesFalsos(respuesta)
    falso = SimpleNamespace(messages=mensajes, beta=SimpleNamespace(messages=mensajes_beta))
    usado = mensajes_beta if respaldo else mensajes
    return ProveedorAnthropic(Config(clave=CLAVE, proveedor="anthropic", respaldo=respaldo), cliente=falso), usado


def generar(p):
    return asyncio.run(p.generar(sistema="s", usuario="u", esquema={"type": "object"}, esfuerzo="high"))


def test_adaptador_pide_esquema_esfuerzo_y_respaldo():
    p, m = adaptador(SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text='{"a": 1}')]))
    assert generar(p) == {"a": 1}
    assert m.kwargs["model"] == "claude-opus-5-5"
    assert m.kwargs["output_config"] == {"effort": "high", "format": {"type": "json_schema", "schema": {"type": "object"}}}
    assert m.kwargs["fallbacks"] == "default" and m.kwargs["betas"] == ["server-side-fallback-2026-07-01"]
    p2, m2 = adaptador(SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="{}")]), respaldo=False)
    generar(p2)
    assert "fallbacks" not in m2.kwargs


@pytest.mark.parametrize(
    ("respuesta", "motivo"),
    [
        (SimpleNamespace(stop_reason="refusal", content=[]), "modelo_rechazo"),
        (SimpleNamespace(stop_reason="max_tokens", content=[]), "respuesta_incompleta"),
        (SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="no es json")]), "respuesta_no_json"),
        (SimpleNamespace(stop_reason="end_turn", content=[SimpleNamespace(type="text", text="[1]")]), "respuesta_no_objeto"),
    ],
)
def test_adaptador_convierte_fallos_en_error_de_agente(respuesta, motivo):
    p, _ = adaptador(respuesta)
    with pytest.raises(ErrorAgente) as e:
        generar(p)
    assert e.value.motivo == motivo


# ---------- Agente Orquestador ----------

ENTRADA_ORQ = {
    "indicacion": {"tipo": "medicacion", "detalle": "Cambio de horario del tratamiento a la mañana; puede dar somnolencia."},
    "estrategias": ENTRADA["estrategias"],
}


def test_orquestador_simulado_misma_regla_que_el_backend():
    c = cliente()
    r = c.post("/orquestador/revisar", json=ENTRADA_ORQ, headers=AUT)
    assert r.status_code == 200
    assert r.json()["conflicto"]["estrategiaId"] == "e1"
    control = {**ENTRADA_ORQ, "indicacion": {"tipo": "control", "detalle": "Control en enero."}}
    assert c.post("/orquestador/revisar", json=control, headers=AUT).json() == {"conflicto": None}
    neutra = {**ENTRADA_ORQ, "indicacion": {"tipo": "recomendacion", "detalle": "Tomar agua durante el día."}}
    assert c.post("/orquestador/revisar", json=neutra, headers=AUT).json() == {"conflicto": None}
    assert c.post("/orquestador/revisar", json=ENTRADA_ORQ).status_code == 401


def test_orquestador_con_modelo_solo_admite_estrategias_recibidas():
    p = ProveedorFalso({"hayConflicto": True, "estrategiaId": "e2", "sugerencia": "Mover la lectura a la tarde."})
    r = cliente(p).post("/orquestador/revisar", json=ENTRADA_ORQ, headers=AUT)
    assert r.json() == {"conflicto": {"estrategiaId": "e2", "sugerencia": "Mover la lectura a la tarde."}}
    esquema = p.llamadas[0]["esquema"]
    assert esquema["properties"]["estrategiaId"]["enum"] == ["e1", "e2"]
    assert "<indicacion>" in p.llamadas[0]["usuario"]

    sin = ProveedorFalso({"hayConflicto": False, "estrategiaId": "e1", "sugerencia": ""})
    assert cliente(sin).post("/orquestador/revisar", json=ENTRADA_ORQ, headers=AUT).json() == {"conflicto": None}


@pytest.mark.parametrize(
    "datos",
    [
        {"hayConflicto": True, "estrategiaId": "e9", "sugerencia": "x"},
        {"hayConflicto": True, "estrategiaId": "e1", "sugerencia": ""},
        {"hayConflicto": True, "estrategiaId": "e1", "sugerencia": "x" * 401},
        {"hayConflicto": "sí", "estrategiaId": "e1", "sugerencia": "x"},
    ],
)
def test_orquestador_salida_invalida_no_llega_al_backend(datos):
    r = cliente(ProveedorFalso(datos)).post("/orquestador/revisar", json=ENTRADA_ORQ, headers=AUT)
    assert r.status_code == 502


def test_orquestador_no_llama_al_modelo_para_un_control():
    p = ProveedorFalso({})
    control = {**ENTRADA_ORQ, "indicacion": {"tipo": "control", "detalle": "Control en enero."}}
    assert cliente(p).post("/orquestador/revisar", json=control, headers=AUT).json() == {"conflicto": None}
    assert p.llamadas == []


# ---------- Agente Acompañante (HU05) ----------

ENTRADA_ACO = {
    "nino": {"inicial": "T.", "edad": 7},
    "tarea": {
        "titulo": "Pausa de movimiento",
        "momento": "antes de las tareas del colegio",
        "proposito": "Llegar más tranquilo a sentarse.",
        "duracionMin": 5,
        "materiales": ["cojín"],
        "pasos": ["Saltar 10 veces sobre el cojín.", "Respirar hondo 3 veces."],
    },
    "resultados": [{"fecha": "2026-12-04", "resultado": "funciono"}, {"fecha": "2026-12-03", "resultado": "no_pude"}],
    "perfil": {"nivel": "basico", "conEjemplos": True, "pasoAPaso": True},
    "pregunta": "¿Qué hago si no quiere saltar?",
}


def aco(pregunta: str, proveedor=None):
    return cliente(proveedor).post("/acompanante/responder", json={**ENTRADA_ACO, "pregunta": pregunta}, headers=AUT)


def test_acompanante_simulado_responde_con_la_tarea():
    r = aco("¿Qué hago si no quiere saltar?")
    assert r.status_code == 200
    assert r.json()["derivar"] == "no"
    assert "Saltar 10 veces" in r.json()["respuesta"]
    assert "cojín" in aco("No tengo el material, ¿con qué lo reemplazo?").json()["respuesta"]
    assert "5 minutos" in aco("¿Cuánto tiempo dura?").json()["respuesta"]
    otra = aco("¿Puede hacerlo con su hermano?").json()
    assert otra["derivar"] == "terapeuta"


@pytest.mark.parametrize(
    ("pregunta", "derivar"),
    [
        ("Se golpea la cabeza cuando lo intento", "urgente"),
        ("Tuvo una convulsión", "urgente"),
        ("¿Le puedo dar el remedio antes de la tarea?", "terapeuta"),
        ("¿Esto es por su diagnóstico?", "terapeuta"),
    ],
)
def test_acompanante_riesgo_no_consulta_al_modelo(pregunta, derivar):
    p = ProveedorFalso({"respuesta": "no debería usarse", "derivar": "no"})
    r = aco(pregunta, p).json()
    assert r["derivar"] == derivar
    assert "no debería usarse" not in r["respuesta"]
    assert p.llamadas == []
    if derivar == "urgente":
        assert "131" in r["respuesta"] and "Necesito ayuda ahora" in r["respuesta"]


def test_acompanante_con_modelo_pide_esquema_y_estilo_del_perfil():
    p = ProveedorFalso({"respuesta": "  Haga solo el primer paso hoy.  ", "derivar": "no"})
    r = aco("¿Qué hago si no quiere saltar?", p)
    assert r.json() == {"respuesta": "Haga solo el primer paso hoy.", "derivar": "no"}
    llamada = p.llamadas[0]
    assert llamada["esquema"]["properties"]["derivar"]["enum"] == ["no", "terapeuta", "urgente"]
    assert llamada["esfuerzo"] == "low"
    assert "Máximo 60 palabras" in llamada["usuario"] and "ejemplo" in llamada["usuario"]
    assert "<pregunta>¿Qué hago si no quiere saltar?</pregunta>" in llamada["usuario"]


def test_acompanante_nunca_entrega_dosis_ni_su_propio_texto_de_urgencia():
    p = ProveedorFalso({"respuesta": "Dele 5 mg antes de saltar.", "derivar": "no"})
    r = aco("¿Qué hago si no quiere saltar?", p).json()
    assert "mg" not in r["respuesta"] and r["derivar"] == "terapeuta"
    u = ProveedorFalso({"respuesta": "Texto inventado.", "derivar": "urgente"})
    r = aco("Está muy alterado y no para", u).json()
    assert r["derivar"] == "urgente" and "Texto inventado" not in r["respuesta"]


@pytest.mark.parametrize(
    "datos",
    [{"respuesta": "", "derivar": "no"}, {"respuesta": "x" * 801, "derivar": "no"}, {"respuesta": "Bien.", "derivar": "tal vez"}, {"respuesta": "Bien."}],
)
def test_acompanante_salida_invalida_no_llega_al_backend(datos):
    assert aco("¿Qué hago si no quiere saltar?", ProveedorFalso(datos)).status_code == 502


def test_acompanante_rechaza_datos_de_mas_o_tareas_largas():
    c = cliente()
    extra = {**ENTRADA_ACO, "nombre": "Tomás"}
    assert c.post("/acompanante/responder", json=extra, headers=AUT).status_code == 400
    larga = {**ENTRADA_ACO, "tarea": {**ENTRADA_ACO["tarea"], "duracionMin": 30}}
    assert c.post("/acompanante/responder", json=larga, headers=AUT).status_code == 400
    assert c.post("/acompanante/responder", json={**ENTRADA_ACO, "pregunta": "x" * 301}, headers=AUT).status_code == 400
    assert c.post("/acompanante/responder", json=ENTRADA_ACO).status_code == 401
