import { describe, expect, it } from 'vitest'

import * as admin from '#/server/fns/admin'

describe('admin barrel', () => {
  it('拆分后仍导出全部 server fn', () => {
    for (const name of [
      'adminOverviewFn',
      'adminTrendsFn',
      'adminGetSettingsFn',
      'adminListDomainsFn',
      'adminListProvidersFn',
      'adminListWebhooksFn',
      'adminListLoginMethodsFn',
      'adminListUsersFn',
      'adminGetUserLogFn',
      'adminListMailboxesFn',
      'adminListAuditFn',
    ]) {
      expect(admin).toHaveProperty(name)
    }
  })
})
