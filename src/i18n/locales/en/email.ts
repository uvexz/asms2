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
    greeting: 'Dear {{name}}, welcome to {{site}}.',
    intro: '{{site}} is a lightweight email service. Key features include:',
    permanentTitle: 'Permanent mailboxes',
    permanentText:
      'Fixed addresses for everyday sending and receiving. You can create several, limited by your plan.',
    tempTitle: 'Alias mailboxes',
    tempText:
      'After creation, any received email during the trial period keeps the alias permanently; otherwise it expires automatically and does not count toward your permanent mailbox limit.',
    apiTitle: 'API and Bitwarden',
    apiText:
      'Use an API key to send, read, and create mailboxes. It is compatible with the addy.io protocol, so you can create aliases directly from Bitwarden’s Generator → Username → Forwarded email alias.',
    telegramTitle: 'Telegram notifications',
    telegramText:
      'Bind the bot in Settings to receive new mail in real time. Verification codes are detected and shown automatically; you can also create aliases with /new, read messages, and mark them as read.',
    otherTitle: 'More',
    otherText:
      'Multiple domains, sending attachments, daily send quota, trash, and an admin panel.',
    openSource: 'asms2 is fully open source at {{url}} and can be self-hosted.',
    autoFooter: 'This is an automated message. Please do not reply.',
    fromName: 'System notification',
    userFallback: 'friend',
  },
}

export type EmailResource = typeof email
