/**
 * Los pasos de la carga del mes, para guiarla como un asistente paso a paso en «Cargas y versiones». El paso en el
 * que está una carga sale de su estado en la base (no de lo que se pulsó en la pantalla): se puede cerrar la página
 * y al volver se retoma donde quedó.
 */
export const PASOS_CARGA = [
  { titulo: "Subir el archivo", corto: "Subir" },
  { titulo: "Validación automática", corto: "Validar" },
  { titulo: "Revisar y aprobar", corto: "Aprobar" },
  { titulo: "Publicar", corto: "Publicar" },
] as const;

export type PasoCarga = {
  /** 1 a 4: el paso en curso. 5: ya se publicó (todos completos). */
  actual: number;
  /** El paso en curso necesita atención (archivo con errores, subida incompleta, proceso detenido). */
  problema: boolean;
  /** Qué hay que hacer ahora, en una frase. */
  titulo: string;
};

/** `detenida`: el proceso dejó de dar señal. `aprobada`: tiene una aprobación que sigue al día. */
export function pasoDeCarga(c: { estado: string; detenida?: boolean; aprobada?: boolean } | null): PasoCarga {
  if (!c) return { actual: 1, problema: false, titulo: "Sube el Excel del mes" };
  switch (c.estado) {
    case "recibida": return { actual: 1, problema: true, titulo: "La subida quedó incompleta" };
    case "con_errores": return { actual: 1, problema: true, titulo: "El archivo no se pudo usar" };
    case "procesando":
      return c.detenida ? { actual: 2, problema: true, titulo: "La validación se detuvo" } : { actual: 2, problema: false, titulo: "Se está leyendo y validando el archivo" };
    case "validada":
      return c.aprobada ? { actual: 4, problema: false, titulo: "Publica la versión" } : { actual: 3, problema: false, titulo: "Revisa las alertas y aprueba la carga" };
    case "publicada": return { actual: 5, problema: false, titulo: "Versión publicada" };
    default: return { actual: 1, problema: true, titulo: "Esta carga ya no está en curso" };
  }
}
