import { randomUUID } from 'node:crypto';
import {
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import type { Database } from '../db/database.js';
import { users } from '../db/schema.js';
import { PHOTOS_DISK } from './storage.config.js';

export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const PHOTO_SIZE = 512;
const URL_TTL = '1h';

@Injectable()
export class PhotosService {
  private readonly logger = new Logger(PhotosService.name);

  constructor(
    @InjectDrizzle() private readonly db: Database,
    @InjectDisk(PHOTOS_DISK) private readonly disk: StorageDisk,
  ) {}

  // Re-encoding drops all metadata, including the GPS location phones embed in photos.
  async normalise(input: Buffer): Promise<Buffer> {
    try {
      return await sharp(input, { limitInputPixels: 40_000_000 })
        .rotate()
        .resize(PHOTO_SIZE, PHOTO_SIZE, { fit: 'cover', position: 'attention' })
        .webp({ quality: 82 })
        .toBuffer();
    } catch {
      throw new UnprocessableEntityException(
        'That file is not a photo we can read. Use a JPEG, PNG or WebP image.',
      );
    }
  }

  async setMemberPhoto(memberId: string, upload: Buffer, actorId: string) {
    const [member] = await this.db
      .select({ photoKey: users.photoKey })
      .from(users)
      .where(and(eq(users.id, memberId), eq(users.role, 'member')));
    if (!member) throw new NotFoundException('Member not found.');

    const body = await this.normalise(upload);
    const key = `members/${memberId}/${randomUUID()}.webp`;
    await this.disk.put(key, body, {
      contentType: 'image/webp',
      contentLength: body.length,
      cacheControl: 'private, max-age=31536000, immutable',
    });

    try {
      await this.db
        .update(users)
        .set({ photoKey: key })
        .where(eq(users.id, memberId));
    } catch (error) {
      await this.disk.delete(key).catch(() => undefined);
      throw error;
    }
    if (member.photoKey) {
      await this.disk
        .delete(member.photoKey)
        .catch((e) =>
          this.logger.warn(`Could not delete ${member.photoKey}: ${e}`),
        );
    }
    this.logger.log(`Photo for member ${memberId} updated by ${actorId}`);
    return { photoUrl: await this.url(key) };
  }

  async url(key: string | null): Promise<string | null> {
    return key
      ? this.disk.signedUrl(key, { expiresIn: URL_TTL, disposition: 'inline' })
      : null;
  }
}
