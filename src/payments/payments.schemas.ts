import { z } from 'zod';
import { paymentMethod } from '../db/schema.js';

export const paymentDetails = z.object({
  method: z.enum(paymentMethod.enumValues),
  paidOn: z.iso.date().optional(),
  reference: z.string().trim().max(200).optional(),
  note: z.string().trim().max(1000).optional(),
});
export type PaymentDetails = z.infer<typeof paymentDetails>;

export const listPaymentsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  method: z.enum(paymentMethod.enumValues).optional(),
  memberId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuery>;

export const voidPaymentSchema = z.object({
  reason: z.string().trim().min(1).max(500),
});
