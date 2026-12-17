import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiHeader, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { Public } from '../auth/public.decorator';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import {
  DeleteNotificationsResponseDto,
  GetNotificationsResponseDto,
  InboxCallerQueryDto,
  ListNotificationsQueryDto,
  MarkReadResponseDto,
  NotificationIdsDto,
  UnreadCountQueryDto,
  UnreadCountResponseDto,
} from './dto/notification.dto';
import { PlatformService } from './platform.service';

@ApiTags('notifications')
@ApiHeader({
  name: 'x-api-key',
  required: true,
  description: 'The key shared with the calling backend',
})
@Public()
@UseGuards(ApiKeyGuard)
@Controller('notifications')
export class PlatformController {
  constructor(private readonly platformService: PlatformService) {}

  @Get()
  @ApiOperation({
    summary: "List the caller's notifications, unread first and newest first",
  })
  @ZodResponse({
    status: 200,
    description: 'One page of notifications',
    type: GetNotificationsResponseDto,
  })
  @ApiErrorResponses()
  list(
    @Query() query: ListNotificationsQueryDto,
  ): Promise<GetNotificationsResponseDto> {
    return this.platformService.list(query.userId, {
      page: query.page,
      limit: query.limit,
      category: query.group,
      isRead: query.isRead,
      companyId: query.companyId,
    });
  }

  @Get('unread-count')
  @ApiOperation({
    summary: 'Count the unread notifications, in total and per group',
  })
  @ZodResponse({
    status: 200,
    description: 'The unread counts',
    type: UnreadCountResponseDto,
  })
  @ApiErrorResponses()
  unreadCount(
    @Query() query: UnreadCountQueryDto,
  ): Promise<UnreadCountResponseDto> {
    return this.platformService.unreadCount(query.userId, query.group);
  }

  @Patch('mark-read')
  @ApiOperation({ summary: 'Mark the given notifications as read' })
  @ZodResponse({
    status: 200,
    description: 'How many notifications changed',
    type: MarkReadResponseDto,
  })
  @ApiErrorResponses()
  markRead(
    @Query() caller: InboxCallerQueryDto,
    @Body() body: NotificationIdsDto,
  ): Promise<MarkReadResponseDto> {
    return this.platformService.markRead(caller.userId, body.ids);
  }

  @Patch('mark-all-read')
  @ApiOperation({ summary: "Mark all of the caller's notifications as read" })
  @ZodResponse({
    status: 200,
    description: 'How many notifications changed',
    type: MarkReadResponseDto,
  })
  @ApiErrorResponses()
  markAllRead(
    @Query() caller: InboxCallerQueryDto,
  ): Promise<MarkReadResponseDto> {
    return this.platformService.markAllRead(caller.userId);
  }

  @Delete()
  @ApiOperation({ summary: 'Delete the given notifications from the inbox' })
  @ZodResponse({
    status: 200,
    description: 'The notifications were deleted',
    type: DeleteNotificationsResponseDto,
  })
  @ApiErrorResponses()
  remove(
    @Query() caller: InboxCallerQueryDto,
    @Body() body: NotificationIdsDto,
  ): Promise<DeleteNotificationsResponseDto> {
    return this.platformService.remove(caller.userId, body.ids);
  }
}
