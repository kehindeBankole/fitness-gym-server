import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { Roles } from '../auth/roles.policy.js';
import {
  createMemberSchema,
  createNoteSchema,
  listMembersQuery,
  updateMemberSchema,
  type CreateMemberInput,
  type ListMembersQuery,
  type UpdateMemberInput,
} from './members.schemas.js';
import {
  PhotoUpload,
  requirePhoto,
  type UploadedPhoto,
} from '../files/photo-upload.js';
import { PhotosService } from '../files/photos.service.js';
import { MembersService } from './members.service.js';

const id = { schema: z.uuid() };

@Can(Roles, 'staff')
@Controller('members')
export class MembersController {
  constructor(
    private readonly members: MembersService,
    private readonly photos: PhotosService,
  ) {}

  @HttpCode(200)
  @PhotoUpload()
  @Post(':id/photo')
  uploadPhoto(
    @Param('id', id) memberId: string,
    @UploadedFile() file: UploadedPhoto | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    return this.photos.setMemberPhoto(memberId, requirePhoto(file), user.id);
  }

  @Get('status-counts')
  statusCounts() {
    return this.members.statusCounts();
  }

  @Get()
  list(@Query({ schema: listMembersQuery }) query: ListMembersQuery) {
    return this.members.list(query);
  }

  @Post()
  create(
    @Body({ schema: createMemberSchema }) body: CreateMemberInput,
    @CurrentUser() user: AuthUser,
  ) {
    return this.members.create(body, user.id);
  }

  @Get(':id')
  findOne(@Param('id', id) memberId: string) {
    return this.members.findOne(memberId);
  }

  @Patch(':id')
  async update(
    @Param('id', id) memberId: string,
    @Body({ schema: updateMemberSchema }) body: UpdateMemberInput,
    @CurrentUser() user: AuthUser,
  ) {
    await this.members.updateProfile(memberId, body, user.id);
    return this.members.findOne(memberId);
  }

  @Get(':id/notes')
  notes(@Param('id', id) memberId: string) {
    return this.members.listNotes(memberId);
  }

  @Post(':id/notes')
  addNote(
    @Param('id', id) memberId: string,
    @Body({ schema: createNoteSchema }) body: { body: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.members.addNote(memberId, body.body, user.id);
  }
}
