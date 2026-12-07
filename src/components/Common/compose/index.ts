// Prompt 2.4.1 (Checkpoint B): the composition primitives. Each arranges one kind of work for the module's own
// presentation and holds no feature logic. The arrangements are defined in src/core/layout/designContract.ts and
// explained in docs/development-program/DESIGN_SYSTEM.md.
export { MasterDetail, type MasterDetailProps } from './MasterDetail';
export { Agenda, type AgendaGroup, type AgendaItem, type AgendaProps } from './Agenda';
export { Dashboard, essentialFirst, type DashboardCard, type DashboardProps } from './Dashboard';
export { FullScreenEditor, type FullScreenEditorProps } from './FullScreenEditor';
export { CanvasFrame, type CanvasFrameProps } from './CanvasFrame';
export { HierarchyNav, pathTo, visibleRows, type HierarchyNode, type HierarchyNavProps } from './HierarchyNav';
export { useComposition, NarrowNote } from './useComposition';
