export const recoveryRetrySeconds = 60;
export const recoveryPrivacyNotice = 'This screen can’t confirm that a reset email was sent. If that email is registered, look for a reset link. Open the newest link in this same browser. If nothing arrives, verify your signup email, check spam, and try again.';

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
