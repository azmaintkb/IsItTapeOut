import { z } from 'zod';

export const entrySchema = z.object({
  id: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'id must be kebab-case'),
  type: z.enum(['domain', 'x_handle', 'contract', 'tape']),
  value: z.string().min(1),
  name: z.string().min(1).refine((value) => !/[\r\n]/.test(value), 'name must be one line'),
  category: z.enum(['official', 'community', 'scam']),
  source_url: z
    .string()
    .url()
    .refine((value) => value.startsWith('https://'), 'source_url must be https'),
  added: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'added must be YYYY-MM-DD'),
  notes: z
    .string()
    .min(1)
    .refine((value) => !/[\r\n]/.test(value), 'notes must be one line')
    .optional(),
  verified: z.boolean().optional(),
  role: z.enum(['founder', 'foundation', 'affiliate-1', 'affiliate-2', 'affiliate-1-2']).optional(),
});

export const fileSchema = z.object({
  entries: z.array(entrySchema),
});

export type RawEntry = z.infer<typeof entrySchema>;
