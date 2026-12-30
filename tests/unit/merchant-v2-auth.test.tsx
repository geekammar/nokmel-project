import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { identityCopy } from "@/i18n/identity";
import { merchantV2AuthCopy } from "@/i18n/merchant-v2-auth";
import {
  AcceptInviteFormV2,
  AuthShellV2,
  LoginFormV2,
  StoreChooserV2,
  classifyInviteAcceptError,
  classifyInviteLookupError,
  parseInviteFragment,
  resolveStoreDisplayName,
} from "@/ui/merchant-v2/auth";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: () => {}, push: () => {}, replace: () => {}, back: () => {} }),
  usePathname: () => "/ar/login",
}));

describe("Merchant V2 auth helpers", () => {
  test("parseInviteFragment accepts only exact 43-char base64url tokens", () => {
    const valid = "A".repeat(43);
    expect(parseInviteFragment(`#${valid}`)).toBe(valid);
    expect(parseInviteFragment(valid)).toBe(valid);
    expect(parseInviteFragment("")).toBe("");
    expect(parseInviteFragment("#")).toBe("");
    expect(parseInviteFragment(`#${"A".repeat(42)}`)).toBe("");
    expect(parseInviteFragment(`#${"A".repeat(44)}`)).toBe("");
    expect(parseInviteFragment("#invalid token with spaces")).toBe("");
    expect(parseInviteFragment("#token?query=1")).toBe("");
  });

  test("classifyInviteLookupError collapses token states to generic invalid message", () => {
    expect(classifyInviteLookupError("invitation_invalid")).toBe("invalid_generic");
    expect(classifyInviteLookupError("invitation_expired")).toBe("invalid_generic");
    expect(classifyInviteLookupError("invitation_revoked")).toBe("invalid_generic");
    expect(classifyInviteLookupError("invitation_used")).toBe("invalid_generic");
    expect(classifyInviteLookupError("rate_limited")).toBe("rate_limited");
    expect(classifyInviteLookupError("csrf_rejected")).toBe("csrf");
    expect(classifyInviteLookupError("origin_rejected")).toBe("csrf");
    expect(classifyInviteLookupError("network")).toBe("network");
    expect(classifyInviteLookupError("internal")).toBe("network");
  });

  test("classifyInviteAcceptError distinguishes M05 conflict, uncertain outcome, terminal invalid, and definite errors", () => {
    expect(classifyInviteAcceptError("conflict", true)).toBe("conflict_link_only");
    expect(classifyInviteAcceptError("conflict", false)).toBe("definite");
    expect(classifyInviteAcceptError("network", true)).toBe("uncertain");
    expect(classifyInviteAcceptError("internal", false)).toBe("uncertain");
    expect(classifyInviteAcceptError("invitation_used", true)).toBe("terminal_invalid");
    expect(classifyInviteAcceptError("invitation_expired", false)).toBe("terminal_invalid");
    expect(classifyInviteAcceptError("invitation_revoked", false)).toBe("terminal_invalid");
    expect(classifyInviteAcceptError("invitation_invalid", false)).toBe("terminal_invalid");
    expect(classifyInviteAcceptError("invitation_proof_invalid", false)).toBe("definite");
    expect(classifyInviteAcceptError("invalid_input", true)).toBe("definite");
    expect(classifyInviteAcceptError("starter_store_limit", false)).toBe("definite");
  });

  test("resolveStoreDisplayName prefers locale name with fallback", () => {
    const store = { name: "Fallback Store", nameAr: "متجر عربي", nameEn: "English Store" };
    expect(resolveStoreDisplayName(store, "ar")).toBe("متجر عربي");
    expect(resolveStoreDisplayName(store, "en")).toBe("English Store");
    expect(resolveStoreDisplayName({ name: "Only Name", nameAr: "", nameEn: "" }, "ar")).toBe("Only Name");
    expect(resolveStoreDisplayName({ name: "Only Name", nameAr: "", nameEn: "" }, "en")).toBe("Only Name");
  });

  test("07A-R1 i18n separates pre-send offline from uncertain offline and uses distinct password toggle labels", () => {
    for (const locale of ["ar", "en"] as const) {
      const inv = merchantV2AuthCopy[locale].invite;
      expect(inv.passwordShow).not.toBe(inv.confirmShow);
      expect(inv.passwordHide).not.toBe(inv.confirmHide);
      expect(inv.offlineNotice).not.toBe(inv.uncertainOfflineNotice);
      expect(inv.uncertainOfflineNotice.toLowerCase()).not.toContain("was not sent");
      expect(inv.uncertainOfflineNotice).not.toContain("لم يُرسل الطلب");
      expect(inv.uncertainOfflineReason.length).toBeGreaterThan(10);
      expect(inv.uncertainReconnectedNotice.length).toBeGreaterThan(10);
    }
  });
});

describe("Merchant V2 auth SSR rendering", () => {
  test("07A-R1 AuthShellV2 renders button Skip Link without href=#auth-main fragment mutation", () => {
    const html = renderToStaticMarkup(
      <AuthShellV2
        locale="ar"
        brand="نكمل"
        languageLabel="English"
        localeHref="/en/invite"
        preserveHash
        pageId="invite-page"
      >
        <p>Body</p>
      </AuthShellV2>,
    );
    expect(html).toContain('data-merchant-v2="skip-to-main"');
    expect(html).toContain("<button type=\"button\"");
    expect(html).not.toContain('href="#auth-main"');
    expect(html).toContain('data-merchant-v2="auth-appearance-select"');
    expect(html).toContain('aria-label="المظهر"');
    for (const mode of ["system", "light", "dark"]) {
      expect(html).toContain(`value="${mode}"`);
    }
    expect(html).not.toContain('data-appearance-choice=');
  });

  test("M01 LoginFormV2 keeps submit disabled before hydration, no default errors, and invitation-only copy", () => {
    const html = renderToStaticMarkup(
      <LoginFormV2
        locale="ar"
        copy={identityCopy.ar.login}
        errors={identityCopy.ar.errors}
        returnTo={null}
      />,
    );
    expect(html).toContain('data-merchant-v2="m01-login"');
    expect(html).toContain('method="post"');
    expect(html).toContain('id="login-email"');
    expect(html).toMatch(/autocomplete="username"/i);
    expect(html).toContain('aria-controls="login-password"');
    expect(html).not.toContain('aria-label="إظهار كلمة المرور"');
    expect(html).toContain('id="login-password"');
    expect(html).toContain('type="password"');
    expect(html).toContain("disabled");
    expect(html).toContain(merchantV2AuthCopy.ar.login.invitationOnly);
    expect(html).not.toContain('role="alert"');
    expect(html).not.toContain("m08-return-notice");
    expect(html).not.toContain("reset-password");
    expect(html).not.toContain("signup");
  });

  test("M08 LoginFormV2 shows calm return notice when returnTo is validated without leaking details", () => {
    const target = "/en/app/stores/11111111-1111-4111-8111-111111111111/orders?view=attention";
    const html = renderToStaticMarkup(
      <LoginFormV2
        locale="en"
        copy={identityCopy.en.login}
        errors={identityCopy.en.errors}
        returnTo={target}
      />,
    );
    expect(html).toContain('data-merchant-v2="m08-login"');
    expect(html).toContain('data-merchant-v2="m08-return-notice"');
    expect(html).toContain(merchantV2AuthCopy.en.login.returnNoticeTitle);
    expect(html).not.toContain("11111111-1111-4111-8111-111111111111");
  });

  test("AcceptInviteFormV2 renders checking skeleton during SSR without reading tokens", () => {
    const html = renderToStaticMarkup(
      <AcceptInviteFormV2
        locale="ar"
        copy={identityCopy.ar.invite}
        errors={identityCopy.ar.errors}
      />,
    );
    expect(html).toContain('data-merchant-v2="invite-checking"');
    expect(html).toContain('role="status"');
    expect(html).not.toContain("recipient-code");
    expect(html).not.toContain("invite-password");
  });

  test("M06 StoreChooserV2 renders multi-store cards, suspended read-only badge, and gates admin/install", () => {
    const html = renderToStaticMarkup(
      <StoreChooserV2
        locale="en"
        userEmail="multi@example.test"
        csrf="csrf-token"
        isAdmin={false}
        stores={[
          {
            id: "11111111-1111-4111-8111-111111111111",
            name: "Store One",
            nameAr: "متجر واحد",
            nameEn: "Store One",
            status: "active",
            role: "owner",
            href: "/en/app/stores/11111111-1111-4111-8111-111111111111",
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            name: "Store Two",
            nameAr: "متجر اثنين",
            nameEn: "Store Two",
            status: "suspended",
            role: "viewer",
            href: "/en/app/stores/22222222-2222-4222-8222-222222222222",
          },
        ]}
        showInstallAction={false}
        copy={identityCopy.en.app}
        labels={identityCopy.en.labels}
        errors={identityCopy.en.errors}
        openLabel="Open"
      />,
    );
    expect(html).toContain('data-merchant-v2="m06-store-chooser"');
    expect(html).toContain("Store One");
    expect(html).toContain("Store Two");
    expect(html).toContain("Read only");
    expect(html).not.toContain("chooser-admin-link");
    expect(html).not.toContain("m06-install");
    expect(html).not.toContain("bottom-nav");
  });

  test("M07 StoreChooserV2 renders no-access state without leaking store data", () => {
    const html = renderToStaticMarkup(
      <StoreChooserV2
        locale="ar"
        userEmail="empty@example.test"
        csrf="csrf-token"
        isAdmin={false}
        stores={[]}
        showInstallAction={false}
        copy={identityCopy.ar.app}
        labels={identityCopy.ar.labels}
        errors={identityCopy.ar.errors}
        openLabel="فتح"
      />,
    );
    expect(html).toContain('data-merchant-v2="m07-no-access"');
    expect(html).toContain('data-merchant-v2="m07-empty-card"');
    expect(html).toContain(merchantV2AuthCopy.ar.chooser.noAccessTitle);
    expect(html).not.toContain("m06-store-card");
    expect(html).not.toContain("m06-install");
  });
});

describe("Merchant V2 auth architecture and security boundaries", () => {
  const authFiles = [
    "src/ui/merchant-v2/auth/auth-shell-v2.tsx",
    "src/ui/merchant-v2/auth/login-form-v2.tsx",
    "src/ui/merchant-v2/auth/accept-invite-form-v2.tsx",
    "src/ui/merchant-v2/auth/store-chooser-v2.tsx",
    "src/ui/merchant-v2/auth/helpers.ts",
    "src/ui/merchant-v2/auth/index.ts",
  ];

  test("auth presentation layer imports no server modules, DB, CDN fonts, or credential storage", () => {
    for (const file of authFiles) {
      const content = readFileSync(file, "utf8");
      expect(content, file).not.toMatch(/from\s+["']@\/(db|modules|channels|agents)\//);
      expect(content, file).not.toMatch(/fonts\.googleapis\.com|cdn\.tailwindcss\.com/);
      expect(content, file).not.toMatch(/console\.log\(/);
      expect(content, file).not.toMatch(/sessionStorage/);
      if (file.includes("auth-shell-v2.tsx")) {
        expect(content, file).toContain("appearanceStorageKey");
      } else {
        expect(content, file).not.toMatch(/localStorage/);
      }
    }
  });

  test("route adapters preserve legacy security guards and preserveHash scoping", () => {
    const loginPage = readFileSync("src/app/[locale]/login/page.tsx", "utf8");
    const invitePage = readFileSync("src/app/[locale]/invite/page.tsx", "utf8");
    const chooser = readFileSync("src/app/[locale]/app/store-chooser.tsx", "utf8");

    expect(loginPage).toContain("assertFounderReturnPath");
    expect(loginPage).toContain("assertReturnPath");
    expect(loginPage).toContain("preserveHash={false}");

    expect(invitePage).toContain("preserveHash");
    expect(invitePage).not.toContain("searchParams");

    expect(chooser).toContain("listStoresForMerchant");
    expect(chooser).toContain("conversationsEnabled");
    expect(chooser).toContain("if (filteredStores.length === 1) redirect(href(filteredStores[0].id));");
    expect(chooser).toContain("if (destination && !filteredStores.length) redirect(`/${locale}/app`);");
    expect(chooser).toContain("preserveHash={false}");
  });
});
