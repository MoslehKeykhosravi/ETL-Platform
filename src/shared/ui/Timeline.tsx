import type { ComponentType, ReactNode } from 'react';
import { IconBadge, type IconBadgeSize } from './IconBadge';
import type { SemanticTone } from './semantic-colors';

export type TimelineStatus = 'idle' | 'active' | 'done' | 'error';

export interface TimelineItem {
  id: string;
  title: string;
  detail?: string;
  timestamp?: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number }>;
  tone: SemanticTone;
  status?: TimelineStatus;
}

interface TimelineProps {
  items: TimelineItem[];
  orientation?: 'horizontal' | 'vertical';
  size?: IconBadgeSize;
  className?: string;
  onSelect?: (id: string) => void;
  selectedId?: string;
  onDark?: boolean;
}

function statusRing(status: TimelineStatus | undefined): string {
  if (status === 'active') return 'ring-2 ring-violet-400/70 ring-offset-2 ring-offset-surface timeline-node-active';
  if (status === 'done') return 'ring-2 ring-emerald-400/55 ring-offset-1 ring-offset-surface';
  if (status === 'error') return 'ring-2 ring-rose-400/70 ring-offset-1 ring-offset-surface';
  return '';
}

function connectorClass(status: TimelineStatus | undefined, onDark: boolean): string {
  if (status === 'done') return 'timeline-flow timeline-flow-done';
  if (status === 'active') return 'timeline-flow timeline-flow-active';
  return onDark ? 'bg-white/20' : 'bg-line';
}

export function Timeline({
  items,
  orientation = 'vertical',
  size = 'md',
  className = '',
  onSelect,
  selectedId,
  onDark = false,
}: TimelineProps) {
  const titleClass = onDark ? 'text-white' : 'text-ink';
  const detailClass = onDark ? 'text-white/65' : 'text-ink-muted';

  if (orientation === 'horizontal') {
    return (
      <ol className={`flex flex-wrap items-start gap-2 ${className}`}>
        {items.map((item, index) => {
          const selected = selectedId === item.id;
          const body = (
            <>
              <IconBadge
                icon={item.icon}
                tone={item.tone}
                size={size}
                onDark={onDark}
                interactive
                className={statusRing(item.status)}
              />
              <span className={`mt-1.5 text-[11px] font-semibold text-center leading-tight ${titleClass}`}>{item.title}</span>
              {item.detail && (
                <span className={`text-[10px] text-center leading-snug line-clamp-2 ${detailClass}`}>{item.detail}</span>
              )}
            </>
          );
          return (
            <li key={item.id} className="flex items-start gap-2 min-w-0">
              {onSelect ? (
                <button
                  type="button"
                  onClick={() => onSelect(item.id)}
                  className={`flex flex-col items-center w-[92px] rounded-2xl px-1.5 py-1.5 cursor-pointer transition-colors ${
                    selected ? 'bg-white/10' : onDark ? 'hover:bg-white/8' : 'hover:bg-surface-hover'
                  }`}
                >
                  {body}
                </button>
              ) : (
                <div className="flex flex-col items-center w-[92px] px-1.5 py-1.5">{body}</div>
              )}
              {index < items.length - 1 && (
                <span
                  className={`mt-4 h-0.5 w-6 sm:w-8 shrink-0 rounded-full ${connectorClass(item.status, onDark)}`}
                  aria-hidden="true"
                />
              )}
            </li>
          );
        })}
      </ol>
    );
  }

  return (
    <ol className={`space-y-0 ${className}`}>
      {items.map((item, index) => {
        const selected = selectedId === item.id;
        const row: ReactNode = (
          <>
            <div className="flex flex-col items-center shrink-0">
              <IconBadge
                icon={item.icon}
                tone={item.tone}
                size={size}
                interactive
                className={statusRing(item.status)}
              />
              {index < items.length - 1 && (
                <span
                  className={`w-0.5 flex-1 min-h-[18px] mt-1 rounded-full ${connectorClass(item.status, false)}`}
                  aria-hidden="true"
                />
              )}
            </div>
            <div className={`min-w-0 pb-4 ${index === items.length - 1 ? 'pb-0' : ''}`}>
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="text-[12.5px] font-semibold text-ink leading-tight">{item.title}</p>
                {item.timestamp && <span className="text-[10px] font-mono text-ink-muted tabular-nums">{item.timestamp}</span>}
              </div>
              {item.detail && <p className="text-[11px] text-ink-muted mt-0.5 leading-relaxed">{item.detail}</p>}
            </div>
          </>
        );

        return (
          <li key={item.id}>
            {onSelect ? (
              <button
                type="button"
                onClick={() => onSelect(item.id)}
                className={`w-full flex items-start gap-3 text-start rounded-2xl px-1 py-0.5 cursor-pointer ${
                  selected ? 'bg-accent-soft/70' : 'hover:bg-surface-hover'
                }`}
              >
                {row}
              </button>
            ) : (
              <div className="flex items-start gap-3 px-1 py-0.5">{row}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}
