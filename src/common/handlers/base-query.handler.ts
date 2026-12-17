import { Injectable, Logger } from '@nestjs/common';
import { ObjectLiteral, QueryFailedError, SelectQueryBuilder } from 'typeorm';
import { ValidationException } from '../exceptions/validation.exception';

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
  hasNext: boolean;
  hasPrev: boolean;
}

@Injectable()
export abstract class BaseQueryHandler {
  protected readonly logger = new Logger(this.constructor.name);

  protected async executePageQuery<
    TEntity extends ObjectLiteral,
    TResult = TEntity,
  >(
    query: SelectQueryBuilder<TEntity>,
    page?: number,
    limit?: number,
    mapItems?: (items: TEntity[]) => TResult[] | Promise<TResult[]>,
  ): Promise<PaginatedResponse<TResult>> {
    const validated = this.validatePaginationParams(page, limit);
    this.applyPagination(query, validated.page, validated.limit);

    const [entities, total] = await query.getManyAndCount();
    const items = mapItems
      ? await mapItems(entities)
      : (entities as unknown as TResult[]);

    return this.buildPaginatedResponse(
      items,
      total,
      validated.page,
      validated.limit,
    );
  }

  protected applyPagination<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    page?: number,
    limit?: number,
  ): SelectQueryBuilder<T> {
    const validatedPage = page && page > 0 ? page : 1;
    const validatedLimit = limit && limit > 0 ? limit : 20;

    return query
      .skip((validatedPage - 1) * validatedLimit)
      .take(validatedLimit);
  }

  protected applyDateFilter<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    field: string,
    startDate?: Date,
    endDate?: Date,
  ): SelectQueryBuilder<T> {
    if (startDate) query.andWhere(`${field} >= :startDate`, { startDate });
    if (endDate) query.andWhere(`${field} <= :endDate`, { endDate });
    return query;
  }

  protected applyStatusFilter<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    field: string,
    statuses?: readonly string[],
  ): SelectQueryBuilder<T> {
    if (statuses?.length) {
      query.andWhere(`${field} IN (:...statuses)`, { statuses });
    }
    return query;
  }

  protected applySorting<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    sortBy?: string,
    sortOrder: 'ASC' | 'DESC' = 'DESC',
  ): SelectQueryBuilder<T> {
    if (sortBy) query.orderBy(sortBy, sortOrder);
    return query;
  }

  protected buildCountQuery<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
  ): Promise<number> {
    return query.getCount();
  }

  protected chunk<T>(rows: readonly T[], size: number): T[][] {
    const groups: T[][] = [];
    for (let start = 0; start < rows.length; start += size) {
      groups.push(rows.slice(start, start + size));
    }
    return groups;
  }

  protected validatePaginationParams(
    page?: number,
    limit?: number,
    maxLimit = 1000,
  ): { page: number; limit: number; offset: number } {
    const validatedPage = page && page > 0 ? page : 1;
    const validatedLimit = limit && limit > 0 ? limit : 20;

    if (validatedLimit > maxLimit) {
      throw new ValidationException(`Limit cannot exceed ${maxLimit}`);
    }

    return {
      page: validatedPage,
      limit: validatedLimit,
      offset: (validatedPage - 1) * validatedLimit,
    };
  }

  protected applyContainsSearch<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    searchTerm?: string,
    fields?: readonly string[],
    parameterPrefix = 'searchTerm',
  ): SelectQueryBuilder<T> {
    if (!searchTerm || !fields?.length) return query;

    const escapedTerm = `%${this.escapeLikePattern(searchTerm)}%`;
    const conditions = fields
      .map(
        (field, index) =>
          String.raw`${field} ILIKE :${parameterPrefix}${index} ESCAPE '\'`,
      )
      .join(' OR ');
    const parameters: Record<string, string> = {};
    fields.forEach((_field, index) => {
      parameters[`${parameterPrefix}${index}`] = escapedTerm;
    });

    return query.andWhere(`(${conditions})`, parameters);
  }

  protected escapeLikePattern(value: string): string {
    return value
      .replaceAll('\\', String.raw`\\`)
      .replaceAll('%', String.raw`\%`)
      .replaceAll('_', String.raw`\_`);
  }

  protected applyFieldFilter<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    field: string,
    value?: unknown,
  ): SelectQueryBuilder<T> {
    if (value !== undefined && value !== null) {
      const parameter = field.replace('.', '_');
      query.andWhere(`${field} = :${parameter}`, { [parameter]: value });
    }
    return query;
  }

  protected applyInFilter<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    field: string,
    values?: readonly unknown[],
  ): SelectQueryBuilder<T> {
    if (values?.length) {
      const parameter = field.replace('.', '_');
      query.andWhere(`${field} IN (:...${parameter})`, {
        [parameter]: values,
      });
    }
    return query;
  }

  protected buildPaginatedResponse<T>(
    items: T[],
    total: number,
    page: number,
    limit: number,
  ): PaginatedResponse<T> {
    const totalPages = Math.ceil(total / limit);
    return {
      items,
      total,
      page,
      limit,
      totalPages,
      hasNext: page < totalPages,
      hasPrev: page > 1,
    };
  }

  protected logQuery(queryName: string, params?: unknown): void {
    this.logger.debug(
      `Executing query: ${queryName}`,
      params ? JSON.stringify(params) : '',
    );
  }

  protected logQueryError(queryName: string, error: unknown): void {
    this.logger.error('Query failed', error, { queryName });
  }

  isUniqueViolation(error: unknown, constraint?: string): boolean {
    if (!(error instanceof QueryFailedError)) return false;

    const { code, constraint: violated } = error.driverError ?? {};
    return (
      code === '23505' && (constraint === undefined || violated === constraint)
    );
  }
}
