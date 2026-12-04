// `editors` entrypoint (SDK configuration field editors, ADR-0017; GDD §9): the editors of the room-creation form,
// by the name the configuration schema gives in `x-vuoo-editor`. Loaded by the web app through a dynamic import.
import type { ConfigEditorModule } from '@vuoo/experience-sdk/client';

import { mountTrackEditor } from './track-editor.js';

export const editors: ConfigEditorModule['editors'] = {
  track: (element, context) => mountTrackEditor(element, context),
};

export { catalogs } from '../catalogs.js';
