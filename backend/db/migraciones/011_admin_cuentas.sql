-- NeuroRed · Administración de cuentas, niños y vínculos (F08–F10).
--
-- La administración sigue sin ver datos clínicos: estas funciones devuelven solo los datos de
-- aprovisionamiento (cuenta, código e inicial del niño o niña, vínculos y estado de los permisos).
-- Nunca leen planes, registros, tareas ni indicaciones. Toda función exige un admin activo de la
-- misma fundación y corre con SECURITY DEFINER para poder operar sobre las tablas que RLS le oculta
-- al rol `neurored_app`.

-- ---------- Consultas de aprovisionamiento ----------

-- Personas de la fundación con su cantidad de niños o niñas vinculados (solo la cifra).
CREATE FUNCTION nr_admin_personas() RETURNS TABLE (
  id uuid,
  rol rol,
  nombre text,
  nombre_corto text,
  iniciales text,
  email text,
  telefono text,
  disciplina disciplina,
  cargo text,
  institucion text,
  requiere_2_pasos boolean,
  dos_pasos_activo boolean,
  activo boolean,
  ultimo_ingreso timestamptz,
  ninos integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (SELECT nr_fundacion_admin() AS id)
  SELECT u.id, u.rol, u.nombre, u.nombre_corto, u.iniciales, u.email, u.telefono,
    u.disciplina, u.cargo, u.institucion, u.requiere_2_pasos, u.totp_secreto IS NOT NULL,
    u.activo, u.ultimo_ingreso,
    (SELECT count(DISTINCT v.nino_id)::integer
     FROM vinculo v JOIN nino n ON n.id = v.nino_id
     WHERE v.usuario_id = u.id AND v.vigente AND n.fundacion_id = f.id)
  FROM usuario u, f
  WHERE u.fundacion_id = f.id
  ORDER BY u.rol, u.nombre
$$;

-- Próximo código de ficha libre ("NR-0143"). Solo administración puede leer la secuencia.
CREATE FUNCTION nr_admin_siguiente_codigo() RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
  v_max integer;
BEGIN
  SELECT max((regexp_match(codigo, '^NR-([0-9]+)$'))[1]::integer)
  INTO v_max
  FROM nino
  WHERE fundacion_id = v_fund AND codigo ~ '^NR-[0-9]+$';
  RETURN 'NR-' || lpad((coalesce(v_max, 0) + 1)::text, 4, '0');
END $$;

-- Niños y niñas de la fundación con la cantidad de vínculos por tipo de cuenta.
CREATE FUNCTION nr_admin_ninos() RETURNS TABLE (
  id uuid,
  codigo text,
  inicial text,
  edad smallint,
  curso text,
  equipo text[],
  vinculos integer,
  cuidadores integer,
  terapeutas integer,
  docentes integer,
  salud integer
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (SELECT nr_fundacion_admin() AS id)
  SELECT n.id, n.codigo, n.inicial, n.edad, n.curso, n.equipo::text[],
    (SELECT count(*)::integer FROM vinculo v WHERE v.nino_id = n.id AND v.vigente),
    (SELECT count(*)::integer FROM vinculo v JOIN usuario u ON u.id = v.usuario_id
      WHERE v.nino_id = n.id AND v.vigente AND u.rol = 'cuidador'),
    (SELECT count(*)::integer FROM vinculo v JOIN usuario u ON u.id = v.usuario_id
      WHERE v.nino_id = n.id AND v.vigente AND u.rol = 'terapeuta'),
    (SELECT count(*)::integer FROM vinculo v JOIN usuario u ON u.id = v.usuario_id
      WHERE v.nino_id = n.id AND v.vigente AND u.rol = 'docente'),
    (SELECT count(*)::integer FROM vinculo v JOIN usuario u ON u.id = v.usuario_id
      WHERE v.nino_id = n.id AND v.vigente AND u.rol = 'salud')
  FROM nino n, f
  WHERE n.fundacion_id = f.id
  ORDER BY n.codigo
$$;

-- Vínculos de un niño o niña con los datos mínimos de cada cuenta.
CREATE FUNCTION nr_admin_vinculos(p_nino uuid) RETURNS TABLE (
  usuario_id uuid,
  nombre text,
  iniciales text,
  email text,
  rol rol,
  parentesco text,
  es_representante boolean,
  vigente boolean
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (SELECT nr_fundacion_admin() AS id)
  SELECT v.usuario_id, u.nombre, u.iniciales, u.email, u.rol, v.parentesco, v.es_representante, v.vigente
  FROM vinculo v JOIN usuario u ON u.id = v.usuario_id, f
  WHERE v.nino_id = p_nino
    AND EXISTS (SELECT 1 FROM nino n WHERE n.id = p_nino AND n.fundacion_id = f.id)
  ORDER BY u.rol, u.nombre
$$;

-- Consentimientos de un niño o niña (incluye los que aún no tienen persona asignada).
CREATE FUNCTION nr_admin_consentimientos(p_nino uuid) RETURNS TABLE (
  id uuid,
  actor actor_consentimiento,
  usuario_id uuid,
  usuario_nombre text,
  especialidad text,
  alcance text,
  vigente_hasta text,
  otorgado_en timestamptz,
  revocado_en timestamptz
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH f AS (SELECT nr_fundacion_admin() AS id)
  SELECT c.id, c.actor, c.usuario_id, u.nombre, c.especialidad, c.alcance,
    to_char(c.vigente_hasta, 'YYYY-MM-DD'), c.otorgado_en, c.revocado_en
  FROM consentimiento c LEFT JOIN usuario u ON u.id = c.usuario_id, f
  WHERE c.nino_id = p_nino
    AND EXISTS (SELECT 1 FROM nino n WHERE n.id = p_nino AND n.fundacion_id = f.id)
  ORDER BY c.actor, u.nombre NULLS FIRST, c.otorgado_en DESC NULLS LAST
$$;

-- ---------- Altas y cambios ----------

-- Crea el niño o niña y su plan terapéutico. El código duplicado se informa como `codigo_en_uso`.
CREATE FUNCTION nr_admin_crear_nino(
  p_codigo text,
  p_inicial text,
  p_edad smallint,
  p_curso text,
  p_equipo disciplina[]
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
  v_id uuid;
BEGIN
  IF EXISTS (SELECT 1 FROM nino WHERE codigo = p_codigo) THEN
    RAISE EXCEPTION 'codigo_en_uso' USING ERRCODE = '23505';
  END IF;
  INSERT INTO nino (fundacion_id, codigo, inicial, edad, curso, equipo)
  VALUES (v_fund, p_codigo, p_inicial, p_edad, p_curso, coalesce(p_equipo, '{}'))
  RETURNING id INTO v_id;
  INSERT INTO plan_terapeutico (nino_id) VALUES (v_id);
  RETURN v_id;
END $$;

CREATE FUNCTION nr_admin_actualizar_nino(
  p_id uuid,
  p_inicial text,
  p_edad smallint,
  p_curso text,
  p_equipo disciplina[]
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
BEGIN
  UPDATE nino
  SET inicial = p_inicial, edad = p_edad, curso = p_curso, equipo = coalesce(p_equipo, '{}')
  WHERE id = p_id AND fundacion_id = v_fund;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
END $$;

-- Vincula (o reactiva el vínculo de) una cuenta con un niño o niña. Los profesionales no pueden
-- quedar como representantes legales.
CREATE FUNCTION nr_admin_vincular(
  p_nino uuid,
  p_usuario uuid,
  p_parentesco text,
  p_representante boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
  v_rol rol;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM nino WHERE id = p_nino AND fundacion_id = v_fund) THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  SELECT u.rol INTO v_rol FROM usuario u
  WHERE u.id = p_usuario AND u.fundacion_id = v_fund AND u.rol <> 'admin';
  IF v_rol IS NULL THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF p_representante AND v_rol <> 'cuidador' THEN
    RAISE EXCEPTION 'representante_invalido' USING ERRCODE = '22023';
  END IF;
  INSERT INTO vinculo (usuario_id, nino_id, parentesco, es_representante)
  VALUES (p_usuario, p_nino, p_parentesco, p_representante)
  ON CONFLICT (usuario_id, nino_id) DO UPDATE
    SET vigente = true, parentesco = excluded.parentesco, es_representante = excluded.es_representante;
END $$;

-- Quita el vínculo y revoca los consentimientos vigentes de esa persona para ese niño o niña.
CREATE FUNCTION nr_admin_desvincular(p_nino uuid, p_usuario uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
BEGIN
  IF NOT EXISTS (SELECT 1 FROM nino WHERE id = p_nino AND fundacion_id = v_fund) THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  UPDATE vinculo SET vigente = false, es_representante = false
  WHERE nino_id = p_nino AND usuario_id = p_usuario;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  UPDATE consentimiento
  SET revocado_en = now(), revocado_por = nr_usuario()
  WHERE nino_id = p_nino AND usuario_id = p_usuario
    AND otorgado_en IS NOT NULL AND revocado_en IS NULL;
END $$;

-- Otorga o renueva el consentimiento de una cuenta ya vinculada. Devuelve el id del consentimiento.
-- El actor debe corresponder al rol: terapeuta → terapeuta, docente → escuela, salud → salud.
CREATE FUNCTION nr_admin_otorgar_consentimiento(
  p_nino uuid,
  p_actor actor_consentimiento,
  p_usuario uuid,
  p_alcance text,
  p_hasta date
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
  v_rol rol;
  v_id uuid;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM nino WHERE id = p_nino AND fundacion_id = v_fund) THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  SELECT u.rol INTO v_rol FROM usuario u
  WHERE u.id = p_usuario AND u.fundacion_id = v_fund AND u.activo;
  IF v_rol IS NULL THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
  IF (p_actor = 'terapeuta' AND v_rol <> 'terapeuta')
     OR (p_actor = 'escuela' AND v_rol <> 'docente')
     OR (p_actor = 'salud' AND v_rol <> 'salud') THEN
    RAISE EXCEPTION 'rol_incompatible' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM vinculo WHERE nino_id = p_nino AND usuario_id = p_usuario AND vigente) THEN
    RAISE EXCEPTION 'sin_vinculo' USING ERRCODE = '22023';
  END IF;

  UPDATE consentimiento
  SET alcance = p_alcance,
      vigente_hasta = p_hasta,
      otorgado_en = coalesce(otorgado_en, now()),
      otorgado_por = coalesce(otorgado_por, nr_usuario()),
      revocado_en = NULL,
      revocado_por = NULL
  WHERE nino_id = p_nino AND actor = p_actor AND usuario_id = p_usuario
    AND otorgado_en IS NOT NULL AND revocado_en IS NULL
  RETURNING id INTO v_id;

  IF v_id IS NULL THEN
    INSERT INTO consentimiento (nino_id, actor, usuario_id, alcance, vigente_hasta, otorgado_en, otorgado_por)
    VALUES (p_nino, p_actor, p_usuario, p_alcance, p_hasta, now(), nr_usuario())
    RETURNING id INTO v_id;
  END IF;
  RETURN v_id;
END $$;

CREATE FUNCTION nr_admin_revocar_consentimiento(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
BEGIN
  UPDATE consentimiento c
  SET revocado_en = now(), revocado_por = nr_usuario()
  WHERE c.id = p_id AND c.otorgado_en IS NOT NULL AND c.revocado_en IS NULL
    AND EXISTS (SELECT 1 FROM nino n WHERE n.id = c.nino_id AND n.fundacion_id = v_fund);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
END $$;

CREATE FUNCTION nr_admin_autorizar_consentimiento(p_id uuid) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_fund uuid := nr_fundacion_admin();
BEGIN
  UPDATE consentimiento c
  SET otorgado_en = coalesce(c.otorgado_en, now()),
      otorgado_por = coalesce(c.otorgado_por, nr_usuario()),
      revocado_en = NULL,
      revocado_por = NULL
  WHERE c.id = p_id
    AND EXISTS (SELECT 1 FROM nino n WHERE n.id = c.nino_id AND n.fundacion_id = v_fund);
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no_encontrado' USING ERRCODE = 'P0002';
  END IF;
END $$;

REVOKE ALL ON FUNCTION
  nr_admin_personas(), nr_admin_siguiente_codigo(), nr_admin_ninos(), nr_admin_vinculos(uuid), nr_admin_consentimientos(uuid),
  nr_admin_crear_nino(text, text, smallint, text, disciplina[]),
  nr_admin_actualizar_nino(uuid, text, smallint, text, disciplina[]),
  nr_admin_vincular(uuid, uuid, text, boolean), nr_admin_desvincular(uuid, uuid),
  nr_admin_otorgar_consentimiento(uuid, actor_consentimiento, uuid, text, date),
  nr_admin_revocar_consentimiento(uuid), nr_admin_autorizar_consentimiento(uuid)
FROM PUBLIC;

GRANT EXECUTE ON FUNCTION
  nr_admin_personas(), nr_admin_siguiente_codigo(), nr_admin_ninos(), nr_admin_vinculos(uuid), nr_admin_consentimientos(uuid),
  nr_admin_crear_nino(text, text, smallint, text, disciplina[]),
  nr_admin_actualizar_nino(uuid, text, smallint, text, disciplina[]),
  nr_admin_vincular(uuid, uuid, text, boolean), nr_admin_desvincular(uuid, uuid),
  nr_admin_otorgar_consentimiento(uuid, actor_consentimiento, uuid, text, date),
  nr_admin_revocar_consentimiento(uuid), nr_admin_autorizar_consentimiento(uuid)
TO neurored_app;
