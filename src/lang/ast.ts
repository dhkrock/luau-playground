export interface Pos {
  line: number;
  col: number;
}

export type Expr = (
  | { kind: "Nil" }
  | { kind: "True" }
  | { kind: "False" }
  | { kind: "Number"; value: number }
  | { kind: "String"; value: string }
  | { kind: "Interp"; text: string[]; exprs: Expr[] }
  | { kind: "Vararg" }
  | { kind: "Name"; name: string }
  | { kind: "Index"; object: Expr; key: Expr }
  | { kind: "Call"; callee: Expr; args: Expr[] }
  | { kind: "MethodCall"; object: Expr; method: string; args: Expr[] }
  | { kind: "Function"; func: FunctionBody }
  | { kind: "Binary"; op: string; left: Expr; right: Expr }
  | { kind: "Unary"; op: string; operand: Expr }
  | { kind: "Table"; fields: TableField[] }
  | { kind: "Paren"; expr: Expr }
  | { kind: "IfExpr"; cond: Expr; then: Expr; elseifs: { cond: Expr; then: Expr }[]; else: Expr }
) &
  Pos;

export type TableField =
  | { kind: "Positional"; value: Expr }
  | { kind: "Named"; key: string; value: Expr }
  | { kind: "Keyed"; key: Expr; value: Expr };

export interface FunctionBody {
  name: string;
  params: string[];
  isVararg: boolean;
  body: Block;
}

export type Stat = (
  | { kind: "Local"; names: string[]; values: Expr[] }
  | { kind: "LocalFunction"; name: string; func: FunctionBody }
  | { kind: "Assign"; targets: Expr[]; values: Expr[] }
  | { kind: "CompoundAssign"; op: string; target: Expr; value: Expr }
  | { kind: "CallStat"; call: Expr }
  | { kind: "Do"; body: Block }
  | { kind: "While"; cond: Expr; body: Block }
  | { kind: "Repeat"; body: Block; cond: Expr }
  | { kind: "If"; clauses: { cond: Expr; body: Block }[]; else: Block | null }
  | { kind: "NumericFor"; var: string; start: Expr; limit: Expr; step: Expr | null; body: Block }
  | { kind: "GenericFor"; names: string[]; exprs: Expr[]; body: Block }
  | { kind: "Function"; target: Expr; func: FunctionBody; isMethod: boolean }
  | { kind: "Return"; values: Expr[] }
  | { kind: "Break" }
  | { kind: "Continue" }
) &
  Pos;

export type Block = Stat[];
