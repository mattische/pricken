import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const dir = new URL('../questions/', import.meta.url);
const read = f => JSON.parse(readFileSync(new URL(f, dir)));
const index = read('index.json');

test('index.json listar exakt de filer som finns', () => {
  assert.deepEqual([...index].sort(), readdirSync(dir).filter(f => f !== 'index.json').map(f => f.replace(/\.json$/, '')).sort());
});

test('alla frågor är kompletta', () => {
  const seen = new Set();
  for (const name of index) {
    const { kategori, fragor } = read(name + '.json');
    assert.ok(kategori && fragor.length, name);
    for (const q of fragor) {
      const where = `${name}: ${q.fraga}`;
      for (const f of ['under', 'fraga', 'svar']) assert.ok(typeof q[f] === 'string' && q[f].trim(), `${where} saknar "${f}"`);
      assert.ok([1, 2, 3].includes(q.niva), `${where}: "niva" ska vara 1, 2 eller 3`);
      assert.ok(q.lat > -60 && q.lat < 84 && Math.abs(q.lon) <= 180, `${where}: lat/lon saknas eller ligger utanför kartan (kör "npm run koordinater")`);
      const key = q.fraga + (q.bild ?? '');
      assert.ok(!seen.has(key), `${where} finns två gånger`);
      seen.add(key);
      if (q.bild) {
        const size = statSync(new URL('../bilder/' + q.bild, import.meta.url), { throwIfNoEntry: false })?.size;
        assert.ok(size, `${where}: bilden bilder/${q.bild} finns inte`);
        assert.ok(size < 400_000, `${where}: bilden bilder/${q.bild} är större än 400 kB`);
        assert.ok(q.foto?.trim(), `${where}: "foto" (fotograf och licens) saknas`);
      }
    }
  }
});
