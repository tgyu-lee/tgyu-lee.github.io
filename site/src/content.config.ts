import { defineCollection, z } from 'astro:content';
import { glob } from 'astro/loaders';

const posts = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/posts' }),
  schema: z.object({
    title: z.string().min(1),
    summary: z.string().min(1),
    date: z.coerce.date(),
    category: z.string().min(1), // Required for Topic Treemap & Blog filtering
    tags: z.array(z.string().min(1)).default([]),
    series: z.string().min(1).optional(), // Optional series name
    seriesOrder: z.number().int().positive().optional(),
    draft: z.boolean().default(false),
  }),
});

export const collections = { posts };
