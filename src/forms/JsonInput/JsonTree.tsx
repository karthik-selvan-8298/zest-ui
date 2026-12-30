import * as React from 'react';
import { ChevronRightIcon } from '../../icons';
import type { JsonNode } from './json';

/** Paths are child indexes joined by dots; the root is the empty string. */
function childPath(path: string, index: number): string {
  return path === '' ? String(index) : `${path}.${index}`;
}

/** Every object/array below the root — what "Collapse all" folds. */
export function containerPaths(root: JsonNode): string[] {
  const paths: string[] = [];
  // Iterative: the document may be nested deeper than the call stack allows.
  const queue: Array<[JsonNode, string]> = [[root, '']];
  for (let entry = queue.pop(); entry; entry = queue.pop()) {
    const [node, path] = entry;
    node.children?.forEach((child, index) => {
      if (!child.children) return;
      const next = childPath(path, index);
      paths.push(next);
      queue.push([child, next]);
    });
  }
  return paths;
}

function summary(node: JsonNode): string {
  const count = node.children?.length ?? 0;
  if (node.kind === 'object') return `{ ${count} ${count === 1 ? 'key' : 'keys'} }`;
  return `[ ${count} ${count === 1 ? 'item' : 'items'} ]`;
}

interface JsonTreeNodeProps {
  node: JsonNode;
  path: string;
  /** Position in the parent array; shown in place of a key. */
  index?: number;
  collapsed: ReadonlySet<string>;
  onToggle: (path: string) => void;
}

/** The label before a value: the key as written, or the array index. */
function NodeLabel({ node, index }: Pick<JsonTreeNodeProps, 'node' | 'index'>) {
  if (node.key !== undefined) {
    return (
      <>
        <span data-token="key">{node.key}</span>
        <span data-token="punctuation">: </span>
      </>
    );
  }
  if (index !== undefined) {
    return <span className="zest-json-input__tree-index">{index}: </span>;
  }
  return null;
}

function JsonTreeNode({ node, path, index, collapsed, onToggle }: JsonTreeNodeProps) {
  if (!node.children) {
    return (
      <li className="zest-json-input__tree-leaf">
        <NodeLabel node={node} index={index} />
        <span data-token={node.kind}>{node.text}</span>
      </li>
    );
  }
  const expanded = !collapsed.has(path);
  const isArray = node.kind === 'array';
  return (
    <li>
      <button
        type="button"
        className="zest-json-input__tree-toggle zest-focusable"
        aria-expanded={expanded}
        onClick={() => onToggle(path)}
      >
        <ChevronRightIcon className="zest-json-input__tree-chevron" size="1em" />
        <NodeLabel node={node} index={index} />
        <span className="zest-json-input__tree-summary">{summary(node)}</span>
      </button>
      {expanded && node.children.length > 0 ? (
        <ul>
          {node.children.map((child, childIndex) => (
            <JsonTreeNode
              key={childIndex}
              node={child}
              path={childPath(path, childIndex)}
              index={isArray ? childIndex : undefined}
              collapsed={collapsed}
              onToggle={onToggle}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

export interface JsonTreeProps {
  root: JsonNode;
  collapsed: ReadonlySet<string>;
  onToggle: (path: string) => void;
}

/**
 * Read-only outline of a JSON document: objects and arrays are disclosure
 * buttons (`aria-expanded`), scalars are shown exactly as written. Internal
 * to `JsonInput`.
 */
export function JsonTree({ root, collapsed, onToggle }: JsonTreeProps) {
  return (
    <ul className="zest-json-input__tree-root">
      <JsonTreeNode node={root} path="" collapsed={collapsed} onToggle={onToggle} />
    </ul>
  );
}
