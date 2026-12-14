export type PaginationParseResult =
  | { ok: true; page: number; limit: number; skip: number }
  | { ok: false; message: string };

/** Parse strict positive integer `page` and `limit` query params with upper-bound clamping. */
export function parsePaginationQuery(
  rawPage: unknown,
  rawLimit: unknown,
  defaultLimit: number,
  maxLimit = 100
): PaginationParseResult {
  let page = 1;
  if (rawPage !== undefined && rawPage !== '') {
    if (typeof rawPage !== 'string' || !/^\d+$/.test(rawPage.trim())) {
      return { ok: false, message: 'Page must be a positive integer' };
    }
    page = Number(rawPage.trim());
    if (page < 1) {
      return { ok: false, message: 'Page must be at least 1' };
    }
  }

  let limit = defaultLimit;
  if (rawLimit !== undefined && rawLimit !== '') {
    if (typeof rawLimit !== 'string' || !/^\d+$/.test(rawLimit.trim())) {
      return { ok: false, message: 'Limit must be a positive integer' };
    }
    const parsedLimit = Number(rawLimit.trim());
    if (parsedLimit < 1) {
      return { ok: false, message: 'Limit must be at least 1' };
    }
    limit = Math.min(maxLimit, parsedLimit);
  }

  return { ok: true, page, limit, skip: (page - 1) * limit };
}
