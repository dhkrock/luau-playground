import type { Block, Expr, FunctionBody, Pos, Stat, TableField } from "./ast";
import { LuauError } from "./errors";
import { tokenize, type Token } from "./lexer";

// [left, right] binding power. Right < left means right-associative.
const BINARY_PRIORITY: Record<string, [number, number]> = {
  or: [1, 1],
  and: [2, 2],
  "<": [3, 3], ">": [3, 3], "<=": [3, 3], ">=": [3, 3], "~=": [3, 3], "==": [3, 3],
  "..": [5, 4],
  "+": [6, 6], "-": [6, 6],
  "*": [7, 7], "/": [7, 7], "//": [7, 7], "%": [7, 7],
  "^": [10, 9],
};
const UNARY_PRIORITY = 8;

const COMPOUND_OPS = new Set(["+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="]);

export function parse(src: string): Block {
  return new Parser(tokenize(src)).parseChunk();
}

class Parser {
  private i = 0;
  constructor(private tokens: Token[]) {}

  // ---------- token helpers ----------
  private get tok(): Token {
    return this.tokens[this.i];
  }
  private peek(n = 1): Token {
    return this.tokens[Math.min(this.i + n, this.tokens.length - 1)];
  }
  private next(): Token {
    const t = this.tokens[this.i];
    if (t.type !== "eof") this.i++;
    return t;
  }
  private is(value: string): boolean {
    const t = this.tok;
    return (t.type === "op" || t.type === "keyword") && t.value === value;
  }
  private isName(value: string): boolean {
    return this.tok.type === "name" && this.tok.value === value;
  }
  private accept(value: string): boolean {
    if (this.is(value)) { this.next(); return true; }
    return false;
  }
  private error(msg: string, t: Token = this.tok): never {
    throw new LuauError(msg, t.line, t.col);
  }
  private expect(value: string, opener?: Token): Token {
    if (!this.is(value)) {
      const near = this.tok.type === "eof" ? "<eof>" : `'${this.tok.value}'`;
      const extra = opener && opener.line !== this.tok.line ? ` (to close '${opener.value}' at line ${opener.line})` : "";
      this.error(`expected '${value}' near ${near}${extra}`);
    }
    return this.next();
  }
  private expectName(): string {
    if (this.tok.type !== "name") this.error(`expected identifier near '${this.tok.value}'`);
    return this.next().value;
  }
  private pos(t: Token = this.tok): Pos {
    return { line: t.line, col: t.col };
  }

  // ---------- blocks & statements ----------
  parseChunk(): Block {
    const block = this.parseBlock();
    if (this.tok.type !== "eof") this.error(`unexpected '${this.tok.value}'`);
    return block;
  }

  private blockEnds(): boolean {
    const t = this.tok;
    if (t.type === "eof") return true;
    return t.type === "keyword" && ["end", "else", "elseif", "until"].includes(t.value);
  }

  private parseBlock(): Block {
    const stats: Stat[] = [];
    while (!this.blockEnds()) {
      if (this.accept(";")) continue;
      if (this.is("return")) {
        stats.push(this.parseReturn());
        break;
      }
      const s = this.parseStatement();
      if (s) stats.push(s);
    }
    return stats;
  }

  private parseReturn(): Stat {
    const p = this.pos();
    this.next();
    let values: Expr[] = [];
    if (!this.blockEnds() && !this.is(";")) values = this.parseExprList();
    this.accept(";");
    return { kind: "Return", values, ...p };
  }

  private parseStatement(): Stat | null {
    const t = this.tok;
    const p = this.pos();

    if (t.type === "keyword") {
      switch (t.value) {
        case "local": return this.parseLocal();
        case "if": return this.parseIf();
        case "while": {
          this.next();
          const cond = this.parseExpr();
          const doTok = this.expect("do");
          const body = this.parseBlock();
          this.expect("end", doTok);
          return { kind: "While", cond, body, ...p };
        }
        case "do": {
          this.next();
          const body = this.parseBlock();
          this.expect("end", t);
          return { kind: "Do", body, ...p };
        }
        case "for": return this.parseFor();
        case "repeat": {
          this.next();
          const body = this.parseBlock();
          this.expect("until", t);
          const cond = this.parseExpr();
          return { kind: "Repeat", body, cond, ...p };
        }
        case "function": {
          this.next();
          let target: Expr = { kind: "Name", name: this.expectName(), ...p };
          let fullName = (target as { name: string }).name;
          let isMethod = false;
          while (this.is(".") || this.is(":")) {
            const sep = this.next().value;
            const kp = this.pos();
            const key = this.expectName();
            fullName += sep + key;
            target = { kind: "Index", object: target, key: { kind: "String", value: key, ...kp }, ...kp };
            if (sep === ":") { isMethod = true; break; }
          }
          const func = this.parseFunctionBody(fullName, isMethod, t);
          return { kind: "Function", target, func, isMethod, ...p };
        }
        case "break":
          this.next();
          return { kind: "Break", ...p };
      }
    }

    // Luau contextual keywords
    if (t.type === "name") {
      if (t.value === "continue" && this.isStatementBoundary(this.peek())) {
        this.next();
        return { kind: "Continue", ...p };
      }
      if ((t.value === "type" && this.peek().type === "name") ||
          (t.value === "export" && this.peek().type === "name" && this.peek().value === "type")) {
        this.skipTypeAlias();
        return null;
      }
    }

    // expression statement: call or assignment
    const expr = this.parseSuffixedExpr();
    if (this.is("=") || this.is(",")) {
      const targets = [expr];
      while (this.accept(",")) targets.push(this.parseSuffixedExpr());
      for (const tg of targets) this.checkAssignable(tg);
      this.expect("=");
      const values = this.parseExprList();
      return { kind: "Assign", targets, values, ...p };
    }
    if (this.tok.type === "op" && COMPOUND_OPS.has(this.tok.value)) {
      const op = this.next().value.slice(0, -1);
      this.checkAssignable(expr);
      const value = this.parseExpr();
      return { kind: "CompoundAssign", op, target: expr, value, ...p };
    }
    if (expr.kind !== "Call" && expr.kind !== "MethodCall") {
      this.error("syntax error: expected assignment or function call", t);
    }
    return { kind: "CallStat", call: expr, ...p };
  }

  private isStatementBoundary(t: Token): boolean {
    if (t.type === "eof") return true;
    if (t.type === "keyword") return true;
    if (t.type === "name") return true;
    return t.type === "op" && t.value === ";";
  }

  private checkAssignable(e: Expr) {
    if (e.kind !== "Name" && e.kind !== "Index") {
      throw new LuauError("cannot assign to this expression", e.line, e.col);
    }
  }

  private parseLocal(): Stat {
    const p = this.pos();
    this.next();
    if (this.accept("function")) {
      const name = this.expectName();
      const func = this.parseFunctionBody(name, false, this.tokens[this.i - 2]);
      return { kind: "LocalFunction", name, func, ...p };
    }
    const names = [this.parseBinding()];
    while (this.accept(",")) names.push(this.parseBinding());
    let values: Expr[] = [];
    if (this.accept("=")) values = this.parseExprList();
    return { kind: "Local", names, values, ...p };
  }

  /** name [: type] [<attrib>] */
  private parseBinding(): string {
    const name = this.expectName();
    if (this.accept(":")) this.skipType();
    return name;
  }

  private parseIf(): Stat {
    const p = this.pos();
    const ifTok = this.next();
    const clauses: { cond: Expr; body: Block }[] = [];
    const cond = this.parseExpr();
    this.expect("then");
    clauses.push({ cond, body: this.parseBlock() });
    let elseBlock: Block | null = null;
    for (;;) {
      if (this.accept("elseif")) {
        const c = this.parseExpr();
        this.expect("then");
        clauses.push({ cond: c, body: this.parseBlock() });
      } else if (this.accept("else")) {
        elseBlock = this.parseBlock();
        this.expect("end", ifTok);
        break;
      } else {
        this.expect("end", ifTok);
        break;
      }
    }
    return { kind: "If", clauses, else: elseBlock, ...p };
  }

  private parseFor(): Stat {
    const p = this.pos();
    const forTok = this.next();
    const first = this.parseBinding();
    if (this.accept("=")) {
      const start = this.parseExpr();
      this.expect(",");
      const limit = this.parseExpr();
      const step = this.accept(",") ? this.parseExpr() : null;
      this.expect("do");
      const body = this.parseBlock();
      this.expect("end", forTok);
      return { kind: "NumericFor", var: first, start, limit, step, body, ...p };
    }
    const names = [first];
    while (this.accept(",")) names.push(this.parseBinding());
    this.expect("in");
    const exprs = this.parseExprList();
    this.expect("do");
    const body = this.parseBlock();
    this.expect("end", forTok);
    return { kind: "GenericFor", names, exprs, body, ...p };
  }

  private parseFunctionBody(name: string, isMethod: boolean, opener: Token): FunctionBody {
    if (this.is("<")) this.skipGenericParams();
    const open = this.expect("(");
    const params: string[] = isMethod ? ["self"] : [];
    let isVararg = false;
    if (!this.is(")")) {
      do {
        if (this.accept("...")) {
          isVararg = true;
          if (this.accept(":")) this.skipType();
          break;
        }
        params.push(this.parseBinding());
      } while (this.accept(","));
    }
    this.expect(")", open);
    if (this.accept(":")) this.skipReturnType();
    const body = this.parseBlock();
    this.expect("end", opener);
    return { name, params, isVararg, body };
  }

  // ---------- expressions ----------
  private parseExprList(): Expr[] {
    const list = [this.parseExpr()];
    while (this.accept(",")) list.push(this.parseExpr());
    return list;
  }

  parseExpr(limit = 0): Expr {
    let left: Expr;
    const t = this.tok;
    if (this.is("not") || this.is("-") || this.is("#")) {
      this.next();
      const operand = this.parseExpr(UNARY_PRIORITY);
      left = { kind: "Unary", op: t.value, operand, ...this.pos(t) };
    } else {
      left = this.parseSimpleExpr();
    }

    for (;;) {
      const opTok = this.tok;
      const op = opTok.value;
      const prio = (opTok.type === "op" || opTok.type === "keyword") ? BINARY_PRIORITY[op] : undefined;
      if (!prio || prio[0] <= limit) break;
      this.next();
      const right = this.parseExpr(prio[1]);
      left = { kind: "Binary", op, left, right, ...this.pos(opTok) };
    }
    return left;
  }

  private parseSimpleExpr(): Expr {
    const t = this.tok;
    const p = this.pos();
    let e: Expr;
    switch (t.type) {
      case "number":
        this.next();
        e = { kind: "Number", value: Number(t.value), ...p };
        break;
      case "string":
        this.next();
        e = { kind: "String", value: t.value, ...p };
        break;
      case "interp": {
        this.next();
        const exprs = t.parts!.exprs.map((x) => {
          const sub = new Parser(tokenize(x.src).map((tk) => ({
            ...tk,
            line: tk.line + x.line - 1,
            col: tk.line === 1 ? tk.col + x.col - 1 : tk.col,
          })));
          const ex = sub.parseExpr();
          if (sub.tok.type !== "eof") sub.error(`unexpected '${sub.tok.value}' in interpolated string`);
          return ex;
        });
        e = { kind: "Interp", text: t.parts!.text, exprs, ...p };
        break;
      }
      case "keyword":
        switch (t.value) {
          case "nil": this.next(); e = { kind: "Nil", ...p }; break;
          case "true": this.next(); e = { kind: "True", ...p }; break;
          case "false": this.next(); e = { kind: "False", ...p }; break;
          case "function":
            this.next();
            e = { kind: "Function", func: this.parseFunctionBody("anonymous", false, t), ...p };
            break;
          case "if":
            e = this.parseIfExpr();
            break;
          default:
            this.error(`unexpected '${t.value}'`);
        }
        break;
      case "op":
        if (t.value === "...") { this.next(); e = { kind: "Vararg", ...p }; break; }
        if (t.value === "{") { e = this.parseTable(); break; }
        e = this.parseSuffixedExpr();
        break;
      default:
        e = this.parseSuffixedExpr();
    }
    // Luau type assertion: expr :: Type
    while (this.accept("::")) this.skipType();
    return e;
  }

  private parseIfExpr(): Expr {
    const p = this.pos();
    this.next();
    const cond = this.parseExpr();
    this.expect("then");
    const then = this.parseExpr();
    const elseifs: { cond: Expr; then: Expr }[] = [];
    while (this.accept("elseif")) {
      const c = this.parseExpr();
      this.expect("then");
      elseifs.push({ cond: c, then: this.parseExpr() });
    }
    this.expect("else");
    const elseExpr = this.parseExpr();
    return { kind: "IfExpr", cond, then, elseifs, else: elseExpr, ...p };
  }

  private parsePrimaryExpr(): Expr {
    const t = this.tok;
    const p = this.pos();
    if (t.type === "name") {
      this.next();
      return { kind: "Name", name: t.value, ...p };
    }
    if (this.is("(")) {
      this.next();
      const expr = this.parseExpr();
      this.expect(")", t);
      return { kind: "Paren", expr, ...p };
    }
    const near = t.type === "eof" ? "<eof>" : `'${t.value}'`;
    return this.error(`unexpected symbol near ${near}`);
  }

  private parseSuffixedExpr(): Expr {
    let e = this.parsePrimaryExpr();
    for (;;) {
      const t = this.tok;
      const p = this.pos();
      if (this.is(".")) {
        this.next();
        const kp = this.pos();
        const name = this.expectName();
        e = { kind: "Index", object: e, key: { kind: "String", value: name, ...kp }, ...p };
      } else if (this.is("[")) {
        this.next();
        const key = this.parseExpr();
        this.expect("]", t);
        e = { kind: "Index", object: e, key, ...p };
      } else if (this.is(":")) {
        this.next();
        const method = this.expectName();
        const args = this.parseCallArgs();
        e = { kind: "MethodCall", object: e, method, args, ...p };
      } else if (this.is("(") || this.is("{") || t.type === "string" || t.type === "interp") {
        // Lua quirk: a call's '(' must be on the same line to avoid ambiguity.
        if (this.is("(") && t.line !== this.tokens[this.i - 1].line) {
          this.error("ambiguous syntax: function call or new statement? put the '(' on the previous line");
        }
        const args = this.parseCallArgs();
        e = { kind: "Call", callee: e, args, ...p };
      } else {
        return e;
      }
    }
  }

  private parseCallArgs(): Expr[] {
    const t = this.tok;
    if (t.type === "string") {
      this.next();
      return [{ kind: "String", value: t.value, ...this.pos(t) }];
    }
    if (t.type === "interp") return [this.parseSimpleExpr()];
    if (this.is("{")) return [this.parseTable()];
    const open = this.expect("(");
    if (this.accept(")")) return [];
    const args = this.parseExprList();
    this.expect(")", open);
    return args;
  }

  private parseTable(): Expr {
    const p = this.pos();
    const open = this.expect("{");
    const fields: TableField[] = [];
    while (!this.is("}")) {
      if (this.is("[")) {
        this.next();
        const key = this.parseExpr();
        this.expect("]");
        this.expect("=");
        fields.push({ kind: "Keyed", key, value: this.parseExpr() });
      } else if (this.tok.type === "name" && this.peek().type === "op" && this.peek().value === "=") {
        const key = this.next().value;
        this.next();
        fields.push({ kind: "Named", key, value: this.parseExpr() });
      } else {
        fields.push({ kind: "Positional", value: this.parseExpr() });
      }
      if (!this.accept(",") && !this.accept(";")) break;
    }
    this.expect("}", open);
    return { kind: "Table", fields, ...p };
  }

  // ---------- Luau type annotations (parsed and discarded) ----------
  private skipTypeAlias() {
    if (this.isName("export")) this.next();
    this.next(); // 'type'
    this.expectName();
    if (this.is("<")) this.skipGenericParams();
    this.expect("=");
    this.skipType();
  }

  private skipGenericParams() {
    this.expect("<");
    let depth = 1;
    while (depth > 0) {
      if (this.tok.type === "eof") this.error("unfinished generic parameter list");
      if (this.is("<")) depth++;
      else if (this.is(">")) depth--;
      this.next();
    }
  }

  private skipReturnType() {
    if (this.is("(")) {
      this.skipParenType();
      if (this.accept("->")) this.skipReturnType();
      return;
    }
    this.skipType();
  }

  private skipParenType() {
    const open = this.expect("(");
    while (!this.is(")")) {
      if (this.accept("...")) {
        if (!this.is(")") && !this.is(",")) this.skipType();
      } else {
        // named function-type params: (x: number) -> ...
        if (this.tok.type === "name" && this.peek().type === "op" && this.peek().value === ":") {
          this.next(); this.next();
        }
        this.skipType();
      }
      if (!this.accept(",")) break;
    }
    this.expect(")", open);
  }

  skipType() {
    this.skipSimpleType();
    for (;;) {
      if (this.accept("?")) continue;
      if (this.accept("|") || this.accept("&")) { this.skipSimpleType(); continue; }
      break;
    }
  }

  private skipSimpleType() {
    const t = this.tok;
    if (this.accept("?")) return;
    if (this.is("|") || this.is("&")) this.next();
    if (t.type === "string" || this.is("nil") || this.is("true") || this.is("false")) {
      this.next();
      return;
    }
    if (this.is("...")) { this.next(); this.skipType(); return; }
    if (this.is("<")) { this.skipGenericParams(); this.skipSimpleType(); return; }
    if (this.is("(")) {
      this.skipParenType();
      if (this.accept("->")) this.skipReturnType();
      return;
    }
    if (this.is("{")) {
      const open = this.next();
      while (!this.is("}")) {
        if (this.is("[")) {
          this.next();
          this.skipType();
          this.expect("]");
          this.expect(":");
          this.skipType();
        } else if (this.tok.type === "name" && this.peek().value === ":" && this.peek().type === "op") {
          this.next(); this.next();
          this.skipType();
        } else {
          this.skipType();
        }
        if (!this.accept(",") && !this.accept(";")) break;
      }
      this.expect("}", open);
      return;
    }
    if (t.type === "name") {
      this.next();
      if (t.value === "typeof" && this.is("(")) {
        const open = this.next();
        this.parseExpr();
        this.expect(")", open);
        return;
      }
      while (this.accept(".")) this.expectName();
      if (this.is("<")) this.skipGenericParams();
      return;
    }
    this.error(`expected type near '${t.value}'`);
  }
}
