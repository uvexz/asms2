export const telegram = {
  kind: {
    permanent: 'Permanent',
    temp: 'Alias',
    agent: 'Agent',
  },
  labels: {
    separator: ': ',
    to: 'To',
    from: 'From',
    subject: 'Subject',
    code: 'Code',
    time: 'Time',
    otherRecipients: 'Other recipients',
    attachments: 'Attachments: {{count}} (view on the web)',
    noSubject: '(no subject)',
    emptyBody: '(No plain-text body. Open the web app to view it.)',
  },
  inbound: {
    title: 'New mail · {{kind}}',
  },
  inbox: {
    title: 'My mailboxes',
    count: 'My mailboxes ({{count}})',
    empty: 'No mailboxes yet. Send /new to create an alias mailbox.',
    unread: '{{count}} unread',
    retained: 'Kept permanently',
    recently: 'Latest {{count}}',
  },
  preview: {
    empty: 'The inbox is empty.',
  },
  remaining: {
    expired: 'Expired',
    hours: '{{hours}} h left',
    hoursMinutes: '{{hours}} h {{minutes}} min left',
    minutes: '{{minutes}} min left',
  },
  status: {
    blockedBanned: 'This account is disabled, so the bot is unavailable.',
    blockedVerify:
      'Please verify your email on the website before using the bot.',
    privateOnly:
      'This bot handles email only in private chats. Please message it directly.',
    textOnly: 'Only text commands are supported. Send /help for usage.',
    helpHint: 'Send /help to see available commands.',
    needBind:
      'This chat is not linked to an account yet.\n\nOn the web, go to Settings → Profile and find the Telegram notifications section to generate a bind code, then send:\n/bind &lt;code&gt;',
    notPush:
      'You can only reply to new-mail notifications pushed by the bot. Tap Reply on that notification and enter text to reply.',
    replyTextOnly:
      'Replies support text only. Images, files, and stickers are not supported.',
    replyTooLong: 'The reply is too long. At most {{max}} characters.',
    notFoundReply: 'Could not find the original message to reply to.',
    mailboxUnavailable:
      'The original receiving mailbox is disabled or deleted, so you cannot reply from it.',
    alreadySent: 'This reply was already sent; it was not sent again.',
    sent: 'Reply sent',
    replyFailed: 'Reply failed: {{reason}}',
    markedRead: 'Marked as read',
    bindFirst: 'Please bind an account first',
    expiredAction: 'This action has expired. Send /help to start over.',
    cancelled: 'Deletion cancelled.',
    replyHint:
      'Reply directly to this message to email the sender (text only, and the receiving mailbox must allow sending).',
    unbound: 'Unbound. To bind again, generate a new code on the website.',
  },
  commands: {
    helpTitle: 'Available commands',
    helpStart: '/start Show the menu and bind status',
    helpBind: '/bind <code> Bind your account',
    helpUnbind: '/unbind Unbind',
    helpNew: '/new [prefix] Create an alias mailbox (random if no prefix)',
    helpList: '/list Show my mailboxes and unread counts',
    helpId: '/id Show this chat id',
    helpHelp: '/help Show this help',
    helpFooter:
      'New mail is pushed automatically; tap “View message” to read it.\nReply to a push and type text to reply to the sender.',
    unknown: 'Unknown command /{{command}}\n\n{{help}}',
    bindUsage:
      'Usage: /bind &lt;code&gt;\nGenerate a bind code on the web under Settings → Profile in the Telegram notifications section.',
    unbindConfirm:
      'Unbind this chat from your account? You will stop receiving new-mail pushes.',
    unbindYes: 'Unbind',
    currentChatId: 'This chat id: <code>{{chatId}}</code>',
    newAlias: 'New alias mailbox',
    myMailboxes: 'My mailboxes',
    chatIdLabel: 'chat_id',
    startBound: 'Account bound. New mail will be pushed here.\n\n{{help}}',
    startWelcome:
      'Welcome to the asms2 mail assistant.\n\nTo link your account:\n1. Open Settings → Profile on the web and find the Telegram notifications section\n2. Tap Generate bind code\n3. Come back here and send /bind &lt;code&gt;\n\nOnce linked, you will get new-mail alerts here and can create alias mailboxes.',
    bindAlready:
      'This chat is already linked to an account. To switch accounts, send /unbind first.',
    bindInvalid:
      'The bind code is invalid or expired. Generate a new one on the website (valid for 10 minutes).',
    bindChatTaken:
      'This Telegram chat is already bound to another account. Unbind it there first.',
    bindLinkLimit: 'An account can bind at most {{max}} Telegram chats.',
    bindUserBanned: 'This account is disabled and cannot be bound.',
    bindUserMissing: 'The account does not exist or has been deleted.',
    bindSuccess:
      'Bound successfully: <b>{{email}}</b>\nNew mail will be pushed here.',
    newCreated: 'Alias mailbox created',
    newRetained: 'Any email received during this period keeps it permanently.',
    newRemainingPeriod:
      '{{remaining}}. Receive any email during this window to keep the address permanently; otherwise it expires.',
    newViewInbox: 'View inbox',
    newCreateAnother: 'Create another',
    listEmpty: 'No mailboxes yet. Send /new to create an alias mailbox.',
    listTitle: 'My mailboxes',
    listCount: 'My mailboxes ({{count}})',
    backToList: 'Back to mailbox list',
    removeOnlyTemp:
      'Only alias mailboxes can be deleted in Telegram. Manage primary mailboxes on the web under Mailbox settings, and delete Agent mailboxes via web or API.',
    removeOnlyTempHere: 'Only alias mailboxes can be deleted here.',
    removeConfirm:
      'Delete <code>{{address}}</code>?\nIt will stop receiving mail immediately and enter a cooldown period before it can be registered again.',
    removeConfirmYes: 'Delete',
    removeCancel: 'Cancel',
    removeDeleted: 'Deleted <code>{{address}}</code>.',
    openInWeb: 'Open on the web',
    viewMessage: 'View message',
    markRead: 'Mark as read',
    openMailbox: 'Open this mailbox',
    viewInbox: 'View inbox',
    deleteAlias: 'Delete this alias mailbox',
    mailboxListEmpty: 'The inbox is empty.',
    mailboxRecent: 'Latest {{count}}',
  },
}

export type TelegramResource = typeof telegram
