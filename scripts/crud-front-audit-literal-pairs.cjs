const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const { getFrontBackendCandidates } = require('../dist/modules/access/front-backend-catalog');
const root = path.resolve(__dirname, '..');
const sourceRoot = path.join(root, 'src', 'modules');
const files = [];
function walk(dir) {
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = path.join(dir, item.name);
    if (item.isDirectory()) walk(name);
    else if (item.name.endsWith('.ts') && !item.name.endsWith('.spec.ts')) files.push(name);
  }
}
walk(sourceRoot);
const literal = [], dynamic = [];
for (const file of files) {
  const content = fs.readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, content, ts.ScriptTarget.Latest, true);
  const visit = (node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'getEffectiveCrudPermissions' && node.arguments.length >= 3) {
      const [,front,backend] = node.arguments;
      const position = source.getLineAndCharacterOfPosition(node.getStart(source));
      const location = `${path.relative(root, file).replace(/\\/g, '/')}:${position.line + 1}`;
      if (ts.isStringLiteral(front) && ts.isStringLiteral(backend)) {
        const mapped = getFrontBackendCandidates(front.text).some((code) => code.toLowerCase() === backend.text.toLowerCase());
        literal.push({ front: front.text, backend: backend.text, location, mapped });
      } else dynamic.push({ location, front: front.getText(source), backend: backend.getText(source) });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
const result = { utc: new Date().toISOString(), literal, dynamic,
  missing: literal.filter((row) => !row.mapped),
  limitations: 'Análisis de sintaxis local; expresiones dinámicas, constantes, clientes externos y rutas sin resolver quedan pendientes. No certifica autorización efectiva ni ejecución.' };
const output = path.join(root, 'outputs', 'crud_front_literal_pairs_audit.json');
fs.writeFileSync(output, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
process.stdout.write(JSON.stringify({ literal: literal.length, dynamic: dynamic.length, missing: result.missing, output }) + '\n');
