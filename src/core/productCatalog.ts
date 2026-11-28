/**
 * Centralized Product Catalog, Offline Learned Normalization Dictionary,
 * Category/Storage/Freshness Advisor, Price Intelligence, Recipe Costing,
 * and Explainable Shopping Recommendations (§3, §4, §8, §11, §12, §13).
 *
 * Strictly offline-first, never invents missing weights/nutrition, never merges distinct
 * retailer products destructively, and always distinguishes estimated dates/predictions
 * from manufacturer-printed dates and confirmed inventory.
 */

import { canonicalizeIngredientName, computeLotFreshness, inferAisle } from './kitchenActions';
import { MASS_TO_G, VOLUME_TO_ML } from '../data/densities';
import { addDaysIso, diffDaysIso } from './temporal';
import { divideCents, formatCents, sumCents } from './receiptMoney';
import type {
  ExpirationDateKind,
  LifeRecord,
  PantryLotPayload,
  ProductAliasPayload,
  ProductCatalogPayload,
  ReceiptLineAction,
  ReceiptLineItem,
  ReceiptPayload,
  RecipePayload,
} from './types';

// --- §3 Product Name Normalization & Expandable Abbreviation Engine ---

const ABBREV_TOKENS: Record<string, string> = {
  ORG: 'Organic',
  ORGN: 'Organic',
  ORGC: 'Organic',
  SAUSAG: 'Sausage',
  SAUS: 'Sausage',
  PEC: 'Pecans',
  PECAN: 'Pecans',
  ALMD: 'Almonds',
  ALMND: 'Almonds',
  WALN: 'Walnuts',
  CHKN: 'Chicken',
  CHICK: 'Chicken',
  CHIX: 'Chicken',
  BRKFST: 'Breakfast',
  BKFST: 'Breakfast',
  UNSLT: 'Unsalted',
  UNSLTD: 'Unsalted',
  SLTD: 'Salted',
  RSTD: 'Roasted',
  RST: 'Roasted',
  DRD: 'Dried',
  BLCK: 'Black',
  BLK: 'Black',
  GRN: 'Green',
  WHT: 'White',
  BRN: 'Brown',
  TOM: 'Tomato',
  TOMATOES: 'Tomatoes',
  BSL: 'Basil',
  GARL: 'Garlic',
  AVOC: 'Avocado',
  AVOCAD: 'Avocado',
  BANAN: 'Bananas',
  STRWBRY: 'Strawberries',
  BLUEBRY: 'Blueberries',
  BLUBRY: 'Blueberries',
  RASPBRY: 'Raspberries',
  SPNCH: 'Spinach',
  BROC: 'Broccoli',
  CAULIF: 'Cauliflower',
  CHDR: 'Cheddar',
  MOZZ: 'Mozzarella',
  PARM: 'Parmesan',
  YOG: 'Yogurt',
  YGRT: 'Yogurt',
  MLK: 'Milk',
  BTR: 'Butter',
  BTTR: 'Butter',
  CRM: 'Cream',
  CHZ: 'Cheese',
  CHS: 'Cheese',
  BRD: 'Bread',
  SRDGH: 'Sourdough',
  TORT: 'Tortillas',
  CRCKR: 'Crackers',
  CHOC: 'Chocolate',
  VAN: 'Vanilla',
  CINN: 'Cinnamon',
  COFF: 'Coffee',
  ESP: 'Espresso',
  EVOO: 'Extra Virgin Olive Oil',
  OO: 'Olive Oil',
  VIN: 'Vinegar',
  BALS: 'Balsamic',
  SHMP: 'Shampoo',
  COND: 'Conditioner',
  DET: 'Detergent',
  DETERG: 'Detergent',
  PPR: 'Paper',
  TWL: 'Towels',
  TWLS: 'Towels',
  TRSH: 'Trash',
  BGS: 'Bags',
  SPNG: 'Sponge',
  CLNR: 'Cleaner',
  SOAP: 'Soap',
  HSHLD: 'Household',
  TISS: 'Tissue',
  VIT: 'Vitamin',
  SUPP: 'Supplement',
  PK: 'Pack',
  CT: 'Count',
  OZ: 'oz',
  LB: 'lb',
  LBS: 'lb',
  ML: 'ml',
  KG: 'kg',
};

// Known phrase normalizations (handles common store receipt shorthand gracefully without hardcoding a single retailer)
const PHRASE_PATTERNS: Array<{ re: RegExp; normalize: (raw: string) => string; canonicalIngredient?: string }> = [
  {
    re: /\bTOFU\b.*\bFIRM\b.*\bORG(?:ANIC)?\b|\bORG(?:ANIC)?\b.*\bFIRM\b.*\bTOFU\b/i,
    normalize: (raw) => {
      const sz = raw.match(/\b(\d+(?:\.\d+)?)\s*OZ\b/i);
      return sz ? `Organic Firm Tofu, ${sz[1]} oz` : 'Organic Firm Tofu';
    },
    canonicalIngredient: 'tofu',
  },
  {
    re: /\bTOMATO\s+BASIL\s+MARINARA\b(?:\s+SAUCE)?/i,
    normalize: () => 'Tomato Basil Marinara Sauce',
    canonicalIngredient: 'marinara sauce',
  },
  {
    re: /\b(?:HOL(?:IDAY)?\s+)?CANDY\s+CANE\s+GREEN\s+TEA\b/i,
    normalize: () => 'Candy Cane Green Tea',
    canonicalIngredient: 'green tea',
  },
  {
    re: /\bCHICK(?:EN)?\s+BREAKFAST\s+SAUSAG(?:E)?\b/i,
    normalize: () => 'Chicken Breakfast Sausage',
    canonicalIngredient: 'chicken breakfast sausage',
  },
  {
    re: /\bCHIA\s+SEEDS?\s+ORG(?:ANIC)?\s+BL(?:A)?CK\b|\bORG(?:ANIC)?\s+BL(?:A)?CK\s+CHIA\s+SEEDS?\b/i,
    normalize: () => 'Organic Black Chia Seeds',
    canonicalIngredient: 'chia seeds',
  },
  {
    re: /^PASTA\s+RIGATONI\b/i,
    normalize: () => 'Rigatoni Pasta',
    canonicalIngredient: 'rigatoni pasta',
  },
  {
    re: /\bUNSALTED\s+DRY\s+ROASTED\s+PEC(?:AN|ANS)?\b/i,
    normalize: () => 'Unsalted Dry Roasted Pecans',
    canonicalIngredient: 'pecans',
  },
];

export function makeRawReceiptKey(rawDescription: string): string {
  return rawDescription
    .toUpperCase()
    .replace(/[^A-Z0-9\s./-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenJaccard(a: string, b: string): number {
  const sa = new Set(a.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2));
  const sb = new Set(b.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 2));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

/**
 * Classifies a product into kitchen/household category, expense category, default storage zone,
 * and conservative estimated shelf life ONLY for well-known perishable categories (§7, §8, §10).
 *
 * Non-food items (e.g., mini cinnamon broom, paper towels, dish soap, pet food, shampoo, batteries)
 * are automatically routed to Household Supplies / non-food expense categories instead of Food Pantry!
 */
export function classifyProductAndStorage(name: string): {
  category: string;
  expenseCategory: string;
  zone: string;
  isFood: boolean;
  estimatedShelfLifeDays: number | null;
  defaultAction: ReceiptLineAction;
} {
  const lower = name.toLowerCase();

  // Household supplies & seasonal decor (e.g. "Mini Cinnamon Broom", paper towels, detergent, trash bags)
  if (
    /\b(brooms?|mops?|sponges?|detergents?|dish\s*soap|laundry|paper\s*towels?|toilet\s*paper|tissues?|napkins?|trash\s*bags?|foil|plastic\s*wrap|parchment|ziploc|cleaners?|bleach|disinfect\w*|candles?|air\s*fresheners?|light\s*bulbs?|batter(?:y|ies)|bag\s*fee|reusable\s*bags?|tote\s*bags?|scrubbers?|dryer\s*sheets?)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Household',
      expenseCategory: 'Household',
      zone: 'Household Storage',
      isFood: false,
      estimatedShelfLifeDays: null,
      defaultAction: 'household_supply',
    };
  }

  // Pet supplies
  if (/\b(dog\s*food|cat\s*food|pet\s*food|cat\s*litter|dog\s*treat|cat\s*treat|kibble|rawhide)\b/.test(lower)) {
    return {
      category: 'Pet Supplies',
      expenseCategory: 'Pet Supplies',
      zone: 'Garage',
      isFood: false,
      estimatedShelfLifeDays: null,
      defaultAction: 'household_supply',
    };
  }

  // Personal care / pharmacy
  if (
    /\b(shampoo|conditioner|body\s*wash|toothpaste|toothbrush|deodorant|lotion|sunscreen|lip\s*balm|razor|floss|band-?aid|ibuprofen|vitamin|supplement|soap\s*bar|hand\s*soap|skincare|facial)\b/.test(
      lower
    )
  ) {
    return {
      category: 'Personal Care',
      expenseCategory: 'Personal Care',
      zone: 'Household Storage',
      isFood: false,
      estimatedShelfLifeDays: null,
      defaultAction: 'household_supply',
    };
  }

  // Hardware / home improvement
  if (/\b(screw|nail|wrench|hammer|drill|tape\s*measure|paint|primer|caulk|lumber|plywood|hose|mulch|potting\s*soil|fertilizer)\b/.test(lower)) {
    return {
      category: 'Hardware',
      expenseCategory: 'Hardware',
      zone: 'Garage',
      isFood: false,
      estimatedShelfLifeDays: null,
      defaultAction: 'household_supply',
    };
  }

  // Frozen foods
  if (/\b(frozen|ice\s*cream|gelato|sorbet|popsicle|waffles?\s*frozen|edamame|ravioli\s*frozen|pizza\s*frozen)\b/.test(lower)) {
    return {
      category: 'Frozen',
      expenseCategory: 'Groceries',
      zone: 'Freezer',
      isFood: true,
      estimatedShelfLifeDays: 90,
      defaultAction: 'create_lot',
    };
  }

  // Fresh meat, poultry, sausage, seafood
  if (/\b(chicken|beef|pork|turkey|salmon|shrimp|fish|steak|bacon|sausage|ham|lamb|cod|tuna\s*steak|ground\s*(?:beef|turkey|pork))\b/.test(lower)) {
    const isCanned = /\b(canned|can|pouch|jerky)\b/.test(lower);
    return {
      category: 'Meat & Seafood',
      expenseCategory: 'Groceries',
      zone: isCanned ? 'Dry Pantry' : 'Fridge',
      isFood: true,
      estimatedShelfLifeDays: isCanned ? null : 5,
      defaultAction: 'create_lot',
    };
  }

  // Refrigerated dairy, eggs, tofu, plant milks
  if (/\b(tofu|milk|cream|butter|cheese|cheddar|mozzarella|parmesan|yogurt|kefir|egg|eggs|sour\s*cream|cottage\s*cheese|hummus|dip|guacamole|kombucha)\b/.test(lower)) {
    const isShelfStable = /\b(powdered|evaporated|condensed|shelf\s*stable)\b/.test(lower);
    const days = /\b(eggs?|butter|cheese|cheddar|parmesan|tofu)\b/.test(lower) ? 21 : 10;
    return {
      category: 'Dairy & Eggs',
      expenseCategory: 'Groceries',
      zone: isShelfStable ? 'Dry Pantry' : 'Fridge',
      isFood: true,
      estimatedShelfLifeDays: isShelfStable ? null : days,
      defaultAction: 'create_lot',
    };
  }

  // Fresh produce
  if (
    /\b(banana|apple|orange|lemon|lime|berry|berries|strawberr|blueberr|raspberr|grape|avocado|tomato(?!.*(?:sauce|marinara|paste|soup|diced|crushed|can))|lettuce|spinach|kale|arugula|broccoli|cauliflower|carrot|celery|cucumber|pepper(?!.*(?:corn|black\s*pepper|ground))|onion|garlic|potato|sweet\s*potato|mushroom|zucchini|squash|cilantro|parsley|basil(?!.*marinara)|ginger|herb|salad|greens)\b/.test(
      lower
    )
  ) {
    const counterProduce = /\b(banana|onion|garlic|potato|sweet\s*potato|avocado|tomato|lemon|lime|orange|apple)\b/.test(lower);
    const shortLife = /\b(strawberr|raspberr|blueberr|spinach|arugula|lettuce|salad|mushroom|cilantro|parsley|basil|avocado)\b/.test(lower);
    return {
      category: 'Produce',
      expenseCategory: 'Groceries',
      zone: counterProduce ? 'Countertop' : 'Fridge',
      isFood: true,
      estimatedShelfLifeDays: shortLife ? 5 : 7,
      defaultAction: 'create_lot',
    };
  }

  // Bakery / bread
  if (/\b(bread|sourdough|bagel|muffin|croissant|tortilla|bun|roll|pita|naan|baguette)\b/.test(lower)) {
    return {
      category: 'Bakery',
      expenseCategory: 'Groceries',
      zone: 'Countertop',
      isFood: true,
      estimatedShelfLifeDays: 6,
      defaultAction: 'create_lot',
    };
  }

  // Spices & seasonings
  if (/\b(cinnamon(?!.*broom)|paprika|cumin|oregano|thyme|turmeric|cayenne|black\s*pepper|peppercorn|sea\s*salt|kosher\s*salt|garlic\s*powder|onion\s*powder|chili\s*powder|curry|seasoning|spice|nutmeg|cloves|cardamom)\b/.test(lower)) {
    return {
      category: 'Spices',
      expenseCategory: 'Groceries',
      zone: 'Spice Rack',
      isFood: true,
      estimatedShelfLifeDays: null, // Unknown unless printed on jar
      defaultAction: 'create_lot',
    };
  }

  // Dry pantry staples (pasta, sauces, tea, coffee, nuts, seeds, grains, snacks, oils)
  const inferred = inferAisle(name);
  return {
    category: inferred === 'Produce' || inferred === 'Dairy & Eggs' ? inferred : 'Pantry',
    expenseCategory: 'Groceries',
    zone: 'Dry Pantry',
    isFood: true,
    estimatedShelfLifeDays: null, // Do NOT invent arbitrary shelf-life dates for shelf-stable/unknown goods (§8)
    defaultAction: 'create_lot',
  };
}

export interface NormalizationResult {
  normalizedName: string;
  canonicalIngredient: string;
  matchedAliasId?: string | null;
  matchedProductId?: string | null;
  confidenceBoost: number;
  source: 'learned_alias' | 'catalog_match' | 'phrase_rule' | 'heuristic';
  category?: string;
  expenseCategory?: string;
  zone?: string;
  packageSize?: number;
  packageUnit?: string;
}

/**
 * Normalizes an abbreviated receipt description using:
 * 1. User-learned offline `product_alias` dictionary (merchant-scoped first, then global)
 * 2. Centralized `product_catalog` retailer description / SKU / UPC match
 * 3. Built-in phrase & grocery abbreviation expansion rules (never inventing missing sizes!)
 */
export function normalizeReceiptProductName(
  rawDescription: string,
  opts: {
    merchant?: string;
    sku?: string;
    upc?: string;
    aliases?: Array<LifeRecord<ProductAliasPayload>>;
    catalog?: Array<LifeRecord<ProductCatalogPayload>>;
  } = {}
): NormalizationResult {
  const rawKey = makeRawReceiptKey(rawDescription);
  const merchantLow = (opts.merchant || '').trim().toLowerCase();

  // 1. Exact or near-exact learned offline alias lookup (merchant-scoped wins over global)
  if (opts.aliases && opts.aliases.length > 0) {
    const activeAliases = opts.aliases.filter((a) => !a.deletedAt);
    const exactScoped = activeAliases.find(
      (a) =>
        a.payload.rawKey === rawKey &&
        a.payload.merchantScope &&
        a.payload.merchantScope.toLowerCase() === merchantLow
    );
    const exactGlobal =
      exactScoped ??
      activeAliases.find((a) => a.payload.rawKey === rawKey && !a.payload.merchantScope) ??
      activeAliases.find((a) => a.payload.rawKey === rawKey);

    if (exactGlobal) {
      return {
        normalizedName: exactGlobal.payload.normalizedName,
        canonicalIngredient: exactGlobal.payload.canonicalIngredient,
        matchedAliasId: exactGlobal.id,
        matchedProductId: exactGlobal.payload.productId ?? null,
        confidenceBoost: 15,
        source: 'learned_alias',
        category: exactGlobal.payload.category,
        expenseCategory: exactGlobal.payload.expenseCategory,
        zone: exactGlobal.payload.defaultZone,
        packageSize: exactGlobal.payload.packageSize,
        packageUnit: exactGlobal.payload.packageUnit,
      };
    }

    // Fuzzy learned alias match (>= 0.84 token Jaccard for minor OCR character drift)
    let bestAlias: { rec: LifeRecord<ProductAliasPayload>; score: number } | null = null;
    for (const a of activeAliases) {
      const score = tokenJaccard(rawKey, a.payload.rawKey);
      if (score >= 0.84 && (!bestAlias || score > bestAlias.score)) {
        bestAlias = { rec: a, score };
      }
    }
    if (bestAlias) {
      return {
        normalizedName: bestAlias.rec.payload.normalizedName,
        canonicalIngredient: bestAlias.rec.payload.canonicalIngredient,
        matchedAliasId: bestAlias.rec.id,
        matchedProductId: bestAlias.rec.payload.productId ?? null,
        confidenceBoost: 10,
        source: 'learned_alias',
        category: bestAlias.rec.payload.category,
        expenseCategory: bestAlias.rec.payload.expenseCategory,
        zone: bestAlias.rec.payload.defaultZone,
        packageSize: bestAlias.rec.payload.packageSize,
        packageUnit: bestAlias.rec.payload.packageUnit,
      };
    }
  }

  // 2. Centralized Product Catalog match by UPC, SKU, or retailer description
  if (opts.catalog && opts.catalog.length > 0) {
    const activeCatalog = opts.catalog.filter((p) => !p.deletedAt);
    const byCode = activeCatalog.find(
      (p) =>
        (opts.upc && p.payload.upc && p.payload.upc === opts.upc) ||
        (opts.sku &&
          p.payload.sku &&
          p.payload.sku === opts.sku &&
          (!p.payload.retailer || p.payload.retailer.toLowerCase() === merchantLow))
    );
    const byDesc =
      byCode ??
      activeCatalog.find(
        (p) => p.payload.retailerDescription && makeRawReceiptKey(p.payload.retailerDescription) === rawKey
      );
    if (byDesc) {
      return {
        normalizedName: byDesc.payload.canonicalName || byDesc.title,
        canonicalIngredient: byDesc.payload.canonicalIngredient,
        matchedProductId: byDesc.id,
        confidenceBoost: 12,
        source: 'catalog_match',
        category: byDesc.payload.category,
        zone: byDesc.payload.typicalZone,
        packageSize: byDesc.payload.packageSize,
        packageUnit: byDesc.payload.packageUnit,
      };
    }
  }

  // 3. Built-in phrase normalization patterns
  for (const rule of PHRASE_PATTERNS) {
    if (rule.re.test(rawKey)) {
      const normalizedName = rule.normalize(rawKey);
      return {
        normalizedName,
        canonicalIngredient: rule.canonicalIngredient || canonicalizeIngredientName(normalizedName),
        confidenceBoost: 6,
        source: 'phrase_rule',
      };
    }
  }

  // 4. Token-level abbreviation expansion + smart modifier reordering (e.g. "PASTA PENNE" -> "Penne Pasta", "ORG ...")
  let working = rawKey;
  // Strip leading seasonal/department markers like "HOL " when followed by full product name
  working = working.replace(/^(?:HOL|SEAS|TJ'?S|KS|GV|365)\s+(?=[A-Z]{3,})/i, '');

  // Preserve trailing explicit package size (e.g. "14 OZ") nicely
  const sizeTail = working.match(/\b(\d+(?:\.\d+)?)\s*(FL\s*OZ|OZ|LB|LBS|KG|G|ML|L|CT|PK)\b$/i);
  let sizeSuffix = '';
  if (sizeTail) {
    const unitLower = sizeTail[2].toLowerCase().replace(/\s+/g, ' ');
    sizeSuffix = `, ${sizeTail[1]} ${unitLower === 'l' ? 'L' : unitLower === 'lbs' ? 'lb' : unitLower}`;
    working = working.slice(0, sizeTail.index).trim();
  }

  const expandedTokens = working
    .split(/\s+/)
    .filter(Boolean)
    .map((tok) => {
      const clean = tok.replace(/[^A-Z0-9'-]/g, '');
      if (Object.prototype.hasOwnProperty.call(ABBREV_TOKENS, clean)) {
        return ABBREV_TOKENS[clean];
      }
      return clean.length > 0 ? clean.charAt(0).toUpperCase() + clean.slice(1).toLowerCase() : tok;
    });

  // Natural word ordering: move trailing "Organic" to front, move leading "Pasta <Shape>" to "<Shape> Pasta"
  const orgIdx = expandedTokens.findIndex((t) => t === 'Organic');
  if (orgIdx > 0) {
    expandedTokens.splice(orgIdx, 1);
    expandedTokens.unshift('Organic');
  }
  if (expandedTokens.length === 2 && expandedTokens[0] === 'Pasta') {
    expandedTokens.reverse();
  }

  const normalizedName = `${expandedTokens.join(' ')}${sizeSuffix}`.trim() || rawDescription.trim();
  return {
    normalizedName,
    canonicalIngredient: canonicalizeIngredientName(normalizedName.replace(/,\s*\d+(?:\.\d+)?\s*[a-zA-Z\s]+$/, '')),
    confidenceBoost: 0,
    source: 'heuristic',
  };
}

/**
 * Enriches parsed receipt lines with learned normalization, product catalog matches,
 * existing pantry lot suggestions, grocery list matches, storage locations, and conservative
 * estimated freshness dates (always labeled `estimated` or `unknown`).
 */
export function enrichReceiptLines(
  lines: ReceiptLineItem[],
  opts: {
    merchant: string;
    transactionDate: string;
    aliases: Array<LifeRecord<ProductAliasPayload>>;
    catalog: Array<LifeRecord<ProductCatalogPayload>>;
    pantryLots: Array<LifeRecord<PantryLotPayload>>;
    groceryItems: Array<LifeRecord<import('./types').GroceryItemPayload>>;
  }
): ReceiptLineItem[] {
  const usedGroceryIds = new Set<string>();
  const activeLots = opts.pantryLots.filter((l) => !l.deletedAt && l.payload.quantity > 0);
  const activeGroceries = opts.groceryItems.filter((g) => !g.deletedAt && g.status === 'active');

  return lines.map((line) => {
    // Non-inventory lines (discounts, coupons, deposits) keep record_only
    if (line.kind === 'discount' || line.kind === 'coupon' || line.kind === 'deposit') {
      return { ...line, action: 'record_only' as ReceiptLineAction };
    }

    const rawDesc = line.rawDescriptions[0] || line.normalizedName;
    const norm = normalizeReceiptProductName(rawDesc, {
      merchant: opts.merchant,
      sku: line.sku,
      upc: line.upc,
      aliases: opts.aliases,
      catalog: opts.catalog,
    });

    const classified = classifyProductAndStorage(norm.normalizedName);
    const catalogHit = norm.matchedProductId
      ? opts.catalog.find((p) => p.id === norm.matchedProductId)
      : opts.catalog.find(
          (p) =>
            !p.deletedAt &&
            (p.payload.canonicalName.toLowerCase() === norm.normalizedName.toLowerCase() ||
              (p.payload.canonicalIngredient === norm.canonicalIngredient &&
                p.payload.retailer?.toLowerCase() === opts.merchant.toLowerCase()))
        );

    const category = norm.category || catalogHit?.payload.category || classified.category;
    const expenseCategory = norm.expenseCategory || classified.expenseCategory;
    const targetZone = norm.zone || catalogHit?.payload.typicalZone || classified.zone;
    const packageSize = line.packageSize ?? norm.packageSize ?? catalogHit?.payload.packageSize;
    const packageUnit = line.packageUnit ?? norm.packageUnit ?? catalogHit?.payload.packageUnit;

    // Match existing unexpired pantry lot for reference/optional merge (default still creates distinct FEFO lot!)
    const matchedLot = activeLots.find(
      (lot) =>
        (catalogHit && lot.payload.productId === catalogHit.id) ||
        lot.payload.canonicalName === norm.canonicalIngredient ||
        lot.payload.ingredientName.toLowerCase() === norm.normalizedName.toLowerCase()
    );

    // Match active grocery list item strictly (never falsely match unrelated items! — §9)
    let matchedGrocery: LifeRecord<import('./types').GroceryItemPayload> | undefined;
    let bestGrocScore = 0;
    for (const g of activeGroceries) {
      if (usedGroceryIds.has(g.id)) continue;
      if (catalogHit && g.payload.productId === catalogHit.id) {
        matchedGrocery = g;
        bestGrocScore = 1;
        break;
      }
      const gCanon = g.payload.canonicalName || canonicalizeIngredientName(g.title);
      if (gCanon && gCanon === norm.canonicalIngredient) {
        matchedGrocery = g;
        bestGrocScore = 0.96;
        break;
      }
      const score = Math.max(
        tokenJaccard(norm.normalizedName, g.title),
        tokenJaccard(norm.canonicalIngredient, gCanon)
      );
      if (score >= 0.62 && score > bestGrocScore) {
        bestGrocScore = score;
        matchedGrocery = g;
      }
    }
    if (matchedGrocery) usedGroceryIds.add(matchedGrocery.id);

    // Conservative freshness suggestion (§8): ONLY assign an estimated date for known perishable foods or catalog shelf-life
    let expirationDate: string | undefined = line.expirationDate;
    let expirationDateKind: ExpirationDateKind = line.expirationDateKind || 'unknown';
    if (!expirationDate && classified.isFood && opts.transactionDate) {
      const shelfDays = catalogHit?.payload.typicalShelfLifeDays ?? classified.estimatedShelfLifeDays;
      if (shelfDays && shelfDays > 0) {
        expirationDate = addDaysIso(opts.transactionDate, shelfDays);
        expirationDateKind = 'estimated';
      } else {
        expirationDateKind = 'unknown';
      }
    }

    const action: ReceiptLineAction =
      line.kind === 'return'
        ? 'record_only'
        : !classified.isFood
          ? 'household_supply'
          : catalogHit
            ? 'create_lot'
            : 'create_product_and_lot';

    const boostedConf = Math.min(99, line.confidence + norm.confidenceBoost);

    return {
      ...line,
      normalizedName: norm.normalizedName,
      canonicalIngredient: norm.canonicalIngredient,
      category,
      expenseCategory,
      targetZone,
      packageSize,
      packageUnit,
      matchedProductId: catalogHit?.id ?? norm.matchedProductId ?? null,
      matchedPantryLotId: matchedLot?.id ?? null,
      matchedGroceryId: matchedGrocery?.id ?? null,
      matchedGroceryTitle: matchedGrocery?.title ?? null,
      matchedGroceryPlannedQty: matchedGrocery ? matchedGrocery.payload.quantity : null,
      action,
      expirationDate,
      expirationDateKind,
      confidence: boostedConf,
      uncertain: boostedConf < 75 || (line.uncertainReasons?.length ?? 0) > 0,
      rememberMapping: norm.source === 'heuristic',
    };
  });
}

// --- §11 Comparable Unit-Price Normalization & Purchase History Intelligence ---

export interface ComparableUnitPrice {
  centsPerUnit: number;
  basisUnit: string; // 'oz' | 'lb' | '100g' | 'kg' | 'L' | 'item'
  displayLabel: string;
}

export function computeComparableUnitPrice(
  unitPriceCents: number,
  packageSize?: number,
  packageUnit?: string
): ComparableUnitPrice {
  if (!packageSize || !Number.isFinite(packageSize) || packageSize <= 0 || !packageUnit) {
    return {
      centsPerUnit: Math.round(unitPriceCents),
      basisUnit: 'item',
      displayLabel: `${formatCents(unitPriceCents)}/ea`,
    };
  }
  const u = packageUnit.toLowerCase().trim();
  if (Object.prototype.hasOwnProperty.call(MASS_TO_G, u)) {
    const grams = packageSize * MASS_TO_G[u];
    if (grams > 0) {
      const perOz = Math.round((unitPriceCents / grams) * MASS_TO_G.oz);
      return {
        centsPerUnit: perOz,
        basisUnit: 'oz',
        displayLabel: `${formatCents(perOz)}/oz`,
      };
    }
  }
  if (Object.prototype.hasOwnProperty.call(VOLUME_TO_ML, u)) {
    const ml = packageSize * VOLUME_TO_ML[u];
    if (ml > 0) {
      const perLiter = Math.round((unitPriceCents / ml) * 1000);
      return {
        centsPerUnit: perLiter,
        basisUnit: 'L',
        displayLabel: `${formatCents(perLiter)}/L`,
      };
    }
  }
  if (u === 'ct' || u === 'pack' || u === 'count') {
    const perCt = Math.round(unitPriceCents / packageSize);
    return {
      centsPerUnit: perCt,
      basisUnit: 'item',
      displayLabel: `${formatCents(perCt)}/ct`,
    };
  }
  return {
    centsPerUnit: Math.round(unitPriceCents),
    basisUnit: 'item',
    displayLabel: `${formatCents(unitPriceCents)}/ea`,
  };
}

export interface ProductPriceStats {
  productId: string;
  productName: string;
  canonicalIngredient: string;
  currency: string;
  purchaseCount: number;
  totalUnitsPurchased: number;
  mostRecentDate: string | null;
  mostRecentPriceCents: number | null;
  avgPriceCents: number;
  minPriceCents: number;
  maxPriceCents: number;
  priceChangePct: number | null;
  avgComparableUnitPrice: ComparableUnitPrice | null;
  avgDaysBetweenPurchases: number | null;
  byRetailer: Array<{
    retailer: string;
    purchaseCount: number;
    avgPriceCents: number;
    minPriceCents: number;
    comparableUnitPrice: ComparableUnitPrice | null;
    lastDate: string;
  }>;
  historyPoints: Array<{ date: string; priceCents: number; retailer: string }>;
}

export function computeProductPriceStats(product: LifeRecord<ProductCatalogPayload>): ProductPriceStats {
  const hist = [...(product.payload.purchaseHistory ?? [])]
    .filter((h) => h.unitPriceCents > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  const currency = hist[hist.length - 1]?.currency || 'USD';
  if (hist.length === 0) {
    return {
      productId: product.id,
      productName: product.payload.canonicalName || product.title,
      canonicalIngredient: product.payload.canonicalIngredient,
      currency,
      purchaseCount: 0,
      totalUnitsPurchased: 0,
      mostRecentDate: null,
      mostRecentPriceCents: null,
      avgPriceCents: 0,
      minPriceCents: 0,
      maxPriceCents: 0,
      priceChangePct: null,
      avgComparableUnitPrice: null,
      avgDaysBetweenPurchases: null,
      byRetailer: [],
      historyPoints: [],
    };
  }

  const prices = hist.map((h) => h.unitPriceCents);
  const avgPriceCents = divideCents(sumCents(prices), prices.length);
  const minPriceCents = Math.min(...prices);
  const maxPriceCents = Math.max(...prices);
  const first = hist[0];
  const latest = hist[hist.length - 1];
  const priceChangePct =
    hist.length >= 2 && first.unitPriceCents > 0
      ? Number((((latest.unitPriceCents - first.unitPriceCents) / first.unitPriceCents) * 100).toFixed(1))
      : null;

  let avgDaysBetweenPurchases: number | null = null;
  if (hist.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < hist.length; i++) {
      const d = diffDaysIso(hist[i - 1].date, hist[i].date);
      if (d > 0) gaps.push(d);
    }
    if (gaps.length > 0) {
      avgDaysBetweenPurchases = Math.round(gaps.reduce((s, x) => s + x, 0) / gaps.length);
    }
  }

  const byRetMap = new Map<string, typeof hist>();
  for (const h of hist) {
    const r = h.retailer || 'Unknown Store';
    const arr = byRetMap.get(r) ?? [];
    arr.push(h);
    byRetMap.set(r, arr);
  }
  const byRetailer = Array.from(byRetMap.entries())
    .map(([retailer, entries]) => {
      const avg = divideCents(sumCents(entries.map((e) => e.unitPriceCents)), entries.length);
      const min = Math.min(...entries.map((e) => e.unitPriceCents));
      const last = entries[entries.length - 1];
      return {
        retailer,
        purchaseCount: entries.length,
        avgPriceCents: avg,
        minPriceCents: min,
        comparableUnitPrice: computeComparableUnitPrice(
          avg,
          last.packageSize ?? product.payload.packageSize,
          last.packageUnit ?? product.payload.packageUnit
        ),
        lastDate: last.date,
      };
    })
    .sort((a, b) => a.avgPriceCents - b.avgPriceCents);

  return {
    productId: product.id,
    productName: product.payload.canonicalName || product.title,
    canonicalIngredient: product.payload.canonicalIngredient,
    currency,
    purchaseCount: hist.length,
    totalUnitsPurchased: Number(hist.reduce((s, h) => s + (h.quantity || 1), 0).toFixed(2)),
    mostRecentDate: latest.date,
    mostRecentPriceCents: latest.unitPriceCents,
    avgPriceCents,
    minPriceCents,
    maxPriceCents,
    priceChangePct,
    avgComparableUnitPrice: computeComparableUnitPrice(
      avgPriceCents,
      latest.packageSize ?? product.payload.packageSize,
      latest.packageUnit ?? product.payload.packageUnit
    ),
    avgDaysBetweenPurchases,
    byRetailer,
    historyPoints: hist.map((h) => ({ date: h.date, priceCents: h.unitPriceCents, retailer: h.retailer })),
  };
}

export interface SpendingAnalyticsSummary {
  currency: string;
  receiptCount: number;
  monthlyTotals: Array<{ month: string; totalCents: number; receiptCount: number }>;
  annualTotals: Array<{ year: string; totalCents: number; receiptCount: number }>;
  byRetailer: Array<{ retailer: string; totalCents: number; receiptCount: number; avgBasketCents: number }>;
  byCategory: Array<{ category: string; totalCents: number; itemCount: number }>;
  avgShoppingIntervalDays: number | null;
  estimatedNextMonthCents: number | null;
}

export function computeSpendingAnalytics(
  receipts: Array<LifeRecord<ReceiptPayload>>,
  currency = 'USD'
): SpendingAnalyticsSummary {
  const valid = receipts
    .filter((r) => !r.deletedAt && r.payload.status !== 'draft' && r.payload.status !== 'reversed')
    .filter((r) => (r.payload.currency || 'USD').toUpperCase() === currency.toUpperCase())
    .sort((a, b) => a.payload.transactionDate.localeCompare(b.payload.transactionDate));

  const monthMap = new Map<string, { totalCents: number; receiptCount: number }>();
  const yearMap = new Map<string, { totalCents: number; receiptCount: number }>();
  const retMap = new Map<string, { totalCents: number; receiptCount: number }>();
  const catMap = new Map<string, { totalCents: number; itemCount: number }>();

  for (const r of valid) {
    const p = r.payload;
    const month = (p.transactionDate || '').slice(0, 7) || 'Unknown';
    const year = (p.transactionDate || '').slice(0, 4) || 'Unknown';
    const mCur = monthMap.get(month) ?? { totalCents: 0, receiptCount: 0 };
    mCur.totalCents += p.totalCents;
    mCur.receiptCount++;
    monthMap.set(month, mCur);

    const yCur = yearMap.get(year) ?? { totalCents: 0, receiptCount: 0 };
    yCur.totalCents += p.totalCents;
    yCur.receiptCount++;
    yearMap.set(year, yCur);

    const ret = p.merchant || 'Unknown';
    const rCur = retMap.get(ret) ?? { totalCents: 0, receiptCount: 0 };
    rCur.totalCents += p.totalCents;
    rCur.receiptCount++;
    retMap.set(ret, rCur);

    for (const ln of p.lines) {
      if (ln.action === 'exclude') continue;
      const cat = ln.expenseCategory || 'Groceries';
      const cCur = catMap.get(cat) ?? { totalCents: 0, itemCount: 0 };
      cCur.totalCents += ln.extendedPriceCents;
      cCur.itemCount += 1;
      catMap.set(cat, cCur);
    }
  }

  let avgShoppingIntervalDays: number | null = null;
  if (valid.length >= 2) {
    const gaps: number[] = [];
    for (let i = 1; i < valid.length; i++) {
      const d = diffDaysIso(valid[i - 1].payload.transactionDate, valid[i].payload.transactionDate);
      if (d > 0) gaps.push(d);
    }
    if (gaps.length > 0) {
      avgShoppingIntervalDays = Math.round(gaps.reduce((s, x) => s + x, 0) / gaps.length);
    }
  }

  const monthlyTotals = Array.from(monthMap.entries())
    .map(([month, v]) => ({ month, ...v }))
    .sort((a, b) => a.month.localeCompare(b.month));
  const recentMonths = monthlyTotals.slice(-3);
  const estimatedNextMonthCents =
    recentMonths.length > 0
      ? divideCents(sumCents(recentMonths.map((m) => m.totalCents)), recentMonths.length)
      : null;

  return {
    currency,
    receiptCount: valid.length,
    monthlyTotals,
    annualTotals: Array.from(yearMap.entries())
      .map(([year, v]) => ({ year, ...v }))
      .sort((a, b) => a.year.localeCompare(b.year)),
    byRetailer: Array.from(retMap.entries())
      .map(([retailer, v]) => ({
        retailer,
        ...v,
        avgBasketCents: divideCents(v.totalCents, Math.max(1, v.receiptCount)),
      }))
      .sort((a, b) => b.totalCents - a.totalCents),
    byCategory: Array.from(catMap.entries())
      .map(([category, v]) => ({ category, ...v }))
      .sort((a, b) => b.totalCents - a.totalCents),
    avgShoppingIntervalDays,
    estimatedNextMonthCents,
  };
}

// --- §12 Enhanced Recipe Availability & Strictly Unit-Safe Cost Estimation ---

export interface EnhancedRecipeMatch {
  recipe: LifeRecord<RecipePayload>;
  matchedCount: number;
  requiredCount: number;
  matchPct: number;
  missingCount: number;
  usesExpiringSoonCount: number;
  usesRecentlyPurchasedCount: number;
  recentlyPurchasedMatches: string[];
  missingIngredients: string[];
  estimatedCostCents: number | null; // null if no valid unit conversion exists
  costedIngredientsCount: number;
  costBasisNote: string;
}

function estimateIngredientCostFromProducts(
  ingQty: number,
  ingUnit: string,
  ingCanon: string,
  catalog: Array<LifeRecord<ProductCatalogPayload>>
): number | null {
  const matching = catalog
    .filter(
      (p) => !p.deletedAt && p.payload.canonicalIngredient === ingCanon && (p.payload.purchaseHistory?.length ?? 0) > 0
    )
    .sort((a, b) => {
      const la = a.payload.purchaseHistory[a.payload.purchaseHistory.length - 1]?.date || '';
      const lb = b.payload.purchaseHistory[b.payload.purchaseHistory.length - 1]?.date || '';
      return lb.localeCompare(la);
    });
  if (matching.length === 0) return null;

  const uReq = ingUnit.toLowerCase().trim();
  for (const prod of matching) {
    const latest = prod.payload.purchaseHistory[prod.payload.purchaseHistory.length - 1];
    const pkgSize = latest.packageSize ?? prod.payload.packageSize;
    const pkgUnit = (latest.packageUnit ?? prod.payload.packageUnit ?? latest.unit ?? '').toLowerCase().trim();
    const unitCents = latest.unitPriceCents;
    if (!unitCents || unitCents <= 0) continue;

    // Exact same discrete unit as purchased line (e.g., item/jar/can/bottle/pack/bunch)
    const purchasedUnit = (latest.unit || '').toLowerCase().trim();
    const discreteUnits = new Set(['item', 'each', 'ea', 'can', 'jar', 'bottle', 'box', 'bag', 'pack', 'bunch', 'loaf', 'dozen', 'head', 'clove']);
    if (uReq === purchasedUnit && discreteUnits.has(uReq)) {
      return Math.round(unitCents * ingQty);
    }
    if (uReq === pkgUnit && (!pkgSize || pkgSize === 1)) {
      return Math.round(unitCents * ingQty);
    }
    // Valid mass -> mass conversion
    if (pkgSize && pkgSize > 0 && Object.prototype.hasOwnProperty.call(MASS_TO_G, uReq) && Object.prototype.hasOwnProperty.call(MASS_TO_G, pkgUnit)) {
      const reqG = ingQty * MASS_TO_G[uReq];
      const pkgG = pkgSize * MASS_TO_G[pkgUnit];
      if (pkgG > 0) return Math.round((unitCents * reqG) / pkgG);
    }
    // Valid volume -> volume conversion
    if (pkgSize && pkgSize > 0 && Object.prototype.hasOwnProperty.call(VOLUME_TO_ML, uReq) && Object.prototype.hasOwnProperty.call(VOLUME_TO_ML, pkgUnit)) {
      const reqMl = ingQty * VOLUME_TO_ML[uReq];
      const pkgMl = pkgSize * VOLUME_TO_ML[pkgUnit];
      if (pkgMl > 0) return Math.round((unitCents * reqMl) / pkgMl);
    }
  }
  // Never guess arbitrary package-to-serving conversions (§12)!
  return null;
}

export function analyzeRecipesWithPantryAndPrices(
  recipes: Array<LifeRecord<RecipePayload>>,
  pantryLots: Array<LifeRecord<PantryLotPayload>>,
  catalog: Array<LifeRecord<ProductCatalogPayload>>,
  todayIso: string,
  recentDaysWindow = 5
): EnhancedRecipeMatch[] {
  const validLots = pantryLots
    .filter((l) => !l.deletedAt)
    .map((lot) => ({ lot, fresh: computeLotFreshness(lot.payload, todayIso) }))
    .filter((x) => x.fresh.status !== 'Expired' && x.fresh.availableQty > 0);

  return recipes
    .filter((r) => !r.deletedAt)
    .map((recipe) => {
      const required = recipe.payload.ingredients.filter((i) => !i.optional);
      let matchedCount = 0;
      let usesExpiringSoonCount = 0;
      const recentlyPurchasedMatches: string[] = [];
      const missingIngredients: string[] = [];
      let costSumCents = 0;
      let costedIngredientsCount = 0;

      for (const ing of required) {
        const canon = ing.canonicalName || canonicalizeIngredientName(ing.name);
        const matchingLots = validLots.filter(
          ({ lot }) =>
            lot.payload.canonicalName === canon ||
            lot.payload.ingredientName.toLowerCase().includes(canon) ||
            (lot.payload.canonicalName && canon.includes(lot.payload.canonicalName))
        );
        if (matchingLots.length > 0) {
          matchedCount++;
          if (matchingLots.some((m) => m.fresh.status === 'Use Soon' || m.fresh.status === 'Expires Today')) {
            usesExpiringSoonCount++;
          }
          if (
            matchingLots.some(
              (m) =>
                m.lot.payload.purchaseDate &&
                diffDaysIso(m.lot.payload.purchaseDate, todayIso) >= 0 &&
                diffDaysIso(m.lot.payload.purchaseDate, todayIso) <= recentDaysWindow
            )
          ) {
            recentlyPurchasedMatches.push(ing.name);
          }
        } else {
          missingIngredients.push(ing.name);
        }

        const est = estimateIngredientCostFromProducts(ing.quantity, ing.unit, canon, catalog);
        if (est !== null) {
          costSumCents += est;
          costedIngredientsCount++;
        }
      }

      const requiredCount = required.length;
      const missingCount = Math.max(0, requiredCount - matchedCount);
      const matchPct = requiredCount > 0 ? Math.round((matchedCount / requiredCount) * 100) : 100;

      return {
        recipe,
        matchedCount,
        requiredCount,
        matchPct,
        missingCount,
        usesExpiringSoonCount,
        usesRecentlyPurchasedCount: recentlyPurchasedMatches.length,
        recentlyPurchasedMatches,
        missingIngredients,
        estimatedCostCents: costedIngredientsCount > 0 ? costSumCents : null,
        costedIngredientsCount,
        costBasisNote:
          costedIngredientsCount === 0
            ? 'No unit-matched receipt prices yet'
            : costedIngredientsCount < requiredCount
              ? `Partial estimate (${costedIngredientsCount}/${requiredCount} ingredients have unit-matched receipt history)`
              : 'Estimated from unit-matched receipt history',
      };
    })
    .sort(
      (a, b) =>
        b.matchPct - a.matchPct ||
        b.usesExpiringSoonCount - a.usesExpiringSoonCount ||
        b.usesRecentlyPurchasedCount - a.usesRecentlyPurchasedCount
    );
}

// --- §13 Explainable Intelligent Shopping Recommendations ---

export interface ShoppingRecommendation {
  id: string;
  kind: 'running_low' | 'frequent_staple' | 'waste_watch' | 'bulk_opportunity';
  productName: string;
  canonicalIngredient: string;
  productId?: string;
  suggestedQty?: number;
  preferredRetailer?: string;
  confirmedOnHandQty: number;
  basisExplanation: string; // Explicitly distinguishes prediction from confirmed stock (§13)
}

export function generateShoppingRecommendations(
  catalog: Array<LifeRecord<ProductCatalogPayload>>,
  pantryLots: Array<LifeRecord<PantryLotPayload>>,
  receipts: Array<LifeRecord<ReceiptPayload>>,
  todayIso: string
): ShoppingRecommendation[] {
  const recs: ShoppingRecommendation[] = [];
  const activeLots = pantryLots.filter((l) => !l.deletedAt);

  const stockByCanon = new Map<string, number>();
  const wastedByCanon = new Map<string, number>();
  for (const lot of activeLots) {
    const canon = lot.payload.canonicalName || canonicalizeIngredientName(lot.payload.ingredientName);
    const fresh = computeLotFreshness(lot.payload, todayIso);
    if (fresh.status !== 'Expired') {
      stockByCanon.set(canon, (stockByCanon.get(canon) ?? 0) + fresh.availableQty);
    }
    const wasteQty = (lot.payload.wasteLog ?? []).reduce((s, w) => s + (w.qty || 0), 0);
    if (wasteQty > 0) wastedByCanon.set(canon, (wastedByCanon.get(canon) ?? 0) + wasteQty);
  }

  for (const prod of catalog.filter((p) => !p.deletedAt)) {
    const stats = computeProductPriceStats(prod);
    const canon = prod.payload.canonicalIngredient;
    const onHand = Number((stockByCanon.get(canon) ?? 0).toFixed(2));
    const minLevel = prod.payload.minInventoryLevel ?? 0;
    const prefRetailer = prod.payload.preferredRetailer || stats.byRetailer[0]?.retailer;

    // 1. Likely running low soon (par level or elapsed repurchase cadence)
    const daysSinceLast = stats.mostRecentDate ? diffDaysIso(stats.mostRecentDate, todayIso) : null;
    if (
      (minLevel > 0 && onHand <= minLevel) ||
      (stats.avgDaysBetweenPurchases !== null &&
        daysSinceLast !== null &&
        daysSinceLast >= Math.round(stats.avgDaysBetweenPurchases * 0.8) &&
        onHand <= 1)
    ) {
      recs.push({
        id: `low_${prod.id}`,
        kind: 'running_low',
        productName: stats.productName,
        canonicalIngredient: canon,
        productId: prod.id,
        suggestedQty: prod.payload.preferredPurchaseQty || 1,
        preferredRetailer: prefRetailer,
        confirmedOnHandQty: onHand,
        basisExplanation:
          minLevel > 0 && onHand <= minLevel
            ? `Confirmed stock (${onHand}) is at/below your minimum level (${minLevel}).`
            : `Prediction: typically bought every ~${stats.avgDaysBetweenPurchases}d (last bought ${daysSinceLast}d ago; confirmed stock: ${onHand}).`,
      });
    }

    // 2. Frequent staple
    if (stats.purchaseCount >= 3) {
      recs.push({
        id: `staple_${prod.id}`,
        kind: 'frequent_staple',
        productName: stats.productName,
        canonicalIngredient: canon,
        productId: prod.id,
        suggestedQty: prod.payload.preferredPurchaseQty || Math.max(1, Math.round(stats.totalUnitsPurchased / stats.purchaseCount)),
        preferredRetailer: prefRetailer,
        confirmedOnHandQty: onHand,
        basisExplanation: `Bought ${stats.purchaseCount}× across receipts (avg ${formatCents(stats.avgPriceCents, stats.currency)}${prefRetailer ? ` · best avg at ${prefRetailer}` : ''}).`,
      });
    }

    // 3. Potential food waste / over-buying watch
    const wasted = wastedByCanon.get(canon) ?? 0;
    if (wasted > 0 || (stats.purchaseCount >= 2 && onHand >= 4 && stats.avgDaysBetweenPurchases !== null && stats.avgDaysBetweenPurchases <= 10)) {
      recs.push({
        id: `waste_${prod.id}`,
        kind: 'waste_watch',
        productName: stats.productName,
        canonicalIngredient: canon,
        productId: prod.id,
        preferredRetailer: prefRetailer,
        confirmedOnHandQty: onHand,
        basisExplanation:
          wasted > 0
            ? `Logged ${wasted} wasted/spoiled unit(s) historically while still holding ${onHand} on hand — consider reducing purchase quantity.`
            : `Prediction: bought every ~${stats.avgDaysBetweenPurchases}d while confirmed stock already has ${onHand} on hand — check pantry before buying again.`,
      });
    }

    // 4. Bulk purchasing opportunity (frequently bought >= 3x in small counts without waste)
    if (stats.purchaseCount >= 3 && wasted === 0 && (stats.avgDaysBetweenPurchases ?? 99) <= 21) {
      const bulkCandidate = stats.totalUnitsPurchased >= 4;
      if (bulkCandidate) {
        recs.push({
          id: `bulk_${prod.id}`,
          kind: 'bulk_opportunity',
          productName: stats.productName,
          canonicalIngredient: canon,
          productId: prod.id,
          suggestedQty: Math.min(6, Math.max(2, Math.round(stats.totalUnitsPurchased / 2))),
          preferredRetailer: prefRetailer,
          confirmedOnHandQty: onHand,
          basisExplanation: `Purchased ${stats.totalUnitsPurchased} units across ${stats.purchaseCount} trips (every ~${stats.avgDaysBetweenPurchases}d) with zero logged waste — good candidate for multi-unit/bulk savings.`,
        });
      }
    }
  }

  // Also check pantry lots below par level even if not yet in product_catalog
  const coveredCanons = new Set(recs.filter((r) => r.kind === 'running_low').map((r) => r.canonicalIngredient));
  for (const lot of activeLots) {
    if (lot.payload.parLevel && lot.payload.quantity <= lot.payload.parLevel) {
      const canon = lot.payload.canonicalName || canonicalizeIngredientName(lot.payload.ingredientName);
      if (coveredCanons.has(canon)) continue;
      coveredCanons.add(canon);
      recs.push({
        id: `par_${lot.id}`,
        kind: 'running_low',
        productName: lot.payload.ingredientName,
        canonicalIngredient: canon,
        suggestedQty: Math.max(1, Math.ceil(lot.payload.parLevel - lot.payload.quantity)),
        confirmedOnHandQty: lot.payload.quantity,
        basisExplanation: `Confirmed pantry stock (${lot.payload.quantity} ${lot.payload.unit}) is at/below your par level (${lot.payload.parLevel}).`,
      });
    }
  }

  // Suppress unused receipts parameter lint while leaving signature ready for future trip-level signals
  void receipts;
  return recs;
}
