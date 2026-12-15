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
}

export type DeveloperResource = typeof developer
