// Prompt 2.4.1 (Checkpoint B): the hierarchy composition, for nested structures (notebooks, folders, projects with
// subprojects, storage locations). The module supplies the nodes and what choosing one does; this component arranges
// the navigation (COMPOSITIONS in designContract.ts):
//
//   breadcrumbs  Simple      one level at a time with the path as buttons
//   tree         Advanced    an expandable tree (WAI-ARIA tree: arrows, Home, End, Enter)
//   drill        Phone       one level per page with Back to the parent (Android Back too)
//   columns      Game Menu   one column per level, moved through with the D-pad
//   tree         Computer    the same tree, dense
import React, { useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight } from 'lucide-react';
import { useBackHandler } from '../../../core/backNavigation';
import { NarrowNote, useComposition } from './useComposition';

export interface HierarchyNode {
  id: string;
  label: string;
  meta?: string;
  children?: readonly HierarchyNode[];
}

export interface HierarchyNavProps {
  label: string;
  nodes: readonly HierarchyNode[];
  selectedId?: string | null;
  onSelect: (node: HierarchyNode) => void;
}

/** The chain of nodes from a root to `id`, or [] when it is not in the tree. */
export function pathTo(nodes: readonly HierarchyNode[], id: string): HierarchyNode[] {
  for (const node of nodes) {
    if (node.id === id) return [node];
    const below = node.children ? pathTo(node.children, id) : [];
    if (below.length) return [node, ...below];
  }
  return [];
}

/** Visible tree rows in order, given the expanded set. */
export function visibleRows(nodes: readonly HierarchyNode[], expanded: ReadonlySet<string>, level = 1, parent: string | null = null): Array<{ node: HierarchyNode; level: number; parent: string | null }> {
  return nodes.flatMap(node => [
    { node, level, parent },
    ...(node.children?.length && expanded.has(node.id) ? visibleRows(node.children, expanded, level + 1, node.id) : []),
  ]);
}

const Tree: React.FC<HierarchyNavProps> = ({ label, nodes, selectedId, onSelect }) => {
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(selectedId ? pathTo(nodes, selectedId).slice(0, -1).map(node => node.id) : []));
  const rows = useMemo(() => visibleRows(nodes, expanded), [nodes, expanded]);
  const [active, setActive] = useState<string | undefined>(selectedId ?? undefined);
  const activeId = rows.some(row => row.node.id === active) ? active : rows[0]?.node.id;
  const listRef = useRef<HTMLUListElement | null>(null);
  const focusRow = (id: string | undefined) => {
    if (!id) return;
    setActive(id);
    window.requestAnimationFrame?.(() => listRef.current?.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"]`)?.focus());
  };
  const toggle = (id: string, open?: boolean) => setExpanded(current => {
    const next = new Set(current);
    if (open ?? !next.has(id)) next.add(id); else next.delete(id);
    return next;
  });
  const onKeyDown = (event: React.KeyboardEvent, index: number) => {
    const row = rows[index];
    const hasChildren = Boolean(row.node.children?.length);
    switch (event.key) {
      case 'ArrowDown': focusRow(rows[index + 1]?.node.id); break;
      case 'ArrowUp': focusRow(rows[index - 1]?.node.id); break;
      case 'Home': focusRow(rows[0]?.node.id); break;
      case 'End': focusRow(rows[rows.length - 1]?.node.id); break;
      case 'ArrowRight':
        if (hasChildren && !expanded.has(row.node.id)) toggle(row.node.id, true);
        else if (hasChildren) focusRow(rows[index + 1]?.node.id);
        else return;
        break;
      case 'ArrowLeft':
        if (hasChildren && expanded.has(row.node.id)) toggle(row.node.id, false);
        else if (row.parent) focusRow(row.parent);
        else return;
        break;
      case 'Enter': case ' ': onSelect(row.node); break;
      default: return;
    }
    event.preventDefault();
  };
  return (
    <ul ref={listRef} className="dp-cmp-hn-tree" role="tree" aria-label={label}>
      {rows.map(({ node, level }, index) => {
        const hasChildren = Boolean(node.children?.length);
        return (
          <li key={node.id} role="treeitem" data-node={node.id} aria-level={level} aria-selected={node.id === selectedId}
            aria-expanded={hasChildren ? expanded.has(node.id) : undefined} tabIndex={node.id === activeId ? 0 : -1}
            className="dp-cmp-hn-row" style={{ ['--dp-cmp-level' as string]: level - 1 }}
            onKeyDown={event => onKeyDown(event, index)} onFocus={() => setActive(node.id)}
            onClick={() => { setActive(node.id); onSelect(node); }}>
            <span className="dp-cmp-hn-twisty" aria-hidden="true" onClick={event => { if (hasChildren) { event.stopPropagation(); toggle(node.id); } }}>
              {hasChildren ? (expanded.has(node.id) ? <ChevronDown size={14} /> : <ChevronRight size={14} />) : null}
            </span>
            <span className="dp-cmp-hn-label">{node.label}</span>
            {node.meta && <span className="dp-cmp-hn-meta dp-muted">{node.meta}</span>}
          </li>
        );
      })}
    </ul>
  );
};

const Levels: React.FC<HierarchyNavProps & { arrangement: string }> = ({ label, nodes, selectedId, onSelect, arrangement }) => {
  // The open path: the parents whose children are shown.
  const [path, setPath] = useState<HierarchyNode[]>(() => (selectedId ? pathTo(nodes, selectedId).slice(0, -1) : []));
  const open = (node: HierarchyNode, depth: number) => {
    onSelect(node);
    if (node.children?.length) setPath([...path.slice(0, depth), node]);
  };
  // Back goes up one level in the page-per-level arrangements; Game Menu columns stay visible, so Back leaves the module.
  useBackHandler(path.length > 0 && (arrangement === 'drill' || arrangement === 'breadcrumbs'), 'detail', () => { setPath(path.slice(0, -1)); return true; });
  const levelList = (items: readonly HierarchyNode[], depth: number, name: string) => (
    <ul className="dp-cmp-hn-level" role="list" aria-label={name}>
      {items.map(node => (
        <li key={node.id}>
          <button type="button" className="dp-cmp-hn-item" aria-current={node.id === selectedId ? 'true' : undefined}
            data-open={path[depth]?.id === node.id || undefined} onClick={() => open(node, depth)}>
            <span className="dp-cmp-hn-label">{node.label}</span>
            {node.meta && <span className="dp-cmp-hn-meta dp-muted">{node.meta}</span>}
            {node.children?.length ? <ChevronRight size={18} aria-hidden="true" /> : null}
          </button>
        </li>
      ))}
    </ul>
  );
  if (arrangement === 'columns') {
    return (
      <div className="dp-cmp-hn-columns">
        {levelList(nodes, 0, label)}
        {path.map((node, depth) => <React.Fragment key={node.id}>{levelList(node.children ?? [], depth + 1, node.label)}</React.Fragment>)}
      </div>
    );
  }
  const current = path[path.length - 1];
  return (
    <div className="dp-cmp-hn-drill">
      {arrangement === 'breadcrumbs' ? (
        <nav className="dp-cmp-hn-crumbs" aria-label={`${label} path`}>
          <button type="button" className="dp-btn dp-btn-ghost" aria-current={!current ? 'location' : undefined} onClick={() => setPath([])}>{label}</button>
          {path.map((node, index) => (
            <React.Fragment key={node.id}>
              <ChevronRight size={14} aria-hidden="true" />
              <button type="button" className="dp-btn dp-btn-ghost" aria-current={index === path.length - 1 ? 'location' : undefined} onClick={() => setPath(path.slice(0, index + 1))}>{node.label}</button>
            </React.Fragment>
          ))}
        </nav>
      ) : arrangement === 'drill' && current ? (
        <header className="dp-cmp-hn-head">
          <button type="button" className="dp-btn dp-cmp-close" onClick={() => setPath(path.slice(0, -1))} aria-label={`Back to ${path[path.length - 2]?.label ?? label}`}>
            <ArrowLeft size={18} aria-hidden="true" /> {path[path.length - 2]?.label ?? label}
          </button>
          <h3 className="dp-cmp-hn-title">{current.label}</h3>
        </header>
      ) : null}
      {levelList(current?.children ?? nodes, path.length, current?.label ?? label)}
    </div>
  );
};

export const HierarchyNav: React.FC<HierarchyNavProps> = props => {
  const { ref, mode, arrangement, narrowFallback } = useComposition<HTMLDivElement>('hierarchy');
  return (
    <div ref={ref} className="dp-cmp dp-cmp-hn" role="region" aria-label={props.label} data-composition="hierarchy" data-arrangement={arrangement} data-mode={mode}>
      <NarrowNote show={narrowFallback} />
      {arrangement === 'tree' ? <Tree {...props} /> : <Levels {...props} arrangement={arrangement} />}
    </div>
  );
};
