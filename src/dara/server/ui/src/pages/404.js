import React from 'react';
import { Button } from 'antd';
import Layout from '../components/Layout';

function NoFoundPage() {
  const [path, setPath] = React.useState('');
  // Read after mount, so the server-rendered page and the first client render agree.
  React.useEffect(() => { setPath(window.location.pathname); }, []);
  return (
    <Layout hasSider={false} title="Page not found">
      <div className="dara-empty" role="alert">
        <h1>Page not found</h1>
        {path ? <p><code>{path}</code> does not exist in AUTRIX.</p> : null}
        <div className="dara-empty-actions">
          <Button type="primary" href="/results/">Results</Button>
          <Button href="/">New analysis</Button>
        </div>
      </div>
    </Layout>
  );
}

export default NoFoundPage;
