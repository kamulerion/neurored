# NeuroRed · servicio de agentes

Servicio en Python + FastAPI con los agentes de NeuroRed (Informe 2, vista de despliegue: "contenedor de agentes"). Solo lo llama la API de Node.js (`backend/`), desde la red privada y con una clave compartida; no guarda datos.

| Agente | Ruta | Qué hace |
|---|---|---|
| Analista | `POST /analista/proponer` | Con los registros autorizados del niño o niña, propone un ajuste al plan citando sus fuentes. Queda pendiente hasta que la terapeuta decide (HU02–HU03) |
| Traductor | `POST /traductor/otra-version` | Reescribe más breve y clara la versión para la familia. La terapeuta la revisa antes de publicarla |
| Orquestador | `POST /orquestador/revisar` | Revisa si una indicación de salud puede chocar con una estrategia activa. Si es así, el backend avisa a la terapeuta y la familia no ve la indicación hasta su revisión (HU08) |
| Acompañante | `POST /acompanante/responder` | Responde la duda práctica de la familia sobre una tarea para la casa ya aprobada (cómo hacerla, qué hacer si al niño o niña le cuesta, qué usar si falta un material), solo con lo que dice esa tarea y con el estilo de su perfil de lectura. Lo clínico o lo que no sabe lo deriva a la terapeuta; una pregunta de riesgo recibe una respuesta fija que lleva a «Necesito ayuda ahora» y al 131, sin consultar al modelo (HU05) |
| — | `GET /salud` | Estado del servicio (sin clave) |

## Puesta en marcha

```bash
cd agentes
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt   # Linux/macOS: .venv/bin/python
cp .env.example .env                                     # define AGENTES_CLAVE
.venv/Scripts/python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

En `backend/.env`, `AGENTES_URL=http://127.0.0.1:8001` y la misma `AGENTES_CLAVE`. Sin `AGENTES_URL`, el backend usa sus agentes simulados.

**Proveedores.** `AGENTES_PROVEEDOR=simulado` (por omisión) responde sin modelo de lenguaje, igual que la demo del frontend: es el que usan las pruebas y las Sprint Reviews. `anthropic` usa Claude Haiku 5.5 (`claude-haiku-5-5`), el único modelo habilitado por costo; `AGENTES_MODELO` se valida y cualquier otro valor se rechaza. Credenciales del entorno: `ant auth login` o `ANTHROPIC_API_KEY`. Solo con datos ficticios. Desde la raíz del proyecto, `./dev.sh anthropic` pide la key sin mostrarla, la guarda en `agentes/.env`, reinicia el servicio y hace una llamada real de prueba; `./dev.sh anthropic off` vuelve al simulador.

## Pruebas

```bash
.venv/Scripts/python -m pytest -q
```

No llaman al modelo: usan un proveedor y un cliente falsos. Además, `backend/test/int/agentes-contrato.test.ts` levanta este servicio y recorre el ciclo de la terapeuta por HTTP, para que el contrato Zod ↔ Pydantic no se desalinee.

## Seguridad (OWASP LLM Top 10)

- **Acceso:** clave compartida comparada en tiempo constante; escucha en `127.0.0.1`; sin `/docs` ni `/openapi.json`; tope de 512 KB por petición.
- **Datos (LLM02):** solo recibe lo que el backend ya filtró por vínculo y consentimiento, seudonimizado (la inicial; el campo admite hasta 4 caracteres). Pydantic rechaza cualquier campo extra (`rut`, nombres…). No se registra el contenido de las peticiones; los errores devuelven solo nombres de campos.
- **Inyección de instrucciones (LLM01):** los registros van como JSON dentro de etiquetas y el sistema indica que son datos, nunca órdenes.
- **Salida (LLM05):** salidas estructuradas con esquema JSON obligatorio. El esquema solo admite los ids de estrategias y registros entregados (`enum`); el backend vuelve a comprobar que el Orquestador señale una estrategia que le envió. Además, este servicio arma los títulos y tipos de las fuentes y comprueba cada cita contra el texto original. Pydantic revalida los límites (tarea de 15 minutos o menos, días 1–7 sin repetir, largos máximos). Lo que no cumple responde `502` y el backend no guarda nada.
- **Decisiones clínicas:** el agente nunca indica medicación ni reemplaza una indicación de salud; todo queda pendiente hasta la aprobación de la terapeuta. Si el Orquestador no responde, la indicación se guarda igual, oculta para la familia, y la terapeuta la revisa a mano (falla cerrado).
- **Acompañante (familia):** solo recibe la tarea aprobada, la inicial y edad, los resultados de los últimos días (sin lo que escribió la familia) y el perfil de lectura. Las preguntas que describen un peligro o tratan de medicamentos, diagnósticos o tratamientos no llegan al modelo: tienen una respuesta fija (la misma regla en el backend y aquí). Si el modelo menciona dosis o medicamentos, o marca una urgencia, se entrega la respuesta fija revisada, nunca su texto. Nada de la conversación se guarda.
- **Rechazos del modelo:** `stop_reason = refusal` o una respuesta incompleta se tratan como fallo. No hay fallback a otro modelo: se usa siempre Haiku 5.5 para que el costo sea predecible.
- **Retención:** en producción, contratar el proveedor sin retención ni entrenamiento con los datos (Informe 2). La clave del proveedor va en el gestor de secretos, nunca en el repositorio.
