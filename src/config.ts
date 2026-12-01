import { z } from 'zod';

const envSchema = z
  .object({
    NODE_ENV: z
      .enum(['development', 'test', 'production'])
      .default('development'),
    PORT: z.coerce.number().int().default(3001),
    API_URL: z.url().default('http://localhost:3001'),
    WEB_ORIGIN: z.url().default('http://localhost:3000'),
    DATABASE_URL: z.string().min(1),
    GYM_TIMEZONE: z.string().default('Africa/Lagos'),
    STORAGE_DRIVER: z.enum(['r2', 'local', 'memory']).default('local'),
    R2_ACCOUNT_ID: z.string().optional(),
    R2_ACCESS_KEY_ID: z.string().optional(),
    R2_SECRET_ACCESS_KEY: z.string().optional(),
    R2_BUCKET: z.string().optional(),
    R2_PREFIX: z.string().optional(),
    FILE_URL_SECRET: z
      .string()
      .min(32)
      .default('dev-only-file-url-secret-change-me-0000'),
    CHECKIN_THROTTLE_SECONDS: z.coerce.number().int().min(0).default(10),
    DOOR_CODE_SECRET: z
      .string()
      .min(32)
      .default('dev-only-door-code-secret-change-me-00'),
  })
  .superRefine((env, ctx) => {
    if (
      env.NODE_ENV === 'production' &&
      env.DOOR_CODE_SECRET.startsWith('dev-only')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['DOOR_CODE_SECRET'],
        message: 'Set a real secret in production.',
      });
    }
    if (env.STORAGE_DRIVER !== 'r2') {
      if (env.NODE_ENV === 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['STORAGE_DRIVER'],
          message: 'Production must use r2.',
        });
      }
      return;
    }
    for (const key of [
      'R2_ACCOUNT_ID',
      'R2_ACCESS_KEY_ID',
      'R2_SECRET_ACCESS_KEY',
      'R2_BUCKET',
    ] as const) {
      if (!env[key])
        ctx.addIssue({
          code: 'custom',
          path: [key],
          message: 'Required when STORAGE_DRIVER=r2.',
        });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(raw: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
}
