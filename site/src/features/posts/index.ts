import { getCollection, type CollectionEntry } from 'astro:content';
import { localePath, otherLang, type Lang } from '@features/i18n';

export interface PostSummary {
  slug: string;
  lang: Lang;
  url: string;
  title: string;
  summary: string;
  date: string;
  category: string;
  tags: string[];
  series?: string;
  seriesOrder?: number;
  readMin: number;
  draft: boolean;
}

export interface CategoryStat {
  name: string;
  count: number;
  topTags: string[];
}

export interface SeriesStat {
  name: string;
  count: number;
  latestDate: string;
}

export function extractPostIdentity(id: string): { lang: Lang; slug: string } | null {
  const normalized = id.replace(/\\/g, '/').replace(/\.(md|mdx)$/, '');
  const [prefix, ...rest] = normalized.split('/');
  if ((prefix !== 'ko' && prefix !== 'en') || rest.length === 0) return null;
  return { lang: prefix, slug: rest.join('/') };
}

export function estimateReadMin(body: string | undefined, lang: Lang): number {
  if (!body) return 1;
  const plain = body
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`[\]()\-|]/g, ' ')
    .trim();
  if (!plain) return 1;
  if (lang === 'ko') {
    const chars = plain.replace(/\s+/g, '').length;
    return Math.max(1, Math.round(chars / 500));
  }
  const words = plain.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 220));
}

export function formatIsoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function getPublishedEntries(lang: Lang): Promise<CollectionEntry<'posts'>[]> {
  const includeDrafts = import.meta.env.DEV;
  const entries = await getCollection('posts', ({ id, data }) => {
    const meta = extractPostIdentity(id);
    return meta?.lang === lang && (includeDrafts || !data.draft);
  });
  return entries.sort((a, b) => b.data.date.getTime() - a.data.date.getTime());
}

export async function getLocalizedPosts(lang: Lang): Promise<PostSummary[]> {
  const entries = await getPublishedEntries(lang);
  return entries.flatMap((entry) => {
    const meta = extractPostIdentity(entry.id);
    if (!meta) return [];
    return [
      {
        slug: meta.slug,
        lang,
        url: localePath(lang, `posts/${meta.slug}/`),
        title: entry.data.title,
        summary: entry.data.summary,
        date: formatIsoDate(entry.data.date),
        category: entry.data.category,
        tags: entry.data.tags,
        series: entry.data.series,
        seriesOrder: entry.data.seriesOrder,
        readMin: estimateReadMin(entry.body, lang),
        draft: Boolean(entry.data.draft),
      },
    ];
  });
}

export function buildCategoryStats(posts: PostSummary[]): CategoryStat[] {
  const map = new Map<string, { count: number; tagCounts: Map<string, number> }>();
  for (const post of posts) {
    let bucket = map.get(post.category);
    if (!bucket) {
      bucket = { count: 0, tagCounts: new Map() };
      map.set(post.category, bucket);
    }
    bucket.count += 1;
    for (const tag of post.tags) {
      bucket.tagCounts.set(tag, (bucket.tagCounts.get(tag) ?? 0) + 1);
    }
  }

  return [...map.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))
    .map(([name, bucket]) => ({
      name,
      count: bucket.count,
      topTags: [...bucket.tagCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([tag]) => tag),
    }));
}

export function buildSeriesStats(posts: PostSummary[]): SeriesStat[] {
  const map = new Map<string, SeriesStat>();
  for (const post of posts) {
    if (!post.series) continue;
    const existing = map.get(post.series);
    if (!existing) {
      map.set(post.series, { name: post.series, count: 1, latestDate: post.date });
    } else {
      existing.count += 1;
      if (post.date > existing.latestDate) existing.latestDate = post.date;
    }
  }
  return [...map.values()].sort((a, b) => b.latestDate.localeCompare(a.latestDate));
}

export async function getStaticPostPaths(lang: Lang) {
  const entries = await getPublishedEntries(lang);
  const altEntries = await getPublishedEntries(otherLang(lang));
  const altSlugs = new Set(
    altEntries
      .map((e) => extractPostIdentity(e.id)?.slug)
      .filter((s): s is string => Boolean(s)),
  );

  return entries.flatMap((entry) => {
    const meta = extractPostIdentity(entry.id);
    if (!meta) return [];
    return [
      {
        params: { slug: meta.slug },
        props: {
          entry,
          slug: meta.slug,
          altExists: altSlugs.has(meta.slug),
        },
      },
    ];
  });
}
