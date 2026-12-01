import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { join } from 'node:path';

export async function runMigrations(url: string): Promise<void> {
  const db = drizzle(url);
  try {
    await migrate(db, {
      migrationsFolder: join(import.meta.dirname, '../../drizzle'),
    });
  } finally {
    await db.$client.end();
  }
}
