// Jendela "Terima File dari HP": menampilkan QR, folder tujuan, dan file yang masuk.
const $ = s => document.querySelector(s);
let st = null;
let ipDipilih = '';

function render(s) {
  st = s;
  const stEl = $('#st');
  if (s.galat) { stEl.dataset.s = 'err'; $('#st-t').textContent = 'Gagal: ' + s.galat; }
  else if (s.aktif) { stEl.dataset.s = 'on'; $('#st-t').textContent = 'Siap menerima'; }
  else { stEl.dataset.s = ''; $('#st-t').textContent = 'Menyalakan…'; }

  const alamat = s.alamat || [];
  const sel = $('#pilih-ip');
  if (!alamat.some(a => a.ip === ipDipilih)) ipDipilih = alamat[0] ? alamat[0].ip : '';
  sel.hidden = alamat.length < 2;
  sel.innerHTML = '';
  alamat.forEach(a => {
    const o = document.createElement('option');
    o.value = a.ip; o.textContent = `${a.nama} — ${a.ip}`; o.selected = a.ip === ipDipilih;
    sel.appendChild(o);
  });
  const a = alamat.find(x => x.ip === ipDipilih);
  $('#qr').hidden = !(a && a.qr);
  if (a && a.qr) $('#qr').src = a.qr;
  $('#url').textContent = a ? a.url : '';
  $('#kosong').hidden = !s.aktif || alamat.length > 0;

  $('#folder').textContent = s.folder || '';

  const daftar = $('#daftar');
  const isi = [];
  (s.berjalan || []).forEach(u => {
    const p = u.total ? Math.round(u.diterima / u.total * 100) : 0;
    isi.push({ html: `<div class="nm"></div><div class="kt"><span>Menerima…</span><b>${p}%</b></div><div class="bar"><i style="width:${p}%"></i></div>`, nama: u.nama });
  });
  (s.masuk || []).slice().reverse().forEach(m => {
    const jam = new Date(m.waktu).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    isi.push({ html: `<div class="nm"></div><div class="kt"><span>${m.ukuranTeks}</span><span>✓ ${jam}</span></div>`, nama: m.nama, jalur: m.jalur });
  });
  if (!isi.length) { daftar.innerHTML = '<div class="muted small">Belum ada. File yang dikirim dari HP akan muncul di sini.</div>'; return; }
  daftar.innerHTML = '';
  isi.forEach(x => {
    const d = document.createElement('div');
    d.className = 'f' + (x.jalur ? ' selesai' : '');
    d.innerHTML = x.html;
    d.querySelector('.nm').textContent = x.nama;
    if (x.jalur) { d.title = 'Tampilkan di folder'; d.addEventListener('click', () => window.api.kirim.tunjukkan(x.jalur)); }
    daftar.appendChild(d);
  });
}

$('#pilih-ip').addEventListener('change', e => { ipDipilih = e.target.value; if (st) render(st); });
$('#segar').addEventListener('click', () => window.api.kirim.segarkan());
$('#buka').addEventListener('click', () => window.api.kirim.bukaFolder());
$('#ganti').addEventListener('click', async () => render(await window.api.kirim.gantiFolder()));
window.api.kirim.onStatus(render);
window.api.kirim.status().then(render);
// Alamat bisa berubah bila Wi-Fi berganti; periksa ulang sesekali.
setInterval(() => window.api.kirim.segarkan(), 15000);
