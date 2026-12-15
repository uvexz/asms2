export const settings = {
  pageTitle: 'Settings',
  nav: {
    label: 'Settings navigation',
    title: 'Settings',
    profile: 'Profile',
    level: 'User level',
    security: 'Password & security',
    mailbox: 'Mailbox management',
    rules: 'Inbound rules',
    spam: 'Anti-spam',
    api: 'API access',
    backToMail: 'Back to mail',
  },
  profile: {
    pageTitle: 'Profile · Settings',
    heading: 'Profile',
    section: 'Profile',
    nickname: 'Display name',
    save: 'Save',
    saving: 'Saving…',
    saveFailed: 'Save failed',
    updated: 'Profile updated',
    networkFailed: 'Save failed. Check your connection and try again.',
  },
  mailbox: {
    pageTitle: 'Mailbox management · Settings',
    heading: 'Mailbox management',
    description:
      'View, copy, and delete the permanent and alias mailboxes under your account.',
    refresh: 'Refresh',
    newMailbox: 'New mailbox',
    loading: 'Loading…',
    loadFailed: 'Failed to load mailboxes',
    uncertainTitle: 'Pending sends ({{count}})',
    uncertainDescription:
      'The network or provider timed out, so the result is unknown. The system does not resend automatically; verify in the provider dashboard before resending.',
    noSubject: '(no subject)',
    noRecipient: '(no recipient)',
    permanentTitle: 'Permanent mailboxes ({{count}})',
    permanentDescription: 'Always valid; can send and receive.',
    tempTitle: 'Alias mailboxes ({{count}})',
    tempDescription:
      'Any email received within {{ttl}} keeps it permanently; otherwise it expires automatically.',
    noPermanent: 'No permanent mailboxes yet',
    noTemp: 'No alias mailboxes yet',
    loadMore: 'Load more mailboxes',
    createdOn: 'Created {{time}}',
    copyAria: 'Copy {{address}}',
    viewAria: 'View mail in {{address}}',
    exportAria: 'Export MBOX for {{address}}',
    deleteAria: 'Delete {{address}}',
    deleteTitle: 'Delete mailbox',
    deleteConfirm:
      'Delete “{{address}}”? You will no longer be able to view or receive mail there, and the address cannot be re-registered during the cooldown period.',
    deleted: 'Mailbox deleted',
    deleting: 'Deleting…',
    addressCopied: 'Address copied',
    copyFailed: 'Copy failed, please copy manually',
    exported: 'Mailbox exported',
    exportFailed: 'Export failed. Please try again later.',
    statusRetained: 'Kept permanently',
    statusExpired: 'Expired',
    ttlHours: '{{count}} hours',
    ttlMinutes: '{{count}} minutes',
  },
  security: {
    pageTitle: 'Password & security · Settings',
    heading: 'Password & security',
    passwordTitle: 'Password',
    loadingMethods: 'Loading sign-in methods…',
    passwordDisabled: 'Email and password sign-in is disabled on this site.',
    passwordThirdParty:
      'Your account signs in with a third party or Passkey, so there is no password to change.',
    newTooShort: 'The new password must be at least 8 characters.',
    mismatch: 'The new passwords do not match.',
    changeFailed: 'Failed to change password. Check your current password.',
    changedRevoked: 'Password updated. Other devices have been signed out.',
    changed: 'Password updated',
    changeFailedNetwork:
      'Failed to change password. Check your connection and try again.',
    passwordDesc:
      'Change the sign-in password for {{account}}; the current session stays signed in.',
    currentPassword: 'Current password',
    newPassword: 'New password',
    newPasswordHint: 'At least 8 characters',
    confirmNewPassword: 'Confirm new password',
    revokeOthers: 'Sign out other devices',
    revokeOthersHint:
      'Recommended if you suspect compromise; otherwise only the password changes and other devices stay signed in.',
    saving: 'Saving…',
    changePassword: 'Change password',
    unknownDevice: 'Unknown device',
    browser: 'Browser',
    sessionsLoadFailed:
      'Failed to load devices. Check your connection and try again.',
    sessionRevoked: 'Device signed out',
    revokeFailed:
      'Failed to sign out that device. Check your connection and try again.',
    othersRevoked: 'All other devices signed out',
    operationFailed: 'Operation failed. Check your connection and try again.',
    devices: 'Devices',
    devicesDesc:
      'Lists all active sessions for this account; sign out unfamiliar devices immediately.',
    revokeOthersAction: 'Sign out other devices',
    processing: 'Processing…',
    noSessions: 'No active sessions found.',
    currentDevice: 'Current device',
    signedInOn: 'Signed in {{time}}',
    revoke: 'Sign out',
    loading: 'Loading…',
    passkeyReadFailed: 'Failed to read Passkey',
    passkeyReadFailedNetwork:
      'Failed to read Passkey. Check your connection and try again.',
    passkeyAddFailed: 'Failed to add Passkey',
    passkeySessionNotFresh:
      'Your session is older than 24 hours. Sign out and sign in again before adding a Passkey.',
    passkeyAdded: 'Passkey added',
    passkeyAddFailedNetwork:
      'Failed to add Passkey. Check your network or browser permissions and try again.',
    passkeyDeleteFailedNetwork:
      'Failed to delete Passkey. Check your connection and try again.',
    passkeyDeleteFailed: 'Delete failed',
    passkeyDeleted: 'Passkey deleted',
    loginSecurity: 'Sign-in & security',
    loginSecurityDesc:
      'Manage email verification and passkeys for quick sign-in',
    emailVerification: 'Email verification',
    sending: 'Sending…',
    verified: 'Verified',
    unverified: 'Unverified',
    sendVerification: 'Send verification email',
    notRequired:
      'This site does not require email verification; the account can use all features.',
    bootstrapHint:
      'Please verify your email first; only then can this account become a site administrator.',
    passkeyDisabled:
      'Passkey passwordless sign-in is not enabled on this site.',
    passkeyUnsupported:
      'This browser or environment does not support Passkey. Use a modern browser over a secure HTTPS connection.',
    passkeyName: 'Name',
    passkeyWaiting: 'Waiting for verification…',
    addPasskey: 'Add Passkey',
    passkeyLoadFailed: 'Failed to load Passkey',
    passkeyEmpty:
      'No passkeys yet. After binding, you can sign in with fingerprint, face, or device lock.',
    passkeyBoundOn: 'Added {{date}}',
    passkeyDeleteAria: 'Delete Passkey {{name}}',
    passkeyDeleteTitle: 'Delete Passkey',
    passkeyDeleteConfirm:
      'Delete “{{name}}”? You will no longer be able to sign in with it.',
    passkeyDelete: 'Delete',
    passkeyCancel: 'Cancel',
    passkeyDeleting: 'Deleting…',
    verifySendFailed: 'Sending failed. Please try again later.',
    verifySent: 'Verification email sent',
    verifySendFailedNetwork:
      'Sending failed. Check your connection and try again.',
    ssoEmailMismatch:
      'The platform account email does not match this site, so it cannot be linked.',
    ssoAlreadyLinked:
      'This platform account is already linked to another user.',
    ssoUnableToLink:
      'Linking failed. Confirm the platform account is available and try again.',
    ssoProviderDisabled:
      'This sign-in method has been disabled by the administrator.',
    ssoStateNotFound: 'The link request expired. Please start again.',
    ssoAccessDenied: 'Authorization cancelled.',
    ssoLinkFailed: 'Linking failed ({{error}})',
    ssoLinked: 'Third-party account linked',
    ssoLinkStartFailed: 'Failed to start linking. Please try again later.',
    ssoLinkStartNetwork:
      'Failed to start linking. Check your connection and try again.',
    ssoUnlinked: 'Unlinked',
    ssoTitle: 'Third-party accounts',
    ssoDescription:
      'Link external accounts to sign in quickly. To avoid being locked out, keep at least one working sign-in method.',
    ssoRefresh: 'Refresh status',
    ssoLoadFailed: 'Failed to load sign-in methods',
    ssoEmpty: 'No external accounts are linked yet.',
    ssoSite: 'This site',
    ssoDisabled: 'Disabled',
    ssoBoundOn: 'Linked {{date}}',
    ssoUnlink: 'Unlink',
    ssoKeepOne: 'At least one sign-in method must remain',
    ssoBindable: 'Available to link',
    ssoLinking: 'Redirecting…',
    ssoBind: 'Link',
    ssoNone:
      'This site does not offer any third-party sign-in methods to link.',
    ssoUnlinkHint:
      'Unlinking only affects sign-in to this site; it does not delete your account on that platform.',
    ssoUnlinkTitle: 'Unlink sign-in account',
    ssoUnlinkConfirm:
      'After unlinking, you will no longer be able to sign in with “{{label}}”. Continue?',
    ssoUnlinking: 'Unlinking…',
    ssoCancel: 'Cancel',
    dangerTitle: 'Delete account',
    dangerDescription:
      'Permanently delete the account and all its data: email addresses, message bodies and attachments, API keys, Telegram links, and sessions. This cannot be recovered.',
    dangerRelease:
      'The email address is released and others can register it; upgrade-code redemptions, levels, and quotas are cleared. Support cannot restore them.',
    dangerDeleteAction: 'Delete current account',
    dangerStep: 'Confirmation {{step}} / 3',
    dangerCancel: 'Cancel',
    dangerBack: 'Previous',
    dangerDeleting: 'Deleting…',
    dangerUnderstand: 'I understand, continue',
    dangerContinue: 'Continue',
    dangerPermanently: 'Delete permanently',
    dangerStep1Title: 'Delete account (step 1 / 3)',
    dangerStep1Desc:
      'This cannot be undone. Make sure you really no longer need this account.',
    dangerStep2Title: 'Confirm account email (step 2 / 3)',
    dangerStep2Desc:
      'Enter the account email to confirm you are deleting the right account.',
    dangerStep3Title: 'Verify identity (step 3 / 3)',
    dangerStep3Desc: 'Enter your current password for the final confirmation.',
    dangerList1:
      'All mailboxes and their messages and attachments are deleted immediately and cannot be recovered.',
    dangerList2:
      'API keys, Telegram links, passkeys, and sessions are invalidated.',
    dangerList3:
      'The current level, quota, and upgrade-code redemptions are cleared.',
    dangerList4:
      'The email address becomes available for registration and may be taken by others.',
    dangerTypePrefix: 'Type',
    dangerTypeSuffix: 'to confirm.',
    dangerAccountEmail: 'Account email',
    dangerMismatch: 'does not match the current account email.',
    dangerCurrentPassword: 'Current password',
    dangerNoPassword:
      'Your account has no password (third-party sign-in or Passkey). Click “Delete permanently” for the final confirmation.',
    dangerDeleted: 'Account deleted',
    dangerFailed: 'Deletion failed. Check your connection and try again.',
  },
  telegram: {
    title: 'Telegram notifications',
    description:
      'After binding, new mail and verification codes are pushed to your Telegram private chat in real time. You can also create alias mailboxes and read messages in the chat.',
    refresh: 'Refresh status',
    loading: 'Loading…',
    loadFailed: 'Failed to load Telegram status',
    disabled: 'The Telegram bot is not enabled on this site.',
    bot: 'Bot:',
    botEnabled: 'Bot enabled',
    maxLinks: 'This account can bind up to {{count}} Telegram chats',
    generate: 'Generate bind code',
    generating: 'Generating…',
    bindInstructions:
      'Within 10 minutes, copy the command below and send it in a private chat with the bot, or open the link to bind directly:',
    copyCommand: 'Copy command',
    openInTelegram: 'Open in Telegram',
    refreshHint:
      'After sending the command, click “Refresh status” in the top right to see the result.',
    noLinks:
      'No Telegram chat is bound yet. Click “Generate bind code” above to start receiving real-time notifications.',
    pushEnabled: 'Enabled',
    paused: 'Paused',
    lastPush: 'Last push {{time}}',
    neverPushed: 'No pushes yet',
    scope: 'Push scope',
    all: 'All mail',
    tempOnly: 'Alias mailboxes only',
    permanentOnly: 'Permanent mailboxes only',
    notify: 'Notify',
    unbind: 'Unbind',
    unbindAria: 'Unbind {{chat}}',
    unbindTitle: 'Unbind Telegram chat',
    unbindConfirm: 'Stop pushing new mail to “{{chat}}”?',
    unbinding: 'Unbinding…',
    unbound: 'Unbound',
    copyFailed: 'Copy failed, please select manually',
    generateFailed:
      'Failed to generate a bind code. Check your connection and try again.',
  },
}

export type SettingsResource = typeof settings
