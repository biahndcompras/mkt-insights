import { PASOS_CARGA, type PasoCarga } from "@/lib/cargas/pasos";

/**
 * Barra de pasos de la carga del mes: los completos con ✓, el actual resaltado (en rojo si necesita atención) y los
 * que faltan en gris. Debajo, «Paso N de 4» y qué toca hacer ahora.
 */
export function Pasos({ paso, etiqueta = "Pasos de la carga del mes" }: { paso: PasoCarga; etiqueta?: string }) {
  const total = PASOS_CARGA.length;
  const terminado = paso.actual > total;
  return (
    <div className="space-y-3">
      <ol aria-label={etiqueta} className="flex items-start">
        {PASOS_CARGA.map((p, i) => {
          const n = i + 1;
          const hecho = n < paso.actual, actual = n === paso.actual;
          const circulo = hecho ? "border-emerald-600 bg-emerald-600 text-white"
            : actual ? (paso.problema ? "border-red-600 bg-red-600 text-white" : "border-neutral-900 bg-neutral-900 text-white")
            : "border-neutral-300 bg-white text-neutral-400";
          return (
            <li key={p.titulo} aria-current={actual ? "step" : undefined} className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
              {/* La línea que une este paso con el anterior. */}
              {i > 0 && <span aria-hidden className={`absolute top-3.5 right-1/2 -z-0 h-0.5 w-full -translate-y-1/2 ${n <= paso.actual ? "bg-emerald-600" : "bg-neutral-200"}`} />}
              <span className={`relative z-10 grid size-7 place-items-center rounded-full border text-xs font-semibold ${circulo}`}>
                {hecho ? <span aria-hidden>✓</span> : actual && paso.problema ? <span aria-hidden>!</span> : n}
                <span className="sr-only">{hecho ? " (completo)" : actual ? (paso.problema ? " (necesita atención)" : " (paso actual)") : " (pendiente)"}</span>
              </span>
              <span className={`px-1 text-xs leading-tight ${actual ? "font-semibold text-neutral-900" : hecho ? "text-neutral-700" : "text-neutral-400"}`}>
                <span className="sm:hidden">{p.corto}</span><span className="hidden sm:inline">{p.titulo}</span>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="text-sm">
        <span className={`mr-2 text-xs font-semibold tracking-wide uppercase ${terminado ? "text-emerald-700" : paso.problema ? "text-red-700" : "text-neutral-500"}`}>
          {terminado ? "Listo" : `Paso ${paso.actual} de ${total}`}
        </span>
        <span className="font-semibold">{paso.titulo}</span>
      </p>
    </div>
  );
}
