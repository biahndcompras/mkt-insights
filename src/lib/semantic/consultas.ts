import type { z } from "zod";
import { z as zod } from "zod";
import {
  Acumulado, AcumuladoRequest, AtipicasRequest, Descomposicion, DescomposicionRequest, Kpi, KpiRequest, Puente, PuenteRequest,
  RutasAtipicas, SeriePunto, SerieRequest, TopFila, TopRequest, Tramo, TramoRequest, VariacionFila, VariacionRequest, VersionVigente,
} from "./contracts";
import { MetasCumplimiento } from "@/lib/metas/cumplimiento";

/** Llama una función del esquema ventas y valida su respuesta. */
export type Rpc = <T>(fn: string, args: Record<string, unknown>, schema: z.ZodType<T>) => Promise<T>;

/** Las consultas del contrato semántico sobre cualquier transporte (app: queries.ts; tests: cliente directo). */
export function crearConsultas(rpc: Rpc) {
  return {
    /** Última versión publicada con sus metadatos, o null si todavía no hay ninguna. */
    versionVigente: () => rpc("version_vigente", {}, VersionVigente.nullable()),

    kpiPeriodo(req: z.input<typeof KpiRequest>) {
      const r = KpiRequest.parse(req);
      return rpc("kpi_periodo", {
        p_version: r.version, p_anio: r.periodo.anio, p_mes: r.periodo.mes,
        p_anio_cmp: r.comparar.anio, p_mes_cmp: r.comparar.mes, p_filtros: r.filtros,
      }, Kpi);
    },

    variacionPorDimension(req: z.input<typeof VariacionRequest>) {
      const r = VariacionRequest.parse(req);
      return rpc("variacion_por_dimension", {
        p_version: r.version, p_dimension: r.dimension, p_anio: r.periodo.anio, p_mes: r.periodo.mes,
        p_anio_cmp: r.comparar.anio, p_mes_cmp: r.comparar.mes, p_filtros: r.filtros,
      }, zod.array(VariacionFila));
    },

    topContribuyentes(req: z.input<typeof TopRequest>) {
      const r = TopRequest.parse(req);
      return rpc("top_contribuyentes", {
        p_version: r.version, p_anio: r.periodo.anio, p_mes: r.periodo.mes,
        p_anio_cmp: r.comparar.anio, p_mes_cmp: r.comparar.mes, p_filtros: r.filtros, p_limite: r.limite,
      }, zod.array(TopFila));
    },

    serieMensual(req: z.input<typeof SerieRequest>) {
      const r = SerieRequest.parse(req);
      return rpc("serie_mensual", { p_version: r.version, p_anio: r.anio, p_filtros: r.filtros }, zod.array(SeriePunto));
    },

    descomposicion(req: z.input<typeof DescomposicionRequest>) {
      const r = DescomposicionRequest.parse(req);
      return rpc("descomposicion", {
        p_version: r.version, p_anio: r.periodo.anio, p_mes: r.periodo.mes,
        p_anio_cmp: r.comparar.anio, p_mes_cmp: r.comparar.mes, p_filtros: r.filtros,
      }, Descomposicion);
    },

    /** G9: variación de venta neta en volumen, precio, mezcla, productos nuevos y descontinuados (S23). */
    puentePrecioVolumenMezcla(req: z.input<typeof PuenteRequest>) {
      const r = PuenteRequest.parse(req);
      return rpc("puente_precio_volumen_mezcla", {
        p_version: r.version, p_anio: r.periodo.anio, p_mes: r.periodo.mes,
        p_anio_cmp: r.comparar.anio, p_mes_cmp: r.comparar.mes, p_filtros: r.filtros, p_limite: r.limite,
      }, Puente);
    },

    /** G9: enero..mes del periodo contra el mismo tramo del año anterior (S24). */
    acumuladoAnio(req: z.input<typeof AcumuladoRequest>) {
      const r = AcumuladoRequest.parse(req);
      return rpc("acumulado_anio", { p_version: r.version, p_anio: r.periodo.anio, p_mes: r.periodo.mes, p_filtros: r.filtros }, Acumulado);
    },

    /** Tramo desde..hasta contra los mismos meses del año anterior, con la apertura mes a mes (0049_tramo_meses.sql). */
    tramoMeses(req: z.input<typeof TramoRequest>) {
      const r = TramoRequest.parse(req);
      return rpc("tramo_meses", {
        p_version: r.version, p_anio_desde: r.desde.anio, p_mes_desde: r.desde.mes, p_anio_hasta: r.hasta.anio, p_mes_hasta: r.hasta.mes, p_filtros: r.filtros,
      }, Tramo);
    },

    /** G9: rutas cuya variación del mes se sale de su historia reciente (S25). */
    rutasAtipicas(req: z.input<typeof AtipicasRequest>) {
      const r = AtipicasRequest.parse(req);
      return rpc("rutas_atipicas", {
        p_version: r.version, p_anio: r.periodo.anio, p_mes: r.periodo.mes, p_filtros: r.filtros, p_limite: r.limite,
      }, RutasAtipicas);
    },

    /** G13: metas de venta contra lo vendido, del mes y de enero al mes (0048_metas.sql). Sin filtros: va al nivel de las metas. */
    metasCumplimiento(req: { version: number; periodo: { anio: number; mes: number } }) {
      return rpc("metas_cumplimiento", { p_version: req.version, p_anio: req.periodo.anio, p_mes: req.periodo.mes }, MetasCumplimiento);
    },
  };
}
