import { Category } from '../../contracts';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { NotificationGroup } from './notification-group.entity';

@Entity('platform_notification')
@Unique('uq_platform_notification_user', ['groupId', 'userId'])
@Index('idx_platform_notification_unread', ['userId', 'createdAt'], {
  where: '"read_at" IS NULL',
})
@Index('idx_platform_notification_read', ['userId', 'createdAt'], {
  where: '"read_at" IS NOT NULL',
})
@Index(
  'idx_platform_notification_unread_category',
  ['userId', 'category', 'createdAt'],
  { where: '"read_at" IS NULL' },
)
@Index(
  'idx_platform_notification_read_category',
  ['userId', 'category', 'createdAt'],
  { where: '"read_at" IS NOT NULL' },
)
@Index(
  'idx_platform_notification_unread_company',
  ['userId', 'companyId', 'createdAt'],
  { where: '"read_at" IS NULL AND "company_id" IS NOT NULL' },
)
@Index(
  'idx_platform_notification_read_company',
  ['userId', 'companyId', 'createdAt'],
  { where: '"read_at" IS NOT NULL AND "company_id" IS NOT NULL' },
)
export class PlatformNotification {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'group_id', type: 'uuid' })
  groupId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ type: 'varchar', length: 50 })
  category: Category;

  @Column({ name: 'company_id', type: 'uuid', nullable: true })
  companyId: string | null;

  @Column({ name: 'read_at', type: 'timestamptz', nullable: true })
  readAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @ManyToOne(() => NotificationGroup, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'group_id' })
  group: NotificationGroup;
}
