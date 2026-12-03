// Wrapped numbers from the Heylo exports -> data.json (aggregates only, small groups suppressed).
//   node wrapped/build-data.mjs <heylo exports folder> [year]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseCSV } from '../scripts/mr-csv.mjs'
import { lock } from '../lock.mjs'
const here = path.dirname(fileURLToPath(import.meta.url))
const [dir, Y = '2026'] = process.argv.slice(2)
if (!process.env.MR_DASH_PASSWORD) { console.error('set MR_DASH_PASSWORD (the captains password)'); process.exit(1) }
if (!dir) { console.error('usage: node wrapped/build-data.mjs <exports folder> [year]'); process.exit(1) }
const read = n => parseCSV(fs.readFileSync(path.join(dir, n + '.csv'), 'utf8'))
const c = read('checkins'), m = read('members')
const T = c[0].slice(1).map(t => t.replace(/\s*\(\d{4}-\d\d-\d\d\)\s*$/, '')), Ds = c[1].slice(1), R = c.slice(2)
const h = Object.fromEntries(m[0].map((x, i) => [x, i]))
const crew = new Set(m.slice(1).filter(r => (+r[h.eventsHosted] || 0) > 0 || /1|true/i.test(r[h.isAdmin])).map(r => r[h.fullName]))
const idx = Ds.map((d, i) => d.startsWith(Y) && !/CANCELLED/i.test(T[i]) ? i : -1).filter(i => i >= 0)
// per-event app totals (guests, visitors, hosts included) from heylo-reconcile, when present
const appCounts = fs.existsSync(path.join(dir, 'event-counts.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'event-counts.json'), 'utf8')) : {}
const cnt = i => appCounts[c[0][i + 1]] ?? R.filter(r => r[i + 1] === '1').length
const ev = idx.map(i => ({ name: T[i], date: Ds[i], count: cnt(i) }))
const isWed = e => /bootcamp/i.test(e.name), isMon = e => /long run/i.test(e.name) && !isWed(e)
const avg = a => Math.round(a.reduce((s, e) => s + e.count, 0) / a.length)
const wed = ev.filter(isWed), mon = ev.filter(isMon), other = ev.filter(e => !isWed(e) && !isMon(e))
const themed = wed.filter(e => /halloween|ADE|pink|rep your|shake|rooftop|dj set|women|valentine|glow|bring a friend/i.test(e.name))
const months = {}; ev.forEach(e => { const k = e.date.slice(5, 7); months[k] = (months[k] || 0) + e.count })
let km = 0; ev.forEach(e => { const x = /(\d+)\s*KM/i.exec(e.name); if (x) km += +x[1] * e.count })
const per = R.filter(r => !crew.has(r[0])).map(r => idx.filter(i => r[i + 1] === '1').length).filter(n => n > 0)
const atLeast = k => per.filter(n => n >= k).length
const firstEver = R.filter(r => { const d = Ds.filter((_, i) => r[i + 1] === '1').sort()[0]; return d && d.startsWith(Y) }).length
const unique = R.filter(r => idx.some(i => r[i + 1] === '1')).length
const joined = m.slice(1).filter(r => new RegExp('/' + Y).test(r[h.memberSince]))
const songCol = m[0].findIndex(x => /song/i.test(x)), townCol = m[0].findIndex(x => /hometown/i.test(x))
const norm = s => (s || '').toLowerCase().replace(/[^\p{L}\p{N} ]/gu, ' ').replace(/\s+/g, ' ').trim()
const songs = m.slice(1).map(r => norm(r[songCol])).filter(Boolean)
const towns = new Set(m.slice(1).map(r => norm(r[townCol])).filter(Boolean))
const tiger = songs.filter(s => s.includes('eye of the tiger')).length
const technoHouse = songs.filter(s => /techno|house|drum n bass|dnb/.test(s)).length
const marathon = ev.filter(e => /marathon/i.test(e.name) && e.date.slice(5, 7) === '10')
const prev = Ds.map((d, i) => d.startsWith(String(+Y - 1)) && !/CANCELLED/i.test(T[i]) ? i : -1).filter(i => i >= 0)
const top = [...ev].sort((a, b) => b.count - a.count)
const data = {
  year: Y, asOf: ev.map(e => e.date).sort().pop(),
  runs: ev.length, checkins: ev.reduce((s, e) => s + e.count, 0), prevCheckins: prev.reduce((s, i) => s + cnt(i), 0), prevRuns: prev.length,
  uniqueRunners: unique, firstTimers: firstEver, kmAtLeast: km,
  topEvents: top.slice(0, 5),
  wednesday: { sessions: wed.length, avg: avg(wed) }, monday: { sessions: mon.length, avg: avg(mon) },
  months, specialOneOffs: other.length, themedWednesdays: themed.length,
  marathon: marathon.map(e => ({ name: e.name, date: e.date, count: e.count })),
  loyal: { tenPlus: atLeast(10), twentyPlus: atLeast(20), thirtyPlus: atLeast(30) },
  newMembers: joined.length, newMembersWhoRan: joined.filter(r => +r[h.eventsAttended] > 0).length,
  anthem: { title: 'Eye of the Tiger', votes: tiger, songAnswers: songs.length, technoHouse },
  hometowns: towns.size,
  captains: {
    count: m.slice(1).filter(r => (/captain/i.test(r[h.roles] || '') || /captain|city lead/i.test(r[h.title] || '')) && (r[h.lastActive] || '').includes('/' + Y)).length,
  },
  songs: JSON.parse(fs.readFileSync(path.join(here, 'songs.json'), 'utf8')),
}
// guard: nothing below 3 people is published, no member strings
for (const [k, v] of Object.entries(data.loyal)) if (v < 3) data.loyal[k] = null
const out = JSON.stringify(data, null, 1)
const low = out.toLowerCase()
for (const r of m.slice(1)) {
  const full = (r[h.fullName] || '').trim(), e = (r[h.email] || '').toLowerCase()
  if ((full.split(/\s+/).length >= 2 && full.length >= 6 && out.includes(full)) || (e && low.includes(e))) { console.error('personal data found, not written'); process.exit(1) }
}
fs.writeFileSync(path.join(here, 'data.json'), out) // local only (gitignored), for exporting PNGs from src.html
const page = fs.readFileSync(path.join(here, 'src.html'), 'utf8').replace('<script>', '<script>window.WRAPPED_DATA = ' + JSON.stringify(data) + ';</script>\n<script>')
fs.writeFileSync(path.join(here, 'index.html'), lock(page, process.env.MR_DASH_PASSWORD, 'MR AMS Wrapped ' + Y))
console.log('wrapped/index.html written, password-locked')
