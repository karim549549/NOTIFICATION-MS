export enum Audience {
  JobSeeker = 'jobSeeker',
  Company = 'company',
  Admin = 'admin',
}

export enum Category {
  Events = 'events',
  Account = 'account',
}

export enum EntityKind {
  Event = 'event',
  Company = 'company',
}

export enum EmailLocale {
  En = 'en',
  Ar = 'ar',
}

export const PreferenceChannel = {
  InApp: 'inApp',
  Email: 'email',
} as const;
export type PreferenceChannel =
  (typeof PreferenceChannel)[keyof typeof PreferenceChannel];
