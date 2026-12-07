// SPDX-License-Identifier: Apache-2.0
// Copyright 2026 Prateek Bhargava
import { useId, useState } from 'react';
import {
  AlertCircle,
  ChevronDown,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import './CanvasError.css';

const CONNECTION_MARKERS = [
  'connect',
  'reach',
  'refused',
  'unreachable',
  'timed out',
  'did not answer',
  'authentication',
  'credential',
  'host',
  'server',
] as const;

function isConnectionProblem(message: string): boolean {
  const normalizedMessage = message.toLowerCase();
  return CONNECTION_MARKERS.some((marker) =>
    normalizedMessage.includes(marker),
  );
}

export function CanvasError({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const [showDetails, setShowDetails] = useState(false);
  const detailsId = useId();
  const headline = isConnectionProblem(message)
    ? 'Unable to connect to the data source'
    : 'Unable to complete the query';

  return (
    <div
      className="canvas-error"
      data-testid="canvas-error"
      role="alert"
    >
      <AlertCircle
        className="canvas-error__icon"
        size={18}
        aria-hidden="true"
      />
      <div className="canvas-error__body">
        <strong className="canvas-error__headline">{headline}</strong>
        <div className="canvas-error__actions">
          <button
            type="button"
            className="canvas-error__toggle"
            aria-expanded={showDetails}
            aria-controls={detailsId}
            onClick={() => setShowDetails((visible) => !visible)}
          >
            {showDetails ? (
              <ChevronDown size={16} aria-hidden="true" />
            ) : (
              <ChevronRight size={16} aria-hidden="true" />
            )}
            <span>{showDetails ? 'Hide details' : 'Show details'}</span>
          </button>
          <button
            type="button"
            className="canvas-error__retry"
            onClick={onRetry}
          >
            <RefreshCw size={16} aria-hidden="true" />
            <span>Retry</span>
          </button>
        </div>
        <pre
          id={detailsId}
          className="canvas-error__details"
          hidden={!showDetails}
        >
          {message}
        </pre>
      </div>
    </div>
  );
}
