/* سمارت كنترول — شاشة اللوحة 7 بوصة */
(function () {
  'use strict';
  var S = window.PanelStore;
  var $ = function (id) { return document.getElementById(id); };
  var cfg = null;
  var RING_C = 2 * Math.PI * 48;
  var MIN_T = 20, MAX_T = 40;

  var WD = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  var MO = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var ICON_PUMP = '<svg viewBox="0 0 24 24" fill="none" stroke="#8FB4FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.6l3.2 4.4H8.8L12 7.6z"/><path d="M8.4 15.2h7.2"/></svg>';

  function pct(v) { return Math.max(0, Math.min(100, ((v - MIN_T) / (MAX_T - MIN_T)) * 100)); }
  function one(v) { return (Math.round(v * 10) / 10).toFixed(1); }
  function fmtTime(ts) {
    var d = new Date(ts), h = d.getHours(), m = d.getMinutes();
    var ap = h < 12 ? 'ص' : 'م', h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + (m < 10 ? '0' + m : m) + ' ' + ap;
  }
  function clock() {
    var d = new Date();
    $('clockT').textContent = fmtTime(d.getTime());
    $('clockD').textContent = WD[d.getDay()] + ' ' + d.getDate() + ' ' + MO[d.getMonth()];
  }
  clock();
  setInterval(clock, 15000);

  function setSw(node, on) {
    if (!node) return;
    node.classList.toggle('on', !!on);
    node.classList.toggle('off', !on);
  }

  /* ---------- بناء حسب اللوحة ---------- */
  function buildFans() {
    var box = $('fanTiles');
    box.innerHTML = '';
    for (var i = 0; i < cfg.fans; i++) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'ftile';
      b.setAttribute('data-fan', i);
      b.textContent = i + 1;
      box.appendChild(b);
    }
  }

  function buildPumps() {
    var card = $('pumpCard');
    if (cfg.pumps === 1) {
      card.innerHTML =
        '<div class="fhead"><div class="ttl">المضخة الغاطسة</div>' +
        '<button class="sw on" id="pumpSw0" type="button" aria-label="المضخة"><span class="k"></span></button></div>' +
        '<div class="pstate" id="pumpBig0"><i></i> شغالة</div>' +
        '<div class="amp"><span id="pumpAmps0">6.4</span><i>أمبير</i></div>' +
        '<div class="bars" id="pumpBars0"><i></i><i></i><i></i><i></i><i></i><i></i></div>';
    } else {
      var rows = '';
      for (var i = 0; i < cfg.pumps; i++) {
        rows += '<div class="prow"><div class="pl">المضخة ' + (i + 1) + '</div>' +
          '<div class="pv" id="pumpState' + i + '">شغالة</div>' +
          '<span class="pa"><b id="pumpAmps' + i + '">0</b><i>أمبير</i></span>' +
          '<button class="sw on" id="pumpSw' + i + '" type="button"><span class="k"></span></button></div>';
      }
      card.innerHTML = '<div class="ttl">المضخات الغاطسة</div><div class="pumpList">' + rows + '</div>';
    }
    for (var p = 0; p < cfg.pumps; p++) bindPump(p);
  }

  function bindPump(i) {
    var sw = $('pumpSw' + i);
    if (!sw) return;
    sw.addEventListener('click', function (e) {
      e.stopPropagation();
      var s = S.getState();
      if (s.water.float === 'empty') return;
      S.setPump(i, !s.pumps[i].on);
    });
  }

  /* ---------- الرسم ---------- */
  function render(s) {
    if (!s) return;

    var online = s.online !== false;
    var pill = $('connPill');
    pill.classList.toggle('off', !online);
    pill.lastChild.textContent = online ? ' متصل' : ' مقطوع';

    var auto = s.mode !== 'manual';
    var mc = $('modeChip');
    mc.innerHTML = '<i></i> ' + (auto ? 'أوتوماتيك' : 'يدوي');
    mc.classList.toggle('manual', !auto);

    $('tempVal').textContent = one(s.temp);
    $('setVal').textContent = one(s.setTemp).replace('.0', '');
    var diff = s.temp - s.setTemp;
    $('tempDiff').textContent = Math.abs(diff) < 0.15 ? 'على الضبط'
      : (diff < 0 ? 'أقل ' + Math.abs(diff).toFixed(1) + '°' : 'أعلى ' + diff.toFixed(1) + '°');
    $('setpEl').style.right = pct(s.setTemp) + '%';
    $('markEl').style.right = pct(s.temp) + '%';
    $('bandEl').style.right = pct(s.setTemp - 0.5) + '%';
    $('bandEl').style.width = Math.max(3, pct(s.setTemp + 0.5) - pct(s.setTemp - 0.5)) + '%';

    $('voltsVal').textContent = s.volts > 50 ? Math.round(s.volts) : '—';
    $('ampsVal').textContent = s.amps > 0.2 ? one(s.amps) : '—';
    $('panelTempVal').textContent = s.panelTemp > 5 ? Math.round(s.panelTemp) : '—';

    var running = 0;
    s.fans.forEach(function (f) { if (f.on && !f.fault) running++; });
    $('fansBig').innerHTML = running + ' <small>من ' + cfg.fans + ' شغالة</small>';
    setSw($('fansSw'), running > 0);
    var tiles = $('fanTiles').querySelectorAll('.ftile');
    s.fans.forEach(function (f, i) {
      if (!tiles[i]) return;
      tiles[i].classList.toggle('bad', !!f.fault);
      tiles[i].classList.toggle('off', !f.on && !f.fault);
    });

    s.pumps.forEach(function (p, i) {
      setSw($('pumpSw' + i), p.on);
      var big = $('pumpBig' + i), st = $('pumpState' + i), amps = $('pumpAmps' + i), bars = $('pumpBars' + i);
      if (big) {
        big.innerHTML = '<i></i> ' + (p.on ? 'شغالة' : 'واقفة');
        big.classList.toggle('off', !p.on);
      }
      if (st) { st.textContent = p.on ? 'شغالة' : 'واقفة'; st.classList.toggle('grey', !p.on); }
      if (amps) amps.textContent = p.on ? one(p.amps) : '0.0';
      if (bars) {
        var bs = bars.querySelectorAll('i');
        var base = p.on ? Math.min(1, p.amps / 8) : 0.05;
        for (var k = 0; k < bs.length; k++) {
          var h = base * (0.55 + 0.45 * Math.abs(Math.sin((k + 1) * 1.7 + p.amps)));
          bs[k].style.height = Math.max(8, Math.round(h * 100)) + '%';
        }
      }
    });

    var lvl = Math.round(s.water.level);
    $('tankVal').textContent = lvl;
    $('tankRing').setAttribute('stroke-dasharray', (RING_C * lvl / 100).toFixed(0) + ' ' + RING_C.toFixed(0));
    var st2 = 'متوسط', col = 'url(#gg)';
    if (lvl >= 80) st2 = 'ممتلئ';
    else if (lvl < 15) { st2 = 'منخفض'; col = '#FFB020'; }
    if (s.water.float === 'empty' || lvl <= 2) { st2 = 'فاضي'; col = '#FF5A5A'; }
    $('tankState').textContent = st2;
    $('tankRing').setAttribute('stroke', col);

    /* أزرار كبيرة */
    var bf = $('btnFans');
    bf.classList.toggle('on', running > 0);
    bf.classList.toggle('off', running === 0);
    $('btnFansState').textContent = running > 0 ? 'شغال' : 'واقف';
    $('btnFansSub').textContent = running + ' من ' + cfg.fans + ' شغالة';

    var bh = $('btnHeater');
    bh.classList.toggle('off', !s.heater.on);
    $('btnHeaterState').textContent = s.heater.on ? 'شغال' : 'واقف';
    $('btnHeaterSub').textContent = s.heater.on ? 'هيقف عند ' + $('setVal').textContent + '°' : 'مش شغال';

    var pumpsOn = s.pumps.filter(function (p) { return p.on; }).length;
    var bp = $('btnPump');
    bp.classList.toggle('on', pumpsOn > 0);
    bp.classList.toggle('off', pumpsOn === 0);
    $('btnPumpState').textContent = pumpsOn > 0 ? 'شغالة' : 'واقفة';
    $('btnPumpSub').textContent = pumpsOn > 0 ? (one(s.pumps[0].amps) + ' أمبير') : ('الخزان ' + lvl + '%');

    /* شريط التنبيه */
    var a = s.alerts && s.alerts[0];
    var si = $('stripIcon');
    if (a) {
      si.className = 'si ' + (a.level === 'fault' ? 'r' : a.level === 'warn' ? 'h' : 'g');
      si.innerHTML = a.level === 'fault'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="#FF7A7A" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 7.6v5"/><path d="M12 16.2v.2"/></svg>'
        : a.level === 'warn'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="#FFB020" stroke-width="2.4" stroke-linecap="round"><path d="M13 2.6L5 13.4h5.4L10.6 21.4 19 10.6h-5.6l-.4-8z"/></svg>'
        : '<svg viewBox="0 0 24 24" fill="none" stroke="#5EE39A" stroke-width="2.4" stroke-linecap="round"><path d="M5 12.6l4.2 4.2L19 6.8"/></svg>';
      $('stripText').innerHTML = '<b></b> · <span></span>';
      $('stripText').querySelector('b').textContent = a.title;
      $('stripText').querySelector('span').textContent = a.t ? fmtTime(a.t) : '';
    } else {
      si.className = 'si g';
      si.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="#5EE39A" stroke-width="2.4" stroke-linecap="round"><path d="M5 12.6l4.2 4.2L19 6.8"/></svg>';
      $('stripText').innerHTML = '<b>مفيش أعطال · كل حاجة تمام</b>';
    }
  }

  /* ---------- لمس ---------- */
  $('btnFans').addEventListener('click', function () {
    var s = S.getState();
    var running = s.fans.filter(function (f) { return f.on && !f.fault; }).length;
    S.setFansAll(running === 0);
  });
  $('btnHeater').addEventListener('click', function () { S.setHeater(!S.getState().heater.on); });
  $('btnPump').addEventListener('click', function () {
    var s = S.getState();
    if (s.water.float === 'empty') return;
    var anyOn = s.pumps.some(function (p) { return p.on; });
    for (var i = 0; i < s.pumps.length; i++) S.setPump(i, !anyOn);
  });
  $('fanTiles').addEventListener('click', function (e) {
    var b = e.target.closest('.ftile');
    if (!b) return;
    var i = Number(b.getAttribute('data-fan'));
    var f = S.getState().fans[i];
    if (f.fault) return;
    S.setFan(i, !f.on);
  });

  /* ---------- تشغيل ---------- */
  function startApp() {
    cfg = S.getConfig();
    $('gate').classList.add('hide');
    $('scr').classList.remove('hide');
    $('houseName').textContent = cfg.house || 'عنبر 1';
    buildFans();
    buildPumps();
    S.start(render);
  }

  $('codeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    $('gateErr').textContent = '';
    S.enterCode($('codeInput').value, function (ok, msg) {
      if (!ok) { $('gateErr').textContent = msg || ''; return; }
      startApp();
    });
  });
  $('codeInput').addEventListener('input', function () { this.value = this.value.toUpperCase(); });

  var urlCode = null;
  try { urlCode = new URLSearchParams(location.search).get('code'); } catch (e) {}
  var initial = urlCode || S.savedCode();
  if (initial) {
    S.enterCode(initial, function (ok) { if (ok) startApp(); });
  }
})();
