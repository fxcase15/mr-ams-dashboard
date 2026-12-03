// Builds the anonymised + retention version of public/mrdashboard.html.
//
//   node scripts/mr-dashboard-retention.mjs <source.html> <heylo-attendance.csv> <out.html>
//
// <source.html> is a dashboard build that still carries member names/emails in
// window.DATA (e.g. `git show da5840a:public/mrdashboard.html`). The names are only
// used in memory to flag crew (captains/hosts) so their role check-ins don't count as
// retention; nothing identifying is written to <out.html>.
//
// <heylo-attendance.csv> is the Heylo attendance export: row 1 quoted titles, row 2
// ISO dates, then one row per member with 1/0 per event.
import fs from 'node:fs'
import { parseCSV } from './mr-csv.mjs'

const [src, csvPath, out] = process.argv.slice(2)
if (!src || !csvPath || !out) {
  console.error('usage: node scripts/mr-dashboard-retention.mjs <source.html> <heylo.csv> <out.html>')
  process.exit(1)
}

let html = fs.readFileSync(src, 'utf8')

/* ---------- parse window.DATA ---------- */
const dStart = html.indexOf('window.DATA = ') + 'window.DATA = '.length
const dEnd = html.indexOf('</script>', dStart)
let raw = html.slice(dStart, dEnd).trim()
if (raw.endsWith(';')) raw = raw.slice(0, -1)
const D = JSON.parse(raw)

/* ---------- attendance matrix ---------- */
const csvRows = parseCSV(fs.readFileSync(csvPath, 'utf8'))
const dates = csvRows[1].slice(1)
const rows = csvRows.slice(2)
const dayNum = iso => Math.floor(Date.parse(iso + 'T12:00:00Z') / 86400000)
const evDay = dates.map(dayNum)
const lastDay = Math.max(...evDay)
const lastISO = dates.reduce((a, b) => (a > b ? a : b))
const isoOf = n => new Date(n * 86400000).toISOString().slice(0, 10)

// crew = roster admins + anyone who has hosted events, matched by unique display name
const nameCount = {}
rows.forEach(r => { nameCount[r[0]] = (nameCount[r[0]] || 0) + 1 })
const crewNames = new Set(D.members.filter(m => m.admin || m.eh > 0).map(m => m.n))
let crewExcluded = 0

const people = [] // { days: sorted day numbers }
const everyone = []
rows.forEach(r => {
  const days = []
  for (let i = 1; i < r.length; i++) if (r[i] === '1') days.push(evDay[i - 1])
  if (!days.length) return
  days.sort((a, b) => a - b)
  everyone.push(days)
  if (crewNames.has(r[0]) && nameCount[r[0]] === 1) { crewExcluded++; return }
  people.push(days)
})

/* ---------- retention metrics ---------- */
const ym = n => isoOf(n).slice(0, 7)
const monthEnd = mo => {
  const [y, m] = mo.split('-').map(Number)
  return Math.min(dayNum(new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10)), lastDay)
}

// Active base: attended >= 1 event in the trailing 90 / 30 days at each month end
const firstDay = Math.min(...evDay)
const months = []
for (let d = new Date(Date.UTC(2023, 1, 1)); ; d.setUTCMonth(d.getUTCMonth() + 1)) {
  const mo = d.toISOString().slice(0, 7)
  if (mo > lastISO.slice(0, 7)) break
  months.push(mo)
}
const active = { d90: {}, d30: {} }
months.forEach(mo => {
  const end = monthEnd(mo)
  if (end - 89 >= firstDay) {
    active.d90[mo] = people.filter(p => p.some(d => d > end - 90 && d <= end)).length
  }
  if (end - 29 >= firstDay) {
    active.d30[mo] = people.filter(p => p.some(d => d > end - 30 && d <= end)).length
  }
})

// New faces per month (first-ever attendance)
const newFaces = {}
people.forEach(p => { const mo = ym(p[0]); newFaces[mo] = (newFaces[mo] || 0) + 1 })

// Cohort heat table: first-attendance quarter x 30-day blocks since first run
const quarterOf = n => { const s = isoOf(n); return s.slice(0, 4) + ' Q' + (Math.floor((+s.slice(5, 7) - 1) / 3) + 1) }
const qEndDay = q => { const y = +q.slice(0, 4), qq = +q.slice(-1); return dayNum(new Date(Date.UTC(y, qq * 3, 0)).toISOString().slice(0, 10)) }
const cohortMap = {}
people.forEach(p => { (cohortMap[quarterOf(p[0])] = cohortMap[quarterOf(p[0])] || []).push(p) })
const BLOCKS = 12
const cohorts = Object.keys(cohortMap).sort().map(q => {
  const grp = cohortMap[q]
  const cells = []
  for (let k = 1; k <= BLOCKS; k++) {
    if (lastDay < qEndDay(q) + 30 * k + 29) { cells.push(null); continue }
    const n = grp.filter(p => p.some(d => Math.floor((d - p[0]) / 30) === k)).length
    cells.push(Math.round((n / grp.length) * 1000) / 10)
  }
  return { label: q, size: grp.length, cells }
})

// Return rates by year of first run
const byFirstYear = {}
people.forEach(p => { const y = isoOf(p[0]).slice(0, 4); (byFirstYear[y] = byFirstYear[y] || []).push(p) })
const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null)
const returns = Object.keys(byFirstYear).sort().map(y => {
  const grp = byFirstYear[y]
  const m30 = grp.filter(p => p[0] + 30 <= lastDay)
  const m90 = grp.filter(p => p[0] + 120 <= lastDay)
  const m60 = grp.filter(p => p[0] + 60 <= lastDay)
  return {
    year: y,
    size: grp.length,
    r30: pct(m30.filter(p => p.some(d => d - p[0] >= 1 && d - p[0] <= 30)).length, m30.length),
    r90: pct(m90.filter(p => p.some(d => d - p[0] >= 61 && d - p[0] <= 120)).length, m90.length),
    oneAndDone: pct(m60.filter(p => p.length === 1).length, m60.length),
  }
})
const matured = people.filter(p => p[0] + 60 <= lastDay)
const overall = {
  r30: pct(people.filter(p => p[0] + 30 <= lastDay && p.some(d => d - p[0] >= 1 && d - p[0] <= 30)).length,
           people.filter(p => p[0] + 30 <= lastDay).length),
  r90: pct(people.filter(p => p[0] + 120 <= lastDay && p.some(d => d - p[0] >= 61 && d - p[0] <= 120)).length,
           people.filter(p => p[0] + 120 <= lastDay).length),
  oneAndDone: pct(matured.filter(p => p.length === 1).length, matured.length),
}

// Frequency + core
const buckets = [['1 run', 1, 1], ['2 runs', 2, 2], ['3–4 runs', 3, 4], ['5–9 runs', 5, 9], ['10–24 runs', 10, 24], ['25+ runs', 25, Infinity]]
const totalCheckins = people.reduce((s, p) => s + p.length, 0)
const freq = buckets.map(([label, lo, hi]) => {
  const g = people.filter(p => p.length >= lo && p.length <= hi)
  return { label, people: g.length, pPeople: pct(g.length, people.length), pCheckins: pct(g.reduce((s, p) => s + p.length, 0), totalCheckins) }
})
const core = people.filter(p => p.length >= 25)
const coreStats = { people: core.length, pPeople: pct(core.length, people.length), pCheckins: pct(core.reduce((s, p) => s + p.length, 0), totalCheckins) }

// Year-on-year reach, Jan-Aug so 2026 is comparable (everyone incl. crew, like the headline numbers)
const yoy = ['2023', '2024', '2025', '2026'].map(y => {
  const inWin = d => isoOf(d) >= y + '-01-01' && isoOf(d) <= y + '-08-31'
  const sessions = evDay.filter(inWin).length
  const uniq = everyone.filter(p => p.some(inWin)).length
  const checkins = everyone.reduce((s, p) => s + p.filter(inWin).length, 0)
  const wed = D.events.filter(e => e.date >= y + '-01-01' && e.date <= y + '-08-31' && new Date(e.date + 'T12:00:00Z').getUTCDay() === 3)
  const wedAvg = wed.length ? Math.round(wed.reduce((s, e) => s + e.count, 0) / wed.length) : 0
  return { year: y, sessions, wedSessions: wed.length, wedAvg, unique: uniq, avg: sessions ? Math.round(checkins / sessions) : 0 }
})

D.retention = {
  asOf: lastISO,
  people: people.length,
  crewExcluded,
  active,
  newFaces,
  cohorts,
  returns,
  overall,
  freq,
  core: coreStats,
  yoy,
}

/* ---------- anonymise ---------- */
D.members = D.members
  .slice()
  .sort((a, b) => (a.since || '').localeCompare(b.since || ''))
  .map((m, i) => ({
    id: 'M' + String(i + 1).padStart(4, '0'),
    since: m.since, sinceMonth: m.sinceMonth, last: m.last, inactive: m.inactive,
    ea: m.ea, eh: m.eh, admin: m.admin, rep: m.rep, status: m.status, tier: m.tier,
  }))
D.payments = D.payments.map(p => ({
  date: p.date, month: p.month, type: p.type, amount: p.amount, net: p.net, fees: p.fees,
  event: p.event, plan: p.plan, currency: p.currency,
}))
for (const k of ['topInviters', 'topPayers', 'topAttendeesFromLog', 'topAttendeesByYear', 'topHosts']) delete D[k]

/* ---------- write DATA back ---------- */
html = html.slice(0, dStart) + JSON.stringify(D) + ';\n' + html.slice(dEnd)

/* ---------- UI patches ---------- */
function replaceOnce(from, to) {
  const i = html.indexOf(from)
  if (i < 0 || html.indexOf(from, i + 1) >= 0) throw new Error('patch anchor not unique/found: ' + from.slice(0, 70))
  html = html.slice(0, i) + to + html.slice(i + from.length)
}

// freshness banner
{
  const re = /(Data freshness —<\/strong>\s*)([^<]*)/
  if (!re.test(html)) throw new Error('freshness banner not found')
  html = html.replace(re, (_, a, b) => a + b.trim() + ' Names and email addresses have been removed from this page: members and payers appear only as anonymous IDs.')
}

// drop the three name leaderboards; Event Mix goes full width
const tStart = html.indexOf('    <div class="grid2">\n      <div class="panel">\n        <div class="panel-head">\n          <div>\n            <div class="panel-title">Top Attendees</div>')
const tEndMarker = '    <div class="grid2">\n      <div class="panel">\n        <div class="panel-head">\n          <div>\n            <div class="panel-title">Top Crew</div>'
const tEnd = html.indexOf(tEndMarker)
if (tStart < 0 || tEnd < 0 || tEnd < tStart) throw new Error('could not locate name panels')
html = html.slice(0, tStart) + html.slice(tEnd)
const crewPanelStart = html.indexOf('      <div class="panel">\n        <div class="panel-head">\n          <div>\n            <div class="panel-title">Top Crew</div>')
const mixStart = html.indexOf('      <div class="panel">\n        <div class="panel-head">\n          <div>\n            <div class="panel-title">Event Mix</div>')
if (crewPanelStart < 0 || mixStart < crewPanelStart) throw new Error('could not locate crew panel')
html = html.slice(0, crewPanelStart) + html.slice(mixStart)
replaceOnce('    <div class="grid2">\n      <div class="panel">\n        <div class="panel-head">\n          <div>\n            <div class="panel-title">Event Mix</div>',
            '    <div class="grid2" style="grid-template-columns:1fr">\n      <div class="panel">\n        <div class="panel-head">\n          <div>\n            <div class="panel-title">Event Mix</div>')

// retention section goes right before the data tabs
replaceOnce(
  '  <section class="section-gap">\n    <div class="tabs" id="tabs">',
  `  <section class="section-gap" id="retentionSection">
    <div class="panel">
      <div class="panel-head">
        <div>
          <div class="panel-title">Retention</div>
          <div class="panel-sub" id="retSub"></div>
        </div>
      </div>
      <section class="bibs" id="retBibs" style="padding-top:4px"></section>
    </div>

    <div class="grid2" style="grid-template-columns:1fr">
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Active Runners (90 days)</div>
            <div class="panel-sub">People with at least one check-in in the 90 days up to each month-end</div>
          </div>
        </div>
        <div class="legend" id="retActiveLegend"></div>
        <div class="chart-wrap" id="retActiveChart"></div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">New Faces by Month</div>
            <div class="panel-sub">First-ever check-in, one line per year</div>
          </div>
        </div>
        <div class="legend" id="retNewLegend"></div>
        <div class="chart-wrap" id="retNewChart"></div>
      </div>
    </div>

    <div class="panel" style="margin-top:14px">
      <div class="panel-head">
        <div>
          <div class="panel-title">Cohort Retention</div>
          <div class="panel-sub">Share of each quarter's new faces who came back, by 30-day block after their first run (blank = not enough time yet)</div>
        </div>
      </div>
      <div class="ret-scroll" id="retCohorts"></div>
    </div>

    <div class="grid2">
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">Coming Back, by Year of First Run</div>
            <div class="panel-sub">% of new faces who returned within 30 days, were still around at 3 months, or never came back</div>
          </div>
        </div>
        <div id="retReturns"></div>
      </div>
      <div class="panel">
        <div class="panel-head">
          <div>
            <div class="panel-title">How Often People Come</div>
            <div class="panel-sub">Runners by number of check-ins, and the share of all check-ins they account for</div>
          </div>
        </div>
        <div id="retFreq"></div>
      </div>
    </div>

    <div class="panel" style="margin-top:14px">
      <div class="panel-head">
        <div>
          <div class="panel-title">Reach, Jan–Aug by Year</div>
          <div class="panel-sub">Sessions include the Monday long runs, which only appear in the data from 2026 (about 15 people each), so the average per session drops while the Wednesday average holds.</div>
        </div>
      </div>
      <div id="retYoy"></div>
    </div>
    <div class="ret-note" id="retNote"></div>
  </section>

  <section class="section-gap">
    <div class="tabs" id="tabs">`
)

// css
replaceOnce('</style>',
`.ret-scroll{overflow:auto;}
.ret-table{width:100%; border-collapse:separate; border-spacing:3px; font-family:var(--font-mono); font-size:11.5px;}
.ret-table th{font-weight:500; color:var(--text-muted); text-align:center; padding:2px 4px; white-space:nowrap;}
.ret-table th.l, .ret-table td.l{text-align:left; white-space:nowrap; color:var(--text-secondary);}
.ret-table td{text-align:center; padding:7px 4px; border-radius:4px; min-width:42px; font-variant-numeric:tabular-nums;}
.ret-simple{width:100%; border-collapse:collapse; font-size:13px;}
.ret-simple th{font-weight:500; color:var(--text-muted); text-align:right; padding:6px 10px; font-size:11px; text-transform:uppercase; letter-spacing:0.08em;}
.ret-simple th:first-child, .ret-simple td:first-child{text-align:left;}
.ret-simple td{padding:8px 10px; text-align:right; border-top:1px solid var(--grid); font-family:var(--font-mono); font-variant-numeric:tabular-nums;}
.ret-note{font-size:12px; line-height:1.55; color:var(--text-muted); margin-top:12px; padding:0 4px;}
.ret-small{font-size:11px; color:var(--text-muted);}
#retentionSection .panel{min-width:0;}
#retReturns, #retFreq, #retYoy{overflow-x:auto;}
@media (max-width:900px){ #retBibs{grid-template-columns:repeat(2,1fr);} }
</style>`)

// wiring: remove the name leaderboards
const wStart = html.indexOf('  const attendeesSrc = yr ?')
const wEnd = html.indexOf('  renderCaptainPanels(eventsScoped, yr);')
if (wStart < 0 || wEnd < 0 || wEnd < wStart) throw new Error('could not locate leaderboard wiring')
const wiringBlock = html.slice(wStart, wEnd)
if (!wiringBlock.includes('topPayersSub')) throw new Error('unexpected wiring block')
html = html.slice(0, wStart) + html.slice(wEnd)

replaceOnce(
`  M.renderLeaderboard(document.getElementById("topHosts"),
    D.topHosts.slice(0,10).map(h=>({label:h.name, value:h.count})),
    {color:"var(--c7)"});
`, '')

// wiring: members + payments tables without names/emails
replaceOnce(`      {key:"n", label:"Name", primary:true},
      {key:"e", label:"Email"},
`, `      {key:"id", label:"Member ID", primary:true},
`)
replaceOnce(`      {key:"inactive", label:"Inactive", render:v=>v?"Yes":"No"},
      {key:"inv", label:"Invited By"},
`, `      {key:"inactive", label:"Inactive", render:v=>v?"Yes":"No"},
`)
replaceOnce('search: (row,q) => (row.n+" "+row.e).toLowerCase().includes(q),', 'search: (row,q) => row.id.toLowerCase().includes(q),')
replaceOnce(`      {key:"payer", label:"Payer", primary:true},
      {key:"email", label:"Email"},
      {key:"date", label:"Date", num:true, render:v=>M.fmtDate(v)},`, `      {key:"date", label:"Date", num:true, primary:true, render:v=>M.fmtDate(v)},`)
replaceOnce('search: (row,q) => (row.payer+" "+row.email+" "+row.event).toLowerCase().includes(q),', 'search: (row,q) => ((row.event||"")+" "+(row.plan||"")+" "+(row.type||"")).toLowerCase().includes(q),')

// wiring: retention renderer
replaceOnce('document.addEventListener("DOMContentLoaded", init);', `/* ---------------- Retention ---------------- */
function renderRetention(){
  const R = D.retention;
  const fmtPct = v => v===null||v===undefined ? "—" : v.toFixed(0)+"%";
  const YEARS = D.years;
  const yrColor = y => YEAR_COLORS[y];
  const last = R.asOf;
  document.getElementById("retSub").textContent =
    "Based on "+M.fmtInt(R.people)+" runners with at least one check-in, to "+M.fmtDate(last)+". Crew check-ins (captains and hosts) are excluded.";

  const lastYearRow = R.returns[R.returns.length-1];
  const bibs = [
    {label:"Active runners (90 days)", value:M.fmtInt(lastActive(R.active.d90)), hero:true},
    {label:"Active runners (30 days)", value:M.fmtInt(lastActive(R.active.d30))},
    {label:"Back within 30 days", value:fmtPct(R.overall.r30)},
    {label:"Still around at 3 months", value:fmtPct(R.overall.r90)},
    {label:"Came only once", value:fmtPct(R.overall.oneAndDone)},
    {label:"Core (25+ runs)", value:fmtPct(R.core.pCheckins), sub:"of all check-ins, from "+fmtPct(R.core.pPeople)+" of runners"},
  ];
  document.getElementById("retBibs").innerHTML = bibs.map((b,i)=>\`
    <div class="bib \${b.hero?"hero":""}">
      <span class="tag">\${String(i+1).padStart(3,"0")}</span>
      <div class="val">\${b.value}</div>
      <div class="lbl">\${b.label}</div>
      \${b.sub?'<div class="ret-small" style="margin-top:4px">'+b.sub+'</div>':""}
    </div>\`).join("");

  function lastActive(map){ const ks=Object.keys(map).sort(); return ks.length ? map[ks[ks.length-1]] : 0; }

  function byYearSeries(map){
    const out = {};
    YEARS.forEach(y=>{
      out[y] = [];
      for(let m=0;m<12;m++){
        const k = y+"-"+String(m+1).padStart(2,"0");
        out[y].push(map[k]===undefined ? null : map[k]);
      }
    });
    return out;
  }
  function legendFor(el, ys){
    el.innerHTML = ys.map(y=>'<span class="li"><span class="sw" style="background:'+yrColor(y)+'"></span>'+y+'</span>').join("");
  }
  const activeByYear = byYearSeries(R.active.d90);
  const shownA = YEARS.filter(y=>activeByYear[y].some(v=>v!==null));
  M.renderMultiLineChart(document.getElementById("retActiveChart"),
    shownA.map(y=>({label:y, color:yrColor(y), points:activeByYear[y]})));
  legendFor(document.getElementById("retActiveLegend"), shownA);

  const newByYear = byYearSeries(R.newFaces);
  const shownN = YEARS.filter(y=>newByYear[y].some(v=>v!==null));
  M.renderMultiLineChart(document.getElementById("retNewChart"),
    shownN.map(y=>({label:y, color:yrColor(y), points:newByYear[y]})));
  legendFor(document.getElementById("retNewLegend"), shownN);

  // cohort heat table
  let head = '<tr><th class="l">First run</th><th>New faces</th>';
  for(let k=1;k<=12;k++) head += '<th>+'+k+'m</th>';
  head += '</tr>';
  const body = R.cohorts.map(c=>{
    let tds = '<td class="l">'+c.label+'</td><td class="l" style="color:var(--text-primary)">'+M.fmtInt(c.size)+'</td>';
    c.cells.forEach(v=>{
      if(v===null){ tds += '<td></td>'; return; }
      const a = Math.min(0.9, 0.06 + (v/40)*0.84);
      const dark = a > 0.5;
      tds += '<td style="background:rgba(212,255,63,'+a.toFixed(2)+'); color:'+(dark?"#0a0d16":"var(--text-secondary)")+'">'+v.toFixed(0)+'%</td>';
    });
    return '<tr>'+tds+'</tr>';
  }).join("");
  document.getElementById("retCohorts").innerHTML = '<table class="ret-table"><thead>'+head+'</thead><tbody>'+body+'</tbody></table>';

  // return rates by year of first run
  const bar = (v,color) => '<div style="height:5px;background:var(--grid);border-radius:3px;margin-top:5px"><div style="height:5px;width:'+Math.min(100,v||0)+'%;background:'+color+';border-radius:3px"></div></div>';
  document.getElementById("retReturns").innerHTML = '<table class="ret-simple"><thead><tr><th>First run</th><th>New faces</th><th>Back in 30d</th><th>Around at 3m</th><th>Came once</th></tr></thead><tbody>'+
    R.returns.map(r=>'<tr><td>'+r.year+(r.year===YEARS[YEARS.length-1]?' <span class="ret-small">(to date)</span>':'')+'</td><td>'+M.fmtInt(r.size)+'</td>'+
      '<td>'+fmtPct(r.r30)+bar(r.r30,"var(--c1)")+'</td><td>'+fmtPct(r.r90)+bar(r.r90,"var(--hivis)")+'</td><td>'+fmtPct(r.oneAndDone)+bar(r.oneAndDone,"var(--c6)")+'</td></tr>').join("")+
    '</tbody></table>';

  // frequency
  document.getElementById("retFreq").innerHTML = '<table class="ret-simple"><thead><tr><th>Check-ins</th><th>Runners</th><th>% of runners</th><th>% of check-ins</th></tr></thead><tbody>'+
    R.freq.map(f=>'<tr><td>'+f.label+'</td><td>'+M.fmtInt(f.people)+'</td><td>'+fmtPct(f.pPeople)+bar(f.pPeople,"var(--c5)")+'</td><td>'+fmtPct(f.pCheckins)+bar(f.pCheckins,"var(--c7)")+'</td></tr>').join("")+
    '</tbody></table>';

  // reach
  document.getElementById("retYoy").innerHTML = '<table class="ret-simple"><thead><tr><th>Jan–Aug</th><th>Sessions</th><th>Wednesdays</th><th>Avg per Wednesday</th><th>Avg per session</th><th>Different people</th></tr></thead><tbody>'+
    R.yoy.map(r=>'<tr><td>'+r.year+'</td><td>'+M.fmtInt(r.sessions)+'</td><td>'+M.fmtInt(r.wedSessions)+'</td><td>'+M.fmtInt(r.wedAvg)+'</td><td>'+M.fmtInt(r.avg)+'</td><td>'+M.fmtInt(r.unique)+'</td></tr>').join("")+
    '</tbody></table>';

  document.getElementById("retNote").innerHTML =
    "How this is measured: <b>Back within 30 days</b> = a second check-in 1–30 days after the first; <b>Still around at 3 months</b> = at least one check-in 61–120 days after the first; <b>Came only once</b> = a single check-in ever, counting only people whose first run was 60+ days ago. Each rate only includes people old enough to measure. Cohort cells count a runner as retained in a 30-day block if they checked in at least once in it. "+
    M.fmtInt(R.crewExcluded)+" crew members (captains and hosts) are left out because their check-ins come with the role. Attendance comes from the Heylo export, so anyone who runs without checking in is not counted.";
}

document.addEventListener("DOMContentLoaded", function(){ renderRetention(); });
document.addEventListener("DOMContentLoaded", init);`)

fs.writeFileSync(out, html)
console.log('written', out, (html.length / 1024).toFixed(0) + ' KB')
console.log(JSON.stringify({ people: people.length, crewExcluded, overall, core: coreStats, yoy, returns }, null, 1))
