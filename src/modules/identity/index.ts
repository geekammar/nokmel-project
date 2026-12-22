export { AppError, errorCodes, type ErrorCode } from "./errors";
export { isMerchantWriter, isSupportedMerchantRole, supportedMerchantRoles, type SupportedMerchantRole } from "./merchant-roles";
export { normalizeEmail, assertPassword, assertBoundedText, assertUuid } from "./validation";
export { hashPassword, verifyPassword } from "./password";
export {
  generateOpaqueToken,
  hashToken,
  assertOpaqueToken,
  equalToken,
} from "./tokens";
export {
  issueSession,
  authenticateSession,
  assertSessionCsrfProof,
  revokePresentedSession,
  revokeSession,
  sessionTtlSeconds,
  type IssuedSession,
  type Principal,
} from "./sessions";
export {
  hasLockedActiveOwner,
  requirePlatformAdmin,
  requireFreshPlatformAdmin,
  lockAdminSession,
  requireMerchantAccess,
  requireMerchantWorkspaceAccess,
  type MerchantAccess,
} from "./authorization";
export {
  takeThrottleSlot,
  resetThrottle,
  throttleKey,
  LOGIN_THROTTLE,
  INVITATION_THROTTLE,
} from "./throttle";
export { signIn, type SignInResult, type LoginEntry } from "./sign-in";
export { bootstrapFirstAdmin } from "./bootstrap-admin";
export { disableUserAccount } from "./disable-user";
export { databaseTime, hasFreshMfa, lockFounder } from "./mfa-state";
export { lockEmailKey } from "./email-lock";
export {
  cancelMfaChallenge, finishFounderEnrollment, finishFounderRecovery, MFA_CHALLENGE_SECONDS,
  pendingFounderLoginMode, recoverFounder, startFounderEnrollment, stepUpFounder, verifyFounderLogin,
} from "./mfa";
