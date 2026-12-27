# سمارت كنترول — لوحة العنبر الذكية

لوحة تحكم عنبر دواجن: تطبيق موبايل + شاشة على اللوحة + مخ ESP32.

## الملفات

| الملف | إيه ده |
|---|---|
| `index.html` | تطبيق الموبايل (بيدخل بكود اللوحة) |
| `panel.html` | شاشة اللوحة ٧ بوصة (landscape) |
| `admin.html` | لوحة التحكم — إضافة لوحات وتوليد أكواد |
| `guide.html` | دليل التركيب الكامل |
| `wiring.png` | رسمة التوصيل |
| `store.js` | طبقة البيانات (وضع تجريبي / Firebase + كلمة سر لوحة التحكم) |
| `app.js` `panel.js` `admin.js` | كود الواجهات |
| `app.css` `panel.css` | التنسيقات |
| `panel_esp32.ino` | كود المخ (Arduino) |
| `*.woff2` | خطوط عربية |

## تشغيل الوضع الحقيقي

1. اعمل مشروع Firebase وشغّل **Realtime Database**.
2. في `store.js`: حط `dbUrl` و `auth` وخلي `demo: false`.
3. في `panel_esp32.ino`: نفس الرابط والسر + `PANEL_CODE`.
4. اعمل لوحة من `admin.html` وخد الكود.

## شكل البيانات في Firebase

```
codes/<CODE>              { house, fans, pumps, active, phone, createdAt }
panels/<CODE>/state       ← المخ ESP32 يكتبها كل ثانيتين
panels/<CODE>/cmd         ← التطبيق يكتب الأوامر
```

## قواعد Firebase للتجربة

```json
{
  "rules": {
    "panels": { ".read": true, ".write": true },
    "codes":  { ".read": true, ".write": true }
  }
}
```

للتأمين بعد التجربة: اقفل الكتابة وخلي القراءة على الكود، ويفضّل Anonymous Auth + قواعد بتقارن `auth.uid` مع كود اللوحة.

## ملاحظات

- كلمة سر لوحة التحكم: `adminKey` في `store.js` — غيّرها.
- الوضع التجريبي بيخزن الأكواد والحالة على الجهاز (localStorage) عشان تعرض على العملاء من غير سيرفر.
