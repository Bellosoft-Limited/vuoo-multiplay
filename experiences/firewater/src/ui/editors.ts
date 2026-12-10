// `editors` entrypoint (SDK configuration field editors, ADR-0017, ADR-0021; GDD §7, §9): the editors of the
// room-creation form, by the name the configuration schema gives in `x-vuoo-editor`. Loaded by the web app through a
// dynamic import.
import type { ConfigEditorModule } from '@vuoo/experience-sdk/client';

import { mountLevelsEditor } from './level-editor.js';
import { mountStartLevelEditor } from './start-level-editor.js';

export const editors: ConfigEditorModule['editors'] = {
  levels: (element, context) => mountLevelsEditor(element, context),
  startLevel: mountStartLevelEditor,
};

export { catalogs } from '../catalogs.js';
