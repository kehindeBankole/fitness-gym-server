import { Controller, Get, NotFoundException, Req, Res } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, serveSignedUrl, type StorageDisk } from '@nestjs/storage';
import type { Request, Response } from 'express';
import type { Env } from '../config.js';
import { PHOTOS_DISK } from './storage.config.js';

@Controller('files')
export class FilesController {
  constructor(
    @InjectDisk(PHOTOS_DISK) private readonly disk: StorageDisk,
    private readonly config: ConfigService<Env, true>,
  ) {}

  @Public()
  @Get()
  serve(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    if (this.config.get('STORAGE_DRIVER', { infer: true }) === 'r2')
      throw new NotFoundException();
    return serveSignedUrl(this.disk, { req, res });
  }
}
