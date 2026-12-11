/**
 * Tramo libre de meses contra el mismo tramo del año anterior (0049_tramo_meses.sql): «¿cuánto varió julio a octubre
 * contra el mismo periodo del año anterior?» no se responde con dos meses sueltos. Primero la lógica pura (textos,
 * advertencias, herramienta, intérprete, siembra, memoria y verificador con un doble); después, contra la versión
 * publicada del Supabase local, que el tramo cuadre con el acumulado, con la serie y con el KPI de un mes. La parte con
 * base se salta si no hay service_role (CI sin base). Solo lee.
 */
import { createClient } from "@supabase/supabase-js";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { interpretar, llamadas } from "@/lib/asistente/determinista";
import { ejecutar, ErrorHerramienta } from "@/lib/asistente/herramientas";
import { acotarMemoria, memoriaDe } from "@/lib/asistente/memoria";
import { sistema } from "@/lib/asistente/modelo";
import { responder } from "@/lib/asistente/responder";
import { llamadasSiembra } from "@/lib/asistente/siembra";
import type { Contexto, Fuente } from "@/lib/asistente/tipos";
import { cifrasNoVerificadas, cifrasPermitidas } from "@/lib/asistente/verificar";
import { advertenciasTramo, rangoAcumulado, rangoTramo, rangoTramoVs, tramoComparable } from "@/lib/dashboard/analisis";
import { crearConsultas, type Rpc } from "@/lib/semantic/consultas";
import type { Tramo, VersionVigente } from "@/lib/semantic/contracts";

const meta: VersionVigente["metadatos"] = {
  periodos: [
    ...Array.from({ length: 12 }, (_, i) => ({ anio: 2025, mes: i + 1, dias: 26, ultimo_dia: `2025-${String(i + 1).padStart(2, "0")}-28`, cerrado: true })),
    ...Array.from({ length: 9 }, (_, i) => ({ anio: 2026, mes: i + 1, dias: 26, ultimo_dia: `2026-${String(i + 1).padStart(2, "0")}-28`, cerrado: true })),
    { anio: 2026, mes: 10, dias: 12, ultimo_dia: "2026-10-15", cerrado: false },
  ],
  canal: ["Detalle", "Mayoreo", "Moderno"],
  ruta: ["127 - EL PARAÍSO", "103 - WALMART ZC"],
  marca: ["ORO", "MAYA"],
  producto: [{ codigo: "1001", descripcion: "CAFE ORO 400G" }],
  rutas_total: 2,
};
const version: VersionVigente = { version: 1, fecha_corte: "2026-10-15", conciliada_bi: false, publicado_en: "2026-10-28T00:00:00Z", archivo: "Data Historica.xlsx", metadatos: meta };

// Julio a octubre 2026 de la versión real del Supabase local (octubre parcial).
const mes = (m: number, venta_neta: number, kg: number, venta_neta_cmp: number, kg_cmp: number) => ({ anio: 2026, mes: m, hay: true, hay_cmp: true, venta_neta, kg, venta_neta_cmp, kg_cmp });
const TRAMO: Tramo = {
  desde: { anio: 2026, mes: 7 }, hasta: { anio: 2026, mes: 10 },
  venta_neta: 460531480.41, kg: 2120056.6173, precio_kg: 217.23, clientes_con_compra: 21801,
  venta_neta_cmp: 702406812.43, kg_cmp: 4049430.1515, precio_kg_cmp: 173.46, clientes_con_compra_cmp: 19839,
  meses: [7, 8, 9, 10].map((m) => ({ anio: 2026, mes: m })), meses_cmp: [7, 8, 9, 10].map((m) => ({ anio: 2025, mes: m })),
  por_mes: [
    mes(7, 144314119.87, 662486.7678, 170499886.07, 974808.802),
    mes(8, 150549006.14, 701088.1414, 201358171.61, 1363516.8633),
    mes(9, 140170115, 641341.191, 153307095.94, 850727.5531),
    mes(10, 25498239.4, 115140.5171, 177241658.81, 860376.9331),
  ],
};
// Enero a marzo 2025: el año anterior (2024) no está en la versión.
const SIN_BASE: Tramo = {
  desde: { anio: 2025, mes: 1 }, hasta: { anio: 2025, mes: 3 },
  venta_neta: 450000000, kg: 2500000, precio_kg: 180, clientes_con_compra: 20000,
  venta_neta_cmp: 0, kg_cmp: 0, precio_kg_cmp: null, clientes_con_compra_cmp: 0,
  meses: [1, 2, 3].map((m) => ({ anio: 2025, mes: m })), meses_cmp: [],
  por_mes: [1, 2, 3].map((m) => ({ anio: 2025, mes: m, hay: true, hay_cmp: false, venta_neta: 150000000, kg: 833333.3333, venta_neta_cmp: 0, kg_cmp: 0 })),
};

const pedidos: unknown[] = [];
const fuente: Fuente & Record<string, unknown> = {
  kpiPeriodo: async () => ({ venta_neta: 25498239.4, kg: 115140.5171, precio_kg: 221.45, clientes_con_compra: 9000, venta_neta_cmp: 177241658.81, kg_cmp: 860376.9331, precio_kg_cmp: 206.0, clientes_con_compra_cmp: 15000, rutas_con_venta: 2, rutas_total: 2 }),
  variacionPorDimension: async () => [],
  topContribuyentes: async () => [],
  serieMensual: async () => [],
  descomposicion: async () => { throw new Error("no se usa"); },
  tramoMeses: async (req: { desde: { anio: number } }) => {
    pedidos.push(req);
    return req.desde.anio === 2025 ? SIN_BASE : TRAMO;
  },
};
const ctx = (over: Partial<Contexto> = {}): Contexto => ({
  fuente, version, estado: { periodo: { anio: 2026, mes: 9 }, comparar: "anio", filtros: {} }, ...over,
});

describe("textos y advertencias del tramo", () => {
  it("rango: mismo año, un mes, cruce de año; desde enero es el del acumulado", () => {
    expect(rangoTramo({ anio: 2026, mes: 7 }, { anio: 2026, mes: 10 })).toBe("jul–oct 2026");
    expect(rangoTramo({ anio: 2026, mes: 10 }, { anio: 2026, mes: 10 })).toBe("oct 2026");
    expect(rangoTramo({ anio: 2025, mes: 11 }, { anio: 2026, mes: 2 })).toBe("nov 2025–feb 2026");
    expect(rangoTramo({ anio: 2026, mes: 1 }, { anio: 2026, mes: 9 })).toBe(rangoAcumulado(2026, 9));
    expect(rangoTramoVs({ anio: 2025, mes: 11 }, { anio: 2026, mes: 2 })).toBe("nov 2025–feb 2026 vs. nov 2024–feb 2025");
  });

  it("mes parcial dentro del tramo, sin certificar y comparación incompleta", () => {
    expect(tramoComparable(TRAMO)).toBe(true);
    expect(advertenciasTramo(TRAMO, meta.periodos)).toEqual([
      "Octubre 2026 parcial: 12 días con venta, corte 15-oct-2026; el tramo lo suma tal como está, frente a un mes completo del otro año.",
    ]);
    expect(tramoComparable(SIN_BASE)).toBe(false);
    const sinBase = advertenciasTramo(SIN_BASE, meta.periodos);
    expect(sinBase[0]).toBe("Ene–mar 2024 no tiene datos en esta versión (el histórico de esta versión empieza en enero 2025): no hay contra qué comparar, así que no se da variación.");
    expect(sinBase.join(" ")).toMatch(/El tramo incluye meses sin certificar \(hasta junio 2025\)/);
    // Cruza el inicio del histórico: nov–dic 2024 faltan, ene–feb 2025 están.
    const cruce: Tramo = { ...SIN_BASE, desde: { anio: 2025, mes: 11 }, hasta: { anio: 2026, mes: 2 },
      por_mes: [[2025, 11, false], [2025, 12, false], [2026, 1, true], [2026, 2, true]].map(([anio, m, hay_cmp]) => ({ anio: anio as number, mes: m as number, hay: true, hay_cmp: hay_cmp as boolean, venta_neta: 1, kg: 1, venta_neta_cmp: 1, kg_cmp: 1 })) };
    expect(advertenciasTramo(cruce, meta.periodos)[0]).toBe("Nov 2024–feb 2025 incompleto: sin datos de noviembre 2024, diciembre 2024 en esta versión (el histórico de esta versión empieza en enero 2025); la comparación no sería pareja, así que no se da variación.");
  });
});

describe("herramienta tramo_meses", () => {
  it("tramo contra el mismo tramo del año anterior, con apertura mes a mes y cifras que pasan el verificador", async () => {
    const r = await ejecutar("tramo_meses", { desde: "2026-07", hasta: "2026-10" }, ctx(), "c1");
    expect(r).toMatchObject({
      herramienta: "tramo_meses", calculo: "ventas.tramo_meses", argumentos: { desde: "2026-07", hasta: "2026-10", filtros: {} },
      periodo: { anio: 2026, mes: 10 }, comparado: { anio: 2025, mes: 10 },
    });
    expect(r.hechos[0]).toBe("Tramo jul–oct 2026: venta neta L 460.5 M vs. L 702.4 M en jul–oct 2025 (−L 241.9 M, −34.4%).");
    expect(r.hechos[1]).toBe("Volumen 2,120 t vs. 4,049 t (−47.6%); precio promedio L 217.23/kg vs. L 173.46/kg (+25.2%); clientes con compra en el tramo 21,801 vs. 19,839 (+9.9%).");
    expect(r.hechos[2]).toBe("Mes a mes contra el año anterior, venta neta: julio −15.4%, agosto −25.2%, septiembre −8.6%, octubre (parcial) −85.6%.");
    expect(r.hechos[3]).toMatch(/^Octubre 2026 parcial/);
    expect(r.visual).toMatchObject({ tipo: "tabla", titulo: "Tramo · jul–oct 2026 vs. jul–oct 2025", columnas: ["Indicador", "Jul–oct 2026", "Jul–oct 2025", "Variación"] });
    if (r.visual?.tipo !== "tabla") throw new Error("visual");
    expect(r.visual.filas).toHaveLength(8);
    expect(r.visual.filas[4]).toEqual(["Venta neta · julio", "L 144.3 M", "L 170.5 M", "−15.4%"]);
    const ok = cifrasPermitidas([r.resumen, r.hechos]);
    expect(cifrasNoVerificadas("De julio a octubre la venta neta cayó 34.4% (−L 241.9 M) contra el mismo tramo de 2025, con 21,801 clientes con compra.", ok)).toEqual([]);
    // Una cifra de un solo mes que no está en el tramo no pasa.
    expect(cifrasNoVerificadas("En octubre cayó 12.3%.", ok)).toEqual(["12.3"]);
    expect(JSON.stringify(r.resumen)).not.toMatch(/cliente_(codigo|nombre)|subgrupo/);
  });

  it("sin datos completos del año anterior lo dice con palabras y no da variación", async () => {
    const r = await ejecutar("tramo_meses", { desde: "2025-01", hasta: "2025-03" }, ctx(), "c1");
    expect(r.hechos[0]).toBe("Tramo ene–mar 2025: venta neta L 450.0 M, volumen 2,500 t, precio promedio L 180.00/kg y 20,000 clientes con compra en el tramo.");
    expect(r.hechos[1]).toMatch(/^Ene–mar 2024 no tiene datos en esta versión .*no se da variación\.$/);
    expect(r.hechos.join(" ")).not.toMatch(/[+−]\d/);
    expect(r.resumen).toMatchObject({ comparacion: expect.stringMatching(/^no hay variación/) });
    expect((r.resumen as { indicadores: { variacion: string; anterior: string }[] }).indicadores.every((i) => i.variacion === "sin comparación" && i.anterior === "—")).toBe(true);
  });

  it("valida el tramo antes de consultar", async () => {
    pedidos.length = 0;
    await expect(ejecutar("tramo_meses", { desde: "2026-10", hasta: "2026-07" }, ctx(), "c1")).rejects.toThrow(/desde \(octubre 2026\) va después de hasta/);
    await expect(ejecutar("tramo_meses", { desde: "2025-01", hasta: "2026-02" }, ctx(), "c1")).rejects.toThrow(/14 meses: el máximo es 12/);
    await expect(ejecutar("tramo_meses", { desde: "2026-07", hasta: "2026-12" }, ctx(), "c1")).rejects.toThrow(/diciembre 2026 no tiene datos/);
    await expect(ejecutar("tramo_meses", { desde: "julio", hasta: "2026-10" }, ctx(), "c1")).rejects.toThrow(ErrorHerramienta);
    expect(pedidos).toEqual([]);
    const viejo: Fuente = { kpiPeriodo: fuente.kpiPeriodo, variacionPorDimension: fuente.variacionPorDimension, topContribuyentes: fuente.topContribuyentes, serieMensual: fuente.serieMensual, descomposicion: fuente.descomposicion };
    await expect(ejecutar("tramo_meses", { desde: "2026-07", hasta: "2026-10" }, { ...ctx(), fuente: viejo }, "c1")).rejects.toThrow(/no está disponible/);
  });
});

describe("intérprete, siembra y respuesta automática", () => {
  const tramoDe = (pregunta: string, c = ctx()) => {
    const p = interpretar(pregunta, c);
    return p.tipo === "tramo" ? `${p.desde!.anio}-${p.desde!.mes}..${p.periodo.anio}-${p.periodo.mes}` : p.tipo;
  };

  it.each([
    ["¿Cuánto varió julio a octubre contra el mismo período del año anterior?", "2026-7..2026-10"],
    ["Ventas de julio a octubre", "2026-7..2026-10"],
    ["de julio a octubre de 2025", "2025-7..2025-10"],
    ["entre noviembre y febrero", "2025-11..2026-2"],
    ["¿Cómo nos fue en el tercer trimestre?", "2026-7..2026-9"],
    ["Q4 contra el año pasado", "2025-10..2025-12"],
    ["cuarto trimestre 2026", "2026-10..2026-10"], // recortado a los meses con datos
    ["primer semestre 2025 en Mayoreo", "2025-1..2025-6"],
    ["últimos 6 meses contra el año pasado", "2026-4..2026-9"], // terminan en el mes del dashboard
    ["el último trimestre", "2026-7..2026-9"],
    ["enero a marzo", "2026-1..2026-3"],
  ])("%s → %s", (pregunta, esperado) => expect(tramoDe(pregunta)).toBe(esperado));

  it.each([
    ["Compara julio 2026 con julio 2025", "diagnostico"], // mes contra mes, como antes
    ["¿Cuánto cayó la venta de agosto a septiembre?", "diagnostico"],
    ["julio y agosto por canal", "dimension"],
    ["¿Cómo vamos en lo que va del año?", "acumulado"],
    ["últimos meses", "serie"],
  ])("no es tramo: %s → %s", (pregunta, tipo) => expect(tramoDe(pregunta)).toBe(tipo));

  it("arma una sola llamada a tramo_meses con los filtros de la pregunta, y la siembra la usa", () => {
    expect(llamadas(interpretar("julio a octubre en Mayoreo contra el año anterior", ctx()))).toEqual([
      { herramienta: "tramo_meses", args: { desde: "2026-07", hasta: "2026-10", filtros: { canal: "Mayoreo" } } },
    ]);
    expect(llamadasSiembra("¿Cuánto varió julio a octubre contra el mismo período del año anterior?", ctx()).map((l) => l.herramienta)).toEqual(["tramo_meses"]);
  });

  it("modo automático: responde el tramo, no dos meses sueltos, con la evidencia del tramo", async () => {
    const r = await responder("¿Cuánto varió julio a octubre contra el mismo período del año anterior?", [], ctx(), null);
    expect(r.modo).toBe("determinista");
    expect(r.texto).toMatch(/^Tramo jul–oct 2026: venta neta L 460.5 M vs\. L 702.4 M en jul–oct 2025 \(−L 241.9 M, −34.4%\)\. Volumen/);
    expect(r.consultas.map((c) => c.herramienta)).toEqual(["tramo_meses"]);
    expect(r.evidencia.periodo).toBe("jul–oct 2026 vs. jul–oct 2025");
    expect(r.evidencia.advertencias.join(" ")).toMatch(/Octubre 2026 parcial: 12 días/);
    const sinBase = await responder("¿Cómo nos fue en el primer trimestre de 2025 contra el año anterior?", [], ctx(), null);
    expect(sinBase.texto).toMatch(/^Tramo ene–mar 2025: venta neta L 450.0 M.*Ene–mar 2024 no tiene datos en esta versión/);
    expect(sinBase.texto).not.toMatch(/%/);
  });
});

describe("modelo, memoria y verificador", () => {
  function respuestasModelo(mensajes: { content?: string; tool_calls?: unknown[] }[]) {
    let i = 0;
    return vi.fn<typeof fetch>(async () =>
      Response.json({ choices: [{ message: { content: mensajes[i]?.content ?? null, tool_calls: mensajes[i++]?.tool_calls } }] }));
  }
  const llamaTramo = { tool_calls: [{ id: "t1", type: "function", function: { name: "tramo_meses", arguments: JSON.stringify({ desde: "2026-07", hasta: "2026-10" }) } }] };

  it("con el tramo no se agrega el KPI del último mes: sus cifras no pasan por las del tramo", async () => {
    const fetch = respuestasModelo([llamaTramo, { content: JSON.stringify({ texto: "De julio a octubre la venta neta cayó 34.4% contra 2025.", hipotesis: [], visuales: ["c1"] }) }]);
    const r = await responder("¿Cuánto varió julio a octubre?", [], ctx(), { apiKey: "test", modelo: "m", fetch, sembrar: false });
    expect(r.modo).toBe("modelo");
    expect(r.texto).toBe("De julio a octubre la venta neta cayó 34.4% contra 2025.");
    expect(r.consultas.map((c) => c.herramienta)).toEqual(["tramo_meses"]);
    expect(r.evidencia.periodo).toBe("jul–oct 2026 vs. jul–oct 2025");
    // L 25.5 M de octubre está en la apertura mes a mes; 9,000 clientes saldría del KPI de octubre, que no se agrega.
    const otra = respuestasModelo([llamaTramo, { content: JSON.stringify({ texto: "Octubre vendió L 25.5 M pero 9,000 clientes.", hipotesis: [], visuales: [] }) }]);
    const m = await responder("¿Cuánto varió julio a octubre?", [], ctx(), { apiKey: "test", modelo: "m", fetch: otra, sembrar: false });
    expect(m.evidencia.advertencias[0]).toMatch(/cifras que no salen de las consultas \(9,000\)/);
    expect(m.texto).toMatch(/^Tramo jul–oct 2026/);
  });

  it("la memoria recuerda el tramo; el siguiente turno no siembra un mes suelto y el prompt nombra el tramo", async () => {
    const r = await responder("¿Cuánto varió julio a octubre contra el mismo período del año anterior?", [], ctx(), null);
    const m = acotarMemoria(memoriaDe(r), meta)!;
    expect(m).toEqual({ desde: { anio: 2026, mes: 7 }, periodo: { anio: 2026, mes: 10 }, comparado: { anio: 2025, mes: 10 }, filtros: {}, herramienta: "tramo_meses" });
    // Aunque el dashboard esté en octubre contra el año anterior, «¿y en Detalle?» no se siembra con el KPI de octubre.
    const enOctubre = ctx({ memoria: m, estado: { periodo: { anio: 2026, mes: 10 }, comparar: "anio", filtros: {} } });
    expect(llamadasSiembra("¿y en Detalle?", enOctubre)).toEqual([]);
    expect(sistema(enOctubre)).toContain("Última consulta de esta conversación: tramo de 2026-07 a 2026-10 contra el mismo tramo del año anterior (tramo_meses)");
    expect(sistema(enOctubre)).toContain("vuelve a usar tramo_meses con el mismo desde y hasta");
    expect(sistema(ctx())).toContain("2c. Si preguntan por un tramo o rango de meses");
    // Un desde fuera de la versión no entra al prompt.
    expect(acotarMemoria({ ...m, desde: { anio: 2019, mes: 1 } }, meta)).not.toHaveProperty("desde");
  });
});

// ------------------------------------------------------------------------------------------------------------------
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY, anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

describe.skipIf(!url || !key)("tramo contra la versión publicada (Supabase local)", () => {
  let consultas: ReturnType<typeof crearConsultas>;
  let v: VersionVigente;
  let filtrosPrueba: Record<string, string>[];
  beforeAll(async () => {
    const sb = createClient(url!, key!, { auth: { persistSession: false } });
    const rpc: Rpc = async (fn, args, schema) => {
      const { data, error } = await sb.schema("ventas").rpc(fn, args);
      if (error) throw new Error(`${fn}: ${error.message}`);
      return schema.parse(data);
    };
    consultas = crearConsultas(rpc);
    v = (await consultas.versionVigente())!;
    const canal = v.metadatos.canal.find((c) => c === "Detalle") ?? v.metadatos.canal[0];
    const marca = v.metadatos.marca.find((m) => m === "ORO") ?? v.metadatos.marca[0];
    // Cada rama de clientes con compra: sin filtro, empresa, un filtro (canal, marca, ruta), dos filtros y producto.
    filtrosPrueba = [{}, { empresa: "MCM" }, { canal }, { marca }, { ruta: v.metadatos.ruta[0] }, { canal, marca }, { art_codigo: v.metadatos.producto[0].codigo }];
  });

  const centavos = (x: number) => Math.round(x * 100);
  const ultimo = () => v.metadatos.periodos.at(-1)!;

  it("desde enero es idéntico al acumulado del año, con y sin filtros", async () => {
    const hasta = { anio: ultimo().anio, mes: ultimo().mes };
    for (const filtros of filtrosPrueba) {
      const [t, a] = await Promise.all([
        consultas.tramoMeses({ version: v.version, desde: { anio: hasta.anio, mes: 1 }, hasta, filtros }),
        consultas.acumuladoAnio({ version: v.version, periodo: hasta, filtros }),
      ]);
      const indicadores = ["venta_neta", "kg", "precio_kg", "clientes_con_compra", "venta_neta_cmp", "kg_cmp", "precio_kg_cmp", "clientes_con_compra_cmp"] as const;
      expect(indicadores.map((k) => t[k])).toEqual(indicadores.map((k) => a[k]));
      expect(t.meses.map((p) => p.mes)).toEqual(a.meses);
      expect(t.meses_cmp.map((p) => p.mes)).toEqual(a.meses_cmp);
    }
  }, 120_000);

  it("venta y kg son la suma de la serie mensual; cada mes de la apertura es el de la serie", async () => {
    const hasta = { anio: ultimo().anio, mes: ultimo().mes };
    const desde = { anio: hasta.anio, mes: Math.max(1, hasta.mes - 3) };
    const [t, serie, serieAnt] = await Promise.all([
      consultas.tramoMeses({ version: v.version, desde, hasta, filtros: {} }),
      consultas.serieMensual({ version: v.version, anio: hasta.anio, filtros: {} }),
      consultas.serieMensual({ version: v.version, anio: hasta.anio - 1, filtros: {} }),
    ]);
    const enTramo = (s: typeof serie) => s.filter((x) => x.mes >= desde.mes && x.mes <= hasta.mes);
    const suma = (s: typeof serie, k: "venta_neta" | "kg") => enTramo(s).reduce((n, x) => n + Math.round(x[k] * 10000), 0);
    expect(centavos(t.venta_neta) * 100).toBe(suma(serie, "venta_neta"));
    expect(centavos(t.venta_neta_cmp) * 100).toBe(suma(serieAnt, "venta_neta"));
    expect(Math.round(t.kg * 10000)).toBe(suma(serie, "kg"));
    expect(Math.round(t.kg_cmp * 10000)).toBe(suma(serieAnt, "kg"));
    expect(t.por_mes.map((m) => [m.mes, m.venta_neta, m.venta_neta_cmp])).toEqual(
      enTramo(serie).map((x) => [x.mes, x.venta_neta, serieAnt.find((y) => y.mes === x.mes)?.venta_neta ?? 0]));
  }, 60_000);

  it("un tramo de un mes da los clientes con compra del KPI de ese mes contra el mismo mes del año anterior (cada rama)", async () => {
    const p = v.metadatos.periodos.findLast((x) => x.mes > 1 && v.metadatos.periodos.some((y) => y.anio === x.anio - 1 && y.mes === x.mes))!;
    const periodo = { anio: p.anio, mes: p.mes }, comparar = { anio: p.anio - 1, mes: p.mes };
    for (const filtros of filtrosPrueba) {
      const [t, k] = await Promise.all([
        consultas.tramoMeses({ version: v.version, desde: periodo, hasta: periodo, filtros }),
        consultas.kpiPeriodo({ version: v.version, periodo, comparar, filtros }),
      ]);
      expect([t.clientes_con_compra, t.clientes_con_compra_cmp, centavos(t.venta_neta), centavos(t.venta_neta_cmp)])
        .toEqual([k.clientes_con_compra, k.clientes_con_compra_cmp, centavos(k.venta_neta), centavos(k.venta_neta_cmp)]);
    }
  }, 120_000);

  it("clientes del tramo: distintos en todo el tramo (entre el mayor mes y la suma), y por empresa se suman", async () => {
    const hasta = { anio: ultimo().anio, mes: ultimo().mes };
    const desde = { anio: hasta.anio, mes: Math.max(2, hasta.mes - 3) };
    const pedir = (filtros: Record<string, string>) => consultas.tramoMeses({ version: v.version, desde, hasta, filtros });
    const [todo, gksa, mcm] = await Promise.all([pedir({}), pedir({ empresa: "GKSA" }), pedir({ empresa: "MCM" })]);
    expect(gksa.clientes_con_compra + mcm.clientes_con_compra).toBe(todo.clientes_con_compra);
    expect(gksa.clientes_con_compra_cmp + mcm.clientes_con_compra_cmp).toBe(todo.clientes_con_compra_cmp);
    const porMes = await Promise.all(todo.por_mes.map((m) => consultas.tramoMeses({ version: v.version, desde: m, hasta: m, filtros: {} })));
    const clientesMes = porMes.map((x) => x.clientes_con_compra);
    expect(todo.clientes_con_compra).toBeGreaterThanOrEqual(Math.max(...clientesMes));
    expect(todo.clientes_con_compra).toBeLessThan(clientesMes.reduce((s, x) => s + x, 0));
  }, 120_000);

  it("cruza de año y marca los meses sin datos; rechaza tramos inválidos", async () => {
    const t = await consultas.tramoMeses({ version: v.version, desde: { anio: 2025, mes: 11 }, hasta: { anio: 2026, mes: 2 }, filtros: {} });
    expect(t.por_mes.map((m) => [m.anio, m.mes, m.hay, m.hay_cmp])).toEqual([[2025, 11, true, false], [2025, 12, true, false], [2026, 1, true, true], [2026, 2, true, true]]);
    expect(t.meses_cmp).toEqual([{ anio: 2025, mes: 1 }, { anio: 2025, mes: 2 }]);
    expect(tramoComparable(t)).toBe(false);
    await expect(consultas.tramoMeses({ version: v.version, desde: { anio: 2026, mes: 5 }, hasta: { anio: 2026, mes: 3 }, filtros: {} })).rejects.toThrow(/tramo inválido/);
    await expect(consultas.tramoMeses({ version: v.version, desde: { anio: 2025, mes: 1 }, hasta: { anio: 2026, mes: 1 }, filtros: {} })).rejects.toThrow(/tramo inválido/);
  }, 60_000);

  it.skipIf(!anon)("sin sesión no se puede llamar", async () => {
    const sb = createClient(url!, anon!, { auth: { persistSession: false } });
    const { data, error } = await sb.schema("ventas").rpc("tramo_meses", { p_version: v.version, p_anio_desde: 2026, p_mes_desde: 7, p_anio_hasta: 2026, p_mes_hasta: 9, p_filtros: {} });
    expect(data).toBeNull();
    expect(error?.message).toMatch(/permission denied|acceso denegado/);
  });
});
