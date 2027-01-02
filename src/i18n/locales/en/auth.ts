export const auth = {
  login: {
    title: 'Sign in',
    action: 'Sign in',
    titleWithSite: 'Sign in to {{site}}',
    signingIn: 'Signing in…',
    redirecting: 'Redirecting…',
    passkeyPrompt: 'Complete the passkey verification in the device prompt…',
    noMethods:
      'No sign-in method is available right now. Please contact the site administrator.',
    signInFailed: 'Sign-in failed. Please check your email and password.',
    networkFailed: 'Sign-in failed. Check your connection and try again.',
    socialFailed: 'Could not start sign-in. Please try again later.',
    socialNetworkFailed:
      'Could not start sign-in. Check your connection and try again.',
    passkeyFailed: 'Passkey sign-in failed.',
    passkeyNetworkFailed:
      'Passkey sign-in failed. Check your connection and try again.',
  },
  register: {
    title: 'Create account',
    join: 'Join {{site}}',
    closedTitle: 'Registration closed',
    closedDescription:
      'Self-service sign-up is temporarily closed. Contact the administrator to request an account.',
    whitelistBlocksAll:
      'Email registration is unavailable right now. Please contact the site administrator.',
    whitelistActive:
      'Registration is limited to specific email domains: enter the local part and choose an allowed domain suffix on the right.',
    prefixRequired: 'Please enter an email prefix.',
    domainNotAllowed:
      'This email domain is not allowed. Only {{domains}} can register.',
    prefixInvalid: 'Enter a valid email prefix.',
    selectSuffix: 'Please select a valid email suffix.',
    passwordTooShort: 'The password must be at least 8 characters.',
    passwordMismatch: 'The two passwords do not match.',
    signUpFailed: 'Registration failed. Please try again later.',
    networkFailed: 'Registration failed. Check your connection and try again.',
    socialFailed: 'Could not start registration. Please try again later.',
    socialNetworkFailed:
      'Could not start registration. Check your connection and try again.',
    passkeyUnsupported:
      'Passkeys cannot create new accounts. Register another way first, then bind a passkey in Settings.',
    noMethods:
      'No registration method is available right now. Please contact the site administrator.',
    creating: 'Creating your account…',
    redirecting: 'Redirecting…',
    emailPrefix: 'Email prefix',
    emailSuffix: 'Email suffix',
    willRegisterAs: 'Will register as',
    termsPrefix: 'By signing up you agree to the',
    termsAnd: 'and',
    terms: 'Terms of Service',
    privacy: 'Privacy Policy',
  },
  forgot: {
    title: 'Reset password',
    checkInbox: 'Check your inbox',
    ifRegistered:
      'If {{email}} is registered, we will send a password reset email. Follow the link in the message to set a new password.',
    notReceived:
      'Did not get it? Check your spam folder and confirm the address is correct. The link is valid for 1 hour and works only once.',
    retryOther: 'Try another email',
    backToLogin: 'Back to sign in',
    disabledTitle: 'Password recovery unavailable',
    disabledDescription:
      'Email and password sign-in is disabled on this site. Use another enabled sign-in method, or contact the administrator.',
    cannotSendTitle: 'Cannot send reset email yet',
    cannotSendDescription:
      'System email is not ready, so password reset emails cannot be sent right now.',
    contactAdmin: 'Please contact the site administrator and try again.',
    enterEmail: 'Please enter your email address.',
    sendFailed: 'Sending failed. Please try again later.',
    networkFailed: 'Sending failed. Check your connection and try again.',
    send: 'Send reset email',
    sending: 'Sending…',
    emailHelp:
      'Enter the email address you registered with, and we will send a password reset email.',
    email: 'Email',
  },
  reset: {
    title: 'Reset password',
    invalidTitle: 'Link invalid or expired',
    invalidDescription:
      'Password reset links are valid for 1 hour and can be used once. Please request a new reset email.',
    resend: 'Send a new reset email',
    newPasswordTitle: 'Set a new password',
    newPasswordDescription:
      'Set a new sign-in password (at least 8 characters). After saving, sessions on other signed-in devices will be signed out and must use the new password.',
    newPassword: 'New password',
    newPasswordPlaceholder: 'At least 8 characters',
    confirmNewPassword: 'Confirm new password',
    confirmNewPasswordPlaceholder: 'Repeat the new password',
    resetFailed: 'Reset failed. The link may have expired.',
    success: 'Password reset. Please sign in with your new password.',
    networkFailed: 'Reset failed. Check your connection and try again.',
    backToLogin: 'Back to sign in',
    saving: 'Saving…',
    submit: 'Reset password',
  },
  verify: {
    title: 'Verify your email',
    sentTo:
      'We sent a verification email to {{email}}. Click the link in the message to verify your address and start using your mailboxes.',
    resendHint:
      'Did not get the email? Check your spam folder, or send a new verification link below (valid for 1 hour).',
    resend: 'Resend verification email',
    sending: 'Sending…',
    resendIn: 'Resend available in {{seconds}}s',
    signOut: 'Sign out',
    resendSuccess: 'Verification email sent. Please check your inbox.',
    sendFailed: 'Sending failed. Please try again later.',
    networkFailed: 'Sending failed. Check your connection and try again.',
  },
  methods: {
    withAction: '{{action}} with {{name}}',
    withPasskey: '{{action}} with Passkey',
  },
  pow: {
    solving: 'Running security check…',
    ready: 'Security check passed',
    failed: 'Security check failed',
  },
  templateCopy: {
    'Full name': 'Full name',
    'Ada Lovelace': 'Ada Lovelace',
    Email: 'Email',
    'you@company.com': 'you@company.com',
    'We use this to contact you, and never share it.':
      'We use this to contact you, and never share it.',
    Password: 'Password',
    'Confirm password': 'Confirm password',
    'Remember me': 'Remember me',
    'Forgot password?': 'Forgot password?',
    'At least 8 characters': 'At least 8 characters',
    'Repeat your password': 'Repeat your password',
    'Enter your password': 'Enter your password',
    or: 'or',
    'or continue with': 'or continue with',
    'Sign in': 'Sign in',
    'Create account': 'Create account',
    'New here?': 'New here?',
    'Create an account': 'Create an account',
    'Already have an account?': 'Already have an account?',
    'Verification code': 'Verification code',
    'Continue with Google': 'Continue with Google',
    'Continue with GitHub': 'Continue with GitHub',
    'Continue with Apple': 'Continue with Apple',
    'Welcome back': 'Welcome back',
    'Sign in to pick up where you left off.':
      'Sign in to pick up where you left off.',
    'Create your account': 'Create your account',
    'Start building with BoardUI in a couple of minutes.':
      'Start building with BoardUI in a couple of minutes.',
    'Check your inbox': 'Check your inbox',
    'Enter the code we sent to finish signing in.':
      'Enter the code we sent to finish signing in.',
    'Verify and continue': 'Verify and continue',
    'Code not arriving?': 'Code not arriving?',
    'Send a new one': 'Send a new one',
    'By creating an account you agree to our Terms of Service and Privacy Policy.':
      'By creating an account you agree to our Terms of Service and Privacy Policy.',
  },
}

export type AuthResource = typeof auth
