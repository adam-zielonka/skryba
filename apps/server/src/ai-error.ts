export class AiError extends Error {
  readonly status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.status = status;
  }
}

/** Odpowiedź urwała się na limicie długości: tę samą pracę da się jeszcze zrobić w mniejszych częściach. */
export class AiTruncated extends AiError {
  constructor() {
    super("Odpowiedź nie zmieściła się w limicie. Zaznacz krótszy fragment albo wybierz płytsze rozumowanie i spróbuj ponownie.", 422);
  }
}
