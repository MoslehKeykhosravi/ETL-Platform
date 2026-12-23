import { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Languages } from 'lucide-react';
import type { Locale } from '../types/platform';

const LANGUAGE_OPTIONS: ReadonlyArray<{ code: Locale; native: string }> = [
  { code: 'en', native: 'English' },
  { code: 'fa', native: 'فارسی' },
];

interface LanguageSelectorProps {
  locale: Locale;
  onChange: (locale: Locale) => void;
  placement?: 'up' | 'down';
  align?: 'start' | 'end';
  variant?: 'pill' | 'row';
  label?: string;
}

export function LanguageSelector({
  locale,
  onChange,
  placement = 'down',
  align = 'end',
  variant = 'pill',
  label = 'Language',
}: LanguageSelectorProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const current = LANGUAGE_OPTIONS.find((opt) => opt.code === locale) ?? LANGUAGE_OPTIONS[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const menuPosition =
    placement === 'up'
      ? 'bottom-[calc(100%+8px)] origin-bottom'
      : 'top-[calc(100%+8px)] origin-top';
  const menuAlign = align === 'start' ? 'start-0' : 'end-0';

  return (
    <div ref={rootRef} className={`relative ${variant === 'row' ? 'w-full' : ''}`}>
      {variant === 'row' ? (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label={label}
          className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl text-start hover:bg-surface-hover transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/30"
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            <Languages className="w-4 h-4 text-ink-secondary shrink-0" strokeWidth={1.65} aria-hidden="true" />
            <span className="min-w-0">
              <span className="block text-[length:var(--gradian-fs-table-body)] font-semibold text-ink">{label}</span>
              <span className="block text-[11px] text-ink-muted mt-0.5">{current.native}</span>
            </span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-ink-subtle shrink-0 transition-transform duration-200 ${open ? 'rotate-180' : ''}`}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((prev) => !prev)}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-label="Select language"
          className="h-11 min-w-[138px] px-4 rounded-full border border-slate-200/90 dark:border-white/14 bg-white/95 dark:bg-white/[0.05] inline-flex items-center justify-between gap-2.5 text-[13px] font-medium text-slate-700 dark:text-slate-200 shadow-[0_2px_10px_-4px_rgba(16,17,22,0.12)] dark:shadow-[0_4px_14px_-4px_rgba(0,0,0,0.55)] hover:border-violet-300 dark:hover:border-violet-400/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/45 transition-all duration-200 cursor-pointer"
        >
          <span className="inline-flex items-center gap-2">
            <Languages className="w-4 h-4 text-slate-500 dark:text-slate-400" strokeWidth={1.7} aria-hidden="true" />
            <span>{current.native}</span>
          </span>
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 dark:text-slate-500 transition-transform duration-200 ${
              open ? 'rotate-180' : ''
            }`}
            strokeWidth={1.9}
            aria-hidden="true"
          />
        </button>
      )}

      <div
        role="listbox"
        aria-label="Language options"
        aria-hidden={!open}
        className={`absolute ${menuAlign} ${menuPosition} z-30 w-40 rounded-2xl border border-slate-200/90 dark:border-white/12 bg-white/98 dark:bg-[#13111c]/98 p-1.5 backdrop-blur-md shadow-[0_16px_40px_-14px_rgba(16,17,22,0.22)] dark:shadow-[0_20px_48px_-14px_rgba(0,0,0,0.75)] transition-all duration-200 ${
          open ? 'opacity-100 scale-100 pointer-events-auto' : 'opacity-0 scale-95 pointer-events-none invisible'
        }`}
      >
        {LANGUAGE_OPTIONS.map((opt) => {
          const active = opt.code === locale;
          return (
            <button
              key={opt.code}
              type="button"
              role="option"
              aria-selected={active}
              onClick={() => {
                onChange(opt.code);
                setOpen(false);
              }}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-[13px] transition-colors cursor-pointer ${
                active
                  ? 'bg-violet-50 text-violet-700 dark:bg-violet-500/18 dark:text-violet-200 font-medium'
                  : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100/80 dark:hover:bg-white/[0.06]'
              }`}
            >
              <span>{opt.native}</span>
              {active && <Check className="w-3.5 h-3.5" strokeWidth={2.2} aria-hidden="true" />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
