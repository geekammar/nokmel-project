# STG-LOGIN — قبول دمج #26 على Staging

## الحكم

**PASS على مسار Staging المعتمد (QA alias)** بعد ترقية الـalias إلى
`22f8b6806334c3d5ee0df14687827109c09e8cf3`. تسجيل الدخول الناجح، ورفض
بيانات غير صحيحة، وعدم ظهور بيانات الدخول في الرابط أو عنوان الصفحة، وعدم
استخدام `GET` عند تعطّل JavaScript كلها ناجحة.

**BLOCKED على production-target alias** `nokmel-rebuild-staging.vercel.app`:
النشر نفسه Ready ويحمل SHA الدمج، لكن بيئة Production داخل مشروع Vercel لا
تحتوي أي متغيرات، فيعيد `POST /api/auth/login` الرمز 500. لم يُضف أي متغير
أو سر Production في هذه الدفعة؛ القرار لمالك المشروع.

| البند | النتيجة |
|---|---|
| `origin/main` = دمج #26 | PASS — `22f8b6806334c3d5ee0df14687827109c09e8cf3` |
| CI على رأس main | PASS — run `46986568153`، المهام الأربع ناجحة |
| نشر main Ready | PASS — `dpl_3BFQaGgtikFWM2PHpyWgyJLvwkPT` |
| SHA عبر QA alias | PASS بعد الترقية — `22f8b68…` |
| ارتباط الدومين وفرع النشر | PASS — QA alias كان على معاينة قديمة؛ production-target على `main` |
| مسار Staging المعتمد | PASS — فحص SHA ثم ترقية QA alias يدويًا؛ PR #18 ما زال مفتوحًا |
| حساب تاجر اختباري مصرح | PASS — حساب اصطناعي بدور اختبار فقط |
| تسجيل دخول ناجح على QA | PASS — 200 ثم `/ar/app` |
| بيانات خاطئة بلا 500 على QA | PASS — 401 ورسالة عربية مفهومة |
| عدم ظهور بيانات الدخول في الرابط/العنوان | PASS — مع JS وبدونه |
| تسجيل الدخول على production-target alias | **BLOCKED** — 500 بسبب غياب متغيرات Production |
| حماية Vercel | PASS — لم تتغير؛ QA alias يعيد 302 إلى SSO |
| فصل إعدادات وأسرار Production | PASS — لم تُقرأ أو تُكتب أي قيمة إنتاجية |
| بيانات اختبار اصطناعية | PASS — لا بيانات عملاء أو أسرار في الأدلة |

## تعريف الدفعة

- المستودع: `geekammar/nokmel-project`.
- الفرع: `qa/stg-login-merge-acceptance` من `origin/main`.
- الدفعة: STG-LOGIN، الدفعة الأولى في طلب القبول.
- `origin/main`: `22f8b6806334c3d5ee0df14687827109c09e8cf3` — دمج PR #26.
- CI على هذا الرأس: [run 46986568153](https://github.com/geekammar/nokmel-project/actions/runs/46986568153)؛
  `verify` و`postgres` و`catalog` و`managed-bot` كلها `success`.
- التقرير السابق: [AUDIT-01 / FIX-01](https://drive.google.com/file/d/1eBziZFLbn4buGZ6BLY0bsz8GmzNBVMND/view).

## سياسة الإصدار

لا يوجد في المستودع أو الفروع أو مجلد Agent Handoff ملف باسم سياسة v2.3.
الملف الأحدث المتاح هو `docs/NOKMEL_RELEASE_POLICY_v2.1.md` على فرع
`ops/rebuild-staging-autodeploy`، إضافة إلى `docs/RELEASE_POLICY.md` v2.0
في نسخة المشروع القديمة. اتُّبعت قواعد v2.1 للـStaging وفصل Production في
v2.0. يلزم تزويد ملف v2.3 إن كان موجودًا خارج هذه المصادر لمراجعته حرفيًا.

## التحقق من النشر

| العنصر | القيمة |
|---|---|
| `origin/main` | `22f8b6806334c3d5ee0df14687827109c09e8cf3` |
| merge #26 | `22f8b6806334c3d5ee0df14687827109c09e8cf3` |
| production-target deployment | `dpl_3BFQaGgtikFWM2PHpyWgyJLvwkPT` (`c9j3fhhi2`) |
| production-target alias | `https://nokmel-rebuild-staging.vercel.app` |
| production-target branch | `main` |
| production-target SHA | `22f8b68…` من `/api/healthz` |
| QA alias قبل الفحص | `aac2e2a80e8e0ba7519c988a9385cf4f848a12da` |
| QA deployment قبل الفحص | `dpl_GToeygLef8q1UzojrcEXpsfunsF3` (`owmilemel`) |
| QA alias بعد الترقية | `22f8b6806334c3d5ee0df14687827109c09e8cf3` |
| QA deployment بعد الترقية | `dpl_FJ1xoDcQN6FZHd7SCxxtghtbBN81` (`hwz35hgdk`) |

### تشخيص الـalias القديم

الـQA alias كان يشير إلى معاينة عمرها يومان من `main` عند `aac2e2a`، بينما
نُشر دمج #26 على production-target فقط. لم يكن ذلك خطأ في الكود: فرق
`aac2e2a..22f8b68` يخص الدفعة السابقة، والنشر الجديد حمل SHA الدمج كاملًا.

### الإجراء المعتمد

1. فُحص `dpl_FJ1xoDcQN6FZHd7SCxxtghtbBN81` مباشرة، وأعاد `/api/healthz`
   الـSHA الكامل `22f8b68…`.
2. رُقّي الـQA alias إلى هذا النشر بعد التأكد من أن الفرع `main` ما زال عند
   نفس الـSHA. الأمر المستخدم:
   `vercel alias set dpl_FJ1xoDcQN6FZHd7SCxxtghtbBN81 nokmel-rebuild-qa-ammarjab.vercel.app`.
3. أُعيد فحص الـalias فأعاد نفس الـSHA. تغيّر الـalias ليس تغييرًا في كود
   التطبيق ولا في إعدادات الحماية.

**الخطوة غير المعتمدة:** استخدام production-target alias للقبول يتطلب إضافة
متغيرات بنطاق Production على Vercel (`DATABASE_URL`، `APP_ORIGIN`،
`CHANNEL_SECRET_KEY`، ومتغيرات Telegram إن لزمت) ثم إعادة نشر. هذه خطوة
إعداد Production ولم تُنفذ. المسار البديل المعتمد هو QA alias الموصوف أعلاه.

## الحساب الاختباري

| العنصر | القيمة |
|---|---|
| البريد | `stg-login-owner-20261202@example.test` |
| User ID | `e789f77e-e7d6-4e3e-8f5f-de5f58e70633` |
| Store ID | `d96826f0-58ea-4aab-8016-74aae9d1094e` |
| المتجر | `STG Login Acceptance 2026-12-02` |
| الدور | `owner` — **دور اختباري اصطناعي فقط** |
| النطاق | Staging / Neon `nokmel_staging` |
| كلمة المرور | غير مسجلة في Git أو التقرير؛ وُلدت عشوائيًا للجلسة |

أُنشئ الحساب عبر خدمات النطاق الحقيقية (`createDraftStore`،
`issueInvitation`، `acceptInvitation`) ببيانات اصطناعية. لا يمثل تاجرًا
حقيقيًا ولا يصلح للإنتاج.

## نتائج تسجيل الدخول

### QA alias عند `22f8b68…` — PASS

| الفحص | النتيجة |
|---|---|
| `GET /ar/login` | 200 |
| `form method` | `post` |
| الزر بعد hydration | مفعّل |
| بريد `dir` | `ltr` |
| دخول صحيح | 200 ثم `https://nokmel-rebuild-qa-ammarjab.vercel.app/ar/app` |
| المتجر ظاهر | نعم |
| بيانات خاطئة | 401 `invalid_credentials` |
| رسالة الخطأ | «البريد الإلكتروني أو كلمة المرور غير صحيحة.» |
| عنوان الصفحة | «نكمل» قبل وبعد |
| البريد أو كلمة المرور في الرابط | لا |
| البريد أو كلمة المرور في العنوان | لا |
| JavaScript معطّل | `method=post`، الزر معطّل، Enter لا يغيّر الرابط |
| طلب `GET` يحمل بيانات | لا |

الأدلة: `qa-login-ar-390.png`، `qa-login-success-app-ar-390.png`،
`qa-login-rejected-ar-390.png`، `qa-login-no-js-ar-390.png`،
`qa-login-evidence.json`.

### production-target alias عند `22f8b68…` — BLOCKED

| الفحص | النتيجة |
|---|---|
| `GET /ar/login` | 200 |
| `POST` بحساب صحيح | **500** `{"error":{"code":"internal"}}` |
| `POST` ببيانات خاطئة | **500** `{"error":{"code":"internal"}}` |
| Vercel requestId (صحيح) | `46p8v-1796252270395-8c82dac76a82` |
| Vercel requestId (خاطئ) | `dz6sw-1796252270602-aafa71915a13` |
| function invocation | `httpStatus=500`، `errorCode=""`، مدة 9–56ms |
| سجلات runtime | لا سجلات؛ التطبيق لا يسجل الأخطاء غير المتوقعة |
| سبب الحجب | بيئة Production داخل Vercel بلا أي متغيرات (0 متغيرات) |

هذا يطابق تشخيص FIX-01: `database()` يرفض الغياب الفوري لـ`DATABASE_URL`،
و`apiError` يحوّله إلى 500 عام. Preview scope يحتوي 12 متغيرًا، وProduction
scope لا يحتوي شيئًا. لم تُطبع أي قيمة سرية.

## حماية Vercel

- `ssoProtection.deploymentType = all_except_custom_domains` — لم تتغير.
- QA alias بلا bypass: **302** إلى `https://vercel.com/sso-api`.
- production-target alias (custom domain) عام بالتصميم: 200. هذا سلوك
  المشروع القائم، وليس تخفيفًا من هذه الدفعة.
- لم يُنشأ أو يُقرأ أي bypass secret جديد. استُخدم bypass الأتمتة الموجود
  لقراءة الـQA alias فقط.

## فحوص الـCI

| الأمر | النتيجة |
|---|---|
| CI على `22f8b68…` | PASS — أربع مهام ناجحة |
| فحص SHA عبر QA alias | PASS بعد الترقية |
| فحص SHA عبر production-target | PASS — `22f8b68…` |
| فحص HTTP للدخول الصحيح على QA | PASS |
| فحص HTTP للدخول الخاطئ على QA | PASS |
| فحص الإدخال عند تعطّل JS | PASS |
| فحص production-target | BLOCKED — 500 |

## الملفات

- `docs/stg-login-acceptance.md` — هذا التقرير.
- `docs/evidence/stg-login/staging.json` — SHA والنشر والـalias والحماية.
- `docs/evidence/stg-login/qa-login-evidence.json` — نتائج المتصفح.
- `docs/evidence/stg-login/production-login-evidence.json` — نتيجة 500.
- `docs/evidence/stg-login/*.png` — أربع لقطات QA ولقطة production.

## ما لم يُغيَّر

لا دمج، ولا تغيير في إعدادات Vercel أو متغيرات Production أو الأسرار أو
webhooks أو قاعدة بيانات الإنتاج. التغيير الوحيد في Vercel هو ترقية QA alias
إلى النشر المطابق لـ`main`، ضمن مسار Staging المعتمد. بيانات الاختبار
اصطناعية، والحساب موسوم كدور اختباري فقط.
