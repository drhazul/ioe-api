import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';

export type SqlServerErrorKind = 'business-rule' | 'duplicate' | 'infrastructure';

export function sqlServerErrorNumber(error: unknown): number | null {
  const raw = error as any;
  const candidate = raw?.number ??
    raw?.driverError?.number ??
    raw?.driverError?.info?.number ??
    raw?.originalError?.number ??
    raw?.originalError?.info?.number;
  if (candidate == null || String(candidate).trim() === '') return null;
  const number = Number(candidate);
  return Number.isInteger(number) ? number : null;
}

export function classifySqlServerError(error: unknown): SqlServerErrorKind {
  const number = sqlServerErrorNumber(error);
  if (number === 2601 || number === 2627) return 'duplicate';
  if (number != null && number >= 50000 && number <= 59999) return 'business-rule';
  return 'infrastructure';
}

export function mapSqlServerError(
  error: unknown,
  fallback: string,
  context: string,
  businessMessage: string,
): Error {
  const kind = classifySqlServerError(error);
  if (kind === 'business-rule') {
    return new BadRequestException(businessMessage || fallback);
  }
  if (kind === 'duplicate') return new ConflictException(fallback);

  const reference = randomUUID();
  const number = sqlServerErrorNumber(error);
  Logger.error(
    `Falla SQL de infraestructura; referencia=${reference}; código=${number ?? 'desconocido'}`,
    context,
  );
  return new InternalServerErrorException(`${fallback}. Referencia: ${reference}`);
}
