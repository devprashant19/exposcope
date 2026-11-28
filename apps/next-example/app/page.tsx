import { BannerClient } from './BannerClient';

export default function HomePage() {
  return (
    <main style={{ padding: '24px', maxWidth: '800px', margin: '0 auto' }}>
      <h1>Exposcope Next.js Example</h1>
      <p>Scroll down to reach the below-the-fold free shipping banner slot.</p>
      <div
        style={{
          height: '1400px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          border: '1px dashed #cbd5e1',
          margin: '24px 0',
        }}
      >
        Above-the-fold product catalog spacer (1400px)
      </div>
      <BannerClient />
    </main>
  );
}
