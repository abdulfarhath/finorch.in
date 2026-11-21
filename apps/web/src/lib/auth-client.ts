import { createAuthClient } from "better-auth/react";
import { twoFactorClient } from "better-auth/client/plugins";

/** Browser auth client; calls /api/auth/* on this origin. */
export const authClient = createAuthClient({ plugins: [twoFactorClient()] });

/** Plain message for a better-auth error (docs/09 U6). */
export function authErrorText(error: { code?: string; status?: number; message?: string }): string {
  if (error.status === 429) return "Too many tries. Wait a minute, then try again.";
  switch (error.code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "Email or password is wrong.";
    case "EMAIL_NOT_VERIFIED":
      return "Verify your email first. We sent a new link.";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "An account with this email already exists. Log in instead.";
    case "INVALID_CODE":
    case "INVALID_BACKUP_CODE":
      return "The code is wrong. Try the current code from your app.";
    case "INVALID_TWO_FACTOR_COOKIE":
    case "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE":
      return "This sign-in has expired. Start again with your email and password.";
    case "ACCOUNT_TEMPORARILY_LOCKED":
      return "Too many wrong codes. The account is locked for a short time.";
    case "INVALID_PASSWORD":
      return "Password is wrong.";
    default:
      return error.message || "Something went wrong. Try again.";
  }
}
