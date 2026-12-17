import { Category } from '../../contracts';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { NotificationGroup } from './notification-group.entity';

@Entity('platform_notification_archive')
@Index('idx_platform_notification_archive_user', ['userId', 'createdAt'])
export class PlatformNotificationArchive {
  @PrimaryColumn('uuid')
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
