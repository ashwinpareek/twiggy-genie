// What counts as breakfast, lunch, a snack… The dataset has no meal field, so this
// reads the dish name. A dish may suit more than one meal (paratha: breakfast and dinner).
export const MEALS = ['breakfast', 'lunch', 'dinner', 'snack', 'dessert'] as const;
export type Meal = (typeof MEALS)[number];

const BREAKFAST = /dosa|idli|vada(?! pav)|upma|paratha|bhature/i;
const SNACK = /bhel|pani puri|vada|dabeli|pav bhaji|kathi roll|sprouts chaat|chikki/i;
const DESSERT = /brownie|custard|gulab jamun|rasmalai|chikki/i;
const ALSO_A_MAIN = /paratha|bhature|pav bhaji|kathi roll/i;
const FULL_PLATE = /thali|biryani|pulao|paneer (butter|tikka)|kadai paneer|butter chicken|chettinad|rogan josh|curry|crab|dal makhani|khichdi|bhature|chicken bowl|fried rice|noodles/i;

export function fitsMeal(dish: string, meal: Meal): boolean {
  if (meal === 'breakfast') return BREAKFAST.test(dish);
  if (meal === 'snack') return SNACK.test(dish);
  if (meal === 'dessert') return DESSERT.test(dish);
  return ALSO_A_MAIN.test(dish) || !(BREAKFAST.test(dish) || SNACK.test(dish) || DESSERT.test(dish));
}

// For lunch and dinner, a dish that is a meal by itself comes before a side.
export const mealRank = (dish: string, meal?: Meal) => ((meal === 'lunch' || meal === 'dinner') && FULL_PLATE.test(dish) ? 1 : 0);

// "proper dinner, not a breakfast" → dinner. Meals the user rules out are dropped first.
export function mealFrom(text: string): Meal | undefined {
  const t = text.toLowerCase().replace(/\b(?:not|no|isn'?t|instead of|rather than)\s+(?:(?:a|an|any|for|the)\s+)*(?:breakfast|brunch|lunch|dinner|supper|snacks?|desserts?)\b/g, ' ');
  if (/\b(breakfast|brunch|nashta|naashta)\b/.test(t)) return 'breakfast';
  if (/\b(dinner|supper|raat ka khana)\b/.test(t)) return 'dinner';
  if (/\b(lunch|dopahar ka khana|main course|full meal|proper meal)\b/.test(t)) return 'lunch';
  if (/\b(desserts?|meetha|something sweet)\b/.test(t)) return 'dessert';
  if (/\bsnacks?\b/.test(t)) return 'snack';
  return undefined;
}
