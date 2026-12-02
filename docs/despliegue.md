# Despliegue: Supabase en la nube y Vercel

Entorno compartido para desarrollar y revisar. **Sin ventas reales**: la base tiene la estructura completa, la homologación de canales y los usuarios del equipo. Las ventas se cargan con archivos de prueba o, cuando BIA/TI lo aprueben (Q13), con la exportación real.

## Qué hay

| Pieza | Dónde | Notas |
|---|---|---|
| Base de datos, Auth y archivos | Supabase, región us-west-2 (Oregón), plan Pro | Migraciones 0001–0028 aplicadas y registradas en `supabase_migrations.schema_migrations` |
| Web | Vercel, importada desde GitHub `biahndcompras/mkt-insights` | Corre en `pdx1` (Oregón, junto a la base). Cada push a `main` se publica; cada rama tiene su vista previa |
| Claves | `.env.nube` en el equipo de quien administra (ignorado por git) | Nunca en el repositorio ni en el chat |

## Configuración ya aplicada en Supabase

- Exponer en la API de datos los esquemas `public, graphql_public, ventas, conocimiento` (como en `supabase/config.toml`).
- Auth: registro cerrado (solo por invitación), clave de 10+ caracteres con letras y números, 2FA TOTP activo, códigos de correo válidos 24 h, URLs permitidas `localhost:3000` y la de Vercel.
- Archivos privados: `cargas` (50 MB), `conocimiento` (20 MB), `controles-bi` (1 MB).

**Pendiente:** el correo propio con Resend (sección siguiente). Hasta aplicarlo, Supabase usa su correo de prueba, que solo llega a miembros de la organización y manda 2 por hora, con las plantillas en inglés; por eso las cuentas se crean sin correo (más abajo).

## Correo con Resend

La app manda dos tipos de correo, los dos por Resend y con la misma llave:

| Correo | Quién lo envía | Dónde se configura |
|---|---|---|
| Invitación y recuperación de clave | Supabase Auth, por SMTP | Proyecto de Supabase (`npm run correo:auth`) |
| Resumen al publicar una versión | La app (`src/lib/correo.ts`, API de Resend) | Variables `RESEND_API_KEY` y `RESEND_FROM` en Vercel |

Costo: el plan gratis de Resend permite 3,000 correos al mes y 100 al día, suficiente para decenas de personas. El plan de pago (desde USD 20 al mes) quita el tope diario. Confirmar en resend.com/pricing antes de decidir.

### 1. Cuenta y dominio en Resend (una vez)

1. Crear la cuenta en resend.com con un correo de BIA que no dependa de una sola persona.
2. **Domains → Add Domain.** Conviene un subdominio dedicado (p. ej. `foresight.<dominio de BIA>`) y no el dominio principal: así el correo de la app no afecta al correo corporativo. Región: `us-east-1`.
3. Resend muestra los registros DNS con sus valores exactos. Los crea quien administra el DNS del dominio (TI de BIA):

   | Tipo | Nombre (bajo el dominio elegido) | Para qué |
   |---|---|---|
   | TXT | `resend._domainkey` | DKIM: firma que prueba que el correo es de BIA |
   | MX | `send` | Recibe los rebotes (lo exige SPF) |
   | TXT | `send` | SPF: autoriza a Resend a enviar (`v=spf1 include:amazonses.com ~all`) |
   | TXT | `_dmarc` | DMARC, opcional pero recomendado (`v=DMARC1; p=none;`); si el dominio principal ya tiene DMARC, no hace falta |

   Se copian tal cual desde la pantalla de Resend (el valor de DKIM es único por dominio). No tocan los registros del correo corporativo.
4. En Resend, **Verify DNS Records**. Suele tardar minutos; puede tardar horas. Sin dominio verificado, Resend solo deja enviar al correo de la propia cuenta.
5. **API Keys → Create API Key**, permiso **Sending access**, limitada a ese dominio. Se muestra una sola vez: va directo a `.env.nube` y a Vercel, nunca al repositorio ni al chat.

### 2. Supabase Auth: SMTP y plantillas

En `.env.nube`, además de lo que ya tiene:

```bash
SUPABASE_ACCESS_TOKEN=   # token personal: supabase.com/dashboard/account/tokens
RESEND_API_KEY=          # la llave del paso anterior
RESEND_FROM="BIA Foresight <acceso@foresight.dominio-de-bia>"   # cualquier dirección del dominio verificado
```

```bash
npm run correo:auth -- --nube             # muestra lo que hay y lo que cambiaría; no escribe
npm run correo:auth -- --nube --aplicar   # lo aplica y lo relee para confirmar
```

Deja en el proyecto: SMTP `smtp.resend.com:465` (usuario `resend`, clave = la llave), el remitente de `RESEND_FROM`, los asuntos y las plantillas en español de `supabase/templates` y 100 correos de Auth por hora (Supabase deja 30 al activar un SMTP propio). No toca nada más. El mismo comando sirve después de cambiar una plantilla o rotar la llave.

A mano, si se prefiere el panel: **Authentication → Emails → SMTP Settings** con esos mismos datos, y en **Templates** pegar *Invite user* y *Reset password* con sus asuntos (están en `supabase/config.toml`); el límite, en **Authentication → Rate Limits**.

Revisar que **Authentication → URL Configuration → Site URL** sea el dominio de Vercel: los enlaces de los correos se arman con esa dirección (el script avisa si apunta a `localhost`).

### 3. Vercel

Agregar `RESEND_API_KEY` y `RESEND_FROM` (tabla de abajo) en *Production* y volver a desplegar. Solo los usa el resumen al publicar; la invitación y la recuperación no dependen de Vercel.

### 4. Probar

1. Invitar una cuenta propia: `npm run invitar -- tu@correo "Tu nombre" estandar --nube`. Debe llegar «Te invitaron a BIA Foresight» en español, desde el remitente configurado; el botón abre la app y pide definir la clave y el 2FA.
2. En la pantalla de ingreso, **¿Olvidaste tu clave?** con esa cuenta: debe llegar «Restablecer tu clave de BIA Foresight».
3. En Resend, **Emails** muestra cada envío y si se entregó o rebotó. Si llega a spam, revisar que DKIM y SPF estén en verde y agregar DMARC.

### En local

Los correos de Auth no salen: caen en Mailpit (http://127.0.0.1:54324) con las mismas plantillas. `supabase/config.toml` ya trae el bloque `[auth.email.smtp]` de Resend, apagado; para probar un envío real desde local se pone `enabled = true`, se definen `RESEND_API_KEY` y `RESEND_SMTP_REMITENTE` (en `supabase/.env` o en la terminal) y se reinicia con `npm run db:stop` y `npm run db:start`. Ese cambio no se sube.

## Variables en Vercel (Settings → Environment Variables)

| Variable | Valor |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | URL del proyecto |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable key |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret key (solo servidor) |
| `OPENROUTER_API_KEY` | Llave de OpenRouter (sin ella el asistente responde en modo automático) |
| `OPENROUTER_MODEL` | `deepseek/deepseek-v4.1-flash` |
| `OPENROUTER_EMBEDDING_MODEL` | `baai/bge-m3` |
| `RESEND_API_KEY` | Llave de Resend (sin ella no sale el resumen al publicar; el resto funciona) |
| `RESEND_FROM` | Remitente, p. ej. `BIA Foresight <avisos@foresight.dominio-de-bia>` |

No van a Vercel: `SUPABASE_DB_URL` ni `SUPABASE_ACCESS_TOKEN` (solo para migraciones y configuración).

## Dar acceso a una persona

Con el correo configurado (sección «Correo con Resend»), lo normal es invitar desde la app, en **Perfiles y accesos**: la persona recibe el correo, define su clave y configura el 2FA. Ahí mismo se reenvía la invitación si venció (24 horas). Para el primer admin, o desde la terminal:

```bash
npm run invitar -- persona@correo.com "Nombre" plus --admin --nube
```

Sin correo propio, o si a alguien no le llega, se crea la cuenta con una clave temporal (se muestra una sola vez en la terminal y se comparte por un canal privado):

```bash
npm run invitar -- persona@correo.com "Nombre" plus --admin --nube --sin-correo
```

`--nube` carga `.env.nube` y es además la confirmación explícita de que se escribe en la nube: sin ella, si las variables cargadas no apuntan a un Supabase local, el script se detiene sin crear nada (igual `ingest`, `publicar` y `conocimiento:embeddings`; ver `scripts/destino.ts`). Sin `--admin` queda sin administración; `estandar` en vez de `plus` quita el detalle por cliente. Al entrar por primera vez configura el 2FA con una app de autenticación. Después, el admin maneja perfiles, permisos y ámbitos en **Perfiles y accesos**.

## Una migración nueva

1. Crear `supabase/migrations/00NN_nombre.sql` y probarla en local (`docker exec -i supabase_db_bia-foresight psql -U postgres -d postgres -v ON_ERROR_STOP=1 < archivo`).
2. Aplicarla en la nube con la Supabase CLI (`npx supabase login`, `npx supabase link --project-ref <ref>`, `npx supabase db push`): la CLI ve las ya aplicadas y sube solo las nuevas.
3. Hacer push: Vercel publica la web.

## Límites de los planes

- Supabase está en plan Pro: el proyecto no se pausa por falta de uso y la base incluye 8 GB (el histórico real ocupa ~451 MB). El plan gratis no alcanzaba: pausa el proyecto tras 7 días sin uso y admite 500 MB.
- Vercel ejecuta cada función hasta 300 s: alcanza para procesar un mes (~60 mil filas); el histórico completo se carga por script, con las variables de la nube en el entorno: `npx tsx scripts/ingest.ts <ruta.xlsx> --nube` (sin `--nube` se detiene).
