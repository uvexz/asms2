export const developer = {
  codeBlock: {
    copied: 'Copied',
    copy: 'Copy',
    copyFailed: 'Copy failed, please select manually',
  },
  apiKey: {
    readFailed: 'Failed to read API keys',
    createFailed: 'Create failed',
    sessionNotFresh:
      'Your session is older than 24 hours. Sign out and sign in again before creating a key.',
    created: 'API Key created. Save it now.',
    createFailedNetwork: 'Create failed. Check your connection and try again.',
    copied: 'Copied',
    copyFailed: 'Copy failed, please select manually',
    deleteFailedNetwork: 'Delete failed. Check your connection and try again.',
    deleteFailed: 'Delete failed',
    revoked: 'Revoked',
    description:
      'Used by scripts, third-party programs, or clients such as Bitwarden to call this site’s API. The key is shown only once at creation; store it safely.',
    name: 'Name',
    namePlaceholder: 'e.g. Bitwarden / automation script',
    create: 'Create key',
    creating: 'Creating…',
    saveNow:
      'Copy and save this API key now. After closing or refreshing the page, the full key cannot be viewed again:',
    copy: 'Copy',
    closeAria: 'Close key notice',
    loading: 'Loading API keys…',
    loadFailedTitle: 'Failed to load API keys',
    empty: 'No API key yet. Create one above when you need to call the API.',
    unnamed: 'Unnamed',
    disabled: 'Disabled',
    createdOn: 'Created {{time}}',
    createdUnknown: 'Creation time unknown',
    lastUsed: 'Last used {{time}}',
    neverUsed: 'Never used',
    revokeAria: 'Revoke {{name}}',
    revokeTitle: 'Revoke API key',
    revokeConfirm:
      'Revoke “{{name}}”? All programs using this key will immediately lose access, and it cannot be restored.',
    revoke: 'Revoke',
    cancel: 'Cancel',
    revoking: 'Revoking…',
    loadFailed: 'Failed to read API Key',
  },
  addy: {
    ttlHours: '{{count}} hours',
    ttlMinutes: '{{count}} minutes',
    copied: 'Copied {{label}}',
    copyFailed: 'Copy failed, please select manually',
    title: 'Bitwarden · addy.io compatible',
    description:
      'In Bitwarden’s Generator → Username → Forwarded email alias, choose Addy.io to create alias mailboxes on this site without leaving the password manager.',
    compatible: 'addy.io-compatible alias creation API',
    noForwarding:
      'This site does not forward email: Bitwarden creates an alias mailbox, and received mail appears in this site’s mailbox list. Any email received within the {{ttl}} trial period keeps it permanently; otherwise it expires.',
    step1Title: 'Open the generator in Bitwarden',
    step1Body:
      'Open the Generator of any login item, choose Forwarded email alias as the username type, and select Addy.io as the service.',
    step2Title: 'Enter the self-hosted service URL',
    step2Body:
      'Enter this site’s URL; Bitwarden appends /api/v1/aliases automatically. Do not include a trailing slash.',
    copyServiceUrl: 'Service URL',
    copy: 'Copy',
    step3Title: 'Enter the API Key',
    step3Body:
      'Use an API key created above. A key bound to a single mailbox cannot create new mailboxes; create a key that is not bound to a mailbox.',
    bearerHint: 'Bitwarden calls with Authorization: Bearer <key>',
    step4Title: 'Enter the email domain',
    step4Body:
      'Use a domain where “allow alias mailbox creation” is enabled. Bitwarden creates a random-prefix address under that domain each time.',
    domainChoiceOff:
      'Domain choice is disabled on this site; only the default alias domain is shown.',
    loadingDomains: 'Loading available domains…',
    noDomains:
      'No domain is available for alias mailboxes. Ask an administrator to enable one.',
    copyDomain: 'Domain',
    recommended: 'Recommended',
    recommendedFill: 'Recommended:',
    example: 'Generated addresses look like xxxx@{{domain}}',
    endpointExample: 'Endpoint example',
  },
  docs: {
    title: 'API docs',
    description:
      'REST API for scripts and third-party integrations. The panel itself uses server functions and does not go through here.',
    baseUrl: 'Base URL',
    apiPrefix: 'All endpoints start with /api/v1',
    auth: 'Authentication',
    authDesc:
      'Use either request header. Each key is rate-limited to 120 requests/minute by default; keys are stored hashed and never returned in plain text.',
    authHeaderNote:
      'After a key is bound to metadata.mailboxId, it can only operate on that mailbox: listing messages and mailboxes only shows it, and it cannot create new mailboxes or aliases.',
    endpoints: 'Endpoints',
    mailboxesList: 'List your mailboxes',
    mailboxesListOffset: 'Zero-based offset; at most 200 per page',
    mailboxesCreate: 'Create a mailbox',
    fieldKind: 'kind',
    fieldKindDefault: 'Defaults to permanent',
    fieldLocalPart: 'localPart',
    fieldLocalPartDesc: 'Mailbox prefix; lowercase letters and digits only',
    fieldDomainId: 'domainId',
    fieldDomainIdDesc: 'Optional; effective when the site allows domain choice',
    fieldDisplayName: 'displayName',
    fieldDisplayNameDesc: 'Optional, up to 60 characters',
    prefixNote:
      'Prefix length: the minimum depends on your level, and the maximum is fixed at 32. The domain must be verified, have receiving enabled, and allow creation for this mailbox type.',
    messagesList: 'Read the message list or detail',
    fieldId: 'id',
    fieldIdDesc:
      'If provided, returns a single message detail (body and attachment metadata)',
    fieldFolder: 'folder',
    fieldFolderDesc: 'inbox (default) / sent / trash / spam / archive',
    fieldMailboxId: 'mailboxId',
    fieldMailboxIdDesc:
      'Restrict to a mailbox; used automatically when the key is bound',
    fieldQ: 'q',
    fieldQDesc: 'Fuzzy match on subject or sender',
    fieldCursor: 'cursor',
    fieldCursorDesc: 'nextCursor from the previous page',
    fieldLimit: 'limit',
    fieldLimitDesc: '1–50, default 30',
    send: 'Send mail',
    fieldFrom: 'fromMailboxId',
    fieldFromDesc: 'Must be your own mailbox; optional when the key is bound',
    fieldTo: 'to',
    fieldToDesc: 'Recipients; to + cc + bcc deduplicated, at most 20',
    fieldCcBcc: 'cc / bcc',
    fieldCcBccDesc: 'Optional Cc and Bcc',
    fieldSubject: 'subject',
    fieldSubjectDesc: 'Uses “(no subject)” when empty',
    fieldTextHtml: 'text / html',
    fieldTextHtmlDesc: 'At least one; if html is provided it takes precedence',
    fieldAttachments: 'attachments',
    fieldAttachmentsDesc:
      'At most 3, 10MB total per message, content is base64',
    fieldIdempotency: 'idempotencyKey',
    fieldIdempotencyDesc: 'Must be reused when retrying the same message',
    quotaNote:
      'Alias mailboxes cannot send by default. The daily send quota resets at midnight in the site timezone; exceeding it returns 429.',
    sendStatus: 'Check send status',
    fieldIdemKey: 'idempotencyKey',
    fieldIdemKeyDesc: 'The idempotency key used when sending',
    fieldFromRequired: 'fromMailboxId',
    fieldFromRequiredDesc: 'Sending mailbox; optional when the key is bound',
    statusNote:
      'Returns status: pending / processing / submitted / succeeded / failed / uncertain. uncertain means the provider may have accepted it; do not resend with a new idempotency key.',
    aliases: 'addy.io-compatible alias creation',
    aliasesDesc:
      'Bitwarden’s Addy.io integration calls this endpoint. It is equivalent to creating an alias mailbox with a random prefix; the response follows the addy.io format under data.email. See the Bitwarden config above.',
    fieldDomain: 'domain',
    fieldDomainDesc:
      'Optional. Alias creation must be enabled; defaults to the site’s default alias domain',
    fieldDescription: 'description',
    fieldDescriptionDesc:
      'Optional, up to 200 characters; Bitwarden sends the source site',
    errors: 'Error codes',
    errorsDesc:
      'Errors share the structure below. The addy.io-compatible endpoint also includes a top-level message field.',
    code: 'code',
    http: 'HTTP',
    scenario: 'Scenario',
    webhook: 'Inbound webhook',
    webhookDesc:
      'Called by the provider, without an API key. Signature failures return 401; recoverable errors return 5xx so the provider retries.',
    field: 'Field',
    type: 'Type',
    colDescription: 'Description',
    errUnauthorized: 'Missing or invalid API key',
    errForbidden:
      'Permission denied, account banned, email unverified, or key bound to a single mailbox',
    errValidation:
      'Invalid parameters: prefix too short, domain unavailable, etc.',
    errNotFound: 'Mailbox or message not found, or alias mailbox expired',
    errAddressTaken:
      'Address taken, or still in the cooldown period after deletion',
    errMailboxLimit: 'Permanent mailbox limit reached',
    errQuota: 'Daily send quota used up',
    errRateLimited: 'Too many requests or alias creations',
    errProviderError: 'Email provider call failed',
    errProviderRetryable:
      'Provider explicitly did not accept; retry with the same idempotency key',
    errSendUncertain:
      'Provider may have accepted; check the dashboard first and do not resend with a new key',
    errConflict: 'Idempotency key already used for different content',
    errNotImplemented: 'Provider capability not integrated',
    exampleText: 'Plain text body',
    errQuotaExample: 'Daily send quota used up (5/day)',
    errInternal: 'Unexpected error',
  },
}

export type DeveloperResource = typeof developer
