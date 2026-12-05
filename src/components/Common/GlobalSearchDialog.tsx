import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { ModalDialog } from './ModalDialog';
import { useApp } from '../../core/AppContext';
import { browseSearchRecords, InvertedSearchIndex } from '../../core/searchIndex';
import type { SearchHit } from '../../core/search';
import type { LifeRecord, RecordType } from '../../core/types';
import { useOpenRecord } from './recordNavigation';

const PAGE_SIZE = 20;
const EMPTY_RESULTS = { hits: [], total: 0, page: 1, pageCount: 1 };

function typeLabel(type: RecordType) {
  if (type === 'pdf_doc') return 'PDF';
  return type.replace(/_/g, ' ').replace(/\b\w/g, char => char.toUpperCase());
}

export const GlobalSearchDialog: React.FC = () => {
  const {
    searchOpen,
    setSearchOpen,
    setActiveView,
    records,
    settings,
  } = useApp();
  const openRecord = useOpenRecord();
  const resultsId = useId();
  const searchInput = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [tagFilter, setTagFilter] = useState('');
  const [page, setPage] = useState(1);
  const [cursor, setCursor] = useState(0);
  const [composing, setComposing] = useState(false);
  const indexRef = useRef<{ index: InvertedSearchIndex; records: LifeRecord[] } | null>(null);

  // Hide records belonging to toggled-off modules from search filters (Section 02.04)
  const hiddenTypes = useMemo<RecordType[]>(() => {
    const h: RecordType[] = [];
    const em = settings.enabledModules;
    if (!em.goals) h.push('goal');
    if (!em.habits) h.push('habit', 'routine');
    if (!em.tasks) h.push('task');
    if (!em.chores) h.push('chore', 'room');
    if (!em.notes) h.push('note', 'notebook');
    if (!em.thoughts) h.push('thought', 'triage_item');
    if (!em.diary) h.push('diary');
    if (!em.calendar) h.push('event', 'timeblock');
    if (!em.events) h.push('life_event', 'countdown');
    if (!em.time) h.push('alarm', 'timer', 'interval_preset');
    if (!em.kitchen) h.push('recipe', 'pantry_lot', 'pantry_zone', 'meal_plan', 'grocery_item', 'food_log', 'receipt', 'product_catalog', 'product_alias', 'shopping_session');
    if (!em.household) h.push('household_member');
    if (!em.calculator) h.push('calc_saved');
    if (!em.spreadsheets) h.push('spreadsheet');
    if (!em.presentations) h.push('presentation');
    if (!em.projects) h.push('project', 'custom_schema', 'custom_entity');
    if (!em.game_dev) h.push('game_project', 'game_entity');
    if (!em.book_writing) h.push('book_project', 'book_chapter', 'book_entity');
    if (!em.kanban) h.push('kanban_board', 'kanban_card');
    if (!em.whiteboard) h.push('whiteboard');
    if (!em.code_studio) h.push('code_project', 'code_snippet');
    if (!em.photo_studio) h.push('photo_asset');
    if (!em.files) h.push('file_folder');
    if (!em.scanner) h.push('scanned_doc');
    if (!em.pdf_studio) h.push('pdf_doc');
    if (!em.lab) h.push('lab_sample', 'lab_subcontract', 'lab_inventory', 'lab_order', 'lab_budget', 'lab_price_entry', 'lab_price_template', 'lab_research', 'lab_email_draft', 'lab_task', 'lab_meeting', 'lab_calibration', 'lab_wet_nir', 'lab_work_hour', 'lab_qms_item');
    if (!em.finance) h.push('bill', 'budget_envelope', 'expense', 'warranty', 'wishlist_item');
    if (!em.health) h.push('medication', 'workout', 'wellness_log');
    if (!em.travel) h.push('trip', 'packing_template', 'party');
    if (!em.people) h.push('person', 'gift');
    if (!em.home_assets) h.push('home_asset', 'vehicle', 'pet_plant', 'storage_item');
    if (!em.media) h.push('media_item', 'hobby_project');
    if (!em.learning) h.push('review_card');
    if (!em.digital_planner) h.push('planner_book', 'planner_page');
    return h;
  }, [settings.enabledModules]);

  const types = useMemo(() => {
    if (!searchOpen) return [];
    const hidden = new Set(hiddenTypes);
    const visibleTypes = new Set<RecordType>();
    for (const record of records) {
      if (!record.deletedAt && !hidden.has(record.type)) visibleTypes.add(record.type);
    }
    return [...visibleTypes].sort((a, b) => typeLabel(a).localeCompare(typeLabel(b)));
  }, [searchOpen, records, hiddenTypes]);
  const currentType = types.includes(typeFilter as RecordType) ? typeFilter as RecordType : null;
  const filter = useMemo(() => ({
    types: currentType ? [currentType] : undefined,
    tag: tagFilter.trim().replace(/^#/, '') || undefined,
    hiddenTypes,
  }), [currentType, tagFilter, hiddenTypes]);
  const term = query.trim();
  const request = useMemo(() => ({ records, term, filter, page }), [records, term, filter, page]);
  const [response, setResponse] = useState<{
    request: typeof request;
    result: ReturnType<InvertedSearchIndex['search']>;
  } | null>(null);

  useEffect(() => {
    if (!searchOpen) {
      setQuery('');
      setTagFilter('');
      setTypeFilter('all');
      setPage(1);
      setCursor(0);
    }
  }, [searchOpen]);

  useEffect(() => {
    indexRef.current = null;
    setResponse(null);
  }, [settings.activeWorkspaceId, settings.activeProfileId]);

  useEffect(() => {
    if (!searchOpen || !request.term || composing) return;
    const timer = window.setTimeout(() => {
      let cache = indexRef.current;
      if (!cache) {
        cache = { index: new InvertedSearchIndex(), records: [] };
        indexRef.current = cache;
      }
      if (cache.records !== request.records) {
        cache.index.syncFromArray(request.records);
        cache.records = request.records;
      }
      setResponse({ request, result: cache.index.search(request.term, request.filter, request.page, PAGE_SIZE) });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [searchOpen, request, composing]);

  const browsing = useMemo(() => searchOpen && !term
    ? browseSearchRecords(records, filter, page, PAGE_SIZE)
    : EMPTY_RESULTS, [searchOpen, term, records, filter, page]);
  const pending = Boolean(term) && (composing || response?.request !== request);
  const result = term ? (!pending && response ? response.result : EMPTY_RESULTS) : browsing;
  const sameSearch = response?.request.records === records && response.request.term === term && response.request.filter === filter;
  const pageCount = pending && sameSearch ? response.result.pageCount : result.pageCount;
  const displayedPage = pending && sameSearch ? Math.min(page, pageCount) : result.page;
  const active = Math.min(cursor, result.hits.length - 1);
  const selected = result.hits[active];
  const optionId = (index: number) => `${resultsId}-${index}`;
  const changePage = (next: number) => { setPage(next); setCursor(0); };
  const clear = () => {
    setQuery('');
    setTagFilter('');
    setTypeFilter('all');
    changePage(1);
  };
  const choose = (hit: SearchHit) => {
    openRecord(hit.record);
    setSearchOpen(false);
  };
  const moduleQuery = term.toLowerCase();
  const showSmartHome = moduleQuery === 'ha' || (moduleQuery.length > 1 && moduleQuery.split(/\s+/).every(word =>
    ['smart', 'home', 'assistant', 'homeassistant'].some(name => name.startsWith(word))));
  useEffect(() => {
    if (searchOpen && typeFilter !== 'all' && !currentType) {
      setTypeFilter('all');
      setPage(1);
      setCursor(0);
    }
  }, [searchOpen, currentType, typeFilter]);
  return (
    <ModalDialog open={searchOpen} onClose={() => { setComposing(false); setSearchOpen(false); }}
      title="Search Planaday" wide initialFocusRef={searchInput}>
      <div className="dp-record-search">
        <div className="dp-record-search-field">
          <Search aria-hidden="true" size={18} />
          <input
            ref={searchInput}
            aria-label="Search all records"
            className="dp-input"
            placeholder="Find tasks, notes, projects, and more…"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={!pending && result.hits.length > 0}
            aria-controls={resultsId}
            aria-activedescendant={!pending && selected ? optionId(active) : undefined}
            value={query}
            onCompositionStart={() => setComposing(true)}
            onCompositionEnd={() => setComposing(false)}
            onChange={(event) => {
              setQuery(event.target.value);
              changePage(1);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229 || composing || pending || !selected) return;
              if (event.key === 'Enter') {
                event.preventDefault();
                choose(selected);
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                const length = result.hits.length;
                const next = (active + length + (event.key === 'ArrowDown' ? 1 : -1)) % length;
                setCursor(next);
                document.getElementById(optionId(next))?.scrollIntoView({ block: 'nearest' });
              }
            }}
          />
        </div>
        {showSmartHome && (
          <button type="button" className="dp-btn" onClick={() => { setActiveView('smart_home'); setSearchOpen(false); }}>
            Open Smart Home (Home Assistant)
          </button>
        )}
        <div className="dp-record-search-filters">
          <select
            aria-label="Filter by record type"
            className="dp-select"
            value={currentType ?? 'all'}
            onChange={(event) => {
              setTypeFilter(event.target.value);
              changePage(1);
            }}
          >
            <option value="all">All record types</option>
            {types.map((type) => <option key={type} value={type}>{typeLabel(type)}</option>)}
          </select>
          <input
            className="dp-input"
            aria-label="Filter by tag"
            placeholder="Filter by #tag"
            value={tagFilter}
            onChange={(event) => {
              setTagFilter(event.target.value);
              changePage(1);
            }}
          />
          {(query || tagFilter || currentType) && <button type="button" className="dp-btn dp-btn-sm"
            aria-label="Clear search and filters" onClick={clear}>Clear all</button>}
        </div>

        <div className="dp-record-search-status">
          <span className="dp-muted" role="status">
            {pending ? 'Searching…' : !term && !filter.tag && !currentType
              ? `Recently updated · ${result.total.toLocaleString()} records`
              : `${result.total.toLocaleString()} ${result.total === 1 ? 'result' : 'results'}`}
          </span>
          {pageCount > 1 && <div className="dp-row">
            <button type="button" className="dp-btn dp-btn-sm" aria-label="Previous results page"
              aria-disabled={pending || displayedPage <= 1} onClick={() => {
                if (!pending && displayedPage > 1) changePage(displayedPage - 1);
              }}>Previous</button>
            <span>{displayedPage} / {pageCount}</span>
            <button type="button" className="dp-btn dp-btn-sm" aria-label="Next results page"
              aria-disabled={pending || displayedPage >= pageCount} onClick={() => {
                if (!pending && displayedPage < pageCount) changePage(displayedPage + 1);
              }}>Next</button>
          </div>}
        </div>

        {!pending && result.hits.length === 0 && (
          <div className="dp-empty">
            <p className="dp-muted">{term || currentType || filter.tag ? 'No matching records. Try a different search or filter.' : 'No searchable records in this workspace yet.'}</p>
          </div>
        )}
        <div id={resultsId} role="listbox" aria-label="Search results" aria-busy={pending} className="dp-record-search-results">
          {result.hits.map((hit, index) => {
            const snippet = hit.snippet.startsWith(hit.record.title)
              ? hit.snippet.slice(hit.record.title.length).trim() : hit.snippet;
            return (
              <div key={hit.record.id} id={optionId(index)} role="option" aria-selected={index === active}
                className="dp-record-search-result" onClick={() => choose(hit)}>
                <div className="dp-record-search-result-title">
                  <strong>{hit.record.title || 'Untitled record'}</strong>
                  <span className="dp-pill">{typeLabel(hit.record.type)}</span>
                </div>
                {(snippet || hit.jumpDate) && <div className="dp-record-search-result-detail dp-muted">
                  {hit.jumpDate && <time dateTime={hit.jumpDate}>{hit.jumpDate}</time>}
                  {snippet && <span>{snippet}</span>}
                </div>}
              </div>
            );
          })}
        </div>
        {selected && <span className="dp-record-search-keyboard dp-muted">↑ ↓ Select a result · Enter to open</span>}
      </div>
    </ModalDialog>
  );
};
