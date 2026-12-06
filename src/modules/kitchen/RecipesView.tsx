import { useViewActionGuard } from '../../components/Common/viewSafety';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChefHat,
  Download,
  Edit3,
  Flame,
  Globe,
  Info,
  Play,
  Plus,
  Printer,
  ShoppingCart,
  Sparkles,
  Timer,
  Trash2,
} from 'lucide-react';
import { useApp } from '../../core/AppContext';
import { createRecord, softDeleteRecord, updateRecord } from '../../core/repository';
import {
  finishCookingSession,
  generateNetGroceryItems,
  parseIngredientLine,
  parseRawRecipeText,
  scaleAndConvertIngredients,
} from '../../core/kitchenActions';
import { analyzeRecipesWithPantryAndPrices } from '../../core/productCatalog';
import { formatCents } from '../../core/receiptMoney';
import { COOKING_DENSITIES } from '../../data/densities';
import { triggerBrowserDownload } from '../../core/backup';
import { createId, storeBlob } from '../../core/db';
import { useBlobUrl } from '../../core/useBlobUrl';
import { ModalDialog } from '../../components/Common/ModalDialog';
import { DecimalInput, IntegerInput } from '../../components/Common/Fields';
import { DialogActions, PhoneDisclosure, PhoneFab, ProtectedDialog, usePhoneMode } from '../../components/Common/PhoneLayout';
import { useBackHandler } from '../../core/backNavigation';
import { RelatedRecordsPanel } from '../../components/Common/RelatedRecordsPanel';
import { SortFilterBar } from '../../components/Common/SortFilterBar';
import type { LifeRecord, PantryLotPayload, ProductCatalogPayload, RecipePayload } from '../../core/types';

export const RecipesView: React.FC = () => {
  const { settings, records, logicalToday, pushToast, startCountdownTimer, setActiveView, setInspectedRecordId } = useApp();
  const guardAction = useViewActionGuard(message => pushToast(message, { tone: 'warn' }));
  const isPhone = usePhoneMode();

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileRecipePane, setMobileRecipePane] = useState<'list' | 'detail'>('list');
  // Prompt 2.2: a numeric field holding an invalid draft blocks its form's Save.
  const [numInvalid, setNumInvalid] = useState<Record<string, boolean>>({});
  const markNum = (field: string) => (ok: boolean) => setNumInvalid(prev => (prev[field] === !ok ? prev : { ...prev, [field]: !ok }));
  const [search, setSearch] = useState('');
  const [cuisineFilter, setCuisineFilter] = useState('all');
  const [diffFilter, setDiffFilter] = useState<'all' | 'easy' | 'medium' | 'hard'>('all');
  const [recipeSortBy, setRecipeSortBy] = useState<'title' | 'time' | 'servings' | 'made'>('title');
  const [recipeSortDir, setRecipeSortDir] = useState<'asc' | 'desc'>('asc');
  const [showWhatCanIMake, setShowWhatCanIMake] = useState(false);
  const [makeFilter, setMakeFilter] = useState<'all' | 'ready' | 'missing_1_2' | 'expiring' | 'recent'>('all');
  const [clipperOpen, setClipperOpen] = useState(false);
  const [clipUrl, setClipUrl] = useState('');
  const [clipText, setClipText] = useState('');
  const [clippingBusy, setClippingBusy] = useState(false);

  // Scaler & Density Converter state
  const [targetServings, setTargetServings] = useState<number>(2);
  const [unitMode, setUnitMode] = useState<'original' | 'metric' | 'us'>('original');
  const [densityDrawerOpen, setDensityDrawerOpen] = useState(false);
  const [editingRecipe, setEditingRecipe] = useState<{
    id: string | null;
    title: string;
    cuisine: string;
    difficulty: 'easy' | 'medium' | 'hard';
    servings: number;
    prepMin: number;
    cookMin: number;
    dietaryText: string;
    ingredientsText: string;
    stepsText: string;
  } | null>(null);

  // Hands-Free Cooking Mode snapshot state (Section 11.03)
  const [cookingSession, setCookingSession] = useState<{
    recipeId: string;
    title: string;
    snapshot: RecipePayload;
    scaleFactor: number;
    stepIdx: number;
    checkedIngIds: Set<string>;
    finishOpen: boolean;
  } | null>(null);
  const [deductPantry, setDeductPantry] = useState(true);
  const [leftoverPortions, setLeftoverPortions] = useState(2);
  const [leftoverZone, setLeftoverZone] = useState<'Fridge' | 'Freezer'>('Fridge');
  const [eatByDays, setEatByDays] = useState(4);
  const recipeOriginal = useRef('');
  const openRecipeEditor = (value: NonNullable<typeof editingRecipe>) => { recipeOriginal.current = JSON.stringify(value); setEditingRecipe(value); };
  const recipeEditorDirty = Boolean(editingRecipe) && JSON.stringify(editingRecipe) !== recipeOriginal.current;
  const recipeEditorInvalid = Boolean(numInvalid.servings || numInvalid.prepMin || numInvalid.cookMin);
  const finishInvalid = Boolean(numInvalid.leftoverPortions || numInvalid.eatByDays);
  // Android Back: leave Cooking Mode (as Exit does), then return from a recipe to the list on a phone.
  useBackHandler(Boolean(cookingSession) && !cookingSession?.finishOpen, 'editor', () => setCookingSession(null));
  useBackHandler(isPhone && mobileRecipePane === 'detail' && !showWhatCanIMake, 'detail', () => setMobileRecipePane('list'));

  const recipes = useMemo(
    () => records.filter((r) => r.type === 'recipe') as Array<LifeRecord<RecipePayload>>,
    [records]
  );
  const pantryLots = useMemo(
    () => records.filter((r) => r.type === 'pantry_lot') as Array<LifeRecord<PantryLotPayload>>,
    [records]
  );
  const productCatalog = useMemo(
    () => records.filter((r) => r.type === 'product_catalog' && !r.deletedAt) as Array<LifeRecord<ProductCatalogPayload>>,
    [records]
  );

  const filteredRecipes = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = recipes.filter((r) => {
      if (cuisineFilter !== 'all' && (r.payload.cuisine || 'Home') !== cuisineFilter) return false;
      if (diffFilter !== 'all' && (r.payload.difficulty || 'easy').toLowerCase() !== diffFilter) return false;
      if (q) {
        const hit =
          r.title.toLowerCase().includes(q) ||
          (r.payload.cuisine || '').toLowerCase().includes(q) ||
          r.payload.ingredients.some((i) => i.name.toLowerCase().includes(q));
        if (!hit) return false;
      }
      return true;
    });
    const dir = recipeSortDir === 'asc' ? 1 : -1;
    return [...list].sort((a, b) => {
      if (recipeSortBy === 'time') return (a.payload.prepMin + a.payload.cookMin - (b.payload.prepMin + b.payload.cookMin)) * dir;
      if (recipeSortBy === 'servings') return ((a.payload.servings || 1) - (b.payload.servings || 1)) * dir;
      if (recipeSortBy === 'made') return ((a.payload.madeCount || 0) - (b.payload.madeCount || 0)) * dir;
      return a.title.localeCompare(b.title) * dir;
    });
  }, [recipes, search, cuisineFilter, diffFilter, recipeSortBy, recipeSortDir]);

  const activeRecipe = useMemo(
    () => recipes.find((r) => r.id === selectedId) ?? filteredRecipes[0] ?? null,
    [recipes, selectedId, filteredRecipes]
  );

  useEffect(() => {
    if (activeRecipe) setTargetServings(activeRecipe.payload.servings || 2);
  }, [activeRecipe?.id, activeRecipe?.payload.servings]);

  const { url: heroUrl } = useBlobUrl(activeRecipe?.payload.heroBlobId, false);

  const cookingActive = Boolean(cookingSession);
  const finishOpen = Boolean(cookingSession?.finishOpen);
  // Wake Lock & Spacebar step advance during Hands-Free Cooking Mode
  useEffect(() => {
    if (!cookingActive) return;
    let disposed = false;
    let wakeLock: { release?: () => Promise<void> } | null = null;
    const nav = navigator as unknown as { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } };
    nav.wakeLock?.request('screen').then((w) => { if (disposed) void w.release().catch(() => undefined); else wakeLock = w; }).catch(() => { /* optional */ });

    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !finishOpen && !e.repeat && !(e.target instanceof HTMLElement && (e.target.closest('input, textarea, select, button, [contenteditable=true]')))) {
        e.preventDefault();
        setCookingSession((prev) =>
          prev && prev.snapshot.steps.length > 0
            ? { ...prev, stepIdx: Math.min(prev.snapshot.steps.length - 1, prev.stepIdx + 1) }
            : prev
        );
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      disposed = true;
      void wakeLock?.release?.().catch(() => undefined);
    };
  }, [cookingActive, finishOpen]);

  const scaledIngredients = useMemo(
    () => (activeRecipe ? scaleAndConvertIngredients(activeRecipe.payload, targetServings, unitMode) : []),
    [activeRecipe, targetServings, unitMode]
  );

  const rankedMatches = useMemo(() => {
    if (!showWhatCanIMake) return [];
    const all = analyzeRecipesWithPantryAndPrices(recipes, pantryLots, productCatalog, logicalToday);
    if (makeFilter === 'ready') return all.filter((m) => m.missingCount === 0);
    if (makeFilter === 'missing_1_2') return all.filter((m) => m.missingCount >= 1 && m.missingCount <= 2);
    if (makeFilter === 'expiring') return all.filter((m) => m.usesExpiringSoonCount > 0);
    if (makeFilter === 'recent') return all.filter((m) => m.usesRecentlyPurchasedCount > 0);
    return all;
  }, [recipes, pantryLots, productCatalog, logicalToday, showWhatCanIMake, makeFilter]);

  const handleClipUrl = async () => {
    if (!clipUrl.trim()) return;
    setClippingBusy(true);
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    try {
      // Independent Prompt 1.10 review: the token goes only to an address verified as this account's server.
      const { resolveSyncAuthenticationBase } = await import('../../core/sync');
      const base = await resolveSyncAuthenticationBase(settings);
      const res = await fetch(`${base}/api/proxy/recipe`, {
        method: 'POST',
        signal: controller.signal,
        redirect: 'error',
        credentials: 'omit',
        headers: { 'Content-Type': 'application/json', ...(settings.syncAuthToken ? { Authorization: `Bearer ${settings.syncAuthToken}` } : {}) },
        body: JSON.stringify({ url: clipUrl.trim() }),
      });
      const json = (await res.json()) as {
        ok?: boolean;
        error?: string;
        draft?: {
          title: string;
          sourceUrl: string;
          cuisine?: string;
          servings: number;
          prepMin: number;
          cookMin: number;
          ingredients: string[];
          steps: string[];
          nutrition?: RecipePayload['nutrition'];
        };
      };
      if (!res.ok || !json.ok || !json.draft) {
        throw new Error(json.error || 'Could not parse recipe URL');
      }
      const d = json.draft;
      const created = await createRecord<RecipePayload>('recipe', d.title, {
        cuisine: d.cuisine || 'Imported',
        mealTypes: ['Dinner'],
        dietaryBadges: [],
        allergens: [],
        servings: d.servings || 4,
        prepMin: d.prepMin || 15,
        cookMin: d.cookMin || 25,
        restMin: 0,
        difficulty: 'medium',
        rating: 0,
        madeCount: 0,
        sourceUrl: d.sourceUrl,
        equipment: [],
        ingredients: d.ingredients.map(parseIngredientLine),
        steps: d.steps.map((text, idx) => ({ id: createId('stp'), order: idx + 1, text })),
        nutrition: d.nutrition,
      }, { workspaceId: settings.activeWorkspaceId, ownerProfileId: settings.activeProfileId === 'all' ? null : settings.activeProfileId });
      setSelectedId(created.id);
      setMobileRecipePane('detail');
      setClipperOpen(false);
      setClipUrl('');
      pushToast(`Imported "${created.title}" via Docker Recipe Proxy`, { canUndo: true });
    } catch (err) {
      pushToast(
        `${err instanceof Error ? err.message : 'URL import failed'} — paste raw text below for 100% offline import.`,
        { tone: 'warn' }
      );
    } finally {
      window.clearTimeout(timeout);
      setClippingBusy(false);
    }
  };

  const handleClipRawText = async () => {
    if (!clipText.trim()) return;
    const parsed = parseRawRecipeText(clipText, clipUrl.trim() || undefined);
    const created = await createRecord<RecipePayload>('recipe', parsed.title, parsed.payload);
    setSelectedId(created.id);
    setMobileRecipePane('detail');
    setClipperOpen(false);
    setClipText('');
    setClipUrl('');
    pushToast(`Imported "${created.title}" offline`, { canUndo: true });
  };

  const exportMarkdown = (r: LifeRecord<RecipePayload>) => {
    const md = [
      `# ${r.title}`,
      `Servings: ${r.payload.servings} | Prep: ${r.payload.prepMin}m | Cook: ${r.payload.cookMin}m`,
      `\n## Ingredients`,
      ...r.payload.ingredients.map((i) => `- ${i.quantity} ${i.unit} ${i.name}${i.prepText ? `, ${i.prepText}` : ''}`),
      `\n## Steps`,
      ...r.payload.steps.map((s) => `${s.order}. ${s.text}`),
    ].join('\n');
    triggerBrowserDownload(md, `${r.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.md`, 'text/markdown');
  };

  return (
    <div className="dp-paper-sheet dp-stack" data-paper={settings.paperMaterial} style={{ padding: 'var(--dp-space-5)' }}>
      <div className="dp-between">
        <div>
          <h2>
            <ChefHat size={20} style={{ verticalAlign: '-3px' }} /> Recipe Library & Smart Clipper
          </h2>
          <p className="dp-muted" style={{ margin: '4px 0 0', fontSize: '0.85rem' }}>
            Serving Scaler · Appendix B Density Converter · "What Can I Make?" · Hands-Free Cooking Mode
          </p>
        </div>
        {isPhone && <PhoneFab label="Import or new recipe" action="recipes.create" onClick={() => setClipperOpen(true)} />}
        <div className="dp-row dp-phone-chip-scroll">
          {!isPhone && (
          <button data-action="recipes.create" type="button" className="dp-btn dp-btn-primary dp-btn-sm" onClick={() => setClipperOpen(true)}>
            <Plus size={14} /> Import / New Recipe
          </button>
          )}
          <button
            type="button"
            className={`dp-btn dp-btn-sm ${showWhatCanIMake ? 'dp-btn-primary' : ''}`}
            onClick={() => setShowWhatCanIMake((v) => !v)}
          >
            <Sparkles size={14} /> What Can I Make?
          </button>
          <button type="button" className="dp-btn dp-btn-sm" onClick={() => setDensityDrawerOpen(true)}>
            Density Table (Appendix B)
          </button>
        </div>
      </div>

      {showWhatCanIMake ? (
        <div className="dp-stack" style={{ gap: 10 }}>
          <div className="dp-between" style={{ flexWrap: 'wrap', gap: 8 }}>
            <h3 style={{ margin: 0 }}>"What Can I Make?" — Live Pantry, Recent Receipts &amp; Cost Estimates</h3>
            <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Availability filter" style={{ gap: 6, flexWrap: 'wrap' }}>
              {(
                [
                  ['all', 'All Ranked'],
                  ['ready', 'Ready Now (100%)'],
                  ['missing_1_2', 'Missing 1–2'],
                  ['expiring', 'Uses Expiring Soon'],
                  ['recent', 'Uses Recent Purchases'],
                ] as const
              ).map(([id, lbl]) => (
                <button
                  key={id}
                  type="button"
                  className={`dp-btn dp-btn-sm ${makeFilter === id ? 'dp-btn-primary' : ''}`}
                  onClick={() => setMakeFilter(id)}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>
          {rankedMatches.length === 0 ? (
            <div className="dp-empty">
              <strong>No recipes match this availability filter yet</strong>
              <span className="dp-muted">Try "All Ranked" or scan a grocery receipt to update your pantry lots.</span>
            </div>
          ) : (
            <div className="dp-grid-2">
              {rankedMatches.map((m) => (
                <div key={m.recipe.id} className="dp-card dp-stack" style={{ padding: 14, gap: 6 }}>
                  <div className="dp-between">
                    <strong>{m.recipe.title}</strong>
                    <span className="dp-pill highlight">{m.matchPct}% ready ({m.matchedCount}/{m.requiredCount})</span>
                  </div>
                  <div className="dp-row" style={{ flexWrap: 'wrap', gap: 6 }}>
                    {m.usesExpiringSoonCount > 0 && (
                      <span className="dp-pill" style={{ color: 'var(--dp-warn)', borderColor: 'var(--dp-warn)' }}>
                        Uses {m.usesExpiringSoonCount} expiring soon
                      </span>
                    )}
                    {m.usesRecentlyPurchasedCount > 0 && (
                      <span className="dp-pill" style={{ color: 'var(--dp-ok)', borderColor: 'var(--dp-ok)' }}>
                        Uses recently bought: {m.recentlyPurchasedMatches.slice(0, 3).join(', ')}
                      </span>
                    )}
                    {m.estimatedCostCents !== null && (
                      <span className="dp-pill" title={m.costBasisNote}>
                        Est. Cost: {formatCents(m.estimatedCostCents, settings.defaultCurrency || 'USD')}
                      </span>
                    )}
                  </div>
                  {m.missingIngredients.length > 0 && (
                    <span className="dp-muted" style={{ fontSize: '0.8rem' }}>
                      Missing ({m.missingCount}): {m.missingIngredients.join(', ')}
                    </span>
                  )}
                  <div className="dp-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() => {
                        setSelectedId(m.recipe.id);
                        setShowWhatCanIMake(false);
                        setMobileRecipePane('detail');
                      }}
                    >
                      Open Recipe
                    </button>
                    {m.missingCount > 0 && (
                      <button
                        type="button"
                        className="dp-btn dp-btn-sm"
                        onClick={async () => {
                          const added = await generateNetGroceryItems({
                            recipeIds: [m.recipe.id],
                            todayIso: logicalToday,
                          });
                          pushToast(`Added ${added} missing ingredient(s) to Grocery List`, { canUndo: true });
                        }}
                      >
                        <ShoppingCart size={12} /> + Add Missing
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="dp-stack" style={{ gap: 12 }}>
          {!(isPhone && mobileRecipePane === 'detail') && (
          <PhoneDisclosure phone={isPhone} label="Sort & filter" summary={`Showing ${filteredRecipes.length} of ${recipes.length}`}>
          <SortFilterBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Search recipes, ingredients, cuisines…"
            sortBy={recipeSortBy}
            onSortByChange={(v) => setRecipeSortBy(v as typeof recipeSortBy)}
            sortOptions={[
              { value: 'title', label: 'Title (A–Z)' },
              { value: 'time', label: 'Total Cook Time' },
              { value: 'servings', label: 'Servings' },
              { value: 'made', label: 'Most Made' },
            ]}
            sortDir={recipeSortDir}
            onSortDirToggle={() => setRecipeSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            chips={[
              { value: 'all', label: 'All' },
              { value: 'easy', label: 'Easy' },
              { value: 'medium', label: 'Medium' },
              { value: 'hard', label: 'Hard' },
            ]}
            activeChip={diffFilter}
            onChipChange={(v) => setDiffFilter(v as typeof diffFilter)}
            extraFilters={[
              {
                label: 'Filter by cuisine',
                value: cuisineFilter,
                onChange: setCuisineFilter,
                options: [
                  { value: 'all', label: 'All Cuisines' },
                  ...Array.from(new Set(recipes.map((r) => r.payload.cuisine || 'Home'))).sort().map((c) => ({ value: c, label: c })),
                ],
              },
            ]}
            totalCount={recipes.length}
            shownCount={filteredRecipes.length}
            onReset={() => {
              setSearch('');
              setCuisineFilter('all');
              setDiffFilter('all');
            }}
          />
          </PhoneDisclosure>
          )}
          <div className={`dp-split-pane ${mobileRecipePane === 'detail' ? 'mobile-show-detail' : 'mobile-show-list'}`}>
            {/* Recipe List */}
            <div className="dp-split-list dp-stack" style={{ gap: 8 }}>
              {filteredRecipes.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className="dp-card"
                  style={{
                    textAlign: 'start',
                    padding: 10,
                    cursor: 'pointer',
                    borderColor: r.id === activeRecipe?.id ? 'var(--dp-accent)' : undefined,
                    borderWidth: r.id === activeRecipe?.id ? 2 : 1,
                  }}
                  onClick={() => {
                    setSelectedId(r.id);
                    setMobileRecipePane('detail');
                  }}
                >
                  <strong>{r.title}</strong>
                  <div className="dp-muted" style={{ fontSize: '0.78rem', marginTop: 3 }}>
                    {r.payload.prepMin + r.payload.cookMin}m · Serves {r.payload.servings} · Made {r.payload.madeCount}×
                  </div>
                </button>
              ))}
            </div>

          {/* Recipe Card Detail */}
          {activeRecipe ? (
            <div className="dp-split-detail dp-card dp-stack" style={{ padding: 16 }}>
              <button
                type="button"
                className="dp-btn dp-btn-sm dp-mobile-only"
                style={{ alignSelf: 'flex-start' }}
                onClick={() => setMobileRecipePane('list')}
              >
                <ArrowLeft size={14} /> All Recipes ({filteredRecipes.length})
              </button>
              <div className="dp-between">
                <div>
                  <h2 style={{ fontSize: '1.45rem' }}>{activeRecipe.title}</h2>
                  <div className="dp-row" style={{ marginTop: 6 }}>
                    <span className="dp-pill">Prep {activeRecipe.payload.prepMin}m</span>
                    <span className="dp-pill">Cook {activeRecipe.payload.cookMin}m</span>
                    <span className="dp-pill">Difficulty: {activeRecipe.payload.difficulty}</span>
                    <span className="dp-pill">Made {activeRecipe.payload.madeCount}×</span>
                    {activeRecipe.payload.dietaryBadges.map((b) => (
                      <span key={b} className="dp-pill highlight">{b}</span>
                    ))}
                  </div>
                </div>
                <div className="dp-row">
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary"
                    onClick={() =>
                      setCookingSession({
                        recipeId: activeRecipe.id,
                        title: activeRecipe.title,
                        snapshot: structuredClone(activeRecipe.payload),
                        scaleFactor: targetServings / Math.max(1, activeRecipe.payload.servings || 1),
                        stepIdx: 0,
                        checkedIngIds: new Set(),
                        finishOpen: false,
                      })
                    }
                  >
                    <Flame size={15} /> Start Cooking Mode
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={async () => {
                      const added = await generateNetGroceryItems({
                        recipeIds: [activeRecipe.id],
                        todayIso: logicalToday,
                      });
                      pushToast(`Added ${added} net missing item(s) to Grocery List`, { canUndo: true });
                      setActiveView('shopping');
                    }}
                  >
                    <ShoppingCart size={14} /> + Net Groceries
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() =>
                      openRecipeEditor({
                        id: activeRecipe.id,
                        title: activeRecipe.title,
                        cuisine: activeRecipe.payload.cuisine || 'Home Cooking',
                        difficulty: activeRecipe.payload.difficulty || 'medium',
                        servings: activeRecipe.payload.servings || 4,
                        prepMin: activeRecipe.payload.prepMin || 0,
                        cookMin: activeRecipe.payload.cookMin || 0,
                        dietaryText: (activeRecipe.payload.dietaryBadges ?? []).join(', '),
                        ingredientsText: (activeRecipe.payload.ingredients ?? [])
                          .map((i) => `${i.quantity} ${i.unit} ${i.name}${i.prepText ? `, ${i.prepText}` : ''}`)
                          .join('\n'),
                        stepsText: (activeRecipe.payload.steps ?? []).map((s) => s.text).join('\n'),
                      })
                    }
                  >
                    <Edit3 size={14} /> Edit Recipe
                  </button>
                  <button
                    type="button"
                    className="dp-btn dp-btn-sm"
                    onClick={() =>
                      openRecipeEditor({
                        id: null,
                        title: '',
                        cuisine: 'Home Cooking',
                        difficulty: 'easy',
                        servings: 4,
                        prepMin: 10,
                        cookMin: 20,
                        dietaryText: '',
                        ingredientsText: '2 cups flour\n1 cup milk\n2 item eggs',
                        stepsText: 'Whisk ingredients together.\nCook for 10 minutes until golden.',
                      })
                    }
                  >
                    <Plus size={14} /> New Blank
                  </button>
                  <button type="button" className="dp-icon-btn" title="Inspect recipe links" aria-label={`Inspect ${activeRecipe.title}`} onClick={() => setInspectedRecordId(activeRecipe.id)}>
                    <Info size={15} />
                  </button>
                  <button type="button" className="dp-icon-btn" title="Print recipe card" aria-label="Print recipe card" onClick={() => window.print()}>
                    <Printer size={15} />
                  </button>
                  <button type="button" className="dp-icon-btn" title="Export Markdown" aria-label="Export Markdown" onClick={() => exportMarkdown(activeRecipe)}>
                    <Download size={15} />
                  </button>
                  <button
                    type="button"
                    className="dp-icon-btn"
                    title="Move recipe to Trash (historical Meal Plans stay intact)"
                    aria-label={`Move ${activeRecipe.title} to Trash`}
                    onClick={async () => {
                      await softDeleteRecord(activeRecipe.id);
                      setSelectedId(null);
                      setMobileRecipePane('list');
                      pushToast('Recipe moved to Trash (past Meal Plan entries kept with badge).', { canUndo: true });
                    }}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              </div>

              {heroUrl ? (
                <div className="dp-stack" style={{ gap: 6 }}>
                  <img src={heroUrl} alt={activeRecipe.title} style={{ maxHeight: 220, objectFit: 'cover', borderRadius: 10 }} />
                  <div className="dp-row" style={{ gap: 6 }}>
                    <label className="dp-btn dp-btn-sm">
                      Replace Photo
                      <input
                        type="file"
                        accept="image/*"
                        hidden
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const stored = await storeBlob(f, f.name);
                          await updateRecord<RecipePayload>(activeRecipe.id, (c) => ({
                            ...c,
                            payload: { ...c.payload, heroBlobId: stored.hash },
                          }));
                          pushToast('Updated hero photo');
                          e.target.value = '';
                        }}
                      />
                    </label>
                    <button
                      type="button"
                      className="dp-btn dp-btn-sm"
                      onClick={() =>
                        void updateRecord<RecipePayload>(activeRecipe.id, (c) => ({
                          ...c,
                          payload: { ...c.payload, heroBlobId: undefined },
                        }))
                      }
                    >
                      Remove Photo
                    </button>
                  </div>
                </div>
              ) : (
                <label className="dp-btn dp-btn-sm" style={{ alignSelf: 'flex-start' }}>
                  + Add Hero Photo (stored in Blob store)
                  <input
                    type="file"
                    accept="image/*"
                    hidden
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const stored = await storeBlob(f, f.name);
                      await updateRecord<RecipePayload>(activeRecipe.id, (c) => ({
                        ...c,
                        payload: { ...c.payload, heroBlobId: stored.hash },
                      }));
                      pushToast('Saved hero photo');
                    }}
                  />
                </label>
              )}

              {/* Serving Scaler & Density Unit Converter */}
              <div className="dp-card dp-between" style={{ padding: 10, background: 'var(--dp-surface-2)' }}>
                <div className="dp-row" style={{ flexWrap: 'wrap' }}>
                  <strong>Servings:</strong>
                  {[0.5, 1, 2, 3].map((mult) => {
                    const s = Math.max(1, Math.round(activeRecipe.payload.servings * mult * 10) / 10);
                    return (
                      <button
                        key={mult}
                        type="button"
                        className={`dp-btn dp-btn-sm ${targetServings === s ? 'dp-btn-primary' : ''}`}
                        onClick={() => setTargetServings(s)}
                      >
                        {mult}× ({s})
                      </button>
                    );
                  })}
                  {/* Prompt 2.2: scaling follows each valid value as it is typed; it changes only this view, never the recipe. */}
                  <DecimalInput className="dp-field-compact dp-field-xs" label="Custom servings" hideLabel min={0.5} max={1000} commitOnChange
                    value={targetServings} onCommit={(next) => { if (next !== null) setTargetServings(next); }} />
                </div>
                <div className="dp-row dp-phone-chip-scroll" role="group" aria-label="Units">
                  {(['original', 'metric', 'us'] as const).map((um) => (
                    <button
                      key={um}
                      type="button"
                      className={`dp-btn dp-btn-sm ${unitMode === um ? 'dp-btn-primary' : ''}`}
                      onClick={() => setUnitMode(um)}
                    >
                      {um === 'original' ? 'Original' : um === 'metric' ? 'Metric (g/ml)' : 'US Cups'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Ingredients List */}
              <div className="dp-stack" style={{ gap: 6 }}>
                <div className="dp-section-title">Ingredients</div>
                {scaledIngredients.map((si) => (
                  <div key={si.ingredient.id} style={{ padding: '4px 0', borderBottom: '1px dotted var(--dp-border)' }}>
                    <div className="dp-between">
                      <span>
                        <strong>
                          {si.displayQty} {si.displayUnit}
                        </strong>{' '}
                        {si.ingredient.name}
                        {si.ingredient.prepText ? <span className="dp-muted">, {si.ingredient.prepText}</span> : null}
                      </span>
                      {si.densityUsedLabel && <span className="dp-pill">{si.densityUsedLabel}</span>}
                    </div>
                    {si.nonLinearNote && <div style={{ fontSize: '0.76rem', color: 'var(--dp-warn)' }}>⚠ {si.nonLinearNote}</div>}
                    {si.conversionWarning && <div style={{ fontSize: '0.76rem', color: 'var(--dp-warn)' }}>⚠ {si.conversionWarning}</div>}
                  </div>
                ))}
              </div>

              {/* Numbered Steps with inline tappable Timer Chips */}
              <div className="dp-stack" style={{ gap: 10 }}>
                <div className="dp-section-title">Method</div>
                {activeRecipe.payload.steps.map((st) => (
                  <div key={st.id} className="dp-row" style={{ alignItems: 'flex-start' }}>
                    <span className="dp-pill highlight">{st.order}</span>
                    <div style={{ flex: 1 }}>
                      <p style={{ margin: 0 }}>{st.text}</p>
                      {st.durationMin && (
                        <button
                          type="button"
                          className="dp-btn dp-btn-sm"
                          style={{ marginTop: 6 }}
                          onClick={() => void startCountdownTimer(`${activeRecipe.title} — Step ${st.order}`, st.durationMin! * 60, 'cooking', activeRecipe.id)}
                        >
                          <Timer size={13} /> Start {st.durationMin}m Timer
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <RelatedRecordsPanel record={activeRecipe} compact />
            </div>
          ) : (
            <div className="dp-empty">
              <strong>No recipes yet</strong>
              <button type="button" className="dp-btn dp-btn-primary" onClick={() => setClipperOpen(true)}>
                Import your first recipe
              </button>
            </div>
          )}
          </div>
        </div>
      )}

      {/* Smart Recipe Clipper Modal (URL via Docker proxy + 100% Offline Raw Text). Prompt 2.2: pasted text is never lost to Back. */}
      <ProtectedDialog open={clipperOpen} onClose={() => setClipperOpen(false)} title="Smart Recipe Clipper (URL or Offline Text)" wide
        dirty={Boolean(clipUrl.trim() || clipText.trim())} discardTitle="Discard this recipe text?"
        onDiscard={() => { setClipUrl(''); setClipText(''); }}>
        <div className="dp-stack">
          {isPhone && (
            <button type="button" className="dp-btn" style={{ alignSelf: 'flex-start' }}
              onClick={() => { setClipperOpen(false); openRecipeEditor({ id: null, title: '', cuisine: 'Home Cooking', difficulty: 'easy', servings: 4, prepMin: 10, cookMin: 20, dietaryText: '', ingredientsText: '', stepsText: '' }); }}>
              <Plus size={14} /> Start a blank recipe
            </button>
          )}
          <div className="dp-card dp-stack" style={{ padding: 12 }}>
            <strong><Globe size={14} /> Import from URL (via Docker CORS-Free Proxy)</strong>
            <div className="dp-row">
              <input aria-label="Recipe URL" type="url" inputMode="url" className="dp-input" style={{ flex: 1 }} placeholder="https://example.com/recipe..." value={clipUrl} onChange={(e) => setClipUrl(e.target.value)} />
              <button type="button" className="dp-btn dp-btn-primary" disabled={clippingBusy} onClick={guardAction('action-1', () => handleClipUrl())}>
                {clippingBusy ? 'Fetching…' : 'Clip URL'}
              </button>
            </div>
          </div>

          <div className="dp-card dp-stack" style={{ padding: 12 }}>
            <strong>Paste Raw Recipe Text (Works 100% Offline)</strong>
            <textarea
              aria-label="Raw recipe text"
              className="dp-textarea"
              style={{ minHeight: 170 }}
              placeholder={`Garlic Herb Pasta\nServes: 4\nPrep: 10m\nCook: 15m\n\nIngredients:\n2 cups all-purpose flour\n2 tbsp olive oil\n1 tsp table salt\n\nSteps:\n1. Boil pasta for 10 minutes until al dente.\n2. Toss with olive oil and herbs for 3 minutes.`}
              value={clipText}
              onChange={(e) => setClipText(e.target.value)}
            />
            <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="dp-btn dp-btn-primary" onClick={guardAction('action-2', () => handleClipRawText())}>
                Parse & Save Recipe Offline
              </button>
            </div>
          </div>
        </div>
      </ProtectedDialog>

      {/* Bundled Appendix B Cooking Density Reference Modal */}
      <ModalDialog open={densityDrawerOpen} onClose={() => setDensityDrawerOpen(false)} title="Bundled Cooking Density Reference (Appendix B)" wide>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.88rem' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid var(--dp-border)', textAlign: 'left' }}>
                <th style={{ padding: 8 }}>Ingredient</th>
                <th style={{ padding: 8 }}>Grams / US Cup</th>
                <th style={{ padding: 8 }}>Density</th>
                <th style={{ padding: 8 }}>Notes</th>
              </tr>
            </thead>
            <tbody>
              {COOKING_DENSITIES.map((d) => (
                <tr key={d.id} style={{ borderBottom: '1px solid var(--dp-border)' }}>
                  <td style={{ padding: 8 }}><strong>{d.ingredient}</strong></td>
                  <td style={{ padding: 8 }}>{d.gramsPerCup} g / cup</td>
                  <td style={{ padding: 8 }}>{d.densityGPerMl.toFixed(2)} g/ml</td>
                  <td style={{ padding: 8 }} className="dp-muted">{d.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ModalDialog>

      {/* Structured Create / Edit Recipe Modal. Prompt 2.2: unsaved changes are protected; Save stays in reach. */}
      <ProtectedDialog
        open={Boolean(editingRecipe)}
        onClose={() => setEditingRecipe(null)}
        title={editingRecipe?.id ? 'Edit Recipe' : 'Create New Recipe'}
        wide
        dirty={recipeEditorDirty}
        discardTitle={editingRecipe?.id ? 'Discard changes to this recipe?' : 'Discard this recipe?'}
        footer={(close) => <DialogActions formId="dp-recipe-edit-form" onCancel={close} saveLabel="Save Recipe" saveDisabled={!editingRecipe?.title.trim() || recipeEditorInvalid} />}
      >
        {editingRecipe && (
          <form
            id="dp-recipe-edit-form"
            className="dp-stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!editingRecipe.title.trim() || recipeEditorInvalid) return;
              const parsedIngredients = editingRecipe.ingredientsText
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .map(parseIngredientLine);
              const parsedSteps = editingRecipe.stepsText
                .split(/\r?\n/)
                .map((l) => l.trim())
                .filter(Boolean)
                .map((text, idx) => {
                  const minMatch = text.match(/(\d+)\s*(?:min|mins|minute|minutes)\b/i);
                  return { id: createId('stp'), order: idx + 1, text, durationMin: minMatch ? Number(minMatch[1]) : undefined };
                });
              const dietaryBadges = editingRecipe.dietaryText.split(',').map((s) => s.trim()).filter(Boolean);
              if (editingRecipe.id) {
                await updateRecord<RecipePayload>(editingRecipe.id, (c) => ({
                  ...c,
                  title: editingRecipe.title.trim(),
                  payload: {
                    ...c.payload,
                    cuisine: editingRecipe.cuisine.trim() || 'Home Cooking',
                    difficulty: editingRecipe.difficulty,
                    servings: Math.max(1, editingRecipe.servings),
                    prepMin: Math.max(0, editingRecipe.prepMin),
                    cookMin: Math.max(0, editingRecipe.cookMin),
                    dietaryBadges,
                    ingredients: parsedIngredients,
                    steps: parsedSteps,
                  },
                }));
                pushToast(`Saved changes to "${editingRecipe.title.trim()}"`, { canUndo: true });
              } else {
                const created = await createRecord<RecipePayload>('recipe', editingRecipe.title.trim(), {
                  cuisine: editingRecipe.cuisine.trim() || 'Home Cooking',
                  mealTypes: ['Dinner'],
                  dietaryBadges,
                  allergens: [],
                  servings: Math.max(1, editingRecipe.servings),
                  prepMin: Math.max(0, editingRecipe.prepMin),
                  cookMin: Math.max(0, editingRecipe.cookMin),
                  restMin: 0,
                  difficulty: editingRecipe.difficulty,
                  rating: 0,
                  madeCount: 0,
                  equipment: [],
                  ingredients: parsedIngredients,
                  steps: parsedSteps,
                });
                setSelectedId(created.id);
                setMobileRecipePane('detail');
                pushToast(`Created recipe "${created.title}"`, { canUndo: true });
              }
              setEditingRecipe(null);
            }}
          >
            <input aria-label="Recipe title" className="dp-input" required placeholder="Recipe title…" value={editingRecipe.title} onChange={(e) => setEditingRecipe({ ...editingRecipe, title: e.target.value })} />
            <div className="dp-row" style={{ flexWrap: 'wrap', gap: 8 }}>
              <input aria-label="Cuisine" className="dp-input" style={{ flex: 1, minWidth: 120 }} placeholder="Cuisine (Italian, Mexican…)" value={editingRecipe.cuisine} onChange={(e) => setEditingRecipe({ ...editingRecipe, cuisine: e.target.value })} />
              <select aria-label="Difficulty" className="dp-select" style={{ width: 'auto' }} value={editingRecipe.difficulty} onChange={(e) => setEditingRecipe({ ...editingRecipe, difficulty: e.target.value as 'easy' | 'medium' | 'hard' })}>
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
              <IntegerInput className="dp-field-inline dp-field-xs" label="Servings" min={1} max={1000} value={editingRecipe.servings}
                onCommit={(next) => { if (next !== null) setEditingRecipe(prev => (prev ? { ...prev, servings: next } : prev)); }} onValidityChange={markNum('servings')} />
              <IntegerInput className="dp-field-inline dp-field-xs" label="Prep" unit="min" min={0} max={10000} value={editingRecipe.prepMin}
                onCommit={(next) => { if (next !== null) setEditingRecipe(prev => (prev ? { ...prev, prepMin: next } : prev)); }} onValidityChange={markNum('prepMin')} />
              <IntegerInput className="dp-field-inline dp-field-xs" label="Cook" unit="min" min={0} max={10000} value={editingRecipe.cookMin}
                onCommit={(next) => { if (next !== null) setEditingRecipe(prev => (prev ? { ...prev, cookMin: next } : prev)); }} onValidityChange={markNum('cookMin')} />
            </div>
            <input aria-label="Dietary badges" className="dp-input" placeholder="Dietary badges (comma separated, e.g. Vegetarian, Gluten-Free)" value={editingRecipe.dietaryText} onChange={(e) => setEditingRecipe({ ...editingRecipe, dietaryText: e.target.value })} />
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted" style={{ fontSize: '0.82rem' }}>Ingredients (one per line, e.g. &ldquo;2 cups flour&rdquo; or &ldquo;1 lb chicken, diced&rdquo;)</span>
              <textarea className="dp-textarea" style={{ minHeight: 110 }} value={editingRecipe.ingredientsText} onChange={(e) => setEditingRecipe({ ...editingRecipe, ingredientsText: e.target.value })} />
            </label>
            <label className="dp-stack" style={{ gap: 4 }}>
              <span className="dp-muted" style={{ fontSize: '0.82rem' }}>Instructions / Steps (one per line — durations like &ldquo;15 minutes&rdquo; auto-create step timers!)</span>
              <textarea className="dp-textarea" style={{ minHeight: 110 }} value={editingRecipe.stepsText} onChange={(e) => setEditingRecipe({ ...editingRecipe, stepsText: e.target.value })} />
            </label>
          </form>
        )}
      </ProtectedDialog>

      {/* Hands-Free Cooking Mode Fullscreen Overlay (Section 11.03) */}
      {cookingSession && (
        <div className="dp-fullscreen-overlay dp-cooking-mode" role="dialog" aria-label="Hands-Free Cooking Mode">
          <div className="dp-between" style={{ maxWidth: 960, width: '100%', margin: '0 auto 18px' }}>
            <div>
              <h2>🍳 {cookingSession.title}</h2>
              <span className="dp-muted" style={{ fontSize: '0.9rem' }}>
                Screen Wake Lock active · Press Spacebar to advance step · Snapshot isolated from edits
              </span>
            </div>
            <div className="dp-row">
              <button
                type="button"
                className="dp-btn dp-btn-primary"
                onClick={() => setCookingSession((p) => (p ? { ...p, finishOpen: true } : null))}
              >
                Finish & Reconcile Pantry
              </button>
              <button type="button" className="dp-btn" onClick={() => setCookingSession(null)}>
                Exit
              </button>
            </div>
          </div>

          <div className="dp-grid-2" style={{ maxWidth: 960, width: '100%', margin: '0 auto' }}>
            {/* Mise-en-place Ingredient Check-Off */}
            <div className="dp-card dp-stack">
              <h3>Mise-en-Place</h3>
              {scaleAndConvertIngredients(
                cookingSession.snapshot,
                cookingSession.snapshot.servings * cookingSession.scaleFactor,
                unitMode
              ).map((si) => {
                const checked = cookingSession.checkedIngIds.has(si.ingredient.id);
                return (
                  <label key={si.ingredient.id} className="dp-row" style={{ cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      style={{ width: 20, height: 20 }}
                      checked={checked}
                      onChange={() =>
                        setCookingSession((prev) => {
                          if (!prev) return null;
                          const next = new Set(prev.checkedIngIds);
                          if (next.has(si.ingredient.id)) next.delete(si.ingredient.id);
                          else next.add(si.ingredient.id);
                          return { ...prev, checkedIngIds: next };
                        })
                      }
                    />
                    <span style={{ textDecoration: checked ? 'line-through' : undefined, opacity: checked ? 0.55 : 1 }}>
                      <strong>{si.displayQty} {si.displayUnit}</strong> {si.ingredient.name}
                    </span>
                  </label>
                );
              })}
            </div>

            {/* Active Step Focus */}
            <div className="dp-card dp-stack" style={{ justifyContent: 'space-between' }}>
              <div className="dp-stack">
                <div className="dp-between">
                  <span className="dp-pill highlight">
                    Step {cookingSession.stepIdx + 1} of {Math.max(1, cookingSession.snapshot.steps.length)}
                  </span>
                </div>
                <p style={{ fontSize: '1.45rem', margin: '8px 0' }}>
                  {cookingSession.snapshot.steps[cookingSession.stepIdx]?.text || 'Enjoy your meal!'}
                </p>
                {cookingSession.snapshot.steps[cookingSession.stepIdx]?.durationMin && (
                  <button
                    type="button"
                    className="dp-btn dp-btn-primary"
                    style={{ alignSelf: 'flex-start' }}
                    onClick={() => {
                      const st = cookingSession.snapshot.steps[cookingSession.stepIdx];
                      void startCountdownTimer(`${cookingSession.title} Step ${st.order}`, st.durationMin! * 60, 'cooking', cookingSession.recipeId);
                    }}
                  >
                    <Play size={16} /> Launch {cookingSession.snapshot.steps[cookingSession.stepIdx].durationMin}m Step Timer
                  </button>
                )}
              </div>

              <div className="dp-between">
                <button
                  type="button"
                  className="dp-btn"
                  disabled={cookingSession.stepIdx <= 0}
                  onClick={() => setCookingSession((p) => (p ? { ...p, stepIdx: p.stepIdx - 1 } : null))}
                >
                  ← Previous Step
                </button>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary"
                  onClick={() => {
                    if (cookingSession.stepIdx < cookingSession.snapshot.steps.length - 1) {
                      setCookingSession((p) => (p ? { ...p, stepIdx: p.stepIdx + 1 } : null));
                    } else {
                      setCookingSession((p) => (p ? { ...p, finishOpen: true } : null));
                    }
                  }}
                >
                  {cookingSession.stepIdx < cookingSession.snapshot.steps.length - 1 ? 'Next Step →' : 'Finish Cooking ✓'}
                </button>
              </div>
            </div>
          </div>

          <ModalDialog
            open={cookingSession.finishOpen}
            onClose={() => setCookingSession((p) => (p ? { ...p, finishOpen: false } : null))}
            title="Finish Flow — Deduct Pantry & Log Leftovers"
          >
            <div className="dp-stack" style={{ fontSize: '0.95rem' }}>
              <label className="dp-row">
                <input type="checkbox" checked={deductPantry} onChange={(e) => setDeductPantry(e.target.checked)} />
                <span>Deduct scaled ingredients from oldest unexpired Pantry Lots (FIFO)</span>
              </label>
              <div className="dp-grid-3">
                <IntegerInput label="Leftover Portions" min={0} max={24} value={leftoverPortions}
                  onCommit={(next) => { if (next !== null) setLeftoverPortions(next); }} onValidityChange={markNum('leftoverPortions')} />
                <label className="dp-stack" style={{ gap: 4 }}>
                  <span className="dp-muted">Storage Zone</span>
                  <select className="dp-select" value={leftoverZone} onChange={(e) => setLeftoverZone(e.target.value as 'Fridge' | 'Freezer')}>
                    <option value="Fridge">Fridge</option>
                    <option value="Freezer">Freezer</option>
                  </select>
                </label>
                <IntegerInput label="Eat-By Guidance" unit="days" min={1} max={180} value={eatByDays}
                  onCommit={(next) => { if (next !== null) setEatByDays(next); }} onValidityChange={markNum('eatByDays')} />
              </div>
              <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
                <button
                  type="button"
                  className="dp-btn dp-btn-primary"
                  disabled={finishInvalid}
                  onClick={guardAction('action-3', async () => {
                    if (finishInvalid) return;
                    const res = await finishCookingSession(cookingSession.recipeId, {
                      scaleFactor: cookingSession.scaleFactor,
                      deductPantry,
                      leftoverPortions,
                      leftoverZone,
                      eatByDays,
                      todayIso: logicalToday,
                    });
                    setCookingSession(null);
                    pushToast(
                      `Cooked! Deducted ${res.deductedLots} pantry lot(s)${res.createdLeftoverId ? ` & logged ${leftoverPortions} leftover portions.` : '.'}`,
                      { canUndo: true }
                    );
                  })}
                >
                  Confirm Finish (1-Click Undoable)
                </button>
              </div>
            </div>
          </ModalDialog>
        </div>
      )}
    </div>
  );
};
