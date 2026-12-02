/** Asistente paso a paso de «Cargas y versiones»: el paso sale del estado de la carga. */
import { describe, expect, it } from "vitest";
import { PASOS_CARGA, pasoDeCarga } from "@/lib/cargas/pasos";

describe("pasos de la carga del mes", () => {
  it("son cuatro: subir, validar, aprobar y publicar", () => {
    expect(PASOS_CARGA.map((p) => p.corto)).toEqual(["Subir", "Validar", "Aprobar", "Publicar"]);
  });

  it("sin carga en curso toca subir el archivo", () => {
    expect(pasoDeCarga(null)).toMatchObject({ actual: 1, problema: false });
  });

  it("una subida incompleta o un archivo con errores se quedan en el paso 1 pidiendo atención", () => {
    expect(pasoDeCarga({ estado: "recibida" })).toMatchObject({ actual: 1, problema: true });
    expect(pasoDeCarga({ estado: "con_errores" })).toMatchObject({ actual: 1, problema: true });
  });

  it("mientras se procesa está en el paso 2, y avisa si el proceso se detuvo", () => {
    expect(pasoDeCarga({ estado: "procesando" })).toMatchObject({ actual: 2, problema: false });
    expect(pasoDeCarga({ estado: "procesando", detenida: true })).toMatchObject({ actual: 2, problema: true });
  });

  it("validada: paso 3 hasta que tenga una aprobación al día; entonces paso 4", () => {
    expect(pasoDeCarga({ estado: "validada" })).toMatchObject({ actual: 3, problema: false });
    expect(pasoDeCarga({ estado: "validada", aprobada: false })).toMatchObject({ actual: 3 });
    expect(pasoDeCarga({ estado: "validada", aprobada: true })).toMatchObject({ actual: 4, problema: false });
  });

  it("publicada: todos los pasos completos", () => {
    expect(pasoDeCarga({ estado: "publicada" }).actual).toBe(PASOS_CARGA.length + 1);
  });
});
