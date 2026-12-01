import { z } from 'zod';

export const email = z
  .email()
  .max(254)
  .transform((v) => v.trim().toLowerCase());
export const password = z.string().min(8, 'At least 8 characters.').max(256);
const phone = z.string().trim().min(5).max(32);
const name = z.string().trim().min(1).max(100);

export const CONSENT_VERSION = '2026-12-01';

export const personalDetails = z.object({
  firstName: name,
  lastName: name,
  phone,
  dob: z.iso.date().optional(),
  emergencyContactName: name.optional(),
  emergencyContactPhone: phone.optional(),
});

export const signupSchema = z.object({
  email,
  password,
  firstName: name,
  lastName: name,
  phone,
  consent: z.literal(true, { error: 'Consent is required.' }),
});

export const membershipRequestSchema = z.object({ planId: z.uuid() });
export type SignupInput = z.infer<typeof signupSchema>;

export const loginSchema = z.object({
  email,
  password: z.string().min(1).max(256),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: password,
});

export const updateMeSchema = personalDetails.partial();
