/**
 * G7: ciclo mensual. Alertas (unidad) y, contra el Supabase local, una carga mensual ficticia de octubre 2026:
 * ingesta desde Storage → alertas → publicar (reemplaza solo octubre) → retirar → vuelve la versión anterior.
 * Deja la base como estaba. Se salta si no hay service_role (CI sin base).
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { alertasCarga, esParcial } from "@/lib/cargas/alertas";
import { camposVacios, ENCABEZADOS_CUBO } from "@/lib/cargas/columnas";
import { mesesParaAlertas } from "@/lib/cargas/composicion";
import { cerrarPorMeses, ejecutarCarga, fallarCarga, fecha, procesarCarga } from "@/lib/cargas/ingesta";
import { BUCKET_CARGAS, MIME_XLSX, type Mes } from "@/lib/cargas/tipos";
import { dias, xlsxDePrueba } from "./xlsx-prueba";

const mes = (anio: number, m: number, venta: number, over: Partial<Mes> = {}): Mes => ({
  anio, mes: m, filas: 1000, venta_neta: venta, kg: 10, dias: 26, ultimo_dia: `${anio}-${String(m).padStart(2, "0")}-28`,
  duplicados: 0, discrepancias: 0, canales_sin_homologar: [], ...over,
});

describe("alertas de carga", () => {
  const vigente = [mes(2026, 8, 150e6), mes(2026, 9, 140e6), mes(2026, 10, 74e6, { ultimo_dia: "2026-10-15" })];
  const hoy = "2026-11-05";

  it("mes que reemplaza con cambio grande: revisar; sin cambio: info", () => {
    const a = alertasCarga([mes(2026, 10, 150e6, { ultimo_dia: "2026-10-31" })], vigente, hoy);
    expect(a[0]).toMatchObject({ nivel: "revisar", texto: expect.stringMatching(/^Reemplaza octubre 2026: venta neta L 74\.0 M → L 150\.0 M \(\+102\.7%\)/) });
    const b = alertasCarga([mes(2026, 9, 140.5e6)], vigente, hoy);
    expect(b.find((x) => x.texto.startsWith("Reemplaza"))).toMatchObject({ nivel: "info" });
  });

  it("perder días de un mes ya publicado: revisar", () => {
    const a = alertasCarga([mes(2026, 10, 74e6, { ultimo_dia: "2026-10-10" })], vigente, hoy);
    expect(a.some((x) => x.nivel === "revisar" && /se perderían días/.test(x.texto))).toBe(true);
  });

  it("mes nuevo con salto > 30%, meses faltantes, canales sin homologar y duplicados", () => {
    const a = alertasCarga([mes(2026, 12, 20e6, { canales_sin_homologar: ["NUEVO CANAL"], duplicados: 50 })], vigente, "2027-01-10");
    const textos = a.filter((x) => x.nivel === "revisar").map((x) => x.texto).join(" | ");
    expect(textos).toMatch(/Faltan meses .*noviembre 2026/);
    expect(textos).toMatch(/canales sin homologar \(NUEVO CANAL\)/);
    expect(textos).toMatch(/50 filas repetidas/);
    const b = alertasCarga([mes(2026, 11, 50e6)], vigente, "2026-12-10");
    expect(b.some((x) => x.nivel === "revisar" && /noviembre 2026 es nuevo y cambia −32\.4% contra octubre 2026/.test(x.texto))).toBe(true);
  });

  it("fechas futuras bloquean; el último mes dice si es parcial", () => {
    expect(alertasCarga([mes(2026, 11, 1e6)], vigente, "2026-11-20")[0]).toMatchObject({ nivel: "bloqueo" });
    expect(esParcial(mes(2026, 10, 1, { ultimo_dia: "2026-10-15" }))).toBe(true);
    expect(esParcial(mes(2026, 10, 1, { ultimo_dia: "2026-10-30" }))).toBe(false);
    expect(esParcial(mes(2026, 2, 1, { ultimo_dia: "2026-02-27" }))).toBe(false);
  });

  it("hojas que no son del cubo: revisar", () => {
    expect(alertasCarga([mes(2026, 9, 140e6)], vigente, hoy, ["1. Resumen por canal"])[0]).toMatchObject({ nivel: "revisar", texto: expect.stringMatching(/«1\. Resumen por canal»/) });
  });

  it("archivo con toda la historia: lo avisa", () => {
    expect(alertasCarga(vigente, vigente, hoy).some((x) => /reemplaza toda la historia/.test(x.texto))).toBe(true);
  });
});

describe("fecha de la celda", () => {
  const dia = (s: unknown) => { const f = fecha(s); return { d: f.d.toISOString(), serial: f.serial }; };
  const nov1 = "2026-11-01T00:00:00.000Z";

  it("texto día/mes/año (siempre en ese orden) o ISO, con o sin hora: no es serial", () => {
    expect(dia("1/11/2026")).toEqual({ d: nov1, serial: false });
    expect(dia("01/11/2026")).toEqual({ d: nov1, serial: false });
    expect(dia("30-11-2026")).toEqual({ d: "2026-11-30T00:00:00.000Z", serial: false });
    expect(dia("30.11.2026")).toEqual({ d: "2026-11-30T00:00:00.000Z", serial: false });
    expect(dia("2026-11-01")).toEqual({ d: nov1, serial: false });
    expect(dia("2026-11-01 00:00:00")).toEqual({ d: nov1, serial: false });
    expect(dia("2026-11-01T00:00:00")).toEqual({ d: nov1, serial: false });
    expect(dia("1/11/2026 13:45")).toEqual({ d: nov1, serial: false });
    expect(dia(" 12/1/2026 ")).toEqual({ d: "2026-01-12T00:00:00.000Z", serial: false }); // 12 de enero, no 1 de diciembre
    expect(dia({ richText: [{ text: "1/11/" }, { text: "2026" }] })).toEqual({ d: nov1, serial: false });
  });

  it("fecha de Excel y serial numérico, como antes", () => {
    expect(dia(new Date(Date.UTC(2026, 10, 1)))).toEqual({ d: nov1, serial: false });
    expect(dia(46327)).toEqual({ d: nov1, serial: true });
    expect(dia("46327")).toEqual({ d: nov1, serial: true });
    expect(dia({ formula: "A1", result: 46327 })).toEqual({ d: nov1, serial: true });
    expect(dia("2026").serial).toBe(true); // un número suelto sigue siendo serial, no un año
  });

  it("rechaza fechas que no existen, años de 2 dígitos y texto que no es fecha", () => {
    for (const malo of ["31/02/2026", "1/13/2026", "0/11/2026", "11/2026", "1/11/26", "1/11-2026", "1/11/2026 basura", "2026-13-01", "2026-02-30", "hola", "", null, undefined]) {
      expect(() => fecha(malo), String(malo)).toThrow(/^fecha inválida/);
    }
  });
});

type Respuesta = { data?: unknown; error?: { message: string } | null };

/**
 * Cliente de Supabase simulado: cada consulta responde según «tabla.método» (el primer método tras from: select,
 * update, delete…) o el nombre de la RPC; una lista se consume en orden. Los filtros se aceptan y se anotan en `pasos`.
 */
function clienteFalso(respuestas: Record<string, Respuesta | Respuesta[]>, storage?: { download: () => Promise<unknown> }) {
  const pasos: string[] = [];
  const responder = (clave: string) => {
    const r = respuestas[clave];
    const una = Array.isArray(r) ? r.shift() : r;
    if (!una) throw new Error(`consulta sin respuesta simulada: ${clave}`);
    return { data: null, error: null, ...una };
  };
  const cadena = (base: string): unknown => {
    let clave: string | null = null;
    const q: unknown = new Proxy({}, {
      get: (_, p) => {
        if (p === "then") return (ok: (v: unknown) => unknown, mal: (e: unknown) => unknown) => Promise.resolve().then(() => responder(clave ?? base)).then(ok, mal);
        return (...args: unknown[]) => { clave ??= `${base}.${String(p)}`; pasos.push(`${base}.${String(p)}(${args.map((a) => JSON.stringify(a)).join(", ")})`); return q; };
      },
    });
    return q;
  };
  const esquema = { from: (t: string) => cadena(t), rpc: (f: string) => { pasos.push(`rpc ${f}`); return Promise.resolve().then(() => responder(f)); } };
  const svc = { schema: () => esquema, storage: { from: () => storage } } as unknown as SupabaseClient;
  return { svc, pasos };
}

describe("errores de lectura y escritura en el ciclo de cargas (cliente simulado)", () => {
  const caida = { message: "connection terminated" };

  it("mesesParaAlertas lanza si falla la lectura de la versión vigente (no devuelve vigente vacía)", async () => {
    const { svc } = clienteFalso({ "publicacion.select": { error: caida } });
    await expect(mesesParaAlertas(svc, ["c1"])).rejects.toThrow(/versión vigente: connection terminated/);
  });

  it("mesesParaAlertas lanza si falla la lectura de los meses de la vigente", async () => {
    const { svc } = clienteFalso({ "publicacion.select": { data: { version: 7 } }, "version_mes.select": { error: caida } });
    await expect(mesesParaAlertas(svc, ["c1"])).rejects.toThrow(/meses de la versión vigente \(v7\): connection terminated/);
  });

  it("mesesParaAlertas sin versión publicada (sin error) sí devuelve vigente vacía", async () => {
    const { svc } = clienteFalso({ "publicacion.select": { data: null }, "carga_mes.select": { data: [] } });
    expect((await mesesParaAlertas(svc, ["c1"])).vigente).toEqual([]);
  });

  it("fallarCarga con intento: si la RPC falla, lanza con el error original (no dice que el intento perdió la carga)", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const { svc } = clienteFalso({ fallar_carga_intento: { error: caida } });
    const e = await fallarCarga(svc, "c1", "Hoja «Ventas», fila 9: fecha inválida", 3).catch((x: Error) => x);
    expect(e).toBeInstanceOf(Error);
    expect((e as Error).message).toMatch(/fallar_carga_intento: connection terminated.*Error original de la carga: Hoja «Ventas», fila 9: fecha inválida/);
    expect(info).not.toHaveBeenCalled();
    info.mockRestore();
  });

  it("fallarCarga sin intento: intenta las tres escrituras y lanza con las que fallaron y el error original", async () => {
    const { svc, pasos } = clienteFalso({ "hecho.delete": { error: caida }, "fila_cuarentena.delete": {}, "carga.update": { error: { message: "sin permiso" } } });
    await expect(fallarCarga(svc, "c1", "archivo roto")).rejects.toThrow(/filas: connection terminated; estado: sin permiso\)\. Error original de la carga: archivo roto/);
    expect(pasos.filter((p) => /^(hecho|fila_cuarentena|carga)\.(delete|update)\(/.test(p))).toHaveLength(3);
  });

  it("duplicado por SHA-256: lee con limit(1) y, si la lectura falla, la carga falla en vez de dejar pasar el archivo", async () => {
    const bytes = Buffer.from("PK\u0003\u0004 no importa el resto");
    const descarga = { download: async () => ({ data: new Blob([bytes]), error: null }) };
    const base = () => ({ "carga.select": [{ data: { id: "c1", ruta_archivo: "x.xlsx" } }] as Respuesta[], latir_carga: { data: true }, fallar_carga_intento: { data: true } });

    const conError = clienteFalso({ ...base(), "carga.select": [{ data: { id: "c1", ruta_archivo: "x.xlsx" } }, { error: caida }] }, descarga);
    expect(await ejecutarCarga(conError.svc, "c1", 1)).toEqual({ estado: "con_errores", error: expect.stringMatching(/^No se pudo revisar si el archivo ya se cargó \(connection terminated\)/) });
    expect(conError.pasos).toContain("rpc fallar_carga_intento");

    const repetido = clienteFalso({ ...base(), "carga.select": [{ data: { id: "c1", ruta_archivo: "x.xlsx" } }, { data: [{ nombre_archivo: "octubre.xlsx", estado: "publicada" }] }] }, descarga);
    expect(await ejecutarCarga(repetido.svc, "c1", 1)).toEqual({ estado: "con_errores", error: "Este archivo ya se cargó («octubre.xlsx», publicada)." });
    expect(repetido.pasos).toContain("carga.limit(1)");
    expect(repetido.pasos.some((p) => p.startsWith("carga.maybeSingle"))).toBe(false);
  });
});

const url = process.env.NEXT_PUBLIC_SUPABASE_URL, service = process.env.SUPABASE_SERVICE_ROLE_KEY;
const opciones = { auth: { persistSession: false, autoRefreshToken: false } };

describe.skipIf(!url || !service)("carga mensual contra el Supabase local", () => {
  let svc: SupabaseClient;
  let canal = "";
  let canalBia = "";
  let vigenteAntes = 0;
  const cargas: string[] = [], versiones: number[] = [];
  const kpi = async (version: number, anio: number, m: number) =>
    (await svc.schema("ventas").rpc("kpi_periodo", { p_version: version, p_anio: anio, p_mes: m, p_anio_cmp: anio, p_mes_cmp: m - 1 })).data;

  async function subir(nombre: string, bytes: Buffer) {
    const id = crypto.randomUUID(), ruta = `pruebas/${id}.xlsx`;
    const up = await svc.storage.from(BUCKET_CARGAS).upload(ruta, bytes, { contentType: MIME_XLSX });
    if (up.error) throw up.error;
    const ins = await svc.schema("ventas").from("carga").insert({ id, nombre_archivo: nombre, bytes: bytes.length, estado: "recibida", ruta_archivo: ruta });
    if (ins.error) throw ins.error;
    cargas.push(id);
    return id;
  }

  beforeAll(async () => {
    svc = createClient(url!, service!, opciones);
    const h = await svc.schema("ventas").from("homologacion").select("valor_origen, valor_homologado").eq("dimension", "canal").limit(1).single();
    canal = h.data!.valor_origen;
    canalBia = h.data!.valor_homologado;
    vigenteAntes = (await svc.schema("ventas").rpc("version_vigente")).data.version;
  });

  afterAll(async () => {
    if (versiones.length) await svc.schema("ventas").from("publicacion").delete().in("version", versiones);
    if (cargas.length) {
      await svc.storage.from(BUCKET_CARGAS).remove(cargas.map((id) => `pruebas/${id}.xlsx`));
      await svc.schema("ventas").from("carga").delete().in("id", cargas);
    }
  });

  it("el proceso toma la carga con un intento; uno detenido se retoma y el viejo ya no escribe (S30)", { timeout: 60_000 }, async () => {
    const id = await subir("intentos.xlsx", await xlsxDePrueba(dias(2026, 10, 3).map((fecha) => ({ fecha, canal, ventaNeta: 10 }))));
    const tomar = () => svc.schema("ventas").rpc("tomar_carga", { p_carga: id }).then((r) => r.data as number | null);
    const latir = (intento: number) => svc.schema("ventas").rpc("latir_carga", { p_carga: id, p_intento: intento, p_etapa: "prueba", p_avance: 5 }).then((r) => r.data);
    const uno = await tomar();
    expect(uno).toEqual(expect.any(Number));
    expect(await tomar()).toBeNull(); // vivo: nadie más la toma
    expect(await latir(uno!)).toBe(true);
    await svc.schema("ventas").from("carga").update({ latido_en: new Date(Date.now() - 3 * 60_000).toISOString() }).eq("id", id);
    const dos = await tomar(); // sin señal 3 minutos: se retoma
    expect(dos).toBe(uno! + 1);
    expect(await latir(uno!)).toBe(false); // el intento viejo queda fuera, también para borrar, insertar y fallar
    for (const [fn, args] of [["limpiar_carga", {}], ["insertar_lote", { p_filas: [] }], ["fallar_carga_intento", { p_error: "x" }]] as const) {
      expect((await svc.schema("ventas").rpc(fn, { p_carga: id, p_intento: uno, ...args })).data).toBe(false);
    }
    expect(await ejecutarCarga(svc, id, uno!)).toMatchObject({ estado: "con_errores", error: expect.stringMatching(/Otro proceso tomó/) });
    expect((await svc.schema("ventas").from("hecho").select("id", { count: "exact", head: true }).eq("carga_id", id)).count).toBe(0);
    expect(await ejecutarCarga(svc, id, dos!)).toMatchObject({ estado: "validada", conteo: { cargadas: 3 } });
    expect((await svc.schema("ventas").from("carga").select("estado, etapa, avance_filas").eq("id", id).single()).data).toEqual({ estado: "validada", etapa: null, avance_filas: 3 });
    expect(await tomar()).toBeNull(); // ya validada
  });

  it("una celda inválida manda solo su fila a cuarentena; muchas tumban la carga (S29)", { timeout: 60_000 }, async () => {
    const pocas = dias(2026, 10, 28).map((fecha, i) => ({ fecha, canal, ventaNeta: 100, kg: i === 3 ? "N/D" : 1 }));
    const id = await subir("con-cuarentena.xlsx", await xlsxDePrueba(pocas));
    const r = await procesarCarga(svc, id);
    expect(r).toMatchObject({ estado: "validada", conteo: { cargadas: 27, cuarentena: [{ hoja: "Hoja1", fila: 5, campo: "kg", valor: "N/D", motivo: "Kilos: valor numérico inválido" }] } });
    const fila = (await svc.schema("ventas").from("carga").select("filas_cuarentena").eq("id", id).single()).data;
    expect(fila?.filas_cuarentena).toBe(1);
    expect((await svc.schema("ventas").from("fila_cuarentena").select("valor").eq("carga_id", id)).data).toEqual([{ valor: "N/D" }]);
    expect((await svc.schema("ventas").from("carga_mes").select("filas, venta_neta").eq("carga_id", id).single()).data).toMatchObject({ filas: 27, venta_neta: 2700 });

    const muchas = dias(2026, 10, 28).map((fecha) => ({ fecha, canal, ventaNeta: 100, kg: "sin dato" }));
    const otra = await subir("todas-malas.xlsx", await xlsxDePrueba([...muchas, ...muchas]));
    expect(await procesarCarga(svc, otra)).toMatchObject({ estado: "con_errores", error: expect.stringMatching(/^56 filas tienen celdas que no se entienden \(más del 1 %\)/) });
    expect((await svc.schema("ventas").from("fila_cuarentena").select("fila").eq("carga_id", otra)).data).toEqual([]);
  });

  it("fechas en texto día/mes/año o ISO: se cargan con su día, sin marcarlas como serial", { timeout: 60_000 }, async () => {
    const textos = ["1/11/2026", "02/11/2026", "30-11-2026", "2026-11-15 00:00:00"];
    const filas = textos.map((fechaTexto) => ({ fecha: new Date(Date.UTC(2026, 10, 1)), fechaTexto, canal, ventaNeta: 10 }));
    const id = await subir("fechas-texto.xlsx", await xlsxDePrueba(filas));
    expect(await procesarCarga(svc, id)).toMatchObject({ estado: "validada", conteo: { cargadas: 4, seriales: 0, cuarentena: [], desde: "2026-11-01", hasta: "2026-11-30" } });
    const r = await svc.schema("ventas").from("hecho").select("fecha, anio, mes, flag_fecha_serial").eq("carga_id", id).order("fila_origen");
    expect(r.data).toEqual(["2026-11-01", "2026-11-02", "2026-11-30", "2026-11-15"].map((f) => ({ fecha: f, anio: 2026, mes: 11, flag_fecha_serial: false })));
  });

  it("rechaza un Excel con columnas distintas y deja la carga con su error", async () => {
    const id = await subir("columnas-malas.xlsx", await xlsxDePrueba([{ fecha: new Date(Date.UTC(2026, 9, 1)), canal, ventaNeta: 1 }], ["Fecha", "Ruta", "Otra"]));
    const r = await procesarCarga(svc, id);
    expect(r).toMatchObject({ estado: "con_errores", error: expect.stringMatching(/falta la columna de empresa \(se acepta como «Empresa»\).*Encabezados del archivo: «Fecha», «Ruta», «Otra»/) });
  });

  it("el error nombra la hoja de ventas a la que le falta una columna, no el resumen que viene antes", async () => {
    const archivo = await xlsxDePrueba([{ fecha: new Date(Date.UTC(2026, 9, 3)), canal, ventaNeta: 7 }], undefined, true, { renombrar: { Kg: "Kilos" } });
    const r = await procesarCarga(svc, await subir("kilos.xlsx", archivo));
    expect(r).toMatchObject({ estado: "con_errores", error: expect.stringMatching(/^Hoja «Hoja1» \(fila 1\): falta la columna de kilos \(se acepta como «Kg»\)/) });
  });

  it("columnas configurables: nombre nuevo, otro orden, opcional que falta y fila de encabezados (S26)", { timeout: 60_000 }, async () => {
    const ventas = svc.schema("ventas");
    const antes = (await ventas.from("columna_carga").select("campo, encabezados, obligatoria").in("campo", ["categoria", "sucursal"])).data!;
    const formatoAntes = (await ventas.from("formato_carga").select("fila_encabezado, hojas_excluidas").single()).data!;
    const ultimoCambio = (await ventas.from("columna_carga_cambio").select("id").order("id", { ascending: false }).limit(1).maybeSingle()).data?.id ?? 0;
    try {
      expect((await ventas.rpc("guardar_columna_carga", { p_campo: "categoria", p_encabezados: ["Café/Rep", " Datos café ", "DATOS CAFE", ""], p_obligatoria: true })).data)
        .toEqual({ accion: "editada", encabezados: ["Café/Rep", "Datos café"] });
      expect((await ventas.rpc("guardar_columna_carga", { p_campo: "sucursal", p_encabezados: ["Sucursal"], p_obligatoria: false })).error).toBeNull();
      expect((await ventas.rpc("guardar_formato_carga", { p_fila: 3, p_hojas: ["Desgloce"] })).error).toBeNull();
      // Un nombre no puede llenar dos campos, y los datos que necesita el dashboard no pueden faltar.
      expect((await ventas.rpc("guardar_columna_carga", { p_campo: "marca", p_encabezados: ["Marca", "datos-cafe"], p_obligatoria: true })).error?.message)
        .toMatch(/«Datos café» ya se usa para el campo categoria/);
      expect((await ventas.rpc("guardar_columna_carga", { p_campo: "venta_neta", p_encabezados: ["Venta Neta"], p_obligatoria: false })).error?.message)
        .toMatch(/no puede faltar/);
      expect((await ventas.from("columna_carga_cambio").select("tipo, campo").gt("id", ultimoCambio).order("id")).data)
        .toEqual([{ tipo: "columna", campo: "categoria" }, { tipo: "columna", campo: "sucursal" }, { tipo: "formato", campo: null }]);

      const columnas = [...ENCABEZADOS_CUBO].reverse().filter((c) => c !== "Sucursal");
      const archivo = await xlsxDePrueba([{ fecha: new Date(Date.UTC(2026, 9, 2)), canal, ventaNeta: 123 }], columnas, true,
        { renombrar: { "Café/Rep": "DATOS CAFÉ" }, titulo: [["Ventas BIA — octubre"], []] });
      const id = await subir("columnas-nuevas.xlsx", archivo);
      const r = await procesarCarga(svc, id);
      expect(r).toMatchObject({ estado: "validada", conteo: { cargadas: 1, hojasIgnoradas: ["1. Resumen por canal"] } });
      const fila = (await ventas.from("hecho").select("categoria, sucursal, venta_neta, canal_origen, fila_origen").eq("carga_id", id).single()).data;
      expect(fila).toEqual({ categoria: "Café", sucursal: "", venta_neta: 123, canal_origen: canal, fila_origen: 4 });
      const carga = (await ventas.from("carga").select("columnas").eq("id", id).single()).data!;
      expect(carga.columnas).toEqual([
        { hoja: "1. Resumen por canal", ignorada: expect.stringMatching(/no tiene encabezados en la fila 3/) },
        expect.objectContaining({ hoja: "Hoja1", faltan_opcionales: ["sucursal"], sin_usar: ["Mes Nom", "Año"], campos: expect.objectContaining({ categoria: "DATOS CAFÉ" }) }),
      ]);
      expect(camposVacios(carga.columnas)).toEqual(["«Sucursal»"]);
    } finally {
      for (const a of antes) await ventas.from("columna_carga").update({ encabezados: a.encabezados, obligatoria: a.obligatoria, actualizada_en: null, actualizada_por: null }).eq("campo", a.campo);
      await ventas.from("formato_carga").update({ ...formatoAntes, actualizada_en: null, actualizada_por: null }).eq("id", true);
      await ventas.from("columna_carga_cambio").delete().gt("id", ultimoCambio);
    }
  });

  it("equivalencia de marca (0047): la carga queda con el nombre vigente, guarda el original y los resúmenes lo agregan", { timeout: 120_000 }, async () => {
    const ventas = svc.schema("ventas");
    const eq = await ventas.from("homologacion").select("valor_homologado, revisar").eq("dimension", "marca").eq("valor_origen", "Cafe Oro").single();
    expect(eq.data).toEqual({ valor_homologado: "ORO", revisar: false });
    // Marzo 2025 (convivencia de nombres): el mismo cliente compra «Cafe Oro» y «ORO»; otro cliente, una marca sin equivalencia.
    const filas = dias(2025, 3, 4).flatMap((fecha) => [
      { fecha, canal, ventaNeta: 100, marca: "Cafe Oro", cliente: 1 }, { fecha, canal, ventaNeta: 40, marca: "ORO", cliente: 1 },
      { fecha, canal, ventaNeta: 5, cliente: 2 }]);
    const id = await subir("marca-cafe-oro-2025.xlsx", await xlsxDePrueba(filas));
    expect(await procesarCarga(svc, id)).toMatchObject({ estado: "validada", conteo: { cargadas: 12, duplicados: 0 } });

    const lineas = async () => {
      const r = await ventas.from("hecho").select("marca, marca_origen, venta_neta").eq("carga_id", id);
      expect(r.error).toBeNull();
      const n: Record<string, number> = {};
      for (const x of r.data!) { const k = `${x.marca}|${x.marca_origen}`; n[k] = (n[k] ?? 0) + 1; }
      return n;
    };
    const esperadas = { "ORO|Cafe Oro": 4, "ORO|null": 4, "MARCA PRUEBA|null": 4 };
    expect(await lineas()).toEqual(esperadas);
    const resumenes = async () => {
      const mensual = await ventas.from("resumen_mensual").select("marca, filas, venta_neta").eq("carga_id", id).order("marca");
      const dim = await ventas.from("resumen_cliente_dim").select("valor, cliente_codigo, venta_neta").eq("carga_id", id).eq("dim", "marca").order("valor");
      const mes = await ventas.from("carga_mes").select("filas, venta_neta").eq("carga_id", id).single();
      return { mensual: mensual.data, dim: dim.data, mes: mes.data };
    };
    // Las llaves que chocan se agregan: una fila de ORO por producto y una por cliente, con la venta de los dos nombres.
    const esperado = {
      mensual: [{ marca: "MARCA PRUEBA", filas: 4, venta_neta: 20 }, { marca: "ORO", filas: 8, venta_neta: 560 }],
      dim: [{ valor: "MARCA PRUEBA", cliente_codigo: "900002", venta_neta: 20 }, { valor: "ORO", cliente_codigo: "900001", venta_neta: 560 }],
      mes: { filas: 12, venta_neta: 580 },
    };
    expect(await resumenes()).toEqual(esperado);

    // Equivalencia guardada mientras la carga se procesaba (la ingesta leyó la lista de antes): el cierre la aplica, por
    // los dos caminos (de una vez y por meses).
    const sinEquivalencia = () => ventas.from("hecho").update({ marca: "Cafe Oro", marca_origen: null }).eq("carga_id", id).eq("marca_origen", "Cafe Oro");
    expect((await sinEquivalencia()).error).toBeNull();
    expect((await ventas.rpc("cerrar_carga", { p_carga: id })).error).toBeNull();
    expect(await lineas()).toEqual(esperadas);
    expect(await resumenes()).toEqual(esperado);
    expect((await sinEquivalencia()).error).toBeNull();
    await cerrarPorMeses(svc, id);
    expect(await lineas()).toEqual(esperadas);
    expect(await resumenes()).toEqual(esperado);
  });

  it("el cierre por meses (histórico) deja lo mismo que el cierre de una vez, y se puede repetir", { timeout: 120_000 }, async () => {
    const filas = [...dias(2026, 8, 20), ...dias(2026, 9, 20)].flatMap((fecha) => [
      { fecha, canal, ventaNeta: 1234.5 }, { fecha, canal, ventaNeta: 310.25, duplicar: fecha.getUTCDate() === 3 }]);
    const id = await subir("dos-meses-prueba.xlsx", await xlsxDePrueba(filas));
    expect(await procesarCarga(svc, id)).toMatchObject({ estado: "validada" });

    const ventas = svc.schema("ventas");
    const foto = async () => {
      const tablas = { carga_mes: [] as string[], resumen_mensual: [] as string[], resumen_cliente_mes: [] as string[], resumen_cliente_total: [] as string[], resumen_cliente_dim: [] as string[] };
      for (const tabla of Object.keys(tablas) as (keyof typeof tablas)[]) {
        const r = await ventas.from(tabla).select("*").eq("carga_id", id);
        expect(r.error).toBeNull();
        tablas[tabla] = r.data!.map((x) => JSON.stringify(Object.fromEntries(Object.entries(x).filter(([k]) => k !== "id").sort()))).sort();
      }
      const c = await ventas.from("carga").select("estado, periodo_desde, periodo_hasta").eq("id", id).single();
      return { ...tablas, carga: c.data };
    };
    const deUnaVez = await foto();
    expect(deUnaVez.carga_mes).toHaveLength(2);
    expect(deUnaVez.resumen_cliente_mes.length).toBeGreaterThan(0);
    expect(deUnaVez.resumen_cliente_dim.length).toBeGreaterThan(0);

    const pasos: string[] = [];
    await cerrarPorMeses(svc, id, (_h, _t, mes) => pasos.push(mes));
    expect(pasos).toEqual(["2026-08", "2026-09"]);
    expect(await foto()).toEqual(deUnaVez);

    // Un cierre anterior con filas que ya no están (un mes que se quitó): sus totales se van y el final lo exige.
    await ventas.from("hecho").delete().eq("carga_id", id).eq("anio", 2026).eq("mes", 9);
    expect((await ventas.rpc("cerrar_carga_fin", { p_carga: id })).error?.message).toMatch(/meses sin cerrar o meses cerrados/);
    await cerrarPorMeses(svc, id);
    const sinSeptiembre = await foto();
    expect(sinSeptiembre.carga_mes).toHaveLength(1);
    expect(sinSeptiembre.carga).toMatchObject({ estado: "validada", periodo_desde: "2026-08-01", periodo_hasta: "2026-08-20" });
    expect(sinSeptiembre.resumen_mensual.every((x) => x.includes('"mes":8'))).toBe(true);
  });

  it("octubre completo: valida, alerta, publica reemplazando solo octubre y se retira", { timeout: 180_000 }, async () => {
    const filas = dias(2026, 10, 28).flatMap((fecha) => [{ fecha, canal, ventaNeta: 1000 }, { fecha, canal, ventaNeta: 500, duplicar: fecha.getUTCDate() === 1 }]);
    const archivo = await xlsxDePrueba(filas, undefined, true);
    const id = await subir("octubre-2026-prueba.xlsx", archivo);

    const r = await procesarCarga(svc, id);
    expect(r).toMatchObject({ estado: "validada", conteo: { cargadas: 57, duplicados: 1, desde: "2026-10-01", hasta: "2026-10-28", hojasIgnoradas: ["1. Resumen por canal"] } });
    const mismo = await subir("copia.xlsx", archivo);
    expect(await procesarCarga(svc, mismo)).toMatchObject({ estado: "con_errores", error: expect.stringMatching(/ya se cargó/) });

    const { porCarga, vigente } = await mesesParaAlertas(svc, [id]);
    expect(porCarga.get(id)).toEqual([expect.objectContaining({ anio: 2026, mes: 10, filas: 57, venta_neta: 42500, duplicados: 1 })]);
    const alertas = alertasCarga(porCarga.get(id)!, vigente, "2026-11-05");
    expect(alertas[0]).toMatchObject({ nivel: "revisar", texto: expect.stringMatching(/^Reemplaza octubre 2026/) });

    const septiembreAntes = await kpi(vigenteAntes, 2026, 9);
    // Sin aprobación no se publica (V1-07).
    const sinAprobar = await svc.schema("ventas").rpc("publicar", { p_carga: id, p_notas: "prueba automatizada" });
    expect(sinAprobar.error?.message).toMatch(/no está aprobada/);
    const aprobarCon = (huella: string | null) => svc.schema("ventas").rpc("aprobar_carga", {
      p_carga: id, p_usuario: null, p_rol: "servicio", p_ultimo_mes_cerrado: true, p_alertas: [alertas[0].texto], p_motivo: "prueba automatizada de aprobación", p_huella: huella });
    // Aceptar alertas «Revisar» pide motivo, y una huella vieja (la carga cambió mientras se revisaba) se rechaza.
    const sinMotivo = await svc.schema("ventas").rpc("aprobar_carga", { p_carga: id, p_usuario: null, p_rol: "servicio", p_ultimo_mes_cerrado: true, p_alertas: ["x"], p_motivo: "corto" });
    expect(sinMotivo.error?.message).toMatch(/motivo/);
    expect((await aprobarCon("huella-vieja")).error?.message).toMatch(/cambió mientras se revisaba/);
    // Control de BI (V1-06): uno con un centavo de diferencia no coincide; el exacto sí, y cambia la huella.
    const huellaSinControl = (await svc.schema("ventas").rpc("huella_carga", { p_carga: id })).data as string;
    const control = (venta: number) => svc.schema("ventas").rpc("guardar_control", {
      p_carga: id, p_usuario: null, p_filas: [{ anio: 2026, mes: 10, canal: canalBia.toUpperCase(), venta_neta: venta }],
      p_meta: { nombre_archivo: "bi-octubre.csv", ruta_archivo: "pruebas/bi.csv", sha256: "x", custodio: "BI prueba", fecha_corte: "2026-10-28", nivel: ["canal"], medidas: ["venta_neta"] },
    });
    const c1 = await control(42500.01);
    expect((await svc.schema("ventas").rpc("comparar_control", { p_control: c1.data })).data).toMatchObject({ coincide: false, total_diferencias: 1 });
    const c2 = await control(42500);
    expect((await svc.schema("ventas").rpc("comparar_control", { p_control: c2.data })).data).toMatchObject({ coincide: true, cifras: 1 });
    const huella = (await svc.schema("ventas").rpc("huella_carga", { p_carga: id })).data as string;
    expect(huella).not.toBe(huellaSinControl);
    expect((await aprobarCon(huella)).error).toBeNull();
    const ap = (await svc.schema("ventas").rpc("aprobaciones", { p_cargas: [id] })).data;
    expect(ap).toEqual([expect.objectContaining({ carga_id: id, rol: "servicio", al_dia: true, alertas: [alertas[0].texto] })]);
    // Si la carga cambia después de aprobarla, la aprobación deja de valer y no se publica.
    await svc.schema("ventas").from("aprobacion_carga").update({ huella: "otra" }).eq("carga_id", id).is("anulada_en", null);
    expect((await svc.schema("ventas").rpc("publicar", { p_carga: id })).error?.message).toMatch(/cambió desde que se aprobó/);
    expect((await aprobarCon(huella)).error).toBeNull();
    const pub = await svc.schema("ventas").rpc("publicar", { p_carga: id, p_notas: "prueba automatizada", p_rol: "servicio" });
    expect(pub.error).toBeNull();
    const v = pub.data.version as number;
    versiones.push(v);
    expect(pub.data.meses_reemplazados).toEqual([expect.objectContaining({ anio: 2026, mes: 10 })]);
    expect(pub.data.fecha_corte).toBe("2026-10-28");

    const vig = (await svc.schema("ventas").rpc("version_vigente")).data;
    expect(vig.version).toBe(v);
    const fila = (await svc.schema("ventas").from("publicacion").select("aprobacion_id, rol_publicacion, ultimo_mes_cerrado").eq("version", v).single()).data;
    expect(fila?.aprobacion_id).toBeGreaterThan(ap[0].id); // la segunda aprobación, tras invalidar la primera
    expect(fila).toMatchObject({ rol_publicacion: "servicio", ultimo_mes_cerrado: true });
    // Coincide y el mes se aprobó completo: la base la deja conciliada contra ese control, sin nota a mano.
    expect(pub.data.conciliada_bi).toBe(true);
    const sello = (await svc.schema("ventas").from("publicacion").select("conciliada_bi, conciliada_nota, control_bi_id").eq("version", v).single()).data;
    expect(sello).toMatchObject({ conciliada_bi: true, control_bi_id: c2.data, conciliada_nota: expect.stringMatching(/^Control de BI «bi-octubre.csv» de BI prueba, corte 28-10-2026: 1 cifras iguales \(2026-10 por canal; venta neta\)$/) });
    expect(vig.metadatos.periodos.at(-1)).toMatchObject({ anio: 2026, mes: 10, cerrado: true });
    expect((await kpi(v, 2026, 10)).venta_neta).toBe(42500);
    // Los demás meses no cambian (rutas_total sí: es de la versión y octubre trae otras rutas).
    expect({ ...(await kpi(v, 2026, 9)), rutas_total: 0 }).toEqual({ ...septiembreAntes, rutas_total: 0 });
    const serie = (await svc.schema("ventas").rpc("serie_mensual", { p_version: v, p_anio: 2026 })).data;
    expect(serie.at(-1)).toMatchObject({ mes: 10, venta_neta: 42500 });

    // Clientes con compra del acumulado (0046): publicar los deja precalculados para la versión, y dan lo mismo que el
    // cálculo directo (el que se usa cuando la versión no tiene filas en ventas.clientes_acumulado).
    const ventas = svc.schema("ventas");
    const filasAcumulado = async () => {
      const r = await ventas.from("clientes_acumulado").select("anio, mes, empresa, clientes").eq("version", v).order("anio").order("mes").order("empresa");
      expect(r.error).toBeNull();
      return r.data!;
    };
    const precalculado = await filasAcumulado();
    const anios = [...new Set(vig.metadatos.periodos.map((p: { anio: number }) => p.anio))];
    expect(precalculado.length).toBeGreaterThan(0);
    expect(precalculado.length % (anios.length * 12)).toBe(0); // los 12 meses de corte de cada año, por empresa
    const casosAcumulado = [[2026, 10, {}], [2026, 9, {}], [2026, 1, {}], [2025, 12, {}], [2027, 3, {}], [2024, 6, {}],
      [2026, 10, { empresa: "MCM" }], [2025, 6, { empresa: "GKSA" }], [2026, 10, { empresa: "GKSA" }], [2026, 10, { canal: canalBia }]] as const;
    const acumulados = () => Promise.all(casosAcumulado.map(async ([anio, mes, filtros]) => {
      const r = await ventas.rpc("acumulado_anio", { p_version: v, p_anio: anio, p_mes: mes, p_filtros: filtros });
      expect(r.error).toBeNull();
      return r.data;
    }));
    const conTabla = await acumulados();
    expect(conTabla[0].clientes_con_compra).toBeGreaterThan(0);
    expect((await ventas.from("clientes_acumulado").delete().eq("version", v)).error).toBeNull();
    expect(await acumulados()).toEqual(conTabla); // sin filas: cálculo directo, mismo resultado
    expect((await ventas.rpc("llenar_clientes_acumulado", { p_version: v })).data).toBe(precalculado.length);
    expect(await filasAcumulado()).toEqual(precalculado);

    const ret = await svc.schema("ventas").rpc("retirar_version", { p_version: v, p_motivo: "prueba automatizada" });
    expect(ret.error).toBeNull();
    expect((await svc.schema("ventas").rpc("version_vigente")).data.version).toBe(vigenteAntes);
    // Retirar no borra la versión (sus clientes acumulados siguen); borrarla sí los limpia.
    expect(await filasAcumulado()).toEqual(precalculado);
    expect((await ventas.from("publicacion").delete().eq("version", v)).error).toBeNull();
    versiones.splice(versiones.indexOf(v), 1);
    expect(await filasAcumulado()).toEqual([]);
    // Solo con una única versión real se prueba el rechazo: si hay más, la llamada retiraría una versión real.
    if (vigenteAntes === 1) {
      const otra = await svc.schema("ventas").rpc("retirar_version", { p_version: vigenteAntes, p_motivo: "no se puede" });
      expect(otra.error?.message).toMatch(/única versión/);
    }
  });
});
