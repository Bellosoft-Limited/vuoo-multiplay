import type { RoomHostAction } from '@vuoo/contracts';
import { Button } from '@vuoo/ui';
import { useState } from 'react';

import type { GameLabel } from '../host-actions.js';

// A host action with a list (ADR-0020): the game's options for this room, named for screen readers by the action's
// `choice.label` (not shown beside it), and the action's button, which sends the chosen option. Used in the room
// settings and in Game controls.

interface HostActionChoiceProps {
  action: RoomHostAction;
  label: GameLabel;
  disabled: boolean;
  variant: 'outline' | 'secondary';
  size?: 'sm' | 'default';
  /** The button was pressed with this option chosen. */
  onRun: (choice: string) => void;
}

export function HostActionChoice({
  action,
  label,
  disabled,
  variant,
  size = 'default',
  onRun,
}: HostActionChoiceProps) {
  const options = action.options ?? [];
  const [picked, setPicked] = useState<string | undefined>(undefined);
  // The first option until one is chosen, and again if the chosen one is no longer offered.
  const value = options.some((option) => option.value === picked)
    ? (picked ?? '')
    : (options[0]?.value ?? '');

  return (
    <div
      role="group"
      aria-label={label(action.label)}
      data-testid="host-action-choice"
      data-command={action.command}
      className="flex flex-wrap items-center gap-2"
    >
      <select
        aria-label={action.choice ? label(action.choice.label) : undefined}
        className={`rounded-md border border-input bg-background px-2 text-sm ${size === 'sm' ? 'h-8' : 'h-10'}`}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          setPicked(event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {label(option.label, option.params)}
          </option>
        ))}
      </select>
      <Button
        variant={variant}
        size={size}
        disabled={disabled || value === ''}
        onClick={() => {
          onRun(value);
        }}
      >
        {label(action.label)}
      </Button>
    </div>
  );
}
