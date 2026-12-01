import {
  InMemoryDisk,
  LocalDisk,
  S3Disk,
  StorageModule,
  type StorageDisk,
} from '@nestjs/storage';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config.js';

export const PHOTOS_DISK = 'photos';

function photosDisk(config: ConfigService<Env, true>): StorageDisk {
  const get = <K extends keyof Env>(key: K) =>
    config.get(key, { infer: true }) as Env[K];
  const driver = get('STORAGE_DRIVER');
  if (driver === 'r2') {
    return new S3Disk({
      bucket: get('R2_BUCKET')!,
      prefix: get('R2_PREFIX'),
      region: 'auto',
      endpoint: `https://${get('R2_ACCOUNT_ID')}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: get('R2_ACCESS_KEY_ID')!,
        secretAccessKey: get('R2_SECRET_ACCESS_KEY')!,
      },
      timeout: '30s',
    });
  }
  const signedUrls = {
    baseUrl: `${get('API_URL')}/files`,
    keys: [get('FILE_URL_SECRET')],
  };
  return driver === 'memory'
    ? new InMemoryDisk({ signedUrls })
    : new LocalDisk({ root: 'storage', signedUrls });
}

export const storageModule = StorageModule.forRootAsync({
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>) => ({
    disks: { [PHOTOS_DISK]: photosDisk(config) },
  }),
});
