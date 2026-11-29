import type { ComponentProps } from 'react';

import { cn } from './cn.js';

/** Native label; use `htmlFor` with the control's `id` (docs/stack.md §11). */
export function Label({ className, ...props }: ComponentProps<'label'>) {
  return <label className={cn('text-sm leading-none font-medium', className)} {...props} />;
}
