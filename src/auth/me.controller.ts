import {
  Body,
  UploadedFile,
  Controller,
  HttpStatus,
  Get,
  HttpCode,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CurrentSession,
  CurrentUser,
  SessionService,
  type SessionRecord,
} from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import {
  PhotoUpload,
  requirePhoto,
  type UploadedPhoto,
} from '../files/photo-upload.js';
import { fieldError } from '../common/field-errors.js';
import { PhotosService } from '../files/photos.service.js';
import { CheckInsService } from '../checkins/checkins.service.js';
import { MembersService } from '../members/members.service.js';
import { PaymentsService } from '../payments/payments.service.js';
import { z } from 'zod';
import {
  changePasswordSchema,
  membershipRequestSchema,
  updateMeSchema,
} from './auth.schemas.js';
import { AuthService } from './auth.service.js';
import type { AuthUser } from './auth.types.js';
import { Roles } from './roles.policy.js';

@Controller('me')
export class MeController {
  constructor(
    private readonly auth: AuthService,
    private readonly members: MembersService,
    private readonly sessions: SessionService,
    private readonly photos: PhotosService,
    private readonly checkIns: CheckInsService,
    private readonly payments: PaymentsService,
  ) {}

  @Can(Roles, 'member')
  @Get('check-ins')
  myCheckIns(
    @CurrentUser() user: AuthUser,
    @Query({
      schema: z.object({
        page: z.coerce.number().int().min(1).default(1),
        pageSize: z.coerce.number().int().min(1).max(100).default(30),
      }),
    })
    query: { page: number; pageSize: number },
  ) {
    return this.checkIns.history(user.id, query.page, query.pageSize);
  }

  @Can(Roles, 'member')
  @HttpCode(200)
  @PhotoUpload()
  @Post('photo')
  uploadPhoto(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: UploadedPhoto | undefined,
  ) {
    return this.photos.setMemberPhoto(user.id, requirePhoto(file), user.id);
  }

  @Can(Roles, 'signedIn')
  @Get()
  async me(@CurrentUser() user: AuthUser) {
    if (user.role !== 'member') return { user, member: null };
    return { user, member: await this.own(user.id) };
  }

  @Can(Roles, 'member')
  @Patch()
  async update(
    @CurrentUser() user: AuthUser,
    @Body({ schema: updateMeSchema }) body: Record<string, string | undefined>,
  ) {
    await this.members.updateProfile(user.id, body, user.id);
    return this.own(user.id);
  }

  @Can(Roles, 'member')
  @HttpCode(200)
  @Post('membership-request')
  async requestMembership(
    @CurrentUser() user: AuthUser,
    @Body({ schema: membershipRequestSchema }) body: { planId: string },
  ) {
    await this.members.requestMembership(user.id, body.planId);
    return this.own(user.id);
  }

  @Can(Roles, 'member')
  @Get('payments')
  myPayments(@CurrentUser() user: AuthUser) {
    return this.payments.forMemberSelf(user.id);
  }

  // The staff view of payments carries notes, void reasons and staff names.
  private async own(memberId: string) {
    const { payments: _staffView, ...member } =
      await this.members.findOne(memberId);
    return member;
  }

  @Can(Roles, 'signedIn')
  @HttpCode(204)
  @Post('password')
  async changePassword(
    @CurrentUser() user: AuthUser,
    @CurrentSession() session: SessionRecord,
    @Body({ schema: changePasswordSchema })
    body: { currentPassword: string; newPassword: string },
  ) {
    const changed = await this.auth.changePassword(
      user.id,
      body.currentPassword,
      body.newPassword,
    );
    if (!changed) {
      throw fieldError(HttpStatus.FORBIDDEN, 'Current password is wrong.', [
        { field: 'currentPassword', code: 'current_password_wrong' },
      ]);
    }
    await this.sessions.revokeAll(user.id, { except: session.id });
  }
}
