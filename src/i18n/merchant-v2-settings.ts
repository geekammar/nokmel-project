import type { Locale } from "./locale";

export type MerchantV2SettingsCopy = {
  hubIdentityGroup: string;
  hubIdentityEdit: string;
  hubIdentityEditSummary: string;
  hubSupportLink: string;
  hubSupportSummary: string;
  hubLanguageLabel: string;
  hubCurrencyLabel: string;
  hubHelpPlatformTitle: string;
  hubHelpSeparationNote: string;
  hubHelpAccountNote: string;
  hubHelpOpenAccount: string;
  identitySectionTitle: string;
  identitySectionHint: string;
  identityAppLocaleNote: string;
  supportSectionTitle: string;
  supportSectionHint: string;
  supportRequiredNote: string;
  supportLegacyNote: string;
  welcomeSectionTitle: string;
  welcomeSectionHint: string;
  welcomePreviewNote: string;
  coverSectionTitle: string;
  coverRemoveHint: string;
  coverRetryAction: string;
  coverOfflineHint: string;
  coverLimitsHint: string;
  coverRemoveAction: string;
  coverUploadFailedTitle: string;
  coverUploadUncertainTitle: string;
  coverUploadUncertainBody: string;
  coverUploadedPendingSave: string;
  coverSavedAttached: string;
  coverRemovalPendingSave: string;
  coverDetachedSuccess: string;
  coverMemoryRecoveryNote: string;
  languageSectionTitle: string;
  languageAppSeparateNote: string;
  smartSectionTitle: string;
  smartPrefLabel: string;
  smartDraftLabel: string;
  smartActualLabel: string;
  smartDraftEffectLabel: string;
  smartModeClassic: string;
  smartModeSmart: string;
  smartBadgeClassic: string;
  smartBadgeEligible: string;
  smartBadgeRichOnly: string;
  smartBadgeWidgetOnly: string;
  smartBadgeUnverified: string;
  smartReasonClassicActive: string;
  smartReasonNoBot: string;
  smartReasonNotInPilot: string;
  smartReasonRecoveryNotReady: string;
  smartReasonFlagsOff: string;
  smartReasonRichOnly: string;
  smartReasonWidgetOnly: string;
  smartReasonBothEligible: string;
  smartReasonUnverified: string;
  smartDraftEffectClassic: string;
  smartDraftEffectEligible: string;
  smartDraftEffectRichOnly: string;
  smartDraftEffectWidgetOnly: string;
  smartDraftEffectFallback: string;
  smartDraftEffectUnverified: string;
  smartBuyerClassicNote: string;
  smartEligibleStatus: string;
  smartFallbackStatus: string;
  smartClassicStatus: string;
  smartNoBotStatus: string;
  smartFallbackHint: string;
  orgSectionTitle: string;
  orgRequiredNote: string;
  orgCategoryHint: string;
  textCustomizationBoundaryNote: string;
  unsavedBanner: string;
  discardAction: string;
  resetAllSheetTitle: string;
  resetAllSheetBody: string;
  resetAllConfirmAction: string;
  resetAllCancelAction: string;
  previewSavedBanner: string;
  previewNotTelegramNote: string;
  previewEditSettings: string;
  previewOrdersNote: string;
  salesSectionTitle: string;
  salesReadOnlyFulfillmentBadge: string;
  salesReviewBadge: string;
  salesActiveReservationsLabel: string;
  salesReservedUnitsLabel: string;
  salesBackToSettings: string;
  hubShareHint: string;
};

export const merchantV2SettingsCopy: Record<Locale, MerchantV2SettingsCopy> = {
  ar: {
    hubIdentityGroup: "هوية المتجر",
    hubIdentityEdit: "الاسم والغلاف ودعم العملاء",
    hubIdentityEditSummary: "الاسم بالعربية والإنجليزية، صورة الغلاف، رقم دعم المتجر، ولغة المحتوى.",
    hubSupportLink: "دعم عملاء المتجر",
    hubSupportSummary: "رقم هاتف تواصل العملاء مع متجرك (منفصل عن مساعدة منصة نكمل).",
    hubLanguageLabel: "لغة المتجر الافتراضية",
    hubCurrencyLabel: "العملة",
    hubHelpPlatformTitle: "مساعدة منصة نكمل للتاجر",
    hubHelpSeparationNote: "دعم عملاء متجرك يخص المشترين فقط؛ مساعدة نكمل هنا تخص تشغيل متجرك على المنصة.",
    hubHelpAccountNote: "لتغيير لغة لوحة التاجر أو المظهر (فاتح / داكن / تلقائي) أو تسجيل الخروج، افتح قائمة الحساب من أعلى الشاشة.",
    hubHelpOpenAccount: "افتح تفضيلات الحساب والمظهر من الأعلى.",
    identitySectionTitle: "هوية المتجر",
    identitySectionHint: "تظهر هذه الأسماء للمشترين وفق لغة العرض داخل المتجر.",
    identityAppLocaleNote: "لغة واجهة لوحة التاجر منفصلة تمامًا عن لغة محتوى المتجر.",
    supportSectionTitle: "دعم عملاء المتجر",
    supportSectionHint: "هذا الرقم مخصّص لتواصل العملاء مع متجرك مباشرة، وليس رقم دعم منصة نكمل.",
    supportRequiredNote: "رقم هاتف الدعم إلزامي ولا يمكن حذفه وفق قواعد المتجر الحالية.",
    supportLegacyNote: "مسار إشعارات «اسأل البائع» القديم أحادي الاتجاه منفصل تمامًا عن محادثات العملاء ثنائية الاتجاه.",
    welcomeSectionTitle: "رسالة الترحيب",
    welcomeSectionHint: "اكتب رسالة ترحيب واضحة بكل لغة يختارها المشتري.",
    welcomePreviewNote: "معاينة المتجر تعرض البيانات المحفوظة فقط ولا تعكس التعديلات قبل الضغط على حفظ الإعدادات.",
    coverSectionTitle: "غلاف المتجر",
    coverRemoveHint: "إزالة الغلاف تفصله عن المتجر بعد الحفظ ولا تحذف الملف من التخزين تلقائيًا.",
    coverRetryAction: "إعادة المحاولة بنفس الطلب",
    coverOfflineHint: "لا يمكن رفع صورة جديدة أثناء عدم الاتصال. تظل تعديلاتك الأخرى محفوظة كمسودة.",
    coverLimitsHint: "الصيغ المدعومة لغلاف المتجر: JPEG أو PNG أو WebP · بحد أقصى 2 ميجابايت. (حدود الأبعاد 8192px / 24 MP تُطبّق على صور المنتجات فقط.)",
    coverRemoveAction: "إزالة الغلاف",
    coverUploadFailedTitle: "تعذّر رفع الغلاف",
    coverUploadUncertainTitle: "لم يتأكد رفع الصورة",
    coverUploadUncertainBody: "قد تكون الصورة قد رُفعت بالفعل أو لم يصل الطلب إلى الخادم. إعادة المحاولة ترسل الطلب نفسه بنفس مفتاح العملية وليست مجرد قراءة.",
    coverUploadedPendingSave: "تم رفع الصورة. احفظ الإعدادات لتطبيق الغلاف الجديد.",
    coverSavedAttached: "صورة الغلاف محفوظة ومرتبطة بهذا المتجر.",
    coverRemovalPendingSave: "ستُزال صورة الغلاف من المتجر بعد حفظ الإعدادات. إزالتها لا تحذف الملف تلقائيًا.",
    coverDetachedSuccess: "تم فصل صورة الغلاف عن المتجر بنجاح (دون حذف الملف من التخزين).",
    coverMemoryRecoveryNote: "تُحفظ محاولة الرفع الفاشلة أو غير المؤكدة في الذاكرة فقط ولا تستمر بعد إعادة تحميل الصفحة أو مغادرتها.",
    languageSectionTitle: "لغة محتوى المتجر والعملة",
    languageAppSeparateNote: "تغيير لغة المتجر لا يغيّر لغة لوحة التاجر ولا يكتب فوق نصوصك العربية أو الإنجليزية.",
    smartSectionTitle: "نمط تجربة المتجر على تيليجرام",
    smartPrefLabel: "التفضيل المحفوظ",
    smartDraftLabel: "الاختيار غير المحفوظ",
    smartActualLabel: "الحالة التشغيلية الحالية",
    smartDraftEffectLabel: "الأثر المتوقع بعد الحفظ",
    smartModeClassic: "كلاسيكي",
    smartModeSmart: "ذكي",
    smartBadgeClassic: "العرض الكلاسيكي",
    smartBadgeEligible: "مؤهّل للعرض الذكي",
    smartBadgeRichOnly: "عرض غني فقط",
    smartBadgeWidgetOnly: "أداة كمية فقط",
    smartBadgeUnverified: "غير مؤكد",
    smartReasonClassicActive: "المتجر محفوظ على العرض الكلاسيكي حاليًا.",
    smartReasonNoBot: "اربط بوت المتجر أولًا لتقييم أهلية العرض الذكي؛ سيبقى العرض الكلاسيكي نشطًا.",
    smartReasonNotInPilot: "هذا البوت غير مدرج ضمن تجربة العرض الذكي؛ سيعمل المتجر بالعرض الكلاسيكي تلقائيًا.",
    smartReasonRecoveryNotReady: "أوامر استعادة العرض الكلاسيكي غير جاهزة بعد لهذا البوت؛ لن يُفعّل العرض الذكي قبل جاهزيتها. صفحة الإعدادات لا تتصل بتيليجرام.",
    smartReasonFlagsOff: "مزايا العرض الذكي غير مفعّلة حاليًا في هذه البيئة؛ سيعمل المتجر بالعرض الكلاسيكي تلقائيًا.",
    smartReasonRichOnly: "واجهة العرض الغني مؤهلة، بينما أداة الكمية الذكية غير مفعلة حاليًا.",
    smartReasonWidgetOnly: "أداة الكمية الذكية مؤهلة، بينما واجهة العرض الغني غير مفعلة حاليًا.",
    smartReasonBothEligible: "البوت مدرج في التجربة وأوامر الاستعادة جاهزة وكلتا ميزتي العرض الذكي مفعّلتان.",
    smartReasonUnverified: "تفضيل Smart محفوظ — الجاهزية التشغيلية غير مؤكدة حاليًا من بيانات الخادم المتاحة.",
    smartDraftEffectClassic: "بعد الحفظ سيتحوّل المتجر إلى العرض الكلاسيكي للجميع.",
    smartDraftEffectEligible: "بعد الحفظ سيصبح المتجر مؤهلًا للعرض الذكي (الغني وأداة الكمية).",
    smartDraftEffectRichOnly: "بعد الحفظ سيصبح العرض الغني فقط مؤهلًا؛ وتبقى أداة الكمية كلاسيكية.",
    smartDraftEffectWidgetOnly: "بعد الحفظ ستصبح أداة الكمية الذكية فقط مؤهلة؛ ويبقى العرض غني غير مفعل.",
    smartDraftEffectFallback: "حتى بعد حفظ «ذكي»، سيستمر العرض الكلاسيكي تلقائيًا لعدم تحقق شروط الأهلية الحالية.",
    smartDraftEffectUnverified: "بعد الحفظ سيُحفظ تفضيل Smart، لكن الجاهزية التشغيلية الفعلية غير مؤكدة حاليًا.",
    smartBuyerClassicNote: "اختيار المشتري للعرض الكلاسيكي أو استخدامه أوامر الاستعادة يعرض النسخة الكلاسيكية رغم أهلية المتجر. السلة وإتمام الطلب يستخدمان العرض الكلاسيكي دائمًا.",
    smartEligibleStatus: "مؤهّل للعرض الذكي (تجربة محدودة)",
    smartFallbackStatus: "سيظهر العرض الكلاسيكي (خارج التجربة أو الميزة غير مفعّلة)",
    smartClassicStatus: "العرض الكلاسيكي نشط",
    smartNoBotStatus: "اربط بوت المتجر أولًا لتقييم أهلية العرض الذكي",
    smartFallbackHint: "حتى عند حفظ «ذكي»، يعود المتجر تلقائيًا للعرض الكلاسيكي إذا لم يكن البوت مؤهلًا أو كانت أوامر الاستعادة غير جاهزة. السلة وإتمام الطلب يستخدمان العرض الكلاسيكي دائمًا.",
    orgSectionTitle: "تنظيم عناصر واجهة المتجر",
    orgRequiredNote: "«كل المنتجات» و«السلة» يبقيان ظاهرين دائمًا ولا يمكن إخفاؤهما. استخدم أزرار الأسهم للترتيب باللمس أو لوحة المفاتيح.",
    orgCategoryHint: "اختر ما إذا كانت الأقسام تُعرض داخل زر الأقسام أم مباشرة في الرئيسية.",
    textCustomizationBoundaryNote: "التخصيص المدعوم حاليًا يقتصر على رسائل الترحيب والمسميات العشرة المذكورة أدناه؛ لا يوجد محرر قوالب شامل لرسائل البوت أو HTML/CSS مخصص.",
    unsavedBanner: "لديك تعديلات غير محفوظة تبقى محفوظة أثناء التنقل داخل المتجر.",
    discardAction: "تجاهل التعديلات",
    resetAllSheetTitle: "استعادة جميع المسميات الافتراضية؟",
    resetAllSheetBody: "ستعود المسميات العشرة في المسودة المحلية إلى نصوص نكمل الافتراضية. لن يتغير المتجر الفعلي قبل الضغط على حفظ الإعدادات.",
    resetAllConfirmAction: "نعم، استعد الافتراضيات",
    resetAllCancelAction: "إلغاء",
    previewSavedBanner: "هذه معاينة للبيانات المحفوظة حاليًا فقط — ليست اختبارًا حيًا لتطبيق تيليجرام ولا إطلاقًا للمتجر.",
    previewNotTelegramNote: "لإظهار التعديلات غير المحفوظة هنا، احفظ إعدادات المتجر أولًا.",
    previewEditSettings: "تعديل إعدادات الواجهة",
    previewOrdersNote: "حالة التوفر تعكس المنتجات المنشورة والمخزون الحالي.",
    salesSectionTitle: "إعدادات عملية البيع",
    salesReadOnlyFulfillmentBadge: "للقراءة فقط هنا",
    salesReviewBadge: "مراجعة مطلوبة قبل التفعيل",
    salesActiveReservationsLabel: "حجوزات نشطة",
    salesReservedUnitsLabel: "وحدات محجوزة",
    salesBackToSettings: "العودة إلى الإعدادات",
    hubShareHint: "يظهر رابط المشاركة فقط عندما يكون المتجر نشطًا وبوت المتجر مربوطًا.",
  },
  en: {
    hubIdentityGroup: "Store identity",
    hubIdentityEdit: "Name, cover & customer support",
    hubIdentityEditSummary: "Arabic & English store name, cover image, buyer support phone, and content language.",
    hubSupportLink: "Store customer support",
    hubSupportSummary: "Phone number buyers use to reach your store (separate from Nokmel platform help).",
    hubLanguageLabel: "Default store language",
    hubCurrencyLabel: "Currency",
    hubHelpPlatformTitle: "Nokmel platform help for merchants",
    hubHelpSeparationNote: "Store customer support is for buyers only; Nokmel help here covers running your store on the platform.",
    hubHelpAccountNote: "To change dashboard language, appearance (Light / Dark / System), or sign out, open Account in the top bar.",
    hubHelpOpenAccount: "Open Account preferences from the top bar.",
    identitySectionTitle: "Store identity",
    identitySectionHint: "These names are shown to buyers according to the active storefront language.",
    identityAppLocaleNote: "Merchant dashboard language is completely separate from store content language.",
    supportSectionTitle: "Store customer support",
    supportSectionHint: "This phone number is for buyers contacting your store directly, not Nokmel platform support.",
    supportRequiredNote: "The support phone number is required and cannot be deleted under current store rules.",
    supportLegacyNote: "Legacy one-way “Ask Seller” alerts remain completely separate from two-way Customer Conversations.",
    welcomeSectionTitle: "Welcome greeting",
    welcomeSectionHint: "Write a clear greeting message for each buyer language.",
    welcomePreviewNote: "Store preview reads saved settings only and will not show edits until you click Save settings.",
    coverSectionTitle: "Store cover image",
    coverRemoveHint: "Removing the cover detaches it from your store after saving; it does not claim permanent storage deletion.",
    coverRetryAction: "Retry same upload request",
    coverOfflineHint: "Cannot upload a new image while offline. Your other changes stay preserved in this draft.",
    coverLimitsHint: "Supported for store cover: JPEG, PNG, or WebP · Max 2 MB. (8192px / 24 MP dimension limits apply to product images only.)",
    coverRemoveAction: "Remove cover",
    coverUploadFailedTitle: "Cover upload failed",
    coverUploadUncertainTitle: "Cover upload outcome uncertain",
    coverUploadUncertainBody: "The image may already have been uploaded or the request may not have reached the server. Retrying sends the same request with the same operation key (it is not a read-only check).",
    coverUploadedPendingSave: "Image uploaded. Save settings to apply the new cover.",
    coverSavedAttached: "Cover image is saved and attached to this store.",
    coverRemovalPendingSave: "Cover removal is pending save. Detaching it does not automatically delete the stored file.",
    coverDetachedSuccess: "Cover image detached from the store (stored file was not deleted).",
    coverMemoryRecoveryNote: "Failed or uncertain upload attempts stay in memory only and do not persist after reload or leaving this page.",
    languageSectionTitle: "Store content language & currency",
    languageAppSeparateNote: "Changing the store language never changes your dashboard language or overwrites Arabic/English content.",
    smartSectionTitle: "Telegram storefront experience mode",
    smartPrefLabel: "Saved preference",
    smartDraftLabel: "Unsaved selection",
    smartActualLabel: "Current operational status",
    smartDraftEffectLabel: "Expected effect after save",
    smartModeClassic: "Classic",
    smartModeSmart: "Smart",
    smartBadgeClassic: "Classic display",
    smartBadgeEligible: "Smart eligible",
    smartBadgeRichOnly: "Rich only",
    smartBadgeWidgetOnly: "Quantity widget only",
    smartBadgeUnverified: "Unverified",
    smartReasonClassicActive: "Store is currently saved on Classic display.",
    smartReasonNoBot: "Link a store bot first to evaluate Smart eligibility; Classic stays active.",
    smartReasonNotInPilot: "This bot is not in the Smart storefront pilot; the store automatically falls back to Classic.",
    smartReasonRecoveryNotReady: "Classic recovery commands are not registered for this bot yet; Smart stays on Classic until ready. Settings does not contact Telegram.",
    smartReasonFlagsOff: "Smart storefront feature flags are disabled in this environment; the store falls back to Classic.",
    smartReasonRichOnly: "Rich storefront display is eligible, while the Smart quantity widget is currently disabled.",
    smartReasonWidgetOnly: "Smart quantity widget is eligible, while the Rich storefront display is currently disabled.",
    smartReasonBothEligible: "Bot is in the pilot, Classic recovery commands are ready, and both Smart features are enabled.",
    smartReasonUnverified: "Smart preference saved — current operational readiness could not be confirmed from the server.",
    smartDraftEffectClassic: "After saving, the store will switch to Classic display for everyone.",
    smartDraftEffectEligible: "After saving, the store will be eligible for Smart display (Rich + Quantity widget).",
    smartDraftEffectRichOnly: "After saving, only Rich display will be eligible; the quantity widget stays Classic.",
    smartDraftEffectWidgetOnly: "After saving, only the Smart quantity widget will be eligible; Rich display stays off.",
    smartDraftEffectFallback: "Even after saving Smart, Classic will still be shown because current eligibility requirements are not met.",
    smartDraftEffectUnverified: "After saving, Smart preference will be stored, though operational readiness is currently unverified.",
    smartBuyerClassicNote: "A buyer choosing Classic or using recovery commands still sees Classic even when the store is eligible. Cart and checkout always use Classic.",
    smartEligibleStatus: "Eligible for Smart display (pilot)",
    smartFallbackStatus: "Falls back to Classic (not in pilot or feature flag off)",
    smartClassicStatus: "Classic display active",
    smartNoBotStatus: "Link a store bot first to evaluate Smart eligibility",
    smartFallbackHint: "Even when Smart is saved, buyers automatically see Classic if the bot is not eligible or recovery commands are not ready. Cart and checkout always use Classic.",
    orgSectionTitle: "Storefront menu organization",
    orgRequiredNote: "“All products” and “Cart” stay visible and cannot be hidden. Use the arrow buttons for touch and keyboard reordering.",
    orgCategoryHint: "Choose whether categories are grouped under the Categories button or listed on home.",
    textCustomizationBoundaryNote: "Supported customization is limited to greetings and the 10 labels below; there is no arbitrary bot message template or HTML/CSS editor.",
    unsavedBanner: "You have unsaved changes preserved while browsing this store.",
    discardAction: "Discard changes",
    resetAllSheetTitle: "Reset all labels to defaults?",
    resetAllSheetBody: "All 10 label overrides in this local draft will revert to Nokmel defaults. Nothing changes in the store until you save settings.",
    resetAllConfirmAction: "Yes, reset to defaults",
    resetAllCancelAction: "Cancel",
    previewSavedBanner: "This preview reflects saved settings only — it is not a live Telegram test and does not launch the store.",
    previewNotTelegramNote: "Save your storefront settings first for changes to appear in this preview.",
    previewEditSettings: "Edit storefront settings",
    previewOrdersNote: "Availability reflects published products and current inventory.",
    salesSectionTitle: "Sales process settings",
    salesReadOnlyFulfillmentBadge: "Read-only here",
    salesReviewBadge: "Review required before enabling",
    salesActiveReservationsLabel: "Active reservations",
    salesReservedUnitsLabel: "Reserved units",
    salesBackToSettings: "Back to settings",
    hubShareHint: "The share link appears only when the store is active and a store bot is linked.",
  },
};
