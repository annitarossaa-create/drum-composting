// ==================== PENGATURAN ====================
// IP alat (ESP32) yang tertanam. Isi sekali di sini, contoh: '192.168.1.50'
// Jika diisi, kolom input IP disembunyikan dan dashboard langsung terhubung.
// Jika dikosongkan (''), dashboard kembali memakai kolom input IP / mode simulasi.
var IP_ALAT = '192.168.1.50';   // <-- GANTI dengan IP alat Anda

var FREKUENSI_MAKS = 50;    // samakan dengan FREKUENSI_MAKS di kode ESP32
var INTERVAL_BACA  = 2000;  // ms
var TIMEOUT_MS     = 3000;  // ms
var MAX_TITIK      = 40;    // jumlah titik grafik

// ==================== STATE ====================
var KEYS = ['suhu','hum','nh3'];
var DEC  = {suhu:1, hum:0, nh3:0};
var MINSPAN = {suhu:2, hum:5, nh3:5};   // rentang minimum grafik agar tidak terlalu "loncat"
var NAMA = {suhu:'Suhu', hum:'Kelembapan', nh3:'Amonia'};

var S = {
  ip:'', on:false, auto:false,
  runSec:0, sisaSec:-1, nextIn:-1, next:'', durasi:20,
  jadwal:[], waktuOk:true, jam:'',
  freq:0, connected:null, vfdOk:true, busy:false,
  vals:{suhu:30, hum:58, nh3:10},
  err:{suhu:false, hum:false, nh3:false},
  errPrev:{suhu:false, hum:false, nh3:false},
  hist:{suhu:[], hum:[], nh3:[]}
};
var $ = function(id){ return document.getElementById(id); };

// ==================== KOMUNIKASI DENGAN ALAT ====================
function apiGet(path){
  var ctrl = new AbortController();
  var timer = setTimeout(function(){ ctrl.abort(); }, TIMEOUT_MS);
  return fetch(S.ip + path, {signal: ctrl.signal, cache:'no-store'})
    .then(function(r){
      clearTimeout(timer);
      return r.json().catch(function(){ return {}; }).then(function(d){
        if (!r.ok){ var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; }
        return d;
      });
    })
    .catch(function(e){ clearTimeout(timer); throw e; });
}

function dataSimulasi(){
  var v = S.vals;
  var tgt = S.on ? {suhu:58, hum:52, nh3:16} : {suhu:30, hum:60, nh3:24};
  var r = function(a){ return (Math.random() - .5) * a; };
  return {
    suhu: v.suhu + (tgt.suhu - v.suhu) * .03 + r(.8),
    hum:  Math.min(95, Math.max(10, v.hum + (tgt.hum - v.hum) * .03 + r(1.2))),
    nh3:  Math.max(0, v.nh3 + (tgt.nh3 - v.nh3) * .03 + r(1.6)),
    vfdOk:true
  };
}
function ambilData(){
  return S.ip ? apiGet('/data') : Promise.resolve(dataSimulasi());
}
function perintahNyala(nyala){
  if (!S.ip) return Promise.resolve({on:nyala, vfdOk:true});
  return apiGet('/drum?on=' + (nyala ? 1 : 0));
}
function perintahFrekuensi(hz){
  if (!S.ip) return Promise.resolve({freq:hz, vfdOk:true});
  return apiGet('/freq?hz=' + encodeURIComponent(hz));
}

// ==================== FUNGSI BANTU ====================
function pad(n){ return n < 10 ? '0' + n : '' + n; }
function jam(){
  var d = new Date();
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}
function tulisLog(teks){
  var ul = $('log');
  var e = ul.querySelector('.empty');
  if (e) ul.removeChild(e);
  var li = document.createElement('li');
  li.innerHTML = '<time>' + jam() + '</time><span></span>';
  li.lastChild.textContent = teks;
  ul.insertBefore(li, ul.firstChild);
  while (ul.children.length > 40) ul.removeChild(ul.lastChild);
}
function formatDur(sec){
  if (sec < 0) return '--';
  if (sec < 60) return 'kurang dari 1 menit';
  var m = Math.round(sec / 60);
  if (m < 60) return m + ' menit';
  var j = Math.floor(m / 60), s = m % 60;
  return j + ' jam' + (s ? ' ' + s + ' menit' : '');
}

// ==================== TERAPKAN DATA DARI ALAT ====================
function terapkan(d, catat){
  KEYS.forEach(function(k){ if (typeof d[k] === 'number') S.vals[k] = d[k]; });
  if (typeof d.errSuhu === 'boolean') S.err.suhu = d.errSuhu;
  if (typeof d.errHum  === 'boolean') S.err.hum  = d.errHum;
  if (typeof d.vfdOk   === 'boolean') S.vfdOk = d.vfdOk;
  if (typeof d.freq    === 'number')  S.freq = d.freq;
  if (typeof d.auto    === 'boolean') S.auto = d.auto;
  if (typeof d.durasi  === 'number')  S.durasi = d.durasi;
  if (Array.isArray(d.jadwal))        S.jadwal = d.jadwal;
  if (typeof d.waktuOk === 'boolean') S.waktuOk = d.waktuOk;
  if (typeof d.jam     === 'string')  S.jam = d.jam;
  if (typeof d.next    === 'string')  S.next = d.next;
  if (typeof d.nextIn  === 'number')  S.nextIn = d.nextIn;
  if (typeof d.sisaSec === 'number')  S.sisaSec = d.sisaSec;
  if (typeof d.runSec  === 'number')  S.runSec = d.runSec;
  if (typeof d.on === 'boolean' && d.on !== S.on){
    S.on = d.on;
    if (catat){
      if (S.on) tulisLog(S.auto ? 'Jadwal berjalan: alat menyala otomatis' : 'Alat menyala (status dari alat)');
      else      tulisLog(S.auto ? 'Jadwal selesai: alat mati otomatis' : 'Alat mati (status dari alat)');
    }
  }
}

// ==================== GRAFIK GARIS ====================
function gambarSpark(k){
  var h = S.hist[k], el = $('s-' + k);
  if (h.length < 2){ el.innerHTML = ''; return; }
  var mn = Math.min.apply(null, h), mx = Math.max.apply(null, h);
  if (mx - mn < MINSPAN[k]){ var mid = (mx + mn) / 2; mn = mid - MINSPAN[k] / 2; mx = mid + MINSPAN[k] / 2; }
  var span = mx - mn;
  var pts = h.map(function(v, i){
    var x = i / (MAX_TITIK - 1) * 200;
    var y = 40 - (v - mn) / span * 36;
    return x.toFixed(1) + ',' + y.toFixed(1);
  }).join(' ');
  el.innerHTML = '<polyline points="' + pts + '" fill="none" stroke="var(--moss)" stroke-width="2" vector-effect="non-scaling-stroke" stroke-linejoin="round" stroke-linecap="round"/>';
}

// ==================== TAMPILAN ====================
function renderSensor(){
  KEYS.forEach(function(k){
    var rusak = S.err[k];
    $('v-' + k).textContent = rusak ? '--' : S.vals[k].toFixed(DEC[k]);
    $('n-' + k).hidden = !rusak;
    if (!rusak){
      S.hist[k].push(S.vals[k]);
      if (S.hist[k].length > MAX_TITIK) S.hist[k].shift();
      gambarSpark(k);
    }
    if (rusak !== S.errPrev[k]){
      tulisLog(rusak ? 'Sensor ' + NAMA[k].toLowerCase() + ' terputus, periksa kabelnya'
                     : 'Sensor ' + NAMA[k].toLowerCase() + ' tersambung kembali');
      S.errPrev[k] = rusak;
    }
  });
}

function renderTimer(){
  var e = Math.max(0, Math.floor(S.runSec));
  $('min').textContent = Math.floor(e / 60);
  $('hms').textContent = pad(Math.floor(e / 3600)) + ':' + pad(Math.floor(e % 3600 / 60)) + ':' + pad(e % 60);
  var t;
  if (!S.on) t = 'Alat tidak berjalan';
  else if (S.auto && S.sisaSec >= 0) t = 'Sisa ' + pad(Math.floor(S.sisaSec / 60)) + ':' + pad(S.sisaSec % 60) + ' dari ' + S.durasi + ' menit';
  else t = 'Berjalan manual (tanpa batas waktu)';
  $('sisaTxt').textContent = t;
}

function renderSchedule(){
  if (!S.ip){
    $('jadwalTxt').textContent = '-';
    $('nextTxt').textContent = 'Hubungkan ke alat untuk memakai jadwal otomatis';
    return;
  }
  $('jadwalTxt').textContent = S.jadwal.length ? S.jadwal.join(', ') : '-';
  $('durTxt').textContent = S.durasi;
  var t;
  if (!S.waktuOk) t = 'Jam alat belum sinkron (cek internet di WiFi alat)';
  else if (S.auto && S.on) t = 'Jadwal sedang berjalan';
  else if (S.nextIn >= 0) t = 'Berikutnya: ' + S.next + ' (dalam ' + formatDur(S.nextIn) + ')';
  else t = '-';
  if (S.waktuOk && S.jam) t += ' · jam alat ' + S.jam;
  $('nextTxt').textContent = t;
}

function renderMode(){
  $('modeAuto').setAttribute('aria-pressed', S.auto ? 'true' : 'false');
  $('modeManual').setAttribute('aria-pressed', S.auto ? 'false' : 'true');
}

function renderPower(){
  $('app').classList.toggle('running', S.on);
  $('stateTxt').textContent = S.on ? 'Menyala' : 'Mati';
  var p = $('power'), kunci = S.auto && !!S.ip;
  if (kunci) p.textContent = S.on ? 'Berjalan sesuai jadwal' : 'Menunggu jadwal (mode Otomatis)';
  else p.textContent = S.on ? 'Matikan alat' : 'Nyalakan alat';
  p.classList.toggle('is-on', S.on && !kunci);
  p.disabled = S.busy || kunci;
  $('vfdWarn').hidden = S.vfdOk;
  $('hzNow').textContent = Number(S.freq).toFixed(1);
}

// Halaman HTTPS (misalnya GitHub Pages) tidak boleh memanggil alat yang HTTP
function terblokirHttps(){
  return location.protocol === 'https:' && /^http:/i.test(S.ip);
}

function renderConn(){
  var pill = $('conn'), t = $('connTxt');
  pill.classList.remove('ok','off');
  if (!S.ip){ t.textContent = 'Mode simulasi'; return; }
  if (S.connected === true){ pill.classList.add('ok'); t.textContent = 'Terhubung ke alat'; }
  else if (S.connected === false){
    pill.classList.add('off');
    t.textContent = terblokirHttps() ? 'Diblokir browser (HTTPS ke HTTP)' : 'Alat tidak terhubung';
  }
  else t.textContent = 'Menghubungkan...';
}

function renderAll(){
  renderConn(); renderPower(); renderMode(); renderSchedule(); renderTimer();
}

// ==================== PENYIMPANAN IP ====================
function simpan(){ try { localStorage.setItem('drumIp', S.ip); } catch(x){} }
function muat(){
  var tetap = rapikanIp(IP_ALAT);
  if (tetap){ S.ip = tetap; return; }   // IP tertanam: abaikan IP yang tersimpan di browser
  try { S.ip = localStorage.getItem('drumIp') || ''; } catch(x){}
}
function rapikanIp(teks){
  var s = (teks || '').trim();
  if (!s) return '';
  if (!/^https?:\/\//i.test(s)) s = 'http://' + s;
  return s.replace(/\/+$/, '');
}

// ==================== MEMBACA DATA BERKALA ====================
var sedangBaca = false;
function baca(){
  if (sedangBaca) return;
  sedangBaca = true;
  ambilData().then(function(d){
    if (S.connected === false) tulisLog('Koneksi ke alat pulih');
    S.connected = true;
    terapkan(d, true);
    renderAll(); renderSensor();
  }).catch(function(){
    if (S.connected !== false){
      tulisLog(terblokirHttps()
        ? 'Browser memblokir akses ke alat karena halaman ini HTTPS sedangkan alat HTTP'
        : 'Tidak dapat terhubung ke alat');
    }
    S.connected = false;
    renderConn();
  }).then(function(){ sedangBaca = false; });
}

// ==================== TOMBOL ====================
$('power').addEventListener('click', function(){
  if (S.busy || (S.auto && S.ip)) return;
  var target = !S.on;
  S.busy = true; renderPower();
  perintahNyala(target).then(function(d){
    if (d.vfdOk === false) throw new Error('vfd');
    terapkan(d, false);
    if (typeof d.on !== 'boolean') S.on = target;
    tulisLog(S.on ? 'Alat dinyalakan' : 'Alat dimatikan');
  }).catch(function(e){
    if (e.status === 409){
      S.auto = true;
      tulisLog('Alat sedang di mode Otomatis. Klik tombol Manual dulu untuk menyalakan sendiri');
    }
    else if (e.status === 502 || e.message === 'vfd'){ S.vfdOk = false; tulisLog('VFD tidak merespons, perintah gagal'); }
    else tulisLog('Perintah gagal: alat tidak terhubung');
  }).then(function(){ S.busy = false; renderAll(); });
});

function setMode(auto){
  if (!S.ip){ tulisLog('Mode otomatis hanya tersedia saat terhubung ke alat. Isi alamat IP dulu'); return; }
  if (auto === S.auto) return;
  apiGet('/mode?auto=' + (auto ? 1 : 0)).then(function(d){
    terapkan(d, false);
    tulisLog(S.auto ? 'Mode otomatis aktif' : 'Mode manual aktif');
    renderAll();
  }).catch(function(){ tulisLog('Gagal mengubah mode: alat tidak terhubung'); });
}
$('modeAuto').addEventListener('click', function(){ setMode(true); });
$('modeManual').addEventListener('click', function(){ setMode(false); });

$('sendHz').addEventListener('click', function(){
  var hz = parseFloat($('hz').value);
  if (isNaN(hz) || hz < 0 || hz > FREKUENSI_MAKS){
    tulisLog('Frekuensi harus antara 0 dan ' + FREKUENSI_MAKS + ' Hz');
    return;
  }
  perintahFrekuensi(hz).then(function(d){
    terapkan(d, false);
    if (typeof d.freq !== 'number') S.freq = hz;
    S.vfdOk = true;
    tulisLog('Frekuensi VFD diatur ke ' + S.freq.toFixed(1) + ' Hz');
    renderPower();
  }).catch(function(e){
    if (e.status === 502){ S.vfdOk = false; tulisLog('VFD tidak merespons, frekuensi gagal diatur'); }
    else tulisLog('Perintah gagal: alat tidak terhubung');
    renderPower();
  });
});

$('setupForm').addEventListener('submit', function(ev){
  ev.preventDefault();
  S.ip = rapikanIp($('ip').value);
  $('ip').value = S.ip.replace(/^http:\/\//i, '');
  S.connected = null;
  S.auto = false; S.nextIn = -1; S.sisaSec = -1;
  KEYS.forEach(function(k){ S.hist[k] = []; });
  tulisLog(S.ip ? 'Alamat alat disimpan: ' + S.ip : 'Beralih ke mode simulasi');
  simpan(); renderAll(); baca();
});

// ==================== MULAI ====================
muat();
$('ip').value = S.ip.replace(/^http:\/\//i, '');
if (rapikanIp(IP_ALAT)) $('setupForm').hidden = true;   // IP sudah tertanam, sembunyikan form
renderAll();
baca();
setInterval(baca, INTERVAL_BACA);
setInterval(function(){
  if (S.on){ S.runSec++; if (S.sisaSec > 0) S.sisaSec--; }
  if (S.nextIn > 0) S.nextIn--;
  renderTimer(); renderSchedule();
}, 1000);
