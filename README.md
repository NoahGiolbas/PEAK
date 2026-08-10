# PEAK — personlig AI-træningsapp

En mobil-først træningsapp (web nu, iPhone-app senere), hvor en atlet får et
**personligt styrke-/powerprogram** genereret af AI ud fra sit mål, sin sport,
sine svagheder og ønsker — med progressiv overload, hvile-timer og
belastnings-/readiness-tracking.

> Prototype under aktiv udvikling. Dansk UI. Æstetik: mørk "athletic" med lime-accent.

## Funktioner

- **Konto & login** — sikker oprettelse (mail/brugernavn/kode, bcrypt-hashede
  adgangskoder, JWT-sessioner) og login med mail *eller* brugernavn.
- **Onboarding** — kort profilopsætning (om dig, søgbar sportsgren, mål).
- **Programbibliotek** — opret flere træningsprogrammer (byg selv, AI-genereret
  eller importér PDF), åbn, omdøb, slet, og **genbrug** pas/øvelser på tværs af
  programmer.
- **AI-programgenerering** — spørgeramme (formål, erfaring, dage/uge,
  sessionslængde, udstyr, fokus, svagheder, uger, skader, frit ønske) → et
  periodiseret, målstyret program bygget om primære compound-løft.
  Bruger Claude (Anthropic API) når en nøgle er sat — ellers en regelbaseret
  fallback, så appen altid virker.
- **Redigerbart program** — Program → Fase → Pas → Øvelser, med redigering af
  sæt/reps/vægt, øvelses-udskiftning (søg i øvelsesdatabasen) og AI-forslag.
- **Træning** — dagens pas hentes fra dit program; log dine vægte pr. sæt,
  hvile-timer mellem sæt, og sRPE efter træning. Loggede vægte gemmes tilbage på
  øvelsen (progressiv overload).
- **Belastning & readiness** — readiness-ring, akut/kronisk belastning, og
  klargjort til WHOOP/Apple Watch-integration.

## Teknologi

- **Frontend:** én selvstændig `index.html` (SPA i vanilla JS, mobil-først).
- **Backend:** Node.js + Express + Node's indbyggede SQLite (`node:sqlite`),
  `bcryptjs`, `jsonwebtoken`.
- **AI:** `@anthropic-ai/sdk` (model `claude-opus-5`, struktureret output).

## Kom i gang

```bash
cd server
npm install
npm start
```

Åbn derefter **http://localhost:4600** (serveren viser også en LAN-adresse, så
appen kan åbnes fra en telefon på samme Wi-Fi).

### Aktivér den rigtige AI-coach (valgfrit)

Uden en API-nøgle bruger appen en regelbaseret fallback. Sæt din Anthropic-nøgle
for at lade Claude bygge programmerne:

```bash
cd server
ANTHROPIC_API_KEY=sk-ant-... npm start
```

## Projektstruktur

```
index.html            # Hele frontenden (SPA)
server/
  server.js           # Express: auth, profil, øvelses-søgning, AI-endpoint, statisk frontend
  ai.js               # AI-programgenerering (Claude + regelbaseret fallback)
  db.js               # SQLite-opsætning (users, profiles, exercises)
  exercises-seed.js   # Startdatabase af øvelser
  package.json
```

## Data & hemmeligheder

Databasen (`server/data.db`) og JWT-hemmeligheden (`server/.jwt_secret`)
genereres lokalt ved kørsel og er bevidst udeladt fra git (se `.gitignore`).
Slet `server/data.db*` for at nulstille til en ren database.
