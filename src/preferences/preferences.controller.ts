import {
  Body,
  Controller,
  Get,
  Param,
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
  GetSettingsParamDto,
  GetSettingsQueryDto,
  GetSettingsResponseDto,
  SettingsCallerQueryDto,
  SettingsGroupParamDto,
  SettingsTypeParamDto,
  SettingUpdateResponseDto,
  UpdateGroupSettingsDto,
  UpdateNotificationSettingDto,
} from './dto/notification-settings.dto';
import { PreferencesService } from './preferences.service';

@ApiTags('notification-settings')
@ApiHeader({
  name: 'x-api-key',
  required: true,
  description: 'The key shared with the calling backend',
})
@Public()
@UseGuards(ApiKeyGuard)
@Controller('notification-settings')
export class PreferencesController {
  constructor(private readonly preferencesService: PreferencesService) {}

  @Get(':userId')
  @ApiOperation({
    summary: "Get the user's notification settings, grouped by category",
  })
  @ZodResponse({
    status: 200,
    description: 'The settings the user may change, with their current state',
    type: GetSettingsResponseDto,
  })
  @ApiErrorResponses()
  getSettings(
    @Param() params: GetSettingsParamDto,
    @Query() query: GetSettingsQueryDto,
  ): Promise<GetSettingsResponseDto> {
    return this.preferencesService.getSettings(
      params.userId,
      query.companyId,
      query.portal,
    );
  }

  @Patch('group/:group')
  @ApiOperation({ summary: 'Switch every notification of a group on or off' })
  @ZodResponse({
    status: 200,
    description: 'The group was updated',
    type: SettingUpdateResponseDto,
  })
  @ApiErrorResponses()
  updateGroup(
    @Param() params: SettingsGroupParamDto,
    @Query() caller: SettingsCallerQueryDto,
    @Body() body: UpdateGroupSettingsDto,
  ): Promise<SettingUpdateResponseDto> {
    return this.preferencesService.updateGroup(
      caller.userId,
      caller.companyId,
      caller.portal,
      params.group,
      body.enabled,
    );
  }

  @Patch(':group/:type')
  @ApiOperation({
    summary: 'Switch one notification on or off, per channel',
  })
  @ZodResponse({
    status: 200,
    description: 'The notification was updated',
    type: SettingUpdateResponseDto,
  })
  @ApiErrorResponses()
  updateSetting(
    @Param() params: SettingsTypeParamDto,
    @Query() caller: SettingsCallerQueryDto,
    @Body() body: UpdateNotificationSettingDto,
  ): Promise<SettingUpdateResponseDto> {
    return this.preferencesService.updateSetting(
      caller.userId,
      caller.companyId,
      caller.portal,
      params.group,
      params.type,
      body,
    );
  }
}
