export class AiError extends Error {
  readonly status: number;
  /** `funds`: firma odmówiła, bo na koncie API nie ma środków albo osiągnęło limit wydatków. */
  readonly reason?: "funds";
  constructor(message: string, status = 502, reason?: "funds") {
    super(message);
    this.status = status;
    if (reason) this.reason = reason;
  }
}

/** Odpowiedź urwała się na limicie długości: tę samą pracę da się jeszcze zrobić w mniejszych częściach. */
export class AiTruncated extends AiError {
  constructor() {
    super("Odpowiedź nie zmieściła się w limicie. Zaznacz krótszy fragment albo wybierz płytsze rozumowanie i spróbuj ponownie.", 422);
  }
}
