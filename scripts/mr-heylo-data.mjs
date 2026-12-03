// Turns the three Heylo exports into a dashboard source HTML (still with names in DATA,
// for in-memory crew matching only) that scripts/mr-dashboard-retention.mjs then anonymises.
//
//   node scripts/mr-heylo-data.mjs <template.html> <members.csv> <checkins.csv> <payments.csv> <out-source.html>
//
// <template.html> = the pre-anonymisation dashboard build (`git show da5840a:public/mrdashboard.html`);
// only its window.DATA is replaced. Heylo exports: Settings > Export > Member list / Check-in logs / Payments
// (each arrives by email as a storage.googleapis.com CSV link).
import fs from 'node:fs'
import { parseCSV } from './mr-csv.mjs'

const [tpl, membersCsv, checkinsCsv, paymentsCsv, out] = process.argv.slice(2)
if (!out) {
  console.error('usage: node scripts/mr-heylo-data.mjs <template.html> <members.csv> <checkins.csv> <payments.csv> <out-source.html>')
  process.exit(1)
}

const dmy = s => { // 20/4/2023 -> 2023-04-20
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s || '')
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null
}
const mdy = s => { // 1/13/2026 -> 2026-01-13
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s || '')
  return m ? `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}` : null
}
const r2 = n => Math.round(n * 100) / 100

/* members */
const mRows = parseCSV(fs.readFileSync(membersCsv, 'utf8'))
const mh = Object.fromEntries(mRows[0].map((h, i) => [h, i]))
const members = mRows.slice(1).map(r => {
  const since = dmy(r[mh.memberSince])
  return {
    n: r[mh.fullName], e: r[mh.email], since, sinceMonth: since ? since.slice(0, 7) : null,
    last: dmy(r[mh.lastActive]), inactive: r[mh.inactive] === '1',
    ea: +r[mh.eventsAttended] || 0, eh: +r[mh.eventsHosted] || 0,
    admin: r[mh.isAdmin] === '1' || /true/i.test(r[mh.isAdmin]), rep: r[mh.isGroupRep] === '1' || /true/i.test(r[mh.isGroupRep]),
    status: r[mh.membershipStatus] || '', tier: r[mh.membershipTier] || '', inv: r[mh.invitedBy] || '',
  }
})

/* payments */
const pRows = parseCSV(fs.readFileSync(paymentsCsv, 'utf8'))
const ph = Object.fromEntries(pRows[0].map((h, i) => [h, i]))
const payments = pRows.slice(1).map(r => {
  const date = mdy(r[ph.paymentDate])
  return {
    payer: r[ph.payerName], email: r[ph.email], date, month: date ? date.slice(0, 7) : null,
    type: r[ph.paymentType], amount: +r[ph.payment] || 0, net: +r[ph.netPaymentAmount] || 0, fees: +r[ph.netFees] || 0,
    event: r[ph.eventName] || '', plan: r[ph.currentMembershipPlan] || '', currency: (r[ph.currency] || 'eur').toUpperCase(),
  }
}).sort((a, b) => (b.date || '').localeCompare(a.date || ''))

/* check-ins -> events */
const cRows = parseCSV(fs.readFileSync(checkinsCsv, 'utf8'))
const titles = cRows[0].slice(1), dates = cRows[1].slice(1)
const counts = dates.map(() => 0)
cRows.slice(2).forEach(r => { for (let i = 1; i < r.length; i++) if (r[i] === '1') counts[i - 1]++ })
// Heylo's check-in export only has current members; the app total per event (guests, visitors, hosts) wins when known
if (process.env.MR_EVENT_COUNTS && fs.existsSync(process.env.MR_EVENT_COUNTS)) {
  const app = JSON.parse(fs.readFileSync(process.env.MR_EVENT_COUNTS, 'utf8'))
  titles.forEach((t, i) => { if (app[t] != null) counts[i] = app[t] })
}
const events = dates.map((d, i) => ({ name: titles[i].replace(/\s*\(\d{4}-\d{2}-\d{2}\)\s*$/, ''), date: d, count: counts[i] }))
  .sort((a, b) => b.date.localeCompare(a.date))

/* aggregates */
const sum = (a, k) => r2(a.reduce((s, x) => s + x[k], 0))
const monthsOf = (arr, key) => [...new Set(arr.map(x => x[key]).filter(Boolean))].sort()
const growthMonths = monthsOf(members, 'sinceMonth')
let cum = 0
const memberGrowth = []
for (const mo of growthMonths) { const joined = members.filter(m => m.sinceMonth === mo).length; cum += joined; memberGrowth.push({ month: mo, joined, cumulative: cum }) }
const tally = (arr, f) => arr.reduce((o, x) => { const k = f(x) || 'none'; o[k] = (o[k] || 0) + 1; return o }, {})
const revMonths = monthsOf(payments, 'month')
const revenueByMonth = revMonths.map(mo => {
  const g = payments.filter(p => p.month === mo)
  const byType = {}
  g.forEach(p => { byType[p.type] = r2((byType[p.type] || 0) + p.amount) })
  return { month: mo, amount: sum(g, 'amount'), net: sum(g, 'net'), fees: sum(g, 'fees'), count: g.length, byType }
})
const attMonths = monthsOf(events.map(e => ({ m: e.date.slice(0, 7) })), 'm')
const attendanceByMonth = attMonths.map(mo => {
  const g = events.filter(e => e.date.startsWith(mo))
  return { month: mo, attendees: g.reduce((s, e) => s + e.count, 0), events: g.length }
})
const typeCounts = tally(payments, p => p.type)
const typeAmounts = {}
payments.forEach(p => { typeAmounts[p.type] = r2((typeAmounts[p.type] || 0) + p.amount) })
const eventDates = events.map(e => e.date).sort()

const D = {
  meta: {
    generated: new Date().toISOString(), memberCount: members.length,
    activeMembers: members.filter(m => !m.inactive).length, inactiveMembers: members.filter(m => m.inactive).length,
    eventCount: events.length, totalCheckIns: counts.reduce((a, b) => a + b, 0),
    totalAmount: sum(payments, 'amount'), totalNet: sum(payments, 'net'), totalFees: sum(payments, 'fees'),
    paymentCount: payments.length, firstEventDate: eventDates[0], lastEventDate: eventDates.at(-1),
  },
  members, payments, events, memberGrowth,
  statusCounts: tally(members, m => m.status),
  tierCounts: tally(members, m => m.tier),
  revenueByMonth, paymentTypeCounts: typeCounts, paymentTypeAmounts: typeAmounts,
  planCounts: tally(payments, p => p.plan),
  attendanceByMonth,
  topEvents: [...events].sort((a, b) => b.count - a.count).slice(0, 15),
  years: [...new Set(events.map(e => e.date.slice(0, 4)))].sort(),
}

let html = fs.readFileSync(tpl, 'utf8')
const s = html.indexOf('window.DATA = ') + 'window.DATA = '.length
const e = html.indexOf('</script>', s)
html = html.slice(0, s) + JSON.stringify(D) + ';\n' + html.slice(e)
// freshness banner: everything is refreshed together now
html = html.replace(/attendance &amp; check-ins refreshed[^<]*/, () => {
  const d = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  return `members, attendance, check-ins and payments all refreshed ${d} from Heylo.`
})
fs.writeFileSync(out, html)
console.log('members', members.length, '| payments', payments.length, '| events', events.length, '| check-ins', D.meta.totalCheckIns, '| last event', D.meta.lastEventDate)
