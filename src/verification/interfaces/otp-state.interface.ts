export interface OtpState {
  code: string | undefined;
  userId: string | undefined;
  attempts: number | undefined;
}
