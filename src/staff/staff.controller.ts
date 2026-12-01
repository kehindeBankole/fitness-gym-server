import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { z } from 'zod';
import { email } from '../auth/auth.schemas.js';
import type { AuthUser } from '../auth/auth.types.js';
import { Roles } from '../auth/roles.policy.js';
import { StaffService } from './staff.service.js';

const role = z.enum(['staff', 'admin']);
const name = z.string().trim().min(1).max(100);
const createSchema = z.object({
  firstName: name,
  lastName: name,
  email,
  role: role.default('staff'),
});
const id = { schema: z.uuid() };

@Can(Roles, 'admin')
@Controller('staff')
export class StaffController {
  constructor(private readonly staff: StaffService) {}

  @Get()
  list() {
    return this.staff.list();
  }

  @Post()
  create(
    @Body({ schema: createSchema }) body: z.infer<typeof createSchema>,
    @CurrentUser() user: AuthUser,
  ) {
    return this.staff.create(body, user.id);
  }

  @Patch(':id/role')
  setRole(
    @Param('id', id) staffId: string,
    @Body({ schema: z.object({ role }) }) body: { role: 'staff' | 'admin' },
    @CurrentUser() user: AuthUser,
  ) {
    return this.staff.setRole(staffId, body.role, user.id);
  }

  @HttpCode(200)
  @Post(':id/reset-password')
  resetPassword(
    @Param('id', id) staffId: string,
    @CurrentUser() user: AuthUser,
  ) {
    return this.staff.resetPassword(staffId, user.id);
  }

  @HttpCode(200)
  @Post(':id/deactivate')
  deactivate(@Param('id', id) staffId: string, @CurrentUser() user: AuthUser) {
    return this.staff.setActive(staffId, false, user.id);
  }

  @HttpCode(200)
  @Post(':id/reactivate')
  reactivate(@Param('id', id) staffId: string, @CurrentUser() user: AuthUser) {
    return this.staff.setActive(staffId, true, user.id);
  }
}
