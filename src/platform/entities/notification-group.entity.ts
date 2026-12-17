import { Category, EntityKind, NotificationKey } from '../../contracts';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { NotificationRequest } from '../../notifications/entities/notification-request.entity';

@Entity('notification_group')
@Index('idx_notification_group_request', ['requestId'])
export class NotificationGroup {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'request_id', type: 'uuid' })
  requestId: string;

  @Column({ type: 'varchar', length: 150 })
  key: NotificationKey;

  @Column({ type: 'varchar', length: 50 })
  category: Category;

  @Column({ name: 'company_id', type: 'uuid', nullable: true })
  companyId: string | null;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  entities: Partial<Record<EntityKind, string>>;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => NotificationRequest, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'request_id' })
  request: NotificationRequest;
}
