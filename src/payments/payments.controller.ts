import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { FileInterceptor } from '@nestjs/platform-express';
import { z } from 'zod';
import type { AuthUser } from '../auth/auth.types.js';
import { Roles } from '../auth/roles.policy.js';
import type { UploadedPhoto } from '../files/photo-upload.js';
import {
  listPaymentsQuery,
  paymentDetails,
  voidPaymentSchema,
  type ListPaymentsQuery,
  type PaymentDetails,
} from './payments.schemas.js';
import { MAX_EVIDENCE_BYTES, PaymentsService } from './payments.service.js';

const id = { schema: z.uuid() };

@Can(Roles, 'staff')
@Controller()
export class PaymentsController {
  constructor(private readonly payments: PaymentsService) {}

  @Post('memberships/:id/payment')
  record(
    @Param('id', id) membershipId: string,
    @Body({ schema: paymentDetails }) body: PaymentDetails,
    @CurrentUser() user: AuthUser,
  ) {
    return this.payments.record(membershipId, body, user.id);
  }

  @Get('payments')
  list(@Query({ schema: listPaymentsQuery }) query: ListPaymentsQuery) {
    return this.payments.list(query);
  }

  @Get('payments/:id')
  findOne(@Param('id', id) paymentId: string) {
    return this.payments.findOne(paymentId);
  }

  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('evidence', {
      limits: { fileSize: MAX_EVIDENCE_BYTES, files: 1 },
    }),
  )
  @Post('payments/:id/evidence')
  attachEvidence(
    @Param('id', id) paymentId: string,
    @UploadedFile() file: UploadedPhoto | undefined,
    @CurrentUser() user: AuthUser,
  ) {
    if (!file?.buffer?.length)
      throw new BadRequestException(
        'Attach the file as a multipart field named "evidence".',
      );
    return this.payments.attachEvidence(paymentId, file.buffer, user.id);
  }

  @Can(Roles, 'admin')
  @HttpCode(200)
  @Post('payments/:id/void')
  void(
    @Param('id', id) paymentId: string,
    @Body({ schema: voidPaymentSchema }) body: { reason: string },
    @CurrentUser() user: AuthUser,
  ) {
    return this.payments.void(paymentId, body.reason, user.id);
  }
}
