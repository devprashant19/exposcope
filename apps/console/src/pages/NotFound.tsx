/**
 * @module console/pages/NotFound
 * What: Fallback route for unknown console URLs.
 * Why: The SPA fallback in `exposcope ui` serves index.html for any path, so the client must handle 404s.
 * Data source: none.
 */
import { Link } from 'react-router-dom';

export function NotFoundPage() {
  return (
    <div className="container page" style={{ textAlign: 'center', paddingTop: 96 }}>
      <span className="eyebrow">404</span>
      <h1 style={{ margin: '10px 0 0', fontSize: 36 }}>Nothing on screen here.</h1>
      <p className="muted">That page was never exposed. Try the audits instead.</p>
      <Link to="/audits" className="btn btn-primary" style={{ marginTop: 12 }}>
        Open audits
      </Link>
    </div>
  );
}
