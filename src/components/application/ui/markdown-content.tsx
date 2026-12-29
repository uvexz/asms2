import { memo } from 'react'
import { Markdown } from '@tanstack/markdown/react'
import type {
  MarkdownComponentProps,
  MarkdownComponents,
} from '@tanstack/markdown/react'
import { autolinksExtension } from '@tanstack/markdown/extensions/autolinks'

import { cx } from '#/utils/cx'

const MARKDOWN_EXTENSIONS = [autolinksExtension()]

function MarkdownLink({
  href,
  className,
  ...props
}: MarkdownComponentProps<'a'>) {
  const external = typeof href === 'string' && /^https?:\/\//i.test(href)
  return (
    <a
      {...props}
      href={href}
      target={external ? '_blank' : undefined}
      rel={external ? 'noopener noreferrer' : undefined}
      className={cx(
        'font-medium text-accent-600 underline underline-offset-2 hover:text-accent-700',
        className,
      )}
    />
  )
}

function MarkdownCode({
  className,
  children,
  ...props
}: MarkdownComponentProps<'code'>) {
  const isCodeBlock = className?.startsWith('language-') ?? false
  return (
    <code
      {...props}
      className={
        isCodeBlock
          ? cx('font-mono text-caption-1-regular', className)
          : 'rounded bg-background-tertiary-default px-1 py-0.5 font-mono text-caption-1-regular text-text-primary'
      }
    >
      {children}
    </code>
  )
}

function MarkdownTable({
  className,
  children,
  ...props
}: MarkdownComponentProps<'table'>) {
  return (
    <div className="w-full overflow-x-auto rounded-xl border border-separator-border">
      <table
        {...props}
        className={cx('w-full border-collapse text-start', className)}
      >
        {children}
      </table>
    </div>
  )
}

const MARKDOWN_COMPONENTS: MarkdownComponents = {
  p: ({ className, children, ...props }) => (
    <p {...props} className={cx('text-body-regular text-text-secondary', className)}>
      {children}
    </p>
  ),
  h1: ({ className, children, ...props }) => (
    <h1
      {...props}
      className={cx('text-title-2-semibold text-text-primary', className)}
    >
      {children}
    </h1>
  ),
  h2: ({ className, children, ...props }) => (
    <h2
      {...props}
      className={cx('text-title-3-semibold text-text-primary', className)}
    >
      {children}
    </h2>
  ),
  h3: ({ className, children, ...props }) => (
    <h3
      {...props}
      className={cx('text-headline-medium text-text-primary', className)}
    >
      {children}
    </h3>
  ),
  h4: ({ className, children, ...props }) => (
    <h4
      {...props}
      className={cx('text-body-medium text-text-primary', className)}
    >
      {children}
    </h4>
  ),
  h5: ({ className, children, ...props }) => (
    <h5
      {...props}
      className={cx('text-body-medium text-text-primary', className)}
    >
      {children}
    </h5>
  ),
  h6: ({ className, children, ...props }) => (
    <h6
      {...props}
      className={cx('text-body-medium text-text-primary', className)}
    >
      {children}
    </h6>
  ),
  ul: ({ className, ...props }) => (
    <ul
      {...props}
      className={cx(
        'list-disc ps-5 text-body-regular marker:text-foreground-icon-tertiary',
        className,
      )}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      {...props}
      className={cx(
        'list-decimal ps-5 text-body-regular marker:text-foreground-icon-tertiary',
        className,
      )}
    />
  ),
  li: ({ className, ...props }) => (
    <li className={cx('ps-1', className)} {...props} />
  ),
  blockquote: ({ className, children, ...props }) => (
    <blockquote
      {...props}
      className={cx(
        'rounded-e-xl border-s-2 border-border-button-default bg-background-secondary-default px-3 py-2 italic',
        className,
      )}
    >
      {children}
    </blockquote>
  ),
  a: MarkdownLink,
  code: MarkdownCode,
  pre: ({ className, children, ...props }) => (
    <pre
      {...props}
      className={cx(
        'overflow-x-auto rounded-xl bg-background-tertiary-default p-3 text-caption-1-regular text-text-primary',
        className,
      )}
    >
      {children}
    </pre>
  ),
  hr: ({ className, ...props }) => (
    <hr {...props} className={cx('border-separator-border', className)} />
  ),
  table: MarkdownTable,
  th: ({ className, ...props }) => (
    <th
      {...props}
      className={cx(
        'border-b border-separator-border bg-background-secondary-default px-3 py-2 text-body-medium text-text-primary',
        className,
      )}
    />
  ),
  td: ({ className, ...props }) => (
    <td
      {...props}
      className={cx(
        'border-b border-separator-border px-3 py-2 text-caption-1-regular text-text-secondary',
        className,
      )}
    />
  ),
  img: ({ className, alt = '', ...props }) => (
    <img
      {...props}
      alt={alt}
      loading="lazy"
      className={cx('max-h-64 max-w-full rounded-xl object-contain', className)}
    />
  ),
  input: ({ className, ...props }) => (
    <input {...props} className={cx('me-1.5 size-3.5 align-middle', className)} />
  ),
}

/** 不执行原始 HTML、不注入 innerHTML 的 Markdown 渲染。 */
export const MarkdownContent = memo(function MarkdownContent({
  source,
  className,
}: {
  source: string
  className?: string
}) {
  if (!source.trim()) return null
  return (
    <div className={cx('flex flex-col gap-3 break-words', className)}>
      <Markdown
        frontmatter={false}
        headingIds={false}
        allowHtml={false}
        extensions={MARKDOWN_EXTENSIONS}
        components={MARKDOWN_COMPONENTS}
      >
        {source}
      </Markdown>
    </div>
  )
})
