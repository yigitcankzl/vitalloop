import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="wrap">
      <header className="ph">
        <h1>No page here.</h1>
        <p className="lede">Go to the <Link to="/">Overview</Link> or to <Link to="/verify/runs">All runs</Link>.</p>
      </header>
    </div>
  );
}
