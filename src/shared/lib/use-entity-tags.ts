import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api/client';
import type { TagDTO, TagEntityType } from '../types/platform';

export function useEntityTags(entityType: TagEntityType, entityIds: number[]) {
  const [availableTags, setAvailableTags] = useState<TagDTO[]>([]);
  const [assignments, setAssignments] = useState<Record<string, TagDTO[]>>({});
  const [selectedTagId, setSelectedTagId] = useState<number | null>(null);

  const idsKey = entityIds.slice().sort((a, b) => a - b).join(',');

  const refreshTags = useCallback(async () => {
    try {
      const [tagsRes, assignRes] = await Promise.all([
        apiRequest<{ tags: TagDTO[] }>('/tags').catch(() => ({ tags: [] })),
        idsKey
          ? apiRequest<{ assignments: Record<string, TagDTO[]> }>(
              `/tags/assignments?entityType=${encodeURIComponent(entityType)}&entityIds=${encodeURIComponent(idsKey)}`,
            ).catch(() => ({ assignments: {} }))
          : Promise.resolve({ assignments: {} }),
      ]);
      setAvailableTags(tagsRes.tags ?? []);
      setAssignments(assignRes.assignments ?? {});
    } catch {
      // Non-blocking enhancement
    }
  }, [entityType, idsKey]);

  useEffect(() => {
    void refreshTags();
  }, [refreshTags]);

  const createTag = useCallback(
    async (payload: { name: string; color: string }): Promise<TagDTO | null> => {
      try {
        const res = await apiRequest<{ tag: TagDTO }>('/tags', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (res.tag) {
          setAvailableTags((prev) =>
            prev.some((t) => t.id === res.tag.id) ? prev : [...prev, res.tag],
          );
          return res.tag;
        }
      } catch {
        // Handled quietly
      }
      return null;
    },
    [],
  );

  const assignTag = useCallback(
    async (tagId: number, type: TagEntityType, entityId: number) => {
      await apiRequest('/tags/assignments', {
        method: 'POST',
        body: JSON.stringify({ tagId, entityType: type, entityId }),
      });
      await refreshTags();
    },
    [refreshTags],
  );

  const unassignTag = useCallback(
    async (tagId: number, type: TagEntityType, entityId: number) => {
      await apiRequest(
        `/tags/assignments?tagId=${tagId}&entityType=${encodeURIComponent(type)}&entityId=${entityId}`,
        { method: 'DELETE' },
      );
      await refreshTags();
    },
    [refreshTags],
  );

  const getTagsFor = useCallback(
    (entityId: number): TagDTO[] => assignments[String(entityId)] ?? [],
    [assignments],
  );

  const matchesTagFilter = useCallback(
    (entityId: number): boolean => {
      if (selectedTagId === null) return true;
      const list = assignments[String(entityId)] ?? [];
      return list.some((t) => t.id === selectedTagId);
    },
    [assignments, selectedTagId],
  );

  return {
    availableTags,
    assignments,
    selectedTagId,
    setSelectedTagId,
    getTagsFor,
    matchesTagFilter,
    createTag,
    assignTag,
    unassignTag,
    refreshTags,
  };
}
