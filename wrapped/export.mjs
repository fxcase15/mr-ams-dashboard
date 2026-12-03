// Renders every Wrapped card to a 1080x1920 PNG with headless Edge/Chrome, then
//  - wrapped/cards/          graphics-only PNGs (local, gitignored)
//  - wrapped/cards-photos/   same with local photos from wrapped/photos/ (local, gitignored)
//  - wrapped/cards.bin       zip of the graphics-only set, encrypted with the captains password
//                            (committed; the unlocked page downloads + decrypts it)
//   MR_DASH_PASSWORD=... node wrapped/export.mjs        (run after build-data.mjs)
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { lockBytes } from '../lock.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.dirname(here)
const pw = process.env.MR_DASH_PASSWORD
if (!pw) { console.error('set MR_DASH_PASSWORD'); process.exit(1) }
const browser = [process.env.BROWSER,
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p => p && fs.existsSync(p))
if (!browser) { console.error('no Edge/Chrome found, set BROWSER'); process.exit(1) }

const types = { '.html': 'text/html', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png', '.js': 'text/javascript' }
const server = http.createServer((req, res) => {
  const f = path.join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname))
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(res)
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}/wrapped/src.html`
// async on purpose: a sync spawn would block this process's own HTTP server
const run = async args => (await promisify(execFile)(browser, ['--headless=new', '--disable-gpu', '--hide-scrollbars', ...args], { timeout: 60000, maxBuffer: 1 << 26 })).stdout

try {
  const n = ((await run(['--virtual-time-budget=3000', '--dump-dom', base + '?export=1'])).match(/<section class="card[^"]*" style="background:(?!\$)/g) || []).length
  if (!n) throw new Error('page rendered no cards')
  for (const [dir, q] of [['cards', '&nophotos=1'], ['cards-photos', '']]) {
    const out = path.join(here, dir); fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out)
    for (let i = 1; i <= n; i++) {
      await run(['--force-device-scale-factor=1', '--window-size=1080,1920', '--virtual-time-budget=5000',
        '--screenshot=' + path.join(out, `card-${String(i).padStart(2, '0')}.png`), `${base}?export=1&card=${i}${q}`])
    }
    console.log(`${n} cards → wrapped/${dir}/`)
  }
} finally { server.close() }

// minimal zip (stored, no compression: PNGs are already compressed)
const files = fs.readdirSync(path.join(here, 'cards')).filter(f => f.endsWith('.png')).sort()
const local = [], central = []; let off = 0
const dosTime = 0, dosDate = ((2026 - 1980) << 9) | (12 << 5) | 1
for (const f of files) {
  const data = fs.readFileSync(path.join(here, 'cards', f)), name = Buffer.from('MR-AMS-Wrapped/' + f), crc = zlib.crc32(data)
  const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8)
  lh.writeUInt16LE(dosTime, 10); lh.writeUInt16LE(dosDate, 12); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22)
  lh.writeUInt16LE(name.length, 26); lh.writeUInt16LE(0, 28)
  const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0, 8); ch.writeUInt16LE(0, 10)
  ch.writeUInt16LE(dosTime, 12); ch.writeUInt16LE(dosDate, 14); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24)
  ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42)
  local.push(lh, name, data); central.push(ch, name); off += 30 + name.length + data.length
}
const cd = Buffer.concat(central), end = Buffer.alloc(22)
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
const zip = Buffer.concat([...local, cd, end])
fs.writeFileSync(path.join(here, 'cards.bin'), lockBytes(zip, pw))
console.log(`wrapped/cards.bin: ${files.length} PNGs, ${Math.round(zip.length / 1024)} KB zip, encrypted`)
