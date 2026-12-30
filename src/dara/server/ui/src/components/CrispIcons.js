import React from 'react';

function CrispIcon({ viewBox = '0 0 16 16', size = 16, className = '', style, children, ...rest }) {
  return (
    <span
      role={rest['aria-hidden'] ? undefined : 'img'}
      className={`anticon dara-crisp-anticon${className ? ` ${className}` : ''}`}
      style={style}
      {...rest}
    >
      <svg
        className="dara-crisp-icon"
        viewBox={viewBox}
        width={size}
        height={size}
        fill="none"
        aria-hidden="true"
        focusable="false"
        shapeRendering="geometricPrecision"
      >
        {children}
      </svg>
    </span>
  );
}

export function CrispExclamationIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.5" fill="currentColor" />
      <rect x="7.15" y="4.1" width="1.7" height="4.6" rx="0.85" fill="#ffffff" />
      <circle cx="8" cy="11.15" r="0.95" fill="#ffffff" />
    </CrispIcon>
  );
}

export function CrispInfoIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.25" fill="currentColor" fillOpacity="0.10" stroke="currentColor" strokeWidth="1.45" />
      <rect x="7.2" y="7.1" width="1.6" height="4.4" rx="0.8" fill="currentColor" />
      <circle cx="8" cy="4.75" r="0.95" fill="currentColor" />
    </CrispIcon>
  );
}

export function CrispQuestionIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.25" fill="currentColor" fillOpacity="0.10" stroke="currentColor" strokeWidth="1.45" />
      <path
        d="M6.15 6.25a1.85 1.85 0 0 1 3.65.45c0 1.05-1.15 1.35-1.55 1.95-.18.26-.25.5-.25.85"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="11.4" r="0.9" fill="currentColor" />
    </CrispIcon>
  );
}

export function CrispWarningIcon(props) {
  return (
    <CrispIcon {...props}>
      <path
        d="M7.13 2.55a1 1 0 0 1 1.74 0l5.45 9.65A1 1 0 0 1 13.45 13.7H2.55a1 1 0 0 1-.87-1.5L7.13 2.55Z"
        fill="currentColor"
      />
      <rect x="7.2" y="5.7" width="1.6" height="3.8" rx="0.8" fill="#ffffff" />
      <circle cx="8" cy="11.35" r="0.9" fill="#ffffff" />
    </CrispIcon>
  );
}

export function CrispCheckIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.5" fill="currentColor" />
      <path
        d="M5.1 8.2 7.05 10.15 11.1 6.1"
        stroke="#ffffff"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </CrispIcon>
  );
}

export function CrispCloseIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.5" fill="currentColor" />
      <path
        d="M5.6 5.6 10.4 10.4M10.4 5.6 5.6 10.4"
        stroke="#ffffff"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </CrispIcon>
  );
}

export function CrispClockIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.25" fill="currentColor" fillOpacity="0.08" stroke="currentColor" strokeWidth="1.45" />
      <path
        d="M8 4.75V8.25L10.4 9.7"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </CrispIcon>
  );
}

export function CrispMinusIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.25" fill="currentColor" fillOpacity="0.08" stroke="currentColor" strokeWidth="1.45" />
      <path d="M5.25 8H10.75" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </CrispIcon>
  );
}

export function CrispTargetIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="4.25" stroke="currentColor" strokeWidth="1.5" />
      <path
        d="M8 1.5V3.75M8 12.25V14.5M1.5 8H3.75M12.25 8H14.5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <circle cx="8" cy="8" r="1.15" fill="currentColor" />
    </CrispIcon>
  );
}

export function CrispStopIcon(props) {
  return (
    <CrispIcon {...props}>
      <circle cx="8" cy="8" r="6.25" stroke="currentColor" strokeWidth="1.5" />
      <path d="M3.7 3.7 12.3 12.3" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </CrispIcon>
  );
}
