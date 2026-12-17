import type {
  EmailInput,
  NotificationDefinition,
  notifications,
} from '../../contracts';

type Definition = (typeof notifications)[number];

type EmailDataOf<D extends NotificationDefinition> = D extends unknown
  ? {
      [A in keyof D['audiences']]: EmailInput<D, A>;
    }[keyof D['audiences']]
  : never;

export type EmailData = EmailDataOf<Definition>;
