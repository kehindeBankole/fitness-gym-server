import { Global, Module } from '@nestjs/common';
import { FilesController } from './files.controller.js';
import { PhotosService } from './photos.service.js';

@Global()
@Module({
  controllers: [FilesController],
  providers: [PhotosService],
  exports: [PhotosService],
})
export class FilesModule {}
