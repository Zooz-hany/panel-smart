/* =========================================================
   سمارت كنترول — طبقة البيانات
   كل لوحة ليها كود. العميل بيدخل الكود فيشوف لوحته هو بس.
   الكود بيتعمل من لوحة التحكم (admin.html).

   وضعين:
   1) demo  = true  → بيانات وهمية + أكواد محفوظة على الجهاز (للعرض).
   2) demo  = false → Firebase حقيقي (المخ ESP32 بيكتب، والتطبيق بيقرا).
   ========================================================= */
(function (global) {
  'use strict';

  var CFG = {
    demo: true, // ← خليها false لما تتركب اللوحة

    firebase: {
      dbUrl: 'https://YOUR-PROJECT-default-rtdb.firebaseio.com',
      auth: 'YOUR_DATABASE_SECRET'
    },

    adminKey: 'SC-ADMIN-2026',   // ← كلمة سر لوحة التحكم، غيّرها
    pollMs: 2000,
    demoStepMs: 2000
  };

  var LS_CODE = 'sc-panel-code-v1';
  var LS_CODES = 'sc-panel-codes-v1';

  var code = null;        // كود اللوحة المسجّل على الجهاز
  var config = null;      // { house, fans, pumps }
  var state = null;
  var listener = null;
  var timer = null;
  var toastCb = null;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function r1(v) { return Math.round(v * 10) / 10; }
  function nowId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

  /* ================= أكواد اللوحات ================= */
  function genCode() {
    var A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    function part(n) { var s = ''; for (var i = 0; i < n; i++) s += A[Math.floor(Math.random() * A.length)]; return s; }
    return 'SC-' + part(4) + '-' + part(4);
  }

  function lsCodes() {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(LS_CODES) || '{}'); } catch (e) { o = {}; }
    if (CFG.demo && !o['SC-DEMO-2026']) {
      o['SC-DEMO-2026'] = { house: 'عنبر 1', fans: 4, pumps: 1, active: true, createdAt: Date.now() };
      saveLsCodes(o);
    }
    return o;
  }
  function saveLsCodes(o) { try { localStorage.setItem(LS_CODES, JSON.stringify(o)); } catch (e) {} }

  function fbUrl(path) {
    return CFG.firebase.dbUrl.replace(/\/$/, '') + '/' + path + '.json?auth=' + encodeURIComponent(CFG.firebase.auth);
  }
  function fbGet(path) {
    return fetch(fbUrl(path), { cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status); return r.json();
    });
  }
  function fbPut(path, obj) {
    return fetch(fbUrl(path), { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
  }
  function fbDel(path) {
    return fetch(fbUrl(path), { method: 'DELETE' }).then(function (r) { return r.json(); });
  }

  /* ================= الحالة ================= */
  function defaultState(cfg) {
    var t = Date.now();
    var fans = [];
    for (var i = 0; i < cfg.fans; i++) fans.push({ on: i < Math.min(3, cfg.fans), fault: i === cfg.fans - 1 && cfg.fans > 2 });
    var pumps = [];
    for (var p = 0; p < cfg.pumps; p++) pumps.push({ on: p === 0, amps: p === 0 ? 6.4 : 0 });
    return {
      ts: t, online: true,
      temp: 34.2, setTemp: 33, mode: 'auto',
      panelTemp: 41, volts: 221, amps: 9.9,
      fans: fans, pumps: pumps,
      heater: { on: false },
      water: { level: 65, float: 'ok' },
      power: { ok: true },
      alerts: [
        { id: 'a1', level: 'fault', title: 'عطل: مروحة ' + cfg.fans + ' فصلت', detail: 'زيادة حمل على الموتور · محتاجة مراجعة', t: t - 26 * 60 * 1000 },
        { id: 'a2', level: 'warn', title: 'فصل فاز', detail: 'رجعت الكهرباء بعد 12 دقيقة · اللوحة اشتغلت لوحدها', t: t - 3 * 3600 * 1000 },
        { id: 'a3', level: 'info', title: 'الشفاطات اشتغلت أوتوماتيك', detail: 'الحرارة عدت ' + (33.5) + '°', t: t - 4 * 3600 * 1000 }
      ]
    };
  }

  function stateKey() { return 'sc-panel-state-' + (code || 'none'); }

  function loadState(cfg) {
    if (CFG.demo) {
      try {
        var raw = localStorage.getItem(stateKey());
        if (raw) {
          var s = JSON.parse(raw);
          if (s && s.fans && s.fans.length === cfg.fans && s.pumps && s.pumps.length === cfg.pumps) {
            s.online = true; return s;
          }
        }
      } catch (e) {}
    }
    return defaultState(cfg);
  }

  function saveState() {
    if (!CFG.demo || !state) return;
    try { localStorage.setItem(stateKey(), JSON.stringify(state)); } catch (e) {}
  }

  function emit() { if (listener) listener(state, config); }

  function addAlert(level, title, detail) {
    state.alerts.unshift({ id: nowId(), level: level, title: title, detail: detail, t: Date.now() });
    if (state.alerts.length > 20) state.alerts.length = 20;
  }

  /* ================= المحاكاة ================= */
  function demoStep() {
    if (!state) return;
    var s = state;
    var running = s.fans.filter(function (f) { return f.on && !f.fault; }).length;
    var pumpsOn = s.pumps.filter(function (p) { return p.on; }).length;

    var d = 0;
    d += s.heater.on ? 0.07 : -0.015;
    d -= running * 0.04;
    d += (31 - s.temp) * 0.012;
    s.temp = clamp(s.temp + d + (Math.random() - 0.5) * 0.07, 18, 45);

    if (s.mode === 'auto') {
      var target = s.temp > s.setTemp ? clamp(1 + Math.floor((s.temp - s.setTemp) / 0.5), 1, s.fans.length) : 0;
      s.fans.forEach(function (f, i) { if (!f.fault) f.on = i < target; });
      s.heater.on = s.temp < s.setTemp - 0.2;
    }
    s.volts = clamp(221 + (Math.random() - 0.5) * 3, 208, 232);

    running = s.fans.filter(function (f) { return f.on && !f.fault; }).length;
    pumpsOn = s.pumps.filter(function (p) { return p.on; }).length;

    s.pumps.forEach(function (p, i) {
      p.amps = p.on ? r1(clamp(6.4 + i * 0.3 + (Math.random() - 0.5) * 0.5, 5.4, 7.6)) : 0;
    });
    var ampSum = 0.4 + running * 1.05 + (s.heater.on ? 4.6 : 0);
    s.pumps.forEach(function (p) { ampSum += p.amps; });
    s.amps = r1(ampSum);
    s.panelTemp = Math.round(clamp(33 + s.amps * 0.8 + (Math.random() - 0.5), 30, 62));

    if (pumpsOn > 0) s.water.level = clamp(s.water.level - 0.06 * pumpsOn, 0, 100);
    else s.water.level = clamp(s.water.level + 0.02, 0, 100);

    var lvl = s.water.level;
    if (lvl < 5 && s.water.float !== 'empty') {
      s.water.float = 'empty';
      s.pumps.forEach(function (p) { p.on = false; });
      addAlert('fault', 'الخزان فاضي', 'المضخة وقفت لوحدها عشان متحرقش');
    } else if (lvl < 15 && s.water.float === 'ok') {
      s.water.float = 'low';
      addAlert('warn', 'مياه خزان منخفضة', 'المستوى نزل تحت 15% · راجع الخزان');
    } else if (lvl > 25 && s.water.float !== 'ok') {
      s.water.float = 'ok';
    }

    s.ts = Date.now();
    s.online = true;
    saveState();
    emit();
  }

  /* ================= Firebase ================= */
  function num(v, d) { var n = Number(v); return isFinite(n) ? n : d; }

  function normalize(s, cfg) {
    if (!s) return null;
    var out = {
      ts: s.ts || 0, online: true,
      temp: num(s.temp, 0), setTemp: num(s.setTemp, 33), mode: s.mode || 'auto',
      panelTemp: num(s.panelTemp, 0), volts: num(s.volts, 0), amps: num(s.amps, 0),
      fans: [], pumps: [], heater: { on: !!(s.heater && s.heater.on) },
      water: { level: num(s.water && s.water.level, 0), float: (s.water && s.water.float) || 'ok' },
      power: { ok: !(s.power && s.power.ok === false) }, alerts: []
    };
    for (var i = 0; i < cfg.fans; i++) {
      var f = Array.isArray(s.fans) ? s.fans[i] : (s.fans && s.fans['f' + (i + 1)]);
      out.fans.push({ on: !!(f && f.on), fault: !!(f && f.fault) });
    }
    for (var p = 0; p < cfg.pumps; p++) {
      var q = Array.isArray(s.pumps) ? s.pumps[p] : (s.pumps && s.pumps['p' + (p + 1)]);
      out.pumps.push({ on: !!(q && q.on), amps: num(q && q.amps, 0) });
    }
    var al = s.alerts;
    if (Array.isArray(al)) {
      out.alerts = al.map(function (a) {
        return { id: a.id || nowId(), level: a.level || 'info', title: a.title || '', detail: a.detail || '', t: num(a.t, 0) };
      });
    } else if (al && typeof al === 'object') {
      Object.keys(al).forEach(function (k) {
        var a = al[k] || {};
        out.alerts.push({ id: k, level: a.level || 'info', title: a.title || '', detail: a.detail || '', t: num(a.t, 0) });
      });
    }
    out.alerts.sort(function (a, b) { return b.t - a.t; });
    return out;
  }

  function fbPoll() {
    fbGet('panels/' + code + '/state').then(function (s) {
      var n = normalize(s, config);
      if (n) { n.online = (Date.now() - n.ts) < 20000; state = n; emit(); }
    }).catch(function () { if (state) { state.online = false; emit(); } });
  }

  function sendCmd(obj) {
    if (CFG.demo) return Promise.resolve();
    obj.ts = Date.now();
    return fbPut('panels/' + code + '/cmd', obj).catch(function () {
      if (toastCb) toastCb('مش قادر يوصل للوحة · راجع الإنترنت');
    });
  }

  /* ================= الأوامر ================= */
  function applyDemo(fn) {
    fn(state);
    state.ts = Date.now();
    saveState();
    emit();
  }

  var API = {
    CFG: CFG,

    /* الكود المسجّل على الجهاز */
    savedCode: function () { try { return localStorage.getItem(LS_CODE); } catch (e) { return null; } },

    /* يدخل كود ويرجّع true لو الكود صح */
    enterCode: function (raw, cb) {
      var c = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
      if (!c) { cb(false, 'اكتب كود اللوحة'); return; }
      function ok(cfg) {
        code = c; config = cfg;
        try { localStorage.setItem(LS_CODE, c); } catch (e) {}
        cb(true);
      }
      if (CFG.demo) {
        var all = lsCodes();
        var cfg = all[c];
        if (!cfg) { cb(false, 'الكود ده مش موجود'); return; }
        ok({ house: cfg.house, fans: cfg.fans, pumps: cfg.pumps });
      } else {
        fbGet('codes/' + c).then(function (cfg) {
          if (!cfg) { cb(false, 'الكود ده مش موجود'); return; }
          if (cfg.active === false) { cb(false, 'اللوحة دي متوقفة · كلم سمارت كنترول'); return; }
          ok({ house: cfg.house || 'العنبر', fans: num(cfg.fans, 4), pumps: num(cfg.pumps, 1) });
        }).catch(function () { cb(false, 'مشكلة في الاتصال · جرب تاني'); });
      }
    },

    exitCode: function () {
      try { localStorage.removeItem(LS_CODE); } catch (e) {}
      code = null; config = null; state = null;
      if (timer) { clearInterval(timer); timer = null; }
    },

    getConfig: function () { return config; },
    getState: function () { return state; },
    onToast: function (cb) { toastCb = cb; },

    /* تشغيل بعد ما الكود يتسجل */
    start: function (cb) {
      if (!config) return false;
      listener = cb;
      state = loadState(config);
      emit();
      if (timer) clearInterval(timer);
      if (CFG.demo) timer = setInterval(demoStep, CFG.demoStepMs);
      else { fbPoll(); timer = setInterval(fbPoll, CFG.pollMs); }
      return true;
    },

    /* ---------- أوامر التشغيل ---------- */
    setFan: function (i, on) {
      if (CFG.demo) applyDemo(function (s) { if (s.fans[i] && !s.fans[i].fault) { s.fans[i].on = on; s.mode = 'manual'; } });
      else { var o = {}; o['fan' + (i + 1)] = on; o.mode = 'manual'; sendCmd(o); }
    },

    setFansAll: function (on) {
      if (CFG.demo) applyDemo(function (s) { s.fans.forEach(function (f) { if (!f.fault) f.on = on; }); s.mode = 'manual'; });
      else sendCmd({ fans: on ? 'on' : 'off', mode: 'manual' });
    },

    setHeater: function (on) {
      if (CFG.demo) applyDemo(function (s) { s.heater.on = on; s.mode = 'manual'; });
      else sendCmd({ heater: on, mode: 'manual' });
    },

    setPump: function (i, on) {
      if (CFG.demo) applyDemo(function (s) { if (s.pumps[i]) { s.pumps[i].on = on; s.mode = 'manual'; } });
      else { var o = {}; o['pump' + (i + 1)] = on; o.mode = 'manual'; sendCmd(o); }
    },

    setSetTemp: function (v) {
      var val = clamp(Math.round(v * 2) / 2, 18, 40);
      if (CFG.demo) applyDemo(function (s) { s.setTemp = val; });
      else sendCmd({ setTemp: val });
      return val;
    },

    setMode: function (m) {
      if (CFG.demo) applyDemo(function (s) { s.mode = m; });
      else sendCmd({ mode: m });
    },

    /* ---------- لوحة التحكم (admin) ---------- */
    adminLogin: function (key) { return String(key || '') === CFG.adminKey; },

    createPanel: function (data) {
      var c = (data.code || '').toUpperCase().trim() || genCode();
      var cfg = {
        house: data.house || 'العنبر',
        fans: clamp(parseInt(data.fans, 10) || 4, 1, 8),
        pumps: clamp(parseInt(data.pumps, 10) || 1, 1, 2),
        active: true,
        phone: data.phone || '',
        createdAt: Date.now()
      };
      if (CFG.demo) {
        var all = lsCodes(); all[c] = cfg; saveLsCodes(all);
        return Promise.resolve(c);
      }
      return fbGet('codes/' + c).then(function (exists) {
        if (exists) throw new Error('الكود مستخدم قبل كده');
        return fbPut('codes/' + c, cfg);
      }).then(function () { return c; });
    },

    listPanels: function () {
      if (CFG.demo) {
        var all = lsCodes();
        return Promise.resolve(Object.keys(all).map(function (k) {
          var v = all[k]; return { code: k, house: v.house, fans: v.fans, pumps: v.pumps, active: v.active !== false, phone: v.phone || '' };
        }).sort(function (a, b) { return a.house < b.house ? -1 : 1; }));
      }
      return fbGet('codes').then(function (obj) {
        if (!obj) return [];
        return Object.keys(obj).map(function (k) {
          var v = obj[k] || {};
          return { code: k, house: v.house || '', fans: num(v.fans, 4), pumps: num(v.pumps, 1), active: v.active !== false, phone: v.phone || '' };
        }).sort(function (a, b) { return a.house < b.house ? -1 : 1; });
      });
    },

    deletePanel: function (c) {
      if (CFG.demo) { var all = lsCodes(); delete all[c]; saveLsCodes(all); return Promise.resolve(); }
      return Promise.all([fbDel('codes/' + c), fbDel('panels/' + c)]);
    },

    togglePanel: function (c, active) {
      if (CFG.demo) { var all = lsCodes(); if (all[c]) { all[c].active = active; saveLsCodes(all); } return Promise.resolve(); }
      return fbPut('codes/' + c + '/active', active);
    },

    genCode: genCode
  };

  global.PanelStore = API;
})(window);
