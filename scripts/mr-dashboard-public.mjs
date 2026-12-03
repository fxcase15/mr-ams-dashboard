// Builds the public, numbers-only MR dashboard (no login) from the anonymised protected build.
//
//   node scripts/mr-dashboard-public.mjs <protected.html> <out.html>
//
// Only an explicit whitelist of aggregate fields is copied into the page: event names/dates/check-in
// counts, monthly check-ins, monthly joins, headline counts and the retention block. No payments,
// revenue, subscription/tier data, member rows or names ever reach this file.
import fs from 'node:fs'

const [src, out] = process.argv.slice(2)
if (!src || !out) { console.error('usage: node scripts/mr-dashboard-public.mjs <protected.html> <out.html>'); process.exit(1) }

const html = fs.readFileSync(src, 'utf8')
const between = (from, to, start = 0) => {
  const i = html.indexOf(from, start)
  if (i < 0) throw new Error('anchor not found: ' + from.slice(0, 60))
  const j = html.indexOf(to, i + from.length)
  if (j < 0) throw new Error('end anchor not found: ' + to.slice(0, 60))
  return { i, j, text: html.slice(i, j) }
}

// --- source pieces
const dStart = html.indexOf('window.DATA = ') + 'window.DATA = '.length
const dEnd = html.indexOf('</script>', dStart)
let raw = html.slice(dStart, dEnd).trim()
if (raw.endsWith(';')) raw = raw.slice(0, -1)
const S = JSON.parse(raw)

const css = between('<style>', '</style>').text.slice('<style>'.length)
const header = between('<header class="top">', '</header>').text + '</header>'
const lib = (() => { // the chart library script (second <script> block)
  const a = html.indexOf('<script>', dEnd)
  return html.slice(a + '<script>'.length, html.indexOf('</script>', a))
})()
const retentionHtml = between('  <section class="section-gap" id="retentionSection">', '  <section class="section-gap">\n    <div class="tabs" id="tabs">').text
const renderRetention = between('function renderRetention(){', 'document.addEventListener("DOMContentLoaded", function(){ renderRetention(); });').text

// --- whitelisted data
const D = {
  meta: {
    generated: S.meta.generated, memberCount: S.meta.memberCount, eventCount: S.meta.eventCount,
    totalCheckIns: S.meta.totalCheckIns, firstEventDate: S.meta.firstEventDate, lastEventDate: S.meta.lastEventDate,
  },
  events: S.events.map(e => ({ name: e.name, date: e.date, count: e.count })),
  attendanceByMonth: S.attendanceByMonth.map(r => ({ month: r.month, attendees: r.attendees, events: r.events })),
  memberGrowth: S.memberGrowth.map(r => ({ month: r.month, joined: r.joined, cumulative: r.cumulative })),
  years: S.years,
  retention: S.retention,
}

const page = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>Midnight Runners Amsterdam — Numbers</title>
<style>${css}
#bibs{grid-template-columns:repeat(5,1fr);}
@media (max-width:900px){ #bibs{grid-template-columns:repeat(2,1fr);} }
.panel{min-width:0;}
#recentEvents{overflow-x:auto;}</style>
</head>
<body>
${header}

<div style="max-width:1200px;margin:14px auto 0;padding:10px 16px;font-size:12.5px;line-height:1.5;color:var(--text-secondary);background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);">
  <strong style="color:var(--text-primary);">Numbers only —</strong> attendance and check-in figures from Heylo, refreshed <span id="freshDate"></span>. No names, emails, payments or revenue are on this page.
</div>

<main class="wrap">
  <section class="bibs" id="bibs"></section>

  <section class="section-gap">
    <div class="panel">
      <div class="panel-head">
        <div>
          <div class="panel-title">Check-ins by Month</div>
          <div class="panel-sub">Total check-ins, Jan–Dec, one line per year</div>
        </div>
      </div>
      <div class="legend" id="checkLegend"></div>
      <div class="chart-wrap" id="checkChart"></div>
    </div>
    <div class="panel">
      <div class="panel-head">
        <div>
          <div class="panel-title">New Members by Month</div>
          <div class="panel-sub">People who joined the group, one line per year</div>
        </div>
      </div>
      <div class="legend" id="joinLegend"></div>
      <div class="chart-wrap" id="joinChart"></div>
    </div>
  </section>

${retentionHtml}
  <section class="section-gap">
    <div class="panel">
      <div class="panel-head">
        <div>
          <div class="panel-title">Recent Events</div>
          <div class="panel-sub">Latest 20 events by date</div>
        </div>
      </div>
      <div id="recentEvents"></div>
    </div>
  </section>

  <footer>
    <div style="width:100%">
      <div class="strip"></div>
      <div style="display:flex; justify-content:space-between; flex-wrap:wrap; gap:8px;">
        <span>Midnight Runners Amsterdam — aggregate numbers from Heylo attendance exports.</span>
        <span id="genTime"></span>
      </div>
    </div>
  </footer>
</main>

<div class="tooltip" id="tooltip"></div>

<script>
window.DATA = ${JSON.stringify(D)};
</script>
<script>${lib}</script>
<script>
(function(){
"use strict";
const M = window.MRDash;
const D = window.DATA;
const DOW_WED = 3;
const YEAR_COLORS = (()=>{
  const pool = ["var(--c1)","var(--c2)","var(--c3)","var(--c5)","var(--c6)","var(--c7)","var(--c8)"];
  const map = {};
  D.years.forEach((y,i)=>{ map[y] = (i===D.years.length-1) ? "var(--hivis)" : pool[i % pool.length]; });
  return map;
})();
const LAST = D.meta.lastEventDate;

${renderRetention}

function monthSeries(rows, valueFn){
  const byMonth = {};
  rows.forEach(r=>{ byMonth[r.month] = valueFn(r); });
  const out = {};
  D.years.forEach(y=>{
    out[y] = [];
    for(let m=0;m<12;m++){
      const ym = y+"-"+String(m+1).padStart(2,"0");
      const inRange = ym >= D.meta.firstEventDate.slice(0,7) && ym <= LAST.slice(0,7);
      out[y].push(inRange ? (byMonth[ym]||0) : null);
    }
  });
  return out;
}
function legend(el, years){
  el.innerHTML = years.map(y=>'<span class="li"><span class="sw" style="background:'+YEAR_COLORS[y]+'"></span>'+y+'</span>').join("");
}

function render(){
  const R = D.retention;
  const lastActive = (() => { const ks = Object.keys(R.active.d90).sort(); return ks.length ? R.active.d90[ks[ks.length-1]] : 0; })();
  const yr = LAST.slice(0,4);
  const wed = D.events.filter(e => e.date.slice(0,4)===yr && new Date(e.date+"T12:00:00Z").getUTCDay()===DOW_WED);
  const wedAvg = wed.length ? Math.round(wed.reduce((s,e)=>s+e.count,0)/wed.length) : 0;
  const bibs = [
    {label:"Roster (to date)", value:M.fmtInt(D.meta.memberCount), hero:true},
    {label:"Active runners (90 days)", value:M.fmtInt(lastActive)},
    {label:"Events logged", value:M.fmtInt(D.meta.eventCount)},
    {label:"Check-ins", value:M.fmtInt(D.meta.totalCheckIns)},
    {label:"Avg runners × Wed bootcamp ("+yr+")", value:M.fmtInt(wedAvg)},
  ];
  document.getElementById("bibs").innerHTML = bibs.map((b,i)=>'<div class="bib '+(b.hero?"hero":"")+'"><span class="tag">'+String(i+1).padStart(3,"0")+'</span><div class="val">'+b.value+'</div><div class="lbl">'+b.label+'</div></div>').join("");
  document.getElementById("metaRange").textContent = M.fmtDate(D.meta.firstEventDate)+" → "+M.fmtDate(LAST);
  document.getElementById("freshDate").textContent = M.fmtDate(LAST);
  document.getElementById("genTime").textContent = "Generated "+new Date(D.meta.generated).toLocaleString("en-GB",{dateStyle:"medium",timeStyle:"short"});

  const chk = monthSeries(D.attendanceByMonth, r=>r.attendees);
  M.renderMultiLineChart(document.getElementById("checkChart"), D.years.map(y=>({label:y,color:YEAR_COLORS[y],points:chk[y]})));
  legend(document.getElementById("checkLegend"), D.years);
  const joins = monthSeries(D.memberGrowth, r=>r.joined);
  M.renderMultiLineChart(document.getElementById("joinChart"), D.years.map(y=>({label:y,color:YEAR_COLORS[y],points:joins[y]})));
  legend(document.getElementById("joinLegend"), D.years);

  document.getElementById("recentEvents").innerHTML = '<table class="ret-simple"><thead><tr><th>Event</th><th>Date</th><th>Check-ins</th></tr></thead><tbody>'+
    D.events.slice(0,20).map(e=>'<tr><td style="font-family:var(--font-body)">'+M.escapeHtml(e.name)+'</td><td>'+M.fmtDate(e.date)+'</td><td>'+M.fmtInt(e.count)+'</td></tr>').join("")+'</tbody></table>';
}

document.addEventListener("DOMContentLoaded", function(){ render(); renderRetention(); });
})();
</script>
</body>
</html>
`

fs.writeFileSync(out, page)
console.log('written', out, (page.length / 1024).toFixed(0) + ' KB')
