-- NeuroRed · Búsqueda de texto completo en los registros (recuperación para el Agente Analista).
--
-- Mientras el servidor no tenga pgvector (003_vectores.sql), el backend elige qué registros entrega
-- al Analista con la búsqueda de texto completo de PostgreSQL: en español, sin distinguir tildes y
-- con el título pesando más que el detalle. Las filas siguen protegidas por las mismas políticas
-- (RLS) de `registro`: la búsqueda nunca devuelve lo que el usuario no puede ver.
--
-- Las indicaciones de salud NO se indexan: pueden nombrar medicación o diagnósticos y se guardan
-- cifradas (009_cifrado.sql); un índice las dejaría legibles. El backend las incluye siempre.

CREATE EXTENSION IF NOT EXISTS unaccent;

CREATE TEXT SEARCH CONFIGURATION neurored_es (COPY = spanish);
ALTER TEXT SEARCH CONFIGURATION neurored_es
  ALTER MAPPING FOR hword, hword_part, word WITH unaccent, spanish_stem;

ALTER TABLE registro ADD COLUMN busqueda tsvector GENERATED ALWAYS AS (
  CASE WHEN tipo = 'indicacion_salud' THEN NULL
       ELSE setweight(to_tsvector('neurored_es', titulo), 'A') || setweight(to_tsvector('neurored_es', detalle), 'B')
  END
) STORED;

CREATE INDEX registro_busqueda ON registro USING gin (busqueda);

-- Consulta amplia: basta con que aparezca una de las palabras de la pregunta (el orden lo da el rango).
CREATE FUNCTION nr_consulta_amplia(texto text) RETURNS tsquery
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
  RETURN replace(plainto_tsquery('neurored_es', texto)::text, '&', '|')::tsquery;
