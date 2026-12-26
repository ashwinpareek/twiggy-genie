import { DishArt } from './DishArt';

const TABLE = ['Veg Thali', 'Masala Dosa', 'Paneer Butter Masala', 'Pani Puri', 'Veg Dum Biryani', 'Gulab Jamun', 'Idli Sambar'];

// The laid table beside the sign-in and group-join forms.
export function TableArt({ children }: { children: string }) {
  return (
    <aside className="auth-art">
      <div className="table-top" aria-hidden="true">{TABLE.map((n) => <DishArt key={n} name={n} size={200} />)}</div>
      <p>{children}</p>
    </aside>
  );
}
