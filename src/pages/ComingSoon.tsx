import { Link } from 'react-router-dom';
import { toolBySlug } from '../tools/registry';

export default function ComingSoon({ slug }: { slug: string }) {
  const t = toolBySlug(slug)!;
  return (
    <div className="prose center">
      <p className="eyebrow">{t.group}</p>
      <h1>{t.name}</h1>
      <p>{t.blurb}</p>
      <p className="muted">This tool is being built and will appear here soon.</p>
      <Link className="btn" to="/">Back to all tools</Link>
    </div>
  );
}
