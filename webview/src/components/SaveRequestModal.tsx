import React from 'react';
import { CollectionTargetOption } from '../../../src/shared/types';

interface SaveRequestModalProps {
  initialName: string;
  targets: CollectionTargetOption[];
  initialCollectionId?: string;
  initialFolderId?: string;
  onSave: (payload: {
    name: string;
    collectionId: string;
    folderId?: string;
    newCollectionName?: string;
  }) => void;
  onClose: () => void;
}

export const SaveRequestModal: React.FC<SaveRequestModalProps> = ({
  initialName,
  targets,
  initialCollectionId,
  initialFolderId,
  onSave,
  onClose,
}) => {
  const [name, setName] = React.useState(initialName || 'New Request');
  const [createNew, setCreateNew] = React.useState(targets.length === 0);
  const [newCollectionName, setNewCollectionName] = React.useState('');
  const [selectedIdx, setSelectedIdx] = React.useState(() => {
    const idx = targets.findIndex(
      (t) => t.collectionId === initialCollectionId && t.folderId === initialFolderId,
    );
    return idx >= 0 ? idx : 0;
  });

  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleSubmit = (e: React.FormEvent): void => {
    e.preventDefault();
    if (!name.trim()) return;
    if (createNew) {
      if (!newCollectionName.trim()) return;
      onSave({
        name: name.trim(),
        collectionId: '',
        newCollectionName: newCollectionName.trim(),
      });
    } else {
      const target = targets[selectedIdx];
      if (!target) return;
      onSave({
        name: name.trim(),
        collectionId: target.collectionId,
        folderId: target.folderId,
      });
    }
  };

  return (
    <div className="lp-modal-backdrop" onClick={onClose}>
      <form className="lp-modal" style={{ width: 'min(480px, 92vw)' }} onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="lp-modal-header">
          <span>Save Request</span>
          <button type="button" className="ghost" onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="lp-modal-body">
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 12, color: 'var(--lp-fg-muted)' }}>Request Name</span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoFocus
              required
            />
          </label>

          {targets.length > 0 && (
            <div className="lp-radio-row">
              <label>
                <input
                  type="radio"
                  checked={!createNew}
                  onChange={() => setCreateNew(false)}
                />
                Existing Collection
              </label>
              <label>
                <input
                  type="radio"
                  checked={createNew}
                  onChange={() => setCreateNew(true)}
                />
                New Collection
              </label>
            </div>
          )}

          {createNew ? (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--lp-fg-muted)' }}>New Collection Name</span>
              <input
                type="text"
                value={newCollectionName}
                onChange={(e) => setNewCollectionName(e.target.value)}
                placeholder="e.g. Local API"
                required
              />
            </label>
          ) : (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--lp-fg-muted)' }}>Destination Collection / Folder</span>
              <select
                value={selectedIdx}
                onChange={(e) => setSelectedIdx(Number(e.target.value))}
              >
                {targets.map((t, idx) => (
                  <option key={`${t.collectionId}:${t.folderId ?? 'root'}`} value={idx}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="lp-modal-footer">
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary">
            Save
          </button>
        </div>
      </form>
    </div>
  );
};
