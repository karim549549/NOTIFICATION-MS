import { Category, PreferenceChannel } from '../../contracts';
import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

@Entity('notification_preference')
@Unique('uq_notification_preference_scope', [
  'userId',
  'companyId',
  'category',
  'notificationKey',
  'channel',
])
@Index('idx_notification_preference_disabled', ['userId'], {
  where: '"enabled" = false',
})
export class NotificationPreference {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'company_id', type: 'uuid', nullable: true })
  companyId: string | null;

  @Column({ type: 'varchar', length: 50 })
  category: Category;

  @Column({
    name: 'notification_key',
    type: 'varchar',
    length: 150,
    nullable: true,
  })
  notificationKey: string | null;

  @Column({ type: 'varchar', length: 10, nullable: true })
  channel: PreferenceChannel | null;

  @Column({ type: 'boolean' })
  enabled: boolean;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
