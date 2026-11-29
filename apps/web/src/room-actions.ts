import type { AdminKey } from './i18n.js';

// Texts of the room actions in the room settings (ADR-0008). The transition is validated by the server (docs/domain-model.md §5);
// a refused action comes back as INVALID_STATE_TRANSITION. Closing ends the room: the settings close and archive it.

export interface RoomActionCopy {
  label: AdminKey;
  /** Actions that drop participants or end the room ask for confirmation (docs/stack.md §10.3). */
  confirm?: { title: AdminKey; description: AdminKey; confirmLabel: AdminKey };
}

export const ROOM_ACTION_COPY = {
  restart: {
    label: 'admin.room.action.restart.label',
    confirm: {
      title: 'admin.room.action.restart.confirmTitle',
      description: 'admin.room.action.restart.confirmDescription',
      confirmLabel: 'admin.room.action.restart.confirmLabel',
    },
  },
  close: {
    label: 'admin.room.action.close.label',
    confirm: {
      title: 'admin.room.action.close.confirmTitle',
      description: 'admin.room.action.close.confirmDescription',
      confirmLabel: 'admin.room.action.close.confirmLabel',
    },
  },
} as const satisfies Record<'restart' | 'close', RoomActionCopy>;
