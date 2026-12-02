# STG‑LOGIN — قبول دمج #26 على Staging

**التاريخ:** 2026‑12‑02 (UTC)  
**الفرع:** `qa/stg-login-acceptance-full` من `origin/main`  
**Base / SHA المقبول:** `22f8b6806334c3d5ee0df14687827109c09e8cf3` (دمج PR #26)  
**Draft PR:** https://github.com/geekammar/nokmel-project/pull/28  
**رأس الدفعة (PR):** آخر commit على فرع PR #28 (الرابط أعلاه)  
**الحكم العام:** **PASS على مسار Staging المعتمد (QA alias)** عند الرأس `22f8b68`، مع **FAIL منفصل** في alias الإنتاج غير المهيأ. لم يُغيَّر أي إعداد Production أو سر أو حماية Vercel.

## 1. هوية الإصدار والنشر

| العنصر | القيمة | النتيجة |
|---|---|---|
| `origin/main` | `22f8b6806334c3d5ee0df14687827109c09e8cf3` — دمج PR #26 | PASS |
| CI على `main` | [Foundation CI 46986568153](https://github.com/geekammar/nokmel-project/actions/runs/46986568153) — verify/postgres/catalog/managed-bot | PASS |
| مشروع Vercel | `ammarjab/nokmel-rebuild-staging` — `prj_HZtTmbxWTmUmd0SWvJNmDexJedCV` | PASS |
| فرع النشر | `main` | PASS |
| نشر `main` الإنتاجي | `dpl_3BFQaGgtikFWM2PHpyWgyJLvwkPT` — Ready — `22f8b68` | PASS |
| QA alias (Staging المعتمد) | `dpl_FJ1xoDcQN6FZHd7SCxxtghtbBN81` — Preview — Ready — `22f8b68` | PASS |
| `/api/healthz` على QA alias | 200 — `22f8b6806334c3d5ee0df14687827109c09e8cf3` | PASS |
| `/api/healthz` على production alias | 200 — `22f8b6806334c3d5ee0df14687827109c09e8cf3` | PASS |
| حماية Vercel | `ssoProtection = all_except_custom_domains`؛ QA alias العام يعيد 302 إلى SSO | PASS — لم تُغيَّر |

### ملاحظة ارتباط الدومين

- `nokmel-rebuild-qa-ammarjab.vercel.app` ليس Domain داخل المشروع؛ هو **Deployment alias**.
- عند أول فحص كان مربوطًا بـ`dpl_GToeygLef8q1UzojrcEXpsfunsF3` (`aac2e2a`، Preview، أقدم من #26).
- أثناء الدفعة أصبح مربوطًا بـ`dpl_FJ1xoDcQN6FZHd7SCxxtghtbBN81`، وهو Preview Ready من `main` عند `22f8b68`، أُنشئ في `2026‑12‑02T22:51:07Z`.
- أُعيد فحص `/api/healthz` بعد الربط: `22f8b68` مطابق. لا ندّعي أن هذه الجلسة نفّذت الربط؛ سجّلنا الحالة المرصودة وتحققنا منها.
- `nokmel-rebuild-staging.vercel.app` هو Domain المشروع، ويشير إلى نشر Production من `main` عند `22f8b68`. هذا الـalias **ليس** مسار Staging المعتمد في سياسة الإصدار، لكنه ما زال غير مهيأ لتسجيل الدخول (البند 4).

## 2. اختبار رحلة الدخول

كل الاختبارات على QA alias بعد ترقيته إلى `22f8b68`، باستخدام بيانات اصطناعية فقط.

| البند | الطريقة | النتيجة |
|---|---|---|
| دخول صحيح | Playwright 390px + طلب `POST /api/auth/login` مع CSRF | **PASS** — 200، الانتقال إلى `/ar/app`، والعنوان «متاجرك» |
| كلمة مرور خاطئة | نفس الحساب بكلمة مرور اصطناعية خاطئة | **PASS** — 401 `invalid_credentials`، رسالة «البريد الإلكتروني أو كلمة المرور غير صحيحة.» |
| لا 500 على مسار Staging | تتبّع استجابة `/api/auth/login` | **PASS** — 401 وليس 500 |
| عدم ظهور بيانات الدخول في العنوان | JS مفعّل ومعطّل؛ فحص `location` و`document.title` بعد الإدخال والإرسال | **PASS** — يبقى `/ar/login`؛ لا بريد ولا كلمة مرور في URL أو العنوان |
| النموذج قبل hydration | JS معطّل | **PASS** — `method="post"`، زر الإرسال `disabled`، وEnter لا يرسل |
| حساب اختباري مصرح به | Synthetic owner role داخل متجر QA اصطناعي | **PASS** — أُنشئ مؤقتًا ثم عُطّل بعد الاختبار |
| Production alias | `POST /api/auth/login` على `nokmel-rebuild-staging.vercel.app` | **FAIL** — 500 لكل من الصحيح والخاطئ بسبب غياب `DATABASE_URL` في بيئة Production |

### الحساب الاختباري

- **الدور:** مالك متجر اختباري (owner) داخل متجر QA اصطناعي فقط.
- **البريد:** `stg-login-…@example.test` — أُخفي في الأدلة.
- **كلمة المرور:** لم تُسجَّل ولم تُرفع؛ أُدخلت من ملف مؤقت ثم حُذف.
- **التحقق:** بعد الاختبار عُطّل الحساب (`status=disabled`) وأُبطلت جلساته. صلاحية `nokmel_runtime` لا تسمح بحذف الصفوف، لذلك تبقى صفوف اختبار معطّلة داخل Staging فقط.
- لم يُستخدم أي حساب حقيقي أو بيانات عميل.

### اختبار إضافي على كود الرأس نفسه

نشر Preview سابق عند `3e4762591eded606ccc692955d7852dd58000eb8` (الكود نفسه الذي دُمج في `22f8b68`) أعاد:

- دخول صحيح → 200 و`/ar/app`.
- كلمة مرور خاطئة → 401 `invalid_credentials`.

هذا يفصل عيب الكود عن عيب إعداد بيئة Production.

## 3. سبب 500 في production alias

| الدليل | النتيجة |
|---|---|
| `vercel env ls --project nokmel-rebuild-staging` | 12 متغيرًا، كلها بنطاق **Preview**؛ **صفر** متغيرات بنطاق Production |
| `src/db/client.ts` | `database()` يرمي خطأً عند غياب `DATABASE_URL` |
| `src/http/api-response.ts` | يحوّل الخطأ غير المتوقع إلى `500 {"error":{"code":"internal"}}` |
| Runtime logs | **صفر سجلات** في نافذة الفحص؛ التطبيق لا يسجّل الأخطاء غير المتوقعة |
| Request ID للـ500 | `cle1::iad1::mgvm7-1796252441432-1064a8d54c12` |

**السبب المؤكد:** إعداد بيئة، وليس عيبًا في الكود أو الترحيل. QA alias (Preview) يستخدم نفس كود `22f8b68` ويعيد 200/401 صحيحين.

### الإجراء المحدد المطلوب من المالك

اختر أحد المسارين، ولا يُنفَّذ أي منهما في هذه الدفعة:

1. **اعتماد QA alias فقط كمسار Staging** (متوافق مع Policy v2.1): لا حاجة لتغيير بيئة Production؛ يُوثَّق أن production alias غير مهيأ للاستخدام كـStaging.
2. **تهيئة production alias**: إضافة متغيرات بنطاق Production في لوحة Vercel (`DATABASE_URL` لقاعدة Staging مستقلة أو المتفق عليها، `APP_ORIGIN=https://nokmel-rebuild-staging.vercel.app`، و`CHANNEL_SECRET_KEY` المطابق إن كانت القاعدة مشتركة)، ثم Redeploy من `main` والتحقق من `healthz` ثم الدخول. الأسرار تُدخل من لوحة المالك فقط، ولا تُنسخ إلى Git أو Drive أو الشات.

لا تُضاف أسرار Production إلى هذه الدفعة، ولا تُغيَّر حماية Vercel.

## 4. النتائج بندًا ببند

| # | البند | النتيجة |
|---|---|---|
| 1 | `origin/main` عند `22f8b68` ودمج #26 | **PASS** |
| 2 | نشر `main` Ready في مشروع Staging | **PASS** — `dpl_3BFQ…` |
| 3 | SHA الكامل عبر QA alias | **PASS** — `22f8b68` بعد الترقية |
| 4 | دخول تاجر اختباري صحيح | **PASS** — على QA alias |
| 5 | رفض بيانات خاطئة بلا 500 | **PASS** — 401 مفهوم |
| 6 | عدم ظهور بيانات الدخول في URL | **PASS** — JS مفعّل/معطّل |
| 7 | حماية Vercel فعّالة | **PASS** — 302 للعام، bypass للاختبار فقط |
| 8 | CI على رأس الدفعة | **PASS بعد التشغيل** — [Foundation CI 46990817969](https://github.com/geekammar/nokmel-project/actions/runs/46990817969) |
| 9 | Draft PR للتغييرات الجديدة | **PASS** — https://github.com/geekammar/nokmel-project/pull/28 |
| 10 | production alias يعمل كـStaging | **FAIL** — 500 بسبب غياب بيئة Production؛ إجراء مالك منفصل |
| 11 | سجلات Vercel المنقحة | **NOT RUN / EMPTY** — لا runtime logs؛ لا stack trace |
| 12 | جهاز فعلي/Telegram حي | **NOT RUN** — خارج نطاق STG‑LOGIN |

## 5. السياسة والنطاق

- أحدث سياسة إصدار موجودة في المستودع هي **v2.1** داخل PR #18 (`docs/NOKMEL_RELEASE_POLICY_v2.1.md`)؛ نسخة v2.3 المذكورة في الطلب غير موجودة في الفروع أو الملفات. طُبّقت قيودها: Staging ببيانات اصطناعية، الدمج لمالك المشروع، وProduction إعداداته وأسراره منفصلة.
- لم يُغيَّر أي متغير بيئة، سر، webhook، migration، إعداد حماية، أو بيانات Production.
- Vercel protection بقي `all_except_custom_domains`؛ استخدام bypass كان للقراءة والاختبار فقط.
- لم يُدمج أو يُنشر أي شيء يدويًا إلى Production. QA alias رُصد مربوطًا بنشر Preview من `main` وتحققنا من SHA بعد الربط.
- لا توجد تغييرات على كود التطبيق في هذه الدفعة: كود الرأس يتضمن إصلاح نموذج الدخول واختباراته من #26، والمطلوب هنا هو إثبات القبول.

## 6. الأدلة (مرتبطة بالـSHA)

| الملف | يثبت |
|---|---|
| `docs/evidence/stg-login/deployment.json` | main/Vercel/QA alias/protection/env scopes عند `22f8b68` و`aac2e2a` السابق |
| `docs/evidence/stg-login/ci-main.json` | CI `46986568153` على `22f8b68` |
| `docs/evidence/stg-login/login-api.json` | 200/401 على QA وPreview، و500 على production alias |
| `docs/evidence/stg-login/qa-browser.json` | رحلة QA الكاملة: دخول، رفض، URL نظيف، JS معطّل |
| `docs/evidence/stg-login/production-browser.json` | نموذج production alias و500 المرصود |
| `qa-alias-login-*.png` | لقطات 390px للدخول والرفض وJS المعطّل |
| `production-nojs-ar-390.png` / `production-invalid-500-ar-390.png` | إثبات عنوان نظيف و500 على production alias |

لا تحتوي الأدلة على كلمة مرور أو token أو session cookie أو معرّف عميل.

## 7. القيود

- لا يوجد stack trace من Vercel لأن التطبيق لا يسجّل الأخطاء غير المتوقعة، وخطة Hobby لا تعرض سجلات قديمة في هذه النافذة.
- لا توجد أجهزة Android/iOS فعلية أو بوتات Telegram معتمدة؛ لم تُختبر خارج نطاق هذه الدفعة.
- ترقية QA alias تمت أثناء الدفعة؛ تحققنا من الحالة بعد الترقية ولم ننفّذ نحن الترقية.
- الحساب الاختباري بقي كصف معطّل في Staging لأن دور التشغيل لا يملك DELETE؛ لا يمكنه تسجيل الدخول.

## 8. التسليم (Agent Handoff)

- `agent-handoff doctor` أعاد **FAIL: drive hierarchy — drive parent/root folder IDs are not configured**، مع تحذير أن مجلد مشروع `nokmel-project` غير مربوط. لذلك استُخدم المسار البديل المعتمد: `rclone` remote `gdrive`.
- مجلد الرفع: **Nokmel Agent Handoff** — `1r9TU89yg10qLDqRqrtmT3vTqmXlbs1z7`.
- اسم الملف: `nokmel-stg-login-<short-head>.md`.
- التحقق: SHA‑256 للملف المحلي مقابل الملف بعد الرفع/التنزيل، وليس مجرد ظهور الاسم في Drive.
- لا تُغيَّر صلاحيات المجلد؛ يُستخدم وصوله الحالي.

## 9. الخلاصة

**PASS لـSTG‑LOGIN على مسار Staging المعتمد عند `22f8b68`.** الدخول الصحيح يعمل، والبيانات الخاطئة تُرفض بـ401، وبيانات الدخول لا تظهر في العنوان، وحماية Vercel سليمة. يبقى **production alias** غير مهيأ ويمثل FAIL منفصلًا يحتاج قرار مالك وإعداد بيئة Production منفصلًا؛ لم يُلمس في هذه الدفعة.
