# gad-alarm

أجندة محامي ومنبهات على موبايل Android، بتتسجل من التطبيق أو بالكلام من Claude.

- أقسام: شغل المرور، المحكمة، المكتب، مواعيد شخصية، ملاحظات.
- كل ميعاد معاه الورق المطلوب، والمنبه، وتاريخ القرارات والتأجيلات.
- widget لأقرب المواعيد على الشاشة الرئيسية.
- أسماء الموكلين وتليفوناتهم بتفضل على الموبايل ومش بتتبعت للسيرفر.

تقول: «عندي جلسة الأحد الساعة 9»، فالموعد يتسجل والموبايل يرن قبله بيوم وقبله بساعتين.

## بيشتغل إزاي

```
Claude  ──MCP──▶  server/ (Cloudflare Worker)  ◀──WebSocket──  app/ (Android)
```

- الموبايل هو اللي بيتصل بالسيرفر، فمش محتاج root ولا إعدادات شبكة.
- المنبه بيتسجل في نظام Android نفسه، فبيرن حتى من غير نت بعد ما يوصل.
- الرد `confirmed: true` معناه إن الموبايل أكد إن المنبه اتسجل فعلاً.

## الأدوات

| الأداة | بتعمل إيه |
|---|---|
| `save_item` / `list_items` / `delete_item` | تسجيل وعرض ومسح أي حاجة في الأجندة |
| `record_result` | القرار اللي حصل والميعاد الجديد |
| `add_appointment` / `list_appointments` / `delete_appointment` | الأسماء القديمة، لسه شغالة |
| `set_alarm` / `list_alarms` / `delete_alarm` | المنبهات العادية |
| `ring_now` / `stop_ringing` | رن دلوقتي / وقف |
| `get_phone` | حالة الموبايل وصلاحياته |

## التشغيل من الأول

المفاتيح مش موجودة في الأكواد. اعمل ملف `.secrets` في أول المشروع:

```
DEVICE_TOKEN=<مفتاح طويل عشوائي للموبايل>
MCP_TOKEN=<مفتاح طويل عشوائي تاني لـ Claude>
KEYSTORE_PASS=<باسورد ملف التوقيع>
```

1. **السيرفر:** غيّر `account_id` والدومين في `server/wrangler.jsonc`، وبعدين `wrangler deploy` و`wrangler secret put` للمفتاحين.
2. **التوقيع:** `keytool -genkeypair -keystore release.jks -alias gad -keyalg RSA -keysize 2048 -validity 10000`
3. **التطبيق:** غيّر عنوان السيرفر في `app/build.gradle.kts`، وابني بـ JDK 17 وGradle 8.9: `gradle :app:assembleRelease`
4. **اللوجو:** مش موجود هنا. حط صورتك في `app/src/main/assets/logo.png` و`app/src/main/res/drawable-nodpi/icon_fg.png`.
5. **الاختبارات:** `node server/logic.test.mjs` و`node server/ui.test.mjs` و`node server/e2e.mjs` (الأخير محتاج `TEST_DEVICE_TOKEN` و`TEST_MCP_TOKEN` في `.secrets`).
6. **Claude:** ضيف connector على `https://<الدومين>/mcp/<MCP_TOKEN>`.

## على أجهزة HONOR وHuawei

من الإعدادات خلي **App launch** للتطبيق «يدوي» وفعّل التلاتة، وإلا النظام هيقفله في الخلفية.
