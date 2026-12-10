import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  TEST_DOMAIN,
  TEST_PROVIDER,
  TEST_USER,
  client,
  setupTestDb,
  truncate,
} from '../setup/db'

vi.mock('#/server/storage/config', () => ({
  getActiveStorage: async () => ({
    settings: { endpoint: 'https://s3.example.com', bucket: 'b' },
    row: {
      maxAttachmentBytes: 10 * 1024 * 1024,
      keyPrefix: 'attachments/',
    },
  }),
  isAttachmentDownloadEnabled: async () => true,
}))

vi.mock('#/server/storage/s3', () => ({
  presignGet: () => 'https://signed.example/att',
  putObject: async () => undefined,
  uriEncode: (value: string) => value,
}))

const { resolveAttachmentDownload } =
  await import('#/server/mail/attachment-download')

const EXPIRED = 1_700_000_000

beforeAll(async () => {
  await setupTestDb()
})

beforeEach(async () => {
  await truncate('attachment', 'message_body', 'message', 'mailbox')
})

async function addAttachmentFixture(mailboxId: string, kind: string) {
  await client.execute({
    sql: `INSERT INTO mailbox (id, user_id, domain_id, local_part, address, kind, status, expires_at, retained_at)
          VALUES (?, ?, ?, ?, ?, ?, 'active', ?, NULL)`,
    args: [
      mailboxId,
      TEST_USER,
      TEST_DOMAIN,
      mailboxId,
      `${mailboxId}@t.local`,
      kind,
      kind === 'temp' ? EXPIRED : null,
    ],
  })
  const messageId = `m_${mailboxId}`
  await client.execute({
    sql: `INSERT INTO message (id, user_id, mailbox_id, direction, folder, provider_config_id,
          provider_message_id, from_address, to_json, subject, is_read, received_at)
          VALUES (?, ?, ?, 'inbound', 'inbox', ?, 'pm1', 'a@example.com', '[]', 's', 0, ?)`,
    args: [messageId, TEST_USER, mailboxId, TEST_PROVIDER, EXPIRED],
  })
  await client.execute({
    sql: `INSERT INTO attachment (id, message_id, provider_attachment_id, filename, size, storage_key)
          VALUES (?, ?, 'pa1', 'a.txt', 3, 'attachments/x')`,
    args: [`att_${mailboxId}`, messageId],
  })
}

describe('附件下载可见性', () => {
  it('正常邮箱的附件可下载', async () => {
    await addAttachmentFixture('mb_ok', 'permanent')
    await expect(
      resolveAttachmentDownload(TEST_USER, 'att_mb_ok'),
    ).resolves.toContain('signed.example')
  })

  it('未保留且已过期的临时邮箱附件不可下载', async () => {
    await addAttachmentFixture('mb_exp', 'temp')
    await expect(
      resolveAttachmentDownload(TEST_USER, 'att_mb_exp'),
    ).rejects.toMatchObject({ code: 'not_found' })
  })
})
