import { DishArt, Thali } from './DishArt';

const SIDES = ['Masala Dosa', 'Kadai Paneer', 'Pani Puri', 'Lemon Rice', 'Gulab Jamun', 'Idli Sambar'];

// The laid table beside the sign-in and group-join forms.
export function TableArt({ children }: { children: string }) {
  return (
    <aside className="auth-art">
      <div className="table-top" aria-hidden="true"><Thali />{SIDES.map((n) => <DishArt key={n} name={n} size={200} />)}</div>
      <p>{children}</p>
    </aside>
  );
}
