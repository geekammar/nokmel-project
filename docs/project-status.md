# حالة مشروع نكمل — 11 ديسمبر 2026

هذه الصفحة تلخّص الحالة الحالية. سجلات التجارب تبقى في [الأرشيف](archive/README.md)، وتحكم [سياسة الإصدار](operations/release-policy.md) النشر والترحيلات والصلاحيات.

| المجال | الحالة |
|---|---|
| خط أساس F01 | دمج [PR #107](https://github.com/geekammar/nokmel-project/pull/107) في `main` عند `e91b4c5b07a76b284460136aee7fcf25b71dcce3`. |
| F01 والتحقق الآلي | التطوير مكتمل، ونجحت وظائف [Foundation CI الستّ](https://github.com/geekammar/nokmel-project/actions/runs/48715898402) على SHA الدمج. |
| Staging/QA | تحقّق [نشر Staging](https://github.com/geekammar/nokmel-project/actions/runs/48875731635/job/150307919375) من SHA الدمج `96e2da4` على اسم QA. يتضمّن المستودع الترحيل `0031`؛ وسجلّ قاعدة البيانات الفعلي وصلاحيات التشغيل يحتاجان تحققاً منفصلاً. |
| القبول على الهاتف | أجّل المالك اختبار خطوة MFA الحديثة للمؤسس وقبول الدعوات على هاتف فعلي، وكذلك الدفعة 05 من قبول Telegram على Android. لم تُنفّذ هذه الاختبارات ضمن F02-Q. |
| F02-A إلى F02-E | اكتمل الدمج عبر [PR #113](https://github.com/geekammar/nokmel-project/pull/113) ونجح [Foundation CI](https://github.com/geekammar/nokmel-project/actions/runs/48875731635) على SHA الدمج. إصلاحا F02-Q وأدلّة القبول بانتظار المراجعة المستقلة. لا بدء لـF03 أو F04. |

## حدود الإصدار

- دمج المالك بعد المراجعة المستقلة ونجاح CI. النشر الآلي إلى Staging من `main` لا يشغّل الترحيلات.
- الترحيلات غير المدمرة والمنح الأقل صلاحية على Staging للمراجع المستقل وفق التفويض الدائم، بعد التحقق من الهدف والاختبارات. لا يشمل التفويض وكلاء البرمجة.
- تظلّ المصادقة ومسارات الإدارة والدعوات محصورة في QA، وكذلك مسارات webhook للمتجر وفق قواعد Staging الدائمة.
- الوصول إلى Production أو تغييرها يتطلّب موافقة منفصلة. القبول الميداني يبقى منفصلًا عن نجاح CI.

[خريطة الوثائق](README.md) · [عقد F02](features/merchant-discovery.md) · [تشغيل MFA للمؤسس](operations/founder-mfa.md) · [التدقيق الإداري](operations/founder-audit-read.md)
