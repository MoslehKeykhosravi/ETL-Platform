import React from 'react';

type Variant = 'primary' | 'obsidian' | 'secondary' | 'outlineAccent' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

const variantClasses: Record<Variant, string> = {
  primary:
    'bg-violet-600 text-white hover:bg-violet-700 dark:bg-violet-500 dark:hover:bg-violet-400 border border-transparent shadow-[var(--gradian-shadow-primary)]',
  obsidian:
    'bg-obsidian text-[var(--gradian-obsidian-fg)] hover:bg-[var(--gradian-obsidian-hover)] border border-transparent shadow-[var(--gradian-shadow-active-nav)]',
  secondary:
    'bg-surface text-ink-secondary hover:bg-surface-hover hover:text-ink hover:border-line-strong border border-line shadow-[0_1px_2px_rgba(16,17,22,0.03)]',
  outlineAccent:
    'bg-surface text-accent-ink hover:bg-accent-soft border border-[var(--gradian-primary-border)] shadow-[0_1px_2px_rgba(124,58,237,0.06)]',
  ghost:
    'bg-transparent text-ink-muted hover:bg-surface-muted hover:text-ink border border-transparent',
  danger:
    'bg-rose-600 text-white hover:bg-rose-700 border border-transparent dark:bg-rose-600 dark:hover:bg-rose-500 shadow-[0_2px_10px_-2px_rgba(225,29,72,0.35)]',
};

const sizeClasses: Record<Size, string> = {
  sm: 'h-[var(--gradian-control-h-sm)] px-3 text-[length:var(--gradian-fs-btn-sm)] gap-1.5',
  md: 'h-[var(--gradian-control-h)] px-3.5 text-[length:var(--gradian-fs-btn)] gap-1.5',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className = '',
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-full font-medium whitespace-nowrap shrink-0 transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/35 ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
      {...props}
    />
  );
}
