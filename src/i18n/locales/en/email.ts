export const email = {
  verification: {
    subject: 'Verify your email · {{site}}',
    greeting: 'Hello,',
    intro: 'Click the button below to verify your email address:',
    button: 'Verify email',
    linkFallback:
      'If the button does not work, copy this link into your browser:',
    expiry:
      'The link is valid for 1 hour. If this wasn’t you, you can ignore this email.',
    footer: '— {{site}}',
  },
  reset: {
    subject: 'Reset password · {{site}}',
    greeting: 'Hello,',
    intro:
      'Someone requested a password reset for this email address. Click the button below to set a new password:',
    button: 'Reset password',
    linkFallback:
      'If the button does not work, copy this link into your browser:',
    expiry:
      'The link is valid for 1 hour and can be used once. If this wasn’t you, ignore this email; your password will not change.',
    footer: '— {{site}}',
  },
  welcome: {
    subject: 'Welcome to {{site}}',
    greeting: 'Hi {{name}}, welcome to {{site}}.',
    intro: '{{site}} gives you browser-based mail with these core features:',
    permanentTitle: 'Permanent mailboxes',
    permanentText:
      'Long-term addresses for regular sending and receiving. How many you can create depends on your plan’s primary mailbox quota.',
    tempTitle: 'Alias mailboxes',
    tempText:
      'Great for site sign-ups and verification codes. Each alias has a site-configured trial window: receive any one email during it to keep the address permanently; if nothing arrives, it expires and never uses a primary mailbox slot.',
    apiTitle: 'API and Bitwarden',
    apiText:
      'Use an API key to send, read, and create mailboxes. It is compatible with the addy.io protocol, so you can create aliases directly from Bitwarden’s Generator → Username → Forwarded email alias.',
    telegramTitle: 'Telegram notifications',
    telegramText:
      'Link the bot in the Telegram notifications section of Settings → Profile to get real-time new mail alerts with verification codes highlighted, plus /new to create aliases, read bodies, and reply.',
    otherTitle: 'More capabilities',
    otherText:
      'Multiple domains, sending attachments (plan-dependent), daily send quotas, threaded conversations, and automatic retention cleanup.',
    openSource: 'asms2 is fully open source at {{url}} and can be self-hosted.',
    autoFooter: 'This is an automated message. Please do not reply.',
    fromName: 'System notification',
    userFallback: 'friend',
  },
}

export type EmailResource = typeof email
