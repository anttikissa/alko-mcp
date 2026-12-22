import { z } from 'zod';
import { BROWSER_USER_AGENT } from '../services/alko-api.js';
import { getDatabase } from '../services/database.js';
import { fold } from '../utils/text.js';

export const searchRecipesSchema = z.object({
  query: z.string().trim().optional(),
  type: z.enum(['drink', 'food', 'article', 'all']).default('all'),
  drinkType: z.string().trim().optional(),
  locale: z.enum(['fi', 'sv', 'en']).default('fi'),
  limit: z.number().int().min(1).max(30).default(10),
});

type Item = {
  id: string; title: string; contentType: string; locale?: string;
  fullSlugPath?: string; slugId?: string; ingredientsTextHtml?: string;
  introductionTextHtml?: string; teaserText?: string; mainText?: string;
  preparationTime?: { activeTimeToCook?: number; time?: number };
  mainImage?: { cloudinaryUrl?: string; contentfulUrl?: string };
  filterDrinkType?: string[]; filterDrink?: string[]; filterDrinkSeason?: string[];
  filterSeason?: string[]; filterDrinkUsage?: string[]; filterDiet?: string[];
  filterFoodSymbol?: string[]; filterDishType?: string[]; tags?: string[];
};

function text(html: string) {
  return html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/\s+/g, ' ').trim();
}

export async function searchRecipes({ query, type, drinkType, locale, limit }: z.infer<typeof searchRecipesSchema>) {
  const language = { fi: 'fi-FI', sv: 'sv-FI', en: 'en-US' }[locale];
  const body = JSON.stringify({ search: query || drinkType || '', top: Math.min(100, Math.max(40, limit * 5)), locale: language });
  const response = await fetch('https://www.alko.fi/api/content-search', {
    method: 'POST', body, headers: { 'User-Agent': BROWSER_USER_AGENT, 'Content-Type': 'application/json' },
  });
  if (!response.ok) throw new Error(`Alko content search returned ${response.status}`);
  const data = await response.json() as { value: Item[] };
  getDatabase().saveResponse(body, data);
  const recipes = data.value.filter(item => item.id && item.title).map(item => {
    const contentType = ['drinkRecipe', 'foodRecipe'].includes(item.contentType) ? item.contentType : 'article';
    const slug = (item.fullSlugPath || item.slugId || '').replace(/^\/+/, '');
    const section = contentType === 'article' ? '' : { fi: 'reseptit/', sv: 'recept/', en: 'recipes/' }[locale];
    const ingredients = Array.from((item.ingredientsTextHtml || '').matchAll(/<li\b[^>]*>(.*?)<\/li>/gis), m => text(m[1])).filter(Boolean);
    const image = item.mainImage?.cloudinaryUrl || item.mainImage?.contentfulUrl;
    return {
      id: item.id, title: item.title.trim(), contentType, locale: item.locale || language, slug,
      url: `https://www.alko.fi/${locale}/${section}${slug}`,
      introduction: text(item.introductionTextHtml || item.teaserText || item.mainText || ''), ingredients,
      drinkTypes: item.filterDrinkType || [], drinkCategories: item.filterDrink || [],
      seasons: [...new Set([...(item.filterDrinkSeason || []), ...(item.filterSeason || [])])],
      usages: item.filterDrinkUsage || [], diets: item.filterDiet || [], foodSymbols: item.filterFoodSymbol || [],
      dishTypes: item.filterDishType || [], tags: item.tags || [], imageUrl: image?.replace(/^\/\//, 'https://'),
      prepTimeMinutes: item.preparationTime?.activeTimeToCook ?? item.preparationTime?.time,
    };
  }).filter(r => type === 'all' || r.contentType === (type === 'article' ? type : type + 'Recipe'))
    .filter(r => !drinkType || [...r.drinkTypes, ...r.drinkCategories].some(v => fold(v).includes(fold(drinkType))));
  return { recipes: recipes.slice(0, limit), total: recipes.length, locale: language };
}
