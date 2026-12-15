/** A lexical scope. Each `local` lives in exactly one scope; closures capture the chain. */
export class Scope {
  private vars = new Map<string, unknown>();
  constructor(public parent: Scope | null) {}

  declare(name: string, value: unknown) {
    this.vars.set(name, value);
  }

  /** Returns the scope that owns `name`, or null for a global. */
  lookup(name: string): Scope | null {
    let s: Scope | null = this;
    while (s) {
      if (s.vars.has(name)) return s;
      s = s.parent;
    }
    return null;
  }

  get(name: string): unknown {
    return this.vars.get(name);
  }

  set(name: string, value: unknown) {
    this.vars.set(name, value);
  }
}
