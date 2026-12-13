import fs from 'node:fs';
import path from 'node:path';

/**
 * A widget folder is one with a `widget.ts` in it: the renderer finds widgets
 * by those manifests, so this rule cannot drift from what the app treats as a
 * widget. Anything else under `components/` -- `shared`, the settings window,
 * the hosts, `WidgetContainer` -- is not a widget and is not checked.
 */
const WIDGET_MANIFEST = 'widget.ts';

/** Test and story harnesses compose widgets by design. */
const isHarness = (filename) =>
  /\.(spec|stories)\./.test(path.basename(filename));

const toPosix = (value) => value.split(path.sep).join('/');

const resolveSpecifier = (filename, source, root) => {
  if (source.startsWith('.')) {
    return path.resolve(path.dirname(filename), source);
  }
  if (source.startsWith('@irdashies/frontend/')) {
    return path.join(
      root,
      'src',
      'frontend',
      source.slice('@irdashies/frontend/'.length)
    );
  }
  return undefined;
};

/**
 * The widget folder a path belongs to: the nearest ancestor under
 * `src/frontend/components` holding a `widget.ts`, or undefined.
 */
const widgetOf = (target, root, cache) => {
  const components = path.join(root, 'src', 'frontend', 'components');
  let current = target;
  try {
    if (fs.statSync(current).isFile()) current = path.dirname(current);
  } catch {
    current = path.dirname(current);
  }
  const visited = [];
  while (toPosix(current).startsWith(toPosix(components) + '/')) {
    if (cache.has(current)) {
      const found = cache.get(current);
      for (const dir of visited) cache.set(dir, found);
      return found;
    }
    visited.push(current);
    if (fs.existsSync(path.join(current, WIDGET_MANIFEST))) {
      const name = path.basename(current);
      for (const dir of visited) cache.set(dir, name);
      return name;
    }
    current = path.dirname(current);
  }
  for (const dir of visited) cache.set(dir, undefined);
  return undefined;
};

const rule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'A widget may not import another widget; shared code lives in frontend/domain or components/shared (N3).',
    },
    schema: [
      {
        type: 'object',
        properties: {
          allow: {
            type: 'array',
            items: {
              type: 'array',
              items: { type: 'string' },
              minItems: 2,
              maxItems: 2,
            },
          },
          root: { type: 'string' },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      crossWidget:
        'Widget "{{from}}" must not import widget "{{to}}": move the shared code to frontend/domain or components/shared.',
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const root = options.root ?? process.cwd();
    const allowed = new Set(
      (options.allow ?? []).flatMap(([a, b]) => [`${a}>${b}`, `${b}>${a}`])
    );
    const cache = new Map();
    const importer = context.filename;

    if (isHarness(importer)) return {};

    const from = widgetOf(path.resolve(importer), root, cache);
    if (!from) return {};

    const check = (node) => {
      const source = node?.value;
      if (typeof source !== 'string') return;
      const target = resolveSpecifier(importer, source, root);
      if (!target) return;
      const to = widgetOf(target, root, cache);
      if (!to || to === from || allowed.has(`${from}>${to}`)) return;
      context.report({ node, messageId: 'crossWidget', data: { from, to } });
    };

    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) =>
        node.source?.type === 'Literal' ? check(node.source) : undefined,
    };
  },
};

export default rule;
