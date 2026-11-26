import { Link, useParams } from 'react-router-dom';
import { PRODUCTS } from '../data/products';

interface ProductPageProps {
  onAddToCart: (productId: string) => void;
}

export function ProductPage({ onAddToCart }: ProductPageProps) {
  const { id } = useParams();
  const product = PRODUCTS.find((p) => p.id === id) ?? PRODUCTS[0]!;

  return (
    <div className="container">
      <Link to="/" style={{ color: 'var(--muted)', fontSize: '0.9rem' }}>
        ← Back to roasts
      </Link>
      <div className="hero" style={{ marginTop: 16 }}>
        <small style={{ color: 'var(--muted)' }}>
          {product.origin} · {product.roast} Roast
        </small>
        <h1>{product.name}</h1>
        <p>{product.notes}</p>
        <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
          <strong style={{ fontSize: '1.3rem' }}>${product.price}</strong>
          <button
            type="button"
            className="btn"
            onClick={() => onAddToCart(product.id)}
          >
            Add to cart
          </button>
          <Link to="/checkout" className="btn-secondary">
            Go to checkout
          </Link>
        </div>
      </div>
    </div>
  );
}
