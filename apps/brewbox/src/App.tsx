import { useEffect, useState } from 'react';
import { BrowserRouter, Link, Route, Routes } from 'react-router-dom';
import { ensureFlagsmithInit, flagsmith } from './flagsmithClient';
import { readLabState } from './lab';
import { CartPage } from './pages/CartPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { HomePage } from './pages/HomePage';
import { ProductPage } from './pages/ProductPage';
import { ThanksPage } from './pages/ThanksPage';
import './styles.css';

export function App() {
  const [tick, setTick] = useState(0);
  const [cartIds, setCartIds] = useState<string[]>(['discovery-box']);
  const [loggedIn, setLoggedIn] = useState(false);
  const lab = readLabState();

  useEffect(() => {
    void ensureFlagsmithInit(() => setTick((t) => t + 1));
  }, []);

  const currentIdentity =
    flagsmith.identity ?? flagsmith.getContext()?.identity?.identifier ?? 'loading...';

  const toggleLogin = async () => {
    if (!loggedIn) {
      setLoggedIn(true);
      await flagsmith.identify('user-42');
    } else {
      setLoggedIn(false);
      await flagsmith.logout();
    }
    setTick((t) => t + 1);
  };

  return (
    <BrowserRouter>
      <header className="topbar">
        <Link to="/" className="brand">
          <span>Brewbox</span>
          <span className={`lab-badge ${lab.active.size === 0 ? 'clean' : ''}`}>
            {lab.active.size === 0 ? 'clean' : `lab:${[...lab.active].join(',')}`}
          </span>
        </Link>

        <nav className="nav-links">
          <Link to="/">Roasts</Link>
          <Link to="/cart">Cart ({cartIds.length})</Link>
          <Link to="/checkout">Checkout</Link>
        </nav>

        <div className="identity-pill">
          <span data-testid="identity-display">{currentIdentity}</span>
          <button type="button" className="btn-secondary" onClick={() => void toggleLogin()}>
            {loggedIn ? 'Log out' : 'Log in'}
          </button>
        </div>
      </header>

      <Routes>
        <Route
          path="/"
          element={
            <HomePage
              lab={lab}
              tick={tick}
              onAddToCart={(id) => setCartIds((prev) => [...prev, id])}
            />
          }
        />
        <Route
          path="/product/:id"
          element={<ProductPage onAddToCart={(id) => setCartIds((prev) => [...prev, id])} />}
        />
        <Route path="/cart" element={<CartPage cartIds={cartIds} />} />
        <Route path="/checkout" element={<CheckoutPage lab={lab} tick={tick} />} />
        <Route path="/thanks" element={<ThanksPage />} />
      </Routes>
    </BrowserRouter>
  );
}
