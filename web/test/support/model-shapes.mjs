// Lists what each file given on the command line exports, as JSON on stdout:
// { "<file name without .ts>": { "interfaces": { "<Interface>": ["<property>", ...] }, "unions": ["<Alias>", ...] } }.
// "interfaces" holds each exported interface's property names; "unions" each exported type alias that is a union of object
// literals (a discriminated union such as NeedsInput). Run by tests/base/test_model_twins.py with node, which reads typescript
// from web/node_modules (this file sits under web/).
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import ts from "typescript";

const isExported = (node) => node.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword);

const shapes = {};
for (const file of process.argv.slice(2)) {
  const text = readFileSync(file, "utf8");
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const interfaces = {};
  const unions = [];
  for (const statement of source.statements) {
    if (!isExported(statement)) continue;
    if (ts.isInterfaceDeclaration(statement)) {
      interfaces[statement.name.text] = statement.members
        .filter(ts.isPropertySignature)
        .map((member) =>
          ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)
            ? member.name.text
            : member.name.getText(source),
        );
    } else if (
      ts.isTypeAliasDeclaration(statement) &&
      ts.isUnionTypeNode(statement.type) &&
      statement.type.types.every(ts.isTypeLiteralNode)
    ) {
      unions.push(statement.name.text);
    }
  }
  shapes[basename(file, ".ts")] = { interfaces, unions };
}
process.stdout.write(JSON.stringify(shapes));
