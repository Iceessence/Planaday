import { useApp } from '../../core/AppContext';
import { resolveRecordJumpDate } from '../../core/searchIndex';
import type { LifeRecord, NavView, RecordType } from '../../core/types';

export function recordTypeToView(type: RecordType): NavView {
  switch (type) {
    case 'event':
    case 'timeblock':
      return 'calendar';
    case 'task':
      return 'tasks';
    case 'chore':
    case 'room':
      return 'chores';
    case 'note':
    case 'notebook':
      return 'notes';
    case 'thought':
    case 'triage_item':
      return 'thoughts';
    case 'diary':
      return 'diary';
    case 'life_event':
      return 'events';
    case 'countdown':
      return 'countdown';
    case 'recipe':
      return 'recipes';
    case 'pantry_lot':
    case 'pantry_zone':
      return 'pantry';
    case 'meal_plan':
      return 'meals';
    case 'grocery_item':
    case 'shopping_session':
      return 'shopping';
    case 'receipt':
    case 'product_catalog':
    case 'product_alias':
      return 'receipts';
    case 'goal':
      return 'goals';
    case 'habit': case 'routine': return 'habits';
    case 'alarm': return 'alarms';
    case 'timer': case 'interval_preset': return 'timers';
    case 'medication': case 'workout': case 'wellness_log': return 'health';
    case 'food_log': return 'meals';
    case 'media_item': case 'hobby_project': return 'media';
    case 'music_artwork_override':
    case 'music_library':
    case 'music_artist_credit':
    case 'music_listen':
    case 'music_rating':
      return 'music';
    case 'review_card': return 'learning';
    case 'household_member': return 'household';
    case 'custom_space': return 'spaces';
    case 'automation_rule': return 'automations';
    case 'planner_book': case 'planner_page': return 'digital_planner';
    case 'period_reflection': return 'planner';
    case 'quick_capture': return 'quick_glance';
    case 'person':
    case 'gift':
      return 'people';
    case 'home_asset':
    case 'vehicle':
    case 'pet_plant':
    case 'storage_item':
      return 'home_assets';
    case 'bill':
    case 'budget_envelope':
    case 'expense':
    case 'warranty':
    case 'wishlist_item':
      return 'finance';
    case 'trip':
    case 'party':
    case 'packing_template':
      return 'travel';
    case 'calc_saved':
      return 'calculator';
    case 'spreadsheet':
      return 'spreadsheets';
    case 'presentation':
      return 'presentations';
    case 'project':
    case 'custom_schema':
    case 'custom_entity':
      return 'projects';
    case 'game_project':
    case 'game_entity':
      return 'game_dev';
    case 'book_project':
    case 'book_chapter':
    case 'book_entity':
      return 'book_writing';
    case 'kanban_board':
    case 'kanban_card':
      return 'kanban';
    case 'whiteboard':
      return 'whiteboard';
    case 'code_project':
    case 'code_snippet':
      return 'code_studio';
    case 'photo_asset':
      return 'photo_studio';
    case 'pdf_doc':
      return 'pdf_studio';
    case 'scanned_doc':
      return 'scanner';
    case 'file_folder':
      return 'files';
    case 'lab_sample':
    case 'lab_subcontract':
    case 'lab_inventory':
    case 'lab_order':
    case 'lab_budget':
    case 'lab_price_entry':
    case 'lab_price_template':
    case 'lab_research':
    case 'lab_email_draft':
    case 'lab_task':
    case 'lab_meeting':
    case 'lab_calibration':
    case 'lab_wet_nir':
    case 'lab_work_hour':
    case 'lab_qms_item':
      return 'lab';
    case 'decor_item':
    case 'custom_sticker':
      return 'digital_planner';
    case 'spread_template':
    case 'saved_view':
    case 'context_mode':
      return 'rituals';
  }
}

export function useOpenRecord() {
  const {
    setActiveView, setActiveDate, setSelectedNoteId, setRecordToOpen, setSelectedProjectId,
    openEventInCalendar, openPdfInStudio, openReceiptScanner, openPeriodSpread,
  } = useApp();

  return (record: LifeRecord) => {
    const { type, id } = record;
    setRecordToOpen({ type, id });
    const date = resolveRecordJumpDate(record);
    if (record.type === 'event') {
      openEventInCalendar(record.id, date ?? undefined);
      return;
    }
    if (record.type === 'pdf_doc') {
      openPdfInStudio(record.id);
      return;
    }
    if (record.type === 'receipt') {
      openReceiptScanner({ tab: 'library', receiptId: record.id });
      return;
    }
    if (record.type === 'product_catalog' || record.type === 'product_alias') {
      openReceiptScanner({ tab: 'catalog' });
      return;
    }
    if (record.type === 'period_reflection') {
      const pk = String((record.payload as { periodKey?: string } | undefined)?.periodKey ?? '');
      if (pk.startsWith('week:')) openPeriodSpread('week', pk.slice(5));
      else if (pk.startsWith('month:')) openPeriodSpread('month', `${pk.slice(6)}-01`);
      else if (pk.startsWith('year:')) openPeriodSpread('year', `${pk.slice(5)}-01-01`);
      else setActiveView('planner');
      return;
    }
    if (record.type === 'note') setSelectedNoteId(record.id);
    if (record.type === 'project') setSelectedProjectId(record.id);
    if (date && (record.type === 'diary' || record.type === 'timeblock' || record.type === 'meal_plan')) {
      setActiveDate(date);
    }
    setActiveView(recordTypeToView(record.type));
  };
}
