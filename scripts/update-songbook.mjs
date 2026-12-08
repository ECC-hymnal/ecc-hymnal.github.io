// Pulls songs, lyrics and Sunday song lists from Planning Center
// and writes them into index.html. Run by .github/workflows/update-songbook.yml.
import { readFileSync, writeFileSync } from 'node:fs';

const API = 'https://api.planningcenteronline.com/services/v2';
const SERVICE_TYPE = '1373768'; // Sunday Service
const { PCO_APP_ID, PCO_SECRET } = process.env;
if (!PCO_APP_ID || !PCO_SECRET) throw new Error('Missing PCO_APP_ID or PCO_SECRET secret');
const AUTH = 'Basic ' + Buffer.from(`${PCO_APP_ID}:${PCO_SECRET}`).toString('base64');
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function get(url) {
  for (let tries = 0; ; tries++) {
    const r = await fetch(url, { headers: { Authorization: AUTH } });
    if (r.status === 429 && tries < 10) { await sleep(1000 * (+r.headers.get('Retry-After') || 5)); continue; }
    if (!r.ok) throw new Error(`${r.status} ${r.statusText} for ${url}`);
    await sleep(220); // stay under Planning Center's 100 requests / 20 seconds
    return r.json();
  }
}
async function all(url) {
  let out = [];
  while (url) { const j = await get(url); out = out.concat(j.data); url = j.links?.next; }
  return out;
}

// Songs: every song not hidden in the library that has lyrics on an arrangement.
const songs = (await all(`${API}/songs?per_page=100`)).filter(s => !s.attributes.hidden);
const data = [];
for (const s of songs) {
  const arrs = await all(`${API}/songs/${s.id}/arrangements?per_page=100`);
  const ly = arrs.map(a => (a.attributes.lyrics || '').trim()).find(Boolean);
  if (!ly) continue;
  const a = (s.attributes.author || '').replace(/^\s*Author:\s*/i, '').trim();
  data.push({ id: s.id, t: s.attributes.title.trim(), a, ly });
}
data.sort((x, y) => x.t.toLowerCase() < y.t.toLowerCase() ? -1 : x.t.toLowerCase() > y.t.toLowerCase() ? 1 : 0);
data.forEach((d, i) => { d.n = i + 1; });

// Sunday plans: the last 2 held and the next 12 scheduled, with songs in plan order.
const plansUrl = `${API}/service_types/${SERVICE_TYPE}/plans`;
const past = (await get(`${plansUrl}?filter=past&order=-sort_date&per_page=2`)).data;
const future = (await get(`${plansUrl}?filter=future&order=sort_date&per_page=12`)).data;
const plans = [...past.reverse(), ...future];
const known = new Set(data.map(d => d.id));
const PLANS = [];
for (const p of plans) {
  const items = await all(`${plansUrl}/${p.id}/items?per_page=100`);
  const ids = items
    .filter(i => i.attributes.item_type === 'song' && i.relationships?.song?.data)
    .map(i => i.relationships.song.data.id)
    .filter(id => known.has(id));
  PLANS.push({ d: p.attributes.sort_date.slice(0, 10), songs: ids });
}

let html = readFileSync('index.html', 'utf8');
const before = html;
html = html.replace(/const DATA = \[.*?\];\n/s, () => `const DATA = ${JSON.stringify(data)};\n`);
html = html.replace(/const PLANS = \[.*?\];\n/s, () => `const PLANS = ${JSON.stringify(PLANS)};\n`);
if (!html.includes('const PLANS = ') || !html.includes('const DATA = ')) throw new Error('index.html markers not found');
writeFileSync('index.html', html);
console.log(`${data.length} songs, ${PLANS.length} Sundays (${PLANS[0]?.d} to ${PLANS.at(-1)?.d}). ${html === before ? 'No changes.' : 'Updated index.html.'}`);
