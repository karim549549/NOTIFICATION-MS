import { Audience, EmailAttachment, NotificationKey } from '../../contracts';
import {
  Column,
  CreateDateColumn,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { EmailData } from '../interfaces/notification-payloads.interface';

@Entity('notification_request')
@Unique('uq_notification_request_message_audience', ['messageId', 'audience'])
export class NotificationRequest {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'message_id', type: 'uuid' })
  messageId: string;

  @Column({ type: 'varchar', length: 20 })
  audience: Audience;

  @Column({ type: 'varchar', length: 150 })
  key: NotificationKey;

  @Column({ name: 'email_data', type: 'jsonb', default: () => "'{}'" })
  emailData: EmailData;

  @Column({ name: 'email_attachments', type: 'jsonb', nullable: true })
  emailAttachments: EmailAttachment[] | null;

  @Column({ type: 'int' })
  priority: number;

  @Column({ name: 'occurred_at', type: 'timestamptz' })
  occurredAt: Date;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
