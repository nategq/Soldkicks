export const recoveryRetrySeconds = 60;
export const recoveryPrivacyNotice = 'If that email is registered, look for the SoldKicks password reset email. Open the newest link to choose a new password. If nothing arrives, check spam or junk and make sure you entered the email you used to sign up.';

/** @param {{name?: string, status?: number, code?: string} | null | undefined} error */
export function recoveryNotice(error) {
  if (error?.code === 'over_request_rate_limit') {
    return 'Too many reset requests from this connection. Wait a moment, then try again.';
  }
  if (error?.name === 'AuthRetryableFetchError' && error.status === 0) {
    return 'Could not reach the password reset service. Check your connection and try again.';
  }
  // Do not distinguish unknown addresses, address-specific throttling or
  // mail-provider failures that could reveal whether an account exists.
  return recoveryPrivacyNotice;
}
