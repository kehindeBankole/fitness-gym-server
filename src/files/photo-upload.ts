import {
  BadRequestException,
  UseInterceptors,
  applyDecorators,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { MAX_PHOTO_BYTES } from './photos.service.js';

export interface UploadedPhoto {
  buffer: Buffer;
  mimetype: string;
  size: number;
}

export const PhotoUpload = () =>
  applyDecorators(
    UseInterceptors(
      FileInterceptor('photo', {
        limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
      }),
    ),
  );

export function requirePhoto(file: UploadedPhoto | undefined): Buffer {
  if (!file?.buffer?.length)
    throw new BadRequestException(
      'Attach the photo as a multipart field named "photo".',
    );
  return file.buffer;
}
