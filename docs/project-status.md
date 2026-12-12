# حالة مشروع نكمل — 12 ديسمبر 2026

هذه لقطة حالة مختصرة، وليست إذنًا بالدمج أو النشر. سجلات المراحل في [الأرشيف](archive/README.md)، وسياسة الإصدار الملزمة في [سياسة الإصدار والترحيلات](operations/release-policy.md).

## الحالة الحالية

| المجال | الحالة |
|---|---|
| خط الأساس | main عند 5e1f9d02be3af2a962a4a14f2fbb5ceb1be4ca0a، وهو دمج PR #115. |
| F02 | اكتملت ودمجت F02-A/B/C/D/E وF02-Q: PRs [#108](https://github.com/geekammar/nokmel-project/pull/108)، [#109](https://github.com/geekammar/nokmel-project/pull/109)، [#111](https://github.com/geekammar/nokmel-project/pull/111)، [#110](https://github.com/geekammar/nokmel-project/pull/110)، [#113](https://github.com/geekammar/nokmel-project/pull/113)، [#115](https://github.com/geekammar/nokmel-project/pull/115). |
| قبول PR #115 | نجح Foundation CI على رأس PR الدقيق في [run 48896431594](https://github.com/geekammar/nokmel-project/actions/runs/48896431594): وظائف التحقق وPostgreSQL والكتالوج والبوت المُدار والمحادثات نجحت؛ تخطي نشر Staging متوقع لحدث PR. |
| CI بعد دمج #115 | **بوابة مفتوحة.** فشل [Foundation CI run 48902586602](https://github.com/geekammar/nokmel-project/actions/runs/48902586602) على SHA الدمج: وظائف verify وcatalog وmanaged-bot وconversations نجحت، ووظيفة postgres أخفقت في اختبار متصفح Founder Console القديم stale revision refreshes state and requires a fresh decision. لم يظهر النص المتوقع خلال 5 ثوانٍ. اكتملت اختبارات DB والبناء في الوظيفة؛ تخطت اختبارات المتصفح التابعة لها بعد الفشل. لا يوجد حتى هذه اللقطة ما يثبت إن كان هذا عابرًا أم تراجعًا. |
| نشر Staging | لم تثبت هذه اللقطة نشر SHA الدمج والتحقق منه على QA؛ وظيفة نشر Staging في تشغيل ما بعد الدمج لم تنفذ. لا تعتبر إشارة Vercel منفردة قبولًا كاملًا. |
| F02-Q والبيئة | تقرير F02-Q سجل قبول البرمجيات والأمان ضمن نطاقه PASS، لكنه وثّق تعذر التحقق المباشر من سجل ترحيل Staging 0031 والمنح، وأصل Telegram getWebhookInfo، والجولة الموثقة بعد المصادقة. يلزم توثيق تحقق المراجع على SHA المدمج. |
| القبول الميداني | قبول Telegram Android (الدفعة 05)، خطوة Founder MFA على جهاز فعلي، وقبول الدعوة على جهاز فعلي ما زالت مؤجلة؛ لا تدّعِ أنها اجتازت. |
| Production | غير جاهز وغير مصرح بتغييره. لم يُنفذ نشر Production أو تغيير بيانات مشتركة ضمن هذه المرحلة. |

## أولويات الاستكمال

1. إعادة تشغيل الوظيفة الفاشلة وحدها على SHA الدمج لتحديد هل كانت عابرة. لا تعتبر إعادة التشغيل بديلًا عن الإصلاح إذا تكرر الفشل.
2. إذا تكرر فشل Founder Console: مراجعة السبب على الكود الحالي، إصلاحه في Draft PR مستقل، إضافة/تثبيت اختبار الانحدار، ثم مراجعة مستقلة وFoundation CI أخضر على الرأس الدقيق.
3. بعد إغلاق بوابة CI، تحقق من SHA المنشور على QA عبر مسار الصحة المعتمد، ومن سجل 0031 والمنح الفعلية، وقواعد QA/firewall وأصل Telegram، ثم نفّذ الجولة المصادق عليها وفق سياسة الإصدار. لا تنفذ تغييرات Production.
4. بعد اجتياز هذه البوابات، ابدأ F03-00 كتدقيق معماري/منتجي للقراءة فقط لتعريف القياس والأحداث ومصادرها وتغطية تصنيف الطلبات real/test/unknown. لا تبدأ إنشاء جداول أو ingestion أو لوحة Analytics قبل قرار المالك ومراجعة Codex.

## حدود الإصدار والتعاون

- يدمج المالك PR بعد المراجعة المستقلة ونجاح CI المطلوب. لا تدمج PR من وكيل البرمجة.
- التغييرات المعتمدة تُنشر إلى Staging من main وفق [سياسة الإصدار](operations/release-policy.md)؛ النشر لا يطبق migrations ولا يضبط Telegram تلقائيًا.
- للمراجع المستقل تفويض Staging المحدود الموضح في السياسة للتحقق والتغييرات غير المدمرة والمنح الأقل صلاحية بعد مراجعة الكود والاختبارات؛ هذا التفويض لا ينتقل إلى وكلاء البرمجة.
- Production والتغييرات المدمرة أو التي تحمل خطر فقدان البيانات تحتاج موافقة المالك الصريحة. Production لم يُمس هنا.
- اختبارات المتصفح/CI لا تحل محل قبول Android/MFA الفعلي؛ تبقى تلك الاختبارات منفصلة بيد المالك.

[خريطة الوثائق](README.md) · [عقد Merchant Discovery](features/merchant-discovery.md) · [سياسة الإصدار والترحيلات](operations/release-policy.md)
