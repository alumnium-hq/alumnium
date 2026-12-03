export namespace MaskedValues {
  export interface Entry {
    mask: string;
    value: string;
    secret: boolean;
  }
}

export class MaskedValues {
  readonly #entries: readonly MaskedValues.Entry[];

  /** @param entries - In registration order: a value keeps its earliest mask. */
  constructor(entries: readonly MaskedValues.Entry[]) {
    this.#entries = Object.freeze(entries.map((entry) => ({ ...entry })));
  }

  get size(): number {
    return this.#entries.length;
  }

  get masks(): string[] {
    return this.#entries.map(({ mask }) => mask);
  }

  /** Copies of the entries. */
  entries(): MaskedValues.Entry[] {
    return this.#entries.map((entry) => ({ ...entry }));
  }

  toJSON(): Record<string, never> {
    return {};
  }
}
