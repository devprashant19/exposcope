import { Link } from 'react-router-dom';

export function ThanksPage() {
  return (
    <div className="container">
      <div className="hero" data-testid="order-confirmed">
        <h1>Order confirmed</h1>
        <p>Your Brewbox roast is scheduled for dispatch. Watch your inbox for brew notes.</p>
        <Link to="/" className="btn">
          Back to store
        </Link>
      </div>
    </div>
  );
}
