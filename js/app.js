import * as G from './game.js';
import { openRoom } from './net.js';
import { WorldMap, COLORS, inkOn } from './map.js';

const $ = id => document.getElementById(id);
const LEVELS = ['Blandat', 'Lätt', 'Medel', 'Svår'];
const ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const newId = () => `${random(8)}.${random(16)}`;
const random = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => ABC[b % ABC.length]).join('');
const load = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* privat läge: spelet går ändå */ } };

let role = null;      // 'host' | 'team' | 'tv'
let code, send;
let g = null;         // hela spelet, bara hos spelledaren
let editing = false;  // spelledaren ändrar inställningar mellan två omgångar
let questions = [];   // bara hos spelledaren
let S = null;         // det alla får se
let myId = null, myName = '', myPin = null;
let deadline = 0, lastHeard = 0, online = false, drawn = '';

const map = new WorldMap($('map'), null);
map.load().catch(() => notice('Kartan kunde inte laddas. Ladda om sidan.'));

function show(id) { for (const m of document.querySelectorAll('main')) m.hidden = m.id !== id; }
function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; }
const hostPlays = () => role === 'host' && g.settings.hostPlays;
const me = () => S?.teams.find(t => myId && t.tag === G.tagOf(myId));

/* ---------- Rita ---------- */

const kmText = r => r ? `${r.km.toLocaleString('sv', { maximumFractionDigits: r.km < 100 ? 1 : 0 })} km` : 'inget svar';

// En rad per lag: färgad siffra, namn och sedan [klass, text] från extra(lag).
function teamList(ul, teams, extra = () => [], marked = () => false) {
  ul.textContent = '';
  ul.append(...teams.map(t => {
    const li = document.createElement('li');
    const add = (cls, text) => { const s = document.createElement('span'); s.className = cls; s.textContent = text; li.append(s); return s; };
    const n = add('n', t.n);
    n.style.background = COLORS[t.n - 1]; n.style.color = inkOn(t.n);
    add('name' + (t.n === me()?.n ? ' me' : ''), t.name);
    for (const [cls, text] of extra(t)) add(cls, text);
    if (marked(t)) li.className = 'won';
    return li;
  }));
}

function summary() {
  const result = t => S.results.find(r => r.n === t.n);
  const byKm = S.teams.slice().sort((a, b) => (result(a)?.km ?? 1e9) - (result(b)?.km ?? 1e9));
  const top = Math.max(...S.teams.map(t => t.score));
  teamList($('answers'), byKm, t => [['km', kmText(result(t))], ['plus', result(t)?.won ? '+1' : '']], t => result(t)?.won);
  teamList($('standings'), S.teams.slice().sort((a, b) => b.score - a.score), t => [['score', `${t.score} p`]], t => top > 0 && t.score === top);
  $('target').textContent = `först till ${S.target}`;
}

function render() {
  if (editing) return;
  if (role === 'team' && !me()) {
    show('join');
    const full = S?.teams.length >= G.MAX_TEAMS;
    $('joinForm').hidden = !S || full || !!myName;
    $('joinInfo').textContent = !S ? `Letar efter spel ${code} …` : full ? 'Spelet är fullt.' : myName ? 'Ansluter …' : 'Spela själv eller två tillsammans på samma mobil.';
    return;
  }
  if (!S) { show('join'); $('joinForm').hidden = true; $('joinInfo').textContent = `Letar efter spel ${code} …`; return; }

  if (S.phase === 'lobby') {
    show('lobby');
    teamList($('lobbyTeams'), S.teams);
    $('start').hidden = $('change').hidden = role !== 'host';
    $('start').disabled = !S.teams.length;
    $('lobbyStatus').textContent = !S.teams.length ? 'Ingen har gått med än.' : role === 'host' ? `${describe(g.settings)} · ${S.seconds} s · först till ${S.target}` : 'Väntar på att spelledaren startar.';
    return;
  }

  show('game');
  const winner = S.teams.find(t => t.n === S.winner);
  // Spelledare som inte spelar ser svaret direkt.
  const answer = S.answer ?? (role === 'host' && !hostPlays() ? g.q : null);
  const canPlace = S.phase === 'question' && !!me() && Date.now() < deadline;
  $('category').textContent = `${S.q.kategori} / ${S.q.under} · ${LEVELS[S.q.niva]}`;
  $('question').textContent = S.q.fraga;
  $('answer').hidden = !answer;
  $('answer').textContent = answer ? `Svar: ${answer.svar}` : '';
  $('status').textContent =
    winner ? `🏆 ${winner.name} vinner spelet!` :
    S.phase === 'reveal' ? (S.results.length ? `Närmast: ${S.results.filter(r => r.won).map(r => S.teams.find(t => t.n === r.n).name).join(' och ')}` : 'Ingen satte någon markör.') :
    S.phase === 'pins' ? (role === 'host' ? 'Tiden är ute.' : role === 'tv' ? 'Tiden är ute!' : 'Tiden är ute. Spelledaren visar snart svaret.') :
    canPlace ? (me().placed || myPin ? 'Markören är satt. Tryck på kartan för att flytta den.' : 'Tryck på kartan för att sätta din markör. Nyp för att zooma.') :
    role === 'tv' ? 'Svara i mobilen!' : `Först till ${S.target} poäng vinner.`;
  const revealed = S.phase === 'reveal';
  $('game').classList.toggle('reveal', revealed);
  $('game').classList.toggle('winner', !!winner);
  $('game').style.setProperty('--rows', S.teams.length);
  $('summary').hidden = !revealed;
  $('teams').hidden = revealed;
  if (revealed) summary();
  else teamList($('teams'), S.teams, t => [...(S.phase === 'question' ? [['km', t.placed ? (role === 'tv' ? '✓' : '✓ klar') : '…']] : []), ['score', `${t.score} p`]]);
  $('hostRow').hidden = role !== 'host';
  $('hostNext').textContent = { question: 'Stoppa tiden', pins: 'Visa svar', reveal: winner ? 'Ny omgång' : 'Nästa fråga' }[S.phase];

  map.onPlace = canPlace ? place : null;
  map.pins = S.phase === 'question' ? (myPin && me() ? [{ ...myPin, n: me().n }] : [])
    : Object.entries(S.pins).map(([n, p]) => ({ ...p, n: +n, label: S.teams.find(t => t.n === +n)?.name }));
  map.answer = answer && { lat: answer.lat, lon: answer.lon };
  const key = S.nr + S.phase;
  if (key !== drawn) {
    drawn = key;
    if (S.phase === 'reveal') map.fit([...map.pins, map.answer]); else map.fit([]);
  }
  map.draw();
  tickClock();
}

function tickClock() {
  if (S?.phase !== 'question') { $('clock').textContent = ''; $('bar').firstChild.style.transform = 'scaleX(0)'; return; }
  const left = Math.max(0, deadline - Date.now());
  $('clock').textContent = Math.ceil(left / 1000);
  $('clock').className = left < 6000 ? 'low' : '';
  $('bar').firstChild.style.transform = `scaleX(${left / (S.seconds * 1000)})`;
  if (!left && map.onPlace) { map.onPlace = null; render(); }
}

function setState(s) {
  if (s.nr !== S?.nr) myPin = null;
  S = s;
  deadline = Date.now() + s.left;
  lastHeard = Date.now();
  render();
}

function place(pin) {
  myPin = pin;
  if (role === 'host') { if (G.placePin(g, myId, g.nr, pin, Date.now())) push(); }
  else { send?.({ t: 'pin', id: myId, nr: S.nr, pin }); render(); }
}

/* ---------- Spelledare ---------- */

function push() {
  save('pricken-host', g);
  const s = G.publicState(g, Date.now());
  send?.(s);
  setState(s);
}

async function getQuestions() {
  const get = async f => { const r = await fetch(`questions/${f}.json`, { cache: 'no-cache' }); if (!r.ok) throw new Error(f); return r.json(); };
  const files = await Promise.all((await get('index')).map(get));
  questions = files.flatMap(f => f.fragor.map(q => ({ ...q, kategori: f.kategori })));
}

async function host(game) {
  role = 'host'; g = game; code = g.code;
  g.hostId ||= newId(); // spel sparade före den här versionen
  myId = g.settings.hostPlays ? g.hostId : null;
  history.replaceState(null, '', '#host');
  enter();
  push();
  setInterval(() => {
    if (g.phase === 'question' && Date.now() > g.endsAt + G.GRACE_MS) { G.closeTime(g); push(); }
  }, 250);
  send = await openRoom(code, true, m => {
    if (m?.t === 'hello' || (m?.t === 'join' && G.join(g, m.id, m.name)) || (m?.t === 'pin' && G.placePin(g, m.id, m.nr, m.pin, Date.now()))) push();
  }, setOnline);
  setInterval(push, 2000); // håller alla skärmar i fas även om något meddelande tappas
}

$('hostNext').onclick = () => {
  if (g.phase === 'question') G.closeTime(g);
  else if (g.phase === 'pins') G.reveal(g);
  else if (g.winner) G.rematch(g);
  else G.nextQuestion(g, questions, Date.now());
  push();
};
$('start').onclick = () => { G.nextQuestion(g, questions, Date.now()); push(); };
$('showInvite').onclick = () => $('inviteDialog').showModal();

const categoryBoxes = () => [...$('categories').querySelectorAll('[name=category]')];

function readSetup() {
  const f = new FormData($('setupForm'));
  const categories = f.has('all') ? categoryBoxes().map(i => i.value) : f.getAll('category');
  return { level: +f.get('level'), categories, seconds: +f.get('seconds'), target: +f.get('target'), hostPlays: f.has('hostPlays'), hostName: (f.get('hostName') ?? '').trim() };
}
const describe = s => `${s.categories.length === new Set(questions.map(q => q.kategori)).size ? 'Alla kategorier' : s.categories.join(', ')} · ${LEVELS[s.level]}`;

function setupChanged() {
  const s = readSetup(), n = G.pool(questions, s).length;
  $('hostNameRow').hidden = !s.hostPlays;
  $('setupForm').hostName.required = s.hostPlays;
  $('count').textContent = n ? `${n} frågor: ${describe(s)}` : 'Det finns inga frågor med den svårighetsgraden i valda kategorier.';
  $('setupSave').disabled = !n;
}

// "Alla" är förvalt. Ett tryck på en kategori väljer bara den, fler tryck lägger till.
$('categories').onchange = e => {
  const all = $('setupForm').all, boxes = categoryBoxes();
  if (e.target === all) for (const i of boxes) i.checked = false;
  all.checked = !boxes.some(i => i.checked);
};
$('setupForm').onchange = $('setupForm').oninput = setupChanged;

function openSetup(old) {
  const names = [...new Set(questions.map(q => q.kategori))];
  const everything = !old || names.every(k => old.categories.includes(k));
  $('categories').textContent = '';
  for (const k of ['Alla', ...names]) {
    const l = document.createElement('label'), i = document.createElement('input'), s = document.createElement('span');
    i.type = 'checkbox'; i.name = k === 'Alla' ? 'all' : 'category'; i.value = s.textContent = k;
    i.checked = k === 'Alla' ? everything : !everything && old.categories.includes(k);
    l.append(i, s); $('categories').append(l);
  }
  const form = $('setupForm');
  if (old) {
    form.level.value = old.level; form.seconds.value = old.seconds; form.target.value = old.target; form.hostPlays.checked = old.hostPlays;
    form.hostName.value = g.teams.find(t => t.id === g.hostId)?.name ?? '';
  }
  $('setupTitle').textContent = old ? 'Ny omgång' : 'Nytt spel';
  $('setupSave').textContent = old ? 'Klar' : 'Skapa spelet';
  setupChanged();
  show('setup');
}

$('setupForm').onsubmit = e => {
  e.preventDefault();
  const { hostName, ...settings } = readSetup();
  const game = g ?? G.newGame(random(5), settings, load('pricken-host')?.used ?? [], newId());
  if (!G.configure(game, settings, hostName)) {
    $('count').textContent = game.teams.length >= G.MAX_TEAMS ? 'Spelet är fullt, så du kan inte spela med själv.' : 'Skriv ditt namn eller lagnamn.';
    return;
  }
  if (!g) return host(game);
  editing = false;
  myId = settings.hostPlays ? g.hostId : null;
  push();
};
$('toSetup').onclick = () => openSetup();

function edit() { // alla andra väntar i lobbyn så länge
  G.rematch(g);
  editing = true;
  push();
  openSetup(g.settings);
}
$('change').onclick = edit;
$('end').onclick = () => { $('endDialog').returnValue = ''; $('endDialog').showModal(); };
$('endDialog').onclose = () => { if ($('endDialog').returnValue === 'end') edit(); };

/* ---------- Lag och TV ---------- */

async function follow() {
  if (role === 'team') {
    myId = load('pricken-id');
    if (!myId) save('pricken-id', myId = newId());
    $('nameInput').value = load('pricken-name') ?? '';
  }
  enter();
  render();
  send = await openRoom(code, false, setState, up => { setOnline(up); if (up) send?.({ t: 'hello' }); });
  // Skickar om tills spelledaren har svarat, så att ett tappat meddelande inte märks.
  setInterval(() => {
    if (role !== 'team' || !S) return;
    if (!me()) { if (myName) send({ t: 'join', id: myId, name: myName }); }
    else if (S.phase === 'question' && myPin) send({ t: 'pin', id: myId, nr: S.nr, pin: myPin });
  }, 1500);
}
$('joinForm').onsubmit = e => {
  e.preventDefault();
  myName = $('nameInput').value.trim();
  if (!myName) return;
  save('pricken-name', myName);
  send({ t: 'join', id: myId, name: myName });
  render();
};
$('codeInput').oninput = e => { e.target.value = e.target.value.toUpperCase(); };
$('codeForm').onsubmit = e => {
  e.preventDefault();
  location.hash = (e.submitter?.value === 'tv' ? 'tv/' : '') + $('codeInput').value.toUpperCase();
};

/* ---------- Gemensamt ---------- */

function setOnline(up) { online = up; lastHeard = Date.now(); }

function enter() {
  document.documentElement.classList.toggle('tv', role === 'tv');
  const url = `${location.origin}${location.pathname}#${code}`;
  for (const box of document.querySelectorAll('[data-invite]')) {
    const qr = qrcode(0, 'M');
    qr.addData(url); qr.make();
    box.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 12, scalable: true });
    const b = document.createElement('b'), p = document.createElement('p');
    b.textContent = code;
    p.textContent = `Skanna koden, eller öppna ${location.host}${location.pathname} och skriv ${code}.` + (role === 'tv' ? '' : ' TV:n ansluter med samma kod.');
    box.append(b, p);
    if (role !== 'tv') {
      const share = document.createElement('button');
      share.type = 'button'; share.textContent = 'Dela länk';
      share.onclick = async () => {
        try {
          if (navigator.share) await navigator.share({ title: 'Pricken', url });
          else { await navigator.clipboard.writeText(url); share.textContent = 'Länken är kopierad'; }
        } catch (e) { if (e.name !== 'AbortError') p.textContent = url; }
      };
      box.append(share);
      // Dator kopplad till TV:n: öppna TV-bilden i ett eget fönster att dra dit.
      if (role === 'host' && matchMedia('(hover: hover) and (pointer: fine)').matches) {
        const tv = document.createElement('button');
        tv.type = 'button'; tv.textContent = 'Öppna TV-bilden i nytt fönster';
        tv.onclick = () => window.open(`${location.pathname}#tv/${code}`, 'pricken-tv', 'popup,width=1280,height=720');
        box.append(tv);
      }
    }
  }
  if (role === 'tv') {
    map.big = true;
    const full = $('fullscreen'), update = () => { full.hidden = !document.fullscreenEnabled || !!document.fullscreenElement; };
    full.onclick = () => document.documentElement.requestFullscreen().catch(() => { full.hidden = true; });
    document.addEventListener('fullscreenchange', update);
    update();
  }
  lastHeard = Date.now();
  setInterval(() => {
    tickClock();
    const quiet = Date.now() - lastHeard > 9000;
    notice(!online && quiet ? 'Ingen anslutning. Försöker igen …' : role !== 'host' && S && quiet ? 'Tappade kontakten med spelledaren. Väntar …' : '');
  }, 200);
  const awake = () => { if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {}); };
  document.addEventListener('visibilitychange', awake);
  awake();
}

$('zoomIn').onclick = () => map.zoomAt(1.6);
$('zoomOut').onclick = () => map.zoomAt(1 / 1.6);
window.onhashchange = () => location.reload();

const saved = load('pricken-host');
const route = location.hash.slice(1).match(/^(tv\/)?([A-Z2-9]{5})$/i);
if (route) {
  role = route[1] ? 'tv' : 'team';
  code = route[2].toUpperCase();
  follow();
} else {
  getQuestions().then(() => {
    if (location.hash === '#host' && saved) host(saved);
    else {
      show('home');
      if (saved) { $('resume').hidden = false; $('resume').textContent = `Fortsätt spel ${saved.code}`; $('resume').onclick = () => host(saved); }
    }
  }).catch(() => { show('home'); $('toSetup').disabled = true; notice('Frågorna kunde inte laddas. Ladda om sidan.'); });
}
