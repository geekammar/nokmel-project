# حالة مشروع نكمل — 14 ديسمبر 2026

هذه الصفحة تلخّص الحالة الحالية. سجلات التجارب تبقى في [الأرشيف](archive/README.md)، وتحكم [سياسة الإصدار](operations/release-policy.md) النشر والترحيلات والصلاحيات.

| المجال | الحالة |
|---|---|
| خط أساس F01/F02 | مدمج في `main` حتى [PR #124](https://github.com/geekammar/nokmel-project/pull/124) عند `071c89362ce542dcbd77d6b37409554e9a9fb424`. |
| MA-A / MA-C / MA-B / MA-D | دُمجت حزم مساعد التاجر V1 في `main` عبر [PR #127](https://github.com/geekammar/nokmel-project/pull/127) و[PR #126](https://github.com/geekammar/nokmel-project/pull/126) و[PR #128](https://github.com/geekammar/nokmel-project/pull/128) و[PR #129](https://github.com/geekammar/nokmel-project/pull/129) عند `33847eddbd99c5b755de10e94ee8f0dcc171b6ef`. |
| MA-I التكامل والمراجعة | مسودة التكامل النهائية على فرع `feat/ma-i-integrated-acceptance` تشمل مساعدة الإشعارات فقط عبر بوابة C1 ونموذج الجاهزية C4 المملوك للخادم والتوثيق الدائم. |
| سجل الترحيلات وStaging | يصل سجل الترحيلات في المستودع إلى `0032_provider_bot_claims` بعد `0031_merchant_discovery_foundation`. نجاح CI والاختبارات المحلية على PostgreSQL معزولة لا يثبت سجل قاعدة بيانات Staging أو منح التشغيل المباشرة. |
| القبول الميداني والهاتف | اختبار Telegram الفعلي على Android والتحقق المباشر من بوتات المدير (`Nokmelxyz_bot` / `Nokmelnotif_bot`) وقبول MFA/الدعوات على هاتف فعلي ما زالت **غير منفّذة** وتُدار كبوابات منفصلة. لا بدء لـF03 أو F04 أو MA-F/MA-R. |

## حدود الإصدار

- دمج المالك بعد المراجعة المستقلة ونجاح CI. النشر الآلي إلى Staging من `main` لا يشغّل الترحيلات.
- الترحيلات غير المدمرة والمنح الأقل صلاحية على Staging للمراجع المستقل وفق التفويض الدائم، بعد التحقق من الهدف والاختبارات. لا يشمل التفويض وكلاء البرمجة.
- تظلّ المصادقة ومسارات الإدارة والدعوات محصورة في QA، وكذلك مسارات webhook للمتجر وفق قواعد Staging الدائمة.
- الوصول إلى Production أو تغييرها يتطلّب موافقة منفصلة. القبول الميداني يبقى منفصلًا عن نجاح CI.

[خريطة الوثائق](README.md) · [عقد مساعد التاجر](features/merchant-assistant.md) · [عقد F02](features/merchant-discovery.md) · [تشغيل MFA للمؤسس](operations/founder-mfa.md) · [التدقيق الإداري](operations/founder-audit-read.md)
