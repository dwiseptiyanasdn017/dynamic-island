// Terima file dari HP lewat Wi-Fi (scan QR).
// Laptop menjalankan server kecil di jaringan lokal; HP membuka halaman unggah lewat QR,
// lalu file dikirim langsung ke folder laptop tanpa lewat internet.
// Modul ini tidak memakai Electron agar bisa diuji dengan Node biasa.
const http = require('http');
const os = require('os');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT_UTAMA = 47800;
const ADAPTER_MAYA = /vethernet|virtualbox|vmware|wsl|hyper-v|loopback|bluetooth|docker|tailscale|zerotier|vpn/i;

// Alamat IPv4 laptop di jaringan lokal, yang paling mungkin dipakai HP ditaruh paling depan.
function daftarAlamat() {
  const hasil = [];
  for (const [nama, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal || a.address.startsWith('169.254.')) continue;
      if (!alamatLokal(a.address)) continue;
      let skor = 0;
      if (ADAPTER_MAYA.test(nama)) skor -= 100;
      if (/wi-?fi|wlan|wireless/i.test(nama)) skor += 20;
      if (a.address.startsWith('192.168.')) skor += 10;
      else if (a.address.startsWith('10.')) skor += 5;
      hasil.push({ nama, ip: a.address, skor, maya: ADAPTER_MAYA.test(nama) });
    }
  }
  return hasil.sort((x, y) => y.skor - x.skor);
}

function alamatLokal(ip) {
  ip = String(ip || '').replace(/^::ffff:/, '');
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some(n => Number.isNaN(n))) return false;
  return p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31);
}

// Nama file aman untuk Windows, tanpa folder, tanpa karakter terlarang.
function namaAman(nama) {
  let n = path.basename(String(nama || '').replace(/\\/g, '/'));
  n = n.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim();
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(n)) n = '_' + n;
  if (!n) n = 'file-' + Date.now();
  if (n.length > 150) { const ext = path.extname(n).slice(0, 12); n = n.slice(0, 150 - ext.length) + ext; }
  return n;
}

// Bila nama sudah ada di folder: "foto.jpg" -> "foto (1).jpg", dst.
function namaBebas(folder, nama) {
  const ext = path.extname(nama);
  const dasar = nama.slice(0, nama.length - ext.length);
  let calon = nama;
  for (let i = 1; fs.existsSync(path.join(folder, calon)) || fs.existsSync(path.join(folder, calon + '.part')); i++) {
    calon = `${dasar} (${i})${ext}`;
  }
  return calon;
}

function ukuranTeks(b) {
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return (b / 1024).toFixed(0) + ' KB';
  if (b < 1024 * 1024 * 1024) return (b / 1024 / 1024).toFixed(1) + ' MB';
  return (b / 1024 / 1024 / 1024).toFixed(2) + ' GB';
}

class PenerimaFile {
  constructor({ folder, onStatus, onMasuk } = {}) {
    this.folder = folder;
    this.onStatus = onStatus || (() => {});
    this.onMasuk = onMasuk || (() => {});
    this.server = null;
    this.port = 0;
    this.token = '';
    this.berjalan = [];   // unggahan yang sedang berlangsung
    this.masuk = [];      // file yang sudah diterima sesi ini
  }

  aturFolder(folder) { this.folder = folder; this.kabar(); }

  async mulai() {
    if (this.server) return this.status();
    this.token = crypto.randomBytes(4).toString('hex');
    this.server = http.createServer((req, res) => this.layani(req, res));
    this.server.requestTimeout = 0;      // video besar boleh lama
    this.server.headersTimeout = 30000;
    await new Promise(resolve => {
      const coba = port => {
        this.server.once('error', err => {
          if (port !== 0 && err.code === 'EADDRINUSE') coba(0); else { this.server = null; resolve(); }
        });
        this.server.listen(port, '0.0.0.0', () => { this.port = this.server.address().port; resolve(); });
      };
      coba(PORT_UTAMA);
    });
    if (!this.server) throw new Error('Server tidak bisa dinyalakan.');
    this.kabar();
    return this.status();
  }

  berhenti() {
    if (!this.server) return;
    this.server.close();
    if (this.server.closeAllConnections) this.server.closeAllConnections();
    this.server = null;
    this.berjalan = [];
    this.kabar();
  }

  status() {
    const alamat = daftarAlamat();
    return {
      aktif: !!this.server,
      port: this.port,
      token: this.token,
      folder: this.folder,
      alamat: alamat.map(a => ({ ...a, url: `http://${a.ip}:${this.port}/${this.token}` })),
      berjalan: this.berjalan.map(u => ({ nama: u.nama, diterima: u.diterima, total: u.total })),
      masuk: this.masuk.slice(-30)
    };
  }

  kabar() { this.onStatus(this.status()); }

  layani(req, res) {
    if (!alamatLokal(req.socket.remoteAddress)) { res.writeHead(403); return res.end(); }
    const url = new URL(req.url, 'http://x');
    const bagian = url.pathname.split('/').filter(Boolean);
    if (bagian[0] !== this.token) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end('<meta name="viewport" content="width=device-width"><p style="font:16px sans-serif;padding:20px">Kode QR sudah tidak berlaku. Scan ulang QR di laptop.</p>');
    }
    if (req.method === 'GET' && bagian.length === 1) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(HALAMAN_HP);
    }
    if (req.method === 'POST' && bagian[1] === 'unggah') return this.terima(req, res, url);
    res.writeHead(404); res.end();
  }

  terima(req, res, url) {
    const balas = (kode, obj) => { if (!res.headersSent) { res.writeHead(kode, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); } };
    try { fs.mkdirSync(this.folder, { recursive: true }); } catch (e) { return balas(500, { ok: false, pesan: 'Folder tujuan tidak bisa dibuat.' }); }
    const nama = namaBebas(this.folder, namaAman(url.searchParams.get('nama')));
    const tujuan = path.join(this.folder, nama);
    const sementara = tujuan + '.part';
    const u = { nama, diterima: 0, total: Number(req.headers['content-length']) || 0 };
    this.berjalan.push(u);
    let terakhir = 0;
    const out = fs.createWriteStream(sementara);
    let gagal = false;
    const selesaiGagal = pesan => {
      if (gagal) return; gagal = true;
      out.destroy();
      fs.rm(sementara, { force: true }, () => {});
      this.berjalan = this.berjalan.filter(x => x !== u);
      this.kabar();
      balas(500, { ok: false, pesan });
    };
    req.on('data', c => {
      u.diterima += c.length;
      const kini = Date.now();
      if (kini - terakhir > 400) { terakhir = kini; this.kabar(); }
    });
    req.on('aborted', () => selesaiGagal('Pengiriman terputus.'));
    out.on('error', () => selesaiGagal('Gagal menulis file (disk penuh?).'));
    req.pipe(out);
    out.on('finish', () => {
      if (gagal) return;
      if (u.total && u.diterima < u.total) return selesaiGagal('Pengiriman terputus.');
      fs.rename(sementara, tujuan, err => {
        if (err) return selesaiGagal('Gagal menyimpan file.');
        this.berjalan = this.berjalan.filter(x => x !== u);
        const info = { nama, ukuran: u.diterima, ukuranTeks: ukuranTeks(u.diterima), jalur: tujuan, waktu: Date.now() };
        this.masuk.push(info);
        this.kabar();
        this.onMasuk(info);
        balas(200, { ok: true, nama });
      });
    });
  }
}

// Halaman yang terbuka di HP setelah scan QR. Satu file, tanpa sumber luar.
const HALAMAN_HP = `<!DOCTYPE html>
<html lang="id"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Kirim ke Laptop</title>
<style>
:root{--bg:#f6f3ee;--card:#fff;--line:#e4ddd2;--ink:#2b2620;--muted:#7a7064;--acc:#5f7f52;--merah:#b4493c}
*{box-sizing:border-box}
body{margin:0;font:16px system-ui,-apple-system,"Segoe UI",sans-serif;background:var(--bg);color:var(--ink);padding:20px 16px 40px}
h1{font-size:20px;margin:0 0 4px}
p.sub{margin:0 0 18px;color:var(--muted);font-size:14px}
.pilih{display:block;text-align:center;background:var(--acc);color:#fff;font-weight:600;padding:18px;border-radius:14px;font-size:18px;cursor:pointer}
.pilih input{display:none}
.card{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px 14px;margin-top:10px}
.nama{font-size:14px;word-break:break-all}
.ket{font-size:12px;color:var(--muted);margin-top:4px;display:flex;justify-content:space-between}
.bar{height:6px;background:#eee7dc;border-radius:3px;margin-top:8px;overflow:hidden}
.bar i{display:block;height:100%;width:0;background:var(--acc);transition:width .2s}
.ok .ket b{color:var(--acc)} .err .ket b{color:var(--merah)} .err .bar i{background:var(--merah)}
#ringkas{margin-top:16px;font-size:14px;color:var(--muted);text-align:center}
</style></head><body>
<h1>📲 Kirim ke Laptop</h1>
<p class="sub">Pilih foto, video, atau dokumen. File langsung masuk ke laptop lewat Wi-Fi, kualitas tetap asli.</p>
<label class="pilih">Pilih file<input id="f" type="file" multiple></label>
<div id="daftar"></div>
<div id="ringkas"></div>
<script>
var antre=[],jalan=false,berhasil=0,gagal=0;
function ukuran(b){if(b<1024)return b+' B';if(b<1048576)return Math.round(b/1024)+' KB';if(b<1073741824)return (b/1048576).toFixed(1)+' MB';return (b/1073741824).toFixed(2)+' GB'}
document.getElementById('f').addEventListener('change',function(e){
  var fs=[].slice.call(e.target.files);e.target.value='';
  fs.forEach(function(file){
    var el=document.createElement('div');el.className='card';
    el.innerHTML='<div class="nama"></div><div class="ket"><span>'+ukuran(file.size)+'</span><b>Menunggu…</b></div><div class="bar"><i></i></div>';
    el.querySelector('.nama').textContent=file.name;
    document.getElementById('daftar').prepend(el);
    antre.push({file:file,el:el});
  });
  lanjut();
});
function lanjut(){
  if(jalan)return;var t=antre.shift();
  if(!t){if(berhasil||gagal)document.getElementById('ringkas').textContent=berhasil+' file terkirim'+(gagal?', '+gagal+' gagal':'')+'. Boleh pilih file lagi.';return}
  jalan=true;var st=t.el.querySelector('b'),bar=t.el.querySelector('i');st.textContent='Mengirim…';
  var x=new XMLHttpRequest();
  x.open('POST',location.pathname.replace(/\\/$/,'')+'/unggah?nama='+encodeURIComponent(t.file.name));
  x.upload.onprogress=function(ev){if(ev.lengthComputable){var p=Math.round(ev.loaded/ev.total*100);bar.style.width=p+'%';st.textContent=p+'%'}};
  x.onload=function(){var r={};try{r=JSON.parse(x.responseText)}catch(_){}
    if(x.status==200&&r.ok){t.el.classList.add('ok');bar.style.width='100%';st.textContent='✓ Terkirim';berhasil++}
    else{t.el.classList.add('err');st.textContent=r.pesan||'Gagal';gagal++}
    jalan=false;lanjut()};
  x.onerror=function(){t.el.classList.add('err');st.textContent='Gagal: laptop tidak terjangkau';gagal++;jalan=false;lanjut()};
  x.send(t.file);
}
</script></body></html>`;

module.exports = { PenerimaFile, daftarAlamat, namaAman, alamatLokal, ukuranTeks };
