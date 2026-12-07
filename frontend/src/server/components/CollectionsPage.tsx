// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useCallback, useEffect, useId, useState } from 'react';
import type { FormEvent } from 'react';
import { navigate, routeHref } from '../router';
import { serverApi } from '../serverApi';
import type { CollectionDetail, CollectionSummary } from '../collections';
import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { useToast } from './Toast';
import '../styles/collections.css';

function errorText(cause: unknown, fallback: string): string {
  return cause instanceof Error && cause.message ? cause.message : fallback;
}

export function NewCollectionDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (collection: CollectionSummary) => void }) {
  const formId = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [shared, setShared] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    try {
      const created = await serverApi.createCollection({ name: name.trim(), description: description.trim(), shared });
      onCreated(created);
      onClose();
    } catch (cause: unknown) {
      setError(errorText(cause, 'Could not create the collection.'));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="New Collection"
      onClose={onClose}
      footer={
        <>
          <button type="button" className="srv-btn srv-btn-quiet" disabled={busy} onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="srv-btn srv-btn-primary" data-testid="collection-create" disabled={busy || !name.trim()}>
            {busy ? 'Creating…' : 'Create'}
          </button>
        </>
      }
    >
      <form id={formId} className="srv-dsd-form" data-testid="collection-form" onSubmit={(event) => void create(event)}>
        <div className="srv-dsd-field">
          <label htmlFor={`${formId}-name`}>Name</label>
          <input id={`${formId}-name`} data-testid="collection-name" type="text" autoFocus value={name} disabled={busy} onChange={(event) => setName(event.target.value)} />
        </div>
        <div className="srv-dsd-field">
          <label htmlFor={`${formId}-desc`}>Description (optional)</label>
          <textarea id={`${formId}-desc`} data-testid="collection-description" rows={3} value={description} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
        </div>
        <label className="srv-dsd-radio">
          <input type="checkbox" data-testid="collection-shared" checked={shared} disabled={busy} onChange={(event) => setShared(event.target.checked)} />
          <span>Make it visible to others</span>
        </label>
        {error !== null && (
          <p className="srv-error" role="alert" data-testid="collection-error">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

/** Add a workbook or data source to one of the user's collections (or to a new one). */
export function AddToCollectionDialog({ itemType, itemId, itemName, onClose }: { itemType: 'workbook' | 'datasource'; itemId: number; itemName: string; onClose: () => void }) {
  const { show } = useToast();
  const [collections, setCollections] = useState<CollectionSummary[] | null>(null);
  const [newOpen, setNewOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.resolve()
      .then(() => serverApi.collections())
      .then((rows) => active && setCollections(rows.filter((row) => row.mine)))
      .catch((cause: unknown) => active && setError(errorText(cause, 'Could not load your collections.')));
    return () => {
      active = false;
    };
  }, []);

  async function add(collection: CollectionSummary): Promise<void> {
    try {
      await serverApi.addToCollection(collection.id, itemType, itemId);
      show(`Added to ${collection.name}.`, 'success');
      onClose();
    } catch (cause: unknown) {
      setError(errorText(cause, 'Could not add it to the collection.'));
    }
  }

  return (
    <>
      <Dialog title={`Add ${itemName} to a collection`} onClose={onClose} footer={<button type="button" className="srv-btn srv-btn-quiet" onClick={onClose}>Close</button>}>
        <div data-testid="add-to-collection">
          {collections === null && error === null && <p className="srv-muted">Loading…</p>}
          {collections !== null && collections.length === 0 && <p className="srv-muted">You have no collections yet.</p>}
          <ul className="srv-collection-pick">
            {(collections ?? []).map((collection) => (
              <li key={collection.id}>
                <button type="button" className="srv-btn" data-testid={`add-to-${collection.id}`} onClick={() => void add(collection)}>
                  {collection.name} <span className="srv-muted">({collection.itemCount})</span>
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="srv-btn srv-btn-primary" data-testid="add-to-new" onClick={() => setNewOpen(true)}>
            New collection…
          </button>
          {error !== null && <p className="srv-error" role="alert" data-testid="add-to-error">{error}</p>}
        </div>
      </Dialog>
      {newOpen && <NewCollectionDialog onClose={() => setNewOpen(false)} onCreated={(created) => void add(created)} />}
    </>
  );
}

export function CollectionsPage() {
  const [collections, setCollections] = useState<CollectionSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newOpen, setNewOpen] = useState(false);

  const load = useCallback(() => {
    Promise.resolve()
      .then(() => serverApi.collections())
      .then(setCollections)
      .catch((cause: unknown) => setError(errorText(cause, 'Could not load the collections.')));
  }, []);

  useEffect(load, [load]);

  return (
    <div className="srv-collections-page" data-testid="collections-page">
      <div className="srv-collections-header">
        <h1 className="srv-collections-title">Collections</h1>
        <button type="button" className="srv-btn srv-btn-primary" data-testid="new-collection" onClick={() => setNewOpen(true)}>
          New collection
        </button>
      </div>
      {error !== null && <p className="srv-error" role="alert">{error}</p>}
      {collections !== null && collections.length === 0 && (
        <p className="srv-muted" data-testid="collections-empty">
          No collections yet. A collection groups workbooks and data sources you want to keep together.
        </p>
      )}
      <ul className="srv-collection-cards">
        {(collections ?? []).map((collection) => (
          <li key={collection.id} className="srv-collection-card" data-testid={`collection-card-${collection.id}`}>
            <a href={routeHref('collection', { id: collection.id })}>
              <strong>{collection.name}</strong>
            </a>
            <span className="srv-muted">
              {collection.itemCount} item{collection.itemCount === 1 ? '' : 's'}
              {collection.shared ? ' · shared' : ''}
              {collection.mine ? '' : ` · by ${collection.ownerName}`}
            </span>
            {collection.description && <p className="srv-collection-desc">{collection.description}</p>}
          </li>
        ))}
      </ul>
      {newOpen && <NewCollectionDialog onClose={() => setNewOpen(false)} onCreated={(created) => navigate(routeHref('collection', { id: created.id }).replace(/^#/, ''))} />}
    </div>
  );
}

export function CollectionPage({ collectionId }: { collectionId: number }) {
  const { show } = useToast();
  const [collection, setCollection] = useState<CollectionDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(() => {
    Promise.resolve()
      .then(() => serverApi.getCollection(collectionId))
      .then(setCollection)
      .catch((cause: unknown) => setError(errorText(cause, 'Collection not found.')));
  }, [collectionId]);

  useEffect(load, [load]);

  if (error !== null) {
    return <p className="srv-error" role="alert" data-testid="collection-missing">{error}</p>;
  }
  if (collection === null) {
    return <p className="srv-muted" role="status">Loading…</p>;
  }

  async function remove(item: CollectionDetail['items'][number]): Promise<void> {
    try {
      setCollection(await serverApi.removeFromCollection(collectionId, item.itemType, item.itemId));
    } catch (cause: unknown) {
      show(errorText(cause, 'Could not remove it.'), 'error');
    }
  }

  async function toggleShared(): Promise<void> {
    if (collection === null) return;
    try {
      await serverApi.updateCollection(collectionId, { shared: !collection.shared });
      load();
    } catch (cause: unknown) {
      show(errorText(cause, 'Could not change sharing.'), 'error');
    }
  }

  return (
    <div className="srv-collections-page" data-testid="collection-page">
      <p className="srv-muted"><a href={routeHref('collections')}>Collections</a></p>
      <div className="srv-collections-header">
        <h1 className="srv-collections-title" data-testid="collection-title">{collection.name}</h1>
        {collection.mine && (
          <span className="srv-collections-actions">
            <button type="button" className="srv-btn" data-testid="collection-share-toggle" onClick={() => void toggleShared()}>
              {collection.shared ? 'Stop sharing' : 'Share with everyone'}
            </button>
            <button type="button" className="srv-btn srv-btn-danger" data-testid="collection-delete" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          </span>
        )}
      </div>
      <p className="srv-muted">
        {collection.mine ? 'Yours' : `By ${collection.ownerName}`}
        {collection.shared ? ' · visible to others' : ' · private'}
      </p>
      {collection.description && <p>{collection.description}</p>}
      {collection.items.length === 0 ? (
        <p className="srv-muted" data-testid="collection-empty">
          Nothing in this collection yet. Use “Add to collection…” on a workbook or data source.
        </p>
      ) : (
        <ul className="srv-collection-cards" data-testid="collection-items">
          {collection.items.map((item) => (
            <li key={`${item.itemType}-${item.itemId}`} className="srv-collection-card" data-testid={`collection-item-${item.itemType}-${item.itemId}`}>
              <a href={routeHref(item.itemType === 'workbook' ? 'workbook' : 'datasource', { id: item.itemId })}>
                <img src={item.thumbnailUrl} alt="" loading="lazy" className="srv-collection-thumb" />
                <strong>{item.name}</strong>
              </a>
              <span className="srv-muted">{item.projectPath}</span>
              {collection.mine && (
                <button type="button" className="srv-btn srv-btn-quiet" data-testid={`collection-remove-${item.itemType}-${item.itemId}`} onClick={() => void remove(item)}>
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {collection.hiddenCount > 0 && (
        <p className="srv-muted" data-testid="collection-hidden">
          {collection.hiddenCount} more item{collection.hiddenCount === 1 ? '' : 's'} you do not have access to.
        </p>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Delete collection?"
          message={`Delete "${collection.name}"? The content in it is not deleted.`}
          confirmLabel="Delete"
          danger
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() => {
            setConfirmDelete(false);
            void serverApi
              .deleteCollection(collectionId)
              .then(() => navigate(routeHref('collections').replace(/^#/, '')))
              .catch((cause: unknown) => show(errorText(cause, 'Could not delete it.'), 'error'));
          }}
        />
      )}
    </div>
  );
}
