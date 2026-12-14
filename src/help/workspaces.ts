import type { Article } from './library';

export const workspaces: readonly Article[] = [
  {
    id:'workbook', title:'Build and check a workbook', category:'Modules', offline:true, destination:'action.spreadsheets.create',
    aliases:['Excel','spreadsheet','formula','CSV','TSV','snapshot'],
    body:[
      'In Spreadsheets, start with Blank Workbook or choose a template such as Personal Budget. To use delimited data, choose Import CSV/TSV and check the headings and column alignment.',
      'Select a cell and commit its value before moving to the next. Escape cancels an uncommitted edit. For a quick check, enter 2 in A1 and 3 in A2, then enter =SUM(A1:A2) in A3. The result should be 5.',
      'Use Snapshot before a large edit or pulling data from another module. To recover earlier work, compare the listed snapshots and restore the intended one. Check all affected sheets.',
      'Check the exported file in the receiving application. CSV does not carry a whole multi-sheet workbook. Do not assume every Excel function or formatting choice will transfer.',
    ], related:['article.calculations','article.lab','article.backup'],
  },
  {
    id:'whiteboard', title:'Arrange and connect ideas on a board', category:'Modules', offline:true, destination:'action.whiteboard.create',
    aliases:['canvas','diagram','sticky notes','pan','SVG'],
    body:[
      'In Whiteboard Canvas, choose New Board. Add a Sticky and edit its text. Use Move to rearrange an object and Pan to change which part of the canvas you see.',
      'Add another idea and use Connect Nodes to show the relationship. Pen and Marker are for freehand marks. Check the active tool before dragging.',
      'Use Save View to remember a useful position. If the work seems missing, check the selected board and view before deleting anything. Review the SVG or PDF export for clipped content.',
    ], related:['article.deck','article.projects'],
  },
  {
    id:'pdf', title:'Edit a PDF while keeping the original', category:'Modules', offline:true, destination:'module.pdf_studio',
    aliases:['PDF Studio','form fields','merge PDF','split pages','missing fonts','redaction'],
    body:[
      'Keep a separate copy of the original. In PDF Reader & Editor, choose Open / Import PDF, select the file and check the page count and rendering before editing.',
      'Check the selected page before rotating, duplicating or deleting it. Review page order after a merge or split. For a supported form, use Save Form Fields to PDF before exporting.',
      'Choose Export .PDF and reopen the output in the receiving reader. Compare fonts, images and filled fields. Use Restore Version if you need an earlier saved revision.',
      'A blank or incomplete preview can mean the file is unsupported or too demanding for the device. Keep the original and try a smaller copy. A visible mark over text alone does not establish that the underlying content was removed.',
    ], related:['article.files','article.scan'],
  },
  {
    id:'scan', title:'Check a scan before filing the text', category:'Modules', offline:true, destination:'action.scanner.scan',
    aliases:['document scanner','OCR','handwriting','camera permission','transcription'],
    body:[
      'In Note Scanner & OCR, import photos or use the camera. Check that each page is upright, in order and fully inside the crop. If camera access is denied, import an existing image instead.',
      'Choose the OCR language and engine. On-device recognition needs the local language resources. Manual transcription works without a recognition service. A self-hosted engine needs a reachable configured service and sends the document for processing.',
      'Compare the editable text with the image, especially decimals, names and dates. Correct mistakes before using Save as Note, Save as Task or another destination. Open the resulting record and verify it.',
    ], platforms:{web:'Camera availability depends on browser permission and the page being allowed to capture images.',android:'Grant camera access only if you intend to take a new photo.'},
    related:['article.photos','article.notes','article.receipts'],
  },
  {
    id:'photos', title:'Save an edited photo without losing the source', category:'Modules', offline:true, destination:'module.photo_studio',
    aliases:['camera','photo studio','favorite','image editor'],
    body:[
      'In Camera & Photos, use Import Photos or Take Photo. If capture is unavailable, review camera permission or choose a file. Select the intended image in the library.',
      'Check the preview as you edit. Use Reset Edits to discard the adjustments or Save Edited Copy to keep a separate result. Check the copy before attaching it to a note.',
      'If a picture seems missing, clear the album or favorites filter and check the previous and next pages.',
    ], related:['article.scan','article.notes','article.files'],
  },
  {
    id:'files', title:'Find a document after moving a folder', category:'Modules', offline:true, destination:'action.files.open',
    aliases:['universal file hub','attachment','missing file','all folders'],
    body:[
      'Open Universal Files and choose All Folders. Check search terms and browse the result pages. Select the document and use Open to check the file itself.',
      'Use the folder selector to organize the document. Choose No Folder to remove that association. Moving a folder to Trash keeps the documents in All Folders.',
      'If a record appears but the file will not open, make sure its contents are available on this device. A listing alone does not prove that an attachment finished transferring.',
    ], related:['article.pdf','article.recover-item','article.sync'],
  },
  {
    id:'calculations', title:'Check a calculation and reuse the result', category:'Modules', offline:true, destination:'action.calculator.open',
    aliases:['graph','unit converter','currency','laboratory math','scientific constants'],
    body:[
      'In Calculator & Graph, enter a simple expression on the keypad. Check the operators and units. Use To Note to keep a result with context, or Save Calculation & History to retain the calculation.',
      'For Unit Converter, choose the category and both units before entering the quantity. Check the direction of the conversion and any custom factor.',
      'In Currency Converter, check the source and age of the rate. A cached or manual rate can be different from a current quote. Test laboratory formulas with known examples before relying on them. The app does not certify an analytical method.',
    ], related:['article.workbook','article.lab','article.notes'],
  },
  {
    id:'lab', title:'Track a sample, its supplies and review status', category:'Modules', offline:true, destination:'action.lab.open',
    aliases:['lab management','quality control','calibration','budget','purchase order','client pricing'],
    body:[
      'In Lab Management, use Add Sample to record a sample and its priority. Find the same entry again before updating its status. Use Track Shipment for work sent out and check receipt of the report separately.',
      'For supplies, use Add Stock for inventory and Log Order for a purchase. Compare the order and selected budget period before saving a budget. An order and a delivery represent different events.',
      'Review the calibration and quality-control records for the intended equipment and date. A recorded status, calculation or comparison does not establish scientific validity or approval.',
      'Check the selected records before exporting a CSV or generating a client sheet. Keep private notes and other clients’ records out of shared copies.',
    ], related:['article.calculations','article.workbook','article.backup'],
  },
  {
    id:'deck', title:'Prepare a deck and check the presentation', category:'Modules', offline:true, destination:'action.presentations.create',
    aliases:['presentation creator','slides','speaker notes','presenter','HTML deck'],
    body:[
      'Open Presentations and choose New Deck. Select a slide and add Text, an Image or a Table. Use the inspector to check the selected element and its placement.',
      'Write speaker notes and use Present to rehearse. Check transitions and the order of slides. Use Exit to return to editing.',
      'For sharing, inspect the HTML Deck or Print / PDF result separately. Check page breaks and images on the receiving device. Printed pages cannot show a transition.',
    ], related:['article.whiteboard','article.pdf'],
  },
  {
    id:'code', title:'Edit a code project and run its tests', category:'Modules', offline:true, destination:'action.code_studio.create',
    aliases:['code studio','sandbox','HTML preview','replace all'],
    body:[
      'Open Code Sandbox and choose New Project. Select the intended file before editing. Save a copy with Download before using Replace All across important text.',
      'Use Add Test to describe an expected result. Run the tests and check individual failures before saving a change. For HTML, compare the preview with the saved text.',
      'Use only code you trust. The preview has restrictions and cannot establish compatibility with a separate server or production runtime.',
    ], related:['article.projects','article.files'],
  },
  {
    id:'creative', title:'Organize a book or a game design', category:'Modules', offline:true, destination:'module.book_writing',
    aliases:['manuscript','story','characters','plot','game design document','game dev','entity'],
    body:[
      'In Book Studio choose New Book, then work in Manuscript. Select the intended chapter before editing. Keep character notes in Characters and story changes in Plot Arcs & Twists.',
      'Check Worldbuilding for background details before revising chapters. Review the PDF output separately from the manuscript.',
      'For game design, open Game Dev Studio and choose New Game. Select the section for the item you want to record, then add its name and details. Check the selected game and section if an entry seems missing.',
    ], related:['module.game_dev','action.book_writing.createChapter','article.projects'],
  },
  {
    id:'board', title:'Organize work in columns', category:'Modules', offline:true, destination:'action.kanban.createCard',
    aliases:['kanban','board','task column','card','backlog'],
    body:[
      'In Kanban Boards, check whether you are looking at live planning records or a separate board. For a new board choose New Board and add columns for the stages of work.',
      'Use Add Card in the intended board. Check the column after moving a card. Switch between Board, List and Table to review the same work from different angles.',
      'Changes to live task data can affect Tasks as well. Check the task status there before moving it again. Clear filters if a card is missing.',
    ], related:['article.tasks','article.projects'],
  },
  {
    id:'money', title:'Check spending and recurring bills', category:'Modules', offline:true, destination:'module.finance',
    aliases:['finance','expenses','budget','envelope','subscriptions','wishlist','currency'],
    body:[
      'In Finance & Bills, check the currency, date and amount when recording an expense. Verify it against the intended envelope. If a purchase came from a receipt, check for an existing expense before adding another.',
      'In Recurring Bills & Subscriptions, enter a bill, select the correct period and use Add. Choose Paid only after checking the payment separately. Paid advances the next due date and logs the payment as an expense, so do not also add that expense by hand.',
      'Review Envelope Budgets before changing a limit. Check the date range and currency if a total looks wrong. A wishlist item is separate from a completed purchase.',
    ], related:['setting.finance.currency','article.receipts','article.groceries', 'action.finance.createExpense'],
  },
  {
    id:'receipts', title:'Review a receipt before recording purchases', category:'Modules', offline:true, destination:'action.receipts.create',
    aliases:['receipt scanner','spending','catalog','duplicate import','long receipt'],
    body:[
      'In Receipts & Catalog, start Scan Receipt. Take a photo, upload images or import a PDF receipt. For a long receipt, check the order and overlap of additional photos.',
      'Inspect the crop and enhancement preview. Correct the recognized text and use Re-Parse Edited Text. Check quantities, totals and currency against the original.',
      'If a prior import is detected, inspect it before proceeding. Review selected lines before reconciling with Groceries. Keep the original until the resulting records agree.',
    ], related:['article.scan','article.money','article.groceries'],
  },
  {
    id:'sharing', title:'Check sharing and invitations', category:'Workspaces and families', offline:false, destination:'module.shared',
    aliases:['family hub','invite','make private','revoke access','shared family'],
    body:[
      'Open Shared Family with the intended account. Review which items are already shared. Before using Share Now, confirm the item and audience.',
      'Only create an invitation for an intended recipient. Treat an invitation code as private. If access should end, review the available Revoke Access or Make Private action and check the result after syncing.',
      'A family profile and an authenticated account serve different purposes. A visible Shared Family link does not confer permission to manage other accounts.',
    ], related:['article.profiles','article.sync', 'action.shared.open'],
  },
  {
    id:'home-assistant', title:'Check a Home Assistant connection safely', category:'Connections', offline:false, destination:'module.smart_home',
    aliases:['smart home','home assistant green','dashboard','entities','device unavailable','stale state'],
    body:[
      'Open Smart Home and review Configure connection. Use only the intended Home Assistant address. Keep access tokens private. Use Test connection to check reachability before relying on displayed state.',
      'If the link is missing, check Enabled modules and sidebar links. In Simple, check the Smart Home option. On Android, review local network access when using a local connection.',
      'If a state looks stale, check connectivity and refresh the connection. A successful connection test alone does not prove that live events are arriving. Do not activate a device or scene just to test the link.',
    ], related:['setting.smart_home.connection','article.hidden','center.connections', 'action.smart_home.open'],
  },
  {
    id:'assistant', title:'Review an AI provider before sending a question', category:'Privacy and security', offline:false, destination:'module.ai_assistant',
    aliases:['AI assistant','BYOK','Ollama','local provider','private prompt'],
    body:[
      'Open AI Assistant → Provider & Privacy. Check the provider and where requests will go. A local service must be running and reachable. An external provider may require an account and a key.',
      'Review Enable Optional AI Assistant. If you choose to enable it, return to Workspace and try a short, non-sensitive question. Check the answer independently.',
      'In Simple, the assistant must be enabled and Local / BYOK AI Assistant must be turned on under Presentation modes. Use Advanced to review provider settings if the link is missing.',
    ], related:['setting.ai_assistant.connection','article.hidden', 'action.ai_assistant.ask'],
  },
  {
    id:'automation-check', title:'Review a rule before it runs', category:'Modules', offline:true, destination:'action.automations.open',
    aliases:['dry run','automation template','when if then','rule history'],
    body:[
      'Open Automations. Read the trigger, conditions and actions of a template before installing it. For a new rule, decide what starts it, which conditions must hold and what should happen.',
      'Before using Save Automation, check the enabled state and where the rule will run. Review Dry Run output for a saved rule. A skipped result may mean the test context did not satisfy a condition.',
      'Compare the result with rule history. A preview cannot prove background delivery. Server execution and connected actions depend on the configured service.',
    ], related:['article.rules','article.home-assistant'],
  },
];
