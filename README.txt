RUTINA ÉPICA — WEBAPP (A1/B1/A2/B2) — v8

✅ Qué incluye
- Rutina A1/B1/A2/B2 (basada en tu rutina_epica.pdf) con 3 alternativas por ejercicio
- Registro por serie: peso, reps, check de completado, notas y RIR
- “Mejor peso/PR” (comparado contra tu sesión anterior) + resaltado en amarillo/verde cuando superás pesos
- Temporizador de descanso (HUD fijo)
- Calendario mensual tipo “Duolingo”
- PWA: funciona en el celu y guarda offline

☁️ Nube (Supabase) — para que NO se pierda nunca
- Login simple “usuario + contraseña” (sin mail real)
- Sincroniza: rutina, logs, calendario, ajustes y body check
- Ideal si cambiás de celu o usás PC + celu

IMPORTANTE: en Supabase desactivá confirmación de email
Auth → Providers → Email → “Confirm email” = OFF
(Si no, te crea la cuenta pero no te deja loguearte sin confirmar.)

🧱 Crear la tabla (una sola vez)
En Supabase → SQL Editor, ejecutá:

create table if not exists public.epica_cloud (
  user_id uuid primary key references auth.users(id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.epica_cloud enable row level security;

create policy "epica_cloud_read_own"
on public.epica_cloud for select
to authenticated
using (auth.uid() = user_id);

create policy "epica_cloud_upsert_own"
on public.epica_cloud for insert
to authenticated
with check (auth.uid() = user_id);

create policy "epica_cloud_update_own"
on public.epica_cloud for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

🚀 Cómo usar (local)
1) Abrí con un servidor local (recomendado):
   - Windows: VSCode + extensión “Live Server”
   - O en la carpeta:  python -m http.server 8000  (http://localhost:8000)

🌐 Cómo subir a Netlify (recomendado)
1) Descomprimí el ZIP.
2) Netlify → Add new site → Deploy manually → arrastrá la carpeta.
3) En el celu: abrir la URL → “Agregar a pantalla de inicio”.

🧠 Tips
- Si querés que el día se marque solo como completo: tildá TODOS los sets (se auto-checkea).
- Si una imagen no abre en el visor, usá “Abrir en pestaña”.
