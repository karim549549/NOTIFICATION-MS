import { Audience, Channel } from './enums';

export type Shape<T> = { readonly __valueType?: T };

export function shape<T>(): Shape<T> {
  return {};
}

export type AudienceDefinition = {
  channels: readonly Channel[];
};

export type NotificationDefinition = {
  key: string;
  data: Shape<Record<string, unknown>>;
  settings?: { priority?: number; sandbox?: boolean };
  audiences: Partial<Record<Audience, AudienceDefinition>>;
};

export function defineNotification<const D extends NotificationDefinition>(
  definition: D,
): D {
  return definition;
}

export type DataOf<D extends NotificationDefinition> =
  D['data'] extends Shape<infer T> ? T : never;
