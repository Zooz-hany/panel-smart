/* سمارت كنترول — واجهة الموبايل */
(function () {
  'use strict';
  var S = window.PanelStore;
  var $ = function (id) { return document.getElementById(id); };
  var cfg = null;
  var RING_C = 2 * Math.PI * 48;
  var MIN_T = 20, MAX_T = 40;

  var ICON_PUMP = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="#8FB4FF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.4"/><path d="M12 7.6l3.2 4.4H8.8L12 7.6z"/><path d="M8.4 15.2h7.2"/></svg>';

  var ICONS = {
    fault: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FF7A7A" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 7.6v5"/><path d="M12 16.2v.2"/></svg>',
    warn: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#FFB020" stroke-width="2.2" stroke-linecap="round"><path d="M13 2.6L5 13.4h5.4L10.6 21.4 19 10.6h-5.6l-.4-8z"/></svg>',
    info: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#6FA0FF" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="8.6"/><path d="M12 11v5.4"/><path d="M12 7.8v.2"/></svg>'
  };

  function fmtTime(ts) {
    var d = new Date(ts), h = d.getHours(), m = d.getMinutes();
    var ap = h < 12 ? 'ص' : 'م', h12 = h % 12; if (h12 === 0) h12 = 12;
    return h12 + ':' + (m < 10 ? '0' + m : m) + ' ' + ap;
  }
  function fmtAgo(ts) {
    var s = Math.max(0, Math.round((Date.now() - ts) / 1000));
    if (s < 20) return 'الآن';
    if (s < 90) return 'منذ دقيقة';
    var m = Math.round(s / 60);
    if (m < 60) return 'منذ ' + m + ' دقيقة';
    var h = Math.round(m / 60);
    if (h < 24) return 'منذ ' + h + ' ساعة';
    return fmtTime(ts);
  }
  function pct(v) { return Math.max(0, Math.min(100, ((v - MIN_T) / (MAX_T - MIN_T)) * 100)); }
  function setSwitch(node, on) {
    if (!node) return;
    node.classList.toggle('on', !!on);
    node.classList.toggle('off', !on);
    node.setAttribute('aria-checked', on ? 'true' : 'false');
  }
  function one(v) { return (Math.round(v * 10) / 10).toFixed(1); }

  /* ================= شاشة الكود ================= */
  var gate = $('gate'), app = $('app');

  function showErr(msg) { $('gateErr').textContent = msg || ''; }

  function tryEnter(code, silent) {
    S.enterCode(code, function (ok, msg) {
      if (!ok) {
        if (silent) { showGate(); } else { showErr(msg); }
        return;
      }
      startApp();
    });
  }

  function showGate() {
    gate.classList.remove('hide');
    app.classList.add('hide');
  }

  $('codeForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var v = $('codeInput').value;
    showErr('');
    tryEnter(v, false);
  });
  $('codeInput').addEventListener('input', function () {
    this.value = this.value.toUpperCase();
  });

  /* ================= بناء الواجهة حسب اللوحة ================= */
  function buildFans() {
    var box = $('fanTiles');
    box.innerHTML = '';
    for (var i = 0; i < cfg.fans; i++) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'fan';
      b.setAttribute('data-fan', i);
      b.textContent = i + 1;
      box.appendChild(b);
    }
  }

  function buildPumps() {
    var card = $('pumpCard');
    if (cfg.pumps === 1) {
      card.innerHTML =
        '<div class="ctop"><div class="clabel">' + ICON_PUMP + 'المضخة الغاطسة</div>' +
        '<button class="sw on" id="pumpSw0" type="button" role="switch"><span class="k"></span></button></div>' +
        '<div class="big green" id="pumpBig0">شغالة</div>' +
        '<div class="amp"><span id="pumpAmps0">6.4</span><i>أمبير</i></div>' +
        '<div class="bars" id="pumpBars0"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>';
    } else {
      var rows = '';
      for (var i = 0; i < cfg.pumps; i++) {
        rows += '<div class="prow">' +
          '<div class="pl">المضخة ' + (i + 1) + '</div>' +
          '<div class="pv green" id="pumpState' + i + '">شغالة</div>' +
          '<span class="pa"><b id="pumpAmps' + i + '">0</b><i>أمبير</i></span>' +
          '<button class="sw on" id="pumpSw' + i + '" type="button" role="switch"><span class="k"></span></button>' +
          '</div>';
      }
      card.innerHTML = '<div class="clabel">' + ICON_PUMP + 'المضخات الغاطسة</div><div class="pumpList">' + rows + '</div>';
    }
  }

  function bindPump(i) {
    var sw = $('pumpSw' + i);
    if (!sw) return;
    sw.addEventListener('click', function () {
      var s = S.getState();
      if (s.water.float === 'empty') { toast('الخزان فاضي · مينفعش تشغّل المضخة'); return; }
      S.setPump(i, !s.pumps[i].on);
    });
  }

  /* ================= الرسم ================= */
  function alertNode(a) {
    var d = document.createElement('div');
    d.className = 'al ' + (a.level || 'info');
    d.innerHTML = '<div class="adot">' + (ICONS[a.level] || ICONS.info) + '</div>' +
      '<div class="ab"><div class="ah"><b></b><em></em></div><div class="as"></div></div>';
    d.querySelector('b').textContent = a.title || '';
    d.querySelector('em').textContent = a.t ? fmtTime(a.t) : '';
    d.querySelector('.as').textContent = a.detail || '';
    return d;
  }

  function renderAlerts(list, target, limit) {
    target.innerHTML = '';
    var arr = list.slice(0, limit || 99);
    if (!arr.length) {
      var e = document.createElement('div');
      e.className = 'empty';
      e.textContent = 'مفيش أعطال ولا تنبيهات دلوقتي';
      target.appendChild(e);
      return;
    }
    arr.forEach(function (a) { target.appendChild(alertNode(a)); });
  }

  function render(s) {
    if (!s) return;

    var online = s.online !== false;
    $('connDot').classList.toggle('off', !online);
    $('connText').textContent = (online ? 'متصل' : 'مقطوع') + ' · آخر تحديث ' + fmtAgo(s.ts || Date.now());

    var auto = s.mode !== 'manual';
    var mc = $('modeChip');
    mc.innerHTML = '<i></i> ' + (auto ? 'أوتوماتيك' : 'يدوي');
    mc.classList.toggle('manual', !auto);

    /* حرارة */
    $('tempVal').textContent = one(s.temp);
    $('setVal').textContent = one(s.setTemp).replace('.0', '');
    var diff = s.temp - s.setTemp;
    var t = Math.abs(diff) < 0.15 ? 'على الضبط'
      : (diff < 0 ? 'أقل ' + Math.abs(diff).toFixed(1) + '° عن المطلوب' : 'أعلى ' + diff.toFixed(1) + '° عن المطلوب');
    $('tempDiff').textContent = t;
    $('tempDiff').style.color = Math.abs(diff) > 1 ? '#FFB020' : '#E8B98A';
    $('setpEl').style.right = pct(s.setTemp) + '%';
    $('markEl').style.right = pct(s.temp) + '%';
    $('bandEl').style.right = pct(s.setTemp - 0.5) + '%';
    $('bandEl').style.width = Math.max(4, pct(s.setTemp + 0.5) - pct(s.setTemp - 0.5)) + '%';

    /* قياسات (0 = مش مركّب) */
    $('voltsVal').textContent = s.volts > 50 ? Math.round(s.volts) : '—';
    $('ampsVal').textContent = s.amps > 0.2 ? one(s.amps) : '—';
    $('panelTempVal').textContent = s.panelTemp > 5 ? Math.round(s.panelTemp) : '—';

    /* شفاطات */
    var running = 0;
    s.fans.forEach(function (f) { if (f.on && !f.fault) running++; });
    var tiles = $('fanTiles').querySelectorAll('.fan');
    s.fans.forEach(function (f, i) {
      var n = tiles[i]; if (!n) return;
      n.classList.toggle('bad', !!f.fault);
      n.classList.toggle('off', !f.on && !f.fault);
    });
    $('fansBig').innerHTML = running + ' <small>من ' + cfg.fans + ' شغالة</small>';
    setSwitch($('fansSw'), running > 0);

    /* سخان */
    setSwitch($('heaterSw'), s.heater.on);
    $('heaterBig').textContent = s.heater.on ? 'شغال' : 'واقف';
    $('heaterBig').className = 'big ' + (s.heater.on ? 'green' : 'grey');
    $('heaterSub').innerHTML = auto
      ? 'هيقف أوتوماتيك عند <b>' + $('setVal').textContent + '°</b>'
      : 'شغال يدوي · رجّعه أوتوماتيك من فوق';

    /* مضخات */
    s.pumps.forEach(function (p, i) {
      var sw = $('pumpSw' + i), big = $('pumpBig' + i), st = $('pumpState' + i), amps = $('pumpAmps' + i), bars = $('pumpBars' + i);
      setSwitch(sw, p.on);
      if (big) { big.textContent = p.on ? 'شغالة' : 'واقفة'; big.className = 'big ' + (p.on ? 'green' : 'grey'); }
      if (st) { st.textContent = p.on ? 'شغالة' : 'واقفة'; st.className = 'pv ' + (p.on ? 'green' : 'grey'); }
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

    /* خزان */
    var lvl = Math.round(s.water.level);
    $('tankVal').textContent = lvl;
    $('tankRing').setAttribute('stroke-dasharray', (RING_C * lvl / 100).toFixed(0) + ' ' + RING_C.toFixed(0));
    var st2 = 'متوسط', col = 'url(#gg)';
    if (lvl >= 80) st2 = 'ممتلئ';
    else if (lvl < 15) { st2 = 'منخفض'; col = '#FFB020'; }
    if (s.water.float === 'empty' || lvl <= 2) { st2 = 'فاضي'; col = '#FF5A5A'; }
    $('tankState').textContent = st2;
    $('tankState').style.color = st2 === 'منخفض' ? '#FFB020' : (st2 === 'فاضي' ? '#FF9C9C' : '');
    $('tankRing').setAttribute('stroke', col);

    /* تنبيهات */
    renderAlerts(s.alerts, $('alertList'), 3);
    renderAlerts(s.alerts, $('alertListAll'), 99);
    var hot = s.alerts.filter(function (a) { return a.level === 'fault' || a.level === 'warn'; }).length;
    $('bellBadge').textContent = hot;
    $('bellBadge').classList.toggle('hide', hot === 0);

    /* بيانات */
    $('infoTs').textContent = fmtTime(s.ts || Date.now());
  }

  /* ================= تفاعلات ================= */
  var toastTimer = null;
  function toast(msg) {
    var n = $('toast');
    n.textContent = msg;
    n.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { n.classList.remove('show'); }, 2400);
  }
  S.onToast(toast);

  function bind(id, fn) { var n = $(id); if (n) n.addEventListener('click', fn); }

  bind('modeChip', function () {
    var s = S.getState();
    var next = s.mode === 'manual' ? 'auto' : 'manual';
    S.setMode(next);
    toast(next === 'auto' ? 'التحكم رجع أوتوماتيك' : 'التحكم بقى يدوي');
  });
  bind('setMinus', function () { S.setSetTemp(S.getState().setTemp - 0.5); });
  bind('setPlus', function () { S.setSetTemp(S.getState().setTemp + 0.5); });
  bind('fansSw', function () {
    var s = S.getState();
    var running = s.fans.filter(function (f) { return f.on && !f.fault; }).length;
    S.setFansAll(running === 0);
  });
  bind('heaterSw', function () { S.setHeater(!S.getState().heater.on); });
  bind('demoTag', function () { openSheet('infoSheet'); });
  bind('infoBtn', function () { openSheet('infoSheet'); });
  bind('bellBtn', function () { openSheet('alertsSheet'); });
  bind('allAlerts', function () { openSheet('alertsSheet'); });

  $('fanTiles').addEventListener('click', function (e) {
    var b = e.target.closest('.fan');
    if (!b) return;
    var i = Number(b.getAttribute('data-fan'));
    var f = S.getState().fans[i];
    if (f.fault) { toast('مروحة ' + (i + 1) + ' فيها عطل · اتصل بالفني'); return; }
    S.setFan(i, !f.on);
  });

  bind('exitBtn', function () {
    S.exitCode();
    $('codeInput').value = '';
    closeSheets();
    showGate();
  });

  function openSheet(id) { $(id).classList.add('open'); }
  function closeSheets() {
    document.querySelectorAll('.sheet.open').forEach(function (n) { n.classList.remove('open'); });
  }
  document.querySelectorAll('.sheet').forEach(function (sh) {
    sh.addEventListener('click', function (e) {
      if (e.target === sh || e.target.hasAttribute('data-close')) closeSheets();
    });
  });

  /* ================= تشغيل ================= */
  function startApp() {
    cfg = S.getConfig();
    gate.classList.add('hide');
    app.classList.remove('hide');
    $('houseName').textContent = cfg.house || 'لوحة العنبر';
    $('infoHouse').textContent = cfg.house || '—';
    $('infoFans').textContent = cfg.fans;
    $('infoPumps').textContent = cfg.pumps;
    $('infoCode').textContent = S.savedCode() || '—';
    $('infoMode').textContent = S.CFG.demo ? 'تجريبي (بيانات وهمية)' : 'حقيقي — Firebase';
    $('demoTag').classList.toggle('hide', !S.CFG.demo);
    buildFans();
    buildPumps();
    for (var i = 0; i < cfg.pumps; i++) bindPump(i);
    S.start(render);
    if (S.CFG.demo) setTimeout(function () { toast('وضع تجريبي · بيانات وهمية للعرض'); }, 900);
  }

  var urlCode = null;
  try { urlCode = new URLSearchParams(location.search).get('code'); } catch (e) {}
  if (urlCode) {
    $('codeInput').value = urlCode;
    tryEnter(urlCode, true);
  } else {
    var saved = S.savedCode();
    if (saved) tryEnter(saved, true); else showGate();
  }
})();
