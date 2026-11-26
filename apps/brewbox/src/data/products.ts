export interface CoffeeProduct {
  id: string;
  name: string;
  origin: string;
  roast: string;
  price: number;
  notes: string;
}

export const PRODUCTS: CoffeeProduct[] = [
  {
    id: 'ethiopia-yirgacheffe',
    name: 'Ethiopia Yirgacheffe',
    origin: 'Gedeb, Ethiopia',
    roast: 'Light',
    price: 18,
    notes: 'Jasmine, bergamot, white peach',
  },
  {
    id: 'colombia-huila',
    name: 'Colombia Huila Pink Bourbon',
    origin: 'Huila, Colombia',
    roast: 'Medium-Light',
    price: 20,
    notes: 'Blood orange, caramel, crisp finish',
  },
  {
    id: 'sumatra-mandheling',
    name: 'Sumatra Mandheling',
    origin: 'Aceh, Indonesia',
    roast: 'Medium-Dark',
    price: 17,
    notes: 'Dark cocoa, cedar, sweet spice',
  },
  {
    id: 'discovery-box',
    name: 'Roaster Discovery Box (3x250g)',
    origin: 'Rotating Single Origins',
    roast: 'Assorted',
    price: 42,
    notes: 'Freshly roasted weekly tasting flight',
  },
];
