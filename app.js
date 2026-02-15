
/* Rutina Épica — WebApp (offline + local) */

const LS = {
  settings: "epica_v1_settings",
  customRoutine: "epica_v1_customRoutine",
  logs: "epica_v1_logs",
  body: "epica_v1_body",
};


// ===== Supabase (cloud) — v8 =====
// Nota: anon key es pública. NO uses service_role en el frontend.
const SUPABASE_URL = "https://vffekgouazuirfwedzfx.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InZmZmVrZ291YXp1aXJmd2VkemZ4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzExMTEwOTksImV4cCI6MjA4NjY4NzA5OX0.YIlL2x_dZG7x2M6OpgoElb7iwm-WERNM29s4Gg3f_Kw";
// Para login "usuario + contraseña" sin email real:
const USERNAME_EMAIL_DOMAIN = "rutina.local"; // se convierte a: usuario@rutina.local

let supa = null;
function supabaseClient(){ 
  if(supa) return supa;
  if(!window.supabase || !SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  supa = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    }
  });
  return supa;
}

const CLOUD = {
  table: "epica_cloud",
  status: "offline", // offline | signed_out | ok | syncing | error
  lastSyncAt: null,
  lastPullAt: null,
  lastErr: null,
  user: null,
};

function cloudSetStatus(status, err=null){
  CLOUD.status = status;
  CLOUD.lastErr = err ? String(err.message || err) : null;
  saveJSON("epica_v1_cloudStatus", {status:CLOUD.status, lastSyncAt:CLOUD.lastSyncAt, lastPullAt:CLOUD.lastPullAt, lastErr:CLOUD.lastErr});
}

function cloudMarkLocalTouched(){
  saveJSON("epica_v1_lastLocalUpdate", nowTs());
}

function snapshotLocal(){
  return {
    schema: 1,
    updatedAt: nowTs(),
    settings: getSettings(),
    customRoutine: loadJSON(LS.customRoutine, null),
    logs: getLogs(),
    body: getBody(),
    selectedDate: getSelectedDateKey(),
  };
}

function applySnapshotToLocal(snap){
  if(!snap || typeof snap !== "object") return;
  if(snap.settings) setSettings(snap.settings);
  if(snap.customRoutine) saveJSON(LS.customRoutine, snap.customRoutine);
  if(snap.logs) setLogs(snap.logs);
  if(snap.body) setBody(snap.body);
  if(snap.selectedDate) setSelectedDateKey(snap.selectedDate);
}

let __cloudSaveT = null;
async function cloudSaveNow(){
  const client = supabaseClient();
  if(!client) return;
  const { data:{ session }, error:sesErr } = await client.auth.getSession();
  if(sesErr || !session?.user) return;
  const user = session.user;
  CLOUD.user = user;
  cloudSetStatus("syncing");
  const payload = { user_id: user.id, data: snapshotLocal(), updated_at: new Date().toISOString() };
  const { error } = await client.from(CLOUD.table).upsert(payload, { onConflict: "user_id" });
  if(error) {
    cloudSetStatus("error", error);
    return;
  }
  CLOUD.lastSyncAt = nowTs();
  cloudSetStatus("ok");
}

function cloudQueueSave(){
  cloudMarkLocalTouched();
  if(__cloudSaveT) clearTimeout(__cloudSaveT);
  __cloudSaveT = setTimeout(()=>{ cloudSaveNow(); }, 900);
}

async function cloudPull(){
  const client = supabaseClient();
  if(!client) return;
  const { data:{ session }, error:sesErr } = await client.auth.getSession();
  if(sesErr) { cloudSetStatus("error", sesErr); return; }
  if(!session?.user) { cloudSetStatus("signed_out"); return; }
  CLOUD.user = session.user;
  cloudSetStatus("syncing");
  const { data, error } = await client
    .from(CLOUD.table)
    .select("data, updated_at")
    .eq("user_id", session.user.id)
    .maybeSingle();
  if(error) {
    cloudSetStatus("error", error);
    return;
  }
  if(!data?.data) {
    // no row yet: create initial
    await cloudSaveNow();
    CLOUD.lastPullAt = nowTs();
    cloudSetStatus("ok");
    return;
  }

  const cloudSnap = data.data;
  const localTouched = loadJSON("epica_v1_lastLocalUpdate", 0);
  const cloudUpdated = cloudSnap.updatedAt || 0;

  // Prefer the newest snapshot (simple, safe for 1 user).
  if(cloudUpdated > localTouched){
    applySnapshotToLocal(cloudSnap);
  } else {
    // local newer -> push it
    await cloudSaveNow();
  }

  CLOUD.lastPullAt = nowTs();
  cloudSetStatus("ok");
}

async function authSignIn(username, password){
  const client = supabaseClient();
  if(!client) { toast("No cargó Supabase (¿sin internet?)"); return; }
  const u = (username||"").trim();
  const p = (password||"").trim();
  if(!u || !p) { toast("Completá usuario y contraseña."); return; }
  const email = u.includes("@") ? u : `${u}@${USERNAME_EMAIL_DOMAIN}`;
  const { error } = await client.auth.signInWithPassword({ email, password:p });
  if(error) { toast("No pude entrar: "+error.message); return; }
  toast("✅ Sesión iniciada.");
  await cloudPull();
  render();
}

async function authSignUp(username, password){
  const client = supabaseClient();
  if(!client) { toast("No cargó Supabase (¿sin internet?)"); return; }
  const u = (username||"").trim();
  const p = (password||"").trim();
  if(!u || !p) { toast("Completá usuario y contraseña."); return; }
  const email = u.includes("@") ? u : `${u}@${USERNAME_EMAIL_DOMAIN}`;
  const { error } = await client.auth.signUp({ email, password:p });
  if(error) { toast("No pude crear: "+error.message); return; }
  toast("✅ Cuenta creada. Entrando...");
  await authSignIn(u, p);
}

async function authSignOut(){
  const client = supabaseClient();
  if(!client) return;
  await client.auth.signOut();
  CLOUD.user = null;
  cloudSetStatus("signed_out");
  toast("Sesión cerrada.");
  render();
}

function cloudPill(){
  const s = CLOUD.status;
  const cls = s==="ok" ? "cloud-pill ok" : s==="syncing" ? "cloud-pill sync" : s==="error" ? "cloud-pill err" : "cloud-pill";
  const label = s==="ok" ? "Nube OK" : s==="syncing" ? "Sincronizando…" : s==="signed_out" ? "Sin login" : s==="error" ? "Error nube" : "Offline";
  return el("div", {class: cls, title: CLOUD.lastErr || ""}, [
    el("span", {class:"dot"}, ""),
    el("span", {}, label),
  ]);
}


const fmtDate = (d)=>{
  const dt = (d instanceof Date) ? d : new Date(d);
  const y = dt.getFullYear();
  const m = String(dt.getMonth()+1).padStart(2,"0");
  const day = String(dt.getDate()).padStart(2,"0");
  return `${y}-${m}-${day}`;
};
const startOfWeek = (date)=>{
  // week starts Monday
  const d = new Date(date);
  const day = (d.getDay()+6)%7; // Mon=0
  d.setHours(0,0,0,0);
  d.setDate(d.getDate()-day);
  return d;
};
const clamp = (n,min,max)=>Math.max(min,Math.min(max,n));
const uid = ()=>Math.random().toString(16).slice(2)+Date.now().toString(16);

const DEFAULT_SETTINGS = {
  useRealPhotos: true,
  goalWorkoutsPerWeek: 4,
  schedule: { // default
    1: "A1", // Lun
    3: "B1", // Mié
    4: "A2", // Jue
    6: "B2", // Sáb
  },
  proteinTargetG: 145,
  stepsTarget: 9000,
  showRestTimer: true,
};

// Default routine (A1/B1/A2/B2)

const DEFAULT_ROUTINE = {
  meta: { name: "Rutina Épica — Recomposición (A1/B1/A2/B2)", version: 8, source: "rutina_epica.pdf" },
  days: {
    // A1/B1 = “principal” (barra/polea). A2/B2 = variación (mancuernas/máquinas).
    A1: { title: "A1 — Push + Cuádriceps", focus: "Pecho + Tríceps + Lateral + Pierna frontal + Glúteo medio (+ core)", exercises: ["press_bench","triceps_pressdown","lateral_raise_cable","front_squat","hip_abduction_cable","ab_wheel"] },
    B1: { title: "B1 — Pull + Posterior", focus: "Espalda (vertical/horizontal) + Posterior hombro + Bíceps + Isquios + Glúteo mayor + Sóleo", exercises: ["lat_pulldown","barbell_row","face_pull","hammer_curl","seated_leg_curl","hip_thrust_barbell","calf_press"] },
    A2: { title: "A2 — Push + Cuádriceps (variación)", focus: "Mismo foco, otros equipos/ángulos", exercises: ["incline_db_press","triceps_dip_machine","lateral_raise_db","leg_press","hip_abduction_machine","crunch_cable"] },
    B2: { title: "B2 — Pull + Posterior (variación)", focus: "Mismo foco, cambios para destrabar el progreso", exercises: ["assisted_pullup","seated_row_machine","reverse_fly_machine","barbell_curl","rdl_barbell","pullthrough_cable","seated_calf_raise"] },
  },
  exercises: {
    // ===== A1 =====
    press_bench: {
      name: "Press banca",
      icon: "bench",
      sets: 4, reps: "8–12", rir: "1–2", rest: "2–3 min",
      cues: "Escápulas atrás/abajo, pies firmes. Bajá controlado y subí explosivo.",
      alternatives: [
        {name:"Press inclinado mancuernas", note:"Pecho superior • más estable si no hay barra"},
        {name:"Aperturas en polea", note:"Aislado • cuidá el estiramiento"},
        {name:"Flexiones lastradas", note:"Rápido • mismo rango 8–12"},
      ]
    },
    triceps_pressdown: {
      name: "Jalón tríceps (polea)",
      icon: "triceps",
      sets: 3, reps: "8–12", rir: "1–2", rest: "2 min",
      cues: "Codos pegados, hombros abajo. Extensión completa sin balanceo.",
      alternatives: [
        {name:"Fondos en máquina", note:"Buen reemplazo si está libre"},
        {name:"Extensión overhead (manc)", note:"Enfoca porción larga"},
        {name:"Press francés (barra)", note:"Controlá codos • sin dolor"},
      ]
    },
    lateral_raise_cable: {
      name: "Laterales en polea",
      icon: "lateral",
      sets: 3, reps: "8–12", rir: "1–2", rest: "1.5–2 min",
      cues: "Subí con codo (no con mano). Pausa 1s arriba, sin trapecio.",
      alternatives: [
        {name:"Laterales mancuernas", note:"Clásico • más fácil de armar"},
        {name:"Laterales en máquina", note:"Tensión constante"},
        {name:"Laterales inclinadas", note:"Más rango • liviano"},
      ]
    },
    front_squat: {
      name: "Sentadilla frontal (barra)",
      icon: "squat",
      sets: 4, reps: "8–12", rir: "1–2", rest: "2–3 min",
      cues: "Codos altos, tronco vertical. Rodillas al frente, talón firme.",
      alternatives: [
        {name:"Prensa de piernas", note:"Si está ocupada la jaula"},
        {name:"Extensión de cuádriceps", note:"Aislado • subí reps si hace falta"},
        {name:"Belt squat", note:"Pierna sin cargar espalda"},
      ]
    },
    hip_abduction_cable: {
      name: "Abducción en polea (de pie)",
      icon: "glute",
      sets: 3, reps: "12–15", rir: "1–2", rest: "1–1.5 min",
      cues: "Cadera estable, pie levemente hacia adentro. Contraé 1s.",
      alternatives: [
        {name:"Abducción cadera (máquina)", note:"Más fácil y constante"},
        {name:"Lateral acostado", note:"Sin equipo • quemador"},
        {name:"Abducción con mancuerna de pie", note:"Si no hay polea"},
      ]
    },
    ab_wheel: {
      name: "Rueda abdominal",
      icon: "core",
      sets: 2, reps: "8–12", rir: "2", rest: "60–90 s",
      cues: "Pélvis en retroversión (cola adentro). No colapses la zona lumbar.",
      alternatives: [
        {name:"Plancha", note:"30–45s (2–3 series)"},
        {name:"Dead bug", note:"Control lumbar • 8–12 por lado"},
        {name:"Crunch en polea", note:"Si querés progresión por carga"},
      ]
    },

    // ===== B1 =====
    lat_pulldown: {
      name: "Lat pulldown",
      icon: "pull",
      sets: 4, reps: "6–10", rir: "1–2", rest: "2 min",
      cues: "Pecho arriba, tirá con codos. No te tires para atrás.",
      alternatives: [
        {name:"Dominadas asistidas", note:"Mejor transferencia a dominada"},
        {name:"Neutral-grip pulldown", note:"Agarre neutro • cómodo"},
        {name:"Close-grip pulldown", note:"Más dorsal • menos hombro"},
      ]
    },
    barbell_row: {
      name: "Remo con barra",
      icon: "row",
      sets: 2, reps: "8–12", rir: "1–2", rest: "2 min",
      cues: "Bisagra de cadera, espalda neutra. Remá al ombligo.",
      alternatives: [
        {name:"Remo sentado (máquina)", note:"Más estable"},
        {name:"Remo 1 brazo (manc)", note:"Corrige asimetrías"},
        {name:"Remo T-Bar", note:"Pesado • buen dorsal"},
      ]
    },
    face_pull: {
      name: "Face pull",
      icon: "rear",
      sets: 3, reps: "12–15", rir: "1–2", rest: "1.5–2 min",
      cues: "Tirás a la cara con codos altos. Rotación externa al final.",
      alternatives: [
        {name:"Reverse fly (máquina)", note:"Constante"},
        {name:"Reverse fly (manc)", note:"Controlá la espalda"},
        {name:"Rear-delt row (manc)", note:"Entre remo y posterior"},
      ]
    },
    hammer_curl: {
      name: "Martillo (manc)",
      icon: "biceps",
      sets: 4, reps: "8–12", rir: "1–2", rest: "1.5–2 min",
      cues: "Codo quieto. Subí fuerte, bajá lento 2s.",
      alternatives: [
        {name:"Curl con barra", note:"Más carga"},
        {name:"Curl inclinado (manc)", note:"Estira más"},
        {name:"Preacher (EZ)", note:"Aislado • sin balanceo"},
      ]
    },
    seated_leg_curl: {
      name: "Curl femoral sentado",
      icon: "ham",
      sets: 4, reps: "8–12", rir: "1–2", rest: "2–3 min",
      cues: "Cadera pegada al asiento. Controlá el retorno.",
      alternatives: [
        {name:"Peso muerto rumano (barra)", note:"Bisagra • buen posterior"},
        {name:"Curl femoral acostado", note:"Variante útil"},
        {name:"Nordic curl", note:"Muy duro • menos reps"},
      ]
    },
    hip_thrust_barbell: {
      name: "Hip thrust (barra)",
      icon: "hip",
      sets: 3, reps: "8–12", rir: "1–2", rest: "2 min",
      cues: "Barra en cadera, mirada al frente. Pausa 1s arriba.",
      alternatives: [
        {name:"Pull-through (cable)", note:"Si no hay banco/barra"},
        {name:"Glute bridge pies elevados", note:"Más isquio + glúteo"},
        {name:"Hip thrust 1 pierna", note:"Unilateral • menos carga"},
      ]
    },
    calf_press: {
      name: "Gemelos en prensa",
      icon: "calf",
      sets: 3, reps: "10–15", rir: "1–2", rest: "1–1.5 min",
      cues: "Bajá completo, subí y apretá 1s arriba.",
      alternatives: [
        {name:"Gemelos sentado (máquina)", note:"Sóleo"},
        {name:"Gemelos de pie", note:"Gastrocnemio"},
        {name:"Donkey calf (Smith)", note:"Buen rango"},
      ]
    },

    // ===== A2 =====
    incline_db_press: {
      name: "Press inclinado mancuernas",
      icon: "bench",
      sets: 4, reps: "8–12", rir: "1–2", rest: "2–3 min",
      cues: "Banco 20–35°. Controlá el descenso, no choques mancuernas.",
      alternatives: [
        {name:"Press banca", note:"Si está libre la barra"},
        {name:"Aperturas en polea", note:"Aislado • bombeo"},
        {name:"Flexiones lastradas", note:"Rápido • mismas reps"},
      ]
    },
    triceps_dip_machine: {
      name: "Fondos en máquina",
      icon: "triceps",
      sets: 3, reps: "8–12", rir: "1–2", rest: "2 min",
      cues: "Tronco levemente inclinado, bajá sin hombros al cuello.",
      alternatives: [
        {name:"Jalón tríceps (polea)", note:"Más simple"},
        {name:"Extensión overhead (manc)", note:"Porción larga"},
        {name:"Press francés (barra)", note:"Control y rango"},
      ]
    },
    lateral_raise_db: {
      name: "Laterales mancuernas",
      icon: "lateral",
      sets: 3, reps: "8–12", rir: "1–2", rest: "1.5–2 min",
      cues: "Leve inclinación. Subí con control, sin rebote.",
      alternatives: [
        {name:"Laterales en polea", note:"Tensión constante"},
        {name:"Laterales en máquina", note:"Muy estable"},
        {name:"Laterales inclinadas", note:"Rango largo"},
      ]
    },
    leg_press: {
      name: "Prensa de piernas",
      icon: "leg",
      sets: 4, reps: "8–12", rir: "1–2", rest: "2–3 min",
      cues: "Rodillas siguen pies. No bloquees. Bajá profundo si podés.",
      alternatives: [
        {name:"Sentadilla frontal (barra)", note:"Si está libre la jaula"},
        {name:"Extensión de cuádriceps", note:"Aislado • quema"},
        {name:"Belt squat", note:"Pierna sin espalda"},
      ]
    },
    hip_abduction_machine: {
      name: "Abducción cadera (máquina)",
      icon: "glute",
      sets: 3, reps: "12–15", rir: "1–2", rest: "1–1.5 min",
      cues: "Pausa 1s abierto. Controlá la vuelta.",
      alternatives: [
        {name:"Abducción en polea (de pie)", note:"Más funcional"},
        {name:"Lateral acostado", note:"Sin máquina"},
        {name:"Abducción con mancuerna de pie", note:"Improvisado"},
      ]
    },
    crunch_cable: {
      name: "Crunch en polea",
      icon: "core",
      sets: 2, reps: "10–15", rir: "1–2", rest: "60–90 s",
      cues: "Redondeá costillas hacia pelvis. No tires con brazos.",
      alternatives: [
        {name:"Rueda abdominal", note:"Si querés anti-extensión"},
        {name:"Plancha", note:"30–45s (2–3)"},
        {name:"Crunch en banco", note:"Sin polea"},
      ]
    },

    // ===== B2 =====
    assisted_pullup: {
      name: "Dominadas asistidas",
      icon: "pull",
      sets: 4, reps: "6–10", rir: "1–2", rest: "2 min",
      cues: "Tirás con codos. Mentón pasa barra sin encoger hombros.",
      alternatives: [
        {name:"Lat pulldown", note:"Si no hay máquina de asistencia"},
        {name:"Neutral-grip pulldown", note:"Neutro • cómodo"},
        {name:"Close-grip pulldown", note:"Más dorsal"},
      ]
    },
    seated_row_machine: {
      name: "Remo sentado (máquina)",
      icon: "row",
      sets: 2, reps: "8–12", rir: "1–2", rest: "2 min",
      cues: "Tirás al ombligo, pecho apoyado si aplica. Sin balanceo.",
      alternatives: [
        {name:"Remo con barra", note:"Pesado"},
        {name:"Remo 1 brazo (manc)", note:"Unilateral"},
        {name:"Remo T-Bar", note:"Dorsal"},
      ]
    },
    reverse_fly_machine: {
      name: "Reverse fly (máquina)",
      icon: "rear",
      sets: 3, reps: "12–15", rir: "1–2", rest: "1.5–2 min",
      cues: "Pensá en abrir el pecho. No subas trapecio.",
      alternatives: [
        {name:"Face pull", note:"Si no hay máquina"},
        {name:"Reverse fly (manc)", note:"Banco inclinado"},
        {name:"Rear-delt row (manc)", note:"Más carga"},
      ]
    },
    barbell_curl: {
      name: "Curl con barra",
      icon: "biceps",
      sets: 4, reps: "8–12", rir: "1–2", rest: "1.5–2 min",
      cues: "Codo quieto. Evitá balancear. 2s bajada.",
      alternatives: [
        {name:"Martillo (manc)", note:"Braquial"},
        {name:"Curl inclinado (manc)", note:"Estiramiento"},
        {name:"Preacher (EZ)", note:"Aislado"},
      ]
    },
    rdl_barbell: {
      name: "Peso muerto rumano (barra)",
      icon: "ham",
      sets: 4, reps: "8–12", rir: "1–2", rest: "2–3 min",
      cues: "Cadera atrás, espalda neutra, barra pegada a piernas.",
      alternatives: [
        {name:"Curl femoral sentado", note:"Si querés máquina"},
        {name:"Curl femoral acostado", note:"Variante"},
        {name:"Nordic curl", note:"Duro"},
      ]
    },
    pullthrough_cable: {
      name: "Pull-through (cable)",
      icon: "hip",
      sets: 3, reps: "8–12", rir: "1–2", rest: "2 min",
      cues: "Bisagra de cadera, apretá glúteo al final. No hiperextiendas.",
      alternatives: [
        {name:"Hip thrust (barra)", note:"Si está libre"},
        {name:"Glute bridge pies elevados", note:"Sin cable"},
        {name:"Hip thrust 1 pierna", note:"Unilateral"},
      ]
    },
    seated_calf_raise: {
      name: "Gemelos sentado (máquina)",
      icon: "calf",
      sets: 3, reps: "10–15", rir: "1–2", rest: "1–1.5 min",
      cues: "Bajá completo y apretá 1s arriba. No rebotes.",
      alternatives: [
        {name:"Gemelos en prensa", note:"Fácil de cargar"},
        {name:"Gemelos de pie", note:"Más gastro"},
        {name:"Donkey calf (Smith)", note:"Buen rango"},
      ]
    },
  }
};




/* ===== Fotos reales (open/public domain) =====
 * Fuente: Free Exercise DB (Unlicense) — https://github.com/yuhonas/free-exercise-db
 * Las imágenes se cargan on-demand y se cachean para que no sea pesado.
 */
const IMG_DB_URL = "https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/dist/exercises.json";
const IMG_PREFIX = "https://raw.githubusercontent.com/yuhonas/free-exercise-db/main/exercises/";

function imgUrlFromPath(path){
  if(!path) return null;
  const safe = String(path).split("/").map(seg=>encodeURIComponent(seg)).join("/");
  return IMG_PREFIX + safe;
}
const IMG_MAP_KEY = "epica_v1_img_map";

const IMG_QUERIES = {
  // Traducciones ES -> queries EN (para matchear el Free Exercise DB)
  press_bench: ["barbell bench press","bench press"],
  incline_db_press: ["incline dumbbell bench press","incline dumbbell press"],
  cable_fly: ["cable fly","cable chest fly"],
  pushup_weighted: ["weighted push up","push up"],
  triceps_pressdown: ["triceps pushdown","cable tricep pushdown","rope pushdown"],
  triceps_dip_machine: ["machine dip","assisted dip machine","triceps dip machine"],
  overhead_triceps_db: ["dumbbell overhead triceps extension","overhead tricep extension"],
  skullcrusher_barbell: ["lying triceps extension","skullcrusher","barbell skull crusher"],
  lateral_raise_cable: ["cable lateral raise","single arm cable lateral raise"],
  lateral_raise_db: ["dumbbell lateral raise","lateral raise"],
  lateral_raise_machine: ["machine lateral raise","lateral raise machine"],
  front_squat: ["front squat","barbell front squat"],
  leg_press: ["leg press","45 degree leg press"],
  leg_extension: ["leg extension","machine leg extension"],
  belt_squat: ["belt squat"],
  hip_abduction_cable: ["standing cable hip abduction","cable hip abduction"],
  hip_abduction_machine: ["hip abduction machine","seated hip abduction"],
  side_lying_abduction: ["side lying hip abduction"],
  lat_pulldown: ["lat pulldown","lat pull down"],
  assisted_pullup: ["assisted pull up machine","assisted pull up","assisted pullup"],
  neutral_pulldown: ["neutral grip lat pulldown","neutral-grip pulldown"],
  close_grip_pulldown: ["close grip lat pulldown","close-grip pulldown"],
  barbell_row: ["barbell row","bent over row"],
  seated_row_machine: ["seated row machine","cable seated row","machine row"],
  one_arm_db_row: ["one arm dumbbell row","single arm dumbbell row"],
  tbar_row: ["t-bar row","t bar row"],
  face_pull: ["face pull"],
  reverse_fly_machine: ["reverse fly machine","rear delt machine fly"],
  reverse_fly_db: ["dumbbell reverse fly","rear delt fly dumbbell"],
  rear_delt_row_db: ["rear delt row dumbbell","rear delt row"],
  hammer_curl: ["hammer curl dumbbell","hammer curl"],
  barbell_curl: ["barbell curl"],
  incline_db_curl: ["incline dumbbell curl"],
  preacher_ez: ["ez bar preacher curl","preacher curl"],
  seated_leg_curl: ["seated leg curl","leg curl seated"],
  lying_leg_curl: ["lying leg curl","leg curl lying"],
  nordic_curl: ["nordic hamstring curl","nordic curl"],
  rdl_barbell: ["romanian deadlift","barbell romanian deadlift"],
  hip_thrust_barbell: ["barbell hip thrust","hip thrust"],
  glute_bridge_feet_elev: ["glute bridge feet elevated","elevated glute bridge"],
  hip_thrust_single_leg: ["single leg hip thrust"],
  pullthrough_cable: ["cable pull through","pull through"],
  calf_press: ["calf press","leg press calf raise"],
  seated_calf_raise: ["seated calf raise"],
  standing_calf_raise: ["standing calf raise"],
  donkey_calf: ["donkey calf raise","smith donkey calf raise"],
  ab_wheel: ["ab wheel rollout","ab wheel"],
  crunch_cable: ["cable crunch","kneeling cable crunch"],
  plank: ["plank"],
  dead_bug: ["dead bug"],
};


let __imgDBPromise = null;
let __imgDB = null;

function normStr(s){
  return (s||"")
    .toLowerCase()
    .normalize("NFD").replace(/[\u0300-\u036f]/g,"")
    .replace(/[^a-z0-9\s-]/g," ")
    .replace(/\s+/g," ")
    .trim();
}

function loadImgDB(){
  if(__imgDBPromise) return __imgDBPromise;
  __imgDBPromise = fetch(IMG_DB_URL, {cache:"force-cache"})
    .then(r=>r.json())
    .then(arr=>{ __imgDB = Array.isArray(arr) ? arr : []; return __imgDB; })
    .catch(()=>{ __imgDB = null; return null; });
  return __imgDBPromise;
}

function getImgMap(){
  try{ return JSON.parse(localStorage.getItem(IMG_MAP_KEY) || "{}") || {}; }catch{ return {}; }
}
function setImgMap(map){
  try{ localStorage.setItem(IMG_MAP_KEY, JSON.stringify(map)); }catch{}
}

function pickMatch(db, queries, fallbackName){
  const qlist = (queries && queries.length) ? queries : [fallbackName];
  const candidates = db || [];
  for(const q of qlist){
    const nq = normStr(q);
    const toks = nq.split(" ").filter(Boolean);
    const req = toks.length>=2 ? toks : toks.slice(0,1);
    let best = null;
    let bestScore = 0;
    for(const ex of candidates){
      if(!ex || !ex.name) continue;
      const n = normStr(ex.name);
      let score = 0;
      for(const t of req){
        if(n.includes(t)) score++;
      }
      if(score > bestScore){
        bestScore = score;
        best = ex;
      }
      if(bestScore === req.length) break;
    }
    if(best && best.images && best.images.length){
      return best;
    }
  }
  return null;
}

async function resolvePhotoURL(mapKey, displayName){
  const map = getImgMap();
  if(map[mapKey]) return map[mapKey];

  const db = await loadImgDB();
  if(!db) return null;

  const parts = mapKey.split("|");
  const baseKey = parts[0];
  const altName = parts[1] ? parts[1].trim() : null;

  // If we're rendering an alternative, prioritize its name for matching.
  const queries = altName
    ? [altName, `${altName} exercise`, ...(IMG_QUERIES[baseKey] || [])]
    : (IMG_QUERIES[baseKey] || [displayName, `${displayName} exercise`]);

  const match = pickMatch(db, queries, altName || displayName);
  if(!match || !match.images || !match.images.length) return null;

  const url = imgUrlFromPath(match.images[0]);
  map[mapKey] = url;
  setImgMap(map);
  return url;
}

function loadJSON(key, fallback){
  try{
    const v = localStorage.getItem(key);
    if(!v) return fallback;
    return JSON.parse(v);
  }catch{ return fallback; }
}
function saveJSON(key, value){
  localStorage.setItem(key, JSON.stringify(value));
}

function nowTs(){ return Date.now(); }

function getTodayKey(){
  return fmtDate(new Date());
}

function getSelectedDateKey(){
  return loadJSON("epica_v1_selectedDate", getTodayKey());
}
function setSelectedDateKey(key){
  saveJSON("epica_v1_selectedDate", key);
}
function dateFromKey(key){
  return new Date(key + "T00:00:00");
}
function monthKey(d){
  const y = d.getFullYear();
  const m = String(d.getMonth()+1).padStart(2,"0");
  return `${y}-${m}`;
}
function getCalendarMonthKey(){
  return loadJSON("epica_v1_calendarMonth", monthKey(new Date()));
}
function setCalendarMonthKey(k){
  saveJSON("epica_v1_calendarMonth", k);
}


function getSettings(){
  return {...DEFAULT_SETTINGS, ...loadJSON(LS.settings, {})};
}
function setSettings(s){
  saveJSON(LS.settings, s);
}



function getRoutine(){
  const custom = loadJSON(LS.customRoutine, null);
  if(!custom) return structuredClone(DEFAULT_ROUTINE);
  // merge: allow user overrides but keep defaults
  const r = structuredClone(DEFAULT_ROUTINE);
  try{
    if(custom.days) r.days = {...r.days, ...custom.days};
    if(custom.exercises) r.exercises = {...r.exercises, ...custom.exercises};
    if(custom.meta) r.meta = {...r.meta, ...custom.meta};
  }catch{}
  return r;
}
function setRoutine(r){
  // store only delta-ish
  saveJSON(LS.customRoutine, r);
}

function getLogs(){
  return loadJSON(LS.logs, {}); // dateKey -> session
}
function setLogs(logs){
  saveJSON(LS.logs, logs);

function completionForSession(session){
  // returns {doneSets,totalSets, pct}
  let doneSets = 0, totalSets = 0;
  if(!session?.work) return {doneSets:0,totalSets:0,pct:0};
  for(const ex of Object.values(session.work)){
    for(const set of (ex.sets||[])){
      totalSets += 1;
      if(set.done) doneSets += 1;
    }
  }
  const pct = totalSets ? Math.round((doneSets/totalSets)*100) : 0;
  return {doneSets,totalSets,pct};
}

function autoFinishIfComplete(dateKey){
  const logs = getLogs();
  const session = logs?.[dateKey];
  if(!session) return;

  const c = completionForSession(session);
  const isComplete = c.totalSets > 0 && c.doneSets === c.totalSets;

  if(isComplete && !session.finishedAt){
    session.finishedAt = nowTs();
    session.autoFinished = true;
    setLogs(logs);
    toast("✅ Rutina completada. Tremendo.");
    render();
    cloudQueueSave();
    return;
  }
  if(!isComplete && session.autoFinished){
    delete session.finishedAt;
    session.autoFinished = false;
    setLogs(logs);
    render();
    cloudQueueSave();
  }
}


}

function getBody(){
  return loadJSON(LS.body, { entries: [] }); // {date, weightKg, waistCm, notes}
}
function setBody(b){
  saveJSON(LS.body, b);
}

function toast(msg){
  const t = document.getElementById("toast");
  if(!t) return;
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(window.__toastTimer);
  window.__toastTimer = setTimeout(()=>t.classList.remove("show"), 2200);
}

function el(tag, attrs={}, children=[]){
  const node = document.createElement(tag);
  for(const [k,v] of Object.entries(attrs||{})){
    if(k==="class") node.className = v;
    else if(k==="html") node.innerHTML = v;
    else if(k.startsWith("on") && typeof v==="function") node.addEventListener(k.slice(2).toLowerCase(), v);
    else if(v===false || v===null || v===undefined) {}
    else node.setAttribute(k, v);
  }
  for(const c of (Array.isArray(children)?children:[children])){
    if(c===null || c===undefined) continue;
    node.appendChild(typeof c==="string" ? document.createTextNode(c) : c);
  }
  return node;
}

function iconImg(iconKey){
  const src = ICONS[iconKey] || "";
  const img = el("img", {src, alt: ""});
  return img;
}


function thumbImg(state, mapKey, iconKey, displayName){
  const fallback = ICONS[iconKey] || "";
  const img = el("img", {src: fallback, alt: displayName || ""});
  img.loading = "lazy";
  img.decoding = "async";
  if(state && state.settings && state.settings.useRealPhotos){
    resolvePhotoURL(mapKey, displayName).then((url)=>{
      if(url) img.src = url;
    });
  }
  return img;
}



function migrateDataV8(){
  // migrate schedule A/B -> A1/B1
  const sRaw = loadJSON(LS.settings, {});
  let sChanged = false;
  if(sRaw?.schedule){
    for(const k of Object.keys(sRaw.schedule)){
      const v = sRaw.schedule[k];
      if(v === "A"){ sRaw.schedule[k] = "A1"; sChanged = true; }
      if(v === "B"){ sRaw.schedule[k] = "B1"; sChanged = true; }
    }
  }
  if(sRaw?.weekPlan){
    for(const k of Object.keys(sRaw.weekPlan)){
      const v = sRaw.weekPlan[k];
      if(v === "A"){ sRaw.weekPlan[k] = "A1"; sChanged = true; }
      if(v === "B"){ sRaw.weekPlan[k] = "B1"; sChanged = true; }
    }
  }
  if(sChanged) saveJSON(LS.settings, sRaw);

  // migrate logs dayKey
  const logs = getLogs();
  let lChanged = false;
  for(const sess of Object.values(logs)){
    if(sess?.dayKey === "A"){ sess.dayKey = "A1"; lChanged = true; }
    if(sess?.dayKey === "B"){ sess.dayKey = "B1"; lChanged = true; }
  }
  if(lChanged) setLogs(logs);
}


function appStateInit(){
  migrateDataV8();
  const settings = getSettings();
  const routine = getRoutine();
  const logs = getLogs();

  // Ensure today's session scaffold exists for the scheduled workout (optional)
  const today = new Date();
  const dow = today.getDay(); // Sun=0
  const todayKey = getTodayKey();
  const planned = settings.schedule[dow] || suggestDayKeyForDate(logs, todayKey);
  if(!logs[todayKey]){
    logs[todayKey] = makeSession(planned, routine, logs, todayKey);
    setLogs(logs);
  }
}

function makeSession(dayKey, routine, logs={}, dateKey=null){
  const day = routine.days[dayKey];
  const sessionDate = dateKey || getTodayKey();
  const session = {
    id: uid(),
    date: sessionDate,
    dayKey,
    startedAt: nowTs(),
    finishedAt: null,
    notes: "",
    // exerciseKey -> {activeName, sets:[{w,r,done}], note}
    work: {}
  };

  for(const exKey of day.exercises){
    const ex = routine.exercises[exKey];
    const prev = lastSetsForExerciseBefore(logs, exKey, sessionDate);
    const sets = Array.from({length: ex.sets}, (_,i)=>{
      const src = (prev && prev[i]) ? prev[i] : (prev && prev[prev.length-1]) ? prev[prev.length-1] : null;
      return { w: (src?.w ?? ""), r: (src?.r ?? ""), done:false };
    });

    session.work[exKey] = {
      activeName: ex.name,
      activeIcon: ex.icon,
      activeFromAlt: null, // alt name if swapped
      sets,
      note: ""
    };
  }
  return session;
}

const DAY_SEQ = ["A1","B1","A2","B2"];
function nextDayKeyInSeq(dayKey){
  const i = DAY_SEQ.indexOf(dayKey);
  return DAY_SEQ[(i>=0 ? i+1 : 0) % DAY_SEQ.length];
}

function lastFinishedDayKeyBefore(logs, dateKey){
  const keys = Object.keys(logs||{}).sort();
  for(let i=keys.length-1;i>=0;i--){
    const k = keys[i];
    if(dateKey && k >= dateKey) continue;
    const s = logs[k];
    if(s && s.finishedAt) return s.dayKey || "A1";
  }
  return null;
}

function suggestDayKeyForDate(logs, dateKey){
  // If there is a session already, respect it.
  if(logs && logs[dateKey]) return logs[dateKey].dayKey || "A1";
  const last = lastFinishedDayKeyBefore(logs, dateKey);
  return last ? nextDayKeyInSeq(last) : "A1";
}

function lastSetsForExerciseBefore(logs, exKey, dateKey){
  const keys = Object.keys(logs||{}).sort();
  for(let i=keys.length-1;i>=0;i--){
    const k = keys[i];
    if(dateKey && k >= dateKey) continue;
    const s = logs[k];
    const sets = s?.work?.[exKey]?.sets;
    if(sets && sets.some(x => (x?.w ?? "") !== "" || (x?.r ?? "") !== "")) return sets;
  }
  return null;
}

function calcWeeklyStats(logs, date=new Date()){
  const w0 = startOfWeek(date);
  const keys = [];
  for(let i=0;i<7;i++){
    const d = new Date(w0);
    d.setDate(d.getDate()+i);
    keys.push(fmtDate(d));
  }
  let done = 0;
  let totalSessions = 0;
  for(const k of keys){
    const s = logs[k];
    if(!s) continue;
    totalSessions++;
    if(s.finishedAt) done++;
  }
  return {weekKeys: keys, done, totalSessions};
}

function calcStreak(logs){
  // count consecutive days with finishedAt ending today/backwards
  let streak = 0;
  let d = new Date();
  for(let i=0;i<365;i++){
    const k = fmtDate(d);
    const s = logs[k];
    if(s && s.finishedAt) streak++;
    else break;
    d.setDate(d.getDate()-1);
  }
  return streak;
}

function bestPRForExercise(logs, exerciseKey){
  // naive PR: best (weight*reps) single set across all sessions
  let best = {score:0, weight:0, reps:0, date:null, dayKey:null};
  for(const [dateKey, s] of Object.entries(logs)){
    if(!s?.work?.[exerciseKey]) continue;
    const ex = s.work[exerciseKey];
    for(const set of ex.sets || []){
      const w = parseFloat(set.w);
      const r = parseFloat(set.r);
      if(!isFinite(w) || !isFinite(r)) continue;
      const score = w*r;
      if(score > best.score){
        best = {score, weight:w, reps:r, date:dateKey, dayKey:s.dayKey};
      }
    }
  }
  return best.score ? best : null;
}

function bestPRForExerciseBefore(logs, exerciseKey, beforeDateKey){
  let best = {score:0, weight:0, reps:0, date:null, dayKey:null};
  for(const [dateKey, s] of Object.entries(logs)){
    if(dateKey >= beforeDateKey) continue;
    if(!s?.work?.[exerciseKey]) continue;
    const ex = s.work[exerciseKey];
    for(const set of ex.sets || []){
      const w = parseFloat(set.w);
      const r = parseFloat(set.r);
      if(!isFinite(w) || !isFinite(r)) continue;
      const score = w*r;
      if(score > best.score){
        best = {score, weight:w, reps:r, date:dateKey, dayKey:s.dayKey};
      }
    }
  }
  return best.score ? best : null;
}

function bestWeightForExerciseBefore(logs, exerciseKey, beforeDateKey){
  let best = 0;
  for(const [dateKey, s] of Object.entries(logs)){
    if(dateKey >= beforeDateKey) continue;
    if(!s?.work?.[exerciseKey]) continue;
    const ex = s.work[exerciseKey];
    for(const set of ex.sets || []){
      const w = parseFloat(set.w);
      if(!isFinite(w)) continue;
      if(w > best) best = w;
    }
  }
  return best || null;
}

function applyPRClasses(inputEl){
  if(!inputEl) return;
  const w = parseFloat(inputEl.value);
  const prev = parseFloat(inputEl.dataset.prevw);
  const best = parseFloat(inputEl.dataset.bestw);
  const isPR = isFinite(w) && isFinite(prev) && w > prev;
  const isBest = isFinite(w) && isFinite(best) && w > best;
  inputEl.classList.toggle("pr", !!isPR);
  inputEl.classList.toggle("best", !!isBest);
}

function renderTimerHud(){
  const t = getTimer();
  if(!t) return null;

  const left = t.paused ? t.left : Math.max(0, Math.ceil((t.end - Date.now())/1000));
  const pct = t.total ? (1 - (left / t.total)) * 100 : 0;

  const hud = el("div", {class:"timerhud", id:"timerhud"}, [
    el("div", {class:"top"}, [
      el("div", {style:"min-width:0"}, [
        el("div", {class:"tname"}, t.label || "Descanso"),
        el("div", {class:"smallmuted", style:"margin-top:2px"}, t.paused ? "Pausado" : "En progreso")
      ]),
      el("div", {class:"tleft", id:"timer_left"}, fmtMMSS(left))
    ]),
    el("div", {class:"bar"}, [ el("div", {id:"timer_bar", style:`width:${clamp(pct,0,100)}%`}, "") ]),
    el("div", {class:"rowbtn"}, [
      el("button", {class:"btn", id:"timer_pause_btn", onclick: pauseTimer}, t.paused ? "Reanudar" : "Pausar"),
      el("button", {class:"btn ghost", onclick: ()=>addTime(30)}, "+30s"),
      el("button", {class:"btn ghost", onclick: stopTimer}, "Stop"),
    ])
  ]);

  // ensure loop runs
  ensureTimerLoop();
  return hud;
}



let __lbResolving = false;

function openLightbox(mapKey, title, iconKey){
  // Open immediately with placeholder. Real photo resolves async.
  saveJSON("epica_v1_lightbox", { open:true, title: title || "Ejercicio", mapKey, icon: iconKey || null, url: null });
  render();
  // kick async resolve
  setTimeout(()=>{ resolveLightbox(); }, 30);
}
function closeLightbox(){
  saveJSON("epica_v1_lightbox", {open:false});
  render();
}

async function resolveLightbox(){
  const s = loadJSON("epica_v1_lightbox", {open:false});
  if(!s.open || s.url || __lbResolving) return;
  const settings = getSettings();
  if(!settings.useRealPhotos) return;
  __lbResolving = true;
  try{
    const url = await resolvePhotoURL(s.mapKey, s.title, s.icon);
    const s2 = loadJSON("epica_v1_lightbox", {open:false});
    if(!s2.open) return;
    saveJSON("epica_v1_lightbox", {...s2, url: url || null});
  }catch(e){
    // ignore
  }finally{
    __lbResolving = false;
    render();
  }
}

function renderLightbox(state){
  const s = loadJSON("epica_v1_lightbox", {open:false});
  const wrap = el("div", {class:"lightbox"+(s.open?" open":"")}, []);
  wrap.onclick = (e)=>{ if(e.target === wrap) closeLightbox(); };
  if(!s.open) return wrap;

  if(!s.url){
    setTimeout(()=>{ resolveLightbox(); }, 60);
  }

  const imgUrl = s.url || (ICONS[s.icon] || "");
  const panel = el("div", {class:"panel"}, []);
  panel.appendChild(el("div", {class:"head"}, [
    el("div", {class:"t"}, s.title || "Ejercicio"),
    el("button", {class:"btn small", onclick: closeLightbox}, "Cerrar")
  ]));
  panel.appendChild(el("div", {class:"body"}, [
    el("img", {src: imgUrl, alt: s.title || "Ejercicio", loading:"eager", onerror:(e)=>{ e.target.src = ICONS[s.icon] || ""; }}),
    el("div", {class:"smallmuted"}, s.url ? "Imágenes de referencia (Free Exercise DB)." : "Cargando imagen… (si no carga, tocá “Abrir en pestaña”)."),
    el("div", {class:"foot"}, [
      imgUrl ? el("a", {class:"btn small", href: imgUrl, target:"_blank", rel:"noopener"}, "Abrir en pestaña") : el("span", {}, ""),
    ])
  ]));
  wrap.appendChild(panel);
  return wrap;
}


function closeGoalsModal(){
  saveJSON("epica_v1_goalsModal", {open:false});
  render();
}
function renderGoalsModal(state){
  const s = loadJSON("epica_v1_goalsModal", {open:false});
  const wrap = el("div", {class:"lightbox"+(s.open?" open":""), onclick:(e)=>{ if(e.target===wrap) closeGoalsModal(); }}, []);
  if(!s.open) return wrap;

  const week = calcWeeklyStats(state.logs, new Date());
  const goal = state.settings.goalWorkoutsPerWeek;
  const ratio = goal ? clamp(week.done/goal, 0, 1.4) : 0;

  const panel = el("div", {class:"panel"}, []);
  panel.appendChild(el("div", {class:"head"}, [
    el("div", {class:"t"}, "Objetivos & control"),
    el("button", {class:"btn small", onclick: closeGoalsModal}, "Cerrar")
  ]));

  panel.appendChild(el("div", {class:"body"}, [
    el("div", {class:"smallmuted"}, "Semana actual"),
    el("div", {class:"bar", style:"height:10px"}, [el("div", {style:`width:${Math.round(ratio*100)}%`})]),
    el("div", {class:"kpi"}, [
      box("Entrenos (sem)", `${week.done}/${goal}`),
      box("Proteína", `${state.settings.proteinTargetG}g`),
      box("Pasos", `${state.settings.stepsTarget}`),
    ]),
    el("div", {class:"smallmuted"}, "Reglas rápidas"),
    el("ul", {class:"smallmuted", style:"margin:8px 0 0 18px"}, [
      el("li", {}, "Progresá: cuando completes el rango → subí el peso."),
      el("li", {}, "No al fallo en compuestos. Sí podés apretar aislados."),
      el("li", {}, "Core 2–3 veces: crunch polea + ab wheel."),
      el("li", {}, "8–10k pasos y proteína alta: pancita baja."),
    ]),
  ]));
  wrap.appendChild(panel);
  return wrap;
}

function renderTimerHUD(){
  const t = getTimer();
  const hud = el("div", {id:"timerhud", class:"timerhud", style: t ? "" : "display:none"}, []);
  if(!t) return hud;

  const left = t.paused ? t.left : Math.max(0, Math.ceil((t.end - Date.now())/1000));
  hud.appendChild(el("div", {class:"left"}, [
    el("div", {class:"label"}, t.label || "Descanso"),
    el("div", {class:"time", id:"timer_left"}, fmtMMSS(left)),
  ]));
  const actions = el("div", {class:"actions"}, [
    el("button", {class:"btn small", id:"timer_pause_btn", onclick: pauseTimer}, t.paused ? "Reanudar" : "Pausar"),
    el("button", {class:"btn small", onclick: ()=>addTime(30)}, "+30s"),
    el("button", {class:"btn small", onclick: stopTimer}, "Stop"),
  ]);
  hud.appendChild(actions);
  hud.appendChild(el("div", {class:"pbar"}, [el("div", {id:"timer_bar", style:"width:0%"})]));
  ensureTimerLoop();
  return hud;
}

function render(){
  const root = document.getElementById("app");
  root.innerHTML = "";
  const state = {
    settings: getSettings(),
    routine: getRoutine(),
    logs: getLogs(),
    body: getBody(),
    tab: (function(){
      const t = loadJSON("epica_v1_tab", "today");
      const map = {hoy:"today", hoy2:"today", calendario:"calendar", rutina:"routine", progreso:"progress", ajustes:"settings"};
      return map[t] || t || "today";
    })(),
    sheet: {open:false, forExercise:null}
  };

  const toastNode = el("div", {id:"toast", class:"toast"}, "");
  root.appendChild(toastNode);

  const container = el("div", {class:"container"}, []);
  root.appendChild(container);

  // Header
  const week = calcWeeklyStats(state.logs, new Date());
  const streak = calcStreak(state.logs);
  const pct = state.settings.goalWorkoutsPerWeek ? Math.round((week.done / state.settings.goalWorkoutsPerWeek)*100) : 0;
  const pctClamped = clamp(pct, 0, 140);

  container.appendChild(
    el("div", {class:"header"}, [
      el("div", {class:"brand"}, [
        el("div", {class:"logo"}, "E"),
        el("div", {class:"hgroup"}, [
          el("h1", {}, "Rutina Épica"),
          el("p", {}, "Recomposición • 4 días • 1h15 aprox"),
        ])
      ]),
      el("div", {class:"pills"}, [
        el("div", {class:"pill"}, [
          el("span", {class:"dot"}),
          el("span", {}, "Semana:"),
          el("strong", {}, `${week.done}/${state.settings.goalWorkoutsPerWeek}`),
        ]),
        el("div", {class:"pill"}, [
          el("span", {}, "Racha:"),
          el("strong", {}, `${streak}d`),
        ]),
        el("div", {class:"pill"}, [
          el("span", {}, "Progreso:"),
          el("strong", {}, `${pctClamped}%`),
        ]),
      ])
    ])
  );

  // Main content
  const grid = el("div", {class:"grid"}, []);
  container.appendChild(grid);

  const loginNeeded = !!supabaseClient() && CLOUD.status === "signed_out";
  if(loginNeeded){
    grid.appendChild(viewLogin());
  } else {
    const validTabs = new Set(["today","calendar","routine","progress","settings"]);
    if(!validTabs.has(state.tab)) state.tab = "today";

    if(state.tab === "today") grid.appendChild(viewToday(state));
    if(state.tab === "calendar") grid.appendChild(viewCalendar(state));
    if(state.tab === "routine") grid.appendChild(viewRoutine(state));
    if(state.tab === "progress") grid.appendChild(viewProgress(state));
    if(state.tab === "settings") grid.appendChild(viewSettings(state));
  }

  // Bottom tabs
  const tabs = el("div", {class:"tabs"}, [
    el("div", {class:"inner"}, [
      tabBtn("Hoy", "today", state),
      tabBtn("Calendario", "calendar", state),
      tabBtn("Rutina", "routine", state),
      tabBtn("Progreso", "progress", state),
      tabBtn("Ajustes", "settings", state),
    ])
  ]);
  root.appendChild(tabs);

  // Sheet (swap exercise)
  const sheet = renderSheet(state);
  root.appendChild(sheet);

  // Timer HUD
  root.appendChild(renderTimerHUD());

  // Lightbox
  root.appendChild(renderLightbox(state));

  // Goals modal
  root.appendChild(renderGoalsModal(state));
}


function tabBtn(label, key, state){
  const active = state.tab === key;
  return el("button", {
    class: "tab"+(active?" active":""),
    onclick: ()=>{ saveJSON("epica_v1_tab", key); render(); }
  }, label);
}


function viewCalendar(state){
  const {settings, routine, logs} = state;
  const todayKey = getTodayKey();
  const selKey = getSelectedDateKey();

  const curMonthKey = getCalendarMonthKey();
  const parts = curMonthKey.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]) - 1; // 0-index
  const first = new Date(year, month, 1);
  const daysInMonth = new Date(year, month+1, 0).getDate();
  const startDow = first.getDay(); // 0=Dom

  // Month stats
  let plannedCount = 0;
  let doneCount = 0;

  for(let d=1; d<=daysInMonth; d++){
    const dt = new Date(year, month, d);
    const k = fmtDate(dt);
    const planned = settings.schedule[dt.getDay()] || null;
    if(planned) plannedCount++;
    const s = logs[k];
    if(s && s.finishedAt) doneCount++;
  }

  const card = el("div", {class:"card"}, []);
  const title = el("div", {class:"cal-head"}, [
    el("div", {}, [
      el("h2", {}, "Calendario"),
      el("p", {}, `Mes: ${curMonthKey} • Hechos: ${doneCount}/${plannedCount || 0}`),
    ]),
    el("div", {class:"row"}, [
      el("button", {class:"btn small", onclick: ()=>{ 
        const prev = new Date(year, month-1, 1);
        setCalendarMonthKey(monthKey(prev));
        render();
ensureTimerLoop();
      }}, "◀"),
      el("button", {class:"btn small", onclick: ()=>{
        setCalendarMonthKey(monthKey(new Date()));
        render();
      }}, "Hoy"),
      el("button", {class:"btn small", onclick: ()=>{
        const next = new Date(year, month+1, 1);
        setCalendarMonthKey(monthKey(next));
        render();
      }}, "▶"),
    ])
  ]);
  card.appendChild(el("div", {class:"card-h"}, title));

  const body = el("div", {class:"card-b"}, []);

  const dowNames = ["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"];
  const grid = el("div", {class:"cal-grid"}, []);

  // DOW header
  for(const n of dowNames){
    grid.appendChild(el("div", {class:"cal-dow"}, n));
  }

  // Leading blanks
  for(let i=0; i<startDow; i++){
    grid.appendChild(el("div", {class:"cal-cell empty"}, ""));
  }

  // Days
  for(let d=1; d<=daysInMonth; d++){
    const dt = new Date(year, month, d);
    const k = fmtDate(dt);
    const planned = settings.schedule[dt.getDay()] || null;
    const session = logs[k] || null;

    const isToday = (k === todayKey);
    const isSelected = (k === selKey);

    const pct = session ? sessionProgress(session, routine) : 0;
    const ring = el("div", {class:"cal-ring"}, session && session.finishedAt ? "✓" : (pct? String(pct) : ""));
    if(session && session.finishedAt) ring.classList.add("done");
    else if(session && pct){
      ring.style.background = `conic-gradient(var(--good) 0 ${pct*3.6}deg, rgba(148,163,184,.18) ${pct*3.6}deg 360deg)`;
      ring.style.border = "1px solid rgba(148,163,184,.16)";
    } else {
      ring.style.border = "1px solid rgba(148,163,184,.14)";
      ring.style.background = "rgba(148,163,184,.06)";
      ring.style.color = "rgba(229,231,235,.85)";
    }

    const badge = planned ? el("div", {class:"cal-badge"}, planned) : el("div", {class:"cal-badge", style:"opacity:.35"}, "—");

    const cell = el("button", {class:"cal-cell", onclick: ()=>{
      setSelectedDateKey(k);
      saveJSON("epica_v1_tab", "today");
      render();
    }}, [
      el("div", {class:"row between", style:"width:100%"}, [
        el("div", {class:"cal-daynum"}, String(d)),
        ring
      ]),
      el("div", {class:"row between", style:"width:100%; align-items:flex-end"}, [
        badge,
        session && session.dayKey ? el("div", {class:"smallmuted", style:"font-size:11px"}, session.dayKey) : el("div", {})
      ])
    ]);

    if(isToday) cell.classList.add("today");
    if(isSelected) cell.classList.add("selected");
    if(planned) cell.classList.add("planned");
    if(session && session.finishedAt) cell.classList.add("done");

    grid.appendChild(cell);
  }

  const wrap = el('div',{class:'cal-wrap'}, [grid]);
  body.appendChild(wrap);
  body.appendChild(el("div", {class:"hr"},""));
  body.appendChild(el("div", {class:"smallmuted"},
    "Tip: tocá un día para cargar/editar ese entrenamiento (pasado o futuro)."));

  card.appendChild(body);
  return card;
}

function sessionProgress(session, routine){
  try{
    const day = routine.days[session.dayKey];
    if(!day) return 0;
    let total = 0;
    let done = 0;
    for(const exKey of day.exercises){
      const w = (session.work||{})[exKey];
      const sets = (w && w.sets) ? w.sets : [];
      for(const s of sets){
        total++;
        if(s && s.done) done++;
      }
    }
    if(!total) return 0;
    return Math.round((done/total)*100);
  } catch(e){
    return 0;
  }
}


function viewToday(state){
  const {settings, routine, logs} = state;

  const todayKey = getTodayKey();
  const selKey = getSelectedDateKey();
  const selDate = dateFromKey(selKey);
  const dow = selDate.getDay();
  const planned = settings.schedule[dow] || suggestDayKeyForDate(logs, selKey);
  const isToday = selKey === todayKey;

  const left = el("div", {class:"card"}, []);
  const right = el("div", {class:"card"}, []);

  // Create/Load session
  let session = logs[selKey] || null;
  if(!session && isToday){
    session = makeSession(planned, routine, logs, selKey);
    logs[selKey] = session;
    setLogs(logs);
  }

  left.appendChild(el("div", {class:"card-h"}, [
    el("div", {}, [
      el("h2", {}, isToday ? "Hoy" : "Día"),
      el("p", {}, session ? `Plan: ${session.dayKey} — ${routine.days[session.dayKey].focus}` : `Sugerido: ${planned} — ${routine.days[planned].focus} (creás el día cuando entrenás)`),
    ]),
    el("div", {class:"row"}, [
      el("span", {class:"badge"}, fmtDate(selDate)),
    ])
  ]));

  // If no planned: picker
  const pickerRow = el("div", {class:"row wrap"}, []);
  if(!session){
    pickerRow.appendChild(el("span", {class:"smallmuted"}, "Elegí un día:"));
    for(const dayKey of ["A1","B1","A2","B2"]){
      pickerRow.appendChild(el("button", {
        class:"btn small",
        onclick: ()=>{
          const logs2 = getLogs();
          logs2[selKey] = makeSession(dayKey, routine, logs2, selKey);
          setLogs(logs2);
          toast(`Listo: día es ${dayKey}`);
          render();
        }
      }, routine.days[dayKey].title.split(" — ")[0]));
    }
  } else {
    pickerRow.appendChild(el("span", {class:"smallmuted"}, "Cambiar por hoy:"));
    for(const dayKey of ["A1","B1","A2","B2"]){
      pickerRow.appendChild(el("button", {
        class:"btn small",
        onclick: ()=>{
          const logs2 = getLogs();
          logs2[selKey] = makeSession(dayKey, routine, logs2, selKey);
          setLogs(logs2);
          toast(`Cambiado: día es ${dayKey}`);
          render();
        }
      }, dayKey));
    }
  }
  left.appendChild(el("div", {class:"card-b"}, [pickerRow, el("div",{class:"hr"},"")] ));

  if(session){
    const day = routine.days[session.dayKey];
    left.querySelector(".card-b").appendChild(el("div", {class:"row between"}, [
      el("div", {}, [
        el("div", {class:"mono", style:"font-weight:800"}, day.title),
        el("div", {class:"smallmuted"}, day.focus),
      ]),
      el("div", {class:"row"}, [
        session.finishedAt
          ? el("span", {class:"tag green"}, "✅ Finalizado")
          : el("span", {class:"tag red"}, "⏱ En progreso"),
      ])
    ]));

    left.querySelector(".card-b").appendChild(el("div", {class:"hr"},""));

    // Exercises list
    for(const exKey of day.exercises){
      const exDef = routine.exercises[exKey];
      const exState = session.work[exKey];
      left.querySelector(".card-b").appendChild(renderExerciseCard(state, session, exKey, exDef, exState));
    }

    // Notes + finish
    const note = el("textarea", {
      class:"input",
      rows:"2",
      placeholder:"Notas (opcional): cómo te sentiste, técnica, etc.",
      oninput:(e)=>{
        const logs2 = getLogs();
        logs2[selKey].notes = e.target.value;
        setLogs(logs2);
      }
    }, "");
    note.value = session.notes || "";

    const finishBtn = el("button", {
      class:"btn primary",
      onclick: ()=>{
        const logs2 = getLogs();
        const s = logs2[selKey];
        if(!s) return;
        if(s.finishedAt){
          // undo finish
          s.finishedAt = null;
          toast("Marcado como en progreso.");
        }else{
          s.finishedAt = nowTs();
          toast("✅ Entreno guardado. Bien ahí.");
        }
        setLogs(logs2);
        render();
      }
    }, session.finishedAt ? "Marcar como NO finalizado" : "Finalizar y guardar");

    left.querySelector(".card-b").appendChild(el("div", {class:"hr"},""));
    left.querySelector(".card-b").appendChild(note);
    left.querySelector(".card-b").appendChild(el("div", {class:"row between", style:"margin-top:10px"}, [
      el("div", {class:"smallmuted"}, "Tip: compuestos RIR 1–2 • aislados podés apretar la última serie."),
      finishBtn
    ]));
  }

  // Right card: quick dashboard
  right.appendChild(el("div", {class:"card-h"}, [
    el("div", {}, [
      el("h2", {}, "Objetivos & control"),
      el("p", {}, "Lo que te da recomposición “sí o sí” es consistencia + progresión."),
    ]),
    el("div", {class:"row"}, [
      el("span", {class:"badge"}, "Épico"),
    ])
  ]));

  const week = calcWeeklyStats(logs, new Date());
  const goal = settings.goalWorkoutsPerWeek;
  const ratio = goal ? clamp(week.done/goal, 0, 1.4) : 0;
  const bar = el("div", {class:"bar"}, [el("div", {style:`width:${Math.round(ratio*100)}%`})]);

  const kpi = el("div", {class:"kpi"}, [
    box("Entrenos (sem)", `${week.done}/${goal}`),
    box("Proteína", `${settings.proteinTargetG}g`),
    box("Pasos", `${settings.stepsTarget}`),
  ]);

  right.appendChild(el("div", {class:"card-b"}, [
    el("div", {class:"smallmuted"}, "Semana actual"),
    bar,
    el("div", {class:"hr"},""),
    kpi,
    el("div", {class:"hr"},""),
    el("div", {class:"smallmuted"}, "Reglas rápidas"),
    el("ul", {class:"smallmuted", style:"margin:8px 0 0 18px"}, [
      el("li", {}, "Progresá: cuando completes el rango → subí el peso."),
      el("li", {}, "No al fallo en compuestos. Sí podés apretar aislados."),
      el("li", {}, "Core 2–3 veces: crunch polea + ab wheel."),
      el("li", {}, "8–10k pasos y proteína alta: pancita baja."),
    ])
  ]));

  const showGoalsDock = window.matchMedia("(min-width: 860px)").matches;
  const wrap = el("div", {class:"today-wrap"}, showGoalsDock ? [left, right] : [left]);
  if(!showGoalsDock){
    // add quick button to see goals/stats
    left.querySelector('.card-h')?.appendChild(
      el('button',{class:'btn small', style:'margin-left:auto', onclick:()=>{ saveJSON('epica_v1_goalsModal', {open:true}); render(); }}, 'Objetivos')
    );
  } else {
    right.classList.add('goals-dock');
  }
  return wrap;
}


function box(t,v){
  return el("div", {class:"box"}, [
    el("div", {class:"t"}, t),
    el("div", {class:"v"}, v),
  ]);
}

function renderExerciseCard(state, session, exKey, exDef, exState){
  const selKey = getSelectedDateKey();
  const todayKey = getTodayKey();
  const completedSets = (exState.sets||[]).filter(s=>s.done).length;
  const totalSets = exState.sets?.length || 0;

  const card = el("div", {class:"exercise"}, []);
  const header = el("div", {class:"eh"}, []);
  const displayName = exState.activeFromAlt ? `${exState.activeFromAlt}` : exDef.name;
  const mapKey = exState.activeFromAlt ? `${exKey}|${normStr(exState.activeFromAlt).slice(0,40)}` : exKey;
  const thumb = el("div", {class:"thumb"}, [thumbImg(state, mapKey, (exState.activeIcon || exDef.icon), displayName)]);
  thumb.style.cursor = "pointer";
  thumb.onclick = ()=> openLightbox(mapKey, displayName, (exState.activeIcon || exDef.icon));
  const meta = el("div", {class:"meta"}, [
    el("p", {class:"name"}, displayName),
    el("p", {class:"sub"}, `${exDef.sets}× ${exDef.reps} • RIR ${exDef.rir} • Desc: ${exDef.rest}`),
    el("div", {class:"tagrow"}, [
      el("span", {class:"tag"}, `${completedSets}/${totalSets} sets`),
      el("span", {class:"tag"}, exDef.reps.includes("s") ? "Core" : "Fuerza/Hypertrofia"),
    ])
  ]);

  const actions = el("div", {class:"actions"}, [
    el("button", {class:"btn small", onclick: ()=> openSwapSheet(exKey) }, "Cambiar"),
    el("button", {class:"btn small", onclick: ()=>{
      // quick rest timer
      const s = getSettings();
      if(!s.showRestTimer){ toast("Timer desactivado en Ajustes."); return; }
      const sec = parseRest(exDef.rest);
      if(!sec){ toast("Descanso: "+exDef.rest); return; }
      startRestTimer(sec, exState.activeName || exDef.name);
    }}, "Timer"),
  ]);

  header.appendChild(thumb);
  header.appendChild(meta);
  header.appendChild(actions);
  card.appendChild(header);

  const body = el("div", {class:"eb"}, []);
  body.appendChild(el("div", {class:"smallmuted"}, exDef.cues));

  // sets table
  const table = el("table", {class:"table", style:"margin-top:10px"}, [
    el("thead", {}, el("tr", {}, [
      el("th", {}, "Set"),
      el("th", {}, "Kg"),
      el("th", {}, "Reps"),
      el("th", {}, "✓"),
    ])),
    el("tbody", {}, [])
  ]);
  const tbody = table.querySelector("tbody");

  exState.sets.forEach((set, idx)=>{
    const tr = el("tr", {"data-set-i": i}, [
      el("td", {}, String(idx+1)),
      el("td", {}, el("input", {
        class:"input", inputmode:"decimal", placeholder:"—",
        value: set.w ?? "",
        oninput:(e)=>{
          const logs2 = getLogs();
          logs2[selKey].work[exKey].sets[idx].w = e.target.value;
          // auto-clonar a la próxima serie si está vacía
          const setsArr = logs2[selKey].work[exKey].sets;
          if(idx+1 < setsArr.length){
            const nxt = setsArr[idx+1];
            if((nxt.w ?? "") === "") nxt.w = e.target.value;
          }
          setLogs(logs2);
        }
      })),
      el("td", {}, el("input", {
        class:"input", inputmode:"numeric", placeholder:"—",
        value: set.r ?? "",
        oninput:(e)=>{
          const logs2 = getLogs();
          logs2[selKey].work[exKey].sets[idx].r = e.target.value;
          // auto-clonar a la próxima serie si está vacía
          const setsArr = logs2[selKey].work[exKey].sets;
          if(idx+1 < setsArr.length){
            const nxt = setsArr[idx+1];
            if((nxt.r ?? "") === "") nxt.r = e.target.value;
          }
          setLogs(logs2);
        }
      })),
      el("td", {}, el("input", {
        type:"checkbox", class:"checkbox",
        checked: set.done ? true : false,
        onchange:(e)=>{
          const logs2 = getLogs();
          logs2[selKey].work[exKey].sets[idx].done = !!e.target.checked;
          setLogs(logs2);
          render(); // refresh set count
        }
      }))
    ]);
    tbody.appendChild(tr);
  });

  body.appendChild(el('div',{class:'table-wrap'},[table]));

  // note + PR
  const pr = bestPRForExercise(state.logs, exKey);
  const prText = pr ? `PR set: ${pr.weight}kg × ${pr.reps} (${pr.dayKey}, ${pr.date})` : "PR set: — (empezá a cargar datos)";
  const note = el("input", {
    class:"input",
    placeholder:"Nota de ejercicio (opcional)",
    value: exState.note || "",
    oninput:(e)=>{
      const logs2 = getLogs();
      logs2[selKey].work[exKey].note = e.target.value;
      setLogs(logs2);
    }
  });

  body.appendChild(el("div", {class:"hr"},""));
  body.appendChild(el("div", {class:"row between"}, [
    el("div", {class:"smallmuted"}, prText),
    el("span", {class:"badge"}, exKey),
  ]));
  body.appendChild(el("div", {style:"margin-top:10px"}, [note]));

  card.appendChild(body);
  return card;
}

function parseRest(restStr){
  // returns seconds if can parse like "60 s", "2 min", "2–3 min"
  const s = restStr.toLowerCase();
  // take first number
  const m = s.match(/(\d+)(?:[–-]\d+)?\s*(min|s)/);
  if(!m) return null;
  const n = parseInt(m[1],10);
  const unit = m[2];
  return unit==="min" ? n*60 : n;
}

let __timerLoop = null;

function fmtMMSS(totalSec){
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s/60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2,"0")}`;
}

function beep(){
  try{
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.value = 880;
    g.gain.value = 0.06;
    o.connect(g); g.connect(ctx.destination);
    o.start();
    setTimeout(()=>{ o.stop(); ctx.close(); }, 180);
  }catch(e){}
}

function getTimer(){
  return loadJSON("epica_v1_timer", null);
}
function setTimer(t){
  saveJSON("epica_v1_timer", t);
}

function ensureTimerLoop(){
  if(__timerLoop) return;
  __timerLoop = setInterval(()=>{
    const t = getTimer();
    const hud = document.getElementById("timerhud");
    if(!t || !hud) return;

    const left = t.paused ? t.left : Math.max(0, Math.ceil((t.end - Date.now())/1000));

    const leftEl = document.getElementById("timer_left");
    if(leftEl) leftEl.textContent = fmtMMSS(left);

    const bar = document.getElementById("timer_bar");
    if(bar){
      const pct = t.total ? (1 - (left / t.total)) * 100 : 0;
      bar.style.width = `${clamp(pct, 0, 100)}%`;
    }

    // Update button labels when paused/resumed without full render
    const pbtn = document.getElementById("timer_pause_btn");
    if(pbtn) pbtn.textContent = t.paused ? "Reanudar" : "Pausar";

    if(!t.paused && left<=0){
      setTimer(null);
      toast("✅ Descanso listo. Dale.");
      if(navigator.vibrate) navigator.vibrate([120,80,160]);
      beep();
      render();
    }
  }, 250);
}

function startRestTimer(sec, label){
  const t = { total: sec, end: Date.now() + sec*1000, paused:false, left: sec, label: label || "Descanso" };
  setTimer(t);
  ensureTimerLoop();
  toast(`⏱ Timer iniciado: ${fmtMMSS(sec)}`);
  render();
}

function pauseTimer(){
  const t = getTimer();
  if(!t) return;
  if(t.paused){
    // resume
    t.paused = false;
    t.end = Date.now() + (t.left*1000);
    setTimer(t);
    toast("⏱ Reanudado");
  }else{
    // pause
    t.left = Math.max(0, Math.ceil((t.end - Date.now())/1000));
    t.paused = true;
    setTimer(t);
    toast("⏸ Pausado");
  }
  render();
}

function addTime(sec){
  const t = getTimer();
  if(!t) return;
  if(t.paused){
    t.left = Math.max(0, t.left + sec);
  }else{
    t.end = t.end + sec*1000;
  }
  t.total = Math.max(t.total, (t.paused ? t.left : Math.ceil((t.end - Date.now())/1000)));
  setTimer(t);
  render();
}

function stopTimer(){
  setTimer(null);
  toast("Timer detenido.");
  render();
}

function openSwapSheet(exKey){
  saveJSON("epica_v1_sheet", {open:true, exKey});
  render();
}
function closeSwapSheet(){
  saveJSON("epica_v1_sheet", {open:false, exKey:null});
  render();
}

function renderSheet(state){
  const s = loadJSON("epica_v1_sheet", {open:false, exKey:null});
  const settings = state.settings;
  const routine = state.routine;
  const logs = state.logs;
  const selKey = getSelectedDateKey();
  const session = logs[selKey];
  const exKey = s.exKey;

  const sheet = el("div", {class:"sheet"+(s.open?" open":"")}, []);
  sheet.appendChild(el("div", {class:"grab"}, ""));

  if(!s.open || !session || !exKey){
    sheet.appendChild(el("div", {class:"smallmuted"}, "—"));
    return sheet;
  }

  const exDef = routine.exercises[exKey];
  const exState = session.work[exKey];

  sheet.appendChild(el("h3", {}, "Cambiar ejercicio (si el gym está lleno)"));
  sheet.appendChild(el("p", {}, "Elegí una alternativa. Se guarda para HOY (podés revertir cuando quieras)."));

  const list = el("div", {}, []);

  // Principal
  list.appendChild(el("button", {
    class:"btn",
    style:"width:100%; justify-content:space-between; padding:12px;",
    onclick: ()=>{
      const logs2 = getLogs();
      const s2 = logs2[selKey];
      s2.work[exKey].activeFromAlt = null;
      s2.work[exKey].activeName = exDef.name;
      s2.work[exKey].activeIcon = exDef.icon;
      setLogs(logs2);
      toast("Volviste al ejercicio principal.");
      closeSwapSheet();
    }
  }, [
    el("div", {class:"row", style:"gap:10px; align-items:center; min-width:0"}, [
      (()=>{ const t=el("div",{class:"thumb"},[thumbImg(state, exKey, exDef.icon, exDef.name)]); t.style.cursor="pointer"; t.onclick=(e)=>{e.stopPropagation(); openLightbox(exKey, exDef.name, exDef.icon);}; return t; })(),
      el("div", {style:"min-width:0"}, [
        el("div", {style:"font-weight:900"}, "✅ Principal"),
        el("div", {class:"smallmuted", style:"white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:68vw"}, exDef.name),
      ])
    ]),
    el("span", {class:"smallmuted"}, " ")
  ]));
  list.appendChild(el("div", {class:"hr"},""));

  exDef.alternatives.forEach((alt, i)=>{
    const mapKey = `${exKey}|${normStr(alt.name).slice(0,40)}`;
    list.appendChild(el("button", {
      class:"btn",
      style:"width:100%; justify-content:space-between; margin-bottom:8px; padding:12px;",
      onclick: ()=>{
        const logs2 = getLogs();
        const s2 = logs2[selKey];
        s2.work[exKey].activeFromAlt = alt.name;
        s2.work[exKey].activeName = alt.name;
        s2.work[exKey].activeIcon = exDef.icon;
        setLogs(logs2);
        toast(`Listo: ${alt.name}`);
        closeSwapSheet();
      }
    }, [
      el("div", {class:"row", style:"gap:10px; align-items:center; min-width:0"}, [
        (()=>{ const t=el("div",{class:"thumb"},[thumbImg(state, mapKey, exDef.icon, alt.name)]); t.style.cursor="pointer"; t.onclick=(e)=>{e.stopPropagation(); openLightbox(mapKey, alt.name, exDef.icon);}; return t; })(),
        el("div", {style:"min-width:0"}, [
          el("div", {style:"font-weight:900; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:58vw"}, alt.name),
          el("div", {class:"smallmuted", style:"white-space:nowrap; overflow:hidden; text-overflow:ellipsis; max-width:58vw"}, alt.note || ""),
        ])
      ]),
      el("span", {class:"smallmuted"}, " ")
    ]));
  });

  sheet.appendChild(list);
  sheet.appendChild(el("div", {class:"hr"},""));
  sheet.appendChild(el("div", {class:"row between"}, [
    el("button", {class:"btn ghost", onclick: closeSwapSheet}, "Cerrar"),
    el("span", {class:"smallmuted"}, "Tip: mantené mismo rango de reps y RIR."),
  ]));

  return sheet;
}

function viewRoutine(state){
  const {routine} = state;

  const card = el("div", {class:"card"}, []);
  card.appendChild(el("div", {class:"card-h"}, [
    el("div", {}, [
      el("h2", {}, "Rutina (A1/B1/A2/B2)"),
      el("p", {}, "Fuerza + volumen. Frecuencia 2. Reemplazos incluidos en cada ejercicio."),
    ]),
    el("div", {class:"row"}, [
      el("span", {class:"badge"}, `v${routine.meta.version}`),
    ])
  ]));

  const body = el("div", {class:"card-b"}, []);

  for(const dayKey of ["A1","B1","A2","B2"]){
    const day = routine.days[dayKey];

    const section = el("div", {class:"rday"}, []);
    section.appendChild(el("div", {class:"rday-h"}, [
      el("div", {class:"left"}, [
        el("div", {class:"thumb"}, el("div", {style:"font-weight:900"}, dayKey)),
        el("div", {style:"min-width:0"}, [
          el("p", {class:"title"}, day.title),
          el("p", {class:"focus"}, day.focus),
        ])
      ]),
      el("span", {class:"tag"}, `${day.exercises.length} ejercicios`)
    ]));

    // Exercise list (with photos)
    for(const exKey of day.exercises){
      const ex = routine.exercises[exKey];
      const row = el("div", {class:"rrow"}, [
        (()=>{ const t=el("div",{class:"thumb"},[thumbImg(state, exKey, ex.icon, ex.name)]); t.style.cursor="pointer"; t.onclick=()=>openLightbox(exKey, ex.name, ex.icon); return t; })(),
        el("div", {class:"rmeta"}, [
          el("div", {class:"n"}, ex.name),
          el("div", {class:"s"}, `${ex.sets}×${ex.reps} • RIR ${ex.rir} • Desc ${ex.rest}`),
          (ex.alternatives && ex.alternatives.length) ? el("div", {class:"ralts"}, ex.alternatives.map(a=>{
            const mapKey = `${exKey}|${normStr(a.name).slice(0,40)}`;
            return el("div", {class:"ralt"}, [
              (()=>{ const t=el("div",{class:"thumb"},[thumbImg(state, mapKey, ex.icon, a.name)]); t.style.cursor="pointer"; t.onclick=(e)=>{e.stopPropagation(); openLightbox(mapKey, a.name, ex.icon);}; return t; })(),
              el("div", {class:"txt", title: a.note ? `${a.name} — ${a.note}` : a.name}, a.name),
            ]);
          })) : el("div", {}, "")
        ])
      ]);
      section.appendChild(row);
    }

    body.appendChild(el("div", {class:"exercise"}, [
      el("div", {class:"eb"}, [section])
    ]));
  }

  // Quick guide for RIR/fallo
  body.appendChild(el("div", {class:"card", style:"margin-top:12px"}, [
    el("div", {class:"card-h"}, [
      el("div", {}, [el("h2", {}, "Guía rápida (RIR/Fallo/Isometría)"), el("p", {}, "Usá esto para conseguir resultados sin morir en el gym.")])
    ]),
    el("div", {class:"card-b"}, [
      el("ul", {class:"smallmuted", style:"margin:0 0 0 18px"}, [
        el("li", {}, "RIR 2: podrías hacer 2 reps más. Ideal para la mayoría."),
        el("li", {}, "RIR 1: muy buen estímulo. Compósitos también."),
        el("li", {}, "RIR 0 (fallo): solo en el último set de aislados si querés."),
        el("li", {}, "Isometría: pausas cortas (1s) en puntos difíciles. No exageres."),
      ])
    ])
  ]));

  card.appendChild(body);
  return card;
}

function viewProgress(state){
  const {logs, settings, body} = state;

  const left = el("div", {class:"card"}, []);
  left.appendChild(el("div", {class:"card-h"}, [
    el("div", {}, [
      el("h2", {}, "Progreso"),
      el("p", {}, "Cumplimiento semanal + métricas simples (las que importan)."),
    ]),
    el("div", {class:"row"}, [
      el("span", {class:"badge"}, "📈"),
    ])
  ]));

  const week = calcWeeklyStats(logs, new Date());
  const goal = settings.goalWorkoutsPerWeek;
  const pct = goal ? Math.round((week.done/goal)*100) : 0;
  const bar = el("div", {class:"bar"}, [el("div", {style:`width:${clamp(pct,0,140)}%`})]);

  const streak = calcStreak(logs);
  const totalDone = Object.values(logs).filter(s=>s?.finishedAt).length;

  const kpi = el("div", {class:"kpi"}, [
    box("Semana", `${week.done}/${goal}`),
    box("Racha", `${streak} días`),
    box("Total", `${totalDone} sesiones`),
  ]);

  // Last sessions list
  const entries = Object.entries(logs)
    .filter(([k,s])=>s?.finishedAt)
    .sort((a,b)=> (b[0] < a[0] ? -1 : 1))
    .slice(0, 8);

  const table = el("table", {class:"table", style:"margin-top:10px"}, [
    el("thead", {}, el("tr", {}, [
      el("th", {}, "Fecha"),
      el("th", {}, "Día"),
      el("th", {}, "Estado"),
    ])),
    el("tbody", {}, entries.map(([k,s])=>{
      const day = s.dayKey;
      return el("tr", {}, [
        el("td", {}, k),
        el("td", {}, day),
        el("td", {}, "✅"),
      ]);
    }))
  ]);

  left.appendChild(el("div", {class:"card-b"}, [
    el("div", {class:"smallmuted"}, "Cumplimiento semanal"),
    bar,
    el("div", {style:"margin-top:10px"}, [kpi]),
    el("div", {class:"hr"},""),
    el("div", {class:"smallmuted"}, "Últimas sesiones"),
    table
  ]));

  const right = el("div", {class:"card"}, []);
  right.appendChild(el("div", {class:"card-h"}, [
    el("div", {}, [
      el("h2", {}, "Medidas (opcional pero épico)"),
      el("p", {}, "Pancita baja más rápido si medís cintura 1 vez/semana."),
    ]),
    el("div", {class:"row"}, [el("span", {class:"badge"}, "📏")])
  ]));

  const bodyWrap = el("div", {class:"card-b"}, []);
  const last = body.entries?.slice(-1)[0] || null;

  const wIn = el("input", {class:"input", inputmode:"decimal", placeholder:"Peso (kg)", value:""});
  const cIn = el("input", {class:"input", inputmode:"decimal", placeholder:"Cintura (cm)", value:""});
  const nIn = el("input", {class:"input", placeholder:"Nota (opcional)", value:""});

  bodyWrap.appendChild(el("div", {class:"row wrap"}, [
    el("div", {style:"flex:1; min-width:140px"}, [wIn]),
    el("div", {style:"flex:1; min-width:140px"}, [cIn]),
  ]));
  bodyWrap.appendChild(el("div", {style:"margin-top:10px"}, [nIn]));
  bodyWrap.appendChild(el("div", {class:"row between", style:"margin-top:10px"}, [
    el("div", {class:"smallmuted"}, last ? `Último: ${last.date} • ${last.weightKg||"—"}kg • ${last.waistCm||"—"}cm` : "Sin datos todavía."),
    el("button", {class:"btn primary", onclick: ()=>{
      const b = getBody();
      b.entries = b.entries || [];
      b.entries.push({
        date: getTodayKey(),
        weightKg: wIn.value ? parseFloat(wIn.value) : null,
        waistCm: cIn.value ? parseFloat(cIn.value) : null,
        notes: nIn.value || ""
      });
      setBody(b);
      toast("Guardado ✅");
      render();
    }}, "Guardar")
  ]));

  // Simple trend list
  const recent = (body.entries||[]).slice(-8).reverse();
  const trendTable = el("table", {class:"table", style:"margin-top:10px"}, [
    el("thead", {}, el("tr", {}, [
      el("th", {}, "Fecha"),
      el("th", {}, "Kg"),
      el("th", {}, "Cm"),
    ])),
    el("tbody", {}, recent.map(e=> el("tr", {}, [
      el("td", {}, e.date),
      el("td", {}, e.weightKg==null?"—":String(e.weightKg)),
      el("td", {}, e.waistCm==null?"—":String(e.waistCm)),
    ])))
  ]);

  bodyWrap.appendChild(el("div", {class:"hr"},""));
  bodyWrap.appendChild(el("div", {class:"smallmuted"}, "Historial reciente"));
  bodyWrap.appendChild(trendTable);

  right.appendChild(bodyWrap);

  const showGoalsDock = window.matchMedia("(min-width: 860px)").matches;
  const wrap = el("div", {class:"today-wrap"}, showGoalsDock ? [left, right] : [left]);
  if(!showGoalsDock){
    // add quick button to see goals/stats
    left.querySelector('.card-h')?.appendChild(
      el('button',{class:'btn small', style:'margin-left:auto', onclick:()=>{ saveJSON('epica_v1_goalsModal', {open:true}); render(); }}, 'Objetivos')
    );
  } else {
    right.classList.add('goals-dock');
  }
  return wrap;
}


function viewSettings(state){
  const {settings} = state;

  const card = el("div", {class:"card"}, []);
  card.appendChild(el("div", {class:"card-h"}, [
    el("div", {}, [
      el("h2", {}, "Ajustes"),
      el("p", {}, "Todo queda guardado en tu celu (local). Si querés login/sync, después lo conectamos a una base."),
    ]),
    el("div", {class:"row"}, [el("span", {class:"badge"}, "⚙️")])
  ]));

  const body = el("div", {class:"card-b"}, []);

  // Goals
  const goal = el("input", {class:"input", inputmode:"numeric", value:String(settings.goalWorkoutsPerWeek)});
  const prot = el("input", {class:"input", inputmode:"numeric", value:String(settings.proteinTargetG)});
  const steps = el("input", {class:"input", inputmode:"numeric", value:String(settings.stepsTarget)});

  body.appendChild(el("div", {class:"smallmuted"}, "Objetivos"));
  body.appendChild(el("div", {class:"row wrap", style:"margin-top:8px"}, [
    el("div", {style:"flex:1; min-width:160px"}, [el("div",{class:"smallmuted"},"Entrenos/sem"), goal]),
    el("div", {style:"flex:1; min-width:160px"}, [el("div",{class:"smallmuted"},"Proteína (g)"), prot]),
    el("div", {style:"flex:1; min-width:160px"}, [el("div",{class:"smallmuted"},"Pasos/día"), steps]),
  ]));


  // Fotos reales toggle
  body.appendChild(el("div", {class:"row between", style:"margin:12px 0 4px"}, [
    el("div", {}, [
      el("div", {style:"font-weight:800"}, "Fotos reales"),
      el("div", {class:"smallmuted"}, "Carga imágenes reales (requiere internet). Si no carga, vuelve a iconos.")
    ]),
    el("label", {class:"switch"}, [
      el("input", {type:"checkbox", checked: !!settings.useRealPhotos, onchange:(e)=>{
        settings.useRealPhotos = !!e.target.checked;
        saveSettings(settings);
        toast(settings.useRealPhotos ? "Fotos reales activadas" : "Fotos reales desactivadas");
        render();
      }}),
      el("span", {class:"slider"})
    ])
  ]));


  // Schedule picker
  body.appendChild(el("div", {class:"hr"},""));
  body.appendChild(el("div", {class:"smallmuted"}, "Agenda semanal (qué día toca A1/B1/A2/B2)"));

  const dowNames = ["Dom","Lun","Mar","Mié","Jue","Vie","Sáb"];
  const schedWrap = el("div", {style:"display:grid; gap:10px; margin-top:10px"}, []);

  for(let dow=0; dow<=6; dow++){
    const sel = el("select", {class:"input"}, [
      el("option", {value:""}, "—"),
      el("option", {value:"A1"}, "A1"),
      el("option", {value:"B1"}, "B1"),
      el("option", {value:"A2"}, "A2"),
      el("option", {value:"B2"}, "B2"),
    ]);
    sel.value = settings.schedule[dow] || "";
    sel.addEventListener("change", ()=>{
      const s2 = getSettings();
      s2.schedule = {...s2.schedule};
      if(sel.value) s2.schedule[dow] = sel.value;
      else delete s2.schedule[dow];
      setSettings(s2);
      toast("Agenda actualizada.");
      render();
    });

    schedWrap.appendChild(el("div", {class:"row between"}, [
      el("div", {class:"mono", style:"font-weight:800"}, dowNames[dow]),
      el("div", {style:"width:140px"}, [sel])
    ]));
  }
  body.appendChild(schedWrap);

  // Rest timer toggle
  body.appendChild(el("div", {class:"hr"},""));
  const toggle = el("input", {type:"checkbox", class:"checkbox"});
  toggle.checked = !!settings.showRestTimer;
  toggle.addEventListener("change", ()=>{
    const s2 = getSettings();
    s2.showRestTimer = !!toggle.checked;
    setSettings(s2);
    toast("Guardado.");
  });

  body.appendChild(el("div", {class:"row between"}, [
    el("div", {}, [
      el("div", {style:"font-weight:800"}, "Timer de descansos"),
      el("div", {class:"smallmuted"}, "Botón “Timer” en cada ejercicio.")
    ]),
    toggle
  ]));

  // Cloud
  body.appendChild(el("div", {class:"hr"},""));
  body.appendChild(el("div", {class:"row between"}, [
    el("div", {class:"stack"}, [
      el("div", {style:"font-weight:800"}, "Nube (sync)"),
      el("div", {class:"smallmuted"}, "Guarda todo en Supabase para que no se pierda si cambiás de celu/PC."),
    ]),
    cloudPill(),
  ]));
  body.appendChild(el("div", {class:"row wrap", style:"margin-top:10px"}, [
    el("button", {class:"btn", onclick: async()=>{ await cloudPull(); toast("Listo."); }}, "Forzar sync"),
    el("button", {class:"btn ghost", onclick: async()=>{ await authSignOut(); }}, "Cerrar sesión"),
  ]));


  // Data tools
  body.appendChild(el("div", {class:"hr"},""));
  body.appendChild(el("div", {class:"row wrap"}, [
    el("button", {class:"btn", onclick: ()=>{
      const data = {
        settings: getSettings(),
        routine: getRoutine(),
        logs: getLogs(),
        body: getBody(),
        exportedAt: new Date().toISOString()
      };
      const blob = new Blob([JSON.stringify(data,null,2)], {type:"application/json"});
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `rutina-epica-backup-${getTodayKey()}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      toast("Backup descargado.");
    }}, "Exportar backup"),
    el("button", {class:"btn", onclick: ()=>{
      if(!confirm("Esto borra TODO (sesiones y medidas) del dispositivo. ¿Seguro?")) return;
      localStorage.removeItem(LS.logs);
      localStorage.removeItem(LS.body);
      toast("Borrado.");
      render();
    }}, "Borrar sesiones"),
  ]));

  card.appendChild(body);
  return card;
}

function viewLogin(){
  const draft = loadJSON("epica_v1_loginDraft", {u:"", p:""});
  const uIn = el("input", {class:"input", placeholder:"Usuario (ej: valen)", value:draft.u || "", oninput:(e)=>{ draft.u = e.target.value; saveJSON("epica_v1_loginDraft", draft); }});
  const pIn = el("input", {class:"input", type:"password", placeholder:"Contraseña", value:draft.p || "", oninput:(e)=>{ draft.p = e.target.value; saveJSON("epica_v1_loginDraft", draft); }});

  const note = el("div", {class:"smallmuted"}, [
    "Esto es solo para vos. Internamente se guarda como ",
    el("strong", {}, "usuario@"+USERNAME_EMAIL_DOMAIN),
    " (no necesitás mail real).",
    el("br", {}, ""),
    "Si en Supabase tenés confirmación de email activada, desactivala (Auth → Providers → Email → Confirm email OFF) para que entre directo."
  ]);

  const err = CLOUD.status==="error" && CLOUD.lastErr ? el("div", {class:"smallmuted", style:"color: rgba(248,113,113,.95); margin-top:10px"}, "Error: "+CLOUD.lastErr) : null;

  return el("div", {class:"card login-card"}, [
    el("div", {class:"h1"}, "Login (nube)"),
    el("div", {class:"smallmuted"}, "Sin esto igual podés usar la app offline, pero no se sincroniza entre dispositivos."),
    el("div", {class:"stack", style:"margin-top:12px"}, [
      el("div", {class:"row"}, [ el("div", {style:"flex:1"}, uIn), el("div", {style:"flex:1"}, pIn) ]),
      el("div", {class:"row"}, [
        el("button", {class:"btn", onclick:()=>authSignIn(draft.u, draft.p)}, "Entrar"),
        el("button", {class:"btn ghost", onclick:()=>authSignUp(draft.u, draft.p)}, "Crear cuenta"),
        el("button", {class:"btn ghost", onclick:()=>{ cloudSetStatus("offline"); toast("Modo offline."); render(); }}, "Seguir offline"),
      ]),
      note,
      err
    ])
  ]);
}


// Boot
(async function(){
  appStateInit();

  // Cloud boot
  const client = supabaseClient();
  if(client){
    try{
      const { data:{ session }, error } = await client.auth.getSession();
      if(error) throw error;
      if(session?.user){
        CLOUD.user = session.user;
        cloudSetStatus("syncing");
        await cloudPull();
      } else {
        cloudSetStatus("signed_out");
      }
      client.auth.onAuthStateChange(async (_evt, session2)=>{
        if(session2?.user){
          CLOUD.user = session2.user;
          cloudSetStatus("syncing");
          await cloudPull();
          render();
        } else {
          CLOUD.user = null;
          cloudSetStatus("signed_out");
          render();
        }
      });
    } catch(e){
      cloudSetStatus("error", e);
    }
  } else {
    cloudSetStatus("offline");
  }

  render();

  // Close sheet on background click (simple)
  document.addEventListener("click", (e)=>{
    const sheetState = loadJSON("epica_v1_sheet", {open:false, exKey:null});
    if(!sheetState.open) return;
    const sheet = document.querySelector(".sheet.open");
    if(!sheet) return;
    // if click is outside sheet and outside "Cambiar" buttons, close
    const isInSheet = sheet.contains(e.target);
    const isSwapBtn = (e.target.closest && e.target.closest("button") && e.target.textContent.includes("Cambiar"));
    if(!isInSheet && !isSwapBtn){
      closeSwapSheet();
    }
  });

  if("serviceWorker" in navigator){
    try{ await navigator.serviceWorker.register("./sw.js"); }catch(e){}
  }
})();
