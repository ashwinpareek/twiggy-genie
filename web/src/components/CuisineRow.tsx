import { DishArt } from './DishArt';

// The eight cuisines in the dataset, with how many restaurants cook each.
const CUISINES = [
  ['South Indian', 'Masala Dosa', 18], ['North Indian', 'Paneer Butter Masala', 15], ['Biryani', 'Veg Dum Biryani', 14], ['Street Food', 'Pani Puri', 15],
  ['Chinese', 'Veg Hakka Noodles', 15], ['Healthy', 'Quinoa Salad', 15], ['Seafood', 'Prawn Curry', 15], ['Desserts', 'Gulab Jamun', 13],
] as const;

export function CuisineRow({ onPick, diet, allergens = [], counts = false }: { onPick: (cuisine: string) => void; diet?: string; allergens?: string[]; counts?: boolean }) {
  const noSea = (diet && diet !== 'nonveg') || (allergens.includes('fish') && allergens.includes('shellfish'));
  return (
    <ul className={`cuisines ${counts ? 'big' : ''}`}>
      {CUISINES.filter(([c]) => !(noSea && c === 'Seafood')).map(([c, dish, n]) => (
        <li key={c}><button onClick={() => onPick(c)}><DishArt name={dish} size={counts ? 132 : 76} /><b>{c}</b>{counts && <span>{n} kitchens</span>}</button></li>
      ))}
    </ul>
  );
}
