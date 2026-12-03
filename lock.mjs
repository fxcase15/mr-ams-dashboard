// Wraps a finished HTML page in a password gate: the page is AES-256-GCM encrypted with a key
// derived from the password (PBKDF2-SHA256, 600k iterations) and only decrypted in the browser.
// The password is never stored in this repo: pass it in the MR_DASH_PASSWORD env var.
import crypto from 'node:crypto'

const ITER = 600000

export function lock (html, password, title = 'Midnight Runners Amsterdam') {
  if (!password) throw new Error('set MR_DASH_PASSWORD')
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12)
  const key = crypto.pbkdf2Sync(password, salt, ITER, 32, 'sha256')
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ct = Buffer.concat([c.update(html, 'utf8'), c.final(), c.getAuthTag()])
  const b = x => x.toString('base64')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>${title}</title>
<style>
html,body{height:100%;margin:0;background:#0a0d16;color:#f5f6f1;font-family:system-ui,-apple-system,"Segoe UI",sans-serif}
main{min-height:100%;display:grid;place-items:center;padding:24px;box-sizing:border-box}
form{width:min(340px,100%);display:flex;flex-direction:column;gap:14px}
h1{font:800 26px/1.1 "Bahnschrift","Arial Narrow",sans-serif;letter-spacing:.02em;text-transform:uppercase;margin:0}
p{margin:0;color:#a4a9ba;font-size:14px}
input,button{font:inherit;font-size:17px;padding:13px 14px;border-radius:10px;border:1px solid rgba(255,255,255,.16)}
input{background:#131826;color:#f5f6f1}
button{background:#d4ff3f;color:#0a0d16;font-weight:700;border:0;cursor:pointer}
.err{color:#ff7a7a;min-height:1.2em}
</style></head>
<body><main><form id="f"><h1>${title}</h1><p>Captains only. Enter the password.</p>
<input id="p" type="password" autocomplete="current-password" placeholder="Password" autofocus>
<button>Open</button><div class="err" id="e"></div></form></main>
<script>
const S="${b(salt)}",I="${b(iv)}",C="${b(ct)}",N=${ITER};
const u=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
async function open(pw){
  const k=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveKey']);
  const key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:u(S),iterations:N,hash:'SHA-256'},k,{name:'AES-GCM',length:256},false,['decrypt']);
  const html=new TextDecoder().decode(await crypto.subtle.decrypt({name:'AES-GCM',iv:u(I)},key,u(C)));
  sessionStorage.setItem('mrdash',pw);document.open();document.write(html);document.close();
}
const saved=sessionStorage.getItem('mrdash');if(saved)open(saved).catch(()=>sessionStorage.removeItem('mrdash'));
document.getElementById('f').onsubmit=e=>{e.preventDefault();document.getElementById('e').textContent='';
  open(document.getElementById('p').value).catch(()=>{document.getElementById('e').textContent='Wrong password'})};
</script></body></html>
`
}

// Encrypts a binary file for download from an unlocked page: salt(16) | iv(12) | ciphertext+tag.
export function lockBytes (buf, password) {
  if (!password) throw new Error('set MR_DASH_PASSWORD')
  const salt = crypto.randomBytes(16), iv = crypto.randomBytes(12)
  const key = crypto.pbkdf2Sync(password, salt, ITER, 32, 'sha256')
  const c = crypto.createCipheriv('aes-256-gcm', key, iv)
  return Buffer.concat([salt, iv, c.update(buf), c.final(), c.getAuthTag()])
}
