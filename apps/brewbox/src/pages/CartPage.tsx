import { Link } from 'react-router-dom';
import { PRODUCTS } from '../data/products';

interface CartPageProps {
  cartIds: string[];
}

export function CartPage({ cartIds }: CartPageProps) {
  const items = cartIds.map((id) => PRODUCTS.find((p) => p.id === id) ?? PRODUCTS[0]!);
  const total = items.reduce((sum, p) => sum + p.price, 0);

  return (
    <div className="container">
      <h1>Your Cart</h1>
      <div className="checkout-box">
        {items.length === 0 ? (
          <p>Your cart currently has our default Discovery Box ($42).</p>
        ) : (
          <ul>
            {items.map((item, idx) => (
              <li key={`${item.id}-${idx}`}>
                {item.name} — ${item.price}
              </li>
            ))}
          </ul>
        )}
        <p>
          <strong>Total: ${total || 42}</strong>
        </p>
        <Link to="/checkout" className="btn">
          Proceed to checkout
        </Link>
      </div>
    </div>
  );
}
