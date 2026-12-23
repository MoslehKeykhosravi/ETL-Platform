import type { ComponentCategory } from '../../server/domain/component-registry';

/**
 * Centralized semantic color system for Meridian.
 * Keeps dashboard circular icon badges, pipeline role legends, status accents,
 * and persistent tags cohesive in both light and dark modes.
 */
export type SemanticTone =
  | 'violet'
  | 'blue'
  | 'green'
  | 'red'
  | 'orange'
  | 'cyan'
  | 'amber'
  | 'indigo'
  | 'teal'
  | 'sky'
  | 'slate';

export interface SemanticToneClasses {
  iconCircle: string;
  iconColor: string;
  dot: string;
  softBadge: string;
  borderAccent: string;
  accentBar: string;
}

export const SEMANTIC_TONES: Record<SemanticTone, SemanticToneClasses> = {
  violet: {
    iconCircle: 'bg-violet-100/90 dark:bg-violet-500/18 border border-violet-200/80 dark:border-violet-500/30',
    iconColor: 'text-violet-600 dark:text-violet-300',
    dot: 'bg-violet-500',
    softBadge: 'bg-violet-50 text-violet-700 border-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
    borderAccent: 'border-violet-200/85 dark:border-violet-500/35',
    accentBar: 'bg-violet-500',
  },
  blue: {
    iconCircle: 'bg-blue-100/90 dark:bg-blue-500/18 border border-blue-200/80 dark:border-blue-500/30',
    iconColor: 'text-blue-600 dark:text-blue-300',
    dot: 'bg-blue-500',
    softBadge: 'bg-blue-50 text-blue-700 border-blue-200/80 dark:bg-blue-500/15 dark:text-blue-300 dark:border-blue-500/30',
    borderAccent: 'border-blue-200/85 dark:border-blue-500/35',
    accentBar: 'bg-blue-500',
  },
  green: {
    iconCircle: 'bg-emerald-100/90 dark:bg-emerald-500/18 border border-emerald-200/80 dark:border-emerald-500/30',
    iconColor: 'text-emerald-600 dark:text-emerald-300',
    dot: 'bg-emerald-500',
    softBadge: 'bg-emerald-50 text-emerald-700 border-emerald-200/80 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30',
    borderAccent: 'border-emerald-200/85 dark:border-emerald-500/35',
    accentBar: 'bg-emerald-500',
  },
  red: {
    iconCircle: 'bg-rose-100/90 dark:bg-rose-500/18 border border-rose-200/80 dark:border-rose-500/30',
    iconColor: 'text-rose-600 dark:text-rose-300',
    dot: 'bg-rose-500',
    softBadge: 'bg-rose-50 text-rose-700 border-rose-200/80 dark:bg-rose-500/15 dark:text-rose-300 dark:border-rose-500/30',
    borderAccent: 'border-rose-200/85 dark:border-rose-500/35',
    accentBar: 'bg-rose-500',
  },
  orange: {
    iconCircle: 'bg-orange-100/90 dark:bg-orange-500/18 border border-orange-200/80 dark:border-orange-500/30',
    iconColor: 'text-orange-600 dark:text-orange-300',
    dot: 'bg-orange-500',
    softBadge: 'bg-orange-50 text-orange-700 border-orange-200/80 dark:bg-orange-500/15 dark:text-orange-300 dark:border-orange-500/30',
    borderAccent: 'border-orange-200/85 dark:border-orange-500/35',
    accentBar: 'bg-orange-500',
  },
  cyan: {
    iconCircle: 'bg-cyan-100/90 dark:bg-cyan-500/18 border border-cyan-200/80 dark:border-cyan-500/30',
    iconColor: 'text-cyan-600 dark:text-cyan-300',
    dot: 'bg-cyan-500',
    softBadge: 'bg-cyan-50 text-cyan-700 border-cyan-200/80 dark:bg-cyan-500/15 dark:text-cyan-300 dark:border-cyan-500/30',
    borderAccent: 'border-cyan-200/85 dark:border-cyan-500/35',
    accentBar: 'bg-cyan-500',
  },
  amber: {
    iconCircle: 'bg-amber-100/90 dark:bg-amber-500/18 border border-amber-200/80 dark:border-amber-500/30',
    iconColor: 'text-amber-600 dark:text-amber-300',
    dot: 'bg-amber-500',
    softBadge: 'bg-amber-50 text-amber-700 border-amber-200/80 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
    borderAccent: 'border-amber-200/85 dark:border-amber-500/35',
    accentBar: 'bg-amber-500',
  },
  indigo: {
    iconCircle: 'bg-indigo-100/90 dark:bg-indigo-500/18 border border-indigo-200/80 dark:border-indigo-500/30',
    iconColor: 'text-indigo-600 dark:text-indigo-300',
    dot: 'bg-indigo-500',
    softBadge: 'bg-indigo-50 text-indigo-700 border-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:border-indigo-500/30',
    borderAccent: 'border-indigo-200/85 dark:border-indigo-500/35',
    accentBar: 'bg-indigo-500',
  },
  teal: {
    iconCircle: 'bg-teal-100/90 dark:bg-teal-500/18 border border-teal-200/80 dark:border-teal-500/30',
    iconColor: 'text-teal-600 dark:text-teal-300',
    dot: 'bg-teal-500',
    softBadge: 'bg-teal-50 text-teal-700 border-teal-200/80 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
    borderAccent: 'border-teal-200/85 dark:border-teal-500/35',
    accentBar: 'bg-teal-500',
  },
  sky: {
    iconCircle: 'bg-sky-100/90 dark:bg-sky-500/18 border border-sky-200/80 dark:border-sky-500/30',
    iconColor: 'text-sky-600 dark:text-sky-300',
    dot: 'bg-sky-500',
    softBadge: 'bg-sky-50 text-sky-700 border-sky-200/80 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
    borderAccent: 'border-sky-200/85 dark:border-sky-500/35',
    accentBar: 'bg-sky-500',
  },
  slate: {
    iconCircle: 'bg-slate-100 dark:bg-slate-500/20 border border-slate-200/80 dark:border-slate-500/30',
    iconColor: 'text-slate-600 dark:text-slate-300',
    dot: 'bg-slate-500',
    softBadge: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-500/15 dark:text-slate-300 dark:border-slate-500/30',
    borderAccent: 'border-slate-200 dark:border-slate-500/35',
    accentBar: 'bg-slate-500',
  },
};

/** Canonical semantic role colors for Pipeline Designer components & legend. */
export const PIPELINE_ROLE_TONES: Record<ComponentCategory, SemanticTone> = {
  sources: 'blue',
  destinations: 'green',
  transformations: 'violet',
  data_quality: 'teal',
  custom_code: 'amber',
  utilities: 'slate',
};

/** Curated tag color palette stored as named token keys. */
export const TAG_COLOR_PALETTE: { id: SemanticTone; label: string; swatch: string }[] = [
  { id: 'violet', label: 'Violet', swatch: '#7c3aed' },
  { id: 'blue', label: 'Blue', swatch: '#2563eb' },
  { id: 'cyan', label: 'Cyan', swatch: '#0891b2' },
  { id: 'teal', label: 'Teal', swatch: '#0d9488' },
  { id: 'green', label: 'Green', swatch: '#059669' },
  { id: 'amber', label: 'Amber', swatch: '#d97706' },
  { id: 'orange', label: 'Orange', swatch: '#ea580c' },
  { id: 'red', label: 'Red', swatch: '#e11d48' },
  { id: 'indigo', label: 'Indigo', swatch: '#4f46e5' },
  { id: 'slate', label: 'Slate', swatch: '#475569' },
];

export function resolveSemanticTone(tone?: string | null): SemanticTone {
  if (tone && tone in SEMANTIC_TONES) return tone as SemanticTone;
  return 'violet';
}
