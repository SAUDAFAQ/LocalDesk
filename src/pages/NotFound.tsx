import { Link } from 'react-router-dom';

export default function NotFound() {
  return (
    <div className="prose center">
      <h1>Nothing here</h1>
      <p>That page doesn't exist.</p>
      <Link className="btn" to="/">Back to all tools</Link>
    </div>
  );
}
