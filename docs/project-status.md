# حالة مشروع نكمل — 12 ديسمبر 2026

هذه لقطة حالة وليست إذنًا بالدمج أو النشر. سجلات المراحل في [الأرشيف](archive/README.md)، والسياسة الملزمة في [سياسة الإصدار والترحيلات](operations/release-policy.md).

## الحالة الحالية

| المجال | الحالة |
|---|---|
| خط الأساس | main عند `bd2c3cb7008a086331aa26e3de6277baea16c943`، دمج PR #118؛ خط أساس PR #117 هو `03bc09e0e9fcb9399e37da32c091dca9c1ca764f`. |
| F02 | اكتملت ودمجت F02-A/B/C/D/E وF02-Q: [#108](https://github.com/geekammar/nokmel-project/pull/108)، [#109](https://github.com/geekammar/nokmel-project/pull/109)، [#111](https://github.com/geekammar/nokmel-project/pull/111)، [#110](https://github.com/geekammar/nokmel-project/pull/110)، [#113](https://github.com/geekammar/nokmel-project/pull/113)، [#115](https://github.com/geekammar/nokmel-project/pull/115). |
| حادثة CI | [run 48902586602](https://github.com/geekammar/nokmel-project/actions/runs/48902586602) على دمج #115 فشل مرتين في اختبار Founder Console stale revision. لا تُسجّل المحاولتان كنجاح. إصلاح سباق الاختبار والمصالحة عبر مصدري الحالة في [PR #117](https://github.com/geekammar/nokmel-project/pull/117)، رأس `86b1a4bf4c9285a7a865cde43d27c693bedb13c4`، [CI 48965613923](https://github.com/geekammar/nokmel-project/actions/runs/48965613923) 5/5 ناجح، ثم مراجعة مستقلة ودمج المالك. |
| CI بعد دمج #117 | [run 48967885729](https://github.com/geekammar/nokmel-project/actions/runs/48967885729) 6/6 ناجح على SHA الدمج، بما في ذلك اختبار Founder Console السابق ووظيفة نشر Staging. بوابة CI مغلقة. |
| Staging/QA | تحقق المراجع من نشر `dpl_5ctxHPBWHmbb2Yv4cvssL1iwKBrX` (READY) ومن `/api/healthz` على QA: HTTP 200، status ok، SHA مطابق. |
| Neon Staging | تحقق مباشر من سجل 32 ترحيلًا؛ آخره 0031 (SHA-256 `67e9ca75f3268800c496b6fbf85bbcffdd7e885d53174c80276427e4a3d3774f`). المنح الفعلية: SELECT/INSERT على جداول البحث الأربعة والتدقيق، UPDATE محصور في أعمدة discovery_profiles المعتمدة، لا DELETE/TRUNCATE أو UPDATE على جداول الأدلة/التدقيق. |
| عزل Staging | Firewall v5 نشط: قاعدتا منع auth/admin/invite وstorefront webhook على غير مضيف QA. |
| Telegram | اتصال واحد نشط، عنوان webhook المسجل يطابق Telegram Ingress، وNOKMEL_DASHBOARD_ORIGIN في مشروع ingress يطابق QA. طلبا POST دون سر وبسر عشوائي مرفوضان 401. اختبار المالك الفعلي في 12 ديسمبر: ظهرت واجهة المتجر بعد /start، وتحقق المراجع مباشرة من ثلاثة تحديثات browse processed بين 11:53:55 و11:54:56 UTC بلا last_error_code على الاتصال المعتمد، وQA health أكد SHA الدمج. قبول smoke للتسليم الفعلي ناجح؛ لا يعادل getWebhookInfo أو قبول Android الكامل. **getWebhookInfo المباشر لم يُثبت:** مفتاح القناة Sensitive غير قابل للاسترجاع من Vercel. لا تغيير للـwebhook. |
| الجولة المصادق عليها | الوصول المحمي إلى QA ناجح لكن مسار إدارة التجار يعيد توجيه غير المصادق إلى صفحة دخول Nokmel. صورة المالك على هاتف فعلي تؤكد فتح لوحة المنصة العربية بعد تسجيل الدخول؛ أكدت صور المالك اللاحقة فتح صفحة استكشاف التجار والفلاتر على هاتف فعلي بعد المصادقة. قبول فتح الصفحتين للقراءة PASS بسند صور المالك؛ لا يعادل جولة كتابة كاملة أو تحقق المراجع بجلسة مصادق عليها. لاحظ المالك ضعف التسلسل البصري والمصطلحات وكثافة الفلاتر؛ مراجعة الكود أثبتت عرض حد 20 بدل عدد عناصر الانتباه. تحسين UX مطلوب للتصميم المتكامل، لا تغيير في الأمان. لا تجاوز للمصادقة أو توليد جلسة مصطنعة. |
| القبول الميداني | Telegram Android 05، Founder MFA وقبول الدعوة على جهاز فعلي مؤجلة. |
| Production | لم يُمس ولم يُنشر إليه؛ يحتاج قرار المالك. |

## F02-UX-R1/R2 بعد الدمج

- [PR #118](https://github.com/geekammar/nokmel-project/pull/118)، الرأس المراجع `a3e2659cc4688fe163aa321ae008c0807ec4fd76`، أُصلحت حالات العدد المضلل، الفلاتر، الفراغ، فشل القراءة وتعززت اختبارات الصلاحيات. [CI على الرأس](https://github.com/geekammar/nokmel-project/actions/runs/48986079514) ناجح.
- [CI بعد الدمج](https://github.com/geekammar/nokmel-project/actions/runs/48990482944) جميع الوظائف الست ناجحة. تحقق مباشر من QA `/api/healthz`: HTTP 200، status ok، SHA `bd2c3cb7008a086331aa26e3de6277baea16c943`. لا ترحيل جديد. الأدلة السابقة على Telegram والميدان لا تُعد تحققًا جديدًا على هذا SHA؛ البوابات المتبقية لا تزال مفتوحة. إعادة تصميم Founder Workspace الكاملة لم تبدأ.

## ترتيب ما قبل الإطلاق — معتمد من المالك 12 ديسمبر

- تقديم إعادة تصميم الوظائف الحالية للفاوندر ضمن F02-UX-00A/00B ثم A–D/Q قبل الإطلاق التجريبي؛ لا إعادة بناء منطق الأعمال ولا بدء F03/F04 الشاملين. يمكن تحضير التصميم بالتوازي مع إغلاق QA.
- تدقيق الحد الأدنى للقياس قبل أول Pilot، وتنفيذ الفجوات الضرورية فقط بعد قرار مستقل. لا لوحة Analytics أو ترحيلات افتراضية.
- الإطلاق المقترح Closed Pilot محدود بعد اجتياز بوابات الأمان والتشغيل والقبول المطلوبة وموافقة المالك؛ لا نشر Production تلقائيًا.

## أولويات الاستكمال

1. إغلاق التحقق المباشر من Telegram getWebhookInfo والجولة المصادق عليها باستخدام وصول مصرح به، أو قرار صريح من المالك بتأجيلهما مع توثيق المخاطر. لا يُعتبر هذا القبول ناجحًا لمجرد نجاح CI أو صحة التكوين.
2. بعد إغلاق البوابات أو إعادة ترتيبها بقرار المالك، F03-00 تدقيق قراءة فقط لتعريف القياس والأحداث ومصادر الحقيقة وتغطية real/test/unknown. لا جداول أو migrations أو ingestion أو لوحة Analytics قبل مراجعة Codex وقرار المالك.
3. [عقد Founder Workspace](product/founder-workspace.md) يحدد ترتيب F02-UX قبل Pilot، مع تأجيل F03/F04 الشاملين.

## حدود الإصدار والتعاون

- يدمج المالك PR بعد المراجعة المستقلة ونجاح CI المطلوب؛ لا تدمج الوكلاء.
- main يقود Staging وفق [سياسة الإصدار](operations/release-policy.md)؛ النشر لا يطبق migrations ولا يضبط Telegram تلقائيًا.
- تفويض Staging المحدود للمراجع المستقل فقط ولا ينتقل لوكلاء البرمجة.
- Production والتغييرات المدمرة أو التي تحمل خطر فقدان البيانات تحتاج موافقة المالك الصريحة.
- CI لا يحل محل القبول الميداني أو تحقق البيئة المصادق عليه.

[خريطة الوثائق](README.md) · [عقد Merchant Discovery](features/merchant-discovery.md) · [سياسة الإصدار والترحيلات](operations/release-policy.md)
