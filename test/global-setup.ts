import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { sql } from 'drizzle-orm';

export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://gym:gym@localhost:5433/gym_test';

export default async function setup() {
  const db = drizzle(TEST_DATABASE_URL);
  await db.execute(
    sql`DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;`,
  );
  await migrate(db, {
    migrationsFolder: new URL('../drizzle', import.meta.url).pathname,
  });
  await db.$client.end();
}
