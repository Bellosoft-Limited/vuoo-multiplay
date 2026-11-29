// Nominal types for IDs that are easy to confuse (docs/stack.md §3). Values are UUID v7.
declare const brand: unique symbol;

export type Brand<T, Name extends string> = T & { readonly [brand]: Name };

export type UserId = Brand<string, 'UserId'>;
export type RoomId = Brand<string, 'RoomId'>;
export type RoomSessionId = Brand<string, 'RoomSessionId'>;
export type ParticipantId = Brand<string, 'ParticipantId'>;
