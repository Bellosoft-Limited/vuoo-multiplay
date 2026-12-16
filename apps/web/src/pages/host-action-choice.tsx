import type { RoomHostAction } from '@vuoo/contracts';
import { Button } from '@vuoo/ui';
import { useState } from 'react';

import type { GameLabel } from '../host-actions.js';

// A host action with a list (ADR-0020): the game's options for this room, named for screen readers by the action's
// `choice.label` (not shown beside it), and the action's button, which sends the chosen option. The list shows the
// option in effect (`choice.current`), such as the level being played, until the host picks another; it follows the
// game again once the option in effect changes. With `choice.immediate` (ADR-0022) picking an option sends it at once:
// no button, and `choice.label` shows as the list's name. Used in the room settings and in Game controls.

interface HostActionChoiceProps {
  action: RoomHostAction;
  label: GameLabel;
  /** The value of the option in effect (`currentChoices`), when the game names one. */
  current?: string | undefined;
  disabled: boolean;
  variant: 'outline' | 'secondary';
  size?: 'sm' | 'default';
  /**
   * `row`: a row of a two-column grid (Game controls), whose columns it shares, so every list's name and list line up
   * with the others'. `inline` (default): name, list and button side by side.
   */
  layout?: 'inline' | 'row';
  /** The button was pressed with this option chosen, or the option was picked in an immediate list. */
  onRun: (choice: string) => void;
}

export function HostActionChoice({
  action,
  label,
  current,
  disabled,
  variant,
  size = 'default',
  layout = 'inline',
  onRun,
}: HostActionChoiceProps) {
  const options = action.options ?? [];
  const immediate = action.choice?.immediate === true;
  const listLabel = action.choice ? label(action.choice.label) : undefined;
  // The host's pick, with the option in effect when it was made: it lasts until that changes.
  const [picked, setPicked] = useState<{ value: string; current: string | undefined } | null>(null);
  const offered = (value: string | undefined): value is string =>
    options.some((option) => option.value === value);
  const value =
    picked !== null && picked.current === current && offered(picked.value)
      ? picked.value
      : offered(current)
        ? current
        : (options[0]?.value ?? '');

  return (
    <div
      role="group"
      aria-label={label(action.label)}
      data-testid="host-action-choice"
      data-command={action.command}
      className={
        layout === 'row'
          ? 'col-span-2 grid grid-cols-subgrid items-center gap-2'
          : 'flex flex-wrap items-center gap-2'
      }
    >
      {immediate && (
        <span className={size === 'sm' ? 'text-sm' : undefined} aria-hidden="true">
          {listLabel}
        </span>
      )}
      <select
        aria-label={listLabel}
        className={`rounded-md border border-input bg-background px-2 text-sm ${size === 'sm' ? 'h-8' : 'h-10'} ${
          layout === 'row' ? (immediate ? 'col-start-2 w-full' : 'col-span-2') : ''
        }`}
        value={value}
        disabled={disabled}
        onChange={(event) => {
          setPicked({ value: event.target.value, current });
          if (immediate) onRun(event.target.value);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {label(option.label, option.params)}
          </option>
        ))}
      </select>
      {!immediate && (
        <Button
          variant={variant}
          size={size}
          className={layout === 'row' ? 'col-span-2 justify-center' : undefined}
          disabled={disabled || value === ''}
          onClick={() => {
            onRun(value);
          }}
        >
          {label(action.label)}
        </Button>
      )}
    </div>
  );
}
