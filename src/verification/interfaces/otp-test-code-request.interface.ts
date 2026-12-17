export interface OtpTestCodeRequest {
  environment: string;
  allowUatTesting: boolean;
  code: string;
  correctCode?: string;
  incorrectCode?: string;
  expiredCode?: string;
  alreadyVerifiedCode?: string;
}
