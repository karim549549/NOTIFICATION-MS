import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ZodResponse } from 'nestjs-zod';
import { ApiKeyGuard } from '../auth/api-key.guard';
import { Public } from '../auth/public.decorator';
import { ApiErrorResponses } from '../common/decorators/api-error-responses.decorator';
import { ErrorResponseDto } from '../common/dto/error-response.dto';
import {
  SendWhatsAppOtpDto,
  SendWhatsAppOtpResponseDto,
  VerifyWhatsAppOtpDto,
  VerifyWhatsAppOtpResponseDto,
} from './dto/otp.dto';
import { VerificationService } from './verification.service';

@ApiTags('WhatsApp Verification')
@ApiHeader({
  name: 'x-api-key',
  required: true,
  description: 'The key shared with the calling backend',
})
@Public()
@UseGuards(ApiKeyGuard)
@Controller('whatsapp')
export class VerificationController {
  constructor(private readonly verificationService: VerificationService) {}

  @Post('send-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Send a WhatsApp OTP for verification' })
  @ZodResponse({
    status: 200,
    description: 'OTP sent or simulated in the response envelope',
    type: SendWhatsAppOtpResponseDto,
  })
  @ApiBadRequestResponse({
    description:
      'Invalid input or phone number, or Unifonic rejected the request',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description:
      'Missing or invalid API key, or Unifonic authentication failed',
    type: ErrorResponseDto,
  })
  @ApiForbiddenResponse({
    description: 'Unifonic permission denied',
    type: ErrorResponseDto,
  })
  @ApiNotFoundResponse({
    description: 'WhatsApp template not found',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'More than 3 sends per minute for this phone',
    type: ErrorResponseDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Cache, Unifonic configuration or send failure',
    type: ErrorResponseDto,
  })
  @ApiErrorResponses()
  async sendWhatsAppOtp(
    @Body() request: SendWhatsAppOtpDto,
  ): Promise<SendWhatsAppOtpResponseDto> {
    return {
      statusCode: HttpStatus.OK,
      timestamp: new Date().toISOString(),
      data: await this.verificationService.sendWhatsAppOtp(request),
    };
  }

  @Post('verify-otp')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Verify a WhatsApp OTP' })
  @ZodResponse({
    status: 200,
    description:
      'Verification result, including invalid or expired codes, in the response envelope',
    type: VerifyWhatsAppOtpResponseDto,
  })
  @ApiBadRequestResponse({
    description: 'Invalid input or phone number',
    type: ErrorResponseDto,
  })
  @ApiUnauthorizedResponse({
    description: 'Missing or invalid API key',
    type: ErrorResponseDto,
  })
  @ApiTooManyRequestsResponse({
    description: 'More than 5 verifications per minute for this phone',
    type: ErrorResponseDto,
  })
  @ApiInternalServerErrorResponse({
    description: 'Cache or verification failure',
    type: ErrorResponseDto,
  })
  @ApiErrorResponses()
  async verifyWhatsAppOtp(
    @Body() request: VerifyWhatsAppOtpDto,
  ): Promise<VerifyWhatsAppOtpResponseDto> {
    return {
      statusCode: HttpStatus.OK,
      timestamp: new Date().toISOString(),
      data: await this.verificationService.verifyWhatsAppOtp(request),
    };
  }
}
