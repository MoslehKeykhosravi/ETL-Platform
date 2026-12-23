import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { db as dbClient, isPostgresConfigured } from '../../db/index.ts';
import { entityTags, tags } from '../../db/schema.ts';
import type { TagDTO, TagEntityType } from '../../shared/types/platform.ts';

const getDb = () => dbClient;

export const ALLOWED_TAG_COLORS = new Set([
  'violet',
  'blue',
  'cyan',
  'teal',
  'green',
  'amber',
  'orange',
  'red',
  'indigo',
  'slate',
]);

export const ALLOWED_ENTITY_TYPES: TagEntityType[] = [
  'connection',
  'pipeline',
  'schedule',
  'execution',
  'tenant',
  'infrastructure',
];

export function slugifyTagName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u0600-\u06ff]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function mapTagRow(row: typeof tags.$inferSelect, usageCount?: number): TagDTO {
  return {
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    slug: row.slug,
    color: ALLOWED_TAG_COLORS.has(row.color) ? row.color : 'violet',
    description: row.description ?? null,
    usageCount,
    createdBy: row.createdBy ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

let inMemorySeq = 1;
const memoryTags = new Map<number, TagDTO>();
const memoryAssignments = new Set<string>(); // `${tagId}:${entityType}:${entityId}`

function memKey(tagId: number, entityType: TagEntityType, entityId: number) {
  return `${tagId}:${entityType}:${entityId}`;
}

export async function listTags(opts: {
  tenantId?: number | null;
  search?: string;
}): Promise<TagDTO[]> {
  const searchLower = opts.search?.trim().toLowerCase() ?? '';
  if (!isPostgresConfigured()) {
    const out: TagDTO[] = [];
    for (const tag of memoryTags.values()) {
      if (opts.tenantId && tag.tenantId !== null && tag.tenantId !== opts.tenantId) continue;
      if (searchLower && !tag.name.toLowerCase().includes(searchLower)) continue;
      let count = 0;
      for (const k of memoryAssignments) {
        if (k.startsWith(`${tag.id}:`)) count += 1;
      }
      out.push({ ...tag, usageCount: count });
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  try {
    const db = getDb();
    const whereClause = opts.tenantId
      ? or(eq(tags.tenantId, opts.tenantId), isNull(tags.tenantId))
      : undefined;
    const rows = whereClause
      ? await db.select().from(tags).where(whereClause).orderBy(asc(tags.name))
      : await db.select().from(tags).orderBy(asc(tags.name));

    const counts = await db
      .select({
        tagId: entityTags.tagId,
        count: sql<number>`count(*)::int`,
      })
      .from(entityTags)
      .groupBy(entityTags.tagId);
    const countMap = new Map<number, number>(counts.map((c) => [c.tagId, Number(c.count)]));

    return rows
      .filter((r) => !searchLower || r.name.toLowerCase().includes(searchLower))
      .map((r) => mapTagRow(r, countMap.get(r.id) ?? 0));
  } catch (err) {
    // Graceful fallback if migration 0005 has not been applied yet on an existing DB
    const message = err instanceof Error ? err.message : '';
    if (/relation .* does not exist/i.test(message)) {
      return [];
    }
    throw err;
  }
}

export async function createTag(input: {
  tenantId: number | null;
  name: string;
  color: string;
  description?: string | null;
  createdBy?: string | null;
}): Promise<TagDTO> {
  const name = input.name.trim().slice(0, 48);
  const slug = slugifyTagName(name) || `tag-${Date.now()}`;
  const color = ALLOWED_TAG_COLORS.has(input.color) ? input.color : 'violet';

  if (!isPostgresConfigured()) {
    for (const existing of memoryTags.values()) {
      if (existing.tenantId === input.tenantId && existing.slug === slug) {
        return existing;
      }
    }
    const created: TagDTO = {
      id: inMemorySeq++,
      tenantId: input.tenantId,
      name,
      slug,
      color,
      description: input.description?.trim() || null,
      usageCount: 0,
      createdBy: input.createdBy ?? null,
      createdAt: new Date().toISOString(),
    };
    memoryTags.set(created.id, created);
    return created;
  }

  const db = getDb();
  const existing = await db
    .select()
    .from(tags)
    .where(
      and(
        eq(tags.slug, slug),
        input.tenantId === null ? isNull(tags.tenantId) : eq(tags.tenantId, input.tenantId),
      ),
    )
    .limit(1);
  if (existing[0]) {
    return mapTagRow(existing[0]);
  }

  const [inserted] = await db
    .insert(tags)
    .values({
      tenantId: input.tenantId,
      name,
      slug,
      color,
      description: input.description?.trim() || null,
      createdBy: input.createdBy ?? null,
    })
    .returning();
  return mapTagRow(inserted, 0);
}

export async function updateTag(
  id: number,
  patch: { name?: string; color?: string; description?: string | null },
): Promise<TagDTO | null> {
  if (!isPostgresConfigured()) {
    const existing = memoryTags.get(id);
    if (!existing) return null;
    const next: TagDTO = {
      ...existing,
      ...(patch.name ? { name: patch.name.trim().slice(0, 48), slug: slugifyTagName(patch.name) } : {}),
      ...(patch.color && ALLOWED_TAG_COLORS.has(patch.color) ? { color: patch.color } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
    };
    memoryTags.set(id, next);
    return next;
  }

  const db = getDb();
  const values: Partial<typeof tags.$inferInsert> = {};
  if (patch.name) {
    values.name = patch.name.trim().slice(0, 48);
    values.slug = slugifyTagName(patch.name);
  }
  if (patch.color && ALLOWED_TAG_COLORS.has(patch.color)) {
    values.color = patch.color;
  }
  if (patch.description !== undefined) {
    values.description = patch.description;
  }
  const [updated] = await db.update(tags).set(values).where(eq(tags.id, id)).returning();
  return updated ? mapTagRow(updated) : null;
}

export async function deleteTag(id: number): Promise<boolean> {
  if (!isPostgresConfigured()) {
    const deleted = memoryTags.delete(id);
    for (const k of [...memoryAssignments]) {
      if (k.startsWith(`${id}:`)) memoryAssignments.delete(k);
    }
    return deleted;
  }
  const db = getDb();
  const deleted = await db.delete(tags).where(eq(tags.id, id)).returning({ id: tags.id });
  return deleted.length > 0;
}

export async function assignTagToEntity(input: {
  tagId: number;
  entityType: TagEntityType;
  entityId: number;
  tenantId: number | null;
  createdBy?: string | null;
}): Promise<boolean> {
  if (!isPostgresConfigured()) {
    if (!memoryTags.has(input.tagId)) return false;
    memoryAssignments.add(memKey(input.tagId, input.entityType, input.entityId));
    return true;
  }
  const db = getDb();
  await db
    .insert(entityTags)
    .values({
      tagId: input.tagId,
      entityType: input.entityType,
      entityId: input.entityId,
      tenantId: input.tenantId,
      createdBy: input.createdBy ?? null,
    })
    .onConflictDoNothing();
  return true;
}

export async function unassignTagFromEntity(input: {
  tagId: number;
  entityType: TagEntityType;
  entityId: number;
}): Promise<boolean> {
  if (!isPostgresConfigured()) {
    return memoryAssignments.delete(memKey(input.tagId, input.entityType, input.entityId));
  }
  const db = getDb();
  const removed = await db
    .delete(entityTags)
    .where(
      and(
        eq(entityTags.tagId, input.tagId),
        eq(entityTags.entityType, input.entityType),
        eq(entityTags.entityId, input.entityId),
      ),
    )
    .returning({ id: entityTags.id });
  return removed.length > 0;
}

export async function getEntityTagsMap(
  entityType: TagEntityType,
  entityIds?: number[],
): Promise<Record<string, TagDTO[]>> {
  const result: Record<string, TagDTO[]> = {};
  if (!isPostgresConfigured()) {
    for (const key of memoryAssignments) {
      const [tidStr, type, eidStr] = key.split(':');
      if (type !== entityType) continue;
      const eid = Number(eidStr);
      if (entityIds && entityIds.length > 0 && !entityIds.includes(eid)) continue;
      const tag = memoryTags.get(Number(tidStr));
      if (!tag) continue;
      const bucket = (result[String(eid)] ??= []);
      bucket.push(tag);
    }
    return result;
  }

  try {
    const db = getDb();
    const filter =
      entityIds && entityIds.length > 0
        ? and(eq(entityTags.entityType, entityType), inArray(entityTags.entityId, entityIds))
        : eq(entityTags.entityType, entityType);

    const rows = await db
      .select({
        entityId: entityTags.entityId,
        tag: tags,
      })
      .from(entityTags)
      .innerJoin(tags, eq(entityTags.tagId, tags.id))
      .where(filter)
      .orderBy(asc(tags.name));

    for (const row of rows) {
      const key = String(row.entityId);
      const bucket = (result[key] ??= []);
      bucket.push(mapTagRow(row.tag));
    }
    return result;
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    if (/relation .* does not exist/i.test(message)) {
      return {};
    }
    throw err;
  }
}
