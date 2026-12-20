import React from 'react';

interface KpiCardProps {
  label: string;
  value: string;
  detail?: string;
  onClick?: () => void;
}

export function KpiCard({ label, value, detail, onClick }: KpiCardProps) {
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`text-start w-full bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 transition-colors ${
        onClick
          ? 'cursor-pointer hover:border-violet-300 dark:hover:border-violet-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-500/40'
          : ''
      }`}
    >
      <p className="text-xs font-medium text-slate-500 dark:text-slate-400 truncate">{label}</p>
      <p className="mt-2 text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 tabular-nums font-mono">
        {value}
      </p>
      {detail && (
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 truncate">{detail}</p>
      )}
    </Wrapper>
  );
}
