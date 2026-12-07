// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useState } from 'react';
import type { Zone2 } from './spec2';
import './EditTextDialog.css';

type ObjectType = 'image' | 'web' | 'button' | 'download';
const TITLES: Record<ObjectType, string> = {
  image: 'Edit Image',
  web: 'Edit Web Page',
  button: 'Edit Navigation Button',
  download: 'Edit Download Button',
};
const MAX_IMAGE_BYTES = 2_000_000;

type Destination = 'sheet' | 'dashboard' | 'url' | 'toggle' | 'none';

function destinationOf(zone: Zone2): Destination {
  if (zone.toggles) return 'toggle';
  if (zone.target?.sheet) return 'sheet';
  if (zone.target?.dashboard) return 'dashboard';
  if (zone.target?.url) return 'url';
  return 'none';
}

/** Settings dialog for Image, Web Page, Navigation and Download objects (no window.prompt). */
export function ObjectDialog({
  zone,
  sheets,
  dashboards,
  zones,
  onSave,
  onCancel,
}: {
  zone: Zone2;
  sheets: string[];
  dashboards: string[];
  zones: Zone2[];
  onSave: (patch: Partial<Zone2>) => void;
  onCancel: () => void;
}) {
  const type = zone.type as ObjectType;
  const [src, setSrc] = useState(zone.src ?? '');
  const [url, setUrl] = useState(zone.url ?? '');
  const [alt, setAlt] = useState(zone.alt ?? '');
  const [link, setLink] = useState(zone.target?.url && type === 'image' ? zone.target.url : '');
  const [fit, setFit] = useState<NonNullable<Zone2['fit']>>(zone.fit ?? 'standard');
  const [label, setLabel] = useState(zone.label ?? '');
  const [tooltip, setTooltip] = useState(zone.tooltip ?? '');
  const [destination, setDestination] = useState<Destination>(destinationOf(zone));
  const [destValue, setDestValue] = useState(
    zone.toggles ?? zone.target?.sheet ?? zone.target?.dashboard ?? (type === 'button' ? zone.target?.url : '') ?? '',
  );
  const [format, setFormat] = useState<NonNullable<Zone2['format']>>(zone.format ?? 'data');
  const [error, setError] = useState('');

  const chooseFile = (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_IMAGE_BYTES) {
      setError('Choose an image smaller than 2 MB, or paste its URL.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSrc(String(reader.result));
      setError('');
    };
    reader.readAsDataURL(file);
  };

  const save = () => {
    if (type === 'image') {
      onSave({
        src,
        alt,
        fit,
        target: link ? { url: link } : undefined,
      });
    } else if (type === 'web') {
      onSave({ url });
    } else if (type === 'button') {
      const patch: Partial<Zone2> = { label, tooltip, toggles: undefined, target: undefined };
      if (destination === 'toggle' && destValue) patch.toggles = destValue;
      else if (destination === 'sheet' && destValue) patch.target = { sheet: destValue };
      else if (destination === 'dashboard' && destValue) patch.target = { dashboard: destValue };
      else if (destination === 'url' && destValue) patch.target = { url: destValue };
      onSave(patch);
    } else {
      onSave({ label, tooltip, format });
    }
  };

  const containers = zones.filter((item) => item.type === 'container' && item.id !== 'root');
  const destOptions =
    destination === 'sheet' ? sheets : destination === 'dashboard' ? dashboards : containers.map((item) => item.id);

  return (
    <div className="edit-text__backdrop" onClick={(event) => event.stopPropagation()}>
      <div className="edit-text" role="dialog" aria-label={TITLES[type]} aria-modal="true">
        <h2>{TITLES[type]}</h2>

        {type === 'image' && (
          <>
            <label>
              Image URL
              <input aria-label="Image URL" value={src.startsWith('data:') ? '' : src} placeholder="https://" onChange={(event) => setSrc(event.target.value)} />
            </label>
            <label>
              Or choose a file
              <input aria-label="Image file" type="file" accept="image/*" onChange={(event) => chooseFile(event.target.files?.[0])} />
            </label>
            {src.startsWith('data:') && <p>Using the chosen file.</p>}
            <label>
              Fit
              <select aria-label="Fit" value={fit} onChange={(event) => setFit(event.target.value as NonNullable<Zone2['fit']>)}>
                <option value="standard">Fit image</option>
                <option value="entire">Center</option>
                <option value="fit_width">Fit width</option>
                <option value="fit_height">Fit height</option>
              </select>
            </label>
            <label>
              Alt text
              <input aria-label="Alt text" value={alt} onChange={(event) => setAlt(event.target.value)} />
            </label>
            <label>
              Link URL
              <input aria-label="Link URL" value={link} placeholder="https://" onChange={(event) => setLink(event.target.value)} />
            </label>
          </>
        )}

        {type === 'web' && (
          <>
            <label>
              URL
              <input aria-label="Web page URL" value={url} placeholder="https://" onChange={(event) => setUrl(event.target.value)} />
            </label>
            <p>Some sites do not allow being shown inside another page. ChartLane then shows a link to open the page instead.</p>
          </>
        )}

        {type === 'button' && (
          <>
            <label>
              Button text
              <input aria-label="Button text" value={label} onChange={(event) => setLabel(event.target.value)} />
            </label>
            <label>
              Tooltip
              <input aria-label="Tooltip" value={tooltip} onChange={(event) => setTooltip(event.target.value)} />
            </label>
            <label>
              Navigate to
              <select
                aria-label="Destination type"
                value={destination}
                onChange={(event) => {
                  setDestination(event.target.value as Destination);
                  setDestValue('');
                }}
              >
                <option value="none">Nothing</option>
                <option value="sheet">Sheet</option>
                <option value="dashboard">Dashboard</option>
                <option value="url">Web page URL</option>
                <option value="toggle">Show/hide a container</option>
              </select>
            </label>
            {destination === 'url' && (
              <label>
                URL
                <input aria-label="Destination URL" value={destValue} placeholder="https://" onChange={(event) => setDestValue(event.target.value)} />
              </label>
            )}
            {(destination === 'sheet' || destination === 'dashboard' || destination === 'toggle') && (
              <label>
                Destination
                <select aria-label="Destination" value={destValue} onChange={(event) => setDestValue(event.target.value)}>
                  <option value="">Choose…</option>
                  {destOptions.map((option) => (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}

        {type === 'download' && (
          <>
            <label>
              Button text
              <input aria-label="Button text" value={label} onChange={(event) => setLabel(event.target.value)} />
            </label>
            <label>
              Tooltip
              <input aria-label="Tooltip" value={tooltip} onChange={(event) => setTooltip(event.target.value)} />
            </label>
            <label>
              Format
              <select aria-label="Format" value={format} onChange={(event) => setFormat(event.target.value as NonNullable<Zone2['format']>)}>
                <option value="image">Image</option>
                <option value="pdf">PDF</option>
                <option value="crosstab">Crosstab</option>
                <option value="data">Data</option>
              </select>
            </label>
          </>
        )}

        {error && <p role="alert">{error}</p>}
        <div className="edit-text__footer">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="edit-text__ok" onClick={save}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
