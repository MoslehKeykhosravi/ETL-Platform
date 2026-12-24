import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Cpu, ExternalLink, Plus, Search, X } from 'lucide-react';
import {
  CATEGORY_LABELS,
  COMPONENT_REGISTRY,
  type ComponentCategory,
  type EtlComponentDefinition,
} from '../../server/domain/component-registry';
import type { ConnectionDTO } from '../../shared/types/platform';
import {
  CONNECTOR_LABELS,
  ConnectorIcon,
  normalizeConnectorType,
} from '../../shared/ui/ConnectorIcon';
import { CATEGORY_ICON_MAP, PipelineComponentIcon } from './component-icons';

interface DesignerComponentsMenuProps {
  open: boolean;
  onClose: () => void;
  connections: ConnectionDTO[];
  onSelectSourceConnection: (
    connection: ConnectionDTO,
    componentDef: EtlComponentDefinition,
  ) => void;
  onSelectDestinationConnection: (
    connection: ConnectionDTO,
    componentDef: EtlComponentDefinition,
  ) => void;
  onSelectComponent: (componentDef: EtlComponentDefinition) => void;
  onCreateConnection: () => void;
}

const REGISTRY_CATEGORY_ORDER: ComponentCategory[] = [
  'data_quality',
  'transformations',
  'custom_code',
  'utilities',
];

// Compact initial selections for high-density categories (all verified in COMPONENT_REGISTRY).
const FEATURED_COMPONENT_IDS: Partial<Record<ComponentCategory, string[]>> = {
  data_quality: ['dq_not_null', 'dq_duplicate', 'dq_dtype', 'dq_range'],
  transformations: [
    'tr_filter_rows',
    'tr_select_columns',
    'tr_rename_columns',
    'tr_join',
    'tr_aggregate',
    'tr_sort',
    'tr_cast_types',
  ],
};

function findConnectorComponent(
  category: 'sources' | 'destinations',
  connectorType: string,
): EtlComponentDefinition | undefined {
  const norm = normalizeConnectorType(connectorType);
  return COMPONENT_REGISTRY.find(
    (c) =>
      c.category === category &&
      c.requiresConnection &&
      normalizeConnectorType(c.connectionType) === norm,
  );
}

export function DesignerComponentsMenu({
  open,
  onClose,
  connections,
  onSelectSourceConnection,
  onSelectDestinationConnection,
  onSelectComponent,
  onCreateConnection,
}: DesignerComponentsMenuProps) {
  const [search, setSearch] = useState('');
  const [expandedCategories, setExpandedCategories] = useState<Partial<Record<ComponentCategory, boolean>>>({});
  const panelRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setSearch('');
    setExpandedCategories({});
    const frame = window.requestAnimationFrame(() => searchRef.current?.focus());

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (target.closest('[data-components-menu-trigger="true"]')) return;
      onClose();
    };

    window.addEventListener('keydown', handleKey);
    document.addEventListener('mousedown', handlePointerDown);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener('keydown', handleKey);
      document.removeEventListener('mousedown', handlePointerDown);
    };
  }, [open, onClose]);

  const query = search.trim().toLowerCase();

  const sourceConnections = useMemo(() => {
    return connections
      .filter((c) => c.role === 'source' || c.role === 'both')
      .map((connection) => ({
        connection,
        component: findConnectorComponent('sources', connection.type),
      }))
      .filter(
        (item): item is { connection: ConnectionDTO; component: EtlComponentDefinition } =>
          Boolean(item.component),
      )
      .filter(({ connection }) => {
        if (!query) return true;
        const engineLabel = CONNECTOR_LABELS[normalizeConnectorType(connection.type)] ?? connection.type;
        return (
          connection.name.toLowerCase().includes(query) ||
          connection.type.toLowerCase().includes(query) ||
          engineLabel.toLowerCase().includes(query) ||
          (connection.databaseName ?? '').toLowerCase().includes(query)
        );
      });
  }, [connections, query]);

  const destinationConnections = useMemo(() => {
    return connections
      .filter((c) => c.role === 'destination' || c.role === 'both')
      .map((connection) => ({
        connection,
        component: findConnectorComponent('destinations', connection.type),
      }))
      .filter(
        (item): item is { connection: ConnectionDTO; component: EtlComponentDefinition } =>
          Boolean(item.component),
      )
      .filter(({ connection }) => {
        if (!query) return true;
        const engineLabel = CONNECTOR_LABELS[normalizeConnectorType(connection.type)] ?? connection.type;
        return (
          connection.name.toLowerCase().includes(query) ||
          connection.type.toLowerCase().includes(query) ||
          engineLabel.toLowerCase().includes(query) ||
          (connection.databaseName ?? '').toLowerCase().includes(query)
        );
      });
  }, [connections, query]);

  const totalConfiguredSources = useMemo(
    () =>
      connections.filter(
        (c) =>
          (c.role === 'source' || c.role === 'both') &&
          Boolean(findConnectorComponent('sources', c.type)),
      ).length,
    [connections],
  );

  const totalConfiguredDestinations = useMemo(
    () =>
      connections.filter(
        (c) =>
          (c.role === 'destination' || c.role === 'both') &&
          Boolean(findConnectorComponent('destinations', c.type)),
      ).length,
    [connections],
  );

  const categoryGroups = useMemo(() => {
    return REGISTRY_CATEGORY_ORDER.map((category) => {
      const allItems = COMPONENT_REGISTRY.filter((c) => c.category === category);
      if (query) {
        const matched = allItems.filter(
          (c) =>
            c.name.toLowerCase().includes(query) ||
            c.shortDescription.toLowerCase().includes(query) ||
            CATEGORY_LABELS[category].toLowerCase().includes(query),
        );
        return {
          category,
          items: matched,
          totalCount: allItems.length,
          canToggleAll: false,
          isExpanded: true,
        };
      }

      const featuredIds = FEATURED_COMPONENT_IDS[category];
      const isExpanded = Boolean(expandedCategories[category]);
      if (featuredIds && featuredIds.length > 0 && allItems.length > featuredIds.length) {
        const featuredItems = featuredIds
          .map((id) => allItems.find((item) => item.id === id))
          .filter((item): item is EtlComponentDefinition => Boolean(item));
        return {
          category,
          items: isExpanded ? allItems : featuredItems,
          totalCount: allItems.length,
          canToggleAll: featuredItems.length < allItems.length,
          isExpanded,
        };
      }

      return {
        category,
        items: allItems,
        totalCount: allItems.length,
        canToggleAll: false,
        isExpanded: true,
      };
    }).filter((group) => group.items.length > 0);
  }, [query, expandedCategories]);

  if (!open) return null;

  const hasAnyResults =
    sourceConnections.length > 0 ||
    destinationConnections.length > 0 ||
    categoryGroups.length > 0 ||
    (!query && (totalConfiguredSources === 0 || totalConfiguredDestinations === 0));

  const SourcesIcon = CATEGORY_ICON_MAP.sources;
  const DestinationsIcon = CATEGORY_ICON_MAP.destinations;

  const renderConnectionSection = (
    role: 'sources' | 'destinations',
    title: string,
    Icon: typeof SourcesIcon,
    accentClass: string,
    items: Array<{ connection: ConnectionDTO; component: EtlComponentDefinition }>,
    totalConfigured: number,
  ) => {
    if (query && items.length === 0) return null;

    return (
      <section className="space-y-1.5">
        <div className="flex items-center justify-between gap-2 px-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <Icon className={`w-3.5 h-3.5 shrink-0 ${accentClass}`} strokeWidth={1.8} />
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted">
              {title}
            </h3>
            <span className="text-[10.5px] text-ink-subtle tabular-nums">({items.length})</span>
          </div>
          {totalConfigured > 0 && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateConnection();
              }}
              className="inline-flex items-center gap-1 text-[10.5px] font-medium text-accent-ink hover:underline cursor-pointer"
            >
              Manage
              <ExternalLink className="w-2.5 h-2.5" strokeWidth={1.75} />
            </button>
          )}
        </div>

        {items.length === 0 ? (
          <div className="rounded-[var(--gradian-radius-sm)] border border-dashed border-line bg-surface-subtle/70 px-3 py-2.5 flex items-center justify-between gap-3">
            <p className="text-[11.5px] text-ink-muted">
              {role === 'sources'
                ? 'No source connections configured yet.'
                : 'No destination connections configured yet.'}
            </p>
            <button
              type="button"
              onClick={() => {
                onClose();
                onCreateConnection();
              }}
              className="inline-flex items-center gap-1 shrink-0 rounded-[var(--gradian-radius-sm)] border border-line bg-surface px-2 py-1 text-[11px] font-medium text-accent-ink hover:border-[var(--gradian-primary-border)] hover:bg-accent-soft transition-colors cursor-pointer"
            >
              <Plus className="w-3 h-3" strokeWidth={2} />
              Create connection
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
            {items.map(({ connection, component }) => {
              const engineLabel =
                CONNECTOR_LABELS[normalizeConnectorType(connection.type)] ?? connection.type;
              return (
                <button
                  key={`${role}-${connection.id}`}
                  type="button"
                  onClick={() => {
                    if (role === 'sources') {
                      onSelectSourceConnection(connection, component);
                    } else {
                      onSelectDestinationConnection(connection, component);
                    }
                    onClose();
                  }}
                  className="group w-full text-start px-2.5 py-2 rounded-[var(--gradian-radius-sm)] border border-line/80 bg-surface hover:border-[var(--gradian-primary-border)] hover:bg-accent-soft transition-colors cursor-pointer flex items-center gap-2.5 min-w-0"
                >
                  <ConnectorIcon type={connection.type} className="w-6 h-6 shrink-0" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold text-ink group-hover:text-accent-ink truncate">
                      {connection.name}
                    </p>
                    <p className="text-[10.5px] text-ink-muted truncate">
                      {engineLabel}
                      {connection.databaseName ? ` · ${connection.databaseName}` : ''}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    );
  };

  return (
    <div
      ref={panelRef}
      role="dialog"
      aria-label="Components"
      className="meridian-popover-enter absolute top-2.5 start-3 z-40 w-[min(560px,calc(100%-1.5rem))] max-h-[min(560px,calc(100%-1.5rem))] flex flex-col rounded-[var(--gradian-radius-popover)] border border-line bg-surface shadow-[var(--gradian-shadow-popover)] overflow-hidden"
    >
      {/* Header & Search */}
      <div className="px-3.5 py-2.5 border-b border-line bg-surface-subtle space-y-2 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Cpu className="w-4 h-4 text-accent-ink shrink-0" strokeWidth={1.75} />
            <h2 className="text-[length:var(--gradian-fs-card-title)] font-semibold text-ink truncate">
              Components
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            title="Close"
            aria-label="Close components menu"
            className="w-6 h-6 rounded-[var(--gradian-radius-sm)] inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-surface-muted transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" strokeWidth={1.8} />
          </button>
        </div>

        <div className="relative">
          <Search
            className="w-3.5 h-3.5 text-ink-subtle absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            strokeWidth={1.7}
          />
          <input
            ref={searchRef}
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search connections and components..."
            className="w-full h-8 ps-8 pe-3 rounded-[var(--gradian-radius-sm)] border border-line bg-surface text-[12px] text-ink placeholder:text-ink-subtle focus:outline-none focus:border-[var(--gradian-primary-border)] focus:ring-2 focus:ring-violet-500/20"
          />
        </div>
      </div>

      {/* Categorized Body */}
      <div className="flex-1 overflow-y-auto p-3 space-y-3.5 min-h-0">
        {!hasAnyResults ? (
          <p className="py-10 text-center text-xs text-ink-muted">
            No matching connections or components found.
          </p>
        ) : (
          <>
            {renderConnectionSection(
              'sources',
              'Sources',
              SourcesIcon,
              'text-blue-600 dark:text-blue-400',
              sourceConnections,
              totalConfiguredSources,
            )}

            {renderConnectionSection(
              'destinations',
              'Destinations',
              DestinationsIcon,
              'text-emerald-600 dark:text-emerald-400',
              destinationConnections,
              totalConfiguredDestinations,
            )}

            {categoryGroups.map(({ category, items, totalCount, canToggleAll, isExpanded }) => {
              const Icon = CATEGORY_ICON_MAP[category];
              const accentClass =
                category === 'data_quality'
                  ? 'text-teal-600 dark:text-teal-400'
                  : category === 'transformations'
                    ? 'text-violet-600 dark:text-violet-400'
                    : category === 'custom_code'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-ink-muted';

              return (
                <section key={category} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Icon className={`w-3.5 h-3.5 shrink-0 ${accentClass}`} strokeWidth={1.8} />
                      <h3 className="text-[11px] font-semibold uppercase tracking-[0.04em] text-ink-muted">
                        {CATEGORY_LABELS[category]}
                      </h3>
                      <span className="text-[10.5px] text-ink-subtle tabular-nums">
                        ({canToggleAll && !isExpanded ? `${items.length}/${totalCount}` : items.length})
                      </span>
                    </div>

                    {canToggleAll && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedCategories((prev) => ({
                            ...prev,
                            [category]: !prev[category],
                          }))
                        }
                        className="inline-flex items-center gap-1 text-[10.5px] font-medium text-accent-ink hover:underline cursor-pointer shrink-0"
                      >
                        {isExpanded ? (
                          <>
                            <span>Show Less</span>
                            <ChevronUp className="w-3 h-3" strokeWidth={1.85} />
                          </>
                        ) : (
                          <>
                            <span>View All</span>
                            <ChevronDown className="w-3 h-3" strokeWidth={1.85} />
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {items.map((comp) => (
                      <button
                        key={comp.id}
                        type="button"
                        title={comp.shortDescription}
                        onClick={() => {
                          onSelectComponent(comp);
                          onClose();
                        }}
                        className="group w-full text-start px-2.5 py-2 rounded-[var(--gradian-radius-sm)] border border-line/80 bg-surface hover:border-[var(--gradian-primary-border)] hover:bg-accent-soft transition-colors cursor-pointer flex items-start gap-2.5 min-w-0"
                      >
                        <PipelineComponentIcon
                          componentId={comp.id}
                          category={comp.category}
                          size="sm"
                          className="mt-0.5 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-[12px] font-semibold text-ink group-hover:text-accent-ink truncate">
                            {comp.name}
                          </p>
                          <p className="text-[10.5px] text-ink-muted line-clamp-1 mt-0.5">
                            {comp.shortDescription}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </section>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
