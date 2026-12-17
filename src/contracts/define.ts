import {
  Audience,
  Category,
  EmailLocale,
  EntityKind,
  PreferenceChannel,
} from './enums';

export type Shape<T> = { readonly __valueType?: T };

export function shape<T>(): Shape<T> {
  return {};
}

export type AudienceDefinition = {
  preference: 'mandatory' | { optional: readonly PreferenceChannel[] };
  inApp: { entities: readonly EntityKind[] };
  email?: {
    templates: Record<EmailLocale, string>;
    data: Shape<Record<string, unknown>>;
    personalization?: Shape<Record<string, unknown>>;
  };
};

export type NotificationDefinition = {
  key: string;
  category: Category;
  settings?: { priority?: number; sandbox?: boolean };
  audiences: Partial<Record<Audience, AudienceDefinition>>;
};

export function defineNotification<const D extends NotificationDefinition>(
  definition: D,
): D {
  return definition;
}

export function emailTemplateId(
  definition: NotificationDefinition,
  audience: Audience,
  locale: EmailLocale,
): string | undefined {
  return definition.audiences[audience]?.email?.templates[locale];
}

export function togglableChannels(
  definition: NotificationDefinition,
  audience: Audience,
): readonly PreferenceChannel[] {
  const preference = definition.audiences[audience]?.preference;
  return preference && preference !== 'mandatory' ? preference.optional : [];
}

export type EmailInput<
  D extends NotificationDefinition,
  A extends keyof D['audiences'],
> = D['audiences'][A] extends { email: { data: Shape<infer T> } } ? T : never;
