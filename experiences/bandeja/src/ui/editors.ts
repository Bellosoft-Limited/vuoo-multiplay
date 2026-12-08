// `editors` entrypoint (SDK configuration field editors, ADR-0017; GDD §6, §9): the editors of the room-creation form,
// by the name the configuration schema gives in `x-vuoo-editor`. Loaded by the web app through a dynamic import.
import type { ConfigEditorModule } from '@vuoo/experience-sdk/client';

import { PANEL_EDITOR } from '../contracts.js';
import { mountPanelEditor } from './panel-editor.js';

export const editors: ConfigEditorModule['editors'] = {
  [PANEL_EDITOR]: (element, context) => mountPanelEditor(element, context),
};

export { catalogs } from '../catalogs.js';
