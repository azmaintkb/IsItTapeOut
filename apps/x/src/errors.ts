export class RateLimitError extends Error {
  readonly resetAt: number;

  constructor(resetAt: number) {
    super('X API rate limit');
    this.name = 'RateLimitError';
    this.resetAt = resetAt;
  }
}
