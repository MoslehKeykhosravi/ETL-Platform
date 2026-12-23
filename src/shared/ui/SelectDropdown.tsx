import React, { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

interface SelectDropdownProps<T extends string = string> {
  value: T;
  onChange: (value: T) => void;
  options: SelectOption<T>[];
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
}

/**
 * Custom Gradian floating dropdown popover with exact lavender hover state
 * (#F4F2FE / #5B21B6), crisp hairline border, checkmark indicator, and full
 * keyboard + RTL support.
 */
export function SelectDropdown<T extends string = string>({
  value,
  onChange,
  options,
  placeholder = 'Select...',
  ariaLabel,
  className = '',
  size = 'md',
  disabled = false,
}: SelectDropdownProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const selected = options.find((opt) => opt.value === value);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const heightClass =
    size === 'sm'
      ? 'h-[var(--gradian-control-h-sm)] px-2.5 text-[length:var(--gradian-fs-btn-sm)]'
      : 'h-[var(--gradian-control-h)] px-3 text-[length:var(--gradian-fs-input)]';

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        className={`w-full inline-flex items-center justify-between gap-2 rounded-[var(--gradian-radius-control)] border bg-surface text-ink font-medium transition-all duration-150 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/25 ${
          open
            ? 'border-violet-400 dark:border-violet-500/70 ring-2 ring-violet-500/15'
            : 'border-line hover:border-line-strong'
        } ${heightClass}`}
      >
        <span className={`truncate ${selected ? 'text-ink' : 'text-ink-subtle'}`}>
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-ink-subtle shrink-0 transition-transform duration-150 ${
            open ? 'rotate-180 text-violet-600 dark:text-violet-400' : ''
          }`}
          strokeWidth={1.75}
          aria-hidden="true"
        />
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute start-0 mt-1.5 min-w-[200px] w-full max-h-64 overflow-y-auto rounded-[var(--gradian-radius-popover)] border border-line bg-surface p-1.5 z-[var(--gradian-z-dropdown)] shadow-[var(--gradian-shadow-popover)]"
        >
          {options.map((opt) => {
            const isSelected = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={isSelected}>
                <button
                  type="button"
                  onClick={() => {
                    onChange(opt.value);
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[10px] text-start text-[length:var(--gradian-fs-input)] transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-accent-soft text-accent-ink font-medium'
                      : 'text-ink-secondary hover:bg-accent-soft/85 hover:text-accent-ink'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="truncate leading-snug">{opt.label}</p>
                    {opt.description && (
                      <p className="text-[length:var(--gradian-fs-badge)] text-ink-muted truncate mt-0.5">{opt.description}</p>
                    )}
                  </div>
                  {isSelected && (
                    <Check className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" strokeWidth={2} />
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
