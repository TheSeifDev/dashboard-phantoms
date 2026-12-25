import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from './cn.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  loading?: boolean;
  leading?: ReactNode;
}

export function Button({ variant = 'primary', loading = false, leading, className, children, disabled, ...props }: ButtonProps) {
  return (
    <button
      {...props}
      type={props.type ?? 'button'}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cn('phantoms-button', `phantoms-button--${variant}`, className)}
    >
      {leading}
      <span>{children}</span>
    </button>
  );
}

