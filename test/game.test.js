import test from 'node:test';
import assert from 'node:assert/strict';
import * as G from '../js/game.js';
import { packet, readPackets } from '../js/net.js';

const Q = [
  { kategori: 'A', niva: 1, under: 'x', fraga: 'f1', svar: 'Stockholm', lat: 59.33, lon: 18.07 },
  { kategori: 'A', niva: 2, under: 'x', fraga: 'f2', svar: 'Fiji', lat: -18, lon: 178 },
  { kategori: 'B', niva: 1, under: 'x', fraga: 'f3', svar: 'Paris', lat: 48.86, lon: 2.35 },
];
const id = n => `player${n}.secret${n}`;
const start = (settings = {}) => {
  const g = G.newGame('ABCDE', { level: 0, categories: ['A', 'B'], seconds: 30, target: 2, hostPlays: false, ...settings });
  G.join(g, id(1), ' Ett '); G.join(g, id(2), 'Två');
  return g;
};
const near = q => ({ lat: q.lat + 1, lon: q.lon }), far = q => ({ lat: q.lat + 5, lon: q.lon });

test('avstånd längs jordytan, även över datumlinjen', () => {
  assert.ok(Math.abs(G.km({ lat: 59.33, lon: 18.07 }, { lat: 48.86, lon: 2.35 }) - 1544) < 10);
  assert.ok(G.km({ lat: 0, lon: 179.5 }, { lat: 0, lon: -179.5 }) < 112);
});

test('gå med: trimmat namn, inga dubbletter, högst åtta', () => {
  const g = start();
  assert.equal(g.teams[0].name, 'Ett');
  assert.equal(G.join(g, id(1), 'Igen'), false);
  assert.equal(G.join(g, id(3), '  '), false);
  assert.equal(G.join(g, 'skräp', 'X'), false);
  for (let i = 3; i <= 8; i++) assert.equal(G.join(g, id(i), 'L' + i), true);
  assert.equal(G.join(g, id(9), 'Nio'), false);
});

test('urval på nivå och kategori, och ingen fråga upprepas förrän alla är ställda', () => {
  assert.deepEqual(G.pool(Q, { level: 1, categories: ['A'] }).map(q => q.fraga), ['f1']);
  const g = start(), seen = [];
  for (let i = 0; i < 3; i++) { G.nextQuestion(g, Q, 0); seen.push(g.q.fraga); }
  assert.equal(new Set(seen).size, 3);
  G.nextQuestion(g, Q, 0);
  assert.equal(g.used.length, 1);
});

test('kategorierna är lika vanliga även när en har många fler frågor', () => {
  const many = Array.from({ length: 300 }, (_, i) => ({ ...Q[0], fraga: 'stor' + i }));
  const g = start();
  G.nextQuestion(g, [...many, Q[2]], 0, () => 0.99);
  assert.equal(g.q.kategori, 'B');
  G.nextQuestion(g, [...many, Q[2]], 0, () => 0.99);
  assert.equal(g.q.kategori, 'A');
});

test('svar och markörer läcker inte innan de ska visas', () => {
  const g = start();
  G.nextQuestion(g, Q, 0);
  G.placePin(g, id(1), g.nr, near(g.q), 10);
  let s = JSON.stringify(G.publicState(g, 10));
  assert.ok(!s.includes(g.q.svar) && !s.includes('"lat"') && !s.includes('secret'));
  G.closeTime(g);
  s = G.publicState(g, 10);
  assert.equal(s.answer, null);
  assert.equal(Object.keys(s.pins).length, 1);
});

test('markörer: för sent, fel fråga, okänt lag och ogiltig plats avvisas', () => {
  const g = start();
  G.nextQuestion(g, Q, 0);
  const p = near(g.q);
  assert.equal(G.placePin(g, id(1), g.nr, p, 30000 + G.GRACE_MS + 1), false);
  assert.equal(G.placePin(g, id(1), g.nr - 1, p, 1), false);
  assert.equal(G.placePin(g, 'player1.fel_secret', g.nr, p, 1), false);
  assert.equal(G.placePin(g, id(1), g.nr, { lat: 'x', lon: 1 }, 1), false);
  assert.equal(G.placePin(g, id(1), g.nr, undefined, 1), false);
  assert.equal(G.placePin(g, id(1), g.nr, p, 1), true);
});

test('närmast får poäng, först till målet vinner, lika vid målet spelar vidare', () => {
  const g = start();
  const round = (a, b) => {
    G.nextQuestion(g, Q, 0);
    if (a) G.placePin(g, id(1), g.nr, a(g.q), 1);
    if (b) G.placePin(g, id(2), g.nr, b(g.q), 1);
    G.closeTime(g); G.reveal(g); G.reveal(g);
  };
  round(near, far);
  assert.deepEqual(g.teams.map(t => t.score), [1, 0]);
  round(null, far);
  assert.deepEqual(g.teams.map(t => t.score), [1, 1]);
  round(near, near);
  assert.deepEqual(g.teams.map(t => t.score), [2, 2]);
  assert.equal(g.winner, null);
  round(null, null);
  assert.deepEqual(g.teams.map(t => t.score), [2, 2]);
  round(near, far);
  assert.equal(g.winner, 1);
  G.rematch(g);
  assert.deepEqual([g.winner, g.phase, g.teams.map(t => t.score)], [null, 'lobby', [0, 0]]);
});

test('ny omgång med ändrade inställningar: lagen kvar, poäng noll, värdens lag följer valet', () => {
  const g = start({}), own = id(9);
  g.hostId = own;
  G.nextQuestion(g, Q, 0); G.placePin(g, id(1), g.nr, near(g.q), 1); G.closeTime(g); G.reveal(g);
  const s = { ...g.settings, categories: ['B'], target: 9, hostPlays: true };
  assert.equal(G.configure(g, s, ' '), false);
  assert.equal(g.settings.target, 2);
  assert.equal(G.configure(g, s, 'Värd'), true);
  assert.deepEqual(g.teams.map(t => [t.n, t.name, t.score]), [[1, 'Ett', 0], [2, 'Två', 0], [3, 'Värd', 0]]);
  assert.deepEqual([g.phase, g.settings.target], ['lobby', 9]);
  G.join(g, id(4), 'Fyra');
  G.configure(g, { ...s, hostPlays: false }, '');
  assert.deepEqual(g.teams.map(t => t.n), [1, 2, 4]);
  G.join(g, id(5), 'Fem');
  assert.equal(g.teams.at(-1).n, 3);
  G.nextQuestion(g, Q, 0);
  assert.equal(g.q.kategori, 'B');
});

test('bildfrågor med samma text räknas som olika, och fotografen visas först med svaret', () => {
  const same = ['a.webp', 'b.webp'].map(bild => ({ ...Q[0], bild, foto: 'Foto Grafsson' }));
  const g = start();
  G.nextQuestion(g, same, 0); const first = g.q.bild;
  G.nextQuestion(g, same, 0);
  assert.notEqual(g.q.bild, first);
  const s = G.publicState(g, 0);
  assert.equal(s.q.bild, g.q.bild);
  assert.ok(!JSON.stringify(s).includes('Grafsson'));
  G.closeTime(g); G.reveal(g);
  assert.equal(G.publicState(g, 0).answer.foto, 'Foto Grafsson');
});

test('Svara låser markören, kräver en markör och nollställs till nästa fråga', () => {
  const g = start(), a = { lat: 1, lon: 1 }, b = { lat: 2, lon: 2 };
  G.nextQuestion(g, Q, 0);
  assert.equal(G.placePin(g, id(1), g.nr, null, 1, true), false); // ingen markör än
  G.placePin(g, id(1), g.nr, a, 1);
  assert.equal(G.publicState(g, 1).teams[0].done, false);
  assert.equal(G.placePin(g, id(1), g.nr, b, 1, true), true);
  assert.equal(G.placePin(g, id(1), g.nr, a, 1), false);
  assert.deepEqual(g.pins[1], b);
  assert.equal(G.publicState(g, 1).teams[0].done, true);
  G.nextQuestion(g, Q, 0);
  assert.equal(G.publicState(g, 1).teams[0].done, false);
  G.placePin(g, id(1), g.nr, a, 1);
  assert.equal(G.placePin(g, id(1), g.nr, null, 1, true), true); // omladdad sida
});

test('tiden stoppas först när alla lag har svarat', () => {
  const g = start(), p = { lat: 1, lon: 1 };
  G.nextQuestion(g, Q, 0);
  g.teams.forEach(t => {
    assert.equal(g.phase, 'question');
    G.placePin(g, t.id, g.nr, p, 1);
    assert.equal(g.phase, 'question');
    assert.equal(G.placePin(g, t.id, g.nr, p, 1, true), true);
  });
  assert.equal(g.phase, 'pins');
});

test('MQTT-paket klarar långa och delade meddelanden', () => {
  const body = new Uint8Array(300).fill(7), two = [...packet(0x30, body), ...packet(0xd0, [])];
  const got = [];
  const rest = readPackets(new Uint8Array(two.slice(0, 200)), (h, b) => got.push([h, b.length]));
  assert.equal(got.length, 0);
  readPackets(new Uint8Array([...rest, ...two.slice(200)]), (h, b) => got.push([h, b.length]));
  assert.deepEqual(got, [[0x30, 300], [0xd0, 0]]);
});
