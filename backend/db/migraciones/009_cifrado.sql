-- NeuroRed · Cifrado por campo (AES-256-GCM) de los datos de salud.
--
-- El título y el detalle de una indicación de salud pueden nombrar medicación o diagnósticos, y la
-- alerta de conflicto lleva una copia del texto. La aplicación los cifra con la clave de
-- `CLAVE_CIFRADO`, que nunca llega a la base (src/modulos/cifrado/cifrado.ts); aquí solo se exige
-- que lo guardado tenga el formato cifrado, para que un error del código no deje texto plano.
--
-- NOT VALID: rige para toda fila nueva o modificada. Las filas anteriores a esta migración se cifran
-- con `npm run db:cifrar`, que al terminar valida las restricciones.

ALTER TABLE registro ADD CONSTRAINT registro_salud_cifrada
  CHECK (tipo <> 'indicacion_salud' OR (titulo LIKE 'nrc1:%' AND detalle LIKE 'nrc1:%')) NOT VALID;

ALTER TABLE alerta ADD CONSTRAINT alerta_indicacion_cifrada
  CHECK (conflicto IS NULL OR NOT (conflicto ? 'indicacion') OR conflicto->>'indicacion' LIKE 'nrc1:%') NOT VALID;
