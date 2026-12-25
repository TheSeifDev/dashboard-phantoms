import type { HTMLAttributes } from 'react';
import { cn } from './cn.ts';

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';

export interface StatusBadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: StatusTone;
}

export function StatusBadge({ tone = 'neutral', className, ...props }: StatusBadgeProps) {
  return <span {...props} className={cn('phantoms-status-badge', `phantoms-status-badge--${tone}`, className)} />;
}

