// AI-generering af styrketræningsprogram.
// Bruger Claude (officielt SDK) hvis ANTHROPIC_API_KEY er sat — ellers en
// regelbaseret fallback, så appen altid kan lave et tilpasset program.
import Anthropic from '@anthropic-ai/sdk';
import db from './db.js';

// ---------- Øvelsesdata fra DB ----------
function allExercises() {
  return db.prepare('SELECT name, equipment, muscle FROM exercises').all();
}

// ---------- Struktureret output-skema til Claude ----------
const PROGRAM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'phases'],
  properties: {
    title: { type: 'string' },
    phases: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'dates', 'note', 'sessions'],
        properties: {
          name: { type: 'string' },
          dates: { type: 'string' },
          note: { type: 'string' },
          sessions: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['name', 'exercises'],
              properties: {
                name: { type: 'string' },
                exercises: {
                  type: 'array',
                  items: {
                    type: 'object',
                    additionalProperties: false,
                    required: ['name', 'equipment', 'sets', 'reps', 'load'],
                    properties: {
                      name: { type: 'string' },
                      equipment: { type: 'string' },
                      sets: { type: 'string' },
                      reps: { type: 'string' },
                      load: { type: 'string' },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  },
};

const SYSTEM_PROMPT = `Du er en erfaren styrke- og konditionstræner (S&C-coach). Du laver periodiserede styrketræningsprogrammer, der er præcist tilpasset atletens formål, erfaring, udstyr, træningsfrekvens, sessionslængde og eventuelle skader.

Retningslinjer:
- Skriv ALT på dansk (fasenavne, pas-navne).
- PERIODISÉR KUN NÅR DET GIVER MENING. Vurder ud fra antal uger og mål:
  · Korte blokke (< ca. 6 uger), generel form eller vægttab uden en konkret dato → brug ÉN sammenhængende træningsblok (ingen faser).
  · Længere forløb mod maksimal styrke/power/en konkurrencedato → periodisér (fx grundtræning → opbygning → skarphed/taper).
  Lav aldrig faser "for syns skyld".
- HVER fase SKAL indeholde de faktiske pas med øvelser — efterlad ALDRIG en fase tom. Progression laves ved at ændre sæt/reps/belastning fra fase til fase (senere faser mere intense/specifikke), ikke ved at tømme faser.
- Antal pas pr. uge skal matche brugerens ønskede træningsdage. Fordel pas logisk (fx over-/underkrop eller push/pull/ben).
- HVERT PAS SKAL VÆRE FORSKELLIGT. Pas A og Pas B (osv.) er forskellige træninger — de må IKKE indeholde de samme øvelser eller være næsten identiske, medmindre brugeren udtrykkeligt ønsker gentagne pas. Giv hvert pas sin egen vægtning/øvelsesudvalg.
- ØVELSESVALG SKAL VÆRE MÅLSTYRET, IKKE TILFÆLDIGT. Byg hvert pas op om 1-2 PRIMÆRE compound-løft (fx squat, hip hinge/dødløft, bænk/pres, roning/pull-up) som passer til formålet, og understøt dem med relevante accessories. Vælg de mest oplagte hovedøvelser først — ikke tilfældige isolationsøvelser. Match udvalget til formål, sport, svagheder og ønske (fx sprint/hop/eksplosive løft ved et fart-ønske).
- Vælg KUN øvelser fra den medsendte øvelsesliste, og respektér det tilgængelige udstyr.
- Angiv sæt, reps og belastning (RIR eller %/kg-vejledning) tilpasset formålet: maksimal styrke = lave reps/høj belastning; power = eksplosivt, lave reps; muskelmasse = moderate reps; generel form/vægttab = højere reps/kortere pauser.
- Tag højde for skader/hensyn ved at undgå kontraindicerede øvelser.
- ADRESSÉR atletens angivne SVAGHEDER (kvaliteter som styrke, kontrol, eksplosivitet, mobilitet, kondition, teknik osv.) med relevante øvelser, tempo og fokus.
- Hvis atleten har et SÆRLIGT ØNSKE til programmet (fx "kunne løbe 25 m meget hurtigt"), skal programmet tydeligt målrettes dette ønske (fx sprint, acceleration, eksplosiv styrke, reaktivitet) — så længe det er foreneligt med formål og skader.
- Hold sessionerne realistiske ift. den angivne sessionslængde (færre øvelser ved kortere tid).
Returnér udelukkende data i det angivne JSON-format.`;

function buildUserPrompt(a, exercises) {
  const names = exercises.map(e => `${e.name} (${e.equipment}, ${e.muscle})`).join('; ');
  return `Lav et styrketræningsprogram til denne atlet:

- Navn/sport: ${a.sport || 'ukendt sport'}
- Mål/konkurrence: ${a.goalName || 'generel form'}${a.goalDate ? ` (dato: ${a.goalDate})` : ''}
- Primært formål: ${a.goal || 'generel styrke'}
- Erfaring: ${a.experience || 'øvet'}
- Træningsdage pr. uge: ${a.days || 3}
- Længde pr. træning: ${a.sessionLength || 60} min
- Tilgængeligt udstyr: ${(a.equipment && a.equipment.length ? a.equipment.join(', ') : 'fuldt gym')}
- Fokusområder (kropsdele): ${(a.focus && a.focus.length ? a.focus.join(', ') : 'balanceret')}
- Svagheder at forbedre (kvaliteter): ${(a.weaknesses && a.weaknesses.length ? a.weaknesses.join(', ') : 'ingen angivet')}
- Særligt ønske til programmet: ${a.wish || 'ingen'}
- Skader / hensyn: ${a.injuries || 'ingen'}
- Uger til målet: ${a.weeks || 8}
- Kendte løftetal / 1RM: ${a.lifts || (a.baselines ? Object.entries(a.baselines).filter(([, v]) => v).map(([k, v]) => `${k} ${v} kg`).join(', ') : '') || 'ingen'}

Øvelser du må vælge imellem:
${names}`;
}

// ---------- Claude-vej ----------
async function generateWithClaude(answers) {
  const exercises = allExercises();
  const client = new Anthropic(); // læser ANTHROPIC_API_KEY fra env
  const res = await client.messages.create({
    model: 'claude-opus-5',
    max_tokens: 16000,
    system: SYSTEM_PROMPT,
    messages: [{ role: 'user', content: buildUserPrompt(answers, exercises) }],
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: PROGRAM_SCHEMA } },
  });
  if (res.stop_reason === 'refusal') throw new Error('Model afviste anmodningen');
  const text = (res.content.find(b => b.type === 'text') || {}).text;
  const program = JSON.parse(text);
  return normalize(program);
}

// ---------- Regelbaseret fallback ----------
// Progression pr. fase (0=grund, 1=opbygning, 2=skarphed). Kortere lister = ingen periodisering.
const SCHEMES = {
  'Maksimal styrke': [{ sets: '4', reps: '6', load: 'RIR 3' }, { sets: '5', reps: '4', load: 'RIR 2' }, { sets: '3', reps: '3', load: 'RIR 1' }],
  'Power / eksplosivitet': [{ sets: '4', reps: '5', load: 'Teknik · RIR 3' }, { sets: '4', reps: '3', load: 'Eksplosivt' }, { sets: '3', reps: '2', load: 'Max eksplosivt' }],
  'Muskelmasse': [{ sets: '3', reps: '12', load: 'RIR 2' }, { sets: '4', reps: '10', load: 'RIR 1-2' }, { sets: '4', reps: '8', load: 'RIR 1' }],
  'Generel form': [{ sets: '3', reps: '10', load: 'RIR 2-3' }],
  'Vægttab': [{ sets: '3', reps: '12', load: 'Kort pause' }],
};
// Accessory-/power-skema (holder eget skema; primære løft periodiseres).
const ACC_SCHEME = { sets: '3', reps: '12', load: 'RIR 1-2' };
const POWER_SCHEME = { sets: '4', reps: '3', load: 'Max fart / eksplosivt' };
// Øvelsesroller → foretrukne øvelser i prioriteret rækkefølge (matcher navne i databasen). Rygraden er de primære compound-løft.
const ROLES = {
  squat: ['Back Squat', 'Front Squat', 'Hack Squat', 'Smith Machine Squat', 'Leg Press', 'Goblet Squat', 'Box Squat', 'Pause Squat', 'Belt Squat'],
  hinge: ['Trap Bar Deadlift', 'Deadlift (konventionel)', 'Romanian Deadlift', 'Sumo Deadlift', 'Rack Pull', 'Good Morning', 'Stiff-leg Deadlift'],
  unilateral: ['Bulgarian Split Squat', 'Walking Lunge', 'Reverse Lunge', 'Split Squat', 'Step-up', 'Pistol Squat', 'Curtsy Lunge'],
  ham_acc: ['Lying Leg Curl', 'Seated Leg Curl', 'Nordic Hamstring Curl', 'Hip Thrust', 'Glute Bridge', 'Cable Pull-through', 'Back Extension', 'Kettlebell Swing'],
  h_push: ['Bench Press', 'Incline Bench Press', 'Dumbbell Bench Press', 'Incline Dumbbell Press', 'Machine Chest Press', 'Close-Grip Bench Press', 'Push-up', 'Dips'],
  v_push: ['Overhead Press', 'Push Press', 'Dumbbell Shoulder Press', 'Arnold Press', 'Machine Shoulder Press'],
  h_pull: ['Barbell Row', 'Pendlay Row', 'Dumbbell Row', 'Seated Cable Row', 'Chest-Supported Row', 'T-Bar Row'],
  v_pull: ['Pull-up', 'Chin-up', 'Lat Pulldown', 'Straight-Arm Pulldown'],
  push_acc: ['Lateral Raise', 'Cable Lateral Raise', 'Cable Fly', 'Pec Deck', 'Triceps Pushdown', 'Overhead Triceps Extension', 'Skullcrusher', 'Rear Delt Fly'],
  pull_acc: ['Face Pull', 'Barbell Curl', 'Dumbbell Curl', 'Hammer Curl', 'Cable Curl', 'Preacher Curl', 'Barbell Shrug'],
  core: ['Hanging Leg Raise', 'Plank', 'Cable Crunch', 'Pallof Press', 'Ab Wheel Rollout', 'Russian Twist'],
  calf: ['Standing Calf Raise', 'Seated Calf Raise'],
  power_lower: ['Power Clean', 'Hang Clean', 'Jump Squat', 'Box Jump', 'Broad Jump', 'Depth Jump', 'Single-leg Bound', 'Kettlebell Swing'],
  power_total: ['Power Clean', 'Hang Clean', 'Push Press', 'Medicine Ball Slam', 'Medicine Ball Rotational Throw', 'Sled Push', 'Sled Pull'],
  sprint: ['Sprint', 'Single-leg Bound', 'Broad Jump', 'Sled Push', 'Box Jump'],
};
const ACC_ROLES = new Set(['push_acc', 'pull_acc', 'core', 'calf', 'ham_acc']);
const POWER_ROLES = new Set(['power_lower', 'power_total', 'sprint']);
// Pas-typer → rolle-sekvens (primære løft først).
const SESSION_ROLES = {
  underkrop: ['squat', 'hinge', 'unilateral', 'ham_acc', 'core'],
  underkrop_kne: ['squat', 'unilateral', 'ham_acc', 'core'],
  underkrop_hofte: ['hinge', 'ham_acc', 'unilateral', 'core'],
  overkrop: ['h_push', 'h_pull', 'v_push', 'v_pull', 'push_acc'],
  overkrop_skub: ['h_push', 'v_push', 'h_push', 'push_acc'],
  overkrop_traek: ['v_pull', 'h_pull', 'h_pull', 'pull_acc'],
  helkrop: ['squat', 'h_push', 'h_pull', 'hinge', 'core'],
  helkrop_kne: ['squat', 'h_push', 'v_pull', 'core'],
  helkrop_hofte: ['hinge', 'h_pull', 'v_push', 'core'],
  ben: ['squat', 'unilateral', 'ham_acc', 'calf', 'core'],
  skub: ['h_push', 'v_push', 'h_push', 'push_acc'],
  traek: ['v_pull', 'h_pull', 'h_pull', 'pull_acc'],
  power: ['power_lower', 'power_total', 'squat', 'core'],
};
// Split efter antal dage — A og B er forskellige pas.
const DAY_SPLITS = {
  2: [['Pas A · Helkrop (knæ-fokus)', 'helkrop_kne'], ['Pas B · Helkrop (hofte-fokus)', 'helkrop_hofte']],
  3: [['Pas A · Underkrop', 'underkrop'], ['Pas B · Overkrop', 'overkrop'], ['Pas C · Helkrop', 'helkrop']],
  4: [['Pas A · Underkrop (knæ)', 'underkrop_kne'], ['Pas B · Overkrop (skub)', 'overkrop_skub'], ['Pas C · Underkrop (hofte)', 'underkrop_hofte'], ['Pas D · Overkrop (træk)', 'overkrop_traek']],
  5: [['Pas A · Underkrop', 'underkrop'], ['Pas B · Overkrop', 'overkrop'], ['Pas C · Power', 'power'], ['Pas D · Ben', 'ben'], ['Pas E · Overkrop (træk)', 'overkrop_traek']],
  6: [['Pas A · Ben (knæ)', 'underkrop_kne'], ['Pas B · Skub', 'skub'], ['Pas C · Træk', 'traek'], ['Pas D · Ben (hofte)', 'underkrop_hofte'], ['Pas E · Skub', 'skub'], ['Pas F · Træk', 'traek']],
};
function goalCategory(goal) {
  if (goal === 'Power / eksplosivitet') return 'power';
  if (goal === 'Muskelmasse') return 'hypertrophy';
  if (goal === 'Generel form' || goal === 'Vægttab') return 'general';
  return 'strength';
}
// Beslut om — og hvor meget — der skal periodiseres, ud fra uger + mål.
function phasePlan(goal, weeks) {
  const peaking = goal === 'Maksimal styrke' || goal === 'Power / eksplosivitet';
  const simple = goal === 'Generel form' || goal === 'Vægttab';
  if (weeks < 6 || simple) {
    return [{ name: 'Træningsblok', dates: `Uge 1-${weeks}`, note: 'Konstant, balanceret progression', schemeIdx: peaking ? 1 : 0 }];
  }
  if (weeks < 10 || !peaking) {
    const a = Math.round(weeks * 0.6);
    return [
      { name: 'Grundtræning', dates: `Uge 1-${a}`, note: 'Volumen og teknik', schemeIdx: 0 },
      { name: 'Intensivering', dates: `Uge ${a + 1}-${weeks}`, note: 'Tungere og mere specifik', schemeIdx: 1 },
    ];
  }
  const a = Math.round(weeks * 0.45), b = Math.round(weeks * 0.8);
  return [
    { name: 'Grundtræning', dates: `Uge 1-${a}`, note: 'Volumen og teknik', schemeIdx: 0 },
    { name: 'Opbygning', dates: `Uge ${a + 1}-${b}`, note: 'Højere intensitet', schemeIdx: 1 },
    { name: 'Skarphed & taper', dates: `Uge ${b + 1}-${weeks}`, note: 'Høj kvalitet, lav volumen frem mod målet', schemeIdx: 2 },
  ];
}
function equipmentAllowed(sel) {
  if (!sel || !sel.length || sel.includes('Fuldt gym')) return null; // alt tilladt
  const set = new Set(['Kropsvægt', 'Andet']);
  if (sel.includes('Håndvægte')) { set.add('Håndvægt'); set.add('Kettlebell'); }
  if (sel.includes('Hjemme')) { set.add('Håndvægt'); set.add('Kettlebell'); }
  if (sel.includes('Plyo-bokse') || sel.includes('Plyo')) set.add('Kropsvægt');
  return set;
}
function fallbackProgram(a) {
  const exercises = allExercises();
  const byName = {}; for (const e of exercises) byName[e.name] = e;
  const allow = equipmentAllowed(a.equipment);
  const days = Math.max(2, Math.min(6, parseInt(a.days, 10) || 3));
  const perSession = (a.sessionLength && a.sessionLength <= 45) ? 3 : (a.sessionLength && a.sessionLength <= 60) ? 4 : 5;
  const weeks = Math.max(2, parseInt(a.weeks, 10) || 8);
  const goalCat = goalCategory(a.goal);
  const scheme = SCHEMES[a.goal] || SCHEMES['Generel form'];

  // Skades-hensyn → forbudte øvelser.
  const inj = (a.injuries || '').toLowerCase();
  const banned = [];
  if (inj.includes('squat') || inj.includes('lænd') || inj.includes('ryg')) banned.push('squat');
  if (inj.includes('lænd') || inj.includes('ryg') || inj.includes('dødløft') || inj.includes('deadlift')) banned.push('deadlift', 'dødløft', 'good morning', 'rack pull', 'romanian');
  if (inj.includes('knæ')) banned.push('squat', 'lunge', 'jump', 'leg extension', 'leg press', 'pistol');
  if (inj.includes('skulder')) banned.push('overhead', 'snatch', 'push press', 'bench');
  const isBanned = name => banned.some(b => name.toLowerCase().includes(b));

  // Svagheder + ønske → hvad skal prioriteres.
  const wl = ((a.wish || '') + ' ' + ((a.weaknesses || []).join(' '))).toLowerCase();
  const wantSpeed = /sprint|løb|hurtig|accel|eksplos|speed|spring|reaktiv|fart|power|jump|hop/.test(wl);
  const wantControl = /kontrol|balance|stabil|core|teknik/.test(wl);
  const wantCondition = /kondition|udhold|kredsløb|fitness/.test(wl);

  // Rolle-resolver: vælg den mest oplagte tilgængelige øvelse for en rolle, og rotér på tværs af pas for variation.
  const roleIdx = {};
  const resolve = (role, usedInSession) => {
    const prefs = ROLES[role] || [];
    const avail = prefs.map(n => byName[n]).filter(e => e && (!allow || allow.has(e.equipment)) && !isBanned(e.name));
    if (!avail.length) return null;
    for (let t = 0; t < avail.length; t++) {
      const cand = avail[(roleIdx[role] || 0) % avail.length]; roleIdx[role] = (roleIdx[role] || 0) + 1;
      if (!usedInSession.has(cand.name)) return cand;
    }
    return avail[0];
  };

  // Tilpas rolle-sekvens pr. pas ud fra mål + svagheder/ønske.
  const buildRoles = (baseRoles) => {
    let r = baseRoles.slice();
    if ((goalCat === 'power' || wantSpeed) && !r.some(x => POWER_ROLES.has(x))) r = ['power_lower'].concat(r);
    if (goalCat === 'hypertrophy') r = r.concat(['push_acc', 'pull_acc']);
    if (wantControl && !r.includes('unilateral')) r.splice(Math.min(2, r.length), 0, 'unilateral');
    if (wantControl && !r.includes('core')) r.push('core');
    if (goalCat === 'strength') { // primære løft først, dernæst accessories
      r = r.filter(x => !ACC_ROLES.has(x)).concat(r.filter(x => ACC_ROLES.has(x)));
    }
    return r;
  };

  // Vælg øvelser til hvert pas ÉN gang (går igen på tværs af faser med skiftende progression).
  const base = (DAY_SPLITS[days] || DAY_SPLITS[3]).map(([name, type]) => {
    const roles = buildRoles(SESSION_ROLES[type] || SESSION_ROLES.helkrop).slice(0, perSession);
    const usedInSession = new Set();
    const slots = roles.map(role => {
      const e = resolve(role, usedInSession); if (!e) return null;
      usedInSession.add(e.name);
      const accScheme = ACC_ROLES.has(role) ? ACC_SCHEME : POWER_ROLES.has(role) ? POWER_SCHEME : null;
      return { name: e.name, equipment: e.equipment || '', accScheme };
    }).filter(Boolean);
    return { name, slots };
  });

  // Periodisér kun hvis det giver mening. Primære løft periodiseres; accessories/power holder eget skema.
  const plan = phasePlan(a.goal, weeks);
  const phases = plan.map((ph, i) => {
    const sc = scheme[Math.min(ph.schemeIdx, scheme.length - 1)];
    return {
      id: uid(), name: ph.name, dates: ph.dates, note: ph.note, status: i === 0 ? 'now' : 'upcoming',
      sessions: base.map(s => ({
        id: uid(), name: s.name,
        exercises: s.slots.map(sl => {
          const use = sl.accScheme || sc;
          return { id: uid(), name: sl.name, equipment: sl.equipment, sets: use.sets, reps: use.reps, load: use.load };
        }),
      })),
    };
  });

  // Vis svagheder + ønske på programmets første fase.
  const extras = [];
  if (a.weaknesses && a.weaknesses.length) extras.push('Svagheder: ' + a.weaknesses.join(', '));
  if (a.wish) extras.push('Ønske: ' + a.wish);
  if (wantCondition) extras.push('Tilføj 10-15 min kredsløb efter pas');
  if (extras.length && phases[0]) phases[0].note = [phases[0].note].concat(extras).filter(Boolean).join(' · ');

  return { title: a.goalName ? 'Program mod ' + a.goalName : (a.name || 'Mit program'), phases };
}

// ---------- Hjælpere ----------
function uid() { return 'id' + Math.random().toString(36).slice(2, 9); }
function normalize(program) {
  // Sikrer ids + status på et program fra Claude.
  const phases = (program.phases || []).map((p, i) => ({
    id: uid(),
    name: p.name || 'Fase',
    dates: p.dates || '',
    note: p.note || '',
    status: i === 0 ? 'now' : 'upcoming',
    sessions: (p.sessions || []).map(s => ({
      id: uid(),
      name: s.name || 'Pas',
      exercises: (s.exercises || []).map(e => ({
        id: uid(), name: e.name || '', equipment: e.equipment || '',
        sets: e.sets || '', reps: e.reps || '', load: e.load || '',
      })),
    })),
  }));
  return { title: program.title || 'Mit AI-program', phases };
}

// ---------- Offentlig indgang ----------
export async function generateProgram(answers) {
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const program = await generateWithClaude(answers);
      return { program, source: 'ai' };
    } catch (err) {
      console.error('Claude-generering fejlede, bruger fallback:', err.message);
    }
  }
  return { program: fallbackProgram(answers), source: 'fallback' };
}
