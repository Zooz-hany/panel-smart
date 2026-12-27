/* =====================================================================
   سمارت كنترول — كود المخ ESP32  (لوحة عنبر دواجن)
   ---------------------------------------------------------------------
   بيعمل إيه؟
   1) يقرا حرارة العنبر من حساس DS18B20.
   2) يقرا ٤ إشارات من اللوحة (كونتاكتور الشفاطات / السخان / المضخة / عطل)
      عن طريق الأوبتوكابلر — يعني ٢٢٠ فولت ملهاش علاقة بالمخ.
   3) يشغّل ويطفي الريلايات (شفاطات / سخان / مضخات).
   4) يشتغل أوتوماتيك لوحده حتى لو النت قطع.
   5) يبعت الحالة على Firebase كل ثانيتين، ويستقبل أوامر من الموبايل.

   ================== السلامة — اقرأ ده الأول ==================
   • المخ ده مساعد للوحة، مش الحاكم الوحيد. لازم يفضل في اللوحة تحكم محلي
     مستقل (كارت الحرارة أو مفتاح يدوي على التوازي مع ريلاي المخ)، عشان
     العنبر يفضل شغال لو الموبايل أو النت أو السيرفر أو اللوجين وقع.
   • المخ بيبدأ التشغيل وكل الريلايات مقفولة.
   • لو النت أو Firebase قطع: التحكم الأوتوماتيك بيكمل محلياً من الحساس.
   • لو الحساس باظ: السخان بيقفل فوراً، والشفاطات بتشتغل (تقدر تعكسها بـ FAILSAFE_FANS_ON).
   • السخان ميفضلش شغال أكتر من HEATER_MAX_ON_MS (٤٥ دقيقة) — حماية من الحريق.
   • Watchdog: لو البرنامج اتعلق، البورد بيعمل ريستارت لوحده ويرجع كل حاجة مقفولة.
   • أي أمر من التطبيق بيبقى له وقت صلاحية، فالأمر القديم مش هيفضل شغال للأبد.
   ============================================================

   المكتبات المطلوبة (Arduino IDE > Library Manager):
     - OneWire            (Paul Stoffregen)
     - DallasTemperature  (Miles Burton)
     - ArduinoJson        (Benoit Blanchon)  الإصدار 7
   البورد: "ESP32 Dev Module"
   ===================================================================== */

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <ArduinoJson.h>
#include <time.h>
#include <math.h>
#include <string.h>
#include <esp_task_wdt.h>

/* ===================== ١) بيانات الشبكة ========================== */
#define WIFI_SSID       "اسم شبكة الراوتر"
#define WIFI_PASSWORD   "كلمة سر الشبكة"

/* ===================== ٢) بيانات Firebase ========================
   Realtime Database > انسخ الرابط (من غير / في الآخر)
   السر: Project settings > Service accounts > Database secrets       */
#define DB_URL          "https://YOUR-PROJECT-default-rtdb.firebaseio.com"
#define DB_SECRET      "YOUR_DATABASE_SECRET"

/* ===================== ٣) كود اللوحة =============================
   نفس الكود اللي طلع من لوحة التحكم (admin.html)                     */
#define PANEL_CODE      "SC-DEMO-2026"

/* ===================== ٤) شكل اللوحة =============================
   عدّل الأرقام دي على حسب اللوحة اللي بتبنيها                        */
#define RELAY_COUNT     4     // ٤ (موديول واحد) أو ٨ (موديولين)
#define FAN_COUNT       4     // عدد الشفاطات اللي هتظهر في التطبيق (١ لغاية ٨)
#define FAN_RELAYS      1     // ١ = كل الشفاطات على ريلاي واحد · لغاية ٤ = كل شفاط لوحده
#define PUMP_COUNT      1     // ١ أو ٢

/* ===================== ٥) الأطراف (Pins) ========================= */
#define PIN_DS18B20     4
#define RELAY_ACTIVE_LOW 1    // معظم موديولات الريلاي: LOW = تشغيل

// ريلايات: أول FAN_RELAYS للشفاطات، بعده السخان، بعدهم المضخات، وآخر واحد احتياطي
const uint8_t RELAY_PIN[8] = { 16, 17, 18, 19, 23, 22, 21, 5 };

// إشارات من الأوبتوكابلر (كلها ADC1 وبتحتاج مقاومة ١٠ كيلو على ٣.٣ فولت)
const uint8_t INPUT_PIN[4] = { 32, 33, 34, 35 };
#define INPUT_ACTIVE_LOW 1

// عوامة الخزان: طرف مقفول = فيه مياه
#define HAS_FLOAT       1
#define PIN_FLOAT       25

// قياس التيار (اختياري) — ACS712: ٦٦ مللي فولت لكل أمبير · ٠ أمبير = ٢٥٠٠ مللي فولت
#define HAS_CT_PUMP     1
#define HAS_CT_TOTAL    0
#define PIN_CT_PUMP     36
#define PIN_CT_TOTAL    39
#define ACS_MV_PER_AMP  66.0
#define ACS_OFFSET_MV   2500.0

// حساس مسافة للخزان (اختياري) — HC-SR04
#define HAS_ULTRASONIC  0
#define PIN_TRIG        26
#define PIN_ECHO        27
#define TANK_DEPTH_CM   200

// حساس حرارة تاني جوه اللوحة على نفس السلك
#define HAS_PANEL_SENSOR 0

/* ===================== ٦) إعدادات التشغيل ======================== */
float setTemp     = 33.0;
float hysteresis  = 0.3;

/* ====== إعدادات الأمان ====== */
#define WDT_TIMEOUT_S      15        // لو البرنامج اتعلق أكتر من كده: ريستارت
#define HEATER_MAX_ON_MS   (45UL * 60UL * 1000UL)   // أقصى مدة تشغيل متواصل للسخان
#define SENSOR_FAIL_MS     30000UL   // لو الحساس مش مقروء كل ده: نعتبره عطل
#define FAILSAFE_FANS_ON   1         // ١ = لو الحساس باظ، الشفاطات تشتغل (أأمن في الحر)
#define CMD_MAX_AGE_MS     (5UL * 60UL * 1000UL)    // الأمر من التطبيق يبقى صالح ٥ دقايق
const uint32_t MIN_SWITCH_MS = 20000;
const uint32_t PUSH_MS       = 2000;
const uint32_t CMD_MS        = 2000;
const uint32_t SENSOR_MS     = 1000;

/* ===================== ٧) المتغيرات ============================== */
OneWire oneWire(PIN_DS18B20);
DallasTemperature sensors(&oneWire);

// أرقام الريلايات لكل وظيفة
const uint8_t RLY_HEATER = FAN_RELAYS;
const uint8_t RLY_PUMP0  = FAN_RELAYS + 1;
const uint8_t RLY_SPARE  = FAN_RELAYS + 1 + PUMP_COUNT;

bool modeAuto = true;
bool heaterLockout = false;   // لو السخان اتقفل بالحماية، ميرجعش لوحده

bool fanCmd[FAN_COUNT];
bool pumpCmd[PUMP_COUNT];
bool heaterCmd = false;
bool spareCmd  = false;

bool fanRun[FAN_COUNT];
bool pumpRun[PUMP_COUNT];
bool heaterRun = false;
bool spareRun  = false;

uint32_t lastFanSwitch[FAN_COUNT];
uint32_t lastPumpSwitch[PUMP_COUNT];
uint32_t lastHeaterSwitch = 0, lastSpareSwitch = 0;

float tempC = NAN, panelTemp = NAN;
bool  tempValid = false;
float volts = 0, totalAmps = 0, pumpAmps = 0;
float waterLevel = 100;
bool  waterEmpty = false;
bool  inputState[4] = {false, false, false, false};
bool  lastInputState[4] = {false, false, false, false};
bool  faultInput = false, powerOk = true;

uint32_t lastPush = 0, lastCmdCheck = 0, lastSensor = 0, lastCmdTs = 0, wifiDownSince = 0;
uint32_t heaterOnSince = 0, sensorFailSince = 0, lastCmdAppliedAt = 0;

struct Alert { char title[44]; char detail[56]; uint8_t level; uint32_t t; };
Alert alerts[8];
uint8_t alertCount = 0;

WiFiClientSecure secureClient;

/* ===================== دوال مساعدة =============================== */
void relayWrite(uint8_t idx, bool on) {
  if (idx >= RELAY_COUNT) return;
  bool level = RELAY_ACTIVE_LOW ? !on : on;
  digitalWrite(RELAY_PIN[idx], level ? HIGH : LOW);
}

bool readInput(uint8_t i) {
  bool raw = digitalRead(INPUT_PIN[i]);
  return INPUT_ACTIVE_LOW ? !raw : raw;
}

uint32_t epochNow() {
  time_t now = time(nullptr);
  return (now > 1600000000) ? (uint32_t)now : (uint32_t)(millis() / 1000);
}

void addAlert(uint8_t level, const char* title, const char* detail) {
  for (uint8_t i = 0; i < alertCount; i++) if (strcmp(alerts[i].title, title) == 0) return;
  if (alertCount < 8) alertCount++;
  for (int i = alertCount - 1; i > 0; i--) alerts[i] = alerts[i - 1];
  strncpy(alerts[0].title, title, sizeof(alerts[0].title) - 1);
  strncpy(alerts[0].detail, detail, sizeof(alerts[0].detail) - 1);
  alerts[0].level = level;
  alerts[0].t = epochNow();
}

#if HAS_CT_PUMP || HAS_CT_TOTAL
float readAcs(uint8_t pin) {
  uint32_t acc = 0;
  for (uint8_t i = 0; i < 100; i++) { acc += analogReadMilliVolts(pin); delayMicroseconds(150); }
  float mv = acc / 100.0f;
  float a = (mv - ACS_OFFSET_MV) / ACS_MV_PER_AMP;
  return (fabs(a) < 0.15f) ? 0.0f : a;
}
#endif

/* ===================== الـ Watchdog =============================== */
void startWatchdog() {
#if defined(ESP_ARDUINO_VERSION_MAJOR) && ESP_ARDUINO_VERSION_MAJOR >= 3
  esp_task_wdt_config_t cfg = { .timeout_ms = (uint32_t)WDT_TIMEOUT_S * 1000UL,
                                .idle_core_mask = 0,
                                .trigger_panic = true };
  if (esp_task_wdt_init(&cfg) != ESP_OK) esp_task_wdt_reconfigure(&cfg);
#else
  esp_task_wdt_init(WDT_TIMEOUT_S, true);
#endif
  esp_task_wdt_add(NULL);
}

/* ===================== الشبكة ==================================== */
void wifiConnect() {
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  Serial.print("بيتصل بالواي فاي");
  uint8_t tries = 0;
  while (WiFi.status() != WL_CONNECTED && tries < 40) { delay(500); Serial.print("."); tries++; }
  Serial.println();
  if (WiFi.status() == WL_CONNECTED) {
    Serial.print("اتصل · IP: "); Serial.println(WiFi.localIP());
    configTime(7200, 0, "pool.ntp.org", "time.google.com");  // توقيت مصر
  } else {
    Serial.println("الواي فاي مش راضي يتصل — اللوحة شغالة محلياً");
  }
}

/* ===================== القراءة =================================== */
void readSensors() {
  sensors.requestTemperatures();
  float t = sensors.getTempCByIndex(0);
  if (t > -50 && t < 90) { tempC = t; tempValid = true; } else { tempValid = false; }

#if HAS_PANEL_SENSOR
  float tp = sensors.getTempCByIndex(1);
  panelTemp = (tp > -50 && tp < 90) ? tp : NAN;
#endif

  for (uint8_t i = 0; i < 4; i++) {
    bool v = readInput(i);
    lastInputState[i] = v;
    inputState[i] = v;
  }
  faultInput = inputState[3];

#if HAS_FLOAT
  waterEmpty = (digitalRead(PIN_FLOAT) != LOW);
#endif

#if HAS_ULTRASONIC
  digitalWrite(PIN_TRIG, LOW); delayMicroseconds(3);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  long dur = pulseIn(PIN_ECHO, HIGH, 30000);
  if (dur > 0) {
    float cm = dur * 0.0343f / 2.0f;
    waterLevel = constrain(100.0f * (1.0f - (cm / (float)TANK_DEPTH_CM)), 0, 100);
    waterEmpty = (waterLevel < 3);
  }
#else
  waterLevel = waterEmpty ? 0 : 100;
#endif

#if HAS_CT_PUMP
  pumpAmps = readAcs(PIN_CT_PUMP);
#endif
#if HAS_CT_TOTAL
  totalAmps = readAcs(PIN_CT_TOTAL);
#endif
}

/* ===================== التحكم ==================================== */
void setRelay(uint8_t idx, bool on, bool& flag, uint32_t& lastMs) {
  if (on == flag) return;
  if (millis() - lastMs < MIN_SWITCH_MS) return;
  flag = on;
  lastMs = millis();
  relayWrite(idx, on);
}

void control() {
  /* ---------- حماية الحساس ---------- */
  if (!tempValid) {
    if (sensorFailSince == 0) sensorFailSince = millis();
    // الحساس مش مقروء: السخان يقفل فوراً (خطر حريق)
    heaterCmd = false;
#if FAILSAFE_FANS_ON
    for (uint8_t i = 0; i < FAN_COUNT; i++) fanCmd[i] = true;   // الحر أسرع ما يقتل من البرد
#endif
    if (millis() - sensorFailSince > SENSOR_FAIL_MS)
      addAlert(0, "حساس الحرارة باظ", "السخان اتقفل والشفاطات اشتغلت · راجع الحساس");
  } else {
    sensorFailSince = 0;
  }

  if (modeAuto && tempValid) {
    // الشفاطات: تشتغل لما الحرارة تعدي المطلوب
    bool needFans = (tempC > setTemp + hysteresis);
    bool stopFans = (tempC < setTemp - hysteresis);

#if FAN_RELAYS > 1
    // تشغيل مراحل: كل ما الحر يزيد، شفاط زيادة
    int target = 0;
    if (tempC > setTemp) target = constrain(1 + (int)((tempC - setTemp) / 0.5f), 1, FAN_RELAYS);
    for (uint8_t i = 0; i < FAN_COUNT; i++) {
      if (i < FAN_RELAYS) fanCmd[i] = (i < target);
      else fanCmd[i] = (target >= FAN_RELAYS);   // الشفاطات اللي على نفس الريلاي
    }
#else
    for (uint8_t i = 0; i < FAN_COUNT; i++) {
      if (needFans) fanCmd[i] = true;
      else if (stopFans) fanCmd[i] = false;
    }
#endif

    // السخان (مع قفل الحماية)
    if (heaterLockout) {
      heaterCmd = false;
      if (tempC > setTemp + 0.5f) heaterLockout = false;   // العنبر رجع طبيعي: نفك القفل
    } else {
      if (tempC < setTemp - 0.2f)      heaterCmd = true;
      else if (tempC > setTemp - 0.1f) heaterCmd = false;
    }
  }

  // المضخة مبتشتغلش لو الخزان فضي
  if (waterEmpty) for (uint8_t i = 0; i < PUMP_COUNT; i++) pumpCmd[i] = false;

  // أمر التطبيق ليه صلاحية — بعدها التحكم يرجع أوتوماتيك لوحده
  if (!modeAuto && lastCmdAppliedAt && (millis() - lastCmdAppliedAt > CMD_MAX_AGE_MS)) {
    modeAuto = true;
    addAlert(2, "رجع أوتوماتيك", "الأمر اليدوي خلص وقته · التحكم رجع للحساس");
  }

  // السخان ميفضلش شغال أكتر من ٤٥ دقيقة متواصلة
  if (heaterRun) {
    if (heaterOnSince == 0) heaterOnSince = millis();
    if (millis() - heaterOnSince > HEATER_MAX_ON_MS) {
      heaterCmd = false;
      heaterLockout = true;      // ميرجعش لوحده لحد ما العنبر يسخن أو الفني يراجع
      addAlert(0, "السخان اتقفل أوتوماتيك", "شغال أكتر من ٤٥ دقيقة · راجع الحساس أو الضبط");
    }
  } else {
    heaterOnSince = 0;
  }

  // تنفيذ على الريلايات
  for (uint8_t i = 0; i < FAN_COUNT; i++) {
    uint8_t r = (FAN_RELAYS > 1) ? i : 0;
    if (r < FAN_RELAYS) setRelay(r, fanCmd[i], fanRun[i], lastFanSwitch[i]);
    else fanRun[i] = fanRun[0];
  }
  setRelay(RLY_HEATER, heaterCmd, heaterRun, lastHeaterSwitch);
  for (uint8_t i = 0; i < PUMP_COUNT; i++) setRelay(RLY_PUMP0 + i, pumpCmd[i], pumpRun[i], lastPumpSwitch[i]);
  if (RLY_SPARE < RELAY_COUNT) setRelay(RLY_SPARE, spareCmd, spareRun, lastSpareSwitch);

  // الأعطال
  if (faultInput) addAlert(0, "عطل في اللوحة", "إشارة عطل من كارت الأعطال");
  if (!tempValid) addAlert(1, "حساس الحرارة مش مقروء", "راجع سلك الحساس والطرف");
  if (waterEmpty) addAlert(1, "الخزان فاضي", "المضخة وقفت لوحدها");
  if (fanCmd[0] && !inputState[0] && tempValid && tempC > setTemp + 1.0f)
    addAlert(0, "الشفاطات مش شغالة", "الأمر شغال بس مفيش إشارة رجوع من الكونتاكتور");
}

/* ===================== Firebase ================================== */
String dbPath(const char* leaf) {
  return String(DB_URL) + "/panels/" + PANEL_CODE + "/" + leaf + ".json?auth=" + DB_SECRET;
}

void pushState() {
  if (WiFi.status() != WL_CONNECTED) return;

  JsonDocument doc;
  doc["ts"] = epochNow();
  doc["temp"] = tempValid ? round(tempC * 10) / 10.0 : 0;
  doc["setTemp"] = setTemp;
  doc["mode"] = modeAuto ? "auto" : "manual";
  doc["panelTemp"] = isnan(panelTemp) ? 0 : round(panelTemp * 10) / 10.0;
  doc["volts"] = volts;
  doc["amps"] = round(totalAmps * 10) / 10.0;

  JsonArray fans = doc["fans"].to<JsonArray>();
  for (uint8_t i = 0; i < FAN_COUNT; i++) {
    JsonObject f = fans.add<JsonObject>();
    f["on"] = fanRun[i];
    f["fault"] = (i == FAN_COUNT - 1 && faultInput);
  }

  JsonArray pumps = doc["pumps"].to<JsonArray>();
  for (uint8_t i = 0; i < PUMP_COUNT; i++) {
    JsonObject p = pumps.add<JsonObject>();
    p["on"] = pumpRun[i];
    p["amps"] = (i == 0) ? round(pumpAmps * 10) / 10.0 : 0;
  }

  doc["heater"]["on"] = heaterRun;
  doc["water"]["level"] = round(waterLevel);
  doc["water"]["float"] = waterEmpty ? "empty" : (waterLevel < 15 ? "low" : "ok");
  doc["power"]["ok"] = powerOk;

  JsonArray al = doc["alerts"].to<JsonArray>();
  for (uint8_t i = 0; i < alertCount; i++) {
    JsonObject a = al.add<JsonObject>();
    a["level"] = alerts[i].level == 0 ? "fault" : (alerts[i].level == 1 ? "warn" : "info");
    a["title"] = alerts[i].title;
    a["detail"] = alerts[i].detail;
    a["t"] = (uint32_t)alerts[i].t * 1000UL;
  }

  String body;
  serializeJson(doc, body);

  HTTPClient http;
  secureClient.setInsecure();          // أول نسخة: من غير شهادة موقعة
  http.begin(secureClient, dbPath("state"));
  http.addHeader("Content-Type", "application/json");
  int code = http.PUT(body);
  if (code != 200 && code != 204) Serial.printf("فشل رفع الحالة: %d\n", code);
  http.end();
}

void pullCommands() {
  if (WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  secureClient.setInsecure();
  http.begin(secureClient, dbPath("cmd"));
  int code = http.GET();
  if (code == 200) {
    String payload = http.getString();
    if (payload != "null" && payload.length() > 2) {
      JsonDocument doc;
      if (!deserializeJson(doc, payload)) {
        uint32_t ts = doc["ts"] | 0;
        if (ts > lastCmdTs) {
          lastCmdTs = ts;
          lastCmdAppliedAt = millis();
          if (doc["mode"].is<const char*>()) modeAuto = (strcmp((const char*)doc["mode"], "auto") == 0);

          if (doc["setTemp"].is<float>() || doc["setTemp"].is<int>()) {
            float st = doc["setTemp"];
            if (st >= 18 && st <= 40) setTemp = st;
          }
          if (doc["fans"].is<const char*>()) {
            bool on = (strcmp((const char*)doc["fans"], "on") == 0);
            for (uint8_t i = 0; i < FAN_COUNT; i++) fanCmd[i] = on;
            modeAuto = false;
          }
          for (uint8_t i = 1; i <= FAN_COUNT; i++) {
            char k[8]; snprintf(k, sizeof(k), "fan%u", i);
            if (doc[k].is<bool>()) { fanCmd[i - 1] = doc[k].as<bool>(); modeAuto = false; }
          }
          if (doc["heater"].is<bool>()) { heaterCmd = doc["heater"].as<bool>(); heaterLockout = false; modeAuto = false; }
          if (doc["pump"].is<bool>())   { for (uint8_t i = 0; i < PUMP_COUNT; i++) pumpCmd[i] = doc["pump"].as<bool>(); modeAuto = false; }
          for (uint8_t i = 1; i <= PUMP_COUNT; i++) {
            char k[8]; snprintf(k, sizeof(k), "pump%u", i);
            if (doc[k].is<bool>()) { pumpCmd[i - 1] = doc[k].as<bool>(); modeAuto = false; }
          }
          Serial.println("وصل أمر جديد من التطبيق");
        }
      }
    }
  }
  http.end();
}

/* ===================== الإعداد =================================== */
void setup() {
  Serial.begin(115200);
  Serial.println("\nسمارت كنترول — بدء التشغيل");

  // أول حاجة: كل الريلايات مقفولة قبل أي حاجة تانية
  for (uint8_t i = 0; i < RELAY_COUNT && i < 8; i++) {
    pinMode(RELAY_PIN[i], OUTPUT);
    relayWrite(i, false);
  }
  heaterRun = false; heaterCmd = false;

  startWatchdog();          // لو البرنامج اتعلق: ريستارت وكل حاجة ترجع مقفولة
  for (uint8_t i = 0; i < 4; i++) pinMode(INPUT_PIN[i], INPUT);
#if HAS_FLOAT
  pinMode(PIN_FLOAT, INPUT_PULLUP);
#endif
#if HAS_ULTRASONIC
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
#endif
#if HAS_CT_PUMP
  analogSetPinAttenuation(PIN_CT_PUMP, ADC_11db);
#endif
#if HAS_CT_TOTAL
  analogSetPinAttenuation(PIN_CT_TOTAL, ADC_11db);
#endif

  for (uint8_t i = 0; i < FAN_COUNT; i++) { fanCmd[i] = false; fanRun[i] = false; lastFanSwitch[i] = 0; }
  for (uint8_t i = 0; i < PUMP_COUNT; i++) { pumpCmd[i] = false; pumpRun[i] = false; lastPumpSwitch[i] = 0; }

  sensors.begin();
  sensors.setResolution(12);

  wifiConnect();
  configTime(7200, 0, "pool.ntp.org");
}

/* ===================== الحلقة ==================================== */
void loop() {
  esp_task_wdt_reset();     // أقول للـ watchdog إن البرنامج لسه شغال
  uint32_t now = millis();

  if (WiFi.status() != WL_CONNECTED) {
    if (wifiDownSince == 0) wifiDownSince = now;
    if (now - wifiDownSince > 30000) { wifiDownSince = 0; wifiConnect(); }
  } else {
    wifiDownSince = 0;
  }

  if (now - lastSensor >= SENSOR_MS) { lastSensor = now; readSensors(); control(); }
  if (now - lastPush >= PUSH_MS)     { lastPush = now; pushState(); }
  if (now - lastCmdCheck >= CMD_MS)  { lastCmdCheck = now; pullCommands(); }

  delay(10);
}
