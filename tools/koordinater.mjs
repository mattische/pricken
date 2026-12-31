// Fyller i lat/lon för frågor som bara har "plats" (artikelnamn på engelska Wikipedia).
import { readFile, writeFile } from 'node:fs/promises';

const dir = new URL('../questions/', import.meta.url);
const missing = [];
for (const name of JSON.parse(await readFile(new URL('index.json', dir)))) {
  const file = new URL(name + '.json', dir), data = JSON.parse(await readFile(file));
  const todo = data.fragor.filter(q => q.lat === undefined);
  for (let i = 0; i < todo.length; i += 50) {
    const part = todo.slice(i, i + 50);
    const url = 'https://en.wikipedia.org/w/api.php?' + new URLSearchParams({
      action: 'query', format: 'json', formatversion: 2, prop: 'coordinates', colimit: 'max', redirects: 1,
      titles: [...new Set(part.map(q => q.plats))].join('|'),
    });
    const r = await fetch(url, { headers: { 'User-Agent': 'quiz-coordinates/1.0' } });
    if (!r.ok) throw new Error(`Wikipedia svarade ${r.status}`);
    const { query } = await r.json();
    const follow = (list, t) => list?.find(x => x.from === t)?.to ?? t;
    for (const q of part) {
      const title = follow(query.redirects, follow(query.normalized, q.plats));
      const c = query.pages.find(p => p.title === title)?.coordinates?.[0];
      if (!c) { missing.push(`${name}: ${q.plats} (${q.fraga})`); continue; }
      q.lat = +c.lat.toFixed(4); q.lon = +c.lon.toFixed(4);
      console.log(`${q.plats.padEnd(36)} ${q.lat}, ${q.lon}`);
    }
  }
  if (todo.length) await writeFile(file, `{\n  "kategori": ${JSON.stringify(data.kategori)},\n  "fragor": [\n${data.fragor.map(q => '    ' + JSON.stringify(q)).join(',\n')}\n  ]\n}\n`);
}
if (missing.length) { console.error('\nSaknar koordinater, byt "plats" eller skriv lat/lon själv:\n' + missing.join('\n')); process.exitCode = 1; }
