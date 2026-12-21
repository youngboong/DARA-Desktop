import React from 'react';
import styled from 'styled-components';
import { Upload } from 'antd';
import { LoadingOutlined } from '@ant-design/icons';

/**
 * shortcut: rc-upload 4 opens its file dialog on Enter only; Space on a control announced as
 * role="button" must open it too (drop on antd 5). Shared by UploadButton and Submit drop zones.
 */
export function openUploadOnSpace(event) {
  if (event.defaultPrevented || event.key !== ' ' || event.altKey || event.ctrlKey || event.metaKey) return;
  const target = event.target;
  if (!(target instanceof HTMLElement) || !target.matches('.ant-upload[role="button"]')) return;
  event.preventDefault();
  target.click();
}

const Wrap = styled.span`
  display: inline-block;
  /* The Upload wrapper span[role=button] is the sole tab stop; hug the button face so its focus ring aligns cleanly. */
  .ant-upload[role='button'] {
    display: inline-flex;
    border-radius: var(--dara-radius);
  }
  .dara-upload-face {
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
  .ant-upload-disabled,
  .ant-upload-disabled[role='button'] {
    cursor: not-allowed;
  }
  .ant-upload-disabled .dara-upload-face,
  .ant-upload-disabled .dara-upload-face:hover {
    color: var(--dara-text-hint);
    border-color: var(--dara-border);
    background: var(--dara-surface-sunken);
    cursor: not-allowed;
    pointer-events: none;
  }
`;

/**
 * File-picker button backed by antd Upload. Renders a styled span inside Upload's span[role=button]
 * so there is one button in the accessibility tree, one tab stop, Space and Enter both open the
 * chooser, and the accessible name starts with the visible text (`srSuffix` appends visually hidden
 * context for WCAG 2.5.3 Label in Name).
 */
export default function UploadButton({
  children,
  icon = null,
  size = 'middle',
  disabled = false,
  loading = false,
  srSuffix = '',
  ...uploadProps
}) {
  const isDisabled = Boolean(disabled || loading);
  const sizeClass = size === 'small' ? ' ant-btn-sm' : size === 'large' ? ' ant-btn-lg' : '';
  const shownIcon = loading ? <LoadingOutlined aria-hidden="true" /> : icon;
  return (
    <Wrap onKeyDown={openUploadOnSpace}>
      <Upload {...uploadProps} disabled={isDisabled}>
        <span className={`ant-btn ant-btn-default${sizeClass} dara-upload-face`}>
          {shownIcon}
          <span>{children}{srSuffix ? <span className="dara-sr-only">{srSuffix}</span> : null}</span>
        </span>
      </Upload>
    </Wrap>
  );
}
