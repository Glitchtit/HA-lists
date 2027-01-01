import { memo } from 'react';
import { Handle, Position } from 'reactflow';
import { attachmentUrl } from '../../../api';
import Icon from '../../ui/Icon';

function formatSize(n) {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function FileNode({ data, selected }) {
  const href = data?.board_id && data?.media_filename
    ? attachmentUrl(data.board_id, data.media_filename)
    : null;
  const label = data?.title || data?.media_alt || data?.media_filename || 'file';
  const size = formatSize(data?.media_size);

  return (
    <div
      className={`bn bn-file ${selected ? 'selected' : ''}`}
    >
      <Handle type="target" position={Position.Top} />
      <div className="bn-header">
        <Icon name="note" className="text-ink-3" />
        <span className="bn-header-title" title={label}>{label}</span>
      </div>
      <div className="bn-body bn-file-body">
        <div className="bn-file-meta">
          {data?.media_mime && <span>{data.media_mime}</span>}
          {size && <span>{size}</span>}
        </div>
        {href && (
          <a
            className="btn btn-soft nodrag"
            href={href}
            download={data?.title || data?.media_filename}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Icon name="export" />Download
          </a>
        )}
      </div>
      <Handle type="source" position={Position.Bottom} />
    </div>
  );
}

export default memo(FileNode);
