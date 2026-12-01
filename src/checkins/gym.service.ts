import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, sql } from 'drizzle-orm';
import QRCode from 'qrcode';
import type { Env } from '../config.js';
import type { Database } from '../db/database.js';
import { gym, type Gym } from '../db/schema.js';
import { makeDoorCode } from './door-code.js';

export interface GymUpdate {
  name?: string;
  lat?: number | null;
  lng?: number | null;
  locationName?: string | null;
  radiusM?: number;
}

@Injectable()
export class GymService {
  private readonly logger = new Logger(GymService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async get(): Promise<Gym> {
    const [row] = await this.db.select().from(gym).limit(1);
    if (row) return row;
    await this.db.insert(gym).values({}).onConflictDoNothing();
    const [created] = await this.db.select().from(gym).limit(1);
    return created;
  }

  async update(input: GymUpdate, actorId: string): Promise<Gym> {
    const current = await this.get();
    const [updated] = await this.db
      .update(gym)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(gym.id, current.id))
      .returning();
    this.logger.log(`Gym settings updated by ${actorId}`);
    return updated;
  }

  async doorCode() {
    const g = await this.get();
    const code = makeDoorCode(
      this.config.get('DOOR_CODE_SECRET', { infer: true }),
      g.id,
      g.doorCodeVersion,
    );
    const url = `${this.config.get('WEB_ORIGIN', { infer: true })}/app/check-in?code=${encodeURIComponent(code)}`;
    return { code, url, version: g.doorCodeVersion };
  }

  async doorCodeImage(format: 'svg' | 'png'): Promise<string | Buffer> {
    const { url } = await this.doorCode();
    const options = { errorCorrectionLevel: 'M' as const, margin: 2 };
    return format === 'svg'
      ? QRCode.toString(url, { ...options, type: 'svg' })
      : QRCode.toBuffer(url, { ...options, type: 'png', width: 1024 });
  }

  async rotateDoorCode(actorId: string) {
    const current = await this.get();
    await this.db
      .update(gym)
      .set({
        doorCodeVersion: sql`${gym.doorCodeVersion} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(gym.id, current.id));
    this.logger.warn(
      `Door code rotated by ${actorId}; version ${current.doorCodeVersion} is now void`,
    );
    return this.doorCode();
  }
}
