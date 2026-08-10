// PEAK backend — bruger-oprettelse, login og profil-lagring.
// Kør: npm install && npm start  (lytter på http://localhost:4600)
import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import db from './db.js';
import exerciseSeed from './exercises-seed.js';
import { generateProgram } from './ai.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..'); // projektroden — her ligger index.html
const PORT = process.env.PORT || 4600;

// ---- JWT-hemmelighed: læs fra env, ellers generér og gem lokalt ----
const SECRET_FILE = path.join(__dirname, '.jwt_secret');
let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  if (fs.existsSync(SECRET_FILE)) {
    JWT_SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  } else {
    JWT_SECRET = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(SECRET_FILE, JWT_SECRET, { mode: 0o600 });
  }
}
const TOKEN_TTL = '30d';

// ---- Seed øvelsesdatabasen første gang ----
const exCount = db.prepare('SELECT COUNT(*) AS c FROM exercises').get().c;
if (exCount === 0) {
  const ins = db.prepare('INSERT INTO exercises (name, equipment, muscle, aka) VALUES (?, ?, ?, ?)');
  db.exec('BEGIN');
  for (const x of exerciseSeed) ins.run(x.n, x.e || null, x.m || null, x.a || '');
  db.exec('COMMIT');
  console.log(`Seedede ${exerciseSeed.length} øvelser`);
}

const app = express();
app.use(express.json());

// ---------- Prepared statements ----------
const qCreateUser = db.prepare(
  `INSERT INTO users (email, email_lower, username, username_lower, password_hash)
   VALUES (?, ?, ?, ?, ?)`
);
const qUserByEmail = db.prepare('SELECT * FROM users WHERE email_lower = ?');
const qUserByUsername = db.prepare('SELECT * FROM users WHERE username_lower = ?');
const qUserById = db.prepare('SELECT * FROM users WHERE id = ?');
const qUserByLogin = db.prepare(
  'SELECT * FROM users WHERE email_lower = ? OR username_lower = ?'
);
const qGetProfile = db.prepare('SELECT data FROM profiles WHERE user_id = ?');
const qUpsertProfile = db.prepare(
  `INSERT INTO profiles (user_id, data, updated_at) VALUES (?, ?, datetime('now'))
   ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = datetime('now')`
);

// ---------- Helpers ----------
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const USERNAME_RE = /^[a-zA-Z0-9_.]{3,20}$/;

function publicUser(row) {
  return { id: row.id, email: row.email, username: row.username, created_at: row.created_at };
}
function signToken(user) {
  return jwt.sign({ sub: user.id, username: user.username }, JWT_SECRET, { expiresIn: TOKEN_TTL });
}
function auth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Ikke logget ind' });
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    const user = qUserById.get(payload.sub);
    if (!user) return res.status(401).json({ error: 'Bruger findes ikke' });
    req.user = user;
    next();
  } catch {
    return res.status(401).json({ error: 'Ugyldig eller udløbet session' });
  }
}

// ---------- Auth-ruter ----------
app.post('/api/auth/signup', async (req, res) => {
  try {
    let { email, username, password } = req.body || {};
    email = String(email || '').trim();
    username = String(username || '').trim();
    password = String(password || '');

    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Ugyldig e-mail' });
    if (!USERNAME_RE.test(username))
      return res.status(400).json({ error: 'Brugernavn skal være 3-20 tegn (bogstaver, tal, _ .)' });
    if (password.length < 8)
      return res.status(400).json({ error: 'Adgangskode skal være mindst 8 tegn' });

    if (qUserByEmail.get(email.toLowerCase()))
      return res.status(409).json({ error: 'E-mailen er allerede i brug' });
    if (qUserByUsername.get(username.toLowerCase()))
      return res.status(409).json({ error: 'Brugernavnet er optaget' });

    const hash = await bcrypt.hash(password, 10);
    const info = qCreateUser.run(
      email, email.toLowerCase(), username, username.toLowerCase(), hash
    );
    const user = qUserById.get(info.lastInsertRowid);
    return res.status(201).json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Noget gik galt ved oprettelse' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    let { identifier, password } = req.body || {};
    identifier = String(identifier || '').trim().toLowerCase();
    password = String(password || '');
    if (!identifier || !password)
      return res.status(400).json({ error: 'Udfyld login og adgangskode' });

    const user = qUserByLogin.get(identifier, identifier);
    // Generisk fejl — afslør ikke om det var mail/brugernavn eller kode der fejlede.
    if (!user) return res.status(401).json({ error: 'Forkert login eller adgangskode' });
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Forkert login eller adgangskode' });

    return res.json({ token: signToken(user), user: publicUser(user) });
  } catch (err) {
    console.error(err);
    return res.status(500).json({ error: 'Noget gik galt ved login' });
  }
});

// ---------- Bruger + profil ----------
app.get('/api/me', auth, (req, res) => {
  const row = qGetProfile.get(req.user.id);
  let profile = null;
  try { profile = row ? JSON.parse(row.data) : null; } catch { profile = null; }
  res.json({ user: publicUser(req.user), profile });
});

app.put('/api/profile', auth, (req, res) => {
  const data = req.body && typeof req.body === 'object' ? req.body : {};
  qUpsertProfile.run(req.user.id, JSON.stringify(data));
  res.json({ ok: true, profile: data });
});

// ---------- Øvelsesdatabase (autocomplete) ----------
const qSearchExercises = db.prepare(
  `SELECT id, name, equipment, muscle FROM exercises
   WHERE lower(name) LIKE ? OR lower(aka) LIKE ?
   ORDER BY CASE WHEN lower(name) LIKE ? THEN 0 ELSE 1 END, length(name), name
   LIMIT ?`
);
app.get('/api/exercises', (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(parseInt(req.query.limit, 10) || 8, 25);
  if (!q) return res.json([]);
  const like = '%' + q + '%';
  const prefix = q + '%';
  res.json(qSearchExercises.all(like, like, prefix, limit));
});

// ---------- AI-forslag: alternativ øvelse (samme muskelgruppe) ----------
const qExByName = db.prepare('SELECT id, name, equipment, muscle FROM exercises WHERE lower(name) = ? LIMIT 1');
const qAltByMuscle = db.prepare(
  'SELECT id, name, equipment, muscle FROM exercises WHERE muscle = ? AND lower(name) <> ? ORDER BY RANDOM() LIMIT 1'
);
const qAltAny = db.prepare('SELECT id, name, equipment, muscle FROM exercises WHERE lower(name) <> ? ORDER BY RANDOM() LIMIT 1');
app.get('/api/exercises/alternative', (req, res) => {
  const name = String(req.query.name || '').trim();
  const low = name.toLowerCase();
  const cur = qExByName.get(low);
  let alt = null;
  if (cur && cur.muscle) alt = qAltByMuscle.get(cur.muscle, low);
  if (!alt) alt = qAltAny.get(low);
  res.json(alt || null);
});

// ---------- AI: generér styrkeprogram ----------
app.post('/api/program/generate', auth, async (req, res) => {
  try {
    const out = await generateProgram(req.body || {});
    res.json(out); // { program, source: 'ai' | 'fallback' }
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: 'Kunne ikke generere program' });
  }
});

// ---------- Statisk frontend ----------
app.use(express.static(ROOT, { extensions: ['html'] }));

import os from 'node:os';
function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}
// Lyt på 0.0.0.0 så appen kan tilgås fra iPhone/andre enheder på samme netværk.
app.listen(PORT, '0.0.0.0', () => {
  console.log(`PEAK backend kører:`);
  console.log(`  Lokalt:      http://localhost:${PORT}`);
  for (const ip of lanAddresses()) {
    console.log(`  På netværk:  http://${ip}:${PORT}   ← åbn denne på din iPhone (samme Wi-Fi)`);
  }
});
