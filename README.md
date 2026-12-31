# gad-alarm

منبهات ومواعيد على موبايل Android، بتتظبط بالكلام من Claude.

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
| `add_appointment` | موعد (محكمة، مرور، مكتب، شخصي) وبتذكير قبله |
| `list_appointments` / `delete_appointment` | عرض ومسح المواعيد |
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
4. **Claude:** ضيف connector على `https://<الدومين>/mcp/<MCP_TOKEN>`.

## على أجهزة HONOR وHuawei

من الإعدادات خلي **App launch** للتطبيق «يدوي» وفعّل التلاتة، وإلا النظام هيقفله في الخلفية.
