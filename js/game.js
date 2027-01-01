// Spelets regler. Körs bara hos spelledaren och rör varken nät eller skärm.
export const MAX_TEAMS = 8;
export const GRACE_MS = 800; // markörer som skickades i sista sekunden ska hinna fram

export const tagOf = id => id.split('.')[0];

export function km(a, b) {
  const r = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * r / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lon - a.lon) * r / 2) ** 2;
  return Math.round(12742 * Math.asin(Math.min(1, Math.sqrt(h))) * 10) / 10;
}

// Bildfrågor har ofta samma text, så bilden ingår i det som skiljer frågor åt.
const keyOf = q => q.fraga + (q.bild ?? '');

export function pool(questions, { level, categories }) {
  return questions.filter(q => categories.includes(q.kategori) && (level === 0 || q.niva === level));
}

export function newGame(code, settings, used = [], hostId = '') {
  return { code, settings, used, hostId, phase: 'lobby', teams: [], pins: {}, done: [], q: null, nr: 0, endsAt: 0, results: [], winner: null };
}

export function join(g, id, name) {
  if (typeof id !== 'string' || !/^\w{6,}\.\w{6,}$/.test(id) || typeof name !== 'string') return false;
  name = name.trim().slice(0, 20);
  if (!name || g.teams.length >= MAX_TEAMS || g.teams.some(t => tagOf(t.id) === tagOf(id))) return false;
  const n = [1, 2, 3, 4, 5, 6, 7, 8].find(n => !g.teams.some(t => t.n === n)); // lägsta lediga färg
  g.teams.push({ id, n, name, score: 0 });
  return true;
}

// done = laget har tryckt Svara: markören låses. Utan done räknas markören ändå när tiden går ut.
export function placePin(g, id, nr, pin, now, done = false) {
  const team = g.teams.find(t => t.id === id);
  if (!team || g.phase !== 'question' || nr !== g.nr || now > g.endsAt + GRACE_MS) return false;
  g.done ??= []; // spel sparade före Svara-knappen
  if (g.done.includes(team.n)) return false;
  const old = g.pins[team.n], finish = () => {
    if (!done) return false;
    g.done.push(team.n);
    if (g.teams.every(t => g.done.includes(t.n))) closeTime(g); // alla är klara: ingen behöver vänta
    return true;
  };
  if (old && !pin) return finish(); // sidan laddades om efter att markören sattes
  const { lat, lon } = pin ?? {};
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return false;
  if (old && old.lat === lat && old.lon === lon) return finish();
  g.pins[team.n] = { lat, lon };
  finish();
  return true;
}

export function nextQuestion(g, questions, now, random = Math.random) {
  const all = pool(questions, g.settings);
  let left = all.filter(q => !g.used.includes(keyOf(q)));
  if (!left.length) { // alla frågor i urvalet är ställda: börja om
    g.used = g.used.filter(f => !all.some(q => keyOf(q) === f));
    left = all;
  }
  // Lotta kategori först, så att en stor kategori (Fotboll) inte tränger undan de små.
  const pick = list => list[Math.floor(random() * list.length)];
  const category = pick([...new Set(left.map(q => q.kategori))]);
  g.q = pick(left.filter(q => q.kategori === category));
  g.used.push(keyOf(g.q));
  Object.assign(g, { phase: 'question', nr: g.nr + 1, pins: {}, done: [], results: [], endsAt: now + g.settings.seconds * 1000 });
}

export function closeTime(g) {
  if (g.phase === 'question') g.phase = 'pins';
}

export function reveal(g) {
  if (g.phase !== 'pins') return;
  g.phase = 'reveal';
  g.results = g.teams.filter(t => g.pins[t.n])
    .map(t => ({ n: t.n, km: km(g.pins[t.n], g.q) })).sort((a, b) => a.km - b.km);
  for (const r of g.results) {
    r.won = r.km === g.results[0].km;
    if (r.won) g.teams.find(t => t.n === r.n).score++;
  }
  const top = Math.max(0, ...g.teams.map(t => t.score));
  const leaders = g.teams.filter(t => t.score === top);
  if (top >= g.settings.target && leaders.length === 1) g.winner = leaders[0].n;
}

// Nya inställningar för en ny omgång från noll. Lagen är kvar; spelledarens eget lag läggs till eller tas bort.
export function configure(g, settings, hostName) {
  const own = g.teams.find(t => t.id === g.hostId), name = hostName.trim().slice(0, 20);
  if (settings.hostPlays) {
    if (own && name) own.name = name;
    else if (!join(g, g.hostId, name)) return false;
  } else g.teams = g.teams.filter(t => t !== own);
  g.settings = settings;
  rematch(g);
  return true;
}

export function rematch(g) {
  for (const t of g.teams) t.score = 0;
  Object.assign(g, { phase: 'lobby', pins: {}, done: [], q: null, results: [], winner: null });
}

// Det enda som skickas till de andra skärmarna: svar och markörer följer med först när de får synas.
export function publicState(g, now) {
  const shown = g.phase === 'reveal';
  return {
    phase: g.phase, nr: g.nr, target: g.settings.target, seconds: g.settings.seconds, winner: g.winner,
    left: g.phase === 'question' ? Math.max(0, g.endsAt - now) : 0,
    teams: g.teams.map(t => ({ tag: tagOf(t.id), n: t.n, name: t.name, score: t.score, placed: !!g.pins[t.n], done: !!g.done?.includes(t.n) })),
    q: g.q && { fraga: g.q.fraga, kategori: g.q.kategori, under: g.q.under, niva: g.q.niva, bild: g.q.bild },
    pins: shown || g.phase === 'pins' ? g.pins : {},
    answer: shown ? { svar: g.q.svar, foto: g.q.foto, lat: g.q.lat, lon: g.q.lon } : null,
    results: g.results,
  };
}
