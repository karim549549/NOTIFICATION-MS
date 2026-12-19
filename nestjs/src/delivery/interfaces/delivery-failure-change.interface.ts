import { DeliveryStatus } from '../enums/delivery-status.enum';

export interface DeliveryFailureChange {
  status: DeliveryStatus.Pending | DeliveryStatus.Dead;
  nextAttemptAt: Date;
  lastError: string;
}
