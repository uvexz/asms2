export const marketing = {
  legal: {
    homeAria: '{{site}} home',
    backHome: 'Back to home',
    agreements: 'Agreements & notices',
    lastUpdated: 'Last updated: {{date}}',
    contents: 'Contents',
  },
  terms: {
    title: 'Terms of Service',
    summary:
      'Rules for accounts, mail sending and receiving, prohibited behavior, and service boundaries.',
    scopeTitle: 'What these terms cover',
    scopeP1:
      'By accessing, registering for, or using {{site}} (the “Site”), you accept these terms. The Site is independently deployed and maintained by its operator and uses third-party email providers for delivery; actual delivery capability, limits, and availability are therefore constrained by those provider links.',
    scopeP2:
      'If you do not agree, do not register or continue using the service. If you have already registered, you may stop using it at any time and contact us to handle your data.',
    accountTitle: 'Accounts',
    accountP1:
      'The Site supports email/password, Google / GitHub / generic OIDC, and Passkey sign-in; which methods are enabled is configured by the administrator. When email verification is on, you must click the link in the email before using your mailbox.',
    accountList: [
      'Use your account only for yourself. Do not share credentials or use one account to receive other people’s mail.',
      'Provide accurate, usable information at registration, especially the email used for password recovery.',
      'The Site may suspend an account for maintenance, abuse handling, or operational changes; the reason is recorded when your account is affected.',
    ],
    mailboxTitle: 'Mailbox addresses',
    mailboxP1:
      'Permanent and alias mailboxes are created according to your level quota; prefixes allow lowercase letters and digits only. The prefix length range depends on your level and is shown under Settings → User level.',
    mailboxP2:
      'An alias mailbox has a {{ttl}}-minute trial period. Any email received during that period keeps it permanently; if none arrives before it ends, the address expires and cannot be extended or restored. Alias addresses are therefore unsuitable for long-term contact or important mail that arrives much later.',
    mailboxList: [
      'Reserved prefixes such as postmaster, abuse, admin, and privacy can only be registered by administrators.',
      'Deleted addresses have a cooldown period and cannot be re-registered before it ends.',
      'Addresses belong to the Site’s domains, not to you as property; they may become invalid if domains, providers, or the service change.',
      'Administrators may adjust quotas or disable creation for a domain, but that only affects new addresses.',
    ],
    sendingTitle: 'Sending',
    sendingP1:
      'Sending consumes the daily quota, which resets by day in the site timezone. Sending must use the provider bound to the domain, and that domain must be verified and sending-enabled at send time. Alias mailboxes cannot send by default; whether to allow it is up to the administrator.',
    sendingP2:
      'A successful send only means the provider accepted the message; it does not mean the recipient received, opened, or will not mark it as spam. Bounces and complaints are reported by the provider, and the Site can only record their status.',
    receivingTitle: 'Receiving and rejection',
    receivingP1:
      'The Site is used only via the web app and API; SMTP / IMAP is not provided. Mail to deleted, expired, or nonexistent addresses is discarded and a diagnostic record is kept; a bounce cannot be returned to the sender.',
    receivingList: [
      'When one message matches multiple Site addresses, it is delivered only to the first match; the rest are recorded in the recipient list.',
      'Mail to reserved prefixes (e.g. admin@, postmaster@) is forwarded to the admin@ mailbox on the same domain; if that mailbox does not exist, delivery cannot complete.',
      'Attachments store only name, size, and similar metadata by default; administrators can enable object storage to download attachment content.',
    ],
    prohibitedTitle: 'Prohibited uses',
    prohibitedP1:
      'The following may result in disabling mailboxes, banning accounts, or deleting data, including but not limited to:',
    prohibitedList: [
      'Sending spam, phishing, or fraudulent messages, or impersonating others or official identities.',
      'Bulk-registering accounts or aliases to bypass quotas, rate limits, or provider risk controls.',
      'Using addresses for illegal transactions, malware distribution, harassment, or anything that violates applicable law.',
      'Attacking the Site or other systems: probing vulnerabilities, bypassing authorization, stress-testing APIs, or using the API for unrelated scraping.',
      'Violating upstream provider policies in a way that penalizes the Site’s domains or accounts.',
    ],
    prohibitedP2:
      'The Site’s automation APIs are rate-limited; deliberately evading those limits is itself abuse.',
    contentTitle: 'Content and retention',
    contentP1:
      'Copyright in mail belongs to the original rights holders. The Site claims no rights and stores content only for delivery and display. You must judge whether received content is trustworthy, especially attachments, links, and verification codes.',
    contentP2:
      'The Site cleans data according to the configured retention policy: trash, undeliverable records, and deleted mailboxes are purged after their retention periods, after which recovery is impossible. Back up important mail yourself.',
    availabilityTitle: 'Availability',
    availabilityNotice:
      'The Site is an independently deployed service and provides no service-level availability guarantee (SLA) or promise of uninterrupted operation. Upgrades, migrations, upstream provider failures, network or DNS issues may pause sending and receiving or invalidate specific addresses.',
    availabilityP1:
      'This is especially true for alias mailboxes: their value is their short life, so do not treat them as a long-term contact method.',
    liabilityTitle: 'Liability',
    liabilityP1:
      'To the extent permitted by law, the Site is not liable for indirect losses caused by using or being unable to use the service, including lost profits, business, or data. Claims and penalties arising from your violation of these terms or abuse are your responsibility.',
    liabilityP2:
      'The Site may link to or redirect to third-party services (email providers, sign-in platforms, Telegram), which have their own terms and privacy policies and are not controlled by the Site.',
    changesTitle: 'Changes and contact',
    changesP1:
      'These terms may be updated as features change, and the date on this page is updated accordingly. Continued use means acceptance of the new version; if you do not accept it, stop using the service and contact us to delete your data.',
    changesContactPrefix:
      'For questions, abuse reports, or account deletion, contact the operator via',
    changesContactFallback: 'the contact method published on the Site',
    changesContactMid: 'For how data is handled, see the',
    privacyLabel: 'Privacy Policy',
    changesContactEnd: '.',
  },
  privacy: {
    title: 'Privacy Policy',
    summary:
      'What data the Site collects, why, who can see it, and how long it is kept; retention periods follow the current site configuration.',
    whoTitle: 'Who processes your data',
    whoP1:
      '{{site}} is an independently deployed email service, and its operator maintains the domain of this page. Your account, mailbox, and mail data are stored in this Site’s own database and are not stored or relayed through any centralized third-party platform.',
    whoP2:
      'There is one exception: sending and receiving require the third-party email providers configured on this Site, so message content is sent to them for delivery or collection. That processing is governed by the relevant provider’s privacy policy.',
    collectTitle: 'What we store',
    collectP1: 'The Site collects only the data needed to make mail work.',
    collectList: [
      'Account: email address, display name, avatar URL, encrypted sign-in password (never plaintext), role, and quota.',
      'Third-party sign-in: the account identifier and authorization credentials returned by the platform; Passkey stores only the public credential used for verification, never the device private key.',
      'Sessions: session token, expiry, sign-in IP, and browser identifier (User-Agent), used to maintain sign-in and for security controls.',
      'Mailbox addresses: prefix, domain, type (permanent / alias), status, and validity.',
      'Mail: sender, recipients, cc, subject, snippet, delivery status, time, body (a sanitized HTML version and a plain-text version), basic headers, and attachment name, size, and type.',
      'Usage records: daily send counts, provider delivery status, inbound/outbound callback records, and administrator configuration and account-management audit logs.',
      'Account activity logs: sign-in time and source IP, browser identifier, mailbox creation and deletion, send results (including failure reasons), and API key and Telegram binding creation/revocation records, used only for security and abuse handling.',
    ],
    collectP2:
      'Usage statistics aggregate send counts by day only; the Site does not profile users and does not include third-party analytics, advertising, or behavioral tracking scripts.',
    whyTitle: 'Why we use this data',
    whyList: [
      'Deliver mail to the right mailbox, display it, and let you search and archive it.',
      'Verify account ownership, maintain sign-in state, and recover passwords.',
      'Enforce quotas and rate limits, detect abuse, and avoid provider penalties against the Site’s domains.',
      'Diagnose delivery failures and handle your requests.',
    ],
    processorsTitle: 'Who can see it',
    processorsP1:
      'The Site does not sell data or use mail for advertising. To deliver mail, the following parties access data within the necessary scope:',
    processorsList: [
      'Email providers: the sending and receiving providers bound to the Site process message content, addresses, and delivery status.',
      'Sign-in platforms: when using Google, GitHub, or generic OIDC, the platform tells the Site your account identifier and email.',
      'Telegram: when push is enabled, the sender, subject, snippet (and detected verification code) of new mail are sent to your own bound private chat. This is a feature you enable and can disable at any time.',
      'Site operators: the admin panel does not provide access to users’ message bodies; administrator configuration changes and account actions are recorded in the security audit log, and user sign-in, mailbox creation, and sending activity are recorded in the account activity log for security investigation.',
      'Legal requirements: when a valid judicial or administrative request is received, data is provided within the requested scope.',
    ],
    processorsNotice:
      'Alias mailboxes are often used for verification codes, so do not send ID documents, bank cards, passwords, or similar information to Site mailboxes. Mail is readable in plaintext at providers and in the database; the Site does not provide end-to-end encryption.',
    retentionTitle: 'How long we keep it',
    retentionP1:
      'Data is not kept indefinitely; the following retention periods follow the current Site configuration.',
    retentionList: [
      'Alias mailboxes: any email received within {{ttl}} minutes of creation keeps it permanently; otherwise it expires, then after a grace period its mail is cleared, keeping only the necessary address-occupancy record to prevent re-registration during the cooldown.',
      'Trash: deleted mail is kept for {{trash}} days, then purged.',
      'Undeliverable mail: kept for {{orphan}} days for diagnosing nonexistent addresses or disabled domains.',
      'Deleted mailboxes: kept for at least {{deleted}} days and only fully deleted after the address cooldown ends; the address is not assigned to others during that time.',
      'Inbound/outbound callback logs are kept for 30 days; Telegram message sync records and temporary bind codes for 1 day; daily send counts for 90 days.',
      'Account activity logs are kept for up to 180 days; administrator audit logs for up to 365 days.',
      'Sessions and verification records are removed by scheduled cleanup after expiry.',
    ],
    retentionP2:
      'Accounts do not expire automatically. To delete your account and associated data, contact us using the details at the bottom of this page.',
    securityTitle: 'How we protect it',
    securityList: [
      'Provider API keys, OAuth secrets, and signing secrets are stored encrypted; the admin UI shows only the last four characters for verification.',
      'Received message bodies are sanitized before storage and rendered in an isolated sandbox to prevent malicious code from affecting your account.',
      'Public APIs use separate key authentication; keys are shown only once at creation and are protected by rate limits.',
      'Your mailbox and mail data are isolated from other users and accessible only to you; administrator actions record the operator and time.',
    ],
    securityP1:
      'Security is never absolute. If you suspect your account or an API key is compromised, revoke the key, change your password, and contact us immediately.',
    rightsTitle: 'Your choices',
    rightsList: [
      'Change your display name, link or unlink third-party sign-in, and create or revoke API keys in Settings.',
      'Disable Telegram push or unbind a chat at any time.',
      'Delete mailboxes and mail you no longer need; they are cleaned up per the retention policy above.',
      'Contact us to access, export, or delete account-related data.',
    ],
    rightsP1:
      'Two caveats: for abuse prevention and diagnostics, audit and undeliverable records remain for their retention periods after a deletion request; and once mail is sent to a provider or recipient, the Site cannot delete it.',
    cookiesTitle: 'Cookies and local storage',
    cookiesP1:
      'The Site uses necessary cookies to store the sign-in session and cross-site request verification. Browser local storage stores only one key to remember your light or dark theme. There are no advertising or tracking cookies.',
    cookiesP2:
      'Clearing this data signs you out and resets the theme to follow the system; it does not affect your account.',
    changesTitle: 'Changes and contact',
    changesP1:
      'When features or retention policies change, this policy is updated with the date shown here. For data questions, to exercise the rights above, or to report abuse, contact the operator via',
    changesContactFallback: 'the contact method published on the Site',
    changesContactMid: 'For rules on using accounts, see the',
    termsLabel: 'Terms of Service',
    changesContactEnd: '.',
  },
  landing: {
    ttlHour: 'an hour',
    ttlTwoHours: 'two hours',
    ttlHours: '{{count}} hours',
    ttlMinutes: '{{count}} minutes',
    enterMail: 'Open mailbox',
    signIn: 'Sign in',
    register: 'Create account',
    settings: 'Settings',
    haveAccount: 'Already have an account? Sign in',
    heroLine1: 'Simple sending and receiving,',
    heroLine2: 'with alias mailboxes',
    heroLine3: 'and AI Agent mailboxes too.',
    heroDesc:
      'Send and receive mail in your browser. Primary mailboxes work long-term within plan quotas; an alias mailbox is kept permanently once any email arrives within {{ttl}}, and expires otherwise. Agent mailboxes use a fixed agent- prefix, stay active long-term, and are created and used for sending by AI Agents via dedicated API keys.',
    heroCaption:
      'Web inbox · Alias trial {{ttl}} · Agent mailboxes via API only',
    agentTitle: 'A mailbox of its own for your AI Agent.',
    agentP1:
      'AI Agents can register accounts or collect verification codes without using your primary or alias mailboxes. Agent mailboxes have a fixed agent- prefix (such as agent-x7k9p2q1m4@domain), last long-term with no alias trial window, and do not use primary mailbox slots.',
    agentP2:
      'Create an Agent key under Settings → API access and copy the prompt with your site URL and key already filled in. Your Agent can create mailboxes, poll for mail, read bodies, reply, and clean up. A dedicated key can only touch Agent mailboxes; the web panel lets you read, export, or delete Agent mailboxes, but not send from them. Hourly creation limits and allowed domains follow your plan.',
    tempTitle: 'Receive mail within {{ttl}} and it is kept for you.',
    tempP1:
      'Create an alias mailbox for website sign-ups or one-time codes. If any email arrives within the {{ttl}} trial window, the address becomes permanent automatically and keeps working for future logins or re-verification.',
    tempP2:
      'If no email arrives before the window ends, the address expires automatically and enters cleanup. Expired aliases do not reactivate on their own, and cooldown rules prevent immediate reassignment.',
    telegramTitle: 'No more copying verification codes by hand.',
    telegramP1:
      'Link your Telegram private chat to get new mail pushed in real time with sender, subject, and snippet. Detected verification codes are highlighted in bold so you can copy them directly.',
    telegramP2:
      'Send /new in the chat to create an alias mailbox or /list to view your mailboxes and unread counts. Commands and notifications work only in private chats, never in groups.',
    providersTitle:
      'Switch email providers freely, with a consistent experience.',
    providersP1:
      'Sending and receiving run through the mail provider bound to each domain, including Resend, AhaSend, and UnitPost. Switch providers and keep your existing addresses, message history, and the same interface.',
    providersP2:
      'Admins can control per domain whether new primary, alias, or Agent mailboxes can be created, and whether sending is enabled. Changing creation switches affects only new addresses; existing mailboxes are unaffected.',
    apiTitle: 'Open API for automation.',
    apiP1:
      'Generate an API key under Settings → API access to query domains, create and manage mailboxes, send mail, and read inboxes from scripts. Default rate limit is 120 requests per minute, and keys are shown in full only once at creation.',
    apiP2:
      'Every endpoint returns consistent JSON and explicit error codes. Sending supports safe idempotency-key retries, and scoped keys restricted to Agent mailboxes keep automation isolated.',
    limitsTitle: 'Before you start',
    limitsCopy:
      'These trade-offs differ from traditional email. Some are deliberate design choices for simplicity and safety; others are not currently supported. Check that they fit your use case.',
    limits: [
      {
        title: 'Web and API only',
        note: 'No SMTP or IMAP server is provided, so Outlook, Apple Mail, and other mail clients cannot connect.',
      },
      {
        title: 'No bounce to senders',
        note: 'Mail sent to nonexistent or expired addresses is discarded or logged as undelivered. The sender is never sent a bounce notice.',
      },
      {
        title: 'Attachments store metadata by default',
        note: 'Incoming attachments store name and size by default. Once an admin configures S3-compatible storage, inbound attachments can be downloaded in the reader. Outbound attachment content is not kept.',
      },
      {
        title: 'Search covers subject, sender, and body',
        note: 'Subject and sender match fuzzy text; keywords of 3 or more characters also search the full message body.',
      },
      {
        title: 'Threads merge automatically',
        note: 'Messages in the same conversation are grouped by Message-ID, collapsed per thread in the list, and expandable in the reader.',
      },
      {
        title: 'Admin panel cannot read mail',
        note: 'Admins can view mailbox metadata only. They cannot read users’ message bodies or send mail on their behalf.',
      },
    ],
    closingTitle: 'Start sending and receiving now',
    closingP1:
      'Sign in to create primary or alias mailboxes. For scripts or AI Agent integrations, generate an API key under Settings → API access.',
    terms: 'Terms of Service',
    privacy: 'Privacy Policy',
    githubAria: 'ASMS2 source repository (GitHub, opens in a new window)',
  },
  exhibits: {
    mailboxes: 'Mailboxes',
    inbox: 'Inbox',
    sent: 'Sent',
    spam: 'Spam',
    trash: 'Trash',
    verifyDevice: 'Verify your device',
    reply: 'Reply',
    forward: 'Forward',
    verifyBody:
      'We received a sign-in request from a new device. Enter the code below to verify:',
    ignore: 'If this wasn’t you, you can ignore this email.',
    notYou: 'Didn’t start this sign-in?',
    changePassword:
      'Change your password, then check authorized devices in security settings.',
    attachmentsMeta: 'attachments · names and sizes only',
    providerCaption: 'Providers bound to the domain',
    providerName: 'Provider',
    providerUsage: 'Usage',
    providerStatus: 'Status',
    verified: 'Verified',
    receiveSendOn: 'Receiving on · Sending on',
    connected: 'Connected',
    apiRequest: 'Request',
    apiResponse: 'Response',
    apiNote:
      'API key shown only once at creation · 120 requests/minute (429 when exceeded)',
    agentStep1Title: '1. Copy key & prompt',
    agentStep1Note:
      'Generate a dedicated Agent key and a ready-to-paste integration prompt on the API settings page.',
    agentStep2Title: '2. Agent sends & reads',
    agentStep2Note:
      'The agent calls the API to create agent-* mailboxes, poll codes, mark read, and reply.',
    agentStep3Title: '3. Isolated scope',
    agentStep3Note:
      'An Agent-only key can only touch Agent mailboxes; delete them anytime without affecting your inbox.',
    agentNote:
      'Long-lived (expiresAt is null) · API-only creation & sending · Hourly quota and domains set per level',
    telegramBotName: 'asms2 assistant',
    telegramPrivate: 'Private chat',
    telegramNewMail: 'New mail · GitHub',
    telegramCopy: 'Copy',
    telegramCreated: 'Created',
    telegramRetained: 'Any received email keeps it permanently.',
    telegramNewNote: 'Create an alias mailbox (random prefix if omitted)',
    telegramListNote: 'View my mailboxes and unread counts',
    telegramHelpNote: 'View all available commands and usage',
    telegramPrivateOnly: 'Private chats only; groups are ignored',
    tempRemainingAria: 'Alias time remaining: {{remaining}} of {{ttl}}',
    validUntil: 'Valid until',
    newMail: 'New mail · 00:47',
    minute: 'Minute 47',
    fullHour: '60 minutes',
    receivedOne: 'Received 1',
    noMail: 'No mail received',
    expiredNoMore: 'Address expired; no longer receiving new mail',
    retainedAt: 'Automatically kept permanently (2026-11-19 00:47)',
    roleSendReceive: 'Send · Receive',
    roleSend: 'Send',
  },
}

export type MarketingResource = typeof marketing
