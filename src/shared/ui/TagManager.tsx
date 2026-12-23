import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Plus, Tag as TagIcon, X } from 'lucide-react';
import type { TagDTO, TagEntityType } from '../types/platform';
import { SEMANTIC_TONES, TAG_COLOR_PALETTE, resolveSemanticTone } from './semantic-colors';

interface TagChipProps {
  name: string;
  color?: string | null;
  size?: 'xs' | 'sm';
  onRemove?: () => void;
  onClick?: () => void;
  active?: boolean;
  className?: string;
}

export function TagChip({
  name,
  color,
  size = 'xs',
  onRemove,
  onClick,
  active = false,
  className = '',
}: TagChipProps) {
  const tone = SEMANTIC_TONES[resolveSemanticTone(color)];
  const padClass = size === 'sm' ? 'h-6 px-2 text-[11px] gap-1.5' : 'h-5 px-1.5 text-[10px] gap-1';
  const dotClass = size === 'sm' ? 'w-1.5 h-1.5' : 'w-1.5 h-1.5';

  const baseClass = `inline-flex items-center rounded-md border font-medium whitespace-nowrap shrink-0 transition-colors ${padClass} ${tone.softBadge} ${
    active ? 'ring-1.5 ring-violet-500/45' : ''
  } ${onClick ? 'cursor-pointer hover:brightness-95 dark:hover:brightness-110' : ''} ${className}`;

  if (onClick && !onRemove) {
    return (
      <button type="button" onClick={onClick} className={baseClass}>
        <span className={`rounded-full shrink-0 ${dotClass} ${tone.dot}`} aria-hidden="true" />
        <span className="truncate max-w-[120px]">{name}</span>
      </button>
    );
  }

  return (
    <span className={baseClass}>
      <span className={`rounded-full shrink-0 ${dotClass} ${tone.dot}`} aria-hidden="true" />
      <span className="truncate max-w-[120px]">{name}</span>
      {onRemove && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          aria-label={`Remove tag ${name}`}
          className="rounded-sm hover:bg-black/10 dark:hover:bg-white/15 p-0.5 cursor-pointer transition-colors"
        >
          <X className="w-2.5 h-2.5" strokeWidth={2.2} />
        </button>
      )}
    </span>
  );
}

interface TagListProps {
  tags?: TagDTO[] | null;
  maxVisible?: number;
  size?: 'xs' | 'sm';
  onRemove?: (tag: TagDTO) => void;
  onAddClick?: () => void;
  emptyLabel?: string;
}

export function TagList({
  tags,
  maxVisible = 3,
  size = 'xs',
  onRemove,
  emptyLabel = '—',
}: TagListProps) {
  const safeTags = tags ?? [];
  if (safeTags.length === 0) {
    return <span className="text-[11px] text-ink-subtle">{emptyLabel}</span>;
  }
  const visible = safeTags.slice(0, maxVisible);
  const hiddenCount = Math.max(0, safeTags.length - visible.length);

  return (
    <div className="flex flex-wrap items-center gap-1 min-w-0">
      {visible.map((tag) => (
        <TagChip
          key={tag.id}
          name={tag.name}
          color={tag.color}
          size={size}
          onRemove={onRemove ? () => onRemove(tag) : undefined}
        />
      ))}
      {hiddenCount > 0 && (
        <span
          className="inline-flex items-center h-5 px-1.5 rounded-md border border-line bg-surface-muted text-[10px] font-medium text-ink-muted tabular-nums"
          title={safeTags
            .slice(maxVisible)
            .map((t) => t.name)
            .join(', ')}
        >
          +{hiddenCount}
        </span>
      )}
    </div>
  );
}

interface TagPickerProps {
  entityType: TagEntityType;
  entityId: number;
  availableTags: TagDTO[];
  assignedTags: TagDTO[];
  onAssign: (tagId: number, entityType: TagEntityType, entityId: number) => Promise<void>;
  onUnassign: (tagId: number, entityType: TagEntityType, entityId: number) => Promise<void>;
  onCreateTag: (payload: { name: string; color: string }) => Promise<TagDTO | null>;
  compact?: boolean;
  align?: 'start' | 'end';
}

export function TagPicker({
  entityType,
  entityId,
  availableTags,
  assignedTags,
  onAssign,
  onUnassign,
  onCreateTag,
  compact = true,
  align = 'end',
}: TagPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [newColor, setNewColor] = useState<string>('violet');
  const [busy, setBusy] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [open]);

  const assignedIds = useMemo(() => new Set(assignedTags.map((t) => t.id)), [assignedTags]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return availableTags;
    return availableTags.filter((t) => t.name.toLowerCase().includes(q));
  }, [availableTags, query]);

  const exactMatch = availableTags.some(
    (t) => t.name.trim().toLowerCase() === query.trim().toLowerCase(),
  );

  const handleToggle = async (tag: TagDTO) => {
    if (busy) return;
    setBusy(true);
    try {
      if (assignedIds.has(tag.id)) {
        await onUnassign(tag.id, entityType, entityId);
      } else {
        await onAssign(tag.id, entityType, entityId);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    const name = query.trim();
    if (!name || busy) return;
    setBusy(true);
    try {
      const created = await onCreateTag({ name, color: newColor });
      if (created) {
        await onAssign(created.id, entityType, entityId);
        setQuery('');
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={wrapperRef} className="relative inline-flex">
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title="Manage tags"
        aria-label="Manage tags"
        className={`inline-flex items-center justify-center rounded-md border border-dashed border-line text-ink-muted hover:text-ink hover:border-violet-400 hover:bg-accent-soft/60 transition-colors cursor-pointer ${
          compact ? 'w-5 h-5' : 'h-6 px-2 gap-1 text-[11px] font-medium'
        }`}
      >
        {compact ? (
          <Plus className="w-3 h-3" strokeWidth={2} />
        ) : (
          <>
            <TagIcon className="w-3 h-3" strokeWidth={1.75} />
            <span>Tags</span>
          </>
        )}
      </button>

      {open && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`absolute top-full mt-1.5 z-50 w-60 rounded-xl border border-line bg-surface shadow-[var(--gradian-shadow-dropdown)] p-2.5 flex flex-col gap-2 ${
            align === 'end' ? 'end-0' : 'start-0'
          }`}
        >
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search or create tag..."
            className="w-full h-8 px-2.5 rounded-lg border border-line bg-surface-subtle text-xs text-ink placeholder:text-ink-subtle focus:outline-none focus:border-violet-400"
            autoFocus
          />

          <div className="max-h-40 overflow-y-auto flex flex-col gap-0.5">
            {filtered.map((tag) => {
              const checked = assignedIds.has(tag.id);
              const tone = SEMANTIC_TONES[resolveSemanticTone(tag.color)];
              return (
                <button
                  key={tag.id}
                  type="button"
                  disabled={busy}
                  onClick={() => handleToggle(tag)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg text-xs text-ink-secondary hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-50"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <span className={`w-2 h-2 rounded-full shrink-0 ${tone.dot}`} />
                    <span className="truncate">{tag.name}</span>
                  </span>
                  {checked && (
                    <Check className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" strokeWidth={2.2} />
                  )}
                </button>
              );
            })}
            {filtered.length === 0 && !query.trim() && (
              <p className="text-[11px] text-ink-subtle px-2 py-2 text-center">No tags created yet.</p>
            )}
          </div>

          {query.trim() && !exactMatch && (
            <div className="pt-2 border-t border-line-subtle flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {TAG_COLOR_PALETTE.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-label={c.label}
                    onClick={() => setNewColor(c.id)}
                    className={`w-4 h-4 rounded-full cursor-pointer transition-transform ${
                      newColor === c.id ? 'ring-2 ring-offset-1 ring-ink scale-110' : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: c.swatch }}
                  />
                ))}
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleCreate}
                className="w-full h-7.5 px-2.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-xs font-medium flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
              >
                <Plus className="w-3.5 h-3.5" strokeWidth={1.9} />
                <TagIcon className="w-3.5 h-3.5" strokeWidth={1.7} />
                <span className="truncate">Create &ldquo;{query.trim()}&rdquo;</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface TagFilterBarProps {
  tags: TagDTO[];
  selectedTagId: number | null;
  onSelect: (tagId: number | null) => void;
  className?: string;
}

export function TagFilterBar({
  tags,
  selectedTagId,
  onSelect,
  className = '',
}: TagFilterBarProps) {
  if (tags.length === 0) return null;
  return (
    <div className={`flex flex-wrap items-center gap-1.5 ${className}`}>
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted me-1">
        <TagIcon className="w-3 h-3" strokeWidth={1.75} />
        Tags:
      </span>
      <button
        type="button"
        onClick={() => onSelect(null)}
        className={`h-5.5 px-2 rounded-md border text-[10px] font-medium transition-colors cursor-pointer ${
          selectedTagId === null
            ? 'bg-accent-soft border-violet-300/70 dark:border-violet-500/40 text-accent-ink'
            : 'bg-surface border-line text-ink-muted hover:text-ink'
        }`}
      >
        All
      </button>
      {tags.slice(0, 12).map((tag) => (
        <TagChip
          key={tag.id}
          name={tag.name}
          color={tag.color}
          active={selectedTagId === tag.id}
          onClick={() => onSelect(selectedTagId === tag.id ? null : tag.id)}
        />
      ))}
    </div>
  );
}
