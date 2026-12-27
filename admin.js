/* سمارت كنترول — لوحة التحكم (إدارة اللوحات والأكواد) */
(function () {
  'use strict';
  var S = window.PanelStore;
  var $ = function (id) { return document.getElementById(id); };
  var lastCode = null;
  var SESSION = 'sc-admin-session';

  function toast(msg) {
    var n = $('toast');
    n.textContent = msg;
    n.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function () { n.classList.remove('show'); }, 2200);
  }

  function loggedIn() {
    try { return sessionStorage.getItem(SESSION) === '1'; } catch (e) { return false; }
  }

  function showDash() {
    $('loginBox').style.display = 'none';
    $('dash').style.display = 'block';
    $('modeNote').textContent = S.CFG.demo
      ? 'الوضع الحالي: تجريبي — الأكواد بتتحفظ على الجهاز ده بس. لما تحوّل لـ Firebase في ملف store.js، الأكواد بتتحفظ على السيرفر وتشتغل على أي موبايل.'
      : 'الوضع الحالي: Firebase — الأكواد بتتحفظ على السيرفر وتشتغل على أي موبايل.';
    loadList();
  }

  $('loginForm').addEventListener('submit', function (e) {
    e.preventDefault();
    if (S.adminLogin($('passInput').value)) {
      try { sessionStorage.setItem(SESSION, '1'); } catch (err) {}
      $('loginErr').textContent = '';
      showDash();
    } else {
      $('loginErr').textContent = 'كلمة السر غلط';
      $('passInput').value = '';
    }
  });

  $('logoutBtn').addEventListener('click', function () {
    try { sessionStorage.removeItem(SESSION); } catch (e) {}
    location.reload();
  });

  $('panelForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var data = {
      house: $('fHouse').value.trim(),
      fans: $('fFans').value,
      pumps: $('fPumps').value,
      phone: $('fPhone').value.trim()
    };
    if (!data.house) { toast('اكتب اسم العنبر'); return; }
    S.createPanel(data).then(function (code) {
      lastCode = code;
      $('resultCode').textContent = code;
      $('resultBox').classList.add('show');
      $('fHouse').value = '';
      $('fPhone').value = '';
      loadList();
      toast('اتعمل كود جديد');
    }).catch(function (err) {
      toast(err && err.message ? err.message : 'مش قادر يعمل الكود');
    });
  });

  $('copyBtn').addEventListener('click', function () {
    if (!lastCode) return;
    navigator.clipboard.writeText(lastCode).then(function () {
      toast('اتنسخ');
    }).catch(function () {
      toast('الكود: ' + lastCode);
    });
  });

  $('openBtn').addEventListener('click', function () {
    if (!lastCode) return;
    window.open('index.html?code=' + encodeURIComponent(lastCode), '_blank');
  });

  function loadList() {
    S.listPanels().then(function (rows) {
      var box = $('list');
      box.innerHTML = '';
      if (!rows.length) {
        box.innerHTML = '<div class="empty2">مفيش لوحات لسه · ضيف أول لوحة من فوق</div>';
        return;
      }
      $('dashSub').textContent = 'سمارت كنترول · ' + rows.length + ' لوحة مسجّلة';
      rows.forEach(function (r) {
        var d = document.createElement('div');
        d.className = 'row';
        d.innerHTML =
          '<div class="info">' +
            '<div class="h"><span class="dot2' + (r.active ? '' : ' off') + '"></span><span class="hh"></span></div>' +
            '<div class="c"></div>' +
            '<div class="m"></div>' +
          '</div>' +
          '<div class="acts">' +
            '<button type="button" data-act="copy">نسخ</button>' +
            '<button type="button" data-act="toggle">' + (r.active ? 'إيقاف' : 'تشغيل') + '</button>' +
            '<button type="button" class="del" data-act="del">حذف</button>' +
          '</div>';
        d.querySelector('.hh').textContent = r.house || 'بدون اسم';
        d.querySelector('.c').textContent = r.code;
        d.querySelector('.m').textContent = r.fans + ' شفاط · ' + r.pumps + ' مضخة' + (r.phone ? ' · ' + r.phone : '');
        d.querySelector('[data-act=copy]').addEventListener('click', function () {
          navigator.clipboard.writeText(r.code).then(function () { toast('اتنسخ'); }).catch(function () { toast(r.code); });
        });
        d.querySelector('[data-act=toggle]').addEventListener('click', function () {
          S.togglePanel(r.code, !r.active).then(loadList);
        });
        d.querySelector('[data-act=del]').addEventListener('click', function () {
          if (!confirm('تحذف لوحة ' + (r.house || r.code) + '؟')) return;
          S.deletePanel(r.code).then(function () { loadList(); toast('اتحذفت'); });
        });
        box.appendChild(d);
      });
    }).catch(function () {
      $('list').innerHTML = '<div class="empty2">مش قادر يجيب اللوحات · راجع الاتصال</div>';
    });
  }

  if (loggedIn()) showDash();
})();
