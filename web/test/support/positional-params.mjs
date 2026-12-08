// The TypeScript half of tests/always/test_positional_params.py (docs/plans/phase-4-contract.md §8.6, step 4h).
// Prints a JSON array of [name, count] pairs, one per function under web/src that takes more than three positional
// parameters: the name is `<path relative to web/src>::<qualified name>`, the count is its positional parameters. The
// TypeScript compiler (web/node_modules/typescript) does the parsing.
//
// Counted: function declarations, methods, constructors, accessors, and arrow or function expressions assigned to a name
// (a variable, a property, a class field, or the target of `=`). Not counted: a callback passed inline as an argument,
// a function type, an interface's method signature, an overload or abstract signature (no body), and a declaration file.
// A destructured or rest parameter counts as one; the `this` parameter does not count.

import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const WEB = fileURLToPath(new URL("../../", import.meta.url));
const SRC = join(WEB, "src");
const ts = createRequire(join(WEB, "package.json"))("typescript");
const MAX_POSITIONAL = 3;

function implementationFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return implementationFiles(path);
    const isSource = /\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts");
    return isSource ? [path] : [];
  });
}

function memberName(name) {
  return name.getText();
}

// The name a class, function, method, accessor, property or variable gives to what it encloses.
function ownName(node) {
  if (ts.isClassDeclaration(node) || ts.isClassExpression(node)) return node.name?.text;
  if (ts.isFunctionDeclaration(node) || ts.isFunctionExpression(node)) return node.name?.text;
  if (ts.isConstructorDeclaration(node)) return "constructor";
  if (ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) return memberName(node.name);
  if (ts.isPropertyDeclaration(node) || ts.isPropertyAssignment(node)) return memberName(node.name);
  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) return node.name.text;
  return undefined;
}

function assignmentTarget(left) {
  if (!ts.isIdentifier(left) && !ts.isPropertyAccessExpression(left)) return undefined;
  return left.getText().replace(/^this\./, "");
}

// The name an arrow or function expression is given by the node that holds it, and that holder. An expression passed
// inline as an argument has no holder, so it has no name and is not counted.
function namedBy(fn) {
  let holder = fn;
  while (holder.parent && isWrapper(holder.parent)) holder = holder.parent;
  const parent = holder.parent;
  if (!parent) return undefined;
  if (ts.isVariableDeclaration(parent) && parent.initializer === holder && ts.isIdentifier(parent.name)) {
    return { name: parent.name.text, holder: parent };
  }
  if (ts.isPropertyAssignment(parent) && parent.initializer === holder) {
    return { name: memberName(parent.name), holder: parent };
  }
  if (ts.isPropertyDeclaration(parent) && parent.initializer === holder) {
    return { name: memberName(parent.name), holder: parent };
  }
  if (
    ts.isBinaryExpression(parent) &&
    parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    parent.right === holder
  ) {
    const name = assignmentTarget(parent.left);
    return name === undefined ? undefined : { name, holder: parent };
  }
  return undefined;
}

function isWrapper(node) {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  );
}

// The function's own name and the node that gives it; undefined when the node is not a counted function.
function functionName(node) {
  if (!node.body) return undefined;
  if (ts.isFunctionDeclaration(node)) return { name: node.name?.text ?? "default" };
  if (ts.isConstructorDeclaration(node)) return { name: "constructor" };
  if (ts.isMethodDeclaration(node) || ts.isGetAccessor(node) || ts.isSetAccessor(node)) {
    return { name: memberName(node.name) };
  }
  if (ts.isArrowFunction(node) || ts.isFunctionExpression(node)) return namedBy(node);
  return undefined;
}

// The enclosing names, outermost first, then the function's own. The holder's name is the function's own, so the walk
// skips the holder rather than repeating it.
function qualifiedName(node, own, holder) {
  const enclosing = [];
  for (let up = node.parent; up; up = up.parent) {
    const name = up === holder ? undefined : ownName(up);
    if (name !== undefined) enclosing.unshift(name);
  }
  return [...enclosing, own].join(".");
}

function positionalCount(fn) {
  return fn.parameters.filter((parameter) => !(ts.isIdentifier(parameter.name) && parameter.name.text === "this"))
    .length;
}

function offendersIn(path) {
  const kind = path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(path, readFileSync(path, "utf-8"), ts.ScriptTarget.Latest, true, kind);
  const prefix = relative(SRC, path).split(sep).join("/");
  const found = [];
  const visit = (node) => {
    const named = functionName(node);
    const count = named && positionalCount(node);
    if (named && count > MAX_POSITIONAL) {
      found.push([`${prefix}::${qualifiedName(node, named.name, named.holder)}`, count]);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

const offenders = implementationFiles(SRC)
  .sort()
  .flatMap((path) => offendersIn(path));
process.stdout.write(JSON.stringify(offenders));
