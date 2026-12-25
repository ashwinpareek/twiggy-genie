// Food rules: allergen normalization, inference from text, diet compatibility.
// These are deterministic and run on the server, so a model can't talk past them.

export type Diet = 'veg' | 'jain' | 'eggetarian' | 'nonveg';
export type DishDiet = 'veg' | 'egg' | 'nonveg';

export const ALLERGENS = [
  'peanut', 'tree_nut', 'dairy', 'gluten', 'egg', 'soy', 'sesame', 'fish', 'shellfish', 'mustard',
] as const;
export type Allergen = (typeof ALLERGENS)[number];

// Every spelling we accept, mapped to one canonical name (the dataset's own vocabulary).
const ALIASES: Record<string, Allergen> = {
  peanut: 'peanut', peanuts: 'peanut', groundnut: 'peanut', groundnuts: 'peanut', moongphali: 'peanut',
  nut: 'tree_nut', nuts: 'tree_nut', tree_nut: 'tree_nut', tree_nuts: 'tree_nut', treenuts: 'tree_nut',
  cashew: 'tree_nut', almond: 'tree_nut', walnut: 'tree_nut', pistachio: 'tree_nut',
  dairy: 'dairy', milk: 'dairy', lactose: 'dairy',
  gluten: 'gluten', wheat: 'gluten',
  egg: 'egg', eggs: 'egg',
  soy: 'soy', soya: 'soy', soybean: 'soy',
  sesame: 'sesame', til: 'sesame',
  fish: 'fish',
  shellfish: 'shellfish', crustacean: 'shellfish', prawn: 'shellfish', shrimp: 'shellfish',
  mustard: 'mustard',
};

export function normalizeAllergen(raw: string): Allergen | null {
  const k = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return ALIASES[k] ?? ALIASES[k.replace(/_/g, '')] ?? ALIASES[k.replace(/s$/, '')] ?? null;
}

// A user who says "nuts" usually means peanuts as well. We block both, on purpose.
export function expandUserAllergens(list: string[]): Allergen[] {
  const out = new Set<Allergen>();
  for (const raw of list) {
    const key = raw.trim().toLowerCase();
    if (key === 'seafood') { out.add('fish'); out.add('shellfish'); continue; }
    if (key === 'nuts' || key === 'nut') { out.add('tree_nut'); out.add('peanut'); continue; }
    const a = normalizeAllergen(raw);
    if (a) out.add(a);
  }
  return [...out];
}

// Words in a dish name or description that imply an allergen even when the
// dataset's allergen field forgot it. Word-boundary matched.
const INFER: [RegExp, Allergen][] = [
  [/\b(peanut|groundnut|moongphali|satay)s?\b/i, 'peanut'],
  [/\b(cashew|kaju|almond|badam|pista|pistachio|walnut|akhrot|hazelnut|pine nut|praline)s?\b/i, 'tree_nut'],
  [/\b(paneer|ghee|butter|cream|malai|cheese|curd|dahi|milk|khoya|mawa|lassi|raita|kheer|rabri|rasmalai|makhani|kulfi|yogurt|yoghurt)\b/i, 'dairy'],
  [/\b(naan|roti|paratha|kulcha|bhatura|maida|atta|wheat|bread|bun|pasta|noodle|noodles|pizza|burger|sandwich|samosa|kachori|puri|poori|seitan)s?\b/i, 'gluten'],
  [/\b(egg|eggs|omelette|omelet|anda|mayo|mayonnaise|meringue)\b/i, 'egg'],
  [/\b(soy|soya|tofu|edamame|tempeh)\b/i, 'soy'],
  [/\b(sesame|til|tahini|gingelly)\b/i, 'sesame'],
  [/\b(fish|machli|meen|tuna|salmon|pomfret|surmai|basa|anchov(y|ies))\b/i, 'fish'],
  [/\b(prawn|prawns|shrimp|crab|lobster|jhinga|chingri)\b/i, 'shellfish'],
  [/\b(mustard|kasundi|sarson)\b/i, 'mustard'],
];

export function inferAllergens(text: string): Allergen[] {
  return INFER.filter(([re]) => re.test(text)).map(([, a]) => a);
}

const MEAT = /\b(chicken|mutton|lamb|goat|beef|pork|bacon|ham|keema|kheema|fish|prawn|prawns|shrimp|crab|lobster|seafood|meat|murgh|gosht|salami|pepperoni|sausage)\b/i;
const EGG = /\b(egg|eggs|omelette|omelet|anda|bhurji)\b/i;
// Jain: no onion, garlic or root vegetables.
const JAIN_FORBIDDEN = /\b(onion|pyaz|pyaaz|garlic|lehsun|lahsun|potato|aloo|alu|carrot|gajar|beetroot|radish|mooli|ginger|adrak|sweet potato|shakarkandi|yam|jimikand|arbi)\b/i;

export function inferDishDiet(declared: DishDiet, text: string): DishDiet {
  if (MEAT.test(text)) return 'nonveg';
  if (declared === 'nonveg') return 'nonveg';
  if (EGG.test(text)) return 'egg';
  return declared;
}

// "made without onion or garlic" must not count as containing onion.
// Only used for the Jain check; allergen inference stays conservative on purpose.
const NEGATED = /\b(no|without|zero|minus|free of)\b[^.;:()]*/gi;

export function jainSafe(declaredJain: boolean, diet: DishDiet, text: string): boolean {
  return declaredJain && diet === 'veg' && !JAIN_FORBIDDEN.test(text.replace(NEGATED, ' '));
}

export function dietAllows(user: Diet, dish: { diet: DishDiet; jain: boolean }): boolean {
  switch (user) {
    case 'nonveg': return true;
    case 'eggetarian': return dish.diet !== 'nonveg';
    case 'veg': return dish.diet === 'veg';
    case 'jain': return dish.diet === 'veg' && dish.jain;
  }
}

export interface DishFacts { id: string; name: string; diet: DishDiet; jain: boolean; allergens: string[]; description?: string }
export interface UserFacts { diet: Diet; allergens: string[] }

export type Violation =
  | { code: 'ALLERGEN_CONFLICT'; dish_id: string; dish: string; allergens: Allergen[] }
  | { code: 'DIET_CONFLICT'; dish_id: string; dish: string; user_diet: Diet; dish_diet: DishDiet; jain_friendly: boolean };

// The one function every write path calls before a dish can enter a cart or an order.
export function checkDish(user: UserFacts, dish: DishFacts): Violation[] {
  const v: Violation[] = [];
  const mine = new Set(expandUserAllergens(user.allergens));
  const hits: string[] = dish.allergens.map(normalizeAllergen).filter((a): a is Allergen => !!a && mine.has(a));
  // Allergens outside our canonical list (e.g. "mushroom") are matched against the dish text.
  const text = `${dish.name} ${dish.description ?? ''}`;
  for (const raw of user.allergens) {
    if (normalizeAllergen(raw) || /^(nuts?|seafood)$/i.test(raw.trim())) continue;
    const word = raw.trim().toLowerCase().replace(/[^a-z ]/g, '');
    if (word && new RegExp(`\\b${word}s?\\b`, 'i').test(text)) hits.push(word);
  }
  if (hits.length) v.push({ code: 'ALLERGEN_CONFLICT', dish_id: dish.id, dish: dish.name, allergens: [...new Set(hits)] as Allergen[] });
  if (!dietAllows(user.diet, dish)) {
    v.push({ code: 'DIET_CONFLICT', dish_id: dish.id, dish: dish.name, user_diet: user.diet, dish_diet: dish.diet, jain_friendly: dish.jain });
  }
  return v;
}
