/** A compile-time or runtime error tied to a source position. */
export class LuauError extends Error {
  constructor(
    message: string,
    public line?: number,
    public col?: number,
  ) {
    super(message);
    this.name = "LuauError";
  }

  get formatted(): string {
    return this.line !== undefined ? `[line ${this.line}] ${this.message}` : this.message;
  }
}

/** Thrown by error(); carries an arbitrary Lua value so pcall can return it. */
export class LuauThrow extends Error {
  constructor(public value: unknown, public line?: number) {
    super(typeof value === "string" ? value : "error object");
  }
}
