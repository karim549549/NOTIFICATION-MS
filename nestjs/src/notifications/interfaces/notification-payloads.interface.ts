import type { DataOf, notifications } from '../../contracts';

export type NotificationData = DataOf<(typeof notifications)[number]>;
