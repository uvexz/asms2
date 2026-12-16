"use client";

import type { ComponentProps, ReactElement, ReactNode } from "react";
import { Focusable } from "react-aria-components";
import { Tooltip, TooltipTrigger } from "#/components/base/tooltip/tooltip";

/**
 * Wraps a plain DOM button/control in a BoardUI tooltip.
 *
 * React Aria's TooltipTrigger communicates with its trigger through
 * FocusableContext, so plain `<button>` elements need the `Focusable`
 * adapter (React Aria components such as AriaButton consume the context
 * themselves).
 */
export function WithTooltip({
  content,
  children,
  delay = 300,
}: {
  content?: ReactNode;
  children: ReactElement;
  delay?: number;
}) {
  if (content === undefined || content === null || content === false || content === "") {
    return children;
  }

  return (
    <TooltipTrigger delay={delay}>
      <Focusable>{children as ComponentProps<typeof Focusable>["children"]}</Focusable>
      <Tooltip>{content}</Tooltip>
    </TooltipTrigger>
  );
}
