import { HttpStatus } from '@nestjs/common';
import { CustomHttpException } from '../../common/exceptions/custom-http.exception';

export class NotificationNotAvailableException extends CustomHttpException {
  constructor(subject: string) {
    super(`${subject} is not available`, HttpStatus.NOT_FOUND);
  }

  getErrorCode(): string {
    return NotificationNotAvailableException.name;
  }
}

export class MandatoryNotificationException extends CustomHttpException {
  constructor(notificationKey: string) {
    super(
      `Notification ${notificationKey} is mandatory and cannot be switched`,
      HttpStatus.BAD_REQUEST,
    );
  }

  getErrorCode(): string {
    return MandatoryNotificationException.name;
  }
}

export class ChannelNotTogglableException extends CustomHttpException {
  constructor(notificationKey: string, channel: string) {
    super(
      `Notification ${notificationKey} cannot be switched on ${channel}`,
      HttpStatus.BAD_REQUEST,
    );
  }

  getErrorCode(): string {
    return ChannelNotTogglableException.name;
  }
}
