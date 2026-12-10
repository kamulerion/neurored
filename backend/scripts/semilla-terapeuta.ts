import type pg from 'pg'
import { hoyLocal } from '../src/modulos/auth/usuarios.ts'
import { cifradorDelEntorno } from './cifrar-existentes.ts'

/**
 * Datos ficticios del lado de la terapeuta (subconjunto de `frontend/src/api/mock/fixturesTerapeuta.ts`),
 * con fechas relativas a hoy en hora de Chile. Ningún dato es real.
 */

export function sumarDias(iso: string, n: number): string {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Fecha y hora local de Chile ("AAAA-MM-DD HH:mm"), para convertir en SQL con AT TIME ZONE. */
const TS = `($1::timestamp AT TIME ZONE 'America/Santiago')`

export async function sembrarTerapeuta(
  c: pg.Client,
  usuarios: Record<string, string>,
  ninos: Record<string, string>,
  hoy = hoyLocal(),
): Promise<Record<string, string>> {
  const dia = (n: number, hora = '10:00') => `${sumarDias(hoy, n)} ${hora}`
  const plan: Record<string, string> = {}
  for (const [clave, id] of Object.entries(ninos)) {
    plan[clave] = (await c.query<{ id: string }>('SELECT id FROM plan_terapeutico WHERE nino_id = $1', [id])).rows[0]!.id
  }
  const ids: Record<string, string> = {}
  // Las indicaciones de salud se guardan cifradas, como lo hace el servicio (009_cifrado.sql).
  const cifrador = cifradorDelEntorno()
  const daniela = usuarios['terapeuta-daniela']!
  const paula = usuarios['terapeuta-paula']!
  const rodrigo = usuarios['docente-rodrigo']!
  const soto = usuarios['salud-soto']!
  const marcela = usuarios['cuidadora-marcela']!

  // ---------- Estrategias ----------
  const estrategias = [
    ['e-pausas', 'n1', 'terapia_ocupacional', 'Pausa de movimiento antes de tareas de mesa', 'Un minuto de saltos o caminar como animal antes de actividades con las manos.', true],
    ['e-lenguaje', 'n1', 'fonoaudiologia', 'Actividades de lenguaje en la mañana', 'Juegos de palabras en el bloque de la mañana, cuando hay más atención.', true],
    ['e-anticipacion', 'n1', 'psicologia', 'Anticipación con imágenes', 'Mostrar una imagen del lugar o actividad que viene antes de cada cambio.', true],
    ['e-rutina', 'n1', 'terapia_ocupacional', 'Rutina visual de la mañana', 'Tarjetas con los pasos de la mañana.', false],
    ['e-m-vestirse', 'n2', 'terapia_ocupacional', 'Rutina visual para vestirse', 'Tarjetas con cada prenda en orden.', true],
    ['e-m-postura', 'n2', 'equinoterapia', 'Postura y equilibrio sobre el caballo', 'Ejercicios de tronco al paso.', true],
    ['e-j-agenda', 'n3', 'terapia_ocupacional', 'Agenda visual de la jornada', 'Agenda con imágenes de cada bloque del día.', true],
    ['e-j-lectura', 'n3', 'psicopedagogia', 'Lectura compartida 10 minutos', 'Lectura en voz alta por turnos, por la tarde.', true],
  ] as const
  for (const [k, n, disciplina, titulo, descripcion, activa] of estrategias) {
    ids[k] = (
      await c.query<{ id: string }>(
        'INSERT INTO estrategia (plan_id, disciplina, titulo, descripcion, activa) VALUES ($1,$2,$3,$4,$5) RETURNING id',
        [plan[n], disciplina, titulo, descripcion, activa],
      )
    ).rows[0]!.id
  }

  // ---------- Objetivos ----------
  const objetivos = [
    ['o1', 'n1', 'Regularse antes de las tareas de mesa', 3, 2, 0, 14],
    ['o-m', 'n2', 'Vestirse con apoyo visual', 5, 2, 0, 20],
    ['o-j', 'n3', 'Mantener la atención en lectura 10 minutos', 5, 4, 1, 6],
  ] as const
  for (const [k, n, titulo, meta, logrados, gas, revision] of objetivos) {
    ids[k] = (
      await c.query<{ id: string }>(
        'INSERT INTO objetivo (plan_id, titulo, meta_dias, dias_logrados, gas, revision) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id',
        [plan[n], titulo, meta, logrados, gas, sumarDias(hoy, revision)],
      )
    ).rows[0]!.id
  }

  // ---------- Tareas para la casa y lo que registró la familia ----------
  ids['t-pausa'] = (
    await c.query<{ id: string }>(
      `INSERT INTO tarea_hogar (estrategia_id, titulo, momento, proposito, duracion_min, materiales, pasos, dias_por_semana,
         dias_semana, terminos_glosario, icono, aprobada_por, aprobada_en)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING id`,
      [ids['e-pausas'], 'Pausa de movimiento antes de las tareas', 'antes de las tareas', 'Moverse un minuto le ayuda a concentrarse en lo que hace con las manos.',
        2, [], ['Invite a T. a saltar 10 veces o caminar como un animal.', 'Luego siéntense a hacer la tarea.'], 3, [1, 3, 5], ['regulacion'], 'movimiento', daniela, sumarDias(hoy, -10)],
    )
  ).rows[0]!.id
  for (const [n, resultado, obs] of [[-2, 'funciono', 'Se sentó tranquilo a escribir.'], [-4, 'no_funciono', null]] as const) {
    await c.query(
      `INSERT INTO registro_hogar (tarea_id, autor_id, fecha, resultado, observacion, creado_en) VALUES ($1,$2,$3,$4,$5, ${TS.replace('$1', '$6')})`,
      [ids['t-pausa'], marcela, sumarDias(hoy, n), resultado, obs, dia(n, '19:30')],
    )
  }

  // ---------- Registros del equipo, la escuela y salud ----------
  const registros: [string, string, string, string, string | null, string, string, string, Record<string, unknown>, boolean, boolean, string | null, string | null][] = [
    ['s-to-1', 'n1', 'sesion', daniela, 'terapia_ocupacional', dia(-4), 'Pausas propioceptivas', 'Mejor regulación en motricidad fina. Se observa mejora en la autorregulación con pausas propioceptivas previas.', {}, false, true, 'o1', 'e-pausas'],
    ['s-fono-1', 'n1', 'sesion', paula, 'fonoaudiologia', dia(-5, '09:00'), 'Más atención en la mañana', 'Mayor atención en bloque matinal.', {}, false, true, null, 'e-lenguaje'],
    ['obs-1', 'n1', 'observacion_escolar', rodrigo, null, dia(-1, '12:40'), 'Participación media', 'Se calmó con la pausa de movimiento y participó 15 minutos en lenguaje.', { participacion: 'media', apoyos: ['Pausa activa', 'Anticipación visual'] }, false, false, null, null],
    ['obs-3', 'n1', 'observacion_escolar', rodrigo, null, dia(-13, '10:30'), 'Participación baja', 'Le costó comenzar la tarea de matemáticas.', { participacion: 'baja', apoyos: ['Tiempo extra'] }, false, true, null, null],
    ['obs-2', 'n4', 'observacion_escolar', rodrigo, null, dia(-9, '11:15'), 'Participación alta', 'Usó la agenda visual sin recordatorio.', { participacion: 'alta', apoyos: ['Anticipación visual'] }, false, true, null, null],
    ['sal-1', 'n1', 'indicacion_salud', soto, null, dia(0, '08:30'), 'Cambio de horario', 'Cambio de horario del tratamiento a la mañana; puede dar somnolencia los primeros días.', { tipoIndicacion: 'medicacion', vigenteDesde: sumarDias(hoy, 1) }, false, false, null, null],
    ['sal-2', 'n1', 'indicacion_salud', soto, null, dia(-20, '17:10'), 'Próximo control', 'Control de seguimiento en la consulta de neurología.', { tipoIndicacion: 'control', vigenteDesde: sumarDias(hoy, -20), proximoControl: sumarDias(hoy, 43) }, true, true, null, null],
    ['sal-3', 'n6', 'indicacion_salud', soto, null, dia(-31, '16:00'), 'Higiene del sueño', 'Acostarse a la misma hora y sin pantallas la hora antes de dormir.', { tipoIndicacion: 'recomendacion', vigenteDesde: sumarDias(hoy, -31), proximoControl: sumarDias(hoy, 20) }, true, true, null, null],
    ['s-m-1', 'n2', 'sesion', daniela, 'terapia_ocupacional', dia(-3, '11:00'), 'Vestirse con tarjetas', 'Se puso polera y pantalón con apoyo de 4 tarjetas.', {}, false, true, 'o-m', 'e-m-vestirse'],
    ['s-j-1', 'n3', 'sesion', daniela, 'terapia_ocupacional', dia(-6, '15:00'), 'Agenda visual', 'Usó la agenda para anticipar 3 cambios de actividad sin apoyo.', {}, false, true, 'o-j', 'e-j-agenda'],
  ]
  for (const [k, n, tipo, autor, disciplina, fecha, titulo, detalle, contenido, visible, visto, objetivo, estrategia] of registros) {
    ids[k] = (
      await c.query<{ id: string }>(
        `INSERT INTO registro (plan_id, tipo, autor_id, disciplina, fecha, titulo, detalle, contenido, visible_familia, visto_por_terapeuta, objetivo_id, estrategia_id)
         VALUES ($2,$3,$4,$5, ${TS},$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
        [
          fecha, plan[n], tipo, autor, disciplina,
          tipo === 'indicacion_salud' ? cifrador.cifrar(titulo, 'registro.titulo') : titulo,
          tipo === 'indicacion_salud' ? cifrador.cifrar(detalle, 'registro.detalle') : detalle,
          JSON.stringify(contenido), visible, visto, objetivo ? ids[objetivo] : null, estrategia ? ids[estrategia] : null],
      )
    ).rows[0]!.id
  }

  // ---------- Alerta de conflicto del Orquestador (C18) ----------
  await c.query(
    `INSERT INTO alerta (plan_id, registro_id, origen, titulo, detalle, urgente, conflicto, creada_en)
     VALUES ($2,$3,'conflicto',$4,$5,true,$6, ${TS})`,
    [
      dia(0, '08:31'),
      plan.n1,
      ids['sal-1'],
      'Posible conflicto con la rutina de la mañana',
      'La nueva indicación de salud puede dar somnolencia en la mañana, cuando está la pausa de movimiento.',
      JSON.stringify({
        registroId: ids['sal-1'],
        fuente: 'Indicación de salud · Dra. Soto',
        indicacion: cifrador.cifrar('Cambio de horario del tratamiento a la mañana; puede dar somnolencia los primeros días.', 'alerta.indicacion'),
        estrategiaId: ids['e-pausas'],
        estrategia: 'Pausa de movimiento antes de tareas de mesa',
        sugerencia: 'Observar la primera semana y, si hay somnolencia, mover la pausa a la tarde.',
        contactoId: soto,
      }),
    ],
  )

  // ---------- Propuesta pendiente del Analista (C09) ----------
  await c.query(
    `INSERT INTO propuesta (plan_id, estrategia_id, disciplina, pregunta, titulo, detalle, por_que, fuentes, para_familia, tarea, creada_en)
     VALUES ($2,$3,'terapia_ocupacional',$4,$5,$6,$7,$8,$9,$10, ${TS})`,
    [
      dia(-1, '15:58'),
      plan.n1,
      ids['e-pausas'],
      '¿Cómo llevar la pausa de movimiento a la rutina de la mañana?',
      'Pausa de movimiento también en la mañana',
      'Hacer una pausa de 1 minuto de movimiento antes de las tareas escolares de la mañana, en casa y en el aula.',
      'TO observa mejor regulación con pausas previas; Fono observa más atención en la mañana; el hogar registra 1 de 2 días con buen resultado.',
      JSON.stringify([
        { tipo: 'sesion', id: ids['s-to-1'], titulo: 'Sesión TO', fragmento: 'mejora en la autorregulación… pausas propioceptivas' },
        { tipo: 'sesion', id: ids['s-fono-1'], titulo: 'Sesión Fono', fragmento: 'mayor atención en bloque matinal' },
      ]),
      JSON.stringify({
        resumen: 'Vamos a probar la pausa de movimiento también en la mañana, antes de ir al colegio.',
        loQueVimos: 'T. se calma mejor cuando se mueve un minuto antes de sentarse, y pone más atención en la mañana.',
        loQueVamosAProbar: 'Hacer esa pausa también en la mañana, antes de salir al colegio.',
        comoAyudarEnCasa: 'Antes de tomar la mochila, un minuto de saltos o caminar como un animal.',
      }),
      JSON.stringify({
        estrategiaId: ids['e-pausas'],
        titulo: 'Pausa de movimiento en la mañana',
        momento: 'antes de salir al colegio',
        proposito: 'Moverse un minuto le ayuda a llegar al colegio más tranquilo y atento.',
        duracionMin: 1,
        materiales: [],
        pasos: ['Antes de tomar la mochila, invite a T. a saltar 10 veces o caminar como un animal.', 'Luego salgan juntos hacia el colegio.'],
        diasPorSemana: 3,
        diasSemana: [1, 2, 3, 4, 5],
        terminosGlosario: ['regulacion'],
        icono: 'movimiento',
      }),
    ],
  )

  // ---------- Orientación para el aula (C16, D01–D02) ----------
  // Vigente en el aula de T.: Daniela ya la aprobó y el docente aún no la abre.
  ids['oa-vigente'] = (
    await c.query<{ id: string }>(
      `INSERT INTO orientacion_aula (plan_id, docente_id, titulo, descripcion, que_observar, duracion_min, estado, creada_en, aprobada_por, aprobada_en)
       VALUES ($2,$3,$4,$5,$6,1,'aprobada', ${TS}, $7, ${TS} + interval '25 minutes') RETURNING id`,
      [
        dia(-8, '15:40'),
        plan.n1,
        rodrigo,
        'Pausa breve de movimiento',
        'Antes de las tareas de mesa en la mañana, ofrecer 1 minuto de movimiento: saltar, estirarse o llevar un recado.',
        'Cuánto tiempo se mantiene en la actividad después de la pausa.',
        daniela,
      ],
    )
  ).rows[0]!.id

  // ---------- Historial de la ficha (C06) ----------
  for (const [n, autor, accion, detalle] of [
    [-10, 'Daniela M.', 'Aprobó la tarea "Pausa de movimiento antes de las tareas"', 'Publicada para la familia.'],
    [-4, 'Daniela M.', 'Registró sesión de TO', null],
    [-1, 'Agente Analista', 'Generó una propuesta', '2 fuentes citadas.'],
  ] as const) {
    await c.query(`INSERT INTO evento_ficha (plan_id, fecha, autor, accion, detalle) VALUES ($2, ${TS}, $3, $4, $5)`, [dia(n, '16:00'), plan.n1, autor, accion, detalle])
  }

  return ids
}
