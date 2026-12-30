import React, { Suspense } from 'react';
import { Button, Result, Spin } from 'antd';
import { useLocation } from './lib/router';
import IndexPage from './pages/index.js';

const ResultsPage = React.lazy(() => import('./pages/results.js'));
const TaskPage = React.lazy(() => import('./pages/task.js'));
const SeriesPage = React.lazy(() => import('./pages/series.js'));
const ComparePage = React.lazy(() => import('./pages/compare.js'));
const NotFoundPage = React.lazy(() => import('./pages/404.js'));

class RouteErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidUpdate(prevProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <Result
          status="error"
          title="Page failed to render"
          subTitle={String(this.state.error?.message || this.state.error)}
          extra={<Button type="primary" onClick={() => window.location.reload()}>Reload</Button>}
        />
      );
    }
    return this.props.children;
  }
}

function normalizePath(pathname) {
  const clean = String(pathname || '/').replace(/\/+$/, '');
  return clean || '/';
}

export default function App() {
  const location = useLocation();
  const path = normalizePath(location.pathname);

  let page;
  if (path === '/') page = <IndexPage location={location} />;
  else if (path === '/results') page = <ResultsPage location={location} />;
  else if (path === '/task') page = <TaskPage location={location} />;
  else if (path === '/series') page = <SeriesPage location={location} />;
  else if (path === '/compare') page = <ComparePage location={location} />;
  else page = <NotFoundPage location={location} />;

  return (
    <RouteErrorBoundary resetKey={`${location.pathname}${location.search}`}>
      <Suspense fallback={<div style={{ display: 'flex', justifyContent: 'center', padding: 64 }}><Spin size="large" /></div>}>
        {page}
      </Suspense>
    </RouteErrorBoundary>
  );
}
