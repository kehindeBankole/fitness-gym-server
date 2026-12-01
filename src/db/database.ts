import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import * as schema from './schema.js';

export type Database = NodePgDatabase<typeof schema>;
export type Tx =
  Parameters<Parameters<Database['transaction']>[0]>[0] | Database;
export { schema };
