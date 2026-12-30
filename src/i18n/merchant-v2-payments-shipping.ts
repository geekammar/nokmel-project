import type { Locale } from "./locale";

export type MerchantV2PaymentsShippingCopy = {
  // Status labels separating Saved vs Eligibility vs Draft
  savedStateLabel: string;
  eligibilityLabel: string;
  draftStateLabel: string;
  unsavedChanges: string;
  discardChanges: string;
  enabledBadge: string;
  disabledBadge: string;
  readyBadge: string;
  incompleteBadge: string;
  eligibleBadge: string;
  ineligiblePickupBadge: string;
  readOnlyBadge: string;
  checkoutBlockedBadge: string;
  draftModifiedBadge: string;

  // M55 — Payments & COD
  codPickupIneligibleTitle: string;
  codPickupIneligibleBody: string;
  codWalletIncompleteOnlyWarning: string;
  codDraftPauseWarning: string;
  codNoSettlementNote: string;
  codDraftEnableNote: string;
  codDraftDisableNote: string;
  codManageShippingLink: string;

  // M56 — Manual Wallet
  walletEditAction: string;
  walletReadinessNote: string;
  walletPickupImpactDisabled: string;
  walletPickupImpactIncomplete: string;
  walletManualVerifyNote: string;
  walletRevisionNote: string;
  walletStatusReady: string;
  walletStatusIncomplete: string;
  walletStatusDisabled: string;
  walletDraftUnsavedNote: string;
  walletFieldsHint: string;

  // M72 — Shared Checkout Blocked State
  checkoutBlockedTitle: string;
  checkoutBlockedNoPayment: string;
  checkoutBlockedPickupDisabled: string;
  checkoutBlockedPickupIncomplete: string;
  checkoutBlockedShippingUnavailable: string;
  checkoutBlockedCombinedNote: string;
  checkoutBlockedFixPayments: string;
  checkoutBlockedFixShipping: string;

  // M57 — Fulfillment
  fulfillmentSavedLabel: string;
  fulfillmentProposedLabel: string;
  fulfillmentDeliveryLabel: string;
  fulfillmentPickupLabel: string;
  fulfillmentSwitchNoticeToPickup: string;
  fulfillmentSwitchNoticeToDelivery: string;
  fulfillmentPreservedNote: string;
  fulfillmentOrdersSnapshotNote: string;

  // M58 — Delivery Pricing
  pricingSavedLabel: string;
  pricingUnconfiguredBadge: string;
  pricingUnconfiguredBody: string;
  pricingFreeBadge: string;
  pricingFixedBadge: string;
  pricingAreaBadge: string;
  pricingAddressStillRequired: string;
  pricingMinorUnitsHint: string;
  pricingInvalidPointerWarning: string;
  pricingFlagOffNote: string;
  pricingDraftEffectFree: string;
  pricingDraftEffectFixed: string;
  pricingDraftEffectArea: string;

  // M59 / M60 — Shipping Zones
  zoneDefaultBadge: string;
  zoneDefaultDisabledBadge: string;
  zoneSuggestedBadge: string;
  zoneDraftSelectedBadge: string;
  zoneDraftChangeBadge: string;
  zoneReleasePendingNotice: string;
  zoneRecoveryDetectedNotice: string;
  zoneRecoveryStorageNotice: string;
  zoneConflictBadge: string;
  zoneEnabledBadge: string;
  zoneDisabledBadge: string;
  zoneNoDeleteNote: string;
  zoneIndependenceNote: string;
  zoneDraftSafeNote: string;
  zoneCreateTitle: string;
  zoneFeeZeroAllowed: string;
  zoneConflictActionHint: string;
  zoneEditSummaryHint: string;
  zoneFeeLabelHint: string;

  // M61 — Other Area
  otherAreaInquiryBadge: string;
  otherAreaFreeBadge: string;
  otherAreaFixedBadge: string;
  otherAreaInquiryWarning: string;
  otherAreaConversationsReady: string;
  otherAreaConversationsUnavailable: string;

  // M62 — Pickup
  pickupNoDeliveryFieldsNote: string;
  pickupWalletReadyBadge: string;
  pickupWalletBlockedBadge: string;
  pickupCustomerPrivacyNote: string;
  pickupRecoverySafetyNote: string;

  // Offline / Store scope
  offlineNotice: string;
  storeScopeNote: string;
};

const ar: MerchantV2PaymentsShippingCopy = {
  savedStateLabel: "الحالة المحفوظة",
  eligibilityLabel: "الأهلية الحالية",
  draftStateLabel: "المسودة الحالية",
  unsavedChanges: "تعديلات غير محفوظة تبقى هنا أثناء تنقلك داخل المتجر.",
  discardChanges: "تجاهل التعديلات",
  enabledBadge: "مفعّل",
  disabledBadge: "معطّل",
  readyBadge: "جاهز للطلبات",
  incompleteBadge: "بيانات غير مكتملة",
  eligibleBadge: "متاح عند الطلب",
  ineligiblePickupBadge: "غير متاح للاستلام",
  readOnlyBadge: "للقراءة فقط",
  checkoutBlockedBadge: "إتمام الطلب متوقف",
  draftModifiedBadge: "غير محفوظ",

  codPickupIneligibleTitle: "الدفع عند الاستلام محفوظ لكنه غير مؤهل للاستلام من المتجر",
  codPickupIneligibleBody:
    "طريقة التسليم الحالية هي «الاستلام من المتجر». يقبل الاستلام المحفظة اليدوية الجاهزة فقط. يظل تفضيل الدفع عند الاستلام محفوظًا دون مسح عند العودة للتوصيل لاحقًا.",
  codWalletIncompleteOnlyWarning:
    "المحفظة اليدوية مفعّلة حاليًا لكن بيانات المستلم غير مكتملة. في التوصيل تبقى المحفظة ضمن الطرق المفعّلة في السياسة الحالية، لكن يُنصح بإكمال اسم ورقم المستلم قبل إيقاف الدفع عند الاستلام.",
  codDraftPauseWarning:
    "في المسودة: عند حفظ إيقاف الدفع عند الاستلام بينما المحفظة اليدوية معطّلة، لن تبقى أي طريقة دفع متاحة وسيتوقف إتمام الطلب (يبقى التصفح والسلة متاحين).",
  codNoSettlementNote:
    "إعدادات الدفع تضبط الأهلية فقط؛ لا توجد عمليات تحصيل أو استرداد أو رسوم بطاقات من هذه الصفحة.",
  codDraftEnableNote: "بعد الحفظ سيصبح الدفع عند الاستلام متاحًا لطلبات التوصيل الجديدة.",
  codDraftDisableNote: "بعد الحفظ سيتوقف الدفع عند الاستلام لطلبات التوصيل الجديدة.",
  codManageShippingLink: "إدارة طريقة التسليم",

  walletEditAction: "تعديل المحفظة اليدوية",
  walletReadinessNote:
    "تُحسب الجاهزية من الخادم بناءً على التفعيل واكتمال اسم ورقم مستلم التحويل معًا، لا من التفعيل وحده.",
  walletPickupImpactDisabled:
    "تعطيل المحفظة اليدوية أثناء تفعيل «الاستلام من المتجر» يوقف إتمام طلبات الاستلام الجديدة فور الحفظ.",
  walletPickupImpactIncomplete:
    "المحفظة مفعّلة لكن بيانات المستلم غير مكتملة؛ لن تقبل طلبات الاستلام حتى اكتمال الاسم والرقم وحفظهما.",
  walletManualVerifyNote:
    "يراجع التاجر إثبات التحويل يدويًا من صفحة الطلبات قبل اعتماد الدفع. لا تتم مدفوعات تلقائية من الإعدادات.",
  walletRevisionNote:
    "تُحفظ إعدادات المحفظة برقم مراجعة مستقل عن إعدادات الدفع عند الاستلام والشحن حتى لا تطغى لوحة على أخرى.",
  walletStatusReady: "المحفظة مفعّلة وجاهزة لاستقبال طلبات التحويل.",
  walletStatusIncomplete: "المحفظة مفعّلة لكنها غير جاهزة لعدم اكتمال اسم أو رقم المستلم.",
  walletStatusDisabled: "المحفظة اليدوية معطّلة حاليًا للطلبات الجديدة.",
  walletDraftUnsavedNote: "التغييرات أدناه في المسودة المحلية فقط ولم تُحفظ بعد.",
  walletFieldsHint: "أكمل بيانات المستلم والمهلة بدقة؛ تظهر للمشتري بعد إنشاء الطلب.",

  checkoutBlockedTitle: "إتمام الطلب متوقف وفق سياسة المتجر الحالية",
  checkoutBlockedNoPayment:
    "لا توجد طريقة دفع متاحة حاليًا عند إتمام الطلب. فعّل الدفع عند الاستلام أو أكمل إعداد المحفظة اليدوية لاستئناف إتمام الطلبات.",
  checkoutBlockedPickupDisabled:
    "طريقة التسليم الحالية هي «الاستلام من المتجر»، لكن المحفظة اليدوية معطّلة. الاستلام يتطلب محفظة يدوية مفعّلة وجاهزة.",
  checkoutBlockedPickupIncomplete:
    "طريقة التسليم الحالية هي «الاستلام من المتجر»، لكن بيانات المحفظة اليدوية غير مكتملة. أكمل اسم ورقم المستلم ثم احفظ.",
  checkoutBlockedShippingUnavailable:
    "تعذّر تحديد تسعير التوصيل الحالي (المؤشر غير صالح أو المجموعة الافتراضية معطّلة). اختر طريقة تسعير صالحة واحفظها لاستعادة التوصيل.",
  checkoutBlockedCombinedNote:
    "يمكن للمشتري الاستمرار في التصفح وحفظ السلة، لكن إنشاء طلب جديد يتوقف حتى معالجة السبب أعلاه.",
  checkoutBlockedFixPayments: "فتح إعدادات الدفع",
  checkoutBlockedFixShipping: "فتح إعدادات الشحن والتسليم",

  fulfillmentSavedLabel: "الطريقة المحفوظة",
  fulfillmentProposedLabel: "الاختيار المقترح (غير محفوظ)",
  fulfillmentDeliveryLabel: "التوصيل",
  fulfillmentPickupLabel: "الاستلام من المتجر",
  fulfillmentSwitchNoticeToPickup:
    "بعد الحفظ سيعمل المتجر بـ«الاستلام من المتجر» فقط دون عنوان أو رسوم توصيل. تبقى مناطق وأسعار التوصيل محفوظة كما هي.",
  fulfillmentSwitchNoticeToDelivery:
    "بعد الحفظ سيعمل المتجر بـ«التوصيل» فقط. تبقى تعليمات الاستلام ومتطلبات العميل محفوظة كما هي.",
  fulfillmentPreservedNote: "لكل متجر طريقة تسليم واحدة فقط في الوقت نفسه (توصيل أو استلام).",
  fulfillmentOrdersSnapshotNote:
    "تغيير الإعداد ينطبق على الطلبات الجديدة فقط؛ تحتفظ الطلبات السابقة بلقطتها المحفوظة.",

  pricingSavedLabel: "التسعير المحفوظ",
  pricingUnconfiguredBadge: "غير مهيأ / غير صالح",
  pricingUnconfiguredBody:
    "حالة التسعير غير مهيأة أو أن المجموعة المرجعية غير متاحة؛ لا يُعد هذا شحنًا مجانيًا. اختر طريقة تسعير واضحة واحفظها.",
  pricingFreeBadge: "شحن مجاني (0)",
  pricingFixedBadge: "رسوم ثابتة",
  pricingAreaBadge: "حسب المنطقة",
  pricingAddressStillRequired:
    "في الشحن المجاني أو الثابت لا يختار المشتري منطقة لحساب الرسوم، لكن عنوان التوصيل وهاتف التواصل يبقيان مطلوبين.",
  pricingMinorUnitsHint: "يدعم الأرقام العربية والإنجليزية والكسور الصحيحة بالجنيه المصري (مثل ١٢٫٥٠ أو 12.50).",
  pricingInvalidPointerWarning:
    "المجموعة الافتراضية المحفوظة غير متاحة أو معطّلة حاليًا؛ اختر مجموعة مفعّلة أو «بدون اقتراح» ثم احفظ.",
  pricingFlagOffNote:
    "اقتراح المجموعة الاختياري غير مفعّل في هذه البيئة؛ يُحافظ على السلوك الحالي للمجموعة الافتراضية.",
  pricingDraftEffectFree: "المسودة: شحن مجاني بقيمة 0 جنيه لكل عناوين التوصيل بعد الحفظ.",
  pricingDraftEffectFixed: "المسودة: رسوم شحن ثابتة واحدة لكل عناوين التوصيل بعد الحفظ.",
  pricingDraftEffectArea: "المسودة: تسعير حسب مجموعات المناطق وسياسة «منطقة أخرى» بعد الحفظ.",

  zoneDefaultBadge: "المجموعة الافتراضية",
  zoneDefaultDisabledBadge: "افتراضية معطّلة — تحتاج مراجعة",
  zoneSuggestedBadge: "مجموعة مقترحة (افتراضية)",
  zoneDraftSelectedBadge: "مختارة — غير محفوظة",
  zoneDraftChangeBadge: "تغيير غير محفوظ",
  zoneReleasePendingNotice:
    "في المسودة: عند الحفظ سيتم فك ربط المجموعة الافتراضية المحفوظة ليختار المشتري منطقته.",
  zoneRecoveryDetectedNotice:
    "توجد محاولة إضافة مجموعة شحن غير مؤكدة لهذا المتجر في هذه الجلسة. اضغط «إضافة مجموعة شحن» للتحقق من حالتها دون إرسال طلب جديد تلقائيًا.",
  zoneRecoveryStorageNotice:
    "تعذّر التحقق من علامة استرداد إنشاء المجموعة في تخزين الجلسة.",
  zoneConflictBadge: "تعارض وجهات",
  zoneEnabledBadge: "مفعّلة",
  zoneDisabledBadge: "معطّلة",
  zoneNoDeleteNote:
    "لا يُدعم حذف أو أرشفة مجموعات الشحن؛ يمكنك تعطيل أي مجموعة لإيقاف ظهورها للمشترين الجدد.",
  zoneIndependenceNote:
    "تبقى كل مجموعة مستقلة تمامًا حتى لو تساوت رسومها مع مجموعة أخرى.",
  zoneDraftSafeNote:
    "إنشاء أو تعديل أي مجموعة يُحفظ بشكل مستقل ولا يمس مسودة تسعير الشحن أعلاه.",
  zoneCreateTitle: "إضافة مجموعة شحن",
  zoneFeeZeroAllowed: "تُقبل قيمة 0 جنيه للمجموعة المجانية، والأرقام العربية أو الإنجليزية.",
  zoneConflictActionHint: "عدّل الوجهات المتداخلة أو عطّل إحدى المجموعتين لحل التعارض.",
  zoneEditSummaryHint: "اضغط على اسم المجموعة للتعديل",
  zoneFeeLabelHint: "بالجنيه المصري (مثل 20.00 أو ٢٠٫٠٠)",

  otherAreaInquiryBadge: "استفسار عن التوفر",
  otherAreaFreeBadge: "شحن مجاني",
  otherAreaFixedBadge: "رسوم ثابتة",
  otherAreaInquiryWarning:
    "اختيار «اسأل عن توفر التوصيل» لا يعني رسومًا صفرية ولا ينشئ عرض سعر أو طلبًا قابلًا للدفع أو حجز مخزون.",
  otherAreaConversationsReady: "المحادثات مفعّلة لهذا المتجر لاستقبال استفسارات التوفر.",
  otherAreaConversationsUnavailable:
    "المحادثات غير مفعّلة حاليًا لهذا المتجر؛ سيرى المشتري رسالة تطلب التواصل مع المتجر مباشرة.",

  pickupNoDeliveryFieldsNote:
    "وضع الاستلام لا يعرض عنوان توصيل أو منطقة أو رسوم شحن، ولا يتيح الدفع عند الاستلام.",
  pickupWalletReadyBadge: "المحفظة جاهزة",
  pickupWalletBlockedBadge: "المحفظة غير جاهزة",
  pickupCustomerPrivacyNote:
    "اضبط الاسم وهاتف التواصل بشكل مستقل؛ الحقول المخفية لا تُحفظ داخل الطلب.",
  pickupRecoverySafetyNote:
    "إذا كانت هناك محاولة حفظ غير مؤكدة، يظل بإمكانك التحقق من حالتها حتى لو تغيّرت جاهزية المحفظة.",

  offlineNotice: "أنت غير متصل بالإنترنت حاليًا. تتوقف عمليات الحفظ حتى عودة الاتصال مع بقاء مدخلاتك.",
  storeScopeNote: "تُحفظ التغييرات لهذا المتجر فقط.",
};

const en: MerchantV2PaymentsShippingCopy = {
  savedStateLabel: "Saved state",
  eligibilityLabel: "Current eligibility",
  draftStateLabel: "Current draft",
  unsavedChanges: "Unsaved changes stay here while you browse this store.",
  discardChanges: "Discard changes",
  enabledBadge: "Enabled",
  disabledBadge: "Disabled",
  readyBadge: "Ready for orders",
  incompleteBadge: "Incomplete details",
  eligibleBadge: "Available at checkout",
  ineligiblePickupBadge: "Ineligible for pickup",
  readOnlyBadge: "Read-only",
  checkoutBlockedBadge: "Checkout paused",
  draftModifiedBadge: "Unsaved",

  codPickupIneligibleTitle: "Cash on delivery is saved, but ineligible for store pickup",
  codPickupIneligibleBody:
    "Your current fulfillment method is Store pickup. Pickup accepts a ready manual wallet only. Your saved COD preference is preserved when switching back to delivery.",
  codWalletIncompleteOnlyWarning:
    "The manual wallet is enabled, but recipient details are incomplete. In delivery, the enabled wallet remains listed under the current policy — complete recipient name and phone before relying on wallet-only orders.",
  codDraftPauseWarning:
    "Draft impact: saving COD off while the manual wallet is disabled leaves no available payment methods and pauses checkout (browsing and carts remain available).",
  codNoSettlementNote:
    "Payment settings control availability only — no collections, refunds, cards, or payout fees run from this page.",
  codDraftEnableNote: "After saving, cash on delivery will be available for new delivery orders.",
  codDraftDisableNote: "After saving, cash on delivery will stop for new delivery orders.",
  codManageShippingLink: "Manage fulfillment method",

  walletEditAction: "Edit manual wallet",
  walletReadinessNote:
    "Readiness is computed on the server from both enabled status and completed recipient name/phone — not from enabled alone.",
  walletPickupImpactDisabled:
    "Disabling the manual wallet while Store pickup is active pauses new pickup checkout immediately after saving.",
  walletPickupImpactIncomplete:
    "The wallet is enabled but recipient details are incomplete; pickup orders stay blocked until name and phone are saved.",
  walletManualVerifyNote:
    "Transfer proofs are verified manually in Orders before confirming payment. No automatic payments happen in Settings.",
  walletRevisionNote:
    "Wallet settings save with their own revision separate from COD and shipping so panels never overwrite each other.",
  walletStatusReady: "Manual wallet is enabled and ready for transfer orders.",
  walletStatusIncomplete: "Manual wallet is enabled, but not ready until recipient name and phone are complete.",
  walletStatusDisabled: "Manual wallet is currently disabled for new orders.",
  walletDraftUnsavedNote: "Changes below are in your local draft only and not saved yet.",
  walletFieldsHint: "Verify recipient details and deadline carefully; buyers see them after creating a transfer order.",

  checkoutBlockedTitle: "Checkout is paused under the current store policy",
  checkoutBlockedNoPayment:
    "No payment method is currently available at checkout. Enable cash on delivery or complete the manual wallet to resume checkout.",
  checkoutBlockedPickupDisabled:
    "Store pickup is active, but the manual wallet is disabled. Pickup requires an enabled, ready manual wallet.",
  checkoutBlockedPickupIncomplete:
    "Store pickup is active, but manual wallet recipient details are incomplete. Complete recipient name and phone and save.",
  checkoutBlockedShippingUnavailable:
    "Delivery pricing cannot be resolved (invalid pointer or disabled default group). Choose and save a valid pricing option to restore delivery.",
  checkoutBlockedCombinedNote:
    "Buyers can still browse and keep a cart, while creating new orders pauses until the issue above is resolved.",
  checkoutBlockedFixPayments: "Open payment settings",
  checkoutBlockedFixShipping: "Open shipping & fulfillment",

  fulfillmentSavedLabel: "Saved method",
  fulfillmentProposedLabel: "Proposed selection (unsaved)",
  fulfillmentDeliveryLabel: "Delivery",
  fulfillmentPickupLabel: "Store pickup",
  fulfillmentSwitchNoticeToPickup:
    "After saving, the store will run Store pickup only with no delivery address or shipping fees. Saved delivery zones and prices remain preserved.",
  fulfillmentSwitchNoticeToDelivery:
    "After saving, the store will run Delivery only. Pickup instructions and customer field settings remain preserved.",
  fulfillmentPreservedNote: "Each store supports one active fulfillment method at a time (Delivery OR Pickup).",
  fulfillmentOrdersSnapshotNote:
    "Changes apply to new orders only; existing orders keep their saved snapshot.",

  pricingSavedLabel: "Saved pricing",
  pricingUnconfiguredBadge: "Unconfigured / invalid",
  pricingUnconfiguredBody:
    "Delivery pricing is unconfigured or its referenced group is unavailable; this is NOT free shipping. Choose and save a pricing option.",
  pricingFreeBadge: "Free shipping (0)",
  pricingFixedBadge: "Fixed fee",
  pricingAreaBadge: "By area",
  pricingAddressStillRequired:
    "With free or fixed shipping buyers skip area selection for fee calculation, but delivery address and contact phone remain required.",
  pricingMinorUnitsHint: "Supports Arabic and English digits with exact EGP minor units (for example 12.50 or ١٢٫٥٠).",
  pricingInvalidPointerWarning:
    "The saved default group is unavailable or disabled; select an active group or No suggestion, then save.",
  pricingFlagOffNote:
    "Optional default group suggestions are disabled in this environment; legacy default group behavior is preserved.",
  pricingDraftEffectFree: "Draft: explicit 0 EGP shipping for all delivery addresses after saving.",
  pricingDraftEffectFixed: "Draft: one fixed fee for all delivery addresses after saving.",
  pricingDraftEffectArea: "Draft: area-based shipping groups and Other-area policy after saving.",

  zoneDefaultBadge: "Default group",
  zoneDefaultDisabledBadge: "Default disabled — review",
  zoneSuggestedBadge: "Suggested default",
  zoneDraftSelectedBadge: "Selected — unsaved",
  zoneDraftChangeBadge: "Removal pending save",
  zoneReleasePendingNotice:
    "Draft impact: after saving, the saved default group will be released so buyers choose their own area.",
  zoneRecoveryDetectedNotice:
    "An unconfirmed shipping group creation attempt exists for this store in this session. Tap “Add a shipping group” to check its status without sending a new request automatically.",
  zoneRecoveryStorageNotice:
    "Could not verify the shipping group creation recovery marker in session storage.",
  zoneConflictBadge: "Destination conflict",
  zoneEnabledBadge: "Enabled",
  zoneDisabledBadge: "Disabled",
  zoneNoDeleteNote:
    "Deleting or archiving shipping groups is not supported; disable a group to hide it from new buyers.",
  zoneIndependenceNote:
    "Every group stays independent even when two groups share the exact same fee.",
  zoneDraftSafeNote:
    "Creating or editing a group saves independently and never discards your shipping pricing draft above.",
  zoneCreateTitle: "Add shipping group",
  zoneFeeZeroAllowed: "0 EGP is allowed for a free group; Arabic and English digits are supported.",
  zoneConflictActionHint: "Edit the overlapping destinations or disable one of the groups to resolve the conflict.",
  zoneEditSummaryHint: "Tap the group name to edit",
  zoneFeeLabelHint: "In EGP (for example 20.00 or ٢٠٫٠٠)",

  otherAreaInquiryBadge: "Ask about availability",
  otherAreaFreeBadge: "Free shipping",
  otherAreaFixedBadge: "Fixed fee",
  otherAreaInquiryWarning:
    "Selecting “Ask about availability” is NOT zero fee — it does not create a payable quote, order, or stock reservation.",
  otherAreaConversationsReady: "Conversations are enabled for this store to receive availability inquiries.",
  otherAreaConversationsUnavailable:
    "Conversations are currently disabled for this store; buyers will see a message asking them to contact the store directly.",

  pickupNoDeliveryFieldsNote:
    "Pickup hides delivery address, zone, and shipping fees, and never offers cash on delivery.",
  pickupWalletReadyBadge: "Wallet ready",
  pickupWalletBlockedBadge: "Wallet not ready",
  pickupCustomerPrivacyNote:
    "Configure name and contact phone independently; hidden fields are not copied into orders.",
  pickupRecoverySafetyNote:
    "If a save outcome is unconfirmed, you can still verify that exact attempt even if wallet readiness changes.",

  offlineNotice: "You are offline right now. Saving is paused until connection returns, and your inputs are preserved.",
  storeScopeNote: "Changes are saved for this store only.",
};

export const merchantV2PaymentsShippingCopy: Record<Locale, MerchantV2PaymentsShippingCopy> = {
  ar,
  en,
};
