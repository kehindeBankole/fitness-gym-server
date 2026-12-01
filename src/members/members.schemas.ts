import { z } from 'zod';
import { email, personalDetails } from '../auth/auth.schemas.js';

export const memberStatusFilter = z.enum([
  'no_plan',
  'pending',
  'active',
  'expiring',
  'expired',
  'frozen',
  'cancelled',
  'rejected',
]);

export const listMembersQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: memberStatusFilter.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListMembersQuery = z.infer<typeof listMembersQuery>;

export const createMemberSchema = personalDetails.extend({
  email,
  planId: z.uuid().optional(),
});
export type CreateMemberInput = z.infer<typeof createMemberSchema>;

export const updateMemberSchema = personalDetails
  .partial()
  .extend({ email: email.optional() });
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;

export const createNoteSchema = z.object({
  body: z.string().trim().min(1).max(2000),
});
