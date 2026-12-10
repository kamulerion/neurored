# neurored

[![CI](https://github.com/camisauurus/neurored/actions/workflows/ci.yml/badge.svg)](https://github.com/camisauurus/neurored/actions/workflows/ci.yml)
Propuesta para Proyecto Integrado: Neurored

## Integración continua

En cada pull request y en cada push a `main`, GitHub Actions (`.github/workflows/ci.yml`) corre:

| Trabajo | Qué revisa |
|---|---|
| Agentes (Python) | `pytest` del servicio de agentes (proveedor simulado) |
| Backend | `typecheck`, pruebas unitarias e integración contra PostgreSQL 17 (incluye el contrato backend ↔ agentes en Python) |
| Frontend | `lint`, `build` y pruebas (incluye accesibilidad con axe) |
| Contrato frontend ↔ API | Levanta la API sobre una base recién sembrada y compara cada respuesta con los datos ficticios de las pantallas |

Solo usa datos ficticios y agentes simulados: no necesita secretos ni modelo de lenguaje.
