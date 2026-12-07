// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useEffect, useRef, useState } from 'react';
import LogicalCanvas from './LogicalCanvas';
import type { TableDropPayload } from './LogicalCanvas';
import ModelPreview from './ModelPreview';
import type { PreviewResult } from './ModelPreview';
import PhysicalCanvas from './PhysicalCanvas';
import RelationshipDialog from './RelationshipDialog';
import { modelReducer, nextIds } from './reducer';
import type { ModelAction } from './reducer';
import type { Model, PhysicalTableInput, Relationship } from './types';
import './model.css';

export type { PreviewResult } from './ModelPreview';

export interface ModelTableInfo {
  name: string;
  schema?: string;
  connection?: string;
}

export interface ModelEditorProps {
  model: Model;
  onChange(model: Model): void;
  tables: ModelTableInfo[];
  fieldsOf(tableId: string): string[];
  previewModel(model: Model, logicalId?: string): Promise<PreviewResult>;
}

type EditorView = 'logical' | { physical: string };

interface RelationshipEditorState {
  index: number;
  relationship: Relationship;
}

function logicalName(model: Model, logicalId: string): string {
  const logical = model.logical.find((candidate) => candidate.id === logicalId);
  if (!logical) return logicalId;
  if (logical.name?.trim()) return logical.name;
  return (
    model.tables.find((table) => table.id === logical.physical.root)?.name ??
    logicalId
  );
}

function previewErrorMessage(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message;
  if (typeof cause === 'string' && cause.trim()) return cause;
  return 'Unable to load the model preview.';
}

export function ModelEditor({
  model,
  onChange,
  tables,
  fieldsOf,
  previewModel,
}: ModelEditorProps) {
  const [view, setView] = useState<EditorView>('logical');
  const [selectedLogical, setSelectedLogical] = useState<string | undefined>();
  const [relationshipEditor, setRelationshipEditor] =
    useState<RelationshipEditorState | null>(null);
  const [preview, setPreview] = useState<PreviewResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | undefined>();

  // PhysicalCanvas can emit addTable, addJoin and removeLogical in one drop.
  // Reduce against the latest emitted model so none of those actions is lost.
  const workingModel = useRef(model);
  useEffect(() => {
    workingModel.current = model;
  }, [model]);

  const physicalViewId = view === 'logical' ? undefined : view.physical;
  const selectedLogicalId =
    selectedLogical &&
    model.logical.some((logical) => logical.id === selectedLogical)
      ? selectedLogical
      : model.logical[0]?.id;
  const previewLogicalId =
    physicalViewId ??
    (model.relationships.length === 0 ? selectedLogicalId : undefined);
  // Pivot applies to the logical table being previewed (the open physical layer, else the selected or only logical table)
  const pivotLogicalId = model.relationships.length === 0 ? previewLogicalId : physicalViewId;
  const canPreview =
    model.logical.length > 0 &&
    (view === 'logical' ||
      model.logical.some((logical) => logical.id === physicalViewId));

  useEffect(() => {
    if (!canPreview) {
      setPreview(null);
      setLoading(false);
      setError(undefined);
      return;
    }

    const incomplete = model.logical
      .flatMap((logical) => logical.physical.joins.map((join, index) => ({ logical, join, index })))
      .find(({ join }) => join.on.length === 0);
    if (incomplete) {
      setPreview(null);
      setLoading(false);
      setError(
        `Join ${incomplete.index + 1} of "${incomplete.logical.name || incomplete.logical.id}" has no join clause. Open the join and pick a field from each table.`,
      );
      return;
    }

    let active = true;
    setLoading(true);
    setError(undefined);

    async function loadPreview(): Promise<void> {
      try {
        // Without a logicalId, the preview API uses the first related pair.
        const result = await previewModel(model, previewLogicalId);
        if (!active) return;
        setPreview(result);
        setLoading(false);
      } catch (cause: unknown) {
        if (!active) return;
        setPreview(null);
        setError(previewErrorMessage(cause));
        setLoading(false);
      }
    }

    void loadPreview();
    return () => {
      active = false;
    };
  }, [canPreview, model, previewLogicalId, previewModel]);

  function apply(action: ModelAction): Model {
    const next = modelReducer(workingModel.current, action, fieldsOf);
    workingModel.current = next;
    onChange(next);
    return next;
  }

  function addTable(payload: TableDropPayload): void {
    const match = tables.find(
      (candidate) =>
        candidate.name === payload.name &&
        (payload.schema === undefined || candidate.schema === payload.schema) &&
        (payload.connection === undefined ||
          candidate.connection === payload.connection),
    );
    const schema = payload.schema ?? match?.schema;
    const connection = payload.connection ?? match?.connection;
    const table: PhysicalTableInput = {
      name: payload.name,
      table: schema ? `${schema}.${payload.name}` : payload.name,
      ...(connection === undefined ? {} : { connection }),
    };
    const logicalId = nextIds(workingModel.current).logicalId;
    apply({ type: 'addTable', table });
    setSelectedLogical(logicalId);
  }

  function addRelationship(from: string, to: string): void {
    const next = apply({
      type: 'addRelationship',
      relationship: { from, to },
    });
    const index = next.relationships.length - 1;
    const relationship = next.relationships[index];
    if (relationship) setRelationshipEditor({ index, relationship });
    setSelectedLogical(from);
  }

  function editRelationship(index: number): void {
    const relationship = model.relationships[index];
    if (relationship) setRelationshipEditor({ index, relationship });
  }

  function saveRelationship(relationship: Relationship): void {
    if (!relationshipEditor) return;
    apply({
      type: 'updateRelationship',
      index: relationshipEditor.index,
      patch: relationship,
    });
    setRelationshipEditor(null);
  }

  function deleteRelationship(): void {
    if (!relationshipEditor) return;
    apply({ type: 'removeRelationship', index: relationshipEditor.index });
    setRelationshipEditor(null);
  }

  function removeLogical(logicalId: string): void {
    const next = apply({ type: 'removeLogical', id: logicalId });
    setRelationshipEditor(null);
    setSelectedLogical((current) =>
      current === logicalId ? next.logical[0]?.id : current,
    );
    setView((current) =>
      current !== 'logical' && current.physical === logicalId
        ? 'logical'
        : current,
    );
  }

  function openPhysical(logicalId: string): void {
    setSelectedLogical(logicalId);
    setRelationshipEditor(null);
    setView({ physical: logicalId });
  }

  const activeRelationship = relationshipEditor
    ? model.relationships[relationshipEditor.index] ??
      relationshipEditor.relationship
    : undefined;
  const activeFrom = activeRelationship
    ? model.logical.find((logical) => logical.id === activeRelationship.from)
    : undefined;
  const activeTo = activeRelationship
    ? model.logical.find((logical) => logical.id === activeRelationship.to)
    : undefined;

  return (
    <section
      className="ds-m-model-editor"
      data-testid="model-editor"
      aria-label="Model editor"
    >
      <div className="ds-m-model-editor-canvas">
        {view === 'logical' ? (
          <LogicalCanvas
            model={model}
            selectedLogical={selectedLogicalId}
            onAddTable={addTable}
            onAddRelationship={addRelationship}
            onEditRelationship={editRelationship}
            onOpenPhysical={openPhysical}
            onRemove={removeLogical}
          />
        ) : (
          <PhysicalCanvas
            key={view.physical}
            model={model}
            logicalId={view.physical}
            fieldsOf={fieldsOf}
            available={tables}
            onBack={() => setView('logical')}
            onChange={apply}
          />
        )}
      </div>

      <ModelPreview
        preview={preview}
        loading={loading}
        error={error}
        pivot={
          pivotLogicalId
            ? {
                pivots: model.logical.find((logical) => logical.id === pivotLogicalId)?.physical.pivots ?? [],
                onPivot: (columns) => apply({ type: 'addPivot', logicalId: pivotLogicalId, columns }),
                onRename: (pivotId, field, name) => apply({ type: 'renamePivotField', logicalId: pivotLogicalId, pivotId, field, name }),
                onRemove: (pivotId) => apply({ type: 'removePivot', logicalId: pivotLogicalId, pivotId }),
              }
            : undefined
        }
      />

      {relationshipEditor && activeRelationship && (
        <RelationshipDialog
          key={relationshipEditor.index}
          relationship={activeRelationship}
          fromName={logicalName(model, activeRelationship.from)}
          toName={logicalName(model, activeRelationship.to)}
          fromFields={activeFrom ? fieldsOf(activeFrom.physical.root) : []}
          toFields={activeTo ? fieldsOf(activeTo.physical.root) : []}
          onSave={saveRelationship}
          onDelete={deleteRelationship}
          onClose={() => setRelationshipEditor(null)}
        />
      )}
    </section>
  );
}

export default ModelEditor;
