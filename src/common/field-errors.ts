import { BadRequestException, HttpException, HttpStatus } from '@nestjs/common';
import type { StandardSchemaV1 } from '@standard-schema/spec';

export interface FieldError {
  field: string;
  code: string;
}

type Issue = StandardSchemaV1.Issue & {
  code?: string;
  minimum?: number | bigint;
};

const fieldName = (issue: Issue) =>
  (issue.path ?? [])
    .map((p) => (typeof p === 'object' ? p.key : p))
    .join('.') || '_';

function codeFor(field: string, issue: Issue): string {
  const missing =
    (issue.code === 'invalid_type' && issue.message.includes('undefined')) ||
    (issue.code === 'too_small' && issue.minimum === 1);
  if (missing) return 'required';
  if (field === 'email') return 'email_invalid';
  if (
    (field === 'password' || field === 'newPassword') &&
    issue.code === 'too_small'
  )
    return 'password_too_short';
  if (field === 'phone' || field === 'emergencyContactPhone')
    return 'phone_invalid';
  if (field === 'consent') return 'consent_required';
  return 'invalid';
}

export function validationError(issues: readonly StandardSchemaV1.Issue[]) {
  const errors = issues.map((issue) => {
    const field = fieldName(issue);
    return {
      field,
      code: codeFor(field, issue as Issue),
      message: issue.message,
    };
  });
  return new BadRequestException({
    statusCode: 400,
    message: 'Check the highlighted fields.',
    errors,
  });
}

export function fieldError(
  status: HttpStatus,
  message: string,
  errors: FieldError[],
) {
  return new HttpException({ statusCode: status, message, errors }, status);
}
