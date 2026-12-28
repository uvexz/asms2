import { useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import {
  RiBookOpenLine,
  RiErrorWarningLine,
  RiInformationLine,
} from '@remixicon/react'

import { Button } from '#/components/base/buttons/button'
import { Chip } from '#/components/base/badges/chip'
import {
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
} from '#/components/base/modal/modal'
import { Select, SelectItem } from '#/components/base/select/select'
import { CopyButton } from '#/components/application/ui/copy-button'
import { cx } from '#/utils/cx'

import { PROVIDER_KINDS } from '../constants'
import type { ProviderKind } from '../constants'
import { getProviderGuides, interpolateGuideBlocks } from './index'
import type { GuideBlock, GuideTokens } from './types'

/** 将 `` `code` `` 和 `**bold**` 渲染成 React 节点（纯文本转义，无 HTML 注入） */
function renderInline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g).map((part, index) => {
    if (!part) return null
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={index}
          dir="ltr"
          className="rounded bg-background-tertiary-default px-1 py-0.5 font-mono text-caption-1-regular text-text-primary"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-text-primary">
          {part.slice(2, -2)}
        </strong>
      )
    }
    return <span key={index}>{part}</span>
  })
}

function GuideBlocks({ blocks }: { blocks: GuideBlock[] }) {
  const { t } = useTranslation('admin')
  return (
    <div className="flex flex-col gap-3">
      {blocks.map((block, index) => {
        switch (block.type) {
          case 'p':
            return (
              <p
                key={index}
                dir="auto"
                className="text-body-regular text-text-secondary"
              >
                {renderInline(block.text)}
              </p>
            )
          case 'list':
            return (
              <ul
                key={index}
                className="flex list-disc flex-col gap-1.5 ps-5 text-body-regular text-text-secondary marker:text-text-tertiary"
              >
                {block.items.map((item, itemIndex) => (
                  <li key={itemIndex} dir="auto">
                    {renderInline(item)}
                  </li>
                ))}
              </ul>
            )
          case 'steps':
            return (
              <ol key={index} className="flex flex-col gap-2.5">
                {block.items.map((item, itemIndex) => (
                  <li
                    key={itemIndex}
                    className="flex gap-3 rounded-xl border border-separator-border bg-background-secondary-default p-3"
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-50 text-caption-1-semibold text-accent-700">
                      {itemIndex + 1}
                    </span>
                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <p dir="auto" className="text-body-medium text-text-primary">
                        {renderInline(item.title)}
                      </p>
                      <p
                        dir="auto"
                        className="text-caption-1-regular text-text-secondary"
                      >
                        {renderInline(item.text)}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            )
          case 'code':
            return (
              <div
                key={index}
                className="flex flex-col gap-2 rounded-xl border border-separator-border bg-background-secondary-default p-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-caption-1-semibold text-text-primary">
                    {block.label ? renderInline(block.label) : 'Code'}
                  </span>
                  <CopyButton
                    text={block.code}
                    size="xs"
                    label={t('providers.guideCopy')}
                    successMessage={t('providers.guideCopied')}
                  />
                </div>
                <pre
                  dir="ltr"
                  className="overflow-x-auto font-mono text-caption-1-regular whitespace-pre text-text-secondary"
                >
                  {block.code}
                </pre>
              </div>
            )
          case 'table':
            return (
              <div
                key={index}
                className="overflow-x-auto rounded-xl border border-border-table"
              >
                <table className="w-full min-w-[480px] border-collapse text-start text-caption-1-regular">
                  <thead className="bg-background-secondary-default">
                    <tr>
                      {block.headers.map((header, headerIndex) => (
                        <th
                          key={headerIndex}
                          dir="auto"
                          className="border-b border-border-table px-3 py-2 text-start font-semibold text-text-primary"
                        >
                          {renderInline(header)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIndex) => (
                      <tr
                        key={rowIndex}
                        className="border-b border-separator-border last:border-b-0"
                      >
                        {row.map((cell, cellIndex) => (
                          <td
                            key={cellIndex}
                            dir="auto"
                            className="px-3 py-2 align-top text-text-secondary"
                          >
                            {renderInline(cell)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          case 'callout': {
            const isWarning = block.tone === 'warning'
            const Icon = isWarning ? RiErrorWarningLine : RiInformationLine
            return (
              <div
                key={index}
                role={isWarning ? 'note' : undefined}
                className={cx(
                  'flex gap-2.5 rounded-xl border p-3',
                  isWarning
                    ? 'border-border-error-default bg-background-secondary-default'
                    : 'border-border-button-default bg-background-secondary-default',
                )}
              >
                <Icon
                  className={cx(
                    'mt-0.5 size-4 shrink-0',
                    isWarning
                      ? 'text-text-error-primary'
                      : 'text-foreground-icon-secondary',
                  )}
                  aria-hidden
                />
                <p
                  dir="auto"
                  className="text-caption-1-regular text-text-secondary"
                >
                  {renderInline(block.text)}
                </p>
              </div>
            )
          }
        }
      })}
    </div>
  )
}

export interface ProviderGuideContext {
  apiBaseUrl?: string | null
  publicHostname?: string | null
}

export function ProviderGuideModal({
  open,
  initialKind,
  context,
  onOpenChange,
}: {
  open: boolean
  initialKind: ProviderKind
  context?: ProviderGuideContext
  onOpenChange: (open: boolean) => void
}) {
  const { t, i18n } = useTranslation('admin')
  const [kind, setKind] = useState<ProviderKind>(initialKind)
  const [origin, setOrigin] = useState('https://mail.example.com')
  const contentRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    setOrigin(window.location.origin)
  }, [])

  useEffect(() => {
    if (open) setKind(initialKind)
  }, [open, initialKind])

  const guide = useMemo(() => {
    const map = getProviderGuides(i18n.language)
    return map[kind]
  }, [i18n.language, kind])

  const tokens: GuideTokens = {
    origin,
    apiBaseUrl:
      context?.apiBaseUrl?.trim() || 'https://mail-api.example.com',
    publicHostname: context?.publicHostname?.trim() || 'mail.example.com',
  }

  function jumpTo(sectionId: string) {
    const root = contentRef.current
    const target = root?.querySelector(`[data-guide-section="${sectionId}"]`)
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <Modal isOpen={open} onOpenChange={onOpenChange} size="xl">
      {({ close }) => (
        <>
          <ModalHeader
            title={t('providers.guideModalTitle')}
            description={t('providers.guideModalDesc')}
          />
          <ModalBody className="flex flex-col gap-5">
            <Select
              label={t('providers.guideSelectLabel')}
              selectedKey={kind}
              onSelectionChange={(key) => setKind(key as ProviderKind)}
            >
              {PROVIDER_KINDS.map((item) => (
                <SelectItem key={item.id} id={item.id} textValue={item.label}>
                  {item.label}
                </SelectItem>
              ))}
            </Select>

            <div className="flex flex-col gap-3 rounded-2xl border border-border-button-default bg-background-secondary-default p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-title-3-semibold text-text-primary">
                  {guide.title}
                </h3>
                {guide.capabilities.map((cap) => (
                  <Chip key={cap} color="gray">
                    {cap}
                  </Chip>
                ))}
              </div>
              <p dir="auto" className="text-body-regular text-text-secondary">
                {guide.summary}
              </p>
              <nav
                aria-label={guide.title}
                className="flex flex-wrap items-center gap-1.5 pt-1"
              >
                {guide.sections.map((section, index) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => jumpTo(section.id)}
                    className="cursor-pointer rounded-md px-2 py-1 text-caption-1-regular text-text-secondary outline-none hover:bg-background-secondary-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-border-focus-ring"
                  >
                    {index + 1}.{' '}
                    {section.title.replace(/\s*[（(].*$/u, '')}
                  </button>
                ))}
              </nav>
            </div>

            <div ref={contentRef} className="flex flex-col gap-6">
              {guide.sections.map((section) => (
                <section
                  key={section.id}
                  data-guide-section={section.id}
                  className="flex scroll-mt-4 flex-col gap-3"
                >
                  <h4 className="text-headline-medium text-text-primary">
                    {section.title}
                  </h4>
                  <GuideBlocks
                    blocks={interpolateGuideBlocks(section.blocks, tokens)}
                  />
                </section>
              ))}
            </div>
          </ModalBody>
          <ModalFooter>
            <Button variant="secondary" onClick={close}>
              {t('providers.close')}
            </Button>
          </ModalFooter>
        </>
      )}
    </Modal>
  )
}

/**
 * 自包含的「查看配置文档」入口按钮 + 弹窗状态，方便嵌进添加/编辑/Webhook/VPS 弹窗，
 * 打开指南时保留外层表单里已填写的草稿。
 */
export function ProviderGuideEntry({
  initialKind,
  label,
  variant = 'ghost',
  size = 'xs',
  context,
  className,
}: {
  initialKind: ProviderKind
  label: string
  variant?: 'primary' | 'secondary' | 'ghost'
  size?: 'xs' | 'small' | 'medium'
  context?: ProviderGuideContext
  className?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        size={size}
        variant={variant}
        leadingIcon={RiBookOpenLine}
        className={className}
        onClick={() => setOpen(true)}
      >
        {label}
      </Button>
      <ProviderGuideModal
        open={open}
        initialKind={initialKind}
        context={context}
        onOpenChange={setOpen}
      />
    </>
  )
}
