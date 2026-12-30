import React from 'react';
import ReactDOM from 'react-dom';
import { Modal } from 'antd';
import { guardHistory } from './components/leaveGuard.mjs';
import App from './App.jsx';

guardHistory((content, leave) => Modal.confirm({
  title: 'Leave this page?',
  content,
  okText: 'Leave',
  cancelText: 'Stay',
  autoFocusButton: 'cancel',
  onOk: leave,
}));

ReactDOM.render(<App />, document.getElementById('root'));
