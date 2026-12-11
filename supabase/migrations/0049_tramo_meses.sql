-- Tramo libre de meses contra el mismo tramo del año anterior (asistente: «¿cuánto varió julio a octubre contra el mismo
-- periodo del año anterior?»).
--
-- Hasta aquí el asistente solo comparaba un mes contra otro, enero..mes contra el año anterior (acumulado_anio, S24) o
-- la serie de un año: ante un tramo respondía con dos meses sueltos. ventas.tramo_meses da venta neta, kg, precio por
-- kg y clientes con compra de desde..hasta (hasta 12 meses, puede cruzar de año: nov 2025–feb 2026) contra los mismos
-- meses un año antes, más la apertura mes a mes (cada mes contra su mes del año anterior, venta y kg).
--
-- Mismas reglas que el acumulado (0014, 0029, 0042, 0046):
--   * venta y kg salen de ventas.resumen_mensual (con cualquier filtro, también producto);
--   * clientes con compra = clientes DISTINTOS (empresa + código) con venta neta SUMADA en el tramo > 0 (S4, S24), no la
--     suma de los clientes de cada mes. Se cuentan del total por cliente si la lectura no depende de canal, ruta, marca
--     ni producto (interno._sin_dimension); del resumen por una dimensión con exactamente un filtro de canal, ruta o marca
--     (interno._una_dimension, leído mes a mes con valores fijos como en 0039/0042); del resumen por cliente con dos o
--     más filtros o con ámbito; y de ventas.hecho solo con filtro de producto (como acumulado_anio_v1: el resumen por
--     cliente no tiene producto), leyendo solo los meses del tramo.
--   * Si el tramo empieza en enero y no cruza de año, los cuatro indicadores son los de interno.acumulado_anio (mismo
--     resultado por construcción, y usa los clientes precalculados de 0046).
-- Las advertencias (meses parciales, meses sin datos en la versión, meses sin certificar, comparación incompleta) las
-- arma la app con `meses`, `meses_cmp` y los metadatos de la versión (src/lib/dashboard/analisis.ts).
-- Ámbito: la función interna corre como lector_ventas (dueño del envoltorio SECURITY DEFINER) y lee con RLS, igual que
-- acumulado_anio; _sin_dimension y _una_dimension ya miran el ámbito de quien consulta.

create or replace function interno.tramo_meses(
  p_version int, p_anio_desde int, p_mes_desde int, p_anio_hasta int, p_mes_hasta int, p_filtros jsonb default '{}'
) returns jsonb language plpgsql stable set work_mem = '64MB' set plan_cache_mode = force_custom_plan
set enable_sort = off set enable_nestloop = off set max_parallel_workers_per_gather = 0 as $$
declare
  -- Clave de mes: anio * 12 + mes − 1. El tramo es [v_d, v_h]; el del año anterior, [v_d − 12, v_h − 12].
  v_d int := p_anio_desde * 12 + p_mes_desde - 1;
  v_h int := p_anio_hasta * 12 + p_mes_hasta - 1;
  v_anios int[]; v_meses int[];
  v_a bigint; v_c bigint;
  v_acu jsonb;
  v_dim text;
  v_sql text;
begin
  if p_mes_desde not between 1 and 12 or p_mes_hasta not between 1 and 12 or v_h < v_d or v_h - v_d > 11 then
    raise exception 'tramo inválido: desde %-% hasta %-% (de 1 a 12 meses, desde antes que hasta)', p_anio_desde, p_mes_desde, p_anio_hasta, p_mes_hasta
      using errcode = '22023';
  end if;
  -- Años y meses que tocan los dos tramos: acotan la lectura por el índice (carga_id, anio, mes, …) de cada resumen.
  -- Si el tramo cruza de año es un superconjunto; la composición de la versión (version_mes por clave) deja lo justo.
  select array_agg(distinct k / 12), array_agg(distinct k % 12 + 1) into v_anios, v_meses
  from generate_series(v_d - 12, v_h) k where k between v_d - 12 and v_h - 12 or k >= v_d;

  if p_mes_desde = 1 and p_anio_desde = p_anio_hasta then
    v_acu := interno.acumulado_anio(p_version, p_anio_hasta, p_mes_hasta, p_filtros);
  elsif p_filtros->>'art_codigo' is not null then
    -- Producto: el resumen por cliente no lo tiene; se lee el detalle, solo los meses de los dos tramos.
    select count(*) filter (where es_actual), count(*) filter (where not es_actual) into v_a, v_c
    from (
      select (h.anio * 12 + h.mes - 1) >= v_d es_actual
      from ventas.hecho h
      join ventas.version_mes vm on vm.carga_id = h.carga_id and vm.anio = h.anio and vm.mes = h.mes and vm.version = p_version
      where h.anio = any(v_anios) and h.mes = any(v_meses) and vm.anio = any(v_anios) and vm.mes = any(v_meses)
        and ((vm.anio * 12 + vm.mes - 1) between v_d and v_h or (vm.anio * 12 + vm.mes - 1) between v_d - 12 and v_h - 12)
        and ventas._where_filtros(h, p_filtros)
      group by 1, h.empresa, h.cliente_codigo having sum(h.venta_neta) > 0
    ) s;
  elsif interno._sin_dimension(p_filtros) then
    select count(*) filter (where es_actual), count(*) filter (where not es_actual) into v_a, v_c
    from (
      select (r.anio * 12 + r.mes - 1) >= v_d es_actual
      from ventas.resumen_cliente_total r
      join ventas.version_mes vm on vm.carga_id = r.carga_id and vm.anio = r.anio and vm.mes = r.mes and vm.version = p_version
      where r.anio = any(v_anios) and r.mes = any(v_meses) and vm.anio = any(v_anios) and vm.mes = any(v_meses)
        and ((vm.anio * 12 + vm.mes - 1) between v_d and v_h or (vm.anio * 12 + vm.mes - 1) between v_d - 12 and v_h - 12)
        and (p_filtros->>'empresa' is null or r.empresa = p_filtros->>'empresa')
      group by 1, r.empresa, r.cliente_codigo having sum(r.venta_neta) > 0
    ) s;
  elsif interno._una_dimension(p_filtros) is not null then
    -- Un solo filtro de canal, ruta o marca: resumen por esa dimensión, cada mes de la versión con valores fijos.
    v_dim := interno._una_dimension(p_filtros);
    select string_agg(format($m$
        select r.anio, r.mes, r.empresa, r.cliente_codigo, r.venta_neta
        from ventas.resumen_cliente_dim r
        where r.carga_id = %L and r.anio = %s and r.mes = %s and r.dim = %L and r.valor = $2
          and ($3::text is null or r.empresa = $3::text)
      $m$, vm.carga_id, vm.anio, vm.mes, v_dim), ' union all ' order by vm.anio, vm.mes)
    into v_sql
    from ventas.version_mes vm
    where vm.version = p_version and vm.anio = any(v_anios) and vm.mes = any(v_meses)
      and ((vm.anio * 12 + vm.mes - 1) between v_d and v_h or (vm.anio * 12 + vm.mes - 1) between v_d - 12 and v_h - 12);
    if v_sql is null then
      v_a := 0; v_c := 0;
    else
      execute 'select count(*) filter (where es_actual), count(*) filter (where not es_actual) from ('
        || 'select (x.anio * 12 + x.mes - 1) >= $1 es_actual from (' || v_sql || ') x group by 1, x.empresa, x.cliente_codigo having sum(x.venta_neta) > 0) s'
      into v_a, v_c using v_d, p_filtros->>v_dim, p_filtros->>'empresa';
    end if;
  else
    select count(*) filter (where es_actual), count(*) filter (where not es_actual) into v_a, v_c
    from (
      select (r.anio * 12 + r.mes - 1) >= v_d es_actual
      from ventas.resumen_cliente_mes r
      join ventas.version_mes vm on vm.carga_id = r.carga_id and vm.anio = r.anio and vm.mes = r.mes and vm.version = p_version
      where r.anio = any(v_anios) and r.mes = any(v_meses) and vm.anio = any(v_anios) and vm.mes = any(v_meses)
        and ((vm.anio * 12 + vm.mes - 1) between v_d and v_h or (vm.anio * 12 + vm.mes - 1) between v_d - 12 and v_h - 12)
        and (p_filtros->>'empresa' is null or r.empresa = p_filtros->>'empresa')
        and (p_filtros->>'canal'   is null or r.canal   = p_filtros->>'canal')
        and (p_filtros->>'ruta'    is null or r.ruta    = p_filtros->>'ruta')
        and (p_filtros->>'marca'   is null or r.marca   = p_filtros->>'marca')
      group by 1, r.empresa, r.cliente_codigo having sum(r.venta_neta) > 0
    ) s;
  end if;

  return (
  with mes_tramo as (
    -- Cada mes del tramo con su mes del año anterior, y si la versión tiene datos de cada uno.
    select k, k / 12 anio, k % 12 + 1 mes,
      exists (select 1 from ventas.version_mes vm where vm.version = p_version and vm.anio = k / 12 and vm.mes = k % 12 + 1) hay,
      exists (select 1 from ventas.version_mes vm where vm.version = p_version and vm.anio = k / 12 - 1 and vm.mes = k % 12 + 1) hay_cmp
    from generate_series(v_d, v_h) k
  ),
  sumas as (
    select r.anio * 12 + r.mes - 1 k, sum(r.venta_neta) vn, sum(r.kg) kg
    from ventas.resumen_mensual r
    join ventas.version_mes vm on vm.carga_id = r.carga_id and vm.anio = r.anio and vm.mes = r.mes and vm.version = p_version
    where r.anio = any(v_anios) and r.mes = any(v_meses) and vm.anio = any(v_anios) and vm.mes = any(v_meses)
      and ((vm.anio * 12 + vm.mes - 1) between v_d and v_h or (vm.anio * 12 + vm.mes - 1) between v_d - 12 and v_h - 12)
      and (p_filtros->>'empresa'    is null or r.empresa    = p_filtros->>'empresa')
      and (p_filtros->>'canal'      is null or r.canal      = p_filtros->>'canal')
      and (p_filtros->>'ruta'       is null or r.ruta       = p_filtros->>'ruta')
      and (p_filtros->>'marca'      is null or r.marca      = p_filtros->>'marca')
      and (p_filtros->>'art_codigo' is null or r.art_codigo = p_filtros->>'art_codigo')
    group by 1
  ),
  por_mes as (
    select m.*, coalesce(a.vn, 0) vn, coalesce(a.kg, 0) kg, coalesce(b.vn, 0) vn_cmp, coalesce(b.kg, 0) kg_cmp
    from mes_tramo m left join sumas a on a.k = m.k left join sumas b on b.k = m.k - 12
  ),
  tot as (select sum(vn) vn, sum(kg) kg, sum(vn_cmp) vn_cmp, sum(kg_cmp) kg_cmp from por_mes)
  select jsonb_build_object(
    'desde', jsonb_build_object('anio', p_anio_desde, 'mes', p_mes_desde),
    'hasta', jsonb_build_object('anio', p_anio_hasta, 'mes', p_mes_hasta),
    'venta_neta', coalesce((v_acu->>'venta_neta')::numeric, t.vn),
    'kg', coalesce((v_acu->>'kg')::numeric, t.kg),
    'precio_kg', case when v_acu is not null then (v_acu->>'precio_kg')::numeric when t.kg <> 0 then round(t.vn / t.kg, 2) end,
    'clientes_con_compra', coalesce((v_acu->>'clientes_con_compra')::bigint, v_a, 0),
    'venta_neta_cmp', coalesce((v_acu->>'venta_neta_cmp')::numeric, t.vn_cmp),
    'kg_cmp', coalesce((v_acu->>'kg_cmp')::numeric, t.kg_cmp),
    'precio_kg_cmp', case when v_acu is not null then (v_acu->>'precio_kg_cmp')::numeric when t.kg_cmp <> 0 then round(t.vn_cmp / t.kg_cmp, 2) end,
    'clientes_con_compra_cmp', coalesce((v_acu->>'clientes_con_compra_cmp')::bigint, v_c, 0),
    'meses', (select coalesce(jsonb_agg(jsonb_build_object('anio', anio, 'mes', mes) order by k) filter (where hay), '[]'::jsonb) from por_mes),
    'meses_cmp', (select coalesce(jsonb_agg(jsonb_build_object('anio', anio - 1, 'mes', mes) order by k) filter (where hay_cmp), '[]'::jsonb) from por_mes),
    'por_mes', (select jsonb_agg(jsonb_build_object('anio', anio, 'mes', mes, 'hay', hay, 'hay_cmp', hay_cmp,
                  'venta_neta', vn, 'kg', kg, 'venta_neta_cmp', vn_cmp, 'kg_cmp', kg_cmp) order by k) from por_mes))
  from tot t);
end $$;

create or replace function ventas.tramo_meses(
  p_version int, p_anio_desde int, p_mes_desde int, p_anio_hasta int, p_mes_hasta int, p_filtros jsonb default '{}'
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform interno.exigir_acceso();
  return interno.tramo_meses(p_version, p_anio_desde, p_mes_desde, p_anio_hasta, p_mes_hasta, p_filtros);
end $$;
-- Como las hermanas (0026, 0028, 0048): dueño lector_ventas (sin BYPASSRLS) y 30 s propios.
alter function ventas.tramo_meses(int, int, int, int, int, jsonb) owner to lector_ventas;
alter function ventas.tramo_meses(int, int, int, int, int, jsonb) set statement_timeout = '30s';

revoke execute on function interno.tramo_meses(int, int, int, int, int, jsonb), ventas.tramo_meses(int, int, int, int, int, jsonb)
  from public, anon, authenticated;
grant execute on function interno.tramo_meses(int, int, int, int, int, jsonb) to lector_ventas, service_role;
grant execute on function ventas.tramo_meses(int, int, int, int, int, jsonb) to authenticated, service_role;

notify pgrst, 'reload schema';
