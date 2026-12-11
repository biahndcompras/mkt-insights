/**
 * Siembra de consultas para el modo modelo: qué parte del plan determinista (interpretar + llamadas) conviene
 * ejecutar antes de llamar al modelo, para que pueda responder en una sola ronda. Es conservadora: si hay dudas de
 * que la pregunta sea sobre ventas, o de que el plan lea bien el hilo de la conversación, no siembra nada y el modelo
 * pide sus consultas como siempre. Las consultas sembradas pasan por el mismo `ejecutar` (misma fuente, mismo
 * ámbito); las preguntas bloqueadas nunca llegan aquí porque responder() corta antes de llamar al modelo.
 */
import { periodoComparado } from "@/lib/dashboard/params";
import type { Filtros, Periodo } from "@/lib/semantic/contracts";
import { interpretar, llamadas } from "./determinista";
import { normalizar } from "./texto";
import type { Contexto } from "./tipos";

/** Palabras que dicen que la pregunta es sobre la venta del cubo (sin tildes ni mayúsculas). */
const VENTAS = new RegExp(String.raw`\b(vend\w*|ventas?|factur\w*|kilos?|kg|toneladas?|volumen|precios?|ticket|canal(es)?|rutas?|marcas?|productos?|articulos?|skus?|zonas?|sucursal(es)?|categorias?|empresas?|mcm|gksa|cay\w*|cae|caida|baj\w*|crec\w*|aument\w*|disminu\w*|variacion|acumulad\w*|ytd|kpi|indicadores|tendencia|evolucion|mensual|atipic\w*|mezcla|clientes con compra|cuant[oa]s clientes|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|20\d{2})\b`);

/** Palabras que apuntan a documentos o adjuntos: ahí no se siembran consultas de ventas. */
const FUENTES = /\b(adjunt\w*|archivos?|documentos?|minutas?|estudios?|informes?|fotos?|imagen(es)?|pdf|insights|presentacion(es)? de|el excel|la hoja)\b/;

/**
 * Las llamadas del plan determinista para sembrar, o [] si no conviene:
 * - la pregunta no nombra nada de ventas (charla, «¿qué puedes hacer?») ni filtros que el intérprete reconozca;
 * - habla de documentos o adjuntos (o nombra un adjunto): ahí el modelo decide si hace falta el cubo, como hoy;
 * - la conversación ya se apartó del contexto del dashboard (otra fecha u otros filtros en la última consulta, o un
 *   tramo de meses): el intérprete solo lee el dashboard, y el modelo debe seguir el hilo, así que mejor que pida él.
 */
export function llamadasSiembra(pregunta: string, ctx: Contexto) {
  const t = ` ${normalizar(pregunta).replace(/[¿?¡!.,;:()"«»]/g, " ").replace(/\s+/g, " ")} `;
  if (FUENTES.test(t)) return [];
  if (ctx.adjuntos?.nombres.some((n) => {
    const base = normalizar(n).replace(/\.[a-z0-9]+$/, "").trim();
    return base.length >= 3 && t.includes(base);
  })) return [];
  if (!hiloEnElDashboard(ctx)) return [];
  const plan = interpretar(pregunta, ctx);
  const heredados = ctx.estado.filtros;
  const filtrosHeredados = { canal: heredados.canal, ruta: heredados.ruta, marca: heredados.marca, producto: heredados.art_codigo, empresa: heredados.empresa };
  const nombraFiltro = clave(sinVacios(plan.filtros)) !== clave(sinVacios(filtrosHeredados));
  if (!VENTAS.test(t) && !nombraFiltro) return [];
  return llamadas(plan);
}

/** Si la última consulta de la conversación (memoria) usó el mismo periodo, comparación y filtros del dashboard. */
function hiloEnElDashboard({ memoria: m, estado: e }: Contexto) {
  if (!m) return true;
  // La última consulta fue un tramo de meses: el dashboard es de un mes, así que sembrar su plan sería contestar un
  // seguimiento («¿y en Detalle?») con un mes suelto. Que el modelo pida (vuelve a usar tramo_meses).
  if (m.desde) return false;
  const igual = (a: Periodo, b: Periodo) => a.anio === b.anio && a.mes === b.mes;
  if (m.periodo && !igual(m.periodo, e.periodo)) return false;
  if (m.comparado && !igual(m.comparado, periodoComparado(e.periodo, e.comparar))) return false;
  if (m.filtros && clave(sinVacios(m.filtros)) !== clave(sinVacios(e.filtros))) return false;
  return true;
}

const sinVacios = (f: Record<string, unknown> | Filtros) => Object.fromEntries(Object.entries(f).filter(([, v]) => v));
/** JSON con las claves ordenadas: dos objetos iguales dan la misma clave aunque sus claves vengan en otro orden. */
export const clave = (v: unknown): string =>
  Array.isArray(v) ? `[${v.map(clave).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${clave((v as Record<string, unknown>)[k])}`).join(",")}}`
  : JSON.stringify(v ?? null);
