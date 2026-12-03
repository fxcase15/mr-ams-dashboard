// MR Amsterdam numbers dashboard: Heylo exports -> index.html (aggregates only).
//
//   node build.mjs <folder with members.csv, checkins.csv, payments.csv>
//
// The Heylo CSVs (names, emails, payments) never enter this repo: keep them outside it.
// Intermediate builds that still carry names or per-member rows are written to a temp
// folder and deleted at the end. index.html is only written if the personal-data check passes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseCSV } from './scripts/mr-csv.mjs'
import { lock } from './lock.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const dir = process.argv[2]
if (!process.env.MR_DASH_PASSWORD) { console.error('set MR_DASH_PASSWORD (the captains password)'); process.exit(1) }
if (!dir) { console.error('usage: node build.mjs <heylo exports folder>'); process.exit(1) }
const csv = n => path.join(dir, n + '.csv')
for (const n of ['members', 'checkins', 'payments']) if (!fs.existsSync(csv(n))) { console.error('missing ' + csv(n)); process.exit(1) }
if (path.resolve(dir).startsWith(here)) { console.error('keep the Heylo exports outside this repo'); process.exit(1) }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'mrdash-'))
const appCounts = path.join(dir, 'event-counts.json') // optional: per-event app totals from heylo-reconcile (aggregates only)
const env = fs.existsSync(appCounts) ? { ...process.env, MR_EVENT_COUNTS: appCounts } : process.env
const run = (script, ...args) => execFileSync(process.execPath, [path.join(here, 'scripts', script), ...args], { stdio: ['ignore', 'ignore', 'inherit'], env })
let ok = false
try {
  run('mr-heylo-data.mjs', path.join(here, 'scripts', 'template.html'), csv('members'), csv('checkins'), csv('payments'), path.join(tmp, 'src.html'))
  run('mr-dashboard-retention.mjs', path.join(tmp, 'src.html'), csv('checkins'), path.join(tmp, 'protected.html'))
  run('mr-dashboard-public.mjs', path.join(tmp, 'protected.html'), path.join(tmp, 'public.html'))
  const page = fs.readFileSync(path.join(tmp, 'public.html'), 'utf8')

  // ---- personal-data check ----
  const problems = []
  const a = page.indexOf('window.DATA = ') + 'window.DATA = '.length
  let raw = page.slice(a, page.indexOf('</script>', a)).trim()
  if (raw.endsWith(';')) raw = raw.slice(0, -1)
  const allowed = ['meta', 'events', 'attendanceByMonth', 'memberGrowth', 'years', 'retention']
  for (const k of Object.keys(JSON.parse(raw))) if (!allowed.includes(k)) problems.push('unexpected data field: ' + k)
  const emails = page.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[A-Za-z]{2,}/g) || []
  if (emails.length) problems.push('email-like strings: ' + emails.length)
  const m = parseCSV(fs.readFileSync(csv('members'), 'utf8'))
  const h = Object.fromEntries(m[0].map((x, i) => [x, i]))
  const low = page.toLowerCase()
  let names = 0
  for (const r of m.slice(1)) {
    const full = (r[h.fullName] || '').trim()
    if (full.split(/\s+/).length >= 2 && full.length >= 6 && page.includes(full)) names++
    const e = (r[h.email] || '').toLowerCase()
    if (e && low.includes(e)) problems.push('member email found')
  }
  if (names) problems.push('member full names found: ' + names)
  if (problems.length) { console.error('PERSONAL-DATA CHECK FAILED, index.html not written:\n  ' + problems.join('\n  ')); process.exitCode = 1 }
  else {
    const banner = '<a class="wrapped-banner" href="wrapped/" style="display:flex;align-items:center;justify-content:center;gap:12px;padding:14px 18px;background:linear-gradient(90deg,#7b3cff,#ff4fa3 55%,#ff7a1a);color:#fff;text-decoration:none;font:800 17px/1.2 Bahnschrift,Arial Narrow,system-ui,sans-serif;letter-spacing:.03em;text-transform:uppercase"><span>🎁 MR AMS Wrapped is here</span><span style="background:#d4ff3f;color:#0a0d16;border-radius:999px;padding:6px 14px;font-size:14px">Watch it ▸</span></a>'
    if (!page.includes('<body>')) throw new Error('no <body> in page')
    fs.writeFileSync(path.join(here, 'index.html'), lock(page.replace('<body>', '<body>' + banner), process.env.MR_DASH_PASSWORD, 'MR Amsterdam Numbers'))
    console.log('index.html written (' + Math.round(page.length / 1024) + ' KB), personal-data check passed, password-locked')
    ok = true
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true })
}
if (!ok) process.exit(1)
