import { useTranslation } from 'react-i18next'

import { CodeBlock } from '#/components/developer/code-block'
import { PageSection } from '#/components/application/ui/page-section'
import {
  EndpointCard,
  ERROR_ROWS,
  FieldTable,
  SubHeading,
} from '#/components/developer/api-docs-parts'

export function ApiDocsSection({ baseUrl }: { baseUrl: string }) {
  const { t } = useTranslation('developer')
  const origin = baseUrl || 'https://your-domain'
  const authExample = `curl "${origin}/api/v1/mailboxes?offset=0" \\
  -H "x-api-key: $ASMS_API_KEY"`

  return (
    <PageSection title={t('docs.title')} description={t('docs.description')}>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <SubHeading>{t('docs.baseUrl')}</SubHeading>
          <div className="flex flex-wrap items-center gap-2">
            <code
              className="break-all rounded-md border border-border-button-default bg-background-secondary-default px-2 py-1 font-mono text-caption-1-medium text-text-primary"
              dir="ltr"
            >
              {origin}
            </code>
            <span className="text-caption-1-regular text-text-tertiary">
              {t('docs.apiPrefix')}
            </span>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <SubHeading>{t('docs.auth')}</SubHeading>
          <p className="text-caption-1-regular text-text-secondary">
            {t('docs.authDesc')}
          </p>
          <CodeBlock
            label="http"
            code={`x-api-key: $ASMS_API_KEY
Authorization: Bearer $ASMS_API_KEY`}
          />
          <CodeBlock label="shell" code={authExample} />
          <p className="text-caption-1-regular text-text-tertiary">
            {t('docs.authHeaderNote')}
          </p>
        </div>

        <div className="flex flex-col gap-3">
          <SubHeading>{t('docs.endpoints')}</SubHeading>

          <EndpointCard
            method="GET"
            path="/api/v1/mailboxes"
            summary={t('docs.mailboxesList')}
          >
            <FieldTable
              fields={[
                {
                  name: 'offset',
                  type: 'number',
                  description: t('docs.mailboxesListOffset'),
                },
              ]}
            />
            <CodeBlock
              label="response"
              code={`{
  "ok": true,
  "data": [
    {
      "id": "mb_xxx",
      "address": "hello@mail.example.com",
      "kind": "permanent",
      "status": "active",
      "expiresAt": null,
      "retained": false,
      "unreadCount": 2
    }
  ]
}`}
            />
          </EndpointCard>

          <EndpointCard
            method="POST"
            path="/api/v1/mailboxes"
            summary={t('docs.mailboxesCreate')}
          >
            <FieldTable
              fields={[
                {
                  name: 'kind',
                  type: '"permanent" | "temp"',
                  description: t('docs.fieldKindDefault'),
                },
                {
                  name: 'localPart',
                  type: 'string',
                  required: true,
                  description: t('docs.fieldLocalPartDesc'),
                },
                {
                  name: 'domainId',
                  type: 'string',
                  description: t('docs.fieldDomainIdDesc'),
                },
                {
                  name: 'displayName',
                  type: 'string',
                  description: t('docs.fieldDisplayNameDesc'),
                },
              ]}
            />
            <CodeBlock
              label="shell"
              code={`curl -X POST "${origin}/api/v1/mailboxes" \\
  -H "x-api-key: $ASMS_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{"kind":"temp","localPart":"hello1234"}'`}
            />
            <p className="text-caption-1-regular text-text-tertiary">
              {t('docs.prefixNote')}
            </p>
          </EndpointCard>

          <EndpointCard
            method="GET"
            path="/api/v1/messages"
            summary={t('docs.messagesList')}
          >
            <FieldTable
              fields={[
                {
                  name: 'id',
                  type: 'string',
                  description: t('docs.fieldIdDesc'),
                },
                {
                  name: 'folder',
                  type: 'string',
                  description: t('docs.fieldFolderDesc'),
                },
                {
                  name: 'mailboxId',
                  type: 'string',
                  description: t('docs.fieldMailboxIdDesc'),
                },
                {
                  name: 'q',
                  type: 'string',
                  description: t('docs.fieldQDesc'),
                },
                {
                  name: 'cursor',
                  type: 'string',
                  description: t('docs.fieldCursorDesc'),
                },
                {
                  name: 'limit',
                  type: 'number',
                  description: t('docs.fieldLimitDesc'),
                },
              ]}
            />
            <CodeBlock
              label="response"
              code={`{
  "ok": true,
  "data": {
    "items": [
      {
        "id": "msg_x",
        "mailboxAddress": "hello@mail.example.com",
        "direction": "inbound",
        "fromAddress": "alice@example.com",
        "subject": "Hi",
        "snippet": "...",
        "isRead": false,
        "hasAttachments": false,
        "receivedAt": 1795012419000
      }
    ],
    "nextCursor": null
  }
}`}
            />
          </EndpointCard>

          <EndpointCard
            method="POST"
            path="/api/v1/send"
            summary={t('docs.send')}
          >
            <FieldTable
              fields={[
                {
                  name: 'fromMailboxId',
                  type: 'string',
                  description: t('docs.fieldFromDesc'),
                },
                {
                  name: 'to',
                  type: 'string | string[]',
                  required: true,
                  description: t('docs.fieldToDesc'),
                },
                {
                  name: 'cc / bcc',
                  type: 'string | string[]',
                  description: t('docs.fieldCcBccDesc'),
                },
                {
                  name: 'subject',
                  type: 'string',
                  description: t('docs.fieldSubjectDesc'),
                },
                {
                  name: 'text / html',
                  type: 'string',
                  description: t('docs.fieldTextHtmlDesc'),
                },
                {
                  name: 'attachments',
                  type: 'array',
                  description: t('docs.fieldAttachmentsDesc'),
                },
                {
                  name: 'idempotencyKey',
                  type: 'string',
                  description: t('docs.fieldIdempotencyDesc'),
                },
              ]}
            />
            <CodeBlock
              label="shell"
              code={`curl -X POST "${origin}/api/v1/send" \\
  -H "x-api-key: $ASMS_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{
    "fromMailboxId": "mb_xxx",
    "to": ["alice@example.com"],
    "subject": "Hello",
    "text": t('docs.exampleText')
  }'`}
            />
            <p className="text-caption-1-regular text-text-tertiary">
              {t('docs.quotaNote')}
            </p>
          </EndpointCard>

          <EndpointCard
            method="GET"
            path="/api/v1/send"
            summary={t('docs.sendStatus')}
          >
            <FieldTable
              fields={[
                {
                  name: 'idempotencyKey',
                  type: 'string',
                  required: true,
                  description: t('docs.fieldIdemKeyDesc'),
                },
                {
                  name: 'fromMailboxId',
                  type: 'string',
                  required: true,
                  description: t('docs.fieldFromRequiredDesc'),
                },
              ]}
            />
            <p className="text-caption-1-regular text-text-tertiary">
              {t('docs.statusNote')}
            </p>
          </EndpointCard>

          <EndpointCard
            method="POST"
            path="/api/v1/aliases"
            summary={t('docs.aliases')}
          >
            <p className="text-caption-1-regular text-text-secondary">
              {t('docs.aliasesDesc')}
            </p>
            <FieldTable
              fields={[
                {
                  name: 'domain',
                  type: 'string',
                  description: t('docs.fieldDomainDesc'),
                },
                {
                  name: 'description',
                  type: 'string',
                  description: t('docs.fieldDescriptionDesc'),
                },
              ]}
            />
            <CodeBlock
              label="shell"
              code={`curl -X POST "${origin}/api/v1/aliases" \\
  -H "Authorization: Bearer $ASMS_API_KEY" \\
  -H "content-type: application/json" \\
  -d '{"domain":"mail.example.com","description":"Bitwarden (github.com)"}'`}
            />
          </EndpointCard>
        </div>

        <div className="flex flex-col gap-2">
          <SubHeading>{t('docs.errors')}</SubHeading>
          <p className="text-caption-1-regular text-text-secondary">
            {t('docs.errorsDesc')}
          </p>
          <CodeBlock
            label="response"
            code={`{
  "ok": false,
  "error": {
    "code": "quota_exceeded",
    "message": t('docs.errQuotaExample')
  }
}`}
          />
          <div className="overflow-x-auto rounded-xl border border-border-table">
            <table className="min-w-full text-start">
              <thead className="bg-background-secondary-default">
                <tr className="border-b border-separator-border">
                  <th
                    scope="col"
                    className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
                  >
                    {t('docs.code')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
                  >
                    {t('docs.http')}
                  </th>
                  <th
                    scope="col"
                    className="px-3 py-2 text-start text-caption-1-semibold text-text-secondary"
                  >
                    {t('docs.scenario')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {ERROR_ROWS.map((row) => (
                  <tr
                    key={row.code}
                    className="border-b border-separator-border last:border-b-0"
                  >
                    <td className="whitespace-nowrap px-3 py-2 align-top">
                      <code
                        className="font-mono text-caption-1-medium text-text-primary"
                        dir="ltr"
                      >
                        {row.code}
                      </code>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 align-top text-caption-1-regular text-text-tertiary">
                      {row.status}
                    </td>
                    <td className="px-3 py-2 align-top text-caption-1-regular text-text-secondary">
                      {t(row.descriptionKey as never)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <SubHeading>{t('docs.webhook')}</SubHeading>
          <p className="text-caption-1-regular text-text-secondary">
            {t('docs.webhookDesc')}
            <code
              className="mx-1 rounded bg-background-tertiary-default px-1 py-0.5 font-mono text-caption-1-medium text-text-primary"
              dir="ltr"
            >
              POST /api/webhooks/&#123;provider&#125;/&#123;endpointId&#125;
            </code>
          </p>
        </div>
      </div>
    </PageSection>
  )
}
