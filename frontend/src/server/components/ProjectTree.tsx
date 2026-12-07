// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useMemo, useState } from 'react';
import type { KeyboardEvent, ReactElement } from 'react';
import { ChevronDown, ChevronRight, Lock } from 'lucide-react';
import type { Project } from '../types';
import '../styles/tree.css';

export interface ProjectTreeProps {
  projects: Project[];
  selectedId: number | null;
  onSelect: (id: number | null) => void;
}

interface ProjectNode {
  project: Project;
  children: ProjectNode[];
}

function compareNodes(a: ProjectNode, b: ProjectNode): number {
  return a.project.name.localeCompare(b.project.name) || a.project.id - b.project.id;
}

function buildTree(projects: Project[]): ProjectNode[] {
  const nodes = new Map<number, ProjectNode>();
  for (const project of projects) {
    nodes.set(project.id, { project, children: [] });
  }

  const roots: ProjectNode[] = [];
  for (const project of projects) {
    const node = nodes.get(project.id);
    if (!node) continue;

    const parent = project.parentId === null ? undefined : nodes.get(project.parentId);
    if (parent && parent !== node) {
      parent.children.push(node);
    } else {
      // Missing parents and self-references are treated as top-level projects.
      roots.push(node);
    }
  }

  for (const node of nodes.values()) {
    node.children.sort(compareNodes);
  }
  return roots.sort(compareNodes);
}

function selectedAncestors(projects: Project[], selectedId: number | null): Set<number> {
  const ancestors = new Set<number>();
  if (selectedId === null) return ancestors;

  const byId = new Map(projects.map((project) => [project.id, project]));
  const visited = new Set<number>();
  let current = byId.get(selectedId);

  while (current && current.parentId !== null && !visited.has(current.id)) {
    visited.add(current.id);
    const parent = byId.get(current.parentId);
    if (!parent) break;
    ancestors.add(parent.id);
    current = parent;
  }

  return ancestors;
}

export function ProjectTree({ projects, selectedId, onSelect }: ProjectTreeProps): ReactElement {
  const tree = useMemo(() => buildTree(projects), [projects]);
  const [expandedIds, setExpandedIds] = useState<Set<number>>(
    () => selectedAncestors(projects, selectedId),
  );

  useEffect(() => {
    const required = selectedAncestors(projects, selectedId);
    if (required.size === 0) return;

    setExpandedIds((current) => {
      const next = new Set(current);
      for (const id of required) next.add(id);
      return next.size === current.size ? current : next;
    });
  }, [projects, selectedId]);

  function setExpanded(id: number, expanded: boolean): void {
    setExpandedIds((current) => {
      if (current.has(id) === expanded) return current;
      const next = new Set(current);
      if (expanded) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleExpanded(id: number): void {
    setExpandedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleNodeKeyDown(event: KeyboardEvent<HTMLDivElement>, node: ProjectNode): void {
    if (event.target !== event.currentTarget) return;

    const { id } = node.project;
    const hasChildren = node.children.length > 0;

    if (event.key === 'Enter') {
      event.preventDefault();
      onSelect(id);
    } else if (event.key === 'ArrowRight' && hasChildren) {
      event.preventDefault();
      setExpanded(id, true);
    } else if (event.key === 'ArrowLeft' && hasChildren) {
      event.preventDefault();
      setExpanded(id, false);
    }
  }

  function renderNode(node: ProjectNode): ReactElement {
    const { project } = node;
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedIds.has(project.id);
    const isSelected = selectedId === project.id;
    const total = project.workbookCount + project.datasourceCount;
    const groupId = `srv-tree-children-${project.id}`;

    return (
      <li className="srv-tree-item" key={project.id}>
        <div
          className={`srv-tree-node${isSelected ? ' srv-tree-node-selected' : ''}`}
          data-testid={`tree-node-${project.id}`}
          role="treeitem"
          aria-selected={isSelected}
          aria-expanded={hasChildren ? isExpanded : undefined}
          tabIndex={0}
          onClick={() => onSelect(project.id)}
          onKeyDown={(event) => handleNodeKeyDown(event, node)}
        >
          {hasChildren ? (
            <button
              type="button"
              className="srv-tree-toggle"
              aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${project.name}`}
              aria-expanded={isExpanded}
              aria-controls={groupId}
              onClick={(event) => {
                event.stopPropagation();
                toggleExpanded(project.id);
              }}
            >
              {isExpanded ? (
                <ChevronDown size={15} aria-hidden="true" />
              ) : (
                <ChevronRight size={15} aria-hidden="true" />
              )}
            </button>
          ) : (
            <span className="srv-tree-toggle-spacer" aria-hidden="true" />
          )}

          <span className="srv-tree-name" title={project.description || undefined}>
            {project.name}
          </span>

          {project.contentPermissions !== 'managed_by_owner' && (
            <span className="srv-tree-lock" title="Content permissions are locked">
              <Lock size={13} strokeWidth={2} aria-hidden="true" />
            </span>
          )}

          <span className="srv-tree-count" aria-label={`${total} content items`}>
            {total}
          </span>
        </div>

        {hasChildren && isExpanded && (
          <ul className="srv-tree-children" id={groupId} role="group" aria-label={project.name}>
            {node.children.map((child) => renderNode(child))}
          </ul>
        )}
      </li>
    );
  }

  return (
    <nav className="srv-project-tree" data-testid="project-tree" aria-label="Project navigation">
      <button
        type="button"
        className={`srv-tree-all${selectedId === null ? ' srv-tree-all-selected' : ''}`}
        data-testid="tree-all"
        aria-selected={selectedId === null}
        onClick={() => onSelect(null)}
      >
        <span className="srv-tree-all-label">All content</span>
      </button>
      <ul className="srv-tree-list" role="tree" aria-label="Projects">
        {tree.map((node) => renderNode(node))}
      </ul>
    </nav>
  );
}
