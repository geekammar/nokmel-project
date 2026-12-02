# AUDIT-01 — تقرير القبول والمراجعة

## الحكم

**PARTIAL / BLOCKED.** طُبّقت هوية Deep Sapphire v2.0 على الواجهة الحالية
وتحققت الحزمة الأصلية، ونُفذت رحلة المنصة والتاجر والطلبات محليًا ببيانات
اصطناعية، ونجحت مصفوفة 64 فحصًا للعرض/اللغة/السمة ومصفوفتا Chromium Pixel 5
وWebKit iPhone 13 دون تجاوز أفقي أو أهداف لمس صغيرة أو فشل تباين.

تعذّر القبول التفاعلي على Staging لأن النشر الأساسي `ab27d26` يعيد
`POST /api/auth/login = 500`. لم تكن هناك حسابات اختبار مصرح بها على QA alias،
ولم يتوفر جهاز Android/iOS فعلي أو حساب Telegram/bot معتمد. لذلك:

- Staging التفاعلي: **BLOCKED**.
- Telegram الحقيقي، الإشعارات الحقيقية، لوحة مفاتيح الهاتف الفعلية،
  والمساحة الآمنة الفعلية: **NOT RUN / BLOCKED**.
- المحاكاة المحلية وChromium/WebKit: **PASS** في حدود ما هو مسجل.

## هوية الدفعة والنشر

| العنصر | القيمة |
|---|---|
| base / `origin/main` | `ab27d265c3eedd336ea21aa63b73f2f34f42a898` |
| فرع العمل | `qa/audit-01-brand-and-live-audit` |
| Staging production alias | `ab27d265c3eedd336ea21aa63b73f2f34f42a898` — مطابق |
| QA alias | `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` |
| فرق QA → main | 36 ملفًا، كلها تحت `docs/`؛ لا فرق في كود التطبيق |
| Draft PR | [#26](https://github.com/geekammar/nokmel-project/pull/26) ضد `main`؛ قرار الدمج والنشر لمالك المنتج |

لم يُغيَّر أي إعداد حماية أو متغير بيئة أو webhook أو migration أو بيانات
إنتاج. قراءة QA alias استخدمت bypass الأتمتة الموجود. النطاق العام
`nokmel-rebuild-staging.vercel.app` عام بطبيعة إعداد المشروع
(`all_except_custom_domains`)، بينما QA alias وgit alias ما زالا يحميان بـ302.
هذا ليس تخفيفًا من الدفعة.

## التحقق من حزمة الهوية

تم فك الحزمة خارج Git في:

`~/nokmel-assets/deep-sapphire-v2/Nokmel_Deep_Brand_Kit_v2.0/Nokmel_Deep_Sapphire_Brand_Kit_v2.0`

وفُتحت بنجاح:

- `04_TOKENS_AND_CODE/nokmel.tokens.css`
- `04_TOKENS_AND_CODE/nokmel.palette.json`
- `01_MASTER_VECTOR/nokmel-mark-light-surface.svg`
- `01_MASTER_VECTOR/nokmel-mark-dark-surface.svg`
- `01_MASTER_VECTOR/nokmel-mark-primary-color.svg`

لم يتعذر فتح أي ملف مرجعي. الهاشات الكاملة، مقارنة الأصول، وحدود
الـVector/Wordmark في `docs/audit-01-brand-kit.md`.

## الهوية المطبقة

| المجال | ما طُبق | التحقق |
|---|---|---|
| الألوان الدلالية | `#192B50` أساسي، `#526CB5` تفاعلي، `#A9BCE5` إبراز، `#F5F7FB`/`#FFFFFF` surfaces، `#111B2D`/`#202D44` dark | CSS variables في `src/ui/theme.css` |
| Completion Mark | light-surface في الفاتح، dark-surface في الداكن، من أصول `01_MASTER_VECTOR` | الأصول العامة byte-identical؛ صورة واحدة فقط ظاهرة |
| Alexandria | wordmark العربي بوزن 700 | computed font = Alexandria في Chromium/WebKit |
| IBM Plex Sans Arabic | خط واجهة العربية | كان `body` يستخدم Geist خطأً؛ أُصلح إلى IBM Plex |
| Geist | واجهة وwordmark الإنجليزية | computed font = Geist |
| حدود الحقول | `#7C90AA` مشتق للتحكم | 3.05:1 على الصفحة و3.27:1 على الأبيض |
| حالات | success/warning/error/info مع نص وأيقونة | لا اعتماد على اللون وحده |
| RTL/Bidi | بريد الدخول `dir=ltr`، أرقام الطلبات داخل `bdi`، أسماء المتاجر `dir=auto` | فحص المتصفح |
| أيقونة الموقع | `public/favicon.ico` من الحزمة | 200، يوقف 404 القديم |
| Safe area | `viewport-fit=cover` + `env(safe-area-inset-bottom)` | meta مؤكد؛ الجهاز الفعلي NOT RUN |

تفاصيل التباين: الأساسي الفاتح 13.97:1، الأساسي الداكن 7.33:1،
الحد الفاتح 3.05:1، الحد الداكن 5.93:1، success 5.85:1، warning 5.10:1،
error 5.70:1، info 6.43:1. لا فشل تباين في 64 فحصًا.

## ما نُفذ

| الفحص | النتيجة |
|---|---|
| فتح الحزمة والتحقق من الهاشات والأصول | PASS |
| إصلاحات الهوية/الخط/العلامة/التباين/Bidi | PASS — معاد فحصها |
| رحلة المنصة: إنشاء مسودة → دعوة → قبول → عضو | PASS محليًا — 5 نقرات متتبعة |
| رحلة التاجر: دعوة → دخول → متجر → هوية → قسم → منتج/صورة → حفظ → نشر → معاينة | PASS محليًا — 9 نقرات حتى النشر |
| الشحن والمحفظة | PASS محليًا — 13 نقرة حتى حفظ الشحن |
| طلبات COD والمحفظة وحالات الدفع/التنفيذ | PASS للتنفيذ، مع عيوب مسجلة |
| Telegram app-side: بدء، خروج/عودة، انتهاء | PASS app-side — الربط الحقيقي BLOCKED |
| 320/360/390/768/1280 × ar/en × light/dark | PASS — 64 فحصًا، 0 overflow/small/contrast |
| Chromium Pixel 5 profile | PASS — 393×727 CSS، DPR 2.75 |
| WebKit iPhone 13 profile | PASS — 390×664 CSS، DPR 3 |
| Focus/keyboard/skip link | PASS — outline 3px، skip link يعمل |
| Offline save | PASS للاحتفاظ والإعادة؛ الرسالة عامة (LOW) |
| Browser back | PASS — detail → list → home |
| Login native submit | أُصلح محليًا؛ Staging base ما زال معرضًا حتى النشر |
| lint / typecheck / unit / build | PASS |
| flag-off Chromium suite | PASS — 8/8 |
| GitHub CI (verify/postgres/catalog/managed-bot/Vercel) | PASS — run `46972178485` |
| Staging interactive | BLOCKED — login API 500 |
| Real Telegram / notifications / physical device | BLOCKED / NOT RUN |

## Staging

| الفحص | النتيجة |
|---|---|
| `/api/healthz` على production alias | 200 — `ab27d26…` |
| `/api/healthz` على QA alias مع bypass | 200 — `aac2e2a…` |
| QA alias بلا bypass | 302 إلى Vercel SSO |
| production alias بلا bypass | 200 — custom domain عام بالتصميم |
| `POST /api/auth/login` على production alias | **500** لكل محاولة اختبار |
| `POST /api/auth/login` على QA alias ببيانات غير موجودة | 401 — المسار يعمل |
| حساب اختبار مصرح به على QA | غير متوفر |
| التفاعل على Staging | **BLOCKED** |

الدليل: `docs/evidence/audit01/staging.json`،
`finding-staging-login-500-ar-390.png`،
`finding-staging-native-get-ar-390.png`.

ملاحظة أمنية: نموذج الدخول على SHA الأساسي كان يرسل `GET` ويضع البريد وكلمة
المرور في الرابط عند تعطّل/تأخر JavaScript. أُثبت ذلك على Staging بجافاسكربت
معطّل. في الفرع الحالي أصبح `method="post"` والزر معطّلًا حتى hydration،
فلا يظهر أي سر في الرابط. يبقى على Staging حتى يُنشر إصلاح لاحق.

## الرحلات القصيرة

| المسار | النقرات | ما فهمه المستخدم |
|---|---:|---|
| مدير المنصة: دخول → مسودة → فتح المتجر → دعوة → قبول → فتح المتجر | 5 | «أنشئ مسودة، ادعُ التاجر، ثم يفتح هو متجره» |
| تاجر: دخول المتجر → هوية → قسم → منتج/صورة → حفظ → نشر | 9 | «أكمل خطوة واحدة ثم التالي» |
| متابعة الشحن | 13 | «أضف منطقة شحن ثم احفظ» |
| الرئيسية → بطاقة الطلبات → قائمة filtered → تفاصيل الطلب | 2 | «الطلبات التي تحتاج إجراءً هي أولويتي» |
| الرئيسية → الطلبات → تفاصيل | 2 | نفس النتيجة من المسار العادي |

المسار المختصر للطلبات هو **نقرتان**. رغم ذلك، القائمة الافتراضية تعرض
الطلبين مرتين (تحت «يحتاج انتباهك» وتحت «كل الطلبات»)، فيقرأها المستخدم
كأربعة صفوف.

## الموبايل والمتصفحات

- Chromium Pixel 5: `393×727` CSS، DPR `2.75`، `maxTouchPoints=1`، لا
  overflow، خط عربي IBM Plex، علامة light فقط.
- WebKit iPhone 13: `390×664` CSS، DPR `3`، لا overflow في ar/en وlight/dark،
  العربية بخط IBM Plex، wordmark Alexandria، والإنجليزية Geist.
- مصفوفة Chromium: 20 فحصًا للرئيسية + 20 لتفاصيل الطلب + 24 لبقية الشاشات.
- 320px: كان صف المنتج يعرض `scrollWidth=335` ويقص شارة «منشور». أُصلح
  `min-inline-size` و`overflow-wrap`، وأصبح `scrollWidth=320`. الأدلة:
  `finding-products-overflow-ar-320-before.png`،
  `...-after.png`، `...-annotated-ar-320.png`.
- كل أهداف الأزرار/الروابط الأساسية ≥44px، وكل حقول الإدخال 16px لمنع
  تكبير iOS التلقائي.
- `viewport-fit=cover` مضاف. `env(safe-area-inset-bottom)` يعمل CSS، لكن
  المحاكاة تعيد 0؛ قياس الـnotch/home indicator الفعلي NOT RUN.

## الوصول والاتجاه

- ترتيب Tab على الدخول: رابط العلامة → English → البريد → كلمة المرور،
  مع outline 3px `#526CB5`.
- Skip link في شل التاجر يظهر عند التركيز وينقل إلى `#store-main`.
- focus على عناصر التنقل والبطاقات ظاهر.
- البريد `dir=ltr`، أرقام الطلبات داخل `bdi dir=ltr`، أسماء المتاجر
  `dir=auto`، الهواتف والتتبع وأرقام المراجع `dir=ltr`.
- لا تمرير أفقي في أي من 64 فحصًا بعد إصلاح 320.
- Offline: القيمة تبقى، الرسالة «حدث خطأ غير متوقع» وليست رسالة شبكة؛
  إعادة المحاولة بعد العودة تنجح وتُحفظ بعد reload.
- Browser back: تفاصيل → قائمة → رئيسية يعمل.

## الجهاز الحقيقي وTelegram والإشعارات

هذه اختبارات مستقلة عن المحاكاة، ولم تُنفذ:

- فتح تطبيق Telegram من رابط المدير، الضغط على Start، إنشاء البوت،
  والعودة إلى المتصفح: **BLOCKED** — لا حساب/بوت اختبار معتمد.
- استئناف المحاولة بعد الخروج: app-side PASS (نفس رابط المدير بعد العودة،
  ثم حالة انتهاء صريحة)؛ الربط الحقيقي `channel_connections` غير موجود.
- إشعار التاجر وإيصال المشتري: **BLOCKED** — لا notification bot ولا scheduler
  معتمد.
- لوحة مفاتيح الهاتف الفعلية، الاهتزاز/الضغط، الإشعارات على مستوى النظام،
  والمساحة الآمنة الفعلية: **NOT RUN**.
- خطة التنفيذ والمعايير في `docs/audit-01-device-matrix.md`.

## العيوب

| ID | الشدة | الدور/المسار | الحالة | العيب والأثر | الدليل | معيار القبول |
|---|---|---|---|---|---|---|
| STG-01 | Blocker (بيئة) | الجميع — `/ar/login` على Staging `ab27d26` | OPEN/BLOCKED | `POST /api/auth/login` = 500؛ لا يمكن اختبار أي حساب على النشر الأساسي. | `finding-staging-login-500-ar-390.png`, `staging.json` | إصلاح DB/migration/env ثم 200 لبيانات صحيحة و401 لخاطئة، وإعادة الرحلة على نفس SHA. |
| STG-02 | High (أمن) | الجميع — `/ar/login` | FIXED محليًا؛ OPEN على Staging | بدون JS يرسل النموذج GET ويضع البريد/كلمة المرور في الرابط. | `finding-staging-native-get-ar-390.png` | `method=post`، زر معطّل قبل hydration، لا أسرار في URL، واختبار JS معطّل/بطيء. |
| BUG-01 | High | تاجر — تفاصيل طلب محفظة | OPEN | طلب `wallet_verified/delivered` يعرض «متابعة COD» و«إعادة مخزون مُرتجع»، والقائمة تقول «COD collected». خطر إجراء مالي خاطئ. | `finding-wallet-cod-actions-ar-390.png` | حصر أوامر COD بـ`paymentMethod=cod`؛ copy محفظة؛ الإرجاع بعد محفظة مؤكدة → refund_due؛ اختبارات. |
| BUG-02 | Medium | تاجر — شحن طلب COD | OPEN | شركة النقل ورقم التتبع يُدخلان ثم يُحفظان `null`؛ التفاصيل تعرض «غير محدد». | `finding-cod-tracking-lost-ar-390.png`, `journey-orders.json` | تمرير carrier/tracking في `ship`، حفظهما في الطلب والحدث، اختبار تفاصيل. |
| BUG-03 | Medium | تاجر — `/orders` | OPEN | الطلبان نفسهما يظهران مرتين في القائمة الافتراضية. | `finding-orders-duplication-ar-390.png` | منع تكرار order id داخل العرض أو استبعاد Attention من All، وعدّادات متطابقة. |
| BUG-04 | Medium | تاجر — رئيسية المتجر | OPEN | بعد طلبين مكتملين تظهر «ابدأ باستقبال الطلبات». | `finding-home-onboarding-after-orders-ar-390.png` | empty state واعٍ بالتاريخ: «لا إجراء مطلوب» عند وجود طلبات سابقة. |
| BUG-05 | Medium | تاجر — تفاصيل COD محصّل | OPEN | شارتا الدفع والتنفيذ تحملان النص نفسه «تم تحصيل COD». | `finding-cod-duplicate-badges-ar-390.png` | بادئة «الدفع»/«التنفيذ» أو تسميات مختلفة؛ فحص عدم التطابق. |
| BUG-06 | Medium | تاجر — الرئيسية | OPEN | بطاقة «الخطوة التالية» تقول «بوت المتجر متصل» والزر «ربط بوت المتجر». | `finding-next-step-bot-label-ar-390.png` | تسمية محايدة «بوت المتجر» أو حالة صريحة بعد الربط فقط. |
| BUG-07 | Medium | تاجر — `/products` 320px | FIXED في الدفعة | صف المنتج 300px داخل 284px، قص شارة «منشور» وscrollWidth 335. | before/after/annotated | scrollWidth=320، الشارة ظاهرة، اختبار regression. |
| BUG-08 | Low | تاجر — حفظ offline | OPEN | رسالة عامة «حدث خطأ غير متوقع» بدل رسالة شبكة؛ القيم تبقى وإعادة المحاولة تنجح. | `finding-offline-save-ar-390.png` | رسالة شبكة محددة مع الاحتفاظ والإعادة. |
| LOW-01 | Low | تاجر — cross-store | OPEN | 404 إنجليزي عارٍ خارج شل المنتج تحت `/ar`. | `orders-cross-store-404-ar-390.png` | 404 محلي داخل الشل أو توثيق استثناء. |
| LOW-02 | Low | تاجر — `/app` | OPEN | بطاقة المتجر بالاسم الأساسي والهيدر بالاسم المحلي. | `setup-home-after-work-ar-390.png` | اسم موحد أو توثيق اسم الحساب. |
| A11Y-01 | Medium | الجميع | FIXED | حدود الحقول 1.29:1؛ العربية بخط Geist؛ صورتا العلامة معًا؛ لا علامة في auth/admin. | `matrix-*.json`, `audit-01-brand-kit.md` | حدود ≥3:1، IBM Plex للعربية، صورة علامة واحدة، علامة على كل سطح. |
| BIDI-01 | Low | الجميع | FIXED | بريد الدخول بلا `dir=ltr` وأرقام الطلبات بلا عزل. | `security-offline.json` | بريد LTR وأرقام داخل bdi؛ فحص computed. |
| UI-01 | Low | تاجر — خطوات الإعداد | FIXED | أشرطة CTA فارغة لخطوات غير حالية. | `setup-home-after-work-ar-390.png` | لا تُعرض إلا CTA للخطوة الحالية. |
| SAFE-01 | Medium | موبايل | FIXED CSS؛ Physical NOT RUN | لا `viewport-fit=cover`؛ env للـsafe-area لن يظهر على iPhone. | `webkit.json`, `pixel.json` | meta cover؛ فحص iPhone فعلي بمساحة سفلية غير صفرية. |
| TG-01 | Blocker | تاجر — Telegram | BLOCKED | لم يُنفذ ربط بوت حقيقي أو عودة من التطبيق. | `setup-telegram-*.png` | حساب/بوت معتمد، connection row، إشعار وتوصيل. |
| NOTIF-01 | Blocker | تاجر/مشتري | BLOCKED | لا إشعار تاجر ولا إيصال مشتري حقيقي. | `journey-metrics.json` | bot معتمد، target، sent events، retry/recovery. |
| DEV-01 | Blocker | تجربة الجهاز | NOT RUN | لا جهاز فعلي؛ المحاكاة لا تُعد قبولًا. | `audit-01-device-matrix.md` | Pixel/iPhone فعليان، Telegram، إشعارات، لوحة مفاتيح، safe area. |

## خريطة الشاشات

خريطة Mermaid وجدول الوظائف المتداخلة والمسارات القصيرة في
`docs/audit-01-screen-map.md`. أهم التداخلات:

- الهوية: بطاقة المتجر + هيدر المتجر + storefront + preview + admin.
- الطلبات: Attention + All + filtered + detail + payment review.
- الدفع: إعدادات المحفظة + شارة الطلب + مراجعة الإثبات + قائمة الطلبات.
- Telegram: خطوة الرئيسية + لوحة القناة + لوحة الإشعارات + TG-01 + t.me.
- الكتالوج: خطوة الإعداد + المنتجات + الأقسام + المعاينة.

## الأدلة

كل الأدلة في `docs/evidence/audit01/` (96 ملفًا):

- تشغيل: `commands.json`, `journey-metrics.json`, `journey-orders.json`,
  `staging.json`, `security-offline.json`, `matrix-home.json`,
  `matrix-order.json`, `matrix-surfaces.json`, `webkit.json`, `pixel.json`.
- رحلة المنصة: `admin-*.png`, `invite-accept-ar-390.png`,
  `admin-member-accepted-ar-390.png`.
- إعداد التاجر: `setup-*.png` (هوية، غلاف، قسم، منتج وصورة، حفظ، نشر،
  معاينة، شحن، محفظة، Telegram attempt/عودة/انتهاء).
- الطلبات: `orders-*.png`, `order-cod-*.png`, `order-wallet-*.png`.
- اللقطات المنقحة: `finding-*.png`.
- الموبايل: `matrix-*.png`, `pixel5-*.png`, `webkit-*.png`.
- ملاحظة: لقطات full-page تخفي الـskip link وشريط التنقل الثابت أثناء
  خياطة Playwright؛ لقطات viewport هي المصدر البصري للحالة الفعلية.

## الأوامر

| الأمر | النتيجة |
|---|---|
| `pnpm lint` | PASS — 0 أخطاء، 12 تحذيرًا موجودًا |
| `pnpm typecheck` | PASS |
| `pnpm test` | PASS — 18 ملفًا / 52 اختبارًا |
| `pnpm build` | PASS |
| `pnpm test:browser --project=chromium` | PASS — 8/8 |
| `catalog` / `managed-bot` suites | NOT RUN — كانت ستكتب فوق أدلة سابقة؛ غطّتها سكربتات AUDIT-01 المخصصة |

## القيود والقرارات

1. Staging الأساسي يحتاج إصلاح تسجيل الدخول (500) قبل أي قبول تفاعلي.
2. نشر إصلاح SEC-01 ضروري؛ Staging الأساسي ما زال يعرض GET credentials.
3. مالك المنتج يقرر إصلاح عيوب المحفظة/الشحن/التكرار/الحالات؛ لم تُغيَّر
   قواعد الدفع أو التنفيذ في هذه الدفعة.
4. يجب توفير حساب Telegram وبوت معتمد وجهاز فعلي قبل إغلاق TG-01/NOTIF-01/
   DEV-01.
5. لا دمج/نشر/Migration/تغيير بيئة في هذه الدفعة. المنتج للمراجعة.
