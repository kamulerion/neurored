import { useState, type FormEvent } from 'react'
import { BookOpen, CircleHelp, ShieldCheck, User } from 'lucide-react'
import type { Permiso } from '@/api/client'
import type { NivelLectura, PerfilLectura } from '@/api/types'
import { Aviso } from '@/components/ui/Aviso'
import { Button } from '@/components/ui/Button'
import { Card, Eyebrow } from '@/components/ui/Card'
import { Chip } from '@/components/ui/Chip'
import { Dialog } from '@/components/ui/Dialog'
import { ListRow } from '@/components/ui/ListRow'
import { SkeletonCards } from '@/components/ui/Skeleton'
import { useCerrarSesion } from '@/features/auth/useCerrarSesion'
import { cx } from '@/lib/cx'
import { fmtCorto, fmtHora, fmtLargo } from '@/lib/fechas'
import { EncabezadoFamilia, ErrorCarga, COLUMNA_ANGOSTA } from './comunes'
import { useAutorizarPermiso, useCuenta, useGuardarPerfil, usePermisos, useRevocarPermiso } from './consultas'
import { conPunto } from './textos'

const NIVELES: { valor: NivelLectura; texto: string; detalle: string }[] = [
  { valor: 'basico', texto: 'Básico', detalle: 'Frases cortas y ejemplos de la vida diaria' },
  { valor: 'intermedio', texto: 'Intermedio', detalle: 'Algo más de detalle y algunos términos' },
  { valor: 'detallado', texto: 'Detallado', detalle: 'Incluye términos técnicos explicados' },
]

function resumenPerfil(p: PerfilLectura) {
  const nivel = NIVELES.find((n) => n.valor === p.nivel)?.texto ?? ''
  return [`Nivel ${nivel.toLowerCase()}`, p.conEjemplos && 'Con ejemplos', `${p.minutosSemana} min/semana`].filter(Boolean).join(' · ')
}

/** B19 — Mi cuenta (Figma 4:3959 / 10:17638). */
export function CuentaPage() {
  const { data, isPending, error, refetch } = useCuenta()
  const cerrarSesion = useCerrarSesion()
  return (
    <div className="md:max-w-[720px]">
      <EncabezadoFamilia
        avatarEnCelular
        eyebrow={data ? `${data.usuario.nombre}${data.parentesco ? ` · ${data.parentesco} de ${data.nino.inicial}` : ''}` : ' '}
        title="Mi cuenta"
      />
      {isPending ? (
        <SkeletonCards lineas={[2, 3, 2, 2]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : (
        <>
          <div className="flex flex-col gap-3">
            <ListRow
              to="/familia/cuenta/lectura"
              icon={<BookOpen className="size-5" strokeWidth={1.8} aria-hidden />}
              title="Perfil de lectura"
              detail={resumenPerfil(data.perfil)}
            />
            <ListRow
              to="/familia/cuenta/consentimientos"
              icon={<ShieldCheck className="size-5" strokeWidth={1.8} aria-hidden />}
              title="Consentimientos"
              detail={`Quién puede ver la información de ${data.nino.inicial}`}
              chip={<Chip tone={data.permisosActivos > 0 ? 'success' : 'neutral'}>{data.permisosActivos} {data.permisosActivos === 1 ? 'activo' : 'activos'}</Chip>}
            />
            <ListRow
              to="/familia/cuenta/contacto"
              icon={<User className="size-5" strokeWidth={1.8} aria-hidden />}
              title="Mis datos de contacto"
              detail="Correo y teléfono"
            />
            <ListRow
              to="/familia/ayuda"
              icon={<CircleHelp className="size-5" strokeWidth={1.8} aria-hidden />}
              title="Ayuda"
              detail="Canales de apoyo y preguntas frecuentes"
            />
          </div>
          <Button variant="secondary" block className="mt-6" onClick={cerrarSesion}>
            Cerrar sesión
          </Button>
        </>
      )}
    </div>
  )
}

/** B20 — Perfil de lectura (Figma 4:4040 / 10:17548). */
export function PerfilLecturaPage() {
  const { data, isPending, error, refetch } = useCuenta()
  return (
    <div className={COLUMNA_ANGOSTA}>
      <EncabezadoFamilia back="/familia/cuenta" avatarEnCelular title="Perfil de lectura">
        Así adaptamos los informes y tareas para usted. Puede cambiarlo cuando quiera.
      </EncabezadoFamilia>
      {isPending ? (
        <SkeletonCards lineas={[3, 3]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : (
        <FormPerfil inicial={data.perfil} />
      )}
    </div>
  )
}

function FormPerfil({ inicial }: { inicial: PerfilLectura }) {
  const [p, setP] = useState(inicial)
  const guardar = useGuardarPerfil()

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    guardar.mutate(p)
  }

  const casilla = 'size-5 shrink-0 accent-primary'
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5" noValidate>
      <fieldset>
        <legend className="mb-2 text-[13px] font-bold">¿Cómo prefiere que le expliquemos?</legend>
        <div className="flex flex-col gap-1">
          {NIVELES.map((n) => (
            <label
              key={n.valor}
              className={cx('flex cursor-pointer items-start gap-3 rounded-[12px] px-3 py-2', p.nivel === n.valor && 'bg-primary-soft')}
            >
              <input
                type="radio"
                name="nivel"
                value={n.valor}
                checked={p.nivel === n.valor}
                onChange={() => setP({ ...p, nivel: n.valor })}
                className={cx(casilla, 'mt-0.5')}
              />
              <span>
                <span className="block text-[15px] font-bold">{n.texto}</span>
                <span className="block text-[12px] text-muted">{n.detalle}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-[13px] font-bold">Formato</legend>
        <div className="flex flex-col gap-2 px-1">
          {(
            [
              ['conEjemplos', 'Con ejemplos de la casa'],
              ['pasoAPaso', 'Paso a paso numerado'],
              ['conImagenes', 'Con imágenes cuando existan'],
            ] as const
          ).map(([clave, texto]) => (
            <label key={clave} className="flex cursor-pointer items-center gap-3 py-1 text-[15px]">
              <input type="checkbox" checked={p[clave]} onChange={(e) => setP({ ...p, [clave]: e.target.checked })} className={casilla} />
              {texto}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="mb-2 text-[13px] font-bold">Tiempo que tiene en la semana</legend>
        <div className="grid grid-cols-3 gap-1 rounded-full bg-white p-1">
          {([5, 15, 30] as const).map((m) => (
            <label
              key={m}
              className={cx(
                'flex min-h-10 cursor-pointer items-center justify-center rounded-full text-[14px] font-bold has-focus-visible:outline-2 has-focus-visible:outline-primary',
                p.minutosSemana === m ? 'bg-primary text-white' : 'text-ink',
              )}
            >
              <input
                type="radio"
                name="minutos"
                value={m}
                checked={p.minutosSemana === m}
                onChange={() => setP({ ...p, minutosSemana: m })}
                className="sr-only"
              />
              {m} min
            </label>
          ))}
        </div>
      </fieldset>

      {guardar.isSuccess && <Aviso tono="exito">Guardamos sus preferencias. Los próximos informes llegarán así.</Aviso>}
      {guardar.isError && (
        <Aviso tono="error" titulo="No pudimos guardar">
          Revise su conexión e intente de nuevo.
        </Aviso>
      )}
      <Button type="submit" block disabled={guardar.isPending}>
        {guardar.isPending ? 'Guardando…' : 'Guardar cambios'}
      </Button>
    </form>
  )
}

type Resultado = { tipo: 'revocado' | 'autorizado'; permiso: Permiso } | null

/** B21 — Consentimientos; B22 — confirmar revocación; B23 — permiso revocado. Figma 4:4151, 4:4396, 4:4104. */
export function ConsentimientosPage() {
  const { data, isPending, error, refetch } = usePermisos()
  const revocar = useRevocarPermiso()
  const autorizar = useAutorizarPermiso()
  const [confirmar, setConfirmar] = useState<Permiso | null>(null)
  const [resultado, setResultado] = useState<Resultado>(null)
  const [verHistorial, setVerHistorial] = useState(false)
  const [fallo, setFallo] = useState(false)

  async function confirmarRevocacion() {
    if (!confirmar) return
    setFallo(false)
    try {
      const permiso = await revocar.mutateAsync(confirmar.id)
      setResultado({ tipo: 'revocado', permiso })
    } catch {
      setFallo(true)
    } finally {
      setConfirmar(null)
    }
  }

  async function onAutorizar(p: Permiso) {
    setFallo(false)
    try {
      const permiso = await autorizar.mutateAsync(p.id)
      setResultado({ tipo: 'autorizado', permiso })
    } catch {
      setFallo(true)
    }
  }

  const inicial = data?.nino.inicial ?? 'su hijo o hija'
  const nombre = (p: Permiso) => p.persona.split(' · ')[0]

  return (
    <div className="md:max-w-[720px]">
      <EncabezadoFamilia back="/familia/cuenta" avatarEnCelular title="Consentimientos">
        {conPunto(`Usted decide quién ve la información de ${inicial}`)} Puede revocar un permiso en cualquier momento.
      </EncabezadoFamilia>
      {isPending ? (
        <SkeletonCards lineas={[3, 3, 3]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : (
        <>
          {resultado && (
            <Aviso tono="exito" className="mb-3">
              {resultado.tipo === 'revocado'
                ? `Revocamos el permiso de ${nombre(resultado.permiso)} a las ${fmtHora(resultado.permiso.revocadoEn ?? '')}. ${conPunto(`Ya no puede ver información de ${inicial}`)}`
                : `Autorizamos a ${nombre(resultado.permiso)}. Desde ahora puede ver lo que indica el permiso.`}
            </Aviso>
          )}
          {fallo && (
            <Aviso tono="error" titulo="No pudimos hacer el cambio" className="mb-3">
              Revise su conexión e intente de nuevo. El permiso sigue como estaba.
            </Aviso>
          )}

          <ul className="flex flex-col gap-3 md:grid md:grid-cols-2">
            {data.permisos.map((p) => (
              <li key={p.id}>
                <Card className="flex h-full flex-col">
                  <div className="flex items-center justify-between gap-2">
                    <Eyebrow>{p.ambito}</Eyebrow>
                    <Chip tone={p.vigente ? 'success' : 'danger'}>{p.vigente ? 'Vigente' : 'Sin permiso'}</Chip>
                  </div>
                  <p className="mt-0.5 text-[15px] font-bold">{p.persona}</p>
                  <p className="text-[12px] leading-[1.45] text-muted">
                    {p.revocadoEn
                      ? `Revocado el ${fmtLargo(p.revocadoEn.slice(0, 10))}.`
                      : p.vigente
                        ? `${p.alcance}${p.vigenteHasta ? ` Vigente hasta ${fmtLargo(p.vigenteHasta)}.` : ''}`
                        : p.alcance}
                  </p>
                  <div className="mt-auto pt-3">
                    {p.vigente ? (
                      <button
                        type="button"
                        onClick={() => setConfirmar(p)}
                        className="min-h-10 w-full rounded-control bg-danger-soft text-[14px] font-bold text-danger hover:bg-[#fbdcd8]"
                      >
                        Revocar permiso
                      </button>
                    ) : (
                      <Button
                        variant="secondary"
                        size="md"
                        block
                        className="min-h-10 text-[14px]"
                        disabled={autorizar.isPending}
                        onClick={() => void onAutorizar(p)}
                      >
                        {p.revocadoEn ? 'Autorizar de nuevo' : 'Autorizar'}
                      </Button>
                    )}
                  </div>
                </Card>
              </li>
            ))}
          </ul>

          {resultado && <p className="mt-3 text-[12px] text-muted">La terapeuta fue informada del cambio.</p>}

          <button
            type="button"
            aria-expanded={verHistorial}
            onClick={() => setVerHistorial((v) => !v)}
            className="mt-4 text-[14px] font-bold text-primary-strong underline decoration-[1.2px] underline-offset-2"
          >
            {verHistorial ? 'Ocultar historial de permisos' : 'Ver historial de permisos'}
          </button>
          {verHistorial && <Historial permisos={data.permisos} />}

          <Dialog
            abierto={!!confirmar}
            onCerrar={() => setConfirmar(null)}
            variante="centrado"
            titulo={confirmar ? `¿Revocar el permiso de ${nombre(confirmar)}?` : ''}
          >
            <p className="mt-1 text-[14px] leading-[1.45]">
              {confirmar?.ambito === 'Escuela'
                ? 'Dejará de ver las estrategias para el aula de inmediato. Sus observaciones anteriores se mantienen en el plan.'
                : `Dejará de ver la información de ${inicial} de inmediato. Sus indicaciones anteriores se mantienen en el plan.`}
            </p>
            <div className="mt-4 flex flex-col gap-2">
              <Button block size="md" disabled={revocar.isPending} onClick={() => void confirmarRevocacion()}>
                {revocar.isPending ? 'Revocando…' : 'Sí, revocar'}
              </Button>
              <Button block size="md" variant="secondary" onClick={() => setConfirmar(null)}>
                Cancelar
              </Button>
            </div>
          </Dialog>
        </>
      )}
    </div>
  )
}

function Historial({ permisos }: { permisos: Permiso[] }) {
  const eventos = permisos
    .flatMap((p) => [
      p.otorgadoEn && { fecha: p.otorgadoEn, texto: `Autorizó a ${p.persona}` },
      p.revocadoEn && { fecha: p.revocadoEn, texto: `Revocó el permiso de ${p.persona}` },
    ])
    .filter((e): e is { fecha: string; texto: string } => !!e)
    .sort((a, b) => b.fecha.localeCompare(a.fecha))
  return (
    <Card className="mt-3">
      {eventos.length === 0 ? (
        <p className="text-[14px] text-muted">Aún no hay cambios de permisos.</p>
      ) : (
        <ul className="flex flex-col gap-2 text-[14px]">
          {eventos.map((e, i) => (
            <li key={i} className="flex gap-3">
              <span className="w-12 shrink-0 font-bold text-muted">{fmtCorto(e.fecha)}</span>
              {e.texto}
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

/** Mis datos de contacto (sin pantalla propia en el Figma). */
export function DatosContactoPage() {
  const { data, isPending, error, refetch } = useCuenta()
  return (
    <div className={COLUMNA_ANGOSTA}>
      <EncabezadoFamilia back="/familia/cuenta" avatarEnCelular title="Mis datos de contacto" />
      {isPending ? (
        <SkeletonCards lineas={[2, 2]} />
      ) : error ? (
        <ErrorCarga error={error} reintentar={refetch} />
      ) : (
        <>
          <Card>
            <dl className="flex flex-col gap-3 text-[15px]">
              <div>
                <dt className="text-[12px] font-bold text-muted uppercase">Correo</dt>
                <dd>{data.usuario.email}</dd>
              </div>
              <div>
                <dt className="text-[12px] font-bold text-muted uppercase">Teléfono</dt>
                <dd>{data.usuario.telefono ?? 'Sin teléfono registrado'}</dd>
              </div>
            </dl>
          </Card>
          <p className="mt-3 text-[13px] text-muted">Para cambiar estos datos, hable con la fundación.</p>
        </>
      )}
    </div>
  )
}
