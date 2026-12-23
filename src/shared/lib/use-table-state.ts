import { useMemo, useState } from 'react';
import type { SortDirection } from '../ui/DataTable';

export function useTableState<T, K extends string = string>(options: {
  rows: T[];
  searchText: (row: T) => string;
  sortValue: (row: T, key: K) => string | number;
  initialSort: NoInfer<K>;
  initialDir?: Exclude<SortDirection, null>;
  pageSize?: number;
}) {
  const [search, setSearch] = useState('');
  const [sortKey, setSortKey] = useState<K>(options.initialSort);
  const [sortDir, setSortDir] = useState<SortDirection>(options.initialDir ?? 'asc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(options.pageSize ?? 10);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    const matched = query
      ? options.rows.filter((row) => options.searchText(row).toLowerCase().includes(query))
      : options.rows;
    const direction = sortDir === 'desc' ? -1 : 1;
    return [...matched].sort((left, right) => {
      const a = options.sortValue(left, sortKey);
      const b = options.sortValue(right, sortKey);
      if (typeof a === 'number' && typeof b === 'number') return (a - b) * direction;
      return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' }) * direction;
    });
  }, [options.rows, options.searchText, options.sortValue, search, sortDir, sortKey]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (key: K) => {
    if (sortKey === key) setSortDir((dir) => (dir === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(1);
  };

  const onSearchChange = (value: string) => {
    setSearch(value);
    setPage(1);
  };

  return {
    search,
    onSearchChange,
    sortKey,
    sortDir,
    toggleSort,
    page: safePage,
    setPage,
    pageSize,
    setPageSize: (size: number) => {
      setPageSize(size);
      setPage(1);
    },
    filtered,
    pageRows,
  };
}
